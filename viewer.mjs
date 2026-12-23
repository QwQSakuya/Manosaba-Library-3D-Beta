import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { attachLightmaps } from './lightmaps.mjs?v=row23';
import {buildSourceLights,assignSourceLightMasks} from './source-lights.mjs';
import {applyNativeAgX,getNativeLUT} from './native-agx.mjs';
import {createLibraryMechanics} from './mechanics.mjs?v=row23';
import {createCameraSafety,angleAround,dollyStep} from './camera-safety.mjs?v=row23';
import {shelfDollyStep,boundShelfPanDelta} from './continuous-camera-path.mjs?v=row23';
import {createMotionQualityController} from './motion-quality-controller.mjs?v=row23';

const stage=document.getElementById('stage'), status=document.getElementById('status'),
      buttons=document.getElementById('buttons'), stats=document.getElementById('stats');
// Network progress from FileLoader can be decoded bytes divided by an
// encoded HTTP Content-Length on Safari. Never present that as overall room
// progress. Report real loader phases/completed resources and baked maps.
const startup=window.__manosabaStartup={phase:'configuration',complete:false,error:null,startedAt:performance.now(),history:[],assets:{loaded:0,total:0},lightmaps:{loaded:0,total:0},rootTransfer:null};
function bootStage(phase,label,detail={}){if(startup.complete)return;const elapsedMS=Math.round(performance.now()-startup.startedAt);if(startup.phase!==phase||!startup.history.length)startup.history.push({phase,elapsedMS});startup.phase=phase;startup.label=label;Object.assign(startup,detail);status.hidden=false;status.textContent=label;}
function bootError(error){if(startup.complete)return;startup.error=String(error?.message??error??'Unknown resource error').slice(0,200);status.hidden=false;status.textContent='Could not finish '+startup.phase.replaceAll('-',' ')+' · '+startup.error;}
window.addEventListener('error',e=>{if(e instanceof ErrorEvent)bootError(e.message);else if(e.target?.tagName==='SCRIPT')bootError('A required script could not load');},true);
window.addEventListener('unhandledrejection',e=>bootError(e.reason));
bootStage('configuration','Preparing library…');
const qp=new URLSearchParams(location.search);
const manual=qp.get('manual')==='1';
const configURL= new URL(qp.get('config')||'./baseline.json?v=row23',location.href);
const json=async(url)=>{const r=await fetch(url);if(!r.ok)throw Error('HTTP '+r.status+' '+url);return r.json()};
const relative=(p,b=configURL)=>new URL(p,b).href;

