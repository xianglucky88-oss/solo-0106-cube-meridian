import {direction} from './projection.js';
import {spherical} from './longitude.js';
export function ray(face,u,v,orient){const world=direction(face,u,v);return {world,source:spherical(orient(world))};}
