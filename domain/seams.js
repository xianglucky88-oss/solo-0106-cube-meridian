import {pixelAt} from './grid.js';
import {direction,locate} from './projection.js';
import {rgba} from './raster.js';
const edges=[[t=>[-1,t],t=>[-1.0000001,t]],[t=>[1,t],t=>[1.0000001,t]],[t=>[t,-1],t=>[t,-1.0000001]],[t=>[t,1],t=>[t,1.0000001]]];
export function seamEvidence(images,face,size){
  return edges.map(([on,out])=>{
    const neighbor=locate(direction(face,...out(0))).face;
    let max=0;
    for(let i=0;i<size;i++){
      const t=2*(i+0.5)/size-1;
      const [u,v]=on(t), around=locate(direction(face,...out(t)));
      const a=rgba(images[face],pixelAt(u,size),pixelAt(v,size));
      if(around.face!==neighbor) continue;
      const b=rgba(images[neighbor],pixelAt(around.u,size),pixelAt(around.v,size));
      for(let c=0;c<4;c++) max=Math.max(max,Math.abs(a[c]-b[c]));
    }
    return {neighbor,max};
  });
}
