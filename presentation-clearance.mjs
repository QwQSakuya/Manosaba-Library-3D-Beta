/* Real source geometry presentation clearance. Row23 iPad lower-page fix.
 * No geometry/furniture visibility changes, clipping masks, paper shrinking,
 * route changes or DOM overlays. Keeps actual rigid page scale and live Reader.
 */
import * as THREE from 'three';
import {presentationTransform} from './reference-presentation.mjs';
const cl=(x,a,b)=>Math.min(b,Math.max(a,x));
const ease=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const curve=(t,a,b)=>ease(cl((t-a)/(b-a),0,1));
const v3=v=>new THREE.Vector3().fromArray(v);
const copyPose=p=>({...p,position:[...p.position],target:[...p.target]});
const VISIBLE_UV=[.012,.075,.15,.25,.375,.5,.625,.75,.85,.925,.988];
const PRECHECK_UV=[.012,.5,.988];
const isDescendant=(o,p)=>{for(let n=o;n;n=n.parent)if(n===p)return true;return false;};
const live=o=>{for(let n=o;n;n=n.parent)if(!n.visible)return false;return true;};
function rawColliders(safety){
 const radius=safety?.eyeRadius??.13;
 return (safety?.boxes??[]).map(o=>({id:o.id,box:new THREE.Box3(v3(o.min.map(x=>x+radius)),v3(o.max.map(x=>x-radius)))}));
}
function boxRangeDot(b,n){let lo=Infinity,hi=-Infinity;for(const x of [b.min.x,b.max.x])for(const y of [b.min.y,b.max.y])for(const z of [b.min.z,b.max.z]){const d=n.dot(new THREE.Vector3(x,y,z));lo=Math.min(lo,d);hi=Math.max(hi,d);}return[lo,hi];}
/* Ensure the closed selected volume truly clears the measured outer wooden
 * cabinet envelope before vertical movement or rotation. Its previous 0.38 m
 * pull could still leave part inside F1. Source anchor and geometry unchanged.
 */
export function actualClearExtraction(entry,row,safety,baseline){
 if(!row||!safety)return baseline;
 const all=rawColliders(safety),cabinet=all.find(c=>c.id===row.cabinet);
 if(!cabinet)return baseline;
 const [lo]=boxRangeDot(entry.bounds,entry.normal),[,front]=boxRangeDot(cabinet.box,entry.normal);
 const pull=Math.max(baseline,front+.038-lo);
 const swept=entry.bounds.clone().union(entry.bounds.clone().translate(entry.normal.clone().multiplyScalar(pull)));
 // Actual selected cabinet is necessarily occupied at beginning, but not
 // any other real furniture/cabinet. Do not hide anything to allow pull.
 for(const c of all)if(c!==cabinet&&swept.clone().expandByScalar(.006).intersectsBox(c.box))
   throw new Error('Actual extracted source book would overlap '+c.id);
 return pull;
}
function makeCamera(camera,pose){
 const c=camera.clone(false);c.position.fromArray(pose.position);c.fov=pose.fov;c.aspect=pose.aspect??camera.aspect;
 c.lookAt(v3(pose.target));c.updateProjectionMatrix();c.projectionMatrix.elements[9]+=pose.lensShift??0;c.projectionMatrixInverse.copy(c.projectionMatrix).invert();c.updateMatrixWorld(true);return c;
}
function place(rig,pp){rig.root.position.copy(pp.position);rig.root.quaternion.copy(pp.quaternion);rig.setProgress(1);rig.root.updateMatrixWorld(true);}
/* Actual page raycast includes *all* visible room collision meshes (selected
 * static counterpart excluded, because real articulated book replaces it).
 * At least 121 true deformed UV points PER leaf, including all four borders,
 * not just the center of a CSS rectangle or one page edge.
 */
