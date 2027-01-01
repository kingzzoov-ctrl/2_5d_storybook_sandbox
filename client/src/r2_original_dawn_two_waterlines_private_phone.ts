/** Explicit selected Dawn owner view. It is not an ordinary client import,
 * account selector, gameplay authority, or a default connection. The selected
 * HTTPS composition must install the real server credential and this mount. */
import {
  DAWN_OWN_BOOKMARK_FORMAT,DAWN_OWN_BOOKMARK_INPUT,DAWN_OWN_POSTAL_FORMAT,DAWN_OWN_POSTAL_INPUT,DAWN_OWN_WATER_INPUT,
  dawnOwnWaterActor,dawnOwnWaterRef,dawnOwnWaterScope,dawnOwnBookmarkOp,dawnOwnBookmarkSingleCommit,
  dawnOwnPostalOp,dawnOwnPostalSingleCommit,dawnOwnWaterReceiptMatches,dawnOwnWaterSingleCommit,
  equalDawnOwnBookmarkProgress,equalDawnOwnSelectedCommand,equalDawnOwnSelectedProgress,equalDawnOwnPostalProgress,
  isDawnOwnBookmarkCommand,isDawnOwnPostalCommand,
  readDawnOwnBookmarkInput,readDawnOwnBookmarkOutput,readDawnOwnBookmarkCommand,
  readDawnOwnPostalInput,readDawnOwnPostalOutput,readDawnOwnSelectedCommand,
  readDawnOwnWaterInput,readDawnOwnWaterCommand,readDawnOwnWaterOutput,
  type DawnOwnBookmarkOp,type DawnOwnBookmarkReceipt,type DawnOwnBookmarkView,
  type DawnOwnPostalOp,type DawnOwnPostalReceipt,type DawnOwnSelectedAttempt,type DawnOwnSelectedCommand,
  type DawnOwnSelectedOffer,type DawnOwnSelectedView,type DawnOwnWaterDirection,type DawnOwnWaterReading,
} from '../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';

type Binding=Readonly<{scope:string;actor:string;epoch:string}>;
type Saved=DawnOwnSelectedAttempt&Readonly<{scope:string;actor:string}>;
type PostalLookup=Readonly<{scope:string;actor:string;receipt:DawnOwnPostalReceipt}>;
type Ask=Readonly<
  {kind:'view'}|{kind:'wait-office'}|{kind:'cancel-office-wait'}|{kind:'move';direction:DawnOwnWaterDirection}|
  {kind:'act';command:DawnOwnSelectedCommand;offer:string}|
  {kind:'check';command:DawnOwnSelectedCommand;attemptEpoch:string}
>;
type Pending=Readonly<{seq:number;ask:Ask;before:DawnOwnSelectedView}>;
const route=/^\/r2\/dawn-two-waterlines\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const sameAttempt=(a:DawnOwnSelectedAttempt,b:DawnOwnSelectedAttempt)=>
  a.attemptEpoch===b.attemptEpoch&&equalDawnOwnSelectedCommand(a.command,b.command);
const sameLocalBookmark=(a:DawnOwnSelectedView,b:DawnOwnSelectedView)=>
  'returnBookmark' in a?'returnBookmark' in b&&equalDawnOwnBookmarkProgress(a.returnBookmark,b.returnBookmark):
    !('returnBookmark' in b);
