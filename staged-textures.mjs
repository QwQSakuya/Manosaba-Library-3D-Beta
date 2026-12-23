import * as THREE from 'three';
/* Optional physically exact high texture swap BEFORE entering any macro view.
 * Do not replace image/texture colorSpace, wrapping, UV transform, sampler,
 * channel or mip filtering settings. All real chapter maps stay high initially. */
export async function makeTextureStage(root,stageURL){
 const r=await fetch(stageURL);if(!r.ok)throw Error('Staged texture manifest missing');const manifest=await r.json();
 const byName=new Map();for(const row of manifest.upgrade)for(const name of [row.imageName,...row.textureNames])if(name)byName.set(name,row);
 const slots=new Map();root.traverse(o=>{if(!o.isMesh)return;for(const m of (Array.isArray(o.material)?o.material:[o.material]))for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap']){
  const t=m[k];if(!t||slots.has(t.uuid))continue;const row=byName.get(t.name);if(row)slots.set(t.uuid,{texture:t,row});
 }});
 if(manifest.upgrade.length&&!slots.size)throw Error('Overview texture names did not resolve actual authored texture slots');
 const matched=new Set([...slots.values()].map(s=>s.row.highURI));if(matched.size!==manifest.upgrade.length)throw Error('Not all staged maps resolve live texture slots: '+matched.size+' / '+manifest.upgrade.length);
 let pending=null,full=false;
 return {get full(){return full},audit:{actualStagedTextureSlots:slots.size,actualStageImages:matched.size,protectedExactChapterImages:manifest.protectedExactImages,nominalInitialBytesSaved:manifest.fullAssetByteSavingsBeforeUpgrade,fullResolutionReady:false},async ensureFull(){
  if(full)return true;if(pending)return pending;const self=this;
  pending=(async()=>{const loader=new THREE.TextureLoader(),images=new Map();await Promise.all([...slots.values()].map(async({row})=>{
   if(!images.has(row.highURI))images.set(row.highURI,loader.loadAsync(new URL(row.highURI,stageURL).href));
   const t=await images.get(row.highURI);if(t.image.width!==row.fullDimensions[0]||t.image.height!==row.fullDimensions[1])throw Error('High source map dimensions mismatch '+row.highURI);
  }));
  // All replacements decoded first; update the underlying textures as one batch.
  for(const {texture,row} of slots.values()){const high=await images.get(row.highURI);texture.image=high.image;texture.needsUpdate=true;high.dispose();}
  full=true;self.audit.fullResolutionReady=true;return true;})().catch(e=>{pending=null;throw e});return pending;
 }};
}