const config=await json(configURL).catch(e=>{bootError(e);throw e});
const quality=qp.get('quality'),touchDevice=/iPad|iPhone|iPod|Android/i.test(navigator.userAgent)||(navigator.maxTouchPoints>0&&/Macintosh/i.test(navigator.userAgent)),mobileStartup=!!config.mobileStartupAsset&&(quality==='mobile'||(quality!=='desktop'&&touchDevice));
if(mobileStartup){config.asset=config.mobileStartupAsset;config.assetWithoutKTX=config.mobileStartupRawAsset;config.treeLOD=false;}
startup.geometryTier=mobileStartup?'precomputed-source-mobile-tree':'original-full-source-with-adaptive-tree';
const manifest=config.manifest? await json(relative(config.manifest)): config;
const cameraSafety=createCameraSafety(await json(new URL('./actual-camera-envelopes.json',import.meta.url)));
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
renderer.domElement.addEventListener('webglcontextlost',()=>{startup.contextLost=true;status.hidden=false;status.textContent='Graphics context lost · reload this tab to retry';});
const camera=new THREE.PerspectiveCamera(39.6,2,.025,100), target=new THREE.Vector3(0,1.31,-12);
if(nodeGPU)camera.coordinateSystem=renderer.coordinateSystem;
let lensShift=.032, selected='center', changed=false, dirty=true, cameraMode='look',activeAspect=2;let scheduled=false,loopReady=false,cacheEpoch=0;
let orbitOriginTheta=0,orbitOriginPhi=Math.PI/2;let composer=null,mechanics=null;let manualCameraEpoch=0,manualTextureTimer=0;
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
const roomManager=new THREE.LoadingManager();
roomManager.onStart=(url,loaded,total)=>{if(startup.phase==='room-assets')bootStage('room-assets','Loading and decoding room assets · '+loaded+'/'+total,{assets:{loaded,total}});};
roomManager.onProgress=(url,loaded,total)=>{if(startup.phase==='room-assets')bootStage('room-assets','Loading and decoding room assets · '+loaded+'/'+total,{assets:{loaded,total}});};
roomManager.onLoad=()=>{if(startup.phase==='room-assets')bootStage('room-assets','Finishing geometry and texture decoding…');};
roomManager.onError=url=>{startup.lastAssetError=String(url).split('/').pop();};
bootStage('decoders','Preparing 3D and texture decoders…');
const gltfLoader=new GLTFLoader(roomManager); const {MeshoptDecoder}=await import('three/addons/libs/meshopt_decoder.module.js'); gltfLoader.setMeshoptDecoder(MeshoptDecoder);
let ktxLoader=null;if(config.ktxTextures){const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js');ktxLoader=new KTX2Loader(roomManager).setTranscoderPath(new URL('vendor/examples/jsm/libs/basis/',import.meta.url).href).setWorkerLimit(2);ktxLoader.detectSupport(renderer);if(config.assetWithoutKTX&&!Object.values(ktxLoader.workerConfig).some(Boolean)){ktxLoader.dispose();ktxLoader=null;}else gltfLoader.setKTX2Loader(ktxLoader);}

const baseModel=(!ktxLoader&&config.assetWithoutKTX)?config.assetWithoutKTX:(config.asset??manifest.asset);
if(!baseModel)throw Error('No model specified');
const markT0=performance.now();
bootStage('room-assets','Downloading room geometry and surface materials…');
const loading = await gltfLoader.loadAsync(relative(baseModel, config.asset?configURL:relative(config.manifest??'./')),p=>{
 startup.rootTransfer={loaded:p.loaded,reportedTotal:p.total,encodedLengthMismatch:p.total>0&&p.loaded>p.total};
 // This callback measures only the root GLTF manifest, not the room.
 // Real LoadingManager resource counts continue once its dependencies start.
 if(startup.phase==='room-assets'&&startup.assets.total<=1)bootStage('room-assets','Reading room model…');
}).catch(e=>{bootError(e);throw e});
loaded=loading.scene;scene.add(loaded);
if(config.repairShelfJoints){const {repairShelfJoints}=await import('./shelf-joint-fix.mjs');repairShelfJoints(loaded);}
bootStage('source-lighting','Preparing room lighting…');
const contactAudit={sourceDerivativeClearance:manifest.actualContactRecess??[],runtimeV17SlabHack:false};
const canopyDensityAudit={actualFlowerExport:manifest.actualFlowerExport,legacyDensityApproximation:false};
const sourceLightAudit=config.sourceLinkedLights?assignSourceLightMasks(loaded,manifest,realLights,renderer,config,nodeGPU):null;
bootStage('lightmaps','Loading room lighting maps…');
const bakedLightmaps=await attachLightmaps(loaded,(config.lightmaps??manifest.lightmaps??[]).map(e=>!ktxLoader&&e.exactUncompressedTexture?{...e,texture:e.exactUncompressedTexture}:e),config.lightmaps?configURL:new URL(config.manifest??'./',configURL),renderer,nodeGPU,realLights,ktxLoader,({loaded,total})=>bootStage('lightmaps','Room lighting maps · '+loaded+'/'+total,{lightmaps:{loaded,total}}));
bootStage('color','Preparing original room colour…');
const nativeColorAudit=config.nativeColorLUT?await applyNativeAgX(loaded,renderer,manifest,nodeGPU):{mode:'Three.js AgX approximation',native:false};
bootStage('shelves','Preparing physical bookshelves…');
let rowNavigation=null;
if(config.rowPlacement){const {promoteActualRows}=await import('./row-runtime/row-promotions-cell.mjs');trialPromotions=await promoteActualRows(loaded,manifest,{ktxLoader,renderer,runtimeManifestURL:'./row-runtime-cell-manifest-hybrid.json'});const {createRowNavigation}=await import('./row-navigation.mjs');rowNavigation=createRowNavigation(await json(relative('./row-navigation-data.json')));}
else if(config.expandedTrials){const {promoteActualTrials}=await import('./trial-promotions.mjs');trialPromotions=await promoteActualTrials(loaded,manifest,{ktxLoader,renderer});}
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
bootStage('detail','Preparing detailed geometry…');
if(config.performanceMode&&config.treeLOD!==false){const {createTreeLOD}=await import('./tree-lod-v32.mjs');treeLOD=await createTreeLOD(loaded,camera,config.treeLODOptions??{});}
if(config.nearTextureStageManifest){const {makeNearTextureStage}=await import(config.performanceMode?'./near-texture-stage-v6.mjs?v=row23':(config.ktxNearStageNarrow||config.mechanicsNearNarrow)?'./near-texture-stage-v5.mjs':config.ktxNearStage?'./near-texture-stage-v4.mjs':config.nearTextureVisibleRays?'./near-texture-stage-v3.mjs':config.nearTextureFrustum?'./near-texture-stage-v2.mjs':'./near-texture-stage.mjs');textureUpgrade=await makeNearTextureStage(loaded,relative(config.nearTextureStageManifest),config.nearTextureRadius??4.0,ktxLoader,renderer,{rowPlacement:!!rowNavigation,retiredOriginalMapNames:trialPromotions?.audit?.retiredOriginalMapNames??[]});}
else if(config.stagedTextureManifest){const {makeTextureStage}=await import('./staged-textures.mjs');textureUpgrade=await makeTextureStage(loaded,relative(config.stagedTextureManifest));}
// After the first visible frame, normal motion and texture promotion stream
// silently. Deliberate shelf/preset navigation may show a delayed single
// status only when actually blocked, and never flashes for quick requests.
let materialNoticeEpoch=0;
async function quietMaterialWait(work,{blocking=false,label='Preparing selected detail…'}={}){
 if(!startup.complete){bootStage('overview','Preparing overview materials…');return work();}
 const notice=blocking?++materialNoticeEpoch:0;let shown=false,failed=false;
 const timer=blocking?setTimeout(()=>{if(notice===materialNoticeEpoch&&!startup.contextLost){status.textContent=label;status.hidden=false;shown=true;}},1200):null;
 try{return await work();}
 catch(error){failed=true;console.warn('Room detail streaming failed',error);if(blocking&&notice===materialNoticeEpoch&&!startup.contextLost){status.textContent='Could not prepare the selected detail · try again';status.hidden=false;}return false;}
 finally{if(timer!==null)clearTimeout(timer);if(shown&&!failed&&notice===materialNoticeEpoch&&!startup.contextLost)status.hidden=true;invalidate();}
}
async function ensureFullTextures(options={}){if(!textureUpgrade||textureUpgrade.full)return true;const ok=await quietMaterialWait(()=>textureUpgrade.ensureFull(),options);return ok!==false;}
async function ensureNearTextures(position,reset=false,pose=null,options={}){if(!textureUpgrade?.ensureForCamera)return true;const request=config.nearTextureFrustum?(pose??{position,target:target.toArray(),fovDegrees:camera.fov,aspect:camera.aspect}):position;return quietMaterialWait(()=>reset?textureUpgrade.resetOverview():textureUpgrade.ensureForCamera(request),options);}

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
 if(textureUpgrade?.ensureForCamera&&!options.texturesPrepared)return ensureNearTextures(spec.position,name==='center',{...spec,position:spec.position,target:spec.target??target.toArray(),selectedNode:options.selectedNode??null},{blocking:startup.complete&&name!=='center',label:'Preparing selected view…'}).then(ok=>ok?view(name,{...options,texturesPrepared:true}):false);
 if(name!=='center'&&textureUpgrade&&!textureUpgrade.ensureForCamera&&!textureUpgrade.full)return ensureFullTextures().then(()=>view(name,options));
 manualCameraEpoch++;pendingDolly=null;clearTimeout(manualTextureTimer);
 if(!cameraSafety.isSafe(spec.position))throw Error('Unsafe source camera preset');
 camera.position.fromArray(spec.position);target.fromArray(spec.target||v3(spec.position).add(v3(spec.forward||[0,0,-1])).toArray());
 camera.fov=(spec.yfov??spec.yfovRadians)?THREE.MathUtils.radToDeg(spec.yfov??spec.yfovRadians):spec.fov??39.6;
 lensShift=spec.shiftNDC??spec.verticalLensShiftNDC??4*(spec.shiftY??0);
 activeAspect=spec.aspect??2;stage.style.aspectRatio=String(activeAspect);resize();
 camera.lookAt(target);setProjection();camera.updateMatrixWorld(true);
 cameraMode=spec.cameraMode??(name==='center'?'look':'orbit');
 refreshOrbitOrigin();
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
 frameTime.push(performance.now()-t0);if(frameTime.length>240)frameTime.shift();frameCount++;dirty=false;markGPUFrame();if(!startup.complete){startup.complete=true;startup.phase='ready';startup.finishedMS=Math.round(performance.now()-startup.startedAt);startup.history.push({phase:'ready',elapsedMS:startup.finishedMS});status.hidden=true;}
}
function loop(t){
 scheduled=false;
 const dt=Math.min(.1,(t-last)/1000);last=t;
 if(mixer&&action?.isRunning()){mixer.update(dt);dirty=true}
 if(mechanics)mechanics.tick(t);const phase=mechanics?.renderInfo?.().phase;
 if(dirty&&!document.hidden&&phase!=='reader-full'&&phase!=='expanding-reader'&&permitActualGPUFrame()){
  if(config.performanceMode&&motionResolution){if(lastDrawWall){const elapsed=t-lastDrawWall;actualDrawTime.push(elapsed);if(actualDrawTime.length>120)actualDrawTime.shift();}const learned=motionQuality.observe(t);if(learned.changed){activeMotionRatio=learned.ratio;renderer.setPixelRatio(activeMotionRatio);resize();}}lastDrawWall=t;render();
 }else if(dirty&&(phase==='reader-full'||phase==='expanding-reader')){dirty=false;renderSuppressed++;}
 if(t-lastStat>800){const i=renderer.info;stats.textContent=i.render.triangles.toLocaleString()+' tris · '+(i.render.drawCalls??i.render.calls)+' draws';lastStat=t}
 if(!document.hidden&&(dirty||mixer&&action?.isRunning()))invalidate();
}
let dragStart=null;const pointers=new Map;let orbitQualityTimer=0;function orbitMotion(){if(!config.performanceMode)return;clearTimeout(orbitQualityTimer);setMechanicsMotionQuality(true);orbitQualityTimer=setTimeout(()=>{if(!mechanics?.isActive()&&!pointers.size)setMechanicsMotionQuality(false)},180)}
const markChange=()=>{manualCameraEpoch++;pendingDolly=null;orbitMotion();changed=true;selected='custom';invalidate();for(const b of buttons.children)b.setAttribute('aria-pressed','false');camera.updateMatrixWorld(true);const back=document.getElementById('library-return');if(back&&isCameraOffCenter())back.hidden=false;queueManualNearTexture();};
function refreshOrbitOrigin(){const s=new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));orbitOriginTheta=s.theta;orbitOriginPhi=s.phi;}
function isCameraOffCenter(){const home=getCenterPose(),cp=new THREE.Vector3().fromArray(home.position),cf=new THREE.Vector3().fromArray(home.target).sub(cp).normalize(),f=target.clone().sub(camera.position).normalize();return camera.position.distanceTo(cp)>.012||f.dot(cf)<.9999;}
function recoverIfTrapped(){if(cameraSafety.isSafe(camera.position.toArray()))return false;const home=getCenterPose();applyMechanicsPose(home);if(mechanics)mechanics.close().catch(()=>{});return true;}
function manualAllowed(){return !mechanics||mechanics.canOrbit();}
function focusedCameraLimits(){return mechanics?.cameraLimits?.()??null;}
function queueManualNearTexture(){if(!textureUpgrade?.ensureForCamera&&!rowNavigation)return;clearTimeout(manualTextureTimer);manualTextureTimer=setTimeout(()=>{if(!manualAllowed())return;const p=getPose();if(rowNavigation){const n=mechanics?.nearbyRowNode?.();(n?trialPromotions.ensureRowAtlasForNode(n):Promise.resolve(trialPromotions.resetRowOverview?.())).catch(()=>{}).finally(invalidate);}if(textureUpgrade?.ensureForCamera)ensureNearTextures(p.position,false,{position:p.position,target:p.target,fovDegrees:p.fov,aspect:p.aspect}).catch(()=>{});},180);}

