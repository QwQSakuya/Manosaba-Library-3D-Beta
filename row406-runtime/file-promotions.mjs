/* Exact source donor promotion, 406 file routes, original source room geometry preserved.
 * At rest the 405 ordinary books remain merged by their original source mesh. Only
 * the source spine triangles are separated into 6 material-space atlas batches.
 * Invisible individual geometry is raycastable. A moved or hidden route atomically
 * takes ownership of its exact source triangles, with no duplicate rendered faces. */
import * as THREE from 'three';
import {applyContiguousShelves} from './contiguous-shelves.mjs';
const check=(v,m)=>{if(!v)throw Error('File donor promotion: '+m)};
const versioned=f=>{const u=new URL(f,import.meta.url);u.searchParams.set('v','row406-contig1');return u};
const json=async f=>{const r=await fetch(versioned(f));check(r.ok,'missing '+f);return r.json()};
const roles=['color','normal','orm'];
const slots=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'];
const collect=n=>{const m=[];n.traverse(o=>{if(o.isMesh)m.push(o)});return m};
const clone=m=>{const c=m.clone();c.onBeforeCompile=m.onBeforeCompile;c.customProgramCacheKey=m.customProgramCacheKey;c.userData={...m.userData};return c};
const v3=a=>new THREE.Vector3().fromArray(a);
function useMaps(m,d,maps){m.map=maps.color;m.normalMap=d.normalMap?maps.normal:null;m.roughnessMap=d.roughnessMap?maps.orm:null;m.metalnessMap=d.metalnessMap?maps.orm:null;m.aoMap=d.aoMap?maps.orm:null;m.emissiveMap=d.emissiveMap?maps.color:null;m.needsUpdate=true}
function attribGeometry(mesh,triangles,T,Q,uvMap=null){
 const old=mesh.geometry,ids=[],index=[],remap=new Map(),ia=old.index.array,p=old.attributes.position,n=old.attributes.normal,u=old.attributes.uv,u1=old.attributes.uv1;
 check(p&&n&&u&&u1,'source attributes incomplete '+mesh.name);
 for(const tri of triangles)for(let j=0;j<3;j++){const oi=ia[tri*3+j];check(Number.isInteger(oi),'Triangle index invalid');if(!remap.has(oi)){remap.set(oi,ids.length);ids.push(oi)}index.push(remap.get(oi))}
 const iq=Q.clone().invert(),nm=new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld),pv=new THREE.Vector3(),nv=new THREE.Vector3(),pos=[],nor=[],uv=[],uv1=[];
 for(const i of ids){pv.set(p.getX(i),p.getY(i),p.getZ(i)).applyMatrix4(mesh.matrixWorld).sub(T).applyQuaternion(iq);pos.push(...pv.toArray());nv.set(n.getX(i),n.getY(i),n.getZ(i)).applyMatrix3(nm).normalize().applyQuaternion(iq);nor.push(...nv.toArray());uv.push(...(uvMap?uvMap(u.getX(i),u.getY(i)):[u.getX(i),u.getY(i)]));uv1.push(u1.getX(i),u1.getY(i))}
 const g=new THREE.BufferGeometry();for(const [k,a,l] of [['position',pos,3],['normal',nor,3],['uv',uv,2],['uv1',uv1,2]])g.setAttribute(k,new THREE.Float32BufferAttribute(a,l));g.setIndex(new THREE.BufferAttribute(new Uint16Array(index),1));g.computeBoundingBox();g.computeBoundingSphere();return g;
}
function mergeSpine(records,material,root,sourceGroup){
 const attrs={position:[],normal:[],uv:[],uv1:[]},parts=[];let offset=0;
 for(const r of records){const g=r.spine.geometry;const p=g.attributes.position,n=g.attributes.normal;const T=r.node.position,Q=r.node.quaternion;
  for(let i=0;i<p.count;i++){attrs.position.push(...new THREE.Vector3(p.getX(i),p.getY(i),p.getZ(i)).applyQuaternion(Q).add(T).toArray());attrs.normal.push(...new THREE.Vector3(n.getX(i),n.getY(i),n.getZ(i)).applyQuaternion(Q).toArray());attrs.uv.push(g.attributes.uv.getX(i),g.attributes.uv.getY(i));attrs.uv1.push(g.attributes.uv1.getX(i),g.attributes.uv1.getY(i));}
  parts.push({key:r.key,indices:Array.from(g.index.array,x=>x+offset)});offset+=p.count;
 }
 const geom=new THREE.BufferGeometry();for(const [key,a] of Object.entries(attrs))geom.setAttribute(key,new THREE.Float32BufferAttribute(a,key.startsWith('uv')?2:3));
 const m=new THREE.Mesh(geom,material);m.name=sourceGroup+'-file-spine-batch';m.userData={actualFileSpineBatch:true,sourceReceiverGroup:sourceGroup};m.castShadow=records[0].spine.castShadow;m.receiveShadow=records[0].spine.receiveShadow;
 function setActive(removed){const indices=parts.flatMap(q=>removed.has(q.key)?[]:q.indices);geom.setIndex(new THREE.BufferAttribute(new (offset>65535?Uint32Array:Uint16Array)(indices),1));}
 setActive(new Set());geom.computeBoundingBox();geom.computeBoundingSphere();root.add(m);return {m,parts,setActive};
}
function deriveRibbon(hero,f,row){const old=hero.physicalScaleXYZ,d=f.physicalScaleXYZ,r=hero.ribbonMesh,q=new THREE.Quaternion().fromArray(f.restQuaternionWeb),T=v3(f.restPositionWebMeters),up=new THREE.Vector3(0,1,0).applyQuaternion(q),pos=[],nor=[];for(let i=0;i<r.positions.length;i+=3){const p=new THREE.Vector3(...r.positions.slice(i,i+3).map((x,j)=>x/old[j]*d[j])),n=new THREE.Vector3(...r.normals.slice(i,i+3).map((x,j)=>x*old[j]/d[j])).normalize(),world=p.clone().applyQuaternion(q).add(T);p.y+=Math.max(0,row.supportY+.00068-world.y)/Math.max(.98,up.y);pos.push(...p.toArray());nor.push(...n.toArray())}return {positions:pos,normals:nor,triangles:36,physicalAlreadyScaled:true}}
export async function promotePhysicalFiles(root,manifest,{ktxLoader=null,renderer=null,source,nav}={}){
 const [plan,fitting,oldSpines,oldRig]=await Promise.all([json('./406-actual-physical-donor-plan.json'),json('./file-fitting.json'),json('../row-runtime/placed-source-spine-manifest.json'),json('../row-runtime/Manosaba-Opening-V2-Row23-Final-Manifest.json')]);source=source.routes?source.routes:source;
 check(Object.keys(source).length===406&&Object.keys(plan.routes).length===406&&fitting.count===405&&fitting.sourceRigSHA256===oldRig.reusableArticulatedGLBSHA256,'source counts/rig mismatch');
 const loader=new THREE.TextureLoader(),anisotropy=Math.min(8,renderer?.capabilities?.getMaxAnisotropy?.()??4);
 function configure(t,role){t.colorSpace=role==='color'?THREE.SRGBColorSpace:THREE.NoColorSpace;t.flipY=false;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=!t.isCompressedTexture;t.anisotropy=anisotropy;t.channel=0;t.needsUpdate=true;return t}
 async function fileAtlas(r){const path=fitting.spineAtlas[r];let t;if(ktxLoader)try{t=await ktxLoader.loadAsync(versioned(path.replace(/\.jpg$/,'.ktx2')).href)}catch{}return configure(t??await loader.loadAsync(versioned(path).href),r)}
 async function archiveMap(kind,role){const path='../row-runtime/maps/archive'+kind+'/overview/'+role;let t;if(ktxLoader)try{t=await ktxLoader.loadAsync(new URL(path+'.ktx2',import.meta.url).href)}catch{}return configure(t??await loader.loadAsync(new URL(path+'.png',import.meta.url).href),role)}
 const [atlas,archiveSpine,archiveCover]=await Promise.all([Promise.all(roles.map(async r=>[r,await fileAtlas(r)])),Promise.all(roles.map(async r=>[r,await archiveMap('Spine',r)])),Promise.all(roles.map(async r=>[r,await archiveMap('Cover',r)]))].map(p=>p.then(Object.fromEntries)));
 const contiguous=await applyContiguousShelves(root);root.updateMatrixWorld(true);const hero=root.getObjectByName('chapter-a1-01'),heroRoute=Object.values(plan.routes).find(v=>v.protectedHero);
 check(hero&&heroRoute?.key==='act01-0101Adv02','protected source hero unavailable');
 const sourceMaterials=new Map(),archived=[],retiredCandidates=new Set();root.traverse(o=>{if(o.isMesh)for(const m of Array.isArray(o.material)?o.material:[o.material])if(m?.name&&!sourceMaterials.has(m.name))sourceMaterials.set(m.name,m)});
 for(const [name,r] of Object.entries(oldSpines.archiveRoots)){const node=root.getObjectByName(name);check(node,'missing original archive root '+name);let count=0;for(const o of collect(node)){const d=o.material,isSpine=d.name===r.sourceSpineMaterial,isCover=d.name===r.sourceCoverMaterial;if(!isSpine&&!isCover)continue;for(const k of slots)if(d[k]?.name)retiredCandidates.add(d[k].name);
  const m=clone(d);m.name=isSpine?r.neutralSpineMaterial:r.neutralCoverMaterial;useMaps(m,d,isSpine?archiveSpine:archiveCover);m.userData={...m.userData,actualNeutralArchive:name,trialAtlasOnly:true,actualRowDedicatedAtlas:true};o.material=m;
  if(isSpine){const g=o.geometry.clone(),uv=g.attributes.uv;const a=new Float32Array(uv.count*2);for(let i=0;i<uv.count;i++){a[2*i]=uv.getX(i);a[2*i+1]=uv.getY(i)*2}g.setAttribute('uv',new THREE.BufferAttribute(a,2));o.geometry=g;}count++;
 }check(count===2,'neutralized actual authored spine and cover '+name+' count '+count);node.name='archived-neutral-'+name;node.userData.nonselectableArchive=true;delete node.userData.routeKey;manifest.receiverLinks[node.name]=[...(manifest.receiverLinks[name]??[])];archived.push(node.name)}
 const oldAnchors=manifest.anchors,heroAnchor=oldAnchors['act01-ch01'],heroDX=contiguous.heroWorldXOffset,heroShift=a=>a?[a[0]+heroDX,a[1],a[2]]:a;manifest.anchors={};manifest.anchors[heroRoute.key]={...heroAnchor,position:heroShift(heroAnchor.position),pivot:heroShift(heroAnchor.pivot),actualPhysicalSourceId:heroRoute.donorId,actualRowSourceGroup:heroRoute.sourceGroup};hero.userData.routeKey=heroRoute.key;hero.userData.actualRowVolume=true;
 const rigManifest={...oldRig,actualActiveRouteCount:406,routes:{'chapter-a1-01':{...oldRig.routes['chapter-a1-01'],restPositionWebMeters:heroShift(oldRig.routes['chapter-a1-01'].restPositionWebMeters),closedWebBounds:oldRig.routes['chapter-a1-01'].closedWebBounds.map(heroShift),routeKey:heroRoute.key,title:source[heroRoute.key].title}}};
 const byKey=new Map(),byNode=new Map(),sourceGroups=new Map(),sourceStates=new Map(),spineGroups=new Map(),allSourceMaterials=new Map(),rigMaterials=new Map();
 function getState(mesh){let s=sourceStates.get(mesh);if(!s){s={mesh,original:mesh.geometry.index.array,owners:new Map(),spines:new Set()};sourceStates.set(mesh,s)}return s}
 function rebuildSource(s,active){const from=s.original,indices=new from.constructor(from.length);let off=0;for(let i=0;i<from.length/3;i++){if(s.spines.has(i)||active.has(s.owners.get(i)))continue;indices[off++]=from[i*3];indices[off++]=from[i*3+1];indices[off++]=from[i*3+2]}s.mesh.geometry.setIndex(new THREE.BufferAttribute(indices.slice(0,off),1))}
 const heroRule=oldRig.routes['chapter-a1-01'];
 for(const [key,r] of Object.entries(plan.routes)){
  if(r.protectedHero)continue;
  const f=fitting.routes[key];check(f&&source[key]&&nav?.get(key),'bad actual donor/file route '+key);
  const T=v3(f.restPositionWebMeters),Q=new THREE.Quaternion().fromArray(f.restQuaternionWeb).normalize(),node=new THREE.Group();node.name=f.node;node.position.copy(T);node.quaternion.copy(Q);
  node.userData={actualRowVolume:true,actualPhysicalSourceId:r.donorId,routeKey:key,sourceReceiverGroup:r.sourceGroup,actualFileDonor:true};
  if(!sourceGroups.has(r.sourceGroup)){const g=root.getObjectByName(r.sourceGroup);check(g,'missing actual cabinet geometry group '+r.sourceGroup);sourceGroups.set(r.sourceGroup,collect(g))}
  const meshes=sourceGroups.get(r.sourceGroup),spineSet=new Set(r.actualSpineTriangleIndices),byPrim=new Map();
  check(r.triangleRefs.length===268&&spineSet.size===24,'unexpected source donor triangle count');
  for(const [pi,ti] of r.triangleRefs){const m=meshes[pi];check(m&&ti<m.geometry.index.count/3,'source triangle missing '+key);if(!byPrim.has(pi))byPrim.set(pi,[]);byPrim.get(pi).push(ti);const s=getState(m);check(!s.owners.has(ti),'duplicate exact donor triangle');s.owners.set(ti,key);if(pi===r.actualSpinePrimitive&&spineSet.has(ti))s.spines.add(ti)}
  let spine=null,spineMaterial=null,boardMaterial=null;
  const [sx,sy,ox,oy]=f.spineUVTransformGLTF,[lo,hi]=f.spineSourceUVBounds;
  const mapUV=(u,v)=>[ox+sx*(u-lo[0])/(hi[0]-lo[0]),oy+sy*(v-lo[1])/(hi[1]-lo[1])];
  const states=new Set();for(const [pi,ts] of byPrim){const mesh=meshes[pi],s=getState(mesh);states.add(s);const sps=pi===r.actualSpinePrimitive?ts.filter(t=>spineSet.has(t)):[],other=ts.filter(t=>!sps.includes(t));for(const [part,tt] of [['ordinary',other],['spine',sps]]){if(!tt.length)continue;let material=mesh.material;const sp=part==='spine';
    if(sp){if(!spineGroups.has(r.sourceGroup)){const m=clone(material);m.name='Actual file atlas | '+r.sourceGroup;useMaps(m,material,atlas);m.userData={...m.userData,trialAtlasOnly:true,actualRowDedicatedAtlas:true};spineGroups.set(r.sourceGroup,{m,records:[]})}material=spineGroups.get(r.sourceGroup).m;spineMaterial=material}
    if(pi===f.boardPart.primitive&&part==='ordinary')boardMaterial=material;
    const geom=attribGeometry(mesh,tt,T,Q,sp?mapUV:null),o=new THREE.Mesh(geom,material);o.name=node.name+'-'+part+'-'+pi;o.castShadow=mesh.castShadow;o.receiveShadow=mesh.receiveShadow;o.visible=false;o.userData={actualFileProxy:true,actualSourceGroup:r.sourceGroup,actualSourcePrimitive:pi,exactSourceTriangles:tt.length};node.add(o);if(sp)spine=o;
  }}
  check(spine&&spineMaterial&&boardMaterial,'missing real leather donor material '+key);
  node.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(node,true),error=Math.max(...[bounds.min.toArray(),bounds.max.toArray()].flatMap((a,i)=>a.map((x,j)=>Math.abs(x-r.bounds[i][j]))));check(error<.00008,'source geometry bounds differ '+key+' '+error);
  root.add(node);const rec={key,node,source:r,fit:f,states,spine,spineMaterial,boardMaterial,home:T.clone(),homeQ:Q.clone(),parts:collect(node),boundsError:error};byKey.set(key,rec);byNode.set(node.name,rec);spineGroups.get(r.sourceGroup).records.push(rec);
  const bb=r.bounds,normal=new THREE.Vector3(0,0,1).applyQuaternion(Q).normalize().toArray();manifest.anchors[key]={node:node.name,position:[(bb[0][0]+bb[1][0])/2,(bb[0][1]+bb[1][1])/2,bb[1][2]],pivot:f.restPositionWebMeters,size:r.physicalFrame.dimensions,normal,actualPhysicalSourceId:r.donorId,actualRowSourceGroup:r.sourceGroup};manifest.receiverLinks[node.name]=[...(manifest.receiverLinks[r.sourceGroup]??[])];
  const mapping=Object.fromEntries(Object.entries(heroRule.materialMapping).map(([k,v])=>[k,{...v}]));
  const spineName='File moving spine | '+key,boardName='File moving leather | '+key;mapping['Photographic leather | one stamped spine title']={roomMaterialName:spineName,uvTransformGLTF:f.spineUVTransformGLTF,sourceArtPolicy:'physical donor leather + native safe file title'};
  const [b0,b1]=f.boardPart.uvBounds??[[0,0],[1,1]];for(const n of ['Photographic leather | restrained stamped front','Photographic leather | warm continuous back','Photographic leather | flexible case joint'])mapping[n]={roomMaterialName:boardName,uvTransformGLTF:[b1[0]-b0[0],b1[1]-b0[1],...b0],sourceArtPolicy:'actual ordinary donor leather material'};
  rigManifest.routes[node.name]={...f,ribbonMesh:f.ribbonMesh??deriveRibbon(heroRule,f,r),materialMapping:mapping,actualFitBounds:f.fitBounds,closedWebBounds:f.fitBounds,rowPlacementSourceGroup:r.sourceGroup};
  allSourceMaterials.set(node.name,{spineName,boardName});
 }
 check(byKey.size===405&&Object.keys(manifest.anchors).length===406,'wrong promoted book count');
 const batches=new Map();for(const [group,s] of spineGroups)batches.set(group,mergeSpine(s.records,s.m,root,group));
 let active=new Set();for(const s of sourceStates.values())rebuildSource(s,active);root.updateMatrixWorld(true);
 const stillUsed=new Set();root.traverse(o=>{if(o.isMesh)for(const m of Array.isArray(o.material)?o.material:[o.material])for(const k of slots)if(m[k]?.name)stillUsed.add(m[k].name)});
 const audit={contiguousShelves:contiguous,actualActiveBooks:406,sourceDonorVolumes:405,approvedHeroUnchanged:true,sourceDonorTriangles:405*268,sourceSpineTriangles:405*24,sourceTrianglesRemoved:405*24,sourceTrianglesInserted:405*24,additionalRestTriangles:0,additionalRestDrawCalls:batches.size,sourceUV1Preserved:true,archiveNeutralized:archived,retiredOriginalMapNames:[...retiredCandidates].filter(n=>!stillUsed.has(n)),actualBatchCount:batches.size,activeProxyBooks:0,membershipUpdates:0,selectedCover:{loaded:0,released:0},highFamilyLoads:0,highFamily:null,maxSourceGeometryBoundsErrorMM:Math.max(...[...byKey.values()].map(r=>r.boundsError))*1000,maxRigFitExcessMM:fitting.maxFitExcessMM};
 function syncDynamic(){const next=new Set();for(const rec of byKey.values()){const n=rec.node,changed=!n.visible||n.position.distanceToSquared(rec.home)>1e-12||1-Math.abs(n.quaternion.dot(rec.homeQ))>1e-12||n.scale.distanceToSquared(new THREE.Vector3(1,1,1))>1e-12;if(changed){next.add(rec.key);if(active.has(rec.key))for(const o of rec.parts)o.visible=n.visible}}
 const changed=[...next].filter(k=>!active.has(k)).concat([...active].filter(k=>!next.has(k)));
 if(!changed.length)return false;const states=new Set(),groups=new Set();for(const key of changed){const r=byKey.get(key);for(const o of r.parts)o.visible=next.has(key)&&r.node.visible;for(const s of r.states)states.add(s);groups.add(r.source.sourceGroup)}
 for(const s of states)rebuildSource(s,next);for(const g of groups)batches.get(g).setActive(next);active=next;audit.activeProxyBooks=next.size;audit.membershipUpdates++;return true;
 }
 const record=n=>byNode.get(n)??byKey.get(n)??null;let high=null,wanted=null,pending=new Map();
 function dropHigh(){if(!high)return;const {rec,material,texture}=high; if(rec.spine.material===material)rec.spine.material=rec.spineMaterial;material.dispose();texture.dispose();rigMaterials.delete(rec.key);high=null;audit.highFamily=null;audit.selectedCover.released++}
 async function ensureRowAtlasForNode(n){const r=record(n);if(!r){wanted=null;dropHigh();return true;}wanted=r.key;if(high?.rec===r)return true;
  // Moving/selected spine only: source-sized title cell. The static batch keeps the overview map.
  const load=pending.get(r.key)??loader.loadAsync(versioned(r.fit.cellFile).href).then(t=>configure(t,'color'));
  pending.set(r.key,load);let tex;try{tex=await load}finally{if(pending.get(r.key)===load)pending.delete(r.key)}
  if(wanted!==r.key){if(high?.texture!==tex)tex.dispose();return false}if(high?.rec===r)return true;dropHigh();
  const [sx,sy,ox,oy]=r.fit.spineUVTransformGLTF;tex.repeat.set(1/sx,1/sy);tex.offset.set(-ox/sx,-oy/sy);tex.updateMatrix();
  const m=clone(r.spineMaterial);m.name=r.spineMaterial.name+' selected';m.map=tex;m.needsUpdate=true;high={rec:r,material:m,texture:tex};r.spine.material=m;audit.highFamily=r.key;audit.highFamilyLoads++;audit.selectedCover.loaded++;
  return true;
 }
 function resolveMaterial(name,selection){const r=record(selection?.routeKey);if(!r)return sourceMaterials.get(name)??null;const info=allSourceMaterials.get(r.node.name);
  if(name===info.spineName)return high?.rec===r?high.material:r.spineMaterial;if(name===info.boardName)return r.boardMaterial;return sourceMaterials.get(name)??null;
 }
 return {audit,plan,rigManifest,syncDynamic,ensureRowAtlasForNode,ensureTrialAtlas:ensureRowAtlasForNode,ensureTrialCover:ensureRowAtlasForNode,releaseTrialCover(n){if(record(n)?.key===wanted)wanted=null;/* retain selected cell until reset/next shelf */},resetRowOverview(){wanted=null;dropHigh()},actualRowSourceGroup:n=>record(n)?.source.sourceGroup??(n===hero.name?hero.name:null),donorNodeFor:n=>record(n)?.source.sourceGroup??hero.name,isTrialNode:n=>!!source[record(n)?.key]?.type?.toLowerCase().includes('trial'),resolveMaterial,sourceMaterial:n=>sourceMaterials.get(n)??null};
}
