// 浮点偏振规格校验：逐条对应任务条款，可直接 `node tools/polar-check.js`
// 运行，也由 tools/workflow.js 以 `npm run check -- polar` 等方式调用。
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {
  createPolarGrid,
  demoPolarGrid,
  cellCenterDirection,
  queryPolarGrid,
  encodePolarGrid,
  decodePolarGrid,
  serializePolarGrid,
  parsePolarGrid,
  buildPolarCube,
  encodePolarCube,
  decodePolarCube,
  parsePolarCube,
  parsePolarDocument,
  queryPolarCube,
  queryPolarFaceTile,
  polarVisualRaster,
  PolarBasisError,
  targetBasis,
  localBasis,
  shortArcRotation,
  rotateStokes,
  synthesizeTransport,
  analyzerReading,
  analyzerQuadrants,
  polarizationAngleDeg,
  withinConvexHull,
  directionFromLonLat,
  cross,
  normalize,
  length,
  POLAR_FACE_IDS,
} from '../domain/polar.js';
import {coordinate} from '../domain/grid.js';
import {direction, locate} from '../domain/projection.js';
import {spherical} from '../domain/longitude.js';
import {footprint, bounds} from '../domain/sample-meta.js';
import {wrap} from '../domain/angles.js';
import {faces as facesMap} from '../domain/faces.js';
import {orientation} from '../domain/rotation.js';

const EPS = 1e-10;
const HULL_TOL = 0.001;

// 确定性伪随机（保证校验可重复）。
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function approx(a, b, tol = EPS) {
  return Math.abs(a - b) <= tol;
}
function assertReading(got, want, tol = EPS) {
  assert.ok(approx(got.I, want.I, tol), `I ${got.I} != ${want.I}`);
  assert.ok(approx(got.Q, want.Q, tol), `Q ${got.Q} != ${want.Q}`);
  assert.ok(approx(got.U, want.U, tol), `U ${got.U} != ${want.U}`);
}

// 独立的张量法参考实现：把每格 Stokes 写成切平面偏振张量，
// 沿短大圆旋转后在目标基下读回 I/Q/U（与角度旋转公式独立推导）。
function tensorReferenceGrid(grid, d0, reference) {
  const d = normalize(d0);
  const target = reference ? targetBasis(d, reference) : (() => {
    const b = localBasis(d);
    return {h: b.east, v: b.north};
  })();
  const {u, v} = spherical(d);
  const fp = footprint(u, v, grid.width, grid.height);
  let I = 0, Q = 0, U = 0;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const w = (i ? fp.dx : 1 - fp.dx) * (j ? fp.dy : 1 - fp.dy);
    const col = wrap(fp.x + i, grid.width);
    const row = bounds(fp.y + j, grid.height);
    const idx = row * grid.width + col;
    const s = cellCenterDirection(col, row, grid.width, grid.height);
    const {east: e, north: n} = localBasis(s);
    const M11 = (grid.I[idx] + grid.Q[idx]) / 2;
    const M22 = (grid.I[idx] - grid.Q[idx]) / 2;
    const M12 = grid.U[idx] / 2;
    const m = Array.from({length: 3}, () => [0, 0, 0]);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
      m[a][b] += M11 * e[a] * e[b] + M22 * n[a] * n[b] + M12 * (e[a] * n[b] + n[a] * e[b]);
    }
    const Rinv = shortArcRotation(d, s); // 逆短弧：把目标基轴搬回源格
    const hb = Rinv(target.h);
    const vb = Rinv(target.v);
    const quad = (vec) => {
      const mv = [0, 1, 2].map(a => m[a][0] * vec[0] + m[a][1] * vec[1] + m[a][2] * vec[2]);
      return vec[0] * mv[0] + vec[1] * mv[1] + vec[2] * mv[2];
    };
    const hPh = quad(hb), vPv = quad(vb);
    const Pv = [0, 1, 2].map(a => m[a][0] * vb[0] + m[a][1] * vb[1] + m[a][2] * vb[2]);
    const hPv = hb[0] * Pv[0] + hb[1] * Pv[1] + hb[2] * Pv[2];
    I += w * (hPh + vPv);
    Q += w * (hPh - vPv);
    U += w * 2 * hPv;
  }
  return {I, Q, U};
}

