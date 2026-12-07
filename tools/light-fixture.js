// 内置合成工单：128×64 的 2:1 全景 + 同网格无灯参考。
// 灯域边界刻意与源像素足迹边对齐（另含跨经缝灯与共角双片灯），
// 便于用独立的像素中心归属 + 精确立体角公式核对计量结果。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {encode} from '../domain/color.js';
import {encodePng} from './light-png.js';

export const W = 128;
export const H = 64;
export const CUBE_SIZE = 16;

const lonEdge = x => -180 + (x * 360) / W;
const latTop = y => 90 - (y * 180) / H;

// 三个灯域（id 即跨缝/共角合并身份）。
export function domainDefinitions() {
  return [
    {
      id: 'lamp-east',
      boundary: [
        [lonEdge(72), latTop(22)], // [22.5, 28.125]
        [lonEdge(84), latTop(22)], // [56.25, 28.125]
        [lonEdge(84), latTop(35)], // [56.25, -8.4375]
        [lonEdge(72), latTop(35)], // [22.5, -8.4375]
      ],
      // 恒定线性差密度（暖光）。
      delta: [0.55, 0.30, 0.10],
    },
    {
      id: 'lamp-seam',
      boundary: [
        [lonEdge(125), latTop(27)], // 171.5625, 14.0625
        [lonEdge(133), latTop(27)], // 展开到 194.0625（跨 ±180 经缝）
        [lonEdge(133), latTop(37)], // 194.0625, -14.0625
        [lonEdge(125), latTop(37)],
      ],
      delta: [0.10, 0.45, 0.55], // 冷光
    },
    {
      id: 'lamp-corner',
      pieces: [
        // A: x[32,40) y[40,48)
        [[lonEdge(32), latTop(40)], [lonEdge(40), latTop(40)], [lonEdge(40), latTop(48)], [lonEdge(32), latTop(48)]],
        // B: x[40,48) y[32,40)；与 A 共角 (lonEdge(40), latTop(40)) = (-67.5,-22.5)
        [[lonEdge(40), latTop(32)], [lonEdge(48), latTop(32)], [lonEdge(48), latTop(40)], [lonEdge(40), latTop(40)]],
      ],
      delta: [0.25, 0.25, 0.25], // 白光
    },
  ];
}

// 四个互不重叠的经向条带分区，铺满全球（共边），比例和应为 1。
export function partitionDefinitions() {
  const strips = [[0, 32], [32, 64], [64, 96], [96, 128]];
  return strips.map(([x0, x1], i) => ({
    id: `partition-${'PQRS'[i]}`,
    boundary: [
      [lonEdge(x0), 90],
      [lonEdge(x1), 90],
      [lonEdge(x1), -90],
      [lonEdge(x0), -90],
    ],
  }));
}

export function codeDefinitions() {
  return {
    codes: {
      r: Array.from({length: 33}, (_, i) => i / 32),   // 步长 0.03125
      g: Array.from({length: 25}, (_, i) => i / 24),   // 步长 0.0416667
      b: Array.from({length: 41}, (_, i) => i / 40),   // 步长 0.025
    },
    tolerance: {r: 0.02, g: 0.025, b: 0.015},
    ratioTolerance: 0.02,
    totalTolerance: {r: 0.006, g: 0.008, b: 0.008},
    negativeEpsilon: 1e-9,
  };
}

// 参考底景：平滑的线性渐变（每通道不同），范围安全。
export function referenceLinear(lonDeg, latDeg) {
  const t = 0.5 + 0.5 * Math.sin((lonDeg / 360) * Math.PI * 4 + latDeg * Math.PI / 180 * 1.5);
  return [
    0.08 + 0.10 * t,
    0.10 + 0.12 * t,
    0.14 + 0.10 * (1 - t),
  ];
}

function pixelCenterLonLat(x, y) {
  return {lon: (x + 0.5) / W * 360 - 180, lat: 90 - (y + 0.5) / H * 180};
}

