import {raster} from './raster.js';
import {FACE_ORDER, blockCount, parseBlock, extractBlock, assembleFine} from './tile.js';

const FNV_OFFSET=0x811c9dc5;

export function checksum(bytes){
  let hash=FNV_OFFSET;
  for(const value of bytes){
    hash^=value;
    hash=Math.imul(hash, 0x01000193)>>>0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function encodeTile(tile){
  if(tile.width!==tile.height) throw new Error('细档块必须是正方形。');
  let binary='';
  for(const value of tile.data) binary+=String.fromCharCode(value);
  return {cell:tile.width, base64:btoa(binary), checksum:checksum(tile.data)};
}

export function decodeTile(entry){
  const binary=atob(entry.base64);
  if(binary.length!==entry.cell*entry.cell*4) throw new Error('细档块数据长度不符。');
  const data=new Uint8ClampedArray(binary.length);
  for(let i=0;i<binary.length;i++) data[i]=binary.charCodeAt(i);
  if(checksum(data)!==entry.checksum) throw new Error('细档块校验失败。');
  return {width:entry.cell, height:entry.cell, data};
}

export function createPack(baked, planResult, options={}){
  const {header, coarse, fine}=baked;
  const selected=new Set(planResult.blocks);
  if(selected.size!==planResult.blocks.length) throw new Error('规划块号存在重复。');
  const tiles={};
  for(const id of planResult.blocks){
    const {face, gx, gy}=parseBlock(id, header.fineSize, header.cell);
    tiles[String(id)]=encodeTile(extractBlock(fine[face], gx, gy, header.cell));
  }
  const coarseFaces={};
  for(const face of FACE_ORDER){
    const image=coarse[face];
    if(image.width!==header.coarseSize) throw new Error('粗档面边长与包头不符。');
    coarseFaces[face]=encodeTile({...image, width:header.coarseSize, height:header.coarseSize});
  }
  const pack={
    header:{...header, costPerBlock:options.costPerBlock??1, budget:options.budget??planResult.cost, createdAt:options.createdAt??new Date(0).toISOString()},
    selection:{
      fineGroups:planResult.fineGroups,
      coarseGroups:planResult.coarseGroups,
      blocks:planResult.blocks,
      weight:planResult.weight,
      cost:planResult.cost,
      footprints:planResult.footprints,
    },
    coarse:coarseFaces,
    tiles,
  };
  pack.header.packChecksum=checksum(new TextEncoder().encode(JSON.stringify({header:pack.header, selection:pack.selection, coarse:pack.coarse, tiles:Object.keys(pack.tiles).sort()})));
  return pack;
}

export function verifyPack(pack){
  const issues=[];
  if(!pack||pack.header?.kind!=='cube-tier-pack') issues.push('包头不是方盒双档包。');
  const header=pack?.header;
  if(header){
    const expected=blockCount(header.fineSize, header.cell);
    if(header.blocks!==expected) issues.push('包头块总数与方格划分不符。');
    for(const id of pack.selection?.blocks??[]){
      if(!Number.isInteger(id)||id<0||id>=expected) issues.push(`块号越界：${id}`);
      if(!pack.tiles?.[String(id)]) issues.push(`缺块：${id}`);
    }
  }
  const good=new Set();
  for(const [id, entry] of Object.entries(pack?.tiles??{})){
    try{
      decodeTile(entry);
      good.add(Number(id));
    }catch(error){ issues.push(`坏块 ${id}：${error.message}`); }
  }
  const coarse={};
  for(const face of header?.faces??[]){
    try{ coarse[face]=decodeTile(pack.coarse[face]); }
    catch(error){ issues.push(`粗档面 ${face} 不可用：${error.message}`); }
  }
  return {ok:issues.length===0, issues, goodBlocks:good, coarse};
}

export function openPack(pack){
  const verified=verifyPack(pack);
  const fine=assembleFine(pack.header.fineSize, pack.header.cell, [...verified.goodBlocks].map(id=>[id, decodeTile(pack.tiles[String(id)])]));
  return {...verified, header:pack.header, selection:pack.selection, fine};
}
