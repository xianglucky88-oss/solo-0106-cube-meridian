// 各通道有限线性码与误差。码表是升序的有限线性密度值（归一化到满幅为 1 也可），
// tolerance 是格立体角加权均值到所选码值的最大允许绝对误差（与码值同单位）。

import {linearTable} from '../color.js';

export const DEFAULT_CHANNEL_IDS = ['r', 'g', 'b'];

export function normalizeChannels(order) {
  const rawChannels = order.channels;
  let defs;
  if (Array.isArray(rawChannels) && rawChannels.length) {
    defs = rawChannels.map((ch, i) => ({
      id: ch.id ?? DEFAULT_CHANNEL_IDS[i] ?? `c${i}`,
      index: Number.isInteger(ch.index) ? ch.index : i,
      codes: (ch.codes ?? ch.code ?? []).map(Number),
      tolerance: ch.tolerance ?? ch.error ?? order.tolerance ?? 0.02,
      fullScale: ch.fullScale ?? ch.max ?? order.fullScale ?? null,
    }));
  } else {
    const codesMap = order.codes ?? order.code ?? {};
    const tolMap = typeof order.tolerance === 'object' && order.tolerance !== null ? order.tolerance : null;
    defs = DEFAULT_CHANNEL_IDS.map((id, i) => ({
      id,
      index: i,
      codes: (codesMap[id] ?? codesMap[DEFAULT_CHANNEL_IDS[i]] ?? []).map(Number),
      tolerance: tolMap ? (tolMap[id] ?? tolMap[DEFAULT_CHANNEL_IDS[i]] ?? 0.02) : (order.tolerance ?? 0.02),
      fullScale: order.fullScale != null ? (Array.isArray(order.fullScale) ? order.fullScale[i] : order.fullScale) : null,
    }));
  }
  return defs.map((ch, i) => {
    const codes = ch.codes.filter(Number.isFinite).sort((a, b) => a - b);
    if (codes.length === 0) throw new Error(`通道 ${ch.id} 缺少有限线性码表。`);
    if (!Number.isFinite(ch.tolerance) || ch.tolerance < 0) throw new Error(`通道 ${ch.id} 的误差须为非负有限数。`);
    return {
      ...ch,
      codes,
      tolerance: Number(ch.tolerance),
      max: ch.fullScale != null ? Number(ch.fullScale) : codes[codes.length - 1],
      min: codes[0],
    };
  });
}

// 源像素字节（sRGB 8-bit）解码到线性光。
export function linearByte(image, pixelIndex, channelIndex) {
  return linearTable[image.data[pixelIndex * 4 + channelIndex] ?? 0];
}

export function byteAlpha(image, pixelIndex) {
  return image.data[pixelIndex * 4 + 3] ?? 255;
}

// 最近码。
export function nearestCode(ch, value) {
  let best = 0, bestDist = Infinity;
  for (let i = 0; i < ch.codes.length; i++) {
    const d = Math.abs(ch.codes[i] - value);
    if (d < bestDist - 1e-15) { bestDist = d; best = i; }
  }
  return {index: best, value: ch.codes[best], distance: bestDist};
}

// 底图格均值量化到有限码，校验码值误差。
export function quantizeBaseCell(ch, mean) {
  const hit = nearestCode(ch, mean);
  const feasible = hit.distance <= ch.tolerance + 1e-12;
  return {...hit, mean, feasible, tolerance: ch.tolerance};
}

// 成品格允许的码下标集合：只增不减（灯为正差），增量不超过 maxIncrement（线性码单位），
// 且成品码不超过通道上限 ch.max（码表最大值通常即满幅）。
export function admissibleFinishedIndices(ch, baseIndex, maxIncrement) {
  const baseValue = ch.codes[baseIndex];
  const out = [];
  for (let j = baseIndex; j < ch.codes.length; j++) {
    const code = ch.codes[j];
    if (code > ch.max + 1e-12) continue;
    if (code - baseValue > maxIncrement + 1e-12) break; // 码升序，后续更大
    out.push(j);
  }
  return out;
}

export function codeGridShape(size) {
  return {size, faces: ['px', 'nx', 'py', 'ny', 'pz', 'nz']};
}

// 把码网格序列化为可重开的 JSON 结构（每面 size×size，每格 [c0,c1,c2] 码值与下标）。
export function serializeCodeGrids(cellRows, channels, size) {
  const faces = {};
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    const grid = [];
    for (let j = 0; j < size; j++) {
      const row = [];
      for (let i = 0; i < size; i++) {
        const cell = cellRows.get(`${face}:${i}:${j}`);
        row.push({
          code: channels.map((ch, c) => ch.codes[cell.codeIndex[c]]),
          index: cell.codeIndex.slice(),
          mean: cell.mean?.slice() ?? null,
          coverage: typeof cell.coverage === 'number' ? cell.coverage
            : (Array.isArray(cell.coverage) ? (cell.coverage[0] ?? null) : null),
        });
      }
      grid.push(row);
    }
    faces[face] = {size, grid};
  }
  return {format: 'light-codes/1', size, channels: channels.map(ch => ({id: ch.id, codes: ch.codes, tolerance: ch.tolerance, max: ch.max})), faces};
}
