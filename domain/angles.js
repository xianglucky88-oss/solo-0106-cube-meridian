export const radians = degrees => degrees*Math.PI/180;
export const degrees = radians => radians*180/Math.PI;
export function wrap(value,period){return ((value%period)+period)%period;}
