export const faces = Object.freeze({
  px:{label:'东 +X',axis:[1,0,0],right:[0,0,-1],down:[0,-1,0],cell:[2,1]},
  nx:{label:'西 −X',axis:[-1,0,0],right:[0,0,1],down:[0,-1,0],cell:[0,1]},
  py:{label:'顶 +Y',axis:[0,1,0],right:[1,0,0],down:[0,0,1],cell:[1,0]},
  ny:{label:'底 −Y',axis:[0,-1,0],right:[1,0,0],down:[0,0,-1],cell:[1,2]},
  pz:{label:'前 +Z',axis:[0,0,1],right:[1,0,0],down:[0,-1,0],cell:[1,1]},
  nz:{label:'后 −Z',axis:[0,0,-1],right:[-1,0,0],down:[0,-1,0],cell:[3,1]},
});
