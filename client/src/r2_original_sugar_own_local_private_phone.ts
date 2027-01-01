/** Original Sugar @1 private phone: observes and offers, never writes locally. */
import {
  SUGAR_OWN_LOCAL_GAME_FORMAT,SUGAR_OWN_LOCAL_GAME_IN,readSugarOwnLocalInput,readSugarOwnLocalOutput,sugarRef,isSugarOwnLocalAction,
  type SugarDirection,type SugarOwnLocalAction,type SugarOwnLocalAttempt,type SugarOwnLocalOffer,type SugarOwnLocalView,
} from '../../shared/types/r2_original_sugar_own_local_private_play.ts';
const root=document.getElementById('original-sugar-own-local-root');
const copy:Readonly<Record<SugarOwnLocalAction,string>>=Object.freeze({
  'read-low-marker':'读低滩界牌','read-low-gauge':'实读低滩水尺','read-north-gauge':'实读北棚水尺','file-survey':'交本人双尺记录',
  'gather-nw':'采西北麦株','gather-sw':'采西南麦株','gather-ne':'采东北麦株','gather-se':'采东南麦株',
  mill:'交两束原麦磨粉',bake:'用原烤炉烤一条面包','choose-north':'选北棚遮阴路','choose-south':'选南滩无遮阴路',
  park:'就地存入当前箱',retrieve:'从当前箱取回同一条','sign-dry':'在中转箱签干件','withdraw-sign':'撤回干签',
  receive:'交可可并由原收件箱实收',
});
const places=Object.freeze({empty:'未出炉',bag:'本人袋',north:'北棚箱',south:'南滩箱',receiving:'收件箱'} as const);
function text(parent:HTMLElement,tag:string,value:string){
  const node=document.createElement(tag);node.textContent=value;parent.append(node);return node;
}
function button(parent:HTMLElement,label:string,run:()=>void){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',run);parent.append(b);return b;
}
function mount(root:HTMLElement){
  const path=root.dataset.socket,fmt=root.dataset.format;
  if(location.protocol!=='https:'||fmt!==SUGAR_OWN_LOCAL_GAME_FORMAT||!path||
     !/^\/r2\/sugar-own-local\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}\/socket$/.test(path)||
     location.pathname!==path.slice(0,-7))return;
  root.replaceChildren();
  text(root,'h1','糖汐滩 · 本人地方链');
  const status=text(root,'p','正在连接本人私档。');status.setAttribute('role','status');
  const spot=text(root,'p','位置：等待原场景。');
  const progress=text(root,'p','等候原生操作。');
  const trail=document.createElement('details');root.append(trail);
  text(trail,'summary','地方线索和原场所');
  text(trail,'p','第一步先读原低滩界牌，不是水尺。自入口 (10.5,18.5) 顺路到 (10.5,22.5) → (20.5,22.5) → 工牌脚 (20.5,30.5) → (28.5,30.5) → (28.5,27.5) → (28.5,35.5)，再向东到界牌脚 (29.5,35.5)。');
  text(trail,'p','低滩尺脚 (52.5,30.5)，北棚尺脚 (16.5,28.5)，各读一次后返工牌交记录；麦地在 18–22,31–32。');
  text(trail,'p','磨台 52,31；烤炉 47,26。北棚箱 57,16 有顶；南滩箱 61,48 无顶；接件箱 74,32。');
  text(trail,'p','北路沿炉脚 (46.5,27.5) 向北到 (46.5,17.5)，再往东到北棚。干签后沿正东到 (73.5,17.5)，再往南到收货脚。');
  text(trail,'p','南路沿炉脚向东到 (51.5,27.5)，再往南到 (51.5,47.5)，往东到南箱。干签后走到 (73.5,47.5)，再往北到收货脚。');
  text(trail,'p','糖霜的当地班窗为 07:00–11:30、16:00–19:00；可可为 13:30–18:00。以实际到岗和当前出现的操作为准。');
  text(trail,'p','靠近实际设施才会有操作。等候和移动只在连接内按原生帧推进。每个露天帧老化4单位，全遮蔽帧1单位；达到15360单位失鲜。遮阴不复原。');
  const motion=document.createElement('section');motion.setAttribute('aria-label','原生脚步');root.append(motion);
  const task=document.createElement('section');task.setAttribute('aria-label','当前原生操作');root.append(task);
  const receipt=text(root,'p','未收到操作回执。');receipt.setAttribute('aria-live','polite');
  const sock=new WebSocket('wss://'+location.host+path);
  let epoch:string|null=null,scope:string|null=null,actor:string|null=null,seq=0,seenFrame=0,seenProgress=0,seenDigest:string|null=null;
  let current:SugarOwnLocalView|null=null,requested:SugarOwnLocalAttempt|null=null,checking:SugarOwnLocalAttempt|null=null,
    waitingForView=false,terminal=false,latched=false;
  let motionKey:SugarDirection|'wait'|null=null,timer:number|undefined,incomingSeq=0;
  const moveButtons:HTMLButtonElement[]=[];
  function stopMotion(){motionKey=null;if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}}
  function updateMotion(){for(const b of moveButtons)b.disabled=terminal||latched||!epoch||!current?.move||!!requested;}
  function clearActions(){task.replaceChildren();}
  const receiptKey=(a:SugarOwnLocalAttempt)=>a.op+' '+a.ref+' '+a.attemptEpoch;
  function stop(message:string,close=true){
    terminal=true;waitingForView=false;current=null;stopMotion();updateMotion();clearActions();
    status.textContent=message;
    if(requested)receipt.textContent='原操作待核。请保留核对码，不要重做：'+receiptKey(requested);
    if(close&&(sock.readyState===WebSocket.OPEN||sock.readyState===WebSocket.CONNECTING))sock.close();
  }
  function send(kind:'refresh'|'wait'|'move'|'act'|'check',extra:object={}){
    if(terminal||!epoch||waitingForView||seq>=0xffffffff||sock.readyState!==WebSocket.OPEN)return false;
    const raw=JSON.stringify({type:SUGAR_OWN_LOCAL_GAME_IN,kind,seq:seq+1,...extra});
    if(!readSugarOwnLocalInput(raw))return false;
    seq++;waitingForView=true;
    try{sock.send(raw);return true;}catch{
      stop('连接已断，可能的原操作未确认。没有自动重试。');return false;
    }
  }
  function motionFrame(){
    timer=undefined;
    const k=motionKey;
    if(k===null||terminal||!current?.move||requested||latched){stopMotion();return;}
    if(!waitingForView)send(k==='wait'?'wait':'move',k==='wait'?{}:{dir:k});
    if(motionKey!==null&&timer===undefined)timer=window.setTimeout(motionFrame,34);
  }
  for(const [k,label] of [['north','北'],['west','西'],['south','南'],['east','东'],['wait','原地等候']] as const){
    const b=button(motion,label,()=>{});
    moveButtons.push(b);
    b.addEventListener('pointerdown',e=>{
      if(e.button!==0||b.disabled||motionKey!==null)return;
      b.setPointerCapture(e.pointerId);motionKey=k;motionFrame();
    });
    b.addEventListener('pointerup',stopMotion);b.addEventListener('pointercancel',stopMotion);
    b.addEventListener('lostpointercapture',stopMotion);
    b.addEventListener('keydown',e=>{
      if((e.key===' '||e.key==='Enter')&&!e.repeat&&!b.disabled){e.preventDefault();motionKey=k;motionFrame();}
    });
    b.addEventListener('keyup',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();stopMotion();}});
    b.addEventListener('blur',stopMotion);
  }
  button(root,'读取当前位置',()=>{if(!requested&&!latched){stopMotion();send('refresh');}});
  button(root,'断开此连接',()=>stop('你已断开。关档与保存要由专档操作端确认。'));
  const history=document.createElement('details');root.append(history);
  text(history,'summary','只读核对同档旧回执');
  const hLabel=text(history,'label','粘贴回执的三段核对码：'),hInput=document.createElement('input');
  hInput.id='sugar-receipt-key';hLabel.setAttribute('for',hInput.id);hInput.autocomplete='off';hInput.maxLength=128;history.append(hInput);
  button(history,'核对旧回执',()=>{
    if(terminal||latched||requested||checking||waitingForView)return;
    const parts=hInput.value.trim().split(/\s+/),[op,ref,attemptEpoch]=parts;
    if(parts.length!==3||!isSugarOwnLocalAction(op)||!sugarRef(ref)||!sugarRef(attemptEpoch)||ref===attemptEpoch){
      receipt.textContent='请粘贴原回执中的完整三段核对码。';return;
    }
    stopMotion();
    checking=Object.freeze({op,ref,attemptEpoch});
    if(!send('check',{attempt:checking}))checking=null;
  });
  function act(x:SugarOwnLocalOffer){
    if(latched||requested||!epoch||waitingForView||!current?.offers.some(o=>o.offer===x.offer&&o.op===x.op))return;
    stopMotion();
    const a=Object.freeze({op:x.op,ref:crypto.randomUUID(),attemptEpoch:epoch});
    requested=a;clearActions();updateMotion();
    if(!send('act',{offer:x.offer,attempt:a})&&!terminal){
      // No private mutation was dispatched through this branch; never retry the number.
      requested=null;send('refresh');
    }
  }
  const same=(a:SugarOwnLocalAttempt|null,b:SugarOwnLocalAttempt)=>
    a?.op===b.op&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch;
  function render(v:SugarOwnLocalView){
    current=v;waitingForView=false;
    spot.textContent='位置 '+v.x.toFixed(2)+', '+v.y.toFixed(2)+'；本地帧 '+v.frame+'；体力 '+v.hp+'。';
    const c=v.chapter,q=c.condition;
    progress.textContent='界牌 '+(c.marker?'已读':'待读')+'；低滩尺 '+(c.low??'待读')+'；北棚尺 '+(c.north??'待读')+
      '；双尺 '+(c.survey?'已交':'未交')+'；收麦 '+c.harvest.length+'/4；磨粉 '+c.mills+'/2。'+
      ' 袋：麦 '+c.bag[0]+'、粉 '+c.bag[1]+'、面包 '+c.bag[2]+'。'+
      ' 路线 '+(c.route==='north'?'北棚':c.route==='south'?'南滩':'未选')+'；面包 '+places[c.held]+
      (q?'；累计老化 '+q.spent+(q.wet?'，已受潮':''):'')+'；'+(c.received?'已实收':c.signed?'已签，待实收':'未签')+'。';
    if(v.held){
      if(!requested||!same(requested,v.held)){stop('原待核操作与本连接不符，已关闭。');return;}
      latched=true;
    }
    status.textContent=latched?'原操作待核。只允许核对原编号，不能重做。':
      !c.marker?'先去读原低滩界牌；路线见上方地方线索。':'已连接本人糖汐滩私档。';
    if(!v.move||latched)stopMotion();
    updateMotion();clearActions();
    if(latched&&requested){
      const a=requested;
      button(task,'核对原操作',()=>send('check',{attempt:a}));
      return;
    }
    if(!requested)for(const x of v.offers)button(task,copy[x.op],()=>act(x));
  }
  sock.onopen=()=>sock.send(JSON.stringify({type:SUGAR_OWN_LOCAL_GAME_IN,kind:'hello'}));
  sock.onmessage=e=>{
    if(terminal)return;
    const m=typeof e.data==='string'?readSugarOwnLocalOutput(e.data):null;
    if(!m){stop('收到不明原生回执，已关闭。');return;}
    if(epoch===null){
      if(m.kind!=='welcome'||m.seq!==0){stop('未确认实际游戏连接。');return;}
      epoch=m.epoch;scope=m.scope;actor=m.actor;
    }else if(m.kind==='welcome'||m.epoch!==epoch||m.scope!==scope||m.actor!==actor||m.seq!==seq||m.seq<incomingSeq){
      stop('私档会话或响应编号变化，已关闭。');return;
    }
    incomingSeq=m.seq;
    if(m.kind==='held'){
      latched=true;waitingForView=false;stopMotion();updateMotion();clearActions();
      status.textContent='原生帧或操作未确认，已停止移动和后续动作。';return;
    }
    if(m.kind==='result'){
      if(checking){
        if(!same(checking,m.attempt)||m.status!=='historical'&&m.status!=='unknown'){
          stop('旧回执不匹配本次只读核对，已关闭。');return;
        }
        checking=null;
        receipt.textContent=m.status==='historical'&&m.receipt?
          '已核实旧回执：'+copy[m.attempt.op]+'；原生登记 '+m.receipt.seq+'，帧 '+m.receipt.frame+'。':
          '同档未确认到该回执；没有执行原操作。';
        return;
      }
      if(!requested||!same(requested,m.attempt)){stop('回执未绑定原操作，已关闭。');return;}
      if(m.status==='unknown'){
        latched=true;receipt.textContent='未确认 '+copy[m.attempt.op]+'，不重试。原核对码：'+receiptKey(m.attempt);
      }else if(m.status==='not-run'){
        if(!latched)requested=null;
        receipt.textContent='该操作确定未执行。';
      }else if(m.receipt){
        receipt.textContent=(m.status==='committed'?'本次已确认：':'历史回执：')+copy[m.attempt.op]+
          '。原生登记 '+m.receipt.seq+'，帧 '+m.receipt.frame+'。核对码：'+receiptKey(m.attempt);
        if(!latched)requested=null;
      }
      return;
    }
    const v=m.view;
    if(v.frame<seenFrame||v.chapter.seq<seenProgress||
       (v.chapter.seq===seenProgress&&seenDigest!==null&&seenDigest!==v.chapter.digest)){
      stop('原生帧或登记序号回退，已关闭。');return;
    }
    seenFrame=v.frame;seenProgress=v.chapter.seq;seenDigest=v.chapter.digest;render(v);
  };
  sock.onerror=()=>stop('本次本人连接未确认。没有自动重试。',false);
  sock.onclose=()=>{if(!terminal)stop(requested?'连接关闭，原操作待核。没有自动重试。':'连接已关闭。关档还未从操作端确认。',false);};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopMotion();});
  window.addEventListener('pagehide',()=>stop('页面关闭。没有自动重试。'),{once:true});
  updateMotion();
}
if(root)mount(root);
