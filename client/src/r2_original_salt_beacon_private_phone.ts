/** Explicitly selected owner-local Salt beacon phone. This is not an ordinary
 * game entry, an NPC client, or a producer of native action/receipt authority. */
import {
  SALT_OWN_PHONE_INPUT,SALT_OWN_WIDTH,SALT_OWN_HEIGHT,
  equalOriginalSaltOwnCommand,originalSaltPhoneRef,readOriginalSaltOwnCommand,readOriginalSaltPhoneOutput,
  type SaltOwnCommand,type SaltOwnDirection,type SaltOwnOffer,type SaltOwnOperation,
  type SaltOwnPhoneInput,type SaltOwnPhoneView,type SaltOwnStage,
} from '../../shared/types/r2_original_salt_beacon_private_play.ts';

const actionNames:Readonly<Record<SaltOwnOperation,string>>={
  'accept-dials':'在 T2 接本人原拨盘单',
  'read-closed-basin':'读 T3 原闭盆',
  'read-dry-high-bank':'读 T4 原高岸牌',
  'prepare-dials':'回 T2 受理本人双塔作业',
  'send-ring-out':'T5 陆塔发圆环',
  'receive-island-ring':'T7 岛塔实收圆环',
  'send-triangle-back':'T7 岛塔回三角',
  'check-headland-reply':'返 T5 实核回令',
  'read-outbound-original':'亲读 T5 原发出簿',
  'read-island-original':'亲读 T7 原岛塔抄联',
  'file-beacon-log':'回 T2 本人归档：旧回窗未准回哨',
};
const phaseText:Readonly<Record<SaltOwnStage,string>>={
  unknown:'当前原单状态待核。',
  arrival:'去 T2 邮站看便签，亲自接原拨盘作业。',
  accepted:'亲读 T3 原闭盆、T4 原干岸牌，顺序不限；两读确认后亲返 T2。',
  prepared:'原双盘已备。到 T5 陆塔实际拨出圆环。',
  outbound:'本人已从陆塔拨出圆环。走原石检道到 T7 岛塔，亲自实收。',
  'seen-island':'本人已在岛塔实收圆环。仍须在 T7 实拨三角回令。',
  reply:'本人已从岛塔拨出三角，陆塔尚待实核。由原石检道返回 T5。',
  closed:'本人现代拨盘四段已实核。再亲读 T5 原发出簿、T7 原岛塔抄联，各自独立，顺序不限；随后返 T2。',
  filed:'本人本地原札记已归档。',
};
const stageRank:Readonly<Record<SaltOwnStage,number>>={
  unknown:0,arrival:1,accepted:2,prepared:3,outbound:4,'seen-island':5,reply:6,closed:7,filed:8,
};
const notice='沙沙的岸务便签：同日发出去的哨，不等于同日能回。先看低滩，再看看高岸还能不能走。';
const dialGuide='海叔的校哨页：陆岬挂圆环，岛塔挂三角。每边读到自己的实拨盘，别拿现代练习顶旧账。';
const landmarks=[[10,35,'T0'],[25,27,'T2'],[32,46,'T3'],[48,22,'T4'],[64,21,'T5'],[73,35,'T6'],[88,38,'T7']] as const;
const terrainColors={R:'#4b545b',D:'#eee1ba',W:'#306b8a'} as const;
type Binding=Readonly<{scope:string;actor:string;epoch:string}>;
type SavedAttempt=Readonly<{scope:string;actor:string;command:SaltOwnCommand;attemptEpoch:string}>;
type Ask=Readonly<
  {kind:'view'}|{kind:'move';direction:SaltOwnDirection}|
  {kind:'act';command:SaltOwnCommand;offer:string}|
  {kind:'check';command:SaltOwnCommand;attemptEpoch:string|null}
>;
type Flight=Readonly<Ask&{seq:number;before:SaltOwnPhoneView}>;
type BoundFull=Readonly<{binding:Binding;view:SaltOwnPhoneView}>;

