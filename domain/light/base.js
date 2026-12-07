// 独立六面底图：灯域内取无灯参考 R，域外取原图 P。
// 源像素按其等经纬足迹计量：若边界切过像素，则按域内/域外实占立体角加权混合该像素，
// 再把底图字段投影到六面方盒，每格求立体角加权均值并量化到有限线性码。

import {enumerateCells, makeOrient, cellRay} from './cube.js';
import {domainPixelWeights, pixelFootprint} from './geo.js';
import {linearByte, quantizeBaseCell} from './codes.js';
import {encode} from '../color.js';

// 由实测结果汇总每个源像素被灯域（并集）覆盖的立体角权重。
export function sourceDomainWeightMap(measurement) {
  const map = new Map();
  for (const light of measurement.lights) {
    for (const [idx, w] of light._weights) map.set(idx, (map.get(idx) ?? 0) + w);
  }
  return map;
}

// 构造底图在每个源像素足迹上的均匀线性密度（考虑边界切分）。
export function buildBasePixelField(order, images, measurement) {
  const P = images.panorama, R = images.reference;
  const W = P.width, H = P.height;
  const domainW = sourceDomainWeightMap(measurement);
  const field = new Float64Array(W * H * 3);
  const splitPixels = [];
  let overlapViolation = null;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const omegaP = pixelFootprint(x, y, W, H).omega;
      let wD = domainW.get(idx) ?? 0;
      if (wD > omegaP + 1e-9) {
        overlapViolation = {x, y, domainWeight: wD, pixelOmega: omegaP};
        wD = omegaP;
      }
      const frac = omegaP > 0 ? wD / omegaP : 0;
      if (frac > 1e-9 && frac < 1 - 1e-9) splitPixels.push({x, y, coverage: frac});
      for (let c = 0; c < 3; c++) {
        const p = linearByte(P, idx, c);
        const r = linearByte(R, idx, c);
        field[idx * 3 + c] = frac * r + (1 - frac) * p; // 灯内取参考、域外取原图
      }
    }
  }
  return {field, splitPixels, overlapViolation, domainW};
}

// 计算每个方盒格的底图加权均值与底码。
export function buildBaseCube(order, images, measurement, channels) {
  const size = order.cube?.size ?? order.size ?? 16;
  const orient = makeOrient(order.cube?.orientation ?? order.orientation);
  const W = images.panorama.width, H = images.panorama.height;
  const {field, splitPixels, overlapViolation} = buildBasePixelField(order, images, measurement);
  const cells = enumerateCells(size);
  const rows = new Map();
  const failures = [];

  for (const cell of cells) {
    // 格足迹在处理帧上的等经纬环（四角经朝向变换）。
    const ring = cell.corners.map(w => {
      const p = orient(w);
      const x = p[0], y = p[1], z = p[2];
      const lon = Math.atan2(x, z) * 180 / Math.PI;
      const lat = Math.asin(Math.max(-1, Math.min(1, y))) * 180 / Math.PI;
      return [lon, lat];
    });
    const pw = domainPixelWeights(ring, W, H);
    const num = [0, 0, 0];
    let den = 0;
    for (const [idx, w] of pw) {
      den += w;
      for (let c = 0; c < 3; c++) num[c] += w * field[idx * 3 + c];
    }
    let mean;
    if (den > 1e-15) mean = num.map(v => v / den);
    else {
      // 兜底：格中心射线直接取最近源像素底图值。
      const u = cell.u, v = cell.v;
      const w = cellRay(face, u, v);
      const p = orient(w);
      const lon = Math.atan2(p[0], p[2]) * 180 / Math.PI;
      const lat = Math.asin(Math.max(-1, Math.min(1, p[1]))) * 180 / Math.PI;
      const x = Math.min(W - 1, Math.max(0, Math.floor((lon / 360 + 0.5) * W)));
      const y = Math.min(H - 1, Math.max(0, Math.floor((0.5 - lat / 180) * H)));
      const idx = y * W + x;
      mean = [field[idx * 3], field[idx * 3 + 1], field[idx * 3 + 2]];
    }
    const codeIndex = [], codeValue = [];
    for (let c = 0; c < channels.length; c++) {
      const q = quantizeBaseCell(channels[c], mean[c]);
      codeIndex.push(q.index);
      codeValue.push(q.value);
      if (!q.feasible) {
        failures.push({
          face: cell.face, i: cell.i, j: cell.j, channel: channels[c].id,
          mean: mean[c], nearestCode: q.value, distance: q.distance, tolerance: channels[c].tolerance,
          reason: 'base-cell-code-out-of-tolerance',
        });
      }
    }
    rows.set(`${cell.face}:${cell.i}:${cell.j}`, {
      key: `${cell.face}:${cell.i}:${cell.j}`, cell, mean, codeIndex, codeValue,
      weightDen: den,
    });
  }

  return {size, orient, cells, rows, failures, splitPixels, overlapViolation, field};
}

// 把码网格渲染成 8-bit RGBA 栅格（线性码经 sRGB 编码回字节，便于普通图片重开）。
export function renderCodeFace(rowGrid, face, size, channels) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const row = rowGrid.get(`${face}:${i}:${j}`);
      const o = (j * size + i) * 4;
      for (let c = 0; c < 3; c++) {
        const v = row.codeValue[c] ?? channels[c].codes[row.codeIndex[c]];
        data[o + c] = Math.round(Math.max(0, Math.min(255, encode(Math.max(0, v)))));
      }
      data[o + 3] = 255;
    }
  }
  return {width: size, height: size, data};
}
