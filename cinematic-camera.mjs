/* A continuous optical journey through real source room collision volumes.
 * Direct cubic flight when physically possible; otherwise automatically seek
 * collision-clear corridor guides and use C2 continuous quintic corner arcs.
 * All rendered eye chords are proven clear, sampled by total arc length. */
const add=(a,b)=>a.map((v,i)=>v+b[i]),sub=(a,b)=>a.map((v,i)=>v-b[i]),mul=(a,k)=>a.map(v=>v*k),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),norm=a=>Math.hypot(...a),dist=(a,b)=>norm(sub(a,b)),cl=(v,a,b)=>Math.max(a,Math.min(b,v));
const unit=a=>{const n=norm(a);return n>1e-8?mul(a,1/n):[0,0,-1]},mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const unique=ps=>ps.filter((p,i)=>i===0||dist(p,ps[i-1])>1e-7),length=ps=>ps.slice(1).reduce((sum,p,i)=>sum+dist(p,ps[i]),0);
function bez(ctrl,t){let q=ctrl.map(p=>p.slice());for(let n=q.length-1;n>0;n--)for(let i=0;i<n;i++)q[i]=mix(q[i],q[i+1],t);return q[0];}
function sampled(ctrl,spacing=.025){const N=Math.max(16,Math.ceil(length(ctrl)/spacing));return Array.from({length:N+1},(_,i)=>i===0?ctrl[0]:i===N?ctrl.at(-1):bez(ctrl,i/N));}
function turn(a,b){return Math.acos(cl(dot(unit(a),unit(b)),-1,1))}
function clearance(safety,a,b){return !safety||dist(a,b)<1e-7||safety.segmentClear(a,b);}
function validTrack(safety,ps){for(let i=1;i<ps.length;i++)if(!clearance(safety,ps[i-1],ps[i]))return false;return true;}
function clearRenderChords(safety,p){const n=Math.max(220,Math.ceil(p.length/.08));let from=p.sample(0);for(let i=1;i<=n;i++){const to=p.sample(i/n);if(!clearance(safety,from,to))return false;from=to;}return true;}
function safeBezier(safety,ctrl){const ps=sampled(ctrl);return validTrack(safety,ps)?ps:null;}
function result(ps,meta){ps=unique(ps);const cum=[0];for(let i=1;i<ps.length;i++)cum.push(cum.at(-1)+dist(ps[i-1],ps[i]));const total=cum.at(-1);function sample(u){if(u<=0||!total)return ps[0].slice();if(u>=1)return ps.at(-1).slice();const d=u*total;let a=1,b=ps.length-1;while(a<b){const m=(a+b)>>1;if(cum[m]>=d)b=m;else a=m+1;}return mix(ps[a-1],ps[a],(d-cum[a-1])/(cum[a]-cum[a-1]));}return {points:ps,length:total,sample,...meta};}
// Select a curved flight from actual start and target. For rear cabinets, delayed
// lateral displacement in a single cubic naturally follows the aisle before
// steering around the front cabinet, unlike the old axis-by-axis waypoint march.
export function planCinematicPath(safety,fromPose,toPose,authored=[],{returning=false}={}){
 const from=fromPose.position.slice(),to=toPose.position.slice(),D=dist(from,to);if(!safety?.isSafe(from)||!safety?.isSafe(to))throw Error('Unsafe camera trajectory endpoint');if(D<1e-6)return result([from],{kind:'stationary-facing',roundedCount:0,guide:[from]});
 const chord=unit(sub(to,from)),look0=unit(sub(fromPose.target,from)),look1=unit(sub(toPose.target,to));
 const alongZ=[0,0,Math.sign(to[2]-from[2])||-1];
 const a0=dot(look0,chord)>.10?unit(mix(chord,look0,.88)):Math.abs(chord[2])>.45?alongZ:chord;
 const b0=dot(look1,chord)>.05?unit(mix(chord,look1,.94)):Math.abs(chord[2])>.45?alongZ:chord;
 // Opposite/sideways current orbit: prefer actual journey direction rather
 // than making an unnecessary U-turn for the sake of the old look vector.
 const starts=[a0,alongZ,chord],ends=[b0,alongZ,chord];
 const ratios=[[.43,.27],[.58,.25],[.70,.20],[.77,.16],[.55,.14],[.35,.20],[.27,.27],[.65,.30],[.25,.43]];
 for(const [a,b] of ratios){for(const [va,vb] of [[starts[0],ends[0]],[starts[1],ends[0]],[starts[0],ends[1]],[starts[1],ends[1]],[starts[2],ends[0]]]){const ctrl=[from,add(from,mul(va,D*a)),sub(to,mul(vb,D*b)),to],ps=safeBezier(safety,ctrl);if(ps&&length(ps)<D*1.27){const curve=result(ps,{kind:'direct-cubic',roundedCount:1,guide:ctrl,handleFractions:[a,b]});if(clearRenderChords(safety,curve))return curve;}}}
 // Automatic corridor search. Remove vertical/lateral checkpoints that are
 // not necessary to avoid actual physical collision. Allow both authored
 // source aisle and alternate early approaches, not fixed staged endpoints.
 const candidates=[];function put(ps){if(!ps?.length)return;ps=unique(ps);if(ps.length<2||!validTrack(safety,ps))return;const k=ps.map(p=>p.map(x=>x.toFixed(3)).join(',')).join(';');if(!candidates.some(v=>v.k===k))candidates.push({ps,k});}
 if(clearance(safety,from,to))put([from,to]);
 const zDirection=Math.sign(to[2]-from[2])||-1;
 for(const x of [0,Math.sign(to[0]||from[0]||1)*.55,-Math.sign(to[0]||from[0]||1)*.55])for(const offset of [.5,1,1.7,2.5,3.5,0]){
  const qz=to[2]-zDirection*offset;const front=[x,cl((from[1]+to[1])*.5,1.38,2.5),from[2]],end=[x,cl(to[1],1.38,2.5),qz];
  put([from,end,to]);put([from,front,end,to]);
 }
 // Actual source safe aisle fallback; connect untrusted arbitrary user orbit
 // to validated guide via the old source-box path planner only when needed.
 const guide=unique([...authored,to]);
 for(let i=0;i<guide.length;i++){if(!clearance(safety,from,guide[i]))continue;put([from,...guide.slice(i)]);}
 const graph=safety.path(from,to);if(graph)put([from,...graph]);
 if(!candidates.length){const chain=[from];for(const q of guide){if(dist(chain.at(-1),q)<1e-7)continue;const p=clearance(safety,chain.at(-1),q)?[q]:safety.path(chain.at(-1),q);if(!p?.length)break;chain.push(...p);}if(dist(chain.at(-1),to)<1e-6)put(chain);}
 function simplify(ps){const o=[ps[0]];for(let i=0;i<ps.length-1;){let j=ps.length-1;while(j>i+1&&!clearance(safety,ps[i],ps[j]))j--;o.push(ps[j]);i=j;}return o;}
 function round(ps){const o=[ps[0]],arcs=[];for(let i=1;i<ps.length-1;i++){
  const a=ps[i-1],c=ps[i],b=ps[i+1],l=dist(a,c),r=dist(c,b),u=unit(sub(c,a)),v=unit(sub(b,c));if(l<1e-7||r<1e-7||turn(u,v)<.004){o.push(c);continue;}
  let trim=Math.min(l*.47,r*.47,3.3),p=null;
  while(trim>.00008){const entry=sub(c,mul(u,trim)),exit=add(c,mul(v,trim)),h=trim*.39;const ctrl=[entry,add(entry,mul(u,h)),add(entry,mul(u,h*2)),sub(exit,mul(v,h*2)),sub(exit,mul(v,h)),exit];const q=safeBezier(safety,ctrl);if(q&&clearance(safety,o.at(-1),q[0])&&clearance(safety,q.at(-1),b)){p=q;arcs.push({trim,angle:turn(u,v)});break;}trim*=.67;}
  if(p)o.push(...p);else return null;
 }o.push(ps.at(-1));return validTrack(safety,o)?{ps:o,arcs}:null;}
 let best=null;for(const c of candidates){for(const g of [c.ps,simplify(c.ps)]){const roundResult=round(g);if(!roundResult)continue;const {ps,arcs}=roundResult;const angularTightness=arcs.reduce((s,a)=>s+a.angle/Math.max(.15,a.trim),0),score=length(ps)+angularTightness*.6;const curve=result(ps,{kind:'collision-optimized-C2',roundedCount:arcs.length,guide:g,arcs});if((!best||score<best.score)&&clearRenderChords(safety,curve))best={score,curve};}}
 if(!best)throw Error('No continuously rounded collision-clear camera route');return best.curve;
}
// One global eased clock. Smooth acceleration/braking (zero derivative at
// both endpoints) with a steady central glide rather than three independent
// stops; integrate the smoothstep velocity profile analytically.
export function cinematicEase(t,r=.18){t=cl(t,0,1);const area=1-r;if(t<r){const x=t/r;return r*(x*x*x-.5*x*x*x*x)/area;}if(t>1-r)return 1-cinematicEase(1-t,r);return (t-r*.5)/area;}
export function journeyDuration(length,{returning=false,requested=0}={}){return Math.round(Math.max(requested,Math.min(returning?3650:4050,(length<1.5?270:600)+178*length)));}
export function smooth01(t){t=cl(t,0,1);return t*t*t*(t*(t*6-15)+10);}
// Slowly acquire the actual selected shelf as the camera navigates toward it.
// Moving desired look vector is the real physical target, not precomputed fixed
// endpoint quaternion. It therefore steers naturally into the shelf and locks.
export function targetSteeringWeight(u,{returning=false}={}){return returning?smooth01(u):smooth01(u/.82);}
