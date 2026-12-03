import {radians} from './angles.js';
export function orientation({yaw,pitch,roll}) {
  const y=radians(yaw), p=radians(pitch), r=radians(roll);
  const cy=Math.cos(y),sy=Math.sin(y),cp=Math.cos(p),sp=Math.sin(p),cr=Math.cos(r),sr=Math.sin(r);
  return ([x,y,z])=>{
    const ax=cr*x-sr*y, ay=sr*x+cr*y;
    const by=cp*ay-sp*z, bz=sp*ay+cp*z;
    return [cy*ax+sy*bz, by, -sy*ax+cy*bz];
  };
}
