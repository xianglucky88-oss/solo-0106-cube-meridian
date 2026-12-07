// 灯箱印件生成器（工单 -> 印图 + 折裁图 + 逐面像素校对记录）。
// 用法：node tools/lightbox/make-deliverables.js [work-order.json]
// 全部全景旋转/取样/面方向沿用 domain/*；本脚本只负责排法求解、纸面旋转拼装与出件。
import {mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname, resolve, isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

import {demo} from '../../domain/demo.js';
import {faces} from '../../domain/faces.js';
import {raster} from '../../domain/raster.js';
import {orientation} from '../../domain/rotation.js';
import {renderFace} from '../../domain/render.js';
import {coordinate} from '../../domain/grid.js';
import {ray} from '../../domain/camera.js';
import {validate} from '../../domain/validation.js';
import {encodePng, decodePng} from './png-codec.js';
import {
  FACE_ORDER, FACE_INDEX, buildCubeModel, paperEdgeVertexMap, SIDE_CORNERS_PAPER,
} from './cube-model.js';
import {enumerateLayouts} from './layout-search.js';
import {buildFoldCutSvg} from './fold-cut-svg.js';

const here = dirname(fileURLToPath(import.meta.url));
const woPath = resolve(process.argv[2] || resolve(here, '../../deliverables/work-order.json'));
const wo = JSON.parse(readFileSync(woPath, 'utf8'));
const woDir = dirname(woPath);
const outDir = isAbsolute(wo.outputDir || 'deliverables')
  ? (wo.outputDir || 'deliverables')
  : resolve(process.cwd(), wo.outputDir || 'deliverables');
mkdirSync(outDir, {recursive: true});

const S = wo.edgeLengthPx;
const pose = wo.source?.pose || {yaw: 0, pitch: 0, roll: 0};

function loadSource(order, baseDir) {
  if (order?.kind === 'file' && order.path) {
    const p = isAbsolute(order.path) ? order.path : resolve(baseDir, order.path);
    return decodePng(readFileSync(p));
  }
  return demo(); // 现有内置 2:1 全景
}
const panorama = loadSource(wo.source, woDir);
validate(panorama, {size: S, ...pose});

// 1) 排法求解（外接矩形面积最小的可行排法）
const model = buildCubeModel();
const search = enumerateLayouts(wo, model);
if (!search.best) {
  throw new Error(`工单无可行排法：枚举 ${search.totalLayouts} 种，白名单通过 0；拒绝原因 ${JSON.stringify(search.rejects)}`);
}
const plan = search.best;
console.log(`[排法] 枚举 ${search.totalLayouts} 种，白名单可行 ${search.feasibleCount} 种；选中 ${plan.signature}`);
console.log(`[排法] 外接矩形 ${plan.bbox.widthCells}×${plan.bbox.heightCells}=${plan.bbox.areaCells} 格；裁边对 ${plan.cutPairs.length} 组`);

// 2) 沿用现有全景旋转与取样，渲染“打印前”的六面规范瓦片（原图顺序）
const rotate = orientation(pose);
const tiles = Object.fromEntries(FACE_ORDER.map(f => [f, renderFace(panorama, f, S, rotate)]));

// 3) 按纸面方向拼装整张可用纸格印图（每格一面； quarter-turn 为像素置换，不做插值、不镜像）
const PW = wo.paper.cols * S, PH = wo.paper.rows * S;
const print = raster(PW, PH);
const rotationMap = {
  0: (x, y) => [x, y],
  1: (x, y) => [S - 1 - y, x],       // 顺时针 90°
  2: (x, y) => [S - 1 - x, S - 1 - y],
  3: (x, y) => [y, S - 1 - x],       // 顺时针 270°
};
for (const f of FACE_ORDER) {
  const p = plan.placements[f];
  const tile = tiles[f];
  const map = rotationMap[((p.k % 4) + 4) % 4];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const [lx, ly] = map(x, y);
      const sx = (y * S + x) * 4;
      const dx = ((p.r * S + ly) * PW + (p.c * S + lx)) * 4;
      print.data.set(tile.data.subarray(sx, sx + 4), dx);
    }
  }
}

// 3b) 最小外接矩形裁剪图（优化目标矩形的紧裁剪，空洞保持透明）
const bb = plan.bbox;
const BW = bb.widthCells * S, BH = bb.heightCells * S;
const printBbox = raster(BW, BH);
for (let y = 0; y < BH; y++) {
  const srcY = bb.minRow * S + y;
  printBbox.data.set(
    print.data.subarray((srcY * PW + bb.minCol * S) * 4, (srcY * PW + bb.minCol * S + BW) * 4),
    y * BW * 4,
  );
}

// 4) 输出印图 PNG
const printPng = encodePng(print.width, print.height, print.data);
const printBboxPng = encodePng(printBbox.width, printBbox.height, printBbox.data);
writeFileSync(resolve(outDir, wo.artifacts?.print || 'print.png'), printPng);
writeFileSync(resolve(outDir, wo.artifacts?.printBbox || 'print-bbox.png'), printBboxPng);

