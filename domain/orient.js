import {raster,rgba,set} from './raster.js';
import {coordinate,pixelAt} from './grid.js';
// 八种定向：四种直角转向 × 是否镜像。map 把规范面坐标 (u,v) 映到原图坐标。
export const orients=Object.freeze([
  {id:0,label:'0°',map:([u,v])=>[u,v]},
  {id:1,label:'90°',map:([u,v])=>[-v,u]},
  {id:2,label:'180°',map:([u,v])=>[-u,-v]},
  {id:3,label:'270°',map:([u,v])=>[v,-u]},
  {id:4,label:'镜像',map:([u,v])=>[-u,v]},
  {id:5,label:'镜像 90°',map:([u,v])=>[v,u]},
  {id:6,label:'镜像 180°',map:([u,v])=>[u,-v]},
  {id:7,label:'镜像 270°',map:([u,v])=>[-v,-u]},
]);
export function turn(id,u,v){return orients[id].map([u,v]);}
const probe=[2,5];
const keyOf=fn=>{const [x,y]=fn(probe);return `${x},${y}`;};
const byKey=new Map(orients.map(o=>[keyOf(o.map),o.id]));
const composeTable=orients.map(a=>orients.map(b=>byKey.get(keyOf(p=>a.map(b.map(p))))));
const invertTable=composeTable.map(row=>row.findIndex(c=>c===0));
export function compose(a,b){return composeTable[a][b];}
export function invert(id){return invertTable[id];}
// 逐码无损重排：直角转向与镜像都是像素置换，透明格 RGB 原样保留。
export function orientRaster(image,id){
  if(image.width!==image.height) throw new Error('方盒面须为正方形。');
  const size=image.width, out=raster(size,size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const [u,v]=turn(id,coordinate(x,size),coordinate(y,size));
    set(out,x,y,rgba(image,pixelAt(u,size),pixelAt(v,size)));
  }
  return out;
}
