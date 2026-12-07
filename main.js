import {build} from './domain/project.js';
import {demo} from './domain/demo.js';
import {params} from './ui/parameters.js';
import {inspect} from './ui/inspection.js';
import {edges} from './ui/edges.js';
import {writeReport} from './ui/files.js';
import {openImage,paint,saveImage} from './ui/raster-io.js';
import {pixel} from './ui/pointer.js';
import {handle,show} from './ui/notice.js';
import {skylightPanel} from './ui/skylight-panel.js';
const $=id=>document.getElementById(id), form=$('values'), canvas=$('cross'), notice=$('notice');
let source=demo(), result;
const skylightUI=skylightPanel($('skylight-values'),document.querySelector('.skylight'),notice,show,()=>result);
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
apply(source);
