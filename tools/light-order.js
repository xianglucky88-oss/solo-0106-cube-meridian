#!/usr/bin/env node
// 灯域工单命令行：node tools/light-order.js <order.json> [--out DIR] [--state DIR]
//   node tools/light-order.js --demo [--out DIR]
// 裁决结果：signed（签件）/ conflict（保留原全景并标冲突）/ infeasible（保留上次签件）。
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {runWorkOrder} from '../domain/light/order.js';
import {verifyFromGrids} from '../domain/light/verify.js';
import {linearTable} from '../domain/color.js';
import {loadOrderBundle, persistResult, reopenArtifacts} from './light-io.js';
import {writeFixtureAt} from './light-fixture.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const workspace = path.resolve(here, '..');

function parseArgs(argv) {
  const args = {flags: {}};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo') args.demo = true;
    else if (a === '--out') args.flags.outDir = argv[++i];
    else if (a === '--state') args.flags.stateDir = argv[++i];
    else if (a.startsWith('--')) args.flags[a.slice(2)] = true;
    else positional.push(a);
  }
  args.orderPath = positional[0];
  return args;
}

function summarize(result) {
  const lines = [];
  if (result.status === 'signed') {
    const r = result.report;
    lines.push(`裁决：signed（${r.orderId}，面边长 ${r.cube.size}）`);
    for (const l of r.lights) {
      lines.push(`  灯 ${l.id}：实占 Ω=${l.occupiedOmega.toFixed(6)} sr（${(l.occupiedSolidAngleRatio * 100).toFixed(2)}% 球面）`);
      lines.push(`    逐色净光量 R/G/B = ${l.net.map(v => v.toFixed(6)).join(' / ')}`);
      if (l.luminanceCenter) lines.push(`    亮度中心 lon=${l.luminanceCenter.lon.toFixed(3)}° lat=${l.luminanceCenter.lat.toFixed(3)}°`);
    }
    lines.push('  总量核对：');
    for (const chk of r.verification.checks.filter(c => c.name.startsWith('light-total'))) {
      lines.push(`    [${chk.pass ? 'OK' : 'FAIL'}] ${chk.name} 源=${chk.sourceTotal.toFixed(6)} 重开=${chk.reopenedTotal.toFixed(6)} 误差=${chk.absoluteError.toExponential(2)} (tol ${chk.tolerance})${chk.mode ? ` [${chk.mode}]` : ''}`);
    }
    const failed = r.verification.checks.filter(c => !c.pass);
    lines.push(`  重开核对：${r.verification.ok ? '全部通过' : `${failed.length} 项失败`}`);
  } else if (result.status === 'conflict') {
    lines.push('裁决：conflict —— 保留原全景并标出冲突：');
    for (const c of result.conflicts.slice(0, 20)) lines.push(`  - [${c.type}] ${c.lightId}${c.x != null ? ` @(${c.x},${c.y})` : ''} ${c.reason ?? ''}`);
    if (result.conflicts.length > 20) lines.push(`  …另有 ${result.conflicts.length - 20} 条。`);
  } else {
    lines.push('裁决：infeasible —— 码量不足或约束无解，保留上次签件：');
    for (const rsn of result.reasons.slice(0, 20)) lines.push(`  - ${rsn.type} ${rsn.reason ?? ''}`);
  }
  return lines.join('\n');
}

function pngRoundTripCheck(reopened, grid) {
  const bad = [];
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    const img = reopened.png[`base-${face}`];
    const size = grid.size;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const cell = grid.faces[face].grid[j][i];
      const o = (j * size + i) * 4;
      for (let c = 0; c < 3; c++) {
        const decoded = linearTable[img.data[o + c]];
        if (Math.abs(decoded - cell.code[c]) > 0.004) bad.push({face, i, j, c, code: cell.code[c], png: decoded});
      }
    }
  }
  return bad;
}

