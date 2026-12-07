import assert from 'node:assert/strict';
import {demo} from '../domain/demo.js';
import {build} from '../domain/project.js';
import {probe} from '../domain/probe.js';
import {direction,locate} from '../domain/projection.js';
import {cellAt} from '../domain/layout.js';
import {raster,rgba,set} from '../domain/raster.js';
import {sampling} from '../domain/sampling.js';
import {report} from '../domain/report.js';
import {route,footprintOf} from '../domain/route.js';
import {bakeTiers} from '../domain/bake.js';
import {plan} from '../domain/planner.js';
import {createPack,openPack,verifyPack,checksum,decodeTile} from '../domain/pack.js';
import {playRoute,replayWithFaults,activeTiers} from '../domain/player.js';
import {sampleCube,rayBlocks} from '../domain/cube-sample.js';
import {blockId,parseBlock,FACE_ORDER,assembleFine,extractBlock} from '../domain/tile.js';
const settings={size:16,yaw:0,pitch:0,roll:0};
const base=build(demo(),settings);
function testGroups(){
  const vectors=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],[1,1,0],[1,-1,0],[-1,1,1],[0,1,1],[1,0,1],[-0.3,0.2,0.9]];
  return route(vectors.map((vector,index)=>({id:index,weight:(index%4)+1,rays:[{vector}]})));
}
const tierSettings={size:16,fineSize:32,cell:8,yaw:0,pitch:0,roll:0};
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
  tiles(){
    assert.equal(FACE_ORDER.length,6);
    assert.deepEqual(parseBlock(0,32,8),{face:'px',gx:0,gy:0});
    assert.equal(parseBlock(15,32,8).face,'px');
    assert.equal(parseBlock(16,32,8).face,'nx');
    assert.equal(blockId('nz',3,3,32,8),5*16+3*4+3);
    const groups=testGroups();
    const footprint=footprintOf(groups[0],32,8);
    assert.deepEqual(footprint,[...new Set(rayBlocks(groups[0].rays[0].vector,32,8))].sort((a,b)=>a-b));
    assert.ok(footprint.length>=1);
    const baked=bakeTiers(demo(),tierSettings);
    const tile=extractBlock(baked.fine.px,0,0,8);
    assert.equal(tile.width,8);assert.equal(tile.data.length,8*8*4);
    const rebuilt=assembleFine(32,8,[[0,tile]]);
    assert.deepEqual([...rgba(rebuilt.px,0,0)],[...rgba(baked.fine.px,0,0)]);
  },
  tiers(){
    const baked=bakeTiers(demo(),tierSettings);
    assert.equal(baked.coarse.px.width,16);
    assert.equal(baked.fine.px.width,32);
    assert.equal(baked.header.blocks,6*4*4);
    const fineColor=sampleCube(baked.fine,direction('pz',0,0)).color;
    const coarseColor=sampleCube(baked.coarse,direction('pz',0,0)).color;
    assert.ok(fineColor.some((v,i)=>Math.abs(v-coarseColor[i])>=0));
    const seam=locate(direction('pz',1.0000001,0));
    const direct=sampleCube(baked.fine,direction('pz',1,0));
    const shared=locate(direction(seam.face,seam.u,seam.v));
    const neighbor=sampleCube(baked.fine,direction(shared.face,shared.u,shared.v));
    assert.equal(shared.face,seam.face);
    for(let c=0;c<4;c++) assert.ok(Math.abs(direct.color[c]-neighbor.color[c])<=1,`共边两侧通道 ${c} 不一致`);
  },
  plan(){
    const groups=testGroups();
    const planned=plan(groups,32,8,8);
    assert.ok(planned.cost<=8);
    const blocks=new Set(planned.blocks);
    for(const id of planned.fineGroups){
      const group=groups.find(item=>item.id===id);
      for(const foot of footprintOf(group,32,8)) assert.ok(blocks.has(foot));
    }
    const weight=planned.fineGroups.reduce((sum,id)=>sum+groups.find(item=>item.id===id).weight,0);
    assert.equal(planned.weight,weight);
    const tighter=plan(groups,32,8,2);
    assert.ok(tighter.weight<=planned.weight);
    assert.equal(tighter.cost,new Set(tighter.blocks).size);
    const sameA=plan(groups,32,8,4), sameB=plan(groups,32,8,4);
    assert.deepEqual(sameA.blocks,sameB.blocks);
  },
  package(){
    const groups=testGroups();
    const baked=bakeTiers(demo(),tierSettings);
    const planned=plan(groups,32,8,10);
    const pack=createPack(baked,planned,{budget:10});
    assert.equal(pack.header.kind,'cube-tier-pack');
    assert.equal(Object.keys(pack.tiles).length,planned.blocks.length);
    assert.ok(/^[0-9a-f]{8}$/.test(pack.header.packChecksum));
    const opened=openPack(pack);
    assert.equal(opened.ok,true);
    assert.equal(opened.goodBlocks.size,planned.blocks.length);
    const id=planned.blocks[0];
    const original=decodeTile(pack.tiles[String(id)]);
    assert.equal(checksum(original.data),pack.tiles[String(id)].checksum);
    const damaged=JSON.parse(JSON.stringify(pack));
    damaged.tiles[String(id)].base64=damaged.tiles[String(id)].base64.slice(0,-4)+'AAAA';
    const verified=verifyPack(damaged);
    assert.equal(verified.ok,false);
    assert.ok(verified.issues.join('').includes('坏块'));
  },
  playback(){
    const groups=testGroups();
    const baked=bakeTiers(demo(),tierSettings);
    const planned=plan(groups,32,8,96);
    assert.equal(planned.fineGroups.length,groups.length);
    const pack=createPack(baked,planned,{budget:96});
    const opened=openPack(pack);
    const played=playRoute(groups,opened,32,8);
    assert.equal(played.frames.length,groups.reduce((sum,group)=>sum+group.rays.length,0));
    assert.deepEqual([...new Set(Object.values(played.tiers))],['fine']);
    const target=planned.blocks[0];
    const fallback=replayWithFaults(groups,opened,new Set([target]),32,8);
    const affected=groups.filter(group=>footprintOf(group,32,8).includes(target)).map(group=>group.id);
    for(const id of affected) assert.equal(fallback.tiers[id],'coarse');
    const intact=groups.filter(group=>!affected.includes(group.id)).map(group=>group.id);
    for(const id of intact) assert.equal(fallback.tiers[id],'fine');
    const tiers=activeTiers(groups,opened,32,8);
    assert.equal(tiers.size,groups.length);
  },
};

const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id))throw new Error(`未知流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