// 4a) 源全景快照（现有内置 demo 的逐字节重建；供离线纹素追溯，非四类必交产物之一）
const sourcePng = encodePng(panorama.width, panorama.height, panorama.data);
writeFileSync(resolve(outDir, 'source-panorama.png'), sourcePng);

// 4b) 打印前原图顺序的逐面规范瓦片 PNG
const proofDir = resolve(outDir, wo.artifacts?.proofFaceDir || 'proof-faces');
mkdirSync(proofDir, {recursive: true});
const faceFiles = [];
for (let i = 0; i < FACE_ORDER.length; i++) {
  const f = FACE_ORDER[i];
  const buf = encodePng(S, S, tiles[f].data);
  const name = `${i}-${f}.png`;
  writeFileSync(resolve(proofDir, name), buf);
  faceFiles.push({order: i, face: f, file: `${wo.artifacts?.proofFaceDir || 'proof-faces'}/${name}`, sha256: sha256(buf)});
}

// 5) 逐面像素校对记录（JSONL，行序=原图顺序 px,nx,py,ny,pz,nz；每面行序 tile y 外 x 内）
const r6 = n => Number(n.toFixed(6));
const r9 = n => Number(n.toFixed(9));
const recordLines = [];
const faceStats = [];
for (let i = 0; i < FACE_ORDER.length; i++) {
  const f = FACE_ORDER[i];
  const p = plan.placements[f];
  const tile = tiles[f];
  const map = rotationMap[((p.k % 4) + 4) % 4];
  let tileHash = createHash('sha256');
  tileHash.update(Buffer.from(tile.data.buffer, tile.data.byteOffset, tile.data.byteLength));
  let regionHash = createHash('sha256');
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = coordinate(x, S), v = coordinate(y, S);
      const rayResult = ray(f, u, v, rotate);
      const world = rayResult.world;
      const sp = rayResult.source; // spherical: longitude/latitude/u/v
      const poseWorld = rotate(world);
      const fx = sp.u * panorama.width - 0.5;
      const fy = sp.v * panorama.height - 0.5;
      const tx = Math.floor(fx), ty = Math.floor(fy);
      const dx = fx - tx, dy = fy - ty;
      const [lx, ly] = map(x, y);
      const paperX = p.c * S + lx, paperY = p.r * S + ly;
      const color = Array.from(tile.data.subarray((y * S + x) * 4, (y * S + x) * 4 + 4));
      const printColor = Array.from(print.data.subarray((paperY * PW + paperX) * 4, (paperY * PW + paperX) * 4 + 4));
      regionHash.update(Buffer.from(print.data.buffer, print.data.byteOffset + (paperY * PW + paperX) * 4, 4));
      recordLines.push(JSON.stringify({
        order: i, face: f, size: S,
        tile: {x, y, u: r9(u), v: r9(v)},
        world: world.map(r6),
        poseWorld: poseWorld.map(r6),
        spherical: {longitude: r6(sp.longitude), latitude: r6(sp.latitude), u: r9(sp.u), v: r9(sp.v)},
        texel: {x: tx, y: ty, dx: r6(dx), dy: r6(dy), sourceWidth: panorama.width, sourceHeight: panorama.height},
        color,
        paper: {col: p.c, row: p.r, rotationK: p.k, x: paperX, y: paperY},
        printColor,
      }));
    }
  }
  faceStats.push({
    order: i, face: f, label: faces[f].label,
    cell: {col: p.c, row: p.r}, rotationK: p.k, rotationDegrees: p.k * 90,
    tilePng: faceFiles[i].file, tileSha256: faceFiles[i].sha256,
    tileRgbaSha256: tileHash.digest('hex'),
    printedCellRgbaSha256: regionHash.digest('hex'),
    pixels: S * S,
  });
}
const proofJsonl = Buffer.from(recordLines.join('\n') + '\n', 'utf8');
writeFileSync(resolve(outDir, wo.artifacts?.pixelProofJsonl || 'pixel-proof.jsonl'), proofJsonl);

// 6) 折裁图数据（foldEdges + cutPairs + 端点对应）
function edgeSideRecords(eid) {
  const e = model.edgeMap.get(eid);
  return e.sides.map(rec => {
    const p = plan.placements[rec.face];
    const mapped = paperEdgeVertexMap(p, rec.side, model);
    const endpoints = SIDE_CORNERS_PAPER[mapped.paperSide].map(pc => {
      const {c, r} = p;
      const cornerXY = {TL: [c, r], TR: [c + 1, r], BL: [c, r + 1], BR: [c + 1, r + 1]}[pc];
      return {paperCorner: pc, gridCorner: cornerXY, vertex: mapped.map[pc]};
    });
    return {face: rec.face, canonSide: rec.side, paperSide: mapped.paperSide, cell: {col: p.c, row: p.r}, endpoints};
  });
}
const foldEdges = plan.hingeEdges.map((eid, i) => ({
  foldCode: `F${i + 1}`,
  edgeId: eid,
  faces: model.edgeMap.get(eid).faces,
  axis: 'xyz'[model.edgeMap.get(eid).axis],
  sides: edgeSideRecords(eid),
}));
const endpointLegend = plan.cutPairs.flatMap(pair =>
  pair.endpointLinks.map(link => ({...link, pairCode: pair.pairCode, tag: `${pair.pairCode.slice(1)}${link.endpointCode.slice(-1)}`})));

