import {validateScene,validateEye,validateDepth} from './cloud-validation.js';
import {cloudSegments,integrate,rayDirection} from './cloud-ray.js';
import {coordinate} from './grid.js';
import {faces} from './faces.js';
import {raster,set} from './raster.js';
import {encode} from './color.js';

export const shell=(center,inner,outer,extinction,emission)=>({center,inner,outer,extinction,emission});

// 云壳保持世界坐标：任意眼点、任意世界方向都可沿原场景查云光。
export function traceScene(scene,eye,dir,t=null){
  validateScene(scene); validateEye(eye);
  if(t!==null) validateDepth(t);
  const segments=cloudSegments(eye,dir,scene.shells);
  return {...integrate(segments,t),segments};
}

// 六面公共射线：同一 (face,u,v) 在底图姿态变化前后方向一致，十字图与六面共用结果。
export function traceTexel(scene,eye,face,u,v,t=null){
  return traceScene(scene,eye,rayDirection(face,u,v),t);
}

const clamp01=v=>Math.min(1,Math.max(0,v));
function toByte(linear){return Math.round(clamp01(encode(linear)));}

// 云光在底图之前：背景乘透射率后与云的线性发光相加（over）。
function compose(background,light,trans){
  return [light[0]+background[0]*trans,light[1]+background[1]*trans,light[2]+background[2]*trans];
}

// 可换底的六面：background(face,u,v) 返回底图线性 [r,g,b]，改底图姿态不影响世界坐标云壳。
export function renderCloudFaces(scene,eye,size,background){
  validateScene(scene); validateEye(eye);
  const tiles={};
  for(const face of Object.keys(faces)){
    const image=raster(size,size);
    for(let y=0;y<size;y++) for(let x=0;x<size;x++){
      const u=coordinate(x,size), v=coordinate(y,size), dir=rayDirection(face,u,v);
      const {light,transmittance}=traceScene(scene,eye,dir);
      const linear=compose(background(face,u,v,dir),light,transmittance);
      set(image,x,y,[toByte(linear[0]),toByte(linear[1]),toByte(linear[2]),255]);
    }
    tiles[face]=image;
  }
  return tiles;
}
