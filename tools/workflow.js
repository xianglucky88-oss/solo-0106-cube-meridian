import assert from 'node:assert/strict';
import {demo} from '../domain/demo.js';
import {build} from '../domain/project.js';
import {probe} from '../domain/probe.js';
import {direction,locate} from '../domain/projection.js';
import {cellAt} from '../domain/layout.js';
import {raster,rgba,set} from '../domain/raster.js';
import {sampling} from '../domain/sampling.js';
import {report} from '../domain/report.js';
import {pixelAt} from '../domain/grid.js';
import {makeOrder,sidePoint,cornerSlots,edgePositions} from '../domain/measure.js';
import {orientRaster,invert} from '../domain/orient.js';
import {rescaleFace} from '../domain/rescale.js';
import {feet} from '../domain/footprints.js';
import {solve,scramble,groundTruth,placementGap,autoSign,pairMap,geometry,FACE_ORDER} from '../domain/restore.js';
const settings={size:16,yaw:0,pitch:0,roll:0};
const base=build(demo(),settings);
// 合成一致六面：共棱同视线位置同色、共角三面同色，颜色确定可复现。
function syntheticTiles(size,seed){
  let a=seed;
  const next=()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};
  const color=()=>[Math.floor(next()*256),Math.floor(next()*256),Math.floor(next()*256),255];
  const count=size, map=pairMap(count), ts=edgePositions(count);
  const edgeColors=new Map(), cornerColors=new Map();
  for(const face of FACE_ORDER) for(let side=0;side<4;side++){
    if(edgeColors.has(`${face}|${side}`)) continue;
    const neighbor=geometry.adjacency[face][side], sequence=Array.from({length:count},color);
    edgeColors.set(`${face}|${side}`,sequence);
    const back=new Array(count);
    sequence.forEach((value,i)=>back[map[face][side][i]]=value);
    edgeColors.set(`${neighbor.face}|${neighbor.side}`,back);
  }
  edgeColors.get('pz|1')[5]=[50,60,70,0];
  edgeColors.get('px|0')[map.pz[1][5]]=[50,60,70,0];
  geometry.corners.forEach((incidences,id)=>{
    const value=id===3?[80,90,100,0]:color();
    for(const {face,slot} of incidences) cornerColors.set(`${face}|${slot}`,value);
  });
  const tiles={};
  FACE_ORDER.forEach((face,index)=>{
    const image=raster(size,size), fill=[(20+index*30)%256,(200-index*20)%256,(10+index*15)%256,255];
    for(let p=0;p<size*size;p++) set(image,p%size,Math.floor(p/size),fill);
    for(let side=0;side<4;side++) for(let i=0;i<count;i++){
      const [u,v]=sidePoint(side,ts[i]);
      set(image,pixelAt(u,size),pixelAt(v,size),edgeColors.get(`${face}|${side}`)[i]);
    }
    cornerSlots.forEach(([su,sv],slot)=>set(image,pixelAt(su,size),pixelAt(sv,size),cornerColors.get(`${face}|${slot}`)));
    tiles[face]=image;
  });
  set(tiles.pz,3,3,[10,20,30,0]);
  return tiles;
}
const pixelsOf=image=>{const out=[];for(let i=0;i<image.data.length;i+=4)out.push([...image.data.subarray(i,i+4)].join(','));return out.sort();};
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
  restore(){
    const size=8, tiles=syntheticTiles(size,20261207);
    const permutation=[3,0,5,1,4,2], orientIds=[1,5,2,7,0,3];
    const images=scramble(tiles,permutation,orientIds);
    const truth=groundTruth(permutation,orientIds);
    const order=makeOrder(images,{count:size,quota:size-1,tolerance:0});
    order.images[2].sides[1][4]=null;
    order.images[5].corners[2]=null;
    order.signatures=autoSign(order,truth);
    assert.ok(order.signatures.length>=2);
    // 唯一合法：交付原尺寸逐码无损六面，保留透明格 RGB
    const outcome=solve(images,order);
    assert.equal(outcome.status,'unique');
    for(const face of FACE_ORDER) assert.deepEqual(outcome.placement[face],truth[face]);
    assert.deepEqual(FACE_ORDER.flatMap(face=>pixelsOf(outcome.tiles[face])).sort(),images.flatMap(pixelsOf).sort());
    const delivered=FACE_ORDER.flatMap(face=>pixelsOf(outcome.tiles[face]));
    assert.equal(delivered.filter(p=>p==='10,20,30,0').length,1);
    assert.equal(delivered.filter(p=>p==='50,60,70,0').length,2);
    assert.equal(delivered.filter(p=>p==='80,90,100,0').length,3);
    assert.equal(outcome.cross.width,4*size);assert.equal(outcome.cross.height,3*size);
    // 报告可查：共棱对数、共角比对、越棱角邻脚足迹
    assert.equal(outcome.report.faces.length,6);assert.equal(outcome.report.corners.length,8);
    for(const face of outcome.report.faces){
      assert.ok(face.edges.every(edge=>edge.pairs>=order.quota));
      assert.equal(face.feet.edges.length,4);assert.equal(face.feet.corners.length,4);
    }
    assert.deepEqual(outcome.report.faces.find(f=>f.face==='pz').feet.edges.map(side=>side[0].face),['nx','px','py','ny']);
    assert.deepEqual(outcome.report.faces.find(f=>f.face==='pz').feet.corners.map(c=>c.face),['nx','px','nx','px']);
    // 真实全景路径：容差内唯一合法
    const smooth=raster(512,256);
    for(let y=0;y<256;y++) for(let x=0;x<512;x++){
      const u=(x+0.5)/512, v=(y+0.5)/256;
      set(smooth,x,y,[Math.round(128+110*Math.sin(2*Math.PI*3*u+v)),Math.round(128+110*Math.cos(2*Math.PI*2*v-u)),Math.round(128+110*Math.sin(2*Math.PI*(u+2*v))),255]);
    }
    const real=build(smooth,{size:16,yaw:0,pitch:0,roll:0});
    const images2=scramble(real.tiles,[2,4,0,5,1,3],[6,1,4,0,7,2]);
    const truth2=groundTruth([2,4,0,5,1,3],[6,1,4,0,7,2]);
    const order2=makeOrder(images2,{count:16,quota:14,tolerance:0});
    order2.images[0].sides[1][3]=null; order2.images[3].sides[2][5]=null;
    order2.tolerance=placementGap(order2,truth2);
    order2.signatures=autoSign(order2,truth2);
    const real1=solve(images2,order2);
    assert.equal(real1.status,'unique');
    for(const face of FACE_ORDER) assert.deepEqual(real1.placement[face],truth2[face]);
    // 多解：缺签样时镜像孪生，给出世界射线及两解不同面对应
    const twin=solve(images,makeOrder(images,{count:size,quota:size-1,tolerance:0}));
    assert.equal(twin.status,'multiple');
    assert.equal(twin.evidence.ray.length,3);
    assert.ok(Math.abs(Math.hypot(...twin.evidence.ray)-1)<1e-9);
    assert.notDeepEqual(twin.evidence.first,twin.evidence.second);
    // 无解：篡改测色，给出冲突证据
    const broken=structuredClone(order);
    broken.images[1].sides=broken.images[1].sides.map(side=>side.map(()=>[1,2,3,255]));
    const none=solve(images,broken);
    assert.equal(none.status,'none');
    assert.ok(none.evidence.conflicts.length>0);
    assert.ok(none.evidence.conflicts.every(c=>c.problem&&c.problem.type));
    // 变尺寸：线性预乘双线性取格心；同尺寸直角转向逐码一致
    const flat=raster(2,2);
    set(flat,0,0,[0,255,0,255]);set(flat,1,0,[255,0,0,0]);set(flat,0,1,[0,255,0,255]);set(flat,1,1,[0,255,0,255]);
    const grown=rescaleFace(flat,0,4);
    assert.deepEqual([...rgba(grown,0,0)],[0,255,0,255]);
    const center=rgba(grown,1,1);
    assert.equal(center[0],0);assert.equal(center[1],255);assert.ok(Math.abs(center[3]-207)<=1);
    const same=raster(4,4);
    for(let i=0;i<16;i++) set(same,i%4,Math.floor(i/4),[i*9,i*5,i*3,200+i]);
    assert.deepEqual([...rescaleFace(same,0,4).data],[...same.data]);
    for(const id of [1,2,3,4,5,6,7]) assert.deepEqual([...rescaleFace(same,id,4).data],[...orientRaster(same,id).data]);
    // 工单校验
    assert.throws(()=>solve(images,{...order,tolerance:300}),/容差/);
    assert.throws(()=>solve(images,{...order,images:order.images.slice(0,5)}),/六图/);
  },
};

const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id))throw new Error(`未知流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