const foldCut = {
  schema: 'lightbox-fold-cut/1',
  workOrderId: wo.id,
  generatedAt: new Date().toISOString(),
  coordinateConvention: '纸格 col 向右、row 向下，左上角为 (0,0)；印图像素原点与纸格一致；每格 cellPx 像素；SVG/JSON 中 gridCorner 为格点坐标（单位=格）。',
  cellPx: S,
  paper: wo.paper,
  anchor: wo.anchor,
  frontTop: wo.frontTop,
  frontRotationK: search.k0,
  selection: wo.selection,
  enumeration: {totalLayouts: search.totalLayouts, feasibleCount: search.feasibleCount, rejectionCounts: search.rejects},
  chosenSignature: plan.signature,
  bbox: plan.bbox,
  print: {file: wo.artifacts?.print || 'print.png', width: print.width, height: print.height, sha256: sha256(printPng)},
  printBbox: {file: wo.artifacts?.printBbox || 'print-bbox.png', width: printBbox.width, height: printBbox.height, sha256: sha256(printBboxPng)},
  cells: FACE_ORDER.map((f, i) => ({
    face: f, orderIndex: i, label: faces[f].label,
    col: plan.placements[f].c, row: plan.placements[f].r,
    rotationK: plan.placements[f].k, rotationDegrees: plan.placements[f].k * 90,
    transform: 'canonical tile rotated clockwise by rotationK*90 into paper cell; no reflection',
    proofTile: `${wo.artifacts?.proofFaceDir || 'proof-faces'}/${i}-${f}.png`,
  })),
  foldEdges,
  cutPairs: plan.cutPairs,
  endpointLegend,
  allowedCutEdges: wo.allowedCutEdges,
  pixelProof: {file: wo.artifacts?.pixelProofJsonl || 'pixel-proof.jsonl', lines: recordLines.length, sha256: sha256(proofJsonl)},
};
writeFileSync(resolve(outDir, wo.artifacts?.foldCutData || 'fold-cut.json'), JSON.stringify(foldCut, null, 2));

const summary = {
  schema: 'lightbox-pixel-proof-summary/1',
  workOrderId: wo.id,
  generatedAt: foldCut.generatedAt,
  source: {kind: wo.source?.kind || 'demo', width: panorama.width, height: panorama.height, pose},
  edgeLengthPx: S,
  faceOrder: FACE_ORDER,
  selected: {signature: plan.signature, bbox: plan.bbox, foldEdges: plan.hingeEdges, cutPairs: plan.cutPairs.map(p => p.pairCode + ':' + p.edgeId)},
  files: {
    workOrder: basename(woPath),
    sourcePanorama: {path: 'source-panorama.png', width: panorama.width, height: panorama.height, sha256: sha256(sourcePng)},
    print: {path: foldCut.print.file, width: print.width, height: print.height, sha256: foldCut.print.sha256},
    printBbox: {path: foldCut.printBbox.file, width: printBbox.width, height: printBbox.height, sha256: foldCut.printBbox.sha256},
    foldCut: wo.artifacts?.foldCutData || 'fold-cut.json',
    pixelProofJsonl: {path: foldCut.pixelProof.file, lines: recordLines.length, sha256: foldCut.pixelProof.sha256},
  },
  faces: faceStats,
};
writeFileSync(resolve(outDir, wo.artifacts?.pixelProofSummary || 'pixel-proof-summary.json'), JSON.stringify(summary, null, 2));

// 7) 折裁图 SVG（内嵌印图，叠加折痕/裁边配对/端点码/锚格/上沿）
const svg = buildFoldCutSvg({wo, foldCut, printPngBase64: printPng.toString('base64')});
writeFileSync(resolve(outDir, wo.artifacts?.foldCutDiagram || 'fold-cut.svg'), svg);

console.log(`[出件] ${outDir}`);
console.log(`  - ${foldCut.print.file} ${print.width}x${print.height} sha256=${foldCut.print.sha256.slice(0, 16)}…`);
console.log(`  - ${foldCut.printBbox.file} ${printBbox.width}x${printBbox.height}`);
console.log(`  - ${foldCut.foldCutData || 'fold-cut.json'} / ${foldCut.foldCutDiagram || 'fold-cut.svg'}`);
console.log(`  - ${foldCut.pixelProof.file} ${recordLines.length} 行逐面像素记录`);
console.log(`  - proof-faces/ 六张打印前规范面瓦片（原图顺序）`);

function sha256(buf) { return createHash('sha256').update(buf).digest('hex'); }
function basename(p) { return p.split('/').pop(); }
