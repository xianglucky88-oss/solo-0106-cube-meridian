import {faces} from './faces.js';
import {dot,normalize} from './vectors.js';
export function direction(face,u,v){
  const basis=faces[face];
  return normalize(basis.axis.map((x,i)=>x+basis.right[i]*u+basis.down[i]*v));
}
export function locate(vector) {
  const face=Object.keys(faces).reduce((best,id)=>dot(vector,faces[id].axis)>dot(vector,faces[best].axis)?id:best);
  const basis=faces[face], main=dot(vector,basis.axis);
  return {face,u:dot(vector,basis.right)/main,v:dot(vector,basis.down)/main};
}
