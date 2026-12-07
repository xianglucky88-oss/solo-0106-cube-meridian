// 负向复验：对交付物副本施加三类致命篡改 + 记录篡改，独立复验器必须全部拒装。
// 运行：node tools/lightbox/negative-test.js
import {cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {encodePng, decodePng} from './png-codec.js';
import {runVerification} from './verify.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const src = resolve(root, 'deliverables');
const base = resolve(root, '.tmp/lightbox-negative');
rmSync(base, {recursive: true, force: true});
mkdirSync(base, {recursive: true});

const FILES = ['work-order.json', 'print.png', 'print-bbox.png', 'fold-cut.json', 'fold-cut.svg',
  'pixel-proof.jsonl', 'pixel-proof-summary.json', 'proof-faces'];

function copyCase(name) {
  const dir = resolve(base, name);
  mkdirSync(dir, {recursive: true});
  for (const f of FILES) cpSync(resolve(src, f), resolve(dir, f), {recursive: true});
  return dir;
}

// 在 print.png 上对指定纸格做像素改写；mutate(cellImgData, S) 直接改 RGBA
function mutatePrintCell(dir, col, row, S, mutate) {
  const p = resolve(dir, 'print.png');
  const img = decodePng(readFileSync(p));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = ((row * S + y) * img.width + (col * S + x)) * 4;
    mutate(img.data, i, x, y);
  }
  writeFileSync(p, encodePng(img.width, img.height, img.data));
}

const S = 64;
const scenarios = [];

// 对照：原样副本必须 ACCEPT
scenarios.push({
  id: 'control-clean-copy',
  expect: 'ACCEPT',
  expectedCodes: [],
  setup: () => copyCase('control'),
});

// 1) 缺面：把正面锚格 pz 的印图像素全部清空
scenarios.push({
  id: 'missing-face',
  expect: 'REJECT',
  expectedCodes: ['MISSING_FACE'],
  setup: () => {
    const dir = copyCase('missing-face');
    mutatePrintCell(dir, 2, 2, S, (d, i) => { d[i] = d[i + 1] = d[i + 2] = d[i + 3] = 0; });
    return dir;
  },
});

// 2) 镜像：把 pz 格水平翻转（图注仍声明 k=0，无镜像）
scenarios.push({
  id: 'mirror-face',
  expect: 'REJECT',
  expectedCodes: ['MIRROR_DETECTED'],
  setup: () => {
    const dir = copyCase('mirror-face');
    const p = resolve(dir, 'print.png');
    const img = decodePng(readFileSync(p));
    const tmp = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const si = ((2 * S + y) * img.width + (2 * S + x)) * 4;
      const di = (y * S + (S - 1 - x)) * 4;
      tmp[di] = img.data[si]; tmp[di + 1] = img.data[si + 1]; tmp[di + 2] = img.data[si + 2]; tmp[di + 3] = img.data[si + 3];
    }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const di = ((2 * S + y) * img.width + (2 * S + x)) * 4;
      const si = (y * S + x) * 4;
      img.data[di] = tmp[si]; img.data[di + 1] = tmp[si + 1]; img.data[di + 2] = tmp[si + 2]; img.data[di + 3] = tmp[si + 3];
    }
    writeFileSync(p, encodePng(img.width, img.height, img.data));
    return dir;
  },
});

// 3) 裁边反接：篡改 K1（nx|ny）nx 侧两个端点的顶点归属，使端点交叉
scenarios.push({
  id: 'cut-reversed',
  expect: 'REJECT',
  expectedCodes: ['CUT_REVERSED'],
  setup: () => {
    const dir = copyCase('cut-reversed');
    const p = resolve(dir, 'fold-cut.json');
    const fc = JSON.parse(readFileSync(p, 'utf8'));
    const k1 = fc.cutPairs.find(p => p.pairCode === 'K1');
    const nxSide = k1.sides.find(s => s.face === 'nx');
    // 交换该侧两个遍历端点声明的方盒顶点（物理上即反接）
    const [a, b] = nxSide.endpoints;
    const tv = a.vertex; a.vertex = b.vertex; b.vertex = tv;
    writeFileSync(p, JSON.stringify(fc, null, 2));
    return dir;
  },
});

// 4) 记录篡改：改动 pixel-proof.jsonl 首行颜色
scenarios.push({
  id: 'record-tamper',
  expect: 'REJECT',
  expectedCodes: ['PIXEL_RECORD', 'ARTIFACT_TAMPER'],
  setup: () => {
    const dir = copyCase('record-tamper');
    const p = resolve(dir, 'pixel-proof.jsonl');
    const lines = readFileSync(p, 'utf8').split('\n');
    const r = JSON.parse(lines[0]);
    r.color[0] = (r.color[0] + 40) % 256;
    r.printColor[0] = r.color[0]; // 同步印图色字段也救不了：print.png 哈希/实际像素仍对不上记录链
    lines[0] = JSON.stringify(r);
    writeFileSync(p, lines.join('\n'));
    return dir;
  },
});

const summary = [];
let allOk = true;
for (const sc of scenarios) {
  const dir = sc.setup();
  const report = await runVerification({woPath: resolve(dir, 'work-order.json'), dir, writeReport: true});
  const codes = [...new Set(report.rejectionCodes)];
  const ok = report.verdict === sc.expect && (sc.expectedCodes.length === 0 || sc.expectedCodes.some(c => codes.includes(c)));
  allOk = allOk && ok;
  summary.push({scenario: sc.id, expected: sc.expect, verdict: report.verdict, codes, ok,
    failedChecks: report.checks.filter(c => c.status === 'FAIL').map(c => c.id)});
  console.log(`\n[${ok ? 'PASS' : 'FAIL'}] 负向场景 ${sc.id}: 裁决=${report.verdict} 代码=[${codes.join(', ')}]`);
  for (const c of report.checks.filter(c => c.status === 'FAIL')) console.log(`    - ${c.id}: ${String(c.detail).slice(0, 220)}`);
}
const reportDoc = {generatedAt: new Date().toISOString(), allOk, summary};
writeFileSync(resolve(base, 'negative-test-report.json'), JSON.stringify(reportDoc, null, 2));
writeFileSync(resolve(src, 'negative-test-report.json'), JSON.stringify(reportDoc, null, 2));
console.log(`\n负向测试总结：${summary.filter(s => s.ok).length}/${summary.length} 符合预期；报告 ${resolve(base, 'negative-test-report.json')}（副本 ${resolve(src, 'negative-test-report.json')}）`);
process.exit(allOk ? 0 : 1);
