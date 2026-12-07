// 浮点偏振面板：内置/打开源经纬网、按当前姿态生成六面浮点件、
// 导出/重开六面浮点件、点击十字像素或输入任意经纬查询 I/Q/U 与检偏读数。
// 所有领域规则都在 domain/polar*.js，本模块只做 DOM 读写与交互串接。
import {element, definitionList} from './elements.js';
import {show, handle} from './notice.js';
import {paint} from './raster-io.js';
import {pixel} from './pointer.js';
import {saveJson} from './save.js';
import {coordinate} from '../domain/grid.js';
import {cellAt} from '../domain/layout.js';
import {direction} from '../domain/projection.js';
import {spherical} from '../domain/longitude.js';
import {faces} from '../domain/faces.js';
import {
  demoPolarGrid,
  buildPolarCube,
  encodePolarCube,
  parsePolarCube,
  parsePolarDocument,
  queryPolarCube,
  queryPolarFaceTile,
  analyzerReading,
  directionFromLonLat,
  polarVisualRaster,
  polarGridVisualRaster,
  PolarBasisError,
} from '../domain/polar.js';

const DEFAULT_SETTINGS = {size: 96, yaw: 0, pitch: 0, roll: 0};

function fmt(value, digits = 6) {
  if (!Number.isFinite(value)) return '—';
  return String(Number(value.toFixed(digits)));
}
function vec3(v) {
  return `[${v.map(x => fmt(x, 4)).join(', ')}]`;
}
function readNumber(input, min, max, label) {
  const value = input.valueAsNumber;
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`请在 ${min} 到 ${max} 之间填写${label}。`);
  }
  return value;
}
async function readFileText(file) {
  if (!file) return null;
  if (file.size > 96 * 1024 * 1024) throw new Error('偏振文件不能超过 96 MB。');
  return await file.text();
}

