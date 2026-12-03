import {ray} from './camera.js';
import {coordinate} from './grid.js';
import {rgba} from './raster.js';
export function probe(result,{face,x,y}){
  const length=result.settings.size;
  return {...ray(face,coordinate(x,length),coordinate(y,length),result.rotate),face,x,y,color:Array.from(rgba(result.tiles[face],x,y))};
}
