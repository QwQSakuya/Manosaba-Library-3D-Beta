/* Actual accepted V6 articulated book rig, adapted to the 13 accepted V30b physical roots.
 * No state machine or room mutation. Caller waits for resident near textures, loads/poses root,
 * hides only matching static book, handles hover/preview/camera/tile routing, and restores on close.
 * External wrapper controls translation + rotation; scale baked pre-hinge, no post-hinge nonuniform shear. */
const templateCache=new WeakMap();
function invariant(ok,msg){if(!ok)throw new Error('Physical book invariant: '+msg)}
function scaleAttr(attr,d){for(let i=0;i<attr.count;i++)attr.setXYZ(i,attr.getX(i)*d[0],attr.getY(i)*d[1],attr.getZ(i)*d[2]);attr.needsUpdate=true}
function normalTransform(x,y,z,d){x/=d[0];y/=d[1];z/=d[2];const n=Math.hypot(x,y,z)||1;return [x/n,y/n,z/n]}
function scaleGeometry(geometry,d){
 const g=geometry.clone(),p=g.getAttribute('position'),n=g.getAttribute('normal');
 invariant(p,'real source POSITION missing');scaleAttr(p,d);
 // Morph normals are relative target-minus-base in glTF. Transform the resulting target normal, then subtract transformed base.
 let saved=null;if(n){saved=new Float32Array(n.count*3);for(let i=0;i<n.count;i++){const x=n.getX(i),y=n.getY(i),z=n.getZ(i);saved.set([x,y,z],i*3);n.setXYZ(i,...normalTransform(x,y,z,d))}n.needsUpdate=true}
 for(const mp of g.morphAttributes.position||[])scaleAttr(mp,d);
 for(const mn of g.morphAttributes.normal||[]){
  invariant(n&&saved,'morph normals without genuine source normals');for(let i=0;i<mn.count;i++){
   const [x,y,z]=g.morphTargetsRelative?[saved[3*i]+mn.getX(i),saved[3*i+1]+mn.getY(i),saved[3*i+2]+mn.getZ(i)]:[mn.getX(i),mn.getY(i),mn.getZ(i)];
   const q=normalTransform(x,y,z,d);mn.setXYZ(i,...(g.morphTargetsRelative?[q[0]-n.getX(i),q[1]-n.getY(i),q[2]-n.getZ(i)]:q));
  }mn.needsUpdate=true;
 }
 const ta=g.getAttribute('tangent');if(ta){for(let i=0;i<ta.count;i++){let x=ta.getX(i)*d[0],y=ta.getY(i)*d[1],z=ta.getZ(i)*d[2];const n=Math.hypot(x,y,z)||1;ta.setXYZW(i,x/n,y/n,z/n,ta.getW(i))}ta.needsUpdate=true}
 g.computeBoundingBox();g.computeBoundingSphere();return g;
}
function applyAtlasUV(g,transform){if(!transform)return;const u=g.getAttribute('uv');invariant(u,'actual atlas-mapped leather UV0 missing');const [sx,sy,ox,oy]=transform;for(let i=0;i<u.count;i++)u.setXY(i,u.getX(i)*sx+ox,u.getY(i)*sy+oy);u.needsUpdate=true}
function loadTemplate(loader,url){invariant(loader,'provide GLTFLoader (or already-loaded actual GLTF)');let m=templateCache.get(loader);if(!m){m=new Map();templateCache.set(loader,m)}if(!m.has(url)){const p=loader.loadAsync(url);m.set(url,p);p.catch(()=>m.delete(url))}return m.get(url)}
function collectMaterials(node){const m=new Map();node?.traverse?.(o=>{if(!o.isMesh)return;for(const mat of Array.isArray(o.material)?o.material:[o.material])if(mat?.name&&!m.has(mat.name))m.set(mat.name,mat)});return m}
/**
 * @param options.THREE The same Three namespace as the room's GLTFLoader.
 * @param options.key Exact chapter-* node name or actXX-chXX routeKey; manifest is supplied with rig.
 * @param options.staticNode Accepted room's actual selected chapter glTF object; only read for exact resident material maps.
 * @param options.manifest Manosaba-Chapter-Articulation-Manifest.json parsed.
 * @param options.gltfLoader GLTFLoader; optional if options.loadedGLTF already loaded exact derivative.
 * @param options.assetURL actual relative URL for Manosaba-Approved-Book-Articulation.glb.
 * @param options.materialResolver Optional callback(name,selection) returning the verified exact current/resident room material.
 * @param options.pageTextures Optional real per-route tile textures {left,right}, caller-owned (01 not auto-overwritten).
 * Returns pose root, real rig, route ID, actual page surfaces, exact rest pose, normalized clip controls, physical page UV sampler, and disposable owned clones.
 */
