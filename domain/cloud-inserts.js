import {validateDepth} from './cloud-validation.js';
import {integrate} from './cloud-ray.js';

const isNum=v=>typeof v==='number'&&Number.isFinite(v);
const isRGB=v=>Array.isArray(v)&&v.length===3&&v.every(x=>isNum(x)&&x>=0);

// 一条线性颜色插景：米深 depth、覆盖率 coverage（0–1）、线性 RGB 颜色、工单序号 order。
// 无效或零覆盖返回 null（略过）。
export function normalizeInsert(insert,order){
  if(!isRGB(insert.color)||!(isNum(insert.coverage)&&insert.coverage>0&&insert.coverage<=1)) return null;
  if(!isNum(insert.depth)||insert.depth<0) return null;
  return {depth:insert.depth,coverage:insert.coverage,color:[...insert.color],order};
}

// 每纹素最多保留两条；同深遵循工单来件顺序，之后按米深排序。
export function prepareInserts(list){
  const kept=[];
  list.forEach((raw,order)=>{
    if(kept.length>=2) return;
    const item=normalizeInsert(raw,order);
    if(item) kept.push(item);
  });
  return kept.sort((a,b)=>a.depth-b.depth||a.order-b.order);
}

// 未取整的线性逐通道合成。
// 云壳按实穿段积分，插景是其深度处的一次 over：近段透射只衰减它后方的光；
// 满覆盖（coverage=1）切断其后一切贡献，插景之前的云光保留。
export function composite(segments,inserts){
  const ordered=prepareInserts(inserts);
  const events=[];
  segments.forEach((seg,id)=>events.push({t:seg.a,kind:'start',id},{t:seg.b,kind:'end',id}));
  ordered.forEach(ins=>events.push({t:ins.depth,kind:'insert',ins}));
  const rank={start:0,insert:1,end:2};
  events.sort((p,q)=>p.t-q.t
    || (p.kind===q.kind ? (p.kind==='insert'?p.ins.order-q.ins.order:0) : rank[p.kind]-rank[q.kind]));

  let trans=1, r=0, g=0, b=0, cursor=0, cut=false;
  const active=new Set();
  const addCloud=(a,z)=>{
    if(cut||z<=a) return;
    const mats=[];
    for(const id of active) for(const s of segments[id].shells) mats.push(s);
    if(!mats.length) return;
    let sigma=0; for(const s of mats) sigma+=s.extinction;
    const tau=sigma*(z-a), block=1-Math.exp(-tau);
    for(const s of mats){
      const weight=trans*(s.extinction/sigma)*block;
      r+=weight*s.emission[0]; g+=weight*s.emission[1]; b+=weight*s.emission[2];
    }
    trans*=Math.exp(-tau);
  };

  for(const ev of events){
    if(ev.t<cursor) continue;
    addCloud(cursor,ev.t);
    if(ev.kind==='start') active.add(ev.id);
    else if(ev.kind==='end') active.delete(ev.id);
    else if(!cut){
      const c=ev.ins.coverage;
      r+=trans*c*ev.ins.color[0]; g+=trans*c*ev.ins.color[1]; b+=trans*c*ev.ins.color[2];
      trans*=(1-c);
      if(c===1) cut=true;
    }
    cursor=ev.t;
  }
  const tail=integrate(segments,null);
  return {color:[r,g,b],transmittance:trans,cutted:cut,cloudOnly:tail.light,cloudTrans:tail.transmittance};
}
