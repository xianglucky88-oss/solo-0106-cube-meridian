export function coordinate(index,size){return 2*(index+0.5)/size-1;}
export function pixelAt(u,size){return Math.min(size-1,Math.max(0,Math.floor((u+1)*size/2)));}
