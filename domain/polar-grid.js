// 源经纬网浮点偏振数据：至少四列，每格存线性总亮度 I 与
// 当地东/北基、转 45° 基的正交检偏差 Q、U。
// 经纬权重、经度回绕、纬度截断与 domain/sampling.js 完全一致。

import {wrap} from './angles.js';
import {spherical} from './longitude.js';
import {footprint, bounds} from './sample-meta.js';
import {normalize} from './vectors.js';
import {
  directionFromLonLat,
  localBasis,
  targetBasis,
  synthesizeTransport,
  withPolarReadings,
} from './polarization.js';

export const POLAR_GRID_FORMAT = 'cube-meridian/polar-grid';
export const POLAR_GRID_VERSION = 1;

/**
 * 创建偏振经纬网。width 必须为 >=4 的整数列；height >=1。
 * channels 可选 {I,Q,U} 为类数组，长度 width*height，用于装入既有数据。
 */
export function createPolarGrid(width, height, channels = null) {
  if (!Number.isInteger(width) || width < 4) {
    throw new Error('偏振源经纬网至少需要 4 列。');
  }
  if (!Number.isInteger(height) || height < 1) {
    throw new Error('偏振源经纬网至少需要 1 行。');
  }
  const count = width * height;
  const grid = {
    format: POLAR_GRID_FORMAT,
    version: POLAR_GRID_VERSION,
    width,
    height,
    I: new Float64Array(count),
    Q: new Float64Array(count),
    U: new Float64Array(count),
  };
  if (channels) {
    for (const name of ['I', 'Q', 'U']) {
      const source = channels[name];
      if (!source || source.length !== count) {
        throw new Error(`偏振通道 ${name} 长度须为 ${count}。`);
      }
      grid[name].set(source);
    }
  }
  return grid;
}

/** 第 (col,row) 格心对应的球面方向（像素中心约定，与 demo/bands 相同）。 */
export function cellCenterDirection(col, row, width, height) {
  const longitude = ((col + 0.5) / width) * 360 - 180;
  const latitude = 90 - ((row + 0.5) / height) * 180;
  return directionFromLonLat(longitude, latitude);
}

function normalizeOptions(options) {
  if (Array.isArray(options)) return {reference: options};
  return options || {};
}

/**
 * 在源经纬网上按任意视线查询 I、Q、U（查询基读数）。
 *
 * options:
 *   reference: 目标水平轴参考向量（与 direction 同框），取其在视线切平面投影；
 *   basis:     直接给定目标基 {h,v}；
 *   省略时使用查询方向的当地东/北基（格心查询因此原样还原该格值）。
 *
 * 双线性邻格沿用原 footprint 权重：经度列按 width 回绕，纬度行截断到边界。
 * 每个邻格以当地 ENU 为存值基，沿短大圆搬到查询视线后再以目标基读值。
 */
export function queryPolarGrid(grid, direction, options = {}) {
  const opts = normalizeOptions(options);
  const d = normalize(direction);
  const target = opts.basis
    ? opts.basis
    : opts.reference
      ? targetBasis(d, opts.reference)
      : (() => {
          const basis = localBasis(d);
          return {h: basis.east, v: basis.north};
        })();

  const {longitude, latitude, u, v} = spherical(d);
  const fp = footprint(u, v, grid.width, grid.height);
  const cells = [];
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const weight = (i ? fp.dx : 1 - fp.dx) * (j ? fp.dy : 1 - fp.dy);
      const col = wrap(fp.x + i, grid.width);
      const row = bounds(fp.y + j, grid.height);
      const index = row * grid.width + col;
      const s = cellCenterDirection(col, row, grid.width, grid.height);
      const basis = localBasis(s);
      cells.push({
        s,
        basis: {h: basis.east, v: basis.north},
        I: grid.I[index],
        Q: grid.Q[index],
        U: grid.U[index],
        w: weight,
        col,
        row,
      });
    }
  }
  const raw = synthesizeTransport(cells, d, target);
  return withPolarReadings(raw, {
    kind: 'polar-grid',
    width: grid.width,
    height: grid.height,
    direction: d,
    longitude,
    latitude,
    targetBasis: target,
  });
}

/** 内置偏振样例：线性 I + 平滑变化的偏振角/偏振度，含高偏振光斑与无偏振区。 */
export function demoPolarGrid(width = 256, height = 128) {
  const grid = createPolarGrid(width, height);
  const TAU = Math.PI * 2;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const u = (col + 0.5) / width;
      const v = (row + 0.5) / height;
      const lon = (u - 0.5) * TAU; // -pi..pi
      const lat = (0.5 - v) * Math.PI; // +pi/2..-pi/2
      const spot = Math.exp(-(((lon - 0.7) / 0.55) ** 2 + ((lat - 0.35) / 0.42) ** 2));
      const band = Math.exp(-(((lat + 0.12) / 0.55) ** 2));
      const unpolarizedPatch = Math.exp(-(((lon + 1.25) / 0.28) ** 2 + ((lat - 0.18) / 0.22) ** 2));
      const I = Math.max(0.05, 0.52 + 0.2 * Math.cos(lon) * Math.cos(lat) + 0.16 * spot);
      let p = Math.min(0.85, 0.1 + 0.55 * spot + 0.22 * band);
      if (unpolarizedPatch > 0.5) p *= Math.max(0, 1 - unpolarizedPatch);
      const psi = 0.9 * lon + 0.5 * Math.sin(3 * lat) + 0.45 * spot; // 偏振轴角（东→北）
      const index = row * width + col;
      grid.I[index] = I;
      grid.Q[index] = p * I * Math.cos(2 * psi);
      grid.U[index] = p * I * Math.sin(2 * psi);
    }
  }
  return grid;
}

/** 序列化为可 JSON 化的普通对象（Float64Array 展开为数组，数值逐位保留）。 */
export function encodePolarGrid(grid) {
  return {
    format: POLAR_GRID_FORMAT,
    version: POLAR_GRID_VERSION,
    width: grid.width,
    height: grid.height,
    I: Array.from(grid.I),
    Q: Array.from(grid.Q),
    U: Array.from(grid.U),
  };
}

/** 从 JSON 对象还原偏振经纬网并校验形状。 */
export function decodePolarGrid(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('偏振经纬网文件内容无效。');
  const width = doc.width;
  const height = doc.height;
  if (!Number.isInteger(width) || width < 4) throw new Error('偏振经纬网至少需要 4 列。');
  if (!Number.isInteger(height) || height < 1) throw new Error('偏振经纬网行数无效。');
  const count = width * height;
  for (const name of ['I', 'Q', 'U']) {
    const channel = doc[name];
    if (!Array.isArray(channel) || channel.length !== count) {
      throw new Error(`偏振通道 ${name} 须为长度 ${count} 的数组。`);
    }
    if (channel.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
      throw new Error(`偏振通道 ${name} 含非有限数值。`);
    }
  }
  return createPolarGrid(width, height, {I: doc.I, Q: doc.Q, U: doc.U});
}

export function serializePolarGrid(grid) {
  return JSON.stringify(encodePolarGrid(grid));
}

export function parsePolarGrid(text) {
  return decodePolarGrid(JSON.parse(text));
}
