import assert from 'node:assert/strict';
import {demo} from '../domain/demo.js';
import {build} from '../domain/project.js';
import {raster,set} from '../domain/raster.js';
import {opening,baffle} from '../domain/polygon.js';
import {scene,visible,cast} from '../domain/occlusion.js';
import {skylight} from '../domain/skylight.js';
import {solidAngle,cellSolidAngle,cellWeight} from '../domain/solid-angle.js';
import {sampleCell} from '../domain/cell-sampling.js';
import {faces} from '../domain/faces.js';
import {proof,fromRecords,triangle} from '../domain/mesh-proof.js';
import {roomDemo,meshDemo} from '../domain/room-demo.js';
import {direction} from '../domain/projection.js';
const settings={size:16,yaw:0,pitch:0,roll:0};
const result=build(demo(),settings);
const window4=()=>opening([[-1,-1,-5],[1,-1,-5],[1,1,-5],[-1,1,-5]]);
const checks={
  solid(){
    let sum=0,weight=0;
    for(const face of Object.keys(faces)) for(let y=0;y<16;y++) for(let x=0;x<16;x++){
      sum+=cellSolidAngle(face,x,y,16);weight+=cellWeight(face,{x,y,size:16});
    }
    assert.ok(Math.abs(sum-4*Math.PI)<1e-9);
    assert.ok(Math.abs(weight-4*Math.PI)<1e-9);
    assert.ok(Math.abs(cellSolidAngle('pz',0,0,2)-Math.PI/6)<1e-10);
    assert.ok(solidAngle([[1,0,0],[0,1,0],[0,0,1]])>0);
  },
  sampler(){
    const cell={x:3,y:5,size:8},N=200000,us=[];
    for(let i=0;i<N;i++) us.push(sampleCell(Math.random(),Math.random(),'pz',cell).u);
    const H=(u,v)=>Math.atan(v/Math.sqrt(1+u*u)),u0=-0.25,u1=0,v0=0.25,v1=0.5;
    const span=u=>H(u,v1)-H(u,v0),total=span(u1)-span(u0);
    let ks=0;
    for(let k=1;k<20;k++){
      const ut=u0+(u1-u0)*k/20;
      ks=Math.max(ks,Math.abs(us.filter(u=>u<=ut).length/N-(span(ut)-span(u0))/total));
    }
    assert.ok(ks<0.005);
    const s=sampleCell(0.3,0.7,'pz',cell);
    assert.ok(Math.abs(Math.hypot(...s.direction)-1)<1e-12);
  },
  grazing(){
    const room=scene([0,0,0],[window4()],[]);
    assert.equal(visible(room,[0,0,-1]),true);
    const e=Math.hypot(1,1,25);
    assert.equal(visible(room,[1/e,1/e,-5/e]),false);
    const panel=baffle([[-2,1,0],[2,1,0],[2,1,2],[-2,1,2]]);
    const blocked=scene([0,0,0],[window4()],[panel]);
    assert.equal(visible(blocked,[1,0,0]),false);
    assert.equal(cast(blocked,[1,0,0]).kind,'baffle');
    assert.equal(visible(scene([0,1,3],[window4()],[panel]),[0,0,1]),false);
  },
  ordering(){
    const front=baffle([[-1,-1,-2],[1,-1,-2],[1,1,-2],[-1,1,-2]]);
    const behind=baffle([[-1,-1,-6],[1,-1,-6],[1,1,-6],[-1,1,-6]]);
    assert.equal(visible(scene([0,0,0],[window4()],[front]),[0,0,-1]),false);
    assert.equal(visible(scene([0,0,0],[window4()],[behind]),[0,0,-1]),true);
  },
  overlap(){
    const room=scene([0,0,0],[window4(),window4()],[]);
    const hit=cast(room,[0,0,-1]);
    assert.equal(hit.kind,'opening');
    assert.equal(hit.t,5);
    const single=skylight(result,{probe:[0,0,0],openings:[window4()],baffles:[]},{seed:3,rays:0,samples:36});
    const doubled=skylight(result,{probe:[0,0,0],openings:[window4(),window4()],baffles:[]},{seed:3,rays:0,samples:36});
    assert.deepEqual(doubled.cells.map(c=>c.coverage),single.cells.map(c=>c.coverage));
  },
  sealed(){
    const seal=baffle([[-2,-2,-2],[2,-2,-2],[2,2,-2],[-2,2,-2]]);
    const s=skylight(result,{probe:[0,0,0],openings:[window4()],baffles:[seal]},{seed:1,rays:50,samples:16});
    assert.equal(s.total,0);assert.equal(s.visibleSolid,0);assert.deepEqual(s.records,[]);
    assert.equal(s.density([0,0,-1]),0);assert.deepEqual(s.color([0,0,-1]),[0,0,0]);
  },
  density(){
    const s=skylight(result,roomDemo(),{seed:4,rays:2000,samples:36});
    assert.ok(Math.abs(s.masses.reduce((a,b)=>a+b,0)-s.total)<1e-15);
    assert.equal(s.density([0,0,1]),0);
    const visibleRecord=s.records.find(r=>r.visible);
    assert.ok(visibleRecord.density>0);
    const cell=s.cells.find(c=>c.face===visibleRecord.face&&c.x===visibleRecord.x&&c.y===visibleRecord.y);
    assert.ok(Math.abs(visibleRecord.density-cell.coverage*cell.mean/s.total)<1e-15);
    let norm=0;
    for(const r of s.records) norm+=1/r.density;
    assert.ok(norm/s.records.length>0);
  },
  seeding(){
    const room=roomDemo();
    const a=skylight(result,room,{seed:7,rays:500,samples:36});
    const b=skylight(result,room,{seed:7,rays:500,samples:36});
    const c=skylight(result,room,{seed:8,rays:500,samples:36});
    assert.equal(JSON.stringify(a.records),JSON.stringify(b.records));
    assert.notEqual(JSON.stringify(a.records),JSON.stringify(c.records));
    assert.equal(a.records.length,500);
    assert.ok(a.records.every(r=>Array.isArray(r.direction)&&Array.isArray(r.color)));
  },
  meshproof(){
    const s=skylight(result,roomDemo(),{seed:5,rays:8000,samples:36});
    const mesh=meshDemo();
    const p1=proof(s,mesh);
    assert.ok(p1.every(t=>t.irradiance.every(v=>v>=0)));
    const flipped=mesh.map(t=>triangle(t.a,t.b,t.c,t.normal.map(n=>-n)));
    const p2=fromRecords(JSON.parse(JSON.stringify(s.records)),flipped);
    assert.ok(p2.every(t=>t.irradiance.every(v=>v>=0)));
    assert.deepEqual(fromRecords(s.records,mesh).map(t=>t.irradiance),p1.map(t=>t.irradiance));
    assert.deepEqual(proof(skylight(result,roomDemo(),{seed:5,rays:0,samples:16}),mesh).map(t=>t.irradiance),mesh.map(()=>[0,0,0]));
  },
  convergence(){
    const image=raster(256,128);
    for(let i=0;i<image.data.length;i+=4) set(image,(i/4)%256,Math.floor(i/4/256),[180,180,180,255]);
    const win=opening([[-2,-2,-10],[2,-2,-10],[2,2,-10],[-2,2,-10]]);
    const fine=build(image,{size:96,yaw:0,pitch:0,roll:0});
    const s=skylight(fine,{probe:[0,0,0],openings:[win],baffles:[]},{seed:11,rays:100000,samples:64});
    let target=0;
    for(const c of s.cells){if(!c.coverage)continue;const d=direction(c.face,2*(c.x+0.5)/c.size-1,2*(c.y+0.5)/c.size-1);target+=c.coverage*c.mean*c.omega*Math.max(0,d[1]);}
    let est=0,used=0;
    for(const r of s.records){if(!r.density)continue;est+=(r.color[0]+r.color[1]+r.color[2])/3*Math.max(0,r.direction[1])/r.density;used++;}
    assert.ok(Math.abs(target/(est/used)-1)<0.05);
  },
  pose(){
    const room={probe:[0,0,0],openings:[window4()],baffles:[]};
    const a=skylight(build(demo(),{...settings,yaw:0}),room,{seed:1,rays:0,samples:25});
    const b=skylight(build(demo(),{...settings,yaw:90}),room,{seed:1,rays:0,samples:25});
    const pick=state=>state.cells.find(c=>c.coverage>0).color;
    assert.notDeepEqual(pick(a),pick(b));
  },
};
const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id)) throw new Error(`未知天光流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
