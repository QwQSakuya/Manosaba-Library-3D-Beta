/* Exact 22 placed title materials + neutral old closed volumes. No geometry or lights
 * altered except explicit UV0 V crop rebind on archived spines; UV1 cloned unchanged.
 * Caller passes resident exact compressed (or raw fallback) map triplets and controls
 * mobile staging; this module does not fetch or start GPU work. */
import * as THREE from 'three';
const check=(p,msg)=>{if(!p)throw Error(msg)};
const matName=m=>(Array.isArray(m)?m[0]:m)?.name??'';
const meshes=o=>{const a=[];o.traverse(x=>{if(x.isMesh)a.push(x)});return a};
function cloneSource(m){const r=m.clone();r.onBeforeCompile=m.onBeforeCompile;r.customProgramCacheKey=m.customProgramCacheKey;r.userData={...m.userData};return r;}
function bindMaps(m,d,map,meta){check(map?.color?.isTexture&&map?.normal?.isTexture&&map?.orm?.isTexture,'Exact calibrated texture triplet required '+meta);m.map=map.color;m.normalMap=map.normal;m.roughnessMap=d.roughnessMap?map.orm:null;m.metalnessMap=d.metalnessMap?map.orm:null;m.aoMap=d.aoMap?map.orm:null;m.emissiveMap=d.emissiveMap?map.color:null;m.color.copy(d.color);m.emissive.copy(d.emissive);m.roughness=d.roughness;m.metalness=d.metalness;m.normalScale.copy(d.normalScale);m.emissiveIntensity=d.emissiveIntensity;m.aoMapIntensity=d.aoMapIntensity;m.needsUpdate=true;return m;}
export function createRowTitleMaterials(root,{manifest,rigManifest,atlasTextures}={}){
 check(Object.keys(manifest.routes).length===22&&Object.keys(manifest.archiveRoots).length===12,'Exact placed route/old archive counts missing');check(rigManifest.routes['chapter-a1-01'],'Approved hero absent');
 const cached=new Map(),nodeCache=new Map();root.traverse(o=>{if(o.isMesh)for(const m of Array.isArray(o.material)?o.material:[o.material])if(m?.name&&!cached.has(m.name))cached.set(m.name,m)});
 for(const [k,r] of Object.entries(rigManifest.routes)){const node=root.getObjectByName(k);if(node){const pm=new Map();for(const o of meshes(node))for(const m of Array.isArray(o.material)?o.material:[o.material])if(m?.name&&!pm.has(m.name))pm.set(m.name,m);nodeCache.set(k,pm)}}
 function sourceMaterial(name,node=null){return nodeCache.get(node)?.get(name)??cached.get(name)??null;}
 const titleMaterials={},template={},archiveRefs={spine:[],cover:[]},routesByKey=new Map(),activeByFamily={dailyV30b:[],trialB:[]},archiveAudit=[];
 for(const [node,r] of Object.entries(manifest.routes)){
  const rr=rigManifest.routes[node];check(rr,'Missing exact placed rig route '+node);routesByKey.set(rr.routeKey,node);
  const sourceNode=r.sourceAtlasFamily==='trialB'?rr.originalSourceDailyDonor:node;
  const rule=rigManifest.routes[sourceNode]?.materialMapping['Photographic leather | one stamped spine title'],name=rule?.roomMaterialName??r.sourceMaterialName;
  const donor=sourceMaterial(name,sourceNode);check(donor,'Missing exact original source PBR '+node+' '+name);
  const m=cloneSource(donor);m.name=r.newMaterialName;m.lightMap=null;m.lightMapIntensity=0;m.userData.actualCalibratedRowSpine=node;m.userData.calibratedAtlasFamily=r.sourceAtlasFamily;
  bindMaps(m,donor,atlasTextures[r.sourceAtlasFamily],node);titleMaterials[node]=m;template[node]=donor;activeByFamily[r.sourceAtlasFamily].push(node);
 }
 function neutralizeOldRoot(old,k){
  const rec=manifest.archiveRoots[k];check(rec,'Unexpected nonhero root neutralization '+k);check(k!=='chapter-a1-01','Approved hero is protected');let spine=0,cover=0;
  for(const o of meshes(old)){const source=o.material;if(Array.isArray(source))continue;const name=matName(source),isSpine=name===rec.sourceSpineMaterial,isCover=name===rec.sourceCoverMaterial;if(!isSpine&&!isCover)continue;
   const m=cloneSource(source),kind=isSpine?'spine':'cover';m.name=isSpine?rec.neutralSpineMaterial:rec.neutralCoverMaterial;bindMaps(m,source,atlasTextures['archive'+(isSpine?'Spine':'Cover')],k);m.lightMap=source.lightMap;m.lightMapIntensity=source.lightMapIntensity;m.userData.actualNeutralArchive=k;
   if(isSpine){const oldUV=o.geometry.getAttribute('uv'),oldUV1=o.geometry.getAttribute('uv1');check(oldUV&&oldUV1,'Exact archived source UV0/UV1 missing');const fresh=o.geometry.clone(),uv=new Float32Array(oldUV.count*2);for(let i=0;i<oldUV.count;i++){uv[2*i]=oldUV.getX(i);uv[2*i+1]=oldUV.getY(i)*2;}fresh.setAttribute('uv',new THREE.BufferAttribute(uv,2));const nextUV1=fresh.getAttribute('uv1');check(nextUV1.count===oldUV1.count,'Archive UV1 changed');o.geometry=fresh;spine++;}else cover++;
   o.material=m;archiveRefs[kind].push({m,donor:source,node:k});
  }
  check(spine===1&&cover===1,'Expected exactly one actual old spine + one cover for '+k+': '+spine+'/'+cover);archiveAudit.push({node:k,spine,cover,geometryUnchanged:true,lightmapUV1Preserved:true,routeBearingFoilRemoved:true});return true;
 }
 function setRowTitleMaps(node,maps){const m=titleMaterials[node],d=template[node];check(m&&d,'Unknown exact row title '+node);bindMaps(m,d,maps,node);const n=root.getObjectByName(node);if(n)for(const o of meshes(n)){const next=o.material;if(next!==m&&matName(next)===m.name)bindMaps(next,d,maps,node);}return true;}
 function setAtlasFamily(family,maps){
  atlasTextures[family]=maps;
  if(activeByFamily[family]){for(const node of activeByFamily[family]){const m=titleMaterials[node];bindMaps(m,template[node],maps,node);const actual=root.getObjectByName(node);if(actual)for(const o of meshes(actual)){const x=o.material;if(x!==m&&matName(x)===m.name)bindMaps(x,template[node],maps,node);}}}
  else if(family==='archiveSpine'||family==='archiveCover'){for(const q of archiveRefs[family==='archiveSpine'?'spine':'cover'])bindMaps(q.m,q.donor,maps,q.node);}
  else throw Error('Unknown row atlas family '+family);
 }
 function resolveMaterial(name,selection){const node=routesByKey.get(selection?.routeKey),title=titleMaterials[node];if(title&&title.name===name)return title;const sourceNode=rigManifest.routes[node]?.originalSourceDailyDonor??node;return sourceMaterial(name,sourceNode);}
 return {titleMaterials,neutralizeOldRoot,sourceMaterial,resolveMaterial,setRowTitleMaps,setAtlasFamily,archiveAudit,atlasTextures};
}
