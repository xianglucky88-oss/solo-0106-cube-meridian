import {rgba} from './raster.js';
import {pixelAt} from './grid.js';
// 棱序：左、右、上、下；角点另列：左上、右上、左下、右下。
export const SIDES=Object.freeze([0,1,2,3]);
export const SIDE_LABELS=Object.freeze(['左','右','上','下']);
export const cornerSlots=Object.freeze([[-1,-1],[1,-1],[-1,1],[1,1]]);
// 统一位置：每条棱 count 个等距测色位置（非角点）。
export function edgePositions(count){
  return Array.from({length:count},(_,i)=>2*(i+0.5)/count-1);
}
// 棱上边界点；out>1 时越棱取邻脚。
export function sidePoint(side,t,out=1){
  switch(side){
    case 0:return [-out,t];
    case 1:return [out,t];
    case 2:return [t,-out];
    default:return [t,out];
  }
}
// 外沿整数 RGBA 测色：按原图顺序读最外圈像素，角点另列。
export function measure(image,count){
  if(image.width!==image.height) throw new Error('方盒面须为正方形。');
  const size=image.width;
  const sides=SIDES.map(side=>edgePositions(count).map(t=>{
    const [u,v]=sidePoint(side,t);
    return Array.from(rgba(image,pixelAt(u,size),pixelAt(v,size)));
  }));
  const corners=cornerSlots.map(([su,sv])=>Array.from(rgba(image,pixelAt(su,size),pixelAt(sv,size))));
  return {sides,corners};
}
export function makeOrder(images,{count,quota,tolerance,signatures=[]}){
  if(!Array.isArray(images)||images.length!==6) throw new Error('工单须含六图。');
  const size=images[0].width;
  for(const image of images) if(image.width!==size||image.height!==size) throw new Error('六图须为同尺寸正方形。');
  return {version:'cube-meridian-restore-order/1',size,count,quota,tolerance,signatures,images:images.map(image=>measure(image,count))};
}
function checkColor(value){
  if(value===null) return;
  if(!Array.isArray(value)||value.length!==4||!value.every(c=>Number.isInteger(c)&&c>=0&&c<=255))
    throw new Error('测色须为整数 RGBA 或缺测 null。');
}
// 工单校验：统一位置尺寸、六图、整数 RGBA、可缺测。
export function checkOrder(order){
  if(!order||!Number.isInteger(order.size)||order.size<1) throw new Error('工单尺寸须为正整数。');
  if(!Number.isInteger(order.count)||order.count<1) throw new Error('测色位置数须为正整数。');
  if(!Number.isInteger(order.quota)||order.quota<0) throw new Error('工单对数须为非负整数。');
  if(!Number.isInteger(order.tolerance)||order.tolerance<0||order.tolerance>255) throw new Error('容差须为 0–255 的整数。');
  if(!Array.isArray(order.images)||order.images.length!==6) throw new Error('工单须含六图的测色。');
  for(const image of order.images){
    if(!image||!Array.isArray(image.sides)||image.sides.length!==4) throw new Error('每图须含四棱测色。');
    for(const side of image.sides){
      if(!Array.isArray(side)||side.length!==order.count) throw new Error('各棱测色数须与工单一致。');
      side.forEach(checkColor);
    }
    if(!Array.isArray(image.corners)||image.corners.length!==4) throw new Error('每图须含四角测色。');
    image.corners.forEach(checkColor);
  }
  // 定向签样：约束世界射线、素材与测色位置；棱位或角位二选一。
  if(order.signatures!==undefined&&!Array.isArray(order.signatures)) throw new Error('签样须为数组。');
  for(const sig of order.signatures??[]){
    if(!sig||!Number.isInteger(sig.image)||sig.image<0||sig.image>5) throw new Error('签样素材须为图号 0–5。');
    const onEdge=sig.side!==undefined, onCorner=sig.corner!==undefined;
    if(onEdge===onCorner) throw new Error('签样须指定棱位或角位之一。');
    if(onEdge&&(!Number.isInteger(sig.side)||sig.side<0||sig.side>3||!Number.isInteger(sig.index)||sig.index<0||sig.index>=order.count))
      throw new Error('签样棱位越界。');
    if(onCorner&&(!Number.isInteger(sig.corner)||sig.corner<0||sig.corner>3)) throw new Error('签样角位越界。');
    if(!Array.isArray(sig.ray)||sig.ray.length!==3||!sig.ray.every(Number.isFinite)||Math.hypot(...sig.ray)===0)
      throw new Error('签样射线须为非零三维向量。');
  }
}
