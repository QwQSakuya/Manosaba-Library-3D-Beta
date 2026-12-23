import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { attachLightmaps } from './lightmaps.mjs';
import {buildSourceLights,assignSourceLightMasks} from './source-lights.mjs';
import {applyNativeAgX,getNativeLUT} from './native-agx.mjs';
import {createLibraryMechanics} from './mechanics.mjs';

const stage=document.getElementById('stage'), status=document.getElementById('status'),
      buttons=document.getElementById('buttons'), stats=document.getElementById('stats');
const qp=new URLSearchParams(location.search);
const manual=qp.get('manual')==='1';
const configURL= new URL(qp.get('config')||'./baseline.json',location.href);
const json=async(url)=>{const r=await fetch(url);if(!r.ok)throw Error('HTTP '+r.status+' '+url);return r.json()};
const relative=(p,b=configURL)=>new URL(p,b).href;

const config=await json(configURL).catch(e=>{status.textContent=e.message;throw e});
const manifest=config.manifest? await json(relative(config.manifest)): config;
const scene=new THREE.Scene();
scene.background=new THREE.Color(config.background||'#100d0b');
const requested=qp.get('backend')||'webgl2';
let nodeGPU=null,renderer;
const opt={antialias:true,alpha:false,powerPreference:'high-performance',preserveDrawingBuffer:manual||qp.get('capture')==='1'};
if(requested==='webgpu'||requested==='node-webgl2'){
 nodeGPU=await import('three/webgpu');renderer=new nodeGPU.WebGPURenderer({...opt,forceWebGL:requested==='node-webgl2'});await renderer.init();
}else renderer=new THREE.WebGLRenderer(opt);
const actualBackend=nodeGPU?(renderer.backend.isWebGPUBackend?'WebGPU':'WebGL2 (Three.js node-renderer fallback)'):'WebGL2';
const anisotropy=()=>renderer.capabilities?.getMaxAnisotropy?.()??renderer.getMaxAnisotropy?.()??1;
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,config.pixelRatioCap||1.5));
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.toneMapping=THREE[config.tonemapping||manifest.tonemapping]??THREE.AgXToneMapping;
renderer.toneMappingExposure=config.exposure??manifest.exposure??1;
stage.prepend(renderer.domElement);
renderer.domElement.setAttribute('aria-label','Actual 3D Manosaba library. Drag to explore and use preset views to navigate.');
renderer.domElement.tabIndex=0;
const camera=new THREE.PerspectiveCamera(39.6,2,.025,100), target=new THREE.Vector3(0,1.31,-12);
if(nodeGPU)camera.coordinateSystem=renderer.coordinateSystem;
let lensShift=.032, selected='center', changed=false, dirty=true, cameraMode='look',activeAspect=2;let scheduled=false,loopReady=false,cacheEpoch=0;
let orbitOriginTheta=0,orbitOriginPhi=Math.PI/2;let composer=null,mechanics=null;
const v3=(a)=>new THREE.Vector3().fromArray(a);
const setProjection=()=>{
  camera.aspect=activeAspect;camera.updateProjectionMatrix();camera.projectionMatrix.elements[9]+=lensShift;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
};
const resize=()=>{const b=stage.getBoundingClientRect();if(window.innerWidth<=620)activeAspect=Math.max(.3,b.width/Math.max(1,b.height));renderer.setSize(Math.max(1,b.width),Math.max(1,b.height),false);if(composer)composer.setSize(Math.max(1,b.width),Math.max(1,b.height));setProjection();invalidate()};
new ResizeObserver(resize).observe(stage);resize();
if(config.physicalBloom&&!config.nativeColorLUT&&!nodeGPU){
 const [{EffectComposer},{RenderPass},{UnrealBloomPass},{OutputPass}]=await Promise.all(['EffectComposer','RenderPass','UnrealBloomPass','OutputPass'].map(n=>import('three/addons/postprocessing/'+n+'.js')));
 composer=new EffectComposer(renderer);
 composer.addPass(new RenderPass(scene,camera));
 // Real high-luminance radiance from emissive glass and illuminated surfaces, not screen-position graphics.
 const bloom=new UnrealBloomPass(new THREE.Vector2(800,450),config.physicalBloom.strength??.14,config.physicalBloom.radius??.28,config.physicalBloom.threshold??1.1);composer.addPass(bloom);composer.addPass(new OutputPass());resize();
}
const realLights=config.sourceLinkedLights?await buildSourceLights(scene,renderer,manifest,config,nodeGPU):[];
const ambient=config.sourceLinkedLights?null:(config.ambient??manifest.ambient);
if(ambient){const a=new THREE.HemisphereLight(ambient.sky||'#d4c7c0',ambient.ground||'#5c3025',ambient.intensity??.5);scene.add(a);realLights.push(a)}
const lights=config.sourceLinkedLights?[]:(config.lights??manifest.lights??[]);
const shadow=!!config.shadow;
renderer.shadowMap.enabled=shadow;
renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;
for(const spec of lights){
  let light;
  if(spec.type==='directional'){
    light=new THREE.DirectionalLight(spec.color||'#fff',spec.intensity??1);
    light.target.position.fromArray(spec.target||[0,1,-3]);scene.add(light.target);
  }else if(spec.type==='spot'){
    light=new THREE.SpotLight(spec.color||'#fff',spec.intensity??1,spec.distance??15,spec.angle??.9,spec.penumbra??.7,spec.decay??2);
    light.target.position.fromArray(spec.target||[0,1,-3]);scene.add(light.target);
  }else if(spec.type==='point')light=new THREE.PointLight(spec.color||'#fff',spec.intensity??10,spec.distance??15,spec.decay??2);
  else continue;
  light.position.fromArray(spec.position||[0,4,0]);scene.add(light);realLights.push(light);
  if(shadow&&spec.castShadow){
    light.castShadow=true;light.shadow.mapSize.set(spec.shadowSize||2048,spec.shadowSize||2048);
    light.shadow.bias=spec.bias??-.0001;light.shadow.normalBias=spec.normalBias??.012;
    if(spec.type==='directional'){
      const c=light.shadow.camera, b=spec.shadowBounds||[-8,8,-8,8];[c.left,c.right,c.bottom,c.top]=b;c.near=.05;c.far=spec.shadowFar||36;c.updateProjectionMatrix();
    }
  }
}
let loaded=null,mixer=null,action=null,textureUpgrade=null,pendingDolly=null,chosenChapter=null,trialPromotions=null;
const gltfLoader=new GLTFLoader(); const {MeshoptDecoder}=await import('three/addons/libs/meshopt_decoder.module.js'); gltfLoader.setMeshoptDecoder(MeshoptDecoder);
let ktxLoader=null;if(config.ktxTextures){const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js');ktxLoader=new KTX2Loader().setTranscoderPath(new URL('vendor/examples/jsm/libs/basis/',import.meta.url).href).setWorkerLimit(2);ktxLoader.detectSupport(renderer);if(config.assetWithoutKTX&&!Object.values(ktxLoader.workerConfig).some(Boolean)){ktxLoader.dispose();ktxLoader=null;}else gltfLoader.setKTX2Loader(ktxLoader);}

const baseModel=(!ktxLoader&&config.assetWithoutKTX)?config.assetWithoutKTX:(config.asset??manifest.asset);
if(!baseModel)throw Error('No model specified');
const markT0=performance.now();
const loading = await gltfLoader.loadAsync(relative(baseModel, config.asset?configURL:relative(config.manifest??'./')),p=>{
  if(p.total>0)status.textContent='Loading room geometry · '+Math.round(p.loaded/p.total*100)+'%';
}).catch(e=>{status.textContent='3D asset failed: '+e.message;throw e});
loaded=loading.scene;scene.add(loaded);
const contactAudit={sourceDerivativeClearance:manifest.actualContactRecess??[],runtimeV17SlabHack:false};
const canopyDensityAudit={actualFlowerExport:manifest.actualFlowerExport,legacyDensityApproximation:false};
const sourceLightAudit=config.sourceLinkedLights?assignSourceLightMasks(loaded,manifest,realLights,renderer,config,nodeGPU):null;
const bakedLightmaps=await attachLightmaps(loaded,(config.lightmaps??manifest.lightmaps??[]).map(e=>!ktxLoader&&e.exactUncompressedTexture?{...e,texture:e.exactUncompressedTexture}:e),config.lightmaps?configURL:new URL(config.manifest??'./',configURL),renderer,nodeGPU,realLights,ktxLoader);
const nativeColorAudit=config.nativeColorLUT?await applyNativeAgX(loaded,renderer,manifest,nodeGPU):{mode:'Three.js AgX approximation',native:false};
if(config.expandedTrials){const {promoteActualTrials}=await import('./trial-promotions.mjs');trialPromotions=await promoteActualTrials(loaded,manifest,{ktxLoader,renderer});}
if(config.physicalVolumes&&config.nativeColorLUT&&!nodeGPU){const {createPhysicalVolumeRenderer}=await import(config.performanceMode?'./physical-volumes-v32.mjs':config.physicalVolumeMulti?'./physical-volumes-next.mjs':'./physical-volumes.mjs');composer=createPhysicalVolumeRenderer(renderer,scene,camera,manifest,config.physicalVolumes);resize();}
else if(config.physicalBloom&&config.nativeColorLUT&&!nodeGPU){const {makeNativeBloomComposer}=await import('./native-bloom.mjs');composer=makeNativeBloomComposer(renderer,scene,camera,config.physicalBloom);resize();}
 const bakeSwitch=document.getElementById('baked'); if(nodeGPU)bakeSwitch.disabled=true;else bakeSwitch.addEventListener('change',()=>{bakedLightmaps.setActive(bakeSwitch.checked);composer?.invalidateOpaque?.();invalidate()});
let meshCount=0, geometries=new Set, materials=new Set, collisionMeshes=[],staticCull=[],treeLOD=null,treeExact=false;loaded.updateMatrixWorld(true);const perfFrustum=new THREE.Frustum(),perfMatrix=new THREE.Matrix4();
loaded.traverse(o=>{
  if(!o.isMesh)return;
  meshCount++;geometries.add(o.geometry);if(config.performanceMode){let chapter=false;for(let n=o;n&&n!==loaded.parent;n=n.parent)if(/^chapter-a[12]-(?:\d\d|ex|trial\d\d)$/.test(n.name)){chapter=true;break}if(!chapter&&!o.isSkinnedMesh&&!o.isInstancedMesh){if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();staticCull.push({mesh:o,box:o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)});}}if(!o.isInstancedMesh&&!o.name.startsWith('Room_CherryBlossoms_')&&!o.parent?.name.startsWith('Room_CherryBlossoms_'))collisionMeshes.push(o);
  const ms=Array.isArray(o.material)?o.material:[o.material];
  for(const m of ms){
    materials.add(m);
    for(const key of ['map','normalMap','roughnessMap','metalnessMap','aoMap','lightMap','emissiveMap']){
      const t=m[key];if(t)t.anisotropy=Math.min(anisotropy(),config.anisotropy||8)
    }
    if(config.lightMapIntensity!==undefined&&m.lightMap)m.lightMapIntensity=config.lightMapIntensity;
  }
  if(shadow){o.castShadow=o.receiveShadow=true}
});
if(config.performanceMode&&config.treeLOD!==false){const {createTreeLOD}=await import('./tree-lod-v32.mjs');treeLOD=await createTreeLOD(loaded,camera,config.treeLODOptions??{});}
if(config.nearTextureStageManifest){const {makeNearTextureStage}=await import(config.performanceMode?'./near-texture-stage-v6.mjs':(config.ktxNearStageNarrow||config.mechanicsNearNarrow)?'./near-texture-stage-v5.mjs':config.ktxNearStage?'./near-texture-stage-v4.mjs':config.nearTextureVisibleRays?'./near-texture-stage-v3.mjs':config.nearTextureFrustum?'./near-texture-stage-v2.mjs':'./near-texture-stage.mjs');textureUpgrade=await makeNearTextureStage(loaded,relative(config.nearTextureStageManifest),config.nearTextureRadius??4.0,ktxLoader,renderer);}
else if(config.stagedTextureManifest){const {makeTextureStage}=await import('./staged-textures.mjs');textureUpgrade=await makeTextureStage(loaded,relative(config.stagedTextureManifest));}
async function ensureFullTextures(){if(!textureUpgrade||textureUpgrade.full)return true;status.hidden=false;status.textContent='Loading full-resolution materials';await textureUpgrade.ensureFull();status.hidden=true;invalidate();return true;}
async function ensureNearTextures(position,reset=false,pose=null){if(!textureUpgrade?.ensureForCamera)return true;status.hidden=false;status.textContent='Loading full-resolution nearby materials';const request=config.nearTextureFrustum?(pose??{position,target:target.toArray(),fovDegrees:camera.fov,aspect:camera.aspect}):position;const ok=reset?await textureUpgrade.resetOverview():await textureUpgrade.ensureForCamera(request);status.hidden=true;invalidate();return ok;}

