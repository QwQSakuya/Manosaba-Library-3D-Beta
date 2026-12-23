/* Bounded actual source lamp atmosphere. Single scattering along a 3D ray
 * through actual oriented (axis-aligned source) ellipsoids; depth-clipped
 * to the true opaque room, exact source native AgX display transform once.
 * No screen-space white halo texture, no generic bloom, no opaque shell. */
import * as THREE from 'three';
import {getNativeLUT} from './native-agx.mjs';
export function createPhysicalVolumeRenderer(renderer,scene,camera,manifest,settings={}){
 const v=manifest.nativeVolumes??[];
 if(v.length!==2||v.some(x=>!x.excludeOpaqueGLTF||x.interpolation!=='SMOOTHSTEP'||!x.actualPointEmitter))throw Error('Expected exactly two verified source smooth scattering ellipsoids');
 const source=getNativeLUT();if(!source)throw Error('Physical volume renderer requires exact native AgX LUT');
 const {texture,meta}=source,n=meta.size;
 const samples=Math.min(4,renderer.capabilities.maxSamples??0);
 const depth=new THREE.DepthTexture(1,1,THREE.UnsignedIntType);depth.format=THREE.DepthFormat;depth.minFilter=depth.magFilter=THREE.NearestFilter;
 const rt=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:true,depthTexture:depth,stencilBuffer:false,samples});
 rt.samples=samples;rt.resolveDepthBuffer=true;rt.texture.colorSpace=THREE.LinearSRGBColorSpace;
 const vec=a=>new THREE.Vector3().fromArray(a);
 const points=v.map(x=>x.actualPointEmitter);
 // Optional source-only incident area scattering. Use actual unlinked rect/
 // disk emitters affecting the native medium; finite-area cosine/inverse
 // square approximation, not a positioned overlay or repeated source point.
 const includeAreas=!!settings.includeActualAreaSources,areas=[],sourceRadianceScale=settings.sourceRadianceScale??1; if(sourceRadianceScale<.8||sourceRadianceScale>1.6)throw Error('Local source-medium renderer radiometric calibration out of bounded range');
 for(const vol of v){
  const center=vec(vol.center),source=(manifest.allOriginalBlenderLights??manifest.originalBlenderLights??[]).filter(l=>l.type==='area'&&!l.linked&&l.energy>.001).map(l=>{
   const p=vec(l.position),dir=vec(l.target).sub(p).normalize(),d=center.clone().sub(p),dist=d.length(),shapeFactor=['DISK','ELLIPSE'].includes(l.shape)?Math.PI/4:1,
    area=Math.max(.001,l.size*l.sizeY*shapeFactor),radius=Math.sqrt(area/Math.PI),power=l.energy*(l.normalize===false?area:1),score=power*Math.max(.12,dir.dot(d.clone().normalize()))/(dist*dist+radius*radius);
   return {name:l.name,p,dir,radius,power,linear:vec(l.linearColor??new THREE.Color(l.color).toArray()).multiplyScalar(power/Math.PI),score,dist};
  }).filter(l=>l.dist<6.0).sort((a,b)=>b.score-a.score).slice(0,4);
  while(source.length<4)source.push({name:'none',p:new THREE.Vector3(),dir:new THREE.Vector3(0,1,0),radius:1,linear:new THREE.Vector3()});areas.push(...source);
 }

 const uniforms={tScene:{value:rt.texture},tDepth:{value:depth},nativeLUT:{value:texture},nativeExposure:{value:renderer.toneMappingExposure},invProjection:{value:new THREE.Matrix4()},worldCamera:{value:new THREE.Matrix4()},eye:{value:new THREE.Vector3()},volumeCenter:{value:v.map(x=>vec(x.center))},volumeRadii:{value:v.map(x=>vec(x.radii))},scatterRGB:{value:v.map(x=>vec(x.linearRGB))},volumeParams:{value:v.map(x=>new THREE.Vector4(x.density,x.anisotropy,x.fromMin,x.fromMax))},lampPos:{value:points.map(x=>vec(x.position))},lampPower:{value:points.map(x=>vec(x.linearColor).multiplyScalar(x.energy/(4*Math.PI)))},lampRadius:{value:points.map(x=>Math.max(.035,x.size))},depthEnabled:{value:settings.depthDisabled?0:1},strength:{value:settings.enabled===false?0:1},areaPos:{value:areas.map(l=>l.p)},areaDir:{value:areas.map(l=>l.dir)},areaPower:{value:areas.map(l=>l.linear)},areaRadius:{value:areas.map(l=>l.radius)}};
 const mat=new THREE.ShaderMaterial({uniforms,depthTest:false,depthWrite:false,toneMapped:false,
 vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
 fragmentShader:`varying vec2 vUv;uniform sampler2D tScene,tDepth;uniform highp sampler3D nativeLUT;uniform float nativeExposure;uniform mat4 invProjection,worldCamera;uniform vec3 eye;uniform vec3 volumeCenter[2],volumeRadii[2],scatterRGB[2],lampPos[2],lampPower[2];uniform vec4 volumeParams[2];uniform float lampRadius[2],depthEnabled,strength;uniform vec3 areaPos[8],areaDir[8],areaPower[8];uniform float areaRadius[8];
 const float P=3.141592653589793;
 vec3 srgbTransfer(vec3 x){bvec3 cutoff=lessThanEqual(x,vec3(.0031308));vec3 lo=x*12.92;vec3 hi=1.055*pow(max(x,vec3(0.0)),vec3(1.0/2.4))-.055;return mix(hi,lo,cutoff);}
 vec2 intersectEllipsoid(int i,vec3 ray,float farT){vec3 oc=(eye-volumeCenter[i])/volumeRadii[i];vec3 rd=ray/volumeRadii[i];float a=dot(rd,rd);float b=dot(oc,rd);float c=dot(oc,oc)-1.;float h=b*b-a*c;if(h<=0.)return vec2(1.,0.);float root=sqrt(h);return vec2(max(0.,(-b-root)/a),min(farT,(-b+root)/a));}
 vec4 integrateMedium(int i,vec2 bounds,vec3 ray){if(bounds.y<=bounds.x)return vec4(0.,0.,0.,1.);float stepLen=(bounds.y-bounds.x)/20.;float tr=1.;vec3 sum=vec3(0.);vec4 par=volumeParams[i];for(int k=0;k<20;k++){vec3 at=eye+ray*(bounds.x+(float(k)+.5)*stepLen);float normalizedRadius=.5*length((at-volumeCenter[i])/volumeRadii[i]);float density=strength*par.x*(1.-smoothstep(par.z,par.w,normalizedRadius));float trans=exp(-density*stepLen);vec3 toPoint=at-lampPos[i];float ds=max(dot(toPoint,toPoint),lampRadius[i]*lampRadius[i]);float g=par.y;float cosTheta=dot(normalize(toPoint+vec3(1e-6)),-ray);float phase=(1.-g*g)/(4.*P*pow(max(.001,1.+g*g-2.*g*cosTheta),1.5));vec3 sourceRadiance=lampPower[i]*phase*scatterRGB[i]/ds;${includeAreas?'for(int j=0;j<4;j++){int k=i*4+j;vec3 da=at-areaPos[k];float da2=max(dot(da,da),1e-6);vec3 ai=da*inversesqrt(da2);float ca=max(0.,dot(areaDir[k],ai));float h=(1.-g*g)/(4.*P*pow(max(.001,1.+g*g-2.*g*dot(ai,-ray)),1.5));sourceRadiance+=areaPower[k]*ca*h*scatterRGB[i]/(da2+areaRadius[k]*areaRadius[k]);}':''}sum+=tr*(1.-trans)*sourceRadiance*${sourceRadianceScale.toFixed(4)};tr*=trans;}return vec4(sum,tr);}
 void main(){float depthSample=texture2D(tDepth,vUv).r;vec4 p=invProjection*vec4(vUv*2.-1.,mix(1.,depthSample,depthEnabled)*2.-1.,1.);p/=p.w;vec3 world=(worldCamera*p).xyz;vec3 travel=world-eye;float farT=length(travel);vec3 ray=travel/max(farT,1e-6);vec2 b0=intersectEllipsoid(0,ray,farT),b1=intersectEllipsoid(1,ray,farT);vec4 v0=integrateMedium(0,b0,ray),v1=integrateMedium(1,b1,ray);vec3 color=texture2D(tScene,vUv).rgb;
 if(b0.x<=b1.x)color=v0.rgb+v0.a*(v1.rgb+v1.a*color);else color=v1.rgb+v1.a*(v0.rgb+v0.a*color);
 color=clamp(color*nativeExposure,vec3(0.),vec3(${meta.maxSceneLinear.toFixed(1)}));vec3 q=log2(vec3(1.)+color*${meta.gain.toFixed(1)})/${meta.logRange.toFixed(12)};q=q*${((n-1)/n).toFixed(12)}+vec3(${(.5/n).toFixed(12)});gl_FragColor=vec4(srgbTransfer(texture(nativeLUT,q).rgb),1.);}`});
 const output=new THREE.Scene(),screenCamera=new THREE.Camera(),quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),mat);quad.frustumCulled=false;output.add(quad);
 const api={samples,sceneDrawAudit:null,volumeAudit:{mode:'actual bounded source single-scattering ray integration, depth-clipped',sourceVolumeCount:v.length,samples,actualLamps:points.map(x=>x.name),genericBloom:false,sourceDensity:v.map(x=>x.density),sourceVolumeNames:v.map(x=>x.name),actualUnlinkedAreaEmitters:includeAreas?areas.map(x=>x.name):[],sourceRadianceScale,areaContributionModel:includeAreas?'real source finite-area cosine/inverse-square direct scattering, no global bloom':null,unverifiedUntilBrowserQA:true},setSize(w,h){const pr=renderer.getPixelRatio();rt.setSize(Math.max(1,Math.round(w*pr)),Math.max(1,Math.round(h*pr)));},setEnabled(x){uniforms.strength.value=x?1:0;},render(){camera.updateMatrixWorld(true);uniforms.eye.value.copy(camera.position);uniforms.invProjection.value.copy(camera.projectionMatrixInverse);uniforms.worldCamera.value.copy(camera.matrixWorld);uniforms.nativeExposure.value=renderer.toneMappingExposure;renderer.setRenderTarget(rt);renderer.clear();renderer.render(scene,camera);api.sceneDrawAudit={triangles:renderer.info.render.triangles,drawCalls:renderer.info.render.calls};renderer.setRenderTarget(null);renderer.render(output,screenCamera);}};
 return api;
}
