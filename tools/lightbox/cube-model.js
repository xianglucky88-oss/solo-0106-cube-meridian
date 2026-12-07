// 方盒棱/端点模型：完全从现有 domain/faces.js 的面基向量与 projection 的方向归属推导，
// 不另立几何约定。纸格坐标：c 向右、r 向下（与印图像素 x 右、y 下一致）。
import {faces} from '../../domain/faces.js';
import {direction, locate} from '../../domain/projection.js';

export const FACE_ORDER = Object.keys(faces); // 原图（既定）顺序：px,nx,py,ny,pz,nz
export const FACE_INDEX = Object.fromEntries(FACE_ORDER.map((id, i) => [id, i]));
export const ANCHOR_FACE = 'pz'; // 工单正面锚格固定为前 +Z 面

// 纸格四角名称（网格坐标中一格的四个角）
export const PAPER_CORNERS = ['TL', 'TR', 'BL', 'BR'];
// 印图/纸格四边：T 上(r 减小)、R 右(c 增大)、B 下(r 增大)、L 左(c 减小)
export const PAPER_SIDES = ['T', 'R', 'B', 'L'];
export const SIDE_DELTA = {T: [0, -1], R: [1, 0], B: [0, 1], L: [-1, 0]};
// 每条纸边按印图像素遍历顺序的两个角（与 renderFace 的 x/y 遍历一致）
export const SIDE_CORNERS_PAPER = {
  T: ['TL', 'TR'], // y=0，x 递增
  B: ['BL', 'BR'], // y=S-1，x 递增
  L: ['TL', 'BL'], // x=0，y 递增
  R: ['TR', 'BR'], // x=S-1，y 递增
};

// 规范面瓦片的四条边：out 为 (u,v) 平面内的外法向；corners 为该边像素遍历顺序的规范角 (u,v)。
// 规范角名按瓦片像素位置：TL=(u-,v-) TR=(u+,v-) BL=(u-,v+) BR=(u+,v+)
export const CANON_SIDES = {
  T: {out: [0, -1], corners: [['TL', -1, -1], ['TR', 1, -1]]},
  B: {out: [0, 1], corners: [['BL', -1, 1], ['BR', 1, 1]]},
  L: {out: [-1, 0], corners: [['TL', -1, -1], ['BL', -1, 1]]},
  R: {out: [1, 0], corners: [['TR', 1, -1], ['BR', 1, 1]]},
};

export function vertexKeyFromVector(v) {
  return `${v[0] > 0 ? '+' : '-'}${v[1] > 0 ? '+' : '-'}${v[2] > 0 ? '+' : '-'}`;
}

export function edgeId(a, b) {
  return [a, b].sort((x, y) => FACE_INDEX[x] - FACE_INDEX[y]).join('|');
}

// k = 把规范瓦片顺时针旋转 k*90° 印到纸格后，规范角 -> 纸格角
// 像素置换：k=1 时旧 (x,y) -> 新 (S-1-y, x)，角偏移 (ox,oy)->(-oy,ox)
export function mapCanonicalCorner(k, canonCorner) {
  const ox = canonCorner === 'TR' || canonCorner === 'BR' ? 1 : -1;
  const oy = canonCorner === 'BL' || canonCorner === 'BR' ? 1 : -1;
  let pox, poy;
  switch (((k % 4) + 4) % 4) {
    case 0: pox = ox; poy = oy; break;
    case 1: pox = -oy; poy = ox; break; // 顺时针 90°
    case 2: pox = -ox; poy = -oy; break;
    default: pox = oy; poy = -ox; break; // 顺时针 270°
  }
  if (pox === -1 && poy === -1) return 'TL';
  if (pox === 1 && poy === -1) return 'TR';
  if (pox === -1 && poy === 1) return 'BL';
  return 'BR';
}

// 规范边在旋转 k 后落到的纸边
export function canonicalSideToPaperSide(canonSide, k) {
  const [c0, c1] = CANON_SIDES[canonSide].corners.map(([name]) => mapCanonicalCorner(k, name));
  for (const ps of PAPER_SIDES) {
    const cs = SIDE_CORNERS_PAPER[ps];
    if ((cs[0] === c0 && cs[1] === c1) || (cs[0] === c1 && cs[1] === c0)) return ps;
  }
  throw new Error(`无法把规范边 ${canonSide}@k${k} 映射到纸边（角 ${c0},${c1}）`);
}

// 正面“上沿”指向的纸边方向 -> 正面旋转 k（使规范 T 边落到该纸边）
export function frontTopRotation(frontTop) {
  const target = {up: 'T', right: 'R', down: 'B', left: 'L'}[frontTop];
  if (!target) throw new Error(`未知 frontTop：${frontTop}`);
  for (let k = 0; k < 4; k++) if (canonicalSideToPaperSide('T', k) === target) return k;
  throw new Error('frontTop 无解');
}

