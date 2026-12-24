// Source-backed first-person room physics. The original model deliberately
// has no front wall behind its CG camera. Keep every corner of the real lens
// inside the authored three-wall enclosure; do not invent an unseen 4th wall.
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v)),rad=d=>d*Math.PI/180;
export const WALK_EYE=1.43,WALK_RADIUS=.27,WALK_HEIGHT=1.65;
export function createLibraryWalkWorld(source){
 const bounds={minX:Math.max(-5.98,source.world.min[0]+WALK_RADIUS+.03),maxX:Math.min(5.98,source.world.max[0]-WALK_RADIUS-.03),minZ:-14.55,maxZ:7.8,sideLeft:source.world.min[0],sideRight:source.world.max[0],front:9};
 const boxes=source.colliders.filter(c=>['cabinet','furniture','lightFixture','tree'].includes(c.kind)&&c.min[1]<=WALK_HEIGHT&&c.max[1]>=.06).map(c=>({id:c.id,minX:c.min[0]-WALK_RADIUS,maxX:(c.kind==='tree'?Math.max(.496,c.max[0]):c.max[0])+WALK_RADIUS,minZ:c.min[2]-WALK_RADIUS,maxZ:c.max[2]+WALK_RADIUS+(c.kind==='cabinet'?.03:0)}));
 const contains=(x,z)=>Number.isFinite(x)&&Number.isFinite(z)&&x>=bounds.minX&&x<=bounds.maxX&&z>=bounds.minZ&&z<=bounds.maxZ&&!boxes.some(b=>x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ);
 function viewLimits(x,z,aspect,vfov,pitch){
  const v=Math.tan(rad(vfov)/2),den=Math.cos(pitch)-Math.abs(v*Math.sin(pitch)),half=Math.atan2(v*Math.max(.25,aspect),Math.max(.05,den)),margin=rad(5);
  const depth=Math.max(.001,bounds.front-z),left=Math.PI-Math.atan2(x-bounds.sideLeft,depth)-half-margin,right=Math.PI-Math.atan2(bounds.sideRight-x,depth)-half-margin;
  return {minYaw:-Math.max(rad(5),left),maxYaw:Math.max(rad(5),right),minPitch:-rad(22),maxPitch:rad(22)};
 }
 function canSee(x,z,yaw,pitch,aspect,fov){const l=viewLimits(x,z,aspect,fov,pitch);return yaw>=l.minYaw-1e-6&&yaw<=l.maxYaw+1e-6;}
 function sweep(p,dx,dz,aspect,fov){let x=p[0],z=p[1],blocked=false,obstacle=null;
  const n=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.025)),good=(a,b)=>contains(a,b)&&canSee(a,b,p[2],p[3],aspect,fov);
  function why(a,b){return boxes.find(r=>a>=r.minX&&a<=r.maxX&&b>=r.minZ&&b<=r.maxZ)?.id??(contains(a,b)?'unmodelled-front-view':'room-wall')}
  for(let i=0;i<n;i++){
   const a=x+dx/n,b=z+dz/n;
   if(good(a,b)){x=a;z=b;continue;}
   blocked=true;obstacle=why(a,b);
   if(good(a,z))x=a;
   if(good(x,b))z=b;
  }
  return {pose:[x,z,p[2],p[3]],blocked,obstacle};
 }
 return {bounds,boxes,contains,viewLimits,canSee,sweep};
}
export class LibraryWalker {
 constructor(world){this.world=world;this.pose=[0,7.8,0,0];this.look=[0,0];this.velocity=[0,0];this.input=[0,0];this.speed=2.2;this.aspect=2;this.fov=50;this.distance=0;this.steps=0;this.collisions=0;this.lastObstacle=null;}
 enter(position,target,aspect,fov){
  const b=this.world.bounds,x=clamp(position[0],b.minX,b.maxX),z=clamp(position[2],b.minZ,b.maxZ);if(Math.abs(x-position[0])+Math.abs(z-position[2])>1e-5||!this.world.contains(x,z))return false;
  this.aspect=aspect;this.fov=fov;const [dx,dy,dz]=target.map((v,i)=>v-position[i]),rawYaw=Math.atan2(dx,-dz),pitch=clamp(Math.atan2(dy,Math.hypot(dx,dz)),-rad(22),rad(22)),lim=this.world.viewLimits(position[0],position[2],aspect,fov,pitch),yaw=clamp(rawYaw,lim.minYaw,lim.maxYaw);
  this.pose=[x,z,yaw,pitch];this.look=[yaw,pitch];this.stop();return true;
 }
 stop(){this.input=[0,0];this.velocity=[0,0];this.look=[this.pose[2],this.pose[3]];}
 limits(aspect,fov){this.aspect=aspect;this.fov=fov;const l=this.world.viewLimits(this.pose[0],this.pose[1],aspect,fov,this.pose[3]);this.pose[2]=clamp(this.pose[2],l.minYaw,l.maxYaw);this.look[0]=clamp(this.look[0],l.minYaw,l.maxYaw);}
 setInput(strafe,forward){const d=Math.max(1,Math.hypot(strafe,forward));this.input=[strafe/d,forward/d];}
 turn(dx,dy){this.look[1]=clamp(this.look[1]+dy,-rad(22),rad(22));const l=this.world.viewLimits(this.pose[0],this.pose[1],this.aspect,this.fov,this.look[1]);this.look[0]=clamp(this.look[0]+dx,l.minYaw,l.maxYaw);}
 active(){return Math.hypot(...this.input)>.005||Math.hypot(...this.velocity)>.008||Math.abs(this.pose[2]-this.look[0])+Math.abs(this.pose[3]-this.look[1])>.0004;}
 step(dt){dt=clamp(dt,0,.12);const p=this.pose,old=p.slice(),gain=1-Math.exp(-dt*25);p[3]+=(this.look[1]-p[3])*gain;const l=this.world.viewLimits(p[0],p[1],this.aspect,this.fov,p[3]);this.look[0]=clamp(this.look[0],l.minYaw,l.maxYaw);p[2]=clamp(p[2]+(this.look[0]-p[2])*gain,l.minYaw,l.maxYaw);
  if(Math.abs(p[2]-this.look[0])<.0003)p[2]=this.look[0];if(Math.abs(p[3]-this.look[1])<.0003)p[3]=this.look[1];
  const [a,f]=this.input,cs=Math.cos(p[2]),sn=Math.sin(p[2]),vx=(a*cs+f*sn)*this.speed,vz=(a*sn-f*cs)*this.speed,k=1-Math.exp(-dt*14);
  this.velocity[0]+=(vx-this.velocity[0])*k;this.velocity[1]+=(vz-this.velocity[1])*k;
  if(Math.abs(vx)<.001&&Math.abs(this.velocity[0])<.008)this.velocity[0]=0;if(Math.abs(vz)<.001&&Math.abs(this.velocity[1])<.008)this.velocity[1]=0;
  const q=this.world.sweep(p,this.velocity[0]*dt,this.velocity[1]*dt,this.aspect,this.fov);this.pose=q.pose;
  if(q.blocked){this.collisions++;this.lastObstacle=q.obstacle;}
  this.steps++;this.distance+=Math.hypot(this.pose[0]-old[0],this.pose[1]-old[1]);return this.pose;
 }
 worldPose(){const [x,z,yaw,pitch]=this.pose,h=Math.cos(pitch);return {position:[x,WALK_EYE,z],target:[x+Math.sin(yaw)*h,WALK_EYE+Math.sin(pitch),z-Math.cos(yaw)*h]};}
}
