export function band(x,y){
  const latitude=(0.5-y)*Math.PI,longitude=(x-0.5)*2*Math.PI;
  const terrain=0.56*Math.sin(3*longitude+latitude)+0.18*Math.cos(9*longitude-5*latitude);
  const horizon=0.45+0.11*terrain;
  if(Math.abs(x-0.53)<0.009 && y>0.24 && y<0.77) return [247,202,97,255];
  if(Math.abs(y-0.5)<0.006) return [212,220,230,255];
  return y<horizon ? [40+22*Math.cos(longitude),77+50*y,156+49*Math.cos(latitude),255]
    : [115+30*terrain,132+45*terrain,88+46*y,255];
}
