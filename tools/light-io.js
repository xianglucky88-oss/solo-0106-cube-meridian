// 工单文件 IO 与签件持久化（仅 Node 工具使用；领域逻辑在 domain/light）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {decodePng, encodePng} from './light-png.js';

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function orderHash(order) {
  return sha256(Buffer.from(JSON.stringify(order)));
}

// 把工单里的图片描述载入为 RGBA 栅格。描述可为路径字符串、{path/file}、
// 内联 {width,height,dataBase64|data} 或已是栅格对象。
export function loadImageSpec(spec, baseDir) {
  if (!spec) throw new Error('缺少图片输入。');
  if (typeof spec === 'string') return loadImagePath(spec, baseDir);
  if (spec.path || spec.file) return loadImagePath(spec.path ?? spec.file, baseDir);
  if (spec.width && spec.height) {
    if (spec.data instanceof Uint8Array || spec.data instanceof Uint8ClampedArray) {
      return {width: spec.width, height: spec.height, data: spec.data instanceof Uint8ClampedArray ? spec.data : new Uint8ClampedArray(spec.data)};
    }
    if (typeof spec.dataBase64 === 'string') {
      const buf = Buffer.from(spec.dataBase64, 'base64');
      return {width: spec.width, height: spec.height, data: new Uint8ClampedArray(buf)};
    }
    if (Array.isArray(spec.data)) return {width: spec.width, height: spec.height, data: new Uint8ClampedArray(spec.data)};
  }
  if (spec.data && spec.data.length === spec.width * spec.height * 4) return spec;
  throw new Error('无法识别的图片描述。');
}

function loadImagePath(p, baseDir) {
  const file = path.isAbsolute(p) ? p : path.resolve(baseDir, p);
  if (!fs.existsSync(file)) throw new Error(`图片不存在：${file}`);
  if (file.toLowerCase().endsWith('.png')) return decodePng(fs.readFileSync(file));
  if (file.toLowerCase().endsWith('.rgba') || file.toLowerCase().endsWith('.raw')) {
    const buf = fs.readFileSync(file);
    return {width: 0, height: 0, data: new Uint8ClampedArray(buf)}; // 需工单 grid 补尺寸
  }
  throw new Error(`仅支持 PNG / .rgba 原始 RGBA：${file}`);
}

// 载入工单与其两张图；返回 {order, orderDir, images, inputFiles}。
export function loadOrderBundle(orderPath) {
  const orderDir = path.dirname(path.resolve(orderPath));
  const order = readJson(orderPath);
  const inputs = order.inputs ?? {};
  const pSpec = inputs.panorama ?? order.panorama ?? order.images?.panorama;
  const rSpec = inputs.reference ?? order.reference ?? order.images?.reference;
  const panorama = loadImageSpec(pSpec, orderDir);
  const reference = loadImageSpec(rSpec, orderDir);
  if ((!panorama.width || !panorama.height) && order.grid) {
    panorama.width = order.grid.width; panorama.height = order.grid.height;
  }
  if ((!reference.width || !reference.height) && order.grid) {
    reference.width = order.grid.width; reference.height = order.grid.height;
  }
  const inputFiles = {
    panorama: typeof pSpec === 'string' ? resolveMaybe(pSpec, orderDir) : (pSpec?.path ? resolveMaybe(pSpec.path, orderDir) : null),
    reference: typeof rSpec === 'string' ? resolveMaybe(rSpec, orderDir) : (rSpec?.path ? resolveMaybe(rSpec.path, orderDir) : null),
  };
  return {order, orderDir, images: {panorama, reference}, inputFiles};
}

function resolveMaybe(p, baseDir) {
  return path.isAbsolute(p) ? p : path.resolve(baseDir, p);
}

function ensureDir(d) {
  fs.mkdirSync(d, {recursive: true});
}

function writeJson(file, obj) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
}

function writePng(file, image) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, encodePng(image));
}

