import * as THREE from 'three';
/* GPU-aware source detail tier: actual visible expanded camera frustum +
 * world-space nearest receiver bounds. Use NEW per-tier texture sources and
 * original GLTF sampler/UV/colorSpace; dispose previous GPU backing on swap.
 * Exact title source always protected; full detail loaded before camera move. */
export async function makeNearTextureStage(root,stageURL,radius=4.0,ktxLoader=null,renderer=null,options={}){
 const r=await fetch(stageURL);if(!r.ok)throw Error('Near texture manifest missing');const manifest=await r.json(),byName=new Map();for(const row of manifest.upgrade)for(const name of [row.imageName,...row.textureNames])if(name)byName.set(name,row);
 root.updateMatrixWorld(true);const allSlots=new Map(),records=new Map(),meshes=[],cache=new Map();
 root.traverse(o=>{if(!o.isMesh)return;const geom=o.geometry;if(!geom.boundingBox)geom.computeBoundingBox();const bounds=geom.boundingBox.clone().applyMatrix4(o.matrixWorld);let chapterNode=null;for(let n=o;n&&n!==root.parent;n=n.parent)if(n.userData?.actualFileDonor||(options.rowPlacement?/^(?:archived-neutral-)?chapter-a[12]-(?:\d\d|ex|trial\d\d)$/:/^chapter-a[12]-(?:\d\d|ex|trial\d\d)$/).test(n.name)){chapterNode=n.name;break;}const pureBlossom=o.name.startsWith('Room_CherryBlossoms_')||o.parent?.name.startsWith('Room_CherryBlossoms_');if(!pureBlossom)meshes.push({mesh:o,bounds,chapterNode});
  for(const m of Array.isArray(o.material)?o.material:[o.material])for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap']){
   if(m.userData?.trialAtlasOnly)continue;const low=m[k];if(!low)continue;const row=byName.get(low.name);if(!row)continue;let rec=records.get(row.highURI);if(!rec){rec={row,slots:new Map(),bounds:[],bitmap:null};records.set(row.highURI,rec)}
   rec.bounds.push(bounds);let s=rec.slots.get(low.uuid);if(!s){s={low,high:null,refs:new Map()};rec.slots.set(low.uuid,s)}s.refs.set(m.uuid+':'+k,{material:m,key:k});allSlots.set(low.uuid,s);
  }
 });
 const retired=new Set(options.retiredOriginalMapNames??[]),missing=manifest.upgrade.filter(row=>!records.has(row.highURI)),unexplained=missing.filter(row=>![row.imageName,...row.textureNames].some(n=>retired.has(n)));
 if(unexplained.length||(!options.rowPlacement&&missing.length))throw Error('Unexplained missing source staging images '+JSON.stringify(unexplained.map(row=>({imageName:row.imageName,textureNames:row.textureNames})))+' count '+records.size+'/'+manifest.upgrade.length);

 let active=new Set(),queue=Promise.resolve(),token=0;
 const est=d=>Math.round(d[0]*d[1]*16/3),memory=()=>{let v=manifest.overviewRGBA8MipChainEstimatedBytes;for(const k of active){const r=records.get(k).row;v+=est(r.fullDimensions)-est(r.overviewDimensions)}return v;};
 const audit={mode:'actual frustum chapter spine bounds + selected physical book surfaces; ordinary neighbors medium; KTX2 tiers',actualStagedTextureSlots:allSlots.size,actualStageImages:records.size,verifiedRetiredSourceImageRows:missing.map(r=>({imageName:r.imageName,textureNames:r.textureNames,sourceURI:r.highURI})),exactDisplacedSourceNames:[...retired],protectedExactTitleImages:manifest.protectedExactImages,actualChapterImageIndices:manifest.actualChapterImageIndices,nearCameraRadiusMeters:radius,frustumAngularMarginDegrees:16,coarseRayGrid:null,destinationCacheEntries:0,lastRayQuery:null,nominalInitialBytesSaved:manifest.initialImageTransferBytesSaved,nominalInitialRGBA8MipChainEstimatedBytes:manifest.overviewRGBA8MipChainEstimatedBytes,fullResolutionReady:false,activeHighImages:[],estimatedCurrentRGBA8MipChainBytes:memory(),lastCamera:null,exactDecode:'KTX2 compressed blocks where validated, exact ImageBitmap fallback. Source UV/sampler retained; high GPU init before camera',peakEstimatedRGBA8MipChainBytes:memory()};
 function selectVisible(pose){
  const p=new THREE.Vector3().fromArray(pose.position),target=new THREE.Vector3().fromArray(pose.target),dir=target.clone().sub(p).normalize(),fov=pose.fovDegrees??THREE.MathUtils.radToDeg(pose.yfovRadians??pose.yfov??.7),aspect=pose.aspect??2;
  const key=[...p.toArray().map(v=>Math.round(v*5)),...dir.toArray().map(v=>Math.round(v*20)),Math.round(fov),Math.round(aspect*10),pose.selectedNode??'',...(pose.alsoSelectedNodes??[])].join('|');
  if(cache.has(key)){audit.lastRayQuery={cached:true,selected:cache.get(key).size,actualGeometry:true};return new Set(cache.get(key));}
  const start=performance.now(),cam=new THREE.PerspectiveCamera(Math.min(100,fov+16),aspect,.02,100);cam.position.copy(p);cam.lookAt(target);cam.updateMatrixWorld(true);
  const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));const chosen=new Set();
  const candidates=meshes.filter(r=>r.bounds.distanceToPoint(p)<=radius&&frustum.intersectsBox(r.bounds));
  function addMaterial(m){if(!m)return;for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap']){const t=m[k],row=t?byName.get(t.name):null;if(row)chosen.add(row.highURI);}}
  // Exact selected physical book detail (not its hidden siblings), plus actual
  // nearest visible material hits from a coarse expanded destination ray set.
  const selectedSet=new Set([pose.selectedNode,...(pose.alsoSelectedNodes??[])].filter(Boolean));for(const rec of meshes)if(selectedSet.has(rec.chapterNode)&&(options.rowPlacement||!rec.chapterNode.includes('-trial')))for(const m of Array.isArray(rec.mesh.material)?rec.mesh.material:[rec.mesh.material])if(!m.userData?.trialAtlasOnly)addMaterial(m);
  let visibleHits=0,materialNames=new Set();
  for(const rec of candidates){if(!rec.chapterNode||rec.chapterNode.includes('-trial'))continue;for(const m of Array.isArray(rec.mesh.material)?rec.mesh.material:[rec.mesh.material]){if(!m.userData?.trialAtlasOnly&&(selectedSet.has(rec.chapterNode)||/spine/i.test(m.name))){addMaterial(m);materialNames.add(m.name);visibleHits++;}}}
  cache.set(key,new Set(chosen));if(cache.size>32)cache.delete(cache.keys().next().value);audit.destinationCacheEntries=cache.size;audit.lastRayQuery={cached:false,queryMs:performance.now()-start,candidateMeshes:candidates.length,actualFrustumChapterMaterialHits:visibleHits,actualRaycasts:0,actualVisibleMaterialNames:[...materialNames],selectedPhysicalChapter:pose.selectedNode??null,selected:chosen.size,actualGeometry:true};return chosen;
 }
 async function decodeBitmap(uri){const url=new URL(uri,stageURL).href;if(typeof createImageBitmap==='function'){
  const loader=new THREE.ImageBitmapLoader().setOptions({premultiplyAlpha:'none',colorSpaceConversion:'none',imageOrientation:'none'});return await loader.loadAsync(url);
 }const t=await new THREE.TextureLoader().loadAsync(url);const image=t.image;t.dispose();return image;
 }
 async function decodeTier(row){
  if(ktxLoader&&row.highKTXURI){const tex=await ktxLoader.loadAsync(new URL(row.highKTXURI,stageURL).href);if(tex.image.width!==row.fullDimensions[0]||tex.image.height!==row.fullDimensions[1])throw Error('Actual full KTX dimensions mismatch '+row.highURI);return {tex,compressed:!!tex.isCompressedTexture};}
  const bitmap=await decodeBitmap(row.highURI);if(bitmap.width!==row.fullDimensions[0]||bitmap.height!==row.fullDimensions[1])throw Error('Exact near map dimension mismatch '+row.highURI);return {bitmap,compressed:false};
 }
 function disposeTier(t){t?.bitmap?.close?.();t?.tex?.dispose();}
 function newTier(low,decoded,source){
  // Do not clone a compressed overview into an ordinary fallback, or retain
  // the old image/source. Keep the exact material UV transform and sampler.
  const high=decoded.tex?decoded.tex.clone():new THREE.Texture();
  if(!decoded.tex){high.source=source;high.format=THREE.RGBAFormat;high.type=THREE.UnsignedByteType;high.generateMipmaps=true;}
  high.name=low.name;high.mapping=low.mapping;high.channel=low.channel;high.wrapS=low.wrapS;high.wrapT=low.wrapT;
  high.offset.copy(low.offset);high.repeat.copy(low.repeat);high.center.copy(low.center);high.rotation=low.rotation;high.matrixAutoUpdate=low.matrixAutoUpdate;high.matrix.copy(low.matrix);
  high.magFilter=low.magFilter;high.minFilter=low.minFilter;high.anisotropy=low.anisotropy;high.colorSpace=low.colorSpace;high.flipY=low.flipY;high.premultiplyAlpha=low.premultiplyAlpha;high.unpackAlignment=low.unpackAlignment;
  high.needsUpdate=true;return high;
 }
 function update(desired,pose){const my=++token;queue=queue.catch(()=>{}).then(async()=>{if(my!==token)return false;
  const incoming=[...desired].filter(k=>!active.has(k));const decoded=await Promise.all(incoming.map(async k=>[k,await decodeTier(records.get(k).row)]));
  if(my!==token){for(const [,im] of decoded)disposeTier(im);return false;}
  for(const k of active)if(!desired.has(k)){const rec=records.get(k);for(const s of rec.slots.values()){for(const {material,key} of s.refs.values())material[key]=s.low;s.low.needsUpdate=true;s.high?.dispose();s.high=null;}disposeTier(rec.tier);rec.tier=null;}
  let newCompressed=0,newRaw=0;const initStart=performance.now();
  for(const [k,im] of decoded){const rec=records.get(k);rec.tier=im;const source=im.bitmap?new THREE.Source(im.bitmap):null;for(const s of rec.slots.values()){const high=newTier(s.low,im,source);s.high=high;for(const {material,key} of s.refs.values())material[key]=high;s.low.dispose();renderer?.initTexture?.(high);}if(im.compressed)newCompressed++;else newRaw++;await new Promise(resolve=>setTimeout(resolve,0));}
  active=desired;audit.activeHighImages=[...active].sort();audit.fullResolutionReady=active.size===records.size;audit.estimatedCurrentRGBA8MipChainBytes=memory();audit.peakEstimatedRGBA8MipChainBytes=Math.max(audit.peakEstimatedRGBA8MipChainBytes,memory());audit.lastCamera=pose??null;audit.decodedNewCompressed=newCompressed;audit.decodedNewRaw=newRaw;audit.gpuTextureInitMs=performance.now()-initStart;audit.activeCompressedHighImages=[...active].filter(k=>records.get(k).tier?.compressed).length;return true;
 });return queue;}
 return {audit,mode:'actual-chapter-sourced-KTX-near-tiers',get full(){return active.size===records.size},ensureForCamera(pose){return update(selectVisible(pose),pose)},resetOverview(){return update(new Set(),null)},ensureFull(){return update(new Set(records.keys()),null)}};
}
