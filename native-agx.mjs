/* Exact native Blender stock AgX/None color management as a sampled 3D LUT.
 * This is a scene-linear -> display-linear transform, not a grading image,
 * camera projection, or reconstruction of the reference CG. */
import * as THREE from 'three';

let currentNativeLUT=null;
export function getNativeLUT(){return currentNativeLUT}
export async function applyNativeAgX(root,renderer,manifest,nodeGPU){
 if(nodeGPU)return {mode:'Three.js AgX approximation (node backend); native OCIO LUT not claimed',native:false};
 if(manifest.nativeViewTransform!=='AgX'||manifest.nativeLook!=='None'||(manifest.nativeGamma!==undefined&&Math.abs(manifest.nativeGamma-1)>.001)||manifest.nativeUseCurveMapping||manifest.nativeDisplayDevice&&manifest.nativeDisplayDevice!=='sRGB')throw Error('Native source is not stock AgX/None; regenerate color transform');
 const meta=await fetch(new URL('blender-native-agx-lut.json',import.meta.url)).then(r=>{if(!r.ok)throw Error('Native OCIO LUT metadata missing');return r.json()});
 const bytes=await fetch(new URL('blender-native-agx-lut-rgba16f.bin',import.meta.url)).then(r=>{if(!r.ok)throw Error('Native OCIO LUT data missing');return r.arrayBuffer()});
 if(bytes.byteLength!==meta.byteLength)throw Error('Native AgX LUT bytes mismatch');
 const n=meta.size, data=new Uint16Array(bytes);
 const lut=new THREE.Data3DTexture(data,n,n,n);
 lut.name='Exact installed Blender AgX-neutral display transform';lut.format=THREE.RGBAFormat;lut.type=THREE.HalfFloatType;
 lut.colorSpace=THREE.NoColorSpace;lut.minFilter=lut.magFilter=THREE.LinearFilter;lut.wrapR=lut.wrapS=lut.wrapT=THREE.ClampToEdgeWrapping;
 lut.generateMipmaps=false;lut.unpackAlignment=1;lut.needsUpdate=true;
 const old='vec3 CustomToneMapping( vec3 color ) { return color; }';
 const shader=THREE.ShaderChunk.tonemapping_pars_fragment;
 if(!shader.includes(old))throw Error('Three custom tone mapping chunk changed');
 THREE.ShaderChunk.tonemapping_pars_fragment=shader.replace(old,`
 uniform highp sampler3D uNativeBlenderAgX;
 vec3 CustomToneMapping( vec3 color ) {
   vec3 sceneLinear=clamp(color*toneMappingExposure,vec3(0.0),vec3(${meta.maxSceneLinear.toFixed(1)}));
   vec3 uv=log2(vec3(1.0)+sceneLinear*${meta.gain.toFixed(1)})/${meta.logRange.toFixed(12)};
   uv=uv*${((n-1)/n).toFixed(12)}+vec3(${(.5/n).toFixed(12)});
   return texture(uNativeBlenderAgX,uv).rgb;
 }
 `);
 currentNativeLUT={texture:lut,meta};
 const uniform={value:lut},seen=new Set();
 root.traverse(o=>{
  if(!o.isMesh)return;
  for(const m of (Array.isArray(o.material)?o.material:[o.material])){
   if(seen.has(m.uuid))continue;seen.add(m.uuid);
   const previous=m.onBeforeCompile,prevKey=m.customProgramCacheKey;
   m.onBeforeCompile=function(shader,r){previous?.call(this,shader,r);shader.uniforms.uNativeBlenderAgX=uniform};
   m.customProgramCacheKey=function(){return (prevKey?.call(this)||'')+'|native-blender-agx-lut-v1'};
   m.needsUpdate=true;
  }
 });
 renderer.toneMapping=THREE.CustomToneMapping;
 return {mode:'Actual installed Blender OCIO AgX/None transform',native:true,exposure:renderer.toneMappingExposure,size:n,validation:meta.validation,sha256:meta.sha256,materials:seen.size};
}
