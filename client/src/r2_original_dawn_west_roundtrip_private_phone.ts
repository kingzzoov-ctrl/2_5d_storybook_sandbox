/** Explicit browser face for the new selected @4 file. This presentation
 * never supplies coordinates, a destination, account identity or file choice.
 * Crossing, reconnecting and every native action require a separate click. */
import {
  DAWN_OWN_WEST_FORMAT,DAWN_OWN_WEST_INPUT,dawnOwnWestReceiptMatches,equalDawnOwnWestAttempt,
  equalDawnOwnWestProgress,isDawnOwnWestCommand,readDawnOwnWestAttempt,readDawnOwnWestCommand,readDawnOwnWestInput,
  readDawnOwnWestOutput,sameDawnOwnWestReceipt,
  type DawnOwnWestAttempt,type DawnOwnWestOffer,type DawnOwnWestReceipt,
  type DawnOwnWestSelectedCommand,type DawnOwnWestSelectedOp,type DawnOwnWestView,type DawnOwnWestVisit,
} from '../../shared/types/r2_original_dawn_west_roundtrip_private_play.ts';
import {
  dawnOwnBookmarkSingleCommit,dawnOwnPostalSingleCommit,dawnOwnWaterSingleCommit,dawnOwnWaterActor,dawnOwnWaterScope,
  equalDawnOwnBookmarkProgress,equalDawnOwnPostalProgress,equalDawnOwnWaterProgress,isDawnOwnBookmarkCommand,isDawnOwnPostalCommand,
  type DawnOwnWaterDirection,
} from '../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';

