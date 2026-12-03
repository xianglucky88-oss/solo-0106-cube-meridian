import {bounded} from './numbers.js';
export function params(form){const field=form.elements;return {size:bounded(field.size,16,256,true),yaw:bounded(field.yaw,-180,180),pitch:bounded(field.pitch,-180,180),roll:bounded(field.roll,-180,180)};}
