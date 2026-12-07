// 独立复验器：只以 工单 / 实收印图(print.png) / 折裁图(fold-cut.json+svg) / 逐面记录(pixel-proof.jsonl)
// 为受验对象，复用现有 domain 的面约定、姿态旋转与线性取样重新推导，不信任生成器的内存状态。
//
// 复验项：
//  1) 产物齐全且哈希互相绑定；
//  2) 六面不缺、不重，纸格/锚格/上沿与工单一致，空白/越界/多余印格；
//  3) 逐面把印图像素按图注旋转复位后与“世界射线→现有取样”重渲染精确一致；
//     并枚举 4 旋转 + 4 镜像变体，证明只有工单旋转成立（镜像即拒）；
//  4) 逐行核对像素记录：tile 坐标→世界射线→姿态→经纬→纹素足迹→采样颜色→纸格→印图像素；
//  5) 独立重建方盒 12 棱/8 顶点模型，核对 5 条折痕共格端点与 7 对裁边配对、端点对应，
//     任何交叉/反接/错配均判 CUT_REVERSED；
//  6) 用排法枚举器作为最优性 oracle，复核交付排法确为工单约束下外接矩形最小；
//  7) 折裁 SVG 内嵌印图与 print.png 字节一致，标注齐全。
// 裁决：任一硬检查失败 => REJECT（缺面 / 镜像 / 裁边反接 / 像素不符 / 篡改），退出码 2。
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

import {faces} from '../../domain/faces.js';
import {direction, locate} from '../../domain/projection.js';
import {spherical} from '../../domain/longitude.js';
import {orientation} from '../../domain/rotation.js';
import {renderFace} from '../../domain/render.js';
import {coordinate} from '../../domain/grid.js';
import {sampling} from '../../domain/sampling.js';
import {validate} from '../../domain/validation.js';
import {demo} from '../../domain/demo.js';
import {decodePng} from './png-codec.js';
import {enumerateLayouts} from './layout-search.js';

const FACE_ORDER = Object.keys(faces);
const SIDE_CORNERS = {T: ['TL', 'TR'], B: ['BL', 'BR'], L: ['TL', 'BL'], R: ['TR', 'BR']};
const CANON_CORNERS = {
  T: [['TL', -1, -1], ['TR', 1, -1]],
  B: [['BL', -1, 1], ['BR', 1, 1]],
  L: [['TL', -1, -1], ['BL', -1, 1]],
  R: [['TR', 1, -1], ['BR', 1, 1]],
};
const SIDE_DELTA = {T: [0, -1], R: [1, 0], B: [0, 1], L: [-1, 0]};

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const approx = (a, b, eps = 1e-5) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

function mapCanonicalCorner(k, cn) {
  const ox = cn === 'TR' || cn === 'BR' ? 1 : -1;
  const oy = cn === 'BL' || cn === 'BR' ? 1 : -1;
  let pox, poy;
  k = ((k % 4) + 4) % 4;
  if (k === 0) [pox, poy] = [ox, oy];
  else if (k === 1) [pox, poy] = [-oy, ox];
  else if (k === 2) [pox, poy] = [-ox, -oy];
  else [pox, poy] = [oy, -ox];
  return pox === -1 && poy === -1 ? 'TL' : pox === 1 && poy === -1 ? 'TR' : pox === -1 && poy === 1 ? 'BL' : 'BR';
}
function canonSideToPaper(cs, k) {
  const mapped = CANON_CORNERS[cs].map(([n]) => mapCanonicalCorner(k, n));
  for (const ps of ['T', 'R', 'B', 'L']) {
    const cs2 = SIDE_CORNERS[ps];
    if ((cs2[0] === mapped[0] && cs2[1] === mapped[1]) || (cs2[0] === mapped[1] && cs2[1] === mapped[0])) return ps;
  }
  throw new Error('side map fail');
}
function frontTopK(frontTop) {
  const target = {up: 'T', right: 'R', down: 'B', left: 'L'}[frontTop];
  for (let k = 0; k < 4; k++) if (canonSideToPaper('T', k) === target) return k;
  throw new Error('bad frontTop');
}
// 规范瓦片像素 (x,y) 经顺时针 k 次旋转后落到纸格内 (lx,ly)
function forwardPaper(k, x, y, S) {
  k = ((k % 4) + 4) % 4;
  if (k === 0) return [x, y];
  if (k === 1) return [S - 1 - y, x];
  if (k === 2) return [S - 1 - x, S - 1 - y];
  return [y, S - 1 - x];
}
function vertexKey(v) { return `${v[0] > 0 ? '+' : '-'}${v[1] > 0 ? '+' : '-'}${v[2] > 0 ? '+' : '-'}`; }

// 独立重建方盒棱模型（只依赖 domain/faces 与 domain/projection）
function buildModel() {
  const sideInfo = {};
  const edgeMap = new Map();
  const orderIndex = Object.fromEntries(FACE_ORDER.map((f, i) => [f, i]));
  const edgeId = (a, b) => [a, b].sort((x, y) => orderIndex[x] - orderIndex[y]).join('|');
  for (const f of FACE_ORDER) {
    sideInfo[f] = {};
    for (const s of ['T', 'R', 'B', 'L']) {
      const [ou, ov] = {T: [0, -1], B: [0, 1], L: [-1, 0], R: [1, 0]}[s];
      const neighbor = locate(direction(f, ou * 1.0000001, ov * 1.0000001)).face;
      const eid = edgeId(f, neighbor);
      const traversal = CANON_CORNERS[s].map(([corner, u, v]) => ({corner, vertex: vertexKey(direction(f, u, v))}));
      sideInfo[f][s] = {eid, neighbor, traversal};
      if (!edgeMap.has(eid)) edgeMap.set(eid, {id: eid, faces: eid.split('|'), vertices: new Set(), sides: []});
      const e = edgeMap.get(eid);
      traversal.forEach(t => e.vertices.add(t.vertex));
      e.sides.push({face: f, side: s, traversal});
    }
  }
  return {sideInfo, edgeMap, edges: [...edgeMap.values()]};
}

