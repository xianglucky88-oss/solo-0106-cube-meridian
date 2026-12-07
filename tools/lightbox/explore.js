// 排法普查工具：node tools/lightbox/explore.js [work-order.json]
// 不带工单时用内置普查参数（纸格 6x5，正面锚 (2,2)，上沿朝上，裁边白名单=全部12棱）。
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';
import {buildCubeModel} from './cube-model.js';
import {enumerateLayouts} from './layout-search.js';

const model = buildCubeModel();
const allEdgeIds = model.edges.map(e => e.id);
const arg = process.argv[2];
const wo = arg ? JSON.parse(readFileSync(resolve(arg), 'utf8')) : {
  id: 'explore',
  paper: {cols: 6, rows: 5},
  anchor: {col: 2, row: 2},
  frontTop: 'up',
  allowedCutEdges: allEdgeIds,
};
if (!arg) wo.allowedCutEdges = allEdgeIds;

console.log('=== 方盒 12 棱 / 面边对应 ===');
for (const e of model.edges) {
  console.log(e.id.padEnd(10), 'axis', 'xyz'[e.axis], 'vertices', [...e.vertices].join(','),
    'sides', e.sides.map(s => `${s.face}:${s.side}[${s.traversal.map(t => t.vertex).join('>')}]`).join('  '));
}
const result = enumerateLayouts(wo, model);
console.log('\n=== 普查 ===');
console.log('k0(正面旋转)=', result.k0, ' 不同排法签名数=', result.totalLayouts, ' 满足白名单=', result.feasibleCount);
const byArea = new Map();
for (const s of result.all) {
  const key = `${s.bbox.widthCells}x${s.bbox.heightCells}@${s.bbox.areaCells}`;
  if (!byArea.has(key)) byArea.set(key, []);
  byArea.get(key).push(s);
}
console.log('外接矩形分布:');
for (const [k, list] of [...byArea.entries()].sort((a, b) => parseInt(a[0].split('@')[1]) - parseInt(b[0].split('@')[1]))) {
  console.log(`  ${k}: ${list.length} 种`);
}
console.log('\n=== 面积最小的前 12 种（无白名单过滤视角）===');
const sorted = [...result.all].sort((a, b) => a.bbox.areaCells - b.bbox.areaCells || a.signature.localeCompare(b.signature));
for (const s of sorted.slice(0, 12)) {
  console.log(`\n[${s.bbox.widthCells}x${s.bbox.heightCells} area=${s.bbox.areaCells} cutAllowed=${s.cutAllowed}]`);
  console.log('  sig:', s.signature);
  console.log('  hinges:', s.hingeEdges.join(' '));
  console.log('  cuts  :', s.cutEdges.join(' '));
}
