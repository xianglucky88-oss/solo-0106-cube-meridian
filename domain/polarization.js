// 浮点偏振核心：球面方向、目标基、短大圆搬移与 Stokes 合成。
//
// 坐标约定（与 domain/longitude.js、domain/faces.js 一致）：
//   +Y 为北/天顶，+Z 为经度 0 的正前方向，+X 为经度 +90 的东方向。
//   方向 d(λ,φ) = [cosφ sinλ, sinφ, cosφ cosλ]。
//   当地东基 e = [cosλ, 0, -sinλ]，北基 n = d × e。
//   极点处经度取零（atan2(0,0) 亦为 0），基仍由零经度图表给出。
//
// Stokes 约定（线性偏振，与“正交检偏差”一致）：
//   I 为线性总亮度；Q = I(东向检偏) - I(北向检偏)；
//   U = I(45°) - I(135°)。检偏轴相对目标水平轴 h 朝另一轴 v 转 α 时，
//   理想检偏读数为 A(α) = (I + Q cos2α + U sin2α) / 2。
//
// 合成规则：每个参与格携带自己的读值基（源经纬网为当地 ENU，
// 六面浮点件为该面像素的面图横轴投影基），沿 from→to 的短大圆旋转
// 搬移到查询视线，再按查询目标基读值，最后沿用原双线性权重加权。

import {dot, normalize} from './vectors.js';

export {dot, normalize} from './vectors.js';

export const PROJECTION_EPS = 1e-12;
export const HULL_TOLERANCE = 0.001;

export class PolarBasisError extends Error {
  constructor(message = '参考方向在视线切平面上的投影为零，请另选参考方向。', code = 'ZERO_PROJECTION') {
    super(message);
    this.name = 'PolarBasisError';
    this.code = code;
  }
}

export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = v => Math.hypot(v[0], v[1], v[2]);
export const scale = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const DEG = Math.PI / 180;

/** 由经度（度，+ 向东）、纬度（度，+ 向北）构造单位方向。 */
export function directionFromLonLat(longitudeDeg, latitudeDeg) {
  const lon = longitudeDeg * DEG;
  const lat = latitudeDeg * DEG;
  return [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
}

/**
 * 方向 d 处的当地东、北单位基。极点（|y|≈1）按零经度取图表基。
 * 返回 {east, north}，满足 east × north = d、north = d × east。
 */
export function localBasis(direction) {
  const d = normalize(direction);
  const atPole = Math.abs(d[1]) >= 1 - 1e-14 || (d[0] === 0 && d[2] === 0);
  const lon = atPole ? 0 : Math.atan2(d[0], d[2]);
  const east = normalize([Math.cos(lon), 0, -Math.sin(lon)]);
  const north = normalize(cross(d, east));
  return {east, north};
}

/** 参考轴 reference 在视线 d 切平面上的投影向量（未归一化）。 */
export function tangentProjection(direction, reference) {
  const d = normalize(direction);
  const r = reference;
  return sub(r, scale(d, dot(r, d)));
}

/**
 * 查询目标基：h = 面图横轴（或场馆参考方向）在视线切平面的投影并归一化；
 * v = 视线叉乘水平轴，即 v = d × h。三者满足 h × v = d。
 * 投影长度为零时抛出 PolarBasisError，由界面提示另选参考方向。
 */
export function targetBasis(direction, reference) {
  const d = normalize(direction);
  const projected = tangentProjection(d, reference);
  const projectionLength = length(projected);
  if (!Number.isFinite(projectionLength) || projectionLength <= PROJECTION_EPS) {
    throw new PolarBasisError();
  }
  const h = scale(projected, 1 / projectionLength);
  const v = normalize(cross(d, h));
  return {h, v, projectionLength};
}

function rodrigues(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1 - c)));
}

/**
 * 短大圆旋转 R：把单位方向 from 沿最短大圆弧搬到 to。
 * 返回作用于任意向量的函数（该旋转即沿大圆的平行搬移）。
 * 参与格与查询方向相距不超过一个经纬格，不会出现对径；对径时给任意半周转。
 */
