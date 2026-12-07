import {hit} from './polygon.js';
const EPS=1e-9;
export function scene(probe,openings,baffles){
  if(!Array.isArray(probe)||probe.length!==3||probe.some(n=>!Number.isFinite(n))) throw new Error('探针须是三维有限点。');
  if(!Array.isArray(openings)||!openings.length) throw new Error('至少需要一个三维凸平面开口。');
  for(const item of openings) if(!item.opening) throw new Error('开口须由 opening 构造。');
  for(const item of baffles??[]) if(item.opening) throw new Error('挡片须由 baffle 构造。');
  return {probe:[...probe],openings,baffles:baffles??[]};
}
export function cast(room,direction){
  let first=null;
  for(const poly of room.openings){
    const found=hit(poly,room.probe,direction,false);
    if(found&&(!first||found.t<first.t)) first={...found,kind:'opening'};
  }
  for(const poly of room.baffles){
    const found=hit(poly,room.probe,direction,true);
    if(found&&(!first||found.t<first.t-EPS)) first={...found,kind:'baffle'};
  }
  return first;
}
export function visible(room,direction){
  const found=cast(room,direction);
  return !!found&&found.kind==='opening';
}
