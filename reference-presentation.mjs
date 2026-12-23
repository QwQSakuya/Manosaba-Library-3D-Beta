/* Original Manosaba presentation implementation. Independent geometry-based
 * reconstruction of the observed Interaction Library reading mechanism.
 * No reference code/assets are included. The live source sample is one DOM
 * viewport, homographically attached to the actual articulated page. */
import * as THREE from 'three';
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
export const SAMPLE_W=960,SAMPLE_H=720;
export const HOVER_WAIT=300,OPEN_DURATION=1600,ENTER_DURATION=600;
export const presentation={maxScreenWidth:.61,maxScreenHeight:.68,maxMobileWidth:.9,roomLinearDim:.36};
export function viewportQuad(x,y,w,h){return [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]}
export function mixQuad(a,b,t){return a.map((p,i)=>p.map((v,j)=>THREE.MathUtils.lerp(v,b[i][j],t)))}
export function setQuad(el,points,w=SAMPLE_W,h=SAMPLE_H){
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=points;
 const dx1=x1-x2,dx2=x3-x2,dx3=x0-x1+x2-x3,dy1=y1-y2,dy2=y3-y2,dy3=y0-y1+y2-y3;
 const det=dx1*dy2-dx2*dy1;let g=0,k=0;
 if(Math.abs(det)>1e-7){g=(dx3*dy2-dx2*dy3)/det;k=(dx1*dy3-dx3*dy1)/det}
 const a=x1-x0+g*x1,b=x3-x0+k*x3,d=y1-y0+g*y1,e=y3-y0+k*y3;
 const mat=[a/w,d/w,0,g/w,b/h,e/h,0,k/h,0,0,1,0,x0,y0,0,1];
 if(mat.some(v=>!Number.isFinite(v)))throw Error('Actual page homography is invalid');
 el.style.transform='matrix3d('+mat.map(v=>+v.toFixed(9)).join(',')+')';
 el.style.width=w+'px';el.style.height=h+'px';return points;
}
export function projectPoint(v,camera,w,h){const p=v.clone().project(camera);return [(p.x+1)*w*.5,(1-p.y)*h*.5]}
export function projectedBounds(box,camera,w,h){const xy=[];for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z])xy.push(projectPoint(new THREE.Vector3(x,y,z),camera,w,h));return {left:Math.min(...xy.map(p=>p[0])),right:Math.max(...xy.map(p=>p[0])),top:Math.min(...xy.map(p=>p[1])),bottom:Math.max(...xy.map(p=>p[1]))}}
export function pageWindow(rig, side='right'){
 // Physical dimensions measured from actual source paper, no assumed ratio.
 const l=rig.samplePageSurface(side,.08,.5),r=rig.samplePageSurface(side,.92,.5),top=rig.samplePageSurface(side,.5,.08),bot=rig.samplePageSurface(side,.5,.92);
 const pageW=l.position.distanceTo(r.position)/.84,pageH=top.position.distanceTo(bot.position)/.84;
 const u0=.012,u1=.988,v0=.012,v1=.988;
 return {u0,u1,v0,v1,physicalPageMeters:[pageW,pageH],viewportHeight:Math.round(SAMPLE_W*pageH/pageW)};
}
export function mapLivePage(rig,camera,w,h,window){
 const {u0,u1,v0,v1}=window,uv=[[u0,v0],[u1,v0],[u1,v1],[u0,v1]],samples=uv.map(([u,v])=>rig.samplePageSurface('right',u,v));
 return {quad:samples.map(s=>projectPoint(s.position,camera,w,h)),samples,uv};
}
export function flatRightLeaf(rig,camera,w,h,window){
 const mapped=mapLivePage(rig,camera,w,h,window),q=mapped.quad,x0=(q[0][0]+q[3][0])*.5,x1=(q[1][0]+q[2][0])*.5,y0=(q[0][1]+q[1][1])*.5,y1=(q[2][1]+q[3][1])*.5;
 return {quad:viewportQuad(x0,y0,x1-x0,y1-y0),actualPhysicalQuad:q,samples:mapped.samples,uv:mapped.uv,width:x1-x0,height:y1-y0};
}
export function setHybridRearBacking(rig,hidden){
 const names=/^(Back-cover-leather-board|Back-flex-joint-leather|Back-sewn-section-with-right-page|Single-silk-ribbon-tail|Sewn-silk-head-and-tail-band|Continuous rounded leather spine|Continuous_rounded_leather_spine)/;
 const affected=[];rig.rig.traverse(o=>{if(names.test(o.name)){o.visible=!hidden;affected.push(o.name)}});return affected;
}
export function actualPageVisible(rig,camera,samples){
 const ray=new THREE.Raycaster(),meshes=[];rig.root.traverse(o=>{if(o.isMesh&&o.visible)meshes.push(o)});
 const origin=camera.getWorldPosition(new THREE.Vector3());
 for(const s of samples){const d=s.position.clone().sub(origin),dist=d.length();ray.set(origin,d.normalize());ray.far=dist+.005;const hits=ray.intersectObjects(meshes,false);const first=hits[0];if(first&&first.object!==s.mesh&&first.distance<dist-.004)return false;}
 return true;
}
export function presentationTransform(rig,camera,stage){
 // Fit the actual opened physical dimensions. Root is kept rigid; no cover,
 // leaf or sewing geometry is stretched to fill the viewport.
 rig.root.position.set(0,0,0);rig.root.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),-Math.PI/2);rig.setProgress(1);rig.root.updateMatrixWorld(true);
 let l=rig.samplePageSurface('left',.5,.5),r=rig.samplePageSurface('right',.5,.5);
 const n=l.normal.clone().add(r.normal).normalize();
 const cameraQ=camera.getWorldQuaternion(new THREE.Quaternion()), aim=cameraQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),-Math.PI/2-Math.atan2(n.x,n.z)));
 rig.root.quaternion.copy(aim);rig.root.updateMatrixWorld(true);
 l=rig.samplePageSurface('left',.5,.5);r=rig.samplePageSurface('right',.5,.5);
 const narrow=stage.clientWidth<620;const localFocus=narrow?r.position.clone():l.position.clone().add(r.position).multiplyScalar(.5);
 const xAxis=new THREE.Vector3(1,0,0).applyQuaternion(cameraQ),yAxis=new THREE.Vector3(0,1,0).applyQuaternion(cameraQ),zAxis=new THREE.Vector3(0,0,1).applyQuaternion(cameraQ),pts=[];
 for(const side of (narrow?['right']:['left','right']))for(const u of [.025,.975])for(const v of [.025,.975])pts.push(rig.samplePageSurface(side,u,v).position.clone().sub(localFocus));
 let x=0,y=0,z=0;for(const p of pts){x=Math.max(x,Math.abs(p.dot(xAxis)));y=Math.max(y,Math.abs(p.dot(yAxis)));z=Math.max(z,Math.abs(p.dot(zAxis)))}
 const ratio=stage.clientWidth/Math.max(1,stage.clientHeight),fov=Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
 const screenW=narrow?presentation.maxMobileWidth:presentation.maxScreenWidth;
 const distance=Math.max(x/(fov*ratio*screenW),y/(fov*(narrow?.78:presentation.maxScreenHeight)))+.075+z*.4;
 const eye=camera.getWorldPosition(new THREE.Vector3()),forward=new THREE.Vector3(0,0,-1).applyQuaternion(cameraQ);
 const focus=eye.clone().addScaledVector(forward,distance).addScaledVector(yAxis,.022*distance);
 const pos=focus.clone().sub(localFocus);
 const window=pageWindow(rig);
 return {position:pos,quaternion:aim,focus,distance,window,expectedScreen:[2*x/(2*distance*fov*ratio),2*y/(2*distance*fov)],actualPageSizeMeters:window.physicalPageMeters,mobileSingleLeaf:narrow};
}
let stockPaper=null;
async function paperImage(){return stockPaper??(stockPaper=new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=reject;im.src=new URL('./split-exact/images/old-056-paper-face-191b2e2b8cc7-4096-90.jpg',import.meta.url).href}))}
const PREMISES={
'act01-ch01':'艾玛从噩梦中惊醒，发现自己身处陌生的牢房。',
'act01-ch02':'预备魔女们面对突发状况，开始重新审视眼前的处境。',
'act01-ch03':'放风时间，艾玛召集众人在会客厅交谈。',
'act01-ch04':'囚禁生活在固定作息中继续，日复一日的规则逐渐使众人麻木。',
'act01-ch05':'审判告一段落，少女们走出审判庭，整理眼前的困惑。',
'act02-ch01':'一阵哭声与求救，揭开第二部的序幕。',
'act02-ch02':'清晨，少女们在食堂相聚，故事从日常早餐展开。',
'act02-ch03':'一次独自的调查从冷冻室开始，试图寻找隐藏的线索。',
'act02-ch04':'早餐之后，少女们在娱乐室集合，试图打破沉闷的气氛。',
'act02-ch05':'一段无法直接传达的请求，引出对少女们命运的追问。',
'act02-ch06':'少女们回到熟悉的审判庭，面对尚未解开的疑问。',
'act01-chex':'与主线不同的选择及共通结局记录。','act02-chex':'与主线不同的选择及共通结局记录。'};
export async function makeInteriorPages(entry,rig,window,previewAllowed){
 const source=await paperImage(),ming='"Noto Serif SC Variable"',display='"Bodoni Moda Variable"',tools='"Manrope Variable"';
 const premise=previewAllowed?((entry.key==='act01-ch01'||entry.key==='act01-0101Adv02')?PREMISES[entry.key==='act01-0101Adv02'?'act01-ch01':entry.key]:(entry.route.editorialSourceExcerpt??entry.route.premise??PREMISES[entry.key==='act01-0101Adv02'?'act01-ch01':entry.key])):null;
 await Promise.all([document.fonts.load('500 42px '+ming,entry.title+' '+(premise??'')+' '+(entry.route.title??'')+' 魔法少女ノ魔女裁判'),document.fonts.load('600 80px '+ming,entry.title),document.fonts.load('600 76px '+display,'Manosaba Library'),document.fonts.load('italic 400 62px '+display,'Awakening'),document.fonts.load('500 38px '+tools,'ACT I 01'),document.fonts.ready]);
 const actualPreview=entry.route.preview,sourceStill=actualPreview?.sceneImage??actualPreview?.segments?.find(s=>s.background)?.background;
 const contextual=actualPreview?.assets?.find(a=>a.url?.includes('Background_')&&a.url!==sourceStill)?.url;
 const actualSourceArt=entry.route.sourceArt?.find(a=>a.id?.startsWith('Background_'))??entry.route.sourceArt?.[0];
 const srcPath=previewAllowed?(contextual??sourceStill??entry.route.editorialArt?.image??actualSourceArt?.image):null;let art=null;
 if(srcPath){try{art=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=reject;im.src=new URL(srcPath.startsWith('/Manosaba-Library/')?'./'+srcPath.slice(1):srcPath,location.href).href})}catch{}}
 const W=1280,H=1920,build=(side)=>{const c=document.createElement('canvas'),scale=side==='left'?1.5:.5;c.width=Math.round(W*scale);c.height=Math.round(H*scale);const g=c.getContext('2d');g.scale(scale,scale);g.drawImage(source,0,0,W,H);g.fillStyle='rgba(246,241,228,.60)';g.fillRect(0,0,W,H);
 const ink='#100b08',quiet='#35291e';
 function txt(t,x,y,size,weight=500,color=ink,font=ming,italic=false,tracking=0){g.font=(italic?'italic ':'')+weight+' '+size+'px '+font;g.fillStyle=color;if('letterSpacing' in g)g.letterSpacing=tracking+'px';if(weight>=600&&color===ink){g.strokeStyle=color;g.lineWidth=Math.max(.55,size*.012);g.lineJoin='round';g.strokeText(t,x,y)}g.fillText(t,x,y);if('letterSpacing' in g)g.letterSpacing='0px'}
 function lines(t,maxW,size){g.font='600 '+size+'px '+ming;const parts=[];let line='';for(const ch of t){if(line&&g.measureText(line+ch).width>maxW&&!/^[，。！？；：、）】」』]$/.test(ch)){parts.push(line);line=ch}else line+=ch}if(line)parts.push(line);if(parts.length>1&&parts.at(-1).length<=2){const last=parts.pop(),prev=parts.pop(),cut=Math.max(1,prev.length-3);parts.push(prev.slice(0,cut),prev.slice(cut)+last)}return parts}
 function rule(y,x=92,w=W-184){g.fillStyle='rgba(74,53,31,.22)';g.fillRect(x,y,w,2)}
 if(side==='left'){
 const n=entry.route.shortTitle??(entry.key.endsWith('ex')?'EX':String(Number(entry.key.slice(-2))).padStart(2,'0'));
 txt('Manosaba',94,132,76,600,ink,display,false,1);txt('Library',94,213,76,600,ink,display,false,1);g.textAlign='right';txt(n,W-94,143,38,500,quiet,tools);g.textAlign='left';
 if(art){const x=94,y=510,ww=502,hh=637,scale=Math.max(ww/art.width,hh/art.height);g.save();g.beginPath();g.rect(x,y,ww,hh);g.clip();g.drawImage(art,x+(ww-art.width*scale)/2,y+(hh-art.height*scale)/2,art.width*scale,art.height*scale);g.restore()}
 if(premise){const bx=art?660:94,size=art?50:55;for(const [i,line] of ((entry.key==='act01-ch01'||entry.key==='act01-0101Adv02')?['艾玛从噩梦中惊醒，','发现自己身处','陌生的牢房。']:lines(premise,W-bx-98,size)).entries())txt(line,bx,563+i*84,size,600,ink,ming,false,.6)}
 let size=82;g.font='600 '+size+'px '+ming;while(g.measureText(entry.title).width>W-190&&size>52){size-=4;g.font='600 '+size+'px '+ming}
 txt(entry.title,94,1290,size,600,ink,ming,false,3);
 if((entry.key==='act01-ch01'||entry.key==='act01-0101Adv02')){txt('Awakening',94,1380,65,450,quiet,display,true,1);txt(entry.route.title??entry.title,94,1470,44,500,quiet,ming)}else txt(entry.route.chapterTitle?entry.route.chapterTitle+' · '+entry.route.phaseLabel:entry.route.title??entry.title,94,1390,44,500,quiet,ming);
 rule(1720);txt('魔法少女ノ魔女裁判',94,1788,34,500,quiet,ming);g.textAlign='right';txt(entry.act,W-94,1788,34,500,quiet,tools);g.textAlign='left';
 } // Right physical paper remains genuinely blank during hinge transition;
 // it is hidden with its backing at the 2D Reader presentation endpoint.
 const texture=new THREE.CanvasTexture(c);texture.colorSpace=THREE.SRGBColorSpace;texture.flipY=false;texture.anisotropy=8;texture.needsUpdate=true;return texture;};
 const left=build('left'),right=build('right');rig.setPageTexture('left',left,{allowHeroOverride:true});rig.setPageTexture('right',right,{allowHeroOverride:true});return ()=>{left.dispose();right.dispose()};
}
