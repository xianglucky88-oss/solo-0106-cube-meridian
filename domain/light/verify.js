// 重开核对：从落盘的码网格（base-codes.json / finished-codes.json 的同构结构）出发，
// 用实际线性差（重新计量源图）与格内均匀光量密度（码值 × 精确格立体角 × 分区覆格比例）
// 核对：
//   1) 逐色灯总量 T_c = Σ_C (成品码-底码)·Ω_C 对源实测 Q_c = Σ_L ∫Δ_c dΩ；
//   2) 各分区占本色（底图）总量的比例：源字段积分 vs 重开码网格；
//   3) 源零量通道只验总量（跳过灯的分区比例）。

import {normalizeChannels} from './codes.js';
import {measureLights} from './measure.js';
import {buildBasePixelField} from './base.js';
import {enumerateCells, cellCoverageByRing, makeOrient} from './cube.js';
import {domainPixelWeights, pixelFootprint, SPHERE_SR} from './geo.js';
import {transformPartitions} from './placement.js';

function toleranceFor(order, ch, q) {
  const t = order.totalTolerance;
  if (t == null) return Math.max(1e-6, 0.01 * Math.abs(q));
  if (typeof t === 'number') return t;
  return t[ch.id] ?? t[ch.index] ?? t.r ?? Math.max(1e-6, 0.01 * Math.abs(q));
}

function ratioToleranceFor(order, ch) {
  const t = order.ratioTolerance ?? order.proportionTolerance ?? 0.02;
  return typeof t === 'number' ? t : (t[ch.id] ?? t[ch.index] ?? 0.02);
}

function cellAt(grid, face, i, j) {
  return grid.faces[face].grid[j][i];
}

