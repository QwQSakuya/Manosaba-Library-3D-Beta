/* Preserve the accepted 2:1 CG's exact optical image while the letterbox
 * opens into the actual shelf viewport. Projection is adjusted to the
 * cropped rectangle, never stretched. The full drawing buffer is allocated
 * once, not repeatedly while the crop edges move. */
const mix=(a,b,t)=>a+(b-a)*t,cl=(v,a,b)=>Math.min(b,Math.max(a,v));
export const fullRect=(w,h)=>({left:0,top:0,right:0,bottom:0,width:w,height:h});
export function cropFromDOM(old,full){return {left:old.left-full.left,top:old.top-full.top,right:full.right-old.right,bottom:full.bottom-old.bottom,width:old.width,height:old.height};}
export function centeredOverviewCrop(w,h,aspect,maxW=1800){const cw=Math.min(w,maxW),ch=Math.min(h,cw/aspect);return {left:(w-cw)/2,right:(w-cw)/2,top:(h-ch)/2,bottom:(h-ch)/2,width:cw,height:ch};}
export function interpolateCrop(a,b,t,w,h){t=cl(t,0,1);const out={left:Math.max(0,mix(a.left,b.left,t)),right:Math.max(0,mix(a.right,b.right,t)),top:Math.max(0,mix(a.top,b.top,t)),bottom:Math.max(0,mix(a.bottom,b.bottom,t))};out.width=Math.max(1,w-out.left-out.right);out.height=Math.max(1,h-out.top-out.bottom);return out;}
export function cropProjection(p,c,w,h){const sy=c.height/h,sx=c.width/w,ox=(c.left-c.right)/w,oy=(c.bottom-c.top)/h;return {fov:2*Math.atan(Math.tan(p.fov*Math.PI/360)/sy)*180/Math.PI,aspect:w/h,logicalAspect:c.width/c.height,shiftY:(p.lensShift??0)*sy-oy,shiftX:-ox,scaleX:sx,scaleY:sy};}
