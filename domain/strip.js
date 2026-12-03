import {faces} from './faces.js';
import {raster} from './raster.js';
import {cellOrigin} from './layout.js';
export function cross(images,size){
  const result=raster(4*size,3*size);
  for(const face of Object.keys(faces)){
    const [col,row]=cellOrigin(face,size), tile=images[face];
    for(let y=0;y<size;y++) result.data.set(tile.data.subarray(y*size*4,(y+1)*size*4),((row+y)*result.width+col)*4);
  }
  return result;
}
