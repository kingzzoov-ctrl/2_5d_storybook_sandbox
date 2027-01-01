/** Explicit Windpass owner phone. Current view is not a role assignment;
 * the real server alone offers and commits original on-duty actions. */
import {
  WIND_SHIFT_ORDER_FORMAT,WIND_SHIFT_ORDER_INPUT,WIND_SHIFT_ORDER_ROUTE,
  readWindShiftOrderInput,readWindShiftOrderOutput,readWindShiftOrderHold,sameWindShiftOrderHold,windShiftOrderRef,
  type WindShiftOrderDirection,type WindShiftOrderHold,type WindShiftOrderOperation,
  type WindShiftOrderOffer,type WindShiftOrderView,type WindShiftOrderReceipt,
} from '../../shared/types/r2_original_wind_shift_order_private_play.ts';

type Bind=Readonly<{scope:string;actor:string;epoch:string}>;
type Ask=Readonly<{kind:'view'|'wait'|'cancel-wait'}|{kind:'move';direction:WindShiftOrderDirection}|
  {kind:'act';hold:WindShiftOrderHold;offer:string}|{kind:'check';hold:WindShiftOrderHold}>;
type Pending=Readonly<{seq:number;ask:Ask;before:WindShiftOrderView}>;
const labels:Readonly<Record<WindShiftOrderOperation,string>>=Object.freeze({
  'accept-order':'向在岗竹哨领本人原双栏班单','read-lower':'亲读下钟原栏','read-upper':'亲读上钟原栏',
  'submit-lower':'请下钟真实在岗人核签原下栏','submit-upper':'请上钟真实在岗人核签同单上栏',
  'verify-at-shelf':'回竹棚请竹哨核同一班单','record-lower-phase':'亲记下钟本次真实班相',
  'record-upper-phase':'亲记上钟本次真实班相','file-at-w8':'到 W8 由在岗绯衣核收同一原封',
});
const route=/^\/r2\/wind-shift-order\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const click=(e:Event)=>e.isTrusted&&!document.hidden&&navigator.userActivation?.isActive===true;
const rows=Object.freeze([['W0','18.5,55.5'],['竹棚 W1','22.5,43.5'],['歇脚处 W2','38.5,38.5'],
  ['原短坡 W3','39.5,27.5'],['下钟 W4','52.5,42.5'],['上钟 W5','58.5,20.5'],['遮风路末端 W8','70.5,13.5']] as const);
