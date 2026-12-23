/* Physical repack of actual source books, not a texture relabel or synthetic
 * spine wall. All native source shapes, actual material-space UV0/UV1, normals
 * and indexed triangles are unchanged; only source world X differs. Each of
 * 24 actual physical rows has every source file in aisle-to-outside sequence,
 * then existing decorative fill. Source cabinet and receiver never change. */
import * as THREE from 'three';
const check=(o,m)=>{if(!o)throw Error('Contiguous exact source shelves: '+m)};
const collect=n=>{const a=[];n.traverse(o=>{if(o.isMesh)a.push(o)});return a};
export async function applyContiguousShelves(root,provided=null){
 const spec=provided??await fetch(new URL('./contiguous-shelves.json',import.meta.url)).then(r=>{check(r.ok,'missing source layout');return r.json()});
 check(spec.ordinaryCount===1341&&spec.authoredCount===13,'incorrect source inventory counts');
 check(!root.userData.actualContiguousShelves,'repack already applied');root.updateMatrixWorld(true);
 let donorCount=0,vertCount=0,triCount=0,meshCount=0,authoredCount=0;
 for(const [name,records] of Object.entries(spec.ordinaryGroups)){
  const source=root.getObjectByName(name);check(source,'source bookcase missing '+name);const meshes=collect(source),prepared=new Map();
  for(const v of records){donorCount++;let sourceTris=0;for(const [pi,start,count] of v.ranges){
   const mesh=meshes[pi],g=mesh?.geometry,idx=g?.index?.array,p=g?.attributes?.position;check(idx&&p&&start>=0&&start+count<=idx.length/3,'actual source triangle refs invalid '+v.id);
   if(!prepared.has(pi)){
    const a=new Float32Array(p.count*3);for(let i=0;i<p.count;i++){a[i*3]=p.getX(i);a[i*3+1]=p.getY(i);a[i*3+2]=p.getZ(i);}
    const inv=mesh.matrixWorld.clone().invert(),origin=new THREE.Vector3().applyMatrix4(inv),axis=new THREE.Vector3(1,0,0).applyMatrix4(inv).sub(origin);prepared.set(pi,{mesh,g,p,a,axis,owners:new Map()});
   }
   const q=prepared.get(pi),owners=q.owners,delta=q.axis.clone().multiplyScalar(v.dx);
   for(let ti=start;ti<start+count;ti++)for(let j=0;j<3;j++){
    const i=idx[ti*3+j];if(owners.has(i)){check(owners.get(i)===v.id,'source book vertices shared by different donors '+v.id);continue;}
    owners.set(i,v.id);q.a[i*3]+=delta.x;q.a[i*3+1]+=delta.y;q.a[i*3+2]+=delta.z;vertCount++;
   }
   sourceTris+=count;
  }check(sourceTris===268,'source donor triangles differ '+v.id);triCount+=sourceTris;}
  for(const q of prepared.values()){q.g.setAttribute('position',new THREE.BufferAttribute(q.a,3));q.g.computeBoundingBox();q.g.computeBoundingSphere();meshCount++;}
 }
 for(const [name,dx] of Object.entries(spec.authored)){const n=root.getObjectByName(name);check(n&&n.parent,'original authored physical book unavailable '+name);const inv=n.parent.matrixWorld.clone().invert(),local=new THREE.Vector3(dx,0,0).applyMatrix4(inv).sub(new THREE.Vector3().applyMatrix4(inv));n.position.add(local);n.updateMatrixWorld(true);authoredCount++;}
 check(donorCount===spec.ordinaryCount&&authoredCount===spec.authoredCount&&triCount===1341*268&&vertCount===spec.actualUniqueTranslatedVertices,'source coverage mismatch');
 root.updateMatrixWorld(true);
 const audit={ordinaryVolumes:donorCount,authoredVolumes:authoredCount,actualTranslatedVertices:vertCount,sourceTrianglesRetained:triCount,sourceMeshesUpdated:meshCount,additionalTriangles:0,additionalDrawCalls:0,sourceThicknessUnchanged:true,sourceUV0UV1NormalsUnchanged:true,heroWorldXOffset:spec.authored['chapter-a1-01']};
 root.userData.actualContiguousShelves=audit;return audit;
}
