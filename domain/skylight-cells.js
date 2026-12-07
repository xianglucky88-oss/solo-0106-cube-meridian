import {faces} from './faces.js';
import {locate} from './projection.js';
import {rgba} from './raster.js';
import {linearTable} from './color.js';
import {cellSolidAngle} from './solid-angle.js';
import {sampleCell} from './cell-sampling.js';
import {visible} from './occlusion.js';
import {hash32,rng} from './prng.js';
const faceIds=Object.keys(faces);
export function linearColor(result,face,x,y){
  const pixel=rgba(result.tiles[face],x,y), alpha=pixel[3]/255;
  return [0,1,2].map(c=>linearTable[pixel[c]]*alpha);
}
export function findCell(directionVector,size){
  const located=locate(directionVector);
  return {face:located.face,
    x:Math.max(0,Math.min(size-1,Math.floor((located.u+1)*size/2))),
    y:Math.max(0,Math.min(size-1,Math.floor((located.v+1)*size/2))),size};
}
export function buildCells(result,room,seed,samples=64){
  const size=result.settings.size, side=Math.max(1,Math.round(Math.sqrt(samples))), cells=[];
  for(const face of faceIds){
    for(let y=0;y<size;y++) for(let x=0;x<size;x++){
      const cell={face,x,y,size,omega:cellSolidAngle(face,x,y,size),color:linearColor(result,face,x,y)};
      const random=rng(hash32(seed,cells.length));
      let hits=0;
      for(let j=0;j<side;j++) for(let i=0;i<side;i++){
        const sample=sampleCell((i+random())/side,(j+random())/side,face,cell);
        if(visible(room,sample.direction)) hits++;
      }
      cell.coverage=hits/(side*side);
      cell.mean=(cell.color[0]+cell.color[1]+cell.color[2])/3;
      cells.push(cell);
    }
  }
  return cells;
}
