/* Actual accepted room row-plane navigation. Every active route resolves to
 * one measured cabinet row and one real source volume; no fake hitboxes. */
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
export function cabinetForNode(name,receiver=null){
 if(receiver){const c=cabinetForNode(receiver);if(c)return c;}
 if(/^Room_FrontLeft(?:Wood|Books)/.test(name)||/^archived-neutral-chapter-a1-/.test(name)||name==='chapter-a1-01')return 'F1 L';
 if(/^Room_FrontRight(?:Wood|Books)/.test(name)||/^archived-neutral-chapter-a2-/.test(name))return 'F1 R';
 const c=name.match(/^Room_OtherCabinets_0([1-8])(?:_|$)/);if(c)return ['M1 L','M1 L','M1 R','M1 R','M2 L','M2 L','M2 R','M2 R'][+c[1]-1];
 const b=name.match(/^Room_OtherBooks_0([2-5])(?:_|$)/);if(b)return ['M1 L','M1 R','M2 L','M2 R'][+b[1]-2];
 return null;
}
export function createRowNavigation(data){
 const all=data.rows,byKey=new Map(all.filter(r=>r.key).map(r=>[r.key,r])),byCabinet=new Map();
 for(const r of all){if(!byCabinet.has(r.cabinet))byCabinet.set(r.cabinet,[]);byCabinet.get(r.cabinet).push(r);}
 if(all.length!==24||byKey.size!==23||byCabinet.size!==6||[...byCabinet.values()].some(x=>x.length!==4))throw Error('Actual six-cabinet row mapping mismatch');
 for(const [c,rows] of byCabinet){rows.sort((a,b)=>b.supportY-a.supportY);if(rows.some(r=>r.key&&!r.key.startsWith(c.endsWith(' L')?'act01':'act02')))throw Error('Mixed Act physical cabinet '+c);}
 function rowAt(cabinet,y){const rows=byCabinet.get(cabinet);if(!rows)return null;for(const r of rows){if(y>=r.supportY-.026&&y<=r.supportY+r.clearHeight+.060)return r;}return null;}
 function focusPose(key,aspect){const r=byKey.get(key);if(!r)throw Error('Actual physical row not found '+key);const h=r.sourceBounds[1][1]-r.sourceBounds[0][1],d=distance(r.eye,r.aim);const fov=Math.max(19,Math.min(33,2*Math.atan(h/(d*2*.46))*180/Math.PI));return {position:[...r.eye],target:[...r.aim],fov,lensShift:0,aspect,cameraMode:'orbit'};}
 return {all,byKey,byCabinet,get:key=>byKey.get(key),rowAt,focusPose,cabinetForNode,sortedKeys:all.filter(r=>r.key).sort((a,b)=>a.side.localeCompare(b.side)||a.row-b.row).map(r=>r.key)};
}
