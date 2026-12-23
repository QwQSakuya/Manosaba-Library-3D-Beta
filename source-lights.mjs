/* Source-linked actual rect/point light approximation. Lambert diffuse
 * on baked receivers is provided by real material-space Cycles lightmaps;
 * runtime lights supply view-dependent response using authored positions,
 * shapes, colors and membership, not synthetic hard floor highlights. */
import * as THREE from 'three';

export async function buildSourceLights(scene,renderer,manifest,config,nodeGPU){
 if(!manifest.originalBlenderLights?.length||!manifest.receiverLinks)throw Error('Missing actual source light membership; cannot claim source-linked lighting');
 const areaLib=await import('three/addons/lights/RectAreaLightUniformsLib.js');
 if(!nodeGPU)areaLib.RectAreaLightUniformsLib.init();
 else {const {RectAreaLightTexturesLib}=await import('three/addons/lights/RectAreaLightTexturesLib.js');nodeGPU.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());}
 const actual=[];
 for(const l of manifest.originalBlenderLights){
  let light;
  if(l.type==='area'){
   const w=Math.max(.03,l.size),h=Math.max(.03,(l.sizeY||l.size)),ellipse=['DISK','ELLIPSE'].includes(l.shape);
   const widen=ellipse?Math.sqrt(Math.PI)/2:1;
   // Equal-area rectangle for Blender disk/ellipse if present; source
   // radiometric to renderer photometric conversion requires native calibration.
   const width=w*widen,height=h*widen,area=width*height;
   light=new THREE.RectAreaLight(new THREE.Color().setRGB(...(l.linearColor??new THREE.Color(l.color).toArray())),l.energy/(Math.PI*(l.normalize===false?1:Math.max(.001,area)))*(config.sourceAreaScale??1),width,height);
   light.position.fromArray(l.position);light.lookAt(new THREE.Vector3().fromArray(l.target));
  }else if(l.type==='point'){
   light=new THREE.PointLight(new THREE.Color().setRGB(...(l.linearColor??new THREE.Color(l.color).toArray())),l.energy/(4*Math.PI)*(config.sourcePointScale??1),0,2);
   light.position.fromArray(l.position);
  }else if(l.type==='sun'){
   light=new THREE.DirectionalLight(l.color,l.energy*(config.sourceSunScale??1));light.position.fromArray(l.position);light.target.position.fromArray(l.target);scene.add(light.target);
  }else continue;
  light.name=l.name;light.userData.sourceLinked=!!l.linked;scene.add(light);actual.push(light);
 }
 if(manifest.worldAmbient&&!manifest.worldAmbient.textureLinked&&manifest.worldAmbient.strength>0){
  const c=manifest.worldAmbient.color, hemi=new THREE.HemisphereLight(c,c,manifest.worldAmbient.strength*(config.sourceWorldScale??1));hemi.name='Original world diffuse approximate';scene.add(hemi);actual.push(hemi);
 }
 return actual;
}

