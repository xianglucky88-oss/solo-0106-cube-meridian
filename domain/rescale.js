import {linearTable,encode} from './color.js';
import {raster,rgba,set} from './raster.js';
import {bounds,footprint} from './sample-meta.js';
import {coordinate} from './grid.js';
import {turn} from './orient.js';
// 方形面上取样：与 sampling 相同的线性预乘双线性，但两轴都夹取不环绕。
function sampleFace(image,u,v){
  const {x,y,dx,dy}=footprint(u,v,image.width,image.height), out=[0,0,0,0];
  for(let j=0;j<2;j++) for(let i=0;i<2;i++){
    const weight=(i?dx:1-dx)*(j?dy:1-dy);
    const color=rgba(image,bounds(x+i,image.width),bounds(y+j,image.height));
    const alpha=weight*color[3]/255;
    for(let c=0;c<3;c++) out[c]+=linearTable[color[c]]*alpha;
    out[3]+=alpha;
  }
  return out[3] ? [...out.slice(0,3).map(value=>encode(value/out[3])),out[3]*255] : [0,0,0,0];
}
// 按原世界方位旋转或变尺寸：以线性预乘色双线性取格心。
export function rescaleFace(image,orientId,size){
  if(image.width!==image.height) throw new Error('方盒面须为正方形。');
  const out=raster(size,size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const [u,v]=turn(orientId,coordinate(x,size),coordinate(y,size));
    set(out,x,y,sampleFace(image,(u+1)/2,(v+1)/2));
  }
  return out;
}