function readSavedAttempt(value:unknown,b:Binding):SavedAttempt|null{
  if(typeof value!=='object'||value===null||Object.getPrototypeOf(value)!==Object.prototype)return null;
  const a=value as Record<string,unknown>;
  if(Object.keys(a).length!==4||!Object.hasOwn(a,'scope')||a.scope!==b.scope||
     !Object.hasOwn(a,'actor')||a.actor!==b.actor||!Object.hasOwn(a,'command')||
     !Object.hasOwn(a,'attemptEpoch')||!originalSaltPhoneRef(a.attemptEpoch))return null;
  const command=readOriginalSaltOwnCommand(a.command);
  return command?Object.freeze({scope:b.scope,actor:b.actor,command,attemptEpoch:a.attemptEpoch}):null;
}
type OwnBusiness=Pick<SaltOwnPhoneView,'stage'|'shore'|'dials'|'archives'|'filed'>;
type Reading=OwnBusiness['archives']['outbound'];
function sameReading(a:Reading,b:Reading):boolean{
  return a===b||(a!==null&&b!==null&&a.source===b.source&&a.version===b.version&&a.day===b.day&&a.text===b.text);
}
function sameFiling(a:OwnBusiness['filed'],b:OwnBusiness['filed']):boolean{
  return a===b||(a!==null&&b!==null&&a.key===b.key&&a.conclusion===b.conclusion&&a.notice===b.notice);
}
function sameOwnBusiness(a:OwnBusiness,b:OwnBusiness):boolean{
  return a.stage===b.stage&&a.shore.closedBasin===b.shore.closedBasin&&a.shore.dryHighBank===b.shore.dryHighBank&&
    (a.dials===b.dials||(a.dials!==null&&b.dials!==null&&a.dials[0]===b.dials[0]&&a.dials[1]===b.dials[1]))&&
    sameReading(a.archives.outbound,b.archives.outbound)&&sameReading(a.archives.island,b.archives.island)&&sameFiling(a.filed,b.filed);
}
/** Do not turn unknown into a regression or use past facts as display.
 * Known current views on the same C cannot erase a previously verified
 * original read/log. Genuine later snapshots need not equal the old stage. */
function retainsKnown(a:OwnBusiness|null,b:OwnBusiness):boolean{
  return a===null||b.stage==='unknown'||(
    stageRank[b.stage]>=stageRank[a.stage]&&
    (a.shore.closedBasin===null||a.shore.closedBasin===b.shore.closedBasin)&&
    (!a.shore.dryHighBank||b.shore.dryHighBank)&&
    (a.archives.outbound===null||sameReading(a.archives.outbound,b.archives.outbound))&&
    (a.archives.island===null||sameReading(a.archives.island,b.archives.island))&&
    (a.filed===null||sameFiling(a.filed,b.filed))
  );
}
/** A live positive ACT may project exactly the one original business delta
 * over its retained before-full, never erase or supply any other fact.
 * Current native body/frame/offers are independently paired, not business
 * receipt fields. A historical CHECK uses its own original result instead. */
