/* One globally eased, arc-length camera journey through actual collision-tested room waypoints.
 * Camera points are genuine 3D positions, not a 2D effect. Rounded segments are sampled as a
 * fine polyline and each chord is verified by accepted source-space collision guard. */
const sub=(a,b)=>a.map((v,i)=>v-b[i]),add=(a,b)=>a.map((v,i)=>v+b[i]),mul=(a,k)=>a.map(v=>v*k),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),len=a=>Math.hypot(...a),dist=(a,b)=>len(sub(a,b)),mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t),cl=(v,a,b)=>Math.max(a,Math.min(b,v));
const unique=ps=>ps.filter((p,i)=>i===0||dist(p,ps[i-1])>1e-6);
const pathLength=ps=>ps.slice(1).reduce((s,p,i)=>s+dist(p,ps[i]),0);
export function chooseSafeContinuation(safety,from,to,waypoints=[],{preferAuthored=false}={}){
 const via=unique([...waypoints,to]);via[via.length-1]=to.slice();if(!safety)return [from,...via];
 if(!safety.isSafe(from)||!safety.isSafe(to))throw Error('Unsafe camera trajectory endpoint');
 function connect(a,b){if(safety.segmentClear(a,b)||dist(a,b)<1e-6)return [b];return safety.path(a,b);}
 function complete(points){const out=[from];for(const p of points){if(dist(out.at(-1),p)<1e-6)continue;const next=connect(out.at(-1),p);if(!next?.length)return null;out.push(...next)}const done=unique(out);if(done.length>1)done[done.length-1]=to.slice();return done;}
 if(preferAuthored){const p=complete(via);if(p)return p;}
 const options=[];
 // Every possible entry to the original ordered aisle route, with actual clearance.
 for(let i=0;i<via.length;i++)if(safety.segmentClear(from,via[i])||dist(from,via[i])<1e-6){const p=complete(via.slice(i));if(p)options.push(p);}
 if(options.length)return options.sort((a,b)=>pathLength(a)-pathLength(b))[0];
 const fallback=complete(via.length?[via[0],...via.slice(1)]:[to]);if(fallback)return fallback;
 throw Error('No physically safe camera trajectory');
}
export function buildContinuousPath(safety,points,{cornerTrimMeters=.34}={}){
 let original=unique(points);if(original.length===1){return {points:original,length:0,cornerCount:0,roundedCount:0,sample:()=>original[0].slice()};}
 const out=[original[0]],corners=[];let roundedCount=0;
 const safe=(a,b)=>!safety||safety.segmentClear(a,b)||dist(a,b)<1e-8;
 for(let i=1;i<original.length-1;i++){
  const a=original[i-1],c=original[i],b=original[i+1],l=dist(a,c),r=dist(c,b);let trim=Math.min(cornerTrimMeters,.28*l,.28*r),arc=null;
  if(l<.03||r<.03||dot(mul(sub(c,a),1/l),mul(sub(b,c),1/r))>.999){out.push(c);continue;}
  for(let attempt=0;attempt<6&&trim>.008;attempt++,trim*=.5){
   const from=mix(c,a,trim/l),to=mix(c,b,trim/r),n=Math.max(16,Math.ceil(trim*2/.012)),candidate=[from];
   for(let j=1;j<=n;j++){const q=j/n;candidate.push(add(add(mul(from,(1-q)*(1-q)),mul(c,2*q*(1-q))),mul(to,q*q)));}
   if(safe(out.at(-1),candidate[0])&&safe(candidate.at(-1),b)&&candidate.slice(1).every((p,j)=>safe(candidate[j],p))){arc=candidate;break;}
  }
  if(arc){out.push(...arc);roundedCount++;corners.push({source:c,entry:arc[0],exit:arc.at(-1),trimMeters:trim,segments:arc.length-1});}else out.push(c);
 }
 out.push(original.at(-1));const ps=unique(out);if(ps.length>1)ps[ps.length-1]=points.at(-1).slice();for(let i=1;i<ps.length;i++)if(!safe(ps[i-1],ps[i]))throw Error('Rounded route chord not collision-clear');
 const cumulative=[0];for(let i=1;i<ps.length;i++)cumulative.push(cumulative.at(-1)+dist(ps[i-1],ps[i]));const total=cumulative.at(-1);
 function sample(t){if(t<=0||!total)return ps[0].slice();if(t>=1)return ps.at(-1).slice();const n=cl(t,0,1)*total;let lo=1,hi=ps.length-1;while(lo<hi){let m=(lo+hi)>>1;if(cumulative[m]>=n)hi=m;else lo=m+1;}let q=(n-cumulative[lo-1])/(cumulative[lo]-cumulative[lo-1]);return mix(ps[lo-1],ps[lo],q);}
 return {points:ps,length:total,originalLength:pathLength(original),cornerCount:Math.max(0,original.length-2),roundedCount,corners,sample};
}
export function shelfCameraLimits(canonical){
 const distance=dist(canonical.position,canonical.target);return {canonical,canonicalDistance:distance,minDistance:.78,maxDistance:Math.max(2.6,distance+.12),maxPan:[.5,.36,.10]};
}
export function shelfDollyStep(delta,distance,limits=null){
 let n=cl(delta,-1.4,1.4);if(!limits)return n>0?Math.min(n,Math.max(0,distance-.35)):n;
 return n>0?Math.min(n,Math.max(0,distance-limits.minDistance)):Math.max(n,Math.min(0,distance-limits.maxDistance));
}
export function boundShelfPanDelta(target,delta,limits){if(!limits)return delta;return target.map((v,i)=>cl(v+delta[i],limits.canonical.target[i]-limits.maxPan[i],limits.canonical.target[i]+limits.maxPan[i])-v);}
export function safeShelfSnapshot(p,canonical,safety,anchor=null,aspect=p.aspect){
 if(!p||!canonical||!p.position?.every(Number.isFinite)||!p.target?.every(Number.isFinite)||!Number.isFinite(p.fov)||!Number.isFinite(aspect)||aspect<=.1||p.fov<10||p.fov>65||p.cameraMode!=='orbit'||safety&&!safety.isSafe(p.position))return false;
 const L=shelfCameraLimits(canonical),d=dist(p.position,p.target);if(d<L.minDistance-.015||d>L.maxDistance+.015)return false;
 if(p.target.some((v,i)=>Math.abs(v-canonical.target[i])>L.maxPan[i]+.035))return false;
 const f=mul(sub(p.target,p.position),1/d),right0=[-f[2],0,f[0]],rlen=len(right0);if(rlen<.02)return false;const right=mul(right0,1/rlen),up=[right[1]*f[2]-right[2]*f[1],right[2]*f[0]-right[0]*f[2],right[0]*f[1]-right[1]*f[0]].map(v=>-v);
 if(anchor){const pos=anchor.pivot??anchor.position;if(!pos)return false;const rel=sub(pos,p.position),z=dot(rel,f),r=anchor.size?.[2]??.22;if(z<Math.max(.54,r+.25))return false;const h=Math.tan(p.fov*Math.PI/360)*z;if(Math.abs(dot(rel,right))>h*aspect*1.10||Math.abs(dot(rel,up))>h*1.10)return false;}
 return true;
}
