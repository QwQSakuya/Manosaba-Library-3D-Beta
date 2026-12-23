/* Source-derived tree LOD.  Exact accepted V30b/V32 high geometries remain
 * untouched. Low variants retain source vertex attributes (including UV0/UV1,
 * normal quantization and actual per-material blossoms), no impostors,
 * point-cloud replacement, projection or placement change.
 */
import * as THREE from './vendor/build/three.module.js';

const near=(a,b,e=1e-5)=>Math.abs(a-b)<=e;
const sig=(o,part)=>{for(let n=o;n;n=n.parent)if((n.name||'').startsWith(part))return true;return false};
const raw=(a,i,k)=>a.isInterleavedBufferAttribute?a.data.array[i*a.data.stride+a.offset+k]:a.array[i*a.itemSize+k];
const norm=(a,i,k)=>k===0?a.getX(i):k===1?a.getY(i):a.getZ(i);
const exactPoint=(p,i,j)=>raw(p,i,0)===raw(p,j,0)&&raw(p,i,1)===raw(p,j,1)&&raw(p,i,2)===raw(p,j,2);
const triangles=g=>g.index?g.index.count/3:g.attributes.position.count/3;
const attrBytes=g=>Object.values(g.attributes).reduce((s,a)=>s+a.count*a.itemSize*(a.isInterleavedBufferAttribute?a.data.array.BYTES_PER_ELEMENT:a.array.BYTES_PER_ELEMENT),0)+(g.index?.array.byteLength||0);

function compact(full,indices,extra={}){
 const count=full.attributes.position.count, remap=new Int32Array(count);
 remap.fill(-1);
 const used=new Uint32Array(count), mapped=new Uint32Array(indices.length);
 let n=0;
 for(let i=0;i<indices.length;i++){
   const old=indices[i]; if(old>=count)throw Error('LOD index outside actual source');
   let k=remap[old];if(k<0){k=n;remap[old]=n;used[n++]=old}
   mapped[i]=k;
 }
 const out=new THREE.BufferGeometry();
 const sourceAttributeNames=Object.keys(full.attributes);
 for(const [name,a] of Object.entries(full.attributes)){
   if(a.count!==count)throw Error('LOD refuses mismatched source attribute '+name);
   const src=a.isInterleavedBufferAttribute?a.data.array:a.array;
   const stride=a.isInterleavedBufferAttribute?a.data.stride:a.itemSize,offset=a.isInterleavedBufferAttribute?a.offset:0;
   const dest=new src.constructor(n*a.itemSize);
   for(let i=0;i<n;i++){const start=used[i]*stride+offset,base=i*a.itemSize;for(let j=0;j<a.itemSize;j++)dest[base+j]=src[start+j]}
   const b=new THREE.BufferAttribute(dest,a.itemSize,a.normalized);
   if(a.gpuType!==undefined)b.gpuType=a.gpuType;
   b.name=a.name||name;out.setAttribute(name,b);
 }
 out.setIndex(new THREE.BufferAttribute(n<=65535?new Uint16Array(mapped):mapped,1));
 full.computeBoundingBox();out.computeBoundingBox();
 const high=full.boundingBox.clone(), actualLow=out.boundingBox.clone();
 // Frustum culling uses the original conservative high bound; actual low
 // bounds are separately audited rather than claiming equality.
 out.boundingBox=high.clone();
 if(full.boundingSphere)out.boundingSphere=full.boundingSphere.clone();
 else{full.computeBoundingSphere();out.boundingSphere=full.boundingSphere.clone()}
 const boundsError=Math.max(...[0,1,2].flatMap(k=>[Math.abs(actualLow.min.getComponent(k)-high.min.getComponent(k)),Math.abs(actualLow.max.getComponent(k)-high.max.getComponent(k))]));
 return {geometry:out,audit:{fullTriangles:triangles(full),lowTriangles:triangles(out),fullVertices:count,lowVertices:n,
   fullRawAttributeBytes:attrBytes(full),lowRawAttributeBytes:attrBytes(out),attributes:sourceAttributeNames,
   actualHighBounds:[high.min.toArray(),high.max.toArray()],actualLowBounds:[actualLow.min.toArray(),actualLow.max.toArray()],
   maxLocalBoundsError:boundsError,exactSourceVertexAttributeCopies:true,...extra}};
}

