// 灯域与分区的可重摆变换：先绕中心按大圆角距缩放（角距 * factor），再做姿态旋转。
// 硬约束：缩放前后边界点到中心的大圆角距都必须 < 90°。

import {orientation} from '../rotation.js';
import {
  unwrapRing, ringBBox, greatCircleDistanceDeg, scaleAroundCenter,
  lonLatToVec, vecToLonLat, pointInUnwrappedRing,
} from './geo.js';

// 取环的缩放中心：工单显式给出，否则用展开环包围盒中心（经度取展开条带中点）。
export function resolveCenter(domain, ringUnwrapped) {
  const sc = domain.placement?.scale?.center ?? domain.center ?? domain.scaleCenter;
  if (sc) return Array.isArray(sc) ? {lon: sc[0], lat: sc[1]} : {lon: sc.lon, lat: sc.lat};
  const bb = ringBBox(ringUnwrapped);
  return {lon: (bb.minLon + bb.maxLon) / 2, lat: (bb.minLat + bb.maxLat) / 2};
}

// 变换单个环，返回 {ring, center, factor, beforeMaxDeg, afterMaxDeg, violations}。
export function transformRing(ringInput, placement = {}) {
  const ring = unwrapRing(ringInput);
  const scale = placement.scale ?? {};
  const factor = Number.isFinite(Number(scale.factor)) ? Number(scale.factor) : 1;
  const center = resolveCenter(placement, ring);
  const rot = orientation(placement.rotation ?? {yaw: 0, pitch: 0, roll: 0});
  const violations = [];
  if (factor < 0) violations.push({type: 'scale-negative', factor});

  const scaled = ring.map(([lon, lat]) => {
    const from = {lon, lat};
    const before = greatCircleDistanceDeg(from, center);
    const after = before * factor; // 沿同一大圆弧的角距缩放
    if (!(before < 90 - 1e-9)) {
      violations.push({type: 'scale-before-angle-ge-90', lon, lat, center, angleDeg: before});
    }
    if (!(after < 90 - 1e-9)) {
      violations.push({type: 'scale-after-angle-ge-90', lon, lat, center, factor, angleDeg: after});
    }
    const s = scaleAroundCenter(from, center, factor);
    return s;
  });

  // 旋转是刚性球变换：对缩放后的顶点向量施加姿态，再回到经纬度。
  const placed = scaled.map(p => {
    const v = lonLatToVec(p.lon, p.lat);
    const r = rot(v);
    return vecToLonLat(r);
  }).map(p => [p.lon, p.lat]);

  const beforeMax = Math.max(...ring.map(p => greatCircleDistanceDeg({lon: p[0], lat: p[1]}, center)));
  const afterMax = Math.max(...scaled.map(p => greatCircleDistanceDeg(p, center)));
  return {ring: placed, center, factor, beforeMaxDeg: beforeMax, afterMaxDeg: afterMax, violations};
}

// 规划全部灯域的重摆几何（源实测 Q 保持不变，只改足迹）。
export function planLightPlacements(order, measurement) {
  const plans = [];
  const errors = [];
  for (const light of measurement.lights) {
    const domain = order.domains.find(d => (d.id ?? '') === light.id) ?? order.domains[plans.length];
    const rings = [];
    const allViolations = [];
    const sourceRings = Array.isArray(domain.pieces) && domain.pieces.length ? domain.pieces : [domain.boundary ?? domain.ring];
    for (const sr of sourceRings) {
      const t = transformRing(sr, domain.placement ?? {});
      rings.push(t.ring);
      allViolations.push(...t.violations.map(v => ({...v, lightId: light.id})));
    }
    if (allViolations.length) errors.push(...allViolations);
    plans.push({lightId: light.id, rings, violations: allViolations});
  }
  return {plans, errors};
}

// 分区互不重叠校验：在细经纬度网格上用展开环 PIP 统计重叠采样格。
// 共边/共角（零面积）不计重叠。
export function validatePartitions(order, {gridLon = 360, gridLat = 180} = {}) {
  const partitions = order.partitions ?? [];
  const errors = [];
  const masks = partitions.map(p => {
    const ring = unwrapRing(p.boundary ?? p.ring ?? p.polygon);
    const mask = new Uint8Array(gridLon * gridLat);
    for (let j = 0; j < gridLat; j++) {
      const lat = 90 - (j + 0.5) * 180 / gridLat;
      for (let i = 0; i < gridLon; i++) {
        const lon = -180 + (i + 0.5) * 360 / gridLon;
        if (pointInUnwrappedRing(lon, lat, ring)) mask[j * gridLon + i] = 1;
      }
    }
    return {id: p.id ?? `partition-${masks.length}`, mask, count: mask.reduce((a, b) => a + b, 0)};
  });
  for (let a = 0; a < masks.length; a++) {
    for (let b = a + 1; b < masks.length; b++) {
      let overlap = 0;
      const m1 = masks[a].mask, m2 = masks[b].mask;
      for (let k = 0; k < m1.length; k++) if (m1[k] && m2[k]) overlap++;
      if (overlap > 1) { // 1 个采样格可能是边界抖动；超过即判定重叠
        errors.push({type: 'partitions-overlap', partitionIds: [masks[a].id, masks[b].id], overlapCells: overlap});
      }
    }
  }
  return {partitions: masks.map(({id, count}) => ({id, sampledCells: count})), errors};
}

// 变换分区（同样支持旋转与大圆角缩放），返回供覆盖核对使用的环。
export function transformPartitions(order) {
  return (order.partitions ?? []).map((p, i) => {
    const t = transformRing(p.boundary ?? p.ring ?? p.polygon, p.placement ?? {});
    return {id: p.id ?? `partition-${i + 1}`, lightId: p.lightId ?? null, rings: [t.ring], placement: t};
  });
}
