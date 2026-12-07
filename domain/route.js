import {normalize} from './vectors.js';
import {rayBlocks} from './cube-sample.js';

export function route(groups){
  if(!Array.isArray(groups)||!groups.length) throw new Error('路线至少需要一个组。');
  const seen=new Set();
  const normalized=groups.map((group, index)=>{
    const id=group.id ?? index;
    if(seen.has(id)) throw new Error(`组号重复：${id}`);
    seen.add(id);
    const weight=Number(group.weight ?? 1);
    if(!Number.isFinite(weight)||weight<0) throw new Error(`组 ${id} 权重无效。`);
    if(!Array.isArray(group.rays)||!group.rays.length) throw new Error(`组 ${id} 缺少预录射线。`);
    const rays=group.rays.map((ray, rayIndex)=>{
      const vector=normalize([...ray.vector]);
      return {id:ray.id ?? rayIndex, vector, order:rayIndex};
    });
    return {id, weight, rays, order:index};
  });
  return Object.freeze(normalized);
}

export function footprintOf(group, side, cell){
  const ids=new Set();
  for(const ray of group.rays) for(const id of rayBlocks(ray.vector, side, cell)) ids.add(id);
  return [...ids].sort((a,b)=>a-b);
}

export function routeFootprint(groups, side, cell){
  const map=new Map();
  for(const group of groups){
    map.set(group.id, footprintOf(group, side, cell));
  }
  return map;
}