type Binding=Readonly<{scope:string;actor:string;epoch:string;visit:DawnOwnWestVisit}>;
type Saved=DawnOwnWestAttempt&Readonly<{scope:string;actor:string}>;
type Ask=Readonly<
  {kind:'view'|'wait-office'|'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
  {kind:'act';command:DawnOwnWestSelectedCommand;offer:string}|
  {kind:'check';command:DawnOwnWestSelectedCommand;attemptEpoch:string}
>;
type Pending=Readonly<{seq:number;ask:Ask;before:DawnOwnWestView}>;
const labels:Readonly<Record<DawnOwnWestSelectedOp,string>>=Object.freeze({
  'read-a':'亲读 A 桶脚低槽','read-b':'亲读 B 喷泉东南槽','report-at-office':'到原公所报告两条实读',
  'choose-postal':'亲选原邮班','take-postal':'领本人的原封笺','deliver-postal':'本人交同一封笺',
  'return-postal':'本人退回未交原封笺','read-lamp':'亲核原归灯地标','keep-bookmark':'自记西门本地书签',
  'depart-west':'亲自从原西门过界到双叉溪湾','return-west':'亲自从溪湾 W0 原路回晨曦',
});
const route=/^\/r2\/dawn-west-roundtrip\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const stored=(x:unknown):Saved|null=>{
  if(!x||typeof x!=='object'||Object.getPrototypeOf(x)!==Object.prototype)return null;
  const p=x as Record<string,unknown>;
  if(Object.keys(p).length!==4||!dawnOwnWaterScope(p.scope)||!dawnOwnWaterActor(p.actor))return null;
  const a=readDawnOwnWestAttempt({command:p.command,attemptEpoch:p.attemptEpoch});
  return a?Object.freeze({scope:p.scope,actor:p.actor,...a}):null;
};
function node<K extends keyof HTMLElementTagNameMap>(name:K,text?:string){
  const n=document.createElement(name);if(text!==undefined)n.textContent=text;return n;
}
const actualClick=(e:Event)=>e.isTrusted&&!document.hidden&&navigator.userActivation?.isActive===true;
const sameBinding=(a:Binding,b:Binding)=>a.scope===b.scope&&a.actor===b.actor&&a.epoch===b.epoch&&a.visit===b.visit;

export function mountOriginalDawnWestRoundtripPhone(root:HTMLElement,path:string,format:typeof DAWN_OWN_WEST_FORMAT):()=>void{
  const page=window.location,origin=page.origin,pagePath=page.pathname;
  if(!window.isSecureContext||window.top!==window||page.protocol!=='https:'||!route.exec(pagePath)||
     route.exec(pagePath)?.[0]!==pagePath||page.search||page.hash||path!==pagePath+'/socket'||format!==DAWN_OWN_WEST_FORMAT)
    throw Error('Explicit selected Dawn WEST @4 page required');
  const url=new URL(path,origin);url.protocol='wss:';
  const cache=(scope:string)=>'r2-own-dawn-west-pending@4:'+pagePath+':'+scope;
  let disposed=false,cacheBad=false,readOnlyStale=false,socket:WebSocket|null=null,bound:Binding|null=null,view:DawnOwnWestView|null=null,
    seq=0,pending:Pending|null=null,saved:Saved|null=null,alarm:number|undefined,poll:number|undefined,retiring=false,
    handoffFrom:DawnOwnWestReceipt|null=null,seenIdentity:Pick<Binding,'scope'|'actor'>|null=null;
  let banner='手动连接本人新选档。不会自动出镇或回镇。';
  const atPage=()=>!disposed&&root.isConnected&&window.location.origin===origin&&window.location.pathname===pagePath&&
    !window.location.search&&!window.location.hash;
  const current=()=>atPage()&&!retiring&&socket?.readyState===WebSocket.OPEN&&bound!==null?view:null;
  const open=(v:DawnOwnWestView)=>current()===v&&!pending&&!saved&&!v.held&&!cacheBad&&!readOnlyStale;
  const clearAlarm=()=>{if(alarm!==undefined){window.clearTimeout(alarm);alarm=undefined;}};
  const clearPoll=()=>{if(poll!==undefined){window.clearTimeout(poll);poll=undefined;}};
  const waiting=(v:DawnOwnWestView|null)=>v?.opening?.officeWait==='waiting'||v?.opening?.officeWait==='priming';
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
  function keep(a:DawnOwnWestAttempt,b:Binding):boolean{
    try{
      const k=cache(b.scope),s=Object.freeze({scope:b.scope,actor:b.actor,...a});
      if(sessionStorage.getItem(k)!==null)return false;
      const raw=JSON.stringify(s);
      sessionStorage.setItem(k,raw);
      if(sessionStorage.getItem(k)!==raw)return false;
      saved=s;return true;
    }catch{return false;}
  }
  function erase(a:DawnOwnWestAttempt):boolean{
    if(!saved)return true;
    const s=saved;
    if(!equalDawnOwnWestAttempt(s,a))return false;
    try{
      const k=cache(s.scope),raw=sessionStorage.getItem(k),x=raw===null?null:stored(JSON.parse(raw));
      if(!x||x.scope!==s.scope||x.actor!==s.actor||!equalDawnOwnWestAttempt(x,s))return false;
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
    const raw=JSON.stringify({type:DAWN_OWN_WEST_INPUT,epoch:b.epoch,visit:b.visit,seq:next,...ask});
    if(!readDawnOwnWestInput(raw))return false;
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
  function act(v:DawnOwnWestView,offer:DawnOwnWestOffer,report?:Readonly<{aWet:boolean;bWet:boolean}>){
    const b=bound;
    if(!b||!open(v)||!v.offers.includes(offer)||!socket||socket.bufferedAmount!==0)return;
    const ref=crypto.randomUUID();
    if(offer.op==='report-at-office'&&!report)return;
    const command=readDawnOwnWestCommand(offer.op==='report-at-office'?{op:offer.op,ref,
      aWet:report?.aWet===true,bWet:report?.bWet===true}:{op:offer.op,ref});
    if(!command)return;
    if(!keep({command,attemptEpoch:b.epoch},b)){cacheBad=true;render();return;}
    banner='只发送这一笔本人原号；结果不明不会补发。';
    if(!send({kind:'act',command,offer:offer.offer}))render();
  }
  function readExact(v:DawnOwnWestView,a:DawnOwnWestAttempt){
    if(current()!==v||pending||cacheBad||saved&&!equalDawnOwnWestAttempt(saved,a)||
       v.held&&!equalDawnOwnWestAttempt(v.held,a))return;
    send({kind:'check',command:a.command,attemptEpoch:a.attemptEpoch});
  }
  const readCross=(v:DawnOwnWestView,r:DawnOwnWestReceipt)=>
    readExact(v,{command:{op:r.action,ref:r.ref},attemptEpoch:r.attemptEpoch});
  function render(){
    if(!atPage())return;
    const v=current(),panel=node('section');
    panel.append(node('h1','晨曦 ↔ 双叉溪湾 · 本人首趟原路往返'));
    const status=node('p',banner);
    status.setAttribute('role','status');status.setAttribute('aria-live','polite');panel.append(status);
    panel.append(button('手动连接当前本人地点',connect,socket===null));
    if(!v){root.replaceChildren(panel);return;}
    const p=(s:string)=>panel.append(node('p',s));
    p((v.visit===1?'双叉溪湾':v.visit===2?'晨曦镇 · 已原路返回':'晨曦镇 · 尚未出镇')+
      (readOnlyStale?'｜上次核过的脚位，当前未确认：':'｜本人原生脚位 ')+Math.floor(v.x)+','+Math.floor(v.y)+'。');
    if(v.visit===1)p('可行走至原返程脚 W0（0,34）。本档不开放溪湾其他任务、道具或路线。');
    if(v.visit===2)p('本档首趟往返已记录；不会再开放第二趟。');
    const hold=v.held??saved,enabled=open(v);
    if(cacheBad)p('本页无法核对浏览器保留的本人原号；不发送新动作。');
    if(hold){
      if(saved&&v.held&&!equalDawnOwnWestAttempt(saved,v.held))p('原生待核与浏览器原号不一致，不补发。');
      else panel.append(button('只查这个本人原号',()=>readExact(v,hold),!pending&&!cacheBad));
    }else{
      if(v.outbound)panel.append(button('只查本人去程回执',()=>readCross(v,v.outbound!),enabled));
      if(v.returning)panel.append(button('只查本人返程回执',()=>readCross(v,v.returning!),enabled));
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
        const raw=JSON.stringify({type:DAWN_OWN_WEST_INPUT,kind:'hello'});
        clearAlarm();alarm=window.setTimeout(()=>{if(socket===s&&!bound)bye('未能确认本人访次；请手动接回。');},15000);
        try{s.send(raw);}catch{bye('本人连接未确认；不会自动连接。');}
      }
    };
    s.onmessage=e=>{
      if(!e.isTrusted||!atPage()||socket!==s||retiring)return;
      const m=readDawnOwnWestOutput(e.data);
      if(!m){bye('本人回应未核，不重发。');return;}
      const b:Binding=Object.freeze({scope:m.scope,actor:m.actor,visit:m.visit,epoch:m.epoch});
      if(!bound){
        if(m.kind!=='welcome'||seenIdentity&&(seenIdentity.scope!==b.scope||seenIdentity.actor!==b.actor)||
           handoffFrom&&(m.visit!==handoffFrom.toVisit||!sameDawnOwnWestReceipt(handoffFrom,
             handoffFrom.action==='depart-west'?m.view.outbound:m.view.returning))){
          bye('尚无到达这一本人访次的确切开场证明。');return;
        }
        clearAlarm();seenIdentity=b;bound=b;view=m.view;load(b);
        banner=saved?'本人原号待核；请只查原号。':'已确认当前本人接回与原生脚位。';render();pollWhileWaiting();return;
      }
      if(!sameBinding(bound,b)||!pending||pending.seq!==m.seq){bye('这不是当前本人回应；不补发。');return;}
      const q=pending;clearAlarm();
      if(m.kind==='handoff'){
        if(q.ask.kind!=='act'||!saved||!isDawnOwnWestCommand(q.ask.command)||
           !dawnOwnWestReceiptMatches(m.receipt,saved)||
           !equalDawnOwnWestAttempt(saved,{command:q.ask.command,attemptEpoch:b.epoch})){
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
        if(q.ask.kind==='act'||q.ask.kind==='check'||m.view.frame<q.before.frame||
           !equalDawnOwnWestProgress(q.before,m.view)){
          bye('当前本人记录未能与请求相互核对。');return;
        }
        pending=null;view=m.view;readOnlyStale=false;render();pollWhileWaiting();return;
      }
      if((q.ask.kind!=='act'&&q.ask.kind!=='check')||!equalDawnOwnWestAttempt(m,{
           command:q.ask.command,attemptEpoch:q.ask.kind==='act'?b.epoch:q.ask.attemptEpoch})){
        bye('本人原号或尝试代次不一致；不重发。');return;
      }
      if(m.outcome==='unconfirmed'){
        if(!m.view){
          if(!saved||!equalDawnOwnWestAttempt(saved,m)){bye('结果待核；不会重做。');return;}
          // Keep the actual present C/H only for a read-only exact CHECK.
          // The previous picture is not present position or a writer proof.
          pending=null;view=q.before;readOnlyStale=true;clearPoll();
          banner='当前位置尚未确认；本连接仅可核对这一本人原号，不补发。';render();return;
        }
        banner='本次仍待核；只可查询本人原号。';
        pending=null;view=m.view;render();return;
      }
      const next=m.view,checked=q.ask.kind==='check';
      if(!next&&checked&&m.outcome==='historical'&&m.westReceipt&&dawnOwnWestReceiptMatches(m.westReceipt,m)){
        readOnlyStale=true;pending=null;
        banner='已只读核对本人原回执；当前位置和写入仍未确认，不重做或清除原号。';
        render();return;
      }
      if(!next||next.frame<q.before.frame||(checked?m.outcome!=='historical'&&m.outcome!=='not-run':
        m.outcome!=='committed'&&m.outcome!=='not-run')){
        bye('真实结果未能核对；不再发送。');return;
      }
      let consistent=equalDawnOwnWestProgress(q.before,next);
      if((m.outcome==='committed'||checked&&m.outcome==='historical'&&!consistent)&&q.before.opening&&next.opening&&
         !isDawnOwnWestCommand(m.command)){
        const c=m.command,a=q.before.opening,d=next.opening;
        consistent=isDawnOwnBookmarkCommand(c)?dawnOwnBookmarkSingleCommit(a,d,c,m.attemptEpoch,m.bookmarkReceipt):
          isDawnOwnPostalCommand(c)?equalDawnOwnBookmarkProgress(a.returnBookmark,d.returnBookmark)&&
            dawnOwnPostalSingleCommit(a,d,c,m.attemptEpoch,m.postalReceipt):
          equalDawnOwnBookmarkProgress(a.returnBookmark,d.returnBookmark)&&
            equalDawnOwnPostalProgress(a.postal,d.postal)&&dawnOwnWaterSingleCommit(a,d,c,m.attemptEpoch);
      }
      if(!consistent||!erase(m)){cacheBad=true;bye('本人原记录或保留原号不能核对；不会重做。');return;}
      if(m.westReceipt&&sameDawnOwnWestReceipt(m.westReceipt,handoffFrom))handoffFrom=null;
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
  const root=document.getElementById('original-dawn-west-roundtrip-root');
  if(root instanceof HTMLElement&&root.tagName==='MAIN'&&root.dataset.format===DAWN_OWN_WEST_FORMAT&&
     typeof root.dataset.socket==='string'&&Object.keys(root.dataset).length===2)
    mountOriginalDawnWestRoundtripPhone(root,root.dataset.socket,DAWN_OWN_WEST_FORMAT);
}
