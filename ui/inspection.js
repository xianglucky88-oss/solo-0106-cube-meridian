import {element,definitionList} from './elements.js';
import {cellAt} from '../domain/layout.js';
import {probe} from '../domain/probe.js';
import {faces} from '../domain/faces.js';
export function inspect(node,result,x,y){
  const cell=cellAt(x,y,result.settings.size);
  if(!cell){node.replaceChildren(element('p','请选择十字图中的一个面。'));return null;}
  const {world,source,color}=probe(result,cell);
  node.replaceChildren(element('h2',faces[cell.face].label),definitionList([
    ['面坐标',`${cell.x}，${cell.y}`],['世界向量',world.map(n=>n.toFixed(3)).join('，')],
    ['全景经纬',`${source.longitude.toFixed(2)}°，${source.latitude.toFixed(2)}°`],['颜色 RGBA',color.join('，')]]));
  return cell.face;
}
