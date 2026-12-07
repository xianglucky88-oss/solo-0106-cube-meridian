import {element,definitionList} from './elements.js';
import {faces} from '../domain/faces.js';
import {orients} from '../domain/orient.js';
import {SIDE_LABELS,checkOrder} from '../domain/measure.js';
import {saveJson} from './save.js';
const FACE_IDS=Object.keys(faces);
function describeCorrespondence(entry){
  const base=`面 ${faces[entry.face].label} ← 图 ${entry.image+1}`;
  return entry.position?`${base}，测色位置 (${entry.position.map(n=>n.toFixed(3)).join('，')})`:base;
}
function describeConflict({face,image,orient,problem}){
  const where=`图 ${image+1} 以${orients[orient].label}放于 ${faces[face].label}`;
  if(problem.type==='edge') return `${where}：与 ${faces[problem.with].label} 共棱有效对 ${problem.pairs}，不达工单对数 ${problem.quota}`;
  if(problem.type==='corner') return `${where}：共角 ${problem.corner} 通道差 ${problem.diff}，超出容差 ${problem.tolerance}`;
  return `${where}：签样射线不符，应为 (${problem.ray.map(n=>n.toFixed(3)).join('，')})`;
}
// 还原结果展示：唯一合法给交付，多解给射线证据，无解给冲突证据。
export function showOutcome(node,outcome){
  if(outcome.status==='unique'){
    const rows=FACE_IDS.map(face=>{
      const {img,T}=outcome.placement[face];
      return [faces[face].label,`图 ${img+1}，${orients[T].label}`];
    });
    node.replaceChildren(element('h2','唯一合法解'),definitionList(rows));
    return;
  }
  if(outcome.status==='multiple'){
    const {ray,first,second}=outcome.evidence;
    node.replaceChildren(element('h2','多解，不予交付'),definitionList([
      ['世界射线',`(${ray.map(n=>n.toFixed(3)).join('，')})`],
      ['解一对应',describeCorrespondence(first)],
      ['解二对应',describeCorrespondence(second)],
    ]));
    return;
  }
  const {depth,conflicts}=outcome.evidence;
  const rows=[['最深推进',`第 ${depth+1} 面（共 6 面）`],
    ...conflicts.slice(0,6).map((problem,i)=>[`冲突 ${i+1}`,describeConflict(problem)])];
  node.replaceChildren(element('h2','无解'),definitionList(rows));
}
// 工单 JSON 读写：原图、像素测色与方位都可重开核查。
function encodeBytes(bytes){
  let text='';
  for(const byte of bytes) text+=String.fromCharCode(byte);
  return btoa(text);
}
function decodeBytes(text){
  const binary=atob(text), out=new Uint8ClampedArray(binary.length);
  for(let i=0;i<binary.length;i++) out[i]=binary.charCodeAt(i);
  return out;
}
export function saveOrder(images,order){
  saveJson({...order,pixels:images.map(image=>({width:image.width,data:encodeBytes(image.data)}))},'方盒工单.json');
}
export async function openOrder(file){
  if(!file||file.size>24*1024*1024) throw new Error('请选择不超过 24 MB 的工单 JSON。');
  const parsed=JSON.parse(await file.text());
  if(parsed?.version!=='cube-meridian-restore-order/1') throw new Error('不是方盒还原工单。');
  const {pixels,...order}=parsed;
  if(!Array.isArray(pixels)||pixels.length!==6) throw new Error('工单须含六图像素。');
  const images=pixels.map(({width,data})=>{
    const bytes=decodeBytes(data);
    if(!Number.isInteger(width)||width<1||bytes.length!==width*width*4) throw new Error('工图像素与尺寸不符。');
    return {width,height:width,data:bytes};
  });
  checkOrder(order);
  for(const image of images) if(image.width!==order.size) throw new Error('工图尺寸与工单不符。');
  return {images,order};
}
