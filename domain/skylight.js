import {buildCells,findCell,linearColor} from './skylight-cells.js';
import {sampleCell} from './cell-sampling.js';
import {cast,visible as rayVisible,scene} from './occlusion.js';
import {hash32,rng} from './prng.js';
import {dot} from './vectors.js';
const EPS=1e-12;
const at=(cells,cell)=>cells.find(item=>item.face===cell.face&&item.x===cell.x&&item.y===cell.y);
export function skylight(result,room,{seed=1,rays=256,samples=64}={}){
  if(!Number.isInteger(rays)||rays<0) throw new Error('光线条数须为非负整数。');
  const geometry=scene(room.probe,room.openings,room.baffles);
  const cells=buildCells(result,geometry,seed,samples);
  const masses=cells.map(cell=>cell.coverage*cell.mean*cell.omega);
  const total=masses.reduce((a,b)=>a+b,0);
  let cumulative=[];
  for(const mass of masses) cumulative.push((cumulative[cumulative.length-1]??0)+mass);
  cumulative=cumulative.map(value=>value/(cumulative[cumulative.length-1]||1));
  const pick=random=>{
    const value=random();
    let lo=0,hi=cumulative.length-1;
    while(lo<hi){const mid=(lo+hi)>>1; if(cumulative[mid]<value) lo=mid+1; else hi=mid;}
    return lo;
  };
  const color=directionVector=>{
    if(!rayVisible(geometry,directionVector)) return [0,0,0];
    const cell=at(cells,findCell(directionVector,result.settings.size));
    return cell.color.map(value=>value*cell.coverage);
  };
  const density=directionVector=>{
    if(!total||!rayVisible(geometry,directionVector)) return 0;
    const cell=at(cells,findCell(directionVector,result.settings.size));
    return cell.coverage*cell.mean/total;
  };
  const random=rng(hash32(seed,0x51d));
  const draw=()=>{
    const cell=cells[pick(random)];
    const sample=sampleCell(random(),random(),cell.face,cell);
    return {face:cell.face,x:cell.x,y:cell.y,u:sample.u,v:sample.v,
      direction:sample.direction,color:color(sample.direction),density:density(sample.direction),
      visible:rayVisible(geometry,sample.direction)};
  };
  const records=Array.from({length:rays},()=>total?draw():null).filter(Boolean);
  const visibleSolid=cells.reduce((sum,cell)=>sum+cell.coverage*cell.omega,0);
  return Object.freeze({seed,settings:result.settings,total,visibleSolid,cells,masses,records,geometry,
    visible:directionVector=>rayVisible(geometry,directionVector),
    cast:directionVector=>cast(geometry,directionVector),color,density,
    replay(directions){return directions.map(directionVector=>({direction:directionVector,
      visible:rayVisible(geometry,directionVector),color:color(directionVector),density:density(directionVector)}));}});
}
export function cellColor(result,face,x,y){return linearColor(result,face,x,y);}
export function incident(record){return record.color;}
export function weight(record){return record.density>EPS?1/record.density:0;}
export function cosine(record,normal){return Math.max(0,dot(normal,record.direction));}
