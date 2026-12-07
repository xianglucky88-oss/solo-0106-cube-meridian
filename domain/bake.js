import {faces} from './faces.js';
import {orientation} from './rotation.js';
import {renderFace} from './render.js';
import {validate} from './validation.js';
import {blockCount, blocksPerFace} from './tile.js';

export function bakeTiers(source, settings){
  validate(source, settings);
  if(!Number.isInteger(settings.fineSize)||settings.fineSize<settings.size) throw new Error('细档边长必须是不小于粗档的整数。');
  if(!Number.isInteger(settings.cell)||settings.cell<=0) throw new Error('方格边长必须是正整数。');
  if(settings.fineSize%settings.cell!==0) throw new Error('细档边长必须能被方格边长无损整除。');
  const rotate=orientation(settings);
  const render=size=>Object.fromEntries(Object.keys(faces).map(face=>[face, renderFace(source, face, size, rotate)]));
  const coarse=render(settings.size);
  const fine=render(settings.fineSize);
  return {
    header:{
      kind:'cube-tier-pack',
      version:1,
      orientation:{yaw:settings.yaw, pitch:settings.pitch, roll:settings.roll},
      coarseSize:settings.size,
      fineSize:settings.fineSize,
      cell:settings.cell,
      faces:Object.keys(faces),
      blocks:blockCount(settings.fineSize, settings.cell),
      perFace:blocksPerFace(settings.fineSize, settings.cell),
    },
    coarse, fine, rotate,
  };
}
