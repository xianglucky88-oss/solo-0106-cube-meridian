import {validate} from './validation.js';
import {faces} from './faces.js';
import {orientation} from './rotation.js';
import {renderFace} from './render.js';
import {cross} from './strip.js';
import {seamEvidence} from './seams.js';
export function build(source,settings){
  validate(source,settings);
  const rotate=orientation(settings), {size}=settings;
  const tiles=Object.fromEntries(Object.keys(faces).map(face=>[face,renderFace(source,face,size,rotate)]));
  return {settings:{...settings}, rotate, tiles, cross:cross(tiles,size), edges:Object.fromEntries(Object.keys(faces).map(face=>[face,seamEvidence(tiles,face,size)]))};
}
