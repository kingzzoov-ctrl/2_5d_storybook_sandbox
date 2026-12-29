/** Explicitly selected own Orchard mobile entry bundle. Never imported by the
 * ordinary game. The protected composer serves it beside the same-origin WSS. */
import {
  ORCHARD_OWN_PHONE_INPUT,ORCHARD_OWN_WIDTH,ORCHARD_OWN_HEIGHT,ORCHARD_OWN_J_AFTERWORD,equalOriginalOrchardOwnCommand,
  originalOrchardPhoneRef,readOriginalOrchardOwnCommand,readOriginalOrchardPhoneOutput,
  type OrchardOwnCommand,type OrchardOwnDirection,type OrchardOwnPhoneView,type OrchardOwnWork,
} from '../../shared/types/r2_original_orchard_private_play.ts';

const labels:Record<OrchardOwnWork['op'],string>={
  'file-g':'在 G 签到','observe-h':'读 H 晒场水阶','observe-f':'读 F 低水阶',
  'brake-m':'试西磨制动','brake-n':'试东磨制动','file-survey':'登记本人勘验',
  'take-first-wheat':'领取原首粒麦','sow':'播种','harvest':'收割','pickup':'拾入原包',
  'reserve-j':'在 J 分签五粒','cancel-j':'撤回未磨分签','file-j':'登记本人分签',
  'mill-m':'在 M 实磨','mill-n':'在 N 实磨','file-paid-pair':'登记两张原磨单',
  'handoff-k':'在 K 本地交托','dry-seal-k':'在 K 干封',
};
const phases:Record<OrchardOwnPhoneView['stage'],string>={
  unknown:'当前工序待核',arrival:'G 到岸签到',survey:'H/F 读水阶，M/N 试制动',
  grow:'先取三号田的原麦播下。首株拾得两粒后都播下；先拾其中一株，从这一批再播一粒。再拾另一株和新株，凑齐五粒。别先混批再播，J 才能核实。',reserve:'到农仓 J 分签并登记',
  mill:'分别去 M、N 实磨，登记两单',
  'mill-stopped':'此单已撤。已磨不退，本访不能再续首磨。可用原余粮继续种收。',
  handoff:'到 K 本地交托', 'dry-seal':'后续真 K 当班时干封',
  sealed:'本人原干封已记录',
};
const fieldText={unknown:'待核',empty:'无作物',growing:'生长中',ripe:'已成熟',cut:'已割，待拾'} as const;
const landmarks=[[4,16,'G'],[10,16,'H'],[20,18,'F'],[18,10,'J'],[10,8,'M'],[26,6,'N'],[34,10,'K']] as const;
const palette:Record<string,string>={R:'#514d43',D:'#ddd5aa',F:'#8e633a',W:'#397d91',S:'#bf874d'};
type Payload=Readonly<{kind:'view'}|{kind:'move';direction:OrchardOwnDirection}|
  {kind:'act'|'settle';command:OrchardOwnCommand}|{kind:'check';command:OrchardOwnCommand;attemptEpoch:string|null}>;
type SavedAttempt=Readonly<{command:OrchardOwnCommand;attemptEpoch:string}>;
function readSavedAttempt(value:unknown):SavedAttempt|null{
  if(typeof value!=='object'||value===null||Object.getPrototypeOf(value)!==Object.prototype)return null;
  const row=value as Record<string,unknown>;
  if(Object.keys(row).length!==2||!Object.hasOwn(row,'command')||!Object.hasOwn(row,'attemptEpoch')||
     !originalOrchardPhoneRef(row.attemptEpoch))return null;
  const command=readOriginalOrchardOwnCommand(row.command);
  return command?Object.freeze({command,attemptEpoch:row.attemptEpoch}):null;
}

