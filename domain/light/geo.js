// 球面/等经纬几何核心。
//
// 约定与 domain/projection.js、domain/longitude.js 完全一致：
//   世界向量 [x, y, z] 对应 longitude = atan2(x, z)，latitude = asin(y)（度）；
//   等经纬图 u=(x+0.5)/W 对应 lon=(u-0.5)*360，v=(y+0.5)/H 对应 lat=(0.5-v)*180。
// 灯域边界是等经纬平面上的闭合环（顶点 [lon, lat]，单位度，允许越过 ±180° 经缝）。
// 源像素是等经纬矩形足迹，其精确立体角为 (lonHi-lonLo) * (sinLatHi-sinLatLo)（弧度）。

export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;
export const TAU = Math.PI * 2;
export const SPHERE_SR = 4 * Math.PI;

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const eps = (v, e = 1e-12) => Math.abs(v) <= e;

export function lonLatToVec(lonDeg, latDeg) {
  const l = lonDeg * D2R;
  const p = latDeg * D2R;
  const cp = Math.cos(p);
  return [cp * Math.sin(l), Math.sin(p), cp * Math.cos(l)];
}

export function vecToLonLat(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  const x = v[0] / len, y = v[1] / len, z = v[2] / len;
  return {
    lon: Math.atan2(x, z) * R2D,
    lat: Math.asin(clamp(y, -1, 1)) * R2D,
  };
}

export function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function normalize3(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-15) return [0, 1, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

// 大圆角距（度）。
export function greatCircleDistanceDeg(a, b) {
  const va = lonLatToVec(a.lon ?? a[0], a.lat ?? a[1]);
  const vb = lonLatToVec(b.lon ?? b[0], b.lat ?? b[1]);
  return Math.acos(clamp(dot3(va, vb), -1, 1)) * R2D;
}

// 沿 center -> from 的大圆弧，取距 center 角距为 factor*theta 的点（factor 可为 >1）。
export function scaleAroundCenter(from, center, factor) {
  const c = lonLatToVec(center.lon ?? center[0], center.lat ?? center[1]);
  const f = lonLatToVec(from.lon ?? from[0], from.lat ?? from[1]);
  const theta = Math.acos(clamp(dot3(c, f), -1, 1)); // 弧度
  if (theta < 1e-15) return { lon: center.lon ?? center[0], lat: center.lat ?? center[1] };
  const t = clamp(factor, 0, 100); // slerp 参数；调用方另行校验缩放后角距 <90°
  const st = Math.sin(theta);
  const w1 = Math.sin((1 - t) * theta) / st;
  const w2 = Math.sin(t * theta) / st;
  const p = normalize3([
    c[0] * w1 + f[0] * w2,
    c[1] * w1 + f[1] * w2,
    c[2] * w1 + f[2] * w2,
  ]);
  return vecToLonLat(p);
}

// 把环的相邻经度差展开到 [-180,180]，得到跨过经缝也连续的展开环。
// 输入顶点可为 [lon,lat] 或 {lon,lat}；返回 [[lon,lat],...]（度，经度可能超出 [-180,180]）。
export function unwrapRing(ring) {
  const pts = ring.map(p => Array.isArray(p) ? [p[0], p[1]] : [p.lon, p.lat]);
  if (pts.length < 3) throw new Error('灯域边界至少需要 3 个顶点。');
  const out = [pts[0].slice()];
  for (let i = 1; i < pts.length; i++) {
    let lon = pts[i][0];
    const prev = out[i - 1][0];
    let d = lon - prev;
    while (d > 180) { lon -= 360; d -= 360; }
    while (d < -180) { lon += 360; d += 360; }
    out.push([lon, pts[i][1]]);
  }
  return out;
}

// 环在图像经度范围附近的周期副本（平移 k*360）。
export function ringCopies(ringUnwrapped, spanLon = 360) {
  const lons = ringUnwrapped.map(p => p[0]);
  const min = Math.min(...lons), max = Math.max(...lons);
  const copies = [];
  for (let k = Math.floor((-180 - max) / 360) - 1; k <= Math.ceil((180 - min) / 360) + 1; k++) {
    copies.push({ shift: k * 360, ring: ringUnwrapped.map(([lon, lat]) => [lon + k * 360, lat]) });
  }
  return copies;
}

export function ringBBox(ring) {
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, maxLon, minLat, maxLat };
}