const modelLoadMS=performance.now()-markT0;
const textureAudit=()=>{
 const ids=new Set, out=[];
 const liveMaterials=new Set(materials);scene.traverse(o=>{if(o.isMesh)for(const m of Array.isArray(o.material)?o.material:[o.material])liveMaterials.add(m)});
 for(const mat of liveMaterials)for(const key of ['map','normalMap','roughnessMap','metalnessMap','aoMap','lightMap','emissiveMap']){
   const t=mat[key];if(!t||ids.has(t.uuid))continue;ids.add(t.uuid);
   out.push({map:key,name:t.name,material:mat.name,dimensions:[t.image?.width||0,t.image?.height||0],channel:t.channel,anisotropy:t.anisotropy,compressed:!!t.isCompressedTexture,format:t.format,actualMipBytes:t.mipmaps?.reduce((a,m)=>a+(m.data?.byteLength??0),0)??0,sourceUUID:t.source.uuid,sampler:[t.wrapS,t.wrapT,t.wrapR,t.magFilter,t.minFilter,t.anisotropy,t.internalFormat,t.format,t.type,t.generateMipmaps,t.premultiplyAlpha,t.flipY,t.unpackAlignment,t.colorSpace],generateMipmaps:t.generateMipmaps});
 }
 return out;
};

