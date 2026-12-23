/* Real rendered-frame feedback, not device-brand or fake FPS inference.
 * Start sharper, ignore the idle interval, make only sustained changes with
 * separate slow/fast thresholds and cooldown; retain learned ratio across
 * gestures, while the caller restores exact resting DPR every time. */
export function createMotionQualityController(resting,{desired=1.05,floor=.45,cooldownMS=550}={}){
 const base=Math.min(resting,desired),low=Math.min(base,floor),changes=[];
 let ratio=base,last=null,active=false,samples=[],lastChange=-Infinity,slowWindows=0,fastWindows=0;
 function snapshot(){return {base,floor:low,ratio,active,slowWindows,fastWindows,changes:[...changes]}}
 function start(){active=true;last=null;samples=[];slowWindows=fastWindows=0;return ratio;}
 function end(){active=false;last=null;samples=[];slowWindows=fastWindows=0;return ratio;}
 function change(to,now,reason,stats){to=Math.max(low,Math.min(base,to));if(Math.abs(to-ratio)<.025)return {changed:false,ratio};const old=ratio;ratio=to;lastChange=now;samples=[];slowWindows=fastWindows=0;changes.push({old,ratio,reason,...stats});if(changes.length>40)changes.shift();return {changed:true,ratio};}
 function observe(now){
  if(!active||!Number.isFinite(now))return {changed:false,ratio};
  if(last===null){last=now;return {changed:false,ratio};}
  const dt=now-last;last=now;if(dt<=0)return {changed:false,ratio};samples.push(Math.min(dt,3000));if(samples.length>8)samples.shift();
  if(now-lastChange<cooldownMS)return {changed:false,ratio};
  const last3=samples.slice(-3);
  if(last3.length===3&&last3.every(v=>v>90))return change(ratio*.80,now,'three sustained very slow rendered intervals',{median:last3.slice().sort((a,b)=>a-b)[1]});
  if(samples.length<5)return {changed:false,ratio};
  const arr=samples.slice().sort((a,b)=>a-b),median=arr[Math.floor(arr.length/2)],p75=arr[Math.floor((arr.length-1)*.75)];samples=[];
  if(median>48||p75>60){slowWindows++;fastWindows=0;if(slowWindows>=2)return change(ratio*.86,now,'two sustained slow windows',{median,p75});}
  else if(median<20&&p75<25){fastWindows++;slowWindows=0;if(fastWindows>=2)return change(ratio*1.16,now,'two sustained fast windows',{median,p75});}
  else{slowWindows=fastWindows=0;}
  return {changed:false,ratio};
 }
 return {start,end,observe,snapshot,get ratio(){return ratio;},base,floor:low};
}
