import assert from 'node:assert/strict';
import {demo} from '../domain/demo.js';
import {build} from '../domain/project.js';
import {probe} from '../domain/probe.js';
import {direction,locate} from '../domain/projection.js';
import {cellAt} from '../domain/layout.js';
import {raster,rgba,set} from '../domain/raster.js';
import {sampling} from '../domain/sampling.js';
import {report} from '../domain/report.js';
import {runPolarChecks,polarSpec} from './polar-check.js';
const settings={size:16,yaw:0,pitch:0,roll:0};
const base=build(demo(),settings);
const checks={
  layout(){assert.equal(base.cross.width,64);assert.equal(base.cross.height,48);assert.deepEqual(cellAt(16,32,16),{face:'ny',x:0,y:0});assert.equal(base.cross.data[3],0);},
  identity(){assert.deepEqual(direction('px',0,0),[1,0,0]);const back=locate(direction('nx',0.3,-0.6));assert.equal(back.face,'nx');assert.ok(Math.abs(back.u-0.3)<1e-12);},
  yaw(){const spun=build(demo(),{...settings,yaw:90});const get=result=>probe(result,{face:'pz',x:7,y:7}).source.longitude;assert.ok(Math.abs(get(spun)-get(base)-90)<1e-9);},
  top(){const point=probe(base,{face:'py',x:7,y:7});assert.ok(point.source.latitude>80);assert.ok(point.world[1]>0.99);},
  wrap(){const image=raster(4,2);for(let row=0;row<2;row++){set(image,0,row,[255,0,0,255]);set(image,3,row,[0,0,255,255]);}const a=sampling(image,0,0.5);assert.deepEqual(a,sampling(image,1,0.5));assert.ok(a[0]>180&&a[2]>180);},
  alpha(){const image=raster(4,2);set(image,0,0,[0,255,0,255]);set(image,3,0,[255,0,0,0]);const [r,g,b,a]=sampling(image,0,0.25);assert.equal(Math.round(g),255);assert.deepEqual([r,b,a],[0,0,127.5]);},
  seams(){const data=report(base);assert.deepEqual(data.faces.find(f=>f.id==='pz').edges.map(e=>e.neighbor),['nx','px','py','ny']);for(const face of data.faces) assert.equal(new Set(face.edges.map(e=>e.neighbor)).size,4);},
  materials(){const picked=probe(base,{face:'pz',x:3,y:6});assert.deepEqual(picked.color,Array.from(rgba(base.cross,19,22)));assert.equal(picked.color[3],255);},
  aspect(){assert.throws(()=>build(raster(64,64),settings),/2:1/);assert.equal(build(raster(64,32),settings).tiles.nz.width,16);},
  rotation(){const mixed=build(demo(),{...settings,pitch:90,roll:30});const located=probe(mixed,{face:'pz',x:7,y:7}).source;assert.ok(located.latitude < -80);assert.equal(report(mixed).settings.roll,30);},
  // 浮点偏振条款（完整 14 组见 tools/polar-check.js）。
  polar(){runPolarChecks();},
};
for(const [id,fn] of Object.entries(polarSpec)) checks[`polar:${id}`]=fn;

const argvIds=process.argv.length>2?process.argv.slice(2):null;
const ids=argvIds ?? Object.keys(checks).filter(id=>!id.startsWith('polar:'));
for(const id of ids){
  if(!Object.hasOwn(checks,id))throw new Error(`未知流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