if(config.extraBook?.asset){
  const b=await gltfLoader.loadAsync(relative(config.extraBook.asset)); b.scene.position.fromArray(config.extraBook.position||[0,1,2]);
  if(config.extraBook.rotation)b.scene.rotation.fromArray(config.extraBook.rotation);
  b.scene.scale.setScalar(config.extraBook.scale||1);scene.add(b.scene);
  if(b.animations.length){mixer=new THREE.AnimationMixer(b.scene);action=mixer.clipAction(b.animations[0]);action.setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;}
}
const cam0=manifest.camera||config.camera||{};
const defaultView={
  position:cam0.position||[0,1.31,7.8],
  target:cam0.target||[0,1.31,-12],
  yfov:cam0.yfovRadians||cam0.yfov||.691111,
  shiftY:cam0.verticalLensShiftNDC!=null?cam0.verticalLensShiftNDC/4:.008,
};
const presets={
  center:{...defaultView,label:'Room'},
  'shelf-left':{position:[-2.45,2.42,3.45],target:[-2.45,2.4,0],yfov:.503354,label:'Left shelf'},
  'shelf-right':{position:[2.45,2.42,3.45],target:[2.45,2.4,0],yfov:.503354,label:'Right shelf'},
  desk:{position:[-3.6,1.9,3.10],target:[-3.8,.85,.45],yfov:.63,label:'Desk'},
  close:{position:[-2.45,2.68,1.22],target:[-2.45,2.68,-.10],yfov:.50,label:'Book zoom'},
  ...manifest.views, ...config.views
};
function view(name,options={}){
 const spec=typeof name==='string'?presets[name]:name;
 if(!spec)throw Error('Unknown view '+name);
 if(textureUpgrade?.ensureForCamera&&!options.texturesPrepared)return ensureNearTextures(spec.position,name==='center',{...spec,position:spec.position,target:spec.target??target.toArray(),selectedNode:options.selectedNode??null}).then(ok=>ok?view(name,{...options,texturesPrepared:true}):false);
 if(name!=='center'&&textureUpgrade&&!textureUpgrade.ensureForCamera&&!textureUpgrade.full)return ensureFullTextures().then(()=>view(name,options));
 camera.position.fromArray(spec.position);target.fromArray(spec.target||v3(spec.position).add(v3(spec.forward||[0,0,-1])).toArray());
 camera.fov=(spec.yfov??spec.yfovRadians)?THREE.MathUtils.radToDeg(spec.yfov??spec.yfovRadians):spec.fov??39.6;
 lensShift=spec.shiftNDC??spec.verticalLensShiftNDC??4*(spec.shiftY??0);
 activeAspect=spec.aspect??2;stage.style.aspectRatio=String(activeAspect);resize();
 camera.lookAt(target);setProjection();camera.updateMatrixWorld(true);
 cameraMode=spec.cameraMode??(name==='center'?'look':'orbit');
 const origin=new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
 orbitOriginTheta=origin.theta;orbitOriginPhi=origin.phi;
 selected=typeof name==='string'?name:'custom';changed=false;invalidate();
 for(const el of buttons.children)el.setAttribute('aria-pressed',String(el.dataset.view===selected));
 if(options.render)render();
}
for(const [k,s] of Object.entries(presets)){
 const b=document.createElement('button');b.textContent=s.label||k;b.dataset.view=k;
 b.onclick=()=>view(k);buttons.append(b);
}
if(action){const b=document.createElement('button');b.textContent='Open/close book';b.onclick=()=>playBook();buttons.append(b)}
function playBook(){
 if(!action)return false;
 const backwards=action.time>action.getClip().duration/2;
 action.reset();action.time=backwards?action.getClip().duration:0;action.timeScale=backwards?-1:1;action.paused=false;action.play();return true;
}
let last=performance.now(), frameCount=0, lastStat=last, frameTime=[], moved=false;
function invalidate(){dirty=true;if(loopReady&&!manual&&!scheduled){scheduled=true;requestAnimationFrame(loop)}}
let additionalCulled=0,renderSuppressed=0,actualDrawTime=[],gpuFence=null,gpuFenceWaits=0,gpuFenceDisabled=false,gpuFenceSince=0,gpuFenceRecovery=0,gpuFenceStatusSignals=0,lastGpuSubmission=0;
// A dirty view may wait for the most recent real GPU submission, but not
// indefinitely: some drivers never report a non-blocking fence as signalled
// even after their completion call. Recover by completing that one actual
// pending submission before permitting another, rather than accumulating
// an unbounded queue of stale camera frames.
const GPU_FENCE_WATCHDOG_MS=750;
function permitActualGPUFrame(){if(manual||nodeGPU||!config.performanceMode)return true;const gl=renderer.getContext(),now=performance.now();if(gl.isContextLost())return false;
 if(gpuFenceDisabled||!gl.fenceSync){if(lastGpuSubmission&&now-lastGpuSubmission<100)return false;if(lastGpuSubmission){gl.finish();gpuFenceRecovery++}return true;}
 if(gpuFence){const status=gl.getSyncParameter(gpuFence,gl.SYNC_STATUS);if(status===gl.SIGNALED){gpuFenceStatusSignals++;gl.deleteSync(gpuFence);gpuFence=null;return true;}
  const q=gl.clientWaitSync(gpuFence,gl.SYNC_FLUSH_COMMANDS_BIT,0);
  if(q===gl.TIMEOUT_EXPIRED&&now-gpuFenceSince<GPU_FENCE_WATCHDOG_MS){gpuFenceWaits++;return false;}
  if(q===gl.TIMEOUT_EXPIRED||q===gl.WAIT_FAILED){gl.finish();gpuFenceRecovery++;if(q===gl.WAIT_FAILED)gpuFenceDisabled=true;}
  gl.deleteSync(gpuFence);gpuFence=null;
 }return true;
}
function markGPUFrame(){if(manual||nodeGPU||!config.performanceMode)return;const gl=renderer.getContext();if(gl.isContextLost())return;lastGpuSubmission=performance.now();if(gpuFenceDisabled||!gl.fenceSync)return;gpuFence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gpuFenceSince=lastGpuSubmission;if(!gpuFence){gpuFenceDisabled=true;return;}gl.flush();}
function render(){
 const t0=performance.now(),hidden=[];const info=mechanics?.renderInfo?.();
 if(config.performanceMode&&info?.phase==='reader-full'){dirty=false;renderSuppressed++;return;}
 if(treeLOD?.update(camera,{motion:motionResolution,exact:treeExact})){cacheEpoch++;composer?.invalidateOpaque?.();}if(config.performanceMode){camera.updateMatrixWorld(true);perfFrustum.setFromProjectionMatrix(perfMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));for(const r of staticCull){if(r.mesh.visible&&!perfFrustum.intersectsBox(r.box)){r.mesh.visible=false;hidden.push(r.mesh)}}additionalCulled=hidden.length;}
 try{if(composer){const fixed=config.performanceMode&&info&&['hover','dragging','pulling','opening','closing'].includes(info.phase)&&info.staticNode;const roots=fixed?[info.staticNode,info.rigRoot].filter(Boolean):[];composer.render({dynamicRoots:roots,cacheKey:fixed?cacheEpoch+'|'+info.staticNode.uuid:null});}else renderer.render(scene,camera);}finally{for(const o of hidden)o.visible=true;}
 frameTime.push(performance.now()-t0);if(frameTime.length>240)frameTime.shift();frameCount++;dirty=false;markGPUFrame();
}
function loop(t){
 scheduled=false;
 const dt=Math.min(.1,(t-last)/1000);last=t;
 if(mixer&&action?.isRunning()){mixer.update(dt);dirty=true}
 if(mechanics)mechanics.tick(t);const phase=mechanics?.renderInfo?.().phase;
 if(dirty&&!document.hidden&&phase!=='reader-full'&&phase!=='expanding-reader'&&permitActualGPUFrame()){
  if(config.performanceMode&&motionResolution&&lastDrawWall){const elapsed=t-lastDrawWall;actualDrawTime.push(elapsed);if(actualDrawTime.length>120)actualDrawTime.shift();if(elapsed>65)slowDrawStreak++;else slowDrawStreak=Math.max(0,slowDrawStreak-1);if(slowDrawStreak>=3&&activeMotionRatio>.42){activeMotionRatio=Math.max(.42,activeMotionRatio*.86);renderer.setPixelRatio(activeMotionRatio);resize();slowDrawStreak=0;}}lastDrawWall=t;render();
 }else if(dirty&&(phase==='reader-full'||phase==='expanding-reader')){dirty=false;renderSuppressed++;}
 if(t-lastStat>800){const i=renderer.info;stats.textContent=i.render.triangles.toLocaleString()+' tris · '+(i.render.drawCalls??i.render.calls)+' draws';lastStat=t}
 if(!document.hidden&&(dirty||mixer&&action?.isRunning()))invalidate();
}
let dragStart=null;const pointers=new Map;let orbitQualityTimer=0;function orbitMotion(){if(!config.performanceMode)return;clearTimeout(orbitQualityTimer);setMechanicsMotionQuality(true);orbitQualityTimer=setTimeout(()=>{if(!mechanics?.isActive()&&!pointers.size)setMechanicsMotionQuality(false)},180)}
const markChange=()=>{orbitMotion();changed=true;selected='custom';invalidate();for(const b of buttons.children)b.setAttribute('aria-pressed','false');camera.updateMatrixWorld(true)};
function orbit(dx,dy){
 // Original overview stays a grounded look-around. Detail presets use actual
 // orbital translation around the inspected shelf/desk/book, not a flat crop.
 if(cameraMode==='orbit'){
   const s=new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
   s.theta=THREE.MathUtils.clamp(s.theta-dx*.004,orbitOriginTheta-.62,orbitOriginTheta+.62);
   s.phi=THREE.MathUtils.clamp(s.phi-dy*.004,Math.max(.25,orbitOriginPhi-.45),Math.min(2.6,orbitOriginPhi+.45));
   camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(s));
   camera.position.y=Math.max(.3,camera.position.y);
 }else{
   const offset=target.clone().sub(camera.position);const s=new THREE.Spherical().setFromVector3(offset);
   s.theta-=dx*.003;s.phi=THREE.MathUtils.clamp(s.phi+dy*.003,.35,2.45);
   target.copy(camera.position).add(new THREE.Vector3().setFromSpherical(s));
 }
 camera.lookAt(target);markChange();
}
function pan(dx,dy){
 const forward=target.clone().sub(camera.position).normalize(), right=new THREE.Vector3().crossVectors(forward,camera.up).normalize();
 const scale=THREE.MathUtils.clamp(camera.position.distanceTo(target)*.0012,.0007,.009);
 const d=right.multiplyScalar(-dx*scale).add(new THREE.Vector3(0,dy*scale,0));
 camera.position.add(d);target.add(d);camera.lookAt(target);markChange();
}
const ray=new THREE.Raycaster();
const chapterPickMeshes=[];
if(config.bookSelectionQA)loaded.traverse(o=>{if(!o.isMesh)return;for(let n=o;n&&n!==loaded.parent;n=n.parent){if(/^chapter-a[12]-(?:\d\d|ex|trial\d\d)$/.test(n.name)){chapterPickMeshes.push(o);break;}}});
async function choosePhysicalChapter(clientX,clientY){if(!config.bookSelectionQA)return false;const b=renderer.domElement.getBoundingClientRect();ray.setFromCamera(new THREE.Vector2(2*(clientX-b.left)/b.width-1,1-2*(clientY-b.top)/b.height),camera);const hit=ray.intersectObjects(chapterPickMeshes,false)[0];if(!hit)return false;
 let node=hit.object;while(node&&!/^chapter-a[12]-(?:\d\d|ex|trial\d\d)$/.test(node.name))node=node.parent;if(!node)return false;
 const visible=ray.intersectObjects(collisionMeshes,false)[0];if(visible&&visible.distance+0.012<hit.distance)return false;
 const found=Object.entries(manifest.anchors??{}).find(([k,v])=>v.node===node.name);if(!found)return false;const [key,anchor]=found;
 chosenChapter={key,node:node.name,actualHitPoint:hit.point.toArray(),state:'loading exact nearby textures',cameraBefore:camera.position.toArray(),source:'actual physical mesh raycast; no external website navigation'};
 // First checked Awakening book uses the exact authored macro proof pose.
 // Other physical volume selections derive close target from actual spine geometry.
 const dest=key==='act01-ch01'?'hero-book-close':{position:[anchor.position[0],anchor.position[1],anchor.position[2]+1.01],target:anchor.position,yfovRadians:.31,aspect:1.6,verticalLensShiftNDC:0,cameraMode:'orbit'};
 await view(dest,{selectedNode:node.name});chosenChapter={...chosenChapter,state:'ready',cameraAfter:camera.position.toArray(),actualHighImages:textureUpgrade?.audit.activeHighImages??[],preloadBeforeCamera:true};return true;
}

