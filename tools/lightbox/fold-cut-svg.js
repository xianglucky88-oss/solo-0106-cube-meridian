// 折裁图 SVG 生成：内嵌实际印图，叠加纸格、折痕、裁边配对、端点码、锚格与上沿方向。
// foldCut 数据由 make-deliverables.js 依据 layout-search 的解写出；本模块只负责绘图。
const PAIR_COLORS = ['#dc2626', '#ea580c', '#b45309', '#7c3aed', '#2563eb', '#0891b2', '#db2777'];
const PAPER_SIDE_DELTA = {T: [0, -1], R: [1, 0], B: [0, 1], L: [-1, 0]};
const SIDE_TANGENT = {T: [1, 0], B: [1, 0], L: [0, 1], R: [0, 1]};

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function text(x, y, content, {size = 12, fill = '#1e293b', weight = 400, anchor = 'start', extra = ''} = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}" font-family=" 'Noto Sans CJK SC','PingFang SC','Microsoft YaHei',sans-serif" ${extra}>${esc(content)}</text>`;
}

export function buildFoldCutSvg({wo, foldCut, printPngBase64}) {
  const S = foldCut.cellPx;
  const cols = wo.paper.cols, rows = wo.paper.rows;
  const PW = cols * S, PH = rows * S;
  const OX = 84, OY = 118;
  const LX = OX + PW + 48;
  const LW = 436;
  const W = LX + LW + 28;
  const colorOf = new Map(foldCut.cutPairs.map((p, i) => [p.pairCode, PAIR_COLORS[i % PAIR_COLORS.length]]));

  const el = [];
  el.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="900" viewBox="0 0 ${W} 900" font-family="'Noto Sans CJK SC','PingFang SC','Microsoft YaHei',sans-serif">`);
  el.push(`<rect width="${W}" height="900" fill="#f8fafc"/>`);
  el.push(text(OX, 38, `六面全景可折灯箱 · 折裁图　工单 ${wo.id}`, {size: 23, weight: 700}));
  el.push(text(OX, 66, `纸格 ${cols}×${rows}，每格一面、${S}px＝边长 ${wo.edgeLengthMm || 200}mm；选中排法外接矩形 ${foldCut.bbox.widthCells}×${foldCut.bbox.heightCells}=${foldCut.bbox.areaCells} 格（最小面积）。绿实线=共格折痕，彩色虚线=裁边配对。`, {size: 12.5, fill: '#475569'}));

  // 上沿方向箭头 + 锚格标记
  const ax = OX + (wo.anchor.col + 0.5) * S;
  el.push(`<line x1="${ax}" y1="${OY - 6}" x2="${ax}" y2="${OY - 30}" stroke="#1d4ed8" stroke-width="2.5"/>`);
  el.push(`<polygon points="${ax},${OY - 38} ${ax - 6},${OY - 26} ${ax + 6},${OY - 26}" fill="#1d4ed8"/>`);
  el.push(text(ax, OY - 44, `正面上沿（${wo.frontTop}）`, {size: 11.5, fill: '#1d4ed8', weight: 700, anchor: 'middle'}));

  // 纸面与印图
  el.push(`<rect x="${OX}" y="${OY}" width="${PW}" height="${PH}" fill="#ffffff" stroke="#0f172a" stroke-width="1.6"/>`);
  el.push(`<image x="${OX}" y="${OY}" width="${PW}" height="${PH}" href="data:image/png;base64,${printPngBase64}" xlink:href="data:image/png;base64,${printPngBase64}"/>`);
  for (let c = 0; c <= cols; c++) {
    el.push(`<line x1="${OX + c * S}" y1="${OY}" x2="${OX + c * S}" y2="${OY + PH}" stroke="#cbd5e1" stroke-width="1"/>`);
  }
  for (let r = 0; r <= rows; r++) {
    el.push(`<line x1="${OX}" y1="${OY + r * S}" x2="${OX + PW}" y2="${OY + r * S}" stroke="#cbd5e1" stroke-width="1"/>`);
  }

  // 每格面身份/旋转芯片
  for (const cell of foldCut.cells) {
    const cx = OX + cell.col * S, cy = OY + cell.row * S;
    const chipW = 52;
    el.push(`<rect x="${cx + S - chipW - 5}" y="${cy + 5}" width="${chipW}" height="17" rx="8.5" fill="rgba(255,255,255,0.85)" stroke="#334155" stroke-width="0.8"/>`);
    el.push(text(cx + S - chipW / 2 - 5, cy + 17.5, `${cell.face} k${cell.rotationK}`, {size: 10.5, fill: '#0f172a', weight: 700, anchor: 'middle'}));
  }
  // 锚格 pins
  const anchorCell = foldCut.cells.find(c => c.face === wo.anchor.face);
  if (anchorCell) {
    const px = OX + anchorCell.col * S + 12, py = OY + anchorCell.row * S + 12;
    el.push(`<circle cx="${px}" cy="${py}" r="10" fill="#2563eb" stroke="#ffffff" stroke-width="2"/>`);
    el.push(text(px, py + 4, '锚', {size: 11, fill: '#ffffff', weight: 700, anchor: 'middle'}));
  }

  const segLine = (g0, g1, attrs) => {
    const x0 = OX + g0[0] * S, y0 = OY + g0[1] * S;
    const x1 = OX + g1[0] * S, y1 = OY + g1[1] * S;
    return `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" ${attrs}/>`;
  };
  const distinctCorners = endpoints => {
    const seen = new Map();
    for (const ep of endpoints) seen.set(ep.gridCorner.join(','), ep.gridCorner);
    return [...seen.values()];
  };

  // 折痕（共格边必折）
  foldCut.foldEdges.forEach((fe, i) => {
    const corners = distinctCorners(fe.sides[0].endpoints);
    const [g0, g1] = corners;
    el.push(segLine(g0, g1, `stroke="#ffffff" stroke-width="7" stroke-linecap="round" opacity="0.75"`));
    el.push(segLine(g0, g1, `stroke="#15803d" stroke-width="3.6" stroke-linecap="round"`));
    const mx = OX + (g0[0] + g1[0]) / 2 * S, my = OY + (g0[1] + g1[1]) / 2 * S;
    el.push(`<circle cx="${mx}" cy="${my}" r="12.5" fill="#15803d" stroke="#ffffff" stroke-width="2"/>`);
    el.push(text(mx, my + 4, `折${i + 1}`, {size: 10.5, fill: '#ffffff', weight: 700, anchor: 'middle'}));
  });

  // 裁边配对 + 端点码
  foldCut.cutPairs.forEach(pair => {
    const color = colorOf.get(pair.pairCode);
    pair.sides.forEach(side => {
      const corners = distinctCorners(side.endpoints);
      const [g0, g1] = corners;
      el.push(segLine(g0, g1, `stroke="#ffffff" stroke-width="7" stroke-linecap="round" opacity="0.7"`));
      el.push(segLine(g0, g1, `stroke="${color}" stroke-width="3.2" stroke-dasharray="8 5" stroke-linecap="round"`));
      // 配对徽章：沿该边外侧偏移
      const dn = PAPER_SIDE_DELTA[side.paperSide];
      const mg = [(g0[0] + g1[0]) / 2, (g0[1] + g1[1]) / 2];
      const bx = OX + mg[0] * S + dn[0] * 17, by = OY + mg[1] * S + dn[1] * 17;
      el.push(`<circle cx="${bx}" cy="${by}" r="12" fill="${color}" stroke="#ffffff" stroke-width="2"/>`);
      el.push(text(bx, by + 3.6, pair.pairCode, {size: 9.5, fill: '#ffffff', weight: 700, anchor: 'middle'}));
      // 端点标签：角点 + 外法向 + 沿边切向错开
      const tangent = SIDE_TANGENT[side.paperSide];
      side.endpoints.forEach((ep, idx) => {
        const [gx, gy] = ep.gridCorner;
        const shift = idx === 0 ? -11 : 11;
        const tx = OX + gx * S + dn[0] * 10 + tangent[0] * shift;
        const ty = OY + gy * S + dn[1] * 10 + tangent[1] * shift;
        const tag = `${pair.pairCode.slice(1)}${ep.endpointCode.slice(-1)}`;
        el.push(`<circle cx="${tx}" cy="${ty}" r="7.6" fill="#ffffff" stroke="${color}" stroke-width="2"/>`);
        el.push(text(tx, ty + 3.1, tag, {size: 8.6, fill: color, weight: 700, anchor: 'middle'}));
      });
    });
  });

  // 图例 / 配对表
  let y = OY - 6;
  el.push(text(LX, y, '裁边配对表（徽章同色＝一对）', {size: 17, weight: 700}));
  y += 26;
  for (const pair of foldCut.cutPairs) {
    const color = colorOf.get(pair.pairCode);
    el.push(text(LX, y, `${pair.pairCode}　棱 ${pair.edgeId}（${pair.faces.join(' ↔ ')}）`, {size: 13, fill: color, weight: 700}));
    y += 18;
    const [s0, s1] = pair.sides;
    el.push(text(LX + 14, y, `纸边：${s0.face}·规范${s0.canonSide}→纸${s0.paperSide}  ×  ${s1.face}·规范${s1.canonSide}→纸${s1.paperSide}`, {size: 11, fill: '#334155'}));
    y += 17;
    el.push(text(LX + 14, y, pair.endpointLinks.map(l => `${l.endpointCode}≡顶点${l.vertex}`).join('　'), {size: 11, fill: '#0f172a'}));
    y += 22;
  }
  y += 4;
  el.push(text(LX, y, '折痕表（纸上共格边，必折，共 5 条）', {size: 15, weight: 700, fill: '#15803d'}));
  y += 22;
  foldCut.foldEdges.forEach((fe, i) => {
    const [s0, s1] = fe.sides;
    el.push(text(LX + 4, y, `折${i + 1} ${fe.edgeId}：${s0.face}·纸${s0.paperSide} ↔ ${s1.face}·纸${s1.paperSide}`, {size: 11.5, fill: '#14532d'}));
    y += 18;
  });
  y += 8;
  for (const line of [
    '端点码 n a / n b：同码的两个纸角在折叠后重合为同一',
    '方盒顶点；若两侧交叉对应即“裁边反接”，验收拒装。',
    '排法只允许每面 0/90/180/270° 旋转，不允许镜像。',
    '独立复验：node tools/lightbox/verify.js',
  ]) {
    el.push(text(LX + 4, y, line, {size: 11, fill: '#64748b'}));
    y += 17;
  }
  const H = Math.max(900, y + 30);
  return el.join('\n') + `\n</svg>\n`;
}
