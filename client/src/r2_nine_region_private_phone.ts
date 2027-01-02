/** Actual selected-file phone affordances. All displayed work and ground come
 * from a fresh native body; this module has no story/custody writer. */
import {
  NINE_GAME_INPUT,NINE_ROOM_CAPTIONS,parseNineWireTurn,readNineGameOut,sameNineWireTurn,
  type NineGameIn,type NineWireDirection,type NineWireOffer,type NineWireTurn,type NineWireView,
} from '../../shared/types/r2_nine_region_private_play.ts';

const selector=/^\/r2\/nine-region-own\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const mount=document.getElementById('r2-nine-region-own-phone');
if(window.isSecureContext&&window.top===window&&location.protocol==='https:'&&!location.search&&!location.hash&&
   mount instanceof HTMLElement&&mount.tagName==='MAIN'&&selector.exec(location.pathname)?.[0]===location.pathname&&
   mount.dataset.socket===location.pathname+'/socket')install(mount,mount.dataset.socket);

function install(root:HTMLElement,path:string){
  const title=document.createElement('h1'),status=document.createElement('p'),position=document.createElement('p');
  const area=document.createElement('canvas'),notes=document.createElement('ul'),walk=document.createElement('section'),
    actions=document.createElement('section'),history=document.createElement('section');
  const heading='九区统一主线 · 本人私档';
  title.textContent=heading;status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  area.setAttribute('aria-label','本人当前位置周边真实地形');
  for(const [element,name] of [[walk,'方向与等候'],[actions,'本人现场可办'],[history,'原号只读核对']] as const)element.setAttribute('aria-label',name);
  const key=document.createElement('p');key.textContent='圆点是本人，深灰是障碍，蓝绿是水，浅橙是物件，斜灰是未知；示意不授予通行权。';
  const result=document.createElement('p');result.setAttribute('aria-live','polite');
  const number=document.createElement('input');number.type='text';number.autocomplete='off';number.spellcheck=false;
  number.maxLength=36;number.placeholder='输入原号';number.setAttribute('aria-label','本次或旧操作原号');
  function button(parent:HTMLElement,label:string,run:(e:MouseEvent)=>void){
    const b=document.createElement('button');b.type='button';b.textContent=label;
    b.style.minHeight='44px';b.style.minWidth='44px';b.style.touchAction='manipulation';
    b.addEventListener('click',e=>{if(e.isTrusted&&!document.hidden)run(e);});parent.append(b);return b;
  }
  history.append(result,number);
  const check=button(history,'只读核对原号',()=>{
    const turn=parseNineWireTurn({ref:number.value.trim()});
    if(!turn){announce('原号格式不正确。');return;}
    send({kind:'lookup',turn});
  });
  const connect=button(root,'连接本人档',()=>open());
  const disconnect=button(root,'断开连接（不封档）',()=>discard('已请求断开。未确认的操作只能核对，不会重办。'));
  const refresh=button(root,'读取现场',()=>send({kind:'view'}));
  root.replaceChildren(title,status,position,area,key,notes,walk,actions,history,connect,disconnect,refresh);
  area.style.maxWidth='100%';area.style.height='auto';
  let disposed=false,ws:WebSocket|null=null,scope:string|null=null,ready=false,seq=0,view:NineWireView|null=null;
  type Request=
    {kind:'view'}|{kind:'move';direction:NineWireDirection}|
    {kind:'act';offer:string;turn:NineWireTurn}|{kind:'lookup';turn:NineWireTurn};
  let pending:Readonly<{seq:number;request:Request}>|null=null;
  let unknown:NineWireTurn|null=null,hold:number|null=null,autoWait:number|null=null;
  const announce=(s:string)=>{status.textContent=s;};
  function haltWalk(){if(hold!==null)window.clearInterval(hold);hold=null;}
  function haltAuto(){if(autoWait!==null)window.clearInterval(autoWait);autoWait=null;}
  function halt(){haltWalk();haltAuto();}
  function current(){
    return !disposed&&root.isConnected&&location.protocol==='https:'&&!location.search&&!location.hash&&
      path===location.pathname+'/socket';
  }
  const canSend=()=>current()&&!document.hidden&&ready&&pending===null&&ws?.readyState===WebSocket.OPEN&&
    ws.bufferedAmount===0&&seq<0xffffffff;
  const canWork=()=>canSend()&&view!==null&&unknown===null;
  const aboard=()=>view?.travelFramesLeft!==null&&view?.travelFramesLeft!==undefined&&view.travelFramesLeft>0;
  const dirButtons:HTMLButtonElement[]=[];
  for(const [dir,caption] of [['north','北 ↑'],['west','西 ←'],['wait','等候'],['east','东 →'],['south','南 ↓']] as const){
    const b=button(walk,caption,e=>{if(e.detail===0&&canWork())send({kind:'move',direction:dir});});
    b.style.touchAction='none';
    b.onpointerdown=e=>{
      if(!e.isTrusted||e.button!==0||!canWork())return;
      e.preventDefault();halt();
      // Start a repeating pad only if the actual pointer is capturable.
      try{b.setPointerCapture(e.pointerId);}catch{send({kind:'move',direction:dir});return;}
      send({kind:'move',direction:dir});
      hold=window.setInterval(()=>{if(canWork())send({kind:'move',direction:dir});},68);
    };
    b.onpointerup=haltWalk;b.onpointercancel=haltWalk;b.onlostpointercapture=haltWalk;
    dirButtons.push(b);
  }
  const transit=button(walk,'继续等候航行',()=>{
    if(autoWait!==null){haltAuto();paint();return;}
    if(!canWork()||!aboard())return;
    haltWalk();
    autoWait=window.setInterval(()=>{
      if(!current()||document.hidden||!aboard()||unknown!==null){haltAuto();paint();return;}
      if(canWork())send({kind:'move',direction:'wait'});
    },45);
    paint();
  });
  function ground(){
    const g=view?.ground,ctx=area.getContext('2d');if(!ctx)return;
    if(!g||!view){area.width=0;area.height=0;return;}
    const z=21;area.width=g.width*z;area.height=g.height*z;
    for(let y=0;y<g.height;y++)for(let x=0;x<g.width;x++){
      const c=g.cells[y*g.width+x];
      ctx.fillStyle=c==='X'?'#484e56':c==='~'?'#427c82':c==='#'?'#d79958':c==='?'?'#b0adab':'#e9e3d8';
      ctx.fillRect(x*z,y*z,z-1,z-1);
      if(c==='?'){
        ctx.strokeStyle='#6b6464';ctx.beginPath();ctx.moveTo(x*z,y*z+z-2);ctx.lineTo(x*z+z-2,y*z);ctx.stroke();
      }
    }
    ctx.fillStyle='#135baa';ctx.beginPath();
    ctx.arc((view.x-g.x0)*z,(view.y-g.y0)*z,z*.30,0,Math.PI*2);ctx.fill();
  }
  function paint(){
    title.textContent=view?NINE_ROOM_CAPTIONS[view.room]+' · 本人存档':heading;
    position.textContent=view?'访次 '+view.visit+'　脚点 '+Math.floor(view.x)+','+Math.floor(view.y)+
      '　原生帧 '+view.frame+(view.travelFramesLeft===null?'':'　船程剩余 '+view.travelFramesLeft+' 帧'):'';
    notes.replaceChildren(...(view?.lines??[]).map(s=>{const li=document.createElement('li');li.textContent=s;return li;}));
    ground();
    dirButtons.forEach(b=>b.disabled=!canWork()&&pending?.request.kind!=='move');
    transit.hidden=!aboard();transit.textContent=autoWait===null?'继续等候航行':'停止等候';
    transit.disabled=autoWait===null&&!canWork();
    refresh.disabled=!canSend();check.disabled=!canSend();
    connect.disabled=disposed||!!ws;
    disconnect.disabled=disposed||ws===null;
    actions.replaceChildren();
    for(const o of view?.offers??[]){
      const row=document.createElement('p');actions.append(row);
      const b=button(row,o.caption,()=>choose(o));b.disabled=!canWork();
      if(o.detail){const t=document.createElement('span');t.textContent=' '+o.detail;row.append(t);}
    }
  }
  function choose(o:NineWireOffer){
    if(!canWork()||!view?.offers.some(x=>x.key===o.key))return;
    halt();
    const turn={ref:crypto.randomUUID()};number.value=turn.ref;
    send({kind:'act',offer:o.key,turn});
  }
  function send(request:Request){
    const s=ws;if(!canSend()||!s||((request.kind==='act'||request.kind==='move')&&!canWork()))return;
    const next=seq+1, msg:NineGameIn={type:NINE_GAME_INPUT,seq:next,...request};
    try{
      pending=Object.freeze({seq:next,request});seq=next;
      s.send(JSON.stringify(msg));
      if(request.kind==='move'){
        check.disabled=true;refresh.disabled=true;
        for(const b of Array.from(actions.querySelectorAll('button')))b.disabled=true;
      }else paint();
    }catch{discard('发送未确认；请重连并核对当前本人档。');}
  }
  function discard(s:string){
    const p=pending;
    if(p?.request.kind==='act'){unknown=p.request.turn;number.value=unknown.ref;}
    const c=ws;ws=null;ready=false;pending=null;view=null;halt();
    if(c){c.onopen=null;c.onmessage=null;c.onclose=null;c.onerror=null;try{c.close();}catch{/* no physical claim */}}
    announce(s);paint();
  }
  function open(){
    if(!current()||ws)return;
    const u=new URL(path,location.origin);u.protocol='wss:';
    let c:WebSocket;
    try{c=new WebSocket(u.href);}catch{announce('连接未确认。');return;}
    ws=c;ready=false;seq=0;view=null;pending=null;announce('正在连接本人档。');paint();
    c.onopen=e=>{
      if(e.isTrusted&&ws===c)try{c.send(JSON.stringify({type:NINE_GAME_INPUT,kind:'hello'}));}
      catch{discard('未确认入场。');}
    };
    c.onmessage=e=>{
      if(!e.isTrusted||ws!==c||!current())return;
      const m=readNineGameOut(e.data);
      if(!m){discard('收到的原生状态未能核对。');return;}
      if(m.kind==='ready'){
        if(ready||(scope!==null&&m.scope!==scope)){discard('未确认同一本人原档。');return;}
        scope=m.scope;ready=true;view=m.view;
        if(m.pending){
          if(unknown&&!sameNineWireTurn(unknown,m.pending)){discard('两份待核原号不一致。');return;}
          unknown=m.pending;number.value=unknown.ref;
        }
        announce(unknown?'有原号待核。只能只读核对，不会重做。':'本人当前位置已就绪。');paint();return;
      }
      const p=pending;
      if(!ready||!p||p.seq!==m.seq){discard('原生答复与当前请求不对应。');return;}
      if(m.kind==='result'){
        if((p.request.kind!=='act'&&p.request.kind!=='lookup')||!sameNineWireTurn(p.request.turn,m.turn)){
          discard('答复原号与当前请求不对应。');return;
        }
        pending=null;view=m.view;
        if(m.receipt){
          result.textContent=(m.result==='historical'?'已存原号：':'现场已记录：')+m.receipt.summary;
          if(unknown&&sameNineWireTurn(unknown,m.turn))unknown=null;
          if(m.result==='committed'&&m.receipt.crossed){
            halt();announce('实际交接已记录。旧连接退出后，再连接同一存档。');
          }
        }else if(m.result==='unknown'){
          if(p.request.kind==='act'||unknown&&sameNineWireTurn(unknown,m.turn)){unknown=m.turn;number.value=m.turn.ref;}
          halt();announce('原号未确认。只能核对，不重复办理。');
        }else if(m.result==='absent'){
          announce(unknown?'未找到原号，原操作仍待核。请勿重做。':'本人档未找到这个原号，没有再次办理。');
        }else{
          if(unknown&&sameNineWireTurn(unknown,m.turn))unknown=null;
          announce('原生现场确认未办理。');
        }
      }else{
        if(m.kind!==p.request.kind){discard('原生答复类别不对应。');return;}
        pending=null;view=m.view;
        if(m.kind==='move'&&m.result==='blocked'){haltWalk();announce('此方向的实际脚点目前不能走。');}
      }
      if(!aboard())haltAuto();
      paint();
    };
    c.onclose=e=>{if(e.isTrusted&&ws===c)discard(pending?.request.kind==='act'||unknown?
      '连接关闭。请重连并只读核对上个原号。':'连接结束。需要时手动连接同一存档。');};
    c.onerror=e=>{if(e.isTrusted&&ws===c)discard('连接未确认。不会自动重办。');};
  }
  window.addEventListener('blur',()=>{halt();paint();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)halt();paint();});
  window.addEventListener('pagehide',()=>{disposed=true;discard('此页面已离开。');});
  window.addEventListener('pageshow',e=>{if(e.persisted&&disposed)location.reload();});
  announce('请连接本人档。');paint();
}