function safeEye(to,sliding=true){const result=cameraSafety.constrain(camera.position.toArray(),to.toArray(),{slide:sliding});return new THREE.Vector3().fromArray(result.position);}
function orbit(dx,dy){
 if(!manualAllowed()||recoverIfTrapped())return;
 if(cameraMode==='orbit'){
   const s=new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
   s.theta=THREE.MathUtils.clamp(angleAround(s.theta,orbitOriginTheta)-dx*.004,orbitOriginTheta-.62,orbitOriginTheta+.62);
   s.phi=THREE.MathUtils.clamp(s.phi-dy*.004,Math.max(.25,orbitOriginPhi-.45),Math.min(2.6,orbitOriginPhi+.45));
   const proposed=target.clone().add(new THREE.Vector3().setFromSpherical(s));
   const p=safeEye(proposed,false),lim=focusedCameraLimits();if(p.distanceTo(target)<(lim?.minDistance??.35)-1e-5)return;camera.position.copy(p);
 }else{
   const offset=target.clone().sub(camera.position);const s=new THREE.Spherical().setFromVector3(offset);
   s.theta-=dx*.003;s.phi=THREE.MathUtils.clamp(s.phi+dy*.003,.35,2.45);
   target.copy(camera.position).add(new THREE.Vector3().setFromSpherical(s));
 }
 camera.lookAt(target);markChange();
}
function pan(dx,dy){
 if(!manualAllowed()||recoverIfTrapped())return;
 const forward=target.clone().sub(camera.position).normalize(),right=new THREE.Vector3().crossVectors(forward,camera.up).normalize();
 const ratio=THREE.MathUtils.clamp(camera.position.distanceTo(target)*.0012,.0007,.009);
 const raw=right.multiplyScalar(-dx*ratio).add(new THREE.Vector3(0,dy*ratio,0));const d=new THREE.Vector3().fromArray(boundShelfPanDelta(target.toArray(),raw.toArray(),focusedCameraLimits()));
 const p=safeEye(camera.position.clone().add(d)),actual=p.clone().sub(camera.position);
 camera.position.copy(p);target.add(actual);camera.lookAt(target);markChange();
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
 if(!manualAllowed()||recoverIfTrapped()||!Number.isFinite(delta))return;
 const f=target.clone().sub(camera.position),dist=f.length();if(dist<1e-8)return;f.normalize();
 const n=cameraMode==='orbit'?shelfDollyStep(delta,dist,focusedCameraLimits()):dollyStep(delta,dist,false),dest=safeEye(camera.position.clone().addScaledVector(f,n),false),actual=dest.clone().sub(camera.position);
 if(actual.lengthSq()<1e-9)return;
 // Never let an asynchronous texture completion move the camera after the user's gesture.
 // Resident overview maps remain visible, exact nearby maps are staged silently once settled.
 camera.position.copy(dest);if(cameraMode!=='orbit')target.add(actual);camera.lookAt(target);markChange();
 if(delta>0&&textureUpgrade&&!textureUpgrade.ensureForCamera&&!textureUpgrade.full)ensureFullTextures().catch(()=>{});
}
const canvas=renderer.domElement;
const restingPixelRatio=Math.min(window.devicePixelRatio||1,config.pixelRatioCap||1.5);
const motionQuality=createMotionQualityController(restingPixelRatio,{desired:config.motionPixelRatio??1.05,floor:config.motionPixelRatioFloor??.45});
let motionResolution=false,activeMotionRatio=motionQuality.ratio;let lastDrawWall=0;
function getPose(){return {position:camera.position.toArray(),target:target.toArray(),fov:camera.fov,lensShift,aspect:activeAspect,cameraMode}}
function getCenterPose(){const p=presets.center;return {position:[...p.position],target:[...p.target],fov:THREE.MathUtils.radToDeg(p.yfovRadians??p.yfov??.691111),lensShift:p.verticalLensShiftNDC??(p.shiftY??0)*4,aspect:window.innerWidth<=620?stage.clientWidth/Math.max(1,stage.clientHeight):p.aspect??2,cameraMode:'look'}}
function applyMechanicsPose(p){manualCameraEpoch++;pendingDolly=null;clearTimeout(manualTextureTimer);if(!cameraSafety.isSafe(p.position))throw Error('Unsafe camera path endpoint');camera.position.fromArray(p.position);target.fromArray(p.target);camera.fov=p.fov;lensShift=p.lensShift??0;activeAspect=window.innerWidth<=620?stage.clientWidth/Math.max(1,stage.clientHeight):p.aspect??2;cameraMode=p.cameraMode??'orbit';refreshOrbitOrigin();camera.lookAt(target);setProjection();camera.updateMatrixWorld(true);invalidate();}
async function preloadMechanicsApproach(selectedNode,p,options={}){const ok=await quietMaterialWait(async()=>{if(rowNavigation)await trialPromotions.ensureRowAtlasForNode(selectedNode);else if(trialPromotions?.isTrialNode(selectedNode))await trialPromotions.ensureTrialAtlas();if(!textureUpgrade?.ensureForCamera)return true;const donor=trialPromotions?.donorNodeFor(selectedNode);return textureUpgrade.ensureForCamera({position:p.position,target:p.target,fovDegrees:p.fov,aspect:p.aspect,selectedNode,alsoSelectedNodes:[...new Set([donor,rowNavigation?trialPromotions?.actualRowSourceGroup(selectedNode):null].filter(Boolean))]});},{blocking:options.blocking===true,label:'Preparing selected bookshelf…'});cacheEpoch++;composer?.invalidateOpaque?.();invalidate();return ok;}
async function resetMechanicsOverview(){if(rowNavigation)await trialPromotions.resetRowOverview?.();if(textureUpgrade?.resetOverview)await textureUpgrade.resetOverview();cacheEpoch++;composer?.invalidateOpaque?.();invalidate();}
function setMechanicsMotionQuality(on){if(!config.mechanicsAdaptiveMotion||motionResolution===on)return;motionResolution=on;composer?.setMotion?.(on);activeMotionRatio=on?motionQuality.start():motionQuality.end();lastDrawWall=0;if(!manual){renderer.setPixelRatio(on?activeMotionRatio:restingPixelRatio);resize();}invalidate();}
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
bootStage('navigation','Preparing shelf navigation…');
if(config.mechanics)mechanics=await createLibraryMechanics({THREE,scene,root:loaded,camera,canvas,stage,manifest,rowNavigation,gltfLoader,collisionMeshes,getPose,getCenterPose,applyPose:applyMechanicsPose,isCameraOffCenter,cameraSafety,preloadApproach:preloadMechanicsApproach,resetOverview:resetMechanicsOverview,setMotionQuality:setMechanicsMotionQuality,prepareRigLighting,setRoomDim:setReadingRoomDim,setShelfStage,setBookHighlight:setMechanicsHoverLight,setFocusedInteriorLight,invalidate,trialPromotions,materialResolver:(name,sel)=>trialPromotions?.resolveMaterial(name,sel)??null});
canvas.addEventListener('pointerleave',()=>mechanics?.pointerLeave());
canvas.addEventListener('contextmenu',e=>e.preventDefault());
const touchContacts=new Map();let pinchSession=false;
canvas.addEventListener('pointerdown',e=>{
 if(e.pointerType==='touch'){
  touchContacts.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(touchContacts.size>=2&&(pinchSession||mechanics?.cancelPendingForPinch?.()||!mechanics&&manualAllowed())){
   pinchSession=true;dragStart=null;pointers.clear();for(const [id,v] of touchContacts){pointers.set(id,{...v});try{canvas.setPointerCapture(id)}catch{}}e.preventDefault();return;
  }
 }
 if(!pointers.size&&mechanics?.pointerDown(e))return;if(!manualAllowed()||recoverIfTrapped())return;try{canvas.setPointerCapture(e.pointerId)}catch{}pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});dragStart={x:e.clientX,y:e.clientY};
});
canvas.addEventListener('pointermove',e=>{
 if(touchContacts.has(e.pointerId))touchContacts.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(!pointers.has(e.pointerId)){mechanics?.pointerMove(e);return;}
 if(!manualAllowed())return;
 const old=pointers.get(e.pointerId);let dx=e.clientX-old.x,dy=e.clientY-old.y;
 if(pointers.size===2){const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)[1];const before=Math.hypot(old.x-other.x,old.y-other.y),after=Math.hypot(e.clientX-other.x,e.clientY-other.y);dolly((after-before)*.007);}
 else if(!pinchSession){if(e.shiftKey||e.altKey||e.buttons===2)pan(dx,dy);else orbit(dx,dy);}
 pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
});
for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,e=>{const wasManual=pointers.has(e.pointerId),wasPinch=pinchSession;const st=dragStart;touchContacts.delete(e.pointerId);pointers.delete(e.pointerId);if(!touchContacts.size)pinchSession=false;dragStart=null;if(!wasManual&&!wasPinch&&mechanics?.pointerUp(e))return;if(config.performanceMode&&!pointers.size&&!mechanics?.isActive()){clearTimeout(orbitQualityTimer);setMechanicsMotionQuality(false)}if(ev==='pointerup'&&!wasPinch&&st&&pointers.size===0&&Math.hypot(e.clientX-st.x,e.clientY-st.y)<4&&config.bookSelectionQA&&!mechanics)choosePhysicalChapter(e.clientX,e.clientY).catch(err=>{status.hidden=false;status.textContent=err.message;console.error(err)});});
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
       actualTrialPromotion:trialPromotions?.audit??null,actualShelfJointRepair:loaded.userData.shelfJointRepair??null,actualRowPlacement:rowNavigation?{active:rowNavigation.byKey.size,cabinets:rowNavigation.byCabinet.size}:null,treeLOD:treeLOD?.audit??null,performanceRuntime:{onDemand:true,gpuFenceBackpressure:!manual&&!!config.performanceMode,gpuFenceWaits,gpuFenceRecovery,gpuFenceStatusSignals,gpuFenceDriverFallback:gpuFenceDisabled,gpuFenceWatchdogMS:GPU_FENCE_WATCHDOG_MS,additionalExactAABBCulled:additionalCulled,renderSuppressedWhileReader:renderSuppressed,motionPixelRatio:activeMotionRatio,restingPixelRatio,adaptiveMotionQuality:motionQuality.snapshot(),geometryTier:startup.geometryTier,actualRenderedIntervalMs:actualDrawTime,cacheEpoch,manual},frameSubmitMS:sorted.length?{median:sorted[Math.floor(sorted.length*.5)],p95:sorted[Math.floor(sorted.length*.95)]}:null,
       renderer:device,backend:actualBackend,requestedBackend:requested,three:THREE.REVISION,exposure:renderer.toneMappingExposure,camera:cameraPose,
       bakedLightmaps:bakedLightmaps.records,projectedRadiance:false,physicalBloom:!!config.physicalBloom&&!config.physicalVolumes,physicalVolumes:composer?.volumeAudit??null,ktxActualDeviceSupport:ktxLoader?.workerConfig??null,textureUpgrade:textureUpgrade?.audit??null,chosenChapter,sourceLightAudit,nativeColorAudit,canopyDensityAudit,contactAudit,mechanics:mechanics?.state()||null};
}
window.mechanics=mechanics;window.inspector={ready:false,renderCount:()=>frameCount,ensureFullTextures,setMotionQuality:setMechanicsMotionQuality,setTreeExact(v){treeExact=!!v;cacheEpoch++;composer?.invalidateOpaque?.();invalidate()},setScatterScale(v){composer?.setScatterScale?.(v);invalidate()},setOcclusionEnabled(v){sourceLightAudit.setOcclusionEnabled(v);cacheEpoch++;composer?.invalidateOpaque?.();invalidate()},async finish(){if(renderer.backend?.device)await renderer.backend.device.queue.onSubmittedWorkDone();else renderer.getContext?.().finish();return true},view,details,render,orbit,pan,dolly,playBook,async compile(){if(!composer)await renderer.compileAsync(scene,camera);return true},setPhysicalVolumes(v){if(!composer?.setEnabled)throw Error('Physical volume path unavailable');composer.setEnabled(!!v);invalidate()},setBakedActive(v){bakedLightmaps.setActive(!!v);composer?.invalidateOpaque?.();invalidate()},setSourceSpecularScales(v){if(!sourceLightAudit)throw Error('No actual source-light audit');sourceLightAudit.setFactors(v);composer?.invalidateOpaque?.();invalidate()},model:loaded,scene,camera,presets,anchors:manifest.anchors,choosePhysicalChapter};
bootStage('overview','Preparing the room view…');
await view(qp.get('view') in presets?qp.get('view'):'center',{render:false});bootStage('first-frame','Rendering the first room view…');window.inspector.ready=true;
if(shadow)renderer.shadowMap.needsUpdate=true;
invalidate();if(!manual){loopReady=true;invalidate();if(textureUpgrade&&!textureUpgrade.ensureForCamera)setTimeout(()=>ensureFullTextures().catch(e=>{status.hidden=false;status.textContent=e.message}),1000);}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)invalidate()});
console.info('ROOM_MODEL_READY',meshCount,geometries.size,materials.size,modelLoadMS);
