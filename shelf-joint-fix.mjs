/* Narrow runtime repair of source V30b foreground cabinet joints.
 * Exact input node names, raw quantized positions, source topology and UV1
 * retained; no material/shadow/lighting/camera edits. Idempotent on a root.
 */
import * as THREE from 'three';
const raw=(a,i,k)=>a.isInterleavedBufferAttribute?a.data.array[i*a.data.stride+a.offset+k]:a.array[i*a.itemSize+k];
const pName=m=>{for(let n=m;n;n=n.parent)if(/^Room_Front(Left|Right)Wood_0[567]$/.test(n.name||''))return n.name;return null};
function patchAttribute(mesh,name){
 const source=mesh.geometry.attributes.position;
 if(source.count!==1080||source.itemSize!==3||source.normalized||!(source.array instanceof Int16Array||source.data?.array instanceof Int16Array))return null;
 const array=new Int16Array(source.count*3);for(let i=0;i<source.count;i++)for(let k=0;k<3;k++)array[i*3+k]=raw(source,i,k);
 const local=new THREE.Vector3(),pts=[];for(let i=0;i<source.count;i++)pts.push(local.set(array[i*3],array[i*3+1],array[i*3+2]).clone().applyMatrix4(mesh.matrixWorld));
 const parent=Int32Array.from({length:source.count},(_,i)=>i);function find(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i]}return i}function join(a,b){parent[find(a)]=find(b)}
 const byPos=new Map();for(let i=0;i<source.count;i++){const key=array.slice(i*3,i*3+3).join(',');if(byPos.has(key))join(i,byPos.get(key));else byPos.set(key,i)}
 const ind=mesh.geometry.index.array;for(let i=0;i<ind.length;i+=3){join(ind[i],ind[i+1]);join(ind[i],ind[i+2])}
 const byGroup=new Map();for(let i=0;i<source.count;i++){const j=find(i);if(!byGroup.has(j))byGroup.set(j,[]);byGroup.get(j).push(i)}
 const groups=[...byGroup.values()].map(ids=>({ids,box:new THREE.Box3().setFromPoints(ids.map(i=>pts[i]))}));
 const side=name.includes('Left')?-1:1,mode=name.slice(-2),selection=[];
 for(const g of groups){
  const size=g.box.getSize(new THREE.Vector3()),ctr=g.box.getCenter(new THREE.Vector3());
  if(mode==='06'&&size.x>4.6&&size.y<.08&&size.z>1.1)selection.push(g);
  if(mode==='07'&&size.x>4.6&&size.y<.04&&size.z<.1&&g.box.min.z>.015&&g.box.max.z<.11)selection.push(g);
  if(mode==='05'&&size.x<.06&&size.y>2.3&&size.z<.11&&g.box.min.z>.03&&g.box.max.z<.14)selection.push(g);
 }
 const want=mode==='05'?4:5;if(selection.length!==want)throw Error('Shelf joint exact group audit failed '+name+' selected '+selection.length+' groups: '+JSON.stringify(groups.map(g=>[g.ids.length,g.box.min.toArray(),g.box.max.toArray()])));
 const iv=new THREE.Matrix4().copy(mesh.matrixWorld).invert();let changed=0;
 for(const g of selection){
  const ctr=g.box.getCenter(new THREE.Vector3()),min=g.box.min,max=g.box.max;
  for(const i of g.ids){
   const p=pts[i].clone();let edit=false;
   if(mode==='06'){
    // Both side caps retract from the exact coplanar outer side panel into
    // the unchanged 130mm thick timber carcass. Still >100mm insertion.
    if(p.x-min.x<.04){p.x+=.012;edit=true}
    else if(max.x-p.x<.04){p.x-=.012;edit=true}
   }else if(p.z<ctr.z){
    // Translate true existing rear bevel/cap as a set, preserving front
    // shape and UVs; close original air gap into slab by ≥8 mm.
    p.z-=min.z+.063;edit=true;
   }
   if(edit){p.applyMatrix4(iv);const xyz=p.toArray().map(Math.round);if(xyz.some(v=>v<-32768||v>32767))throw Error('quantized edit overflow '+name);for(let k=0;k<3;k++)array[i*3+k]=xyz[k];changed++}
  }
 }
 if(!changed)throw Error('none changed '+name);
 const geometry=mesh.geometry.clone();geometry.setAttribute('position',new THREE.BufferAttribute(array,3,false));geometry.computeBoundingBox();geometry.computeBoundingSphere();
 return {geometry,audit:{name,groups:selection.length,changedVertices:changed,side,mode,sourceUVMaterialTopologyPreserved:true}};
}
export function repairShelfJoints(root){
 if(root.userData.shelfJointRepair)return root.userData.shelfJointRepair;
 root.updateMatrixWorld(true);const todo=[];
 root.traverse(mesh=>{if(!mesh.isMesh)return;const name=pName(mesh);if(!name)return;if(mesh.geometry.attributes.position.count!==1080)return;const res=patchAttribute(mesh,name);if(res)todo.push([mesh,res]);});
 if(todo.length!==6)throw Error('Expected exactly 6 scoped foreground primitives, got '+todo.length);
 for(const [mesh,res] of todo)mesh.geometry=res.geometry;
 const audit={applied:true,meshes:todo.map(([m,r])=>r.audit)};root.userData.shelfJointRepair=audit;return audit;
}
