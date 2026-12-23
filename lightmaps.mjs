import * as THREE from 'three';
// No camera projection: baked irradiance is sampled from each surface's second UV
// set. Original baseColor/normal/roughness/metallic/ao remain PBR independent.
export async function attachLightmaps(root, entries, baseURL, renderer, nodeGPU, realLights,ktxLoader=null,onProgress=null){
  const loader=new THREE.TextureLoader(),cache=new Map(),records=[],matched=new Map(),allClones=[];
  async function texture(entry){
    const url=new URL(entry.texture,baseURL).href;
    const key=[url,entry.channel??1,entry.colorSpace??'linear',entry.flipY??false].join('|');
    if(cache.has(key))return cache.get(key);
    const t=url.endsWith('.ktx2')?(ktxLoader?await ktxLoader.loadAsync(url):(()=>{throw Error('KTX lightmap requires actual KTX2Loader')})()):await loader.loadAsync(url);
    t.channel=entry.channel??1;
    t.colorSpace=entry.colorSpace==='srgb'?THREE.SRGBColorSpace:THREE.NoColorSpace;
    t.flipY=entry.flipY??false;
    t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;
    t.generateMipmaps=entry.mipmaps??false;
    t.minFilter=t.generateMipmaps?THREE.LinearMipmapLinearFilter:THREE.LinearFilter;
    t.magFilter=THREE.LinearFilter;
    t.anisotropy=Math.min((renderer.capabilities?.getMaxAnisotropy?.()??renderer.getMaxAnisotropy?.()??1),8);
    t.needsUpdate=true;
    cache.set(key,t);
    return t;
  }
  const total=entries?.length??0;let loaded=0;onProgress?.({loaded,total});
  for(const entry of entries??[]){
    if(!entry.texture)throw Error('Lightmap entry lacks irradiance texture');
    if(!entry.materials?.length&&!entry.meshes?.length&&!entry.all)throw Error('Lightmap entry lacks explicit receiver selection');
    const t=await texture(entry),chan=entry.channel??1,uvName=chan?'uv'+chan:'uv';
    const selected=[];
    root.traverse(o=>{
      if(!o.isMesh)return;
      const ms=Array.isArray(o.material)?o.material:[o.material];
      for(let i=0;i<ms.length;i++){
        const m=ms[i], names=(entry.meshes??[]).map(n=>THREE.PropertyBinding.sanitizeNodeName(n));
        let byMesh=false;
        // GLTFLoader creates child meshes for multi-primitive node. The
        // source lightmap belongs to the whole parent node and all its slots.
        for(let node=o;node&&node!==root.parent;node=node.parent){if(names.includes(node.name)||entry.meshes?.includes(node.name)){byMesh=true;break}}
        const byMat=entry.materials?.includes(m.name);
        if(entry.all||byMesh||byMat)selected.push({o,i,m});
      }
    });
    if(!selected.length)throw Error('No GLB mesh/material matched lightmap '+entry.texture);
    const clones=new Map;
    for(const {o,i,m} of selected){
      if(!o.geometry.getAttribute(uvName))throw Error(o.name+' / '+m.name+' missing '+uvName);
      if(!m.isMeshStandardMaterial&&!m.isMeshPhysicalMaterial)throw Error('Lightmap requires PBR material: '+m.name);
      const meshKey=o.uuid+':'+i;
      if(matched.has(meshKey))throw Error('Multiple lightmaps selected for one receiver: '+o.name);
      matched.set(meshKey,entry.texture);
      let clone=clones.get(m.uuid);
      if(!clone){
        clone=m.clone();const inheritedCompile=m.onBeforeCompile,inheritedCache=m.customProgramCacheKey;clone.lightMap=t;clone.lightMapIntensity=entry.intensity??1;
        const blend={value:1};
        // A full Cycles diffuse bake includes both direct and indirect light.
        // Preserve real runtime specular and the independently textured PBR
        // base/normal, but avoid duplicate punctual and hemisphere diffuse.
        if(entry.includesDirect&&nodeGPU){
          class BakedPhysicalLightingModel extends nodeGPU.PhysicalLightingModel {
            direct(data,builder){if(m.userData.sourceSpecularScale!==undefined)data={...data,lightColor:data.lightColor.mul(m.userData.sourceSpecularScale)};super.direct(data,builder);data.reflectedLight.directDiffuse.assign(nodeGPU.TSL.vec3(0))}
            directRectArea(data,builder){if(m.userData.sourceSpecularScale!==undefined)data={...data,lightColor:data.lightColor.mul(m.userData.sourceSpecularScale)};super.directRectArea(data,builder);data.reflectedLight.directDiffuse.assign(nodeGPU.TSL.vec3(0))}
          }
          clone=renderer.library.fromMaterial(clone);
          if(!clone)throw Error('Node renderer cannot convert '+m.name);
          clone.lightsNode=nodeGPU.TSL.lights(realLights.filter(l=>!l.isHemisphereLight&&!l.isAmbientLight&&(!m.userData.sourceLightNames||m.userData.sourceLightNames.includes(l.name))));
          clone.setupLightingModel=()=>new BakedPhysicalLightingModel(clone.useClearcoat,clone.useSheen,clone.useIridescence,clone.useAnisotropy,clone.useTransmission,clone.useDispersion);
        } else if(entry.includesDirect){
          clone.onBeforeCompile=(shader,r)=>{
            if(inheritedCompile)inheritedCompile.call(clone,shader,r);
            const begin='#include <lights_fragment_maps>',end='#include <lights_fragment_end>';
            if(!shader.fragmentShader.includes(begin)||!shader.fragmentShader.includes(end))throw Error('Cannot isolate duplicate runtime diffuse');
            shader.uniforms.uBakedBlend=blend;
            const visibility=m.userData.sourceSpecShadow,bounce=m.userData.sourceLocalBounce;
            if(visibility){shader.uniforms.uActualSpecShadow={value:new THREE.Vector3(...visibility)};shader.fragmentShader='uniform vec3 uActualSpecShadow;\n'+shader.fragmentShader;}
            if(bounce){shader.uniforms.uActualLocalBounceRange={value:new THREE.Vector2(...bounce.range)};shader.uniforms.uActualLocalBounceGain={value:new THREE.Vector3(...bounce.gain)};shader.fragmentShader='uniform vec2 uActualLocalBounceRange;\nuniform vec3 uActualLocalBounceGain;\n'+shader.fragmentShader;}
            shader.fragmentShader='uniform float uBakedBlend;\n'+shader.fragmentShader;
            // Exact algebraic optimization: direct diffuse is multiplied by
            // (1-uBakedBlend) below. At a fully baked receiver that contribution
            // is identically zero, so don't execute the duplicate LTC diffuse
            // integral or Lambert term. Debug unbaked toggle still uses original.
            const phys=THREE.ShaderChunk.lights_physical_pars_fragment;
            const rect='reflectedLight.directDiffuse += lightColor * material.diffuseColor * LTC_Evaluate( normal, viewDir, position, mat3( 1.0 ), rectCoords );';
            const punctual='reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
            if(phys.includes(rect)&&phys.includes(punctual))shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_pars_fragment>',phys.replace(rect,'if(uBakedBlend<.999999){ '+rect+' }').replace(punctual,'if(uBakedBlend<.999999){ '+punctual+' }'));
            
            shader.fragmentShader=shader.fragmentShader.replace(begin,'#if defined( RE_IndirectDiffuse )\nirradiance *= 1.0-uBakedBlend;\n#endif\n'+begin);
            shader.fragmentShader=shader.fragmentShader.replace(end,end+'\nreflectedLight.directDiffuse *= 1.0-uBakedBlend;'+(visibility?'\n#ifdef USE_LIGHTMAP\nfloat nativeLocalIrradiance=dot(texture2D(lightMap,vLightMapUv).rgb*lightMapIntensity,vec3(.2126,.7152,.0722));float localSpecVisibility=mix(uActualSpecShadow.x,1.,smoothstep(uActualSpecShadow.y,uActualSpecShadow.z,nativeLocalIrradiance));reflectedLight.directSpecular*=mix(1.,localSpecVisibility,uBakedBlend);\n#endif\n':'')+(bounce?'\n#ifdef USE_LIGHTMAP\nfloat actualShadowLuma=dot(texture2D(lightMap,vLightMapUv).rgb*lightMapIntensity,vec3(.2126,.7152,.0722));float shadowResponse=smoothstep(.015,.08,actualShadowLuma)*(1.-smoothstep(uActualLocalBounceRange.x,uActualLocalBounceRange.y,actualShadowLuma));reflectedLight.indirectDiffuse*=mix(vec3(1.),uActualLocalBounceGain,shadowResponse*uBakedBlend);\n#endif\n':''));
          };
          clone.customProgramCacheKey=()=> 'material-space-full-diffuse-v33-noduplicate-'+(m.userData.sourceLightNames?'linked':'unlinked')+(m.userData.sourceSpecShadow?'|actual-irradiance-spec-visibility':'')+(m.userData.sourceLocalBounce?'|bounded-real-map-local-bounce':'')+(m.userData.sourceMipBias?'|scoped-native-surface-mip':'');
        }
        allClones.push({clone,blend,intensity:entry.intensity??1});
        clone.needsUpdate=true;clones.set(m.uuid,clone);
      }
      if(Array.isArray(o.material)){
        const ms=o.material.slice();ms[i]=clone;o.material=ms;
      }else o.material=clone;
    }
    records.push({texture:entry.texture,dimensions:[t.image.width,t.image.height],receiverSlots:selected.length,uv:uvName,includesDirect:!!entry.includesDirect,intensity:entry.intensity??1});
    onProgress?.({loaded:++loaded,total});
  }
  return {records,setActive(active){if(nodeGPU&&!active)throw Error('Node baked model comparison uses a separate raw config');for(const {clone,blend,intensity} of allClones){blend.value=active?1:0;clone.lightMapIntensity=active?intensity:0;}}};
}
