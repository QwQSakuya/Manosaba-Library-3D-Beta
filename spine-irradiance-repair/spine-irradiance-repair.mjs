/* Repair verified missing baked irradiance on the source-authored leather spine.
 * Only the exact 10 affected source primitive UV1 attributes + their existing
 * unique lightMap references change. No UV0/artwork/normal/ORM, positions,
 * indices, source room lightmaps, draw counts, title/route or material gain edits.
 * Texture is source UV0 -> actual original UV1 chart reconstruction, not
 * screen-space projection. Call after actual row promotion and source lightmaps. */
import * as THREE from 'three';
const check=(ok,message)=>{if(!ok)throw Error(message)};
const materialCount=(scene,m)=>{let n=0;scene.traverse(o=>{if(o.isMesh)for(const x of Array.isArray(o.material)?o.material:[o.material])if(x===m)n++});return n};
function exactSpine(scene,source,rec){
 const root=scene.getObjectByName(rec.node);
 check(root,'Source authored book not found: '+rec.node);
 const wanted=source==='chapter-a1-01'?rec.sourceMaterial:'Archive neutral spine | '+source, found=[];
 root.traverse(o=>{if(o.isMesh&&!Array.isArray(o.material)&&o.material?.name===wanted)found.push(o)});
 check(found.length===1,'Expected exactly one authored spine: '+source+' '+found.length);
 return found[0]
}
export function applyAuthoredSpineIrradianceRepair(scene,spec,repairTexture){
 check(spec.width===1024&&spec.height===512&&Object.keys(spec.books).length===13,'Invalid source correction manifest');
 check(repairTexture?.isTexture,'Actual material-space repair texture missing');repairTexture.colorSpace=THREE.SRGBColorSpace;repairTexture.channel=1;repairTexture.flipY=false;repairTexture.wrapS=repairTexture.wrapT=THREE.ClampToEdgeWrapping;repairTexture.generateMipmaps=false;repairTexture.minFilter=THREE.LinearFilter;repairTexture.magFilter=THREE.LinearFilter;repairTexture.needsUpdate=true;
 const prepared=[],audit=[];
 for(const [source,rec] of Object.entries(spec.books)){
  const o=exactSpine(scene,source,rec),g=o.geometry,m=o.material,uv=g.getAttribute('uv'),old=g.getAttribute('uv1'),p=g.getAttribute('position'),i=g.index;
  check(uv&&old&&p&&i&&uv.count===rec.vertexCount&&old.count===uv.count&&i.count===rec.triangleCount*3,'Source spine geometry differs: '+source);
  check(materialCount(scene,m)===1,'Spine material is not unique: '+source);
  check(m.lightMap&&m.lightMap.channel===1&&Number.isFinite(m.lightMapIntensity),'Original Cycles material-space source lightmap missing: '+source);
  if(rec.changedTexelCount===0){audit.push({source,node:rec.node,unchanged:true,triangleCount:i.count/3});continue;}
  const [l,t,w,h]=rec.cellPixelBounds,mi=rec.runtimeUV0Min,ma=rec.runtimeUV0Max,uv1=new Float32Array(uv.count*2);let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
  for(let j=0;j<uv.count;j++){
   const u=uv.getX(j),v=uv.getY(j);xmin=Math.min(xmin,u);xmax=Math.max(xmax,u);ymin=Math.min(ymin,v);ymax=Math.max(ymax,v);
   const a=(u-mi[0])/(ma[0]-mi[0]),b=(v-mi[1])/(ma[1]-mi[1]);check(a>=-2e-5&&a<=1+2e-5&&b>=-2e-5&&b<=1+2e-5,'Source spine UV0 unexpectedly changed: '+source);
   uv1[2*j]=(l+Math.max(0,Math.min(1,a))*w)/spec.width;uv1[2*j+1]=(t+Math.max(0,Math.min(1,b))*h)/spec.height;
  }
  check(Math.max(Math.abs(xmin-mi[0]),Math.abs(xmax-ma[0]),Math.abs(ymin-mi[1]),Math.abs(ymax-ma[1]))<3e-6,'Exact source spine UV0 bounds mismatch: '+source)
  const attr=new THREE.BufferAttribute(uv1,2);prepared.push({o,g,m,old,oldMap:m.lightMap,attr,uv,p,i,source,rec});
  audit.push({source,node:rec.node,changedTexels:rec.changedTexelCount,outwardDarkBefore:rec.outwardDarkBefore,outwardDarkAfter:rec.outwardDarkAfter,lightMapIntensityUnchanged:m.lightMapIntensity,triangleCount:i.count/3,uv0Unchanged:true,positionUnchanged:true});
 }
 check(prepared.length===10,'Unexpected affected authored spine count '+prepared.length);
 let enabled=false;
 function setEnabled(on){enabled=!!on;for(const q of prepared){q.g.setAttribute('uv1',enabled?q.attr:q.old);q.m.lightMap=enabled?repairTexture:q.oldMap;q.m.needsUpdate=true;check(q.g.getAttribute('uv')===q.uv&&q.g.getAttribute('position')===q.p&&q.g.index===q.i,'Source protected geometry/UV0 changed '+q.source);}return enabled;}
 setEnabled(true);
 const result={affected:prepared.length,unaffected:13-prepared.length,additionalTriangles:0,additionalDrawCalls:0,textureDimensions:[spec.width,spec.height],bytesUncompressed:spec.width*spec.height*4,originalSourceMapsUnchanged:true,bookAudit:audit,texture:repairTexture,setEnabled,get enabled(){return enabled}};
 scene.userData.authoredSpineIrradianceRepair={affected:result.affected,unaffected:result.unaffected,additionalTriangles:0,textureDimensions:result.textureDimensions,bookAudit:audit};return result;
}
export async function repairAuthoredSpineIrradiance(scene,{manifestURL=new URL('./Authored-Spine-Irradiance-Repair.json',import.meta.url),renderer}={}){
 const response=await fetch(manifestURL);if(!response.ok)throw Error('Authored spine irradiance manifest missing '+response.status);const spec=await response.json(),url=new URL(spec.texture,manifestURL);
 const t=await new THREE.TextureLoader().loadAsync(url.href);check(t.image?.width===spec.width&&t.image?.height===spec.height,'Unexpected source correction texture dimensions');t.anisotropy=Math.min(renderer?.capabilities?.getMaxAnisotropy?.()??1,4);return applyAuthoredSpineIrradianceRepair(scene,spec,t);
}