// 落盘一次运行结果，并按裁决维护签件状态。
export function persistResult(bundle, result, opts = {}) {
  const outDir = path.resolve(opts.outDir ?? path.join(bundle.orderDir, 'light-out'));
  const stateDir = path.resolve(opts.stateDir ?? path.join(outDir, '.state'));
  ensureDir(outDir);
  ensureDir(stateDir);
  const files = {};
  const record = (name, bufOrObj, kind = 'json') => {
    const file = path.join(outDir, name);
    if (kind === 'json') writeJson(file, bufOrObj);
    else if (kind === 'png') writePng(file, bufOrObj);
    else fs.writeFileSync(file, bufOrObj);
    files[name] = {sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), bytes: fs.statSync(file).size};
    return file;
  };

  if (result.status === 'conflict') {
    writeJson(path.join(outDir, 'conflict-report.json'), result.report ?? {status: 'conflict', conflicts: result.conflicts});
    // 保留原全景：输入是 PNG 就逐字节复制，否则按栅格重编码。
    const src = bundle.inputFiles?.panorama;
    let originalFile;
    if (src && fs.existsSync(src) && src.toLowerCase().endsWith('.png')) {
      originalFile = path.join(outDir, 'original-panorama.png');
      fs.copyFileSync(src, originalFile);
    } else {
      originalFile = record('original-panorama.png', result.original, 'png');
    }
    files['original-panorama.png'] = {sha256: sha256(fs.readFileSync(originalFile)), bytes: fs.statSync(originalFile).size};
    record('report.json', result.report);
    return {status: 'conflict', outDir, files, originalFile};
  }

  if (result.status === 'infeasible') {
    record('report.json', result.report);
    const lastFile = path.join(stateDir, 'last-signed.json');
    let retained = null;
    if (fs.existsSync(lastFile)) retained = readJson(lastFile);
    writeJson(path.join(outDir, 'retained.json'), {
      status: 'infeasible',
      reason: result.reason,
      reasons: result.reasons,
      retainedSigned: retained ? {orderId: retained.orderId, bundleDir: retained.bundleDir, signedAt: retained.signedAt} : null,
      at: new Date().toISOString(),
    });
    return {status: 'infeasible', outDir, files, retained};
  }

  // signed：写普通成品与底图（六面 PNG + 十字 + 精确码 JSON + 报告）。
  const size = result.baseGrid.size;
  record('base-codes.json', result.baseGrid);
  record('finished-codes.json', result.finishedGrid);
  record('base-cross.png', result.baseCross, 'png');
  record('finished-cross.png', result.finishedCross, 'png');
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    record(path.join('base-faces', `base-${face}.png`), result.baseFaces[face], 'png');
    record(path.join('finished-faces', `finished-${face}.png`), result.finishedFaces[face], 'png');
  }
  record('report.json', result.report);

  const ohash = orderHash(bundle.order).slice(0, 12);
  const bundleDir = path.join(stateDir, 'signed', `${bundle.order.id ?? 'order'}-${ohash}`);
  ensureDir(bundleDir);
  // 快照全部产物到签件包。
  for (const [name, meta] of Object.entries(files)) {
    const srcFile = path.join(outDir, name);
    const dstFile = path.join(bundleDir, name);
    ensureDir(path.dirname(dstFile));
    fs.copyFileSync(srcFile, dstFile);
  }
  const signature = {
    format: 'light-signature/1',
    orderId: bundle.order.id ?? 'order',
    orderHash: orderHash(bundle.order),
    signedAt: new Date().toISOString(),
    bundleDir,
    size,
    artifacts: Object.fromEntries(Object.entries(files).map(([name, meta]) => [name, meta.sha256])),
    verificationOk: result.verification.ok,
  };
  writeJson(path.join(bundleDir, 'signature.json'), signature);
  files['signature.json'] = {sha256: sha256(Buffer.from(JSON.stringify(signature))), bytes: 0};
  writeJson(path.join(stateDir, 'last-signed.json'), {...signature, bundleDir});
  return {status: 'signed', outDir, stateDir, bundleDir, signature, files};
}

// 从磁盘重开码网格与 PNG，供独立核对。
export function reopenArtifacts(outDir) {
  const baseGrid = readJson(path.join(outDir, 'base-codes.json'));
  const finishedGrid = readJson(path.join(outDir, 'finished-codes.json'));
  const png = {};
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) {
    png[`base-${face}`] = decodePng(fs.readFileSync(path.join(outDir, 'base-faces', `base-${face}.png`)));
    png[`finished-${face}`] = decodePng(fs.readFileSync(path.join(outDir, 'finished-faces', `finished-${face}.png`)));
  }
  return {baseGrid, finishedGrid, png};
}
