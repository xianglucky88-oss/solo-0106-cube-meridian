import {cosine,weight} from './skylight.js';
import {dot,normalize} from './vectors.js';
export function triangle(a,b,c,normalHint){
  const normal=normalize(normalHint??[
    (b[1]-a[1])*(c[2]-a[2])-(b[2]-a[2])*(c[1]-a[1]),
    (b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]),
    (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])]);
  return Object.freeze({a,b,c,normal});
}
function channelMean(records,triangle,channel){
  let sum=0;
  for(const record of records){
    if(!record.density) continue;
    sum+=record.color[channel]*cosine(record,triangle.normal)*weight(record);
  }
  return records.length?sum/records.length:0;
}
export function proof(proofState,triangles){
  const records=proofState.records;
  return triangles.map(triangle=>{
    const channels=[0,1,2].map(channel=>channelMean(records,triangle,channel));
    return {triangle,normal:[...triangle.normal],irradiance:channels,mean:(channels[0]+channels[1]+channels[2])/3,
      facing:records.filter(record=>dot(record.direction,triangle.normal)>0).length};
  });
}
export function fromRecords(records,triangles){return proof({records},triangles);}
