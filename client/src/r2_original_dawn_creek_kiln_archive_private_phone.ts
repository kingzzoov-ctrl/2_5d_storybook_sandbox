/** Owner's real four-region phone controls. Rendering never grants a movement or receipt. */
import {DCKA_GAME_IN,isDckaCrossOp,parseDckaGameCommand,readDckaGameOut,sameDckaGameCommand,
  type DckaDirection,type DckaGameCommand,type DckaGameIn,type DckaGameView,type DckaOffer,type DckaOp}
  from '../../shared/types/r2_original_dawn_creek_kiln_archive_private_play.ts';
const regionTitle=Object.freeze({dawn:'晨曦镇',creek:'双叉溪湾',kiln:'夜窑槽',archive:'回页发条城'});
const labels:Readonly<Partial<Record<DckaOp,string>>>=Object.freeze({
 'read-a':'看水线 A','read-b':'看水线 B','report-at-office':'向阿岭报水线','choose-postal':'看原邮班','take-postal':'本人取件',
 'deliver-postal':'原外圈站交付','return-postal':'归还原件','read-lamp':'读归灯','keep-bookmark':'记西门书签',
 'observe-downstream':'观察下游','observe-intake':'观察引水口','choose-repair':'选择工料','choose-courier':'选择邮路',
 'choose-ecology':'选择海狸支线','borrow-workshop-axe':'借原斧','return-workshop-axe':'归还原斧','gather-pine':'取松木',
 'gather-stones':'取石料','gather-grass-west':'西边收草','gather-grass-east':'东边收草','craft-boards':'制板',
 'craft-rope':'制绳','fit-rope':'装绳','fit-stone':'装石','release-fit':'撤下未交工料','repair-water':'工料首水',
 'take-post':'取邮签','stamp-post':'邮签盖章','receive-post':'现场交签','return-post':'归还邮件','courier-water':'邮路首水',
 'survey-beaver':'观察海狸','offer-rack':'摆置原料架','release-rack':'撤原料架','observe-beaver-relocated':'确认亲眼见证',
 'ecology-water':'生态首水','witness-nursery':'在原育水点作证',
 'accept-rack':'领本人箱单','inspect-dark-socket':'看暗槽','inspect-well-signs':'看井边班牌','take-crate':'取原空箱',
 'mark-crate':'标记本人原箱','return-to-stock':'归还未交原箱','deliver-crate':'原箱交入东架','confirm-return':'确认上一班回铃',
 'read-manual':'看旧手册','read-handoff':'读原交班册','file-story':'存本人班后笔记',
 'open-roster':'打开北簿','open-returns':'打开南簿','read-roster':'读北簿原页','read-returns':'读南簿原页',
 'file-lead':'留下本人的线索','relay-start':'开始隔离继电','relay-read-north':'实读北路','relay-read-south':'实读南路',
 'relay-isolate':'隔离两路','relay-select-south':'切到南路','relay-end':'关断图台','relay-abort':'停止原调试',
 'relay-sign':'签回本人继电','compare-night-records':'对照夜窑双册和回页北簿',
 'depart-west':'西门去溪湾','depart-south':'南崖去夜窑','depart-k9':'原班后货道去回页',
 'return-p0':'原货道回夜窑','return-south':'南崖口回溪湾','return-west':'西门回晨曦',
});
const route=/^\/r2\/dawn-creek-kiln-archive\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const mount=document.getElementById('dawn-creek-kiln-archive-phone');
if(mount instanceof HTMLElement&&route.exec(location.pathname)?.[0]===location.pathname&&location.protocol==='https:'&&
   mount.dataset.socket===location.pathname+'/socket')install(mount,mount.dataset.socket);
