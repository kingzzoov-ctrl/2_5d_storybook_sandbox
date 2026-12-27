/** The selected formal Dawn screen. Its caller owns the real authenticated
 * native WebSocket and the page. This file never opens another connection. */
import { mountOriginalFirstChapterCardOnSocket } from './r2_original_first_chapter_card.ts';
import { readOriginalFirstChapterSeatState } from '../../../shared/types/r2_original_first_chapter_view.ts';
import { ORIGINAL_FORMAL_OWN_EXIT_OFFER,originalFormalOwnExitRequest,readOriginalFormalOwnExitFrame,
  type OriginalFormalOwnExitStatus } from '../../../shared/types/r2_original_formal_own_exit.ts';
import {
  ORIGINAL_DAWN_ACTION_SITE,ORIGINAL_DAWN_HEIGHT,ORIGINAL_DAWN_INPUT,ORIGINAL_DAWN_WIDTH,
  originalDawnActions,readOriginalDawnFrame,type OriginalDawnDirection,type OriginalDawnInput,
  type OriginalDawnInteraction,type OriginalDawnOutcome,type OriginalDawnScene,type OriginalDawnSite,
} from '../../../shared/types/r2_original_dawn_play.ts';

const siteWords:Readonly<Record<OriginalDawnSite,string>>=Object.freeze({
  bucket:'水桶',briefing:'公所',dispatch:'邮站',relay:'外桥',lamp:'回程灯',returnBoard:'回程牌',
});
const verbWords:Readonly<Record<OriginalDawnInteraction,string>>=Object.freeze({
  'inspect-bucket':'查看水桶','confirm-at-desk':'向公所确认','choose-postal':'选邮班',
  'take-post':'领封笺','return-post':'退回封笺','deliver-post':'交封笺',
  'read-lamp':'查看回程灯','keep-bookmark':'记下自己的书签',
});
const outcomes:Readonly<Record<OriginalDawnOutcome,string>>=Object.freeze({
  applied:'这一步已经记下。',blocked:'前面过不去，换个方向。', 'out-of-reach':'先走到原地点旁。',
  'wrong-step':'这一步尚不可用，请以刚更新的本人记录为准。','not-ready':'等当前一帧确认。',
  unavailable:'本次结果未核实，不要重复做，先看本人记录。',
});
const tones=Object.freeze({d:'#b8cd98',r:'#43574d',w:'#4394ad',o:'#ac8f66'});
const mountings=new WeakSet<HTMLElement>();
const sides=['up','right','down','left'] as const;
const arrows=Object.freeze({up:'↑',right:'→',down:'↓',left:'←'});
const names=Object.freeze({up:'上',right:'右',down:'下',left:'左'});
type BoardCell=readonly [number,number];

// The current selected scene describes map cells, not body clearance or a
// granted action. Seek only a cardinal line of displayed empty dry cells
// to a present marker's neighboring cell, never through the marker itself.
function dryBoardReference(scene:OriginalDawnScene,site:OriginalDawnSite):readonly BoardCell[]|null{
  const target=scene.sites.find(p=>p.site===site);
  if(!target||!scene.canAct||scene.reachable.includes(site))return null;
  const width=ORIGINAL_DAWN_WIDTH,height=ORIGINAL_DAWN_HEIGHT;
  const inside=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<width&&y<height;
  const dry=(x:number,y:number)=>inside(x,y)&&scene.terrain[y*width+x]==='d';
  const x=Math.floor(scene.x),y=Math.floor(scene.y);
  if(!dry(x,y)||!inside(target.x,target.y))return null;
  const marker=scene.terrain[target.y*width+target.x];
  if(marker!=='r'&&marker!=='o')return null;
  const start=y*width+x,queue=[start],prior=new Map<number,number|null>([[start,null]]);
  const steps=[[0,-1],[1,0],[0,1],[-1,0]] as const;
  for(let head=0;head<queue.length;head++){
    const at=queue[head]!,cx=at%width,cy=Math.floor(at/width);
    if(Math.abs(cx-target.x)+Math.abs(cy-target.y)===1){
      const cells:BoardCell[]=[];
      for(let i:number|null=at;i!==null;i=prior.get(i)??null)
        cells.push(Object.freeze([i%width,Math.floor(i/width)] as const));
      return Object.freeze(cells.reverse());
    }
    for(const [dx,dy]of steps){
      const nx=cx+dx,ny=cy+dy,n=ny*width+nx;
      if(!dry(nx,ny)||prior.has(n))continue;
      prior.set(n,at);queue.push(n);
    }
  }
  return null;
}

