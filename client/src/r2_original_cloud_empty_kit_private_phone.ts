/** Owner-selected Cloud original empty-kit phone. No ordinary-game entry,
 * transport, real inventory, formal chapter, or client-side activity authority. */
import {
  CLOUD_OWN_HEIGHT,CLOUD_OWN_PHONE_INPUT,CLOUD_OWN_WIDTH,
  equalOriginalCloudOwnCommand,equalOriginalCloudOwnProgress,
  originalCloudOwnProgressExtends,originalCloudOwnProgressHasCommandFact,
  originalCloudOwnProgressIsSingleCommit,originalCloudPhoneRef,
  readOriginalCloudOwnCommand,readOriginalCloudPhoneOutput,
  type CloudOwnCommand,type CloudOwnDirection,type CloudOwnOffer,type CloudOwnOperation,
  type CloudOwnPhoneInput,type CloudOwnPhoneView,type CloudOwnProgress,type CloudOwnShape,
} from '../../shared/types/r2_original_cloud_empty_kit_private_play.ts';

const actionNames:Readonly<Record<CloudOwnOperation,string>>={
  borrow:'在原迎风台借空检具',
  'observe-wind':'亲读迎风码头原牌',
  'check-wind':'核验迎风码头原牌',
  'observe-lee':'亲读背风码头原牌',
  'check-lee':'核验背风码头原牌',
  'check-return-lamp':'亲核回撤湾原标',
  'sign-local':'回原迎风台签回',
  'return-signed-kit':'归还签回后的同一空检具',
};
const choices=[['fan-arrow','扇旗箭头'],['stone-square','石锚方框']] as const;
const marks=[[6,14,'起'],[13,13,'迎'],[49,23,'背'],[34,30,'湾']] as const;
type Dock='wind'|'lee';
type CheckOp='check-wind'|'check-lee';
type Binding=Readonly<{scope:string;actor:string;epoch:string}>;
type SavedAttempt=Readonly<{scope:string;actor:string;command:CloudOwnCommand;attemptEpoch:string}>;
type Ask=Readonly<
  {kind:'view'}|{kind:'move';direction:CloudOwnDirection}|
  {kind:'act';command:CloudOwnCommand;offer:string}|
  {kind:'check';command:CloudOwnCommand;attemptEpoch:string|null}
>;
type Flight=Readonly<Ask&{seq:number;before:CloudOwnPhoneView}>;
type BoundFull=Readonly<{binding:Binding;view:CloudOwnPhoneView}>;
type Motion=Readonly<{direction:CloudOwnDirection;pointer:number;button:HTMLButtonElement}>;

function checkDock(op:CloudOwnOperation):Dock|null{
  return op==='check-wind'?'wind':op==='check-lee'?'lee':null;
}
function isCheck(op:CloudOwnOperation):op is CheckOp{
  return op==='check-wind'||op==='check-lee';
}
function savedText(a:SavedAttempt):string{
  return JSON.stringify({scope:a.scope,actor:a.actor,command:a.command,attemptEpoch:a.attemptEpoch});
}
function readSavedAttempt(value:unknown,b:Binding):SavedAttempt|null{
  if(typeof value!=='object'||value===null||Object.getPrototypeOf(value)!==Object.prototype)return null;
  const a=value as Record<string,unknown>;
  if(Object.keys(a).length!==4||!Object.hasOwn(a,'scope')||a.scope!==b.scope||
     !Object.hasOwn(a,'actor')||a.actor!==b.actor||!Object.hasOwn(a,'command')||
     !Object.hasOwn(a,'attemptEpoch')||!originalCloudPhoneRef(a.attemptEpoch))return null;
  const command=readOriginalCloudOwnCommand(a.command);
  return command?Object.freeze({scope:b.scope,actor:b.actor,command,attemptEpoch:a.attemptEpoch}):null;
}
function progressText(v:CloudOwnProgress):string{
  if(v.stage==='unknown')return '当前原单状态待核。';
  if(v.stage==='arrival')return '尚未借用。到原迎风台亲自借空检具。';
  if(v.stage==='signed-held')return '签回已记，原检具待归。请在同一原迎风台亲自归还。';
  if(v.stage==='signed-returned')return '签回已记，原检具已归。';
  if(v.returnLampChecked)return '回撤湾原标已亲核。回原迎风台签回；签回后仍要归具。';
  if(v.wind.checked&&v.lee.checked)return '两张原牌均已核验。到回撤湾亲核原标。';
  return '空检具在用。分别亲读并核验迎风、背风两张原牌，次序不限。';
}

