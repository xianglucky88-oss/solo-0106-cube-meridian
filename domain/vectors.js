export function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
export function normalize(v){const length=Math.hypot(...v);return v.map(x=>x/length);}
