import {faces} from './faces.js';
import {direction,locate} from './projection.js';
import {turn,invert,orientRaster,orients} from './orient.js';
import {SIDES,SIDE_LABELS,cornerSlots,edgePositions,sidePoint,checkOrder} from './measure.js';
import {feet} from './footprints.js';
import {cross} from './strip.js';
import {rescaleFace} from './rescale.js';
// 原面序：faces 键序，所有并列与同分裁决的依据。
export const FACE_ORDER=Object.freeze(Object.keys(faces));
// 回溯放置顺序：每个面都与已放面相邻。
const PLACE_ORDER=['pz','px','py','nx','ny','nz'];
// —— 方盒几何：共棱与共角 ——
export const geometry=(()=>{
  const adjacency={}, corners=Array.from({length:8},()=>[]), cornersOf={};
  for(const face of FACE_ORDER){
    adjacency[face]=SIDES.map(side=>{
      const [u,v]=sidePoint(side,0,1.000001);
      const neighbor=locate(direction(face,u,v)).face;
      const back=SIDES.find(other=>{
        const [ou,ov]=sidePoint(other,0,1.000001);
        return locate(direction(neighbor,ou,ov)).face===face;
      });
      return {face:neighbor,side:back};
    });
    cornersOf[face]=[];
    cornerSlots.forEach(([su,sv],slot)=>{
      const [x,y,z]=direction(face,su,sv);
      const id=(x>0?1:0)|(y>0?2:0)|(z>0?4:0);
      corners[id].push({face,slot});
      cornersOf[face].push({id,slot});
    });
  }
  return {adjacency,corners,cornersOf};
})();
// —— 定向签样：候选放置下，每个测色位置的世界射线、素材与测色 ——
function placementData(order,img,T,face,ts){
  const count=order.count, measured=order.images[img];
  const sides=SIDES.map(side=>{
    const rays=[], colors=[];
    for(let i=0;i<count;i++){
      const [u,v]=sidePoint(side,ts[i]);
      rays.push(direction(face,u,v));
      const [iu,iv]=turn(T,u,v);
      const sideImg=iu===-1?0:iu===1?1:iv===-1?2:3;
      const tImg=sideImg<2?iv:iu;
      const jImg=Math.min(count-1,Math.max(0,Math.round((tImg+1)/2*count-0.5)));
      colors.push(measured.sides[sideImg][jImg]);
    }
    return {rays,colors};
  });
  const corners=cornerSlots.map(([su,sv])=>{
    const [iu,iv]=turn(T,su,sv);
    const slot=cornerSlots.findIndex(([a,b])=>a===Math.sign(iu)&&b===Math.sign(iv));
    return measured.corners[slot];
  });
  return {sides,corners};
}
// 签样世界射线：图 img 的测色位置在放置 (face,T) 下对应的世界射线。
function placedRay(face,T,pick,count){
  const ts=edgePositions(count);
  const q=pick.side!==undefined?sidePoint(pick.side,ts[pick.index]):cornerSlots[pick.corner];
  const [u,v]=turn(invert(T),q[0],q[1]);
  return direction(face,u,v);
}
function checkSignatures(signatures,face,T,count){
  for(const sig of signatures){
    const ray=placedRay(face,T,sig,count), length=Math.hypot(...sig.ray);
    const want=sig.ray.map(x=>x/length);
    if(Math.abs(ray[0]-want[0])>1e-6||Math.abs(ray[1]-want[1])>1e-6||Math.abs(ray[2]-want[2])>1e-6)
      return {type:'signature',image:sig.image,ray:want,got:ray};
  }
  return null;
}
const channelDiff=(a,b)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]),Math.abs(a[2]-b[2]),Math.abs(a[3]-b[3]));
// 共享棱计对：仅同视线、双方实测、非角点且通道差合容差的计为有效对。
function edgePairs(sideA,sideB,tolerance,ts){
  const exact=new Map(sideB.rays.map((ray,j)=>[ray.map(x=>`${x}`).join(','),j]));
  let counted=0; const detail=[];
  for(let i=0;i<sideA.rays.length;i++){
    if(Math.abs(ts[i])>=1) continue;
    let j=exact.get(sideA.rays[i].map(x=>`${x}`).join(','));
    if(j===undefined){
      const q=sideA.rays[i];
      for(let k=0;k<sideB.rays.length;k++){
        const r=sideB.rays[k];
        if(Math.abs(r[0]-q[0])<1e-9&&Math.abs(r[1]-q[1])<1e-9&&Math.abs(r[2]-q[2])<1e-9){j=k;break;}
      }
    }
    if(j===undefined||Math.abs(ts[j])>=1) continue;
    const a=sideA.colors[i], b=sideB.colors[j];
    if(!a||!b) continue;
    const diff=channelDiff(a,b), ok=diff<=tolerance;
    if(ok) counted++;
    detail.push({i,j,diff,ok});
  }
  return {counted,detail};
}
// 候选放置与已放面之间的共棱、共角检查。
function checkPlacement(order,face,data,placed,ts){
  for(const side of SIDES){
    const neighbor=geometry.adjacency[face][side], other=placed[neighbor.face];
    if(!other) continue;
    const {counted}=edgePairs(data.sides[side],other.data.sides[neighbor.side],order.tolerance,ts);
    if(counted<order.quota) return {type:'edge',side,with:neighbor.face,pairs:counted,quota:order.quota};
  }
  for(const {id} of geometry.cornersOf[face]){
    const measured=[];
    for(const incidence of geometry.corners[id]){
      const entry=incidence.face===face?{data}:placed[incidence.face];
      if(!entry) continue;
      const color=entry.data.corners[incidence.slot];
      if(color) measured.push({face:incidence.face,color});
    }
    for(let a=0;a<measured.length;a++) for(let b=a+1;b<measured.length;b++){
      const diff=channelDiff(measured[a].color,measured[b].color);
      if(diff>order.tolerance)
        return {type:'corner',corner:id,faces:[measured[a].face,measured[b].face],diff,tolerance:order.tolerance};
    }
  }
  return null;
}
// —— 求解：枚举全部合法放置，唯一合法才交付 ——
export function solve(images,order,options={}){
  const limit=options.limit??2;
  checkOrder(order);
  if(!Array.isArray(images)||images.length!==6) throw new Error('须按原图顺序提供六图。');
  for(const image of images)
    if(!image||image.width!==order.size||image.height!==order.size) throw new Error('六图须为工单尺寸的正方形。');
  const ts=edgePositions(order.count), placed={}, used=new Array(6).fill(false);
  const signatures=Array.from({length:6},()=>[]);
  for(const sig of order.signatures??[]) signatures[sig.image].push(sig);
  const solutions=[], failures=[];
  let maxDepth=0, stop=false;
  function dfs(depth){
    if(stop) return;
    if(depth===PLACE_ORDER.length){
      const placement={};
      for(const face of FACE_ORDER) placement[face]={img:placed[face].img,T:placed[face].T};
      solutions.push(placement);
      if(solutions.length>=limit) stop=true;
      return;
    }
    const face=PLACE_ORDER[depth];
    if(depth>maxDepth){maxDepth=depth;failures.length=0;}
    for(let img=0;img<6&&!stop;img++){
      if(used[img]) continue;
      for(let T=0;T<8;T++){
        const data=placementData(order,img,T,face,ts);
        const problem=checkSignatures(signatures[img],face,T,order.count)
          ??checkPlacement(order,face,data,placed,ts);
        if(problem){
          if(depth===maxDepth&&failures.length<24) failures.push({face,image:img,orient:T,problem});
          continue;
        }
        used[img]=true; placed[face]={img,T,data};
        dfs(depth+1);
        used[img]=false; delete placed[face];
        if(stop) return;
      }
    }
  }
  dfs(0);
  if(solutions.length===0) return {status:'none',order,evidence:{depth:maxDepth,conflicts:failures}};
  if(solutions.length>1){
    const [first,second]=solutions;
    return {status:'multiple',order,placements:[first,second],evidence:diverge(first,second,order)};
  }
  const [placement]=solutions;
  const tiles=deliver(images,placement,order.size);
  return {status:'unique',order,placement,tiles,cross:cross(tiles,order.size),report:restoreReport(order,placement)};
}
// 多解证据：一条世界射线及其在两解中的不同面对应。
function diverge(first,second,order){
  for(const face of FACE_ORDER){
    if(first[face].img!==second[face].img){
      return {ray:direction(face,0,0),
        first:{face,image:first[face].img},second:{face,image:second[face].img}};
    }
  }
  for(const face of FACE_ORDER){
    if(first[face].T===second[face].T) continue;
    const probes=[[0,0],...cornerSlots,...edgePositions(order.count).map(t=>[t,1])];
    for(const [u,v] of probes){
      const a=turn(first[face].T,u,v), b=turn(second[face].T,u,v);
      if(a[0]!==b[0]||a[1]!==b[1]){
        return {ray:direction(face,u,v),
          first:{face,image:first[face].img,position:a},second:{face,image:second[face].img,position:b}};
      }
    }
  }
  return {ray:direction(FACE_ORDER[0],0,0),first:{face:FACE_ORDER[0]},second:{face:FACE_ORDER[0]}};
}
// 交付：原尺寸逐码无损（直角转向与镜像是像素置换）；变尺寸才重采样。
export function deliver(images,placement,size){
  const tiles={};
  for(const face of FACE_ORDER){
    const {img,T}=placement[face];
    tiles[face]=size===images[img].width?orientRaster(images[img],T):rescaleFace(images[img],T,size);
  }
  return tiles;
}
// 还原报告：面属、方位、共棱对数、共角比对、越棱角邻脚足迹，全部可查。
function restoreReport(order,placement){
  const ts=edgePositions(order.count), data={};
  for(const face of FACE_ORDER) data[face]=placementData(order,placement[face].img,placement[face].T,face,ts);
  const corners=geometry.corners.map((incidences,id)=>{
    const measured=incidences.map(({face,slot})=>({face,color:data[face].corners[slot]})).filter(entry=>entry.color);
    const comparisons=[];
    for(let a=0;a<measured.length;a++) for(let b=a+1;b<measured.length;b++){
      const diff=channelDiff(measured[a].color,measured[b].color);
      comparisons.push({faces:[measured[a].face,measured[b].face],diff,ok:diff<=order.tolerance});
    }
    return {id,comparisons};
  });
  return {
    version:'cube-meridian-restore/1',
    order:{size:order.size,count:order.count,quota:order.quota,tolerance:order.tolerance,signatures:order.signatures??[]},
    faces:FACE_ORDER.map(face=>{
      const {img,T}=placement[face];
      return {face,label:faces[face].label,image:img,orient:T,orientLabel:orients[T].label,
        edges:SIDES.map(side=>{
          const neighbor=geometry.adjacency[face][side];
          const {counted,detail}=edgePairs(data[face].sides[side],data[neighbor.face].sides[neighbor.side],order.tolerance,ts);
          return {side,label:SIDE_LABELS[side],neighbor:neighbor.face,pairs:counted,quota:order.quota,detail};
        }),
        feet:feet(face,order.size)};
    }),
    corners,
  };
}
// —— 工单生成与真值工具（演示与校样用） ——
// 乱序：图 k 展示面 FACE_ORDER[permutation[k]] 经 orientIds[k] 变换后的样子。
export function scramble(tiles,permutation,orientIds){
  return permutation.map((f,k)=>orientRaster(tiles[FACE_ORDER[f]],orientIds[k]));
}
// 真值放置：面 FACE_ORDER[f] 取回自己的图并逆转乱序变换。
export function groundTruth(permutation,orientIds){
  const placement={};
  permutation.forEach((f,k)=>{placement[FACE_ORDER[f]]={img:k,T:invert(orientIds[k])};});
  return placement;
}
// 定向签样：按真值放置为指定测色位置签发世界射线。
export function sign(order,placement,picks){
  return picks.map(pick=>{
    const face=FACE_ORDER.find(f=>placement[f].img===pick.image);
    const ray=placedRay(face,placement[face].T,pick,order.count);
    return pick.side!==undefined
      ? {image:pick.image,side:pick.side,index:pick.index,ray}
      : {image:pick.image,corner:pick.corner,ray};
  });
}
// 自动签样：棱测色射线总有两个等大分量（落在方盒对称面上），
// 单条签样会留下一个镜像孪生；取等大分量轴对不同的两条即可锚定。
// perImage 为真时每图各签一条，进一步约束各图方位。
export function autoSign(order,placement,{perImage=false}={}){
  const index=Math.floor(order.count/3), picks=[], seen=new Set();
  for(const face of FACE_ORDER){
    const image=placement[face].img;
    let signed=false;
    for(const side of SIDES){
      const [sig]=sign(order,placement,[{image,side,index}]);
      const m=sig.ray.map(Math.abs), axes=[0,1,2].sort((a,b)=>m[b]-m[a]).slice(0,2).join(',');
      if(!seen.has(axes)){
        seen.add(axes); picks.push({image,side,index}); signed=true;
        if(!perImage&&seen.size>=2) return sign(order,placement,picks);
        break;
      }
    }
    if(perImage&&!signed) picks.push({image,side:0,index});
  }
  return sign(order,placement,picks);
}
// 指定放置下全部共棱对与共角比对的最大通道差（用于定容差）。
export function placementGap(order,placement){
  const ts=edgePositions(order.count), data={};
  for(const face of FACE_ORDER) data[face]=placementData(order,placement[face].img,placement[face].T,face,ts);
  let gap=0;
  for(const face of FACE_ORDER) for(const side of SIDES){
    const neighbor=geometry.adjacency[face][side];
    const {detail}=edgePairs(data[face].sides[side],data[neighbor.face].sides[neighbor.side],255,ts);
    for(const pair of detail) gap=Math.max(gap,pair.diff);
  }
  for(const incidences of geometry.corners){
    const measured=incidences.map(({face,slot})=>data[face].corners[slot]).filter(Boolean);
    for(let a=0;a<measured.length;a++) for(let b=a+1;b<measured.length;b++)
      gap=Math.max(gap,channelDiff(measured[a],measured[b]));
  }
  return gap;
}
// 同视线对照表：面 face 的 side 棱第 i 位对应邻面棱的第 j 位。
export function pairMap(count){
  const ts=edgePositions(count), map={};
  for(const face of FACE_ORDER){
    map[face]=SIDES.map(side=>{
      const neighbor=geometry.adjacency[face][side];
      const raysB=ts.map(t=>direction(neighbor.face,...sidePoint(neighbor.side,t)));
      return ts.map(t=>{
        const ray=direction(face,...sidePoint(side,t));
        let best=0, distance=Infinity;
        for(let j=0;j<count;j++){
          const d=Math.abs(raysB[j][0]-ray[0])+Math.abs(raysB[j][1]-ray[1])+Math.abs(raysB[j][2]-ray[2]);
          if(d<distance){distance=d;best=j;}
        }
        return best;
      });
    });
  }
  return map;
}