function freshOwnResult(a:SaltOwnPhoneView,b:SaltOwnPhoneView,op:SaltOwnOperation):boolean{
  switch(op){
    case 'accept-dials':
      return a.stage==='arrival'&&sameOwnBusiness({...a,stage:'accepted'},b);
    case 'read-closed-basin':
      return a.stage==='accepted'&&a.shore.closedBasin===null&&
        sameOwnBusiness({...a,shore:{...a.shore,closedBasin:480}},b);
    case 'read-dry-high-bank':
      return a.stage==='accepted'&&!a.shore.dryHighBank&&
        sameOwnBusiness({...a,shore:{...a.shore,dryHighBank:true}},b);
    case 'prepare-dials':
      return a.stage==='accepted'&&a.shore.closedBasin===480&&a.shore.dryHighBank&&
        sameOwnBusiness({...a,stage:'prepared'},b);
    case 'send-ring-out':
      return a.stage==='prepared'&&sameOwnBusiness({...a,stage:'outbound',dials:[1,0]},b);
    case 'receive-island-ring':
      return a.stage==='outbound'&&sameOwnBusiness({...a,stage:'seen-island',dials:[1,1]},b);
    case 'send-triangle-back':
      return a.stage==='seen-island'&&sameOwnBusiness({...a,stage:'reply',dials:[1,2]},b);
    case 'check-headland-reply':
      return a.stage==='reply'&&sameOwnBusiness({...a,stage:'closed',dials:[3,2]},b);
    case 'read-outbound-original':
      return a.stage==='closed'&&a.archives.outbound===null&&b.archives.outbound!==null&&
        sameOwnBusiness({...a,archives:{...a.archives,outbound:b.archives.outbound}},b);
    case 'read-island-original':
      return a.stage==='closed'&&a.archives.island===null&&b.archives.island!==null&&
        sameOwnBusiness({...a,archives:{...a.archives,island:b.archives.island}},b);
    case 'file-beacon-log':
      return a.stage==='closed'&&a.archives.outbound!==null&&a.archives.island!==null&&a.filed===null&&
        b.filed?.conclusion==='reply-window-denied'&&sameOwnBusiness({...a,stage:'filed',filed:b.filed},b);
  }
}

