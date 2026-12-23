/* Isolated next-stage source-derived 23-row promotions. Builder must call
 * INSTEAD OF existing promoteActualTrials(), while source glTF is still exact.
 * No writes to original; requires caller-supplied calibrated title/neutral
 * texture materials and later physical animation/QA. */
import * as THREE from 'three';
const check=(x,m)=>{if(!x)throw Error(m)};
const collect=n=>{const a=[];n.traverse(o=>{if(o.isMesh)a.push(o)});return a};
const approx=(a,b)=>Math.max(...a.flatMap((x,i)=>x.map((v,j)=>Math.abs(v-b[i][j]))));
function cloneSource(m){const x=m.clone();x.onBeforeCompile=m.onBeforeCompile;x.customProgramCacheKey=m.customProgramCacheKey;x.userData={...m.userData};return x}
function titleMaterial(source,title){
 const m=cloneSource(source);m.name=title.name;
 for(const k of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'])m[k]=title[k]??null;
 for(const k of ['roughness','metalness','emissiveIntensity','aoMapIntensity'])m[k]=title[k]??m[k];
 m.color.copy(title.color);m.emissive.copy(title.emissive);m.normalScale.copy(title.normalScale);
 // Original local donor lightmap + shader receiver are immutable.
 m.lightMap=source.lightMap;m.lightMapIntensity=source.lightMapIntensity;
 m.needsUpdate=true;return m;
}
function geometry(mesh,triangles,T,Q,rebind=null){
 const old=mesh.geometry,ids=[],index=[],remap=new Map(),ia=old.index.array,position=old.attributes.position,normal=old.attributes.normal,uv=old.attributes.uv,uv1=old.attributes.uv1;
 check(position&&normal&&uv&&uv1,'Exact donor position, normal, UV0/UV1 required');
 for(const tri of triangles)for(let j=0;j<3;j++){const oi=ia[tri*3+j];check(Number.isInteger(oi),'Triangle index invalid');if(!remap.has(oi)){remap.set(oi,ids.length);ids.push(oi)}index.push(remap.get(oi))}
 const inv=Q.clone().invert(),nm=new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld),pv=new THREE.Vector3(),nv=new THREE.Vector3(),pos=[],nor=[],u=[],u1=[];
 for(const id of ids){
  pv.set(position.getX(id),position.getY(id),position.getZ(id)).applyMatrix4(mesh.matrixWorld).sub(T).applyQuaternion(inv);pos.push(...pv.toArray());
  nv.set(normal.getX(id),normal.getY(id),normal.getZ(id)).applyMatrix3(nm).normalize().applyQuaternion(inv);nor.push(...nv.toArray());
  const q=rebind?rebind[id]:[uv.getX(id),uv.getY(id)];check(q&&q.every(Number.isFinite),'Exact source/static atlas UV absent');u.push(...q);u1.push(uv1.getX(id),uv1.getY(id));
 }
 const g=new THREE.BufferGeometry();for(const [k,a,l] of [['position',pos,3],['normal',nor,3],['uv',u,2],['uv1',u1,2]])g.setAttribute(k,new THREE.Float32BufferAttribute(a,l));g.setIndex(new THREE.BufferAttribute(new Uint16Array(index),1));g.computeBoundingBox();g.computeBoundingSphere();return g;
}
export function promoteRowVolumes(root,manifest,{fittedRoutes,spineUV,titleMaterials,neutralizeOldRoot}={}){
 const routes=fittedRoutes.routes??fittedRoutes,bindings=spineUV.routes??spineUV;
 check(Object.keys(routes).length===22&&Object.keys(bindings).length===22,'Need exact 22 source donor records');
 check(typeof neutralizeOldRoot==='function','Caller must supply actual neutralization for old authored roots, no duplicate old visible titles');
 root.updateMatrixWorld(true);check(root.matrixWorld.elements.every((v,i)=>Math.abs(v-(i%5===0?1:0))<1e-6),'Room source root world identity required');
 const originalHero=root.getObjectByName('chapter-a1-01');check(originalHero,'Approved hero missing');
 const heroBefore=originalHero.matrixWorld.toArray();
 const oldRoots=[];root.traverse(o=>{if(/^chapter-a[12]-(?!trial)(?:[0-9]{2}|ex)$/.test(o.name)&&o.name!=='chapter-a1-01')oldRoots.push(o)});
 check(oldRoots.length===12,'Expected original 12 nonhero authored standing roots (including original A2 ch6), run instead of old promotions');
 check(!root.getObjectByName('chapter-a1-trial01'),'Previous trial promotions already present; use clean exact source');
 const sourceGroups=new Map(),selected=new Map(),prepared=[],audit=[];
 // Prepare every replacement before commit. No duplicate index ownership.
 for(const [node,r] of Object.entries(routes)){
  const b=bindings[node];check(b?.physicalSourceGroup===r.sourceGroup,'Static spine binding wrong source '+node);
  const title=titleMaterials[node];check(title&&title.isMaterial,'Calibrated standing + articulated title material missing '+node);
  if(!sourceGroups.has(r.sourceGroup)){const src=root.getObjectByName(r.sourceGroup);check(src,'Missing physical donor group');sourceGroups.set(r.sourceGroup,collect(src))}
  const meshes=sourceGroups.get(r.sourceGroup),byPrim=new Map();check(r.triangleRefs.length===268,'Selected actual source volume is not 268 tris');
  for(const [pi,ti] of r.triangleRefs){check(meshes[pi]&&ti>=0&&ti<meshes[pi].geometry.index.count/3,'Actual donor triangle out of range');if(!byPrim.has(pi))byPrim.set(pi,[]);byPrim.get(pi).push(ti);const k=r.sourceGroup+':'+pi;if(!selected.has(k))selected.set(k,new Set());check(!selected.get(k).has(ti),'Actual donor triangle owned twice');selected.get(k).add(ti)}
  const T=new THREE.Vector3(...r.restPositionWebMeters),Q=new THREE.Quaternion(...r.restQuaternionWeb).normalize(),g=new THREE.Group();g.name=node;g.position.copy(T);g.quaternion.copy(Q);g.userData={actualRowVolume:true,actualPhysicalSourceId:r.donorId,routeKey:r.routeKey,sourceReceiverGroup:r.sourceGroup};
  const spineSet=new Set(b.actualSpineTriangleIndices);let tally=0,spines=0;
  for(const [pi,ts] of byPrim){const src=meshes[pi],sp=pi===b.actualSpinePrimitiveIndex?ts.filter(t=>spineSet.has(t)):[],other=ts.filter(t=>!sp.includes(t));
   for(const [part,tt] of [['ordinary',other],['spine',sp]]){if(!tt.length)continue;const isSpine=part==='spine',g0=geometry(src,tt,T,Q,isSpine?b.newCalibratedAtlasUV0ByOriginalPrimitiveVertexIndex:null),mat=isSpine?titleMaterial(src.material,title):src.material,o=new THREE.Mesh(g0,mat);o.name=node+'-'+part+'-'+pi;o.castShadow=src.castShadow;o.receiveShadow=src.receiveShadow;o.userData={actualSourceGroup:r.sourceGroup,actualSourcePrimitive:pi,exactSourceTriangles:tt.length,sourceUV1Preserved:true};g.add(o);tally+=tt.length;if(isSpine)spines+=tt.length;}
  }
  check(tally===268&&spines===24,'Actual source/curved spine triangle count mismatch');g.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(g,true),A=[bounds.min.toArray(),bounds.max.toArray()],error=approx(A,r.sourceBounds);check(error<.00008,'Physical donor world position differs '+node+' '+error);
  prepared.push([node,r,g]);audit.push({node,routeKey:r.routeKey,sourceGroup:r.sourceGroup,donor:r.donorId,insertedTriangles:tally,spineTriangles:spines,boundsErrorMeters:error,sourceUV1Preserved:true});
 }
 // No source arrays altered until all donor IDs, positions and UVs validated.
 const changes=[];for(const [group,meshes] of sourceGroups)for(let pi=0;pi<meshes.length;pi++){const m=meshes[pi],s=selected.get(group+':'+pi);if(!s?.size)continue;const arr=m.geometry.index.array,a=new arr.constructor(arr.length-s.size*3);let t=0;for(let i=0;i<arr.length/3;i++)if(!s.has(i)){a[t++]=arr[i*3];a[t++]=arr[i*3+1];a[t++]=arr[i*3+2]}check(t===a.length,'Exact removal mismatch');changes.push([m,a,s.size])}
 // Caller must actually neutralize old titles/cover design rather than hide
 // entire authored volumes; preserve closed geometry, lightmap and shelf fill.
 const archived=[];for(const old of oldRoots){const name=old.name;const ok=neutralizeOldRoot(old,name);check(ok===true,'Old title was not explicitly neutralized '+name);const newName='archived-neutral-'+name;old.name=newName;delete old.userData.routeKey;old.userData.nonselectableArchive=true;manifest.receiverLinks[newName]=[...(manifest.receiverLinks[name]??[])];archived.push({old:name,archive:newName});}
 for(const [m,a] of changes){m.geometry.setIndex(new THREE.BufferAttribute(a,1));}
 for(const [node,r,g] of prepared){root.add(g);const bb=r.sourceBounds,normal=new THREE.Vector3(0,0,1).applyQuaternion(g.quaternion).normalize().toArray();manifest.anchors[r.routeKey]={node,position:[(bb[0][0]+bb[1][0])/2,(bb[0][1]+bb[1][1])/2,bb[1][2]],pivot:r.restPositionWebMeters,size:r.actualOrientedDimensions,normal,actualPhysicalSourceId:r.donorId,actualRowSourceGroup:r.sourceGroup};manifest.receiverLinks[node]=[...(manifest.receiverLinks[r.sourceGroup]??[])];}
 delete manifest.anchors['act02-ch06'];check(Object.keys(manifest.anchors).length===23,'Exactly 23 physical group anchors required');
 root.updateMatrixWorld(true);check(originalHero.matrixWorld.toArray().every((x,i)=>x===heroBefore[i]),'Approved original hero moved');
 const removed=changes.reduce((s,x)=>s+x[2],0);check(removed===22*268,'Source donor duplication/removal mismatch');
 return {audit:{actualActiveBooks:23,approvedHeroUnchanged:true,sourceTrianglesRemoved:removed,sourceTrianglesInserted:22*268,oldAuthoredTitlesNeutralized:archived,donorRecords:audit},routes,originalHero};
}
