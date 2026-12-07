import {routeFootprint} from './route.js';

function unionSize(left, right){
  const merged=new Set(left);
  for(const id of right) merged.add(id);
  return merged.size;
}

function better(candidate, best){
  if(!best) return true;
  if(candidate.weight!==best.weight) return candidate.weight>best.weight;
  if(candidate.cost!==best.cost) return candidate.cost<best.cost;
  const a=candidate.blocks, b=best.blocks;
  const length=Math.min(a.length, b.length);
  for(let i=0;i<length;i++) if(a[i]!==b[i]) return a[i]<b[i];
  return a.length<b.length;
}

export function plan(groups, side, cell, budget, costPerBlock=1){
  if(!Number.isInteger(budget)||budget<0) throw new Error('预算必须是非负整数。');
  if(!Number.isFinite(costPerBlock)||costPerBlock<=0) throw new Error('每块费用必须为正数。');
  const footprints=routeFootprint(groups, side, cell);
  const ordered=[...groups].sort((a,b)=>a.order-b.order);
  const cache=new Map();
  let best=null;

  function upperWeight(index){
    let sum=0;
    for(let i=index;i<ordered.length;i++) sum+=ordered[i].weight;
    return sum;
  }

  function dfs(index, chosen, blocks, weight, cost){
    if(cost>budget) return;
    if(weight+(upperWeight(index)) < (best?best.weight:0)) return;
    if(index===ordered.length){
      const candidate={
        groups:[...chosen].sort((a,b)=>a-b),
        blocks:[...blocks].sort((a,b)=>a-b),
        weight, cost,
      };
      if(better(candidate, best)) best=candidate;
      return;
    }
    const key=`${index}|${[...blocks].sort((a,b)=>a-b).join(',')}`;
    const memo=cache.get(key);
    if(memo && memo.weight>=weight) return;
    cache.set(key, {weight});

    const group=ordered[index];
    const footprint=footprints.get(group.id);
    const added=footprint.filter(id=>!blocks.has(id));
    const nextCost=cost+added.length*costPerBlock;
    if(nextCost<=budget){
      const nextBlocks=new Set(blocks);
      for(const id of footprint) nextBlocks.add(id);
      dfs(index+1, [...chosen, group.id], nextBlocks, weight+group.weight, nextCost);
    }
    dfs(index+1, chosen, blocks, weight, cost);
  }

  dfs(0, [], new Set(), 0, 0);
  if(!best) throw new Error('预算规划失败。');
  const fineGroups=new Set(best.groups);
  return {
    fineGroups:best.groups,
    coarseGroups:ordered.filter(group=>!fineGroups.has(group.id)).map(group=>group.id),
    blocks:best.blocks,
    weight:best.weight,
    cost:best.cost,
    footprints:Object.fromEntries(footprints),
  };
}

export function footprintCost(footprint, costPerBlock=1){return footprint.length*costPerBlock;}
export {unionSize};
