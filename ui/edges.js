import {definitionList} from './elements.js';
import {faces} from '../domain/faces.js';
export function edges(node,result,face){node.replaceChildren(definitionList(result.edges[face].map((edge,i)=>[`${['左','右','上','下'][i]} → ${faces[edge.neighbor].label}`,`邻像素最大差 ${edge.max}`])));}
