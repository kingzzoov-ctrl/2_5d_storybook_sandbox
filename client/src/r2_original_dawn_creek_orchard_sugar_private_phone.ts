/** Owner's real supply-journey phone controls. Rendering never grants a movement or receipt. */
import {DCOS_GAME_IN,isDcosCrossOp,parseDcosGameCommand,readDcosGameOut,sameDcosGameCommand,
  type DcosDirection,type DcosGameCommand,type DcosGameIn,type DcosGameView,type DcosOffer,type DcosOp}
  from '../../shared/types/r2_original_dawn_creek_orchard_sugar_private_play.ts';
const regionTitle=Object.freeze({dawn:'晨曦镇',creek:'双叉溪湾',orchard:'果园河原',ferry:'同批专用渡船',sugar:'糖汐滩'});
const labels:Readonly<Partial<Record<DcosOp,string>>>=Object.freeze({
 'read-a':'看水线 A','read-b':'看水线 B','report-at-office':'向阿岭报水线','choose-postal':'看原邮班','take-postal':'本人取件',
 'deliver-postal':'原外圈站交付','return-postal':'归还原件','read-lamp':'读归灯','keep-bookmark':'记西门书签',
 'observe-downstream':'观察下游','observe-intake':'观察引水口','choose-repair':'选择工料','choose-courier':'选择邮路',
 'choose-ecology':'选择海狸支线','borrow-workshop-axe':'借原斧','return-workshop-axe':'归还原斧','gather-pine':'取松木',
 'gather-stones':'取石料','gather-grass-west':'西边收草','gather-grass-east':'东边收草','craft-boards':'制板',
 'craft-rope':'制绳','fit-rope':'装绳','fit-stone':'装石','release-fit':'撤下未交工料','repair-water':'工料首水',
 'take-post':'取邮签','stamp-post':'邮签盖章','receive-post':'现场交签','return-post':'归还邮件','courier-water':'邮路首水',
 'survey-beaver':'观察海狸','offer-rack':'摆置原料架','release-rack':'撤原料架','observe-beaver-relocated':'确认亲眼见证',
 'ecology-water':'生态首水','witness-nursery':'在原育水点作证',
 'file-g':'本人记河原 G','observe-h':'观察 H 原址','observe-f':'观察 F 原址','brake-m':'查西磨制动','brake-n':'查东磨制动',
 'file-survey':'本人存勘察','take-first-wheat':'取唯一原首麦','sow':'播种原田','harvest':'收割原株','pickup':'拾取原收成',
 'reserve-j':'原 J 预约','file-j':'原 J 分签','cancel-j':'撤原 J 预约','mill-m':'原西磨','mill-n':'原东磨',
 'file-paid-pair':'记录本人双磨原付','handoff-k':'把两份原粉交 K','dry-seal-k':'在 K 实际干封原批',
 'load':'在原 K 给渡船装本批','cancel-load':'撤回尚未出发的原批','unload':'在糖汐北岸卸同一批',
 'read-low':'亲读低沟水尺','read-north':'亲读北岸水尺','dispatch':'原席接本批炉单','bake':'原炉用同份河原粉制点心',
 'choose-north':'选北阴棚路线','choose-south':'选南干岸路线','place-north':'北阴棚原槽留托／封存','place-south':'南干岸原槽留托／封存',
 'take-north':'取北阴棚同件','take-south':'取南干岸同件',
 'sign-dry':'核实干封','receive':'原当值席实收','read-k-receipt':'返回 K 查本批已实收原条',
 'depart-west':'走原西门去溪湾','depart-north':'走溪湾北口去河原','board-k':'从原 K 实际登船',
 'land-north':'从船舱到糖汐北岸','board-north':'从北岸实际登返程船','land-k':'从船舱返回 K',
 'return-north':'从河原原口返回溪湾','return-west':'沿原路回晨曦',
});
const route=/^\/r2\/dawn-creek-orchard-sugar\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const mount=document.getElementById('dawn-creek-orchard-sugar-phone');
if(mount instanceof HTMLElement&&route.exec(location.pathname)?.[0]===location.pathname&&location.protocol==='https:'&&
   mount.dataset.socket===location.pathname+'/socket')install(mount,mount.dataset.socket);
