/** Actual same-origin owner phone. Offers remain server facts. A lost
 * action is checked by its original request key, never retried. */
import {
  ARCHIVE_RELAY_IN,ARCHIVE_RELAY_OPS,equalArchiveRelayRequest,readArchiveRelayInput,readArchiveRelayOutput,
  type ArchiveRelayDir,type ArchiveRelayInput,type ArchiveRelayOutput,type ArchiveRelayRequest,type ArchiveRelayView,
} from '../../shared/types/r2_original_archive_case_relay_private_play.ts';

const route=/^\/r2\/archive-case-relay\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const labels={
  'open-roster':'打开北侧原值册','open-returns':'打开南侧原回执册','read-roster':'亲读原值册','read-returns':'亲读原回执册',
  'file-lead':'登记本人所选线索','relay-start':'启动本地隔离试台','relay-read-north':'亲读试台北端','relay-read-south':'亲读试台南端',
  'relay-isolate':'在原断路牌隔离','relay-select-south':'在原源台改选南端','relay-end':'在原源台断开激励',
  'relay-abort':'中止这次试台操作','relay-sign':'回原案桌本人签回',
} as const;
const phase={coupled:'耦合北驱',isolated:'隔离北驱',south:'独立南驱',off:'本地去激励',aborted:'已中止',signed:'本人已签回'} as const;
const landmarks=[
  ['案',16.5,20.5,'案桌'],['北',24.5,14.5,'北侧原值册'],['南',24.5,26.5,'南侧原回执册 / 歇脚灯'],
  ['源',46.5,26.5,'原试台源台'],['断',51.5,26.5,'原断路牌'],
  ['北灯',56.5,23.5,'原北端灯位'],['南灯',56.5,29.5,'原南端灯位'],
] as const;
const ns='http://www.w3.org/2000/svg';
const trusted=(ev:Event)=>ev.isTrusted&&document.visibilityState==='visible'&&window.isSecureContext;
const exact=(x:unknown,keys:readonly string[]):x is Record<string,unknown>=>typeof x==='object'&&x!==null&&
  Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(v)?.[0]===v;
const request=(v:unknown):v is ArchiveRelayRequest=>exact(v,['op','ref','attemptEpoch'])&&
  typeof v.op==='string'&&(ARCHIVE_RELAY_OPS as readonly string[]).includes(v.op)&&uuid(v.ref)&&uuid(v.attemptEpoch)&&v.ref!==v.attemptEpoch;
