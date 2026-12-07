// 可行排法枚举与优选。
// 排法 = 六个有身份的面各占一个纸格、各带一个 0/90/180/270° 旋转（只转不 mirror），
// 正面锚格与上沿由工单固定；纸上共格边必折（恰 5 条共格边构成一棵铰链树）；
// 其余 7 条方盒棱为裁边，必须全部落在工单“只许裁开的箱棱”白名单内。
import {
  FACE_ORDER, FACE_INDEX, ANCHOR_FACE, buildCubeModel, frontTopRotation,
  canonicalSideToPaperSide, paperEdgeVertexMap,
  propagateAcrossEdge, SIDE_CORNERS_PAPER,
} from './cube-model.js';

export function layoutSignature(placements) {
  return FACE_ORDER.map(f => {
    const p = placements.get(f);
    return `${f}@${p.c},${p.r},k${p.k}`;
  }).join('|');
}

const cellKey = (c, r) => `${c},${r}`;

// 某格某纸边两个纸角的绝对格点坐标（单位：格）
function gridCornerCoords(p, paperSide) {
  const {c, r} = p;
  const corners = {TL: [c, r], TR: [c + 1, r], BL: [c, r + 1], BR: [c + 1, r + 1]};
  return Object.fromEntries(SIDE_CORNERS_PAPER[paperSide].map(n => [n, corners[n]]));
}

// 已知放置旋转与纸边方向，反推对应的规范边（旋转在边集合上是双射）
function findCanonSideForPaper(p, paperSide) {
  for (const cs of ['T', 'R', 'B', 'L']) {
    if (canonicalSideToPaperSide(cs, p.k) === paperSide) return cs;
  }
  throw new Error('找不到规范边');
}

// 校验一条共格边：两侧在同一线段的绝对格点上必须归属同一方盒顶点（否则反接/镜像）
function checkSharedEdge(pa, pb, paperSideA, model, edgeId) {
  const canonA = findCanonSideForPaper(pa, paperSideA);
  const ma = paperEdgeVertexMap(pa, canonA, model);
  const recB = model.edgeMap.get(edgeId).sides.find(s => s.face === pb.face);
  const mb = paperEdgeVertexMap(pb, recB.side, model);
  const coordsA = gridCornerCoords(pa, ma.paperSide);
  const coordsB = gridCornerCoords(pb, mb.paperSide);
  for (const [pcA, xyA] of Object.entries(coordsA)) {
    const entryB = Object.entries(coordsB).find(([, xy]) => xy[0] === xyA[0] && xy[1] === xyA[1]);
    if (!entryB) return false;
    if (ma.map[pcA] !== mb.map[entryB[0]]) return false;
  }
  return true;
}

// 由完整放置表构造裁边配对与端点对应（依据方盒模型重算，不依赖枚举过程）
export function buildCutPlan(placements, hingeEdges, model) {
  const hingeSet = new Set(hingeEdges);
  const cutIds = model.edges.filter(e => !hingeSet.has(e.id)).map(e => e.id).sort();
  return cutIds.map((edgeId, idx) => {
    const e = model.edgeMap.get(edgeId);
    const pairCode = `K${idx + 1}`;
    const verts = [...e.vertices].sort();
    const endpointCode = new Map(verts.map((v, i) => [v, `${pairCode}${i === 0 ? 'a' : 'b'}`]));
    const sides = e.sides.map(rec => {
      const p = placements.get(rec.face);
      const mapped = paperEdgeVertexMap(p, rec.side, model);
      const endpoints = SIDE_CORNERS_PAPER[mapped.paperSide].map(pc => ({
        paperCorner: pc,
        gridCorner: gridCornerCoords(p, mapped.paperSide)[pc],
        vertex: mapped.map[pc],
        endpointCode: endpointCode.get(mapped.map[pc]),
      }));
      return {
        face: rec.face,
        canonSide: rec.side,
        paperSide: mapped.paperSide,
        cell: {col: p.c, row: p.r},
        endpoints,
      };
    });
    const endpointLinks = verts.map(v => ({
      endpointCode: endpointCode.get(v),
      vertex: v,
      occurrences: sides.map(s => {
        const ep = s.endpoints.find(x => x.vertex === v);
        return {face: s.face, cell: s.cell, paperSide: s.paperSide, paperCorner: ep.paperCorner, gridCorner: ep.gridCorner};
      }),
    }));
    return {pairCode, edgeId, faces: e.faces, axis: e.axis, sides, endpointLinks};
  });
}