function mount(root:HTMLElement){
  const wsPath=root.dataset.socket;
  if(location.protocol!=='https:'||!wsPath||
     !/^\/r2\/orchard\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}\/socket$/.test(wsPath)||
     wsPath!==location.pathname+'/socket')return;
  const cache='own-orchard-pending:'+location.pathname;
  let socket:WebSocket|null=null,epoch:string|null=null,seq=0,view:OrchardOwnPhoneView|null=null;
  let outstanding:SavedAttempt|null=null,checked:OrchardOwnCommand|null=null;
  let moving:OrchardOwnDirection|null=null,waiting=false,operationWaiting=false;
  // The native role/clock view is factual only at its received frame.
  // A local pending request cannot continue displaying it as current.
  let dutyFresh=false;
  try{
    const saved=sessionStorage.getItem(cache);
    if(saved!==null&&saved.length<=768)outstanding=readSavedAttempt(JSON.parse(saved));
  }catch{/* The authoritative native read remains available. */}

  function node<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string){
    const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;
  }
  function button(text:string,run:()=>void){
    const b=node('button',text);b.type='button';
    b.addEventListener('click',e=>{if(e.isTrusted)run();});return b;
  }
  const title=node('h1','果园河原');
  const status=node('p','正在核对本人私档。');status.setAttribute('role','status');
  const chapter=node('p'),inventory=node('p'),fields=node('p'),duty=node('p'),
    actions=node('section'),foot=node('section');
  const word=node('p','G 到岸 · H 晒场 · F 水阶 · J 农仓 · M/N 双磨 · K 渡工。');
  const canvas=node('canvas');
  const px=12;
  canvas.width=ORCHARD_OWN_WIDTH*px;canvas.height=ORCHARD_OWN_HEIGHT*px;
  canvas.setAttribute('aria-label','原河原地形与本人当前位置');
  const ctx=canvas.getContext('2d');
  const refresh=button('读取当前原现场',()=>{if(!waiting&&send({kind:'view'}))waiting=true;});
  const reconnect=button('重新连接本人私档',connect);
  const cls=node('style');
  cls.textContent='body{margin:0;background:#f8f2dd;color:#241f18;font:16px system-ui}'+
    '#own-orchard-root{max-width:48rem;margin:auto;padding:.85rem}h1{margin:.3rem 0}'+
    'canvas{display:block;width:100%;height:auto;background:#5b574b}p{margin:.55rem 0}'+
    'button{min-height:44px;margin:.2rem;padding:.45rem .8rem;font:inherit;touch-action:manipulation}'+
    'button[data-direction]{min-width:44px;touch-action:none}section{margin:.45rem 0}';
  document.head.append(cls);
  root.replaceChildren(title,status,word,canvas,chapter,inventory,fields,duty,foot,actions,refresh,reconnect);

  function persist(attempt:SavedAttempt){
    try{
      const bytes=JSON.stringify(attempt);
      sessionStorage.setItem(cache,bytes);
      return sessionStorage.getItem(cache)===bytes;
    }catch{return false;}
  }
  function forget(command:OrchardOwnCommand){
    if(outstanding===null||!equalOriginalOrchardOwnCommand(outstanding.command,command))return;
    outstanding=null;
    try{sessionStorage.removeItem(cache);}catch{/* Readback remains safe if the old reference reappears. */}
  }
  function hideOwnDuty(){
    dutyFresh=false;
    try{duty.textContent='原时钟／工位状态待核。';}catch{/* Display cannot change the native send result. */}
  }
  function enqueue(payload:Payload,requireEpoch?:string):'not-queued'|'queued'|'uncertain' {
    const s=socket,current=epoch,next=seq+1;
    if(!s||s.readyState!==WebSocket.OPEN||!current||(requireEpoch!==undefined&&current!==requireEpoch)||
       !Number.isSafeInteger(next))return 'not-queued';
    let bytes:string;
    try{bytes=JSON.stringify({type:ORCHARD_OWN_PHONE_INPUT,epoch:current,seq:next,...payload});}
    catch{return 'not-queued';}
    if(socket!==s||epoch!==current||s.readyState!==WebSocket.OPEN)return 'not-queued';
    // No DOM or user callback enters the original final enqueue cut.
    // Only the local flag changes until the actual send is attempted.
    dutyFresh=false;
    try{
      s.send(bytes);
      seq=next;
      return socket===s&&epoch===current?'queued':'uncertain';
    }catch{
      // Once browser send was invoked, do not guess whether it accepted bytes.
      try{s.close();}catch{/* Retain the exact unresolved reference. */}
      return 'uncertain';
    }finally{hideOwnDuty();}
  }
  const send=(payload:Payload)=>enqueue(payload)==='queued';
  function act(work:OrchardOwnWork){
    if(!view||checked||outstanding||view.held||operationWaiting||waiting)return;
    const attemptEpoch=epoch,command=typeof crypto?.randomUUID==='function'?
      readOriginalOrchardOwnCommand({...work,ref:crypto.randomUUID()}):null;
    if(!command||!originalOrchardPhoneRef(attemptEpoch)){
      status.textContent='未能为本次操作保留原号，未发送。';return;
    }
    const saved=Object.freeze({command,attemptEpoch});
    if(!persist(saved)){
      status.textContent='未能为本次操作保留原号，未发送。';return;
    }
    outstanding=saved;moving=null;
    const delivered=enqueue({kind:'act',command},attemptEpoch);
    if(delivered==='queued'){
      operationWaiting=true;status.textContent='正在核对本次原操作。';
    }else if(delivered==='not-queued'){
      forget(command);
      status.textContent='请求还未交给连接发送。';
    }else{
      status.textContent='当前未确认收到原请求。保留原号，先查账，不重做。';
    }
    render();
  }
  function check(command:OrchardOwnCommand,attemptEpoch:string|null,settle=false){
    if(checked||operationWaiting||waiting)return;
    if(settle&&(!view?.held||!equalOriginalOrchardOwnCommand(view.held,command)))return;
    moving=null;
    if(send(settle?{kind:'settle',command}:{kind:'check',command,attemptEpoch})){
      checked=command; operationWaiting=true;status.textContent='正在查这一笔原号。';render();
    }
  }
  function draw(v:OrchardOwnPhoneView|null){
    if(!ctx)return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if(!v)return;
    for(let y=0;y<ORCHARD_OWN_HEIGHT;y++)for(let x=0;x<ORCHARD_OWN_WIDTH;x++){
      ctx.fillStyle=palette[v.terrain[y*ORCHARD_OWN_WIDTH+x]!]!;
      ctx.fillRect(x*px,y*px,px,px);
    }
    ctx.font='bold 12px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    for(const [x,y,t] of landmarks){
      ctx.fillStyle='#282217';ctx.fillText(t,(x+.5)*px,(y+.5)*px);
    }
    ctx.fillStyle='#a32539';ctx.strokeStyle='#fff8df';ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(v.x*px,v.y*px,4.5,0,Math.PI*2);ctx.fill();ctx.stroke();
  }
  function render(){
    draw(view);
    reconnect.disabled=socket!==null;
    refresh.disabled=epoch===null||waiting;
    chapter.textContent=view?phases[view.stage]:'未确认原现场。';
    inventory.textContent=view?.bag?'本人现包：麦 '+view.bag.wheat+'，粉 '+view.bag.flour+'。':'本人现包待核。';
    fields.textContent=view?view.fields.map(f=>f.plot+' 田 '+fieldText[f.condition]).join(' · '):'五田状态待核。';
    const fact=dutyFresh&&!waiting&&!operationWaiting&&!outstanding&&!checked&&!view?.held?view?.duty:null;
    if(!fact)duty.textContent='原时钟／工位状态待核。';
    else{
      const minutes=Math.floor(fact.hour*60),clock=String(Math.floor(minutes/60)).padStart(2,'0')+':'+
        String(minutes%60).padStart(2,'0'), prefix='最近核实原帧 '+view!.frame+' · 河原游戏钟 '+clock+(fact.night?' · 夜间':' · 白天');
      if(fact.desk===null)duty.textContent=prefix+'。到 J/M/N/K 的原干脚可读当前工位。';
      else{
        const deskName={farm:'J 农仓',west:'M 西磨',east:'N 东磨',ferry:'K 渡台'} as const;
        const detail={
          'on-duty':'本拍已核实原岗实际在值。',
          night:'原班现在是夜间，请等原班时窗。',
          'other-shift':'原班当前还未轮到本站。',
          'station-unconfirmed':'当前工位干脚或通行待核。',
          'attendance-unconfirmed':'当前未核到实际在岗，不代表缺席。',
          unknown:'当前原岗状态待核，不判缺席。',
        } as const;
        duty.textContent=prefix+' · '+deskName[fact.desk]+'：'+detail[fact.status]+
          ' 工位读数不代替原实作许可。';
      }
    }
    const links:HTMLButtonElement[]=[];
    if(outstanding)links.push(button('查上次原号 · '+labels[outstanding.command.op],()=>{
      if(outstanding)check(outstanding.command,outstanding.attemptEpoch);
    }));
    const held=view?.held;
    if(held){
      // This browser may not possess the original attempt epoch. Ask only
      // for a native receipt rather than inventing an epoch for a denial.
      if(!outstanding||!equalOriginalOrchardOwnCommand(outstanding.command,held))
        links.push(button('查本站保留原号 · '+labels[held.op],()=>check(held,null)));
      links.push(button('处理原待核回执 · 不重做',()=>check(held,null,true)));
    }else if(view&&!outstanding)for(const work of view.offers){
      const label=work.op==='cancel-j'&&view.stage==='mill'?'撤签（若已磨，不退且本访不能续磨）':
        work.op==='cancel-j'&&view.stage==='dry-seal'?'释放原留种（不退已磨）':labels[work.op];
      links.push(button(label+('plot' in work?'第 '+work.plot+' 田':''),()=>act(work)));
    }
    for(const b of links)b.disabled=operationWaiting||checked!==null||epoch===null;
    actions.replaceChildren(...links);
    for(const b of stepButtons)b.disabled=!(view?.move&&!view.held&&!outstanding&&!operationWaiting&&epoch);
  }
  function step(){
    if(moving&&view?.move&&!view.held&&!outstanding&&!waiting&&!operationWaiting&&send({kind:'move',direction:moving}))
      waiting=true;
  }
  const directions=[['north','↑'],['west','←'],['south','↓'],['east','→']] as const;
  const stepButtons=directions.map(([dir,symbol])=>{
    const b=node('button',symbol);b.type='button';b.dataset.direction=dir;
    b.setAttribute('aria-label',({north:'向北',east:'向东',south:'向南',west:'向西'})[dir]);
    b.addEventListener('pointerdown',e=>{
      if(!e.isTrusted||e.button!==0||!e.isPrimary||b.disabled)return;
      e.preventDefault(); b.setPointerCapture(e.pointerId);moving=dir;step();
    });
    for(const name of ['pointerup','pointercancel','lostpointercapture'] as const)b.addEventListener(name,()=>{
      if(moving===dir)moving=null;
    });
    b.addEventListener('keydown',e=>{
      if(e.isTrusted&&!e.repeat&&!b.disabled&&(e.key==='Enter'||e.key===' ')){
        e.preventDefault();moving=dir;step();moving=null;
      }
    });
    foot.append(b);return b;
  });
  function connect(){
    if(socket!==null)return;
    let s:WebSocket;
    try{s=new WebSocket('wss://'+location.host+wsPath);}
    catch{status.textContent='无法打开本人河原连接，尚未入席。';return;}
    socket=s;status.textContent='正在连接本人河原私档。';render();
    s.onopen=()=>{
      if(socket===s){
        try{s.send(JSON.stringify({type:ORCHARD_OWN_PHONE_INPUT,kind:'hello'}));}catch{s.close();}
      }
    };
    s.onmessage=e=>{
      if(socket!==s)return;
      const message=readOriginalOrchardPhoneOutput(e.data);
      if(!message||(epoch!==null&&message.epoch!==epoch)){hideOwnDuty();s.close();return;}
      epoch=message.epoch;
      if(message.kind==='view'){
        if(view&&message.view.frame<view.frame){hideOwnDuty();s.close();return;}
        view=message.view;waiting=false;
        // A view arriving in place of a still-expected result is not a
        // freshly available duty sample. Keep pending and native hold rules.
        dutyFresh=!operationWaiting&&!outstanding&&!checked&&view.held===null;
        if(operationWaiting){
          // An updated view without the expected result cannot settle it.
          operationWaiting=false;checked=null;
          status.textContent='原操作结果待核，先查原号。';
        }else if(status.textContent==='正在连接本人河原私档。')status.textContent='已确认本人当前河原。';
      }else if(message.kind==='wait'){
        hideOwnDuty();
        view=null;moving=null;waiting=false;operationWaiting=false;checked=null;
        status.textContent='原现场暂未确认。保留原号，不重做。';
      }else{
        const target=checked??outstanding?.command;
        if(!target||target.ref!==message.ref||target.op!==message.op||
           (checked===null&&outstanding?.attemptEpoch!==message.epoch)){hideOwnDuty();s.close();return;}
        hideOwnDuty();
        const ownFreshJWord=checked===null&&outstanding!==null&&outstanding.attemptEpoch===message.epoch&&
          outstanding.command.op==='reserve-j'&&message.outcome==='committed'?message.jAfterwordFrame:undefined;
        checked=null;operationWaiting=false;
        const messages={committed:'已收到这一笔原操作。',historical:'查到这一笔旧收条，不代表此刻库存或到岗。',
          'not-run':'已确认这笔原操作未执行。',unconfirmed:'这笔原号仍待核，不要重做。'} as const;
        status.textContent=messages[message.outcome]+(ownFreshJWord===undefined?'':
          ' 禾子（本次原分签，原帧 '+ownFreshJWord+'）：'+ORCHARD_OWN_J_AFTERWORD);
        if(message.outcome!=='unconfirmed')forget(target);
      }
      render();
    };
    s.onclose=()=>{
      if(socket!==s)return;
      hideOwnDuty();
      socket=null;epoch=null;seq=0;view=null;moving=null;waiting=false;operationWaiting=false;checked=null;
      status.textContent=outstanding?'连接已断，保留原号。重连后先查询，不重做。':'连接已断，尚未重新确认本人状态。';
      render();
    };
  }
  window.addEventListener('blur',()=>{moving=null;});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)moving=null;});
  window.addEventListener('pagehide',()=>{moving=null;socket?.close();});
  window.setInterval(step,100);
  window.setInterval(()=>{
    if(!document.hidden&&!moving&&!waiting&&!operationWaiting&&send({kind:'view'}))waiting=true;
  },1500);
  render();connect();
}
const root=document.getElementById('own-orchard-root');
if(root instanceof HTMLElement)mount(root);
