/** Explicit selected Dawn owner view. It is not an ordinary client import,
 * account selector, gameplay authority, or a default connection. The selected
 * HTTPS composition must install the real server credential and this mount. */
import {
  DAWN_OWN_WATER_INPUT,dawnOwnWaterActor,dawnOwnWaterRef,dawnOwnWaterScope,
  dawnOwnWaterReceiptMatches,dawnOwnWaterSingleCommit,equalDawnOwnWaterCommand,equalDawnOwnWaterProgress,
  readDawnOwnWaterCommand,readDawnOwnWaterOutput,
  type DawnOwnWaterAttempt,type DawnOwnWaterCommand,type DawnOwnWaterDirection,
  type DawnOwnWaterInput,type DawnOwnWaterOffer,type DawnOwnWaterReading,type DawnOwnWaterView,
} from '../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';

type Binding=Readonly<{scope:string;actor:string;epoch:string}>;
type Saved=DawnOwnWaterAttempt&Readonly<{scope:string;actor:string}>;
type Ask=Readonly<
  {kind:'view'}|{kind:'wait-office'}|{kind:'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
  {kind:'act';command:DawnOwnWaterCommand;offer:string}|
  {kind:'check';command:DawnOwnWaterCommand;attemptEpoch:string}
>;
type Pending=Readonly<{seq:number;ask:Ask;before:DawnOwnWaterView}>;
const route=/^\/r2\/dawn-two-waterlines\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const sameAttempt=(a:DawnOwnWaterAttempt,b:DawnOwnWaterAttempt)=>
  a.attemptEpoch===b.attemptEpoch&&equalDawnOwnWaterCommand(a.command,b.command);
const stored=(x:unknown):Saved|null=>{
  if(!x||typeof x!=='object'||Object.getPrototypeOf(x)!==Object.prototype)return null;
  const o=x as Record<string,unknown>,ks=['scope','actor','command','attemptEpoch'];
  if(Object.keys(o).length!==ks.length||!ks.every(k=>Object.hasOwn(o,k))||
     !dawnOwnWaterScope(o.scope)||!dawnOwnWaterActor(o.actor)||!dawnOwnWaterRef(o.attemptEpoch))return null;
  const command=readDawnOwnWaterCommand(o.command);
  return command?Object.freeze({scope:o.scope,actor:o.actor,command,attemptEpoch:o.attemptEpoch}):null;
};

/** One explicit server-served selected page. No global mounting, generic
 * reconnect registry, or transmitted client identity or pose. */
export function mountOriginalDawnTwoWaterlinesPhone(root:HTMLElement,path:string):()=>void{
  const page=window.location;
  if(!route.test(page.pathname)||page.protocol!=='https:'||path!==page.pathname+'/socket'||page.search||page.hash)
    throw Error('Selected own Dawn page required');
  const url=new URL(path,page.origin);url.protocol='wss:';
  const cache=(scope:string)=>'r2-own-dawn-two-waterlines-pending@1:'+page.pathname+':'+scope;
  let socket:WebSocket|null=null,bound:Binding|null=null,view:DawnOwnWaterView|null=null,
    pending:Pending|null=null,saved:Saved|null=null,cacheBad=false,seq=0,alarm:number|undefined,waitPoll:number|undefined,disposed=false;
  let banner='连接选定的本人晨曦档后，再到两处原脚位亲读。';

  function btn(label:string,fn:()=>void,enabled=true){
    const b=document.createElement('button');
    b.type='button';b.textContent=label;b.disabled=!enabled;
    b.addEventListener('click',event=>{if(event.isTrusted&&!document.hidden&&!disposed)fn();});
    return b;
  }
  function paragraph(content:string,parent:HTMLElement){
    const p=document.createElement('p');p.textContent=content;parent.append(p);
  }
  function detail(name:string,r:DawnOwnWaterReading|null){
    return !r?name+'：尚无已核本人读据。':
      name+'：本人的实读 '+r.amount+' 毫格；刻线 '+r.threshold+'；'+(r.wet?'已湿':'未湿')+'。';
  }
  function current():DawnOwnWaterView|null{
    return socket?.readyState===WebSocket.OPEN&&bound!==null?view:null;
  }
  function allowed(v:DawnOwnWaterView):boolean{
    return current()===v&&pending===null&&!v.held&&!saved&&!cacheBad;
  }
  function load(b:Binding){
    saved=null;cacheBad=false;
    try{
      const raw=sessionStorage.getItem(cache(b.scope));if(raw===null)return;
      const s=stored(JSON.parse(raw));
      if(!s||s.scope!==b.scope||s.actor!==b.actor){cacheBad=true;return;}
      saved=s;
    }catch{cacheBad=true;}
  }
  function remember(s:Saved):boolean{
    try{
      const k=cache(s.scope),raw=JSON.stringify(s);
      if(sessionStorage.getItem(k)!==null)return false;
      sessionStorage.setItem(k,raw);
      if(sessionStorage.getItem(k)!==raw)return false;
      saved=s;return true;
    }catch{return false;}
  }
  function forget(s:Saved):boolean{
    try{
      const k=cache(s.scope),raw=sessionStorage.getItem(k);
      const got=raw===null?null:stored(JSON.parse(raw));
      if(!got||got.scope!==s.scope||got.actor!==s.actor||!sameAttempt(s,got))return false;
      sessionStorage.removeItem(k);
      if(sessionStorage.getItem(k)!==null)return false;
      saved=null;return true;
    }catch{return false;}
  }
  function clearWaitPoll(){if(waitPoll!==undefined){window.clearTimeout(waitPoll);waitPoll=undefined;}}
  // A polling view is read only. There is no client timer issuing waits,
  // movement, a role receipt, or a new attempt; the native wait was manual.
  const actualOfficePause=(v:DawnOwnWaterView|null)=>v?.officeWait==='waiting'||v?.officeWait==='priming';
  function followWaiting(){
    clearWaitPoll();
    if(disposed||!actualOfficePause(current()))return;
    waitPoll=window.setTimeout(()=>{
      waitPoll=undefined;
      if(disposed||!actualOfficePause(current()))return;
      if(!pending&&!document.hidden)send({kind:'view'});
      else followWaiting();
    },2500);
  }
  function render(){
    if(disposed)return;
    const panel=document.createElement('section'),v=current();
    const title=document.createElement('h1');title.textContent='晨曦镇 · 两条水线';panel.append(title);
    paragraph(banner,panel);
    panel.append(btn('连接本人晨曦档',connect,socket===null));
    if(!v){clearWaitPoll();root.replaceChildren(panel);return;}
    paragraph('当前原生脚位：'+Math.floor(v.x)+','+Math.floor(v.y)+'。',panel);
    paragraph(detail('A 桶脚低槽',v.a),panel);
    paragraph(detail('B 喷泉东南槽',v.b),panel);
    if(v.office)paragraph('原公所已实收本人两条读据；本人原首班可选。此页不代选。',panel);
    else paragraph('两条均实读后到原公所请现任原角色本人受理。水线只证湿干，不证明桶漏或铃声先后。',panel);
    if(cacheBad)paragraph('无法核对浏览器保留的本人原号；不发送新操作。',panel);
    const hold=v.held??saved;
    if(hold){
      if(saved&&v.held&&!sameAttempt(saved,v.held))paragraph('档内待核与浏览器原号不一致；不补发。',panel);
      else panel.append(btn('只查这一笔原号',()=>check(v,hold),pending===null&&!cacheBad));
    }
    const enable=allowed(v);
    if(v.officeWait==='available'){
      paragraph('两条读据已齐，可在原公所等候核实当值。现任本人到场确认前不受理。',panel);
      panel.append(btn('在原公所等候',()=>{if(allowed(v)&&v.officeWait==='available')send({kind:'wait-office'});},enable));
    }else if(actualOfficePause(v)){
      paragraph(v.officeWait==='priming'?'正在原公所核实当班现场，尚未确认现任本人到场。':
        '正在原公所按原世界时间等候。只有确认现任本人当值后才可自行报告；等待期间不会自动报告。',panel);
      panel.append(btn('结束等候',()=>{if(allowed(v)&&actualOfficePause(v))send({kind:'cancel-office-wait'});},enable));
    }else if(!v.move&&!hold&&v.offers.length===0){
      paragraph('此档当前仅可查看，原生写入或移动待核；不会补发。',panel);
    }
    const moves=[['north','北'],['east','东'],['south','南'],['west','西']] as const;
    for(const [direction,label] of moves)panel.append(btn(label,()=>move(v,direction),enable&&v.move));
    panel.append(btn('核当前脚位与本人账',()=>{if(current()===v)send({kind:'view'});},pending===null));
    for(const o of v.offers){
      if(o.op!=='report-at-office'){
        panel.append(btn(o.op==='read-a'?'亲读 A 槽':'亲读 B 槽',()=>act(v,o),enable));
        continue;
      }
      if(!v.a||!v.b||v.office)continue;
      const report=document.createElement('fieldset'),legend=document.createElement('legend');
      legend.textContent='向原公所报告本人所见';report.append(legend);
      for(const aWet of [false,true])for(const bWet of [false,true])
        report.append(btn('A '+(aWet?'湿':'未湿')+'，B '+(bWet?'湿':'未湿'),()=>act(v,o,{aWet,bWet}),enable));
      panel.append(report);
    }
    root.replaceChildren(panel);followWaiting();
  }
  function clearAlarm(){if(alarm!==undefined){window.clearTimeout(alarm);alarm=undefined;}}
  function arm(s:WebSocket){
    clearAlarm();
    alarm=window.setTimeout(()=>retire(s,'本次应答待核。重连只查保留原号，不重做。'),12000);
  }
  function retire(s:WebSocket,next:string){
    if(socket!==s)return;
    clearAlarm();clearWaitPoll();bound=null;view=null;pending=null;banner=next;
    // Keep this exact physical C occupied until its actual close event
    // rather than trying a replacement in the middle of transport closure.
    try{s.close();}catch{/* Still do not replace an unconfirmed physical C. */}
    render();
  }
  function send(ask:Ask):boolean{
    const s=socket,b=bound,v=current(),next=seq+1;
    if(!s||!b||!v||pending||!Number.isSafeInteger(next))return false;
    const m:DawnOwnWaterInput={type:DAWN_OWN_WATER_INPUT,epoch:b.epoch,seq:next,...ask};
    pending=Object.freeze({seq:next,ask,before:v});seq=next;
    try{s.send(JSON.stringify(m));}catch{
      retire(s,'原发送结果待核。保留原号，不重新执行。');
      return true;
    }
    arm(s);render();return true;
  }
  function move(v:DawnOwnWaterView,direction:DawnOwnWaterDirection){
    if(allowed(v)&&v.move)send({kind:'move',direction});
  }
  function act(v:DawnOwnWaterView,o:DawnOwnWaterOffer,answer?:Readonly<{aWet:boolean;bWet:boolean}>){
    const b=bound;
    if(!b||!allowed(v)||!v.offers.includes(o)||(o.op==='report-at-office')!==(answer!==undefined))return;
    let command:DawnOwnWaterCommand|null=null;
    try{command=readDawnOwnWaterCommand({op:o.op,ref:globalThis.crypto.randomUUID(),...answer});}
    catch{/* Failed to generate an actual original reference. */}
    if(!command){banner='未生成原号，本次未发送。';render();return;}
    const attempt=Object.freeze({scope:b.scope,actor:b.actor,command,attemptEpoch:b.epoch});
    if(!remember(attempt)){cacheBad=true;banner='未能保留原号，本次未发送。';render();return;}
    banner='正在核本人原操作。';
    if(!send({kind:'act',command,offer:o.offer})){
      if(!forget(attempt))cacheBad=true;
      banner='本次未发送。';render();
    }
  }
  function check(v:DawnOwnWaterView,h:DawnOwnWaterAttempt){
    const b=bound;
    if(!b||current()!==v||pending||cacheBad||(saved&&v.held&&!sameAttempt(saved,v.held)))return;
    const original=v.held??(saved?.scope===b.scope&&saved.actor===b.actor?saved:null);
    if(!original||!sameAttempt(original,h))return;
    banner='只查这一笔原号，不重新执行。';
    send({kind:'check',command:h.command,attemptEpoch:h.attemptEpoch});
  }
  function connect(){
    if(socket!==null||disposed||document.hidden)return;
    let s:WebSocket;
    try{s=new WebSocket(url);}catch{banner='未能连接本人选档，尚未入席。';render();return;}
    socket=s;seq=0;pending=null;bound=null;view=null;saved=null;cacheBad=false;
    banner='正在核本人选档。';arm(s);render();
    s.onopen=e=>{
      if(socket!==s||!e.isTrusted||disposed)return;
      const h:DawnOwnWaterInput={type:DAWN_OWN_WATER_INPUT,kind:'hello'};
      try{s.send(JSON.stringify(h));}catch{retire(s,'本人当前连接未确认。');}
    };
    s.onmessage=e=>{
      if(socket!==s||!e.isTrusted||disposed)return;
      const m=readDawnOwnWaterOutput(e.data);
      const bad=()=>retire(s,'应答与本人原连接或原号不符；保留原号，不重复操作。');
      if(!m){bad();return;}
      if(!bound){
        if(m.kind!=='welcome'||m.seq!==0){bad();return;}
        bound=Object.freeze({scope:m.scope,actor:m.actor,epoch:m.epoch});view=m.view;
        load(bound);clearAlarm();banner='已核当前原生本人现场。';render();return;
      }
      const b=bound,q=pending;
      if(!q||q.before!==view||m.kind==='welcome'||m.seq!==q.seq||
         m.scope!==b.scope||m.actor!==b.actor||m.epoch!==b.epoch){bad();return;}
      if(m.kind==='wait'){retire(s,'真正当前现场待核。重连后只查原号。');return;}
      const prior=q.before,v=m.view;
      if(v&&(v.frame<prior.frame||((v.x!==prior.x||v.y!==prior.y)&&
         (q.ask.kind!=='move'||v.frame<=prior.frame)))){bad();return;}
      if(q.ask.kind==='view'||q.ask.kind==='move'||q.ask.kind==='wait-office'||q.ask.kind==='cancel-office-wait'){
        if(m.kind!=='view'||!v||!equalDawnOwnWaterProgress(prior,v)||
           (q.ask.kind==='cancel-office-wait'&&actualOfficePause(v))){bad();return;}
      }else{
        const c=q.ask.command,epoch=q.ask.kind==='act'?b.epoch:q.ask.attemptEpoch;
        if(m.kind!=='result'||!equalDawnOwnWaterCommand(c,m.command)||m.attemptEpoch!==epoch){bad();return;}
        if(m.outcome==='unconfirmed'){
          retire(s,'原操作仍待核。保留原号，不重做。');return;
        }
        if(!v||v.held){bad();return;}
        if(m.outcome==='not-run'){
          if(!equalDawnOwnWaterProgress(prior,v)){bad();return;}
        }else if(q.ask.kind==='act'?
          m.outcome!=='committed'||!dawnOwnWaterSingleCommit(prior,v,c,epoch):
          m.outcome!=='historical'||!(dawnOwnWaterSingleCommit(prior,v,c,epoch)||
          (dawnOwnWaterReceiptMatches(prior,c,epoch)&&equalDawnOwnWaterProgress(prior,v)))){
          bad();return;
        }
        if(saved&&sameAttempt(saved,{command:c,attemptEpoch:epoch})&&!forget(saved))cacheBad=true;
      }
      if(!v){bad();return;}
      view=v;pending=null;clearAlarm();
      banner=m.kind==='result'&&m.outcome==='not-run'?'本次原动作未执行，请以当前本人账与脚位为准。':'已核当前原生本人现场。';
      render();
    };
    s.onclose=e=>{
      if(socket!==s||!e.isTrusted)return;
      socket=null;bound=null;view=null;pending=null;clearAlarm();clearWaitPoll();
      banner='原连接已关闭。再次连接后只查保留原号。';render();
    };
    s.onerror=e=>{if(socket===s&&e.isTrusted)retire(s,'原连接待核；不补发。');};
  }
  render();
  return ()=>{
    disposed=true;clearAlarm();clearWaitPoll();const s=socket;
    socket=null;bound=null;pending=null;view=null;
    if(s){s.onopen=null;s.onmessage=null;s.onclose=null;s.onerror=null;try{s.close();}catch{/* no replay */}}
    root.replaceChildren();
  };
}

// The separately selected, authenticated host serves only this exact root.
// No import from ordinary main and no connection until an actual click.
if(typeof document!=='undefined'){
  const selected=document.getElementById('original-dawn-two-waterlines-root');
  const path=selected?.dataset.socket;
  if(selected&&path)mountOriginalDawnTwoWaterlinesPhone(selected,path);
}