const n=<K extends keyof HTMLElementTagNameMap>(k:K,t?:string)=>{
  const q=document.createElement(k);if(t!==undefined)q.textContent=t;return q;
};
const sameProgress=(a:WindShiftOrderView,b:WindShiftOrderView)=>JSON.stringify(a.progress)===JSON.stringify(b.progress);
function exactAdvance(a:WindShiftOrderView,b:WindShiftOrderView,r:WindShiftOrderReceipt){
  const p=a.progress,q=b.progress;
  if(q.receiptCount!==p.receiptCount+1||r.seq!==q.receiptCount||b.held!==null||a.frame!==b.frame||
    a.x!==b.x||a.y!==b.y||b.waiting)return false;
  const next={...p,receiptCount:q.receiptCount};
  switch(r.op){
    case 'accept-order':if(p.order!=='none')return false;next.order='held';break;
    case 'read-lower':if(p.lowerRead||p.order!=='held')return false;next.lowerRead=true;break;
    case 'read-upper':if(p.upperRead||p.order!=='held')return false;next.upperRead=true;break;
    case 'submit-lower':if(!p.lowerRead||p.lowerSigned||p.order!=='held')return false;next.lowerSigned=true;break;
    case 'submit-upper':if(!p.upperRead||p.upperSigned||p.order!=='held')return false;next.upperSigned=true;break;
    case 'verify-at-shelf':if(!p.lowerSigned||!p.upperSigned||p.shelfVerified||p.order!=='held')return false;next.shelfVerified=true;break;
    case 'record-lower-phase':if(!p.shelfVerified||p.lowerPhase||p.order!=='held')return false;next.lowerPhase=true;break;
    case 'record-upper-phase':if(!p.shelfVerified||p.upperPhase||p.order!=='held')return false;next.upperPhase=true;break;
    case 'file-at-w8':if(!p.lowerPhase||!p.upperPhase||p.order!=='held')return false;next.order='filed';break;
  }
  return JSON.stringify(next)===JSON.stringify(q);
}
export function mountOriginalWindShiftOrderPhone(root:HTMLElement,path:string,format:typeof WIND_SHIFT_ORDER_FORMAT):()=>void{
  const page=location.pathname,origin=location.origin;
  if(!window.isSecureContext||window.top!==window||location.protocol!=='https:'||route.exec(page)?.[0]!==page||
    !page.startsWith(WIND_SHIFT_ORDER_ROUTE)||location.search||location.hash||path!==page+'/socket'||format!==WIND_SHIFT_ORDER_FORMAT)
    throw Error('Explicit original Windpass owner page required');
  const url=new URL(path,origin);url.protocol='wss:';
  let disposed=false,ws:WebSocket|null=null,bind:Bind|null=null,identity:Pick<Bind,'actor'|'scope'>|null=null,
      view:WindShiftOrderView|null=null,saved:WindShiftOrderHold|null=null,pending:Pending|null=null,
      seq=0,cacheBad=false,alarm:number|undefined,poll:number|undefined,
      pulse:number|undefined,press:Readonly<{pointer:number;direction:WindShiftOrderDirection}>|null=null;
  let banner='请本人手动接入已选私档。不会自动走路、签单或重发原号。';
  const atPage=()=>!disposed&&root.isConnected&&location.origin===origin&&location.pathname===page&&!location.search&&!location.hash;
  const live=()=>atPage()&&ws?.readyState===WebSocket.OPEN&&bind!==null?view:null;
  const can=(v:WindShiftOrderView)=>live()===v&&!pending&&!saved&&!v.held&&!cacheBad&&!document.hidden;
  const cache=(b:Bind)=>'r2-wind-shift-order-own-pending@1:'+page+':'+b.scope+':'+b.actor;
  function remember(a:WindShiftOrderHold,b:Bind){
    try{
      const s=JSON.stringify(a);sessionStorage.setItem(cache(b),s);
      if(sessionStorage.getItem(cache(b))!==s)throw Error('retained request storage unavailable');
      saved=a;return true;
    }catch{cacheBad=true;return false;}
  }
  function clear(a:WindShiftOrderHold,b:Bind){
    if(!saved||!sameWindShiftOrderHold(saved,a))return false;
    try{
      sessionStorage.removeItem(cache(b));if(sessionStorage.getItem(cache(b))!==null)throw Error('retained request not cleared');
      saved=null;return true;
    }catch{cacheBad=true;return false;}
  }
  function stopMove(){
    press=null;if(pulse!==undefined){clearInterval(pulse);pulse=undefined;}
  }
  function clearTimers(){
    stopMove();
    if(alarm!==undefined){window.clearTimeout(alarm);alarm=undefined;}
    if(poll!==undefined){window.clearTimeout(poll);poll=undefined;}
  }
  function lost(message:string){
    const s=ws;ws=null;bind=null;pending=null;clearTimers();banner=message;
    if(s&&s.readyState<WebSocket.CLOSING)s.close(1000,'owner session closed');
    render();
  }
  function render(){
    if(disposed||!root.isConnected)return;
    const v=live(),pageTitle=n('h1','绯樱风廊 · 本人班单');
    const status=n('p',banner);status.setAttribute('role','status');
    const stage=n('section');stage.setAttribute('aria-label','当前原生进度');
    const q=v?.progress;
    if(v){
      const minute=v.minute%60,h=Math.floor(v.minute/60);
      stage.append(n('p','本人真脚 '+v.x.toFixed(2)+', '+v.y.toFixed(2)+' · 场内第 '+(v.day+1)+' 日 '+
        String(h).padStart(2,'0')+':'+String(minute).padStart(2,'0')+' · 第 '+v.frame+' 帧'));
      if(v.sealed){
        const t=v.sealed,when=String(Math.floor(t.minute/60)).padStart(2,'0')+':'+String(t.minute%60).padStart(2,'0');
        stage.append(n('p','W8 原核收：第 '+String(t.day+1)+' 日 '+when+' · 原回执 '+t.ref+' · 第 '+String(t.seq)+' 条'));
      }
      if(v.duty)stage.append(n('p',v.duty.station+' · '+v.duty.person+(v.duty.onDuty?'实际在本岗':'本脚未核到当班本人')));
      if(q){
        stage.append(n('p',q.order==='filed'?'本人原封已本地核收，未发运。':q.order==='held'?'同一原班单归本人作业。':
          '尚未领本人原单。'));
        stage.append(n('p','下栏：'+(q.lowerSigned?'原签':q.lowerRead?'已亲读':'未读')+'；上栏：'+
          (q.upperSigned?'原签':q.upperRead?'已亲读':'未读')+'；竹棚复核：'+(q.shelfVerified?'已核':'未核')+
          '；独立班相：'+Number(q.lowerPhase)+' / '+Number(q.upperPhase)));
      }
    }
    const guide=n('details'),title=n('summary','原地标与站脚（非通行图）'),list=n('ul');
    for(const [key,at] of rows)list.append(n('li',key+'：'+at));
    guide.append(title,list,n('p','沿原岸和遮风路走；原封门不是入口。钟牌不替代实际到岗的受理人。'));
    const actions=n('section');actions.setAttribute('aria-label','本人当前可用操作');
    const act=(label:string,fn:()=>void,enabled=true)=>{
      const b=n('button',label);b.type='button';b.disabled=!enabled;
      b.addEventListener('click',e=>{if(click(e))fn();});actions.append(b);
    };
    if(!v)act('手动连接本人原选档',connect,!ws);
    else{
      if(saved||v.held){
        const a=saved??v.held;
        if(a)act('只查这一个原号：'+a.command.ref.slice(0,8),()=>send({kind:'check',hold:a}),!pending&&!cacheBad);
      }else if(v.waiting){
        act('停止现地等候',()=>send({kind:'cancel-wait'}),!pending);
      }else{
        for(const offer of v.offers)act(labels[offer.op],()=>choose(v,offer),can(v));
        if(v.duty&&!v.duty.onDuty)act('在当前脚点等真实班到',()=>send({kind:'wait'}),can(v));
        act('查看当前原生状态',()=>send({kind:'view'}),can(v));
      }
    }
    const nav=n('section');nav.setAttribute('aria-label','原生方向步行');
    for(const [d,label] of [['north','北 ↑'],['west','西 ←'],['south','南 ↓'],['east','东 →']] as const){
      const b=n('button',label);b.type='button';b.disabled=!v||!v.move||!!saved||!!v.held||cacheBad;
      b.addEventListener('pointerdown',e=>{
        if(!click(e)||e.button!==0||!e.isPrimary||press)return;
        const state=live();if(!state||!state.move||!can(state))return;
        e.preventDefault();
        const pid=e.pointerId;
        press=Object.freeze({pointer:pid,direction:d});
        // The document-level release guard survives replacing an offered view.
        send({kind:'move',direction:d});
        if(press)pulse=window.setInterval(()=>{
          const k=press,u=live();
          if(!k||k.pointer!==pid||!u||!u.move||document.hidden){stopMove();return;}
          if(can(u))send({kind:'move',direction:k.direction});
        },125);
      });
      b.addEventListener('click',e=>{
        const s=live();if(e.detail===0&&click(e)&&s&&s.move&&can(s))send({kind:'move',direction:d});
      });
      nav.append(b);
    }
    root.replaceChildren(pageTitle,status,stage,guide,actions,nav);
  }
  function finishWaitPoll(){
    if(poll!==undefined)window.clearTimeout(poll);
    poll=undefined;
    if(live()?.waiting&&!document.hidden)poll=window.setTimeout(()=>{
      poll=undefined;
      if(live()?.waiting&&!pending)send({kind:'view'});
      else finishWaitPoll();
    },1000);
  }
  function send(ask:Ask):boolean{
    const b=bind,s=ws,v=live();
    if(!b||!s||!v||pending||cacheBad||document.hidden||seq>=0xffff_ffff)return false;
    if(ask.kind==='act'){
      if(!can(v)||v.waiting||ask.hold.attemptEpoch!==b.epoch||!remember(ask.hold,b)){
        banner='原号未能保留，未提交。';render();return false;
      }
    }else if(ask.kind==='check'){
      if(saved&&!sameWindShiftOrderHold(saved,ask.hold)||v.held&&!sameWindShiftOrderHold(v.held,ask.hold))return false;
    }else if(ask.kind!=='view'&&(saved||v.held))return false;
    const h={type:WIND_SHIFT_ORDER_INPUT,epoch:b.epoch,seq:seq+1};
    const payload=ask.kind==='act'?{...h,kind:ask.kind,command:ask.hold.command,offer:ask.offer}:
      ask.kind==='check'?{...h,kind:ask.kind,hold:ask.hold}:ask.kind==='move'?{...h,kind:ask.kind,direction:ask.direction}:{...h,kind:ask.kind};
    const raw=JSON.stringify(payload);if(!readWindShiftOrderInput(raw)){lost('请求格式不匹配。原号只可回查。');return false;}
    pending=Object.freeze({seq:++seq,ask,before:v});
    try{s.send(raw);}catch{lost('连接未确认，原号只可回查。');return false;}
    alarm=window.setTimeout(()=>lost('响应未确认。请手动接回，在同档只查原号。'),6500);
    return true;
  }
  function choose(v:WindShiftOrderView,offer:WindShiftOrderOffer){
    const b=bind;
    if(!b||!can(v)||v.waiting||!v.offers.includes(offer)||typeof crypto.randomUUID!=='function')return;
    stopMove();
    let ref=crypto.randomUUID();while(ref===b.epoch||ref===offer.offer)ref=crypto.randomUUID();
    if(!windShiftOrderRef(ref))return;
    send({kind:'act',hold:Object.freeze({command:{op:offer.op,ref},attemptEpoch:b.epoch}),offer:offer.offer});
  }
  function onMessage(s:WebSocket,data:unknown){
    if(ws!==s||!atPage())return;
    const m=readWindShiftOrderOutput(data);
    if(!m){lost('回包不能确认，未把未定操作当成成功。');return;}
    if(m.kind==='welcome'){
      if(bind||pending||m.seq!==0||identity&&(identity.actor!==m.actor||identity.scope!==m.scope)){
        lost('当前选档身份不一致。');return;
      }
      const b=Object.freeze({scope:m.scope,actor:m.actor,epoch:m.epoch});
      bind=b;identity=Object.freeze({scope:b.scope,actor:b.actor});seq=0;
      try{
        const raw=sessionStorage.getItem(cache(b));
        if(raw!==null){const parsed=readWindShiftOrderHold(JSON.parse(raw));if(!parsed)throw Error('bad retained original');saved=parsed;}
      }catch{cacheBad=true;}
      if(saved&&m.view.held&&!sameWindShiftOrderHold(saved,m.view.held))cacheBad=true;
      if(alarm!==undefined){window.clearTimeout(alarm);alarm=undefined;}
      view=m.view;banner=cacheBad?'保留原号无法确认，停写。':saved||view.held?'现档接入，待核原号只可查。':'本人原选档已接入。';
      render();finishWaitPoll();return;
    }
    const b=bind,p=pending;
    if(!b||!p||m.scope!==b.scope||m.actor!==b.actor||m.epoch!==b.epoch||m.seq!==p.seq){
      lost('收到不属于本次操作的回包，停写。');return;
    }
    if(alarm!==undefined){window.clearTimeout(alarm);alarm=undefined;}
    pending=null;
    if(m.kind==='view'){
      if(p.ask.kind==='act'||p.ask.kind==='check'||m.view.frame<p.before.frame||!sameProgress(p.before,m.view)){
        lost('原账无独立确认，不改变已知进度。');return;
      }
      view=m.view;if(!view.waiting)banner='本人当前实脚与班况已读。';
    }else{
      if(p.ask.kind!=='act'&&p.ask.kind!=='check'||!sameWindShiftOrderHold(m.hold,p.ask.hold)||
         m.outcome==='committed'&&(p.ask.kind!=='act'||!m.receipt||!m.view||!exactAdvance(p.before,m.view,m.receipt))){
        lost('原号与原生进度未一致确认。');return;
      }
      if(m.outcome==='unconfirmed'){
        if(!saved)remember(m.hold,b);
        if(m.view&&m.view.frame>=p.before.frame&&sameProgress(p.before,m.view))view=m.view;
        banner='未确知是否已经提交。只能回查这一个原号。';stopMove();
      }else{
        if(saved&&!clear(m.hold,b)){banner='原号已读；本机保留记录仍未清理，保持停写。';render();return;}
        if(m.view){if(m.view.frame<p.before.frame){lost('回执命中，当前脚点未确认。');return;}view=m.view;}
        else{lost(m.outcome==='historical'?'已查得原回执，请手动接回现档。':'已确知未执行，请手动接回现档。');return;}
        banner=m.outcome==='not-run'?'已确知未执行；可按当前实际场况操作。':m.outcome==='historical'?
          '已查得此原号的真实旧回执。':'此原动作已实际记账。';
      }
    }
    render();finishWaitPoll();
  }
  function connect(){
    if(!atPage()||document.hidden||ws)return;
    const s=new WebSocket(url);ws=s;bind=null;pending=null;view=null;seq=0;
    banner='等待本人原选档确认。';render();
    alarm=window.setTimeout(()=>lost('未确认接入。'),6500);
    s.addEventListener('open',()=>{if(ws===s&&atPage())s.send(JSON.stringify({type:WIND_SHIFT_ORDER_INPUT,kind:'hello'}));});
    s.addEventListener('message',e=>onMessage(s,e.data));
    s.addEventListener('close',()=>{if(ws===s)lost('连接已停，旧脚和原号不再充当现行证据。');});
    s.addEventListener('error',()=>{if(ws===s)lost('连接未确认。');});
  }
  const up=(e:PointerEvent)=>{if(press?.pointer===e.pointerId)stopMove();};
  const pause=()=>{stopMove();if(document.hidden&&ws)lost('已离开前台，停止当前等候和输入。');};
  window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);
  window.addEventListener('blur',stopMove);document.addEventListener('visibilitychange',pause);
  window.addEventListener('pagehide',dispose,{once:true});
  function dispose(){
    if(disposed)return;disposed=true;clearTimers();
    window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);
    window.removeEventListener('blur',stopMove);document.removeEventListener('visibilitychange',pause);
    window.removeEventListener('pagehide',dispose);
    const s=ws;ws=null;bind=null;if(s&&s.readyState<WebSocket.CLOSING)s.close(1000,'page closed');
  }
  render();return dispose;
}
const root=document.getElementById('original-wind-shift-order-phone');
if(root instanceof HTMLElement&&root.dataset.format===WIND_SHIFT_ORDER_FORMAT&&root.dataset.socket)
  mountOriginalWindShiftOrderPhone(root,root.dataset.socket,WIND_SHIFT_ORDER_FORMAT);