export function createPolarPanel() {
  const $ = id => document.getElementById(id);
  const noticeNode = $('polar-notice');
  const readout = $('polar-readout');
  const crossCanvas = $('polar-cross');
  const sourceCanvas = $('polar-source');

  let settings = {...DEFAULT_SETTINGS};
  let grid = null;
  let cube = null;
  let mode = null; // 'grid'：由源网生成；'cube'：重开的六面件
  let lastQuery = null;

  function status(text, error = false) {
    show(noticeNode, text, error);
  }

  function paintVisuals() {
    if (cube) paint(crossCanvas, polarVisualRaster(cube));
    if (grid) paint(sourceCanvas, polarGridVisualRaster(grid));
  }

  function renderReading(reading, analyzerDeg, sourceLabel, directionVector) {
    const alpha = Number.isFinite(analyzerDeg) ? analyzerDeg : 0;
    const analyzer = analyzerReading(reading.I, reading.Q, reading.U, alpha);
    const rows = [
      ['查询来源', sourceLabel],
      ['归属方盒面', `${faces[reading.face]?.label ?? reading.face}（${reading.face}）`],
      ['线性总亮度 I', fmt(reading.I)],
      ['正交检偏差 Q', fmt(reading.Q)],
      ['45° 基检偏差 U', fmt(reading.U)],
      ['偏振角', `${fmt(reading.angle, 3)}°（自目标水平轴朝另一轴）`],
      ['线偏振度', fmt(reading.degree, 4)],
      [`检偏读数 @${fmt(alpha, 2)}°`, fmt(analyzer)],
      ['目标水平轴 h', reading.targetBasis ? vec3(reading.targetBasis.h) : '—'],
      ['目标另一轴 v=视线×h', reading.targetBasis ? vec3(reading.targetBasis.v) : '—'],
    ];
    if (directionVector) {
      const s = spherical(directionVector);
      rows.splice(1, 0, ['视线经纬', `${s.longitude.toFixed(2)}°，${s.latitude.toFixed(2)}°`]);
    }
    readout.replaceChildren(element('h2', '偏振读数'), definitionList(rows));
  }

  function renderMessage(text) {
    readout.replaceChildren(element('p', text));
  }

  function referenceOptions() {
    if ($('polar-ref-mode').value !== 'venue') return {};
    const yaw = readNumber($('polar-ref-yaw'), -180, 180, '参考方位角');
    const pitch = readNumber($('polar-ref-pitch'), -90, 90, '参考仰角');
    return {reference: directionFromLonLat(yaw, pitch)};
  }

  function runDirectionQuery(lon, lat, alpha) {
    if (!cube) throw new Error('请先载入偏振经纬网或重开六面浮点件。');
    const d = directionFromLonLat(lon, lat);
    const options = referenceOptions(); // 零投影时抛 PolarBasisError
    const reading = queryPolarCube(cube, d, options);
    lastQuery = {kind: 'direction', lon, lat, alpha, options};
    renderReading(reading, alpha, `任意视线 经度 ${lon}° / 纬度 ${lat}°`, d);
    return reading;
  }

  function rerunLast() {
    if (!lastQuery || !cube) return;
    try {
      if (lastQuery.kind === 'direction') {
        runDirectionQuery(lastQuery.lon, lastQuery.lat, lastQuery.alpha);
      } else if (lastQuery.kind === 'tile') {
        const {face, U, V, alpha} = lastQuery;
        const reading = queryPolarFaceTile(cube, face, U, V);
        renderReading(reading, alpha, `十字像素 ${faces[face].label}`, direction(face, U, V));
      }
    } catch (error) {
      if (error instanceof PolarBasisError) status(error.message, true);
      else throw error;
    }
  }

  function loadGrid(nextGrid) {
    grid = nextGrid;
    mode = 'grid';
    cube = buildPolarCube(grid, settings);
    paintVisuals();
    const lon = Number($('polar-lon').value) || 0;
    const lat = Number($('polar-lat').value) || 0;
    const alpha = Number($('polar-analyzer').valueAsNumber) || 0;
    runDirectionQuery(lon, lat, alpha);
    status(`已载入偏振经纬网 ${grid.width}×${grid.height}（≥4 列），按当前姿态生成六面浮点件，每面 ${cube.size}×${cube.size}。`);
  }

  function loadCube(nextCube, sourceName) {
    cube = nextCube;
    grid = null;
    mode = 'cube';
    paintVisuals();
    const lon = Number($('polar-lon').value) || 0;
    const lat = Number($('polar-lat').value) || 0;
    const alpha = Number($('polar-analyzer').valueAsNumber) || 0;
    runDirectionQuery(lon, lat, alpha);
    const a = cube.settings || {};
    status(`已重开六面浮点件${sourceName ? `（${sourceName}）` : ''}：每面 ${cube.size}×${cube.size}，姿态 yaw=${a.yaw ?? 0}、pitch=${a.pitch ?? 0}、roll=${a.roll ?? 0}。可按任意视线查询。`);
  }

  // 主表单更新姿态/面边长后由 main.js 调用；网格模式下用新姿态重渲染。
  function syncSettings(next) {
    settings = {...settings, ...next};
    if (mode === 'grid' && grid) {
      cube = buildPolarCube(grid, settings);
      paintVisuals();
      status(`已按当前姿态重新生成偏振六面，每面 ${cube.size}×${cube.size}。`);
      rerunLast();
    }
  }

  function start() {
    loadGrid(demoPolarGrid(160, 80));
  }

  $('polar-demo').onclick = handle(noticeNode, () => loadGrid(demoPolarGrid(160, 80)));

  $('polar-grid-file').onchange = handle(noticeNode, async event => {
    const file = event.target.files[0];
    try {
      const text = await readFileText(file);
      const doc = parsePolarDocument(text);
      if (doc.kind === 'cube') loadCube(doc.value, file.name);
      else loadGrid(doc.value);
    } finally {
      event.target.value = '';
    }
  });

  $('polar-cube-file').onchange = handle(noticeNode, async event => {
    const file = event.target.files[0];
    try {
      const text = await readFileText(file);
      loadCube(parsePolarCube(text), file.name);
    } finally {
      event.target.value = '';
    }
  });

  $('polar-export').onclick = handle(noticeNode, () => {
    if (!cube) throw new Error('请先生成或重开六面浮点件。');
    saveJson(encodePolarCube(cube), '经线方盒-偏振六面浮点.json');
    status('已导出六面浮点件 JSON：六面 I/Q/U 浮点通道与姿态元数据，可仅靠该文件重开查询。');
  });

  $('polar-query').onclick = handle(noticeNode, () => {
    const lon = readNumber($('polar-lon'), -180, 180, '查询经度');
    const lat = readNumber($('polar-lat'), -90, 90, '查询纬度');
    const alphaInput = $('polar-analyzer');
    const alpha = Number.isFinite(alphaInput.valueAsNumber) ? alphaInput.valueAsNumber : 0;
    runDirectionQuery(lon, lat, alpha);
    if ($('polar-ref-mode').value === 'venue') {
      status(`已按场馆参考方向（方位 ${$('polar-ref-yaw').value}° / 仰角 ${$('polar-ref-pitch').value}°）建立目标基。`);
    } else {
      status('已按查询视线归属面的面图横轴投影建立目标基。');
    }
  });

  crossCanvas.addEventListener('click', event => {
    try {
      if (!cube) throw new Error('请先载入偏振经纬网或重开六面浮点件。');
      const [x, y] = pixel(event, crossCanvas);
      const cell = cellAt(x, y, cube.size);
      if (!cell) {
        renderMessage('请点击偏振十字中的六个面之一；外围空槽没有浮点数据。');
        return;
      }
      const U = coordinate(cell.x, cube.size);
      const V = coordinate(cell.y, cube.size);
      const d = direction(cell.face, U, V);
      const s = spherical(d);
      $('polar-lon').value = s.longitude.toFixed(2);
      $('polar-lat').value = s.latitude.toFixed(2);
      $('polar-ref-mode').value = 'face';
      const alphaInput = $('polar-analyzer');
      const alpha = Number.isFinite(alphaInput.valueAsNumber) ? alphaInput.valueAsNumber : 0;
      // 点击的是像素格心：重查严格还原该浮点像素的 I/Q/U。
      const reading = queryPolarFaceTile(cube, cell.face, U, V);
      lastQuery = {kind: 'tile', face: cell.face, U, V, alpha};
      renderReading(reading, alpha, `十字像素 ${faces[cell.face].label}（面内 ${cell.x}, ${cell.y}）`, d);
      status(`已读取 ${faces[cell.face].label} 像素（${cell.x}, ${cell.y}）格心浮点值。`);
    } catch (error) {
      if (error instanceof PolarBasisError) status(error.message, true);
      else { show(noticeNode, error.message, true); }
    }
  });

  renderMessage('点击“内置偏振经纬网”开始，或打开偏振 JSON / 重开导出的六面浮点件；也可直接输入经纬查询。');

  return {start, syncSettings};
}
