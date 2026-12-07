import {validateScene,validateEye,validateDepth} from './cloud-validation.js';
import {cloudSegments,integrate,rayDirection} from './cloud-ray.js';
import {coordinate} from './grid.js';
import {faces} from './faces.js';

// 浮点件：只含眼点、六面射线方向与每条视线的实穿料分段（世界坐标云壳烤平后的纯数据）。
// 脱离原场景文件后，任意非负米深的云光/透射查询与现场同一条 integrate 路径。
export function bake(scene,eye,size){
  validateScene(scene); validateEye(eye);
  const texels=[];
  for(const face of Object.keys(faces)){
    for(let y=0;y<size;y++) for(let x=0;x<size;x++){
      const u=coordinate(x,size), v=coordinate(y,size), dir=rayDirection(face,u,v);
      const segments=cloudSegments(eye,dir,scene.shells).map(seg=>({
        a:seg.a,b:seg.b,
        shells:seg.shells.map(s=>({extinction:s.extinction,emission:[...s.emission]})),
      }));
      texels.push({face,x,y,dir:[...dir],segments});
    }
  }
  return {format:'cloud-bake/1',eye:[...eye],size,faceOrder:Object.keys(faces),texels};
}

export function texelIndex(pkg,face,x,y){
  const f=pkg.faceOrder.indexOf(face);
  if(f<0||x<0||y<0||x>=pkg.size||y>=pkg.size) throw new Error('纹素不在浮点件范围内。');
  return (f*pkg.size+y)*pkg.size+x;
}

export function bakedTexel(pkg,face,x,y){return pkg.texels[texelIndex(pkg,face,x,y)];}

// 回读查询：未取整的线性结果；t 越过最后一段后结果保持不变。
export function queryBaked(pkg,face,x,y,t=null){
  if(t!==null) validateDepth(t);
  const texel=bakedTexel(pkg,face,x,y);
  return integrate(texel.segments,t);
}

// 沿任意世界方向的查云光：复用同一分段积分；方向不在六面内时返回 null。
export function probeDirection(pkg,dir){
  let best=null;
  for(const texel of pkg.texels){
    const d=texel.dir, dot=d[0]*dir[0]+d[1]*dir[1]+d[2]*dir[2];
    if(!best||dot>best.dot) best={dot,texel};
  }
  return best.dot>1-1e-9?best.texel:null;
}