export function verifyPresentedPages({rig,camera,stage,collision,staticNode,coarse=false,rawBoxes=null,checkViewport=true}){
 const eye=camera.getWorldPosition(new THREE.Vector3()),ray=new THREE.Raycaster(),hit=new THREE.Vector3(),uv=coarse?PRECHECK_UV:VISIBLE_UV;
 const blockers=collision.filter(c=>!isDescendant(c.mesh,staticNode)&&live(c.mesh));
 const checks=[],w=stage.clientWidth,h=stage.clientHeight,narrow=w<620;
 // Narrow existing design deliberately prioritizes right Reader leaf; all
 // rays still test both physical sheets, but left may lie outside viewport.
 for(const side of ['left','right'])for(const u of uv)for(const v of uv){
  const s=rig.samplePageSurface(side,u,v),d=s.position.clone().sub(eye),dist=d.length();
  const ndc=s.position.clone().project(camera);
  if(checkViewport&&(!narrow||side==='right')&&(Math.abs(ndc.x)>.98||Math.abs(ndc.y)>.98||ndc.z>1||ndc.z<-1))
    return {clear:false,reason:'physical sheet leaves viewport',side,u,v,point:s.position.toArray(),tested:checks.length};
  ray.set(eye,d.normalize());ray.far=Math.max(0,dist-.007);
  // Reject conservatively with real source occupied volumes on the coarse
  // pass. Then always verify chosen presentation using actual mesh triangles.
  if(rawBoxes){for(const b of rawBoxes){if(!ray.ray.intersectBox(b.box,hit))continue;if(eye.distanceTo(hit)<ray.far)return {clear:false,reason:'source occupied volume',blocker:b.id,side,u,v,tested:checks.length};}}
  else{
   const maybe=[];
   for(const c of blockers){if(!ray.ray.intersectBox(c.box,hit))continue;const q=eye.distanceTo(hit);if(q<ray.far)maybe.push(c);}
   // nearest actual triangle, actual material sidedness; no bounding-box
   // only claim on final candidate.
   for(const c of maybe){const r=ray.intersectObject(c.mesh,false)[0];if(r&&r.distance<ray.far)
    return {clear:false,reason:'actual room triangle blocks physical page',blocker:c.mesh.name,side,u,v,point:s.position.toArray(),hitDistance:r.distance,pageDistance:dist,tested:checks.length};}
  }
  checks.push({side,u,v});
 }
 return {clear:true,actualUVSamples:checks.length,perLeaf:uv.length**2,includesBorder:true,actualMeshTriangles:!rawBoxes,physicalScaleUnchanged:true};
}
function geomBox(rig){
 // Retargeted binding buffer positions change with actual hinge progress;
 // refresh their conservative morph-aware physical bounds, not stale
 // rest frames. The remaining actual rigid mesh bounds are unchanged.
 rig.root.traverse(o=>{if(!o.isMesh)return;for(let n=o;n&&n!==rig.root;n=n.parent){if(/Continuous[ _]rounded[ _]leather[ _]spine|Front-flex-joint-leather/.test(n.name)){o.geometry.computeBoundingBox();break;}}});
 return new THREE.Box3().setFromObject(rig.root);
}
function checkBox(box,obstacles,margin=.007){
 for(const o of obstacles)if(box.clone().expandByScalar(margin).intersectsBox(o.box))return o.id;
 return null;
}
function setRigid(rig,pos,q,progress){rig.root.position.copy(pos);rig.root.quaternion.copy(q);rig.setProgress(progress);rig.root.updateMatrixWorld(true);}
export function sourceOpeningSample({position,quaternion,source,sourceQ},t,staged){
 // Existing accepted choreography, except when a physical correction must
 // lift the entire CLOSED volume into its verified space before hinging.
 if(!staged){const turn=curve(t,.01,.89),hinge=curve(t,.12,1),move=curve(t,0,1);return {position:source.clone().lerp(position,move),quaternion:sourceQ.clone().slerp(quaternion,turn),progress:hinge};}
 const move=curve(t,0,.34),turn=curve(t,.34,.91),hinge=curve(t,.42,1);
 return {position:source.clone().lerp(position,move),quaternion:sourceQ.clone().slerp(quaternion,turn),progress:hinge};
}
/* Conservative actual occupied volumes along physically staged trajectory.
 * Closed translation hull is exact. During hinge/rotation use actual rig
 * bounds at 17 regular progress samples, pairwise union + conservative arc
 * margin based on physical extent, quaternion and hinge delta; no furniture
 * hidden. Cabinet cannot be crossed now that extraction is truly clear.
 */