function mount(root:HTMLElement){
  const selected=location.pathname,wsPath=root.dataset.socket;
  if(location.protocol!=='https:'||location.search!==''||location.hash!==''||
     !/^\/r2\/cloud-empty-kit\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(selected)||
     wsPath!==selected+'/socket'){
    root.textContent='未明确选中本人云缆私档，未连接。';return;
  }
  const wsUrl='wss://'+location.host+wsPath;
  const cacheKey=(scope:string)=>'r2-original-own-cloud-empty-kit-pending@1:'+selected+':'+scope;
  let socket:WebSocket|null=null,binding:Binding|null=null,full:BoundFull|null=null;
  let verified:CloudOwnProgress|null=null,flight:Flight|null=null,seq=0,closing:string|null=null;
  let saved:SavedAttempt|null=null,storageBlocked=false,deadline:number|null=null;
  let motion:Motion|null=null,motionTimer:number|null=null,nextMotionAt=0;
  // UX pacing is additional to the real selected server's native frame gate.
  const motionPeriod=120,pairedMotionQuiet=45;
  let banner='正在核对本人云缆原档。';

  function node<K extends keyof HTMLElementTagNameMap>(tag:K,content?:string){
    const e=document.createElement(tag);
    if(content!==undefined)e.textContent=content;
    return e;
  }
  function button(label:string,run:()=>void){
    const e=node('button',label);e.type='button';
    e.addEventListener('click',event=>{if(event.isTrusted&&!document.hidden)run();});
    return e;
  }
  const title=node('h1','云缆 · 本人空检具练习');
  const subtitle=node('p','仅本人地方练习。检具不进背包；这里没有货运、通航或正式主线进度。');
  const status=node('p');status.setAttribute('role','status');
  const map=node('canvas'),mapNote=node('p');
  map.width=CLOUD_OWN_WIDTH*9;map.height=CLOUD_OWN_HEIGHT*9;
  map.setAttribute('role','img');
  map.setAttribute('aria-label','本人最近核实的原图和脚点；起点、两码头和回撤湾标记不授予通行。');
  const controls=node('section');controls.setAttribute('aria-label','沿原地形移动');
  const progress=node('p'),docks=node('section'),home=node('section'),actions=node('section'),checks=node('section');
  docks.setAttribute('aria-label','本人两张原牌');
  home.setAttribute('aria-label','回撤原标、签回与归具');
  actions.setAttribute('aria-label','现场原操作');
  checks.setAttribute('aria-label','待核原号');
  const refresh=button('重读当前原现场',()=>{
    const f=latest();
    if(!f||flight||saved||f.view.held)return;
    stopMotion();
    send({kind:'view'});
  });
  const reconnect=button('重新连接本人私档',connect);
  const style=node('style');
  style.textContent='#own-cloud-empty-kit-root{max-width:43rem;margin:auto;padding:1rem;color:#202830;font:16px/1.48 system-ui,sans-serif}'+
    '#own-cloud-empty-kit-root h1,#own-cloud-empty-kit-root h2,#own-cloud-empty-kit-root p{margin:.44rem 0}'+
    '#own-cloud-empty-kit-root h2{font-size:1.04rem}#own-cloud-empty-kit-root section{margin:.6rem 0}'+
    '#own-cloud-empty-kit-root canvas{width:100%;height:auto;image-rendering:pixelated}'+
    '#own-cloud-empty-kit-root button{min-height:44px;margin:.16rem;padding:.38rem .65rem;font:inherit;touch-action:manipulation}'+
    '#own-cloud-empty-kit-root [data-direction]{min-width:52px;touch-action:none;user-select:none}'+
    '#own-cloud-empty-kit-root [aria-disabled="true"]{opacity:.6}'+
    '#own-cloud-empty-kit-root fieldset{margin:.45rem 0;padding:.36rem}'+
    '#own-cloud-empty-kit-root label{display:flex;align-items:center;gap:.45rem;min-height:44px;padding:0 .36rem;width:fit-content}';
  document.head.append(style);
  const screen=map.getContext('2d'),floor=node('canvas');
  floor.width=CLOUD_OWN_WIDTH;floor.height=CLOUD_OWN_HEIGHT;
  const floorContext=floor.getContext('2d');
  let lastTerrain:string|null=null;
  function draw(v:CloudOwnPhoneView|null){
    map.hidden=!v||!screen||!floorContext;
    if(!screen||!floorContext)return;
    screen.clearRect(0,0,map.width,map.height);
    if(!v){lastTerrain=null;return;}
    if(lastTerrain!==v.terrain){
      for(let y=0;y<CLOUD_OWN_HEIGHT;y++)for(let x=0;x<CLOUD_OWN_WIDTH;x++){
        floorContext.fillStyle=v.terrain[y*CLOUD_OWN_WIDTH+x]==='D'?'#eadeb8':'#394754';
        floorContext.fillRect(x,y,1,1);
      }
      lastTerrain=v.terrain;
    }
    screen.imageSmoothingEnabled=false;
    screen.drawImage(floor,0,0,map.width,map.height);
    screen.font='bold 18px system-ui,sans-serif';
    screen.textAlign='center';screen.textBaseline='middle';
    screen.strokeStyle='#f7efd8';screen.fillStyle='#19222b';screen.lineWidth=5;
    for(const [x,y,label] of marks){
      screen.strokeText(label,(x+.5)*9,(y-1)*9);screen.fillText(label,(x+.5)*9,(y-1)*9);
    }
    screen.fillStyle='#a4382c';screen.strokeStyle='#fff9ec';screen.lineWidth=3;
    screen.beginPath();screen.arc(v.x*9,v.y*9,6,0,2*Math.PI);screen.fill();screen.stroke();
  }

  function loadSaved(b:Binding){
    const memory=saved&&saved.scope===b.scope&&saved.actor===b.actor?saved:null;
    saved=memory;storageBlocked=false;
    try{
      const raw=sessionStorage.getItem(cacheKey(b.scope));
      if(raw===null){storageBlocked=memory!==null;return;}
      if(raw.length>1024){storageBlocked=true;return;}
      const cached=readSavedAttempt(JSON.parse(raw),b);
      if(!cached||savedText(cached)!==raw||(memory!==null&&savedText(memory)!==raw)){
        storageBlocked=true;return;
      }
      saved=cached;
    }catch{storageBlocked=true;}
  }
  function remember(value:SavedAttempt):boolean{
    if(storageBlocked||saved!==null||!binding||binding.scope!==value.scope||binding.actor!==value.actor)return false;
    try{
      const key=cacheKey(value.scope),raw=savedText(value);
      if(sessionStorage.getItem(key)!==null){storageBlocked=true;return false;}
      sessionStorage.setItem(key,raw);
      if(sessionStorage.getItem(key)!==raw){storageBlocked=true;return false;}
      saved=value;
      return true;
    }catch{storageBlocked=true;return false;}
  }
  function forget(command:CloudOwnCommand,attemptEpoch:string|null):boolean{
    const old=saved;
    if(!old||!binding||old.scope!==binding.scope||old.actor!==binding.actor||old.attemptEpoch!==attemptEpoch||
       !equalOriginalCloudOwnCommand(old.command,command))return true;
    try{
      const key=cacheKey(old.scope),raw=sessionStorage.getItem(key);
      if(raw!==null){
        if(raw!==savedText(old))return false;
        sessionStorage.removeItem(key);
        if(sessionStorage.getItem(key)!==null)return false;
      }
      saved=null;storageBlocked=false;
      return true;
    }catch{return false;}
  }

  function latest():BoundFull|null{
    return binding&&full?.binding===binding&&!closing&&!document.hidden?full:null;
  }
  function actionable(f:BoundFull):boolean{
    return latest()===f&&!flight&&!saved&&!storageBlocked&&!f.view.held&&f.view.stage!=='unknown';
  }
  function stopMotion(){
    const old=motion;
    motion=null;
    if(motionTimer!==null)window.clearTimeout(motionTimer);
    motionTimer=null;
    if(old){
      try{if(old.button.hasPointerCapture(old.pointer))old.button.releasePointerCapture(old.pointer);}catch{/* already released */}
    }
  }
  function continueMotion(){
    if(!motion||flight||motionTimer!==null)return;
    const f=latest();
    if(!f?.view.move||!actionable(f)){stopMotion();return;}
    const delay=nextMotionAt-performance.now();
    if(delay>0){
      motionTimer=window.setTimeout(()=>{motionTimer=null;continueMotion();},Math.ceil(delay));
      return;
    }
    if(send({kind:'move',direction:motion.direction})!=='sent')stopMotion();
  }
  const directions=[['north','↑','向北'],['west','←','向西'],['south','↓','向南'],['east','→','向东']] as const;
  const stepButtons=directions.map(([direction,glyph,name])=>{
    const e=node('button',glyph);e.type='button';e.dataset.direction=direction;e.setAttribute('aria-label',name);
    e.addEventListener('pointerdown',event=>{
      const f=latest();
      if(!event.isTrusted||!event.isPrimary||event.button!==0||!f?.view.move||!actionable(f)||motion)return;
      event.preventDefault();
      try{e.setPointerCapture(event.pointerId);}catch{return;}
      motion=Object.freeze({direction,pointer:event.pointerId,button:e});
      continueMotion();
    });
    for(const name of ['pointerup','pointercancel','lostpointercapture'] as const)
      e.addEventListener(name,event=>{if(event.pointerId===motion?.pointer)stopMotion();});
    e.addEventListener('click',event=>{
      const f=latest();
      if(event.isTrusted&&event.detail===0&&!motion&&f?.view.move&&actionable(f))send({kind:'move',direction});
    });
    controls.append(e);return e;
  });

  function dockPanel(dock:Dock,name:string,v:CloudOwnPhoneView):HTMLElement{
    const panel=node('section'),data=v[dock];
    panel.append(node('h2',name));
    panel.append(node('p',data.observed?'本人亲读：「'+data.observed.label+'」':'尚无已核本人原读。'));
    panel.append(node('p',data.checked?'本人已核对原牌形状。':'本人尚未核形。'));
    return panel;
  }
  function shapePanel(f:BoundFull,offer:CloudOwnOffer,dock:Dock):HTMLElement{
    const row=node('fieldset');
    row.append(node('legend',dock==='wind'?'迎风码头：手选你刚才亲读的形状':'背风码头：手选你刚才亲读的形状'));
    let selectedShape:CloudOwnShape|null=null;
    const submit=button(actionNames[offer.op],()=>{
      if(selectedShape!==null)act(f,offer,selectedShape);
    });
    submit.disabled=true;
    for(const [shape,caption] of choices){
      const radio=node('input');radio.type='radio';radio.name='cloud-own-shape-'+dock;radio.value=shape;
      const label=node('label');label.append(radio,node('span',caption));row.append(label);
      // Both choices are neutral and initially unselected. Changing a
      // selection never submits; the player must press the separate button.
      radio.addEventListener('change',event=>{
        if(!event.isTrusted||!radio.checked||!actionable(f)||!f.view.offers.includes(offer)){
          radio.checked=selectedShape===shape;return;
        }
        selectedShape=shape;submit.disabled=false;
      });
    }
    row.append(submit);return row;
  }
  root.replaceChildren(title,subtitle,status,map,mapNote,controls,progress,docks,home,actions,checks,refresh,reconnect);

  function render(){
    const f=latest(),v=f?.view??null,canAct=!!f&&actionable(f);
    const shown=v&&v.stage!=='unknown'?v:null;
    const business=shown&&!saved&&!shown.held&&!storageBlocked&&flight?.kind!=='act'&&flight?.kind!=='check'?shown:null;
    draw(shown);
    mapNote.textContent=shown?
      '最近核实的原帧 '+shown.frame+'，脚点 '+shown.x.toFixed(2)+' / '+shown.y.toFixed(2)+'。起＝起点，迎／背＝两张牌，湾＝回撤标。'+
      (flight?' 本次应答待核。':''):'当前原地形与本人脚点待核。';
    progress.textContent=business?progressText(business):'当前原单状态待核。';
    if(business){
      docks.replaceChildren(dockPanel('wind','迎风码头',business),dockPanel('lee','背风码头',business));
      home.replaceChildren(node('h2','原回撤标与迎风台'),
        node('p',business.returnLampChecked?'回撤湾原标已亲核，不代表已走完整条南路。':'回撤湾原标尚无本人已核记录。'),
        node('p',business.signed?'本人原签记：'+business.signed.key:'尚无已核本人签记。'),
        node('p',business.returned?'同一原空检具已归。':business.signed?'同一原空检具待归。':'尚未进入签回后的归具步骤。'));
    }else{docks.replaceChildren();home.replaceChildren();}
    const spoken=banner+(storageBlocked?' 浏览器未能可靠核对原号，不提交新作业。':'');
    if(status.textContent!==spoken)status.textContent=spoken;
    refresh.disabled=!f||!!flight||!!saved||!!v?.held;
    reconnect.disabled=socket!==null;
    const canMove=canAct&&f?.view.move===true;
    for(const e of stepButtons)e.setAttribute('aria-disabled',canMove?'false':'true');

    const siteControls:HTMLElement[]=[],recoverControls:HTMLElement[]=[];
    if(f&&!flight){
      const h=f.view.held;
      if(h){
        recoverControls.push(button('仅查档内原号 · '+actionNames[h.command.op],()=>check(f,h.command,h.attemptEpoch)));
      }else if(saved&&saved.scope===f.binding.scope&&saved.actor===f.binding.actor){
        const attempt=saved;
        recoverControls.push(button('仅查保留原号 · '+actionNames[attempt.command.op],()=>check(f,attempt.command,attempt.attemptEpoch)));
      }
      if(canAct)for(const offer of f.view.offers){
        const dock=checkDock(offer.op);
        if(dock){
          if(f.view[dock].observed!==null&&!f.view[dock].checked)siteControls.push(shapePanel(f,offer,dock));
        }else siteControls.push(button(actionNames[offer.op],()=>act(f,offer)));
      }
    }
    actions.replaceChildren(...siteControls);
    checks.replaceChildren(...recoverControls);
  }
  function clearDeadline(){
    if(deadline!==null)window.clearTimeout(deadline);
    deadline=null;
  }
  function takeFull(b:Binding,v:CloudOwnPhoneView):boolean{
    if(v.stage!=='unknown'){
      if(verified!==null&&!originalCloudOwnProgressExtends(verified,v))return false;
      verified=v;
    }
    full=Object.freeze({binding:b,view:v});
    return true;
  }
  function retire(s:WebSocket,message:string){
    if(socket!==s||closing!==null)return;
    stopMotion();clearDeadline();binding=null;full=null;verified=null;flight=null;
    banner=message;closing=message;
    try{s.close();}catch{socket=null;closing=null;}
    render();
  }
  function arm(s:WebSocket){
    clearDeadline();
    deadline=window.setTimeout(()=>retire(s,saved?'原应答超时，保留原号。重连后仅查该笔。':'原现场应答超时。重连前不确认当前状态。'),12000);
  }
  function send(ask:Ask):'not-sent'|'sent'|'unknown'{
    const s=socket,f=latest(),next=seq+1;
    if(!s||!f||s.readyState!==WebSocket.OPEN||flight||!Number.isSafeInteger(next))return 'not-sent';
    if(ask.kind==='move'&&(!f.view.move||!actionable(f)||performance.now()<nextMotionAt))return 'not-sent';
    const input:CloudOwnPhoneInput={type:CLOUD_OWN_PHONE_INPUT,epoch:f.binding.epoch,seq:next,...ask};
    let raw:string;
    try{raw=JSON.stringify(input);}catch{return 'not-sent';}
    if(socket!==s||latest()!==f||s.readyState!==WebSocket.OPEN)return 'not-sent';
    flight=Object.freeze({...ask,seq:next,before:f.view});seq=next;
    try{s.send(raw);}catch{
      retire(s,saved?'原发送结果待核，保留原号，不重做。':'当前连接的发送结果待核。');
      return 'unknown';
    }
    if(ask.kind==='move')nextMotionAt=performance.now()+motionPeriod;
    arm(s);render();return 'sent';
  }
  function act(f:BoundFull,offer:CloudOwnOffer,shape?:CloudOwnShape){
    if(!actionable(f)||!f.view.offers.includes(offer)||isCheck(offer.op)!==(shape!==undefined))return;
    const dock=checkDock(offer.op);
    if(dock&&(!f.view[dock].observed||f.view[dock].checked))return;
    let command:CloudOwnCommand|null=null;
    try{
      const ref=crypto.randomUUID();
      command=readOriginalCloudOwnCommand(shape===undefined?{op:offer.op,ref}:{op:offer.op,ref,shape});
    }catch{/* No exact ref means no send. */}
    if(!command){banner='未能生成本次原号，未发送。';render();return;}
    const value:SavedAttempt=Object.freeze({scope:f.binding.scope,actor:f.binding.actor,command,attemptEpoch:f.binding.epoch});
    if(!remember(value)){banner='未能保留本次原号，未发送。';render();return;}
    stopMotion();banner='正在核对本次原操作。';
    if(send({kind:'act',command,offer:offer.offer})==='not-sent'){
      banner=forget(command,value.attemptEpoch)?'本次请求未交给连接。':'本次未发送，但浏览器仍留原号；先查原号。';
      render();
    }
  }
  function check(f:BoundFull,command:CloudOwnCommand,attemptEpoch:string|null){
    if(latest()!==f||flight)return;
    const h=f.view.held,old=saved;
    // A native current hold owns the sole recoverable command. An orphaned
    // browser entry never supersedes it or becomes write authority.
    if(h?
       h.attemptEpoch!==attemptEpoch||!equalOriginalCloudOwnCommand(h.command,command):
       !old||old.scope!==f.binding.scope||old.actor!==f.binding.actor||old.attemptEpoch!==attemptEpoch||
       !equalOriginalCloudOwnCommand(old.command,command))return;
    stopMotion();banner='只查这一笔原号，不重新执行。';
    if(send({kind:'check',command,attemptEpoch})==='not-sent'){banner='未发送原号查询。';render();}
  }
  function connect(){
    if(socket!==null||document.hidden)return;
    let s:WebSocket;
    try{s=new WebSocket(wsUrl);}catch{banner='无法连接本人云缆私档，尚未入席。';render();return;}
    stopMotion();
    socket=s;binding=null;full=null;verified=null;flight=null;closing=null;seq=0;
    banner='正在核对本人云缆原档。';arm(s);render();
    s.onopen=()=>{
      if(socket!==s||closing!==null)return;
      const hello:CloudOwnPhoneInput={type:CLOUD_OWN_PHONE_INPUT,kind:'hello'};
      try{s.send(JSON.stringify(hello));}catch{retire(s,'本人原连接未确认。');}
    };
    s.onmessage=event=>{
      if(socket!==s||closing!==null||!event.isTrusted)return;
      const m=readOriginalCloudPhoneOutput(event.data);
      const bad=()=>retire(s,saved?'应答与本人原记录不符，保留原号；重连后仅查该笔。':'应答与本人原连接不符，当前状态未核实。');
      if(!m){bad();return;}
      if(!binding){
        if(m.kind!=='welcome'||m.seq!==0){
          if(m.kind==='wait'&&m.seq===0)retire(s,'本人原现场待核，请重新连接。');
          else bad();
          return;
        }
        binding=Object.freeze({scope:m.scope,actor:m.actor,epoch:m.epoch});
        if(!takeFull(binding,m.view)){bad();return;}
        nextMotionAt=Math.max(nextMotionAt,performance.now()+pairedMotionQuiet);
        loadSaved(binding);clearDeadline();
        banner=saved||m.view.held?'已连接本人原档，只查保留原号。':
          m.view.stage==='unknown'?'已连接本人原档，当前原单仍待核。':'已核对本人云缆原帧。';
        render();return;
      }
      const b=binding,q=flight;
      if(!q||m.scope!==b.scope||m.actor!==b.actor||m.epoch!==b.epoch||m.seq!==q.seq||m.kind==='welcome'){
        bad();return;
      }
      if(m.kind==='wait'){
        retire(s,saved?'原现场未确认，保留原号；重连后仅查该笔。':'原现场未确认，请重新连接。');
        return;
      }
      // This selected C advances a native frame only for its real MOVE.
      // Known paired reads and business results must keep that exact frame;
      // a genuinely unknown prior may reveal later current native facts.
      if(!full||full.binding!==b||full.view!==q.before||
         (m.view!==null&&(m.view.frame<q.before.frame||m.view.terrain!==q.before.terrain||
           (q.kind!=='move'&&q.before.stage!=='unknown'&&m.view.stage!=='unknown'&&
            m.view.frame!==q.before.frame)))){bad();return;}
      if(q.kind==='move'||q.kind==='view'){
        if(m.kind!=='view'){bad();return;}
        const v=m.view,changed=v.x!==q.before.x||v.y!==q.before.y;
        if((changed&&(q.kind==='view'||v.frame===q.before.frame))||
           (q.before.stage!=='unknown'&&v.stage!=='unknown'&&!equalOriginalCloudOwnProgress(q.before,v))||
           !takeFull(b,v)){bad();return;}
        if(q.kind==='move')nextMotionAt=Math.max(nextMotionAt,performance.now()+pairedMotionQuiet);
        flight=null;clearDeadline();
        if(!v.move||v.held||v.stage==='unknown'||(q.kind==='move'&&!changed))stopMotion();
        banner=v.held?'档内保留待核原号，只查该笔。':
          v.stage==='unknown'?'原单仍待核。':'已核对本人云缆原帧。';
        render();continueMotion();return;
      }
      const attemptEpoch=q.kind==='act'?b.epoch:q.attemptEpoch;
      if(m.kind!=='result'||!equalOriginalCloudOwnCommand(m.command,q.command)||m.attemptEpoch!==attemptEpoch){
        bad();return;
      }
      if(m.view===null){retire(s,'原操作仍待核，保留原号；重连后仅查该笔。');return;}
      const v=m.view,h=v.held,prior=q.before;
      if(m.outcome==='unconfirmed'){
        if(!h||!equalOriginalCloudOwnCommand(h.command,q.command)||h.attemptEpoch!==attemptEpoch){bad();return;}
      }else{
        if(h!==null||v.stage==='unknown'||(m.outcome==='not-run'&&attemptEpoch===null)||
           (prior.stage!=='unknown'&&(v.x!==prior.x||v.y!==prior.y))){bad();return;}
        if(q.kind==='act'){
          if(m.outcome==='historical'||
             (m.outcome==='committed'&&!originalCloudOwnProgressIsSingleCommit(prior,v,q.command,b.epoch))||
             (m.outcome==='not-run'&&!equalOriginalCloudOwnProgress(prior,v))){bad();return;}
        }else{
          // CHECK is only a native read. A real recovered positive is
          // historical and may reveal current FULL from an unknown prior,
          // but cannot change known business within this physical link.
          if(m.outcome==='committed'||
             (prior.stage!=='unknown'&&!equalOriginalCloudOwnProgress(prior,v))||
             (m.outcome==='historical'&&!originalCloudOwnProgressHasCommandFact(v,q.command,attemptEpoch))){bad();return;}
        }
      }
      if(!takeFull(b,v)){bad();return;}
      flight=null;clearDeadline();
      const notes={
        committed:'本次本人原操作已核实。',
        historical:'已核到这一原号的旧收条；当前状态以本帧原读为准。',
        'not-run':'已核实该原号未执行。',
        unconfirmed:'该原号仍待核，不重新执行。',
      } as const;
      banner=notes[m.outcome];
      const cmd=q.command,dock=checkDock(cmd.op),mark=dock===null?null:v[dock].observed;
      if(q.kind==='act'&&m.outcome==='not-run'&&mark&&'shape' in cmd&&
         mark.shape!==cmd.shape&&v.offers.some(offer=>offer.op===cmd.op)){
        banner+=' 所选形状与刚才亲读的原牌不同，可在原牌前重新选择。';
      }
      if(m.outcome!=='unconfirmed'&&!forget(q.command,attemptEpoch))
        banner+=' 浏览器仍留原号，不提交新作业。';
      render();
    };
    s.onerror=()=>retire(s,saved?'连接异常，保留原号；重连后仅查。':'连接异常，尚未核实本人原档。');
    s.onclose=()=>{
      if(socket!==s)return;
      banner=closing??(saved?'连接已断，保留原号；重连后仅查该笔。':'连接已断，尚未重新核实本人原档。');
      stopMotion();clearDeadline();socket=null;binding=null;full=null;verified=null;flight=null;closing=null;seq=0;
      render();
    };
  }
  window.addEventListener('blur',stopMotion);
  document.addEventListener('visibilitychange',()=>{stopMotion();render();});
  window.addEventListener('pagehide',()=>{
    stopMotion();
    if(socket)retire(socket,'已离开本人原页；回来后如留原号，仅查该笔。');
  });
  render();connect();
}

const root=document.getElementById('own-cloud-empty-kit-root');
if(root instanceof HTMLElement)mount(root);
