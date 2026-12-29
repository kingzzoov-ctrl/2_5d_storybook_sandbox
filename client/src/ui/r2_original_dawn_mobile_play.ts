/** The selected formal Dawn screen. Its caller owns the real authenticated
 * native WebSocket and the page. This file never opens another connection. */
import { mountOriginalFirstChapterCardOnSocket } from './r2_original_first_chapter_card.ts';
import { readOriginalFirstChapterSeatState,type OriginalCreekView } from '../../../shared/types/r2_original_first_chapter_view.ts';
import {
  ORIGINAL_WEST_INPUT,ORIGINAL_WEST_SCENE,ORIGINAL_WEST_RESULT,ORIGINAL_CREEK_FIRST_OBSERVATIONS,ORIGINAL_WEST_OBSERVATION_RESULT,
  readOriginalWestRoundTripInput,readOriginalWestRoundTripFrame,readOriginalWestRoundTripResult,readOriginalWestObservationResult,
  type OriginalWestRoundTripScene,type OriginalWestRoundTripLocation,type OriginalWestRoundTripFrame,type OriginalWestRoundTripInput,
  type OriginalWestObservationMark,type OriginalWestObservationStatus,
} from '../../../shared/types/r2_original_west_round_trip.ts';
import { ORIGINAL_CREEK_OWN_D2_POST,ORIGINAL_CREEK_D2_INPUT,ORIGINAL_CREEK_D2_RESULT,
  readOriginalCreekD2Input,readOriginalCreekD2Result,originalCreekD2KnownView as knownD2,
  originalCreekD2MatchesChapter as matchesD2Chapter,originalCreekD2MatchesResult,type OriginalCreekD2Input,
  type OriginalCreekD2Action,type OriginalCreekD2Outcome,type OriginalCreekD2View
} from '../../../shared/types/r2_original_creek_own_d2_post.ts';
import { ORIGINAL_FORMAL_OWN_EXIT_OFFER,originalFormalOwnExitRequest,readOriginalFormalOwnExitFrame,
  type OriginalFormalOwnExitStatus } from '../../../shared/types/r2_original_formal_own_exit.ts';
import {
  ORIGINAL_DAWN_ACTION_SITE,ORIGINAL_DAWN_HEIGHT,ORIGINAL_DAWN_INPUT,ORIGINAL_DAWN_WIDTH,
  originalDawnActions,readOriginalDawnFrame,type OriginalDawnDirection,type OriginalDawnInput,
  type OriginalDawnInteraction,type OriginalDawnOutcome,type OriginalDawnScene,type OriginalDawnSite,
} from '../../../shared/types/r2_original_dawn_play.ts';

const siteWords:Readonly<Record<OriginalDawnSite,string>>=Object.freeze({
  bucket:'水桶',briefing:'公所',dispatch:'邮站',relay:'外桥',lamp:'回程灯',returnBoard:'回程牌',
});
const verbWords:Readonly<Record<OriginalDawnInteraction,string>>=Object.freeze({
  'inspect-bucket':'查看水桶','confirm-at-desk':'向公所确认','choose-postal':'选邮班',
  'take-post':'领封笺','return-post':'退回封笺','deliver-post':'交封笺',
  'read-lamp':'查看回程灯','keep-bookmark':'记下自己的书签',
});
const outcomes:Readonly<Record<OriginalDawnOutcome,string>>=Object.freeze({
  applied:'这一步已经记下。',blocked:'前面过不去，换个方向。', 'out-of-reach':'先走到原地点旁。',
  'wrong-step':'这一步尚不可用，请以刚更新的本人记录为准。','not-ready':'等当前一帧确认。',
  unavailable:'本次结果未核实，不要重复做，先看本人记录。',
});
const tones=Object.freeze({d:'#b8cd98',r:'#43574d',w:'#4394ad',o:'#ac8f66'});
const mountings=new WeakSet<HTMLElement>();
const sides=['up','right','down','left'] as const;
const arrows=Object.freeze({up:'↑',right:'→',down:'↓',left:'←'});
const names=Object.freeze({up:'上',right:'右',down:'下',left:'左'});
type BoardCell=readonly [number,number];

// The current selected scene describes map cells, not body clearance or a
// granted action. Seek only a cardinal line of displayed empty dry cells
// to a present marker's neighboring cell, never through the marker itself.
function dryBoardReference(scene:OriginalDawnScene,site:OriginalDawnSite):readonly BoardCell[]|null{
  const target=scene.sites.find(p=>p.site===site);
  if(!target||!scene.canAct||scene.reachable.includes(site))return null;
  const width=ORIGINAL_DAWN_WIDTH,height=ORIGINAL_DAWN_HEIGHT;
  const inside=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<width&&y<height;
  const dry=(x:number,y:number)=>inside(x,y)&&scene.terrain[y*width+x]==='d';
  const x=Math.floor(scene.x),y=Math.floor(scene.y);
  if(!dry(x,y)||!inside(target.x,target.y))return null;
  const marker=scene.terrain[target.y*width+target.x];
  if(marker!=='r'&&marker!=='o')return null;
  const start=y*width+x,queue=[start],prior=new Map<number,number|null>([[start,null]]);
  const steps=[[0,-1],[1,0],[0,1],[-1,0]] as const;
  for(let head=0;head<queue.length;head++){
    const at=queue[head]!,cx=at%width,cy=Math.floor(at/width);
    if(Math.abs(cx-target.x)+Math.abs(cy-target.y)===1){
      const cells:BoardCell[]=[];
      for(let i:number|null=at;i!==null;i=prior.get(i)??null)
        cells.push(Object.freeze([i%width,Math.floor(i/width)] as const));
      return Object.freeze(cells.reverse());
    }
    for(const [dx,dy]of steps){
      const nx=cx+dx,ny=cy+dy,n=ny*width+nx;
      if(!dry(nx,ny)||prior.has(n))continue;
      prior.set(n,at);queue.push(n);
    }
  }
  return null;
}

const westTones=Object.freeze({...tones,u:'#777e78'});
const westCreekRecord:Readonly<Record<OriginalCreekView['stage'],string>>=Object.freeze({
  'observe-both-sites':'本人原章尚待两处现场查看','observe-intake':'原进水口尚待本人查看',
  'observe-downstream':'原下游尚待本人查看','accept-route':'本人原路线尚待选定',
  'prepare-own-route':'本人原路线尚待准备','consult-intake-after-reclaim':'本人原退件后尚待核对',
  'do-own-route-work':'本人原作业尚待完成','witness-at-own-meter':'本人的原水尺见证尚待完成',
  'original-witness-recorded':'本人原水尺见证已记下',
});
function westRecord(frame:OriginalWestRoundTripFrame|null){
  if(frame?.d2Own?.edition===ORIGINAL_CREEK_OWN_D2_POST&&frame.ownChapter?.region==='creek-bay')
    return currentD2(frame)?westCreekRecord[frame.ownChapter.stage]+'。'+
      (frame.ownChapter.recordedPublicSupply?'公水另有记录，不抵本人作业或见证。':'')+
      '本次另选本人原邮路；以本人的实际邮路、工序和水尺记录为准。':
      '本人原邮路与原章当前记录待核。';
  const own=frame?.ownChapter;
  if(!own)return '本人原章记录暂待核对。';
  if(own.region==='dawn-town')return own.stage==='original-bookmark-recorded'?'本人原本地书签已记下。':'本人旧书签暂待核对。';
  return westCreekRecord[own.stage]+'。'+(own.recordedPublicSupply?'公水另有记录，不抵本人作业或见证。':'')+
    (frame?.observationEdition===ORIGINAL_CREEK_FIRST_OBSERVATIONS?
      '本次另选只开放本人两处原观察，路线受理及工序未开放。':
      '本次只开放本人原门往返，不在这里办理工序。');
}
// Existing author's F and inlet coordinates, and the original author's
// dry viewing foot beside the inlet. These are display-only references;
// the browser never supplies a point, sample, actor or proof to the native action.
const creekObservationSites=Object.freeze({
  downstream:Object.freeze({x:24,y:32,centerX:24,centerY:32,reach:2.5,label:'原下游干岔'}),
  intake:Object.freeze({x:55,y:12,centerX:54,centerY:10,reach:3,label:'原进水口旁干脚'}),
});
function creekObservationTargets(frame:OriginalWestRoundTripFrame|null):readonly OriginalWestObservationMark[]{
  const c=frame?.ownChapter;
  if(frame?.observationEdition!==ORIGINAL_CREEK_FIRST_OBSERVATIONS||frame.current.region!=='creek-bay'||
      frame.current.visit!==1||c?.region!=='creek-bay')return [];
  if(frame.d2Own?.edition===ORIGINAL_CREEK_OWN_D2_POST&&currentD2(frame)?.stage!=='observe')return [];
  return c.stage==='observe-both-sites'?['downstream','intake']:c.stage==='observe-downstream'?['downstream']:
    c.stage==='observe-intake'?['intake']:[];
}
function creekObservationNear(frame:OriginalWestRoundTripFrame,mark:OriginalWestObservationMark){
  const s=frame.current,t=creekObservationSites[mark];
  return s.z===0&&Math.hypot(s.x-t.centerX-.5,s.y-t.centerY-.5)<=t.reach;
}
function westDryReference(scene:OriginalWestRoundTripScene,goal:Readonly<{x:number;y:number}>):readonly BoardCell[]|null{
  const {width,height}=scene,x=Math.floor(scene.x),y=Math.floor(scene.y);
  const dry=(xx:number,yy:number)=>xx>=0&&yy>=0&&xx<width&&yy<height&&scene.terrain[yy*width+xx]==='d';
  if(!dry(x,y)||!dry(goal.x,goal.y))return null;
  const start=y*width+x,target=goal.y*width+goal.x,queue=[start],prior=new Map<number,number|null>([[start,null]]);
  for(let i=0;i<queue.length;i++){
    const at=queue[i]!,cx=at%width,cy=Math.floor(at/width);
    if(at===target){
      const path:BoardCell[]=[];
      for(let n:number|null=at;n!==null;n=prior.get(n)??null)path.push(Object.freeze([n%width,Math.floor(n/width)] as const));
      return Object.freeze(path.reverse());
    }
    for(const [dx,dy] of [[0,-1],[1,0],[0,1],[-1,0]] as const){
      const nx=cx+dx,ny=cy+dy,n=ny*width+nx;
      if(!dry(nx,ny)||prior.has(n))continue;
      prior.set(n,at);queue.push(n);
    }
  }
  return null;
}
export type OriginalDawnOwnExitObservation='saving'|OriginalFormalOwnExitStatus;
const d2Words:Readonly<Record<OriginalCreekD2Action,string>>=Object.freeze({
  'accept-courier':'向原邮所受理本人邮路','post-pickup':'P · 领取原封件',
  'post-stamp':'J · 给本人原件盖戳','post-receive':'U · 交付本人原件（此步不开水）',
  'post-open-sluice':'U · 本人原闸操作（只做一次）','witness-minimum':'苗圃 · 本人原水尺见证',
  'post-return-unused':'P · 退回本人未使用原件',
});
const d2ParcelWords:Readonly<Record<OriginalCreekD2View['parcel'],string>>=Object.freeze({
  none:'尚无本人原件',carried:'本人持原封件',stamped:'本人原件已盖戳',received:'原件已交回 U',
  returned:'未使用原件已归还',unknown:'本人原件待核',
});
// Original station/foot references are information only. The dry grid and
// the server's own current offers never authorize action from a map click.
const d2Feet:Readonly<Partial<Record<OriginalCreekD2Action,Readonly<{x:number;y:number;label:string}>>>>=Object.freeze({
  'accept-courier':Object.freeze({x:38,y:49,label:'原邮所位置参考'}),
  'post-pickup':Object.freeze({x:37,y:48,label:'P 领件原干脚'}),
  'post-stamp':Object.freeze({x:37,y:44,label:'J 盖戳原干脚'}),
  'post-receive':Object.freeze({x:57,y:21,label:'U 交件原干脚'}),
  'post-open-sluice':Object.freeze({x:57,y:21,label:'U 原闸干脚'}),
  'witness-minimum':Object.freeze({x:61,y:51,label:'苗圃原水尺旁干脚'}),
  'post-return-unused':Object.freeze({x:37,y:48,label:'P 退件原干脚'}),
});
function currentD2(frame:OriginalWestRoundTripFrame|null):OriginalCreekD2View|null{
  const selected=frame?.d2Own,v=selected?.view,s=frame?.current,chapter=frame?.ownChapter;
  return selected?.edition===ORIGINAL_CREEK_OWN_D2_POST&&frame?.observationEdition===ORIGINAL_CREEK_FIRST_OBSERVATIONS&&
    s?.region==='creek-bay'&&s.visit===1&&v&&v.frame===s.frame&&v.tick===s.tick&&chapter?.region==='creek-bay'&&
    matchesD2Chapter(v,chapter)?v:null;
}
// Native carrier and browser share the exact finite D2 data-only checks.
function d2StageWords(v:OriginalCreekD2View):string{
  return v.stage==='observe'?'先完成本人两处原观察 F / I':v.stage==='complete'?'本人原邮路与苗圃水尺见证已记下':
    v.stage==='unknown'?'本人原邮路当前待核':d2Words[v.stage];
}
function d2OutcomeWords(v:Exclude<OriginalCreekD2Outcome,'held'>):string{
  return v==='committed'?'本次本人原操作已提交。':v==='historical'?
    '原账已有本人记录，本次没有重做。':'原账说明本次原请求未执行。';
}

