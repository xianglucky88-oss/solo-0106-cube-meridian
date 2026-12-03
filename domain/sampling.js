import {rgba} from './raster.js';
import {wrap} from './angles.js';
import {bounds,footprint} from './sample-meta.js';
import {linearTable,encode} from './color.js';
export function sampling(image,u,v){
  const {x,y,dx,dy}=footprint(u,v,image.width,image.height), out=[0,0,0,0];
  for(let j=0;j<2;j++) for(let i=0;i<2;i++){
    const weight=(i?dx:1-dx)*(j?dy:1-dy);
    const color=rgba(image,wrap(x+i,image.width),bounds(y+j,image.height));
    const alpha=weight*color[3]/255;
    for(let c=0;c<3;c++) out[c]+=linearTable[color[c]]*alpha;
    out[3]+=alpha;
  }
  return out[3] ? [...out.slice(0,3).map(value=>encode(value/out[3])),out[3]*255] : [0,0,0,0];
}
