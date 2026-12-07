// 六面浮点偏振件：把源经纬网按既有立方体约定（faces/projection/rotation）
// 重投影为六张 size×size 的 I/Q/U 浮点面；导出的六面件可脱离源经纬网
// 重新打开，并按任意视线用同一套“短大圆搬移 + 目标基读值 + 双线性权重”
// 规则查询 I、Q、U 与检偏读数。

import {faces} from './faces.js';
import {direction, locate} from './projection.js';
import {coordinate} from './grid.js';
import {orientation} from './rotation.js';
import {raster, set} from './raster.js';
import {cellOrigin} from './layout.js';
import {footprint, bounds} from './sample-meta.js';
import {normalize, dot} from './vectors.js';
import {
  targetBasis,
  synthesizeTransport,
  withPolarReadings,
  clamp,
} from './polarization.js';
import {queryPolarGrid, decodePolarGrid, POLAR_GRID_FORMAT} from './polar-grid.js';

export const POLAR_CUBE_FORMAT = 'cube-meridian/polar-faces';
export const POLAR_CUBE_VERSION = 1;
export const POLAR_FACE_IDS = Object.keys(faces);

function finiteSettings(settings = {}) {
  return {
    yaw: Number.isFinite(settings.yaw) ? settings.yaw : 0,
    pitch: Number.isFinite(settings.pitch) ? settings.pitch : 0,
    roll: Number.isFinite(settings.roll) ? settings.roll : 0,
  };
}

/** 面内像素 (x,y) 格心对应的立方体框架视线（未按姿态旋转）。 */
export function facePixelDirection(faceId, x, y, size) {
  return direction(faceId, coordinate(x, size), coordinate(y, size));
}

/** 面内某像素格心的存值基：面图横轴在该视线切平面的投影 + 视线叉乘横轴。 */
export function facePixelBasis(faceId, x, y, size) {
  const d = facePixelDirection(faceId, x, y, size);
  return targetBasis(d, faces[faceId].right);
}

/**
 * 渲染单个面的浮点偏振通道。
 * orient 为 rotation.orientation(settings) 返回的“立方体系→源经纬网系”旋转；
 * 视线与面图横轴参考都经同一旋转，故改姿态时方向与偏振基同转。
 */
export function renderPolarFace(grid, faceId, size, orient = v => v) {
  const count = size * size;
  const tile = {
    I: new Float64Array(count),
    Q: new Float64Array(count),
    U: new Float64Array(count),
  };
  const referenceAxis = orient(faces[faceId].right);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const U = coordinate(x, size);
      const V = coordinate(y, size);
      const world = direction(faceId, U, V);
      const sourceDirection = orient(world);
      const reading = queryPolarGrid(grid, sourceDirection, {reference: referenceAxis});
      const index = y * size + x;
      tile.I[index] = reading.I;
      tile.Q[index] = reading.Q;
      tile.U[index] = reading.U;
    }
  }
  return tile;
}

/** 由源偏振经纬网构建六面浮点偏振件。 */
export function buildPolarCube(grid, settings = {}) {
  const size = settings.size ?? 96;
  if (!Number.isInteger(size) || size < 1 || size > 1024) {
    throw new Error('偏振面边长须为 1–1024 的整数。');
  }
  const attitude = finiteSettings(settings);
  const orient = orientation(attitude);
  const cube = {
    format: POLAR_CUBE_FORMAT,
    version: POLAR_CUBE_VERSION,
    size,
    settings: attitude,
    faces: {},
  };
  for (const faceId of POLAR_FACE_IDS) {
    cube.faces[faceId] = renderPolarFace(grid, faceId, size, orient);
  }
  return cube;
}

