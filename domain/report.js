import {faces} from './faces.js';
export function report(result){
  return {version:'cube-meridian/1',settings:result.settings, faces:Object.keys(faces).map(id=>({id,...faces[id],edges:result.edges[id]}))};
}
