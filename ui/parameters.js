import {bounded} from './numbers.js';
export function params(form){
  const field=form.elements;
  return {
    size:bounded(field.size,16,256,true),
    fineSize:bounded(field.fineSize,16,1024,true),
    cell:bounded(field.cell,1,256,true),
    budget:bounded(field.budget,0,4096,true),
    costPerBlock:1,
    yaw:bounded(field.yaw,-180,180),
    pitch:bounded(field.pitch,-180,180),
    roll:bounded(field.roll,-180,180),
  };
}
