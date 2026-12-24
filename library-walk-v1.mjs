import {createLibraryWalkWorld,LibraryWalker,WALK_EYE} from './library-walk-physics-v1.mjs?v=row406-walk1';
const WALK_KEYS=new Map([['KeyW',[0,1]],['KeyA',[-1,0]],['KeyS',[0,-1]],['KeyD',[1,0]]]);
const editable=e=>e instanceof Element&&!!e.closest('input,select,textarea,button,a,[contenteditable]:not([contenteditable="false"])');
export function createRoomWalk({canvas,stage,source,mechanics,canStart,canPick,getPose,beginView,applyPose,onMove,onIdle,invalidate,endView}){
 const world=createLibraryWalkWorld(source),physics=new LibraryWalker(world),keys=new Set(),contacts=new Map();let active=false,locked=false,moveId=null,lookId=null,mouseId=null,firstLockedMotion=true,moving=false,noticeTimer=0,modeEpoch=0,modeRect=null;
 const lockedClicks=new Set();let pointerLockCount=0,touchGestures=0,frameMoves=0,inputReleases=0,entryCount=0,routeSelections=0,largestDelta=0;
 const joystick=document.createElement('div');joystick.className='room-walk-joystick';joystick.hidden=true;joystick.setAttribute('aria-hidden','true');joystick.innerHTML='<i></i>';stage.append(joystick);
 const reticle=document.createElement('div');reticle.className='room-walk-reticle';reticle.hidden=true;reticle.setAttribute('aria-hidden','true');stage.append(reticle);
 const note=document.createElement('div');note.className='room-walk-note';note.hidden=true;note.setAttribute('aria-hidden','true');stage.append(note);
 function showNote(t){clearTimeout(noticeTimer);note.textContent=t;note.hidden=false;noticeTimer=setTimeout(()=>{note.hidden=true},2800);}
 function available(){return !!canStart();}
 function setNoMotion(){if(moving){moving=false;onIdle();}}
 function clearContacts(){const old=[...contacts.keys()];contacts.clear();moveId=lookId=mouseId=null;joystick.hidden=true;for(const id of old)try{if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id)}catch{};}
 function unlock(){if(document.pointerLockElement===canvas)try{document.exitPointerLock()}catch{}locked=false;reticle.hidden=true;canvas.classList.remove('walk-pointer-locked');}
 function pause({leave=false}={}){keys.clear();clearContacts();physics.stop();unlock();setNoMotion();inputReleases++;active=false;modeEpoch++;if(leave){stage.classList.remove('room-walk-view');note.hidden=true;endView?.();}invalidate();}
 function enter(pointerType='mouse'){
  if(active&&!available()){pause();return false;}
  if(active)return true;if(!available())return false;const p=getPose();
  if(Math.abs(p.position[1]-WALK_EYE)>.32)return false;
  const dimensions=beginView();const fov=50,aspect=dimensions.width/Math.max(1,dimensions.height);
  if(!physics.enter(p.position,p.target,aspect,fov))return false;
  active=true;entryCount++;modeEpoch++;canvas.classList.add('room-walk-camera');mechanics?.clearHover();
  applyPose(physics.worldPose(),fov,aspect);invalidate();
  showNote(pointerType==='touch'?'左侧移动 · 右侧转向':'WASD 移动 · 点击场景锁定视角 · Esc 退出锁定');
  return true;
 }
 function centerPick(){
  if(canPick?.()===false)return false;
  const rect=canvas.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
  const actual=mechanics?.pickBook(x,y),shelf=actual?null:mechanics?.pickShelf(x,y);
  if(!actual&&!shelf)return false;routeSelections++;pause();
  if(actual)mechanics.selectFromIndex(actual.key);else mechanics.focusShelf(shelf.zone);return true;
 }
 function requestLock(){
  if(!active||!available()||document.pointerLockElement===canvas||typeof canvas.requestPointerLock!=='function')return;
  canvas.focus({preventScroll:true});try{const result=canvas.requestPointerLock();result?.catch(()=>{});}catch{}
 }
 document.addEventListener('pointerlockchange',()=>{
  locked=document.pointerLockElement===canvas;reticle.hidden=!locked;canvas.classList.toggle('walk-pointer-locked',locked);firstLockedMotion=true;
  if(locked){pointerLockCount++;mechanics?.clearHover();}else{keys.clear();physics.stop();setNoMotion();}invalidate();
 });
 document.addEventListener('pointerlockerror',()=>{locked=false;reticle.hidden=true;canvas.classList.remove('walk-pointer-locked');});
 function keydown(e){
  if(e.code==='Escape'&&(locked||document.pointerLockElement===canvas)){e.preventDefault();e.stopImmediatePropagation();keys.clear();physics.stop();unlock();setNoMotion();invalidate();return;}
  if(e.code==='KeyE'&&(locked||active)&&!editable(e.target)&&available()){e.preventDefault();e.stopImmediatePropagation();centerPick();return;}
  if(!WALK_KEYS.has(e.code)||e.ctrlKey||e.metaKey||e.altKey||editable(e.target)||!available())return;
  if(!enter('mouse'))return;e.preventDefault();e.stopImmediatePropagation();keys.add(e.code);mechanics?.clearHover();resizeView();invalidate();
 }
 function keyup(e){if(!WALK_KEYS.has(e.code)||!keys.has(e.code))return;e.preventDefault();e.stopImmediatePropagation();keys.delete(e.code);invalidate();}
 window.addEventListener('keydown',keydown,true);window.addEventListener('keyup',keyup,true);
 window.addEventListener('blur',()=>{if(active||locked)pause();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&(active||locked))pause();});
 window.addEventListener('pagehide',()=>{if(active||locked)pause();});
 // Actual Pointer Lock supplies relative deltas. Ignore the origin-warp
 // samples browsers may emit immediately after capture; dragging is fallback.
 document.addEventListener('mousemove',e=>{
  if(!locked||!active||!available())return;
  let dx=e.movementX,dy=e.movementY;if(firstLockedMotion){firstLockedMotion=false;if(Math.abs(dx)>120||Math.abs(dy)>120)return;}
  if(Math.abs(dx)>240||Math.abs(dy)>240)return;
  largestDelta=Math.max(largestDelta,Math.abs(dx),Math.abs(dy));physics.turn(dx*.0025,-dy*.0025);invalidate();
 });
 function resizeView(){if(!active)return;const r=stage.getBoundingClientRect(),aspect=r.width/Math.max(1,r.height);if(Math.abs(aspect-physics.aspect)>.0001){
   physics.limits(aspect,physics.fov);applyPose(physics.worldPose(),physics.fov,aspect);invalidate();}
 }
 function owns(e){return contacts.has(e.pointerId)||lockedClicks.has(e.pointerId);}
 function isConcurrentTouch(e){return e.pointerType==='touch'&&contacts.size>0;}
 function beginPointer(e){
  if(locked){if(e.button===0){lockedClicks.add(e.pointerId);centerPick();e.preventDefault();return true;}return false;}
  if(!available()||(e.pointerType!=='touch'&&e.button!==0))return false;
  const r=stage.getBoundingClientRect();
  if(e.pointerType==='touch'){
   let role=e.clientX-r.left<r.width*.5?'move':'look';
   if(role==='move'&&moveId!==null)role='look';if(role==='look'&&lookId!==null){if(moveId===null)role='move';else return false;}
   if(role==='move')moveId=e.pointerId;else lookId=e.pointerId;
   contacts.set(e.pointerId,{role,sx:e.clientX,sy:e.clientY,x:e.clientX,y:e.clientY,amount:[0,0],drag:false});
  }else{if(mouseId!==null)return false;mouseId=e.pointerId;contacts.set(e.pointerId,{role:'mouse',sx:e.clientX,sy:e.clientY,x:e.clientX,y:e.clientY,drag:false});}
  try{canvas.setPointerCapture(e.pointerId)}catch{}e.preventDefault();return true;
 }
 function pointerMove(e){
  const p=contacts.get(e.pointerId);if(!p)return locked;
  const dx=e.clientX-p.x,dy=e.clientY-p.y,tx=e.clientX-p.sx,ty=e.clientY-p.sy;p.x=e.clientX;p.y=e.clientY;
  if(!p.drag&&Math.hypot(tx,ty)<5)return true;
  if(!p.drag){
   // Save the original contacts while entering. Stage resizes once into its
   // walk viewport; the pointer anchor stays at the actual contact location.
   if(!enter(e.pointerType))return true;p.drag=true;if(e.pointerType==='touch')touchGestures++;
  }
  if(!active)return true;
  if(p.role==='move'){
    const r=stage.getBoundingClientRect(),limit=44,k=Math.max(1,Math.hypot(tx,ty)/limit);p.amount=[tx/k/limit,-ty/k/limit];
    joystick.style.left=(p.sx-r.left)+'px';joystick.style.top=(p.sy-r.top)+'px';joystick.firstElementChild.style.transform='translate('+tx/k+'px,'+ty/k+'px)';joystick.hidden=false;
  }else physics.turn(dx*.0032,-dy*.0032);
  e.preventDefault();invalidate();return true;
 }
 function pointerUp(e){
  if(lockedClicks.delete(e.pointerId)||locked)return true;const p=contacts.get(e.pointerId);if(!p)return false;contacts.delete(e.pointerId);
  if(moveId===e.pointerId){moveId=null;joystick.hidden=true;}if(lookId===e.pointerId)lookId=null;if(mouseId===e.pointerId)mouseId=null;
  if(e.type==='pointerup'&&p.role==='mouse'&&!p.drag&&enter('mouse'))requestLock();
  invalidate();return true;
 }
 function tick(dt){
  if(active&&!available()){pause();return false;}if(!active)return false;
  let a=0,f=0;for(const k of keys){const d=WALK_KEYS.get(k);if(d){a+=d[0];f+=d[1];}}const m=contacts.get(moveId);if(m?.drag){a+=m.amount[0];f+=m.amount[1];}
  physics.setInput(a,f);resizeView();
  if(!physics.active()){setNoMotion();return false;}
  if(!moving){moving=true;mechanics?.clearHover();}const before=physics.pose.slice();physics.step(dt);const after=physics.pose;
  if(after.some((v,i)=>Math.abs(v-before[i])>1e-7)){applyPose(physics.worldPose(),physics.fov,physics.aspect);onMove();frameMoves++;}
  return physics.active();
 }
 function snapshot(){return {active,locked,walkingView:stage.classList.contains('room-walk-view'),pose:[...physics.pose],eye:WALK_EYE,world:world.bounds,colliders:world.boxes.length,walkedMeters:physics.distance,steps:physics.steps,collisions:physics.collisions,lastObstacle:physics.lastObstacle,frameMoves,entryCount,pointerLockCount,touchGestures,inputReleases,routeSelections,largestDelta,controlsHeld:[...keys],contacts:contacts.size,modeEpoch,moving};}
 return {enter,pause,owns,isConcurrentTouch,beginPointer,pointerMove,pointerUp,tick,resizeView,snapshot,locked:()=>locked,active:()=>active,moving:()=>moving,world};
}