function verifyStagedTrajectory(rig,pp,source,sourceQ,obstacles){
 const start={position:pp.position,quaternion:pp.quaternion,source,sourceQ};
 setRigid(rig,source,sourceQ,0);const a=geomBox(rig);
 setRigid(rig,pp.position,sourceQ,0);const b=geomBox(rig);
 const linearBlock=checkBox(a.clone().union(b),obstacles,.005);if(linearBlock)return{clear:false,stage:'closed physical translation',blocker:linearBlock};
 let previous=null,radius=0;
 const boxRadius=(box,p)=>{let r=0;for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z])r=Math.max(r,p.distanceTo(new THREE.Vector3(x,y,z)));return r;};
 // t>.34: genuine book turns+hinges at landing. Check actual geometry
 // bounding boxes, plus conservative rotational interval envelope.
 let count=0;
 for(let i=0;i<=16;i++){
  const t=.34+.66*i/16,p=sourceOpeningSample(start,t,true);
  setRigid(rig,p.position,p.quaternion,p.progress);const box=geomBox(rig);
  const blocker=checkBox(box,obstacles,.005);if(blocker)return{clear:false,stage:'actual hinge',blocker,t};
  radius=Math.max(radius,boxRadius(box,p.position));
  if(previous){const qAngle=previous.q.angleTo(p.quaternion),hAngle=Math.PI*Math.abs(p.progress-previous.h);
   // Both rotations have bounded chord midpoint deviation (sagitta).
   // The physical hinge geometry is conservative, with 8mm additional
   // material/retarget clearance. This guards the continuous interval.
   const pad=.008+radius*(1-Math.cos(Math.min(Math.PI,qAngle+hAngle)/2));
   const hull=previous.box.clone().union(box);const hit=checkBox(hull,obstacles,pad);
   if(hit)return{clear:false,stage:'continuous actual hinge interval',blocker:hit,t,margin:pad};
  }
  previous={box,q:p.quaternion.clone(),h:p.progress};count++;
 }
 return {clear:true,physicalClosedSweepClear:true,actualHingeBoundsSamples:count,continuousConservativeArcIntervals:true};
}
function candidates(original){
 const out=[{pose:copyPose(original),reason:'unchanged actual row camera'}];
 // First re-aim in the same real eye position. At the reported lower F1
 // row, downward gaze sends lower sheet rays straight through Across chair.
 // Then lift the whole actual eye above the real chair/desk envelope while
 // preserving physical book scale, modestly widening FOV only if needed.
 const add=(dy,dz,pitch,fov)=>{const p=copyPose(original);p.position[1]+=dy;p.position[2]+=dz;p.target[1]=p.position[1]-pitch;p.fov=fov;
  out.push({pose:p,reason:'level/elevated actual presentation',dy,dz,pitch});};
 for(const pitch of [.10,.025,-.07])add(0,0,pitch,original.fov);
 for(const dy of [.14,.28,.44,.62,.82])for(const pitch of [.10,.025])add(dy,0,pitch,original.fov);
 for(const f of [Math.max(original.fov,35),Math.max(original.fov,40),Math.max(original.fov,48)])for(const dy of [.20,.40,.65,.90])for(const dz of [0,.20,.40])add(dy,dz,.045,f);
 return out;
}
/* Called with loaded real rig, before rig becomes visible. No changes to
 * source camera or any scene visibility during search. Return only a pose
 * proven by actual room triangle rays; fail closed rather than show blocked
 * pages. Selection's original exact legal pose remains mechanics-owned.
 */
export function chooseClearPresentation({rig,camera,stage,canonical,collision,entry,row,safety,pull}){
 const source=rig.restPosition.clone().addScaledVector(entry.normal,pull),sourceQ=rig.restQuaternion?.clone()??new THREE.Quaternion();
 const obstacles=rawColliders(safety),attempts=[];
 for(const [i,c] of candidates(canonical).entries()){
  if(safety&&!safety.isSafe(c.pose.position))continue;
  if(safety&&!safety.segmentClear(canonical.position,c.pose.position))continue;
  const proxy=makeCamera(camera,c.pose),pp=presentationTransform(rig,proxy,stage);
  place(rig,pp);
  // Whole actual book endpoint stays outside real furniture/wood; room
  // volume broad phase is conservative and protects geometry during turn.
  const collisionEnd=checkBox(geomBox(rig),obstacles,.008);
  if(collisionEnd){attempts.push({i,reason:'landed actual geometry in occupied volume',blocker:collisionEnd});continue;}
  const broad=verifyPresentedPages({rig,camera:proxy,stage,collision,staticNode:entry.node,coarse:true,rawBoxes:obstacles});
  if(!broad.clear){attempts.push({i,...broad});continue;}
  const rays=verifyPresentedPages({rig,camera:proxy,stage,collision,staticNode:entry.node});
  if(!rays.clear){attempts.push({i,...rays});continue;}
  // Corrected lower rows must use a proven reversible closed-lift sequence.
  // Preserve unchanged upper-row choreography when the source row itself
  // is high enough and not corrected; endpoint still full mesh-ray proof.
  const staged=i>0||(row?.rowWithinCabinet>=3);
  let trajectory={clear:true,previousHighRowChoreography:true};
  if(staged){trajectory=verifyStagedTrajectory(rig,pp,source,sourceQ,obstacles);
   if(!trajectory.clear){attempts.push({i,...trajectory});continue;}}
  place(rig,pp);
  return {pose:c.pose,pp,staged,source,sourceQ,audit:{actualSourceVolumeClearanceMeters:pull,chosenCandidate:i,chosenReason:c.reason,actualPose:copyPose(c.pose),canonical:copyPose(canonical),actualRoomRayProof:rays,trajectory,rejected:attempts.slice(0,18),noFurnitureHidden:true,originalShelfPosePreserved:true}};
 }
 rig.resetToShelf();
 throw new Error('No collision-clear actual page presentation: '+JSON.stringify(attempts.slice(0,12)));
}
