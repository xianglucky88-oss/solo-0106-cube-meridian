import {cross,dot,normalize,sub} from './vectors.js';
const EPS=1e-10;
function newell(points){
  const n=[0,0,0];
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length];
    n[0]+=(a[1]-b[1])*(a[2]+b[2]);
    n[1]+=(a[2]-b[2])*(a[0]+b[0]);
    n[2]+=(a[0]-b[0])*(a[1]+b[1]);
  }
  return n;
}
export function polygon(points,normalHint){
  if(!Array.isArray(points)||points.length<3) throw new Error('开口或挡片至少需要三个共面顶点。');
  const raw=newell(points);
  if(Math.hypot(...raw)<EPS) throw new Error('顶点共线，无法构成平面多边形。');
  const normal=normalize(raw);
  const anchor=points[0], edge=normalize(sub(points[1],anchor)), side=normalize(cross(normal,edge));
  let scale=0;
  for(const p of points) scale=Math.max(scale,Math.hypot(...sub(p,anchor)));
  const tol=EPS*Math.max(1,scale);
  for(let i=1;i<points.length;i++){
    const v=sub(points[i],anchor);
    if(Math.abs(dot(v,normal))>tol) throw new Error('顶点不共面，只接受平面多边形。');
  }
  const signs=[];
  for(let i=0;i<points.length;i++){
    const a=sub(points[(i+1)%points.length],points[i]), b=sub(points[(i+2)%points.length],points[(i+1)%points.length]);
    signs.push(dot(normal,cross(a,b)));
  }
  if(signs.some(v=>v<-tol)&&signs.some(v=>v>tol)) throw new Error('顶点须按凸序排列，凹多边形不接受。');
  let hint=normal;
  if(normalHint){
    hint=normalize(normalHint);
    if(Math.hypot(...hint)<1e-12) throw new Error('法线提示为零向量。');
  }
  return Object.freeze({points:points.map(p=>[...p]),normal,edge,side,plane:dot(normal,anchor),hint,opening:false,scale,tol});
}
export function opening(points){return {...polygon(points),opening:true};}
export function baffle(points,normalHint){return polygon(points,normalHint);}
function inside(poly,point,strict){
  for(let i=0;i<poly.points.length;i++){
    const a=poly.points[i],b=poly.points[(i+1)%poly.points.length];
    const value=dot(poly.normal,cross(sub(b,a),sub(point,a)));
    if(strict?value<=poly.tol:value<0) return false;
  }
  return true;
}
function planarHit(poly,probe,direction){
  const q=sub(probe,poly.points[0]);
  const dx=dot(direction,poly.edge), dy=dot(direction,poly.side);
  const qx=dot(q,poly.edge), qy=dot(q,poly.side);
  if(Math.hypot(dx,dy)<EPS) return null;
  let best=null;
  const area=poly.scale*poly.scale, tol=poly.tol*poly.scale;
  for(let i=0;i<poly.points.length;i++){
    const a=poly.points[i],b=poly.points[(i+1)%poly.points.length];
    const ax=dot(sub(a,poly.points[0]),poly.edge), ay=dot(sub(a,poly.points[0]),poly.side);
    const ex=dot(sub(b,a),poly.edge), ey=dot(sub(b,a),poly.side);
    const denom=ex*dy-ey*dx;
    if(Math.abs(denom)<=EPS*area) continue;
    const t=(ex*(ay-qy)-ey*(ax-qx))/denom;
    if(t<=EPS) continue;
    const w=(dx*(ay-qy)-dy*(ax-qx))/denom;
    if(w>=-EPS&&w<=1+EPS&&(best===null||t<best)) best=t;
  }
  return best===null?null:{t:best};
}
export function hit(poly,probe,direction,grazing){
  const facing=dot(poly.normal,direction);
  if(Math.abs(facing)>EPS){
    const t=(poly.plane-dot(poly.normal,probe))/facing;
    if(t<=EPS) return null;
    const point=probe.map((x,i)=>x+t*direction[i]);
    if(!inside(poly,point,!grazing)) return null;
    if(!grazing&&Math.abs(facing)<1e-7) return null;
    return {t,point,poly};
  }
  if(!grazing) return null;
  const result=planarHit(poly,probe,direction);
  return result?{t:result.t,point:probe.map((x,i)=>x+result.t*direction[i]),poly}:null;
}
