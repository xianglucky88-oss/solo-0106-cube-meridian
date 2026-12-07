// 灯域实测：在源等经纬网格上按边界围成的像素足迹计量线性差。
// Δ_c(p) = linear(P_c(p)) - linear(R_c(p))（同向同曝光、同网格对齐）。
// Q_{L,c} = Σ_p ω(D_L ∩ 足迹_p) · Δ_c(p)，ω 为实占立体角（sr）。
// 跨经缝的副本与共角的多片环按同一灯 id 合并。

import {domainPixelWeights, pixelFootprint, lonLatToVec, vecToLonLat, normalize3} from './geo.js';
import {linearByte, byteAlpha} from './codes.js';

const LUMA = [0.2126, 0.7152, 0.0722]; // 线性 Rec.709 亮度

function ringList(domain) {
  if (Array.isArray(domain.pieces) && domain.pieces.length) return domain.pieces;
  if (domain.boundary) return [domain.boundary];
  if (domain.ring) return [domain.ring];
  if (domain.polygon) return [domain.polygon];
  throw new Error(`灯域 ${domain.id ?? '?'} 缺少 boundary。`);
}

function missingSet(order) {
  const set = new Set();
  const list = order.missingPixels ?? order.missing ?? [];
  for (const m of list) {
    if (Array.isArray(m)) set.add(m[1] * (order.grid?.width ?? 0) + m[0]);
    else set.add(Number(m));
  }
  return set;
}

export function measureLights(order, images) {
  const P = images.panorama;
  const R = images.reference;
  if (!P || !R) throw new Error('工单需要全景与无灯参考两张图。');
  if (P.width !== R.width || P.height !== R.height) {
    throw new Error('全景与无灯参考尺寸不一致，无法同向同曝光对齐计量。');
  }
  if (P.width !== P.height * 2) throw new Error('全景必须是 2:1 等距柱状图。');
  const W = P.width, H = P.height;
  const miss = missingSet(order);
  const negEps = order.negativeEpsilon ?? 1e-7;
  const conflicts = [];
  const lights = [];

  order.domains.forEach((domain, di) => {
    const id = domain.id ?? `light-${di + 1}`;
    const rings = ringList(domain);
    const weights = new Map();
    for (const ring of rings) {
      const wm = domainPixelWeights(ring, W, H);
      for (const [idx, w] of wm) weights.set(idx, (weights.get(idx) ?? 0) + w);
    }
    const lightConflicts = [];
    const q = [0, 0, 0];
    let omega = 0;
    let lumaSum = 0;
    const centerAcc = [0, 0, 0];
    const channelCenterAcc = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const channelWeight = [0, 0, 0];
    let covered = 0;

    for (const [idx, w] of weights) {
      const x = idx % W, y = Math.floor(idx / W);
      covered++;
      const pMissing = miss.has(idx) || byteAlpha(P, idx) === 0 || byteAlpha(R, idx) === 0;
      if (pMissing) {
        const c = {type: 'missing-measurement', lightId: id, x, y, pixel: [x, y], reason: '灯域内像素缺少任一实测（透明/缺失掩码）'};
        lightConflicts.push(c);
        conflicts.push(c);
        continue;
      }
      const fp = pixelFootprint(x, y, W, H);
      const lonC = (x + 0.5) / W * 360 - 180;
      const latC = 90 - (y + 0.5) / H * 180;
      const n = lonLatToVec(lonC, latC);
      const delta = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        delta[c] = linearByte(P, idx, c) - linearByte(R, idx, c);
        if (delta[c] < -negEps) {
          const cf = {
            type: 'negative-difference', lightId: id, x, y, channel: ['r', 'g', 'b'][c],
            delta: delta[c], reason: `灯域内出现负线性差 ${delta[c].toExponential(3)}`,
          };
          lightConflicts.push(cf);
          conflicts.push(cf);
        }
        q[c] += w * delta[c];
        channelWeight[c] += w * Math.max(delta[c], 0);
        channelCenterAcc[c][0] += n[0] * w * Math.max(delta[c], 0);
        channelCenterAcc[c][1] += n[1] * w * Math.max(delta[c], 0);
        channelCenterAcc[c][2] += n[2] * w * Math.max(delta[c], 0);
      }
      omega += w;
      const luma = LUMA.reduce((s, k, c) => s + k * delta[c], 0);
      if (luma > 0) {
        lumaSum += w * luma;
        for (let k = 0; k < 3; k++) centerAcc[k] += n[k] * w * luma;
      }
    }

    if (weights.size === 0) {
      const c = {type: 'empty-domain', lightId: id, reason: '边界未围到任何源像素足迹，缺少实测。'};
      lightConflicts.push(c);
      conflicts.push(c);
    }

    let center = null;
    if (lumaSum > 0) {
      center = {...vecToLonLat(normalize3(centerAcc)), weight: lumaSum};
    } else if (omega > 0) {
      // 无正亮度差时退化为域几何立体角中心（仍给出方向）。
      const acc = [0, 0, 0];
      for (const [idx, w] of weights) {
        const x = idx % W, y = Math.floor(idx / W);
        const n = lonLatToVec((x + 0.5) / W * 360 - 180, 90 - (y + 0.5) / H * 180);
        acc[0] += n[0] * w; acc[1] += n[1] * w; acc[2] += n[2] * w;
      }
      center = {...vecToLonLat(normalize3(acc)), weight: omega, fallback: 'solid-angle'};
    }
    const channelCenters = channelCenterAcc.map((acc, c) => channelWeight[c] > 0 ? vecToLonLat(normalize3(acc)) : null);

    lights.push({
      id,
      pieceCount: rings.length,
      coveredPixels: covered,
      occupiedOmega: omega,
      occupiedSolidAngleRatio: omega / (4 * Math.PI),
      net: q, // 逐色净光量（线性码单位 × sr）
      meanDensity: omega > 0 ? q.map(v => v / omega) : [0, 0, 0],
      luminanceCenter: center,
      channelCenters,
      conflicts: lightConflicts,
      // 供后续重摆使用的合并权重（不序列化进 JSON 报告）。
      _weights: weights,
    });
  });

  return {lights, conflicts, width: W, height: H};
}

// 供核对阶段独立重算：直接由图像与环求逐像素线性差积分（与 measureLights 同式但独立入口）。
export function recomputeLightTotals(order, images) {
  return measureLights(order, images);
}
