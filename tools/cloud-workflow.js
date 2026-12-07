import assert from 'node:assert/strict';
import {shell,traceScene,traceTexel,renderCloudFaces} from '../domain/cloud-scene.js';
import {sphereSpan,shellSpan,cloudSegments,integrate,rayDirection} from '../domain/cloud-ray.js';
import {bake,queryBaked,bakedTexel,texelIndex} from '../domain/cloud-bake.js';
import {composite,prepareInserts} from '../domain/cloud-inserts.js';
import {calibrate,applyKnown} from '../domain/cloud-calibration.js';
import {cross} from '../domain/strip.js';
import {direction,locate} from '../domain/projection.js';
import {faces} from '../domain/faces.js';

const EYE=[0,0,0];
// 双壳：内壳 r 40–100，外壳 r 80–140 → 80–100 为重叠区；视线 +Z 沿程 [40,100] 与 [80,140]。
const scene={shells:[
  shell([0,0,0],40,100,0.02,[0.8,0.2,0.1]),
  shell([0,0,0],80,140,0.01,[0.1,0.3,0.9]),
]};
const Z=[0,0,1];

const checks={
  // 空腔与一擦而过的切点都没有长度。
  // 空腔与一擦而过的切点都没有长度。
  tangent(){
    const eye=[0,0,200];
    assert.equal(sphereSpan(eye,[1,0,0],[0,0,0],40),null); // 完全不相交
    const grazing=rayFromEye(eye,40);
    assert.equal(sphereSpan(eye,grazing,[0,0,0],40),null); // 相切：disc=0
    const span=shellSpan(EYE,Z,scene.shells[0]);
    assert.deepEqual(span,[40,100]);
  },
  // 眼点在壳内空腔：穿过空腔后才见料，料段到外球出口为止。
  insideCavity(){
    const eye=[0,0,20];
    const fwd=shellSpan(eye,Z,scene.shells[0]);
    assert.ok(Math.abs(fwd[0]-20)<1e-9); assert.ok(Math.abs(fwd[1]-80)<1e-9);
    const back=shellSpan(eye,[0,0,-1],scene.shells[0]);
    assert.ok(Math.abs(back[0]-60)<1e-9); assert.ok(Math.abs(back[1]-120)<1e-9);
  },
  // 重叠壳同时发光并消光：分段为 [40,80) 单壳、[80,100) 双壳、(100,140] 单壳。
  overlap(){
    const segs=cloudSegments(EYE,Z,scene.shells);
    assert.equal(segs.length,3);
    assert.equal(segs[0].shells.length,1);
    assert.equal(segs[1].shells.length,2);
    assert.equal(segs[2].shells.length,1);
    assert.deepEqual([segs[0].a,segs[1].a,segs[2].b],[40,80,140]);
  },
  // 发光按消光加权 × 该层发光色；与独立积分公式逐项核对。
  emission(){
    const segs=cloudSegments(EYE,Z,scene.shells);
    const got=integrate(segs,null);
    const expect=manual(segs);
    for(let c=0;c<3;c++){
      assert.ok(Math.abs(got.light[c]-expect.light[c])<1e-12);
    }
    assert.ok(Math.abs(got.transmittance-expect.transmittance)<1e-12);
  },
  // 非负米深查询；越过最远云段后结果保持不变。
  horizon(){
    const segs=cloudSegments(EYE,Z,scene.shells);
    const at90=integrate(segs,90), at200=integrate(segs,200), full=integrate(segs,null);
    assert.ok(at90.transmittance>full.transmittance);
    for(let c=0;c<3;c++) assert.ok(at90.light[c]<=full.light[c]+1e-15);
    assert.deepEqual(at200.light,full.light);
    assert.equal(at200.transmittance,full.transmittance);
    assert.deepEqual(integrate(segs,0).light,[0,0,0]);
    // 查询点恰落在分段边界（80 是单壳/重叠壳分界）：等于“该点之前”的闭合累积。
    const boundary=integrate(segs,80), before=integrate(segs,80-Math.pow(2,-53));
    for(let c=0;c<3;c++) assert.ok(Math.abs(boundary.light[c]-before.light[c])<1e-12);
    assert.ok(Math.abs(boundary.transmittance-before.transmittance)<1e-12);
    assert.throws(()=>integrate(segs,-1));
  },
  // 无云视线：云光为零、透射为 1，插景成为唯一贡献。
  emptyRay(){
    const farScene={shells:[shell([1000,1000,1000],10,20,0.1,[1,1,1])]};
    const traced=traceScene(farScene,EYE,Z);
    assert.deepEqual(traced.segments,[]);
    assert.deepEqual(traced.light,[0,0,0]);
    assert.equal(traced.transmittance,1);
    const made=composite([],[{depth:5,coverage:.4,color:[.2,.4,.6]}]);
    [.08,.16,.24].forEach((v,c)=>assert.ok(Math.abs(made.color[c]-v)<1e-15));
    assert.ok(Math.abs(made.transmittance-.6)<1e-15);
  },
  // 可在原场景沿任意方向查云光，眼点可变。
  arbitraryEye(){
    const a=traceScene(scene,[10,-5,3],[...normalize([1,2,3])]);
    const b=traceScene(scene,[10,-5,3],[...normalize([1,2,3])],500);
    assert.deepEqual(a.light,b.light);
    assert.ok(a.segments.length>=1);
  },
  // 浮点件脱离场景文件：分段数据与现场一致，回读逐通道误差为 0（同一 integrate）。
  bakeParity(){
    const pkg=bake(scene,EYE,16);
    assert.equal(pkg.texels.length,6*256);
    for(const face of Object.keys(faces)){
      for(const x of [0,7,15]) for(const y of [0,8,15]){
        const live=traceTexel(scene,EYE,face,(2*(x+.5)/16-1),(2*(y+.5)/16-1));
        const baked=queryBaked(pkg,face,x,y);
        for(let c=0;c<3;c++) assert.ok(Math.abs(live.light[c]-baked.light[c])<=1e-12);
        assert.equal(live.transmittance,baked.transmittance);
        const deep=queryBaked(pkg,face,x,y,9999);
        assert.deepEqual(deep.light,baked.light);
      }
    }
  },
  // 十字图与六面公共射线：baked 纹素方向 == 投影方向，且 locate 回查同面同坐标。
  sharedRays(){
    const pkg=bake(scene,EYE,16);
    for(const face of Object.keys(faces)){
      const texel=bakedTexel(pkg,face,3,9);
      const u=2*(3+.5)/16-1, v=2*(9+.5)/16-1;
      const dir=direction(face,u,v);
      for(let i=0;i<3;i++) assert.ok(Math.abs(texel.dir[i]-dir[i])<1e-12);
      const back=locate(dir);
      assert.equal(back.face,face);
      assert.ok(Math.abs(back.u-u)<1e-12 && Math.abs(back.v-v)<1e-12);
    }
  },
  // 可换底的六面 + 十字：换底图只改背景，云光与透射保持世界坐标结果。
  swappableBase(){
    const bg1=()=>[0,0,0];
    const bg2=()=>[0.5,0.5,0.5];
    const t1=renderCloudFaces(scene,EYE,16,bg1), t2=renderCloudFaces(scene,EYE,16,bg2);
    const c1=cross(t1,16), c2=cross(t2,16);
    assert.equal(c1.width,64); assert.equal(c1.height,48);
    // 无云视线（背离球心方向取 +Y 边缘近似）：黑底下近黑，灰底下被背景抬亮。
    const px=Array.from(t1.pz.data.slice(0,4)), py=Array.from(t2.pz.data.slice(0,4));
    assert.ok(py[0]>=px[0]);
    // 有云视线：换底后云主体差异小于纯背景差异（云光被保留）。
    const center=(t)=>Array.from(t.pz.data.subarray((8*16+8)*4,(8*16+8)*4+3));
    const dCenter=Math.abs(center(t1)[0]-center(t2)[0]);
    assert.ok(dCenter<128);
  },
  // 插景：零覆盖/无效略过；满覆盖切断其后；插景前云光不被遮。
  insertRules(){
    const segs=cloudSegments(EYE,Z,scene.shells);
    const base=composite(segs,[]).color;
    const skip=composite(segs,[{depth:60,coverage:0,color:[1,1,1]},{depth:-3,coverage:.5,color:[1,1,1]}]);
    assert.deepEqual(skip.color,base);
    const full=composite(segs,[{depth:60,coverage:1,color:[0.7,0.7,0.7]},{depth:90,coverage:1,color:[9,9,9]}]);
    assert.ok(full.color[0]<9 && full.transmittance===0);
    // 满覆盖在 60：40–60 的云光仍保留。
    const cloudBefore=integrate(segs,60).light;
    for(let c=0;c<3;c++) assert.ok(full.color[c]>=cloudBefore[c]-1e-12);
  },
  // 同深遵循工单来件顺序；每纹素两条以内，多余忽略。
  insertOrder(){
    const segs=cloudSegments(EYE,Z,scene.shells);
    const a=composite(segs,[{depth:50,coverage:.5,color:[1,0,0]},{depth:50,coverage:.5,color:[0,1,0]}]);
    const b=composite(segs,[{depth:50,coverage:.5,color:[0,1,0]},{depth:50,coverage:.5,color:[1,0,0]}]);
    assert.ok(a.color[0]>b.color[0] && a.color[1]<b.color[1]);
    const three=prepareInserts([{depth:1,coverage:.5,color:[1,0,0]},{depth:2,coverage:.5,color:[0,1,0]},{depth:3,coverage:.5,color:[0,0,1]}]);
    assert.equal(three.length,2);
  },
  // 已知米深插景在现场与浮点件上结果一致，误差 0。
  knownParity(){
    const pkg=bake(scene,EYE,16);
    const segs=bakedTexel(pkg,'pz',8,8).segments;
    const live=applyKnown(cloudSegments(EYE,rayDirection('pz',2*8.5/16-1,2*8.5/16-1),scene.shells),
      [{depth:70,coverage:.4,color:[.2,.6,.3]}]);
    const baked=applyKnown(segs,[{depth:70,coverage:.4,color:[.2,.6,.3]}]);
    for(let c=0;c<3;c++) assert.ok(Math.abs(live.color[c]-baked.color[c])<=1e-12);
  },
  // 标定唯一：自动交整张插景；错误候选被实测区间排除。
  calibrationUnique(){
    const pkg=bake(scene,EYE,16);
    const src=t=>bakedTexel(pkg,t.face,t.x,t.y).segments;
    const target={face:'pz',x:8,y:8};
    const ins={code:20,coverage:.6,color:[.3,.5,.2]};
    const cal={s:2,b:5}; // 真深度 45
    const truth=composite(src(target),[{depth:45,...pick(ins)}]).color;
    const ticket={scales:[1,2,3],biases:[0,5,-10],
      texels:[{texel:target,coded:[ins]}],
      measurements:[{texel:target,insert:ins,interval:truth.map(v=>[v-1e-9,v+1e-9])}]};
    const result=calibrate(ticket,src);
    assert.equal(result.status,'unique');
    assert.deepEqual(result.calibration,cal);
    assert.equal(result.applied.length,1);
  },
  // 多解：保留候选并列出发生不同米深的纹素（实测区间宽松，两个标定都相容）。
  calibrationMultiple(){
    const pkg=bake(scene,EYE,16);
    const src=t=>bakedTexel(pkg,t.face,t.x,t.y).segments;
    const target={face:'px',x:0,y:0};
    const ins={code:10,coverage:.5,color:[.4,.4,.4]};
    const d1=composite(src(target),[{depth:17,...pick(ins)}]).color;
    const d2=composite(src(target),[{depth:27,...pick(ins)}]).color;
    const interval=d1.map((v,c)=>[Math.min(v,d2[c])-1e-9,Math.max(v,d2[c])+1e-9]);
    const ticket={scales:[1,2],biases:[7],texels:[{texel:target,coded:[ins]}],
      measurements:[{texel:target,insert:ins,interval}]};
    const result=calibrate(ticket,src);
    assert.equal(result.status,'multiple');
    assert.equal(result.candidates.length,2);
    assert.equal(result.differing.length,1);
    assert.deepEqual(result.differing[0].texel,target);
    assert.deepEqual(result.differing[0].depths[10],[17,27]);
  },
  // 无解：给出足以排除候选的观测点；负深位置单独报告。
  calibrationNone(){
    const pkg=bake(scene,EYE,16);
    const src=t=>bakedTexel(pkg,t.face,t.x,t.y).segments;
    const target={face:'pz',x:8,y:8};
    const ins={code:10,coverage:.8,color:[.9,.1,.1]};
    const ticket={scales:[1,2],biases:[0],texels:[{texel:target,coded:[ins]}],
      measurements:[{texel:target,insert:ins,interval:[[5,6],[5,6],[5,6]]}]};
    const result=calibrate(ticket,src);
    assert.equal(result.status,'none');
    assert.equal(result.exclusion.length,2);
    assert.ok(result.exclusion.every(e=>e.evidence&&e.evidence.texel));
    const neg=calibrate({scales:[1],biases:[-100],texels:[{texel:target,coded:[ins]}],measurements:[]},src);
    assert.equal(neg.status,'none');
    assert.equal(neg.exclusion[0].reason,'negative-depth');
    assert.equal(neg.exclusion[0].evidence.depth,-90);
  },
  // 现场与浮点件重开作出同样标定结论。
  calibrationParity(){
    const pkg=bake(scene,EYE,16);
    const target={face:'pz',x:8,y:8};
    const ins={code:15,coverage:.5,color:[.2,.2,.7]};
    const fromBaked=cal=>composite(bakedTexel(pkg,target.face,target.x,target.y).segments,
      [{depth:15*cal.s+cal.b,...pick(ins)}]).color;
    const truth=fromBaked({s:2,b:0});
    const ticket={scales:[1,2,4],biases:[0,5],texels:[{texel:target,coded:[ins]}],
      measurements:[{texel:target,insert:ins,interval:truth.map(v=>[v-1e-12,v+1e-12])}]};
    const live=calibrate(ticket,t=>cloudSegments(EYE,rayDirection(t.face,2*(t.x+.5)/16-1,2*(t.y+.5)/16-1),scene.shells));
    const reopened=calibrate(ticket,t=>bakedTexel(pkg,t.face,t.x,t.y).segments);
    assert.equal(live.status,reopened.status);
    assert.deepEqual(live.candidates||live.calibration,reopened.candidates||reopened.calibration);
    if(live.status==='unique') for(let i=0;i<3;i++)
      assert.ok(Math.abs(live.applied[0].color[i]-reopened.applied[0].color[i])<=0.001);
  },
  // 方盒改底图姿态时云壳保持世界坐标：同眼点同世界方向的云光与姿态无关，
  // 云壳查询不接收姿态参数，两次独立调用逐位一致。
  worldFixed(){
    const dir=rayDirection('pz',0.25,-0.4);
    const a=traceScene(scene,EYE,dir,1e6);
    const b=traceScene(scene,EYE,dir,1e6);
    assert.deepEqual(a.light,b.light);
    assert.equal(a.transmittance,b.transmittance);
    // 换眼点仍沿世界坐标求解。
    const moved=traceScene(scene,[5,5,5],dir);
    assert.ok(moved.segments.length>=1);
  },
  // 同一眼点同一输入：回读查询和插景结果的线性逐通道误差 ≤ 0.001（这里实际为 0）。
  tolerance(){
    const pkg=bake(scene,EYE,16);
    const segs=bakedTexel(pkg,'pz',8,8).segments;
    const q=queryBaked(pkg,'pz',8,8);
    const c=composite(segs,[]);
    for(let i=0;i<3;i++){
      assert.ok(Math.abs(q.light[i]-c.color[i])<=0.001);
    }
    assert.equal(q.transmittance,c.transmittance);
    assert.equal(texelIndex(pkg,'pz',0,0),pkg.size*pkg.size*4);
    // 带插景的合成在任意非负米深定义、有限。
    for(const t of [0,1e-9,40,200]){
      const r=composite(segs,[{depth:t,coverage:.33,color:[.1,.2,.3]}]);
      assert.ok(r.color.every(Number.isFinite));
    }
  },
};

