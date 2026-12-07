// 重摆灯到六面格并做有限码增量分配。
// 模型：每个灯保持实测逐色净光量 Q_d,c；重摆后的域内按均匀光量密度 ρ=Q/Ω(放置域) 铺开，
// 格 C 的理想逐色增量 δ* = ρ·f_dC（f 为格被放置域实际覆灯比例）。
// 硬约束（逐格逐通道）：
//   未覆灯格 δ=0（保持底码）；
//   0 ≤ δ = 成品码-底码 ≤ 满幅 M_c × 实际覆灯比例 f_C；
//   成品码 ∈ 通道有限码表且 ≤ M_c。
// 再用有界贪心把码网格的立体角加权总量收敛到实测 Q，保证逐色总量守恒。

import {cellCoverageByRing} from './cube.js';
import {admissibleFinishedIndices} from './codes.js';

export function computeCoverage(order, baseCube, placementPlans, partitionPlans) {
  const samples = order.coverageSamples ?? 8;
  const keys = baseCube.cells.map(c => c.key ?? `${c.face}:${c.i}:${c.j}`);
  const coverage = new Map(); // key -> {perLight:number[], union:number}
  for (const key of keys) coverage.set(key, {perLight: [], union: 0});

  const lightOmega = [];
  for (let li = 0; li < placementPlans.plans.length; li++) {
    const plan = placementPlans.plans[li];
    let omegaTess = 0;
    baseCube.cells.forEach((cell, ci) => {
      let f = 0;
      for (const ring of plan.rings) {
        f += cellCoverageByRing(cell, baseCube.orient, ring, {samples});
      }
      f = Math.min(1, f); // 同灯多片（含共角）按并集计
      const rec = coverage.get(keys[ci]);
      rec.perLight[li] = f;
      rec.union = Math.min(1, rec.union + f);
      omegaTess += f * cell.omega;
    });
    lightOmega.push(omegaTess);
  }

  const partitionCoverage = [];
  for (const p of partitionPlans) {
    const g = new Map();
    baseCube.cells.forEach((cell, ci) => {
      let f = 0;
      for (const ring of p.rings) f += cellCoverageByRing(cell, baseCube.orient, ring, {samples});
      g.set(keys[ci], Math.min(1, f));
    });
    partitionCoverage.push({id: p.id, lightId: p.lightId, coverage: g});
  }
  return {coverage, lightOmega, partitionCoverage, keys};
}

function resolveTolerance(order, ch, qTotal) {
  const t = order.totalTolerance;
  let v;
  if (t == null) v = Math.max(1e-6, 0.01 * Math.abs(qTotal));
  else if (typeof t === 'number') v = t;
  else v = t[ch.id] ?? t[ch.index] ?? t.r ?? 0.01 * Math.abs(qTotal);
  return Number(v) || Math.max(1e-9, 0.01 * Math.abs(qTotal));
}