// Sutherland–Hodgman：把 subject 多边形裁剪到轴对齐矩形 [loLon,hiLon]×[loLat,hiLat]（度）。
function clipHalfPlane(poly, inside, intersect) {
  if (poly.length === 0) return poly;
  const out = [];
  let s = poly[poly.length - 1];
  let sin = inside(s);
  for (const e of poly) {
    const ein = inside(e);
    if (ein) {
      if (!sin) out.push(intersect(s, e));
      out.push(e);
    } else if (sin) {
      out.push(intersect(s, e));
    }
    s = e; sin = ein;
  }
  return out;
}

function intersectVertical(a, b, x) {
  const t = (x - a[0]) / (b[0] - a[0]);
  return [x, a[1] + (b[1] - a[1]) * t];
}
function intersectHorizontal(a, b, y) {
  const t = (y - a[1]) / (b[1] - a[1]);
  return [a[0] + (b[0] - a[0]) * t, y];
}

export function clipPolygonToRect(ring, loLon, loLat, hiLon, hiLat) {
  let poly = ring.map(p => [p[0], p[1]]);
  poly = clipHalfPlane(poly, p => p[0] >= loLon - 1e-12, (a, b) => intersectVertical(a, b, loLon));
  poly = clipHalfPlane(poly, p => p[0] <= hiLon + 1e-12, (a, b) => intersectVertical(a, b, hiLon));
  poly = clipHalfPlane(poly, p => p[1] >= loLat - 1e-12, (a, b) => intersectHorizontal(a, b, loLat));
  poly = clipHalfPlane(poly, p => p[1] <= hiLat + 1e-12, (a, b) => intersectHorizontal(a, b, hiLat));
  return poly;
}

// 多边形在等经纬平面上的 cos(lat) 加权立体角积分（弧度坐标），Green 公式精确求值。
// I = ∬ cosφ dλ dφ = -∮ sinφ dλ；对 CCW 环为正，调用方取绝对值。
export function cosWeightedArea(ringDeg) {
  if (ringDeg.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < ringDeg.length; i++) {
    const [lon1d, lat1d] = ringDeg[i];
    const [lon2d, lat2d] = ringDeg[(i + 1) % ringDeg.length];
    const l1 = lon1d * D2R, l2 = lon2d * D2R;
    const p1 = lat1d * D2R, p2 = lat2d * D2R;
    const dLon = l2 - l1;
    const dLat = p2 - p1;
    if (Math.abs(dLat) < 1e-15) {
      sum -= dLon * Math.sin(p1);
    } else {
      sum -= dLon * (Math.cos(p1) - Math.cos(p2)) / dLat;
    }
  }
  return Math.abs(sum);
}

// 单个等经纬像素足迹的边界（度）。像素中心 (x+0.5)/W 对齐现有投影约定。
export function pixelFootprint(x, y, width, height) {
  const dLon = 360 / width;
  const dLat = 180 / height;
  const lonLo = (x / width - 0.5) * 360;
  const lonHi = ((x + 1) / width - 0.5) * 360;
  const latHi = (0.5 - y / height) * 180;       // 行顶边
  const latLo = (0.5 - (y + 1) / height) * 180; // 行底边
  return { lonLo, lonHi, latLo, latHi, dLon, dLat, omega: (lonHi - lonLo) * D2R * (Math.sin(latHi * D2R) - Math.sin(latLo * D2R)) };
}

// 环（含经缝副本）与一个轴对齐等经纬矩形的实交立体角。
export function ringRectIntersectionOmega(ringUnwrapped, rect) {
  let total = 0;
  for (const copy of ringCopies(ringUnwrapped)) {
    const clipped = clipPolygonToRect(copy.ring, rect.lonLo, rect.latLo, rect.lonHi, rect.latHi);
    if (clipped.length >= 3) total += cosWeightedArea(clipped);
  }
  return total;
}