export function buildCubeModel() {
  const sideInfo = {}; // face -> side -> {edgeId, neighbor, traversal:[{vertex, corner}]}
  const edgeMap = new Map(); // edgeId -> {id, faces:[a,b], axis, vertices:Set, sides:[]}

  for (const face of FACE_ORDER) {
    sideInfo[face] = {};
    for (const side of PAPER_SIDES) {
      const def = CANON_SIDES[side];
      const [ou, ov] = def.out;
      const outside = direction(face, ou * 1.0000001, ov * 1.0000001);
      const neighbor = locate(outside).face;
      const edge = edgeId(face, neighbor);
      const traversal = def.corners.map(([corner, u, v]) => {
        const w = direction(face, u, v);
        return {corner, vertex: vertexKeyFromVector(w)};
      });
      const vertices = traversal.map(t => t.vertex);
      // 棱走向轴：两端点符号不同的那个世界轴
      const axis = [0, 1, 2].find(a => vertices[0][a] !== vertices[1][a]);
      sideInfo[face][side] = {edgeId: edge, neighbor, traversal, axis};
      if (!edgeMap.has(edge)) {
        const [a, b] = edge.split('|');
        edgeMap.set(edge, {id: edge, faces: [a, b], axis, vertices: new Set(), sides: []});
      }
      const rec = edgeMap.get(edge);
      vertices.forEach(v => rec.vertices.add(v));
      rec.sides.push({face, side, traversal});
    }
  }

  const edges = [...edgeMap.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (edges.length !== 12) throw new Error(`方盒应有 12 条棱，实际 ${edges.length}`);
  for (const e of edges) {
    if (e.sides.length !== 2) throw new Error(`棱 ${e.id} 的纸面侧边数=${e.sides.length}，应为 2`);
    if (e.vertices.size !== 2) throw new Error(`棱 ${e.id} 端点异常：${[...e.vertices]}`);
  }
  return {sideInfo, edges, edgeMap};
}

// 一个已放置面在某条纸边上的“纸角 -> 方盒顶点”对应（按该面的旋转 k）
export function paperEdgeVertexMap(placement, canonSide, model) {
  const {face, k} = placement;
  const info = model.sideInfo[face][canonSide];
  const paperSide = canonicalSideToPaperSide(canonSide, k);
  const map = {}; // 纸角名 -> 顶点 key
  for (const [canonCorner, , ] of CANON_SIDES[canonSide].corners) {
    const paperCorner = mapCanonicalCorner(k, canonCorner);
    const hit = info.traversal.find(t => t.corner === canonCorner);
    map[paperCorner] = hit.vertex;
  }
  return {paperSide, map, edgeId: info.edgeId, neighbor: info.neighbor};
}

// 某格某纸边两个纸角的绝对格点坐标（单位：格）
function gridCornerCoordsLocal(p, paperSide) {
  const {c, r} = p;
  const corners = {TL: [c, r], TR: [c + 1, r], BL: [c, r + 1], BR: [c + 1, r + 1]};
  return Object.fromEntries(SIDE_CORNERS_PAPER[paperSide].map(n => [n, corners[n]]));
}

export function oppositePaperSide(s) { return {T: 'B', B: 'T', L: 'R', R: 'L'}[s]; }

// 尝试把 B 面沿 A 的某规范边铰链接出，返回 B 的放置参数；端点反接（需镜像）则返回 null。
// 关键：共线线段在两格各自坐标系中的纸角名相反（A 的 T 对 B 的 B），必须按绝对格点比较顶点。
export function propagateAcrossEdge(aPlacement, canonSideA, model, paper) {
  const aEdge = paperEdgeVertexMap(aPlacement, canonSideA, model);
  const e = model.edgeMap.get(aEdge.edgeId);
  const [fa, fb] = e.faces;
  const faceB = fa === aPlacement.face ? fb : fa;
  const sideBRecord = e.sides.find(s => s.face === faceB);
  if (!sideBRecord) throw new Error(`棱 ${e.id} 缺少 ${faceB} 侧边记录`);

  const dA = aEdge.paperSide;
  const dB = oppositePaperSide(dA);
  const [dc, dr] = SIDE_DELTA[dA];
  const cB = aPlacement.c + dc;
  const rB = aPlacement.r + dr;
  if (cB < 0 || rB < 0 || cB >= paper.cols || rB >= paper.rows) return null;

  const coordsA = gridCornerCoordsLocal(aPlacement, dA);
  for (let kB = 0; kB < 4; kB++) {
    const bPlacement = {face: faceB, k: kB, c: cB, r: rB};
    const bEdge = paperEdgeVertexMap(bPlacement, sideBRecord.side, model);
    if (bEdge.paperSide !== dB) continue; // B 的对应规范边必须落在与 A 相对的纸边上
    const coordsB = gridCornerCoordsLocal(bPlacement, dB);
    let ok = true;
    for (const [pcA, xyA] of Object.entries(coordsA)) {
      const entryB = Object.entries(coordsB).find(([, xy]) => xy[0] === xyA[0] && xy[1] === xyA[1]);
      if (!entryB) { ok = false; break; }
      if (aEdge.map[pcA] !== bEdge.map[entryB[0]]) { ok = false; break; } // 同格点须同方盒顶点
    }
    if (ok) return {face: faceB, c: cB, r: rB, k: kB, hingeEdge: e.id, sharedPaperSide: dA};
  }
  return null;
}