export type OriginalWestMobileObservation='current'|'pending'|'held'|'not-crossed'|'crossed'|
  'observation-pending'|'observation-held'|'observation-known'|'d2-pending'|'d2-held'|'d2-known';
export function mountOriginalDawnMobilePlay(host:HTMLElement,socket:WebSocket,path:string,onTerminal?:()=>void,
    onOwnExit?:(status:OriginalDawnOwnExitObservation)=>void,onWest?:(status:OriginalWestMobileObservation)=>void){
  const d=host.ownerDocument,win=d.defaultView;
  if(!win||mountings.has(host))return null;
  const w=win; // Keep the chosen owner document's native window.
  const section=d.createElement('section'),title=d.createElement('h1'),map=d.createElement('canvas'),
    journal=d.createElement('div'),info=d.createElement('p'),foot=d.createElement('p'),
    pad=d.createElement('div'),panel=d.createElement('div'),saveExit=d.createElement('button'),
    westCross=d.createElement('button'),westReview=d.createElement('button'),westJournal=d.createElement('p'),
    observeDown=d.createElement('button'),observeInlet=d.createElement('button'),observeReview=d.createElement('button'),
    d2Panel=d.createElement('div'),d2Title=d.createElement('h2'),d2Record=d.createElement('p'),
    d2Review=d.createElement('button'),d2Settle=d.createElement('button');
  const mountedCard=mountOriginalFirstChapterCardOnSocket(journal,socket,path);
  if(!mountedCard)return null;
  const card=mountedCard;
  const ctx=map.getContext('2d');
  if(!ctx){card.dispose();return null;}
  const paint=ctx,tile=20;
  map.width=ORIGINAL_DAWN_WIDTH*tile;map.height=ORIGINAL_DAWN_HEIGHT*tile;
  map.setAttribute('aria-label','晨曦镇原地图和你的位置');
  map.style.cssText='display:block;width:100%;height:auto;border-radius:.5rem;background:#43574d';
  section.setAttribute('aria-label','正式原晨曦首班');
  section.lang='zh-CN';
  section.style.cssText='max-width:40rem;margin-inline:auto;padding:.65rem;box-sizing:border-box';
  title.textContent='晨曦镇 · 第一个邮班';
  foot.textContent='正在核对本人位置。';
  info.setAttribute('role','status');info.setAttribute('aria-live','polite');
  pad.setAttribute('role','group');pad.setAttribute('aria-label','按住方向键移动');
  pad.style.cssText='display:grid;grid-template:repeat(2,3.25rem)/repeat(3,3.25rem);gap:.2rem;justify-content:center;touch-action:none';
  panel.setAttribute('role','group');panel.setAttribute('aria-label','当前本人差事');
  panel.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;margin-block:.6rem';
  saveExit.type='button';saveExit.textContent='保存并退出当前访次';saveExit.hidden=true;
  saveExit.style.cssText='min-height:44px;padding:.5rem .8rem';
  for(const b of [westCross,westReview,observeDown,observeInlet,observeReview]){
    b.type='button';b.hidden=true;b.style.cssText='min-height:44px;padding:.5rem .8rem';
  }
  westReview.textContent='核对上次过门结果（不重走）';
  observeDown.textContent='查看下游';observeInlet.textContent='查看进水口';
  observeReview.textContent='核对上次本人观察（不重做）';
  westJournal.hidden=true;westJournal.setAttribute('role','status');
  d2Panel.hidden=true;d2Panel.setAttribute('role','group');d2Panel.setAttribute('aria-label','本人原邮路及水尺');
  d2Title.textContent='本人原邮路 · D2';d2Record.setAttribute('role','status');d2Record.setAttribute('aria-live','polite');
  for(const b of [d2Review,d2Settle]){b.type='button';b.hidden=true;b.style.cssText='min-height:44px;padding:.5rem .8rem;margin:.15rem';}
  d2Review.textContent='核对原邮路请求（不重做）';
  d2Settle.textContent='补记已确认的原章记录（不重新交件或开水）';
  d2Panel.append(d2Title,d2Record,d2Review,d2Settle);
  panel.append(westCross,westReview,observeDown,observeInlet,observeReview);
  section.append(title,map,foot,pad,panel,d2Panel,saveExit,info,journal,westJournal);

  const lifetime=new w.AbortController(),listener={signal:lifetime.signal},
    buttons=new Map<OriginalDawnInteraction,HTMLButtonElement>(),
    walk=new Map<OriginalDawnDirection,HTMLButtonElement>(),seen=new Set<string>();
  const d2Buttons=new Map<OriginalCreekD2Action,HTMLButtonElement>();
  type Held={button:HTMLButtonElement;id:number;direction:OriginalDawnDirection};
  let epoch:string|null=null,latest:OriginalDawnScene|null=null,held:Held|null=null,dead=false;
  let referenceScene:OriginalDawnScene|null=null,referenceTimer:number|undefined;
  let sceneSeq=0,inputSeq=0,waiting:Readonly<{seq:number;op:'move'|OriginalDawnInteraction}>|null=null;
  let pump:number|undefined,confirmTimer:number|undefined;
  let exitOffer:string|null=null,exitPending:string|null=null,exitSpent=false,exitTimer:number|undefined;
  type WestPending=Readonly<{ref:string;seq:number;op:'move'|'cross'|'reconcile';from:OriginalWestRoundTripLocation}>;
  let westMode=false,westRetired=false,westAwaitFresh=false,westFrame:OriginalWestRoundTripFrame|null=null;
  let westPlace:OriginalWestRoundTripLocation|null=null,westSeq=0,westInputSeq=0;
  let westWaiting:WestPending|null=null,westLateCross:WestPending|null=null,westTimedOut=false,westHeld:Readonly<{priorRef:string;from:OriginalWestRoundTripLocation}>|null=null;
  // A known negative terminal and delivery of the next actual same-visit
  // scene are separate. Keep the original ref while only that scene waits.
  let westKnownNoCross:Readonly<{priorRef:string;from:OriginalWestRoundTripLocation}>|null=null;
  let westReference:OriginalWestRoundTripFrame|null=null,westTimer:number|undefined,westReferenceTimer:number|undefined;
  type ObservationPending=Readonly<{ref:string;seq:number;mark:OriginalWestObservationMark;op:'observe'|'observe-readback'}>;
  let observationPrior:ObservationPending|null=null,observationWaiting:ObservationPending|null=null,
    observationTimedOut=false,observationKnown:Exclude<OriginalWestObservationStatus,'held'>|null=null,
    observationDefinite:Exclude<OriginalWestObservationStatus,'held'>|null=null;
  function clearObservation(){
    observationPrior=null;observationWaiting=null;observationTimedOut=false;observationKnown=null;observationDefinite=null;
  }
  type D2Pending=Readonly<{ref:string;seq:number;action:OriginalCreekD2Action;op:OriginalCreekD2Input['op'];epoch:string}>;
  type D2Definite=Exclude<OriginalCreekD2Outcome,'held'>;
  let d2Mode=false,d2Prior:D2Pending|null=null,d2Waiting:D2Pending|null=null,d2TimedOut=false,
    d2Known:D2Definite|null=null,d2Definite:D2Definite|null=null,d2CanSettle=false,
    d2Before:OriginalCreekD2View|null=null,d2BeforeChapter:OriginalCreekView|null=null;
  function clearD2Pending(){
    d2Prior=null;d2Waiting=null;d2TimedOut=false;d2Known=null;d2Definite=null;d2CanSettle=false;d2Before=null;d2BeforeChapter=null;
  }
  function holdD2(message:string){
    if(!d2Prior)return;
    d2Known=null;d2CanSettle=false;d2TimedOut=true;
    westFrame=null;westAwaitFresh=true;clearWestReference();cancelHold();
    reportWest('d2-held');info.textContent=message;draw();
  }
  function sameD2Outcome(a:D2Definite,b:D2Definite){
    return (a==='not-run')===(b==='not-run');
  }
  // Never advance from a receipt alone. The carrier and browser share the
  // same exact originally observed preimage/current projection comparison.
  function d2CurrentMatches(v:OriginalCreekD2View,chapter:OriginalCreekView,prior:D2Pending,known:D2Definite){
    return d2Before!==null&&d2BeforeChapter!==null&&
      originalCreekD2MatchesResult(d2Before,v,prior.action,known,d2BeforeChapter,chapter);
  }
  function reportWest(status:OriginalWestMobileObservation){
    try{onWest?.(status);}catch{/* It is a display observation, not authority. */}
  }
  function sameWest(a:OriginalWestRoundTripLocation,b:{region:string;visit:number}){
    return a.region===b.region&&a.visit===b.visit;
  }
  function westLocation(scene:OriginalWestRoundTripScene):OriginalWestRoundTripLocation|null{
    if(scene.region==='dawn-town'&&(scene.visit===0||scene.visit===2))return Object.freeze({region:scene.region,visit:scene.visit});
    return scene.region==='creek-bay'&&scene.visit===1?Object.freeze({region:scene.region,visit:scene.visit}):null;
  }
  function clearWestTimer(){
    if(westTimer!==undefined){w.clearTimeout(westTimer);westTimer=undefined;}
  }
  function clearWestReference(){
    westReference=null;
    if(westReferenceTimer!==undefined){w.clearTimeout(westReferenceTimer);westReferenceTimer=undefined;}
  }
  function refreshWestReference(f:OriginalWestRoundTripFrame|null){
    clearWestReference();
    if(!f?.current.canMove||westWaiting||westHeld||westKnownNoCross||observationPrior||d2Prior||westAwaitFresh||exitPending!==null||d.hidden||!d.hasFocus()||
        socket.readyState!==w.WebSocket.OPEN)return;
    westReference=f;
    westReferenceTimer=w.setTimeout(()=>{
      if(westReference===f){westReference=null;westReferenceTimer=undefined;draw();}
    },5000);
  }
  function clearWest(){
    clearWestTimer();clearWestReference();westMode=false;westAwaitFresh=false;westFrame=null;westPlace=null;
    westSeq=westInputSeq=0;westWaiting=null;westLateCross=null;westTimedOut=false;westHeld=null;westKnownNoCross=null;clearObservation();
    d2Mode=false;clearD2Pending();
  }
  function canCurrentMove(){
    if(!westMode)return !!latest?.canAct;
    return !westRetired&&!westAwaitFresh&&!westHeld&&!westKnownNoCross&&!westWaiting&&!observationPrior&&!d2Prior&&westFrame?.current.canMove===true&&
      (westPlace?.visit!==0||latest?.canAct===true);
  }
  // The author's unused original P return is the one existing deliberate
  // operation which is not a movement or living-work permission. It may
  // be offered on its actual old downed/revoked postal foot. All other D2
  // actions still require the current living movement gate.
  function canCurrentD2Action(action:OriginalCreekD2Action){
    return westMode&&d2Mode&&!westRetired&&!westAwaitFresh&&!westHeld&&!westKnownNoCross&&!westWaiting&&
      !observationPrior&&!d2Prior&&westPlace?.region==='creek-bay'&&westPlace.visit===1&&westFrame!==null&&
      (action==='post-return-unused'||canCurrentMove());
  }
  function canCurrentExit(){return westMode?canCurrentMove():!!latest?.canAct;}
  function westRef(){
    try{return Array.from(w.crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');}
    catch{return null;}
  }

  const exitUnknown='未确认这次是否已保存。请重新进入核对，不会自动重试。';
  function reportExit(status:OriginalDawnOwnExitObservation){
    try{onOwnExit?.(status);}catch{/* This selected view never grants a write. */}
  }
  function finishExitWait(){
    const pending=exitPending!==null;
    exitPending=null;
    if(exitTimer!==undefined){w.clearTimeout(exitTimer);exitTimer=undefined;}
    return pending;
  }

  function cancelHold(){
    const prior=held;
    held=null;
    if(pump!==undefined){w.clearInterval(pump);pump=undefined;}
    if(prior)try{if(prior.button.hasPointerCapture(prior.id))prior.button.releasePointerCapture(prior.id);}catch{/* Native release. */}
  }
  function clearPending(){
    waiting=null;
    if(confirmTimer!==undefined){w.clearTimeout(confirmTimer);confirmTimer=undefined;}
  }
  function clearReference(){
    referenceScene=null;
    if(referenceTimer!==undefined){w.clearTimeout(referenceTimer);referenceTimer=undefined;}
  }
  function hideReference(){
    const shown=referenceScene!==null||westReference!==null;
    clearReference();clearWestReference();
    if(shown)draw();
  }
  function refreshReference(scene:OriginalDawnScene|null){
    clearReference();
    if(!scene?.canAct||!epoch||waiting!==null||exitPending!==null||d.hidden||!d.hasFocus()||
        socket.readyState!==w.WebSocket.OPEN||shownActions(scene).length===0)return;
    // A display-only time limit, not a server clock, movement or retry.
    // A newly verified same-epoch scene can provide another reference.
    referenceScene=scene;
    referenceTimer=w.setTimeout(()=>{
      if(referenceScene!==scene)return;
      referenceTimer=undefined;referenceScene=null;draw();
    },5000);
  }
  // The optional return target is absent when the original service does
  // not offer it. Never infer that option from carrying a letter alone.
  function shownActions(scene:OriginalDawnScene){
    return originalDawnActions(scene.stage).filter(op=>op!=='return-post'||
      scene.sites.some(point=>point.site===ORIGINAL_DAWN_ACTION_SITE[op]));
  }
  function renderControls(){
    const scene=latest;
    const options=!westMode&&scene?shownActions(scene):[];
    const leaving=exitPending!==null;
    for(const [op,button] of buttons){
      button.hidden=!options.includes(op);
      button.disabled=leaving||!scene?.canAct||waiting!==null||!scene.reachable.includes(ORIGINAL_DAWN_ACTION_SITE[op]);
    }
    const active=canCurrentMove(),movementVisible=westMode?westFrame?.current.canMove===true&&!westRetired&&!westHeld&&!observationPrior&&!d2Prior:!!scene?.canAct;
    for(const button of walk.values())button.disabled=leaving||!movementVisible;
    westCross.hidden=!westMode||westPlace===null||westPlace.visit===2||westHeld!==null||westKnownNoCross!==null||observationPrior!==null||d2Prior!==null||westRetired;
    westCross.textContent=westPlace?.visit===1?'请求沿原门返镇':'请求从原门去溪湾';
    westCross.disabled=leaving||waiting!==null||!active||westFrame?.current.atWest!==true;
    const timedReadback=westTimedOut&&(westWaiting?.op==='cross'||westWaiting?.op==='reconcile');
    const knownSceneReadback=westKnownNoCross!==null&&westTimedOut;
    westReview.hidden=!westMode||(westHeld===null&&!timedReadback&&!knownSceneReadback)||observationPrior!==null||d2Prior!==null||westRetired;
    westReview.disabled=leaving||westInputSeq>=Number.MAX_SAFE_INTEGER||(westWaiting!==null&&!timedReadback);
    const marks=creekObservationTargets(westFrame);
    for(const [mark,b] of [['downstream',observeDown],['intake',observeInlet]] as const){
      b.hidden=!westMode||westRetired||observationPrior!==null||d2Prior!==null||!marks.includes(mark);
      b.disabled=leaving||waiting!==null||!active||westFrame===null||!creekObservationNear(westFrame,mark);
    }
    const mayReadObservation=observationPrior!==null&&(observationTimedOut||observationWaiting===null&&observationKnown===null);
    observeReview.hidden=!westMode||westRetired||d2Prior!==null||!mayReadObservation;
    observeReview.disabled=leaving||westInputSeq>=Number.MAX_SAFE_INTEGER||
      (observationWaiting!==null&&!observationTimedOut);
    const d2Selected=westMode&&!westRetired&&d2Mode&&westPlace?.region==='creek-bay'&&westPlace.visit===1;
    d2Panel.hidden=!d2Selected;
    const dv=d2Selected?currentD2(westFrame):null;
    d2Record.textContent=d2Prior?'待核原请求：'+d2Words[d2Prior.action]+'。只核对同一原号，不重做。':
      !knownD2(dv)?'本人原邮路实际记录待核。':
      d2StageWords(dv)+'。'+d2ParcelWords[dv.parcel]+'。最近核实原帧 '+dv.frame+'。'+
      (dv.stage!=='observe'&&dv.stage!=='complete'&&dv.offers.length===0?' 到原地点后等待原服务核对可操作项。':'');
    const offers=knownD2(dv)&&!d2Prior?dv.offers:[];
    for(const [action,b] of d2Buttons){
      b.hidden=!d2Selected||!offers.includes(action);
      b.disabled=leaving||waiting!==null||!canCurrentD2Action(action);
    }
    const mayReadD2=d2Prior!==null&&(d2TimedOut||d2Waiting===null&&d2Known===null);
    d2Review.hidden=!d2Selected||!mayReadD2;
    d2Review.disabled=leaving||westInputSeq>=Number.MAX_SAFE_INTEGER||d2Waiting!==null&&!d2TimedOut;
    d2Settle.hidden=!d2Selected||!d2Prior||!d2CanSettle||d2Waiting!==null||d2Definite!==null;
    d2Settle.disabled=leaving||westInputSeq>=Number.MAX_SAFE_INTEGER;
    saveExit.hidden=!leaving&&(epoch===null||exitOffer!==epoch||exitSpent);
    saveExit.disabled=leaving||!canCurrentExit()||waiting!==null;
    if(leaving||!movementVisible)cancelHold();
  }
  function drawWest(){
    const f=westFrame,s=f?.current;
    journal.hidden=true;westJournal.hidden=false;westJournal.textContent=westRecord(f);
    if(!s){
      paint.clearRect(0,0,map.width,map.height);title.textContent='当前正式访次待核';
      foot.textContent=d2Prior?'本人原邮路请求或当前画面待核，不重做；只可核对同一原号。':
        observationPrior?'本人观察原请求或当前画面待核，不重做；只可核对原号。':
        westHeld?'仅可核对这一次原门结果，不要重做。':westKnownNoCross?
          '已知这次未过门，仍等原访次实际画面；只可核对原号。':'当前本人位置尚待实际原帧核实。';
      renderControls();return;
    }
    if(map.width!==s.width*tile||map.height!==s.height*tile){map.width=s.width*tile;map.height=s.height*tile;}
    paint.clearRect(0,0,map.width,map.height);
    title.textContent=s.region==='creek-bay'?'双叉溪湾 · 本人首访':'晨曦镇 · '+(s.visit===2?'本人原门返访':'原门首趟');
    map.setAttribute('aria-label',title.textContent+'当前原地图和你的位置');
    for(let y=0;y<s.height;y++)for(let x=0;x<s.width;x++){
      paint.fillStyle=westTones[s.terrain[y*s.width+x] as keyof typeof westTones];paint.fillRect(x*tile,y*tile,tile,tile);
    }
    const observationTargets=creekObservationTargets(f);
    const dv=currentD2(f),d2Goal=knownD2(dv)&&dv.stage!=='observe'&&dv.stage!=='complete'&&dv.stage!=='unknown'?
      d2Feet[dv.stage]:undefined;
    const goal=observationTargets.length?creekObservationSites[observationTargets[0]!]:(dv?.stage==='accept-courier'?null:d2Goal??
      (d2Mode&&dv?.stage!=='complete'?null:s.visit===2?s.retreat:s.crossing));
    const reference=goal&&westReference===f&&!dead&&!d.hidden&&d.hasFocus()&&canCurrentMove()&&
      socket.readyState===w.WebSocket.OPEN?westDryReference(s,goal):null;
    if(reference&&reference.length>1){
      paint.save();paint.strokeStyle='#ffdb73';paint.lineWidth=4;paint.setLineDash([6,5]);paint.beginPath();
      reference.forEach(([x,y],i)=>{if(i===0)paint.moveTo((x+.5)*tile,(y+.5)*tile);else paint.lineTo((x+.5)*tile,(y+.5)*tile);});
      paint.stroke();paint.restore();
    }
    for(const [point,label] of [[s.crossing,s.visit===2?'旧WEST门（不再出门）':s.visit===1?'原返镇门':'原溪湾门'],
         [s.retreat,s.region==='creek-bay'?'原回撤标':'原镇内回撤标']] as const){
      const x=(point.x+.5)*tile,y=(point.y+.5)*tile;
      paint.beginPath();paint.arc(x,y,s.visit!==2&&point===s.crossing?12:8,0,2*Math.PI);
      paint.fillStyle=point===s.crossing?'#ffdb73':'#9ce9ef';paint.fill();paint.strokeStyle='#21392e';paint.lineWidth=3;paint.stroke();
      paint.textAlign=x>map.width-220?'right':'left';paint.font=(s.width===96?'600 32px':'600 22px')+' sans-serif';
      const px=x>map.width-220?x-14:x+14,py=Math.max(32,y-15);
      paint.strokeText(label,px,py);paint.fillStyle='#faf1cb';paint.fillText(label,px,py);
    }
    // Mark the original possible looking sites, not a guaranteed route or
    // the moving body's ready state. The dry-only line may omit old bridges.
    if(westReference===f&&!dead&&!d.hidden&&d.hasFocus()&&canCurrentMove())
      for(const mark of observationTargets){
        const t=creekObservationSites[mark],x=(t.x+.5)*tile,y=(t.y+.5)*tile;
        const dry=s.terrain[t.y*s.width+t.x]==='d';
        paint.save();paint.beginPath();paint.arc(x,y,11,0,2*Math.PI);
        paint.fillStyle=dry?'#f4ac62':'#777e78';paint.fill();paint.strokeStyle='#312116';paint.lineWidth=3;paint.stroke();
        paint.font='600 30px sans-serif';paint.textAlign='left';paint.strokeText(t.label+(dry?'（原脚参考）':'（地面待核）'),x+15,y-15);
        paint.fillStyle='#fff1dc';paint.fillText(t.label+(dry?'（原脚参考）':'（地面待核）'),x+15,y-15);paint.restore();
      }
    if(d2Goal&&observationTargets.length===0&&westReference===f&&!dead&&!d.hidden&&d.hasFocus()&&canCurrentMove()&&
        s.region==='creek-bay'&&s.visit===1&&d2Goal.x>=0&&d2Goal.y>=0&&d2Goal.x<s.width&&d2Goal.y<s.height){
      const x=(d2Goal.x+.5)*tile,y=(d2Goal.y+.5)*tile,dry=s.terrain[d2Goal.y*s.width+d2Goal.x]==='d';
      paint.save();paint.beginPath();paint.arc(x,y,11,0,2*Math.PI);
      paint.fillStyle=dry?'#f4ac62':'#777e78';paint.fill();paint.strokeStyle='#312116';paint.lineWidth=3;paint.stroke();
      paint.font='600 30px sans-serif';paint.textAlign=x>map.width-250?'right':'left';
      const tx=x>map.width-250?x-15:x+15,label=d2Goal.label+
        (dv?.stage==='accept-courier'?'（非指定站脚）':dry?'（原脚参考）':'（地面待核）');
      paint.strokeText(label,tx,y-15);paint.fillStyle='#fff1dc';paint.fillText(label,tx,y-15);paint.restore();
    }
    paint.beginPath();paint.arc(s.x*tile,s.y*tile,s.width===96?13:7,0,2*Math.PI);
    paint.fillStyle='#f7f5ee';paint.fill();paint.strokeStyle='#203b31';paint.lineWidth=4;paint.stroke();
    foot.textContent=(westAwaitFresh?'上次核实位置（':'我在（')+Math.floor(s.x)+'，'+Math.floor(s.y)+'）。'+
      (westAwaitFresh?'等待下一次实际原帧。':s.condition==='downed'?'本人当前倒地。':
        s.visit!==2&&s.atWest?'最近原帧已核原门脚位；能否通过仍由原服务核对。':
        s.visit===2?'已显示本人的真实返镇访次，不再出门。':observationTargets.length?
          '原观察参考：'+observationTargets.map(mark=>creekObservationSites[mark].label).join('、')+'；到原位置后明确点击，实际脚位由原服务核对。':
          d2Mode&&knownD2(dv)&&dv.stage!=='complete'?
            (d2Goal?'原邮路参考：'+d2Goal.label+'；实际脚位以原服务核对为准。':
              '原邮路：'+d2StageWords(dv)+'；须在原地点，以实际原服务核对为准。'):
            '可尝试沿原图走向原门。')+
      ' 最近核实原帧 '+s.frame+'。'+
      (reference&&reference.length>1?(()=>{const a=reference[0]!,b=reference[1]!,
        dir:OriginalDawnDirection=b[0]>a[0]?'right':b[0]<a[0]?'left':b[1]>a[1]?'down':'up';
        return ' 图面下一格向'+names[dir]+'（参考 '+(reference.length-1)+' 格）。';})():'')+
      ' 灰格待核；虚线仅为最近原图空干格参考，不保证身体或实际通行。'+
      (observationTargets.length?' 原覆桥下有水，可能不画干格参考；仍按原实际移动裁定。':'');
    renderControls();
  }
  function draw(){
    if(westMode){drawWest();return;}
    if(map.width!==ORIGINAL_DAWN_WIDTH*tile||map.height!==ORIGINAL_DAWN_HEIGHT*tile){
      map.width=ORIGINAL_DAWN_WIDTH*tile;map.height=ORIGINAL_DAWN_HEIGHT*tile;
    }
    journal.hidden=false;westJournal.hidden=true;title.textContent='晨曦镇 · 第一个邮班';
    map.setAttribute('aria-label','晨曦镇原地图和你的位置');
    const scene=latest;
    paint.clearRect(0,0,map.width,map.height);
    if(scene===null){foot.textContent='本人位置待核。';renderControls();return;}
    const options=shownActions(scene);
    // Locations come only from the current verified scene. The marked
    // destination does not make an interaction reachable or grant it.
    const targets=options.map(op=>({op,site:ORIGINAL_DAWN_ACTION_SITE[op]}));
    const references=referenceScene===scene&&!dead&&!d.hidden&&d.hasFocus()&&scene.canAct&&epoch!==null&&
      waiting===null&&exitPending===null&&socket.readyState===w.WebSocket.OPEN
      ?new Map(targets.map(({op,site})=>[op,dryBoardReference(scene,site)] as const)):null;
    for(let y=0;y<ORIGINAL_DAWN_HEIGHT;y++)for(let x=0;x<ORIGINAL_DAWN_WIDTH;x++){
      const k=scene.terrain[y*ORIGINAL_DAWN_WIDTH+x] as keyof typeof tones;
      paint.fillStyle=tones[k];paint.fillRect(x*tile,y*tile,tile,tile);
    }
    if(references){
      // Add a schematic reference below the existing site marks and player.
      // The original canvas terrain and every action control stay unchanged.
      paint.save();paint.lineWidth=3;paint.setLineDash([5,4]);
      for(const [op,line]of references){
        if(!line||line.length<2)continue;
        paint.strokeStyle=op==='return-post'?'#9ce9ef':'#ffdb73';
        paint.beginPath();
        line.forEach(([x,y],i)=>{
          if(i===0)paint.moveTo((x+.5)*tile,(y+.5)*tile);
          else paint.lineTo((x+.5)*tile,(y+.5)*tile);
        });
        paint.stroke();
      }
      paint.restore();
    }
    for(const point of scene.sites){
      const x=(point.x+.5)*tile,y=(point.y+.5)*tile;
      const target=targets.find(t=>t.site===point.site),returning=target?.op==='return-post';
      paint.beginPath();
      if(returning){
        paint.moveTo(x,y-12);paint.lineTo(x+12,y);paint.lineTo(x,y+12);paint.lineTo(x-12,y);paint.closePath();
      }else paint.arc(x,y,target?10:5,0,2*Math.PI);
      paint.fillStyle=returning?'#9ce9ef':target?'#ffdb73':'#f6f0d9';paint.fill();
      if(target){
        paint.lineWidth=3;paint.strokeStyle='#24392c';paint.stroke();
        paint.font='600 24px sans-serif';paint.textAlign=x>map.width-150?'right':'left';
        const labelX=x>map.width-150?x-15:x+15,labelY=Math.max(27,y-14);
        const label=targets.length===1?siteWords[point.site]:siteWords[point.site]+(returning?'退件':'交件');
        paint.strokeText(label,labelX,labelY);
        paint.fillStyle='#faf1cb';paint.fillText(label,labelX,labelY);
      }
    }
    paint.beginPath();paint.arc(scene.x*tile,scene.y*tile,6,0,2*Math.PI);
    paint.fillStyle='#f7f5ee';paint.fill();paint.lineWidth=3;paint.strokeStyle='#203b31';paint.stroke();
    const destinations=targets.map(({op,site})=>{
      const point=scene.sites.find(p=>p.site===site);
      const mark=op==='return-post'?'◆':'●';
      if(!point)return verbWords[op]+'地点待核';
      const label=mark+' '+siteWords[site]+'（'+point.x+'，'+point.y+'）'+verbWords[op];
      if(!references)return label;
      if(scene.reachable.includes(site))return label+' · 本次原帧标为可操作';
      const line=references.get(op);
      if(!line)return label+' · 图上邻格路线待核';
      if(line.length===1)return label+' · 已在图上邻格，实际操作仍待核';
      const a=line[0]!,b=line[1]!,direction:OriginalDawnDirection=
        b[0]>a[0]?'right':b[0]<a[0]?'left':b[1]>a[1]?'down':'up';
      return label+' · 图上下一格向'+names[direction]+'（参考 '+(line.length-1)+' 格）';
    });
    foot.textContent='我在（'+Math.floor(scene.x)+'，'+Math.floor(scene.y)+'）。'+destinations.join(' 或 ')+
      (references&&targets.length?'。虚线仅为这次图面空干格的参考，不保证实际通行；移动和操作以原服务为准。':'');
    renderControls();
  }
  function clear(text:string){
    if(westMode)westRetired=true;
    epoch=null;latest=null;sceneSeq=inputSeq=0;exitOffer=null;
    clearReference();clearWest();cancelHold();clearPending();draw();info.textContent=text;
  }
  function stop(text:string,notifyPeer=false){
    if(dead)return;
    dead=true;
    if(finishExitWait()){reportExit('save-unconfirmed');text=exitUnknown;}
    lifetime.abort();clear(text);card!.invalidate(); // 上面认过非空;提升的函数声明带不进那次收窄
    // A selected parent owns the exact native socket. A timed-out command is
    // never replayed and needs that peer's real close before an explicit retry.
    if(notifyPeer)try{onTerminal?.();}catch{/* Already locally invalidated. */}
  }
  /** Validate and serialize before reserving a native turn. Only an
   * observable rejection before calling the actual WebSocket.send is
   * definitely not queued; a throw once called remains unknown. */
  function prepareWestNativeText(input:OriginalWestRoundTripInput,priorSeq:number):string|null{
    const ready=()=>!dead&&!!epoch&&epoch===input.viewEpoch&&westInputSeq===priorSeq&&
      input.seq===priorSeq+1&&socket.readyState===w.WebSocket.OPEN&&socket.bufferedAmount<=16384&&
      !d.hidden&&d.hasFocus();
    if(!ready())return null;
    try{
      const text=JSON.stringify(input),parsed=readOriginalWestRoundTripInput(text);
      return parsed&&parsed.ref===input.ref&&parsed.seq===input.seq&&parsed.op===input.op&&
        parsed.viewEpoch===input.viewEpoch&&ready()?text:null;
    }catch{return null;}
  }
  function definiteWestNotQueued(){
    info.textContent='这次消息尚未发送；仍以原画面和已有待核请求为准。';
    draw();
  }
  function waitKnownWestScene(text:string){
    if(!westKnownNoCross)return;
    westFrame=null;westAwaitFresh=true;westTimedOut=true;clearWestReference();cancelHold();
    reportWest('not-crossed');info.textContent=text;draw();
  }
  function sendWest(intent:Readonly<{op:'move';direction:OriginalDawnDirection}|{op:'cross'}|{op:'reconcile'}>){
    const reconcile=intent.op==='reconcile';
    const late=reconcile&&westTimedOut&&westWaiting?.op==='cross'?westWaiting:null;
    const retry=reconcile&&westTimedOut&&westWaiting?.op==='reconcile';
    if(dead||!westMode||westRetired||observationPrior!==null||d2Prior!==null||d.hidden||!d.hasFocus()||exitPending!==null||!epoch||
        waiting!==null||(westWaiting!==null&&!late&&!retry)||socket.readyState!==w.WebSocket.OPEN||socket.bufferedAmount>16384)return;
    // A second explicit pure readback is still for the first crossing ref,
    // not for the first readback's own display/sequence ref.
    const from=reconcile?(westHeld?.from??westKnownNoCross?.from??late?.from??(retry?westLateCross?.from:undefined)):westPlace;
    const priorRef=westHeld?.priorRef??westKnownNoCross?.priorRef??late?.ref??(retry?westLateCross?.ref:undefined);
    if(!from||reconcile&&westKnownNoCross!==null&&!westTimedOut)return;
    if(reconcile?!priorRef:(!canCurrentMove()||westHeld!==null||
       (intent.op==='cross'?(from.visit===2||westFrame?.current.atWest!==true):from.visit===0)))return;
    if(westInputSeq>=Number.MAX_SAFE_INTEGER){
      if(reconcile){westTimedOut=false;info.textContent='当前连接的核对序号已尽，保留这次待核，不重走。';draw();}
      else stop('这一连接已失效，请重新进入。',true);
      return;
    }
    const ref=westRef();if(!ref)return;
    const oldSeq=westInputSeq,seq=oldSeq+1,base={type:ORIGINAL_WEST_INPUT,viewEpoch:epoch,seq,ref} as const;
    const input:OriginalWestRoundTripInput=intent.op==='reconcile'?{...base,op:'reconcile',priorRef:priorRef!}:{...base,...intent};
    const text=prepareWestNativeText(input,oldSeq);
    if(text===null){definiteWestNotQueued();return;}
    // No user/parent callback, render, or pending timer runs between this
    // original pre-enqueue check and the real attempted native send.
    westInputSeq=seq;
    if(late)westLateCross=late;
    westTimedOut=false;westWaiting=Object.freeze({ref,seq,op:intent.op,from});
    let possiblyFailed=false;
    try{w.WebSocket.prototype.send.call(socket,text);}catch{possiblyFailed=true;}
    clearWestReference();westAwaitFresh=true;
    if(intent.op!=='move'){
      cancelHold();westFrame=null;reportWest('pending');info.textContent='正在核对本次原门；不会自动重做。';
    }
    if(dead)return;
    clearWestTimer();
    if(possiblyFailed){
      if(intent.op==='move'||socket.readyState!==w.WebSocket.OPEN){stop('未确认送达，请重新进入核对。不自动重做。',true);return;}
      westTimedOut=true;
      info.textContent='未确认原门消息送达，保留旧连接，只核对同一原号，不重走。';draw();return;
    }
    westTimer=w.setTimeout(()=>{
      westTimer=undefined;
      if(westWaiting?.ref!==ref)return;
      if(intent.op==='move')stop('未确认移动，请重新进入核对。',true);
      else {
        westTimedOut=true;
        info.textContent=intent.op==='cross'?'未收到原门结果；可仅核对同一原请求，不重走。':
          '未收到本次核对结果；可再次只核对最初原号，不重走。';
        draw();
      }
    },5000);
    draw();
  }
  function sendCreekObservation(mark:OriginalWestObservationMark|null){
    const readback=mark===null,prior=observationPrior;
    if(dead||!westMode||westRetired||westPlace?.region!=='creek-bay'||westPlace.visit!==1||!epoch||d2Prior!==null||
        d.hidden||!d.hasFocus()||exitPending!==null||waiting!==null||westWaiting!==null||westHeld!==null||westKnownNoCross!==null||
        socket.readyState!==w.WebSocket.OPEN||socket.bufferedAmount>16384)return;
    if(readback){
      if(!prior||(!observationTimedOut&&(observationWaiting!==null||observationKnown!==null)))return;
    }else {
      if(mark===null||prior||!westFrame||!canCurrentMove()||!creekObservationTargets(westFrame).includes(mark)||
          !creekObservationNear(westFrame,mark))return;
    }
    if(westInputSeq>=Number.MAX_SAFE_INTEGER){
      if(prior){info.textContent='当前连接的核对序号已尽，保留原观察待核，不重做。';draw();}
      else stop('这一连接已失效，请重新进入。',true);
      return;
    }
    const ref=westRef();if(!ref)return;
    const oldSeq=westInputSeq,seq=oldSeq+1,base={type:ORIGINAL_WEST_INPUT,viewEpoch:epoch,seq,ref} as const;
    const selectedMark=readback?prior!.mark:mark!;
    const input:OriginalWestRoundTripInput=readback?{...base,op:'observe-readback',mark:selectedMark,priorRef:prior!.ref}:
      {...base,op:'observe',mark:selectedMark};
    const text=prepareWestNativeText(input,oldSeq);
    if(text===null){definiteWestNotQueued();return;}
    const pending:ObservationPending=Object.freeze({ref,seq,op:readback?'observe-readback':'observe',mark:selectedMark});
    westInputSeq=seq;
    if(!readback){observationPrior=pending;observationKnown=null;observationDefinite=null;}
    observationWaiting=pending;observationTimedOut=false;
    let possiblyFailed=false;
    try{w.WebSocket.prototype.send.call(socket,text);}catch{possiblyFailed=true;}
    westAwaitFresh=true;westFrame=null;
    clearWestReference();cancelHold();clearWestTimer();reportWest('observation-pending');
    info.textContent=readback?'只核对上次本人原观察，不重做。':'正在核对本次本人原观察；不会自动重做。';
    if(dead)return;
    if(possiblyFailed){
      if(socket.readyState!==w.WebSocket.OPEN){stop('旧连接已断开，原观察结果待核，不重做。');return;}
      observationTimedOut=true;reportWest('observation-held');
      info.textContent='未确认原观察消息送达，保留旧连接，只核对原号。';draw();return;
    }
    westTimer=w.setTimeout(()=>{
      westTimer=undefined;if(observationWaiting?.ref!==ref)return;
      observationTimedOut=true;reportWest('observation-held');
      info.textContent='未收到原观察结果；可仅核对同一原请求，不重做。';draw();
    },5000);
    draw();
  }
  /** The separate selected D2 edition uses the same actual WEST sequence
   * lane. Readback and chapter-only repair keep the first original ref and
   * are explicit deliberate inputs; an unknown physical act is never resent. */
  function sendD2(op:OriginalCreekD2Input['op'],selected?:OriginalCreekD2Action){
    const prior=d2Prior,pendingBefore=d2Waiting,frame=westFrame,view=currentD2(frame),bound=epoch;
    const chapter=frame?.ownChapter?.region==='creek-bay'?frame.ownChapter:null;
    const action=op==='act'?selected:prior?.action;
    if(!bound||!action)return;
    const ready=()=>!dead&&westMode&&d2Mode&&!westRetired&&westPlace?.region==='creek-bay'&&westPlace.visit===1&&
      epoch===bound&&d2Prior===prior&&d2Waiting===pendingBefore&&!d.hidden&&d.hasFocus()&&exitPending===null&&
      waiting===null&&westWaiting===null&&westHeld===null&&westKnownNoCross===null&&observationPrior===null&&
      socket.readyState===w.WebSocket.OPEN&&socket.bufferedAmount<=16384&&
      (op==='act'?prior===null&&westFrame===frame&&chapter!==null&&canCurrentD2Action(action)&&knownD2(view)&&view.offers.includes(action):
        prior!==null&&prior.epoch===bound&&(op==='settle'?
          d2CanSettle&&d2Definite===null&&d2Waiting===null&&
          (action==='post-receive'||action==='post-open-sluice'):
          d2TimedOut||d2Waiting===null&&d2Known===null));
    if(!ready())return;
    if(westInputSeq>=Number.MAX_SAFE_INTEGER){
      info.textContent='当前连接的原邮路序号已尽；不要重做已有原请求。';draw();return;
    }
    const ref=westRef();if(!ref||ref===prior?.ref||ref===pendingBefore?.ref)return;
    const oldSeq=westInputSeq,seq=oldSeq+1,base={type:ORIGINAL_CREEK_D2_INPUT,viewEpoch:bound,seq,ref,action} as const;
    const input:OriginalCreekD2Input=op==='act'?{...base,op}:{...base,op,priorRef:prior!.ref};
    let wire:string;
    try{
      wire=JSON.stringify(input);
      const parsed=readOriginalCreekD2Input(wire);
      if(!parsed||parsed.ref!==ref||parsed.seq!==seq||parsed.viewEpoch!==bound||parsed.action!==action||
          parsed.op!==op||(input.op!=='act'&&(parsed.op==='act'||parsed.priorRef!==input.priorRef))||
          westInputSeq!==oldSeq||!ready()){definiteWestNotQueued();return;}
    }catch{definiteWestNotQueued();return;}
    const pending:D2Pending=Object.freeze({ref,seq,action,op,epoch:bound});
    // Reserve this exact physical attempt and call the native send before
    // any callback, DOM change or timer. A throw once called is unknown.
    westInputSeq=seq;
    if(op==='act'){d2Prior=pending;d2Before=view;d2BeforeChapter=chapter;d2Definite=null;}
    d2Waiting=pending;d2TimedOut=false;d2Known=null;d2CanSettle=false;
    let possiblyFailed=false;
    try{w.WebSocket.prototype.send.call(socket,wire);}catch{possiblyFailed=true;}
    westAwaitFresh=true;westFrame=null;clearWestReference();cancelHold();clearWestTimer();reportWest('d2-pending');
    info.textContent=op==='act'?'正在核对本人这次原邮路操作，不自动重做。':op==='readback'?
      '只核对最初原邮路请求，不重新执行。':'只补记已核实的原章记录，不重新交件或开水。';
    if(dead)return;
    if(possiblyFailed){
      if(socket.readyState!==w.WebSocket.OPEN){stop('连接已实际断开，原邮路记录待核，不重做。');return;}
      holdD2('原邮路消息送达未确认，保留旧连接，只核对原号。');return;
    }
    westTimer=w.setTimeout(()=>{
      westTimer=undefined;if(d2Waiting!==pending)return;
      holdD2('原邮路操作仍待核，只核对同一原请求，不重做。');
    },5000);
    draw();
  }
  function send(intent:Readonly<{op:'move';direction:OriginalDawnDirection}|{op:OriginalDawnInteraction}>){
    if(westMode){
      if(intent.op!=='move'||!canCurrentMove())return;
      if(westPlace?.visit!==0){sendWest(intent);return;}
    }
    if(dead||d.hidden||exitPending!==null||!latest?.canAct||!epoch||waiting||socket.readyState!==w.WebSocket.OPEN||
       socket.bufferedAmount>16384)return;
    if(inputSeq>=Number.MAX_SAFE_INTEGER){stop('这一连接已失效，请重新进入。',true);return;}
    const seq=++inputSeq,input:OriginalDawnInput={type:ORIGINAL_DAWN_INPUT,viewEpoch:epoch,seq,...intent};
    waiting=Object.freeze({seq,op:intent.op});
    clearReference();
    if(westMode){westAwaitFresh=true;clearWestReference();}
    try{socket.send(JSON.stringify(input));}
    catch{stop('连接没有送出，请重新进入。',true);return;}
    // Never retry a possibly committed interaction or keep advancing on a
    // silent connection. A verified new session can read its actual record.
    confirmTimer=w.setTimeout(()=>stop('未收到本人最新状态，已经停下。请重新进入核对记录。',true),5000);
    draw();
  }
  westCross.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===westCross)sendWest({op:'cross'});},listener);
  westReview.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===westReview)sendWest({op:'reconcile'});},listener);
  observeDown.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===observeDown)sendCreekObservation('downstream');},listener);
  observeInlet.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===observeInlet)sendCreekObservation('intake');},listener);
  observeReview.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===observeReview)sendCreekObservation(null);},listener);
  d2Review.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===d2Review)sendD2('readback');},listener);
  d2Settle.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===d2Settle)sendD2('settle');},listener);
  for(const action of Object.keys(d2Words) as OriginalCreekD2Action[]){
    const b=d.createElement('button');b.type='button';b.hidden=true;b.disabled=true;b.textContent=d2Words[action];
    b.style.cssText='min-height:44px;padding:.5rem .8rem;margin:.15rem';
    b.addEventListener('click',event=>{if(event.isTrusted&&event.currentTarget===b)sendD2('act',action);},listener);
    d2Buttons.set(action,b);d2Panel.append(b);
  }
  saveExit.addEventListener('click',event=>{
    if(!event.isTrusted||event.currentTarget!==saveExit||dead||d.hidden||!canCurrentExit()||!epoch||
        exitOffer!==epoch||exitSpent||exitPending!==null||waiting!==null||socket.readyState!==w.WebSocket.OPEN||
        socket.bufferedAmount>16384)return;
    const text=originalFormalOwnExitRequest(epoch);
    if(!text)return;
    cancelHold();exitSpent=true;exitPending=epoch;reportExit('saving');
    clearReference();clearWestReference();info.textContent='正在确认此访次的保存。';draw();
    try{w.WebSocket.prototype.send.call(socket,text);}
    catch{stop(exitUnknown,true);return;}
    // A drop or a silence is not a save. End this exact peer; never resend.
    exitTimer=w.setTimeout(()=>stop(exitUnknown,true),5000);
  },listener);

  function press(event:PointerEvent,button:HTMLButtonElement,direction:OriginalDawnDirection){
    if(!event.isTrusted||!event.isPrimary||event.button!==0||
       (event.pointerType!=='touch'&&event.pointerType!=='pen'&&event.pointerType!=='mouse')||
       !Number.isSafeInteger(event.pointerId)||event.pointerId<0||!canCurrentMove()||held||exitPending!==null||dead||d.hidden)return;
    try{
      button.setPointerCapture(event.pointerId);
      if(!button.hasPointerCapture(event.pointerId))return;
    }catch{return;}
    held={button,id:event.pointerId,direction};
    if(event.cancelable)event.preventDefault();
    pulse();
    if(held)pump=w.setInterval(pulse,50);
  }
  function pulse(){
    if(!held)return;
    try{if(!held.button.hasPointerCapture(held.id)){cancelHold();return;}}
    catch{cancelHold();return;}
    send({op:'move',direction:held.direction});
  }
  function release(event:PointerEvent){
    if(event.isTrusted&&held?.id===event.pointerId&&held.button===event.currentTarget)cancelHold();
  }
  const cells=Object.freeze({up:'1 / 2',left:'2 / 1',down:'2 / 2',right:'2 / 3'});
  for(const direction of sides){
    const b=d.createElement('button');
    b.type='button';b.textContent=arrows[direction];b.setAttribute('aria-label','向'+names[direction]+'移动');
    b.style.cssText='touch-action:none;min-height:44px;font-size:1.35rem;grid-area:'+cells[direction];
    b.addEventListener('pointerdown',event=>press(event,b,direction),listener);
    b.addEventListener('pointerup',release,listener);
    b.addEventListener('pointercancel',release,listener);
    b.addEventListener('lostpointercapture',release,listener);
    b.addEventListener('click',event=>{if(event.isTrusted&&event.detail===0)send({op:'move',direction});},listener);
    walk.set(direction,b);pad.append(b);
  }
  for(const op of Object.keys(verbWords) as OriginalDawnInteraction[]){
    const b=d.createElement('button');
    b.type='button';b.textContent=verbWords[op];b.style.cssText='min-height:44px;padding:.5rem .8rem';
    b.addEventListener('click',event=>{
      if(!event.isTrusted||westMode||!latest?.canAct||!shownActions(latest).includes(op)||
         !latest.reachable.includes(ORIGINAL_DAWN_ACTION_SITE[op]))return;
      cancelHold();
      send({op});
    },listener);
    buttons.set(op,b);panel.append(b);
  }
  function receive(event:MessageEvent){
    if(dead||!event.isTrusted||event.currentTarget!==socket||socket.readyState!==w.WebSocket.OPEN)return;
    const ownExit=readOriginalFormalOwnExitFrame(event.data);
    if(ownExit){
      if(epoch===null||ownExit.viewEpoch!==epoch)return;
      if(ownExit.type===ORIGINAL_FORMAL_OWN_EXIT_OFFER){
        if((westMode?westFrame!==null:latest!==null)&&!exitSpent){exitOffer=epoch;renderControls();}
        return;
      }
      if(exitPending!==ownExit.viewEpoch)return;
      finishExitWait();reportExit(ownExit.status);
      if(ownExit.status==='visit-saved'){stop('此访次已保存，正在退出当前连接。');return;}
      if(ownExit.status==='save-unconfirmed'){stop(exitUnknown);return;}
      info.textContent='此刻不能执行保存退出。';renderControls();return;
    }
    const state=readOriginalFirstChapterSeatState(event.data);
    if(state){
      if(d2Prior!==null&&epoch!==null&&((state.state==='cleared'&&state.viewEpoch===epoch)||
          (state.state==='bound'&&state.viewEpoch!==epoch&&!seen.has(state.viewEpoch)))){
        holdD2('本人原邮路与当前席位待核，保留旧连接，只核对同一原号。');return;
      }
      if(westKnownNoCross!==null&&epoch!==null&&((state.state==='cleared'&&state.viewEpoch===epoch)||
          (state.state==='bound'&&state.viewEpoch!==epoch&&!seen.has(state.viewEpoch)))){
        waitKnownWestScene('原门已知未通过，当前席位画面仍待核，只核对原号。');return;
      }
      if(observationPrior!==null&&epoch!==null&&((state.state==='cleared'&&state.viewEpoch===epoch)||
          (state.state==='bound'&&state.viewEpoch!==epoch&&!seen.has(state.viewEpoch)))){
        // A contradictory seat envelope on the still-live old physical C
        // cannot decide an unknown observation or create a replacement H.
        // Retain only the same original ref and wait for real close or readback.
        observationKnown=null;observationTimedOut=true;westFrame=null;westAwaitFresh=true;
        clearWestReference();cancelHold();reportWest('observation-held');
        info.textContent='本人原观察和当前席位待核，保留旧连接，只核对原号。';draw();return;
      }
      if(exitPending!==null&&((state.state==='cleared'&&state.viewEpoch===epoch)||
          (state.state==='bound'&&state.viewEpoch!==epoch&&!seen.has(state.viewEpoch)))){
        stop(exitUnknown,true);return;
      }
      if(state.state==='cleared'){
        if(state.viewEpoch===epoch)clear('当前席位已清除。');
      }else if(state.viewEpoch!==epoch&&!seen.has(state.viewEpoch)){
        if(westMode||westRetired){stop('这个旧原门连接不能承载新的访次，请重新进入核对。',true);return;}
        if(seen.size>=256){stop('这一连接已失效，请重新进入。',true);return;}
        clear('正在核对原晨曦身体。');
        epoch=state.viewEpoch;seen.add(epoch);
      }
      return;
    }
    const d2Result=readOriginalCreekD2Result(event.data);
    if(d2Result){
      const prior=d2Prior,pending=d2Waiting;
      if(!d2Mode||westRetired||!epoch||!prior||prior.epoch!==epoch||d2Result.viewEpoch!==epoch||
          d2Result.action!==prior.action||d2Result.originalRef!==prior.ref||westPlace?.region!=='creek-bay'||westPlace.visit!==1)return;
      const matches=(p:D2Pending|null)=>p!==null&&p.epoch===epoch&&d2Result.ref===p.ref&&d2Result.seq===p.seq&&
        d2Result.action===p.action&&(p.op==='act'?d2Result.originalRef===p.ref:d2Result.originalRef===prior.ref);
      if(!matches(pending)){
        // A late direct response may confirm the same prior but cannot
        // release the pending explicit readback/settle or grant its repair.
        if(matches(prior)&&pending!==null&&pending.op!=='act'&&d2Result.status!=='held'){
          if(d2Definite!==null&&!sameD2Outcome(d2Definite,d2Result.status)){
            holdD2('原邮路回执不一致，只核对同一原号。');return;
          }
          d2Definite=d2Definite??d2Result.status;
          reportWest('d2-pending');info.textContent='收到原请求回执，仍等这次原号核对。';draw();
        }
        return;
      }
      clearWestTimer();d2Waiting=null;d2TimedOut=false;d2CanSettle=false;
      westFrame=null;westAwaitFresh=true;clearWestReference();cancelHold();
      if(d2Result.status==='held'){
        d2Known=null;d2TimedOut=true;
        d2CanSettle=d2Definite===null&&d2Result.canSettle===true&&
          (prior.action==='post-receive'||prior.action==='post-open-sluice');
        reportWest('d2-held');
        info.textContent=d2CanSettle?
          '原件或原闸已核实，原章记录尚待补记。只能补原章，不重做实物或开水。':
          '本人原邮路请求待核，只核对同一原号，不重做。';
      }else{
        if(d2Definite!==null&&!sameD2Outcome(d2Definite,d2Result.status)){
          holdD2('原邮路回执不一致，只核对同一原号。');return;
        }
        d2Definite=d2Definite??d2Result.status;d2Known=d2Definite;reportWest('d2-known');
        info.textContent=d2OutcomeWords(d2Known)+' 等待本人当前访次实际原画面。';
        westTimer=w.setTimeout(()=>{
          westTimer=undefined;if(d2Prior!==prior||d2Known===null)return;
          d2TimedOut=true;info.textContent='原邮路当前原画面未确认；只可核对原号，不重做。';draw();
        },5000);
      }
      draw();return;
    }
    const observed=readOriginalWestObservationResult(event.data);
    if(observed){
      const prior=observationPrior,pending=observationWaiting;
      if(westRetired||!epoch||observed.viewEpoch!==epoch||!prior||observed.mark!==prior.mark||
          westPlace?.region!=='creek-bay'||westPlace.visit!==1)return;
      const matches=(p:ObservationPending|null)=>p!==null&&observed.ref===p.ref&&observed.seq===p.seq&&observed.mark===p.mark;
      if(!matches(pending)){
        // A late original result may establish the same prior while a pure
        // readback is pending. Do not release input ahead of that readback.
        if(matches(prior)&&pending?.op==='observe-readback'){
          if(observed.status!=='held'){
            if(observationDefinite!==null&&observationDefinite!==observed.status){
              observationKnown=null;observationTimedOut=true;reportWest('observation-held');
              info.textContent='原观察回执不一致，只核对同一原号，不重做。';draw();return;
            }
            observationDefinite=observed.status;observationKnown=observed.status;
          }
          reportWest('observation-pending');info.textContent=observed.status==='held'?
            '原请求仍待核，继续等这次原号核对。':'原观察已收到回执，仍等这次原号核对。';draw();
        }
        return;
      }
      clearWestTimer();observationWaiting=null;observationTimedOut=false;westFrame=null;westAwaitFresh=true;
      clearWestReference();cancelHold();
      if(observed.status==='held'){
        observationKnown=null;observationTimedOut=true;reportWest('observation-held');
        info.textContent='本次本人原观察待核。只核对原请求，不重做。';
      }else {
        if(observationDefinite!==null&&observationDefinite!==observed.status){
          observationKnown=null;observationTimedOut=true;reportWest('observation-held');
          info.textContent='原观察回执不一致，只核对同一原号，不重做。';draw();return;
        }
        observationDefinite=observed.status;observationKnown=observed.status;reportWest('observation-known');
        info.textContent=observed.status==='recorded'?'本人这处原观察已记下。':
          observed.status==='already-recorded'?'本人这处此前已经记下，本次未重新观察。':
          observed.status==='not-recorded'?'原账确认本次没有写入。':'本次未满足原观察条件，没有写入。';
        info.textContent+=' 等本访次下一帧实际画面。';
        westTimer=w.setTimeout(()=>{
          westTimer=undefined;if(observationPrior!==prior||observationKnown===null)return;
          observationTimedOut=true;info.textContent='原观察当前画面未确认；可核对原请求，不重做。';draw();
        },5000);
      }
      draw();return;
    }
    const westResult=readOriginalWestRoundTripResult(event.data);
    if(westResult){
      const matches=(p:WestPending|null)=>p!==null&&p.op!=='move'&&westResult.seq===p.seq&&westResult.ref===p.ref&&sameWest(p.from,westResult.from);
      if(westRetired||!epoch||westResult.viewEpoch!==epoch)return;
      const late=matches(westLateCross)?westLateCross:null,pending=matches(westWaiting)?westWaiting:late;
      if(!pending)return;
      if(late&&pending===late&&westWaiting?.op==='reconcile'&&westResult.status==='held'){
        // The original late acknowledgment can establish the original hold
        // while its explicitly requested readback is already waiting.
        westHeld=westHeld??Object.freeze({priorRef:late.ref,from:late.from});westLateCross=null;westTimedOut=false;
        reportWest('held');info.textContent='原请求待核；正在核对这一次原请求，不重走。';draw();return;
      }
      const heldRef=westHeld?.priorRef??westKnownNoCross?.priorRef??(pending.op==='reconcile'?westLateCross?.ref:pending.ref);
      if((westResult.status==='held'||westResult.status==='not-crossed')&&!heldRef)return;
      clearWestTimer();westWaiting=null;westLateCross=null;westTimedOut=false;
      westFrame=null;westAwaitFresh=true;clearWestReference();cancelHold();
      if(westKnownNoCross!==null&&westResult.status!=='not-crossed'){
        // Never reinterpret an already established negative as a different
        // outcome or use a contradictory readback as permission to move.
        waitKnownWestScene('原门已知未通过，新的核对回执不一致；只核对原号。');return;
      }
      if(westResult.status==='held'){
        westHeld=westHeld??Object.freeze({priorRef:heldRef!,from:pending.from});
        reportWest('held');info.textContent='本次原门待核。只可核对原请求，不重走。';
      }else if(westResult.status==='crossed'){
        westHeld=null;westRetired=true;reportWest('crossed');
        info.textContent='原门提交已确认。等这条实际连接关闭后，重新进入核对真实访次。';
        // This receipt does not grant a destination body or new connection.
        westTimer=w.setTimeout(()=>stop('旧连接需关闭，请重新进入核对真实访次。',true),5000);
      }else{
        westHeld=null;
        westKnownNoCross=westKnownNoCross??Object.freeze({priorRef:heldRef!,from:pending.from});
        const known=westKnownNoCross;
        reportWest('not-crossed');info.textContent='本次没有过门。等原访次新的实际画面再操作。';
        westTimer=w.setTimeout(()=>{
          westTimer=undefined;
          if(westKnownNoCross!==known)return;
          waitKnownWestScene('未收到原访次实际画面；可核对同一原号，不重走。');
        },5000);
      }
      draw();return;
    }
    const candidate=readOriginalWestRoundTripFrame(event.data);
    if(candidate){
      if(westRetired||!epoch||candidate.viewEpoch!==epoch||candidate.seq<=westSeq||westHeld!==null)return;
      let completesObservation=false,completesD2=false;
      if(d2Prior!==null){
        if(d2Waiting!==null||d2Known===null)return;
        const dv=currentD2(candidate),chapter=candidate.ownChapter;
        if(candidate.ack!==null||candidate.current.region!=='creek-bay'||candidate.current.visit!==1||
            chapter?.region!=='creek-bay'||!knownD2(dv)||!d2CurrentMatches(dv,chapter,d2Prior,d2Known)){
          holdD2('原邮路回执与本人当前原画面未对齐，只核对同一原号。');return;
        }
        completesD2=true;
      }else if(d2Mode&&candidate.d2Own?.edition!==ORIGINAL_CREEK_OWN_D2_POST){
        westAwaitFresh=true;westFrame=null;clearWestReference();cancelHold();
        info.textContent='本人原邮路当前原画面待核。';draw();return;
      }
      if(observationPrior!==null){
        // A map frame alone cannot acknowledge that native observation.
        // Wait for its exact terminal first, then the next current C1 frame.
        if(observationWaiting!==null||observationKnown===null||candidate.ack!==null||
            candidate.current.region!=='creek-bay'||candidate.current.visit!==1)return;
        const chapter=candidate.ownChapter;
        if(candidate.observationEdition!==ORIGINAL_CREEK_FIRST_OBSERVATIONS||chapter?.region!=='creek-bay'){
          observationTimedOut=true;reportWest('observation-held');
          info.textContent='本人当前原章仍待核，只核对原观察请求。';draw();return;
        }
        const missing=chapter.stage==='observe-both-sites'||(observationPrior.mark==='downstream'?
          chapter.stage==='observe-downstream':chapter.stage==='observe-intake');
        if(((observationKnown==='recorded'||observationKnown==='already-recorded')&&missing)||
            (observationKnown==='not-recorded'&&!missing)){
          observationTimedOut=true;reportWest('observation-held');info.textContent='原观察回执与本人当前章未对齐；只核对原号。';draw();return;
        }
        completesObservation=true;
      }
      const late=westLateCross&&candidate.ack?.ref===westLateCross.ref&&candidate.ack.seq===westLateCross.seq?westLateCross:null;
      const pending=late??westWaiting;
      if(pending?.op==='reconcile')return;
      if(pending?.op==='cross'&&(!candidate.ack||candidate.ack.ref!==pending.ref||candidate.ack.seq!==pending.seq||
          (candidate.ack.outcome!=='denied'&&candidate.ack.outcome!=='not-ready'&&candidate.ack.outcome!=='unavailable')))return;
      const place=westLocation(candidate.current),known=westKnownNoCross;
      if(known&&(!place||!sameWest(known.from,place)||candidate.ack!==null)){
        waitKnownWestScene('原门已知未通过，实际原访次画面未对齐；只核对原号。');return;
      }
      if(!place||westPlace&&!sameWest(westPlace,place)){
        if(pending?.op==='cross'){info.textContent='原门回复位置不符，仍待核，不要重走。';draw();}
        else stop('当前原门画面与本次连接不符，请重新进入核对。',true);
        return;
      }
      if(place.visit===0&&(!latest||latest.stage!=='original-bookmark-recorded'||
          latest.tick!==candidate.current.tick||latest.x!==candidate.current.x||latest.y!==candidate.current.y)){
        if(known){waitKnownWestScene('原门已知未通过，仍等实际原晨曦脚位与原画面对齐；只核对原号。');return;}
        if(pending?.op==='cross'){info.textContent='原晨曦脚位与原门回执不同步，仍待核。';draw();}
        else stop('原晨曦脚位与原门图面不同步，请重新进入核对。',true);
        return;
      }
      if(pending?(candidate.ack?.ref!==pending.ref||candidate.ack.seq!==pending.seq):candidate.ack!==null){
        if(!pending)stop('原门画面回执不属于当前请求，请重新进入核对。',true);
        return;
      }
      if(!westMode){cancelHold();clearReference();westMode=true;}
      westPlace=place;westSeq=candidate.seq;westFrame=candidate;westAwaitFresh=false;
      if(candidate.d2Own?.edition===ORIGINAL_CREEK_OWN_D2_POST)d2Mode=true;
      clearWestTimer();westWaiting=null;westLateCross=null;westTimedOut=false;westKnownNoCross=null;
      if(known)info.textContent='本次没有过门，实际原访次画面已核对。';
      if(completesD2){
        const confirmed=d2Known;clearD2Pending();
        if(confirmed!==null)info.textContent=d2OutcomeWords(confirmed);
      }
      if(completesObservation){
        const confirmed=observationKnown;clearObservation();
        info.textContent=confirmed==='recorded'?'本人这处原观察已记下。':confirmed==='already-recorded'?
          '本人这处此前已经记下，本次未重新观察。':confirmed==='not-recorded'?
            '原账确认本次没有写入。':'本次未满足原观察条件，没有写入。';
      }
      if(pending&&candidate.ack){
        const o=candidate.ack.outcome;
        info.textContent=pending.op==='cross'?(o==='not-ready'?'原门此刻未通过，已核原访次。':
          o==='denied'?'原门拒绝本次通过，仍在原访次。':'本次未通过，当前原访次已核。'):
          o==='applied'?'':o==='denied'?'原服务拒绝了这一步。':outcomes[o];
        if(o==='unavailable'||o==='not-ready'||o==='denied'){cancelHold();refreshWestReference(null);}
        else refreshWestReference(candidate);
      }else refreshWestReference(candidate);
      reportWest('current');draw();return;
    }
    // A damaged current WEST envelope on the actual bound epoch cannot
    // sustain an older map or permit another input. Keep a possibly held C.
    if(westMode&&epoch&&typeof event.data==='string'&&event.data.length<=10000){
      try{
        const v=JSON.parse(event.data);
        if(v&&v.viewEpoch===epoch&&(v.type===ORIGINAL_WEST_SCENE||v.type===ORIGINAL_WEST_RESULT||
            observationPrior!==null&&v.type===ORIGINAL_WEST_OBSERVATION_RESULT||
            d2Prior!==null&&v.type===ORIGINAL_CREEK_D2_RESULT)){
          westFrame=null;westAwaitFresh=true;clearWestReference();cancelHold();
          if(d2Prior){holdD2('本人原邮路或当前画面暂待核，只核对同一原号。');return;}
          if(observationPrior){observationTimedOut=true;reportWest('observation-held');
            info.textContent='本人原观察或当前画面暂待核，只核对原号，不重做。';draw();return;}
          if(westKnownNoCross){
            waitKnownWestScene('原门已知未通过，当前画面暂未核实，只核对原号。');return;
          }
          if(!westHeld&&!westWaiting){stop('原门画面暂未核实，请重新进入核对。',true);return;}
          info.textContent='原门状态暂未核实，不要重复操作。';draw();return;
        }
      }catch{/* Not an identified current envelope. */}
    }
    const frame=readOriginalDawnFrame(event.data);
    if(westMode&&westKnownNoCross?.from.visit===0&&!westRetired){
      // Keep the exact known original until the next WEST scene matches this
      // genuine Dawn snapshot. A Dawn frame by itself cannot release input.
      if(epoch&&frame?.viewEpoch===epoch&&frame.seq>sceneSeq&&frame.ack===null&&
          frame.current?.stage==='original-bookmark-recorded'){
        sceneSeq=frame.seq;latest=frame.current;
      }
      return;
    }
    if(westMode&&westPlace?.visit===0&&!westRetired&&!westHeld&&waiting===null&&
        (westWaiting?.op==='cross'||westLateCross!==null)){
      // A fresh CROSS denial may bring an exact old pure Dawn scene first.
      // Refresh only that same old snapshot; no input is released until the
      // matching negative WEST ACK carries the same body/tick.
      if(epoch&&frame?.viewEpoch===epoch&&frame.seq>sceneSeq&&frame.ack===null&&
          frame.current?.stage==='original-bookmark-recorded'){
        sceneSeq=frame.seq;latest=frame.current;
      }
      return;
    }
    if(westMode&&(westPlace?.visit!==0||westRetired||westHeld!==null||westWaiting!==null))return;
    if(!epoch||!frame||frame.viewEpoch!==epoch||frame.seq<=sceneSeq)return;
    sceneSeq=frame.seq;
    const matched=waiting!==null&&frame.ack?.seq===waiting.seq?waiting:null;
    if(matched)clearPending();
    latest=frame.current;
    if(latest===null){
      cancelHold();
      // A damaged scene cannot resolve an outstanding operation, even
      // when its envelope carries the expected sequence number.
      if(matched||waiting){stop('未确认刚才的操作，请重新进入核对。',true);return;}
      info.textContent='原晨曦状态暂未核实。';
    }else if(matched){
      const outcome=frame.ack!.outcome;
      info.textContent=matched.op==='move'&&outcome==='applied'?'':outcomes[outcome];
    }else if(!waiting&&exitPending===null)info.textContent='';
    // Do not retain or attach a route after an explicitly unconfirmed
    // current command, even if that reply includes a scene snapshot.
    const uncertain=matched!==null&&(frame.ack?.outcome==='unavailable'||frame.ack?.outcome==='not-ready');
    if(westMode){
      westAwaitFresh=true;clearWestReference();
      if(waiting===null&&!westWaiting&&!westHeld&&!westRetired){
        clearWestTimer();
        westTimer=w.setTimeout(()=>stop('没有收到原门对应的新实际画面，请重新进入核对。',true),5000);
      }
    }
    else refreshReference(uncertain?null:latest);
    draw();
  }
  function ended(event:Event){
    if(!event.isTrusted||event.currentTarget!==socket)return;
    if(event.type==='error'&&socket.readyState===w.WebSocket.OPEN&&westMode&&!westRetired&&d2Prior!==null){
      holdD2('旧连接暂有异常，原邮路仍待核，只核对同一原号。');return;
    }
    if(event.type==='error'&&socket.readyState===w.WebSocket.OPEN&&westMode&&!westRetired&&observationPrior!==null){
      observationTimedOut=true;clearWestReference();reportWest('observation-held');
      info.textContent='旧连接暂有异常，原观察仍待核，只核对原号。';draw();return;
    }
    if(event.type==='error'&&socket.readyState===w.WebSocket.OPEN&&westMode&&!westRetired&&westKnownNoCross!==null){
      waitKnownWestScene('原门已知未通过，旧连接暂有异常；只核对原号和本访次画面。');return;
    }
    if(event.type==='error'&&socket.readyState===w.WebSocket.OPEN&&westMode&&!westRetired&&
        (westHeld!==null||westLateCross!==null||(westWaiting!==null&&westWaiting.op!=='move'))){
      if(westWaiting?.op==='cross')westTimedOut=true;
      clearWestReference();info.textContent='旧连接暂有异常，仍保留这次原门待核，不重走。';draw();return;
    }
    stop(d2Prior!==null?'连接已实际断开，原邮路记录待核，不重做。':
      observationPrior!==null?'连接已实际断开，原观察记录待核，不重做。':'连接已断开，原任务保留。');
  }
  socket.addEventListener('message',receive,listener);
  socket.addEventListener('close',ended,listener);
  socket.addEventListener('error',ended,listener);
  w.addEventListener('blur',()=>{cancelHold();hideReference();},listener);
  w.addEventListener('pagehide',()=>stop('本页已离开。'),listener);
  d.addEventListener('visibilitychange',()=>{if(d.hidden){cancelHold();hideReference();}},listener);
  draw();host.append(section);mountings.add(host);
  return Object.freeze({
    invalidate(){stop('当前角色或席位已换。');},
    dispose(){stop('本页已离开。');card.dispose();section.remove();mountings.delete(host);},
  });
}
