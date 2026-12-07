import {direction, locate} from './projection.js';
import {rgba} from './raster.js';
import {linearTable, encode} from './color.js';
import {FACE_ORDER} from './tile.js';

const EPS=1e-9;

function taps(face, u, v, size){
  const fx=u*size-0.5, fy=v*size-0.5;
  const x0=Math.floor(fx+EPS), y0=Math.floor(fy+EPS);
  const dx=fx-x0, dy=fy-y0;
  const out=[];
  for(let j=0;j<2;j++) for(let i=0;i<2;i++){
    const weight=(i?dx:1-dx)*(j?dy:1-dy);
    if(weight===0) continue;
    const tapU=((x0+i)+0.5)/size*2-1;
    const tapV=((y0+j)+0.5)/size*2-1;
    if(tapU>=-1-EPS && tapU<=1+EPS && tapV>=-1-EPS && tapV<=1+EPS){
      out.push({face, u:Math.max(-1,Math.min(1,tapU)), v:Math.max(-1,Math.min(1,tapV)), weight, crossed:false});
    }else{
      const hit=locate(direction(face, tapU, tapV));
      out.push({face:hit.face, u:hit.u, v:hit.v, weight, crossed:true});
    }
  }
  return out;
}

function bilinear(images, face, u, v){
  const size=images[face].width;
  let ar=0, ag=0, ab=0, aa=0;
  for(const tap of taps(face, u, v, size)){
    const target=images[tap.face], ts=target.width;
    const px=Math.max(0, Math.min(ts-1, Math.floor((tap.u+1)*ts/2)));
    const py=Math.max(0, Math.min(ts-1, Math.floor((tap.v+1)*ts/2)));
    const color=rgba(target, px, py);
    const alpha=tap.weight*color[3]/255;
    ar+=linearTable[color[0]]*alpha;
    ag+=linearTable[color[1]]*alpha;
    ab+=linearTable[color[2]]*alpha;
    aa+=alpha;
  }
  return aa?[encode(ar/aa), encode(ag/aa), encode(ab/aa), aa*255]:[0,0,0,0];
}

export function sampleCube(images, vector){
  const hit=locate(vector);
  return {face:hit.face, u:hit.u, v:hit.v, color:bilinear(images, hit.face, hit.u, hit.v)};
}

export function rayBlocks(vector, side, cell){
  const per=Math.floor(side/cell);
  const hit=locate(vector);
  const ids=new Set();
  for(const tap of taps(hit.face, hit.u, hit.v, side)){
    const gx=Math.max(0, Math.min(per-1, Math.floor((tap.u+1)*per/2+EPS)));
    const gy=Math.max(0, Math.min(per-1, Math.floor((tap.v+1)*per/2+EPS)));
    const faceIndex=FACE_ORDER.indexOf(tap.face);
    ids.add(faceIndex*per*per+gy*per+gx);
  }
  return [...ids].sort((a,b)=>a-b);
}
