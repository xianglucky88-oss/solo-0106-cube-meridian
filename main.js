import {build} from './domain/project.js';
import {demo} from './domain/demo.js';
import {params} from './ui/parameters.js';
import {inspect} from './ui/inspection.js';
import {edges} from './ui/edges.js';
import {writeReport} from './ui/files.js';
import {openImage,paint,saveImage} from './ui/raster-io.js';
import {pixel} from './ui/pointer.js';
import {handle,show} from './ui/notice.js';
import {element} from './ui/elements.js';
import {demoRoute,exportPack,importPack,playback} from './ui/package.js';
const $=id=>document.getElementById(id), form=$('values'), canvas=$('cross'), notice=$('notice');
let source=demo(), result, groups=demoRoute(), openedPack=null;
function apply(next){
  const settings=params(form);
  const updated=build(next,settings);source=next;result=updated;
  paint($('source'),source);paint(canvas,result.cross);
  const size=result.settings.size;
  select(size+Math.floor(size/2),size+Math.floor(size/2));
  show(notice,`六面已生成，每面 ${size} × ${size} 像素；细档 ${settings.fineSize}，方格 ${settings.cell}。`);
}
function select(x,y){const face=inspect($('probe'),result,x,y); if(face) edges($('edges'),result,face);else $('edges').replaceChildren();}
function renderPlayback(){
  const list=$('playback');
  list.replaceChildren();
  if(!openedPack){
    list.append(element('li','尚未打开细档包，播放列表为空。'));
    return;
  }
  const played=playback(groups, openedPack);
  for(const frame of played.frames){
    const swatch=element('span');
    swatch.style.background=`rgba(${frame.color.map((v,i)=>i===3?(v/255).toFixed(3):Math.round(v)).join(',')})`;
    const row=element('li',`组 ${frame.group} · 射线 ${frame.order} · ${frame.tier==='fine'?'细档':'粗档'} · 面 ${frame.face}`);
    row.prepend(swatch);
    list.append(row);
  }
  const fallback=Object.entries(played.tiers).filter(([,tier])=>tier==='coarse').map(([id])=>id);
  show(notice, fallback.length?`播放完成：组 ${fallback.join('、')} 因缺块回退粗档。`:'播放完成：所有完整组使用细档。');
}
form.onsubmit=handle(notice,event=>{event.preventDefault();apply(source);});
$('upload').onchange=handle(notice,async event=>apply(await openImage(event.target.files[0],4096,2048)));
$('demo').onclick=handle(notice,()=>apply(demo()));
canvas.onclick=event=>select(...pixel(event,canvas));
$('save').onclick=()=>saveImage(canvas,'经线方盒-十字.png');$('report').onclick=()=>writeReport(result);
$('pack').onclick=handle(notice,()=>{
  const settings=params(form);
  const {planned}=exportPack(source, settings, groups, settings.budget);
  show(notice,`细档包已导出：细档组 ${planned.fineGroups.length} 个，块 ${planned.blocks.length} 个，权重 ${planned.weight}，费用 ${planned.cost}。`);
});
$('openpack').onchange=handle(notice,async event=>{
  const loaded=await importPack(event.target.files[0]);
  openedPack=loaded.opened;
  renderPlayback();
});
apply(source);
