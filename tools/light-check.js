// 灯域工单端到端核对套件（合成工单，全部断言独立可复算）。
// 直接运行：node tools/light-check.js；也由 tools/workflow.js 的 `light` 流程调用。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

import {runWorkOrder} from '../domain/light/order.js';
import {verifyFromGrids} from '../domain/light/verify.js';
import {enumerateCells} from '../domain/light/cube.js';
import {pixelFootprint, pointInUnwrappedRing, unwrapRing} from '../domain/light/geo.js';
import {transformRing} from '../domain/light/placement.js';
import {linearTable} from '../domain/color.js';
import {encodePng, decodePng} from './light-png.js';
import {loadOrderBundle, persistResult, reopenArtifacts, sha256} from './light-io.js';
import {makeOrder, makeImages, writeFixtureAt, domainDefinitions, partitionDefinitions, W, H} from './light-fixture.js';

function transformRingSafe(ring, placement) { return transformRing(ring, placement); }

const results = [];
function scenario(id, fn) {
  try {
    fn();
    results.push({id, ok: true});
    console.log(`通过 light-${id}`);
  } catch (err) {
    results.push({id, ok: false, error: err});
    console.error(`失败 light-${id}: ${err?.message ?? err}`);
  }
}

// 独立参照：像素中心归属（不同于生产的边界裁剪积分）× 精确像素足迹立体角。
function independentTotals(order, images) {
  const P = images.panorama, R = images.reference;
  const out = [];
  for (const d of order.domains) {
    const rings = (d.pieces ?? [d.boundary]).map(r => unwrapRing(r));
    const Q = [0, 0, 0];
    let omega = 0, pixels = 0;
    for (let y = 0; y < R.height; y++) {
      for (let x = 0; x < R.width; x++) {
        const lon = (x + 0.5) / R.width * 360 - 180;
        const lat = 90 - (y + 0.5) / R.height * 180;
        if (!rings.some(r => pointInUnwrappedRing(lon, lat, r))) continue;
        const w = pixelFootprint(x, y, R.width, R.height).omega;
        omega += w;
        pixels++;
        const idx = (y * R.width + x) * 4;
        for (let c = 0; c < 3; c++) {
          Q[c] += (linearTable[P.data[idx + c]] - linearTable[R.data[idx + c]]) * w;
        }
      }
    }
    out.push({id: d.id, Q, omega, pixels});
  }
  return out;
}

function snapshotDir(dir) {
  const map = new Map();
  const walk = d => {
    for (const name of fs.readdirSync(d)) {
      const f = path.join(d, name);
      if (fs.statSync(f).isDirectory()) walk(f);
      else map.set(path.relative(dir, f), sha256(fs.readFileSync(f)));
    }
  };
  walk(dir);
  return map;
}

