import {raster,set} from './raster.js';
import {band} from './bands.js';
export function demo(){
  const image=raster(512,256);
  for(let y=0;y<256;y++) for(let x=0;x<512;x++) set(image,x,y,band((x+0.5)/512,(y+0.5)/256));
  return image;
}
