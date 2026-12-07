import {composite,prepareInserts} from './cloud-inserts.js';

const candidates=(ticket)=>ticket.scales.flatMap(s=>ticket.biases.map(b=>({s,b})));
const depthOf=(code,cal)=>code*cal.s+cal.b;

// 整张图的米深用同一对标定：深度 = 码 × 比例 + 偏移，且不得为负。
function negativeEvidence(ticket,cal){
  for(const tex of ticket.texels) for(const ins of tex.coded) {
    const d=depthOf(ins.code,cal);
    if(d<0) return {texel:tex.texel,code:ins.code,depth:d};
  }
  return null;
}

// 现场实测：已登记纹素上一条带覆盖率插景 + 指定底图，给出线性 RGB 闭区间。
// 逐通道用未取整的线性合成值核对（闭区间，含端点）。
function measureFit(segments,measure,cal){
  const depth=depthOf(measure.insert.code,cal);
  if(depth<0) return {ok:false,reason:'negative-depth',depth};
  const inserts=[{depth,coverage:measure.insert.coverage,color:measure.insert.color}];
  const {color}=composite(segments,inserts);
  for(let c=0;c<3;c++){
    if(!(color[c]>=measure.interval[c][0]-1e-12 && color[c]<=measure.interval[c][1]+1e-12))
      return {ok:false,reason:'interval',channel:c,value:color[c],interval:measure.interval[c]};
  }
  return {ok:true,color};
}

// 保留与全部实测相容的标定。现场或浮点件只通过 segments 提供料段，结论路径一致。
export function calibrate(ticket,segmentSource){
  const kept=[], rejected=[];
  for(const cal of candidates(ticket)){
    const neg=negativeEvidence(ticket,cal);
    if(neg){rejected.push({...cal,reason:'negative-depth',evidence:neg});continue;}
    const failures=[];
    for(const measure of ticket.measurements){
      const segments=segmentSource(measure.texel);
      const fit=measureFit(segments,measure,cal);
      if(!fit.ok) failures.push({texel:measure.texel,...fit});
    }
    if(failures.length) rejected.push({...cal,reason:'measurement',failures});
    else kept.push(cal);
  }

  const differing=[];
  if(kept.length>1){
    // 多解：记录在不同标定下发生不同米深的纹素（含其码与各标定深度）。
    for(const tex of ticket.texels){
      if(tex.coded.some(ins=>new Set(kept.map(cal=>depthOf(ins.code,cal))).size>1))
        differing.push({texel:tex.texel,depths:Object.fromEntries(tex.coded.map(ins=>[ins.code,kept.map(cal=>depthOf(ins.code,cal))]))});
    }
  }

  if(kept.length===1){
    const cal=kept[0];
    return {status:'unique',calibration:cal,
      applied:applyTicket(ticket,segmentSource,cal)};
  }
  if(kept.length>1) return {status:'multiple',candidates:kept,differing,rejected};
  return {status:'none',rejected,
    exclusion:rejected.map(r=>({calibration:{s:r.s,b:r.b},reason:r.reason,
      evidence:r.reason==='negative-depth'?r.evidence:r.failures[0]}))};
}

// 标定唯一后自动交整张插景（每纹素两条以内，同深按来件顺序）。
export function applyTicket(ticket,segmentSource,cal){
  const out=[];
  for(const tex of ticket.texels){
    const inserts=prepareInserts(tex.coded.map(ins=>({
      depth:depthOf(ins.code,cal),coverage:ins.coverage,color:ins.color})));
    const result=composite(segmentSource(tex.texel),inserts);
    out.push({texel:tex.texel,inserts,color:result.color,transmittance:result.transmittance});
  }
  return out;
}

// 已知米深的插景无需标定，直接合成。
export function applyKnown(segments,inserts){return composite(segments,inserts);}