function materialClass(name){
 const n=name.toLowerCase();
 if(/reading desk|desk.*walnut|desk.*moulding|desk.*timber/.test(n))return 'desk';
 if(/grout|diamond.*inlay|inlay.*diamond/.test(n))return 'inlay';
 if(/stone|ochre|inlay|floor.*tile/.test(n))return 'stone';
 if(/brass|bronze|iron|metal|gilded/.test(n))return 'metal';
 if(/walnut|oak|timber|wood|moulding|coffer|bark|trunk|shelf crop.*front/.test(n))return 'wood';
 if(/book|bound|volume|binding|folio|spine|leather|chapter|paper|cover/.test(n))return 'book';
 return 'other';
}
export function assignSourceLightMasks(root,manifest,lights,renderer,config,nodeGPU){
 const names=new Map(Object.entries(manifest.receiverLinks).map(([k,v])=>[THREE.PropertyBinding.sanitizeNodeName(k),v]));
 const point=lights.filter(l=>l.isPointLight),area=lights.filter(l=>l.isRectAreaLight),dir=lights.filter(l=>l.isDirectionalLight);
 const occludedByGroup=config.provenOccludedDirectLights??{};
 const selected=(l,links,group)=>!(occludedByGroup[group]??[]).includes(l.name)&&(!l.userData.sourceLinked||links.includes(l.name));
 const records=[],clones=new Map(),specularUniforms=[],responseRecords=[],occlusionUniforms=[];const activeFactors={...(config.materialSpecularScale||{})};
 function patch(m,links,group){
  const canopy=group.startsWith('Room_CherryBlossoms_');const n=m.name.toLowerCase();let maskType=canopy?'canopy':materialClass(m.name);
  // Local V25 renderer-parity correction only. Actual source mesh/material/
  // source irradiance maps and chapter artwork remain unchanged. Distinguish
  // matte ceiling from bronze, static cabinet recess/ordinary books from hero.
  if(config.localCalibration&&!canopy){
   if(config.cal2Targeted&&/^Room_Front(Left|Right)Wood_05$/.test(group)&&n.includes('old blackened oak | front'))maskType='plinthOak';
   else if(config.cal2Targeted&&/^Room_Front(Left|Right)Wood_0[34]$/.test(group)&&(n.includes('interior cabinet shadow diffuse | 1')||n.includes('wear on moulded edge | side')))maskType='lampPanel';
   else if(config.cal2Targeted&&group.startsWith('Room_Sconces_')&&n.includes('aged warm bronze'))maskType='sconceBronze';
   else if(config.cal2Targeted&&n.includes('v25 actual warm under-desk wood | 19'))maskType='underdeskApron';
   else if(config.cal2Targeted&&n.includes('chair')&&n.includes('walnut'))maskType='chairWood';
   else if(group.startsWith('Room_Ceiling')&&maskType!=='metal')maskType='ceiling';
   else if(n.includes('v25 actual interior cabinet shadow diffuse'))maskType='recess';
   else if((n.includes('v25 actual ordinary')&&n.includes('archival leather'))||n.includes('rich historical leather'))maskType='ordinaryBook';
   else if(n.includes('v25 actual warm under-desk wood'))maskType='underdesk';
   else if(group.startsWith('Room_CherryTrunk_')||group.startsWith('Room_CherryBranches_')||group.startsWith('Room_CherryTwigs_'))maskType='treeWood';
   else if(n.includes('wall covering'))maskType='wall';
   else if(/carpet|rug/.test(n))maskType='carpet';
   else if(/indigo.*(velvet|linen)|upholstery/.test(n))maskType='cloth';
   else if(/sakura|fallen petal/.test(n))maskType='fallenPetal';
  }
  const petalFamily=/crest/i.test(m.name)?'crest':/upper/i.test(m.name)?'upper':/middle/i.test(m.name)?'middle':'lower';
  const blocked=occludedByGroup[group]??[];const key=m.uuid+'::'+links.slice().sort().join('|')+'::'+maskType+'::blocked='+blocked.slice().sort().join('|');if(clones.has(key))return clones.get(key);
  const spec=config.materialSpecularScale?.[maskType]??1;
  const diffuse=config.localCalibration?(canopy?(config.canopyDiffuseResponse?.[petalFamily]??1):(config.materialDiffuseResponse?.[maskType]??1)):1;
  const allowed=lights.filter(l=>selected(l,links,group));const effectiveNames=allowed.map(l=>l.name);
  let clone=m.clone();const normalFactor=config.materialNormalScale?.[maskType]??1;
  if(clone.normalScale&&normalFactor!==1)clone.normalScale.multiplyScalar(normalFactor);
  const colorResponse=config.materialColorResponse?.[maskType];if(colorResponse&&clone.color)clone.color.multiply(new THREE.Color().setRGB(...colorResponse));
  const sourceAmbient=m.userData.actualNativeBoundedAlbedoEmissionStrength??0;
  const ambientResponse=sourceAmbient&&config.localCalibration?(config.taggedNativeAmbientResponse?.[maskType]??1):1;
  if(sourceAmbient&&ambientResponse!==1)clone.emissiveIntensity*=ambientResponse;
  const specShadow=config.localCalibration?config.materialSpecularShadow?.[maskType]:null;const localBounce=config.cal2Targeted?config.materialLocalBounce?.[maskType]:null;const sourceMipBias=config.cal2Targeted?config.materialMipBias?.[maskType]:null;
  responseRecords.push({sourceMaterial:m.name,group,maskType,petalFamily:canopy?petalFamily:null,diffuse,ambientResponse,sourceAmbient,spec,normalFactor,colorResponse:colorResponse??null,specShadow:specShadow??null,localBounce:localBounce??null,mipBias:sourceMipBias??null});
  clone.userData={...clone.userData,sourceReceiverGroup:group,sourceLightNames:effectiveNames,physicallyOccludedDirectSources:[...blocked],sourceSpecularScale:spec,sourceDiffuseResponse:diffuse,sourceNormalFactor:normalFactor,sourceColorResponse:colorResponse??null,sourceAmbientAlbedoResponse:ambientResponse,sourceSpecShadow:specShadow??null,sourceLocalBounce:localBounce??null,sourceMipBias:sourceMipBias??null,petalFamily:canopy?petalFamily:null};
  if(nodeGPU){
   clone=renderer.library.fromMaterial(clone);
   if(!clone)throw Error('Node renderer unable to convert '+m.name);
   clone.lightsNode=nodeGPU.TSL.lights(allowed);
  }else{
   const pm={value:new Float32Array(point.map(l=>selected(l,links,group)?1:0))},am={value:new Float32Array(area.map(l=>selected(l,links,group)?1:0))},dm={value:new Float32Array(dir.map(l=>selected(l,links,group)?1:0))},sm={value:spec},df={value:diffuse};specularUniforms.push({type:maskType,uniform:sm});if(blocked.length)occlusionUniforms.push({pm,am,dm,links,group,blocked});
   clone.onBeforeCompile=shader=>{
    if(sourceMipBias){
     // Actual GPU mip footprint softening only on floor, rug and rough detail;
     // all original maps remain full size and actual near-book typography untouched.
     shader.uniforms.uActualMapMipBias={value:sourceMipBias.map??0};shader.uniforms.uActualNormalMipBias={value:sourceMipBias.normal??0};
     shader.fragmentShader='uniform float uActualMapMipBias;\nuniform float uActualNormalMipBias;\n'+shader.fragmentShader;
     const map=THREE.ShaderChunk.map_fragment,normal=THREE.ShaderChunk.normal_fragment_maps;
     if(map.includes('texture2D( map, vMapUv )'))shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',map.replace('texture2D( map, vMapUv )','texture2D( map, vMapUv, uActualMapMipBias )'));
     if(normal.includes('texture2D( normalMap, vNormalMapUv )'))shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',normal.replaceAll('texture2D( normalMap, vNormalMapUv )','texture2D( normalMap, vNormalMapUv, uActualNormalMipBias )'));
    }
    shader.uniforms.uSourcePointMask=pm;shader.uniforms.uSourceAreaMask=am;shader.uniforms.uSourceDirMask=dm;shader.uniforms.uSourceSpecularScale=sm;shader.uniforms.uSourceDiffuseResponse=df;
    const begin='#include <lights_fragment_begin>',end='#include <lights_fragment_end>';
    if(!shader.fragmentShader.includes(begin)||!shader.fragmentShader.includes(end))throw Error('Cannot apply physical source light masks to '+m.name);
    let chunk=THREE.ShaderChunk.lights_fragment_begin;
    const points='getPointLightInfo( pointLight, geometryPosition, directLight );';
    const areas='rectAreaLight = rectAreaLights[ i ];';
    const dirs='getDirectionalLightInfo( directionalLight, directLight );';
    const areaCall='RE_Direct_RectArea( rectAreaLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
    if(!chunk.includes(points)||!chunk.includes(areas)||!chunk.includes(dirs)||!chunk.includes(areaCall))throw Error('Source light binding shader chunks changed');
    chunk=chunk.replace(points,points+'\n directLight.color *= uSourcePointMask[ i ]; directLight.visible = directLight.visible && uSourcePointMask[ i ] > 0.0;')
      .replace(areas,areas+'\n rectAreaLight.color *= uSourceAreaMask[ i ];')
      .replace(dirs,dirs+'\n directLight.color *= uSourceDirMask[ i ]; directLight.visible = directLight.visible && uSourceDirMask[ i ] > 0.0;')
      .replace(areaCall,'if (uSourceAreaMask[ i ] > 0.0) { '+areaCall+' }');
    const punctualCall='RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
    chunk=chunk.replaceAll(punctualCall,'if(any(greaterThan(abs(directLight.color),vec3(0.)))) { '+punctualCall+' }');
    const declarations='\n#if NUM_POINT_LIGHTS > 0\n uniform float uSourcePointMask[ NUM_POINT_LIGHTS ];\n#endif\n#if NUM_RECT_AREA_LIGHTS > 0\n uniform float uSourceAreaMask[ NUM_RECT_AREA_LIGHTS ];\n#endif\n#if NUM_DIR_LIGHTS > 0\n uniform float uSourceDirMask[ NUM_DIR_LIGHTS ];\n#endif\nuniform float uSourceSpecularScale;\nuniform float uSourceDiffuseResponse;\n';
    shader.fragmentShader=declarations+shader.fragmentShader.replace(begin,chunk).replace(end,end+'\nreflectedLight.directSpecular *= uSourceSpecularScale;\nreflectedLight.directDiffuse *= uSourceDiffuseResponse;\nreflectedLight.indirectDiffuse *= uSourceDiffuseResponse;');
   };
   clone.customProgramCacheKey=()=> 'source-actual-light-links-v33-exactzero'+(sourceMipBias?'|scoped-native-surface-mip':'');
  }
  clones.set(key,clone);return clone;
 }
 root.traverse(o=>{
  if(!o.isMesh)return;
  let group=null,links=null;for(let node=o;node&&node!==root.parent;node=node.parent){if(names.has(node.name)){group=node.name;links=names.get(node.name);break}}
  if(!links)throw Error('No actual source receiver signature found: '+o.name);
  records.push({group,mesh:o.name,linkedCount:links.length,allowedCount:lights.filter(l=>selected(l,links,group)).length});
  if(Array.isArray(o.material))o.material=o.material.map(m=>patch(m,links,group));else o.material=patch(o.material,links,group);
 });
 return {sourceRealLights:lights.map(l=>({name:l.name,type:l.type,linked:l.userData.sourceLinked??false,intensity:l.intensity})),mappedMeshSlots:records.length,records,provenOccludedDirectLights:occludedByGroup,setOcclusionEnabled(enabled){if(nodeGPU)throw Error('Physical source-mask comparison uses WebGL2');const base=(l,links)=>!l.userData.sourceLinked||links.includes(l.name);for(const r of occlusionUniforms)for(const [ls,u] of [[point,r.pm],[area,r.am],[dir,r.dm]])for(let i=0;i<ls.length;i++)u.value[i]=(enabled?selected(ls[i],r.links,r.group):base(ls[i],r.links))?1:0;},localMaterialResponses:config.localCalibration?responseRecords:null,activeFactors,setFactors(factors){if(nodeGPU)throw Error('Dynamic material spec comparison requires WebGL2 baseline');for(const [k,v] of Object.entries(factors)){if(!Number.isFinite(v)||v<0||v>1.5)throw Error('Invalid specular factor '+k);activeFactors[k]=v}for(const {type,uniform} of specularUniforms)if(activeFactors[type]!==undefined)uniform.value=activeFactors[type];}};
}
