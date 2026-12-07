import {build} from './domain/project.js';
import {demo} from './domain/demo.js';
import {makeOrder} from './domain/measure.js';
import {scramble,groundTruth,placementGap,autoSign,solve} from './domain/restore.js';
import {params} from './ui/parameters.js';
import {inspect} from './ui/inspection.js';
import {edges} from './ui/edges.js';
import {writeReport} from './ui/files.js';
import {openImage,paint,saveImage} from './ui/raster-io.js';
import {pixel} from './ui/pointer.js';
import {handle,show} from './ui/notice.js';
import {showOutcome,openOrder,saveOrder} from './ui/restore.js';
import {saveJson} from './ui/save.js';
const $=id=>document.getElementById(id), form=$('values'), canvas=$('cross'), notice=$('notice');
let source=demo(), result, work=null, restored=null;
function apply(next){
  const updated=build(next,params(form));source=next;result=updated;
  paint($('source'),source);paint(canvas,result.cross);
  const size=result.settings.size;
  select(size+Math.floor(size/2),size+Math.floor(size/2));
  show(notice,`六面已生成，每面 ${size} × ${size} 像素。`);
}
function select(x,y){const face=inspect($('probe'),result,x,y); if(face) edges($('edges'),result,face);else $('edges').replaceChildren();}
form.onsubmit=handle(notice,event=>{event.preventDefault();apply(source);});
$('upload').onchange=handle(notice,async event=>apply(await openImage(event.target.files[0],4096,2048)));
$('demo').onclick=handle(notice,()=>apply(demo()));
canvas.onclick=event=>select(...pixel(event,canvas));
$('save').onclick=()=>saveImage(canvas,'经线方盒-十字.png');$('report').onclick=()=>writeReport(result);
function shuffled(list){
  const out=[...list];
  for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}
  return out;
}
$('scramble').onclick=handle(notice,()=>{
  const size=result.settings.size;
  const permutation=shuffled([0,1,2,3,4,5]), orientIds=Array.from({length:6},()=>Math.floor(Math.random()*8));
  const images=scramble(result.tiles,permutation,orientIds);
  const order=makeOrder(images,{count:size,quota:Math.max(0,size-2),tolerance:0});
  for(const image of order.images) image.sides[0][0]=null;
  const truth=groundTruth(permutation,orientIds);
  order.tolerance=placementGap(order,truth);
  order.signatures=autoSign(order,truth,{perImage:true});
  work={images,order}; restored=null;
  $('solve').disabled=false; $('order-save').disabled=false; $('restore-save').disabled=true;
  $('outcome').replaceChildren();
  show(notice,`工单已生成：六图乱序，每棱 ${order.count} 测，对数 ${order.quota}，容差 ${order.tolerance}，签样 ${order.signatures.length} 条。`);
});
$('solve').onclick=handle(notice,()=>{
  if(!work) throw new Error('请先生成或打开工单。');
  const outcome=solve(work.images,work.order);
  showOutcome($('outcome'),outcome);
  if(outcome.status==='unique'){
    restored=outcome;
    paint($('restored'),outcome.cross);
    $('restore-save').disabled=false;
    show(notice,'还原成功：唯一合法解，已按原尺寸逐码交付六面。');
  }else{
    restored=null; $('restore-save').disabled=true;
    show(notice,outcome.status==='multiple'?'存在多解，见射线证据。':'无解，见冲突证据。',true);
  }
});
$('order-file').onchange=handle(notice,async event=>{
  work=await openOrder(event.target.files[0]); restored=null;
  $('solve').disabled=false; $('order-save').disabled=false; $('restore-save').disabled=true;
  $('outcome').replaceChildren();
  show(notice,'工单已打开，可还原六面。');
});
$('order-save').onclick=handle(notice,()=>{
  if(!work) throw new Error('请先生成或打开工单。');
  saveOrder(work.images,work.order);
});
$('restore-save').onclick=handle(notice,()=>{
  if(!restored) throw new Error('请先还原出唯一合法解。');
  saveJson(restored.report,'方盒还原报告.json');
});
apply(source);