function install(root:HTMLElement,socketPath:string){
  const title=document.createElement('h1'),status=document.createElement('p'),position=document.createElement('p'),notes=document.createElement('ul');
  status.setAttribute('role','status');title.textContent='四区主线 · 本人私档';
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
  let ws:WebSocket|null=null,epoch:string|null=null,seq=0,current:DckaGameView|null=null,poll:number|null=null;
  let pending:Readonly<{seq:number;command:DckaGameCommand|null;act:boolean}>|null=null;
  let unknown=false,unknownNumber:DckaGameCommand|null=null,priorScope:string|null=null;
  const walkButtons:HTMLButtonElement[]=[];
  const text=(v:string)=>{status.textContent=v;};
  function halt(){if(poll!==null)window.clearInterval(poll);poll=null;}
  function frame(){
    const v=current;
    title.textContent=v?regionTitle[v.region]+' · 本人存档':'四区主线 · 本人私档';
    position.textContent=v?'访次 '+v.visit+'　脚点 '+Math.floor(v.x)+','+Math.floor(v.y)+'　原生帧 '+v.frame:'';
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
  function send(v:DckaGameIn):boolean{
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
      b.textContent=labels[o.op]??o.op;b.disabled=blocked;b.onclick=()=>choose(o);return b;
    }));
  }
  function command(c:DckaGameCommand,offer:string|null){
    if(!canSend()||offer!==null&&(unknown||c.attemptEpoch!==epoch))return;
    const next=seq+1;
    const m:DckaGameIn=offer===null?{type:DCKA_GAME_IN,kind:'lookup',seq:next,command:c}:
      {type:DCKA_GAME_IN,kind:'act',seq:next,command:c,offer};
    if(!send(m))return;
    pending=Object.freeze({seq:next,command:c,act:offer!==null});seq=next;
    number.value=JSON.stringify(c);paint();
  }
  function choose(o:DckaOffer){
    if(!canSend()||!epoch||unknown||!current?.offers.some(x=>x.op===o.op&&x.key===o.key))return;
    halt();
    if(o.op==='report-at-office'||o.op==='file-story'||o.op==='compare-night-records'){
      const group=document.createElement('fieldset'),legend=document.createElement('legend');
      legend.textContent=labels[o.op]??o.op;group.append(legend);
      const pick=(label:string,extra:Record<string,unknown>)=>{
        const b=document.createElement('button');b.type='button';b.textContent=label;
        b.onclick=()=>{if(!epoch||!current?.offers.some(x=>x.key===o.key&&x.op===o.op))return;
          const c=parseDckaGameCommand({op:o.op,ref:crypto.randomUUID(),attemptEpoch:epoch,...extra});
          if(c)command(c,o.key);};group.append(b);
      };
      if(o.op==='report-at-office'){
        for(const aWet of [true,false])for(const bWet of [true,false])pick(
          'A '+(aWet?'达线':'未达线')+'，B '+(bWet?'达线':'未达线'),{aWet,bWet});
      }else if(o.op==='file-story'){
        pick('先确认上一班回铃',{answer:'confirm-return-first'});
        pick('两班一起鸣铃',{answer:'ring-together'});
      }else{
        pick('只记录两地交班规矩不同',{answer:'different-handoff-rules'});
        pick('同为清晨证明因果相同',{answer:'same-morning-proves-cause'});
      }
      const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';cancel.onclick=paint;group.append(cancel);
      actions.replaceChildren(group);return;
    }
    const c=parseDckaGameCommand({op:o.op,ref:crypto.randomUUID(),attemptEpoch:epoch});
    if(c)command(c,o.key);
  }
  function move(direction:DckaDirection){
    if(!canSend()||!current||unknown)return;
    const next=seq+1;
    if(!send({type:DCKA_GAME_IN,kind:'move',seq:next,direction}))return;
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
    try{const c=parseDckaGameCommand(JSON.parse(number.value));if(c){halt();command(c,null);}else text('原号文本无效。');}
    catch{text('原号文本无效。');}
  };
  function reconnect(){
    if(ws&&ws.readyState<WebSocket.CLOSING)return;
    halt();current=null;epoch=null;seq=0;
    if(pending?.act&&pending.command){unknown=true;unknownNumber=pending.command;}
    pending=null;
    const u=new URL(socketPath,location.origin);u.protocol='wss:';
    const c=new WebSocket(u);ws=c;text('正在连接同一本人存档。');paint();
    c.onopen=()=>{if(ws===c)send({type:DCKA_GAME_IN,kind:'hello'});};
    c.onmessage=e=>{
      if(ws!==c)return;
      const o=readDckaGameOut(e.data);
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
          if(!p.command||!sameDckaGameCommand(p.command,o.command)){halt();c.close();return;}
          if(o.receipt){
            receiptText.textContent=(o.result==='historical'?'已存原号：':'已办理：')+(labels[o.receipt.op]??o.receipt.op)+
              (o.receipt.summary?'。'+o.receipt.summary:'');
            if(!unknown||unknownNumber!==null&&sameDckaGameCommand(unknownNumber,o.command)){
              unknown=false;unknownNumber=null;
            }
          }else if(o.result==='unknown'){if(p.act||!unknownNumber)unknownNumber=o.command;unknown=true;text('原号未确认，只读核对，不要重做。');}
          else if(o.result==='absent')text('当前存档未找到这个原号。未再次办理。');
          else text('现场条件不符，未办理。');
          current=o.view;
          if(o.result==='committed'&&isDckaCrossOp(o.command.op)){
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
