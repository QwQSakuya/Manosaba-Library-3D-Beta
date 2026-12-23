/* Actual 23-volume row navigation. Source V30b geometry, source ordinary donor triangles,
 * UV1 and shader receiver closures preserved. This replaces old M1 trial-promotions ONLY
 * on the isolated row-layout candidate. 12 small KTX2 overview textures at entry;
 * one exact 512x1024 selected-spine cell near current row, one exact 1024 moving cover triplet. */
import * as THREE from 'three';
import {promoteRowVolumes} from './row-volume-promotions.mjs';
import {createRowTitleMaterials} from './row-title-materials.mjs';
const check=(v,m)=>{if(!v)throw Error('Actual row promotion: '+m)};
const getJSON=async (f)=>{const response=await fetch(new URL(f,import.meta.url));check(response.ok,'missing exact '+f);return response.json()};
const matName=m=>(Array.isArray(m)?m[0]:m)?.name??'';
const textureRoles=['color','normal','orm'],tick=()=>new Promise(r=>setTimeout(r,0));
const textureDims=t=>[t.image?.width??t.source?.data?.width??t.mipmaps?.[0]?.width??0,t.image?.height??t.source?.data?.height??t.mipmaps?.[0]?.height??0];
const textureBytes=t=>t.isCompressedTexture?t.mipmaps.reduce((z,m)=>z+(m.data?.byteLength??0),0):Math.ceil(textureDims(t).reduce((a,v)=>a*v,1)*4*4/3);
const byteTriplet=q=>textureRoles.reduce((n,r)=>n+textureBytes(q[r]),0);
function cloneSource(m){const c=m.clone();c.onBeforeCompile=m.onBeforeCompile;c.customProgramCacheKey=m.customProgramCacheKey;c.userData={...m.userData};return c;}
function markDedicated(m){m.userData={...m.userData,trialAtlasOnly:true,actualRowDedicatedAtlas:true};}
function configureTexture(t,rec,role,anisotropy,mode){
 const dims=textureDims(t);check(dims[0]===rec.actualDimensions[0]&&dims[1]===rec.actualDimensions[1],'exact decoded texture dimensions mismatch '+rec.raw+' '+dims);
 t.name='actual-row-material:'+rec.raw;t.colorSpace=role==='color'?THREE.SRGBColorSpace:THREE.NoColorSpace;t.flipY=false;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=!t.isCompressedTexture;t.anisotropy=anisotropy;t.channel=0;
 t.userData={...t.userData,actualRowSourceSHA256:rec.sourceSHA256,actualTierRawSHA256:rec.rawSHA256,actualKTX2SHA256:rec.ktxSHA256,actualLoadMode:mode,actualDimensions:dims,exactUnresampledSource:rec.exactUnresampledSource};t.needsUpdate=true;return t;
}
export async function promoteActualRows(root,manifest,{ktxLoader=null,renderer=null,enabled=true,runtimeManifestURL='./row-runtime-cell-manifest.json'}={}){
 if(!enabled)return null;root.updateMatrixWorld(true);
 const spec=await getJSON(runtimeManifestURL);
 check(spec.actualActiveVolumes===23&&spec.sourceHeroUnaltered&&Object.keys(spec.covers).length===22&&Object.keys(spec.activeSpineCells).length===22,'complete exact runtime map manifest required');
 const [fitted,spineUV,sourceSpine,sourceCover,rigManifest,plan]=await Promise.all([getJSON(spec.geometrySourceRows),getJSON(spec.spineUVSource),getJSON(spec.spineMaterialManifest),getJSON(spec.movingCoverSourceManifest),getJSON(spec.rigManifest),getJSON(spec.rowPlan)]);
 check(Object.keys(fitted.routes).length===22&&Object.keys(spineUV.routes).length===22&&plan.rows.length===23,'exact physical row mapping count differs');
 check(rigManifest.reusableArticulatedGLBSHA256===spec.sourceNativeRigSHA256&&fitted.sourceRigSHA256===spec.sourceNativeRigSHA256,'approved articulation SHA differs');
 const loader=new THREE.TextureLoader(),anisotropy=Math.min(8,renderer?.capabilities?.getMaxAnisotropy?.()??renderer?.getMaxAnisotropy?.()??4);
 const audit={diagnosticIncompleteEncodes:!!spec.diagnosticIncompleteEncodes,exactRawDemandMode:!!spec.exactRawDemandMode,intentionalExactRawCount:0,diagnosticExactRawCount:0,runtimeSourceManifestSHA256:spec.sourceFinalRigManifestSHA256,sourceRigSHA256:spec.sourceNativeRigSHA256,actualActiveBooks:23,initialTextures:[],initialActualGPUMipBytes:0,initialTransferBytes:0,highFamily:null,highFamilyLoads:0,highFamilyReleases:0,highFamilyDiscarded:0,activeHighActualGPUMipBytes:0,peakHighActualGPUMipBytes:0,peakTotalDedicatedGPUMipBytes:0,selectedCover:{loaded:0,released:0,discarded:0,active:null,peakActualGPUMipBytes:0},rawFallbackCount:0,exactSourceAtlasFamilyPerRoute:{},sourceReceiverGroupPerRoute:{},allOriginalPhysicalSourceFilesUnmodified:true};
 const disposed=new WeakSet();
 function disposeMaps(m){if(!m||disposed.has(m))return;disposed.add(m);for(const k of textureRoles)m[k]?.dispose()}
 async function loadRaw(rec,role,mode='raw-fallback'){const t=await loader.loadAsync(new URL(rec.raw,import.meta.url).href);return configureTexture(t,rec,role,anisotropy,mode);}
 async function loadOne(rec,role){
  const verifiedKTX=!!(rec?.KTX2Validated&&rec.ktx&&rec.ktxSHA256),verifiedExactRaw=!!(rec?.raw&&rec.rawSHA256&&rec.exactUnresampledSource&&rec.rawSHA256===rec.sourceSHA256&&!rec.ktx);
  const intentionalRaw=!!(spec.exactRawDemandMode&&rec?.rawOnly&&rec?.rawOnlyVerified===true&&verifiedExactRaw),diagnosticRaw=!!(spec.diagnosticIncompleteEncodes&&rec?.diagnosticRawFallbackOnly&&verifiedExactRaw);
  check(verifiedKTX||intentionalRaw||diagnosticRaw,'unverified selected map record '+role);
  if(intentionalRaw){audit.intentionalExactRawCount++;return loadRaw(rec,role,'raw-demand-exact');}
  if(diagnosticRaw){audit.diagnosticExactRawCount++;return loadRaw(rec,role,'diagnostic-raw-exact');}
  if(ktxLoader&&rec.ktx){let t;try{t=await ktxLoader.loadAsync(new URL(rec.ktx,import.meta.url).href);return configureTexture(t,rec,role,anisotropy,'ktx2');}catch(e){t?.dispose();audit.rawFallbackCount++;return loadRaw(rec,role);}}
  audit.rawFallbackCount++;return loadRaw(rec,role);
 }
 async function loadTriplet(records){
  const done=await Promise.allSettled(textureRoles.map(r=>loadOne(records[r],r))),m={};
  for(let i=0;i<textureRoles.length;i++)if(done[i].status==='fulfilled')m[textureRoles[i]]=done[i].value;
  if(done.some(x=>x.status==='rejected')){disposeMaps(m);throw done.find(x=>x.status==='rejected').reason;}
  try{
   // Stage actual GPU upload, one map per event-loop turn. Never fetch the unused full family.
   for(const r of textureRoles){try{renderer?.initTexture?.(m[r]);}catch(err){if(m[r].userData.actualLoadMode!=='ktx2')throw err;m[r].dispose();audit.rawFallbackCount++;m[r]=await loadRaw(records[r],r);renderer?.initTexture?.(m[r]);}await tick();}
   return m;
  }catch(e){disposeMaps(m);throw e;}
 }
 function tripletRecord(m,records){return textureRoles.map(r=>({role:r,actualDimensions:textureDims(m[r]),actualCompressed:!!m[r].isCompressedTexture,actualMode:m[r].userData.actualLoadMode,actualFormat:m[r].format,actualGPUBytes:textureBytes(m[r]),sourceSHA256:records[r].sourceSHA256,transferBytes:m[r].userData.actualLoadMode==='ktx2'?records[r].ktxBytes:records[r].rawBytes}));}
 check(Object.values(spec.initialMapFamilies).every(q=>textureRoles.every(r=>q[r].KTX2Validated&&q[r].ktx)),'initial low-tier maps must be individually validated KTX2');
 const overview={};try{for(const f of ['dailyV30b','trialB','archiveSpine','archiveCover']){overview[f]=await loadTriplet(spec.initialMapFamilies[f]);const rr=tripletRecord(overview[f],spec.initialMapFamilies[f]);audit.initialTextures.push({family:f,maps:rr});audit.initialActualGPUMipBytes+=byteTriplet(overview[f]);audit.initialTransferBytes+=rr.reduce((n,x)=>n+x.transferBytes,0);}}catch(e){Object.values(overview).forEach(disposeMaps);throw e;}
 check(audit.initialTextures.length===4,'only four low-tier families before actual geometry promotion');
 const replacedSourceMapNames=new Set(),retiredSlots=[];
 const dedicatedKeys=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'];
 for(const [node,rule] of Object.entries(sourceSpine.archiveRoots)){const old=root.getObjectByName(node);check(old,'missing exact pre-neutralized archive source '+node);old.traverse(o=>{if(!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material]){if(m.name!==rule.sourceSpineMaterial&&m.name!==rule.sourceCoverMaterial)continue;for(const slot of dedicatedKeys){const t=m[slot];if(t?.name){replacedSourceMapNames.add(t.name);retiredSlots.push({node,material:m.name,slot,textureName:t.name});}}}});}
 const atlases={...overview},controller=createRowTitleMaterials(root,{manifest:sourceSpine,rigManifest,atlasTextures:atlases});
 // Source original material cache captured before neutralization. Actual static promoted material
 // inherits actual ordinary donor's preassigned physical source receiver/shader closure and UV1.
 const promotion=promoteRowVolumes(root,manifest,{fittedRoutes:fitted,spineUV,titleMaterials:controller.titleMaterials,neutralizeOldRoot:controller.neutralizeOldRoot});
 Object.assign(audit,promotion.audit);audit.archiveNeutralized=controller.archiveAudit;
 const remainingSourceMapNames=new Set();root.traverse(o=>{if(!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material])for(const slot of dedicatedKeys){const t=m[slot];if(t?.name)remainingSourceMapNames.add(t.name);}});
 audit.retiredOriginalMapNames=[...replacedSourceMapNames].filter(n=>!remainingSourceMapNames.has(n)).sort();audit.retiredOriginalMapSlots=retiredSlots.filter(q=>audit.retiredOriginalMapNames.includes(q.textureName));audit.replacedButStillVisibleSourceMapNames=[...replacedSourceMapNames].filter(n=>remainingSourceMapNames.has(n)).sort();

 const routeByKey=new Map(),routeByNode=new Map();
 for(const [node,r] of Object.entries(fitted.routes)){
  routeByKey.set(r.routeKey,node);routeByNode.set(node,r);audit.exactSourceAtlasFamilyPerRoute[node]=r.spineAtlasFamily;audit.sourceReceiverGroupPerRoute[node]=r.sourceGroup;
  const n=root.getObjectByName(node);check(n?.userData.actualRowVolume&&n.userData.sourceReceiverGroup===r.sourceGroup,'actual source group differs '+node);n.traverse(o=>{if(o.isMesh&&matName(o.material)===controller.titleMaterials[node].name)markDedicated(o.material)});
  markDedicated(controller.titleMaterials[node]);
 }
 for(const archived of promotion.audit.oldAuthoredTitlesNeutralized){const n=root.getObjectByName(archived.archive);check(n?.userData.nonselectableArchive,'neutral archive source missing '+archived.archive);n.traverse(o=>{if(o.isMesh&&o.material.userData?.actualNeutralArchive)markDedicated(o.material);});}
 // Older generic near-texture stage deliberately ignores dedicated atlas materials. Physical
 // row source receiver links come from actual group assignment, not obsolete F1 chapter IDs.
 function nodeFor(n){return routeByNode.has(n)?n:routeByKey.get(n)??(n==='chapter-a1-01'||n==='act01-ch01'?'chapter-a1-01':null);}
 function actualRowSourceGroup(n){const key=nodeFor(n);return key==='chapter-a1-01'?'chapter-a1-01':routeByNode.get(key)?.sourceGroup??null;}
 function donorOriginal(n){const key=nodeFor(n);return rigManifest.routes[key]?.originalSourceDailyDonor??key;}
 function donorNodeFor(n){const d=donorOriginal(n);if(!d||d==='chapter-a1-01')return d;return root.getObjectByName('archived-neutral-'+d)?.name??d;}
 function isTrialNode(n){return !!nodeFor(n)?.includes('-trial');}
 const highLoading=new Map();let wantedFamily=null,highResident=null,coverWanted=null,coverResident=null;const coverLoading=new Map();
 function updatePeak(){const n=audit.initialActualGPUMipBytes+(highResident?byteTriplet(highResident.maps):0)+(coverResident?byteTriplet(coverResident.maps):0);audit.peakTotalDedicatedGPUMipBytes=Math.max(audit.peakTotalDedicatedGPUMipBytes,n);}
 function dropHigh(){if(!highResident)return;const {node,family,maps}=highResident;controller.setRowTitleMaps(node,overview[family]);highResident=null;audit.highFamily=null;audit.highCellNode=null;audit.activeHighActualGPUMipBytes=0;audit.highFamilyReleases++;disposeMaps(maps);updatePeak();}
 function resetRowOverview(){wantedFamily=null;dropHigh();return true;}
 function configureCellTextureMaps(maps,rec){const tf=rec.textureTransformGLTFTopOrigin;check(tf.repeat[0]===8&&tf.repeat[1]===2,'exact source crop UV scale mismatch');for(const role of textureRoles){const t=maps[role];t.repeat.set(...tf.repeat);t.offset.set(...tf.offset);t.center.set(0,0);t.rotation=0;t.matrixAutoUpdate=true;t.updateMatrix();t.userData.actualSourceCellCrop=rec.sourceCropBoxPx;}}
 async function ensureRowAtlasForNode(n){
  const node=nodeFor(n);if(!node||node==='chapter-a1-01'){resetRowOverview();return true;}const rec=spec.activeSpineCells[node],family=routeByNode.get(node).spineAtlasFamily;check(rec&&rec.actualSourceAtlasFamily===family,'wrong exact selected cell family '+node);wantedFamily=node;
  if(highResident?.node===node)return true;
  if(highResident)dropHigh();
  let request=highLoading.get(node);if(!request){request=(async()=>{const maps=await loadTriplet(rec.maps);configureCellTextureMaps(maps,rec);return maps;})();highLoading.set(node,request);request.finally(()=>{if(highLoading.get(node)===request)highLoading.delete(node);}).catch(()=>{});}
  const maps=await request;
  if(wantedFamily!==node){if(highResident?.maps!==maps)disposeMaps(maps);audit.highFamilyDiscarded++;return false;}
  if(highResident?.node===node){if(highResident.maps!==maps)disposeMaps(maps);return true;}
  if(highResident)dropHigh();
  controller.setRowTitleMaps(node,maps);highResident={node,family,maps};audit.highFamily=family;audit.highCellNode=node;audit.highFamilyLoads++;audit.activeHighActualGPUMipBytes=byteTriplet(maps);audit.peakHighActualGPUMipBytes=Math.max(audit.peakHighActualGPUMipBytes,audit.activeHighActualGPUMipBytes);audit.actualHighFamilyMaps=tripletRecord(maps,rec.maps);audit.actualSelectedCellCrop=rec.sourceCropBoxPx;audit.actualSelectedCellTextureTransform=rec.textureTransformGLTFTopOrigin;updatePeak();return true;
 }
 async function ensureTrialAtlas(node=null){return node?ensureRowAtlasForNode(node):true;}
 function dropCover(){if(!coverResident)return;const {material,maps}=coverResident;coverResident=null;material.dispose();disposeMaps(maps);audit.selectedCover.released++;audit.selectedCover.active=null;updatePeak();}
 async function ensureTrialCover(n){
  const node=nodeFor(n);if(!node||node==='chapter-a1-01'){coverWanted=null;dropCover();return true;}const rec=spec.covers[node];check(rec,'missing exact selected moving cover '+node);
  coverWanted=node;if(coverResident?.node===node)return true;if(coverResident)dropCover();
  let task=coverLoading.get(node);
  if(!task){task=(async()=>{const donor=controller.sourceMaterial(rec.donorRoomMaterialName,donorOriginal(node));check(donor,'original closed donor material unavailable '+node);const maps=await loadTriplet(rec.maps);return{maps,donor};})();coverLoading.set(node,task);task.finally(()=>{if(coverLoading.get(node)===task)coverLoading.delete(node);}).catch(()=>{});}
  const {maps,donor}=await task;
  if(coverWanted!==node){if(coverResident?.maps!==maps)disposeMaps(maps);audit.selectedCover.discarded++;return false;}
  if(coverResident?.node===node){if(coverResident.maps!==maps)disposeMaps(maps);return true;}
  if(coverResident)dropCover();
  const m=cloneSource(donor);m.name=rec.roomMaterialName;m.map=maps.color;m.normalMap=maps.normal;m.roughnessMap=donor.roughnessMap?maps.orm:null;m.metalnessMap=donor.metalnessMap?maps.orm:null;m.aoMap=donor.aoMap?maps.orm:null;m.emissiveMap=donor.emissiveMap?maps.color:null;m.lightMap=null;m.lightMapIntensity=0;markDedicated(m);m.userData.actualRowMovingCover=node;m.needsUpdate=true;
  coverResident={node,material:m,maps};const bytes=byteTriplet(maps);audit.selectedCover.loaded++;audit.selectedCover.active={node,material:m.name,actualGpuMipBytes:bytes,maps:tripletRecord(maps,rec.maps),sourceSHA256:rec.sourceSHA256};audit.selectedCover.peakActualGPUMipBytes=Math.max(audit.selectedCover.peakActualGPUMipBytes,bytes);updatePeak();return true;
 }
 function releaseTrialCover(n){const node=nodeFor(n);if(coverWanted===node)coverWanted=null;if(coverResident?.node===node)dropCover();}
 function resolveMaterial(name,selection){const node=nodeFor(selection?.routeKey);if(!node||node==='chapter-a1-01')return null;if(coverResident?.node===node&&coverResident.material.name===name)return coverResident.material;return controller.resolveMaterial(name,selection);}
 updatePeak();
 return {audit,plan,rigManifest,ensureTrialAtlas,ensureTrialCover,releaseTrialCover,donorNodeFor,isTrialNode,resolveMaterial,ensureRowAtlasForNode,actualRowSourceGroup,resetRowOverview,sourceMaterial:controller.sourceMaterial};
}
// Compatible named import if the viewer still uses prior function name on isolated row layout.
export {promoteActualRows as promoteActualTrials};
