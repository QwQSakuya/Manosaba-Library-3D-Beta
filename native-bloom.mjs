/* Optional subtle real HDR radiance bloom; exact native AgX LUT output is
 * applied AFTER shared scene-linear render and bloom, never over a captured
 * screenshot, and only once. No image projection or positioned 2D glow. */
import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {getNativeLUT} from './native-agx.mjs';
export function makeNativeBloomComposer(renderer,scene,camera,bloomSettings){
 const source=getNativeLUT();if(!source)throw Error('Actual native AgX LUT must load before HDR bloom output');
 const {texture,meta}=source,n=meta.size;
 const target=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:Math.min(4,renderer.capabilities.maxSamples??0)});
 target.samples=Math.min(4,renderer.capabilities.maxSamples??0);
 const composer=new EffectComposer(renderer,target);
 composer.addPass(new RenderPass(scene,camera));
 const bloom=new UnrealBloomPass(new THREE.Vector2(800,450),bloomSettings.strength??.095,bloomSettings.radius??.30,bloomSettings.threshold??.85);
 composer.addPass(bloom);
 const shader={uniforms:{tDiffuse:{value:null},nativeLUT:{value:texture},nativeExposure:{value:renderer.toneMappingExposure}},
 vertexShader:'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
 fragmentShader:`uniform sampler2D tDiffuse;uniform highp sampler3D nativeLUT;uniform float nativeExposure;varying vec2 vUv;
 vec3 srgbTransfer(vec3 x){bvec3 cutoff=lessThanEqual(x,vec3(.0031308));vec3 lo=x*12.92;vec3 hi=1.055*pow(max(x,vec3(0.0)),vec3(1.0/2.4))-.055;return mix(hi,lo,cutoff);}
 void main(){vec3 color=clamp(texture2D(tDiffuse,vUv).rgb*nativeExposure,vec3(0.0),vec3(${meta.maxSceneLinear.toFixed(1)}));vec3 q=log2(vec3(1.0)+color*${meta.gain.toFixed(1)})/${meta.logRange.toFixed(12)};q=q*${((n-1)/n).toFixed(12)}+vec3(${(.5/n).toFixed(12)});gl_FragColor=vec4(srgbTransfer(texture(nativeLUT,q).rgb),1.0);}`};
 const output=new ShaderPass(shader);output.material.toneMapped=false;output.material.depthTest=false;output.material.depthWrite=false;
 composer.addPass(output);
 return composer;
}
