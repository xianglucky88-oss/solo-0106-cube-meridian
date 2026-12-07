import {direction,locate} from './projection.js';
import {pixelAt} from './grid.js';
import {SIDES,sidePoint,cornerSlots,edgePositions} from './measure.js';
// 越棱角的邻脚：沿真实方盒方向跨出边界，locate 取邻面最近格。
// 同分按原面序：locate 用严格大于归约，并列时保留 faces 键序（px,nx,py,ny,pz,nz）。
// 返回的足迹全部可查：射线、邻面、邻格。
export function feet(face,size){
  const edges=SIDES.map(side=>edgePositions(size).map((t,index)=>{
    const [u,v]=sidePoint(side,t,1.000001);
    const ray=direction(face,u,v), at=locate(ray);
    return {side,index,ray,face:at.face,cell:[pixelAt(at.u,size),pixelAt(at.v,size)]};
  }));
  const corners=cornerSlots.map(([su,sv],slot)=>{
    const ray=direction(face,su*1.000001,sv*1.000001), at=locate(ray);
    return {slot,ray,face:at.face,cell:[pixelAt(at.u,size),pixelAt(at.v,size)]};
  });
  return {edges,corners};
}
