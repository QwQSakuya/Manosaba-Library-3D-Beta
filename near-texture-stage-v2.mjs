import * as THREE from 'three';
/* GPU-aware source detail tier: actual visible expanded camera frustum +
 * world-space nearest receiver bounds. Use NEW per-tier texture sources and
 * original GLTF sampler/UV/colorSpace; dispose previous GPU backing on swap.
 * Exact title source always protected; full detail loaded before camera move. */
export async function makeNearTextureStage(root,stageURL,radius=4.0){
 const r=await fetch(stageURL);if(!r.ok)throw Error('Near texture manifest missing');const manifest=await r.json(),byName=new Map();for(const row of manifest.upgrade)for(const name of [row.imageName,...row.textureNames])if(name)byName.set(name,row);
 root.updateMatrixWorld(true);const allSlots=new Map(),records=new Map();
 root.traverse(o=>{if(!o.isMesh)return;const geom=o.geometry;if(!geom.boundingBox)geom.computeBoundingBox();const bounds=geom.boundingBox.clone().applyMatrix4(o.matrixWorld);
  for(const m of Array.isArray(o.material)?o.material:[o.material])for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap']){
   const low=m[k];if(!low)continue;const row=byName.get(low.name);if(!row)continue;let rec=records.get(row.highURI);if(!rec){rec={row,slots:new Map(),bounds:[],bitmap:null};records.set(row.highURI,rec)}
   rec.bounds.push(bounds);let s=rec.slots.get(low.uuid);if(!s){s={low,high:null,refs:new Map()};rec.slots.set(low.uuid,s)}s.refs.set(m.uuid+':'+k,{material:m,key:k});allSlots.set(low.uuid,s);
  }
 });
 if(records.size!==manifest.upgrade.length)throw Error('Not all source staging images resolve actual material slots '+records.size+'/'+manifest.upgrade.length);
 let active=new Set(),queue=Promise.resolve(),token=0;
 const est=d=>Math.round(d[0]*d[1]*16/3),memory=()=>{let v=manifest.overviewRGBA8MipChainEstimatedBytes;for(const k of active){const r=records.get(k).row;v+=est(r.fullDimensions)-est(r.overviewDimensions)}return v;};
 const audit={mode:'expanded actual camera frustum + physical mesh distances',actualStagedTextureSlots:allSlots.size,actualStageImages:records.size,protectedExactTitleImages:manifest.protectedExactImages,actualChapterImageIndices:manifest.actualChapterImageIndices,nearCameraRadiusMeters:radius,frustumAngularMarginDegrees:20,nominalInitialBytesSaved:manifest.initialImageTransferBytesSaved,nominalInitialRGBA8MipChainEstimatedBytes:manifest.overviewRGBA8MipChainEstimatedBytes,fullResolutionReady:false,activeHighImages:[],estimatedCurrentRGBA8MipChainBytes:memory(),lastCamera:null,exactDecode:'ImageBitmapLoader matching GLTF no color conversion; new GPU texture source per high tier',peakEstimatedRGBA8MipChainBytes:memory()};
 function selectVisible(pose){const p=new THREE.Vector3().fromArray(pose.position),target=new THREE.Vector3().fromArray(pose.target),fov=pose.fovDegrees??THREE.MathUtils.radToDeg(pose.yfovRadians??pose.yfov??.7),aspect=pose.aspect??2;
  const cam=new THREE.PerspectiveCamera(Math.min(100,fov+20),aspect,.02,100);cam.position.copy(p);cam.lookAt(target);cam.updateMatrixWorld(true);const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));const selected=new Set();
  for(const [k,r] of records)if(r.bounds.some(b=>b.distanceToPoint(p)<=radius&&frustum.intersectsBox(b)))selected.add(k);return selected;
 }
 async function decodeBitmap(uri){const url=new URL(uri,stageURL).href;if(typeof createImageBitmap==='function'){
  const loader=new THREE.ImageBitmapLoader().setOptions({premultiplyAlpha:'none',colorSpaceConversion:'none',imageOrientation:'none'});return await loader.loadAsync(url);
 }const t=await new THREE.TextureLoader().loadAsync(url);const image=t.image;t.dispose();return image;
 }
 function update(desired,pose){const my=++token;queue=queue.catch(()=>{}).then(async()=>{if(my!==token)return false;
  const incoming=[...desired].filter(k=>!active.has(k));const decoded=await Promise.all(incoming.map(async k=>{const r=records.get(k),bitmap=await decodeBitmap(r.row.highURI);if(bitmap.width!==r.row.fullDimensions[0]||bitmap.height!==r.row.fullDimensions[1])throw Error('Exact near map dimension mismatch '+k);return [k,bitmap];}));
  if(my!==token){for(const [,im] of decoded)im.close?.();return false;}
  // Release GPU backing of distant high tier before next near upload. The
  // low-tier original image remains available for automatic demotion.
  for(const k of active)if(!desired.has(k)){const rec=records.get(k);for(const s of rec.slots.values()){for(const {material,key} of s.refs.values())material[key]=s.low;s.low.needsUpdate=true;s.high?.dispose();s.high=null;}rec.bitmap?.close?.();rec.bitmap=null;}
  // All exact high images decoded. Create NEW GPU texture source per high
  // image so mip levels/storage cannot remain from the overview allocation.
  for(const [k,bitmap] of decoded){const rec=records.get(k);rec.bitmap=bitmap;const source=new THREE.Source(bitmap);for(const s of rec.slots.values()){const high=s.low.clone();high.source=source;high.needsUpdate=true;s.high=high;for(const {material,key} of s.refs.values())material[key]=high;s.low.dispose();}}
  active=desired;audit.activeHighImages=[...active].sort();audit.fullResolutionReady=active.size===records.size;audit.estimatedCurrentRGBA8MipChainBytes=memory();audit.peakEstimatedRGBA8MipChainBytes=Math.max(audit.peakEstimatedRGBA8MipChainBytes,memory());audit.lastCamera=pose??null;return true;
 });return queue;}
 return {audit,mode:'actual-near-frustum-source-tiers',get full(){return active.size===records.size},ensureForCamera(pose){return update(selectVisible(pose),pose)},resetOverview(){return update(new Set(),null)},ensureFull(){return update(new Set(records.keys()),null)}};
}
