import {element,definitionList} from './elements.js';
import {skylight} from '../domain/skylight.js';
import {proof} from '../domain/mesh-proof.js';
import {roomDemo,meshDemo} from '../domain/room-demo.js';
import {bounded} from './numbers.js';
import {saveJson} from './save.js';
export function skylightPanel(form,node,notice,show,getResult){
  const field=form.elements;
  let state=null;
  const run=()=>{
    const result=getResult();
    const seed=Math.trunc(bounded(field.seed,-1e9,1e9,true));
    const rays=bounded(field.rays,0,200000,true);
    const samples=bounded(field.samples,1,1024,true);
    state=skylight(result,roomDemo(),{seed,rays,samples});
    node.querySelector('#skylight-readout').replaceChildren(definitionList([
      ['种子',`${state.seed}`],['光线条数',`${state.records.length}`],
      ['可见立体角',state.visibleSolid.toFixed(5)],['归一化总质量 Z',state.total.toFixed(6)],
      ['零透入',state.total===0?'是':'否']
    ]));
    show(notice,`天光校样完成：${state.records.length} 条方向已保存，可查可见性、色与密度。`);
  };
  const mesh=()=>{
    if(!state) throw new Error('请先生成天光校样。');
    const rows=proof(state,meshDemo()).map((entry,i)=>[`三角面 ${i+1} 法线`,entry.normal.map(n=>n.toFixed(2)).join('，')+`　均值 ${entry.mean.toExponential(3)}`]);
    node.querySelector('#mesh-readout').replaceChildren(element('h2','带法线网格校样'),definitionList(rows));
    show(notice,'网格校样已由实收光线重算；改法线仍用原光线。');
  };
  form.addEventListener('submit',event=>{event.preventDefault();try{run();}catch(error){show(notice,error.message,true);}});
  node.querySelector('#mesh-run').onclick=()=>{try{mesh();}catch(error){show(notice,error.message,true);}};
  node.querySelector('#rays-save').onclick=()=>{try{
    if(!state) throw new Error('请先生成天光校样。');
    saveJson({version:'cube-meridian/skylight-1',seed:state.seed,settings:state.settings,
      records:state.records.map(r=>({face:r.face,x:r.x,y:r.y,u:r.u,v:r.v,direction:r.direction,visible:r.visible,color:r.color,density:r.density}))},
    '经线方盒-天光光线.json');
  }catch(error){show(notice,error.message,true);}};
  return {run,get state(){return state;}};
}
