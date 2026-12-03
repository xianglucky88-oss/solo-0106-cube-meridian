import {raster,set} from './raster.js';
import {coordinate} from './grid.js';
import {ray} from './camera.js';
import {sampling} from './sampling.js';
export function renderFace(source,face,size,orient){
  const image=raster(size,size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const {u,v}=ray(face,coordinate(x,size),coordinate(y,size),orient).source;
    set(image,x,y,sampling(source,u,v));
  }
  return image;
}