export function runLightChecks() {
  results.length = 0;

  // 1) 几何不变量：格立体角合计 4π；像素足迹合计 4π；解析值核对跨缝灯。
  scenario('geometry-solid-angle', () => {
    const cells = enumerateCells(16);
    const sum = cells.reduce((s, c) => s + c.omega, 0);
    assert.ok(Math.abs(sum - 4 * Math.PI) < 1e-9, `cube Ω sum ${sum}`);
    let pix = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pix += pixelFootprint(x, y, W, H).omega;
    assert.ok(Math.abs(pix - 4 * Math.PI) < 1e-9, `pixel Ω sum ${pix}`);
    const seamExpected = (22.5 * Math.PI / 180) * (Math.sin(14.0625 * Math.PI / 180) - Math.sin(-14.0625 * Math.PI / 180));
    const seam = independentTotals(makeOrder(), makeImages()).find(t => t.id === 'lamp-seam');
    assert.equal(seam.pixels, 80);
    assert.ok(Math.abs(seam.omega - seamExpected) < 1e-9, `seam Ω ${seam.omega} vs ${seamExpected}`);
  });

  // 2) 缩放 90° 约束：超限被标出，合法缩放保留且角距收缩。
  scenario('scale-angle-limit', () => {
    const seam = domainDefinitions().find(d => d.id === 'lamp-seam');
    const center = {lon: 182.8125, lat: 0};
    const bad = transformRingSafe(seam.boundary, {scale: {center, factor: 12}});
    assert.ok(bad.violations.some(v => v.type === 'scale-after-angle-ge-90'), JSON.stringify(bad.violations));
    const good = transformRingSafe(seam.boundary, {scale: {center, factor: 0.8}});
    assert.equal(good.violations.length, 0, JSON.stringify(good.violations));
    assert.ok(good.afterMaxDeg < good.beforeMaxDeg);
    assert.ok(good.beforeMaxDeg < 90 && good.afterMaxDeg < 90);
  });

  // 3) 幸福路径：signed + 重开核对全过 + 独立总量/立体角复算一致。
  scenario('happy-end-to-end', () => {
    const order = makeOrder();
    const images = makeImages();
    const result = runWorkOrder(order, images);
    assert.equal(result.status, 'signed', JSON.stringify(result.reasons ?? result.report));
    assert.equal(result.verification.ok, true, JSON.stringify(result.verification.checks.filter(c => !c.pass), null, 1));
    const ref = independentTotals(order, images);
    for (const t of ref) {
      const got = result.measurement.lights.find(l => l.id === t.id);
      assert.equal(got.coveredPixels, t.pixels, `${t.id} pixels`);
      assert.ok(Math.abs(got.occupiedOmega - t.omega) < 1e-9, `${t.id} omega ${got.occupiedOmega} vs ${t.omega}`);
      for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(got.net[c] - t.Q[c]) < 1e-7, `${t.id} ch${c} Q ${got.net[c]} vs ${t.Q}`);
      }
    }
    // 跨经缝与共角双片都按同一灯 id 报告（共角灯两片各 8×8=64 像素，共 128）。
    const corner = result.measurement.lights.find(l => l.id === 'lamp-corner');
    assert.equal(corner.pieceCount, 2);
    assert.equal(corner.coveredPixels, 128);
    assert.ok(corner.luminanceCenter && Number.isFinite(corner.luminanceCenter.lon));
    const east = result.measurement.lights.find(l => l.id === 'lamp-east');
    assert.ok(Math.abs(east.luminanceCenter.lon - 39.375) < 3, `east center lon ${east.luminanceCenter.lon}`);
  });

  // 4) 分区比例：重开比例与源积分一致，四分区比例和为 1。
  scenario('partition-ratios', () => {
    const result = runWorkOrder(makeOrder(), makeImages());
    assert.equal(result.status, 'signed');
    const reps = result.verification.partitions;
    assert.equal(reps.length, 4);
    for (let c = 0; c < 3; c++) {
      const sum = reps.reduce((s, p) => s + p.channels[c].reopenedRatio, 0);
      assert.ok(Math.abs(sum - 1) < 0.02, `ratio sum ch${c}=${sum}`);
      for (const p of reps) {
        const ch = p.channels[c];
        assert.ok(ch.pass, `${p.id} ch${c} ratio err ${ch.absoluteRatioError}`);
        assert.ok(ch.absoluteRatioError <= ch.ratioTolerance + 1e-12);
      }
    }
  });

  // 5) 带旋转+缩放的重摆工单仍守恒（缩放前后角距 <90）。
  scenario('placed-transform', () => {
    const order = makeOrder();
    order.domains = domainDefinitions().map(d => d.id === 'lamp-east'
      ? {id: d.id, boundary: d.boundary, placement: {rotation: {yaw: 35, pitch: 0, roll: 0}, scale: {factor: 0.9}}}
      : {id: d.id, ...(d.boundary ? {boundary: d.boundary} : {pieces: d.pieces})});
    const result = runWorkOrder(order, makeImages());
    assert.equal(result.status, 'signed', JSON.stringify(result.reasons));
    assert.equal(result.verification.ok, true, JSON.stringify(result.verification.checks.filter(c => !c.pass)));
    const pl = result.report.placements.find(p => p.lightId === 'lamp-east');
    assert.ok(pl.placedRings[0].length === 4);
  });

  // 6) 冲突闸门：负差 + 缺实测 → conflict，原全景保留。
  scenario('conflict-gate', () => {
    const images = makeImages({conflict: true});
    const result = runWorkOrder(makeOrder(), images);
    assert.equal(result.status, 'conflict');
    const types = result.conflicts.map(c => `${c.type}:${c.lightId}`);
    assert.ok(types.some(t => t.startsWith('negative-difference:lamp-east')), JSON.stringify(types));
    assert.ok(types.some(t => t === 'missing-measurement:lamp-seam'), JSON.stringify(types));
    assert.equal(result.original, images.panorama);
  });

  // 7) 源零量通道只验总量：蓝通道无灯差时成品蓝码恒等于底码。
  scenario('zero-source-channel', () => {
    const result = runWorkOrder(makeOrder(), makeImages({zeroBlue: true}));
    assert.equal(result.status, 'signed', JSON.stringify(result.reasons));
    const bCheck = result.verification.checks.find(c => c.name === 'light-total:b');
    assert.ok(bCheck.pass);
    assert.match(bCheck.mode, /total-only/);
    assert.equal(result.verification.totals.reopenedLight[2], 0);
    for (const l of result.measurement.lights) assert.equal(l.net[2], 0);
  });

  // 8) 码量不足（误差过紧）→ infeasible，原因含底图码误差。
  scenario('code-insufficient', () => {
    const order = makeOrder({tolerance: {r: 1e-4, g: 1e-4, b: 1e-4}});
    const result = runWorkOrder(order, makeImages());
    assert.equal(result.status, 'infeasible');
    assert.ok(result.reasons.some(r => r.type === 'base-code-tolerance'), JSON.stringify(result.reasons.map(r=>r.type)));
  });

  // 9) 缩放违反 90° 约束 → infeasible。
  scenario('transform-infeasible', () => {
    const order = makeOrder();
    const seam = domainDefinitions().find(d => d.id === 'lamp-seam');
    order.domains = order.domains.map(d => d.id === 'lamp-seam'
      ? {id: d.id, boundary: seam.boundary, placement: {scale: {center: {lon: 182.8125, lat: 0}, factor: 12}}}
      : d);
    const result = runWorkOrder(order, makeImages());
    assert.equal(result.status, 'infeasible');
    assert.ok(result.reasons.some(r => r.type === 'scale-after-angle-ge-90'), JSON.stringify(result.reasons.map(r=>r.type)));
  });

  // 10) 分区重叠 → infeasible。
  scenario('partition-overlap', () => {
    const order = makeOrder();
    order.partitions = [
      partitionDefinitions()[0],
      {id: 'P-overlap', boundary: [[-180, 90], [-120, 90], [-120, -90], [-180, -90]]},
    ];
    const result = runWorkOrder(order, makeImages());
    assert.equal(result.status, 'infeasible');
    assert.ok(result.reasons.some(r => r.type === 'partitions-overlap'), JSON.stringify(result.reasons.map(r=>r.type)));
  });

  // 11) PNG 编解码往返无损。
  scenario('png-codec-roundtrip', () => {
    const img = makeImages().panorama;
    const png = encodePng(img);
    const back = decodePng(png);
    assert.equal(back.width, 128);
    assert.deepEqual(Array.from(back.data), Array.from(img.data));
    const alpha = {width: 4, height: 2, data: new Uint8ClampedArray(4 * 2 * 4)};
    for (let i = 0; i < alpha.data.length; i++) alpha.data[i] = (i * 37) % 256;
    assert.deepEqual(Array.from(decodePng(encodePng(alpha)).data), Array.from(alpha.data));
  });

  // 12) 文件工单全流程：落盘 → 重开码 JSON/PNG → 独立核对；签件状态与保留上次签件。
  scenario('file-order-reopen-and-retention', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'light-check-'));
    // 好工单目录。
    const goodDir = path.join(root, 'good');
    writeFixtureAt(goodDir);
    const goodBundle = loadOrderBundle(path.join(goodDir, 'order.json'));
    const good = runWorkOrder(goodBundle.order, goodBundle.images);
    assert.equal(good.status, 'signed', JSON.stringify(good.reasons));
    const stateDir = path.join(root, 'state');
    const goodOut = path.join(goodDir, 'out');
    const persistedGood = persistResult(goodBundle, good, {outDir: goodOut, stateDir});
    assert.equal(persistedGood.status, 'signed');
    assert.ok(fs.existsSync(path.join(goodOut, 'base-codes.json')));
    assert.ok(fs.existsSync(path.join(goodOut, 'finished-cross.png')));
    const lastSignedFile = path.join(stateDir, 'last-signed.json');
    assert.ok(fs.existsSync(lastSignedFile));
    const lastBefore = sha256(fs.readFileSync(lastSignedFile));
    const bundleSnapshotBefore = snapshotDir(persistedGood.bundleDir);

    // 从磁盘重开并核对。
    const reopened = reopenArtifacts(goodOut);
    const diskVerify = verifyFromGrids(goodBundle.order, goodBundle.images, reopened.baseGrid, reopened.finishedGrid);
    assert.equal(diskVerify.ok, true, JSON.stringify(diskVerify.checks.filter(c => !c.pass), null, 1));
    for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
      const img = reopened.png[`base-${face}`];
      for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
        const cell = reopened.baseGrid.faces[face].grid[j][i];
        const o = (j * 16 + i) * 4;
        for (let c = 0; c < 3; c++) {
          assert.ok(Math.abs(linearTable[img.data[o + c]] - cell.code[c]) <= 0.004,
            `PNG 往返 ${face} ${i},${j} ch${c}`);
        }
      }
    }

    // 坏工单共用同一 state：应 infeasible 且上次签件原样保留。
    const badOrder = makeOrder({id: 'fixture-order-bad', tolerance: {r: 1e-4, g: 1e-4, b: 1e-4}});
    const badOrderFile = path.join(goodDir, 'order-bad.json');
    fs.writeFileSync(badOrderFile, JSON.stringify(badOrder));
    const badBundle = loadOrderBundle(badOrderFile);
    const bad = runWorkOrder(badBundle.order, badBundle.images);
    assert.equal(bad.status, 'infeasible');
    const badOut = path.join(root, 'bad-out');
    const persistedBad = persistResult(badBundle, bad, {outDir: badOut, stateDir});
    assert.equal(persistedBad.status, 'infeasible');
    assert.equal(sha256(fs.readFileSync(lastSignedFile)), lastBefore, 'last-signed 被改写');
    const bundleSnapshotAfter = snapshotDir(persistedGood.bundleDir);
    assert.equal(bundleSnapshotAfter.size, bundleSnapshotBefore.size);
    for (const [rel, hash] of bundleSnapshotBefore) {
      assert.equal(bundleSnapshotAfter.get(rel), hash, `签件包文件被改动：${rel}`);
    }
    const retained = JSON.parse(fs.readFileSync(path.join(badOut, 'retained.json'), 'utf8'));
    assert.equal(retained.retainedSigned.orderId, 'fixture-order');
  });

  // 13) 冲突工单文件落盘：原全景逐字节保留并标出冲突。
  scenario('conflict-file-preserves-original', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'light-conflict-'));
    writeFixtureAt(dir, {variant: {conflict: true}});
    const bundle = loadOrderBundle(path.join(dir, 'order.json'));
    const result = runWorkOrder(bundle.order, bundle.images);
    assert.equal(result.status, 'conflict');
    const out = path.join(dir, 'out');
    const p = persistResult(bundle, result, {outDir: out, stateDir: path.join(dir, 'state')});
    assert.equal(p.status, 'conflict');
    assert.equal(sha256(fs.readFileSync(path.join(dir, 'panorama.png'))),
      sha256(fs.readFileSync(path.join(out, 'original-panorama.png'))), '原全景未逐字节保留');
    assert.ok(fs.existsSync(path.join(out, 'conflict-report.json')));
    assert.ok(!fs.existsSync(path.join(out, 'base-codes.json')));
  });

  const failed = results.filter(r => !r.ok);
  if (failed.length) throw new Error(`灯域工单核对 ${failed.length}/${results.length} 项失败：${failed.map(f => f.id).join(', ')}`);
  console.log(`灯域工单核对全部通过（${results.length} 个场景）。`);
  return results;
}

// 供 workflow.js 与直接运行复用的稳定入口。
if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    runLightChecks();
  } catch (err) {
    console.error(err?.stack ?? err);
    process.exit(1);
  }
}