// 单通道有界码分配。返回 {indexByKey:Map, achieved, residual, moves, cellViolations, shortfallCells}。
function allocateChannel(ch, baseCube, cov, targetByKey, qTotal, tol) {
  const keys = baseCube.cells.map(c => `${c.face}:${c.i}:${c.j}`);
  const baseRow = key => baseCube.rows.get(key);
  const j = new Map();
  const maxAdm = new Map();
  const cellViolations = [];
  const boundCells = [];

  for (const key of keys) {
    const row = baseRow(key);
    const bi = row.codeIndex[ch.index] ?? row.codeIndex[0];
    const f = cov.get(key).union;
    const baseValue = ch.codes[bi];
    const maxInc = Math.max(0, Math.min(ch.max - baseValue, ch.max * f));
    const adm = admissibleFinishedIndices(ch, bi, maxInc);
    maxAdm.set(key, adm[adm.length - 1] ?? bi);
    let chosen = bi;
    if (f > 1e-10 && targetByKey.get(key) > 0) {
      const ideal = baseValue + targetByKey.get(key);
      let best = adm[0], bestD = Infinity;
      for (const idx of adm) {
        const d = Math.abs(ch.codes[idx] - ideal);
        if (d < bestD) { bestD = d; best = idx; }
      }
      chosen = best;
      if (ch.codes[chosen] - baseValue < ideal - 1e-9 && chosen === maxAdm.get(key)) {
        boundCells.push({key, idealIncrement: targetByKey.get(key), maxIncrement: maxInc});
      }
    }
    j.set(key, chosen);
  }

  const totalOf = () => {
    let t = 0;
    for (const cell of baseCube.cells) {
      const key = `${cell.face}:${cell.i}:${cell.j}`;
      const row = baseRow(key);
      const bi = row.codeIndex[ch.index] ?? row.codeIndex[0];
      t += (ch.codes[j.get(key)] - ch.codes[bi]) * cell.omega;
    }
    return t;
  };

  let achieved = totalOf();
  let moves = 0;
  const maxMoves = keys.length * ch.codes.length * 4 + 1000;
  // 收敛到离散码网格下可达到的最小残差；可行性再由调用方按工单误差裁决。
  while (moves < maxMoves) {
    const residual = qTotal - achieved;
    if (Math.abs(residual) < 1e-15) break;
    let bestMove = null; // {key, next, newResidual}
    for (const cell of baseCube.cells) {
      const key = `${cell.face}:${cell.i}:${cell.j}`;
      const cur = j.get(key);
      if (residual > 0) {
        if (cur >= maxAdm.get(key)) continue;
        const next = cur + 1;
        const delta = (ch.codes[next] - ch.codes[cur]) * cell.omega;
        const newRes = residual - delta;
        if (Math.abs(newRes) < Math.abs(residual) - 1e-15) {
          if (!bestMove || Math.abs(newRes) < Math.abs(bestMove.newResidual)) bestMove = {key, next, newResidual: newRes};
        }
      } else if (residual < 0) {
        const row = baseRow(key);
        const bi = row.codeIndex[ch.index] ?? row.codeIndex[0];
        if (cur <= bi) continue;
        const prev = cur - 1;
        const down = (ch.codes[cur] - ch.codes[prev]) * cell.omega;
        const newRes = residual + down;
        if (Math.abs(newRes) < Math.abs(residual) - 1e-15) {
          if (!bestMove || Math.abs(newRes) < Math.abs(bestMove.newResidual)) bestMove = {key, next: prev, newResidual: newRes};
        }
      }
    }
    if (!bestMove) break;
    j.set(bestMove.key, bestMove.next);
    achieved = totalOf();
    moves++;
  }

  // 逐格约束复核。
  for (const cell of baseCube.cells) {
    const key = `${cell.face}:${cell.i}:${cell.j}`;
    const row = baseRow(key);
    const bi = row.codeIndex[ch.index] ?? row.codeIndex[0];
    const f = cov.get(key).union;
    const fin = ch.codes[j.get(key)];
    const base = ch.codes[bi];
    const delta = fin - base;
    const maxInc = Math.min(ch.max - base, ch.max * f);
    if (delta < -1e-12 || delta > maxInc + 1e-9 || fin > ch.max + 1e-9) {
      cellViolations.push({key, channel: ch.id, delta, maxIncrement: maxInc, finishedCode: fin, max: ch.max});
    }
  }

  return {indexByKey: j, achieved, residual: qTotal - achieved, moves, cellViolations, boundCells, tolerance: tol};
}

