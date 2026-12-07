import {opening,baffle} from './polygon.js';
import {triangle} from './mesh-proof.js';
const H=3,W=6;
export const roomDemo=()=>({
  probe:[0,1.5,0],
  openings:[
    opening([[-1.8,1.0,-W/2],[-0.4,1.0,-W/2],[-0.4,2.6,-W/2],[-1.8,2.6,-W/2]]),
    opening([[0.8,0,-W/2],[2.0,0,-W/2],[2.0,2.2,-W/2],[0.8,2.2,-W/2]])
  ],
  baffles:[
    baffle([[-1.8,2.6,-2.4],[-0.4,2.6,-2.4],[-0.4,2.6,-3.0],[-1.8,2.6,-3.0]]),
    baffle([[0.8,2.2,-2.2],[2.0,2.2,-2.2],[2.0,2.2,-3.0],[0.8,2.2,-3.0]])
  ]
});
export function meshDemo(){
  const floor=[triangle([-2.5,0,-2.5],[-2.5,0,2.5],[2.5,0,-2.5],[0,1,0]),
    triangle([2.5,0,-2.5],[-2.5,0,2.5],[2.5,0,2.5],[0,1,0])];
  const wall=[triangle([-2.5,0,2.5],[-2.5,3,2.5],[2.5,0,2.5],[0,0,-1]),
    triangle([2.5,0,2.5],[-2.5,3,2.5],[2.5,3,2.5],[0,0,-1])];
  return [...floor,...wall];
}
export const roomBounds={width:W,height:H};
