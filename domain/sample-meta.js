export function bounds(index,length){return Math.max(0,Math.min(length-1,index));}
export function footprint(u,v,width,height){
  const x=u*width-0.5,y=v*height-0.5;
  return {x:Math.floor(x),y:Math.floor(y),dx:x-Math.floor(x),dy:y-Math.floor(y)};
}