export function allocateFinished(args) {
  const {order, channels, baseCube, measurement, coverageInfo} = args;
  const {coverage, lightOmega, partitionCoverage, keys} = coverageInfo;
  const qTotals = [0, 0, 0];
  for (const light of measurement.lights) for (let c = 0; c < 3; c++) qTotals[c] += light.net[c];

  // 每格每通道的连续目标增量。
  const targetByKey = channels.map(() => new Map());
  measurement.lights.forEach((light, li) => {
    const omegaP = lightOmega[li];
    if (!(omegaP > 1e-12)) return;
    for (const key of keys) {
      const f = coverage.get(key).perLight[li] ?? 0;
      if (f <= 0) continue;
      for (let c = 0; c < 3; c++) {
        targetByKey[c].set(key, (targetByKey[c].get(key) ?? 0) + (light.net[c] / omegaP) * f);
      }
    }
  });

  const allocations = channels.map((ch, c) =>
    allocateChannel(ch, baseCube, coverage, targetByKey[c], qTotals[c], resolveTolerance(order, ch, qTotals[c])));

  const reasons = [];
  for (let c = 0; c < channels.length; c++) {
    const a = allocations[c];
    if (!Number.isFinite(a.achieved) || !Number.isFinite(a.residual)) {
      reasons.push({type: 'allocation-non-finite', channel: channels[c].id});
      continue;
    }
    if (Math.abs(a.residual) > a.tolerance + 1e-12) {
      reasons.push({type: 'code-total-insufficient', channel: channels[c].id, target: qTotals[c], achieved: a.achieved, residual: a.residual, tolerance: a.tolerance});
    }
    for (const v of a.cellViolations) reasons.push({type: 'cell-increment-violation', ...v});
  }

  // 组装成品行。
  const rows = new Map();
  for (const cell of baseCube.cells) {
    const key = `${cell.face}:${cell.i}:${cell.j}`;
    const baseRow = baseCube.rows.get(key);
    const codeIndex = channels.map((ch, c) => allocations[c].indexByKey.get(key));
    const baseIndex = channels.map(ch => baseRow.codeIndex[ch.index] ?? baseRow.codeIndex[0]);
    const codeValue = channels.map((ch, c) => ch.codes[codeIndex[c]]);
    const increment = channels.map((ch, c) => codeValue[c] - ch.codes[baseIndex[c]]);
    rows.set(key, {
      key, cell,
      mean: baseRow.mean,
      baseCodeIndex: baseIndex,
      baseCodeValue: baseIndex.map((bi, c) => channels[c].codes[bi]),
      codeIndex, codeValue, increment,
      coverage: coverage.get(key).union,
      perLightCoverage: coverage.get(key).perLight,
      target: channels.map((_, c) => targetByKey[c].get(key) ?? 0),
    });
  }

  // 分区占本色/光量账户（格内均匀密度 × 格立体角 × 分区覆格比例）。
  const partitionAccounts = partitionCoverage.map(p => {
    const base = [0, 0, 0], fin = [0, 0, 0];
    for (const cell of baseCube.cells) {
      const key = `${cell.face}:${cell.i}:${cell.j}`;
      const g = p.coverage.get(key) ?? 0;
      if (g <= 0) continue;
      const row = rows.get(key);
      for (let c = 0; c < 3; c++) {
        base[c] += row.baseCodeValue[c] * cell.omega * g;
        fin[c] += row.codeValue[c] * cell.omega * g;
      }
    }
    return {id: p.id, lightId: p.lightId, baseTotal: base, finishedTotal: fin, lightTotal: fin.map((v, c) => v - base[c])};
  });

  const globalCube = {base: [0, 0, 0], finished: [0, 0, 0], light: [0, 0, 0]};
  for (const cell of baseCube.cells) {
    const row = rows.get(`${cell.face}:${cell.i}:${cell.j}`);
    for (let c = 0; c < 3; c++) {
      globalCube.base[c] += row.baseCodeValue[c] * cell.omega;
      globalCube.finished[c] += row.codeValue[c] * cell.omega;
      globalCube.light[c] += row.increment[c] * cell.omega;
    }
  }

  return {rows, allocations, qTotals, globalCube, partitionAccounts, partitionCoverage, feasible: reasons.length === 0, reasons};
}