export function enumerateLayouts(wo, model = buildCubeModel()) {
  const paper = wo.paper;
  const k0 = frontTopRotation(wo.frontTop || 'up');
  const anchor = wo.anchor;
  if (!Number.isInteger(anchor.col) || !Number.isInteger(anchor.row)) throw new Error('工单锚格坐标须为整数');
  if (anchor.col < 0 || anchor.row < 0 || anchor.col >= paper.cols || anchor.row >= paper.rows) {
    throw new Error('正面锚格超出可用纸格');
  }
  const solutions = new Map(); // signature -> candidate
  const rejects = {};
  const reject = (reason) => { rejects[reason] = (rejects[reason] || 0) + 1; };

  const initial = new Map([[ANCHOR_FACE, {face: ANCHOR_FACE, c: anchor.col, r: anchor.row, k: k0}]]);

  function finish(placements, hinges) {
    // 收集全部共格邻接（只查右、下两个方向）
    const adjacencies = [];
    for (const p of placements.values()) {
      const right = [...placements.values()].find(q => q.c === p.c + 1 && q.r === p.r);
      if (right) adjacencies.push({a: p, b: right, paperSideA: 'R'});
      const down = [...placements.values()].find(q => q.c === p.c && q.r === p.r + 1);
      if (down) adjacencies.push({a: p, b: down, paperSideA: 'B'});
    }
    // 六面一体网必须恰有 5 条共格边（含 2×2 块的排法会产生额外共格边，必折即无法展开成盒）
    if (adjacencies.length !== 5) { reject(`adjCount=${adjacencies.length}`); return; }

    const hingeSet = new Set(hinges);
    const adjEdgeIds = new Set();
    for (const adj of adjacencies) {
      const eid = [adj.a.face, adj.b.face].sort((x, y) => FACE_INDEX[x] - FACE_INDEX[y]).join('|');
      if (!hingeSet.has(eid)) { reject('adjNotHinge'); return; } // 存在未经生长记录的共格边
      if (adjEdgeIds.has(eid)) { reject('dupEdge'); return; }
      adjEdgeIds.add(eid);
      if (!checkSharedEdge(adj.a, adj.b, adj.paperSideA, model, eid)) { reject('endpointMismatch'); return; } // 端点反接
    }
    if (adjEdgeIds.size !== 5 || hinges.size !== 5) { reject('hingeCount'); return; }

    const cutPairs = buildCutPlan(placements, hinges, model);
    const cutIds = cutPairs.map(p => p.edgeId);
    const allowed = new Set(wo.allowedCutEdges || []);
    const cutAllowed = cutIds.every(id => allowed.has(id));

    let minC = Infinity, maxC = -Infinity, minR = Infinity, maxR = -Infinity;
    for (const p of placements.values()) {
      minC = Math.min(minC, p.c); maxC = Math.max(maxC, p.c);
      minR = Math.min(minR, p.r); maxR = Math.max(maxR, p.r);
    }
    const bbox = {
      minCol: minC, maxCol: maxC, minRow: minR, maxRow: maxR,
      widthCells: maxC - minC + 1, heightCells: maxR - minR + 1,
      areaCells: (maxC - minC + 1) * (maxR - minR + 1),
    };
    const sig = layoutSignature(placements);
    if (solutions.has(sig)) return;
    solutions.set(sig, {
      signature: sig,
      placements: Object.fromEntries(FACE_ORDER.map(f => [f, {...placements.get(f)}])),
      hingeEdges: [...hinges].sort((a, b) => a.localeCompare(b)),
      cutPairs,
      cutEdges: cutIds,
      cutAllowed,
      bbox,
      withinPaper: [...placements.values()].every(p => p.c >= 0 && p.r >= 0 && p.c < paper.cols && p.r < paper.rows),
    });
  }

  function dfs(placements, cells, hinges) {
    if (placements.size === FACE_ORDER.length) {
      finish(placements, hinges);
      return;
    }
    // 快照已放置面，避免递归增删 Map 时影响遍历
    for (const [faceA, pA] of [...placements.entries()]) {
      for (const canonSide of ['T', 'R', 'B', 'L']) {
        const info = model.sideInfo[faceA][canonSide];
        const faceB = info.neighbor;
        if (placements.has(faceB) || hinges.has(info.edgeId)) continue;
        const next = propagateAcrossEdge(pA, canonSide, model, paper);
        if (!next) continue;
        const ck = cellKey(next.c, next.r);
        if (cells.has(ck)) continue;
        placements.set(faceB, {face: faceB, c: next.c, r: next.r, k: next.k});
        cells.add(ck);
        hinges.add(next.hingeEdge);
        dfs(placements, cells, hinges);
        hinges.delete(next.hingeEdge);
        cells.delete(ck);
        placements.delete(faceB);
      }
    }
  }
  dfs(new Map(initial), new Set([cellKey(anchor.col, anchor.row)]), new Set());

  const all = [...solutions.values()];
  const feasible = all.filter(s => s.cutAllowed && s.withinPaper);
  feasible.sort((a, b) =>
    a.bbox.areaCells - b.bbox.areaCells ||
    a.bbox.widthCells - b.bbox.widthCells ||
    a.bbox.heightCells - b.bbox.heightCells ||
    a.signature.localeCompare(b.signature));
  return {totalLayouts: all.length, feasibleCount: feasible.length, all, feasible, best: feasible[0] || null, k0, rejects};
}