export type OriginalDawnOwnExitObservation='saving'|OriginalFormalOwnExitStatus;
export function mountOriginalDawnMobilePlay(host:HTMLElement,socket:WebSocket,path:string,onTerminal?:()=>void,
    onOwnExit?:(status:OriginalDawnOwnExitObservation)=>void){
  const d=host.ownerDocument,win=d.defaultView;
  if(!win||mountings.has(host))return null;
  const w=win; // Keep the chosen owner document's native window.
  const section=d.createElement('section'),title=d.createElement('h1'),map=d.createElement('canvas'),
    journal=d.createElement('div'),info=d.createElement('p'),foot=d.createElement('p'),
    pad=d.createElement('div'),panel=d.createElement('div'),saveExit=d.createElement('button');
  const mountedCard=mountOriginalFirstChapterCardOnSocket(journal,socket,path);
  if(!mountedCard)return null;
  const card=mountedCard;
  const ctx=map.getContext('2d');
  if(!ctx){card.dispose();return null;}
  const paint=ctx,tile=20;
  map.width=ORIGINAL_DAWN_WIDTH*tile;map.height=ORIGINAL_DAWN_HEIGHT*tile;
  map.setAttribute('aria-label','晨曦镇原地图和你的位置');
  map.style.cssText='display:block;width:100%;height:auto;border-radius:.5rem;background:#43574d';
  section.setAttribute('aria-label','正式原晨曦首班');
  section.lang='zh-CN';
  section.style.cssText='max-width:40rem;margin-inline:auto;padding:.65rem;box-sizing:border-box';
  title.textContent='晨曦镇 · 第一个邮班';
  foot.textContent='正在核对本人位置。';
  info.setAttribute('role','status');info.setAttribute('aria-live','polite');
  pad.setAttribute('role','group');pad.setAttribute('aria-label','按住方向键移动');
  pad.style.cssText='display:grid;grid-template:repeat(2,3.25rem)/repeat(3,3.25rem);gap:.2rem;justify-content:center;touch-action:none';
  panel.setAttribute('role','group');panel.setAttribute('aria-label','当前本人差事');
  panel.style.cssText='display:flex;gap:.5rem;flex-wrap:wrap;margin-block:.6rem';
  saveExit.type='button';saveExit.textContent='保存并退出当前访次';saveExit.hidden=true;
  saveExit.style.cssText='min-height:44px;padding:.5rem .8rem';
  section.append(title,map,foot,pad,panel,saveExit,info,journal);

  const lifetime=new w.AbortController(),listener={signal:lifetime.signal},
    buttons=new Map<OriginalDawnInteraction,HTMLButtonElement>(),
    walk=new Map<OriginalDawnDirection,HTMLButtonElement>(),seen=new Set<string>();
  type Held={button:HTMLButtonElement;id:number;direction:OriginalDawnDirection};
  let epoch:string|null=null,latest:OriginalDawnScene|null=null,held:Held|null=null,dead=false;
  let referenceScene:OriginalDawnScene|null=null,referenceTimer:number|undefined;
  let sceneSeq=0,inputSeq=0,waiting:Readonly<{seq:number;op:'move'|OriginalDawnInteraction}>|null=null;
  let pump:number|undefined,confirmTimer:number|undefined;
  let exitOffer:string|null=null,exitPending:string|null=null,exitSpent=false,exitTimer:number|undefined;

  const exitUnknown='未确认这次是否已保存。请重新进入核对，不会自动重试。';
  function reportExit(status:OriginalDawnOwnExitObservation){
    try{onOwnExit?.(status);}catch{/* This selected view never grants a write. */}
  }
  function finishExitWait(){
    const pending=exitPending!==null;
    exitPending=null;
    if(exitTimer!==undefined){w.clearTimeout(exitTimer);exitTimer=undefined;}
    return pending;
  }

  function cancelHold(){
    const prior=held;
    held=null;
    if(pump!==undefined){w.clearInterval(pump);pump=undefined;}
    if(prior)try{if(prior.button.hasPointerCapture(prior.id))prior.button.releasePointerCapture(prior.id);}catch{/* Native release. */}
  }
  function clearPending(){
    waiting=null;
    if(confirmTimer!==undefined){w.clearTimeout(confirmTimer);confirmTimer=undefined;}
  }
  function clearReference(){
    referenceScene=null;
    if(referenceTimer!==undefined){w.clearTimeout(referenceTimer);referenceTimer=undefined;}
  }
  function hideReference(){
    const shown=referenceScene!==null;
    clearReference();
    if(shown)draw();
  }
  function refreshReference(scene:OriginalDawnScene|null){
    clearReference();
    if(!scene?.canAct||!epoch||waiting!==null||exitPending!==null||d.hidden||!d.hasFocus()||
        socket.readyState!==w.WebSocket.OPEN||shownActions(scene).length===0)return;
    // A display-only time limit, not a server clock, movement or retry.
    // A newly verified same-epoch scene can provide another reference.
    referenceScene=scene;
    referenceTimer=w.setTimeout(()=>{
      if(referenceScene!==scene)return;
      referenceTimer=undefined;referenceScene=null;draw();
    },5000);
  }
  // The optional return target is absent when the original service does
  // not offer it. Never infer that option from carrying a letter alone.
  function shownActions(scene:OriginalDawnScene){
    return originalDawnActions(scene.stage).filter(op=>op!=='return-post'||
      scene.sites.some(point=>point.site===ORIGINAL_DAWN_ACTION_SITE[op]));
  }
  function renderControls(){
    const scene=latest;
    const options=scene?shownActions(scene):[];
    const leaving=exitPending!==null;
    for(const [op,button] of buttons){
      button.hidden=!options.includes(op);
      button.disabled=leaving||!scene?.canAct||waiting!==null||!scene.reachable.includes(ORIGINAL_DAWN_ACTION_SITE[op]);
    }
    for(const button of walk.values())button.disabled=leaving||!scene?.canAct;
    saveExit.hidden=!leaving&&(epoch===null||exitOffer!==epoch||exitSpent);
    saveExit.disabled=leaving||!scene?.canAct||waiting!==null;
    if(leaving||!scene?.canAct)cancelHold();
  }
  function draw(){
    const scene=latest;
    paint.clearRect(0,0,map.width,map.height);
    if(scene===null){foot.textContent='本人位置待核。';renderControls();return;}
    const options=shownActions(scene);
    // Locations come only from the current verified scene. The marked
    // destination does not make an interaction reachable or grant it.
    const targets=options.map(op=>({op,site:ORIGINAL_DAWN_ACTION_SITE[op]}));
    const references=referenceScene===scene&&!dead&&!d.hidden&&d.hasFocus()&&scene.canAct&&epoch!==null&&
      waiting===null&&exitPending===null&&socket.readyState===w.WebSocket.OPEN
      ?new Map(targets.map(({op,site})=>[op,dryBoardReference(scene,site)] as const)):null;
    for(let y=0;y<ORIGINAL_DAWN_HEIGHT;y++)for(let x=0;x<ORIGINAL_DAWN_WIDTH;x++){
      const k=scene.terrain[y*ORIGINAL_DAWN_WIDTH+x] as keyof typeof tones;
      paint.fillStyle=tones[k];paint.fillRect(x*tile,y*tile,tile,tile);
    }
    if(references){
      // Add a schematic reference below the existing site marks and player.
      // The original canvas terrain and every action control stay unchanged.
      paint.save();paint.lineWidth=3;paint.setLineDash([5,4]);
      for(const [op,line]of references){
        if(!line||line.length<2)continue;
        paint.strokeStyle=op==='return-post'?'#9ce9ef':'#ffdb73';
        paint.beginPath();
        line.forEach(([x,y],i)=>{
          if(i===0)paint.moveTo((x+.5)*tile,(y+.5)*tile);
          else paint.lineTo((x+.5)*tile,(y+.5)*tile);
        });
        paint.stroke();
      }
      paint.restore();
    }
    for(const point of scene.sites){
      const x=(point.x+.5)*tile,y=(point.y+.5)*tile;
      const target=targets.find(t=>t.site===point.site),returning=target?.op==='return-post';
      paint.beginPath();
      if(returning){
        paint.moveTo(x,y-12);paint.lineTo(x+12,y);paint.lineTo(x,y+12);paint.lineTo(x-12,y);paint.closePath();
      }else paint.arc(x,y,target?10:5,0,2*Math.PI);
      paint.fillStyle=returning?'#9ce9ef':target?'#ffdb73':'#f6f0d9';paint.fill();
      if(target){
        paint.lineWidth=3;paint.strokeStyle='#24392c';paint.stroke();
        paint.font='600 24px sans-serif';paint.textAlign=x>map.width-150?'right':'left';
        const labelX=x>map.width-150?x-15:x+15,labelY=Math.max(27,y-14);
        const label=targets.length===1?siteWords[point.site]:siteWords[point.site]+(returning?'退件':'交件');
        paint.strokeText(label,labelX,labelY);
        paint.fillStyle='#faf1cb';paint.fillText(label,labelX,labelY);
      }
    }
    paint.beginPath();paint.arc(scene.x*tile,scene.y*tile,6,0,2*Math.PI);
    paint.fillStyle='#f7f5ee';paint.fill();paint.lineWidth=3;paint.strokeStyle='#203b31';paint.stroke();
    const destinations=targets.map(({op,site})=>{
      const point=scene.sites.find(p=>p.site===site);
      const mark=op==='return-post'?'◆':'●';
      if(!point)return verbWords[op]+'地点待核';
      const label=mark+' '+siteWords[site]+'（'+point.x+'，'+point.y+'）'+verbWords[op];
      if(!references)return label;
      if(scene.reachable.includes(site))return label+' · 本次原帧标为可操作';
      const line=references.get(op);
      if(!line)return label+' · 图上邻格路线待核';
      if(line.length===1)return label+' · 已在图上邻格，实际操作仍待核';
      const a=line[0]!,b=line[1]!,direction:OriginalDawnDirection=
        b[0]>a[0]?'right':b[0]<a[0]?'left':b[1]>a[1]?'down':'up';
      return label+' · 图上下一格向'+names[direction]+'（参考 '+(line.length-1)+' 格）';
    });
    foot.textContent='我在（'+Math.floor(scene.x)+'，'+Math.floor(scene.y)+'）。'+destinations.join(' 或 ')+
      (references&&targets.length?'。虚线仅为这次图面空干格的参考，不保证实际通行；移动和操作以原服务为准。':'');
    renderControls();
  }
  function clear(text:string){
    epoch=null;latest=null;sceneSeq=inputSeq=0;exitOffer=null;
    clearReference();cancelHold();clearPending();draw();info.textContent=text;
  }
  function stop(text:string,notifyPeer=false){
    if(dead)return;
    dead=true;
    if(finishExitWait()){reportExit('save-unconfirmed');text=exitUnknown;}
    lifetime.abort();clear(text);card!.invalidate(); // 上面认过非空;提升的函数声明带不进那次收窄
    // A selected parent owns the exact native socket. A timed-out command is
    // never replayed and needs that peer's real close before an explicit retry.
    if(notifyPeer)try{onTerminal?.();}catch{/* Already locally invalidated. */}
  }
  function send(intent:Readonly<{op:'move';direction:OriginalDawnDirection}|{op:OriginalDawnInteraction}>){
    if(dead||d.hidden||exitPending!==null||!latest?.canAct||!epoch||waiting||socket.readyState!==w.WebSocket.OPEN||
       socket.bufferedAmount>16384)return;
    if(inputSeq>=Number.MAX_SAFE_INTEGER){stop('这一连接已失效，请重新进入。',true);return;}
    const seq=++inputSeq,input:OriginalDawnInput={type:ORIGINAL_DAWN_INPUT,viewEpoch:epoch,seq,...intent};
    waiting=Object.freeze({seq,op:intent.op});
    clearReference();
    try{socket.send(JSON.stringify(input));}
    catch{stop('连接没有送出，请重新进入。',true);return;}
    // Never retry a possibly committed interaction or keep advancing on a
    // silent connection. A verified new session can read its actual record.
    confirmTimer=w.setTimeout(()=>stop('未收到本人最新状态，已经停下。请重新进入核对记录。',true),5000);
    draw();
  }
  saveExit.addEventListener('click',event=>{
    if(!event.isTrusted||event.currentTarget!==saveExit||dead||d.hidden||!latest?.canAct||!epoch||
        exitOffer!==epoch||exitSpent||exitPending!==null||waiting!==null||socket.readyState!==w.WebSocket.OPEN||
        socket.bufferedAmount>16384)return;
    const text=originalFormalOwnExitRequest(epoch);
    if(!text)return;
    cancelHold();exitSpent=true;exitPending=epoch;reportExit('saving');
    clearReference();info.textContent='正在确认此访次的保存。';draw();
    try{w.WebSocket.prototype.send.call(socket,text);}
    catch{stop(exitUnknown,true);return;}
    // A drop or a silence is not a save. End this exact peer; never resend.
    exitTimer=w.setTimeout(()=>stop(exitUnknown,true),5000);
  },listener);

  function press(event:PointerEvent,button:HTMLButtonElement,direction:OriginalDawnDirection){
    if(!event.isTrusted||!event.isPrimary||event.button!==0||
       (event.pointerType!=='touch'&&event.pointerType!=='pen'&&event.pointerType!=='mouse')||
       !Number.isSafeInteger(event.pointerId)||event.pointerId<0||!latest?.canAct||held||exitPending!==null||dead||d.hidden)return;
    try{
      button.setPointerCapture(event.pointerId);
      if(!button.hasPointerCapture(event.pointerId))return;
    }catch{return;}
    held={button,id:event.pointerId,direction};
    if(event.cancelable)event.preventDefault();
    pulse();
    if(held)pump=w.setInterval(pulse,50);
  }
  function pulse(){
    if(!held)return;
    try{if(!held.button.hasPointerCapture(held.id)){cancelHold();return;}}
    catch{cancelHold();return;}
    send({op:'move',direction:held.direction});
  }
  function release(event:PointerEvent){
    if(event.isTrusted&&held?.id===event.pointerId&&held.button===event.currentTarget)cancelHold();
  }
  const cells=Object.freeze({up:'1 / 2',left:'2 / 1',down:'2 / 2',right:'2 / 3'});
  for(const direction of sides){
    const b=d.createElement('button');
    b.type='button';b.textContent=arrows[direction];b.setAttribute('aria-label','向'+names[direction]+'移动');
    b.style.cssText='touch-action:none;min-height:44px;font-size:1.35rem;grid-area:'+cells[direction];
    b.addEventListener('pointerdown',event=>press(event,b,direction),listener);
    b.addEventListener('pointerup',release,listener);
    b.addEventListener('pointercancel',release,listener);
    b.addEventListener('lostpointercapture',release,listener);
    b.addEventListener('click',event=>{if(event.isTrusted&&event.detail===0)send({op:'move',direction});},listener);
    walk.set(direction,b);pad.append(b);
  }
  for(const op of Object.keys(verbWords) as OriginalDawnInteraction[]){
    const b=d.createElement('button');
    b.type='button';b.textContent=verbWords[op];b.style.cssText='min-height:44px;padding:.5rem .8rem';
    b.addEventListener('click',event=>{
      if(!event.isTrusted||!latest?.canAct||!shownActions(latest).includes(op)||
         !latest.reachable.includes(ORIGINAL_DAWN_ACTION_SITE[op]))return;
      cancelHold();
      send({op});
    },listener);
    buttons.set(op,b);panel.append(b);
  }
  function receive(event:MessageEvent){
    if(dead||!event.isTrusted||event.currentTarget!==socket||socket.readyState!==w.WebSocket.OPEN)return;
    const ownExit=readOriginalFormalOwnExitFrame(event.data);
    if(ownExit){
      if(epoch===null||ownExit.viewEpoch!==epoch)return;
      if(ownExit.type===ORIGINAL_FORMAL_OWN_EXIT_OFFER){
        if(latest!==null&&!exitSpent){exitOffer=epoch;renderControls();}
        return;
      }
      if(exitPending!==ownExit.viewEpoch)return;
      finishExitWait();reportExit(ownExit.status);
      if(ownExit.status==='visit-saved'){stop('此访次已保存，正在退出当前连接。');return;}
      if(ownExit.status==='save-unconfirmed'){stop(exitUnknown);return;}
      info.textContent='此刻不能执行保存退出。';renderControls();return;
    }
    const state=readOriginalFirstChapterSeatState(event.data);
    if(state){
      if(exitPending!==null&&((state.state==='cleared'&&state.viewEpoch===epoch)||
          (state.state==='bound'&&state.viewEpoch!==epoch&&!seen.has(state.viewEpoch)))){
        stop(exitUnknown,true);return;
      }
      if(state.state==='cleared'){
        if(state.viewEpoch===epoch)clear('当前席位已清除。');
      }else if(state.viewEpoch!==epoch&&!seen.has(state.viewEpoch)){
        if(seen.size>=256){stop('这一连接已失效，请重新进入。',true);return;}
        clear('正在核对原晨曦身体。');
        epoch=state.viewEpoch;seen.add(epoch);
      }
      return;
    }
    const frame=readOriginalDawnFrame(event.data);
    if(!epoch||!frame||frame.viewEpoch!==epoch||frame.seq<=sceneSeq)return;
    sceneSeq=frame.seq;
    const matched=waiting!==null&&frame.ack?.seq===waiting.seq?waiting:null;
    if(matched)clearPending();
    latest=frame.current;
    if(latest===null){
      cancelHold();
      // A damaged scene cannot resolve an outstanding operation, even
      // when its envelope carries the expected sequence number.
      if(matched||waiting){stop('未确认刚才的操作，请重新进入核对。',true);return;}
      info.textContent='原晨曦状态暂未核实。';
    }else if(matched){
      const outcome=frame.ack!.outcome;
      info.textContent=matched.op==='move'&&outcome==='applied'?'':outcomes[outcome];
    }else if(!waiting&&exitPending===null)info.textContent='';
    // Do not retain or attach a route after an explicitly unconfirmed
    // current command, even if that reply includes a scene snapshot.
    const uncertain=matched!==null&&(frame.ack?.outcome==='unavailable'||frame.ack?.outcome==='not-ready');
    refreshReference(uncertain?null:latest);draw();
  }
  function ended(event:Event){
    if(event.isTrusted&&event.currentTarget===socket)stop('连接已断开，原任务保留。');
  }
  socket.addEventListener('message',receive,listener);
  socket.addEventListener('close',ended,listener);
  socket.addEventListener('error',ended,listener);
  w.addEventListener('blur',()=>{cancelHold();hideReference();},listener);
  w.addEventListener('pagehide',()=>stop('本页已离开。'),listener);
  d.addEventListener('visibilitychange',()=>{if(d.hidden){cancelHold();hideReference();}},listener);
  draw();host.append(section);mountings.add(host);
  return Object.freeze({
    invalidate(){stop('当前角色或席位已换。');},
    dispose(){stop('本页已离开。');card.dispose();section.remove();mountings.delete(host);},
  });
}
