/** Explicitly selected original ordinary #711 owner document only. Never
 * imported from the default game or its legacy transport. */
import {
  ORIGINAL_OWN_711_MAINHAND,
  isOriginalOwn711MainhandEnvelope, isOriginalOwn711MainhandResult, isOriginalOwn711BasicResult,
  isOriginalOwn711MainhandAct,isOriginalOwn711MainhandCheck,isOriginalOwn711BasicAttack,isOriginalOwn711BasicAttackCheck,
  originalOwn711Ref, originalOwn711Index,
  type OriginalOwn711MainhandView, type OriginalOwn711MainhandEnvelope, type OriginalOwn711MainhandResult,
  type OriginalOwn711MainhandOp, type OriginalOwn711BasicResult,
} from '../../shared/types/v1_original_own_711_mainhand.ts';
import {
  isOriginalOwn711AcquireAct,isOriginalOwn711AcquireCheck,isOriginalOwn711AcquireBag,
  isOriginalOwn711AcquireOp,isOriginalOwn711AcquireView,isOriginalOwn711AcquireResult,
  type OriginalOwn711AcquireBag,type OriginalOwn711AcquireOffer,type OriginalOwn711AcquireOp,
  type OriginalOwn711AcquireResult,type OriginalOwn711AcquireView,
} from '../../shared/types/v1_original_own_711_acquisition.ts';
import { decodePacket, applyPacket, PacketOp, PROTOCOL_VERSION } from '../../shared/net/delta.ts';
import { EntityKind, FIELD_TABLE, type RoomState, type PlayerState, type WildlifeState } from '../../shared/types/wire.ts';
import { isTerrainFrame } from '../../shared/net/terrain.ts';
import { BASE_MOVE_SPEED, TICK_MS } from '../../shared/types/physics.ts';
import { MOB_BY_ID } from '../../shared/constants/mobs.ts';
import { emptyRoomState } from './net/state_store.ts';
import { itemById, parseOwnInventory, type OwnInventorySnapshot } from './ui/inventory.ts';
import { parseAttackResultFrame, describeAttackFeedback } from './net/attack_feedback.ts';

const pagePath='/play-native', socketPath='/play-native/original', assetPath='/assets/v1-own-711.js';
const record=(v:unknown):v is Record<string,unknown> => v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const natural=originalOwn711Index;
const refShape=originalOwn711Ref;
const ownId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=192&&!/[\x00-\x1f\x7f]/.test(v);
const gearName=(id:0|711)=>id===711?'初心冒险者木剑 #711':'空手';
type Known=Extract<OriginalOwn711MainhandView,{kind:'known'}>;
type GearAttempt=Readonly<{
  kind:'gear'; actorId:string; ref:string; attemptEpoch:string; op:OriginalOwn711MainhandOp;
  revision:number; beforeMainhand:0|711; count:number; tick:number; frame:number;
}>;
type AttackAttempt=Readonly<{
  kind:'attack'; actorId:string; ref:string; attemptEpoch:string; mobId:string;
  revision:number; beforeMainhand:0|711; count:number; tick:number; frame:number;
}>;
type AcquireAttempt=Readonly<{
  kind:'acquire';actorId:string;ref:string;attemptEpoch:string;op:OriginalOwn711AcquireOp;offer:string;
  revision:number;beforeMainhand:0|711;count:number;tick:number;frame:number;beforeBag:OriginalOwn711AcquireBag;
}>;
type SavedAttempt=GearAttempt|AttackAttempt|AcquireAttempt;
type KnownAcquire=Extract<OriginalOwn711AcquireView['view'],{kind:'known'}>;
const savedAttemptLimit=8192;
const acquireLabels:Readonly<Record<OriginalOwn711AcquireOp,string>>=Object.freeze({
  'craft-rope':'原木工台：做一段绳','gather-pine':'采一份原暖松',
  'craft-sword':'原木工台：做一把木剑','drop-sword':'放下本人一把木剑','pickup-sword':'拾回本人放下的木剑',
});
const acquireChanges:Readonly<Record<OriginalOwn711AcquireOp,readonly (readonly [number,number])[]>>=Object.freeze({
  'craft-rope':[[118,-2],[160,1]],'gather-pine':[[101,1]],
  'craft-sword':[[101,-4],[160,-1],[711,1]],'drop-sword':[[711,-1]],'pickup-sword':[[711,1]],
});
const acquireChoiceKey=(o:OriginalOwn711AcquireOffer)=>o.op==='gather-pine'?
  [o.op,o.cellX,o.cellY].join(':'):o.op;
const acquireBagCount=(bag:OriginalOwn711AcquireBag,id:number)=>bag.items.find(row=>row[0]===id)?.[1]??0;
const sameAcquireBag=(a:OriginalOwn711AcquireBag,b:OriginalOwn711AcquireBag)=>
  a.total===b.total&&a.capacity===b.capacity&&a.items.length===b.items.length&&
  a.items.every(([id,count],i)=>b.items[i]?.[0]===id&&b.items[i]?.[1]===count);
function copyAcquireBag(v:OriginalOwn711AcquireBag):OriginalOwn711AcquireBag{
  return Object.freeze({items:Object.freeze(v.items.map(([id,count])=>Object.freeze([id,count] as const))),
    total:v.total,capacity:v.capacity});
}
function nativeInventoryMatches(v:OriginalOwn711AcquireBag,inv:OwnInventorySnapshot){
  return v.total===inv.total&&v.capacity===inv.capacity&&v.items.length===inv.items.length&&
    v.items.every(([id,count],i)=>inv.items[i]?.id===id&&inv.items[i]?.count===count);
}
/** Compare an actual new bag to the already accepted fixed original operation.
 * This is a receipt check only; never paint expected items as observed. */