/** 把六面浮点件序列化为 JSON 安全对象。 */
export function encodePolarCube(cube) {
  const encodedFaces = {};
  for (const faceId of POLAR_FACE_IDS) {
    const tile = cube.faces[faceId];
    if (!tile) throw new Error(`六面浮点件缺少面 ${faceId}。`);
    encodedFaces[faceId] = {
      I: Array.from(tile.I),
      Q: Array.from(tile.Q),
      U: Array.from(tile.U),
    };
  }
  return {
    format: POLAR_CUBE_FORMAT,
    version: POLAR_CUBE_VERSION,
    size: cube.size,
    settings: cube.settings || {yaw: 0, pitch: 0, roll: 0},
    faces: encodedFaces,
  };
}

/** 从 JSON 对象还原六面浮点件并校验。 */
export function decodePolarCube(doc) {
  if (!doc || typeof doc !== 'object') throw new Error('六面浮点偏振件内容无效。');
  if (doc.format !== POLAR_CUBE_FORMAT) {
    throw new Error('不是 cube-meridian/polar-faces 六面浮点件。');
  }
  const size = doc.size;
  if (!Number.isInteger(size) || size < 1 || size > 1024) {
    throw new Error('六面浮点件面边长无效。');
  }
  const count = size * size;
  const cube = {
    format: POLAR_CUBE_FORMAT,
    version: POLAR_CUBE_VERSION,
    size,
    settings: finiteSettings(doc.settings || {}),
    faces: {},
  };
  for (const faceId of POLAR_FACE_IDS) {
    const face = doc.faces && doc.faces[faceId];
    if (!face) throw new Error(`六面浮点件缺少面 ${faceId}。`);
    const tile = {};
    for (const name of ['I', 'Q', 'U']) {
      const channel = face[name];
      if (!Array.isArray(channel) || channel.length !== count) {
        throw new Error(`面 ${faceId} 的偏振通道 ${name} 须为长度 ${count} 的数组。`);
      }
      if (channel.some(value => typeof value !== 'number' || !Number.isFinite(value))) {
        throw new Error(`面 ${faceId} 的通道 ${name} 含非有限数值。`);
      }
      tile[name] = Float64Array.from(channel);
    }
    cube.faces[faceId] = tile;
  }
  return cube;
}

export function serializePolarCube(cube) {
  return JSON.stringify(encodePolarCube(cube));
}

export function parsePolarCube(text) {
  return decodePolarCube(JSON.parse(text));
}

/** 自动识别偏振经纬网或六面浮点件 JSON 文本。 */
export function parsePolarDocument(text) {
  const doc = JSON.parse(text);
  if (doc && doc.format === POLAR_CUBE_FORMAT) return {kind: 'cube', value: decodePolarCube(doc)};
  if (doc && doc.format === POLAR_GRID_FORMAT) return {kind: 'grid', value: decodePolarGrid(doc)};
  throw new Error('无法识别的偏振文件格式（应为偏振经纬网或六面浮点件 JSON）。');
}

function resolveQueryBasis(d, faceId, options) {
  if (options.basis) return options.basis;
  if (options.reference) return targetBasis(d, options.reference);
  return targetBasis(d, faces[faceId].right);
}

/**
 * 查询六面件中指定面的平面坐标 (U,V)（U 向右、V 向下，范围约 [-1,1]）。
 * 面内双线性权重沿用 footprint；面边界行列截断（不跨面回绕）。
 * 四个邻格各自携带像素格心的面图投影基，沿短大圆搬到查询视线后读入
 * 查询目标基（默认仍用该面横轴投影；可传 reference 场馆参考方向覆盖）。
 */
