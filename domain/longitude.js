import {degrees,wrap} from './angles.js';
export function spherical([x,y,z]) {
  const longitude=degrees(Math.atan2(x,z)), latitude=degrees(Math.asin(Math.max(-1,Math.min(1,y))));
  return {longitude,latitude,u:wrap(longitude+180,360)/360,v:(90-latitude)/180};
}
