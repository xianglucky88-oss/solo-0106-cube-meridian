import {faces} from './faces.js';
export function cellOrigin(face,size){const [x,y]=faces[face].cell;return [x*size,y*size];}
export function cellAt(x,y,size){
  const col=Math.floor(x/size), row=Math.floor(y/size);
  const face=Object.keys(faces).find(id=>faces[id].cell[0]===col&&faces[id].cell[1]===row);
  return face ? {face,x:x-col*size,y:y-row*size} : null;
}
