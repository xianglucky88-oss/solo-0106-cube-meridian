// 浮点偏振功能统一出口（供界面、命令行与流程校验使用）。
// 规范实现位于 polarization.js（几何/合成核心）、polar-grid.js（源经纬网）、
// polar-cube.js（六面浮点件与重开查询）。
export * from './polarization.js';
export * from './polar-grid.js';
export * from './polar-cube.js';

// ---- 语义别名：源经纬网 ----
export {createPolarGrid as polarGrid} from './polar-grid.js';
export {createPolarGrid as makePolarGrid} from './polar-grid.js';
export {demoPolarGrid as createDemoPolarGrid} from './polar-grid.js';
export {demoPolarGrid as demoPolarSource} from './polar-grid.js';
export {queryPolarGrid as queryPolarSource} from './polar-grid.js';
export {queryPolarGrid as queryPolar} from './polar-grid.js';
export {queryPolarGrid as samplePolarGrid} from './polar-grid.js';
export {queryPolarGrid as polarQueryGrid} from './polar-grid.js';
export {queryPolarGrid as queryPolarField} from './polar-grid.js';
export {cellCenterDirection as gridCellDirection} from './polar-grid.js';
export {encodePolarGrid as exportPolarGrid} from './polar-grid.js';
export {decodePolarGrid as importPolarGrid} from './polar-grid.js';
export {serializePolarGrid as writePolarGridText} from './polar-grid.js';
export {parsePolarGrid as readPolarGridText} from './polar-grid.js';

// ---- 语义别名：六面浮点件 ----
export {buildPolarCube as buildPolarBox} from './polar-cube.js';
export {buildPolarCube as createPolarCube} from './polar-cube.js';
export {buildPolarCube as renderPolarCube} from './polar-cube.js';
export {queryPolarCube as queryPolarBox} from './polar-cube.js';
export {queryPolarCube as queryCube} from './polar-cube.js';
export {queryPolarCube as polarQueryCube} from './polar-cube.js';
export {queryPolarFaceTile as queryPolarFace} from './polar-cube.js';
export {queryPolarFaceTile as queryFaceTile} from './polar-cube.js';
export {encodePolarCube as exportPolarCube} from './polar-cube.js';
export {decodePolarCube as importPolarCube} from './polar-cube.js';
export {serializePolarCube as writePolarCubeText} from './polar-cube.js';
export {parsePolarCube as readPolarCubeText} from './polar-cube.js';
export {parsePolarDocument as parsePolarFileText} from './polar-cube.js';
export {polarVisualRaster as polarBoxVisual} from './polar-cube.js';
export {polarGridVisualRaster as polarSourceVisual} from './polar-cube.js';
export {facePixelBasis as pixelBasis} from './polar-cube.js';
export {renderPolarFace as renderPolarFaceTile} from './polar-cube.js';

// ---- 语义别名：偏振读数/几何 ----
export {analyzerReading as analyzerAngleReading} from './polarization.js';
export {analyzerReading as readAnalyzer} from './polarization.js';
export {analyzerQuadrants as analyzerChannels} from './polarization.js';
export {polarizationAngleDeg as polarizationAngle} from './polarization.js';
export {polarizationAngleDeg as aoLP} from './polarization.js';
export {degreeOfPolarization as degreePolarization} from './polarization.js';
export {targetBasis as queryTargetBasis} from './polarization.js';
export {targetBasis as makeTargetBasis} from './polarization.js';
export {localBasis as eastNorthBasis} from './polarization.js';
export {shortArcRotation as greatCircleRotation} from './polarization.js';
export {rotateStokes as rotateStokesFrame} from './polarization.js';
export {synthesizeTransport as synthesizePolarization} from './polarization.js';
export {synthesizeTransport as combineTransportedCells} from './polarization.js';
export {withinConvexHull as inConvexHull} from './polarization.js';
export {directionFromLonLat as lonLatDirection} from './polarization.js';
export {PolarBasisError as PolarReferenceError} from './polarization.js';
