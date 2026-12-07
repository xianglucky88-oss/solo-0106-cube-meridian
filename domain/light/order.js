// 工单编排：校验几何约束 → 实测灯域 → 冲突裁决 → 重摆规划 → 底图编码 →
// 成品码分配 → 重开核对 → 返回可落盘的全部产物与报告。
// 三种裁决：
//   signed     全部约束与核对通过，可签件；
//   conflict   灯内缺实测或出现负差：保留原全景并标出冲突；
//   infeasible 码量不足或其他工单约束无解：不产生新签件，由持久层保留上次签件。

import {normalizeChannels, serializeCodeGrids} from './codes.js';
import {measureLights} from './measure.js';
import {buildBaseCube, renderCodeFace} from './base.js';
import {planLightPlacements, validatePartitions, transformPartitions} from './placement.js';
import {computeCoverage, allocateFinished} from './allocate.js';
import {verifyFromGrids} from './verify.js';
import {cross} from '../strip.js';

export const ORDER_FORMAT = 'light-order/1';
export const REPORT_FORMAT = 'light-order-report/1';

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value, (_k, v) => (v instanceof Map ? Object.fromEntries(v) : v)));
}

function faceRastersFromRows(rows, size, channels) {
  const faces = {};
  for (const id of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    faces[id] = renderCodeFace(rows, id, size, channels);
  }
  return faces;
}