function loadPanorama(wo, dir) {
  if (wo.source?.kind === 'file' && wo.source.path) {
    const p = resolve(dir, wo.source.path);
    return decodePng(readFileSync(p));
  }
  return demo();
}

export async function runVerification({woPath, dir = dirname(resolve(woPath)), writeReport = true} = {}) {
  const woAbs = resolve(woPath);
  const wo = JSON.parse(readFileSync(woAbs, 'utf8'));
  const A = wo.artifacts || {};
  const report = {
    schema: 'lightbox-acceptance/1',
    generatedAt: new Date().toISOString(),
    workOrder: {id: wo.id, path: woAbs, sha256: sha256(readFileSync(woAbs))},
    dir,
    verdict: 'ACCEPT',
    checks: [],
    rejectionCodes: [],
    perFace: [],
    trace: {records: 0, recordErrors: 0},
    optimality: null,
  };
  const fail = (code, name, detail) => {
    report.verdict = 'REJECT';
    report.rejectionCodes.push(code);
    report.checks.push({id: code, name, status: 'FAIL', detail});
  };
  const pass = (id, name, detail) => report.checks.push({id, name, status: 'PASS', detail});

  // ---------- 0. 工单自身 ----------
  try {
    const S = wo.edgeLengthPx;
    if (!Number.isInteger(S) || S < 16 || S > 256) throw new Error(`edgeLengthPx=${S} 越界(16–256)`);
    if (!wo.paper?.cols || !wo.paper?.rows) throw new Error('paper.cols/rows 缺失');
    if (!(wo.anchor && Number.isInteger(wo.anchor.col) && Number.isInteger(wo.anchor.row))) throw new Error('anchor 缺失');
    if (wo.anchor.col < 0 || wo.anchor.row < 0 || wo.anchor.col >= wo.paper.cols || wo.anchor.row >= wo.paper.rows) throw new Error('锚格越界');
    const model0 = buildModel();
    const validEdges = new Set(model0.edges.map(e => e.id));
    for (const e of wo.allowedCutEdges || []) if (!validEdges.has(e)) throw new Error(`白名单含未知棱 ${e}`);
    validate(loadPanorama(wo, dir), {size: S, ...(wo.source?.pose || {yaw: 0, pitch: 0, roll: 0})});
    pass('work-order', '工单字段与约束', `S=${S}px；纸格 ${wo.paper.cols}×${wo.paper.rows}；锚 ${wo.anchor.face}@(${wo.anchor.col},${wo.anchor.row})；上沿 ${wo.frontTop}；裁边白名单 ${wo.allowedCutEdges.length} 条`);
  } catch (e) {
    fail('WORK_ORDER_INVALID', '工单校验', e.message);
    return finish(report, writeReport, dir, A);
  }

  const S = wo.edgeLengthPx;
  const pose = wo.source?.pose || {yaw: 0, pitch: 0, roll: 0};
  const model = buildModel();

  // ---------- 1. 产物存在与哈希绑定 ----------
  const paths = {
    print: resolve(dir, A.print || 'print.png'),
    foldCut: resolve(dir, A.foldCutData || 'fold-cut.json'),
    svg: resolve(dir, A.foldCutDiagram || 'fold-cut.svg'),
    proofJsonl: resolve(dir, A.pixelProofJsonl || 'pixel-proof.jsonl'),
    summary: resolve(dir, A.pixelProofSummary || 'pixel-proof-summary.json'),
  };
  const missing = Object.entries(paths).filter(([, p]) => !existsSync(p)).map(([k]) => k);
  if (missing.length) { fail('ARTIFACT_MISSING', '四类产物齐全', `缺少 ${missing.join(', ')}`); return finish(report, writeReport, dir, A); }
  const printBytes = readFileSync(paths.print);
  const fc = JSON.parse(readFileSync(paths.foldCut, 'utf8'));
  const summary = JSON.parse(readFileSync(paths.summary, 'utf8'));
  const jsonlBytes = readFileSync(paths.proofJsonl);
  const printSha = sha256(printBytes), jsonlSha = sha256(jsonlBytes);
  const hashProblems = [];
  if (fc.print?.sha256 && fc.print.sha256 !== printSha) hashProblems.push('fold-cut.print.sha256 与 print.png 不符');
  if (fc.pixelProof?.sha256 && fc.pixelProof.sha256 !== jsonlSha) hashProblems.push('fold-cut.pixelProof.sha256 与 pixel-proof.jsonl 不符');
  if (summary.files?.print?.sha256 && summary.files.print.sha256 !== printSha) hashProblems.push('summary.print.sha256 不符');
  if (summary.files?.pixelProofJsonl?.sha256 && summary.files.pixelProofJsonl.sha256 !== jsonlSha) hashProblems.push('summary.pixelProofJsonl.sha256 不符');
  report.artifacts = {printSha256: printSha, proofJsonlSha256: jsonlSha, printBytes: printBytes.length, proofLines: fc.pixelProof?.lines};
  if (hashProblems.length) fail('ARTIFACT_TAMPER', '产物哈希绑定', hashProblems.join('；'));
  else pass('artifact-hash', '产物齐全且哈希互锁', `print.png ${printBytes.length}B sha=${printSha.slice(0, 12)}…；record ${jsonlBytes.length}B sha=${jsonlSha.slice(0, 12)}…`);

  // ---------- 2. 解码印图、重渲染六面规范瓦片 ----------
  let printImg;
  try { printImg = decodePng(printBytes); } catch (e) { fail('PRINT_DECODE', '印图 PNG 解码', e.message); return finish(report, writeReport, dir, A); }
  const expectW = wo.paper.cols * S, expectH = wo.paper.rows * S;
  if (printImg.width !== expectW || printImg.height !== expectH) {
    fail('PRINT_DIMENSIONS', '印图尺寸=纸格×边长', `实际 ${printImg.width}×${printImg.height}，应为 ${expectW}×${expectH}`);
  } else pass('print-dimensions', '印图尺寸', `${printImg.width}×${printImg.height}`);

  const panorama = loadPanorama(wo, dir);
  // 若交付目录附带源全景快照，核对它与工单 source 描述的现有全景（demo 重建）逐字节一致
  const sourceSnapshotPath = resolve(dir, 'source-panorama.png');
  if (existsSync(sourceSnapshotPath)) {
    try {
      const snap = decodePng(readFileSync(sourceSnapshotPath));
      const canonical = wo.source?.kind === 'file' ? panorama : demo();
      let diffBytes = 0;
      const sameSize = snap.width === canonical.width && snap.height === canonical.height;
      if (sameSize) for (let i = 0; i < snap.data.length; i++) if (snap.data[i] !== canonical.data[i]) diffBytes++;
      if (!sameSize || diffBytes) fail('ARTIFACT_TAMPER', '源全景快照核对', `source-panorama.png 与工单源（${wo.source?.kind || 'demo'}）像素不一致：尺寸${snap.width}×${snap.height}/应为${canonical.width}×${canonical.height}，差异字节 ${diffBytes}`);
      else pass('source-snapshot', '源全景快照', `source-panorama.png ${snap.width}×${snap.height} 与现有全景逐字节一致，可离线追溯纹素`);
    } catch (e) { fail('SOURCE_SNAPSHOT', '源全景快照核对', e.message); }
  }
  const rotate = orientation(pose);
  const expected = Object.fromEntries(FACE_ORDER.map(f => [f, renderFace(panorama, f, S, rotate)]));

  // ---------- 3. 面完整性 / 锚格 / 上沿 / 纸格占用 ----------
  const cells = Array.isArray(fc.cells) ? fc.cells : [];
  const cellByFace = new Map(cells.map(c => [c.face, c]));
  const faceSet = new Set(cells.map(c => c.face));
  const completenessProblems = [];
  if (cells.length !== 6) completenessProblems.push(`折裁图登记 ${cells.length} 个面格，应为 6`);
  for (const f of FACE_ORDER) if (!cellByFace.has(f)) completenessProblems.push(`缺面 ${f}（${faces[f].label}）`);
  for (const c of cells) if (!FACE_ORDER.includes(c.face)) completenessProblems.push(`未知面身份 ${c.face}`);
  if (faceSet.size !== cells.length) completenessProblems.push('存在重复面格');
  const anchorCell = cellByFace.get(wo.anchor.face);
  if (anchorCell && (anchorCell.col !== wo.anchor.col || anchorCell.row !== wo.anchor.row)) {
    completenessProblems.push(`锚格不符：${wo.anchor.face} 登记在 (${anchorCell.col},${anchorCell.row})，工单锚 (${wo.anchor.col},${wo.anchor.row})`);
  }
  const kExpected = frontTopK(wo.frontTop);
  if (anchorCell && anchorCell.rotationK !== kExpected) {
    completenessProblems.push(`正面上沿不符：${wo.frontTop} 要求 k=${kExpected}，图注 k=${anchorCell.rotationK}`);
  }
  for (const c of cells) {
    if (c.col < 0 || c.row < 0 || c.col >= wo.paper.cols || c.row >= wo.paper.rows) completenessProblems.push(`面 ${c.face} 纸格 (${c.col},${c.row}) 越界`);
    if (![0, 1, 2, 3].includes(c.rotationK)) completenessProblems.push(`面 ${c.face} 旋转 k=${c.rotationK} 非四分之一整转`);
  }
  // 扫描全部纸格：登记格外必须全透明；登记格必须不透明且非空
  const occupied = new Set(cells.map(c => `${c.col},${c.row}`));
  let blankCells = [];
  for (let r = 0; r < wo.paper.rows; r++) for (let c = 0; c < wo.paper.cols; c++) {
    const isFace = occupied.has(`${c},${r}`);
    let alphaNonZero = 0, colorVariance = 0;
    const seen = new Set();
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = ((r * S + y) * printImg.width + (c * S + x)) * 4;
      const a = printImg.data[i + 3];
      if (a !== 0) alphaNonZero++;
      if (isFace && a !== 255) completenessProblems.push(`面格 (${c},${r}) 含非不透明像素 alpha=${a}`);
      seen.add(printImg.data[i] + ',' + printImg.data[i + 1] + ',' + printImg.data[i + 2]);
    }
    if (!isFace && alphaNonZero > 0) completenessProblems.push(`未登记纸格 (${c},${r}) 印有像素（多余面/越界印格）`);
    if (isFace && alphaNonZero === 0) blankCells.push(`(${c},${r})`);
    if (isFace && seen.size < 4) blankCells.push(`(${c},${r})-纯色`);
  }
  if (blankCells.length) completenessProblems.push(`印图中空白/缺面格：${blankCells.join(' ')}`);
  if (completenessProblems.length) {
    const detail = completenessProblems.slice(0, 12).join('；') + (completenessProblems.length > 12 ? `；…共 ${completenessProblems.length} 项` : '');
    fail('MISSING_FACE', '六面完整、锚格与上沿', detail);
  } else pass('face-completeness', '六面齐全且锚格/上沿正确', `6/6 面；${wo.anchor.face}@(${wo.anchor.col},${wo.anchor.row}) k=${kExpected}（上沿朝${wo.frontTop}）；其余纸格全透明`);

  // ---------- 4. 逐面方向 + 镜像检测（印图像素 vs 独立重渲染） ----------
  const orientationProblems = [];
  for (const f of FACE_ORDER) {
    const c = cellByFace.get(f);
    if (!c) continue;
    const E = expected[f].data;
    const P = new Uint8ClampedArray(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const [lx, ly] = forwardPaper(c.rotationK, x, y, S);
      const pi = ((c.row * S + ly) * printImg.width + (c.col * S + lx)) * 4;
      const ti = (y * S + x) * 4;
      P[ti] = printImg.data[pi]; P[ti + 1] = printImg.data[pi + 1]; P[ti + 2] = printImg.data[pi + 2]; P[ti + 3] = printImg.data[pi + 3];
    }
    // P 是“按图注 k 复位后的规范帧”；直接与 E 比
    let claimedMismatch = 0, claimedMaxDiff = 0;
    for (let i = 0; i < E.length; i++) { const d = Math.abs(E[i] - P[i]); if (d > 0) claimedMismatch++; claimedMaxDiff = Math.max(claimedMaxDiff, d); }
    // 枚举其它旋转解释（把印格当作按 t 放置的 E）
    let bestRot = {k: c.rotationK, mismatch: claimedMismatch};
    for (let k = 0; k < 4; k++) {
      let mism = 0;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const [lx, ly] = forwardPaper(k, x, y, S);
        const pi = ((c.row * S + ly) * printImg.width + (c.col * S + lx)) * 4;
        const ti = (y * S + x) * 4;
        if (printImg.data[pi] !== E[ti] || printImg.data[pi + 1] !== E[ti + 1] || printImg.data[pi + 2] !== E[ti + 2] || printImg.data[pi + 3] !== E[ti + 3]) mism++;
      }
      if (mism < bestRot.mismatch) bestRot = {k, mismatch: mism};
    }
    // 镜像组：E 先水平镜像再按 k 放置，与印格比较；任一带镜像变换零差异即镜像装贴
    let mirrorBest = {k: -1, mismatch: Infinity};
    const mirrored = new Uint8ClampedArray(E.length);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const sx = S - 1 - x;
      const dst = (y * S + x) * 4, src = (y * S + sx) * 4;
      mirrored[dst] = E[src]; mirrored[dst + 1] = E[src + 1]; mirrored[dst + 2] = E[src + 2]; mirrored[dst + 3] = E[src + 3];
    }
    for (let k = 0; k < 4; k++) {
      let mism = 0;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const [lx, ly] = forwardPaper(k, x, y, S);
        const pi = ((c.row * S + ly) * printImg.width + (c.col * S + lx)) * 4;
        const ti = (y * S + x) * 4;
        if (printImg.data[pi] !== mirrored[ti] || printImg.data[pi + 1] !== mirrored[ti + 1] || printImg.data[pi + 2] !== mirrored[ti + 2] || printImg.data[pi + 3] !== mirrored[ti + 3]) mism++;
      }
      if (mism < mirrorBest.mismatch) mirrorBest = {k, mismatch: mism};
    }
    report.perFace.push({face: f, label: faces[f].label, cell: [c.col, c.row], claimedK: c.rotationK,
      claimedMismatchedBytes: claimedMismatch, maxChannelDiff: claimedMaxDiff,
      bestRotationInterpretation: bestRot, bestMirror: mirrorBest});
    if (claimedMismatch !== 0) orientationProblems.push(`${f} 按图注 k=${c.rotationK} 复位后 ${claimedMismatch} 字节与射线重渲染不符（最大差 ${claimedMaxDiff}）`);
    if (bestRot.k !== c.rotationK) orientationProblems.push(`${f} 印图实际方向匹配 k=${bestRot.k}（${bestRot.mismatch} 字节差），与图注 k=${c.rotationK} 不符`);
    if (mirrorBest.mismatch === 0) orientationProblems.push(`${f} 存在精确镜像匹配（mirror+k${mirrorBest.k}）：疑似镜像面`);
  }
  const mirrorFaces = report.perFace.filter(p => p.bestMirror.mismatch === 0).map(p => p.face);
  if (mirrorFaces.length) fail('MIRROR_DETECTED', '各面方向（旋转不镜像）', `镜像面：${mirrorFaces.join(', ')}`);
  else if (orientationProblems.length) fail('ORIENTATION_PIXEL', '各面方向像素复验', orientationProblems.join('；'));
  else pass('orientation-pixels', '逐面方向与像素复原', `6 面按图注旋转复位后与世界射线重渲染逐字节一致；4 旋转/4 镜像枚举中无镜像精确匹配`);

  // ---------- 5. 逐面像素校对记录：射线→原面/纹素/纸格/颜色 全链 ----------
  const recordErrors = [];
  let recordCount = 0;
  const lines = jsonlBytes.toString('utf8').split('\n').filter(l => l.length);
  const expectedRows = 6 * S * S;
  if (lines.length !== expectedRows) recordErrors.push(`记录行数 ${lines.length}，应为 ${expectedRows}`);
  const rowIndexByFace = new Map(FACE_ORDER.map((f, i) => [f, i]));
  const seenCount = new Array(6).fill(0);
  for (const line of lines) {
    let r;
    try { r = JSON.parse(line); } catch { recordErrors.push('存在无法解析的 JSONL 行'); continue; }
    recordCount++;
    const fi = rowIndexByFace.get(r.face);
    if (fi === undefined || r.order !== fi) { recordErrors.push(`行 ${recordCount} 面顺序错误：order=${r.order} face=${r.face}`); continue; }
    if (seenCount[fi]++ >= S * S) { recordErrors.push(`${r.face} 记录超过 ${S * S} 行`); continue; }
    const {x, y} = r.tile;
    const u = coordinate(x, S), v = coordinate(y, S);
    if (!approx(r.tile.u, u, 1e-9) || !approx(r.tile.v, v, 1e-9)) recordErrors.push(`${r.face}(${x},${y}) u/v 与 grid.coordinate 不符`);
    const world = direction(r.face, u, v);
    if (!r.world.every((w, i) => approx(w, world[i], 1e-5))) recordErrors.push(`${r.face}(${x},${y}) world 射线不符`);
    const pw = rotate(world);
    if (!r.poseWorld.every((w, i) => approx(w, pw[i], 1e-5))) recordErrors.push(`${r.face}(${x},${y}) poseWorld 不符`);
    const sp = spherical(pw);
    if (!approx(r.spherical.longitude, sp.longitude, 1e-5) || !approx(r.spherical.latitude, sp.latitude, 1e-5) ||
        !approx(r.spherical.u, sp.u, 1e-6) || !approx(r.spherical.v, sp.v, 1e-6)) {
      recordErrors.push(`${r.face}(${x},${y}) 经纬坐标不符`);
    }
    const fx = sp.u * panorama.width - 0.5, fy = sp.v * panorama.height - 0.5;
    const tx = Math.floor(fx), ty = Math.floor(fy);
    if (r.texel.x !== tx || r.texel.y !== ty || !approx(r.texel.dx, fx - tx, 1e-5) || !approx(r.texel.dy, fy - ty, 1e-5)) {
      recordErrors.push(`${r.face}(${x},${y}) 纹素足迹不符`);
    }
    // 用现有取样链独立重算颜色，并与记录色、重渲染瓦片色比对
    const sampled = sampling(panorama, sp.u, sp.v);
    const byte = new Uint8ClampedArray(sampled);
    const E = expected[r.face].data;
    const ti = (y * S + x) * 4;
    for (let c = 0; c < 4; c++) {
      if (r.color[c] !== E[ti + c]) recordErrors.push(`${r.face}(${x},${y}) 记录色≠重渲染瓦片`);
      if (r.color[c] !== byte[c]) recordErrors.push(`${r.face}(${x},${y}) 记录色≠sampling 重算`);
    }
    // 纸格落点与印图像素
    const c = cellByFace.get(r.face);
    const [lx, ly] = forwardPaper(c.rotationK, x, y, S);
    if (r.paper.col !== c.col || r.paper.row !== c.row || r.paper.x !== c.col * S + lx || r.paper.y !== c.row * S + ly || r.paper.rotationK !== c.rotationK) {
      recordErrors.push(`${r.face}(${x},${y}) 纸格映射不符`);
    }
    const pi = (r.paper.y * printImg.width + r.paper.x) * 4;
    for (let c2 = 0; c2 < 4; c2++) if (r.printColor[c2] !== printImg.data[pi + c2]) recordErrors.push(`${r.face}(${x},${y}) 记录印图色≠print.png`);
    if (recordErrors.length > 20) break; // 控制报告体量
  }
  report.trace = {records: recordCount, expectedRows, recordErrors: recordErrors.length, truncated: recordErrors.length > 20};
  for (let i = 0; i < 6; i++) if (seenCount[i] !== S * S) recordErrors.push(`面 ${FACE_ORDER[i]} 记录行数 ${seenCount[i]}≠${S * S}`);
  if (recordErrors.length) fail('PIXEL_RECORD', '逐面像素记录全链复核', `共核 ${recordCount} 行；首批错误：${recordErrors.slice(0, 8).join('；')}`);
  else pass('pixel-record', '逐面像素校对记录', `${recordCount} 行全部通过：世界射线→原面→经纬→纹素足迹→线性取样颜色→纸格→print.png 像素一致；面序 ${FACE_ORDER.join('→')}`);

  // ---------- 6. 折裁几何独立复核：折痕 + 裁边配对 + 端点对应（反接检测） ----------
  const geoProblems = [];
  const cellMap = new Map(cells.map(c => [c.face, c]));
  const cellCornerVertex = (cell, canonSide) => {
    const info = model.sideInfo[cell.face][canonSide];
    const paperSide = canonSideToPaper(canonSide, cell.rotationK);
    const map = {};
    for (const [cn] of CANON_CORNERS[canonSide]) {
      const pc = mapCanonicalCorner(cell.rotationK, cn);
      map[pc] = info.traversal.find(t => t.corner === cn).vertex;
    }
    return {paperSide, map, eid: info.eid};
  };
  const gridXY = (cell, pc) => {
    const {col: c, row: r} = cell;
    return {TL: [c, r], TR: [c + 1, r], BL: [c, r + 1], BR: [c + 1, r + 1]}[pc];
  };
  const checkSideEndpoints = (sideRec, cell) => {
    // sideRec 是 fold-cut.json 里的 side 记录：{face,canonSide,paperSide,cell,endpoints:[{paperCorner,gridCorner,vertex,endpointCode?}]}
    const own = cellCornerVertex(cell, sideRec.canonSide);
    if (own.paperSide !== sideRec.paperSide) geoProblems.push(`${sideRec.face} 规范边 ${sideRec.canonSide} 在 k=${cell.rotationK} 下应为纸边 ${own.paperSide}，图注 ${sideRec.paperSide}`);
    for (const ep of sideRec.endpoints) {
      const truthVertex = own.map[ep.paperCorner];
      if (truthVertex === undefined) { geoProblems.push(`${sideRec.face} 端点纸角 ${ep.paperCorner} 不属于纸边 ${sideRec.paperSide}`); continue; }
      if (ep.vertex !== truthVertex) geoProblems.push(`裁/折边 ${sideRec.face}:${sideRec.canonSide} 纸角 ${ep.paperCorner}(${JSON.stringify(ep.gridCorner)}) 图注顶点 ${ep.vertex}，几何应为 ${truthVertex}（端点反接/错配）`);
      const xy = gridXY(cell, ep.paperCorner);
      if (ep.gridCorner[0] !== xy[0] || ep.gridCorner[1] !== xy[1]) geoProblems.push(`${sideRec.face} 端点 gridCorner 标注错误`);
    }
  };
  // 6a. 折痕
  const foldIds = [];
  for (const fe of fc.foldEdges || []) {
    foldIds.push(fe.edgeId);
    if (!model.edgeMap.has(fe.edgeId)) { geoProblems.push(`折痕 ${fe.edgeId} 不是方盒棱`); continue; }
    const e = model.edgeMap.get(fe.edgeId);
    if (fe.sides.length !== 2) { geoProblems.push(`折痕 ${fe.edgeId} 侧边数 ${fe.sides.length}`); continue; }
    for (const s of fe.sides) {
      const cell = cellMap.get(s.face);
      if (!cell) { geoProblems.push(`折痕 ${fe.edgeId} 引用缺面 ${s.face}`); continue; }
      checkSideEndpoints(s, cell);
    }
    // 两侧共享同一线段：绝对格点集合一致且同格点同顶点
    const [sa, sb] = fe.sides;
    const ca = new Map(sa.endpoints.map(ep => [ep.gridCorner.join(','), ep.vertex]));
    const cb = new Map(sb.endpoints.map(ep => [ep.gridCorner.join(','), ep.vertex]));
    for (const [gk, v] of ca) if (cb.get(gk) !== v) geoProblems.push(`折痕 ${fe.edgeId} 共格端点在格点 ${gk} 顶点不一致（折叠错位）`);
  }
  if (foldIds.length !== 5) geoProblems.push(`折痕数 ${foldIds.length}≠5`);
  if (new Set(foldIds).size !== foldIds.length) geoProblems.push('折痕棱 id 重复');

  // 6b. 裁边配对
  const cutIds = [];
  const pairCodes = [];
  for (const pair of fc.cutPairs || []) {
    pairCodes.push(pair.pairCode);
    cutIds.push(pair.edgeId);
    if (!model.edgeMap.has(pair.edgeId)) { geoProblems.push(`裁边 ${pair.edgeId} 不是方盒棱`); continue; }
    const e = model.edgeMap.get(pair.edgeId);
    if (pair.faces?.join('|') !== pair.edgeId && pair.faces?.slice().sort().join('|') !== pair.edgeId) {
      // edgeId 已按 FACE_ORDER 排序；pair.faces 可能同序或反序
      if (!(pair.faces?.length === 2 && new Set(pair.faces).size === 2 && pair.faces.every(f => e.faces.includes(f)))) {
        geoProblems.push(`配对 ${pair.pairCode} 面集合 ${JSON.stringify(pair.faces)} 与棱 ${pair.edgeId} 不符`);
      }
    }
    if (pair.sides.length !== 2) { geoProblems.push(`配对 ${pair.pairCode} 侧边数≠2`); continue; }
    const [s0, s1] = pair.sides;
    if (!e.sides.some(r => r.face === s0.face && r.side === s0.canonSide)) geoProblems.push(`${pair.pairCode} 侧 ${s0.face}:${s0.canonSide} 不是棱 ${pair.edgeId} 的真实侧边`);
    if (!e.sides.some(r => r.face === s1.face && r.side === s1.canonSide)) geoProblems.push(`${pair.pairCode} 侧 ${s1.face}:${s1.canonSide} 不是棱 ${pair.edgeId} 的真实侧边`);
    for (const s of pair.sides) {
      const cell = cellMap.get(s.face);
      if (!cell) { geoProblems.push(`配对 ${pair.pairCode} 引用缺面 ${s.face}`); continue; }
      checkSideEndpoints(s, cell);
    }
    // 端点对应表：同码必须指向同一方盒顶点，且两次出现的几何重算顶点一致；码名须与“排序顶点+a/b”派生一致
    const sortedVerts = [...e.vertices].sort();
    for (const link of pair.endpointLinks || []) {
      const expectedCode = `${pair.pairCode}${sortedVerts[0] === link.vertex ? 'a' : 'b'}`;
      if (link.endpointCode !== expectedCode) geoProblems.push(`${pair.pairCode} 端点码 ${link.endpointCode} 与顶点 ${link.vertex} 的派生码 ${expectedCode} 不符（疑似反接/换码）`);
      if (!e.vertices.has(link.vertex)) geoProblems.push(`${pair.pairCode} 端点顶点 ${link.vertex} 不属于棱 ${pair.edgeId}`);
      if ((link.occurrences || []).length !== 2) geoProblems.push(`${link.endpointCode} 出现次数=${link.occurrences?.length}，应为 2`);
      for (const occ of link.occurrences || []) {
        const cell = cellMap.get(occ.face);
        const sideRec = pair.sides.find(s => s.face === occ.face);
        const ep = sideRec?.endpoints.find(x => x.paperCorner === occ.paperCorner && x.gridCorner[0] === occ.gridCorner[0] && x.gridCorner[1] === occ.gridCorner[1]);
        if (!ep || ep.vertex !== link.vertex) geoProblems.push(`${link.endpointCode} 的纸角出现 ${JSON.stringify(occ.gridCorner)} 与配对表不一致（裁边反接）`);
      }
    }
    // 反接兜底：两条纸边上携带同一 endpointCode 的端点，其独立几何顶点必须相同
    const codeVertex = new Map();
    for (const s of pair.sides) for (const ep of s.endpoints) {
      const code = ep.endpointCode;
      if (!code) continue;
      if (codeVertex.has(code) && codeVertex.get(code) !== ep.vertex) geoProblems.push(`配对 ${pair.pairCode} 端点码 ${code} 在两侧对应不同顶点（交叉反接）`);
      codeVertex.set(code, ep.vertex);
    }
  }
  // 12 棱 partition：折 5 + 裁 7，不重不漏，且裁边全在工单白名单
  const allEdges = new Set(model.edges.map(e => e.id));
  const partition = [...foldIds, ...cutIds];
  if (partition.length !== 12 || new Set(partition).size !== 12 || partition.some(id => !allEdges.has(id))) {
    geoProblems.push(`折/裁棱 partition 异常：折${foldIds.length}+裁${cutIds.length}=${partition.length}，去重${new Set(partition).size}`);
  }
  const allowed = new Set(wo.allowedCutEdges || []);
  for (const id of cutIds) if (!allowed.has(id)) geoProblems.push(`裁边 ${id} 不在工单“只许裁开”白名单内`);
  if (fc.allowedCutEdges && JSON.stringify([...fc.allowedCutEdges].sort()) !== JSON.stringify([...(wo.allowedCutEdges || [])].sort())) {
    geoProblems.push('fold-cut.json 的 allowedCutEdges 与工单不一致');
  }
  // 图注签名/外接矩形必须能由 cells 重算
  const sig = FACE_ORDER.map(f => { const c = cellMap.get(f); return `${f}@${c.col},${c.row},k${c.rotationK}`; }).join('|');
  if (fc.chosenSignature && fc.chosenSignature !== sig) geoProblems.push('chosenSignature 与 cells 重算签名不符');
  let minC = 1e9, maxC = -1e9, minR = 1e9, maxR = -1e9;
  for (const c of cells) { minC = Math.min(minC, c.col); maxC = Math.max(maxC, c.col); minR = Math.min(minR, c.row); maxR = Math.max(maxR, c.row); }
  const bb = {minCol: minC, maxCol: maxC, minRow: minR, maxRow: maxR, widthCells: maxC - minC + 1, heightCells: maxR - minR + 1, areaCells: (maxC - minC + 1) * (maxR - minR + 1)};
  if (fc.bbox && (fc.bbox.areaCells !== bb.areaCells || fc.bbox.widthCells !== bb.widthCells || fc.bbox.heightCells !== bb.heightCells)) {
    geoProblems.push(`bbox 图注 ${JSON.stringify(fc.bbox)} 与重算 ${JSON.stringify(bb)} 不符`);
  }
  if (geoProblems.length) fail('CUT_REVERSED', '裁边配对与端点对应（反接检测）', geoProblems.slice(0, 12).join('；') + (geoProblems.length > 12 ? `；…共 ${geoProblems.length} 项` : ''));
  else pass('fold-cut-geometry', '折裁几何独立复核', `5 条折痕共格端点逐点一致；7 对裁边（${pairCodes.join(',')}）覆盖其余 7 棱；14 个端点码两侧同顶点、无交叉反接；裁边均在工单白名单；bbox=${bb.widthCells}×${bb.heightCells}=${bb.areaCells}`);

  // ---------- 7. 最优排法 oracle 复核（使用求解器自带的规范几何模型；物理复验仍用上面的独立模型） ----------
  try {
    const search = enumerateLayouts(wo);
    report.optimality = {totalLayouts: search.totalLayouts, feasibleCount: search.feasibleCount, bestSignature: search.best?.signature || null};
    if (!search.best) fail('OPTIMALITY', '最小外接矩形排法复核', '工单约束下枚举无可行排法');
    else if (search.best.signature !== fc.chosenSignature) fail('OPTIMALITY', '最小外接矩形排法复核', `交付签名≠枚举最优：${search.best.signature}（area=${search.best.bbox.areaCells}）`);
    else pass('selection-optimality', '外接矩形面积最小', `独立枚举 ${search.totalLayouts} 种排法、白名单可行 ${search.feasibleCount} 种；交付排法即最优（area=${search.best.bbox.areaCells} 格，并列裁决 ${JSON.stringify(wo.selection?.tieBreak || [])}）`);
  } catch (e) { fail('OPTIMALITY', '最优排法复核异常', e.message); }

  // ---------- 8. SVG 折裁图与印图绑定、标注齐全 ----------
  try {
    const svgPath = paths.svg;
    if (existsSync(svgPath)) {
      const svg = readFileSync(svgPath, 'utf8');
      const svgProblems = [];
      if (!svg.includes('<svg') || !svg.trimEnd().endsWith('</svg>')) svgProblems.push('SVG 结构不完整');
      const m = svg.match(/href="data:image\/png;base64,([^"]+)"/);
      if (!m) svgProblems.push('SVG 未内嵌印图 data URI');
      else if (sha256(Buffer.from(m[1], 'base64')) !== printSha) svgProblems.push('SVG 内嵌印图与 print.png 字节不一致');
      for (const p of fc.cutPairs || []) {
        if (!svg.includes(p.pairCode)) svgProblems.push(`SVG 缺配对标号 ${p.pairCode}`);
        for (const link of p.endpointLinks || []) {
          const tag = `${p.pairCode.slice(1)}${link.endpointCode.slice(-1)}`;
          if (!svg.includes(`>${tag}<`) && !svg.includes(`>${tag} `)) svgProblems.push(`SVG 缺端点码 ${tag}`);
        }
      }
      for (const fe of fc.foldEdges || []) if (!svg.includes(fe.foldCode)) svgProblems.push(`SVG 缺折痕标号 ${fe.foldCode}`);
      if (svgProblems.length) fail('SVG_DIAGRAM', '折裁图 SVG 核对', svgProblems.join('；'));
      else pass('svg-diagram', '折裁图 SVG', `内嵌印图与 print.png 同哈希；${fc.cutPairs.length} 组配对、${(fc.cutPairs.length * 2)} 个端点码、${fc.foldEdges.length} 条折痕标注齐全`);
    }
  } catch (e) { fail('SVG_DIAGRAM', '折裁图 SVG 核对异常', e.message); }

  return finish(report, writeReport, dir, A);
}