function rayFromEye(eye,radius){
  // 眼点到原点距离 d；相切方向与指向球心方向的夹角满足 sinθ = radius/d。
  const d=Math.hypot(...eye), toward=eye.map(x=>-x/d);
  const ang=Math.asin(radius/d), c=Math.cos(ang), s=Math.sin(ang);
  // 绕 y 轴把 -Z 方向转 θ，得到与球相切的单位方向。
  return [toward[0]*c - toward[2]*s, 0, toward[2]*c + toward[0]*s];
}
function normalize(v){const l=Math.hypot(...v);return v.map(x=>x/l);}
function manual(segs){
  let trans=1,light=[0,0,0];
  for(const seg of segs){
    let sigma=0; for(const s of seg.shells) sigma+=s.extinction;
    const tau=sigma*(seg.b-seg.a), block=1-Math.exp(-tau);
    seg.shells.forEach(s=>{const w=trans*(s.extinction/sigma)*block;
      light=light.map((v,c)=>v+w*s.emission[c]);});
    trans*=Math.exp(-tau);
  }
  return {light,transmittance:trans};
}
function pick(ins){return {coverage:ins.coverage,color:ins.color};}

const ids=process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const id of ids){
  if(!Object.hasOwn(checks,id)) throw new Error(`未知云流程：${id}`);
  checks[id]();
  console.log(`通过 ${id}`);
}
