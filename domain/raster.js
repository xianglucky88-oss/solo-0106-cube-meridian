export function raster(width,height){return {width,height,data:new Uint8ClampedArray(width*height*4)};}
export function rgba(image,x,y){return image.data.subarray((y*image.width+x)*4,(y*image.width+x)*4+4);}
export function set(image,x,y,pixel){image.data.set(pixel,(y*image.width+x)*4);}
