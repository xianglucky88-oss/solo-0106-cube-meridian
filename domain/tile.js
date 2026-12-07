import {faces} from './faces.js';
import {raster} from './raster.js';

export const FACE_ORDER=Object.freeze(Object.keys(faces));

export function blockCount(side, cell){
  const per=Math.floor(side/cell);
  if(per*cell!==side) throw new Error(`细档边长 ${side} 无法被方格边长 ${cell} 无损整除。`);
  return FACE_ORDER.length*per*per;
}

export function blocksPerFace(side, cell){return Math.floor(side/cell);}

export function blockId(face, gx, gy, side, cell){
  const per=blocksPerFace(side, cell);
  const faceIndex=FACE_ORDER.indexOf(face);
  if(faceIndex<0) throw new Error(`未知方盒面：${face}`);
  if(gx<0||gy<0||gx>=per||gy>=per) throw new Error('方格坐标超出面内正方格。');
  return faceIndex*per*per+gy*per+gx;
}

export function parseBlock(id, side, cell){
  const per=blocksPerFace(side, cell), perFace=per*per;
  if(!Number.isInteger(id)||id<0||id>=blockCount(side, cell)) throw new Error(`块号越界：${id}`);
  const faceIndex=Math.floor(id/perFace);
  const local=id-faceIndex*perFace;
  return {face:FACE_ORDER[faceIndex], gx:local%per, gy:Math.floor(local/per)};
}

export function blockList(side, cell){
  const total=blockCount(side, cell), out=[];
  for(let id=0;id<total;id++) out.push(id);
  return out;
}

export function extractBlock(image, gx, gy, cell){
  const tile=raster(cell, cell);
  for(let y=0;y<cell;y++) for(let x=0;x<cell;x++){
    tile.data.set(image.data.subarray(((gy*cell+y)*image.width+(gx*cell+x))*4,((gy*cell+y)*image.width+(gx*cell+x))*4+4),((y*cell+x)*4));
  }
  return tile;
}

export function pasteBlock(target, tile, gx, gy, cell){
  for(let y=0;y<cell;y++) for(let x=0;x<cell;x++){
    target.data.set(tile.data.subarray((y*cell+x)*4,(y*cell+x)*4+4),(((gy*cell+y)*target.width+(gx*cell+x))*4));
  }
}

export function assembleFine(side, cell, blocks){
  const per=blocksPerFace(side, cell);
  const images=Object.fromEntries(FACE_ORDER.map(face=>[face,raster(side, side)]));
  for(const [id, tile] of blocks){
    const {face, gx, gy}=parseBlock(id, side, cell);
    if(tile.width!==cell||tile.height!==cell) throw new Error(`块 ${id} 尺寸不是 ${cell} × ${cell}。`);
    pasteBlock(images[face], tile, gx, gy, cell);
  }
  return images;
}