export async function loadArticulatedBook({key,staticNode,manifest,gltfLoader,THREE,loadedGLTF,assetURL='./Manosaba-Opening-V2-Constrained-Rig.glb',materialResolver,pageTextures={}}){
 invariant(THREE&&manifest?.routes,'missing real Three/route manifest');
 const routeName=manifest.routes[key]?key:Object.keys(manifest.routes).find(k=>manifest.routes[k].routeKey===key);
 invariant(routeName&&manifest.routes[routeName],'unknown actual chapter '+key);const sel=manifest.routes[routeName];
 invariant(staticNode&&staticNode.name===routeName,'selected room chapter node does not match '+routeName);
 const template=loadedGLTF||await loadTemplate(gltfLoader,assetURL),sourceRoot=template.scene.getObjectByName('Hero-book');invariant(sourceRoot,'approved actual Hero-book hierarchy missing');
 const sourceClip=template.animations.find(a=>a.name===manifest.rigClipName);invariant(sourceClip&&Math.abs(sourceClip.duration-manifest.rigClipDurationSeconds)<1e-5,'wrong actual 2.56-second hinge animation');
 const rigid=sourceRoot.clone(true),root=new THREE.Group();root.name=routeName+'-articulated-pose';root.userData.routeKey=sel.routeKey;root.userData.exactStaticChapterRoot=routeName;root.userData.approvedHeroRig=manifest.reusableArticulatedGLBSHA256;root.position.set(...sel.restPositionWebMeters);root.quaternion.fromArray(sel.restQuaternionWeb??[0,0,0,1]);root.scale.set(1,1,1);rigid.position.set(0,0,0);rigid.quaternion.identity();rigid.scale.set(1,1,1);root.add(rigid);
 const d=sel.physicalScaleXYZ,matLookup=collectMaterials(staticNode),ownedGeometries=new Set(),ownedMaterials=new Set(),materialCopies=new Map(),pageSurfaces={left:[],right:[]},bindingMeshes=[];let ribbonCount=0,meshCount=0,disposed=false;
 invariant(d.length===3&&d.every(x=>Number.isFinite(x)&&x>0),'physical route scale invalid');
 const findMat=(name)=>materialResolver?.(name,sel)||matLookup.get(name)||null;
 rigid.traverse(o=>{
  if(o!==rigid){o.position.x*=d[0];o.position.y*=d[1];o.position.z*=d[2];invariant(Math.abs(o.scale.x-1)<1e-6&&Math.abs(o.scale.y-1)<1e-6&&Math.abs(o.scale.z-1)<1e-6,'unexpected nested source scale in '+o.name)}
  if(!o.isMesh)return;meshCount++;invariant(!Array.isArray(o.material),'unexpected multi-material primitive; exact per-face mapping required');const old=o.material,oldName=old.name,rule=sel.materialMapping[oldName];invariant(rule,'unknown real source material '+oldName);const isPage=oldName==='Editorial left proof page'||oldName==='Editorial right proof page';const side=oldName.startsWith('Editorial left')?'left':'right';
  const ribbon=oldName==='A single silk bookmark';let g;
  if(ribbon){ribbonCount++;g=new THREE.BufferGeometry();const r=sel.ribbonMesh;invariant(r.physicalAlreadyScaled&&r.triangles===36&&r.positions.length===324&&r.normals.length===324,'exact corrected ribbon data missing');g.setAttribute('position',new THREE.Float32BufferAttribute(r.positions,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(r.normals,3));g.computeBoundingBox();g.computeBoundingSphere();}
  else{g=scaleGeometry(o.geometry,d);applyAtlasUV(g,rule.uvTransformGLTF)}
  ownedGeometries.add(g);o.geometry=g;
  // Actual transformed source spine/joint endpoints need to follow proper cover arc, not original sliding cover pivot.
  let bindingType=null;for(let q=o;q&&q!==rigid;q=q.parent){const nm=q.name.replaceAll('_',' ');if(nm.startsWith('Continuous rounded leather spine'))bindingType='spine';if(nm.startsWith('Front-flex-joint-leather'))bindingType='joint'}
  if(bindingType){const p=g.getAttribute('position'),n=g.getAttribute('normal'),dn=g.morphAttributes.normal?.[0];const baseP=new Float32Array(p.count*3),baseN=new Float32Array(n.count*3),deltaN=new Float32Array(n.count*3);for(let i=0;i<p.count;i++){baseP.set([p.getX(i),p.getY(i),p.getZ(i)],i*3);baseN.set([n.getX(i),n.getY(i),n.getZ(i)],i*3);if(dn)deltaN.set([dn.getX(i),dn.getY(i),dn.getZ(i)],i*3)}bindingMeshes.push({type:bindingType,mesh:o,baseP,baseN,deltaN})}

  // Exact accepted map set (standing shelf UV1 baked radiance is NOT attached to moving book).
  // Editorial proof pages are absent from optimized closed room geometry. Keep approved 01 original art; other chapters use actual paper or actual route tile.
  let msrc=findMat(rule.roomMaterialName);
  if(isPage&&routeName!=='chapter-a1-01')msrc=findMat('Fine warm paper fibres')||null;
  if(isPage&&routeName==='chapter-a1-01')msrc=old;
  if(!msrc){invariant(isPage||rule.roomMaterialName===oldName,'missing exact selected resident material '+rule.roomMaterialName);msrc=old}
  const id=(isPage?oldName+':'+side:msrc.uuid)+':'+(isPage&&pageTextures[side]?'tile':'base');let mat=materialCopies.get(id);
  if(!mat){mat=msrc.clone();mat.lightMap=null;mat.lightMapIntensity=0;mat.name=rule.roomMaterialName+(isPage&&routeName!=='chapter-a1-01'?' | route page':'');mat.needsUpdate=true;
   // Caller supplies actual chapter-specific tile. Do not silently replace the approved original hero artwork.
   if(isPage&&routeName!=='chapter-a1-01'){
    if(!findMat('Fine warm paper fibres')){mat.map=null;mat.normalMap=null;mat.roughnessMap=null;mat.metalnessMap=null;mat.color.setRGB(.55,.49,.37);mat.roughness=.92;mat.metalness=0;}
    if(pageTextures[side]){mat.map=pageTextures[side];mat.color.setRGB(1,1,1);mat.needsUpdate=true;}
   }
   ownedMaterials.add(mat);materialCopies.set(id,mat)
  }
  o.material=mat;o.userData.sourceApprovedMaterial=oldName;o.userData.routeKey=sel.routeKey;o.userData.chapterRoot=routeName;
  if(isPage){o.userData.routePageSide=side;pageSurfaces[side].push(o)}
  // Actual morph bounds may extend far beyond closed boundingBox; never cull the opened geometry based on the standing envelope.
  o.frustumCulled=false;
 });
 invariant(meshCount>=13&&ribbonCount===1&&pageSurfaces.left.length===1&&pageSurfaces.right.length===1,'real physical hierarchy incomplete');
 const clip=sourceClip.clone();let scaledTranslationTracks=0,packetTranslationTracks=0;
 for(const t of clip.tracks){invariant(!t.name.startsWith('Hero-book.'),'decorative root turn must be independently posed');if(t.name.endsWith('.position')){invariant(t.name.includes('Front-cover-hinge')||t.name.includes('sewn-section-with-')&&t.name.includes('-packet-'),'unexpected animated translation '+t.name);for(let i=0;i<t.values.length;i+=3){t.values[i]*=d[0];t.values[i+1]*=d[1];t.values[i+2]*=d[2]}if(t.name.includes('Front-cover-hinge'))scaledTranslationTracks++;else packetTranslationTracks++}}
 invariant(scaledTranslationTracks===1&&packetTranslationTracks===8,'actual front-cover physical pivot or eight packet translations missing');const coverHinge=rigid.getObjectByName('Front-cover-hinge'),frontPackets=[];rigid.traverse(o=>{if(/^Front-sewn-section-with-left-page-packet-[1-4]$/.test(o.name))frontPackets.push(o)});invariant(coverHinge&&frontPackets.length===4&&bindingMeshes.length>=2,'real corrected hinge/leaf/binding hierarchy incomplete');
 const mixer=new THREE.AnimationMixer(rigid),action=mixer.clipAction(clip);action.setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;action.play();let progress=0;
 function retargetPhysicalHinge(){
  const q=coverHinge.quaternion,pivot=new THREE.Vector3(0,0,.0935*d[2]);coverHinge.position.copy(pivot).add(new THREE.Vector3(.0202*d[0],0,0).applyQuaternion(q));
  // The packet's own physical width-axis spacing must be rotated AFTER metric scale, never as elliptic parent shear.
  for(const o of frontPackets){const a=new THREE.Vector3(1,0,0).applyQuaternion(o.quaternion);const sourceOffset=(o.position.x/d[0])*a.x+(o.position.y/d[1])*a.y+(o.position.z/d[2])*a.z;o.position.copy(a.multiplyScalar(sourceOffset*d[0]));}
  const S=coverHinge.position.clone().add(new THREE.Vector3(.0018*d[0],0,0).applyQuaternion(q));const B=coverHinge.position.clone().add(new THREE.Vector3(.0018*d[0],0,-.006*d[2]).applyQuaternion(q));
  for(const b of bindingMeshes){const g=b.mesh.geometry,p=g.getAttribute('position'),n=g.getAttribute('normal'),w=b.mesh.morphTargetInfluences?.[0]??0;const oldS=new THREE.Vector3((.022+(-.0075-.022)*w)*d[0],0,.0935*d[2]);const oldB=new THREE.Vector3((.022+(-.0065132-.022)*w)*d[0],0,(.0875+(.09974313-.0875)*w)*d[2]);const cs=S.clone().sub(oldS),cb=B.clone().sub(oldB);
   for(let i=0;i<p.count;i++){const x=b.baseP[3*i],y=b.baseP[3*i+1],z=b.baseP[3*i+2];let cx,cy,cz,gx,gy,gz,axis;
    if(b.type==='spine'){const u=THREE.MathUtils.clamp((x+.022*d[0])/(.044*d[0]),0,1),e=u*u*(3-2*u),grad=6*u*(1-u)/(.044*d[0]);cx=cs.x*e;cy=cs.y*e;cz=cs.z*e;gx=cs.x*grad;gy=cs.y*grad;gz=cs.z*grad;axis=0;}
    else{const t=THREE.MathUtils.clamp((.0935*d[2]-z)/(.006*d[2]),0,1);cx=cs.x*(1-t)+cb.x*t;cy=cs.y*(1-t)+cb.y*t;cz=cs.z*(1-t)+cb.z*t;gx=(cs.x-cb.x)/(.006*d[2]);gy=(cs.y-cb.y)/(.006*d[2]);gz=(cs.z-cb.z)/(.006*d[2]);axis=2;}
    p.setXYZ(i,x+cx,y+cy,z+cz);let nx=b.baseN[3*i]+w*b.deltaN[3*i],ny=b.baseN[3*i+1]+w*b.deltaN[3*i+1],nz=b.baseN[3*i+2]+w*b.deltaN[3*i+2];const den=axis===0?1+gx:1+gz;if(Math.abs(den)>.08){const dv=(gx*nx+gy*ny+gz*nz)/den;if(axis===0)nx-=dv;else nz-=dv;}const norm=Math.hypot(nx,ny,nz)||1;n.setXYZ(i,nx/norm-w*b.deltaN[3*i],ny/norm-w*b.deltaN[3*i+1],nz/norm-w*b.deltaN[3*i+2]);
   }p.needsUpdate=true;n.needsUpdate=true;
  }
 }
 function setProgress(value){invariant(!disposed,'book disposed');progress=THREE.MathUtils.clamp(value,0,1);action.enabled=true;action.paused=false;action.time=progress*clip.duration;mixer.update(0);action.paused=true;retargetPhysicalHinge();root.updateMatrixWorld(true);return progress}
 const restPosition=new THREE.Vector3(...sel.restPositionWebMeters),restQuaternion=new THREE.Quaternion().fromArray(sel.restQuaternionWeb??[0,0,0,1]);
 function resetToShelf(){root.position.copy(restPosition);root.quaternion.copy(restQuaternion);root.scale.set(1,1,1);setProgress(0)}
 function setPageTexture(side,texture,{allowHeroOverride=false}={}){invariant(pageSurfaces[side],'unknown actual page '+side);if(routeName==='chapter-a1-01'&&!allowHeroOverride)throw Error('Approved 01 source spread is protected; use a separate route tile on its real page surface');for(const o of pageSurfaces[side]){o.material.map=texture;o.material.color.setRGB(1,1,1);o.material.needsUpdate=true}}
 // Exact deformed page point + surface differential (true triangle interpolation, not a fixed rectangular overlay).
 function samplePageSurface(side,u=.5,v=.5){
  invariant(pageSurfaces[side]?.length===1,'actual page surface missing');const mesh=pageSurfaces[side][0],g=mesh.geometry,uv=g.getAttribute('uv'),ind=g.index;const n=ind?ind.count:g.getAttribute('position').count;let point=null;root.updateMatrixWorld(true);
  for(let i=0;i<n;i+=3){const ia=ind?ind.getX(i):i,ib=ind?ind.getX(i+1):i+1,ic=ind?ind.getX(i+2):i+2;const ax=uv.getX(ia),ay=uv.getY(ia),bx=uv.getX(ib),by=uv.getY(ib),cx=uv.getX(ic),cy=uv.getY(ic);const e1x=bx-ax,e1y=by-ay,e2x=cx-ax,e2y=cy-ay,det=e1x*e2y-e1y*e2x;if(Math.abs(det)<1e-10)continue;
   const b=((u-ax)*e2y-(v-ay)*e2x)/det,c=(e1x*(v-ay)-e1y*(u-ax))/det,a=1-b-c;if(a<-.00001||b<-.00001||c<-.00001)continue;
   const A=mesh.getVertexPosition(ia,new THREE.Vector3()).applyMatrix4(mesh.matrixWorld),B=mesh.getVertexPosition(ib,new THREE.Vector3()).applyMatrix4(mesh.matrixWorld),C=mesh.getVertexPosition(ic,new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);const dx=B.clone().sub(A),dy=C.clone().sub(A);const du=dx.clone().multiplyScalar(e2y).addScaledVector(dy,-e1y).multiplyScalar(1/det),dv=dy.clone().multiplyScalar(e1x).addScaledVector(dx,-e2x).multiplyScalar(1/det);const normal=dx.clone().cross(dy).normalize();point={position:A.multiplyScalar(a).addScaledVector(B,b).addScaledVector(C,c),du,dv,normal,mesh,uv:new THREE.Vector2(u,v)};break;
  }invariant(point,'requested UV lies outside actual source page '+side);return point;
 }
 function bindingSeamAudit(){const q=coverHinge.quaternion,S=coverHinge.position.clone().add(new THREE.Vector3(.0018*d[0],0,0).applyQuaternion(q)),B=coverHinge.position.clone().add(new THREE.Vector3(.0018*d[0],0,-.006*d[2]).applyQuaternion(q));let jointS=0,jointB=0,spineS=0,nS=0,nB=0,nP=0;for(const b of bindingMeshes){const pp=b.mesh.geometry.getAttribute('position');for(let i=0;i<pp.count;i++){const x=b.baseP[3*i]/d[0],z=b.baseP[3*i+2]/d[2];let goal=null,name=null;if(b.type==='joint'&&Math.abs(z-.0935)<.000001){goal=S;name='s'}else if(b.type==='joint'&&Math.abs(z-.0875)<.000001){goal=B;name='b'}else if(b.type==='spine'&&x>.021998&&Math.abs(z-.0935)<.000003){goal=S;name='p'}if(goal){const v=b.mesh.getVertexPosition(i,new THREE.Vector3()),err=Math.hypot(v.x-goal.x,v.z-goal.z)*1000;if(name==='s'){jointS=Math.max(jointS,err);nS++}else if(name==='b'){jointB=Math.max(jointB,err);nB++}else{spineS=Math.max(spineS,err);nP++}}}}return{actualJointSpineEndpointErrorMm:jointS,actualJointCoverEndpointErrorMm:jointB,actualSpineFrontEndpointErrorMm:spineS,actualEndpointCounts:[nS,nB,nP]}}
 function dispose(){if(disposed)return;disposed=true;mixer.stopAllAction();mixer.uncacheRoot(rigid);for(const g of ownedGeometries)g.dispose();for(const m of ownedMaterials)m.dispose();root.removeFromParent()}
 resetToShelf();return {root,rig:rigid,chapterRoot:routeName,routeKey:sel.routeKey,title:sel.title,manifestRoute:sel,restPosition,restQuaternion,scale:root.scale,clip,clipDuration:clip.duration,physicalScaleXYZ:d.slice(),pageSurfaces,setProgress,getProgress:()=>progress,resetToShelf,setPageTexture,samplePageSurface,bindingSeamAudit,dispose};
}
