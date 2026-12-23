/* Local prototype launch adapter for unmodified deployed Manosaba reader.
   Does not render or recreate replay UI. The native .play-entry button opens the actual React Reader replay. */
(()=> {
'use strict';
const qs=new URLSearchParams(location.search);
const requested=location.hash;
const gate=Number(qs.get('progress')||1);
let mode=location.pathname.endsWith('/reader.html')?'reader':'playback';
let interactive=false,wantExit=false;
const valid=/^#story\/(act01|act02)\/[A-Za-z0-9_-]+\/read\/[A-Za-z0-9_-]+\/(timeline|scroll)$/.test(requested) && Number.isInteger(gate)&&gate>=1&&gate<=12;
if(!valid){console.error('Native replay launch rejected invalid route/progress');return;}
let muted=qs.get('mute')!=='0', started=false, ready=false, lockedPick=false, finished=false;
const stage=()=>document.querySelector('dialog.replay-dialog[open] .replay-stage');
const activeLabel=()=>location.hash.split('/')[4]||'';
const report=(type, extra={})=>{if(parent!==window)parent.postMessage({type,route:requested,activeLabel:activeLabel(),actual:true,...extra},location.origin);};
const state=window.__nativeReplay={route:requested,get mode(){return mode;},originalPlayback:true,started:false,ready:false,gate,get activeLabel(){return activeLabel();},get visible(){return !!stage();}};
/* Preference seed only for offline isolated origin. Do not modify actual live website account/state.
   If original local IndexedDB already holds preferences, select the consented chapter through the native UI. */
try{
const pref=JSON.parse(localStorage.getItem('manosaba.beta-v33.ui.v2')||'{}');pref.locale='zh-Hans';pref.theme='dark';pref.motion=true;pref.mode='full';pref.protect=true;pref.progress=gate;
localStorage.setItem('manosaba.beta-v33.ui.v2',JSON.stringify(pref));
}catch{}
const locallyRecoveredVoices=new Set(["Sfx_Scenario_001 Wake up.ogg", "0101Adv02_Ema001.ogg", "0102Adv01_Ema001.ogg", "0105Adv01_Coco001.ogg", "0201Adv01_Unknown001.ogg", "0204Adv01_Sherry001.ogg"]);
const nativePlay=HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play=function(...args){this.muted=muted;try{const u=new URL(this.src,location.href);const name=decodeURIComponent(u.pathname.split('/').pop());if(u.hostname==='r2.manosaba-library.com'&&locallyRecoveredVoices.has(name))this.src='/Manosaba-Library-3D-Beta/Manosaba-Library/native-voices/'+encodeURIComponent(name);}catch{}return nativePlay.apply(this,args);};
function setMute(value){muted=!!value;document.querySelectorAll('audio,video').forEach(a=>a.muted=muted);}
function setPause(value){const btn=document.querySelector('.replay-pause');if(!btn)return;
const path=btn.querySelector('path');const paused=path?.getAttribute('d')==='M17 14l11 7-11 7z';
if(!!value!==paused)btn.click();}
function activate(){
 if(finished)return;
 const actualStage=stage();
 if(actualStage&&mode==='reader'&&wantExit){const exit=document.querySelector('.replay-exit');if(exit&&!exit.closest('dialog')?.dataset.leaving&&!state.closing){state.closing=true;exit.click();}return;}
 if(actualStage){
   if(mode==='reader')return;
   const text=actualStage.querySelector('.replay-adv-text');
   const art=actualStage.querySelector('.replay-art');
   if(text&&text.textContent.trim()&&art?.complete&&art.naturalWidth>0){
     if(!ready){ready=state.ready=true;report('native-replay:ready',{text:text.textContent, art:art.getAttribute('src'),gate});}
     report('native-replay:state',{text:text.textContent,art:art.getAttribute('src')});
   }
   return;
 }
 const replayBtn=document.querySelector('.play-entry');
 if(replayBtn&&mode==='reader'){
  const row=document.querySelector('.transcript .utterance'); if(row&&!ready){ready=state.ready=true;state.closing=false;wantExit=false;const message={text:row.textContent,gate,mode};report('native-reader:ready',message);report('native-replay:reader-ready',message);}return;
 }
 if(replayBtn&&!started){started=state.started=true;replayBtn.click();return;}
 if(!replayBtn&&!lockedPick){
  const chooser=document.querySelector('dialog.chooser[data-kind="progress"]');
  if(chooser){
    const stations=[...chooser.querySelectorAll('.stations button')]; const pick=gate===12?chooser.querySelector('.limits button:last-child'):stations[gate-1];
    if(pick){lockedPick=true;pick.click();} return;
  }
  const select=document.querySelector('.progress-select');
  if(select&&document.querySelector('.atlas.locked'))select.click();
 }
}
let last='';
const timer=setInterval(()=>{activate();if(ready){const next=activeLabel();if(last!==next){last=next;report('native-replay:line',{label:next});}}},200);
setTimeout(()=>{if(!ready){report(mode==='reader'?'native-reader:error':'native-replay:error',{message:'Original reader did not open/render in 40s'});clearInterval(timer);}},40000);
window.addEventListener('message',e=>{
 if(e.source!==parent||e.origin!==location.origin||!e.data||typeof e.data!=='object')return;
 if(e.data.type==='native-replay:mute')setMute(e.data.value);
 if(e.data.type==='native-replay:pause')setPause(e.data.value);
 if(e.data.type==='native-replay:interactive')interactive=!!e.data.value;
 if(e.data.type==='native-replay:reader'){wantExit=true;mode='reader';ready=state.ready=false;started=state.started=false;state.closing=false;activate();}
 if(e.data.type==='native-replay:play'){wantExit=false;mode='playback';ready=state.ready=false;started=state.started=false;state.closing=false;activate();}
 if(e.data.type==='native-replay:stop'){finished=true;clearInterval(timer);setPause(true);report('native-replay:stopped');}
});
window.addEventListener('keydown',e=>{if(interactive&&mode==='reader'&&e.key==='Escape'&&!document.querySelector('dialog[open]')){e.preventDefault();e.stopImmediatePropagation();report('native-reader:back');}},true);
window.addEventListener('pagehide',()=>{finished=true;clearInterval(timer);document.querySelectorAll('audio,video').forEach(a=>a.pause());});
})();