const paper=(parent:HTMLElement,txt:string)=>{
  const p=document.createElement('p');p.textContent=txt;parent.append(p);return p;
};
const title=(parent:HTMLElement,txt:string)=>{
  const h=document.createElement('h2');h.textContent=txt;parent.append(h);
};
function button(parent:HTMLElement,label:string,click:()=>void){
  const b=document.createElement('button');b.type='button';b.textContent=label;
  b.addEventListener('click',e=>{if(trusted(e))click();});parent.append(b);return b;
}
type Latest=Extract<ArchiveRelayOutput,{kind:'ready'}>;
type Pending=Readonly<{scope:string;actor:string;command:ArchiveRelayRequest}>;
function mount(root:HTMLElement,path:string,socketPath:string){
  const origin=location.origin;
  let closed=false,s:WebSocket|null=null,identity:Latest|null=null,last:ArchiveRelayView|null=null,seq=0;
  let inFlight:Readonly<{seq:number;kind:'view'|'move'|'act'|'lookup';command:ArchiveRelayRequest|null}>|null=null;
  let pending:Pending|null=null,timer:number|null=null,walkTimer:number|null=null,hold:ArchiveRelayDir|null=null;
  let unsafe=false;
  const storageKey=(i:Latest)=>'archive-case-relay.pending.'+i.scope;
  const current=()=>!closed&&root.isConnected&&location.origin===origin&&location.pathname===path&&!location.search&&!location.hash;
  title(root,'回页发条城 · 本人案卷');
  paper(root,'两份原册各自记录。隔离试台的读数不代表城内灯具、历史因果或世界电网。');
  const status=paper(root,'请连接本人已选私档。');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const navigation=document.createElement('section'),overview=document.createElement('section'),
    papers=document.createElement('section'),measure=document.createElement('section'),actions=document.createElement('section');
  const tools=document.createElement('section');root.append(tools,navigation,overview,papers,measure,actions);
  const connect=button(tools,'连接本人私档',open);
  const read=button(tools,'读取当前本人状态',()=>send({type:ARCHIVE_RELAY_IN,kind:'view',seq:seq+1}));
  const lookup=button(tools,'只查原请求回执',()=>{
    if(pending&&identity&&pending.scope===identity.scope&&pending.actor===identity.actor)
      send({type:ARCHIVE_RELAY_IN,kind:'lookup',seq:seq+1,command:pending.command});
  });
  const close=button(tools,'断开手机页（不封档）',()=>disconnect('手机连接已断开。封档须由操作方确认。'));
  paper(navigation,'按住或点按方向键。站到对应原件附近后，才会显示该处实际可做的动作。');
  const dirs={north:'北 ↑',west:'西 ←',south:'南 ↓',east:'东 →'} as const;
  const controls=new Map<ArchiveRelayDir,HTMLButtonElement>();
  for(const k of Object.keys(dirs) as ArchiveRelayDir[]){
    const b=button(navigation,dirs[k],()=>{if(!hold&&document.activeElement===b)move(k);});
    b.setAttribute('aria-label','向'+dirs[k][0]+'走');
    b.addEventListener('pointerdown',e=>{
      if(!trusted(e)||!e.isPrimary||e.button!==0||pending||unsafe||!identity)return;
      e.preventDefault();b.setPointerCapture(e.pointerId);stopWalk();hold=k;move(k);
    });
    for(const ev of ['pointerup','pointercancel','lostpointercapture'] as const)b.addEventListener(ev,stopWalk);
    controls.set(k,b);
  }
  const resetFlight=()=>{if(timer!==null)window.clearTimeout(timer);timer=null;inFlight=null;};
  function stopWalk(){hold=null;if(walkTimer!==null)window.clearTimeout(walkTimer);walkTimer=null;}
  function disconnect(why:string){
    stopWalk();resetFlight();
    const p=s;s=null;identity=null;last=null;
    if(p&&(p.readyState===WebSocket.CONNECTING||p.readyState===WebSocket.OPEN))p.close();
    status.textContent=why;render();
  }
  function persist(i:Latest,value:Pending){
    try{
      const key=storageKey(i),bytes=JSON.stringify(value);
      sessionStorage.setItem(key,bytes);
      return sessionStorage.getItem(key)===bytes;
    }catch{return false;}
  }
  function recover(i:Latest){
    try{
      const value=sessionStorage.getItem(storageKey(i));
      if(value===null)return pending?.scope===i.scope&&pending.actor===i.actor?pending:null;
      if(value.length>950)throw Error('unconfirmed');
      const p:unknown=JSON.parse(value);
      if(!exact(p,['scope','actor','command'])||p.scope!==i.scope||p.actor!==i.actor||!request(p.command)||
         value!==JSON.stringify(p))throw Error('unconfirmed');
      if(pending&&(pending.scope!==p.scope||pending.actor!==p.actor||!equalArchiveRelayRequest(pending.command,p.command)))
        throw Error('unconfirmed');
      return Object.freeze({scope:i.scope,actor:i.actor,command:Object.freeze({...p.command})});
    }catch{
      unsafe=true;status.textContent='原请求引用无法安全读回。保留现场，不再执行动作。';return pending;
    }
  }
  function clear(i:Latest){
    try{
      sessionStorage.removeItem(storageKey(i));
      if(sessionStorage.getItem(storageKey(i))!==null)throw Error('unconfirmed');
      pending=null;return true;
    }catch{unsafe=true;return false;}
  }
  function push(p:WebSocket,m:ArchiveRelayInput){
    const bytes=JSON.stringify(m);
    if(s!==p||p.readyState!==WebSocket.OPEN||!current()||!readArchiveRelayInput(bytes))return false;
    try{p.send(bytes);return true;}catch{return false;}
  }
  function send(m:Exclude<ArchiveRelayInput,{kind:'hello'}>){
    if(!s||!identity||inFlight||!current()||m.seq!==seq+1||m.seq>0xffffffff)return;
    if((m.kind==='act'||m.kind==='move')&&(unsafe||pending&&m.kind!=='act'))return;
    const p=s;seq=m.seq;
    inFlight=Object.freeze({seq,kind:m.kind,command:m.kind==='act'||m.kind==='lookup'?m.command:null});
    timer=window.setTimeout(()=>disconnect('原消息结果尚未确认。重新连接后，只查原请求回执，不重发。'),8000);
    if(!push(p,m))disconnect('内容是否送达未能确认。不要重发原请求。');
    else render();
  }
  function move(direction:ArchiveRelayDir){
    if(pending||unsafe||!identity||inFlight)return;
    send({type:ARCHIVE_RELAY_IN,kind:'move',seq:seq+1,direction});
  }
  function open(){
    if(!current()||s)return;
    const url=new URL(socketPath,origin);url.protocol='wss:';
    if(url.host!==location.host||url.pathname!==socketPath||url.search||url.hash)return;
    let p:WebSocket;try{p=new WebSocket(url.href);}catch{return;}
    s=p;identity=null;last=null;seq=0;status.textContent='正在核对本人私档连接。';render();
    timer=window.setTimeout(()=>disconnect('本人会话未确认。'),8000);
    p.addEventListener('open',()=>{
      if(!push(p,{type:ARCHIVE_RELAY_IN,kind:'hello'}))disconnect('本人会话未确认。');
    });
    p.addEventListener('message',ev=>{
      if(p!==s||!current())return;
      const m=readArchiveRelayOutput(ev.data);
      if(!m){disconnect('收到未能核对的本人消息。未重发。');return;}
      if(m.kind==='ready'){
        if(identity||inFlight){disconnect('本人会话出现重复。');return;}
        resetFlight();identity=m;last=m.view;pending=recover(m);
        if(!unsafe)status.textContent=pending?'有一份原请求结果待查。只读回，不重发。':'已读到本人当前私档。';
        render();return;
      }
      const f=inFlight,i=identity;
      if(!f||!i||m.seq!==f.seq||
         (m.kind==='result'?f.kind!=='act'&&f.kind!=='lookup':m.kind!==f.kind)||
         m.kind==='result'&&(!f.command||!equalArchiveRelayRequest(m.command,f.command))||
         m.view!==null&&last!==null&&(m.view.frame<last.frame||m.view.seq<last.seq||
           m.view.frame===last.frame&&(m.view.x!==last.x||m.view.y!==last.y))){
        disconnect('本人帧或原请求引用未能核对。未重发。');return;
      }
      resetFlight();
      if(m.view)last=m.view;
      if(m.kind==='result'){
        const match=!!pending&&equalArchiveRelayRequest(pending.command,m.command);
        if(!match){disconnect('原请求与回执不符。');return;}
        const durable=m.result==='committed'||m.result==='recorded';
        const knownDenied=m.result==='denied'&&f.kind==='act';
        if(durable||knownDenied)clear(i);
        status.textContent=unsafe?'原请求记录仍待核。':
          durable?'已核对原回执 #'+m.receipt?.seq+'，'+labels[m.command.op]+'。':
          knownDenied?'本次动作未获执行。请重新读取实际可做的操作。':
          m.result==='absent'?'没有核对到该原请求的回执。不据此认定成功或重新发起。':'原请求结果仍待核。不重发。';
      }else if(m.kind==='move'&&m.result==='blocked'){
        stopWalk();status.textContent='原地形在此不能继续向前。';
      }else if(!pending)status.textContent='已读回本人当前位置。';
      render();
      if(hold&&m.kind==='move'&&m.result==='moved'&&!pending&&!unsafe){
        const direction=hold;walkTimer=window.setTimeout(()=>{walkTimer=null;if(hold===direction)move(direction);},38);
      }
    });
    p.addEventListener('close',()=>{if(p===s)disconnect(pending?'连接已断。保留原引用，只查回执。':'本人连接已断。');});
    p.addEventListener('error',()=>{if(p===s)disconnect('本人原生连接未确认。');});
  }
  function requestAction(offer:ArchiveRelayView['offers'][number]){
    const i=identity;
    if(!i||!last?.offers.includes(offer)||inFlight||pending||unsafe||!current())return;
    stopWalk();
    const command=Object.freeze({op:offer.op,ref:crypto.randomUUID(),attemptEpoch:i.attemptEpoch});
    const record=Object.freeze({scope:i.scope,actor:i.actor,command});
    if(!persist(i,record)){unsafe=true;status.textContent='无法保存原请求引用，未执行动作。';render();return;}
    pending=record;
    send({type:ARCHIVE_RELAY_IN,kind:'act',seq:seq+1,command,offer:offer.key});
  }
  function map(view:ArchiveRelayView,original:string){
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 64 40');svg.setAttribute('width','100%');
    svg.setAttribute('role','img');svg.setAttribute('aria-label','本人当前位置与原干脚示意，以实际动作判定为准');
    const frame=document.createElementNS(ns,'rect');frame.setAttribute('width','64');frame.setAttribute('height','40');
    frame.setAttribute('fill','#c8c9bc');svg.append(frame);
    let dry='';
    for(let y=0;y<40;y++)for(let x=0;x<64;){
      if(original[y*64+x]!=='1'){x++;continue;}
      const start=x;
      while(x<64&&original[y*64+x]==='1')x++;
      dry+='M'+start+' '+y+'h'+(x-start)+'v1h-'+(x-start)+'Z';
    }
    const ground=document.createElementNS(ns,'path');ground.setAttribute('d',dry);
    ground.setAttribute('fill','#faf7e7');svg.append(ground);
    for(const [label,x,y,name] of landmarks){
      const point=document.createElementNS(ns,'path');point.setAttribute('d','M'+(x-0.6)+' '+y+'h1.2M'+x+' '+(y-0.6)+'v1.2');
      point.setAttribute('stroke','#47442e');point.setAttribute('stroke-width','.25');
      const tip=document.createElementNS(ns,'title');tip.textContent=name;point.append(tip);
      const t=document.createElementNS(ns,'text');t.setAttribute('x',String(x+0.8));t.setAttribute('y',String(y));
      t.setAttribute('font-size','1.5');t.setAttribute('fill','#30362a');t.textContent=label;svg.append(point,t);
    }
    const marker=document.createElementNS(ns,'circle');marker.setAttribute('cx',String(view.x));marker.setAttribute('cy',String(view.y));
    marker.setAttribute('r','.7');marker.setAttribute('fill','#225bb0');svg.append(marker);return svg;
  }
  function render(){
    const v=last,enabled=!!identity&&!!s&&!inFlight;
    connect.disabled=s!==null;close.disabled=s===null;read.disabled=!enabled;lookup.disabled=!enabled||pending===null;
    for(const b of controls.values()){b.setAttribute('aria-disabled',String(!enabled||pending!==null||unsafe));}
    overview.replaceChildren();papers.replaceChildren();measure.replaceChildren();actions.replaceChildren();
    if(!v)return;
    if(identity)overview.append(map(v,identity.map));paper(overview,'本人位置 '+v.x.toFixed(2)+'，'+v.y.toFixed(2)+' · 帧 '+v.frame);
    title(papers,'原件与本人案卷');
    paper(papers,v.selected===null?'未选择原册。':v.selected==='roster'?'已打开北侧原值册。':'已打开南侧原回执册。');
    title(papers,'北侧原值册');paper(papers,v.roster??'尚无本人原读。');
    title(papers,'南侧原回执册');paper(papers,v.returns??'尚无本人原读。');
    paper(papers,v.lead===null?'未登记本人线索。':v.lead==='roster'?'本人的线索来自原值册。':'本人的线索来自原回执册。');
    title(measure,'本地隔离试台');
    if(v.phase!==null)paper(measure,phase[v.phase]);
    if(v.samples){
      const names=['耦合北驱','隔离北驱','独立南驱'];
      const state=(x:boolean|null)=>x===null?'本人未读':x?'有信号':'无信号';
      v.samples.forEach(([n,s],j)=>paper(measure,names[j]+'：北 '+state(n)+' / 南 '+state(s)));
    }
    if(v.complete)paper(measure,'两份原册均已亲读、本人线索已登记，且已签回这次本地试台。');
    title(actions,'当前位置可做');
    if(pending||unsafe)paper(actions,'原结果未核，不接受新动作。');
    else if(v.offers.length===0)paper(actions,'此处没有已核定的原件动作。');
    for(const o of (pending||unsafe?[]:v.offers))button(actions,labels[o.op],()=>requestAction(o)).disabled=!enabled;
  }
  window.addEventListener('blur',stopWalk);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopWalk();});
  window.addEventListener('pagehide',()=>{closed=true;disconnect('本页已经离开。');});
  window.addEventListener('pageshow',e=>{if(e.persisted&&closed)button(tools,'重新打开此页',()=>location.reload());});
  render();
}
if(typeof document!=='undefined'&&window.top===window&&window.isSecureContext&&location.protocol==='https:'&&
   route.exec(location.pathname)?.[0]===location.pathname&&!location.search&&!location.hash){
  const root=document.getElementById('archive-case-relay-phone');
  if(root?.tagName==='MAIN'&&Object.keys(root.dataset).length===1&&root.dataset.socket===location.pathname+'/socket')
    mount(root,location.pathname,root.dataset.socket);
}
