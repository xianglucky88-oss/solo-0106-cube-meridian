import {faces} from './faces.js';
import {dot,normalize} from './vectors.js';
const EPS=1e-12;
export function corner(face,u,v){
  const basis=faces[face];
  return normalize(basis.axis.map((x,i)=>x+basis.right[i]*u+basis.down[i]*v));
}
function triangle(a,b,c){
  const ab=Math.acos(Math.max(-1,Math.min(1,dot(a,b)))),bc=Math.acos(Math.max(-1,Math.min(1,dot(b,c)))),ca=Math.acos(Math.max(-1,Math.min(1,dot(c,a))));
  const s=(ab+bc+ca)/2;
  const value=4*Math.atan(Math.sqrt(Math.max(0,Math.tan(s/2)*Math.tan((s-ab)/2)*Math.tan((s-bc)/2)*Math.tan((s-ca)/2))));
  return Number.isFinite(value)?value:0;
}
export function solidAngle(points){
  let total=0;
  for(let i=1;i<points.length-1;i++) total+=triangle(points[0],points[i],points[i+1]);
  return total;
}
export function cellSolidAngle(face,indexX,indexY,size){
  const u0=2*indexX/size-1,u1=2*(indexX+1)/size-1,v0=2*indexY/size-1,v1=2*(indexY+1)/size-1;
  const points=[[u0,v0],[u1,v0],[u1,v1],[u0,v1]].map(([u,v])=>corner(face,u,v));
  return solidAngle(points);
}
export function bounds(cell){
  return {u0:2*cell.x/cell.size-1,u1:2*(cell.x+1)/cell.size-1,v0:2*cell.y/cell.size-1,v1:2*(cell.y+1)/cell.size-1};
}
export function invertMonotone(target,value,low,high){
  let a=low,b=high;
  for(let i=0;i<48;i++){
    const mid=(a+b)/2;
    if(target(mid)<value) a=mid; else b=mid;
  }
  return (a+b)/2;
}
const edgeValue=(u,v)=>Math.asin(Math.max(-1,Math.min(1,u*v/(Math.sqrt(1+u*u)*Math.sqrt(1+v*v)))));
export function cellWeight(face,cell){
  const {u0,u1,v0,v1}=bounds(cell);
  return edgeValue(u1,v1)-edgeValue(u0,v1)-edgeValue(u1,v0)+edgeValue(u0,v0);
}
