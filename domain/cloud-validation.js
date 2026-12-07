import {dot} from './vectors.js';

const isNum=v=>typeof v==='number'&&Number.isFinite(v);
const isVec3=v=>Array.isArray(v)&&v.length===3&&v.every(isNum);

// 场记逐壳给：球心、内/外半径、消光系数、线性发光色。
export function validateShell(shell){
  if(!isVec3(shell.center)) throw new Error('壳球心须为有限三维向量。');
  if(!(isNum(shell.inner)&&isNum(shell.outer)&&shell.inner>=0&&shell.outer>shell.inner))
    throw new Error('壳半径须满足 0 ≤ 内半径 < 外半径。');
  if(!(isNum(shell.extinction)&&shell.extinction>0)) throw new Error('消光系数须为正数。');
  if(!isVec3(shell.emission)||shell.emission.some(v=>v<0)) throw new Error('线性发光色须为非负有限 RGB。');
  return true;
}

export function validateScene(scene){
  if(!Array.isArray(scene.shells)||scene.shells.length===0) throw new Error('场景至少需要一个云壳。');
  scene.shells.forEach(validateShell);
  return true;
}

export function validateEye(eye){
  if(!isVec3(eye)) throw new Error('眼点须为有限三维向量。');
  return true;
}

// 查询深度是“非负米深”。
export function validateDepth(t){
  if(!(isNum(t)&&t>=0)) throw new Error('查询深度须为非负米数。');
  return true;
}

export const isDirection=v=>isVec3(v)&&Math.abs(Math.hypot(v[0],v[1],v[2])-1)<1e-9;
export const sameDir=(a,b)=>dot(a,b)>1-1e-12;