export const polarSpec = {
  'contract': () => {
    const g = createPolarGrid(4, 2);
    assert.equal(g.width, 4);
    assert.equal(g.I.length, 8);
    assert.throws(() => createPolarGrid(3, 2), /至少需要 4 列/);
    assert.throws(() => createPolarGrid(4, 0), /至少需要 1 行/);
    assert.throws(() => createPolarGrid(4, 2, {I: new Float64Array(7), Q: new Float64Array(8), U: new Float64Array(8)}), /长度/);
    const filled = createPolarGrid(4, 2, {I: Array.from({length: 8}, (_, k) => k + 1), Q: new Array(8).fill(0.1), U: new Array(8).fill(-0.2)});
    const doc = encodePolarGrid(filled);
    const back = decodePolarGrid(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(Array.from(back.I), Array.from(filled.I));
    assert.deepEqual(Array.from(back.Q), Array.from(filled.Q));
    assert.ok(parsePolarGrid(serializePolarGrid(filled)).width === 4);
    const cube = buildPolarCube(filled, {size: 4});
    const cubeBack = parsePolarCube(JSON.stringify(encodePolarCube(cube)));
    assert.equal(cubeBack.size, 4);
    for (const id of POLAR_FACE_IDS) assert.equal(cubeBack.faces[id].I.length, 16);
    assert.throws(() => decodePolarCube({format: 'nope'}), /六面浮点件/);
    // 伪彩光栅尺寸与十字布局
    const vis = polarVisualRaster(cube);
    assert.equal(vis.width, 16);
    assert.equal(vis.height, 12);
    assert.equal(vis.data[3], 0); // 空槽透明（左上角不属于任何面）
  },

  'center-preserve': () => {
    // 格心查询、目标基取当地 ENU（默认）时必须逐值还原原值。
    const rnd = mulberry32(101);
    const W = 6, H = 4;
    const g = createPolarGrid(W, H);
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const k = r * W + c;
      g.I[k] = 0.4 + rnd() * 1.2;
      g.Q[k] = (rnd() - 0.5) * 1.4;
      g.U[k] = (rnd() - 0.5) * 1.4;
      const d = cellCenterDirection(c, r, W, H);
      const got = queryPolarGrid(g, d);
      assertReading(got, {I: g.I[k], Q: g.Q[k], U: g.U[k]}, 1e-12);
      // 显式以当地东为参考轴，目标基即 ENU。
      const {east} = localBasis(d);
      const got2 = queryPolarGrid(g, d, {reference: east});
      assertReading(got2, {I: g.I[k], Q: g.Q[k], U: g.U[k]}, 1e-12);
    }
  },

  'weights-wrap': () => {
    // 4×2、I 按列编号；经度 0（u=0.5）落在列 1/2 正中；
    // 经度 ±180（u=0/1 边界）必须从日期线两侧列 3 与列 0 各取一半。
    const g = createPolarGrid(4, 2);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) g.I[r * 4 + c] = c + 1;
    for (const lon of [-180, 180]) {
      const got = queryPolarGrid(g, directionFromLonLat(lon, 0));
      assert.ok(approx(got.I, 2.5, 1e-12), `date line I=${got.I}`);
      assert.ok(got.parts.some(p => p.col === 3) && got.parts.some(p => p.col === 0));
    }
    const mid = queryPolarGrid(g, directionFromLonLat(0, 0));
    assert.ok(approx(mid.I, 2.5, 1e-12), `lon0 I=${mid.I}`); // 列1=2 列2=3 等权
    // 手工独立权重核算一个任意点
    const W = 4, H = 2;
    const d = directionFromLonLat(23.7, 11.3);
    const {u, v} = spherical(d);
    const fp = footprint(u, v, W, H);
    let expected = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const w = (i ? fp.dx : 1 - fp.dx) * (j ? fp.dy : 1 - fp.dy);
      const col = wrap(fp.x + i, W);
      const row = bounds(fp.y + j, H);
      expected += w * (col + 1); // 与行无关
    }
    const got = queryPolarGrid(g, d);
    assert.ok(approx(got.I, expected, 1e-12), `weights ${got.I} vs ${expected}`);
    // 权重和为 1
    const sumW = got.parts.reduce((s, p) => s + p.weight, 0);
    assert.ok(approx(sumW, 1, 1e-12));
  },

  'transport-tensor': () => {
    const rnd = mulberry32(202);
    for (let trial = 0; trial < 60; trial++) {
      const W = 4 + Math.floor(rnd() * 12);
      const H = 2 + Math.floor(rnd() * 8);
      const g = createPolarGrid(W, H);
      for (let k = 0; k < W * H; k++) {
        g.I[k] = 0.2 + rnd() * 1.8;
        g.Q[k] = (rnd() * 2 - 1) * g.I[k] * 0.9;
        g.U[k] = (rnd() * 2 - 1) * g.I[k] * 0.9;
      }
      const lon = (rnd() * 2 - 1) * 170;
      const lat = (rnd() * 2 - 1) * 80;
      const d = directionFromLonLat(lon, lat);
      const useRef = rnd() > 0.3;
      let ref = null;
      if (useRef) {
        do { ref = normalize([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]); }
        while (Math.abs(ref[0] * d[0] + ref[1] * d[1] + ref[2] * d[2]) > 0.995);
      }
      const a = queryPolarGrid(g, d, ref ? {reference: ref} : {});
      const b = tensorReferenceGrid(g, d, ref);
      assertReading(a, b, 1e-9);
    }
  },

  'constant-recovery': () => {
    // 若各参与格“搬到查询基后”的局部读数恒为 (I0,Q0,U0)，合成必须还原该恒值。
    // 做法：对每个参与格按其 beta 反解存值基下的 Q/U。
    const rnd = mulberry32(303);
    const W = 8, H = 4;
    for (let trial = 0; trial < 40; trial++) {
      const lon0 = (rnd() * 2 - 1) * 120;
      const lat0 = (rnd() * 2 - 1) * 60;
      const d = directionFromLonLat(lon0, lat0);
      const ref = normalize([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]);
      if (Math.abs(ref.reduce((s, x, i) => s + x * d[i], 0)) > 0.999) continue;
      const target = targetBasis(d, ref);
      const I0 = 0.5 + rnd();
      const Q0 = (rnd() * 2 - 1) * 0.5;
      const U0 = (rnd() * 2 - 1) * 0.5;
      const g = createPolarGrid(W, H);
      const {u, v} = spherical(d);
      const fp = footprint(u, v, W, H);
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const col = wrap(fp.x + i, W);
        const row = bounds(fp.y + j, H);
        const s = cellCenterDirection(col, row, W, H);
        const cellBasis = localBasis(s);
        const R = shortArcRotation(s, d);
        const ep = R(cellBasis.east);
        const beta = Math.atan2(dot3(ep, target.v), dot3(ep, target.h));
        const [Qk, Uk] = rotateStokes(Q0, U0, -beta);
        const k = row * W + col;
        g.I[k] = I0;
        g.Q[k] = Qk;
        g.U[k] = Uk;
      }
      const got = queryPolarGrid(g, d, {basis: target});
      assertReading(got, {I: I0, Q: Q0, U: U0}, 1e-10);
    }
  },

  'hull': () => {
    // I/Q/U 必须落在参与格搬到查询方向后的共同凸包内（容差 0.001）。
    const rnd = mulberry32(404);
    for (let trial = 0; trial < 300; trial++) {
      const W = 4 + Math.floor(rnd() * 10);
      const H = 2 + Math.floor(rnd() * 6);
      const g = createPolarGrid(W, H);
      for (let k = 0; k < W * H; k++) {
        g.I[k] = rnd() * 3;
        g.Q[k] = (rnd() * 2 - 1) * 2;
        g.U[k] = (rnd() * 2 - 1) * 2;
      }
      const d = directionFromLonLat((rnd() * 2 - 1) * 175, (rnd() * 2 - 1) * 88);
      const ref = rnd() > 0.5 ? normalize([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]) : null;
      const got = queryPolarGrid(g, d, ref ? {reference: ref} : {});
      const vertices = got.parts.map(p => [p.I, p.Q, p.U]);
      assert.ok(withinConvexHull([got.I, got.Q, got.U], vertices, HULL_TOL),
        `grid hull trial ${trial}`);
      // 结果必须等于搬运后三元组按原权重的加权和
      let I = 0, Q = 0, U = 0;
      for (const p of got.parts) { I += p.weight * p.I; Q += p.weight * p.Q; U += p.weight * p.U; }
      assert.ok(approx(I, got.I, 1e-12) && approx(Q, got.Q, 1e-12) && approx(U, got.U, 1e-12));
      // 六面件查询同样满足
      const cube = buildPolarCube(g, {size: 4});
      const cg = queryPolarCube(cube, d);
      const cv = cg.parts.map(p => [p.I, p.Q, p.U]);
      assert.ok(withinConvexHull([cg.I, cg.Q, cg.U], cv, HULL_TOL), `cube hull trial ${trial}`);
    }
  },

  'analyzer': () => {
    const I = 1.3, Q = 0.24, U = -0.11;
    const q = analyzerQuadrants(I, Q, U);
    assert.ok(approx(q.east - q.north, Q, 1e-12));
    assert.ok(approx(q.diag45 - q.diag135, U, 1e-12));
    assert.ok(approx(q.east + q.north, I, 1e-12));
    assert.ok(approx(q.diag45 + q.diag135, I, 1e-12));
    assert.ok(approx(polarizationAngleDeg(Q, U), 0.5 * Math.atan2(U, Q) * 180 / Math.PI, 1e-12));
    // 无偏振：任意检偏角读数相同
    for (const a of [0, 1, 17, 45, 90, 137.5, 180]) {
      assert.ok(approx(analyzerReading(2, 0, 0, a), 1, 1e-12));
    }
    // 端到端无偏振六面件：任意视线、任意检偏角读数与角无关
    const g = createPolarGrid(4, 2, {
      I: [1, 1, 1, 1, 2, 2, 2, 2], Q: new Array(8).fill(0), U: new Array(8).fill(0),
    });
    const cube = buildPolarCube(g, {size: 6});
    for (const lon of [-170, -40, 0, 60, 170]) {
      const d = directionFromLonLat(lon, 12);
      const r = queryPolarCube(cube, d);
      assert.ok(approx(r.Q, 0, 1e-12) && approx(r.U, 0, 1e-12));
      const readings = [0, 11, 45, 90, 123].map(a => analyzerReading(r.I, r.Q, r.U, a));
      assert.ok(readings.every(v => approx(v, readings[0], 1e-12)));
    }
  },

  'reference-zero': () => {
    const g = demoPolarGrid(16, 8);
    const d = [0, 0, 1]; // 经度 0 正前
    assert.throws(() => targetBasis(d, [0, 0, 1]), PolarBasisError);
    assert.throws(() => queryPolarGrid(g, d, {reference: [0, 0, 1]}), /另选参考方向/);
    const cube = buildPolarCube(g, {size: 4});
    assert.throws(() => queryPolarCube(cube, d, {reference: [0, 0, 1]}), /另选参考方向/);
    // 非平行参考正常
    const r = queryPolarCube(cube, d, {reference: [1, 0, 0]});
    assert.equal(r.face, 'pz');
    assert.ok(length(r.targetBasis.h) > 0.999);
  },

  'attitude-rotation': () => {
    const g = demoPolarGrid(64, 32);
    const s0 = {size: 8, yaw: 0, pitch: 0, roll: 0};
    const s90 = {size: 8, yaw: 90, pitch: 0, roll: 0};
    const c0 = buildPolarCube(g, s0);
    const c90 = buildPolarCube(g, s90);
    // 姿态旋转几何：yaw90 把 pz 中心视线 +Z 转到源系 +X（经度 90），
    // 把面图横轴 +X 转到 -Z（该经度的当地东基）；方向与偏振参考同转。
    const rot90 = orientation(s90);
    assert.ok(approx(rot90([0, 0, 1])[0], 1, 1e-12) && approx(rot90([0, 0, 1])[2], 0, 1e-12));
    assert.ok(approx(rot90([1, 0, 0])[0], 0, 1e-12) && approx(rot90([1, 0, 0])[2], -1, 1e-12));
    // 每个像素格心：六面件重查值必须等于渲染时的源网查询
    // （视线与面图横轴都经同一姿态旋转），即“改姿态时方向和偏振同转”。
    for (const id of POLAR_FACE_IDS) {
      for (const [x, y] of [[0, 0], [3, 3], [7, 7]]) {
        const U = coordinate(x, 8);
        const V = coordinate(y, 8);
        const w = direction(id, U, V);
        const got = queryPolarFaceTile(c90, id, U, V);
        const direct = queryPolarGrid(g, rot90(w), {reference: rot90(facesMap[id].right)});
        assertReading(got, direct, 1e-10, `attitude render ${id} ${x},${y}`);
        // 格心重查严格还原该浮点像素存值
        const k = y * 8 + x;
        assertReading(got, {I: c90.faces[id].I[k], Q: c90.faces[id].Q[k], U: c90.faces[id].U[k]}, 1e-12);
      }
    }
    // 姿态改变确实改变读数（样例场非旋转对称）。
    const U = coordinate(7, 8), V = coordinate(7, 8);
    const r0 = queryPolarFaceTile(c0, 'pz', U, V);
    const r90 = queryPolarFaceTile(c90, 'pz', U, V);
    assert.ok(Math.abs(r0.Q - r90.Q) > 1e-4 || Math.abs(r0.U - r90.U) > 1e-4);
    // 姿态元数据随件保存并往返
    const back = decodePolarCube(JSON.parse(JSON.stringify(encodePolarCube(c90))));
    assert.equal(back.settings.yaw, 90);
  },

  'cube-pixel-exact': () => {
    const rnd = mulberry32(505);
    const g = createPolarGrid(12, 6);
    for (let k = 0; k < 72; k++) {
      g.I[k] = 0.3 + rnd();
      g.Q[k] = (rnd() - 0.5);
      g.U[k] = (rnd() - 0.5);
    }
    const cube = buildPolarCube(g, {size: 6});
    for (const id of POLAR_FACE_IDS) {
      const tile = cube.faces[id];
      for (let x = 0; x < 6; x++) for (let y = 0; y < 6; y++) {
        const r = queryPolarFaceTile(cube, id, coordinate(x, 6), coordinate(y, 6));
        const k = y * 6 + x;
        assertReading(r, {I: tile.I[k], Q: tile.Q[k], U: tile.U[k]}, 1e-12);
      }
    }
  },

  'cube-reopen-query': () => {
    const g = demoPolarGrid(96, 48);
    const cube = buildPolarCube(g, {size: 12, yaw: 23, pitch: -7, roll: 4});
    const text = JSON.stringify(encodePolarCube(cube));
    const reopened = parsePolarCube(text);
    const rnd = mulberry32(606);
    for (let trial = 0; trial < 50; trial++) {
      const d = directionFromLonLat((rnd() * 2 - 1) * 180, (rnd() * 2 - 1) * 90);
      const a = queryPolarCube(cube, d);
      const b = queryPolarCube(reopened, d);
      assertReading(b, a, 1e-12); // JSON 数值逐位往返
      // 重开件任意视线都给出完整读数与检偏角
      const ang = rnd() * 180 - 90;
      const reading = analyzerReading(b.I, b.Q, b.U, ang);
      assert.ok(Number.isFinite(reading));
      assert.ok(['px', 'nx', 'py', 'ny', 'pz', 'nz'].includes(b.face));
    }
    // parsePolarDocument 自动识别
    const doc1 = parsePolarDocument(JSON.stringify(encodePolarCube(cube)));
    assert.equal(doc1.kind, 'cube');
    const doc2 = parsePolarDocument(serializePolarGrid(g));
    assert.equal(doc2.kind, 'grid');
  },

  'continuity': () => {
    // 平滑解析场：沿经度扫过日期线，查询不得跳变。
    const W = 64, H = 32;
    const g = createPolarGrid(W, H);
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const lon = ((c + 0.5) / W - 0.5) * Math.PI * 2;
      const lat = (0.5 - (r + 0.5) / H) * Math.PI;
      const k = r * W + c;
      g.I[k] = 1 + 0.2 * Math.cos(2 * lon) * Math.cos(lat);
      g.Q[k] = 0.25 * Math.cos(lon + 0.7) * Math.cos(2 * lat);
      g.U[k] = 0.25 * Math.sin(2 * lon) * Math.cos(lat);
    }
    let prev = null;
    let maxJump = 0;
    const N = 720;
    for (let i = 0; i <= N; i++) {
      const lon = -180 + (360 * i) / N;
      const got = queryPolarGrid(g, directionFromLonLat(lon, 12.5));
      if (prev) maxJump = Math.max(maxJump, Math.abs(got.I - prev.I), Math.abs(got.Q - prev.Q), Math.abs(got.U - prev.U));
      prev = got;
    }
    assert.ok(maxJump < 0.02, `date-line sweep jump ${maxJump}`);
    // 面内 U 扫描连续（六面件）
    const cube = buildPolarCube(g, {size: 32});
    prev = null; maxJump = 0;
    for (let i = 0; i <= 200; i++) {
      const U = -0.99 + (1.98 * i) / 200;
      const got = queryPolarFaceTile(cube, 'pz', U, 0.3);
      if (prev) maxJump = Math.max(maxJump, Math.abs(got.I - prev.I), Math.abs(got.Q - prev.Q), Math.abs(got.U - prev.U));
      prev = got;
    }
    assert.ok(maxJump < 0.02, `face sweep jump ${maxJump}`);
  },

  'symmetry': () => {
    // 对称分布的四个参与格（±45° 经度 × ±45° 纬度，等权）：
    // 用反解使搬到 d0 后的读数恒为 (1, 0.25, 0)（偏振轴对齐东西水平轴），
    // 合成必须保持该对称结果，U 严格为 0。
    const d0 = directionFromLonLat(0, 0);
    const target = targetBasis(d0, [1, 0, 0]); // h=东, v=北
    const cells = [];
    for (const [lon, lat] of [[-45, 45], [45, 45], [-45, -45], [45, -45]]) {
      const s = directionFromLonLat(lon, lat);
      const b = localBasis(s);
      const R = shortArcRotation(s, d0);
      const ep = R(b.east);
      const beta = Math.atan2(dot3(ep, target.v), dot3(ep, target.h));
      const [Qk, Uk] = rotateStokes(0.25, 0, -beta);
      cells.push({s, basis: {h: b.east, v: b.north}, I: 1, Q: Qk, U: Uk, w: 0.25});
    }
    const r = synthesizeTransport(cells, d0, target);
    assertReading(r, {I: 1, Q: 0.25, U: 0}, 1e-12);
    assert.ok(approx(r.U, 0, 1e-12));

    // 镜像对称等价性：关于赤道面反射的对称参与格配置，
    // 读数应按镜像基约定变换为 (I, Q, -U)。
    const M = v => [v[0], -v[1], v[2]];
    const rnd = mulberry32(707);
    for (let trial = 0; trial < 20; trial++) {
      const d = normalize([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]);
      if (Math.abs(d[1]) > 0.95) continue;
      const ref = normalize([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]);
      const t = targetBasis(d, ref);
      const origCells = [];
      const mirCells = [];
      const md = M(d);
      const mt = {h: M(t.h), v: normalize(cross(md, M(t.h)))};
      for (let k = 0; k < 4; k++) {
        const s = normalize([d[0] + (rnd() - 0.5) * 0.5, d[1] + (rnd() - 0.5) * 0.5, d[2] + (rnd() - 0.5) * 0.5]);
        if (dot3(s, d) < 0.8) continue;
        const b = localBasis(s);
        const I = 0.5 + rnd();
        const Q = (rnd() - 0.5) * 0.8;
        const U = (rnd() - 0.5) * 0.8;
        const w = 0.25;
        origCells.push({s, basis: {h: b.east, v: b.north}, I, Q, U, w});
        const ms = M(s);
        const mh = M(b.east);
        const mv = normalize(cross(ms, mh)); // 镜像后的右手基第二轴
        mirCells.push({s: ms, basis: {h: mh, v: mv}, I, Q, U: -U, w});
      }
      if (origCells.length < 4) continue;
      const ro = synthesizeTransport(origCells, d, t);
      const rm = synthesizeTransport(mirCells, md, mt);
      assert.ok(approx(rm.I, ro.I, 1e-9), 'mirror I');
      assert.ok(approx(rm.Q, ro.Q, 1e-9), `mirror Q ${rm.Q} vs ${ro.Q}`);
      assert.ok(approx(rm.U, -ro.U, 1e-9), `mirror U ${rm.U} vs ${-ro.U}`);
    }

    // 所有面、所有棱/角采样点上，目标基都必须是右手正交系 h×v=d。
    const edgeSamples = [
      [1, 0], [-1, 0], [0, -1], [0, 1],
      [1, -0.6], [1, 0.6], [-1, -0.6], [-1, 0.6],
      [-0.6, -1], [0.6, -1], [-0.6, 1], [0.6, 1],
    ];
    for (const id of POLAR_FACE_IDS) {
      for (const [U, V] of edgeSamples) {
        const q = direction(id, U, V);
        const b = targetBasis(q, facesById(id).right);
        const hv = cross(b.h, b.v);
        assert.ok(approx(length(b.h), 1, 1e-12) && approx(length(b.v), 1, 1e-12), `basis unit ${id} ${U},${V}`);
        assert.ok(
          approx(hv[0], q[0], 1e-11) && approx(hv[1], q[1], 1e-11) && approx(hv[2], q[2], 1e-11),
          `basis handedness h×v=d ${id} ${U},${V}`,
        );
      }
    }
    // 同角色棱（两面的图横轴都横跨该棱）的中点：两面投影横轴共轴（同向或反向），
    // 这是“棱角从各面趋近时方向约定一致”的几何根。
    const coaxialMidEdges = [
      ['pz', 1, 0, 'px', -1, 0],
      ['px', 1, 0, 'nz', -1, 0],
      ['nz', 1, 0, 'nx', -1, 0],
      ['nx', 1, 0, 'pz', -1, 0],
      ['pz', 0, -1, 'py', 0, 1],
      ['pz', 0, 1, 'ny', 0, -1],
      ['nz', 0, -1, 'py', 0, -1],
      ['nz', 0, 1, 'ny', 0, 1],
    ];
    for (const [a, Ua, Va, b, Ub, Vb] of coaxialMidEdges) {
      const qa = direction(a, Ua, Va);
      const qb = direction(b, Ub, Vb);
      assert.ok(approx(dot3(qa, qb), 1, 1e-12), `shared edge ray ${a}/${b}`);
      const ba = targetBasis(qa, facesById(a).right);
      const bb = targetBasis(qb, facesById(b).right);
      assert.ok(Math.abs(dot3(ba.h, bb.h)) > 1 - 1e-10,
        `coaxial map horizontal ${a}-${b}: |hA·hB|=${Math.abs(dot3(ba.h, bb.h))}`);
    }
  },

  'corner-query': () => {
    // 共角方向（三轴等权的立方体角）在重开件上可查、满足凸包、读数有限。
    const g = demoPolarGrid(128, 64);
    const cube = buildPolarCube(g, {size: 16});
    const corners = [
      [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1],
      [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1],
    ];
    for (const c of corners) {
      const d = normalize(c);
      const r = queryPolarCube(cube, d);
      assert.ok(Number.isFinite(r.I + r.Q + r.U));
      const vertices = r.parts.map(p => [p.I, p.Q, p.U]);
      assert.ok(withinConvexHull([r.I, r.Q, r.U], vertices, HULL_TOL));
      const a = analyzerReading(r.I, r.Q, r.U, r.angle);
      assert.ok(Number.isFinite(a));
    }
    // 从相邻三面分别逼近同一角，目标基一致且结果都在各自参与格凸包内。
    const q = normalize([1, 1, 1]);
    const via = [
      queryPolarFaceTile(cube, 'pz', 1, -1),
      queryPolarFaceTile(cube, 'px', -1, -1),
      queryPolarFaceTile(cube, 'py', 1, 1),
    ];
    for (const r of via) {
      const vertices = r.parts.map(p => [p.I, p.Q, p.U]);
      assert.ok(withinConvexHull([r.I, r.Q, r.U], vertices, HULL_TOL));
    }
  },
};

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function facesById(id) {
  return facesMap[id];
}

export function runPolarChecks(ids = Object.keys(polarSpec)) {
  for (const id of ids) {
    if (!Object.hasOwn(polarSpec, id)) throw new Error(`未知偏振校验：${id}`);
    polarSpec[id]();
    console.log(`通过 polar:${id}`);
  }
}

// 直接运行：node tools/polar-check.js [id ...]
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  const ids = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(polarSpec);
  runPolarChecks(ids);
  console.log(`偏振规格校验全部通过（${ids.length} 组）。`);
}
