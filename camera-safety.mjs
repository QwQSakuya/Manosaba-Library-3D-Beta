/* Camera-only collision guard. Real accepted V30b measured source envelopes.
 * No runtime heavy raycasts, no mesh modifications: continuous swept .13 m eye clearance.
 * All live vectors are ordinary arrays; compatible with CPU geometry regression testing. */
const EPS=.0003;
const add=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]),scale=(a,k)=>a.map(v=>v*k),len=a=>Math.hypot(...a),lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const valid=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
export function createCameraSafety(data,{eyeRadius=.13,home=[0,1.43,7.8]}={}){
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
 const world={min:data.world.min.map((v,i)=>v+(i===1?0:eyeRadius)),max:data.world.max.map((v,i)=>v-(i===1?0:eyeRadius))};
 const boxes=data.colliders.map(b=>({id:b.id,min:b.min.map(v=>v-eyeRadius),max:b.max.map(v=>v+eyeRadius)}));
 const insideBox=(p,b)=>p.every((v,i)=>v>=b.min[i]&&v<=b.max[i]);
 const isSafe=p=>valid(p)&&p.every((v,i)=>v>=world.min[i]&&v<=world.max[i])&&!boxes.some(b=>insideBox(p,b));
 if(!isSafe(home))throw Error('Accepted CG camera not clear');
 // First full Minkowski-expanded box hit along the actual eye segment. Includes backface/inside cases.
 function firstHit(a,b){
  if(!valid(a)||!valid(b)||!isSafe(a))return {t:0,id:'invalid-or-inside',normal:[0,0,0]};
  let hit=null,d=sub(b,a);
  for(let i=0;i<3;i++)if(Math.abs(d[i])>1e-12){const limit=d[i]>0?world.max[i]:world.min[i],t=(limit-a[i])/d[i];if(t>=0&&t<=1&&(!hit||t<hit.t)){const n=[0,0,0];n[i]=-Math.sign(d[i]);hit={t,id:'room-limit',normal:n}}}
  for(const box of boxes){
   let lo=0,hi=1,axis=-1,sign=0,possible=true;
   for(let i=0;i<3;i++){if(Math.abs(d[i])<1e-12){if(a[i]<box.min[i]||a[i]>box.max[i]){possible=false;break}continue;}let t0=(box.min[i]-a[i])/d[i],t1=(box.max[i]-a[i])/d[i],s=-1;if(t0>t1){[t0,t1]=[t1,t0];s=1}if(t0>lo){lo=t0;axis=i;sign=s;}hi=Math.min(hi,t1);if(hi<lo){possible=false;break;}}
   if(possible&&axis>=0&&lo>=0&&lo<=1&&(!hit||lo<hit.t)){const n=[0,0,0];n[axis]=sign;hit={t:lo,id:box.id,normal:n};}
  }
  return hit;
 }
 function segmentClear(a,b){return isSafe(a)&&isSafe(b)&&!firstHit(a,b)}
 // Sweep, then slide along the contact face. Never move through an obstacle even after large pinch/orbit.
 function constrain(from,to,{slide=true}={}){
  let a=isSafe(from)?from.slice():home.slice(); if(!valid(to))return {position:a,blocked:true,recovered:!isSafe(from),obstacle:'invalid-destination'};
  if(!isSafe(from))return {position:a,blocked:true,recovered:true,obstacle:'invalid-or-inside'};
  let goal=to.slice(),last=null;
  for(let step=0;step<3;step++){
   const d=sub(goal,a),dist=len(d);if(dist<EPS)break;const hit=firstHit(a,goal);
   if(!hit){if(isSafe(goal))a=goal;break;}
   last=hit.id;const t=Math.max(0,hit.t-EPS/dist);a=lerp(a,goal,t);
   if(!isSafe(a))return {position:from.slice(),blocked:true,recovered:false,obstacle:last};
   if(!slide)break;
   const r=sub(goal,a),dot=r.reduce((s,v,i)=>s+v*hit.normal[i],0);goal=add(a,sub(r,scale(hit.normal,Math.min(0,dot))));
  }
  return {position:a,blocked:!!last,recovered:false,obstacle:last};
 }
 // Preserve exact audited authored line segments; only detour a user-departed camera if required.
 function path(from,to){
  if(!isSafe(to))return null;
  if(!isSafe(from))return [home.slice(),...(segmentClear(home,to)?[to.slice()]:path(home,to)??[])];
  if(segmentClear(from,to)||len(sub(from,to))<EPS)return [to.slice()];
  // Graph of actual expanded collider corners with room aisle intersections and eye-height candidates.
  // Lazy only during recovery, never on pointermove. 2D cross-section at exact relevant eye heights.
  const levels=[from[1],to[1],1.43,2.12,2.5,3.2].filter((v,i,a)=>a.findIndex(w=>Math.abs(v-w)<.02)===i&&v>=world.min[1]&&v<=world.max[1]);
  const pts=[from.slice(),to.slice()];
  const put=p=>{if(isSafe(p)&&!pts.some(q=>len(sub(p,q))<.03))pts.push(p)};
  put(home.slice());
  for(const y of levels){
   for(const z of [from[2],to[2],7.8,4.25,1.1,-1.8,-3.55,-4.1,-7.45,-8.3,-13.6])for(const x of [0,-.72,.72])put([x,y,z]);
   for(const b of boxes){if(y<b.min[1]||y>b.max[1])continue;for(const x of [b.min[0]-.025,b.max[0]+.025])for(const z of [b.min[2]-.025,b.max[2]+.025])put([x,y,z]);}
  }
  const n=pts.length,d=new Float64Array(n).fill(Infinity),prev=new Int32Array(n).fill(-1),visited=new Uint8Array(n);d[0]=0;
  for(let count=0;count<n;count++){
   let i=-1,md=Infinity;for(let j=0;j<n;j++)if(!visited[j]&&d[j]<md){md=d[j];i=j}if(i<0)break;if(i===1)break;visited[i]=1;
   for(let j=1;j<n;j++){if(visited[j]||j===i)continue;const nd=md+len(sub(pts[j],pts[i]));if(nd>=d[j]||!segmentClear(pts[i],pts[j]))continue;d[j]=nd;prev[j]=i;}
  }
  if(!Number.isFinite(d[1]))return null;const out=[];for(let j=1;j!==0;j=prev[j]){if(j<0)return null;out.push(pts[j].slice())}return out.reverse();
 }
 return {isSafe,firstHit,segmentClear,constrain,path,home:home.slice(),world,boxes,eyeRadius};
}
export function angleAround(angle,origin){return origin+Math.atan2(Math.sin(angle-origin),Math.cos(angle-origin));}
export function dollyStep(delta,distance,orbit){const n=Math.max(-1.4,Math.min(1.4,delta));return orbit&&n>0?Math.min(n,Math.max(0,distance-.35)):n;}
