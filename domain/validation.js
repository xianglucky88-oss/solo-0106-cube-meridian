export function validate(image,settings){
  if(image.width<4 || image.width!==image.height*2 || image.width>4096) throw new Error('请使用 2:1 全景图，宽度 4–4096 像素。');
  if(!Number.isInteger(settings.size)||settings.size<16||settings.size>256) throw new Error('面边长须为 16–256 像素。');
  for(const name of ['yaw','pitch','roll']) if(!Number.isFinite(settings[name])||Math.abs(settings[name])>180) throw new Error('角度须在 −180° 到 180°。');
}
