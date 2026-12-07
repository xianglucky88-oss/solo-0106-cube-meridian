// 极简 8-bit PNG 读写（Node 内置 zlib），支持 RGB/RGBA 与常见扫描线过滤。
// 工单图片以 PNG 交付；领域层只认 {width,height,data:Uint8ClampedArray(RGBA)}。
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

// image: {width,height,data} RGBA（长度 W*H*4）；也接受 RGB（channelCount=3）。
export function encodePng(image, {channels = 4} = {}) {
  const W = image.width, H = image.height;
  const ch = channels === 3 ? 3 : 4;
  const stride = W * ch;
  const raw = Buffer.alloc(H * (stride + 1));
  for (let y = 0; y < H; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    const srcOff = y * W * 4;
    const dstOff = y * (stride + 1) + 1;
    if (ch === 4) Buffer.from(image.data.buffer, image.data.byteOffset + srcOff * 1, stride).copy(raw, dstOff);
    else for (let x = 0; x < W; x++) {
      raw[dstOff + x * 3] = image.data[srcOff + x * 4];
      raw[dstOff + x * 3 + 1] = image.data[srcOff + x * 4 + 1];
      raw[dstOff + x * 3 + 2] = image.data[srcOff + x * 4 + 2];
    }
  }
  const idat = zlib.deflateSync(raw, {level: 6});
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = ch === 4 ? 6 : 2; // color type RGBA / RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 8 || buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('不是 PNG 文件。');
  }
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`暂只支持 8-bit PNG（收到 ${bitDepth}）。`);
  const ch = {0: 1, 2: 3, 4: 2, 6: 4}[colorType];
  if (!ch) throw new Error(`不支持的 PNG 颜色类型 ${colorType}。`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  const out = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const lineStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[pos++];
      const a = x >= ch ? out[lineStart + x - ch] : 0;
      const b = y > 0 ? out[prevStart + x] : 0;
      const c = (y > 0 && x >= ch) ? out[prevStart + x - ch] : 0;
      let v;
      switch (filter) {
        case 0: v = cur; break;
        case 1: v = cur + a; break;
        case 2: v = cur + b; break;
        case 3: v = cur + ((a + b) >> 1); break;
        case 4: v = cur + paeth(a, b, c); break;
        default: throw new Error(`未知 PNG 过滤类型 ${filter}。`);
      }
      out[lineStart + x] = v & 0xff;
    }
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (ch === 4) {
      data[i * 4] = out[i * 4]; data[i * 4 + 1] = out[i * 4 + 1];
      data[i * 4 + 2] = out[i * 4 + 2]; data[i * 4 + 3] = out[i * 4 + 3];
    } else if (ch === 3) {
      data[i * 4] = out[i * 3]; data[i * 4 + 1] = out[i * 3 + 1];
      data[i * 4 + 2] = out[i * 3 + 2]; data[i * 4 + 3] = 255;
    } else if (ch === 2) {
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = out[i * 2];
      data[i * 4 + 3] = out[i * 2 + 1];
    } else {
      data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = out[i];
      data[i * 4 + 3] = 255;
    }
  }
  return {width, height, data};
}