export function shortArcRotation(from, to) {
  const f = normalize(from);
  const t = normalize(to);
  const c = clamp(dot(f, t), -1, 1);
  const axis = cross(f, t);
  const axisLength = length(axis);
  if (axisLength > 1e-14) {
    const axisUnit = scale(axis, 1 / axisLength);
    const angle = Math.acos(c);
    return vector => rodrigues(vector, axisUnit, angle);
  }
  if (c >= 0) return vector => vector.slice();
  const fallback = Math.abs(f[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const axisUnit = normalize(cross(f, fallback));
  return vector => rodrigues(vector, axisUnit, Math.PI);
}

/**
 * 参考基绕视线转过 β（源基第一轴相对目标 h 朝 v 的夹角）时，
 * Stokes (Q,U) 的变换：Q' = Q cos2β − U sin2β；U' = Q sin2β + U cos2β。
 */
export function rotateStokes(Q, U, betaRadians) {
  const c2 = Math.cos(2 * betaRadians);
  const s2 = Math.sin(2 * betaRadians);
  return [Q * c2 - U * s2, Q * s2 + U * c2];
}

/** 理想线性检偏器在角度 angleDeg（自 h 朝 v 计量）处的读数。 */
export function analyzerReading(I, Q, U, angleDeg = 0) {
  const a = angleDeg * DEG;
  return 0.5 * (I + Q * Math.cos(2 * a) + U * Math.sin(2 * a));
}

/** 四个正交/45° 检偏通道读数，用于核对 Q、U 的定义。 */
export function analyzerQuadrants(I, Q, U) {
  return {
    east: analyzerReading(I, Q, U, 0),
    north: analyzerReading(I, Q, U, 90),
    diag45: analyzerReading(I, Q, U, 45),
    diag135: analyzerReading(I, Q, U, 135),
  };
}

/** 偏振角（AoLP），度，范围 (−90, 90]，自目标 h 朝 v 计量。 */
export function polarizationAngleDeg(Q, U) {
  return 0.5 * Math.atan2(U, Q) / DEG;
}

/** 线偏振度 P/I；I 非正时返回 0（数据本身不做物理截断）。 */
export function degreeOfPolarization(I, Q, U) {
  return I > 1e-15 ? Math.hypot(Q, U) / I : 0;
}

/**
 * 把一个参与格的读值沿短大圆搬到查询方向，并在目标基下读值。
 * cell: {s: 格方向, basis: {h,v} 存值所用基（切平面单位向量）, I, Q, U}
 * target: queryPolar... 用 targetBasis 得到的 {h,v}。
 * 返回搬到查询基后的 (I,Q,U) 与基转角 beta。
 */
export function transportReading(cell, direction, target) {
  const rotate = shortArcRotation(cell.s, direction);
  const transportedH = rotate(cell.basis.h);
  const transportedV = rotate(cell.basis.v);
  const beta = Math.atan2(dot(transportedH, target.v), dot(transportedH, target.h));
  const [Q, U] = rotateStokes(cell.Q, cell.U, beta);
  return {
    I: cell.I,
    Q,
    U,
    beta,
    transportedBasis: {h: transportedH, v: transportedV},
  };
}

/**
 * 统一合成：对所有参与格逐格搬移到查询基，再以给定权重加权。
 * 权重非负且和为 1（原双线性权重），故结果必为各格“搬到查询方向后
 * 的三元组 (I,Q,U)”的凸组合，落在其共同凸包内。
 */
export function synthesizeTransport(cells, direction, target) {
  let I = 0;
  let Q = 0;
  let U = 0;
  const parts = [];
  for (const cell of cells) {
    const moved = transportReading(cell, direction, target);
    const weight = Number.isFinite(cell.w) ? cell.w : 1;
    I += weight * moved.I;
    Q += weight * moved.Q;
    U += weight * moved.U;
    parts.push({
      weight,
      I: moved.I,
      Q: moved.Q,
      U: moved.U,
      beta: moved.beta,
      col: cell.col,
      row: cell.row,
      face: cell.face,
    });
  }
  return {I, Q, U, parts};
}

/** 给原始合成结果附上角度/偏振度等派生读数。 */
export function withPolarReadings(raw, extra = {}) {
  return {
    I: raw.I,
    Q: raw.Q,
    U: raw.U,
    angle: polarizationAngleDeg(raw.Q, raw.U),
    degree: degreeOfPolarization(raw.I, raw.Q, raw.U),
    parts: raw.parts,
    ...extra,
  };
}

/**
 * 点是否落在顶点集的凸包内（小顶点集、容差 tol）。
 * 枚举过三个顶点的平面：若该平面是支撑平面（所有顶点同侧），
 * 则要求查询点也在凸包一侧。用于校验 0.001 凸包容差条款。
 */
export function withinConvexHull(point, vertices, tol = HULL_TOLERANCE) {
  const p = point;
  const pts = vertices;
  if (pts.length === 0) return false;
  if (pts.length === 1) return length(sub(p, pts[0])) <= tol;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      for (let k = j + 1; k < pts.length; k++) {
        const normal = cross(sub(pts[j], pts[i]), sub(pts[k], pts[i]));
        const nl = length(normal);
        if (nl <= 1e-14) continue;
        const n = scale(normal, 1 / nl);
        const d = dot(n, pts[i]);
        let positive = 0;
        let negative = 0;
        for (const q of pts) {
          const side = dot(n, q) - d;
          if (side > tol) positive++;
          else if (side < -tol) negative++;
        }
        if (positive && negative) continue; // 非支撑平面
        const sideP = dot(n, p) - d;
        if (negative === 0 && sideP < -tol) return false;
        if (positive === 0 && sideP > tol) return false;
      }
    }
  }
  return true;
}

/** 一组搬到查询基后的参与格三元组的逐分量最小/最大（凸包的轴对齐界）。 */
export function transportedBounds(parts) {
  const bounds3 = [
    {lo: Infinity, hi: -Infinity},
    {lo: Infinity, hi: -Infinity},
    {lo: Infinity, hi: -Infinity},
  ];
  for (const part of parts) {
    [part.I, part.Q, part.U].forEach((value, c) => {
      bounds3[c].lo = Math.min(bounds3[c].lo, value);
      bounds3[c].hi = Math.max(bounds3[c].hi, value);
    });
  }
  return bounds3;
}
