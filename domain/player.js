import {sampleCube} from './cube-sample.js';
import {footprintOf} from './route.js';

export function activeTiers(groups, opened, side, cell){
  const good=opened.goodBlocks;
  const map=new Map();
  for(const group of groups){
    const wanted=footprintOf(group, side, cell);
    const complete=wanted.every(id=>good.has(id));
    map.set(group.id, complete?'fine':'coarse');
  }
  return map;
}

export function playRoute(groups, opened, side, cell){
  const tiers=activeTiers(groups, opened, side, cell);
  const frames=[];
  for(const group of groups){
    const tier=tiers.get(group.id);
    const images=tier==='fine'?opened.fine:opened.coarse;
    for(const ray of group.rays){
      const hit=sampleCube(images, ray.vector);
      frames.push({group:group.id, ray:ray.id, order:ray.order, tier, face:hit.face, u:hit.u, v:hit.v, color:hit.color});
    }
  }
  return {tiers:Object.fromEntries(tiers), frames};
}

export function replayWithFaults(groups, opened, missingBlocks, side, cell){
  const good=new Set([...opened.goodBlocks].filter(id=>!missingBlocks.has(id)));
  const damaged={...opened, goodBlocks:good};
  return playRoute(groups, damaged, side, cell);
}
