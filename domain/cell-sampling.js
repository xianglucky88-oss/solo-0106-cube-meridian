import {direction} from './projection.js';
import {bounds,invertMonotone,cellSolidAngle} from './solid-angle.js';
const H=(u,v)=>Math.atan(v/Math.sqrt(1+u*u));
export function sampleCell(randomU,randomV,face,cell){
  const {u0,u1,v0,v1}=bounds(cell);
  const margin=u=>H(u,v1)-H(u,v0);
  const span=margin(u1)-margin(u0);
  const u=invertMonotone(margin,margin(u0)+randomU*span,u0,u1);
  const band=H(u,v1)-H(u,v0);
  const v=invertMonotone(value=>H(u,value),H(u,v0)+randomV*band,v0,v1);
  const omega=cellSolidAngle(face,cell.x,cell.y,cell.size);
  return {u,v,omega,direction:direction(face,u,v),density:Math.pow(1+u*u+v*v,1.5)/omega};
}