function acquiredBagMatches(a:AcquireAttempt,actual:OriginalOwn711AcquireBag){
  const expected=new Map(a.beforeBag.items);
  for(const [id,delta] of acquireChanges[a.op]){
    const n=(expected.get(id)??0)+delta;
    if(!Number.isSafeInteger(n)||n<0)return false;
    if(n===0)expected.delete(id);
    else expected.set(id,n);
  }
  return expected.size===actual.items.length&&actual.items.every(([id,count])=>expected.get(id)===count);
}
const exact=(r:Record<string,unknown>,keys:readonly string[])=>Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k));
function isOrdinaryTarget(id:unknown):id is string{
  if(typeof id!=='string'||id.length>128)return false;
  const m=/^(mob_[A-Za-z0-9_]+)#([1-9]\d*)$/.exec(id);
  return m!==null&&m[0]===id&&MOB_BY_ID.has(m[1]!)&&Number.isSafeInteger(Number(m[2]));
}
function readAttempt(raw:unknown):SavedAttempt|null{
  if(!record(raw)||!ownId(raw.actorId)||!refShape(raw.ref)||!refShape(raw.attemptEpoch)||
     !natural(raw.revision)||!natural(raw.count)||!natural(raw.tick)||!natural(raw.frame)||
     (raw.beforeMainhand!==0&&raw.beforeMainhand!==711)||
     (raw.beforeMainhand===711&&raw.count<1))return null;
  const base:Omit<GearAttempt,'kind'|'op'>={actorId:raw.actorId,ref:raw.ref,attemptEpoch:raw.attemptEpoch,
    revision:raw.revision,count:raw.count,tick:raw.tick,frame:raw.frame,beforeMainhand:raw.beforeMainhand};
  const shared=['kind','actorId','ref','attemptEpoch','revision','beforeMainhand','count','tick','frame'];
  if(raw.kind==='gear'&&exact(raw,[...shared,'op'])&&(raw.op==='equip'||raw.op==='unequip')&&
     (raw.op==='equip'?raw.beforeMainhand===0&&raw.count>0:raw.beforeMainhand===711))
    return Object.freeze({...base,kind:'gear' as const,op:raw.op});
  if(raw.kind==='attack'&&exact(raw,[...shared,'mobId'])&&isOrdinaryTarget(raw.mobId))
    return Object.freeze({...base,kind:'attack' as const,mobId:raw.mobId});
  if(raw.kind==='acquire'&&exact(raw,[...shared,'op','offer','beforeBag'])&&
     isOriginalOwn711AcquireOp(raw.op)&&refShape(raw.offer)&&isOriginalOwn711AcquireBag(raw.beforeBag)&&
     acquireBagCount(raw.beforeBag,711)===raw.count)
    return Object.freeze({...base,kind:'acquire' as const,op:raw.op,offer:raw.offer,beforeBag:copyAcquireBag(raw.beforeBag)});
  return null;
}
function sameAttempt(a:SavedAttempt|null,b:SavedAttempt|null):boolean{
  return a!==null&&b!==null&&a.kind===b.kind&&a.actorId===b.actorId&&a.ref===b.ref&&
    a.attemptEpoch===b.attemptEpoch&&a.revision===b.revision&&a.beforeMainhand===b.beforeMainhand&&
    a.count===b.count&&a.tick===b.tick&&a.frame===b.frame&&
    (a.kind==='gear'&&b.kind==='gear'?a.op===b.op:a.kind==='attack'&&b.kind==='attack'?a.mobId===b.mobId:
      a.kind==='acquire'&&b.kind==='acquire'&&a.op===b.op&&a.offer===b.offer&&sameAcquireBag(a.beforeBag,b.beforeBag));
}
function ownBody(state:RoomState,actorId:string):PlayerState|null{
  if(state.roomId!=='play'||state.players.length!==1)return null;
  const p=state.players[0];
  return p?.id===actorId&&[p.x,p.y,p.z,p.hp,p.maxHp].every(finite)&&p.hp>=0&&p.maxHp>0&&p.hp<=p.maxHp&&
    natural(p.stateFlag)&&natural(p.weaponId)?p:null;
}
type MoveDirection=Readonly<{dx:number;dy:number}>;
const directions:readonly (MoveDirection&{label:string})[]=[
  {dx:0,dy:-1,label:'北'},{dx:-1,dy:0,label:'西'},{dx:1,dy:0,label:'东'},{dx:0,dy:1,label:'南'},
];
export type Own711PhoneAddon=Readonly<{
  rootId:string;pagePath:string;socketPath:string;assetPath:string;title:string;edition:string;
  connect(port:HTMLElement,link:()=>Readonly<{actorId:string;epoch:string;ready:boolean;send(payload:unknown):boolean}>|null):Readonly<{
    blocked():boolean;moveScale():number;paint():void;accept(value:unknown):void;retire():void;
    effectiveWeapon?(wood:0|711):0|711|719|null;allowsOwn711Tools?():boolean;
  }>;
}>;
export function startSelectedOriginalOwn711Phone(d:Document,addon?:Own711PhoneAddon){
  const activePage=addon?.pagePath??pagePath,activeSocket=addon?.socketPath??socketPath,activeAsset=addon?.assetPath??assetPath,
    view=d.defaultView,root=d.getElementById(addon?.rootId??'own-711-root');
  let extra:ReturnType<Own711PhoneAddon['connect']>|null=null;
  if(!view)return;
  const w=view;
  if(w.top!==w||w.location.protocol!=='https:'||!(root instanceof w.HTMLElement)||
     root.dataset.page!==activePage||root.dataset.socket!==activeSocket||w.location.pathname!==activePage||
     w.location.search||w.location.hash)return;
  const script=new w.URL(import.meta.url);
  if(script.protocol!=='https:'||script.origin!==w.location.origin||script.pathname!==activeAsset||script.search||script.hash)return;
  const endpoint=new w.URL(activeSocket,w.location.origin);
  endpoint.protocol='wss:';
  const storageKey='original-own-711-attempt:'+activePage;
  let outstanding:SavedAttempt|null=null,storageBlocked=false;
  try{
    const saved=w.sessionStorage.getItem(storageKey);
    if(saved!==null){
      if(saved.length>savedAttemptLimit||(outstanding=readAttempt(JSON.parse(saved)))===null)storageBlocked=true;
    }
  }catch{storageBlocked=true;}
  const node=<K extends keyof HTMLElementTagNameMap>(tag:K,content?:string)=>{
    const n=d.createElement(tag);if(content!==undefined)n.textContent=content;return n;
  };
  const button=(label:string,run:()=>void)=>{
    const b=node('button',label);b.type='button';b.addEventListener('click',e=>{if(e.isTrusted)run();});return b;
  };
  const heading=node('h1',addon?.title??'本人原木剑');const notice=node('p','正在核对本人原生专档。');
  notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const slotText=node('p','原主手：待核'),bagText=node('p','本人原包：待核'),bodyText=node('p','原身体：待核');
  const equip=button('装备 #711',()=>beginGear('equip'));
  const unequip=button('卸下木剑',()=>beginGear('unequip'));
  const check=button('核对原请求（不重做）',checkPending);
  const retry=button('重新进入本人私档',connect);
  const target=node('select');target.setAttribute('aria-label','当前原普通活怪');
  const attack=button('原普通攻击',beginAttack);
  const acquire=node('section');acquire.hidden=true;acquire.setAttribute('aria-label','本人原木剑取得与丢拾');
  const acquireStatus=node('p');acquireStatus.setAttribute('role','status');
  const acquireTarget=node('select');acquireTarget.setAttribute('aria-label','当前原木剑操作');
  const acquireButton=button('进行原操作',beginAcquire);
  acquire.append(node('h2','取得与丢拾'),acquireStatus,acquireTarget,acquireButton);
  const foot=node('section');foot.setAttribute('aria-label','原本人一步移动');
  let heldDirection:MoveDirection|null=null;
  const movementButtons=directions.map(direction=>{
    const b=node('button',direction.label);b.type='button';b.style.touchAction='none';
    const stop=(e:PointerEvent)=>{if(e.isTrusted&&heldDirection===direction)heldDirection=null;};
    b.addEventListener('pointerdown',e=>{
      if(!e.isTrusted||b.disabled||e.button!==0)return;
      e.preventDefault();heldDirection=direction;
      try{b.setPointerCapture(e.pointerId);}catch{/* Real release still stops. */}
      maybeMove();
    });
    b.addEventListener('pointerup',stop);b.addEventListener('pointercancel',stop);
    b.addEventListener('lostpointercapture',stop);b.addEventListener('pointerleave',stop);
    b.addEventListener('click',e=>{
      if(e.isTrusted&&e.detail===0&&!b.disabled){heldDirection=direction;maybeMove();heldDirection=null;}
    });
    foot.append(b);return b;
  });
  w.addEventListener('blur',()=>{heldDirection=null;});
  const controls=node('section'),combat=node('section');
  controls.append(equip,unequip,check,retry);combat.append(target,attack);
  const extraPanel=addon?node('section'):null;
  if(addon){combat.hidden=true;}
  const css=node('style');
  const selector=addon?'#own-growth-root':'#own-711-root';
  css.textContent=selector+'{max-width:44rem;margin:auto;padding:1rem;font:16px system-ui}'+
    selector+' button,'+selector+' select{min-height:44px;font:inherit;margin:.2rem;padding:.5rem .7rem}'+
    selector+' section{margin:.5rem 0}'+selector+' p{margin:.55rem 0}';
  d.head.append(css);
  root.replaceChildren(heading,node('p','背包中有木剑，不代表已装备。只显示原服务器确认的本人主手。'),
    notice,slotText,bagText,bodyText,controls,foot,acquire,...(extraPanel?[extraPanel]:[node('h2','当前原普通活怪'),combat]));
  type Link={socket:WebSocket;actorId:string|null;epoch:string|null;room:RoomState|null;
    inventory:OwnInventorySnapshot|null;gear:OriginalOwn711MainhandEnvelope|null;lastKnown:Known|null;
    acquisition:OriginalOwn711AcquireView|null;lastAcquire:KnownAcquire|null;acquisitionSelected:boolean;
    lastRoomTick:number;handshake:number|undefined;
    ack:number;moveSeq:number;moveTick:number;moveInFlight:number|null;retired:boolean;scopeHeld:boolean};
  let link:Link|null=null,flight:'act'|'check'|'attack'|'attack-check'|'acquire'|'acquire-check'|null=null;
  let timer:number|undefined,terminal:OriginalOwn711MainhandResult|null=null,
    attackTerminal:OriginalOwn711BasicResult|null=null,acquireTerminal:OriginalOwn711AcquireResult|null=null;
  let statusText='正在核对本人原生专档。',targetKey='',acquireKey='';
  const message=(s:string)=>{statusText=s;notice.textContent=s;};
  const currentLink=(s:Link)=>link===s&&!s.retired&&s.socket.readyState===w.WebSocket.OPEN;
  function known(s:Link|null):Known|null{
    const v=s?.gear?.view;
    if(!s||!currentLink(s)||s.scopeHeld||s.actorId===null||s.epoch===null||s.room===null||s.inventory===null||
       v?.kind!=='known'||s.gear?.epoch!==s.epoch||v.tick!==s.room.meta.tick)return null;
    const p=ownBody(s.room,s.actorId);
    const actual=s.inventory.items.find(row=>row.id===711)?.count??0;
    const effective=extra?.effectiveWeapon?extra.effectiveWeapon(v.mainhand):v.mainhand;
    return p!==null&&effective!==null&&p.weaponId===effective&&actual===v.count?v:null;
  }
  function knownAcquire(s:Link|null):KnownAcquire|null{
    const g=known(s),v=s?.acquisition?.view;
    if(!s||!s.acquisitionSelected||!g||s.inventory===null||s.acquisition?.epoch!==s.epoch||v?.kind!=='known'||
       v.tick!==g.tick||v.frame!==g.frame||v.revision!==g.revision||
       acquireBagCount(v.bag,711)!==g.count||!nativeInventoryMatches(v.bag,s.inventory))return null;
    return v;
  }
  function actionReady(){
    const s=link,v=known(s);
    return s&&v&&s.actorId!==null&&s.epoch!==null&&!outstanding&&!storageBlocked&&flight===null&&!extra?.blocked()&&
      s.moveInFlight===null?{s,v}:null;
  }
  // The real carrier bounds new request references for this one physical
  // connection. This is not a gear/body read or a movement/CHECK permission.
  function newActReady(){
    const ready=actionReady();
    return ready&&ready.s.gear?.accepting===true&&extra?.allowsOwn711Tools?.()!==false?ready:null;
  }
  function validTargets(s:Link|null):WildlifeState[]{
    if(!s?.room||!s.actorId)return [];
    const p=ownBody(s.room,s.actorId);
    if(!p)return [];
    return s.room.wildlife.filter(m=>isOrdinaryTarget(m.id)&&m.id.startsWith(m.mobId+'#')&&
      MOB_BY_ID.has(m.mobId)&&m.tameOwnerId===''&&[m.x,m.y,m.z,m.hp,m.maxHp].every(finite)&&
      m.hp>0&&m.maxHp>0&&m.hp<=m.maxHp&&Math.hypot(m.x-p.x,m.y-p.y)<=8&&
      s.room!.wildlife.filter(r=>r.id===m.id).length===1)
      .sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y));
  }
  function paint(){
    extra?.paint();
    const s=link,v=known(s),ready=newActReady(),p=s?.room&&s.actorId?ownBody(s.room,s.actorId):null;
    const bag=s?.inventory;
    bagText.textContent=bag?(v?'本人当前原包：':'最近真实原包（当前待核）：')+
      bag.total+'/'+bag.capacity+' 件 · '+(bag.items.length===0?'空包':bag.items.map(row=>
        (itemById(row.id)?.name??row.label??'物品 #'+row.id)+' ×'+row.count).join('；'))+
      '。木剑持有 '+(bag.items.find(row=>row.id===711)?.count??0)+' 把，不代表装备。':'本人原包：待核';
    slotText.textContent=outstanding?.kind==='gear'?'原主手：原穿卸待核，不能据点击确认穿戴。':
      v?(extra?.effectiveWeapon?.(v.mainhand)===719?'木剑原槽（传奇锤实装中）：':'原主手：')+gearName(v.mainhand)+' · 原修订 '+v.revision+' · 原帧 '+v.frame+
        (outstanding?.kind==='attack'?' · 原攻击待核':!outstanding&&s?.gear?.accepting===false?
          ' · 本连接当前不接收新穿卸或攻击':''):'原主手：等待当前原生包、身体和槽的实读。';
    bodyText.textContent=p?'原身体实收帧 '+s?.room?.meta.tick+' · 位置 '+p.x.toFixed(2)+'，'+p.y.toFixed(2)+
      ' · 生命 '+p.hp+'/'+p.maxHp:'原身体：待核';
    equip.disabled=ready===null||!ready.v.canEquip;
    unequip.disabled=ready===null||!ready.v.canUnequip;
    retry.hidden=link!==null;check.disabled=!s||!currentLink(s)||!s.epoch||!s.actorId||flight!==null||
      outstanding===null||outstanding.actorId!==s.actorId||storageBlocked||s.scopeHeld||
      outstanding.kind==='attack'&&outstanding.attemptEpoch!==s.epoch||
      outstanding.kind==='acquire'&&(!s.acquisitionSelected||outstanding.attemptEpoch!==s.epoch);
    const stableMoving=s!==null&&currentLink(s)&&s.actorId!==null&&s.epoch!==null&&
      !s.scopeHeld&&s.gear?.view.kind==='known'&&!outstanding&&!storageBlocked&&flight===null&&p!==null&&p.hp>0;
    for(const b of movementButtons)b.disabled=!stableMoving||(v===null&&heldDirection===null);
    if(!stableMoving)heldDirection=null;
    const mobs=validTargets(s),key=mobs.map(x=>x.id).join('|'),previous=target.value;
    if(key!==targetKey){
      targetKey=key;
      const opts=mobs.map(m=>{
        const o=node('option',(MOB_BY_ID.get(m.mobId)?.name??m.mobId)+' · '+m.id);o.value=m.id;return o;
      });
      target.replaceChildren(...opts);
      if(mobs.some(m=>m.id===previous))target.value=previous;
    }
    target.disabled=ready===null||mobs.length===0;
    attack.disabled=ready===null||p===null||p.hp<=0||!mobs.some(m=>m.id===target.value);
    const av=knownAcquire(s),offers=av?.offers??[],planned=acquireTarget.value;
    const keys=offers.map(acquireChoiceKey),nextAcquireKey=keys.join('|');
    acquire.hidden=s?.acquisitionSelected!==true&&outstanding?.kind!=='acquire';
    if(nextAcquireKey!==acquireKey||acquireTarget.options.length===0){
      acquireKey=nextAcquireKey;
      const choose=node('option','选择当前原操作');choose.value='';
      acquireTarget.replaceChildren(choose,...offers.map(o=>{
        const text=acquireLabels[o.op]+(o.op==='gather-pine'?'（'+o.cellX+'，'+o.cellY+'）':'');
        const opt=node('option',text);opt.value=acquireChoiceKey(o);return opt;
      }));
      acquireTarget.value=keys.includes(planned)?planned:'';
    }
    const chosen=offers.find(o=>acquireChoiceKey(o)===acquireTarget.value);
    acquireStatus.textContent=outstanding?.kind==='acquire'?'原取得或丢拾请求待核，不会自动重做。':
      av===null?'等原服务器确认本人位置、完整背包和操作。':
      !av.accepting?'本连接当前不接收新的取得或丢拾请求。':
      chosen?.op==='drop-sword'&&v?.mainhand===711&&v.count===1?
        '这是主手引用的最后一把；确实放下后原主手会清空。':
      offers.length===0?'当前没有已核的附近原操作。可继续移动。':
      '只可使用原服务器已经确认的本人操作。';
    acquireTarget.disabled=ready===null||p===null||p.hp<=0||av?.accepting!==true||offers.length===0;
    acquireButton.disabled=acquireTarget.disabled||chosen===undefined;
    notice.textContent=storageBlocked?'本机原请求记录异常，暂不执行新操作。':
      outstanding&&s?.actorId&&s.actorId!==outstanding.actorId?'本机原请求不属于本次已核本人，停止操作。':
      outstanding?.kind==='attack'&&s?.epoch&&s.epoch!==outstanding.attemptEpoch?'旧原攻击不能跨物理连接确认，不补打、不冒用新帧。':
      outstanding?.kind==='acquire'&&s?.epoch&&(!s.acquisitionSelected||s.epoch!==outstanding.attemptEpoch)?
        '旧取得或丢拾请求不能在不同选版或物理连接确认，保留待核，不重做。':statusText;
  }
  target.addEventListener('change',e=>{if(e.isTrusted)paint();});
  acquireTarget.addEventListener('change',e=>{if(e.isTrusted)paint();});
  function freshRef():string|null{
    try{return Array.from(w.crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');}
    catch{return null;}
  }
  function clearTimer(){if(timer!==undefined){w.clearTimeout(timer);timer=undefined;}}
  function armWait(){
    clearTimer();
    timer=w.setTimeout(()=>{timer=undefined;flight=null;message('这次原请求没有确认，只核对同一原号，不自动重做。');paint();},6000);
  }
  function save(a:SavedAttempt):boolean{
    if(storageBlocked||outstanding!==null)return false;
    try{
      if(w.sessionStorage.getItem(storageKey)!==null)return false;
      const encoded=JSON.stringify(a);
      if(encoded.length>savedAttemptLimit)return false;
      w.sessionStorage.setItem(storageKey,encoded);
      const raw=w.sessionStorage.getItem(storageKey);
      if(raw===null||!sameAttempt(a,readAttempt(JSON.parse(raw))))return false;
      outstanding=a;return true;
    }catch{storageBlocked=true;return false;}
  }
  function finish(a:SavedAttempt):boolean{
    if(!sameAttempt(outstanding,a))return false;
    try{
      const raw=w.sessionStorage.getItem(storageKey);
      if(raw===null||!sameAttempt(a,readAttempt(JSON.parse(raw)))){storageBlocked=true;return false;}
      w.sessionStorage.removeItem(storageKey);
      if(w.sessionStorage.getItem(storageKey)!==null){storageBlocked=true;return false;}
      outstanding=null;terminal=null;attackTerminal=null;acquireTerminal=null;flight=null;clearTimer();return true;
    }catch{storageBlocked=true;return false;}
  }
  function send(s:Link,payload:unknown):boolean{
    if(!currentLink(s)||s.scopeHeld||s.epoch===null)return false;
    try{s.socket.send(JSON.stringify(payload));return true;}catch{return false;}
  }
  function beginGear(op:OriginalOwn711MainhandOp){
    const ready=newActReady(),ref=freshRef();
    if(!ready||!ref)return;
    const {s,v}=ready;
    if(!s.actorId||!s.epoch||(op==='equip'?!v.canEquip:!v.canUnequip))return;
    const a:GearAttempt=Object.freeze({kind:'gear',actorId:s.actorId,ref,attemptEpoch:s.epoch,
      op,revision:v.revision,beforeMainhand:v.mainhand,count:v.count,tick:v.tick,frame:v.frame});
    if(!save(a)){storageBlocked=true;paint();return;}
    heldDirection=null;flight='act';terminal=null;
    const payload={t:'own711MainhandAct',edition:ORIGINAL_OWN_711_MAINHAND,epoch:a.attemptEpoch,
      ref:a.ref,op:a.op,revision:a.revision};
    const queued=isOriginalOwn711MainhandAct(payload)&&send(s,payload);
    if(queued){message('正在确认原主手操作，不把点击当穿戴。');armWait();}
    else{flight=null;message('原请求是否送达待核，只查这一次原号。');}
    paint();
  }
  function maybeMove(){
    const ready=actionReady(),direction=heldDirection;
    if(!ready||!direction)return;
    const {s}=ready,p=s.room&&s.actorId?ownBody(s.room,s.actorId):null;
    if(!p||p.hp<=0||!s.room||s.socket.bufferedAmount!==0||s.moveTick===s.room.meta.tick)return;
    const seq=s.moveSeq+1;
    if(!Number.isSafeInteger(seq)||seq>4294967294)return;
    const step=BASE_MOVE_SPEED*TICK_MS/1000*(extra?.moveScale()??1);
    s.moveSeq=seq;s.moveTick=s.room.meta.tick;s.moveInFlight=seq;
    if(!send(s,{t:'move',tick:s.room.meta.tick,x:p.x+direction.dx*step,y:p.y+direction.dy*step,z:p.z,seq})){
      heldDirection=null;message('原移动是否送达待核，等待真实状态回执。');
    }
    paint();
  }

  function beginAttack(){
    if(addon)return;
    const ready=newActReady(),ref=freshRef();
    if(!ready||!ref)return;
    const {s,v}=ready,m=validTargets(s).find(mob=>mob.id===target.value);
    const p=s.room&&s.actorId?ownBody(s.room,s.actorId):null;
    if(!m||!p||p.hp<=0||!s.actorId||!s.epoch)return;
    const a:AttackAttempt=Object.freeze({kind:'attack',actorId:s.actorId,ref,attemptEpoch:s.epoch,mobId:m.id,
      revision:v.revision,beforeMainhand:v.mainhand,count:v.count,tick:v.tick,frame:v.frame});
    if(!save(a)){storageBlocked=true;paint();return;}
    heldDirection=null;flight='attack';attackTerminal=null;
    const payload={t:'own711BasicAttack',edition:ORIGINAL_OWN_711_MAINHAND,epoch:a.attemptEpoch,
      ref:a.ref,revision:a.revision,mobId:a.mobId};
    const queued=isOriginalOwn711BasicAttack(payload)&&send(s,payload);
    if(queued){message('原普通攻击已发出，等本次真实回执。');armWait();}
    else{flight=null;message('这次攻击结果未确认，不会自动补打。');}
    paint();
  }
  function beginAcquire(){
    const ready=newActReady();
    if(!ready)return;
    const {s,v}=ready,av=knownAcquire(s);
    const p=s.room&&s.actorId?ownBody(s.room,s.actorId):null;
    if(!s.actorId||!s.epoch||!p||p.hp<=0||av?.accepting!==true)return;
    const chosen=av.offers.find(o=>acquireChoiceKey(o)===acquireTarget.value),ref=freshRef();
    if(!chosen||!ref)return;
    const a:AcquireAttempt=Object.freeze({kind:'acquire',actorId:s.actorId,ref,attemptEpoch:s.epoch,
      op:chosen.op,offer:chosen.offer,revision:v.revision,beforeMainhand:v.mainhand,count:v.count,
      tick:v.tick,frame:v.frame,beforeBag:copyAcquireBag(av.bag)});
    const payload={t:'own711AcquireAct',edition:ORIGINAL_OWN_711_MAINHAND,epoch:a.attemptEpoch,
      ref:a.ref,revision:a.revision,op:a.op,offer:a.offer};
    if(!isOriginalOwn711AcquireAct(payload))return;
    if(!save(a)){storageBlocked=true;paint();return;}
    heldDirection=null;flight='acquire';acquireTerminal=null;
    if(send(s,payload)){message('原操作已发出，等待原生收条和实读。');armWait();}
    else{flight=null;message('这次原操作送达待核，不重新执行。');}
    paint();
  }
  function checkPending(){
    const s=link,a=outstanding;
    if(!s||!currentLink(s)||s.scopeHeld||!s.epoch||!s.actorId||!a||a.actorId!==s.actorId||flight!==null||storageBlocked)return;
    heldDirection=null;
    if(a.kind==='acquire'){
      if(!s.acquisitionSelected||s.epoch!==a.attemptEpoch)return;
      const payload={t:'own711AcquireCheck',edition:ORIGINAL_OWN_711_MAINHAND,epoch:s.epoch,
        ref:a.ref,attemptEpoch:a.attemptEpoch,revision:a.revision,op:a.op,offer:a.offer};
      flight='acquire-check';
      if(isOriginalOwn711AcquireCheck(payload)&&send(s,payload)){
        message('正在只读核对原操作，不重做。');armWait();
      }else{flight=null;message('原操作核对是否送达待核，原号仍保留。');}
    }else if(a.kind==='attack'){
      // That exact old report exists, if at all, in the same physical
      // acceptance. A new epoch never acquires the right to replay it.
      if(s.epoch!==a.attemptEpoch)return;
      const payload={t:'own711BasicAttackCheck',edition:ORIGINAL_OWN_711_MAINHAND,epoch:s.epoch,
        ref:a.ref,attemptEpoch:a.attemptEpoch,revision:a.revision,mobId:a.mobId};
      flight='attack-check';
      if(isOriginalOwn711BasicAttackCheck(payload)&&send(s,payload)){
        message('正在只读核对原攻击，不再攻击。');armWait();
      }else{flight=null;message('原攻击核对是否送达待核，原号仍保留。');}
    }else{
      const payload={t:'own711MainhandCheck',edition:ORIGINAL_OWN_711_MAINHAND,epoch:s.epoch,
        ref:a.ref,attemptEpoch:a.attemptEpoch,op:a.op,revision:a.revision};
      flight='check';
      if(isOriginalOwn711MainhandCheck(payload)&&send(s,payload)){
        message('正在核对原收条，不执行穿卸。');armWait();
      }else{flight=null;message('原收条核对是否送达待核，同一原号仍保留。');}
    }
    paint();
  }
  function sameGearReceipt(a:GearAttempt,r:OriginalOwn711MainhandResult){
    const receipt=r.receipt;
    return receipt!==null&&receipt.ref===a.ref&&receipt.epoch===a.attemptEpoch&&receipt.op===a.op&&
      receipt.beforeRevision===a.revision&&receipt.beforeMainhand===a.beforeMainhand&&receipt.count===a.count&&
      receipt.afterMainhand===(a.op==='equip'?711:0);
  }
  function acceptGear(s:Link,r:OriginalOwn711MainhandResult){
    const a=outstanding;
    if(a?.kind!=='gear'||s.actorId!==a.actorId||r.epoch!==s.epoch||r.ref!==a.ref||
       r.attemptEpoch!==a.attemptEpoch||r.op!==a.op||r.revision!==a.revision)return;
    flight=null;clearTimer();terminal=null;
    if(r.status==='held'){message('原操作结果待核，只保留同一原号。');return;}
    if(r.view.kind!=='known'||r.view.revision<a.revision||
       r.status==='not-run'&&r.epoch!==a.attemptEpoch||
       r.status==='not-run'&&r.view.revision===a.revision&&
         (r.view.mainhand!==a.beforeMainhand||r.view.count!==a.count)||
       r.status!=='not-run'&&!sameGearReceipt(a,r)){
      message('原收条与这次请求不一致，继续只核对原号。');return;
    }
    terminal=r;
    message('已收到原收条，等待当前原包、槽和身体实读；不凭回执猜现穿戴。');
    maybeFinish(s);
  }
  function acceptAttack(s:Link,r:OriginalOwn711BasicResult){
    const a=outstanding;
    if(a?.kind!=='attack'||s.actorId!==a.actorId||s.epoch!==a.attemptEpoch||r.epoch!==s.epoch||
       r.ref!==a.ref||r.attemptEpoch!==a.attemptEpoch||r.revision!==a.revision||r.mobId!==a.mobId)return;
    flight=null;clearTimer();attackTerminal=null;
    if(r.status==='held'||r.report?.rejected==='INTERNAL'){
      message('这次原攻击结果待核，不补放也不推测扣血。');return;
    }
    if(r.status==='report'&&(!r.report||r.report.playerId!==a.actorId||r.report.mobId!==a.mobId||
       r.report.tick<a.tick)){message('原攻击回执来源不一致，继续保留原请求。');return;}
    attackTerminal=r;
    message('已收到本次原攻击回执，等待下一实际原帧。');
    maybeFinish(s);
  }
  function acceptAcquire(s:Link,r:OriginalOwn711AcquireResult){
    const a=outstanding;
    if(!s.acquisitionSelected||a?.kind!=='acquire'||s.actorId!==a.actorId||s.epoch!==a.attemptEpoch||r.epoch!==s.epoch||
       r.attemptEpoch!==a.attemptEpoch||r.ref!==a.ref||r.revision!==a.revision||r.op!==a.op||r.offer!==a.offer)return;
    flight=null;clearTimer();acquireTerminal=null;
    if(r.status==='held'){message('这次原操作结果待核，只保留已有原号。');return;}
    if(r.status==='committed'&&(r.receipt.frame<a.frame||r.receipt.tick<a.tick||
       r.receipt.beforeCount!==a.count||r.receipt.beforeTotal!==a.beforeBag.total||
       r.receipt.beforeMainhand!==a.beforeMainhand||r.receipt.beforeRevision!==a.revision)){
      message('原操作收条与请求不一致，继续保留原号。');return;
    }
    acquireTerminal=r;
    message('已收到原操作回报，等待后续真实背包、位置和主手。');
    maybeFinish(s);
  }
  function maybeFinish(s:Link){
    const a=outstanding,v=known(s);
    if(!a||!v||s.actorId!==a.actorId)return;
    if(a.kind==='acquire'){
      const r=acquireTerminal,current=knownAcquire(s);
      if(!r||!current||r.epoch!==s.epoch||s.epoch!==a.attemptEpoch||v.tick<=a.tick||
         v.frame<a.frame)return;
      if(r.status==='not-run'){
        if(v.revision!==a.revision||v.mainhand!==a.beforeMainhand||v.count!==a.count||
           !sameAcquireBag(current.bag,a.beforeBag)||!finish(a))return;
        message('原操作确知未执行；当前原包以实读为准。');
      }else if(r.status==='committed'){
        const paid=r.receipt;
        if(v.tick<paid.tick||v.frame<paid.frame||v.revision!==paid.afterRevision||
           v.mainhand!==paid.afterMainhand||v.count!==paid.afterCount||current.bag.total!==paid.afterTotal||
           !acquiredBagMatches(a,current.bag)||!finish(a))return;
        message(a.op==='craft-rope'?'原绳已制成，原包已实读。':
          a.op==='gather-pine'?'原暖松已采集，原包已实读。':
          a.op==='craft-sword'?'原木剑已制成并实收；没有自动装备。':
          a.op==='drop-sword'?'本人木剑放下已确认；当前主手以实读为准。':
          '本人原木剑已拾回；没有自动更换主手。');
      }
      return;
    }
    if(a.kind==='gear'&&terminal!==null&&terminal.epoch===s.epoch){
      const r=terminal,observed=r.view;
      if(observed.kind!=='known'||v.tick<observed.tick||v.frame<observed.frame||
         v.revision<observed.revision||v.revision===observed.revision&&
          (v.mainhand!==observed.mainhand||v.count!==observed.count)||
         a.attemptEpoch===s.epoch&&v.tick<=a.tick)return;
      if(!finish(a))return;
      message(r.status==='not-run'?'原请求确知未执行；当前主手以实读为准。':
        r.status==='historical'?'原收条已核，未重做；当前主手以实读为准。':'原穿卸已确认，当前主手以实读为准。');
      return;
    }
    if(a.kind==='attack'&&attackTerminal!==null&&s.epoch===a.attemptEpoch&&attackTerminal.epoch===s.epoch){
      const r=attackTerminal;
      if(v.tick<=a.tick||v.revision<a.revision||r.report!==null&&v.tick<r.report.tick)return;
      let line='';
      if(r.status==='not-run')line=r.reason==='RATE'?'原攻击未执行：攻速闸。':'原攻击未执行：原请求未获放行。';
      else if(r.status==='report'&&r.report!==null){
        const actual=parseAttackResultFrame({t:'attackResult',mobId:r.mobId,useSkill:false,report:r.report},a.actorId);
        if(actual===null)return;
        line=describeAttackFeedback(actual)||'本次原攻击已回报，没有确认实际扣血。';
      }else return;
      if(!finish(a))return;
      message(line);
    }
  }
  function acceptRoomPacket(s:Link,data:ArrayBuffer){
    if(s.actorId===null||s.epoch===null||s.scopeHeld)return;
    const bytes=new Uint8Array(data);
    if(isTerrainFrame(bytes))return; // The original stream's terrain is not synthesized as body/gear.
    try{
      const packet=decodePacket(bytes);
      if(packet.bytesConsumed!==bytes.byteLength)throw Error('trailing-room-bytes');
      const rooms=packet.upserts.filter(row=>row.kind===EntityKind.ROOM);
      const own=packet.upserts.filter(row=>row.kind===EntityKind.PLAYER);
      if(rooms.length>1||rooms.some(row=>row.id!=='play')||own.length>1||
         own.some(row=>row.id!==s.actorId)||packet.removed.some(row=>row.kind===EntityKind.PLAYER))throw Error('scope');
      if(packet.tick<=s.lastRoomTick)return; // same physical source, no rollback, including after a gap.
      let next:RoomState;
      if(packet.op===PacketOp.FULL){
        const row=own[0];
        if(packet.removed.length!==0||rooms.length!==1||!row||row.fields.id!==s.actorId||
           !FIELD_TABLE.every(({key})=>Object.hasOwn(row.fields,key)))throw Error('full');
        next=applyPacket(emptyRoomState(),packet);next.roomId=rooms[0]!.id;
      }else{
        if(s.room===null||packet.op!==PacketOp.DELTA)throw Error('delta-before-own-full');
        next=applyPacket(s.room,packet);next.roomId=s.room.roomId;
      }
      if(ownBody(next,s.actorId)===null||next.meta.tick!==packet.tick||packet.ackedSeq<s.ack)
        throw Error('own-pose');
      s.room=next;s.lastRoomTick=packet.tick;s.ack=packet.ackedSeq;
      if(s.moveInFlight!==null&&s.ack>=s.moveInFlight)s.moveInFlight=null;
      maybeFinish(s);
    }catch{
      // A malformed/current-source loss is never a synthetic empty hand.
      s.room=null;s.gear=null;s.acquisition=null;heldDirection=null;
      message('原身体帧待核，等本次连接完整实读。');
    }
    paint();maybeMove();
  }
  function acceptText(s:Link,text:string){
    let raw:unknown;try{raw=JSON.parse(text);}catch{return;}
    if(!record(raw))return;
    if(raw.t==='welcome'){
      // The selected carrier has exactly this trusted native marker. The
      // legacy hello/guest route cannot cause this private surface to arm.
      const selected=raw.own711Mainhand,work=raw.own711Acquire,workMarked=Object.hasOwn(raw,'own711Acquire'),growth=raw.firstHunt;
      if(s.actorId!==null||s.epoch!==null||raw.roomId!=='play'||raw.protocolVersion!==PROTOCOL_VERSION||
         !ownId(raw.playerId)||!record(selected)||!exact(selected,['edition','epoch'])||
         selected.edition!==ORIGINAL_OWN_711_MAINHAND||!refShape(selected.epoch)||
         addon&&(!record(growth)||!exact(growth,['edition','epoch'])||growth.edition!==addon.edition||growth.epoch!==selected.epoch)||
         workMarked&&(!record(work)||!exact(work,['edition','epoch'])||
           work.edition!==ORIGINAL_OWN_711_MAINHAND||work.epoch!==selected.epoch)){
        heldDirection=null;s.scopeHeld=true;s.gear=null;s.room=null;s.inventory=null;s.acquisition=null;
        message('当前正式欢迎未核实为本人原木剑专档。');
        if(s.actorId===null){try{s.socket.close(1000);}catch{/* Native close decides. */}}
        paint();return;
      }
      s.actorId=raw.playerId;s.epoch=selected.epoch;s.acquisitionSelected=workMarked;
      if(s.handshake!==undefined){w.clearTimeout(s.handshake);s.handshake=undefined;}
      message(outstanding?'现连接已核本人身份，原请求只可核对，不自动重做。':'等当前原身体、原包和主手实读。');paint();return;
    }
    if(s.actorId===null||s.epoch===null||s.scopeHeld)return;
    if(extra&&(raw.t==='growth-view'||raw.t==='growth-result')){extra.accept(raw);paint();return;}
    if(raw.t==='inventory'){
      s.inventory=exact(raw,['t','items','capacity'])||exact(raw,['t','items','capacity','names'])?
        parseOwnInventory(raw.items,raw.capacity,raw.names):null;
      if(s.inventory===null)heldDirection=null;
      maybeFinish(s);paint();maybeMove();return;
    }
    if(raw.t==='own711Mainhand'){
      if(!isOriginalOwn711MainhandEnvelope(raw)||raw.epoch!==s.epoch){
        s.gear=null;heldDirection=null;paint();return;
      }
      const old=s.lastKnown,next=raw.view;
      if(old!==null&&next.kind==='known'&&
          (next.frame<old.frame||next.tick<old.tick||next.revision<old.revision||
           next.revision===old.revision&&(next.mainhand!==old.mainhand||next.count!==old.count))){
        s.gear=null;heldDirection=null;paint();return;
      }
      // Retain the accepted cap bit with the very same authenticated view.
      // Unknown/stale views above never leave a reusable positive bit.
      s.gear=raw;
      if(next.kind==='known')s.lastKnown=next;
      else heldDirection=null;
      if(!outstanding&&known(s)!==null&&statusText==='等当前原身体、原包和主手实读。')
        message('本人原槽已实读。');
      maybeFinish(s);paint();maybeMove();return;
    }
    if(raw.t==='own711AcquireView'){
      // Only the exact separate acquisition WELCOME opt-in can establish
      // this link's work view. Core never gains it from a stray frame.
      if(!s.acquisitionSelected)return;
      if(!isOriginalOwn711AcquireView(raw)||raw.epoch!==s.epoch){s.acquisition=null;paint();return;}
      const old=s.lastAcquire,next=raw.view;
      if(old&&next.kind==='known'&&(next.frame<old.frame||next.tick<old.tick||next.revision<old.revision)){
        s.acquisition=null;paint();return;
      }
      s.acquisition=raw;
      if(next.kind==='known')s.lastAcquire=next;
      maybeFinish(s);paint();return;
    }
    if(isOriginalOwn711AcquireResult(raw)){acceptAcquire(s,raw);paint();return;}
    if(isOriginalOwn711MainhandResult(raw)){acceptGear(s,raw);paint();return;}
    if(isOriginalOwn711BasicResult(raw)){acceptAttack(s,raw);paint();return;}
    if(raw.t==='reject'&&raw.kind==='MOVE'&&raw.seq===s.moveInFlight){
      message('这一步原移动未通过，等当前权威位置。');heldDirection=null;paint();
    }
  }
  function connect(){
    if(link!==null)return;
    let socket:WebSocket;
    try{socket=new w.WebSocket(endpoint.href);}catch{message('未能建立本人原生连接。');paint();return;}
    socket.binaryType='arraybuffer';
    const s:Link={socket,actorId:null,epoch:null,room:null,inventory:null,gear:null,lastKnown:null,
      acquisition:null,lastAcquire:null,acquisitionSelected:false,lastRoomTick:-1,handshake:undefined,
      ack:-1,moveSeq:0,moveTick:-1,moveInFlight:null,retired:false,scopeHeld:false};
    link=s;flight=null;terminal=null;attackTerminal=null;acquireTerminal=null;heldDirection=null;
    message('正在核对本人真实原生连接。');paint();
    socket.addEventListener('open',e=>{
      if(!e.isTrusted||e.currentTarget!==socket||!currentLink(s))return;
      try{socket.send(JSON.stringify({t:'hello'}));}catch{message('原欢迎请求未确认。');paint();}
      s.handshake=w.setTimeout(()=>{
        if(link===s&&s.actorId===null&&socket.readyState===w.WebSocket.OPEN){
          try{socket.close(1000);}catch{/* No new C until actual close. */}
        }
      },8000);
    },{once:true});
    socket.addEventListener('message',e=>{
      if(!e.isTrusted||e.currentTarget!==socket||!currentLink(s))return;
      if(typeof e.data==='string')acceptText(s,e.data);
      else if(e.data instanceof w.ArrayBuffer)acceptRoomPacket(s,e.data);
    });
    socket.addEventListener('error',e=>{
      if(!e.isTrusted||e.currentTarget!==socket||link!==s)return;
      heldDirection=null;flight=null;clearTimer();s.gear=null;s.acquisition=null;
      message(outstanding?'当前旧连接异常，原请求仍保留，不重做。':'当前原连接异常，等待真实关闭或实读。');paint();
      // Keep a physically OPEN socket for the exact same-ref CHECK.
    });
    socket.addEventListener('close',e=>{
      if(!e.isTrusted||e.currentTarget!==socket||link!==s||socket.readyState!==w.WebSocket.CLOSED)return;
      if(s.handshake!==undefined)w.clearTimeout(s.handshake);
      s.retired=true;link=null;extra?.retire();heldDirection=null;flight=null;terminal=null;attackTerminal=null;acquireTerminal=null;clearTimer();
      message(outstanding?'旧连接已实际关闭；重新进入只能核对原请求，不自动执行。':'原连接已关闭，可手动重新进入。');paint();
    },{once:true});
  }
  if(addon&&extraPanel)extra=addon.connect(extraPanel,()=>{
    const s=link;
    if(!s||!currentLink(s)||s.scopeHeld||s.actorId===null||s.epoch===null)return null;
    return Object.freeze({actorId:s.actorId,epoch:s.epoch,
      ready:known(s)!==null&&!outstanding&&!storageBlocked&&flight===null&&s.moveInFlight===null,
      send(payload:unknown){heldDirection=null;return send(s,payload);}});
  });
  paint();connect();
}
startSelectedOriginalOwn711Phone(document);