function dolly(delta,texturesPrepared=false){
 if(textureUpgrade?.ensureForCamera&&!texturesPrepared){const v=target.clone().sub(camera.position).normalize(),dest=camera.position.clone().addScaledVector(v,THREE.MathUtils.clamp(delta,-1.4,1.4));pendingDolly=delta;return ensureNearTextures(dest.toArray(),false,{position:dest.toArray(),target:target.toArray(),fovDegrees:camera.fov,aspect:camera.aspect}).then(ok=>{if(ok&&pendingDolly!==null){const d=pendingDolly;pendingDolly=null;dolly(d,true)}});}
 if(delta>0&&textureUpgrade&&!textureUpgrade.ensureForCamera&&!textureUpgrade.full){pendingDolly=delta;return ensureFullTextures().then(()=>{if(pendingDolly!==null){const d=pendingDolly;pendingDolly=null;dolly(d)}});}
 const f=target.clone().sub(camera.position);let dist=f.length();f.normalize();
 let n=THREE.MathUtils.clamp(delta,-1.4,1.4);
 if(n>0){ray.set(camera.position,f);const h=ray.intersectObjects(collisionMeshes,false).find(x=>x.distance>.04);if(h)n=Math.min(n,Math.max(0,h.distance-.12));}
 camera.position.addScaledVector(f,n);if(cameraMode!=='orbit')target.addScaledVector(f,n);else camera.lookAt(target);
 camera.position.y=THREE.MathUtils.clamp(camera.position.y,.25,4.8);
 markChange();
}
const canvas=renderer.domElement;
const restingPixelRatio=Math.min(window.devicePixelRatio||1,config.pixelRatioCap||1.5);
let motionResolution=false,activeMotionRatio=Math.min(restingPixelRatio,config.motionPixelRatio??.56);let lastDrawWall=0,slowDrawStreak=0;
function getPose(){return {position:camera.position.toArray(),target:target.toArray(),fov:camera.fov,lensShift,aspect:activeAspect,cameraMode}}
function getCenterPose(){const p=presets.center;return {position:[...p.position],target:[...p.target],fov:THREE.MathUtils.radToDeg(p.yfovRadians??p.yfov??.691111),lensShift:p.verticalLensShiftNDC??(p.shiftY??0)*4,aspect:window.innerWidth<=620?stage.clientWidth/Math.max(1,stage.clientHeight):p.aspect??2,cameraMode:'look'}}
function applyMechanicsPose(p){camera.position.fromArray(p.position);target.fromArray(p.target);camera.fov=p.fov;lensShift=p.lensShift??0;activeAspect=window.innerWidth<=620?stage.clientWidth/Math.max(1,stage.clientHeight):p.aspect??2;cameraMode=p.cameraMode??'orbit';camera.lookAt(target);setProjection();camera.updateMatrixWorld(true);invalidate();}
async function preloadMechanicsApproach(selectedNode,p){if(trialPromotions?.isTrialNode(selectedNode))await trialPromotions.ensureTrialAtlas();if(!textureUpgrade?.ensureForCamera)return true;const donor=trialPromotions?.donorNodeFor(selectedNode);const ok=await textureUpgrade.ensureForCamera({position:p.position,target:p.target,fovDegrees:p.fov,aspect:p.aspect,selectedNode,alsoSelectedNodes:donor?[donor]:[]});cacheEpoch++;composer?.invalidateOpaque?.();invalidate();return ok;}
async function resetMechanicsOverview(){if(textureUpgrade?.resetOverview)await textureUpgrade.resetOverview();cacheEpoch++;composer?.invalidateOpaque?.();invalidate();}
function setMechanicsMotionQuality(on){if(!config.mechanicsAdaptiveMotion||motionResolution===on)return;motionResolution=on;composer?.setMotion?.(on);if(!manual){renderer.setPixelRatio(on?activeMotionRatio:restingPixelRatio);resize();}if(!on){slowDrawStreak=0;lastDrawWall=0;}invalidate();}
// Source physical compositor already has the actual opaque scene depth.
// A temporary reading-state dim is applied to scene depth behind the selected
// book, not to camera projection, source geometry or every material shader.
function setReadingRoomDim(v,bookRoot=null){
 let cutoff=0;if(bookRoot){camera.updateMatrixWorld(true);bookRoot.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(bookRoot);for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z])cutoff=Math.max(cutoff,-new THREE.Vector3(x,y,z).applyMatrix4(camera.matrixWorldInverse).z);cutoff+=.035}
 composer?.setReadingDim?.(v,cutoff);invalidate();
}
const hoverLighting=new WeakMap();
function setMechanicsHoverLight(node,value){
 let h=hoverLighting.get(node);if(value<=0){if(!h)return;for(const a of h.refs)a.mesh.material=a.original;for(const m of h.clones.values())m.dispose();hoverLighting.delete(node);invalidate();return}
 if(!h){h={refs:[],clones:new Map(),uniform:{value:0}};node.traverse(o=>{if(!o.isMesh)return;const original=o.material,src=Array.isArray(original)?original:[original],out=src.map(m=>{if(h.clones.has(m.uuid))return h.clones.get(m.uuid);const c=m.clone(),prev=m.onBeforeCompile,pk=m.customProgramCacheKey;c.onBeforeCompile=function(shader,r){prev?.call(m,shader,r);shader.uniforms.uHoverBookFill=h.uniform;shader.fragmentShader='uniform float uHoverBookFill;\n'+shader.fragmentShader;shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>','outgoingLight += diffuseColor.rgb * uHoverBookFill * (0.35 + 0.65 * max(0.0,dot(normal,normalize(vViewPosition))));\n#include <opaque_fragment>')};c.customProgramCacheKey=()=> (pk?.call(m)||'')+'|temporary-hover-book-only-fill';c.needsUpdate=true;h.clones.set(m.uuid,c);return c});h.refs.push({mesh:o,original});o.material=Array.isArray(original)?out:out[0]});hoverLighting.set(node,h)}
 h.uniform.value=value;invalidate();
}
// Focus-only exposure correction for the actual cabinet recess receivers.
// No selected book, veneer/frame, map, source light or idle room is changed.
let focusedInterior=null;
function setFocusedInteriorLight(act){
 if(focusedInterior?.act===act)return;cacheEpoch++;composer?.invalidateOpaque?.();
 if(focusedInterior){for(const r of focusedInterior.refs)r.mesh.material=r.original;for(const m of focusedInterior.clones.values())m.dispose();focusedInterior=null}
 if(!act){invalidate();return}
 const side=act==='ACT I'?'Left':'Right',state={act,refs:[],clones:new Map()};
 loaded.traverse(o=>{if(!o.isMesh)return;let parent=o,match=false;while(parent){if(parent.name.startsWith('Room_Front'+side+'Wood_')){match=true;break}parent=parent.parent}if(!match)return;const original=o.material,src=Array.isArray(original)?original:[original];let changed=false;
  const next=src.map(m=>{if(!m.name.toLowerCase().includes('actual interior cabinet shadow diffuse'))return m;changed=true;if(state.clones.has(m.uuid))return state.clones.get(m.uuid);const c=m.clone(),prev=m.onBeforeCompile,pk=m.customProgramCacheKey;c.onBeforeCompile=function(shader,r){prev?.call(m,shader,r);shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>','#include <opaque_fragment>\ngl_FragColor.rgb *= .80;')};c.customProgramCacheKey=()=> (pk?.call(m)||'')+'|isolated-focus-recess-80-percent';c.needsUpdate=true;state.clones.set(m.uuid,c);return c});if(changed){state.refs.push({mesh:o,original});o.material=Array.isArray(original)?next:next[0]}
 });focusedInterior=state;invalidate();
}
function setShelfStage(active){if(!active)setFocusedInteriorLight(null);stage.classList.toggle('shelf-focus',!!active);const b=stage.getBoundingClientRect();activeAspect=active?b.width/Math.max(1,b.height):(window.innerWidth<=620?b.width/Math.max(1,b.height):2);resize();camera.updateMatrixWorld(true);invalidate();return activeAspect}
function prepareRigLighting(bookRoot,chapterName){const old=bookRoot.name;bookRoot.name=chapterName;const rigConfig={...config,provenOccludedDirectLights:{},materialColorResponse:{},materialNormalScale:{},materialLocalBounce:{}};if(config.sourceLinkedLights)assignSourceLightMasks(bookRoot,manifest,realLights,renderer,rigConfig,nodeGPU);bookRoot.name=old;const native=getNativeLUT();if(native&&!nodeGPU){const seen=new Set();bookRoot.traverse(o=>{if(!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material]){if(seen.has(m.uuid))continue;seen.add(m.uuid);const prev=m.onBeforeCompile,pk=m.customProgramCacheKey;m.onBeforeCompile=function(shader,r){prev?.call(this,shader,r);shader.uniforms.uNativeBlenderAgX={value:native.texture}};m.customProgramCacheKey=function(){return (pk?.call(this)||'')+'|actual-articulated-native-agx'};m.needsUpdate=true}})}const fill={value:0};const dynamicMats=new Set();bookRoot.traverse(o=>{if(o.isMesh)for(const m of Array.isArray(o.material)?o.material:[o.material])dynamicMats.add(m)});for(const m of dynamicMats){if(!m.isMeshStandardMaterial&&!m.isMeshPhysicalMaterial)continue;const prev=m.onBeforeCompile,pk=m.customProgramCacheKey;m.onBeforeCompile=function(shader,r){prev?.call(this,shader,r);shader.uniforms.uReadBookFill=fill;shader.fragmentShader='uniform float uReadBookFill;\n'+shader.fragmentShader;shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>','outgoingLight += diffuseColor.rgb * uReadBookFill * (0.30 + 0.70 * max(0.0, dot(normal,normalize(vViewPosition))));\n#include <opaque_fragment>')};m.customProgramCacheKey=function(){return (pk?.call(this)||'')+'|isolated-review-facing-fill'};m.needsUpdate=true}const release=()=>{for(const m of dynamicMats)m.dispose()};release.setFill=v=>{fill.value=v;invalidate()};return release}
if(config.mechanics)mechanics=await createLibraryMechanics({THREE,scene,root:loaded,camera,canvas,stage,manifest,gltfLoader,collisionMeshes,getPose,getCenterPose,applyPose:applyMechanicsPose,preloadApproach:preloadMechanicsApproach,resetOverview:resetMechanicsOverview,setMotionQuality:setMechanicsMotionQuality,prepareRigLighting,setRoomDim:setReadingRoomDim,setShelfStage,setBookHighlight:setMechanicsHoverLight,setFocusedInteriorLight,invalidate,trialPromotions,materialResolver:(name,sel)=>trialPromotions?.resolveMaterial(name,sel)??null});
canvas.addEventListener('pointerleave',()=>mechanics?.pointerLeave());
canvas.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('pointerdown',e=>{if(mechanics?.pointerDown(e))return;canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});dragStart={x:e.clientX,y:e.clientY};});
canvas.addEventListener('pointermove',e=>{
 if(mechanics?.pointerMove(e))return;
 if(!pointers.has(e.pointerId))return;
 const old=pointers.get(e.pointerId);let dx=e.clientX-old.x,dy=e.clientY-old.y;
 if(pointers.size===2){const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)[1];const before=Math.hypot(old.x-other.x,old.y-other.y),after=Math.hypot(e.clientX-other.x,e.clientY-other.y);dolly((after-before)*.007);}
 else if(e.shiftKey||e.altKey||e.buttons===2)pan(dx,dy);else orbit(dx,dy);
 pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
});
for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,e=>{if(mechanics?.pointerUp(e))return;const st=dragStart;pointers.delete(e.pointerId);dragStart=null;if(config.performanceMode&&!pointers.size&&!mechanics?.isActive()){clearTimeout(orbitQualityTimer);setMechanicsMotionQuality(false)}if(ev==='pointerup'&&st&&pointers.size===0&&Math.hypot(e.clientX-st.x,e.clientY-st.y)<4&&config.bookSelectionQA&&!mechanics)choosePhysicalChapter(e.clientX,e.clientY).catch(err=>{status.hidden=false;status.textContent=err.message;console.error(err)});});
canvas.addEventListener('wheel',e=>{e.preventDefault();if(mechanics&&!mechanics.canOrbit())return;dolly(-e.deltaY*.004)}, {passive:false});
canvas.addEventListener('keydown',e=>{
 if(mechanics?.keydown(e))return;
 if(e.key==='Escape'||e.key==='Home'){view('center');e.preventDefault()}
 else if(e.key==='ArrowLeft'){orbit(-12,0);e.preventDefault()}
 else if(e.key==='ArrowRight'){orbit(12,0);e.preventDefault()}
 else if(e.key==='ArrowUp'){dolly(.12);e.preventDefault()}
 else if(e.key==='ArrowDown'){dolly(-.12);e.preventDefault()}
});
function details(){
 const gl=!nodeGPU?renderer.getContext():null,ext=gl?.getExtension('WEBGL_debug_renderer_info');
 const adapter=nodeGPU?renderer.backend.device?.adapterInfo:null;
 const device=gl?(ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)):adapter?JSON.stringify(adapter):actualBackend;
 const cameraPose={position:camera.position.toArray(),target:target.toArray(),mode:cameraMode,fov:camera.fov,lensShift,cameraMatrix:camera.projectionMatrix.toArray()};
 const sorted=[...frameTime].sort((a,b)=>a-b);
 return {asset:relative(baseModel,config.asset?configURL:relative(config.manifest??'./')),meshes:meshCount,geometryCount:geometries.size,materials:materials.size,
       triangles:composer?.sceneDrawAudit?.triangles??renderer.info.render.triangles,drawCalls:composer?.sceneDrawAudit?.drawCalls??renderer.info.render.drawCalls??renderer.info.render.calls,textures:renderer.info.memory.textures,textureMax:renderer.capabilities?.maxTextureSize??renderer.backend?.device?.limits?.maxTextureDimension2D??null,
       pixelRatio:renderer.getPixelRatio(),resolution:renderer.getDrawingBufferSize(new THREE.Vector2()).toArray(),textureAudit:textureAudit(),loadMS:modelLoadMS,frames:frameCount,
       actualTrialPromotion:trialPromotions?.audit??null,treeLOD:treeLOD?.audit??null,performanceRuntime:{onDemand:true,gpuFenceBackpressure:!manual&&!!config.performanceMode,gpuFenceWaits,gpuFenceRecovery,gpuFenceStatusSignals,gpuFenceDriverFallback:gpuFenceDisabled,gpuFenceWatchdogMS:GPU_FENCE_WATCHDOG_MS,additionalExactAABBCulled:additionalCulled,renderSuppressedWhileReader:renderSuppressed,motionPixelRatio:activeMotionRatio,actualRenderedIntervalMs:actualDrawTime,cacheEpoch,manual},frameSubmitMS:sorted.length?{median:sorted[Math.floor(sorted.length*.5)],p95:sorted[Math.floor(sorted.length*.95)]}:null,
       renderer:device,backend:actualBackend,requestedBackend:requested,three:THREE.REVISION,exposure:renderer.toneMappingExposure,camera:cameraPose,
       bakedLightmaps:bakedLightmaps.records,projectedRadiance:false,physicalBloom:!!config.physicalBloom&&!config.physicalVolumes,physicalVolumes:composer?.volumeAudit??null,ktxActualDeviceSupport:ktxLoader?.workerConfig??null,textureUpgrade:textureUpgrade?.audit??null,chosenChapter,sourceLightAudit,nativeColorAudit,canopyDensityAudit,contactAudit,mechanics:mechanics?.state()||null};
}
window.mechanics=mechanics;window.inspector={ready:false,renderCount:()=>frameCount,ensureFullTextures,setMotionQuality:setMechanicsMotionQuality,setTreeExact(v){treeExact=!!v;cacheEpoch++;composer?.invalidateOpaque?.();invalidate()},setScatterScale(v){composer?.setScatterScale?.(v);invalidate()},setOcclusionEnabled(v){sourceLightAudit.setOcclusionEnabled(v);cacheEpoch++;composer?.invalidateOpaque?.();invalidate()},async finish(){if(renderer.backend?.device)await renderer.backend.device.queue.onSubmittedWorkDone();else renderer.getContext?.().finish();return true},view,details,render,orbit,pan,dolly,playBook,async compile(){if(!composer)await renderer.compileAsync(scene,camera);return true},setPhysicalVolumes(v){if(!composer?.setEnabled)throw Error('Physical volume path unavailable');composer.setEnabled(!!v);invalidate()},setBakedActive(v){bakedLightmaps.setActive(!!v);composer?.invalidateOpaque?.();invalidate()},setSourceSpecularScales(v){if(!sourceLightAudit)throw Error('No actual source-light audit');sourceLightAudit.setFactors(v);composer?.invalidateOpaque?.();invalidate()},model:loaded,scene,camera,presets,anchors:manifest.anchors,choosePhysicalChapter};
await view(qp.get('view') in presets?qp.get('view'):'center',{render:false});status.hidden=true;window.inspector.ready=true;
if(shadow)renderer.shadowMap.needsUpdate=true;
invalidate();if(!manual){loopReady=true;invalidate();if(textureUpgrade&&!textureUpgrade.ensureForCamera)setTimeout(()=>ensureFullTextures().catch(e=>{status.hidden=false;status.textContent=e.message}),1000);}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)invalidate()});
console.info('ROOM_MODEL_READY',meshCount,geometries.size,materials.size,modelLoadMS);