function mount(root:HTMLElement){
  const selected=location.pathname,wsPath=root.dataset.socket;
  if(location.protocol!=='https:'||location.search!==''||
     !/^\/r2\/salt-beacon\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(selected)||
     wsPath!==selected+'/socket'){
    root.textContent='未选中本人潮盐私档，未连接。';return;
  }
  const wsUrl='wss://'+location.host+wsPath;
  const cache=(scope:string)=>'r2-own-salt-beacon-pending@1:'+selected+':'+scope;
  let socket:WebSocket|null=null,binding:Binding|null=null,full:BoundFull|null=null;
  let verified:OwnBusiness|null=null,flight:Flight|null=null,seq=0,closing:string|null=null,deadline:number|null=null;
  let saved:SavedAttempt|null=null,storageBlocked=false;
  let motion:Readonly<{direction:SaltOwnDirection;pointer:number}>|null=null;
  // Browser UX only: the selected server still enforces its own actual
  // monotone native-frame cadence. Do not queue a denied/unknown direction.
  const motionPeriod=120,pairedMotionQuiet=45;
  let nextMotionAt=0;
  let banner='正在核对本人潮盐私档。';

  function node<K extends keyof HTMLElementTagNameMap>(tag:K,content?:string){
    const e=document.createElement(tag);
    if(content!==undefined)e.textContent=content;
    return e;
  }
  function button(label:string,run:()=>void){
    const e=node('button',label);
    e.type='button';
    e.addEventListener('click',event=>{if(event.isTrusted&&!document.hidden)run();});
    return e;
  }
  const heading=node('h1','等不到回哨');
  const subtitle=node('p','潮盐海隘 · 本人本地双塔作业');
  const status=node('p');status.setAttribute('role','status');
  const route=node('p','T2 邮站 · T3 闭盆 · T4 高岸 · T5 陆塔 · T6 原石检道 · T7 岛塔。');
  const map=node('canvas');
  map.width=SALT_OWN_WIDTH*7;map.height=SALT_OWN_HEIGHT*7;
  map.setAttribute('role','img');
  map.setAttribute('aria-label','最近一次核实的原潮盐地形及本人脚点。标记不授予通行。');
  const mapNote=node('p'),stage=node('p'),guide=node('p');
  const controls=node('section');controls.setAttribute('aria-label','沿原地形移动');
  const prepare=node('section'),modern=node('section'),archives=node('section'),actions=node('section');
  prepare.setAttribute('aria-label','本人原岸读');
  modern.setAttribute('aria-label','本次原机械操作');
  archives.setAttribute('aria-label','本人原两份旧联和本地札记');
  actions.setAttribute('aria-label','当前可提交的本人操作');
  const refresh=button('重读当前原现场',()=>send({kind:'view'}));
  const reconnect=button('重新连接本人私档',connect);
  const style=node('style');
  style.textContent='#own-salt-beacon-root{max-width:46rem;margin:auto;padding:.8rem;color:#20282f;font:16px/1.55 system-ui,sans-serif}'+
    '#own-salt-beacon-root h1,#own-salt-beacon-root h2,#own-salt-beacon-root p{margin:.38rem 0}'+
    '#own-salt-beacon-root h2{font-size:1.05em}#own-salt-beacon-root section{margin:.6rem 0}'+
    '#own-salt-beacon-root canvas{width:100%;height:auto;image-rendering:pixelated}'+
    '#own-salt-beacon-root button{min-height:44px;margin:.18rem;padding:.35rem .65rem;font:inherit;touch-action:manipulation}'+
    '#own-salt-beacon-root [data-direction]{min-width:48px;touch-action:none;user-select:none}'+
    '#own-salt-beacon-root [aria-disabled="true"]{opacity:.6}';
  document.head.append(style);

  const screen=map.getContext('2d');
  const floorImage=node('canvas');
  floorImage.width=SALT_OWN_WIDTH;floorImage.height=SALT_OWN_HEIGHT;
  const floorContext=floorImage.getContext('2d');
  let lastTerrain:string|null=null;
  function draw(view:SaltOwnPhoneView|null){
    map.hidden=!view||!screen||!floorContext;
    if(!screen||!floorContext)return;
    screen.clearRect(0,0,map.width,map.height);
    if(!view){lastTerrain=null;return;}
    if(lastTerrain!==view.terrain){
      for(let y=0;y<SALT_OWN_HEIGHT;y++)for(let x=0;x<SALT_OWN_WIDTH;x++){
        const symbol=view.terrain[y*SALT_OWN_WIDTH+x];
        floorContext.fillStyle=symbol==='D'?terrainColors.D:symbol==='W'?terrainColors.W:terrainColors.R;
        floorContext.fillRect(x,y,1,1);
      }
      lastTerrain=view.terrain;
    }
    screen.imageSmoothingEnabled=false;
    screen.drawImage(floorImage,0,0,map.width,map.height);
    screen.font='bold 18px sans-serif';
    screen.textAlign='center';screen.textBaseline='middle';
    screen.strokeStyle='#f8f1df';screen.fillStyle='#17232b';screen.lineWidth=4;
    for(const [x,y,label] of landmarks){
      screen.strokeText(label,(x+.5)*7,(y-1)*7);screen.fillText(label,(x+.5)*7,(y-1)*7);
    }
    screen.fillStyle='#992f3c';screen.strokeStyle='#fff9e8';screen.lineWidth=3;
    screen.beginPath();screen.arc(view.x*7,view.y*7,6,0,2*Math.PI);screen.fill();screen.stroke();
  }

  function loadSaved(b:Binding){
    saved=null;storageBlocked=false;
    try{
      const raw=sessionStorage.getItem(cache(b.scope));
      if(raw===null)return;
      if(raw.length>768){storageBlocked=true;return;}
      saved=readSavedAttempt(JSON.parse(raw),b);
      storageBlocked=saved===null;
    }catch{storageBlocked=true;}
  }
  function remember(value:SavedAttempt):boolean{
    // An unknown prior browser write is not permission to reuse its slot.
    if(storageBlocked||saved!==null||!binding||binding.scope!==value.scope||binding.actor!==value.actor)return false;
    try{
      const key=cache(value.scope),raw=JSON.stringify(value);
      if(sessionStorage.getItem(key)!==null){storageBlocked=true;return false;}
      sessionStorage.setItem(key,raw);
      if(sessionStorage.getItem(key)!==raw){storageBlocked=true;return false;}
      saved=value;
      return true;
    }catch{storageBlocked=true;return false;}
  }
  function forget(command:SaltOwnCommand,attemptEpoch:string|null):boolean{
    const old=saved;
    if(!old||!binding||old.scope!==binding.scope||old.actor!==binding.actor||old.attemptEpoch!==attemptEpoch||
       !equalOriginalSaltOwnCommand(old.command,command))return true;
    try{
      const key=cache(old.scope),raw=sessionStorage.getItem(key);
      // Never remove a different attempt (even for the same selected page).
      if(raw!==null){
        if(raw!==JSON.stringify(old))return false;
        sessionStorage.removeItem(key);
        if(sessionStorage.getItem(key)!==null)return false;
      }
      saved=null;
      return true;
    }catch{return false;}
  }

  const directions=[['north','↑','向北'],['west','←','向西'],['south','↓','向南'],['east','→','向东']] as const;
  function latest():BoundFull|null{
    return binding&&full?.binding===binding&&!closing&&!document.hidden?full:null;
  }
  function actionable(f:BoundFull):boolean{
    return latest()===f&&!flight&&!saved&&!storageBlocked&&!f.view.held&&f.view.stage!=='unknown';
  }
  const stepButtons=directions.map(([direction,glyph,name])=>{
    const e=node('button',glyph);e.type='button';e.dataset.direction=direction;e.setAttribute('aria-label',name);
    e.addEventListener('pointerdown',event=>{
      const f=latest();
      if(!event.isTrusted||!event.isPrimary||event.button!==0||!f?.view.move||!actionable(f)||motion)return;
      event.preventDefault();
      try{e.setPointerCapture(event.pointerId);}catch{return;}
      motion=Object.freeze({direction,pointer:event.pointerId});
      step();
    });
    for(const k of ['pointerup','pointercancel','lostpointercapture'] as const)
      e.addEventListener(k,event=>{if(event.pointerId===motion?.pointer)motion=null;});
    e.addEventListener('click',event=>{
      const f=latest();
      // Pointer input is handled once by pointerdown; this permits a
      // keyboard / assistive click without a second physical movement.
      if(event.isTrusted&&event.detail===0&&f?.view.move&&actionable(f))send({kind:'move',direction});
    });
    controls.append(e);return e;
  });
  root.replaceChildren(heading,subtitle,status,map,mapNote,controls,actions,route,stage,guide,prepare,modern,archives,refresh,reconnect);

  function showArchive(title:string,reading:SaltOwnPhoneView['archives']['outbound']|SaltOwnPhoneView['archives']['island']){
    return reading?node('p',title+' · '+reading.day+'（'+reading.version+'）：「'+reading.text+'」'):
      node('p',title+' · 尚无已核本人原读。');
  }
  function render(){
    const f=latest(),v=f?.view??null,canAct=!!f&&actionable(f);
    draw(v);
    mapNote.textContent=v?
      '最近核实的原帧 '+v.frame+' · 黄为干岸，蓝为水或湿面，灰为岩封。'+(flight?' 本次应答未确认。':''):
      '未确认原地形和本人脚点。';
    const pending=flight?.kind==='act'||flight?.kind==='check';
    const shown=pending?null:v;
    stage.textContent=shown?phaseText[shown.stage]:'当前原单待核。';
    guide.textContent=shown?.stage==='arrival'&&shown.offers.some(x=>x.op==='accept-dials')?notice:
      shown&&shown.stage!=='arrival'&&shown.stage!=='unknown'?dialGuide:'';
    if(shown&&shown.stage!=='unknown'){
      prepare.replaceChildren(node('h2','本人原岸读'),
        node('p',shown.shore.closedBasin===480?'T3 已亲读原闭盆 480。此为本单原记录，不是潮窗或当前安全保证。':'T3 原闭盆：尚无已核本人原读。'),
        node('p',shown.shore.dryHighBank?'T4 已亲读原干岸牌。此不是第二份水量。':'T4 原干岸牌：尚无已核本人原读。'));
      modern.replaceChildren(node('h2','本次原机械作业'),node('p',shown.dials?
        '最近核实的原双盘：陆 '+shown.dials[0]+'、岛 '+shown.dials[1]+'。只记录机械朝向，不是旧联证词。':
        '当前原双盘尚无可显示的核实读数。'));
      if(shown.stage==='closed'||shown.stage==='filed'){
        archives.replaceChildren(node('h2','两份独立旧联'),
          showArchive('T5 原发出簿',shown.archives.outbound),showArchive('T7 原岛塔抄联',shown.archives.island),
          node('p',shown.filed?'T2 本人本地原札记已核实：「'+shown.filed.notice+'」':'T2 本人原札记尚未确认归档。'));
      }else archives.replaceChildren();
    }else{
      prepare.replaceChildren();modern.replaceChildren();archives.replaceChildren();
    }

    const spoken=banner+(storageBlocked?' 浏览器未能可靠保留原号，不提交新作业。':'');
    if(status.textContent!==spoken)status.textContent=spoken;
    reconnect.disabled=socket!==null;
    refresh.disabled=!f||!!flight||!!saved||!!v?.held;
    const touchMove=!!f?.view.move&&canAct;
    for(const e of stepButtons)e.setAttribute('aria-disabled',touchMove?'false':'true');
    const controlsNow:HTMLElement[]=[];
    if(f&&!flight){
      const h=f.view.held;
      if(saved&&saved.scope===f.binding.scope&&saved.actor===f.binding.actor){
        const t=saved;
        controlsNow.push(button('仅查原号 · '+actionNames[t.command.op],()=>check(f,t.command,t.attemptEpoch)));
      }
      if(h&&(!saved||!equalOriginalSaltOwnCommand(saved.command,h.command)||saved.attemptEpoch!==h.attemptEpoch)){
        controlsNow.push(button('仅查档内保留原号 · '+actionNames[h.command.op],()=>check(f,h.command,h.attemptEpoch)));
      }
      if(canAct)for(const offer of f.view.offers)
        controlsNow.push(button(actionNames[offer.op],()=>act(f,offer)));
    }
    actions.replaceChildren(...controlsNow);
  }
  function clearTimer(){
    if(deadline!==null)window.clearTimeout(deadline);
    deadline=null;
  }
  function takeFull(b:Binding,v:SaltOwnPhoneView):boolean{
    if(!retainsKnown(verified,v))return false;
    if(v.stage!=='unknown')verified=v;
    full=Object.freeze({binding:b,view:v});
    return true;
  }
  function retire(s:WebSocket,message:string){
    if(socket!==s||closing!==null)return;
    clearTimer();binding=null;full=null;verified=null;flight=null;motion=null;banner=message;closing=message;
    try{s.close();}catch{socket=null;closing=null;}
    render();
  }
  function arm(s:WebSocket){
    clearTimer();
    deadline=window.setTimeout(()=>retire(s,saved?'原应答超时，保留原号。重连后只查该笔。':'原现场应答超时，未重新确认本人私档。'),12000);
  }
  function send(ask:Ask):'not-sent'|'sent'|'unknown'{
    const s=socket,f=latest(),next=seq+1;
    if(!s||!f||s.readyState!==WebSocket.OPEN||flight||!Number.isSafeInteger(next))return 'not-sent';
    if(ask.kind==='move'&&performance.now()<nextMotionAt)return 'not-sent';
    const input:SaltOwnPhoneInput={type:SALT_OWN_PHONE_INPUT,epoch:f.binding.epoch,seq:next,...ask};
    let raw:string;
    try{raw=JSON.stringify(input);}catch{return 'not-sent';}
    if(socket!==s||latest()!==f||s.readyState!==WebSocket.OPEN)return 'not-sent';
    flight=Object.freeze({...ask,seq:next,before:f.view});seq=next;
    try{s.send(raw);}catch{
      retire(s,saved?'原发送结果待核，已保留原号，不重做。':'当前连接的发送结果待核。');
      return 'unknown';
    }
    if(ask.kind==='move')nextMotionAt=performance.now()+motionPeriod;
    arm(s);render();return 'sent';
  }
  function act(f:BoundFull,offer:SaltOwnOffer){
    if(!actionable(f)||!f.view.offers.includes(offer))return;
    let command:SaltOwnCommand|null=null;
    try{command=readOriginalSaltOwnCommand({op:offer.op,ref:crypto.randomUUID()});}catch{/* Do not send without an exact ref. */}
    if(!command){banner='未能生成本次原号，未发送。';render();return;}
    const value=Object.freeze({scope:f.binding.scope,actor:f.binding.actor,command,attemptEpoch:f.binding.epoch});
    if(!remember(value)){banner='未能保留本次原号，未发送。';render();return;}
    motion=null;banner='正在核对本次同档原操作。';
    if(send({kind:'act',command,offer:offer.offer})==='not-sent'){
      const removed=forget(command,value.attemptEpoch);
      banner=removed?'该请求未交给连接发送。':'该请求未交给连接发送，但浏览器仍留原号；先核对。';
      render();
    }
  }
  function check(f:BoundFull,command:SaltOwnCommand,attemptEpoch:string|null){
    if(latest()!==f||flight)return;
    const h=f.view.held;
    const old=saved;
    if(!(old&&old.scope===f.binding.scope&&old.actor===f.binding.actor&&old.attemptEpoch===attemptEpoch&&
         equalOriginalSaltOwnCommand(old.command,command))&&
       !(h&&h.attemptEpoch===attemptEpoch&&equalOriginalSaltOwnCommand(h.command,command)))return;
    motion=null;banner='只查这一笔原号，不重新执行。';
    if(send({kind:'check',command,attemptEpoch})==='not-sent'){banner='未发送原号查询。';render();}
  }
  function step(){
    const f=latest();
    if(motion&&f?.view.move&&actionable(f))send({kind:'move',direction:motion.direction});
  }
  function connect(){
    if(socket!==null||document.hidden)return;
    let s:WebSocket;
    try{s=new WebSocket(wsUrl);}catch{banner='无法连接本人潮盐私档，尚未入席。';render();return;}
    socket=s;binding=null;full=null;verified=null;flight=null;closing=null;seq=0;motion=null;
    banner='正在核对本人潮盐私档。';arm(s);render();
    s.onopen=()=>{
      if(socket!==s||closing!==null)return;
      const hello:SaltOwnPhoneInput={type:SALT_OWN_PHONE_INPUT,kind:'hello'};
      try{s.send(JSON.stringify(hello));}catch{retire(s,'本人原连接未确认。');}
    };
    s.onmessage=event=>{
      if(socket!==s||closing!==null||!event.isTrusted)return;
      const message=readOriginalSaltPhoneOutput(event.data);
      const bad=()=>retire(s,saved?'应答与原会话不符，保留原号，仅重连回查。':'应答与本人原会话不符，尚未核实。');
      if(!message){bad();return;}
      if(!binding){
        if(message.kind!=='welcome'||message.seq!==0){
          if(message.kind==='wait'&&message.seq===0)retire(s,'当前本人原现场待核，请重新连接。');
          else bad();
          return;
        }
        binding=Object.freeze({scope:message.scope,actor:message.actor,epoch:message.epoch});
        if(!takeFull(binding,message.view)){bad();return;}
        // A new real C may resume immediately after the previous C moved.
        // Start the local quiet time only from this actual paired response.
        nextMotionAt=Math.max(nextMotionAt,performance.now()+pairedMotionQuiet);
        loadSaved(binding);clearTimer();
        banner=saved||message.view.held?'已连接本人原档。只查保留原号，不重做。':'已核实本人当前潮盐原帧。';
        render();return;
      }
      const b=binding,q=flight;
      if(!q||message.scope!==b.scope||message.actor!==b.actor||message.epoch!==b.epoch||
         message.seq!==q.seq||message.kind==='welcome'){bad();return;}
      if(message.kind==='wait'){
        retire(s,saved?'原现场未确认，保留原号；重连后查这一笔。':'原现场未确认，请重新连接。');
        return;
      }
      if(!full||full.binding!==b||full.view!==q.before||(message.view&&message.view.frame<q.before.frame)){bad();return;}
      if(q.kind==='move'||q.kind==='view'){
        if(message.kind!=='view'){bad();return;}
        // A changed native foot must be from a later MOVE frame.
        // An early/no-step response may keep the same frame and foot.
        if(q.kind==='move'&&message.view.frame===q.before.frame&&
           (message.view.x!==q.before.x||message.view.y!==q.before.y)){bad();return;}
        if(!takeFull(b,message.view)){bad();return;}
        // Waiting from the actual response, not just request dispatch, also
        // prevents network jitter from compressing the server arrivals.
        if(q.kind==='move')nextMotionAt=Math.max(nextMotionAt,performance.now()+pairedMotionQuiet);
        flight=null;clearTimer();
        if(!message.view.move||message.view.held||
           (q.kind==='move'&&q.before.x===message.view.x&&q.before.y===message.view.y))motion=null;
        banner=message.view.held?'档内留有待核原号，只查该笔。':'已核实本人当前潮盐原帧。';
        render();return;
      }
      const attemptEpoch=q.kind==='act'?b.epoch:q.attemptEpoch;
      if(message.kind!=='result'||message.ref!==q.command.ref||message.op!==q.command.op||
         message.attemptEpoch!==attemptEpoch){bad();return;}
      if(message.view===null){
        retire(s,'原操作仍待核，保留原号；重连后只查这一笔。');
        return;
      }
      const v=message.view,h=v.held;
      if(message.outcome==='unconfirmed'?
         !h||!equalOriginalSaltOwnCommand(h.command,q.command)||h.attemptEpoch!==attemptEpoch:
         h!==null||v.stage==='unknown'||(message.outcome==='not-run'&&attemptEpoch===null)||
         (q.kind==='act'&&(message.outcome==='historical'||
           (message.outcome==='committed'&&!freshOwnResult(q.before,v,q.command.op))||
           (message.outcome==='not-run'&&!sameOwnBusiness(q.before,v))))){
        bad();return;
      }
      if(!takeFull(b,v)){bad();return;}
      flight=null;clearTimer();
      const notes={
        committed:q.kind==='act'?'本次原操作已核实。':'已核到这笔原操作收条。',
        historical:'已核到该原号的旧收条；当前现场只看本帧原读。',
        'not-run':'已核实该原号未执行。',
        unconfirmed:'这一笔原号仍待核，不重做。',
      } as const;
      banner=notes[message.outcome];
      if(message.outcome!=='unconfirmed'&&!forget(q.command,attemptEpoch))
        banner+=' 浏览器仍留原号，不提交新作业。';
      render();
    };
    s.onerror=()=>retire(s,saved?'连接异常，保留原号，仅重连回查。':'连接异常，尚未核实本人原档。');
    s.onclose=()=>{
      if(socket!==s)return;
      banner=closing??(saved?'连接已断，保留原号；重连后只查这一笔。':'连接已断，尚未重新确认本人原档。');
      clearTimer();socket=null;binding=null;full=null;verified=null;flight=null;motion=null;closing=null;seq=0;
      render();
    };
  }
  window.addEventListener('blur',()=>{motion=null;});
  document.addEventListener('visibilitychange',()=>{motion=null;render();});
  window.addEventListener('pagehide',()=>{motion=null;if(socket)retire(socket,'已离开本人原页；如留有原号，返回后仅查该笔。');});
  window.setInterval(step,motionPeriod);
  render();connect();
}

const root=document.getElementById('own-salt-beacon-root');
if(root instanceof HTMLElement)mount(root);