// 点是否属于某灯的任一既定像素列/行集合（夹具几何与像素边对齐，直接用网格归属）。
function lightPixelMask(domains, x, y, variant) {
  const ll = pixelCenterLonLat(x, y);
  for (const d of domains) {
    let hit = false;
    if (d.id === 'lamp-east') hit = x >= 72 && x < 84 && y >= 22 && y < 35;
    if (d.id === 'lamp-seam') hit = (x >= 125 || x < 5) && y >= 27 && y < 37;
    if (d.id === 'lamp-corner') {
      hit = (x >= 32 && x < 40 && y >= 40 && y < 48) || (x >= 40 && x < 48 && y >= 32 && y < 40);
    }
    if (hit) {
      if (variant.zeroBlue && d.delta[2] > 0) {
        // 零蓝量通道场景：所有灯的蓝差置零。
        return {hit: true, delta: [d.delta[0], d.delta[1], 0], lightId: d.id};
      }
      return {hit: true, delta: d.delta, lightId: d.id};
    }
  }
  void ll;
  return {hit: false, delta: [0, 0, 0]};
}

export function makeImages(variant = {}) {
  const domains = domainDefinitions();
  const reference = {width: W, height: H, data: new Uint8ClampedArray(W * H * 4)};
  const panorama = {width: W, height: H, data: new Uint8ClampedArray(W * H * 4)};
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const {lon, lat} = pixelCenterLonLat(x, y);
      const rl = referenceLinear(lon, lat);
      const mask = lightPixelMask(domains, x, y, variant);
      const pl = [0, 1, 2].map(c => Math.max(0, Math.min(1, rl[c] + (mask.hit ? mask.delta[c] : 0))));
      const o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        reference.data[o + c] = Math.round(encode(rl[c]));
        panorama.data[o + c] = Math.round(encode(pl[c]));
      }
      reference.data[o + 3] = 255;
      panorama.data[o + 3] = 255;
    }
  }
  if (variant.conflict) {
    // 负差：把 lamp-east 内一个像素压成黑（参考该位置非零）。
    const nx = 75, ny = 25;
    const no = (ny * W + nx) * 4;
    panorama.data[no] = 0; panorama.data[no + 1] = 0; panorama.data[no + 2] = 0; panorama.data[no + 3] = 255;
    // 缺实测：lamp-seam 内一个像素 alpha=0。
    const mx = 126, my = 30;
    const mo = (my * W + mx) * 4;
    panorama.data[mo + 3] = 0;
  }
  return {panorama, reference};
}

export function makeOrder(overrides = {}) {
  const order = {
    id: 'fixture-order',
    format: 'light-order/1',
    grid: {width: W, height: H},
    cube: {size: CUBE_SIZE, orientation: {yaw: 0, pitch: 0, roll: 0}},
    ...codeDefinitions(),
    domains: domainDefinitions().map(d => ({
      id: d.id,
      ...(d.boundary ? {boundary: d.boundary} : {pieces: d.pieces}),
    })),
    partitions: partitionDefinitions(),
    inputs: {panorama: 'panorama.png', reference: 'reference.png'},
    ...overrides,
  };
  return order;
}

// 生成一个完整工单目录（PNG + order.json）到指定目录。
export function writeFixtureAt(dir, opts = {}) {
  fs.mkdirSync(dir, {recursive: true});
  const variant = opts.variant ?? {};
  const images = makeImages(variant);
  fs.writeFileSync(path.join(dir, 'panorama.png'), encodePng(images.panorama));
  fs.writeFileSync(path.join(dir, 'reference.png'), encodePng(images.reference));
  const order = makeOrder(opts.order ?? {});
  fs.writeFileSync(path.join(dir, 'order.json'), JSON.stringify(order, null, 2));
  return {dir, order, images};
}

// 生成一个完整工单目录（PNG + order.json），返回目录路径。
export function writeFixtureDir(root = os.tmpdir(), opts = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'light-order-fixture-'));
  return writeFixtureAt(dir, opts);
}
