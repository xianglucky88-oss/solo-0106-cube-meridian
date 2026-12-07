import {dot,normalize} from './vectors.js';
import {faces} from './faces.js';
import {validateDepth} from './cloud-validation.js';

export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
export const scale=(a,k)=>[a[0]*k,a[1]*k,a[2]*k];

// 射线（眼点 eye、单位方向 dir）与球面的向前参数区间；相切或不相交返回 null。
export function sphereSpan(eye,dir,center,radius){
  const f=sub(eye,center), b=dot(f,dir), c=dot(f,f)-radius*radius, disc=b*b-c;
  if(!(disc>0)) return null;
  const root=Math.sqrt(disc), a=-b-root, z=-b+root;
  if(z<=0) return null;
  return [Math.max(0,a),z];
}

// 壳 = 内半径空腔 + 外半径球。眼点在空腔内时料段从内球出口开始；
// 眼点在内球实体里（inner=0 等情形）则从眼点起算。
export function shellSpan(eye,dir,shell){
  const outer=sphereSpan(eye,dir,shell.center,shell.outer);
  if(!outer) return null;
  const inner=sphereSpan(eye,dir,shell.center,shell.inner);
  if(!inner) return outer;                  // 视线不碰内球：整段都在料里
  const [ia,iz]=inner;
  if(ia<=0 && iz>0) return [iz,outer[1]];  // 眼点在空腔内：穿过空腔后才见料
  return [outer[0],ia];                    // 常规：外壳入口到内壳入口
}

const EPS=1e-10;

// 沿视线收集所有实穿云料的分段；重叠壳在同一分段同时发光、同时消光。
// 相切与空腔长度为零，不出现在结果里。
export function cloudSegments(eye,dir,shells){
  const events=[];
  shells.forEach((shell,id)=>{
    const span=shellSpan(eye,dir,shell);
    if(span && span[1]-span[0]>EPS) events.push({t:span[0],id,on:true},{t:span[1],id,on:false});
  });
  events.sort((a,b)=>a.t-b.t || (a.on===b.on?0:a.on?-1:1));
  const active=new Set(), out=[];
  let start=0, open=false;
  for(const ev of events){
    if(open && ev.t-start>EPS) out.push({a:start,b:ev.t,shells:[...active].map(id=>shells[id])});
    if(ev.on) active.add(ev.id); else active.delete(ev.id);
    start=ev.t; open=active.size>0;
  }
  return out;
}

// 一条视线在参数深度 t 处的累积云光（线性 RGB）与透射率。
// 只累积实穿料段；t 之后（含越过最后一段）的查询保持同一结果。
export function integrate(segments,t){
  if(t!==null) validateDepth(t);
  let trans=1, r=0, g=0, b=0;
  for(const seg of segments){
    if(t!==null && t<=seg.a) break;                 // 查询点之前的段才进入
    const end=t!==null && t<seg.b ? t : seg.b;      // 段内截断；越过最后一段后取整段
    const len=end-seg.a;
    if(len<=0) continue;
    let sigma=0;
    for(const s of seg.shells) sigma+=s.extinction;
    const tau=sigma*len, block=1-Math.exp(-tau);
    for(const s of seg.shells){
      const share=s.extinction/sigma, weight=trans*share*block;
      r+=weight*s.emission[0]; g+=weight*s.emission[1]; b+=weight*s.emission[2];
    }
    trans*=Math.exp(-tau);
  }
  return {light:[r,g,b],transmittance:trans};
}

export function rayDirection(face,u,v){
  const basis=faces[face];
  return normalize(basis.axis.map((x,i)=>x+basis.right[i]*u+basis.down[i]*v));
}
