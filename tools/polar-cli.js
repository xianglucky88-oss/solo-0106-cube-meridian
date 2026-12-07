#!/usr/bin/env node
// 浮点偏振命令行：生成样例件、重开六面浮点件并按任意视线查询。
//
// 用法：
//   node tools/polar-cli.js demo-grid <grid.json> [width] [height]
//   node tools/polar-cli.js demo-cube <cube.json> [faceSize] [yaw] [pitch] [roll]
//   node tools/polar-cli.js query-cube <cube.json> <lon> <lat> [analyzerDeg] [refYaw|face] [refPitch]
//   node tools/polar-cli.js query-grid <grid.json> <lon> <lat> [refYaw] [refPitch]
import {writeFileSync, readFileSync} from 'node:fs';
import {
  demoPolarGrid,
  serializePolarGrid,
  parsePolarGrid,
  buildPolarCube,
  serializePolarCube,
  parsePolarCube,
  queryPolarCube,
  queryPolarGrid,
  analyzerReading,
  directionFromLonLat,
  PolarBasisError,
} from '../domain/polar.js';

const [command, ...args] = process.argv.slice(2);

function usage() {
  console.error('用法见 tools/polar-cli.js 顶部注释。');
  process.exit(1);
}

function printReading(label, reading, analyzerDeg) {
  const out = {
    label,
    face: reading.face ?? reading.kind,
    longitude: reading.longitude,
    latitude: reading.latitude,
    I: reading.I,
    Q: reading.Q,
    U: reading.U,
    polarizationAngleDeg: reading.angle,
    degreeOfPolarization: reading.degree,
    analyzerDeg,
    analyzerReading: analyzerDeg == null ? null : analyzerReading(reading.I, reading.Q, reading.U, analyzerDeg),
    targetBasis: reading.targetBasis,
  };
  console.log(JSON.stringify(out, null, 2));
}

try {
  if (command === 'demo-grid') {
    const [out, width = 256, height = 128] = args;
    if (!out) usage();
    const grid = demoPolarGrid(Number(width), Number(height));
    writeFileSync(out, serializePolarGrid(grid), 'utf8');
    console.log(`已写入偏振经纬网 ${out}（${grid.width}×${grid.height}，至少 4 列）。`);
  } else if (command === 'demo-cube') {
    const [out, size = 16, yaw = 0, pitch = 0, roll = 0] = args;
    if (!out) usage();
    const grid = demoPolarGrid(256, 128);
    const cube = buildPolarCube(grid, {
      size: Number(size), yaw: Number(yaw), pitch: Number(pitch), roll: Number(roll),
    });
    writeFileSync(out, serializePolarCube(cube), 'utf8');
    console.log(`已写入六面浮点件 ${out}（面边长 ${cube.size}，姿态 yaw=${yaw} pitch=${pitch} roll=${roll}）。`);
  } else if (command === 'query-cube') {
    const [file, lon, lat, analyzerDeg, refYaw, refPitch] = args;
    if (!file || lon == null || lat == null) usage();
    const cube = parsePolarCube(readFileSync(file, 'utf8'));
    const d = directionFromLonLat(Number(lon), Number(lat));
    const options = {};
    if (refYaw != null && refYaw !== 'face') {
      options.reference = directionFromLonLat(Number(refYaw), Number(refPitch ?? 0));
    }
    const reading = queryPolarCube(cube, d, options);
    printReading(`cube:${file}`, reading, analyzerDeg == null ? null : Number(analyzerDeg));
  } else if (command === 'query-grid') {
    const [file, lon, lat, refYaw, refPitch] = args;
    if (!file || lon == null || lat == null) usage();
    const grid = parsePolarGrid(readFileSync(file, 'utf8'));
    const d = directionFromLonLat(Number(lon), Number(lat));
    const options = {};
    if (refYaw != null) options.reference = directionFromLonLat(Number(refYaw), Number(refPitch ?? 0));
    const reading = queryPolarGrid(grid, d, options);
    printReading(`grid:${file}`, reading, null);
  } else {
    usage();
  }
} catch (error) {
  if (error instanceof PolarBasisError) {
    console.error(`参考方向投影为零：${error.message}`);
    process.exit(2);
  }
  console.error(error.stack || error.message);
  process.exit(1);
}