export function queryPolarFaceTile(cube, faceId, U, V, options = {}) {
  if (!cube.faces[faceId]) throw new Error(`未知方盒面：${faceId}`);
  const size = cube.size;
  const tile = cube.faces[faceId];
  const d = normalize(direction(faceId, U, V));
  const basis = resolveQueryBasis(d, faceId, options);

  const uTexture = (U + 1) / 2;
  const vTexture = (V + 1) / 2;
  const fp = footprint(uTexture, vTexture, size, size);
  const cells = [];
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const weight = (i ? fp.dx : 1 - fp.dx) * (j ? fp.dy : 1 - fp.dy);
      const col = bounds(fp.x + i, size);
      const row = bounds(fp.y + j, size);
      const index = row * size + col;
      const s = facePixelDirection(faceId, col, row, size);
      const storedBasis = facePixelBasis(faceId, col, row, size);
      cells.push({
        s,
        basis: storedBasis,
        I: tile.I[index],
        Q: tile.Q[index],
        U: tile.U[index],
        w: weight,
        col,
        row,
        face: faceId,
      });
    }
  }
  const raw = synthesizeTransport(cells, d, basis);
  return withPolarReadings(raw, {
    kind: 'polar-cube-face',
    face: faceId,
    u: U,
    v: V,
    size,
    direction: d,
    targetBasis: basis,
  });
}

/**
 * 仅靠重开的六面浮点件，按任意单位视线查询：先用既有 locate 归属面，
 * 再在该面浮点格上做搬移合成。options 同 queryPolarFaceTile。
 */
export function queryPolarCube(cube, directionVector, options = {}) {
  const d = normalize(directionVector);
  const located = locate(d);
  return queryPolarFaceTile(cube, located.face, located.u, located.v, options);
}

/**
 * 六面偏振十字的显示光栅：色相一致=偏振轴角（180° 周期），
 * 饱和度=偏振度，明度=线性 I。外围空槽透明，布局与 strip.cross 相同。
 */
export function polarVisualRaster(cube) {
  const size = cube.size;
  const image = raster(4 * size, 3 * size);
  for (const faceId of POLAR_FACE_IDS) {
    const [originX, originY] = cellOrigin(faceId, size);
    const tile = cube.faces[faceId];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const index = y * size + x;
        const I = tile.I[index];
        const Q = tile.Q[index];
        const U = tile.U[index];
        const axis = ((Math.atan2(U, Q) / 2) % Math.PI + Math.PI) % Math.PI;
        const hue = axis / Math.PI; // 0..1 映射到 HSL 0..360
        const p = clamp(Math.hypot(Q, U) / Math.max(Math.abs(I), 1e-9), 0, 1);
        const lightness = clamp(0.1 + 0.78 * clamp(I, 0, 1), 0.05, 0.92);
        const [r, g, b] = hslToRgb(hue, p * 0.95, lightness);
        set(image, originX + x, originY + y, [r, g, b, 255]);
      }
    }
  }
  return image;
}

/** 源偏振经纬网的显示光栅（同样的偏振伪彩）。 */
export function polarGridVisualRaster(grid) {
  const image = raster(grid.width, grid.height);
  for (let row = 0; row < grid.height; row++) {
    for (let col = 0; col < grid.width; col++) {
      const index = row * grid.width + col;
      const I = grid.I[index];
      const Q = grid.Q[index];
      const U = grid.U[index];
      const axis = ((Math.atan2(U, Q) / 2) % Math.PI + Math.PI) % Math.PI;
      const hue = axis / Math.PI;
      const p = clamp(Math.hypot(Q, U) / Math.max(Math.abs(I), 1e-9), 0, 1);
      const lightness = clamp(0.1 + 0.78 * clamp(I, 0, 1), 0.05, 0.92);
      const [r, g, b] = hslToRgb(hue, p * 0.95, lightness);
      set(image, col, row, [r, g, b, 255]);
    }
  }
  return image;
}

function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = hue2rgb(p, q, h + 1 / 3);
  const g = hue2rgb(p, q, h);
  const b = hue2rgb(p, q, h - 1 / 3);
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

// 供校验/界面使用的小工具：查询方向与参考是否会触发零投影。
export function referenceProjection(directionVector, reference) {
  const d = normalize(directionVector);
  return dot(reference, d);
}