function install(root:HTMLElement,socketPath:string){
  const title=document.createElement('h1'),status=document.createElement('p'),position=document.createElement('p'),notes=document.createElement('ul');
  status.setAttribute('role','status');title.textContent='河原糖汐供应主线 · 本人私档';
  const terrain=document.createElement('canvas');terrain.setAttribute('aria-label','本人脚边实际地形示意');
  const showKey=document.createElement('p');showKey.textContent='蓝色是本人，深灰是实障，蓝绿是水，浅橙是物件。地形图不是通行许可。';
  const actions=document.createElement('section'),movePad=document.createElement('section'),verify=document.createElement('section');
  actions.setAttribute('aria-label','现场可办动作');movePad.setAttribute('aria-label','移动和等候');
  const receiptText=document.createElement('p'),number=document.createElement('textarea');number.rows=2;
  number.placeholder='同一原号核对（可粘贴原号文本）';number.setAttribute('aria-label','原号核对文本');
  const check=document.createElement('button');check.type='button';check.textContent='只读核对原号';
  const connectButton=document.createElement('button');connectButton.type='button';connectButton.textContent='连接本人档';
  verify.append(receiptText,number,check);
  root.replaceChildren(title,status,position,terrain,showKey,movePad,actions,verify,connectButton);
  let ws:WebSocket|null=null,epoch:string|null=null,seq=0,current:DcosGameView|null=null,poll:number|null=null;
  let pending:Readonly<{seq:number;command:DcosGameCommand|null;act:boolean}>|null=null;
  let unknown=false,unknownNumber:DcosGameCommand|null=null,priorScope:string|null=null,sailing:number|null=null;
  const walkButtons:HTMLButtonElement[]=[];
  const text=(v:string)=>{status.textContent=v;};
  function halt(){if(poll!==null)window.clearInterval(poll);poll=null;}
  function frame(){
    const v=current;
    title.textContent=v?regionTitle[v.region]+' · 本人存档':'河原糖汐供应主线 · 本人私档';
    position.textContent=v?'访次 '+v.visit+'　脚点 '+Math.floor(v.x)+','+Math.floor(v.y)+'　原生帧 '+v.frame+(v.voyageFramesLeft===null?'':'　实船余程 '+Math.ceil(v.voyageFramesLeft/32)+' 逻辑秒'):'';
    notes.replaceChildren(...(v?.lines??[]).map(line=>{const li=document.createElement('li');li.textContent=line;return li;}));
    const ctx=terrain.getContext('2d');
    if(v&&ctx){
      const g=v.ground,w=18;
      terrain.width=g.width*w;terrain.height=g.height*w;
      for(let j=0;j<g.height;j++)for(let i=0;i<g.width;i++){
        const c=g.cells[j*g.width+i];
        ctx.fillStyle=c==='X'?'#4d5359':c==='~'?'#467b7c':c==='#'?'#d69b63':'#e6dec9';
        ctx.fillRect(i*w,j*w,w-1,w-1);
      }
      ctx.fillStyle='#125baa';ctx.beginPath();ctx.arc((v.x-g.x0)*w,(v.y-g.y0)*w,w*.34,0,Math.PI*2);ctx.fill();
    }else{terrain.width=0;terrain.height=0;}
  }
  root.insertBefore(notes,actions);
  function canSend(){return ws?.readyState===WebSocket.OPEN&&epoch!==null&&pending===null&&seq<0xffffffff;}
  function send(v:DcosGameIn):boolean{
    try{
      if(ws?.readyState!==WebSocket.OPEN)return false;
      ws.send(JSON.stringify(v));return true;
    }catch{return false;}
  }
  function paint(){
    frame();
    const ok=canSend(),blocked=!ok||unknown||current===null;
    walkButtons.forEach(b=>b.disabled=blocked);
    check.disabled=!ok;
    connectButton.disabled=!!ws&&ws.readyState<WebSocket.CLOSING;
    actions.replaceChildren(...(current?.offers??[]).map(o=>{
      const b=document.createElement('button');b.type='button';b.style.minHeight='44px';b.style.minWidth='44px';
      b.textContent=(labels[o.op]??o.op)+('plot' in o?' · 第 '+o.plot+' 田':'');b.disabled=blocked;b.onclick=()=>choose(o);return b;
    }));
    const inVoyage=(v: DcosGameView|null)=>v!==null&&v.region==='ferry'&&v.voyageFramesLeft!==null&&v.voyageFramesLeft>0;
    if((!inVoyage(current)||unknown||!epoch)&&sailing!==null){window.clearInterval(sailing);sailing=null;}
    if(inVoyage(current)&&!unknown&&epoch&&sailing===null){
      // The pulse asks the server to advance one real native frame. Client
      // wall time does not settle a voyage or mark it arrived.
      sailing=window.setInterval(()=>{if(inVoyage(current)&&poll===null&&!document.hidden)move('wait');},34);
    }
  }
  function command(c:DcosGameCommand,offer:string|null){
    if(!canSend()||offer!==null&&(unknown||c.attemptEpoch!==epoch))return;
    const next=seq+1;
    const m:DcosGameIn=offer===null?{type:DCOS_GAME_IN,kind:'lookup',seq:next,command:c}:
      {type:DCOS_GAME_IN,kind:'act',seq:next,command:c,offer};
    if(!send(m))return;
    pending=Object.freeze({seq:next,command:c,act:offer!==null});seq=next;
    number.value=JSON.stringify(c);paint();
  }
  function choose(o:DcosOffer){
    if(!canSend()||!epoch||unknown||!current?.offers.some(x=>x.op===o.op&&x.key===o.key))return;
    halt();
    if(o.op==='report-at-office'){
      const group=document.createElement('fieldset'),legend=document.createElement('legend');
      legend.textContent=labels[o.op]??o.op;group.append(legend);
      const pick=(label:string,extra:Record<string,unknown>)=>{
        const b=document.createElement('button');b.type='button';b.textContent=label;
        b.onclick=()=>{if(!epoch||!current?.offers.some(x=>x.key===o.key&&x.op===o.op))return;
          const c=parseDcosGameCommand({op:o.op,ref:crypto.randomUUID(),attemptEpoch:epoch,...extra});
          if(c)command(c,o.key);};group.append(b);
      };
      for(const aWet of [true,false])for(const bWet of [true,false])pick(
        'A '+(aWet?'达线':'未达线')+'，B '+(bWet?'达线':'未达线'),{aWet,bWet});
      const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';cancel.onclick=paint;group.append(cancel);
      actions.replaceChildren(group);return;
    }
    const {key:_key,...work}=o;
    const c=parseDcosGameCommand({...work,ref:crypto.randomUUID(),attemptEpoch:epoch});
    if(c)command(c,o.key);
  }
  function move(direction:DcosDirection){
    if(!canSend()||!current||unknown)return;
    const next=seq+1;
    if(!send({type:DCOS_GAME_IN,kind:'move',seq:next,direction}))return;
    pending=Object.freeze({seq:next,command:null,act:false});seq=next;
    // Leave the pressed move controls mounted during its real native pulse.
    check.disabled=true;for(const b of Array.from(actions.querySelectorAll('button')))b.disabled=true;
  }
  const dirs=[['north','北 ↑'],['west','西 ←'],['wait','等候'],['east','东 →'],['south','南 ↓']] as const;
  for(const [dir,caption] of dirs){
    const b=document.createElement('button');b.type='button';b.textContent=caption;
    b.onpointerdown=e=>{if(b.disabled||e.button!==0)return;e.preventDefault();halt();
      try{b.setPointerCapture(e.pointerId);}catch{/* a single pulse remains safe */}
      move(dir);poll=window.setInterval(()=>move(dir),70);};
    b.onpointerup=halt;b.onpointercancel=halt;b.onlostpointercapture=halt;
    b.onclick=e=>{if(e.detail===0)move(dir);};
    walkButtons.push(b);movePad.append(b);
  }
  window.addEventListener('blur',halt);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)halt();});
  check.onclick=()=>{
    if(!canSend())return;
    try{const c=parseDcosGameCommand(JSON.parse(number.value));if(c){halt();command(c,null);}else text('原号文本无效。');}
    catch{text('原号文本无效。');}
  };
  function reconnect(){
    if(ws&&ws.readyState<WebSocket.CLOSING)return;
    halt();current=null;epoch=null;seq=0;
    if(pending?.act&&pending.command){unknown=true;unknownNumber=pending.command;}
    pending=null;
    const u=new URL(socketPath,location.origin);u.protocol='wss:';
    const c=new WebSocket(u);ws=c;text('正在连接同一本人存档。');paint();
    c.onopen=()=>{if(ws===c)send({type:DCOS_GAME_IN,kind:'hello'});};
    c.onmessage=e=>{
      if(ws!==c)return;
      const o=readDcosGameOut(e.data);
      if(!o){halt();c.close();return;}
      if(o.kind==='ready'){
        if(epoch!==null||priorScope!==null&&priorScope!==o.scope){halt();c.close();return;}
        priorScope=o.scope;epoch=o.attemptEpoch;current=o.view;
        text(unknown?'上次原号待核，可只读核对，不能重复办理。':'本人原地已就绪。');
      }else{
        const p=pending;
        if(!p||p.seq!==o.seq){halt();c.close();return;}
        pending=null;
        if(o.kind==='result'){
          if(!p.command||!sameDcosGameCommand(p.command,o.command)){halt();c.close();return;}
          if(o.receipt){
            receiptText.textContent=(o.result==='historical'?'已存原号：':'已办理：')+(labels[o.receipt.op]??o.receipt.op)+
              (o.receipt.summary?'。'+o.receipt.summary:'');
            if(!unknown||unknownNumber!==null&&sameDcosGameCommand(unknownNumber,o.command)){
              unknown=false;unknownNumber=null;
            }
          }else if(o.result==='unknown'){if(p.act||!unknownNumber)unknownNumber=o.command;unknown=true;text('原号未确认，只读核对，不要重做。');}
          else if(o.result==='absent')text('当前存档未找到这个原号。未再次办理。');
          else text('现场条件不符，未办理。');
          current=o.view;
          if(o.result==='committed'&&isDcosCrossOp(o.command.op)){
            halt();current=null;text('原路已交接。旧连接结束后点“连接本人档”。');
          }
        }else{
          current=o.view;
          if(o.kind==='move'&&o.result==='blocked')text('这个方向暂不能走。');
        }
      }
      paint();
    };
    c.onclose=()=>{
      if(ws!==c)return;
      const p=pending;halt();ws=null;epoch=null;pending=null;current=null;
      if(p?.act&&p.command){
        unknown=true;unknownNumber=p.command;number.value=JSON.stringify(p.command);text('连接断开，原号未确认。重新连接后只读核对。');
      }else if(!unknown)text('连接已结束。可以手动连接同一存档。');
      paint();
    };
    c.onerror=()=>{if(ws===c){halt();c.close();}};
  }
  connectButton.onclick=reconnect;
  paint();reconnect();
}
