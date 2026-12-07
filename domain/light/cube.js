// 六面方盒网格几何。面基与 domain/faces.js 一致；格坐标 u,v ∈ [-1,1]，
// 格 (i,j) 的平面边界为 u∈[u0,u1]、v∈[v0,v1]，中心对齐 domain/grid.js 的 coordinate()。
// 朝向约定与 domain/rotation.js 相同：cube.orientation 把方盒射线变换到等经纬处理球帧。

import {faces} from '../faces.js';
import {coordinate} from '../grid.js';
import {orientation} from '../rotation.js';
import {clamp, vecToLonLat, prepareRing, pointInPreparedRing} from './geo.js';

export const FACE_IDS = Object.keys(faces);

// 单个方盒格的精确立体角（gnomonic 平面 z=1 上的矩形）。
// Ω = Σ 角点符号 * atan2(u*v, sqrt(1+u²+v²))，六个面合计 4π。
export function cellSolidAngle(u0, u1, v0, v1) {
  const corner = (u, v) => Math.atan2(u * v, Math.sqrt(1 + u * u + v * v));
  return Math.abs(corner(u1, v1) - corner(u0, v1) - corner(u1, v0) + corner(u0, v0));
}

// 格的四个角射线（方盒帧，未加朝向）。顺序：(u0,v0),(u1,v0),(u1,v1),(u0,v1)。
export function cellCornerDirections(face, i, j, size) {
  const b = faces[face];
  const u0 = -1 + (2 * i) / size, u1 = -1 + (2 * (i + 1)) / size;
  const v0 = -1 + (2 * j) / size, v1 = -1 + (2 * (j + 1)) / size;
  const dir = (u, v) => {
    const x = b.axis[0] + b.right[0] * u + b.down[0] * v;
    const y = b.axis[1] + b.right[1] * u + b.down[1] * v;
    const z = b.axis[2] + b.right[2] * u + b.down[2] * v;
    const len = Math.hypot(x, y, z);
    return [x / len, y / len, z / len];
  };
  return {u0, u1, v0, v1, corners: [dir(u0, v0), dir(u1, v0), dir(u1, v1), dir(u0, v1)]};
}

// 枚举全部格：{face,i,j,u,v(中心),u0,u1,v0,v1,omega,centerWorld}
export function enumerateCells(size) {
  const cells = [];
  for (const face of FACE_IDS) {
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const {u0, u1, v0, v1, corners} = cellCornerDirections(face, i, j, size);
        cells.push({
          face, i, j,
          u: coordinate(i, size), v: coordinate(j, size),
          u0, u1, v0, v1,
          omega: cellSolidAngle(u0, u1, v0, v1),
          corners,
        });
      }
    }
  }
  return cells;
}

export function makeOrient(orientationSettings) {
  return orientation(orientationSettings ?? {yaw: 0, pitch: 0, roll: 0});
}

// 格足迹在处理球帧上的经度/纬度四角环（应用朝向）。
export function cellLonLatRing(cell, orient) {
  return cell.corners.map(w => {
    const p = orient ? orient(w) : w;
    return vecToLonLat(p);
  }).map(p => [p.lon, p.lat]);
}

// 格对一个等经纬环域的实际覆灯比例 f = Ω(格 ∩ 环) / Ω(格)。
// 用格内 gnomonic 子采样 + 精确 dΩ 权重做球面求积；跨经缝/极点/任意朝向均稳健。
export function cellCoverageByRing(cell, orient, ringInput, {samples = 8} = {}) {
  const prepared = prepareRing(ringInput);
  const {u0, u1, v0, v1} = cell;
  const du = (u1 - u0) / samples, dv = (v1 - v0) / samples;
  let hit = 0, total = 0;
  for (let a = 0; a < samples; a++) {
    const u = u0 + (a + 0.5) * du;
    for (let b = 0; b < samples; b++) {
      const v = v0 + (b + 0.5) * dv;
      const w = cellRay(cell.face, u, v);
      const p = orient ? orient(w) : w;
      const ll = vecToLonLat(p);
      // gnomonic 雅可比 dΩ = du dv / (1+u²+v²)^(3/2)
      const dOmega = (du * dv) / Math.pow(1 + u * u + v * v, 1.5);
      total += dOmega;
      if (pointInPreparedRing(ll.lon, ll.lat, prepared)) hit += dOmega;
    }
  }
  return clamp(hit / total, 0, 1);
}

// 由面与平面坐标求方盒帧单位射线（与 projection.direction 同式）。
export function cellRay(face, u, v) {
  const b = faces[face];
  const x = b.axis[0] + b.right[0] * u + b.down[0] * v;
  const y = b.axis[1] + b.right[1] * u + b.down[1] * v;
  const z = b.axis[2] + b.right[2] * u + b.down[2] * v;
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
}

// 格内均匀密度重构：给定格码值（线性密度）与格立体角，求该格的通道光量。
export function cellCodeAmount(codeValue, cellOmega) {
  return codeValue * cellOmega;
}

// 独立的高密度求积，用于校验/核对：把格足迹在处理帧上对一个等经纬字段积分。
// field(lonDeg,latDeg)->[r,g,b] 线性密度；返回逐通道 Ω 加权均值。
export function integrateCellField(cell, orient, field, {samples = 24} = {}) {
  const {u0, u1, v0, v1} = cell;
  const du = (u1 - u0) / samples, dv = (v1 - v0) / samples;
  const acc = [0, 0, 0];
  let wsum = 0;
  for (let a = 0; a < samples; a++) {
    const u = u0 + (a + 0.5) * du;
    for (let b = 0; b < samples; b++) {
      const v = v0 + (b + 0.5) * dv;
      const w = cellRay(cell.face, u, v);
      const p = orient ? orient(w) : w;
      const ll = vecToLonLat(p);
      const dOmega = (du * dv) / Math.pow(1 + u * u + v * v, 1.5);
      const c = field(ll.lon, ll.lat);
      for (let k = 0; k < 3; k++) acc[k] += (c[k] ?? 0) * dOmega;
      wsum += dOmega;
    }
  }
  return acc.map(v => v / wsum);
}