export function blossomLOD(full,facesPerFlower=10){
 const pos=full.attributes.position, ind=full.index?.array;
 if(!ind||pos.count%36!==0||ind.length!==pos.count/36*90)throw Error('Unexpected source blossom geometry topology');
 if(![10,15].includes(facesPerFlower))throw Error('Source-derived blossom LOD supports 10 or 15 faces');
 const N=pos.count/36, out=new Uint32Array(N*facesPerFlower*3);
 let at=0;
 for(let g=0;g<N;g++){
   const root=g*36;
   // Audit all actual index tuples; do not guess shape from vertex count.
   for(let pet=0;pet<5;pet++){
     const start=root+pet*7+1;
     for(let k=0;k<6;k++){
       const i=g*90+pet*18+k*3;
       if(ind[i]!==root||ind[i+1]!==start+k||ind[i+2]!==start+k+1)throw Error('Actual blossom connectivity differs at '+g+' '+pet);
     }
     // Three/four actual source petal perimeter vertices. Alternating
     // original tip corners at far LOD avoids systematic silhouette bias.
     const kept=facesPerFlower===10?[start,start+((g+pet)%2?4:2),start+6]:[start,start+2,start+4,start+6];
     for(let k=0;k<kept.length-1;k++){out[at++]=root;out[at++]=kept[k];out[at++]=kept[k+1]}
   }
 }
 if(at!==out.length)throw Error('Blossom LOD count audit failed');
 return compact(full,out,{kind:'blossoms',actualBlossoms:N,sourceCenterVerticesRetained:N,sourceTrianglesPerBlossom:30,lowTrianglesPerBlossom:facesPerFlower,sourceConnectivityValidated:true});
}

export function twigLOD(full,worldScale=1,config={}){
 const pos=full.attributes.position,uv=full.attributes.uv, ind=full.index?.array;
 if(!ind||!uv)throw Error('Actual twig indexed geometry or UV0 absent');
 const out=new Uint32Array(ind.length);let dest=0,p=0,physicalTubes=0,sourceRings=0,retainedRings=0,sourceQuads=0,lowQuads=0,capsTriangles=0;
 const maxStep=Math.max(1,Math.min(4,config.twigRingStep??3)), tolerance=(config.twigErrorMeters??.005)/Math.max(worldScale,1e-12);
 function quadAt(i){
   if(i+5>=ind.length)return null;
   const a=ind[i],b=ind[i+1],c=ind[i+2],d=ind[i+5];
   if(ind[i+3]!==a||ind[i+4]!==c)return null;
   const u0=uv.getX(a),u1=uv.getX(b),v0=uv.getY(a),v1=uv.getY(c);
   if(u1-u0<.05||!near(uv.getX(c),u1)||!near(uv.getX(d),u0)||!near(uv.getY(b),v0)||!near(uv.getY(d),v1)||near(v0,v1))return null;
   return {a,b,c,d,u0,u1,v0,v1};
 }
 function intervalAt(i){
   const q=quadAt(i);if(!q||!near(q.u0,0))return null;
   const sides=Math.round(1/(q.u1-q.u0));
   if(sides<5||sides>12||!near(q.u1,1/sides,1e-4))return null;
   const ra=[],rb=[];
   for(let j=0;j<sides;j++){
     const t=j===0?q:quadAt(i+j*6);
     if(!t||!near(t.u0,j/sides,1e-4)||!near(t.u1,(j+1)/sides,1e-4)||!near(t.v0,q.v0)||!near(t.v1,q.v1))return null;
     if(j&&(!exactPoint(pos,ra[j-1].end,t.a)||!exactPoint(pos,rb[j-1].end,t.d)))return null;
     ra.push({start:t.a,end:t.b});rb.push({start:t.d,end:t.c});
   }
   return {sides,v0:q.v0,v1:q.v1,ra:[...ra.map(v=>v.start),ra.at(-1).end],rb:[...rb.map(v=>v.start),rb.at(-1).end],next:i+sides*6};
 }
 const putTri=(a,b,c)=>{out[dest++]=a;out[dest++]=b;out[dest++]=c};
 const point=(i)=>[norm(pos,i,0),norm(pos,i,1),norm(pos,i,2)];
 function lineError2(i,a,b){
   const x=point(i),v=point(a),w=point(b),d=[w[0]-v[0],w[1]-v[1],w[2]-v[2]];
   const dd=d[0]*d[0]+d[1]*d[1]+d[2]*d[2];
   const t=dd?Math.max(0,Math.min(1,((x[0]-v[0])*d[0]+(x[1]-v[1])*d[1]+(x[2]-v[2])*d[2])/dd)):0;
   return (x[0]-v[0]-t*d[0])**2+(x[1]-v[1]-t*d[1])**2+(x[2]-v[2]-t*d[2])**2;
 }
 while(p<ind.length){
   let o=intervalAt(p);
   if(!o){putTri(ind[p],ind[p+1],ind[p+2]);capsTriangles++;p+=3;continue}
   const rings=[o.ra,o.rb], sides=o.sides;
   p=o.next;sourceQuads+=sides;
   while(p<ind.length){
     const n=intervalAt(p);
     if(!n||n.sides!==sides||!near(n.v0,o.v1)||!exactPoint(pos,n.ra[0],rings.at(-1)[0]))break;
     rings.push(n.rb);sourceQuads+=sides;p=n.next;o=n;
   }
   physicalTubes++;sourceRings+=rings.length;
   // Three original ring corners, including exact source U seam endpoint.
   const corners=[0,Math.floor(sides/3),Math.floor(sides*2/3),sides];
   const kept=[0];let k=0;
   while(k<rings.length-1){
     let end=Math.min(rings.length-1,k+maxStep);
     for(;end>k+1;end--){
       let ok=true;
       for(let z=k+1;z<end&&ok;z++)for(let s=0;s<corners.length-1;s++){
         const j=corners[s];if(lineError2(rings[z][j],rings[k][j],rings[end][j])>tolerance*tolerance){ok=false;break}
       }
       if(ok)break;
     }
     kept.push(end);k=end;
   }
   retainedRings+=kept.length;
   for(let i=0;i<kept.length-1;i++){
     const a=rings[kept[i]],b=rings[kept[i+1]];
     for(let j=0;j<3;j++){const l=corners[j],r=corners[j+1];putTri(a[l],a[r],b[r]);putTri(a[l],b[r],b[l]);lowQuads++}
   }
 }
 // Every actual original surface triangle consumed as physical quad or
 // exact cap/fallback. Reject unexpectedly unrecognized overall topology.
 if(sourceQuads*2+capsTriangles!==ind.length/3||sourceQuads*2<ind.length/3*.85)throw Error('Twig topology recognizer failed actual-source coverage');
 return compact(full,out.subarray(0,dest),{kind:'twigs',actualPhysicalTubes:physicalTubes,sourceRings,retainedRings,sourceQuads,lowQuads,exactCapOrFallbackTriangles:capsTriangles,maxRingPathSagMeters:config.twigErrorMeters??.005,sourceTopologyValidated:true});
}