export function runWorkOrder(order, images, options = {}) {
  const startedAt = options.now ?? new Date().toISOString();
  const orderId = order.id ?? 'order';
  const channels = normalizeChannels(order);
  const size = order.cube?.size ?? order.size ?? 16;
  if (!Number.isInteger(size) || size < 4 || size > 512) {
    return infeasible(order, orderId, startedAt, [{type: 'bad-cube-size', size, reason: '方盒面边长须为 4–512 的整数。'}]);
  }

  // 1) 实测与冲突闸门。
  const measurement = measureLights(order, images);
  if (measurement.conflicts.length > 0) {
    const report = {
      format: REPORT_FORMAT,
      orderFormat: ORDER_FORMAT,
      orderId,
      status: 'conflict',
      startedAt,
      finishedAt: new Date().toISOString(),
      reason: '灯内存在缺实测或负差，按工单保留原全景。',
      conflicts: measurement.conflicts,
      lights: publicLights(measurement),
    };
    return {
      status: 'conflict',
      format: REPORT_FORMAT,
      orderId,
      startedAt,
      finishedAt: report.finishedAt,
      reason: report.reason,
      conflicts: measurement.conflicts,
      lights: report.lights,
      report,
      original: images.panorama,
    };
  }

  // 2) 重摆几何与 <90° 约束。
  const placement = planLightPlacements(order, measurement);
  if (placement.errors.length) {
    return infeasible(order, orderId, startedAt, placement.errors);
  }
  const partitionCheck = validatePartitions(order);
  if (partitionCheck.errors.length) {
    return infeasible(order, orderId, startedAt, partitionCheck.errors);
  }
  const partitionPlans = transformPartitions(order);

  // 3) 底图与底码。
  const baseCube = buildBaseCube(order, images, measurement, channels);
  const constraintReasons = [];
  if (baseCube.overlapViolation) {
    constraintReasons.push({type: 'domains-overlap', ...baseCube.overlapViolation, reason: '灯域在源像素足迹上重叠超过一个像素立体角。'});
  }
  if (baseCube.failures.length) {
    constraintReasons.push({type: 'base-code-tolerance', count: baseCube.failures.length, details: baseCube.failures.slice(0, 50), reason: '方盒格立体角加权均值无法在码值误差内落到有限线性码。'});
  }
  if (constraintReasons.length) return infeasible(order, orderId, startedAt, constraintReasons);

  // 4) 覆灯比例与成品码分配。
  const coverageInfo = computeCoverage(order, baseCube, placement, partitionPlans);
  const allocation = allocateFinished({order, channels, baseCube, measurement, coverageInfo});
  if (!allocation.feasible) {
    return infeasible(order, orderId, startedAt, allocation.reasons);
  }

  // 5) 序列化码网格并走“重开核对”同一入口。
  const baseGrid = serializeCodeGrids(baseCube.rows, channels, size);
  const finishedGrid = serializeCodeGrids(allocation.rows, channels, size);
  const verification = verifyFromGrids(order, images, baseGrid, finishedGrid);
  if (!verification.ok) {
    return infeasible(order, orderId, startedAt, [
      {type: 'reopen-verification-failed', checks: verification.checks.filter(c => !c.pass).map(c => ({name: c.name, ...c}))},
    ], {verification});
  }

  // 6) 产物栅格（六面 + 十字）。
  const baseFaces = faceRastersFromRows(baseCube.rows, size, channels);
  const finishedFaces = faceRastersFromRows(allocation.rows, size, channels);
  const baseCross = cross(baseFaces, size);
  const finishedCross = cross(finishedFaces, size);

  const report = {
    format: REPORT_FORMAT,
    orderFormat: ORDER_FORMAT,
    orderId,
    status: 'signed',
    startedAt,
    finishedAt: new Date().toISOString(),
    grid: {width: images.panorama.width, height: images.panorama.height},
    cube: {size, orientation: order.cube?.orientation ?? order.orientation ?? {yaw: 0, pitch: 0, roll: 0}},
    channels: channels.map(ch => ({id: ch.id, index: ch.index, codes: ch.codes, tolerance: ch.tolerance, max: ch.max})),
    lights: publicLights(measurement),
    placements: placement.plans.map((p, i) => {
      const domain = order.domains.find(d => (d.id ?? '') === p.lightId) ?? order.domains[i];
      return {
        lightId: p.lightId,
        placedRings: p.rings,
        scale: domain?.placement?.scale ?? null,
        rotation: domain?.placement?.rotation ?? {yaw: 0, pitch: 0, roll: 0},
      };
    }),
    partitions: partitionCheck.partitions.map((p, i) => ({...p, id: partitionPlans[i].id, lightId: partitionPlans[i].lightId})),
    base: {
      cellCount: baseCube.cells.length,
      splitBoundaryPixels: baseCube.splitPixels.length,
      codeFailures: baseCube.failures.length,
    },
    allocation: {
      sourceTotals: allocation.qTotals,
      cubeTotals: allocation.globalCube,
      perChannel: allocation.allocations.map((a, c) => ({
        channel: channels[c].id, achievedLightTotal: a.achieved, residual: a.residual,
        tolerance: a.tolerance, moves: a.moves, cellViolations: a.cellViolations.length,
      })),
      partitionAccounts: allocation.partitionAccounts,
    },
    verification: {
      ok: verification.ok,
      totals: verification.totals,
      checks: verification.checks,
      partitions: verification.partitions,
    },
  };

  return {
    status: 'signed',
    report,
    baseGrid,
    finishedGrid,
    baseFaces,
    finishedFaces,
    baseCross,
    finishedCross,
    measurement,
    baseCube,
    allocation,
    verification,
  };
}

function publicLights(measurement) {
  return measurement.lights.map(l => ({
    id: l.id,
    pieceCount: l.pieceCount,
    coveredPixels: l.coveredPixels,
    occupiedOmega: l.occupiedOmega,
    occupiedSolidAngleRatio: l.occupiedSolidAngleRatio,
    net: l.net,
    meanDensity: l.meanDensity,
    luminanceCenter: l.luminanceCenter,
    channelCenters: l.channelCenters,
    conflicts: l.conflicts,
  }));
}

function infeasible(order, orderId, startedAt, reasons, extra = {}) {
  return {
    status: 'infeasible',
    format: REPORT_FORMAT,
    orderId,
    startedAt,
    finishedAt: new Date().toISOString(),
    reason: '码量不足或其他工单约束无解，保留上次签件。',
    reasons,
    ...extra,
    report: {
      format: REPORT_FORMAT,
      orderFormat: ORDER_FORMAT,
      orderId,
      status: 'infeasible',
      startedAt,
      finishedAt: new Date().toISOString(),
      reasons,
      ...(extra.verification ? {verification: {ok: false, checks: extra.verification.checks}} : {}),
    },
  };
}

export {cloneJson};
