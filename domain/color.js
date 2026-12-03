export function decode(v){v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;}
export function encode(v){return 255*(v<=0.0031308?v*12.92:1.055*v**(1/2.4)-0.055);}
export const linearTable=Float64Array.from({length:256},(_,value)=>decode(value));