export async function createTreeLOD(root,camera,config={}){
 root.updateMatrixWorld(true);const records=[],audits=[],errors=[];
 const scale=new THREE.Vector3(),treeBounds=new THREE.Box3();
 root.traverse(o=>{
   if(!o.isMesh||!o.geometry?.index)return;
   const blossom=sig(o,'Room_CherryBlossoms_01'),twig=sig(o,'Room_CherryTwigs_01');
   if(!blossom&&!twig)return;
   const high=o.geometry;
   try{
     o.getWorldScale(scale);const units=Math.max(Math.abs(scale.x),Math.abs(scale.y),Math.abs(scale.z));
     const made=blossom?blossomLOD(high,config.blossomTriangles??10):twigLOD(high,units,config);
     const record={mesh:o,high,low:made.geometry,lowActive:false};
     records.push(record);audits.push({mesh:o.name,worldScale:units,maxWorldBoundsErrorMeters:made.audit.maxLocalBoundsError*units,...made.audit});
     // Actual accepted high bounds transformed into world coordinates.
     high.computeBoundingBox();treeBounds.union(high.boundingBox.clone().applyMatrix4(o.matrixWorld));
   }catch(e){errors.push({mesh:o.name,error:String(e)});}
 });
 const sum=(field)=>audits.reduce((s,a)=>s+(a[field]||0),0);
 const audit={preparedMeshes:records.length,failedMeshes:errors,actualBlossoms:sum('actualBlossoms'),fullTriangles:sum('fullTriangles'),lowTriangles:sum('lowTriangles'),fullVertices:sum('fullVertices'),lowVertices:sum('lowVertices'),fullRawAttributeBytes:sum('fullRawAttributeBytes'),lowRawAttributeBytes:sum('lowRawAttributeBytes'),actualTreeHighBounds:[treeBounds.min.toArray(),treeBounds.max.toArray()],meshes:audits};
 audit.triangleSaving=1-audit.lowTriangles/Math.max(audit.fullTriangles,1);
 audit.vertexSaving=1-audit.lowVertices/Math.max(audit.fullVertices,1);
 // A partial blossom group would make actual bloom count unverifiable.
 if(errors.length||audit.actualBlossoms!==56288){
   for(const r of records)r.low.dispose();
   return {audit:{...audit,enabled:false,reason:'actual source audit failed; all original high geometries remain'},update:()=>false,dispose:()=>{}};
 }
 audit.enabled=true;
 const position=new THREE.Vector3();const far=config.farDistance??9.5,near=config.nearDistance??7.5,motionDistance=config.motionDistance??6.5;
 let state=false;
 function update(cam,{motion=false,exact=false}={}){
   cam.getWorldPosition(position);const d=treeBounds.distanceToPoint(position);
   // Exact/source inspection always renders the unchanged full topology;
   // near camera always high. Hysteresis avoids repetitive toggles.
   const want=!exact&&(state?d>near:d>(motion?motionDistance:far))&&d>near;
   if(want===state)return false;
   for(const r of records){r.mesh.geometry=want?r.low:r.high;r.lowActive=want}
   state=want;audit.activeMode=want?'low':'high';audit.currentDistance=d;return true;
 }
 update(camera);
 return {audit,update,dispose(){for(const r of records){r.mesh.geometry=r.high;r.low.dispose()}state=false;}};
}
