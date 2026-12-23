import * as THREE from 'three';
/* Actual full-tier map selection based on real receiver geometry world bounds.
 * The original high-tier payload is never resampled/deleted. Only initial
 * overview uses independent lower texture files. Upgrade all nearby material
 * slots atomically BEFORE the camera approaches; demote distant textures. */
export async function makeNearTextureStage(root,stageURL,radius=4.0){
 const r=await fetch(stageURL);if(!r.ok)throw Error('Near texture manifest missing');const manifest=await r.json();
 const byName=new Map();for(const row of manifest.upgrade)for(const name of [row.imageName,...row.textureNames])if(name)byName.set(name,row);
 root.updateMatrixWorld(true);const slots=new Map(),records=new Map();
 root.traverse(o=>{if(!o.isMesh)return;const g=o.geometry;if(!g.boundingBox)g.computeBoundingBox();const bounds=g.boundingBox.clone().applyMatrix4(o.matrixWorld);for(const m of Array.isArray(o.material)?o.material:[o.material])for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap']){
  const t=m[k];if(!t)continue;const row=byName.get(t.name);if(!row)continue;
  let z=records.get(row.highURI);if(!z){z={row,slots:new Map(),bounds:[],high:null};records.set(row.highURI,z)}
  z.bounds.push(bounds);if(!z.slots.has(t.uuid))z.slots.set(t.uuid,{texture:t,lowImage:t.image});slots.set(t.uuid,t);
 }});
 if(records.size!==manifest.upgrade.length)throw Error('Not all near-stage maps resolve actual live slots '+records.size+'/'+manifest.upgrade.length);
 let active=new Set(),queue=Promise.resolve(),token=0;
 const estimate=(d)=>Math.round(d[0]*d[1]*16/3),estimateCurrent=()=>{
  let x=manifest.overviewRGBA8MipChainEstimatedBytes;for(const key of active){const a=records.get(key).row;x+=estimate(a.fullDimensions)-estimate(a.overviewDimensions)}return x;
 };
 const audit={actualStagedTextureSlots:slots.size,actualStageImages:records.size,protectedExactTitleImages:manifest.protectedExactImages,actualChapterImageIndices:manifest.actualChapterImageIndices,nearCameraRadiusMeters:radius,nominalInitialBytesSaved:manifest.initialImageTransferBytesSaved,nominalInitialRGBA8MipChainEstimatedBytes:manifest.overviewRGBA8MipChainEstimatedBytes,fullResolutionReady:false,activeHighImages:[],estimatedCurrentRGBA8MipChainBytes:estimateCurrent(),lastCamera:null};
 function desiredNear(position){const p=new THREE.Vector3().fromArray(position),desired=new Set();for(const [k,z] of records)if(z.bounds.some(b=>b.distanceToPoint(p)<=radius))desired.add(k);return desired;}
 function update(desired,pos){const my=++token;queue=queue.catch(()=>{}).then(async()=>{
  // If a later camera destination came while network was pending, skip stale request;
  // callers still keep old camera until their pending upgrade resolves.
  if(my!==token)return false;const loader=new THREE.TextureLoader();const incoming=[...desired].filter(k=>!active.has(k));const decoded=await Promise.all(incoming.map(async k=>{const z=records.get(k),h=await loader.loadAsync(new URL(z.row.highURI,stageURL).href);if(h.image.width!==z.row.fullDimensions[0]||h.image.height!==z.row.fullDimensions[1])throw Error('Actual high map size mismatch '+k);return [k,h];}));
  if(my!==token){for(const [k,h] of decoded)h.dispose();return false;}
  // Apply all target high maps only after complete decoding. Release distant
  // high-tier GPU backing through texture update and drop its CPU image ref.
  for(const k of active){if(desired.has(k))continue;const rec=records.get(k);for(const {texture,lowImage} of rec.slots.values()){texture.image=lowImage;texture.needsUpdate=true;}rec.high?.dispose();rec.high=null;}
  for(const [k,h] of decoded){const rec=records.get(k);rec.high=h;for(const {texture} of rec.slots.values()){texture.image=h.image;texture.needsUpdate=true;}}
  active=desired;audit.activeHighImages=[...active].sort();audit.fullResolutionReady=active.size===records.size;audit.estimatedCurrentRGBA8MipChainBytes=estimateCurrent();audit.lastCamera=pos??null;return true;
 });return queue;}
 return {audit,mode:'actual-near-source-tiers',get full(){return active.size===records.size},ensureForCamera(position){return update(desiredNear(position),position)},resetOverview(){return update(new Set(),null)},ensureFull(){return update(new Set(records.keys()),null)}};
}