// 计算一个灯域环在源图每个相关像素足迹内的实占立体角权重。
// 返回 Map<pixelIndex, omega>，仅含 omega > minOmega 的像素；跨经缝的各副本累加。
export function domainPixelWeights(ringInput, width, height, { minOmega = 1e-12 } = {}) {
  const ring = unwrapRing(ringInput);
  const weights = new Map();
  for (const copy of ringCopies(ring)) {
    const bb = ringBBox(copy.ring);
    if (bb.maxLat < -90 || bb.minLat > 90) continue;
    const x0 = Math.max(0, Math.floor((bb.minLon / 360 + 0.5) * width - 1 - 1e-9));
    const x1 = Math.min(width - 1, Math.ceil((bb.maxLon / 360 + 0.5) * width + 1e-9));
    const y0 = Math.max(0, Math.ceil((0.5 - bb.maxLat / 180) * height - 1 - 1e-9));
    const y1 = Math.min(height - 1, Math.floor((0.5 - bb.minLat / 180) * height + 1e-9));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const rect = pixelFootprint(x, y, width, height);
        if (rect.lonHi < bb.minLon || rect.lonLo > bb.maxLon || rect.latHi < bb.minLat || rect.latLo > bb.maxLat) continue;
        const clipped = clipPolygonToRect(copy.ring, rect.lonLo, rect.latLo, rect.lonHi, rect.latHi);
        const w = clipped.length >= 3 ? cosWeightedArea(clipped) : 0;
        if (w > minOmega) {
          const idx = y * width + x;
          weights.set(idx, (weights.get(idx) ?? 0) + w);
        }
      }
    }
  }
  return weights;
}

// 点是否在展开环内（射线法，经度按环展开条带处理；lat/lon 度）。
export function pointInUnwrappedRing(lon, lat, ringUnwrapped) {
  const prepared = prepareRing(ringUnwrapped);
  return pointInPreparedRing(lon, lat, prepared);
}

// 预整理一个环：展开 + 周期副本 + 各副本包围盒，供大量格点求交复用。
const preparedCache = new WeakMap();
export function prepareRing(ringInput) {
  let prepared = preparedCache.get(ringInput);
  if (prepared) return prepared;
  const ring = unwrapRing(ringInput);
  const copies = ringCopies(ring).map(c => ({shift: c.shift, ring: c.ring, bb: ringBBox(c.ring)}));
  prepared = {ring, copies};
  preparedCache.set(ringInput, prepared);
  return prepared;
}

export function pointInPreparedRing(lon, lat, prepared) {
  for (const copy of prepared.copies) {
    const {ring, bb} = copy;
    if (lon < bb.minLon - 1e-9 || lon > bb.maxLon + 1e-9 || lat < bb.minLat - 1e-9 || lat > bb.maxLat + 1e-9) continue;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

// 多边形环的面积加权中心（等经纬平面，用于报告参考；球心由亮度加权给出）。
export function ringCentroidLonLat(ringInput) {
  const ring = unwrapRing(ringInput);
  // 用最大副本（通常即展开环本身）的 cos 加权积分求中心方向。
  const area = cosWeightedArea(ring);
  let sx = 0, sy = 0, sz = 0;
  const steps = 24;
  const bb = ringBBox(ring);
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const lon = bb.minLon + (bb.maxLon - bb.minLon) * i / steps;
      const lat = bb.minLat + (bb.maxLat - bb.minLat) * j / steps;
      if (pointInUnwrappedRing(lon, lat, ring)) {
        const v = lonLatToVec(lon, lat);
        const w = Math.cos(lat * D2R) * (bb.maxLon - bb.minLon) * D2R * (bb.maxLat - bb.minLat) * D2R / (steps * steps);
        sx += v[0] * w; sy += v[1] * w; sz += v[2] * w;
      }
    }
  }
  return { ...vecToLonLat([sx, sy, sz]), areaSr: area };
}
