/** Explicit @5 phone for one selected owner and the real current native region.
 * The browser sends only preoffered actions, never a fake body or new destination.
 * An unknown original number can only be read back, never automatically reissued. */
import {
  DAWN_OWN_CREEK_ORCHARD_FORMAT,DAWN_OWN_CREEK_ORCHARD_INPUT,dawnOwnCreekOrchardReceiptMatches,equalDawnOwnCreekOrchardAttempt,
  dawnOwnCreekOrchardNativeCheckpointProgress,
  equalDawnOwnCreekOrchardCrossings,equalDawnOwnCreekOrchardProgress,
  isDawnOwnCreekOrchardChapterCommand,isDawnOwnCreekOrchardCrossingCommand,readDawnOwnCreekOrchardAttempt,readDawnOwnCreekOrchardCommand,readDawnOwnCreekOrchardInput,
  readDawnOwnCreekOrchardOutput,sameDawnOwnCreekOrchardCrossingReceipt,
  type DawnOwnCreekOrchardAttempt,type DawnOwnCreekOrchardChapterReceipt,type DawnOwnCreekOrchardOffer,type DawnOwnCreekOrchardCrossingReceipt,
  type DawnOwnCreekOrchardCommand,type DawnOwnCreekOrchardOp,type DawnOwnCreekOrchardView,type DawnOwnCreekOrchardVisit,
} from '../../shared/types/r2_original_dawn_creek_orchard_private_play.ts';
import {
  dawnOwnBookmarkSingleCommit,dawnOwnPostalSingleCommit,dawnOwnWaterSingleCommit,dawnOwnWaterActor,dawnOwnWaterScope,
  equalDawnOwnBookmarkProgress,equalDawnOwnPostalProgress,equalDawnOwnWaterProgress,isDawnOwnBookmarkCommand,isDawnOwnPostalCommand,
  type DawnOwnWaterDirection,
} from '../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';