// 主核对入口。baseGrid/finishedGrid 为 serializeCodeGrids 的产物（或 JSON 重开对象）。
export function verifyFromGrids(order, images, baseGrid, finishedGrid) {
  const channels = normalizeChannels(order);
  const size = baseGrid.size;
  const orientSettings = order.cube?.orientation ?? order.orientation ?? {yaw: 0, pitch: 0, roll: 0};
  const orient = makeOrient(orientSettings);
  const {lights, conflicts} = measureLights(order, images);
  const measurement = {lights, conflicts};
  const {field} = buildBasePixelField(order, images, measurement);
  const W = images.panorama.width, H = images.panorama.height;
  const cells = enumerateCells(size);
  const cellByKey = new Map(cells.map(c => [`${c.face}:${c.i}:${c.j}`, c]));

  const qTotal = [0, 0, 0];
  for (const l of lights) for (let c = 0; c < 3; c++) qTotal[c] += l.net[c];

  // 重开码网格的全局立体角加权总量。
  const reopenBase = [0, 0, 0], reopenFin = [0, 0, 0], reopenLight = [0, 0, 0];
  for (const cell of cells) {
    const b = cellAt(baseGrid, cell.face, cell.i, cell.j);
    const f = cellAt(finishedGrid, cell.face, cell.i, cell.j);
    for (let c = 0; c < 3; c++) {
      reopenBase[c] += b.code[c] * cell.omega;
      reopenFin[c] += f.code[c] * cell.omega;
      reopenLight[c] += (f.code[c] - b.code[c]) * cell.omega;
    }
  }

  const checks = [];
  const push = (name, pass, detail) => checks.push({name, pass, ...detail});

  // 1) 逐色总量。
  for (let c = 0; c < 3; c++) {
    const ch = channels[c];
    const tol = toleranceFor(order, ch, qTotal[c]);
    const absErr = Math.abs(reopenLight[c] - qTotal[c]);
    const relErr = Math.abs(qTotal[c]) > 1e-12 ? absErr / Math.abs(qTotal[c]) : (absErr > 1e-9 ? Infinity : 0);
    const zeroSource = Math.abs(qTotal[c]) <= (order.zeroEpsilon ?? 1e-10);
    push(`light-total:${ch.id}`, absErr <= tol + 1e-12, {
      channel: ch.id, sourceTotal: qTotal[c], reopenedTotal: reopenLight[c],
      absoluteError: absErr, relativeError: relErr, tolerance: tol,
      mode: zeroSource ? 'total-only (源零量通道)' : 'full',
    });
  }

  // 2) 分区占本色（底图）总量比例：源字段积分 vs 重开码网格。
  const partitionPlans = transformPartitions(order);
  const ratioReports = [];
  const globalBaseSource = [0, 0, 0];
  // 全局底图总量直接对全部源像素足迹积分。
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const idx = y * W + x;
    const omega = pixelFootprint(x, y, W, H).omega; // 精确等经纬像素足迹立体角
    for (let c = 0; c < 3; c++) globalBaseSource[c] += field[idx * 3 + c] * omega;
  }

  for (const p of partitionPlans) {
    const srcPart = [0, 0, 0];
    for (const ring of p.rings) {
      const wm = domainPixelWeights(ring, W, H);
      for (const [idx, w] of wm) for (let c = 0; c < 3; c++) srcPart[c] += field[idx * 3 + c] * w;
    }
    // 重开侧：分区对每格的覆格比例 × 格码 × 格立体角。
    const reopenPartBase = [0, 0, 0], reopenPartLight = [0, 0, 0];
    for (const cell of cells) {
      let g = 0;
      for (const ring of p.rings) g += cellCoverageByRing(cell, orient, ring, {samples: order.verifySamples ?? 12});
      g = Math.min(1, g);
      if (g <= 0) continue;
      const b = cellAt(baseGrid, cell.face, cell.i, cell.j);
      const f = cellAt(finishedGrid, cell.face, cell.i, cell.j);
      for (let c = 0; c < 3; c++) {
        reopenPartBase[c] += b.code[c] * cell.omega * g;
        reopenPartLight[c] += (f.code[c] - b.code[c]) * cell.omega * g;
      }
    }
    const perChannel = [];
    for (let c = 0; c < 3; c++) {
      const ch = channels[c];
      const rs = globalBaseSource[c] > 1e-12 ? srcPart[c] / globalBaseSource[c] : 0;
      const rb = reopenBase[c] > 1e-12 ? reopenPartBase[c] / reopenBase[c] : 0;
      const absRatioErr = Math.abs(rs - rb);
      const rtol = ratioToleranceFor(order, ch);
      const pass = absRatioErr <= rtol + 1e-12;
      perChannel.push({
        channel: ch.id,
        sourceBaseAmount: srcPart[c], reopenedBaseAmount: reopenPartBase[c],
        sourceRatio: rs, reopenedRatio: rb, absoluteRatioError: absRatioErr, ratioTolerance: rtol, pass,
        sourceLightAmount: qTotal[c] !== 0 ? null : 0,
        reopenedPartitionLight: reopenPartLight[c],
      });
      push(`partition-ratio:${p.id}:${ch.id}`, pass, {
        partition: p.id, channel: ch.id, sourceRatio: rs, reopenedRatio: rb,
        absoluteRatioError: absRatioErr, tolerance: rtol,
      });
    }
    ratioReports.push({id: p.id, lightId: p.lightId, sourceBase: srcPart, reopenedBase: reopenPartBase, reopenedLight: reopenPartLight, channels: perChannel});
  }

  // 3) 码值误差条款：重开底图每格码相对其记录均值（生产加权均值）必须在误差内。
  let codeErrorViolations = 0;
  for (const cell of cells) {
    const b = cellAt(baseGrid, cell.face, cell.i, cell.j);
    if (!b.mean) continue;
    for (let c = 0; c < 3; c++) {
      if (Math.abs(b.code[c] - b.mean[c]) > channels[c].tolerance + 1e-10) codeErrorViolations++;
    }
  }
  push('base-code-within-tolerance', codeErrorViolations === 0, {violations: codeErrorViolations});

  // 4) 成品码上限与增量界（从重开网格直接复核）。
  let boundViolations = 0;
  for (const cell of cells) {
    const b = cellAt(baseGrid, cell.face, cell.i, cell.j);
    const f = cellAt(finishedGrid, cell.face, cell.i, cell.j);
    const cov = f.coverage ?? b.coverage ?? 0;
    for (let c = 0; c < 3; c++) {
      const ch = channels[c];
      const delta = f.code[c] - b.code[c];
      if (f.code[c] > ch.max + 1e-9 || delta < -1e-12 || delta > ch.max * cov + 1e-9) boundViolations++;
    }
  }
  push('finished-code-bounds', boundViolations === 0, {violations: boundViolations});

  const ok = checks.every(chk => chk.pass);
  return {
    ok, checks,
    totals: {sourceLight: qTotal, reopenedLight: reopenLight, reopenedBase: reopenBase, reopenedFinished: reopenFin, globalBaseSource, sphereSr: SPHERE_SR},
    partitions: ratioReports,
    conflicts,
  };
}
