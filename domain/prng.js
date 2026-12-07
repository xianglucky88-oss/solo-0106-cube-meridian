export function hash32(a,b=0){
  let h=Math.imul((a>>>0)^0x9e3779b9,0x85ebca6b);
  h=Math.imul(h^(h>>>13),0xc2b2ae35);
  h^=h>>>16;
  h=Math.imul(h^((b>>>0)+0x9e3779b9),0x85ebca6b);
  h=Math.imul(h^(h>>>13),0xc2b2ae35);
  return (h^(h>>>16))>>>0;
}
export function rng(seed){
  let state=seed>>>0;
  return ()=>{
    state=(state+0x6d2b79f5)|0;
    let t=Math.imul(state^(state>>>15),1|state);
    t=(t+Math.imul(t^(t>>>7),61|t))^t;
    return ((t^(t>>>14))>>>0)/4294967296;
  };
}