async function verifyDisk(orderPath, outDir) {
  const bundle = loadOrderBundle(orderPath);
  const reopened = reopenArtifacts(outDir);
  const diskVerify = verifyFromGrids(bundle.order, bundle.images, reopened.baseGrid, reopened.finishedGrid);
  const pngBad = pngRoundTripCheck(reopened, reopened.baseGrid);
  console.log(`重开核对 ${outDir}`);
  for (const chk of diskVerify.checks) {
    if (chk.name.startsWith('light-total') || chk.name === 'base-code-within-tolerance' || chk.name === 'finished-code-bounds') {
      console.log(`  [${chk.pass ? 'OK' : 'FAIL'}] ${chk.name}${chk.absoluteError != null ? ` 误差=${chk.absoluteError?.toExponential?.(3) ?? chk.absoluteError}` : ''}`);
    }
  }
  const ratioFail = diskVerify.checks.filter(c => c.name.startsWith('partition-ratio') && !c.pass);
  console.log(`分区比例核对：${diskVerify.checks.filter(c => c.name.startsWith('partition-ratio')).length - ratioFail.length}/${diskVerify.checks.filter(c => c.name.startsWith('partition-ratio')).length} 通过；PNG 往返异常 ${pngBad.length}。`);
  if (!diskVerify.ok || pngBad.length) {
    for (const c of diskVerify.checks.filter(c => !c.pass).slice(0, 20)) console.error(`  FAIL ${c.name}`, JSON.stringify(c));
    if (pngBad.length) console.error('PNG 往返异常示例', pngBad.slice(0, 5));
    process.exit(3);
  }
  console.log('重开核对全部通过：逐色总量、分区本色比例、码值误差、增量界与 PNG 往返。');
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'verify') {
    const orderPath = argv[1];
    const outDir = argv[2] ?? path.join(path.dirname(path.resolve(orderPath)), 'light-out');
    if (!orderPath) {
      console.error('用法：node tools/light-order.js verify <order.json> [outDir]');
      process.exit(2);
    }
    await verifyDisk(orderPath, path.resolve(outDir));
    return;
  }
  const args = parseArgs(argv);
  let bundle;
  if (args.demo) {
    const dir = args.flags.outDir && args.flags.outDir !== true
      ? path.resolve(args.flags.outDir) : path.join(workspace, 'light-demo');
    const fixture = writeFixtureAt(dir);
    bundle = loadOrderBundle(path.join(dir, 'order.json'));
    console.log(`已生成内置工单：${dir}`);
  } else {
    if (!args.orderPath) {
      console.error('用法：node tools/light-order.js <order.json> [--out DIR] [--state DIR] 或 --demo；verify <order.json> [outDir]');
      process.exit(2);
    }
    bundle = loadOrderBundle(args.orderPath);
  }

  const result = runWorkOrder(bundle.order, bundle.images);
  const persisted = persistResult(bundle, result, {
    outDir: args.flags.outDir && typeof args.flags.outDir === 'string' && !args.demo ? path.resolve(args.flags.outDir) : undefined,
    stateDir: args.flags.stateDir && typeof args.flags.stateDir === 'string' ? path.resolve(args.flags.stateDir) : undefined,
  });
  console.log(summarize(result));
  console.log(`产物目录：${persisted.outDir}`);
  if (persisted.status === 'signed') console.log(`签件包：${persisted.bundleDir}`);
  if (persisted.status === 'infeasible' && persisted.retained) console.log(`保留上次签件：${persisted.retained.bundleDir}`);

  // 真正从磁盘重开码 JSON 与 PNG 再核对一次。
  if (result.status === 'signed') {
    const reopened = reopenArtifacts(persisted.outDir);
    const diskVerify = verifyFromGrids(bundle.order, bundle.images, reopened.baseGrid, reopened.finishedGrid);
    const pngBad = pngRoundTripCheck(reopened, reopened.baseGrid);
    if (!diskVerify.ok || pngBad.length) {
      console.error(`磁盘重开核对失败：verify=${diskVerify.ok} pngBad=${pngBad.length}`);
      process.exit(3);
    }
    console.log('磁盘重开核对：码网格总量/比例全部通过，PNG 码值往返误差 ≤ 0.004。');
  }
}

main().catch(err => {
  console.error(`工单执行失败：${err?.stack ?? err}`);
  process.exit(2);
});
