import {save, saveJson} from './save.js';
import {route} from '../domain/route.js';
import {bakeTiers} from '../domain/bake.js';
import {plan} from '../domain/planner.js';
import {createPack, openPack} from '../domain/pack.js';
import {playRoute} from '../domain/player.js';

export function demoRoute(){
  const vectors=[
    [1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1],
    [1,1,0],[1,-1,0],[-1,1,1],[0,1,1],[1,0,1],[-0.3,0.2,0.9],
  ];
  return route(vectors.map((vector, index)=>({id:index, weight:(index%4)+1, rays:[{vector}]})));
}

export function exportPack(source, settings, groups, budget){
  const baked=bakeTiers(source, settings);
  const planned=plan(groups, settings.fineSize, settings.cell, budget, settings.costPerBlock??1);
  const pack=createPack(baked, planned, {budget, costPerBlock:settings.costPerBlock??1});
  saveJson(pack, `方盒细档包-${settings.fineSize}.json`);
  return {baked, planned, pack};
}

export async function importPack(file){
  if(!file) throw new Error('请选择细档包 JSON。');
  const pack=JSON.parse(await file.text());
  const opened=openPack(pack);
  if(!opened.ok) throw new Error(opened.issues.join('；'));
  return {pack, opened};
}

export function playback(groups, opened){
  const {fineSize, cell}=opened.header;
  return playRoute(groups, opened, fineSize, cell);
}