function finish(report, writeReport, dir, A) {
  report.verdict = report.rejectionCodes.length ? 'REJECT' : 'ACCEPT';
  if (writeReport) {
    writeFileSync(resolve(dir, A.acceptanceReport || 'acceptance-report.json'), JSON.stringify(report, null, 2));
    writeFileSync(resolve(dir, A.acceptanceMarkdown || '验收报告.md'), renderMarkdown(report));
  }
  return report;
}

function renderMarkdown(r) {
  const L = [];
  L.push(`# 灯箱装盒复验报告（${r.verdict === 'ACCEPT' ? '✅ 准予装盒' : '❌ 拒装'}）`);
  L.push('');
  L.push(`- 工单：\`${r.workOrder.id}\`（${r.workOrder.path}）`);
  L.push(`- 复验时间：${r.generatedAt}`);
  L.push(`- 复验依据：实收 \`print.png\`、\`fold-cut.json/svg\`、\`pixel-proof.jsonl\`、工单；源全景按工单 source 描述用现有 \`domain/demo.js\` 与 \`domain/sampling.js\` 独立重算。`);
  L.push(`- 裁决：**${r.verdict}**${r.rejectionCodes.length ? `；拒装代码：${[...new Set(r.rejectionCodes)].join(', ')}` : ''}`);
  L.push('');
  L.push('## 检查项');
  L.push('');
  L.push('| 检查 | 结果 | 说明 |');
  L.push('| --- | --- | --- |');
  for (const c of r.checks) L.push(`| ${c.name} (\`${c.id}\`) | ${c.status === 'PASS' ? '通过' : '**失败**'} | ${String(c.detail).replace(/\|/g, '／')} |`);
  L.push('');
  if (r.perFace?.length) {
    L.push('## 逐面方向与像素复原');
    L.push('');
    L.push('| 面 | 身份 | 纸格 | 图注 k | 复位字节差 | 最佳旋转解释 | 最佳镜像匹配(字节差) |');
    L.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const p of r.perFace) {
      L.push(`| ${p.face} | ${p.label} | (${p.cell[0]},${p.cell[1]}) | ${p.claimedK} | ${p.claimedMismatchedBytes} | k=${p.bestRotationInterpretation.k} / ${p.bestRotationInterpretation.mismatch}B | k=${p.bestMirror.k} / ${p.bestMirror.mismatch}B |`);
    }
    L.push('');
  }
  if (r.trace?.records) L.push(`## 像素记录追溯\n\n逐行核对 ${r.trace.records}/${r.trace.expectedRows} 条记录，错误 ${r.trace.recordErrors} 条；链路：世界射线 → 原面 → 经纬 → 纹素足迹 → 线性采样颜色 → 纸格坐标 → print.png 颜色。\n`);
  if (r.optimality) L.push(`## 排法最优性\n\n枚举 ${r.optimality.totalLayouts} 种排法、工单白名单可行 ${r.optimality.feasibleCount} 种；最优签名 \`${r.optimality.bestSignature}\`。\n`);
  if (r.verdict === 'REJECT') {
    L.push('## 拒装理由');
    for (const c of r.checks.filter(c => c.status === 'FAIL')) L.push(`- **${c.id}**：${c.detail}`);
    L.push('');
    L.push('依据工单约定：缺面、镜像或裁边反接均拒装；上述任一硬检查失败即不得折装。');
  } else {
    L.push('## 结论');
    L.push('六面齐全、方向仅旋转无镜像、5 条折痕与 7 对裁边端点全部对应、像素沿世界射线可复原、排法外接矩形面积最小，**准予折装**。');
  }
  L.push('');
  return L.join('\n');
}

// CLI
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const woArg = process.argv[2] || resolve(process.cwd(), 'deliverables/work-order.json');
  const dirArg = process.argv[3] || dirname(resolve(woArg));
  runVerification({woPath: woArg, dir: dirArg}).then(r => {
    console.log(`\n复验裁决：${r.verdict}`);
    for (const c of r.checks) console.log(`  [${c.status === 'PASS' ? 'PASS' : 'FAIL'}] ${c.name}: ${String(c.detail).slice(0, 180)}`);
    if (r.verdict === 'REJECT') { console.error('拒装代码:', [...new Set(r.rejectionCodes)].join(', ')); process.exit(2); }
    console.log(`报告已写入 ${resolve(dirArg, 'acceptance-report.json')} 与 验收报告.md`);
  }).catch(e => { console.error(e); process.exit(1); });
}
