// Explicit user-controlled runtime quality. The default keeps existing normal rendering.
const KEY='manosaba-library:render-quality:v1';
export const normalizeRenderQuality=v=>v==='low'?'low':'normal';
export function readRenderQuality(override=null){
 if(override==='normal'||override==='low')return override;
 try{return normalizeRenderQuality(localStorage.getItem(KEY));}catch{return 'normal';}
}
export function writeRenderQuality(v){try{localStorage.setItem(KEY,normalizeRenderQuality(v));}catch{}}
export function qualityProfile(mode,normal,{desired=1.05,floor=.45}={}){
 mode=normalizeRenderQuality(mode);if(mode==='normal')return {mode,resting:normal,motionDesired:desired,motionFloor:floor};
 const resting=Math.min(.90,normal*.8);
 return {mode,resting,motionDesired:Math.min(.65,resting),motionFloor:Math.min(.36,resting)};
}
