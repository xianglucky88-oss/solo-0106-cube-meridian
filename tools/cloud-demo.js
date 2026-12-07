import {mkdirSync,writeFileSync} from 'node:fs';
import {shell,renderCloudFaces} from '../domain/cloud-scene.js';
import {bake,queryBaked} from '../domain/cloud-bake.js';
import {cross} from '../domain/strip.js';
import {composite} from '../domain/cloud-inserts.js';
import {calibrate} from '../domain/cloud-calibration.js';
import {cloudSegments,rayDirection} from '../domain/cloud-ray.js';

const out='out';
mkdirSync(out,{recursive:true});
const EYE=[0,0,0], SIZE=24;
// 场记：三层世界坐标云壳（球心、内外半径、消光、线性发光色）。
const scene={shells:[
  shell([0,0,0], 40, 90, 0.025, [0.85,0.25,0.10]),
  shell([0,0,0], 80,130, 0.012, [0.10,0.35,0.95]),
  shell([30,0,0],10, 60, 0.020, [0.20,0.80,0.30]),
]};

// 全景做远底：两个可互换底图姿态（暗天 / 亮天），云壳保持世界坐标。
const darkBase=()=>[0.02,0.03,0.06];
const brightBase=(f,u,v,dir)=>[0.25+0.15*dir[1],0.30+0.15*dir[1],0.40+0.2*dir[1]];
for(const [name,bg] of [['dark',darkBase],['bright',brightBase]]){
  const tiles=renderCloudFaces(scene,EYE,SIZE,bg);
  writeFileSync(`${out}/cross-${name}.ppm`,ppm(cross(tiles,SIZE)));
}

// 浮点件：烤平后即可脱离原场景文件。
const pkg=bake(scene,EYE,SIZE);
writeFileSync(`${out}/cloud-bake.json`,JSON.stringify(pkg));

// 脱离场景回读：纹素 pz(12,12) 在若干非负米深前的云光与透射。
const readback=[0,30,60,120,500,10000].map(t=>({t,...queryBaked(pkg,'pz',12,12,t)}));
// 最远云段之后查询不变的自证。
const last=readback.at(-1), far=queryBaked(pkg,'pz',12,12,1e9);
console.log('回读序列:');
for(const row of readback) console.log(`  t=${String(row.t).padStart(5)}  T=${row.transmittance.toFixed(6)}  L=${row.light.map(v=>v.toFixed(6)).join(' ')}`);
console.log('远场一致:', JSON.stringify(far.light)===JSON.stringify(last.light) && far.transmittance===last.transmittance);

// 插景演示：同纹素两条线性颜色插景；第二条满覆盖切断其后。
const segs=pkg.texels.find(x=>x.face==='pz'&&x.x===12&&x.y===12).segments;
const inserted=composite(segs,[
  {depth:55,coverage:0.5,color:[0.9,0.7,0.2]},
  {depth:95,coverage:1.0,color:[0.6,0.2,0.8]},
]);
console.log('插景合成:',inserted.color.map(v=>v.toFixed(6)).join(' '),'T=',inserted.transmittance);

// 标定工单：有限个正比例与偏移候选，整图同一对 (s,b)，深度 = 码·s + b。
const src=t=>pkg.texels.find(x=>x.face===t.face&&x.x===t.x&&x.y===t.y).segments;
const target={face:'pz',x:12,y:12};
const ins={code:20,coverage:0.6,color:[0.3,0.5,0.2]};
const truth=composite(src(target),[{depth:20*2+5,coverage:ins.coverage,color:ins.color}]).color;
const ticket={scales:[1,2,3,4],biases:[0,5,-10],
  texels:[{texel:target,coded:[ins]}],
  measurements:[{texel:target,insert:ins,interval:truth.map(v=>[v-1e-9,v+1e-9])}]};
const result=calibrate(ticket,src);
console.log('标定结论:',result.status, result.status==='unique'?JSON.stringify(result.calibration):'');

// 同场景直接查询（不经浮点件）应得同一结论。
const live=calibrate(ticket,t=>cloudSegments(EYE,rayDirection(t.face,2*(t.x+.5)/SIZE-1,2*(t.y+.5)/SIZE-1),scene.shells));
console.log('现场结论:',live.status,'一致:',live.status===result.status);

writeFileSync(`${out}/calibration-report.json`,JSON.stringify(
  {readback,inserted:inserted.color,ticket,result},null,2));
console.log(`工件已写入 ${out}/`);

function ppm(image){
  const head=`P6\n${image.width} ${image.height}\n255\n`;
  const offset=Buffer.byteLength(head,'ascii');
  const buf=Buffer.alloc(offset+image.width*image.height*3);
  buf.write(head,0,'ascii');
  for(let i=0,j=offset;i<image.data.length;i+=4,j+=3){
    buf[j]=image.data[i]; buf[j+1]=image.data[i+1]; buf[j+2]=image.data[i+2];
  }
  return buf;
}