type Binding=Readonly<{scope:string;actor:string;epoch:string;visit:DawnOwnCreekOrchardVisit}>;
type Saved=DawnOwnCreekOrchardAttempt&Readonly<{scope:string;actor:string}>;
type Ask=Readonly<
  {kind:'view'|'wait-office'|'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
  {kind:'act';command:DawnOwnCreekOrchardCommand;offer:string}|
  {kind:'check';command:DawnOwnCreekOrchardCommand;attemptEpoch:string}
>;
type Pending=Readonly<{seq:number;ask:Ask;before:DawnOwnCreekOrchardView}>;
const labels:Readonly<Record<DawnOwnCreekOrchardOp,string>>=Object.freeze({
  'read-a':'亲读 A 桶脚低槽','read-b':'亲读 B 喷泉东南槽','report-at-office':'到原公所报告两条实读',
  'choose-postal':'亲选原邮班','take-postal':'领本人的原封笺','deliver-postal':'本人交同一封笺',
  'return-postal':'本人退回未交原封笺','read-lamp':'亲核原归灯地标','keep-bookmark':'自记西门本地书签',
  'depart-west':'从原西门前往双叉溪湾','depart-north':'从原北门踏入果园河原',
  'return-north':'从河原原高岸门返回双叉溪湾','return-west':'从溪湾 W0 原路回晨曦',
  'observe-downstream':'亲读 F 下游刻尺','observe-intake':'亲读 I 入水口刻尺',
  'choose-repair':'只接工坊修渠路线（D1）','choose-courier':'只接邮路送件路线（D2）','choose-ecology':'只接河狸筑岸路线（D3）',
  'borrow-workshop-axe':'在原工坊借用本地斧具（不进背包）','return-workshop-axe':'归还原工坊会话斧具',
  'gather-pine':'采本人原暖松','gather-stones':'取本人一份原溪石',
  'gather-grass-west':'采本人原西侧干草','gather-grass-east':'采本人原东侧干草',
  'craft-boards':'用本人暖松实做两块原板','craft-rope':'用本人两束干草实搓一条原绳',
  'fit-rope':'装合本人两板和原绳','fit-stone':'装合本人两板和两份原溪石','release-fit':'撤下本人尚未使用的原装合件',
  'repair-water':'用本人原装合件修复首水',
  'take-post':'从原邮点领本人同一封件','stamp-post':'在原检查站核这一封件',
  'receive-post':'在原终点交同一件给站方','return-post':'在原发站退本人尚未交的原件','courier-water':'用已实收的同一备件接通原首水',
  'survey-beaver':'亲认原成体河狸与巢口','offer-rack':'把本人原板绳备到原枝架',
  'release-rack':'撤回本人未消费的原枝架准备','observe-beaver-relocated':'亲核同一成体搬送并返巢',
  'ecology-water':'用真实河狸原工作接通首水','witness-nursery':'在原苗圃干脚亲验本人首水并记章',
});
const route=/^\/r2\/dawn-creek-orchard\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const stored=(x:unknown):Saved|null=>{
  if(!x||typeof x!=='object'||Object.getPrototypeOf(x)!==Object.prototype)return null;
  const p=x as Record<string,unknown>;
  if(Object.keys(p).length!==4||!dawnOwnWaterScope(p.scope)||!dawnOwnWaterActor(p.actor))return null;
  const a=readDawnOwnCreekOrchardAttempt({command:p.command,attemptEpoch:p.attemptEpoch});
  return a?Object.freeze({scope:p.scope,actor:p.actor,...a}):null;
};
function node<K extends keyof HTMLElementTagNameMap>(name:K,text?:string){
  const n=document.createElement(name);if(text!==undefined)n.textContent=text;return n;
}
const actualClick=(e:Event)=>e.isTrusted&&!document.hidden&&navigator.userActivation?.isActive===true;
const sameBinding=(a:Binding,b:Binding)=>a.scope===b.scope&&a.actor===b.actor&&a.epoch===b.epoch&&a.visit===b.visit;

/** Verify that a matching authentic app result advanced its presented
 * durable journal once; no movement/transport transition is inferred here. */
function chapterAdvance(before:DawnOwnCreekOrchardView,after:DawnOwnCreekOrchardView,r:DawnOwnCreekOrchardChapterReceipt|null):boolean{
  const a=before.chapter,b=after.chapter;
  if(!a||!b||!r||before.visit!==1||before.region!=='creek'||!equalDawnOwnCreekOrchardCrossings(before,after)||
     before.opening!==null||after.opening!==null||after.held!==null||
     b.seq!==a.seq+1||b.seq!==r.seq||b.digest!==r.digest||b.digest===a.digest)return false;
  const same=(x:unknown,y:unknown)=>JSON.stringify(x)===JSON.stringify(y);
  if(a.route!==null&&a.route!==b.route||a.downstream!==null&&!same(a.downstream,b.downstream)||
     a.intake!==null&&!same(a.intake,b.intake)||a.water!==null&&!same(a.water,b.water)||
     a.completed!==null&&!same(a.completed,b.completed))return false;
  if(!same(a.downstream,b.downstream)&&(r.action!=='observe-downstream'||b.downstream?.ref!==r.ref))return false;
  if(!same(a.intake,b.intake)&&(r.action!=='observe-intake'||b.intake?.ref!==r.ref))return false;
  if(a.route!==b.route&&r.action!=='choose-'+b.route)return false;
  if(a.axe!==b.axe&&(b.axe==='loaned'?r.action!=='borrow-workshop-axe':r.action!=='return-workshop-axe'&&
     (r.action!=='witness-nursery'||b.completed?.ref!==r.ref)))return false;
  if(a.fit!==b.fit&&(b.fit==='rope'?r.action!=='fit-rope':b.fit==='stone'?r.action!=='fit-stone':r.action!=='release-fit'))return false;
  if(a.parcel!==b.parcel&&(b.parcel==='sealed'?r.action!=='take-post':b.parcel==='stamped'?r.action!=='stamp-post':
      b.parcel==='received'?r.action!=='receive-post':r.action!=='return-post'))return false;
  if(a.shore!==b.shore){
    const valid=b.shore==='surveyed'?r.action==='survey-beaver':b.shore==='offered'?r.action==='offer-rack':
      b.shore===null?r.action==='release-rack'&&a.shore==='offered':
      b.shore==='relocated'?r.action==='observe-beaver-relocated'&&a.shore==='home':false;
    if(!valid)return false;
  }
  if(r.action==='observe-beaver-relocated'&&(a.shore!=='home'||b.shore!=='relocated'))return false;
  if(!same(a.water,b.water)&&(r.action!=='repair-water'&&r.action!=='courier-water'&&r.action!=='ecology-water'||
     b.water?.ref!==r.ref))return false;
  if(!same(a.completed,b.completed)&&(r.action!=='witness-nursery'||b.completed?.ref!==r.ref))return false;
  return true;
}

export function mountOriginalDawnCreekOrchardPhone(root:HTMLElement,path:string,format:typeof DAWN_OWN_CREEK_ORCHARD_FORMAT):()=>void{
  const page=window.location,origin=page.origin,pagePath=page.pathname;
  if(!window.isSecureContext||window.top!==window||page.protocol!=='https:'||!route.exec(pagePath)||
     route.exec(pagePath)?.[0]!==pagePath||page.search||page.hash||path!==pagePath+'/socket'||format!==DAWN_OWN_CREEK_ORCHARD_FORMAT)
    throw Error('Explicit selected Dawn Creek–Orchard @5 page required');
  const url=new URL(path,origin);url.protocol='wss:';
  const cache=(scope:string)=>'r2-own-dawn-creek-orchard-pending@5:'+pagePath+':'+scope;
  let disposed=false,cacheBad=false,readOnlyStale=false,socket:WebSocket|null=null,bound:Binding|null=null,view:DawnOwnCreekOrchardView|null=null,
    seq=0,pending:Pending|null=null,saved:Saved|null=null,alarm:number|undefined,poll:number|undefined,retiring=false,
    handoffFrom:DawnOwnCreekOrchardCrossingReceipt|null=null,seenIdentity:Pick<Binding,'scope'|'actor'>|null=null;
  let banner='手动连接本人新选档。不会自动行动、过界或补发原号。';
  const atPage=()=>!disposed&&root.isConnected&&window.location.origin===origin&&window.location.pathname===pagePath&&
    !window.location.search&&!window.location.hash;
  const current=()=>atPage()&&!retiring&&socket?.readyState===WebSocket.OPEN&&bound!==null?view:null;
  const open=(v:DawnOwnCreekOrchardView)=>current()===v&&!pending&&!saved&&!v.held&&!cacheBad&&!readOnlyStale;
  const clearAlarm=()=>{if(alarm!==undefined){window.clearTimeout(alarm);alarm=undefined;}};
  const clearPoll=()=>{if(poll!==undefined){window.clearTimeout(poll);poll=undefined;}};
  const waiting=(v:DawnOwnCreekOrchardView|null)=>v?.opening?.officeWait==='waiting'||v?.opening?.officeWait==='priming';
  function pollWhileWaiting(){
    clearPoll();
    if(!waiting(current()))return;
    poll=window.setTimeout(()=>{
      poll=undefined;
      if(!waiting(current()))return;
      if(!pending&&!document.hidden)send({kind:'view'});
      else pollWhileWaiting();
    },2500);
  }
  function load(b:Binding){
    saved=null;cacheBad=false;
    try{
      const raw=sessionStorage.getItem(cache(b.scope));
      if(raw===null)return;
      const x=stored(JSON.parse(raw));
      if(!x||x.scope!==b.scope||x.actor!==b.actor){cacheBad=true;return;}
      saved=x;
    }catch{cacheBad=true;}
  }
  function keep(a:DawnOwnCreekOrchardAttempt,b:Binding):boolean{
    try{
      const k=cache(b.scope),s=Object.freeze({scope:b.scope,actor:b.actor,...a});
      if(sessionStorage.getItem(k)!==null)return false;
      const raw=JSON.stringify(s);
      sessionStorage.setItem(k,raw);
      if(sessionStorage.getItem(k)!==raw)return false;
      saved=s;return true;
    }catch{return false;}
  }
  function erase(a:DawnOwnCreekOrchardAttempt):boolean{
    if(!saved)return true;
    const s=saved;
    if(!equalDawnOwnCreekOrchardAttempt(s,a))return false;
    try{
      const k=cache(s.scope),raw=sessionStorage.getItem(k),x=raw===null?null:stored(JSON.parse(raw));
      if(!x||x.scope!==s.scope||x.actor!==s.actor||!equalDawnOwnCreekOrchardAttempt(x,s))return false;
      sessionStorage.removeItem(k);
      if(sessionStorage.getItem(k)!==null)return false;
      saved=null;return true;
    }catch{return false;}
  }
  function bye(message:string){
    banner=message;retiring=true;clearAlarm();clearPoll();view=null;pending=null;
    const s=socket;
    if(s)try{s.close();}catch{/* No native close proof in the browser. */}
    render();
  }
  function button(label:string,run:()=>void,enabled=true){
    const b=node('button',label);b.type='button';b.disabled=!enabled;
    b.addEventListener('click',e=>{if(atPage()&&actualClick(e))run();});return b;
  }
  function send(ask:Ask):boolean{
    const b=bound,v=current(),s=socket;
    if(!b||!v||!s||pending||s.bufferedAmount!==0||seq===0xffff_ffff)return false;
    const next=seq+1;
    const raw=JSON.stringify({type:DAWN_OWN_CREEK_ORCHARD_INPUT,epoch:b.epoch,visit:b.visit,seq:next,...ask});
    if(!readDawnOwnCreekOrchardInput(raw))return false;
    seq=next;pending={seq:next,ask,before:v};
    clearAlarm();alarm=window.setTimeout(()=>{
      if(socket===s&&pending?.seq===next)
        bye(saved?'本次原号仍待核，不会补发。原连接关闭后请手动接回。':'原连接未确认；请关闭后手动接回。');
    },15000);
    try{s.send(raw);}catch{
      bye('请求结果未确认；保留可能的原号，不会补发。');return false;
    }
    render();return true;
  }
  function act(v:DawnOwnCreekOrchardView,offer:DawnOwnCreekOrchardOffer,report?:Readonly<{aWet:boolean;bWet:boolean}>){
    const b=bound;
    if(!b||!open(v)||!v.offers.includes(offer)||!socket||socket.bufferedAmount!==0)return;
    const ref=crypto.randomUUID();
    if(offer.op==='report-at-office'&&!report)return;
    const command=readDawnOwnCreekOrchardCommand(offer.op==='report-at-office'?{op:offer.op,ref,
      aWet:report?.aWet===true,bWet:report?.bWet===true}:{op:offer.op,ref});
    if(!command)return;
    if(!keep({command,attemptEpoch:b.epoch},b)){cacheBad=true;render();return;}
    banner='只发送这一笔本人原号；结果不明不会补发。';
    if(!send({kind:'act',command,offer:offer.offer}))render();
  }
  function readExact(v:DawnOwnCreekOrchardView,a:DawnOwnCreekOrchardAttempt){
    if(current()!==v||pending||cacheBad||saved&&!equalDawnOwnCreekOrchardAttempt(saved,a)||
       v.held&&!equalDawnOwnCreekOrchardAttempt(v.held,a))return;
    send({kind:'check',command:a.command,attemptEpoch:a.attemptEpoch});
  }
  const readCross=(v:DawnOwnCreekOrchardView,r:DawnOwnCreekOrchardCrossingReceipt)=>
    readExact(v,{command:{op:r.action,ref:r.ref},attemptEpoch:r.attemptEpoch});
  function render(){
    if(!atPage())return;
    const v=current(),panel=node('section');
    panel.append(node('h1','晨曦 · 双叉溪湾 · 果园河原｜本人首趟'));
    const status=node('p',banner);
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');panel.append(status);
    panel.append(button('手动连接当前本人地点',connect,socket===null));
    if(!v){root.replaceChildren(panel);return;}
    const p=(s:string)=>panel.append(node('p',s));
    const place=v.region==='creek'?'双叉溪湾':v.region==='orchard'?'果园河原':'晨曦镇';
    p(place+'｜访次 '+v.visit+(readOnlyStale?'｜仅上次核过，当前未确认：':'｜原生脚位 ')+
      Math.floor(v.x)+','+Math.floor(v.y)+(readOnlyStale?'。':'｜当地帧 '+v.frame+'。'));
    if(!readOnlyStale){
      if(v.region==='creek'){
        if(v.visit===1)p('原地标：F 下游刻尺 (24,32)，I 入水口 (54,10)，苗圃 (61,48)，W0 回镇 (0,34)。北门 (88,0) 只在本人章末已记后可走。');
        else p('你已原门从河原回到溪湾。本选档不重做溪湾章；原 W0 (0,34) 可原路返回晨曦。');
      }else if(v.region==='orchard'){
        p('真实到达河原高岸。本档仅许可这次本人到达与原路返回；不开放河原地块劳作或后续交通。原返回脚 G (4,16)。');
      }else if(v.visit===2)p('此次已由溪湾直接撤回晨曦。没有河原到达记录，也不会重新开一趟。');
      else if(v.visit===4)p('四次原过界均已记，已真实返回晨曦。本档不会再次开启首趟。');
    }
    const ch=v.chapter;
    if(ch){
      const history=v.region!=='creek'||v.visit!==1||readOnlyStale;
      const title=history?'溪湾本人原账（只读）':'溪湾本人章';
      panel.append(node('h2',title));
      const routeLabel=ch.route==='repair'?'D1 工坊修渠':ch.route==='courier'?'D2 邮路送件':ch.route==='ecology'?'D3 河狸筑岸':'未选定';
      p('已选路线：'+routeLabel+'。'+(ch.route?'':'先亲读两处原水线，再任选一条原路线。'));
      p(ch.downstream?'F 下游实读：居民支线 '+ch.downstream.values[0]+'，苗圃支线 '+ch.downstream.values[1]+'。':'F 下游尚无本人原读据。');
      p(ch.intake?'I 入水口实读：进水 '+ch.intake.values[0]+'，分流 '+ch.intake.values[1]+'。':'I 入水口尚无本人原读据。');
      if(ch.axe)p('账内有本地斧具借用记录，不是背包物品，也不证明本连接仍可用。');
      if(ch.fit)p(ch.fit==='rope'?'本人留有两板与原绳的装合记录。':'本人留有两板与两份原石的装合记录。');
      if(ch.parcel)p(ch.parcel==='sealed'?'已领原封件。':ch.parcel==='stamped'?'原检查站已核同一件。':'原站方已实收同一件。');
      if(ch.shore)p(ch.shore==='surveyed'?'本人已核原成体河狸与巢口。':ch.shore==='offered'?
        '本人实际原料已备到原枝架，尚不能当作河狸完成。':ch.shore==='carrying'?
        '原成体已实际拾取同一批原准备件；尚未交托。':ch.shore==='deposited'?
        '原成体实际已交同一批，尚待返巢。':ch.shore==='home'?
        '原成体已实际返巢；还须本人亲到原观察点确认。':'本人已实读同一成体原动作和返巢。');
      if(ch.water)p('原首水已入本人账：分流 '+ch.water.split+'，居民 '+ch.water.homes+'，苗圃 '+ch.water.nursery+'。');
      if(ch.completed)p('已收本人原苗圃见证并记溪湾章末。这不是公共通行权。');
      else if(ch.water&&!history)p('还需到原苗圃南岸干脚亲自见证；首水本身不等于完章。');
    }
    const hold=v.held??saved,enabled=open(v);
    if(cacheBad)p('本页无法核对浏览器保留的本人原号；不发送新动作。');
    if(hold){
      if(saved&&v.held&&!equalDawnOwnCreekOrchardAttempt(saved,v.held))p('原生待核与浏览器原号不一致，不补发。');
      else panel.append(button('只查这个本人原号',()=>readExact(v,hold),!pending&&!cacheBad));
    }else{
      for(const receipt of v.crossings)
        panel.append(button('只查原回执：'+labels[receipt.action],()=>readCross(v,receipt),enabled));
    }
    if(v.opening){
      const o=v.opening;
      for(const [name,r] of [['A 桶脚低槽',o.a],['B 喷泉东南槽',o.b]] as const)
        p(r?name+'：实读 '+r.amount+' 毫格，刻线 '+r.threshold+'，'+(r.wet?'已湿。':'未湿。'):name+'：尚无本人实读。');
      if(o.office)p('原公所已实收本人两条读据。');
      if(o.postal.firstShiftComplete)p('原外圈站方已实收本人唯一原封笺。');
      else if(o.postal.custody==='owner')p('本人持有唯一原封笺，请手动交原外圈站方或退回原邮站。');
      else if(o.postal.custody==='dispatch')p('原邮站留存已退的同一封笺。');
      if(o.returnBookmark.bookmark)p('本人本地书签已记。还要亲自走到真正原西门（2,12）才可能手动过界。');
      else if(o.returnBookmark.lamp)p('已核原归灯地标；可到原西门牌（4,12）自记书签。地标读据不证明点亮。');
      if(o.officeWait==='available')panel.append(button('在原公所等候',()=>{if(open(v))send({kind:'wait-office'});},enabled));
      if(waiting(v))panel.append(button('结束本人等候',()=>{if(open(v))send({kind:'cancel-office-wait'});},enabled));
    }
    for(const [dir,label] of [['north','北'],['east','东'],['south','南'],['west','西']] as const)
      panel.append(button(label,()=>{if(open(v)&&v.move)send({kind:'move',direction:dir});},enabled&&v.move));
    panel.append(button('核本人当前位置和账',()=>{if(current()===v&&!pending&&!readOnlyStale)send({kind:'view'});},!pending&&!readOnlyStale));
    for(const o of v.offers){
      if(o.op!=='report-at-office'){
        panel.append(button(labels[o.op],()=>act(v,o),enabled));continue;
      }
      const report=node('fieldset'),legend=node('legend','本人依原读据手选湿干');
      report.append(legend);
      for(const aWet of [false,true])for(const bWet of [false,true])
        report.append(button('A '+(aWet?'湿':'干')+'／B '+(bWet?'湿':'干'),()=>act(v,o,{aWet,bWet}),enabled));
      panel.append(report);
    }
    root.replaceChildren(panel);
  }
  function connect(){
    if(socket||!atPage())return;
    let s:WebSocket;
    try{s=new WebSocket(url.href);}catch{banner='未能连接本人档。';render();return;}
    socket=s;bound=null;view=null;pending=null;seq=0;retiring=false;readOnlyStale=false;
    banner='正在同一私有服务核实本人真实选档。';render();
    s.onopen=e=>{
      if(e.isTrusted&&atPage()&&socket===s&&!retiring){
        const raw=JSON.stringify({type:DAWN_OWN_CREEK_ORCHARD_INPUT,kind:'hello'});
        clearAlarm();alarm=window.setTimeout(()=>{if(socket===s&&!bound)bye('未能确认本人访次；请手动接回。');},15000);
        try{s.send(raw);}catch{bye('本人连接未确认；不会自动连接。');}
      }
    };
    s.onmessage=e=>{
      if(!e.isTrusted||!atPage()||socket!==s||retiring)return;
      const m=readDawnOwnCreekOrchardOutput(e.data);
      if(!m){bye('本人回应未核，不重发。');return;}
      const b:Binding=Object.freeze({scope:m.scope,actor:m.actor,visit:m.visit,epoch:m.epoch});
      if(!bound){
        if(m.kind!=='welcome'||seenIdentity&&(seenIdentity.scope!==b.scope||seenIdentity.actor!==b.actor)||
           handoffFrom&&(m.visit!==handoffFrom.toVisit||m.view.region!==handoffFrom.toRegion||
            !sameDawnOwnCreekOrchardCrossingReceipt(handoffFrom,m.view.crossings[handoffFrom.fromVisit]))){
          bye('尚无到达这一本人访次的确切开场证明。');return;
        }
        clearAlarm();seenIdentity=b;bound=b;view=m.view;load(b);
        banner=saved?'本人原号待核；请只查原号。':'已确认当前本人接回与原生脚位。';render();pollWhileWaiting();return;
      }
      if(!sameBinding(bound,b)||!pending||pending.seq!==m.seq){bye('这不是当前本人回应；不补发。');return;}
      const q=pending;clearAlarm();
      if(m.kind==='handoff'){
        if(q.ask.kind!=='act'||!saved||!isDawnOwnCreekOrchardCrossingCommand(q.ask.command)||
           !dawnOwnCreekOrchardReceiptMatches(m.receipt,saved)||m.receipt.fromRegion!==q.before.region||
           !equalDawnOwnCreekOrchardAttempt(saved,{command:q.ask.command,attemptEpoch:b.epoch})){
          bye('过界回执未核；不会重做。');return;
        }
        handoffFrom=m.receipt;
        // Let the server retire its exact old peer. No new socket is opened
        // here and this receipt alone does not display a new live body.
        banner='已收到本人原过界回执。等待原连接真实关闭，再手动接回核原号。';
        retiring=true;view=null;pending=null;clearPoll();render();return;
      }
      if(m.kind==='wait'||m.kind==='welcome'){bye('原生读回尚未核实；不补发。');return;}
      if(m.kind==='view'){
        const nativePhase=saved===null&&(q.ask.kind==='move'||q.ask.kind==='view')&&
          dawnOwnCreekOrchardNativeCheckpointProgress(q.before,m.view,q.ask.kind==='move'?1:3);
        if(q.ask.kind==='act'||q.ask.kind==='check'||m.view.frame<q.before.frame||
           !equalDawnOwnCreekOrchardProgress(q.before,m.view)&&!nativePhase){
          bye('当前本人记录未能与请求相互核对。');return;
        }
        if(nativePhase)banner='原保护成体河狸的本地实际工作阶段已记。尚不是本人章末。';
        pending=null;view=m.view;readOnlyStale=false;render();pollWhileWaiting();return;
      }
      if((q.ask.kind!=='act'&&q.ask.kind!=='check')||!equalDawnOwnCreekOrchardAttempt(m,{
           command:q.ask.command,attemptEpoch:q.ask.kind==='act'?b.epoch:q.ask.attemptEpoch})){
        bye('本人原号或尝试代次不一致；不重发。');return;
      }
      if(m.outcome==='unconfirmed'){
        if(!m.view||m.view.frame<q.before.frame||!equalDawnOwnCreekOrchardProgress(q.before,m.view)){
          if(!saved||!equalDawnOwnCreekOrchardAttempt(saved,m)){bye('结果待核；不会重做。');return;}
          // Without matching current proof, keep this C/H only for an exact
          // read-back. The previous view is explicitly not a live position.
          pending=null;view=q.before;readOnlyStale=true;clearPoll();
          banner='当前位置尚未确认；本连接仅可核对这一本人原号，不补发。';render();return;
        }
        banner='本次仍待核；只可查询本人原号。';
        pending=null;view=m.view;render();return;
      }
      const next=m.view,checked=q.ask.kind==='check';
      if(!next&&checked&&m.outcome==='historical'&&
        (m.crossingReceipt!==null||m.chapterReceipt!==null)&&dawnOwnCreekOrchardReceiptMatches(m.crossingReceipt??m.chapterReceipt,m)){
        readOnlyStale=true;pending=null;
        banner='已只读核对本人原回执；当前位置和写入仍未确认，不重做或清除原号。';
        render();return;
      }
      if(checked&&m.outcome==='historical'&&next?.held){
        if(!equalDawnOwnCreekOrchardAttempt(next.held,m)){bye('原生待核号不一致，不再发送。');return;}
        pending=null;view=q.before;readOnlyStale=true;clearPoll();
        banner='已只读核到原回执；当前原生待核仍未清，不重做或清除原号。';render();return;
      }
      if(!next||next.frame<q.before.frame||(checked?m.outcome!=='historical'&&m.outcome!=='not-run':
        m.outcome!=='committed'&&m.outcome!=='not-run')){
        bye('真实结果未能核对；不再发送。');return;
      }
      let consistent=equalDawnOwnCreekOrchardProgress(q.before,next);
      if((m.outcome==='committed'||checked&&m.outcome==='historical'&&!consistent)&&q.before.opening&&next.opening&&
         !isDawnOwnCreekOrchardCrossingCommand(m.command)&&!isDawnOwnCreekOrchardChapterCommand(m.command)){
        const c=m.command,a=q.before.opening,d=next.opening;
        consistent=isDawnOwnBookmarkCommand(c)?dawnOwnBookmarkSingleCommit(a,d,c,m.attemptEpoch,m.bookmarkReceipt):
          isDawnOwnPostalCommand(c)?equalDawnOwnBookmarkProgress(a.returnBookmark,d.returnBookmark)&&
            dawnOwnPostalSingleCommit(a,d,c,m.attemptEpoch,m.postalReceipt):
          equalDawnOwnBookmarkProgress(a.returnBookmark,d.returnBookmark)&&
            equalDawnOwnPostalProgress(a.postal,d.postal)&&dawnOwnWaterSingleCommit(a,d,c,m.attemptEpoch);
      }
      if((m.outcome==='committed'||checked&&m.outcome==='historical'&&!consistent)&&
         isDawnOwnCreekOrchardChapterCommand(m.command)){
        consistent=chapterAdvance(q.before,next,m.chapterReceipt);
      }
      if(!consistent||!erase(m)){cacheBad=true;bye('本人原记录或保留原号不能核对；不会重做。');return;}
      if(m.crossingReceipt&&sameDawnOwnCreekOrchardCrossingReceipt(m.crossingReceipt,handoffFrom))handoffFrom=null;
      banner=m.outcome==='not-run'?'这一原号确定未执行。':
        m.outcome==='historical'?'已核本人原号。这次只查，不重做。':'本人原动作已完成并核对。';
      pending=null;view=next;readOnlyStale=false;render();pollWhileWaiting();
    };
    s.onerror=e=>{if(e.isTrusted&&socket===s&&!retiring)bye('连接结果未确认；不自动重接或重做。');};
    s.onclose=e=>{
      if(!e.isTrusted||socket!==s)return;
      socket=null;bound=null;view=null;pending=null;clearAlarm();clearPoll();retiring=false;
      banner=handoffFrom?'原浏览连接已关。请手动接回，再查看本人原号。':
        saved?'连接已关，原号仍待核；请手动接回。':'连接已关。可手动接回本人原档。';render();
    };
  }
  const dispose=()=>{
    if(disposed)return;
    disposed=true;clearAlarm();clearPoll();
    const s=socket;socket=null;bound=null;view=null;pending=null;
    if(s){s.onopen=null;s.onmessage=null;s.onerror=null;s.onclose=null;try{s.close();}catch{/* Native side checks C. */}}
  };
  window.addEventListener('pagehide',e=>{if(e.isTrusted)dispose();});
  window.addEventListener('pageshow',e=>{
    if(!e.isTrusted||!e.persisted||!disposed||!root.isConnected)return;
    const b=node('button','重新读取本人私有入口');b.type='button';b.addEventListener('click',ev=>{
      if(actualClick(ev)&&window.location.origin===origin&&window.location.pathname===pagePath)window.location.reload();
    });
    root.replaceChildren(b);
  });
  render();return dispose;
}

if(typeof document!=='undefined'){
  const root=document.getElementById('original-dawn-creek-orchard-root');
  if(root instanceof HTMLElement&&root.tagName==='MAIN'&&root.dataset.format===DAWN_OWN_CREEK_ORCHARD_FORMAT&&
     typeof root.dataset.socket==='string'&&Object.keys(root.dataset).length===2)
    mountOriginalDawnCreekOrchardPhone(root,root.dataset.socket,DAWN_OWN_CREEK_ORCHARD_FORMAT);
}