type Format=typeof DAWN_OWN_POSTAL_FORMAT|typeof DAWN_OWN_BOOKMARK_FORMAT;
const stored=(x:unknown,format:Format|undefined):Saved|null=>{
  if(!x||typeof x!=='object'||Object.getPrototypeOf(x)!==Object.prototype)return null;
  const o=x as Record<string,unknown>,ks=['scope','actor','command','attemptEpoch'];
  if(Object.keys(o).length!==ks.length||!ks.every(k=>Object.hasOwn(o,k))||
     !dawnOwnWaterScope(o.scope)||!dawnOwnWaterActor(o.actor)||!dawnOwnWaterRef(o.attemptEpoch))return null;
  const command=format===DAWN_OWN_BOOKMARK_FORMAT?readDawnOwnBookmarkCommand(o.command):
    format===DAWN_OWN_POSTAL_FORMAT?readDawnOwnSelectedCommand(o.command):readDawnOwnWaterCommand(o.command);
  return command?Object.freeze({scope:o.scope,actor:o.actor,command,attemptEpoch:o.attemptEpoch}):null;
};

/** One explicit server-served selected page. No global mounting, generic
 * reconnect registry, or transmitted client identity or pose. */
export function mountOriginalDawnTwoWaterlinesPhone(root:HTMLElement,path:string,format?:Format):()=>void{
  const page=window.location;
  if(!route.test(page.pathname)||page.protocol!=='https:'||path!==page.pathname+'/socket'||page.search||page.hash||
     (format!==undefined&&format!==DAWN_OWN_POSTAL_FORMAT&&format!==DAWN_OWN_BOOKMARK_FORMAT))
    throw Error('Selected own Dawn page required');
  const postal=format!==undefined,bookmark=format===DAWN_OWN_BOOKMARK_FORMAT;
  const input=bookmark?DAWN_OWN_BOOKMARK_INPUT:postal?DAWN_OWN_POSTAL_INPUT:DAWN_OWN_WATER_INPUT;
  const readInput=bookmark?readDawnOwnBookmarkInput:postal?readDawnOwnPostalInput:readDawnOwnWaterInput;
  const readOutput=bookmark?readDawnOwnBookmarkOutput:postal?readDawnOwnPostalOutput:readDawnOwnWaterOutput;
  const readCommand=bookmark?readDawnOwnBookmarkCommand:postal?readDawnOwnSelectedCommand:readDawnOwnWaterCommand;
  const url=new URL(path,page.origin);url.protocol='wss:';
  const cache=(scope:string)=>'r2-own-dawn-two-waterlines-pending@'+(bookmark?'3:':postal?'2:':'1:')+page.pathname+':'+scope;
  // Only exact already-positive original requests from this page, never
  // authority and never an alternative to the selected native read.
  const postalChecks=new Map<string,PostalLookup>();
  let socket:WebSocket|null=null,bound:Binding|null=null,view:DawnOwnSelectedView|null=null,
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
  function current():DawnOwnSelectedView|null{
    return socket?.readyState===WebSocket.OPEN&&bound!==null?view:null;
  }
  function allowed(v:DawnOwnSelectedView):boolean{
    return current()===v&&pending===null&&!v.held&&!saved&&!cacheBad;
  }
  function load(b:Binding){
    saved=null;cacheBad=false;
    try{
      const raw=sessionStorage.getItem(cache(b.scope));if(raw===null)return;
      const s=stored(JSON.parse(raw),format);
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
      const got=raw===null?null:stored(JSON.parse(raw),format);
      if(!got||got.scope!==s.scope||got.actor!==s.actor||!sameAttempt(s,got))return false;
      sessionStorage.removeItem(k);
      if(sessionStorage.getItem(k)!==null)return false;
      saved=null;return true;
    }catch{return false;}
  }
  function clearWaitPoll(){if(waitPoll!==undefined){window.clearTimeout(waitPoll);waitPoll=undefined;}}
  // A polling view is read only. There is no client timer issuing waits,
  // movement, a role receipt, or a new attempt; the native wait was manual.
  const actualOfficePause=(v:DawnOwnSelectedView|null)=>v?.officeWait==='waiting'||v?.officeWait==='priming';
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
  const postalLabel:Readonly<Record<DawnOwnPostalOp,string>>=Object.freeze({
    'choose-postal':'在原公所亲选邮班','take-postal':'在原邮站领本人原封笺',
    'deliver-postal':'交同一封笺给原外圈站方','return-postal':'退未交原封笺给原邮站',
  });
  const bookmarkLabel:Readonly<Record<DawnOwnBookmarkOp,string>>=Object.freeze({
    'read-lamp':'亲核原归灯地标','keep-bookmark':'在原西门牌自记本地书签',
  });
  function checkKnownBookmark(v:DawnOwnBookmarkView,r:DawnOwnBookmarkReceipt){
    if(!allowed(v)||(r.action==='read-lamp'?v.returnBookmark.lamp:v.returnBookmark.bookmark)!==r)return;
    banner='只查这一笔原号，不重新执行。';
    send({kind:'check',command:{op:r.action,ref:r.ref},attemptEpoch:r.attemptEpoch});
  }
  function rememberPostal(r:DawnOwnPostalReceipt){
    const b=bound;
    if(!b)return;
    postalChecks.delete(r.ref);
    postalChecks.set(r.ref,Object.freeze({scope:b.scope,actor:b.actor,receipt:r}));
    if(postalChecks.size>8){
      const first=postalChecks.keys().next().value;
      if(first!==undefined)postalChecks.delete(first);
    }
  }
  function checkKnownPostal(v:DawnOwnSelectedView,item:PostalLookup){
    const b=bound;
    if(!b||!('postal' in v)||!allowed(v)||postalChecks.get(item.receipt.ref)!==item||
      item.scope!==b.scope||item.actor!==b.actor)return;
    banner='只查这一笔原号，不重新执行。';
    send({kind:'check',command:{op:item.receipt.action,ref:item.receipt.ref},attemptEpoch:item.receipt.attemptEpoch});
  }
  function render(){
    if(disposed)return;
    const panel=document.createElement('section'),v=current();
    const title=document.createElement('h1');title.textContent='晨曦镇 · 两条水线'+
      (bookmark?'、原邮班与西门书签':postal?'与原邮班':'');panel.append(title);
    paragraph(banner,panel);
    panel.append(btn('连接本人晨曦档',connect,socket===null));
    if(!v){clearWaitPoll();root.replaceChildren(panel);return;}
    paragraph('当前原生脚位：'+Math.floor(v.x)+','+Math.floor(v.y)+'。',panel);
    paragraph(detail('A 桶脚低槽',v.a),panel);
    paragraph(detail('B 喷泉东南槽',v.b),panel);
    if(v.office)paragraph(postal?'原公所已实收本人两条读据。邮班动作只由本人手选。':
      '原公所已实收本人两条读据；本人原首班可选。此页不代选。',panel);
    else paragraph('两条均实读后到原公所请现任原角色本人受理。水线只证湿干，不证明桶漏或铃声先后。',panel);
    if(cacheBad)paragraph('无法核对浏览器保留的本人原号；不发送新操作。',panel);
    const hold=v.held??saved;
    if(hold){
      if(saved&&v.held&&!sameAttempt(saved,v.held))paragraph('档内待核与浏览器原号不一致；不补发。',panel);
      else panel.append(btn('只查这一笔原号',()=>check(v,hold),pending===null&&!cacheBad));
    }
    const enable=allowed(v);
    if('postal' in v&&v.office){
      if(hold||cacheBad)paragraph('原邮班状态待核原号；不会重领、重交、退件或确认完成。',panel);
      else{
        const p=v.postal;
        if(p.firstShiftComplete)paragraph('本人原封笺已由原外圈站方实收，原邮班完成。',panel);
        else if(p.custody==='owner')paragraph('本人持有唯一原封笺。可亲往外圈收件站，或回原邮站退回未交件。',panel);
        else if(p.custody==='dispatch')paragraph(p.chosen?'原邮站保管已退回的同一封笺，可亲自领回。':
          '原邮站已收回同一封笺。若要再领，请先回原公所亲选邮班。',panel);
        else paragraph(p.chosen?'已亲选原邮班，未领取封笺。':'尚未选择原邮班。',panel);
      }
      const b=bound,list=[...postalChecks.values()].filter(q=>b&&q.scope===b.scope&&q.actor===b.actor);
      if(list.length){
        const group=document.createElement('fieldset'),caption=document.createElement('legend');
        caption.textContent='本页已核原号（只读，不重做）';group.append(caption);
        for(const q of list)group.append(btn('查 '+postalLabel[q.receipt.action]+' · '+q.receipt.ref.slice(0,8),
          ()=>checkKnownPostal(v,q),enable));
        panel.append(group);
      }
    }
    if('returnBookmark' in v&&v.postal.firstShiftComplete){
      if(hold||cacheBad)paragraph('原归灯与西门书签原号待核，不会重做。',panel);
      else{
        const {lamp,bookmark:kept}=v.returnBookmark;
        if(kept)paragraph('本人折页已记，尚未离镇。',panel);
        else if(lamp)paragraph('已亲核原归灯地标；可到原西门牌脚位（4,12）自记本地书签，尚未离镇。',panel);
        else paragraph('请到原归灯脚位（25,16）亲核地标；这里只记本人到场，不判定灯是否点亮。',panel);
        if(lamp)panel.append(btn('只查本人原归灯读据',()=>checkKnownBookmark(v,lamp),enable));
        if(kept)panel.append(btn('只查本人原西门书签',()=>checkKnownBookmark(v,kept),enable));
      }
    }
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
        const label=dawnOwnBookmarkOp(o.op)?bookmarkLabel[o.op]:dawnOwnPostalOp(o.op)?postalLabel[o.op]:
          o.op==='read-a'?'亲读 A 槽':'亲读 B 槽';
        panel.append(btn(label,()=>act(v,o),enable));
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
    const raw=JSON.stringify({type:input,epoch:b.epoch,seq:next,...ask});
    if(!readInput(raw))return false;
    pending=Object.freeze({seq:next,ask,before:v});seq=next;
    try{s.send(raw);}catch{
      retire(s,'原发送结果待核。保留原号，不重新执行。');
      return true;
    }
    arm(s);render();return true;
  }
  function move(v:DawnOwnSelectedView,direction:DawnOwnWaterDirection){
    if(allowed(v)&&v.move)send({kind:'move',direction});
  }
  function act(v:DawnOwnSelectedView,o:DawnOwnSelectedOffer,answer?:Readonly<{aWet:boolean;bWet:boolean}>){
    const b=bound;
    if(!b||!allowed(v)||!v.offers.some(shown=>shown===o)||(o.op==='report-at-office')!==(answer!==undefined))return;
    let command:DawnOwnSelectedCommand|null=null;
    try{const raw={op:o.op,ref:globalThis.crypto.randomUUID(),...answer};
      command=readCommand(raw);}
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
  function check(v:DawnOwnSelectedView,h:DawnOwnSelectedAttempt){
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
      const h={type:input,kind:'hello'} as const;
      try{s.send(JSON.stringify(h));}catch{retire(s,'本人当前连接未确认。');}
    };
    s.onmessage=e=>{
      if(socket!==s||!e.isTrusted||disposed)return;
      const m=readOutput(e.data);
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
        if(m.kind!=='view'||!v||!equalDawnOwnSelectedProgress(prior,v)||
           (q.ask.kind==='cancel-office-wait'&&actualOfficePause(v))){bad();return;}
      }else{
        const c=q.ask.command,epoch=q.ask.kind==='act'?b.epoch:q.ask.attemptEpoch;
        if(m.kind!=='result'||!equalDawnOwnSelectedCommand(c,m.command)||m.attemptEpoch!==epoch){bad();return;}
        if(m.outcome==='unconfirmed'){
          retire(s,'原操作仍待核。保留原号，不重做。');return;
        }
        if(!v||v.held){bad();return;}
        if(m.outcome==='not-run'){
          if(!equalDawnOwnSelectedProgress(prior,v)){bad();return;}
        }else if(isDawnOwnBookmarkCommand(c)){
          if(!('returnBookmark' in prior)||!('returnBookmark' in v)||!('bookmarkReceipt' in m)||!m.bookmarkReceipt){
            bad();return;
          }
          const accepted=dawnOwnBookmarkSingleCommit(prior,v,c,epoch,m.bookmarkReceipt);
          if(q.ask.kind==='act'?m.outcome!=='committed'||!accepted:
             m.outcome!=='historical'||!(accepted||equalDawnOwnSelectedProgress(prior,v))){bad();return;}
        }else if(isDawnOwnPostalCommand(c)){
          if(!('postal' in prior)||!('postal' in v)||!('postalReceipt' in m)||!m.postalReceipt||
             !sameLocalBookmark(prior,v)){bad();return;}
          const accepted=dawnOwnPostalSingleCommit(prior,v,c,epoch,m.postalReceipt);
          if(q.ask.kind==='act'?m.outcome!=='committed'||!accepted:
             m.outcome!=='historical'||!(accepted||equalDawnOwnSelectedProgress(prior,v))){bad();return;}
          rememberPostal(m.postalReceipt);
        }else{
          // On the extended page the unchanged first-curtain action cannot
          // alter a parallel postal custody or receipt.
          if(!sameLocalBookmark(prior,v)||('postal' in prior)!==('postal' in v)||('postal' in prior&&'postal' in v&&
             !equalDawnOwnPostalProgress(prior.postal,v.postal))){bad();return;}
          if(q.ask.kind==='act'?
            m.outcome!=='committed'||!dawnOwnWaterSingleCommit(prior,v,c,epoch):
            m.outcome!=='historical'||!(dawnOwnWaterSingleCommit(prior,v,c,epoch)||
            (dawnOwnWaterReceiptMatches(prior,c,epoch)&&equalDawnOwnSelectedProgress(prior,v)))){
            bad();return;
          }
        }
        if(saved&&sameAttempt(saved,{command:c,attemptEpoch:epoch})&&!forget(saved))cacheBad=true;
      }
      if(!v){bad();return;}
      view=v;pending=null;clearAlarm();
      if(m.kind==='result'&&'bookmarkReceipt' in m&&m.bookmarkReceipt){
        banner=(m.outcome==='historical'?'已查到原记录，未重做：':'本人原操作已实记：')+
          bookmarkLabel[m.bookmarkReceipt.action]+'。';
      }else if(m.kind==='result'&&'postalReceipt' in m&&m.postalReceipt){
        banner=(m.outcome==='historical'?'已查到原记录，未重做：':'本人原操作已实记：')+
          postalLabel[m.postalReceipt.action]+'。';
      }else banner=m.kind==='result'&&m.outcome==='not-run'?
        '本次原动作未执行，请以当前本人账与脚位为准。':'已核当前原生本人现场。';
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
    disposed=true;postalChecks.clear();clearAlarm();clearWaitPoll();const s=socket;
    socket=null;bound=null;pending=null;view=null;
    if(s){s.onopen=null;s.onmessage=null;s.onclose=null;s.onerror=null;try{s.close();}catch{/* no replay */}}
    root.replaceChildren();
  };
}

// The separately selected, authenticated host serves only this exact root.
// No import from ordinary main and no connection until an actual click.
if(typeof document!=='undefined'){
  const selected=document.getElementById('original-dawn-two-waterlines-root');
  const path=selected?.dataset.socket,format=selected?.dataset.format;
  if(selected&&path&&(format===undefined||format===DAWN_OWN_POSTAL_FORMAT||format===DAWN_OWN_BOOKMARK_FORMAT))
    mountOriginalDawnTwoWaterlinesPhone(selected,path,format);
}
