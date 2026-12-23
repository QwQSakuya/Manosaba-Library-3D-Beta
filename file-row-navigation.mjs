/* Exact native per-file donor navigation; one real shelf row per chapter/trial
 * and actual cabinet bay hit chooses the nearest visible physical route. */
import {cabinetForNode} from './row-navigation.mjs';
const d=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
export function createPhysicalFileNavigation(plan,source,previousRows){
 const records=Object.values(plan.routes),byKey=new Map(),byCabinet=new Map(),byPhysicalRow=new Map(),dims=new Map(previousRows.rows.map(r=>[`${r.cabinet}|${r.rowWithinCabinet}`,r]));
 if(records.length!==406||plan.uniqueDonors!==406||plan.actualRayVisible!==plan.actualRayCount||Object.keys(source.routes).length!==406)throw Error('Expected 406 exact source-derived visible route volumes');
 for(const rec of records){const route=source.routes[rec.key],id=`${rec.cabinet}|${rec.physicalRow}`,dim=dims.get(id);if(!route||!dim||route.physicalCabinet!==rec.cabinet||route.physicalRow!==rec.physicalRow||route.rowOrdinal!==rec.rowOrdinal||rec.visible!==rec.total)throw Error('Source physical route mismatch '+rec.key);
  const r={...rec,side:route.act==='act01'?'left':'right',row:route.rowIndex,rowWithinCabinet:rec.physicalRow,sourceBounds:rec.bounds,clearHeight:dim.clearHeight};if(!byPhysicalRow.has(id))byPhysicalRow.set(id,[]);byPhysicalRow.get(id).push(r);byKey.set(r.key,r);
 }
 for(const [id,rs] of byPhysicalRow){const cabinet=rs[0].cabinet;if(!byCabinet.has(cabinet))byCabinet.set(cabinet,[]);rs.sort((a,b)=>a.rowOrdinal-b.rowOrdinal);if(rs.some((r,i)=>r.rowOrdinal!==i||r.side!==(cabinet.endsWith(' L')?'left':'right')))throw Error('Mixed Act or missing source row order '+id);byCabinet.get(cabinet).push({id,supportY:rs[0].supportY,clearHeight:rs[0].clearHeight,physicalRow:rs[0].physicalRow,rs});}
 if(byPhysicalRow.size!==24||byCabinet.size!==6)throw Error('Expected all 24 actual shelf rows');for(const rs of byCabinet.values())rs.sort((a,b)=>b.supportY-a.supportY);
 function rowAt(cabinet,y,x){const rows=byCabinet.get(cabinet);if(!rows)return null;for(const r of rows)if(y>=r.supportY-.026&&y<=r.supportY+r.clearHeight+.060){const q=Number.isFinite(x)?r.rs.reduce((best,q)=>Math.abs(q.aim[0]-x)<Math.abs(best.aim[0]-x)?q:best,r.rs[0]):r.rs[Math.floor(r.rs.length/2)];return q;}return null;}
 function focusPose(key,aspect){const r=byKey.get(key);if(!r)throw Error('Unknown actual file donor '+key);const h=r.sourceBounds[1][1]-r.sourceBounds[0][1],dist=d(r.eye,r.aim),fov=Math.max(19,Math.min(33,2*Math.atan(h/(dist*2*.46))*180/Math.PI));return {position:[...r.eye],target:[...r.aim],fov,lensShift:0,aspect,cameraMode:'orbit'};}
 function sameBay(a,b){const x=byKey.get(a),y=byKey.get(b);return !!x&&!!y&&x.cabinet===y.cabinet&&x.physicalRow===y.physicalRow&&x.bay===y.bay;}
 const all=[...byKey.values()],sortedKeys=all.slice().sort((a,b)=>a.side.localeCompare(b.side)||a.row-b.row||a.rowOrdinal-b.rowOrdinal).map(r=>r.key);
 return {fileRoutes:true,all,byKey,byCabinet,byPhysicalRow,get:key=>byKey.get(key),rowAt,focusPose,sameBay,cabinetForNode,sortedKeys};
}
