/** Explicit existing-account original meadow-bobo controller. The control grammar
 * stays private and fixed, but this module mounts only the separate original meadow-bobo
 * origin/route, not the legacy page. No browser-supplied file or owner choice. */
import {
  DAWN_BOOKMARK_CONTROL_INPUT,isDawnBookmarkControlState,
  readDawnBookmarkControlInput,readDawnBookmarkControlOutput,
  type DawnBookmarkControlInput,type DawnBookmarkControlOutput,type DawnBookmarkControlState,
} from '../../shared/types/r2_original_dawn_bookmark_operator.ts';

const rootId='original-meadow-bobo-operator';
const gameRoute=/^\/v1\/meadow-bobo\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
const accountRoute=/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){1,5}$/;
const loginName=/^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/;
const exactGame=(p:unknown):p is string=>typeof p==='string'&&gameRoute.exec(p)?.[0]===p;
const exactAccount=(p:unknown):p is string=>typeof p==='string'&&p.length<=256&&accountRoute.exec(p)?.[0]===p;
type ConfirmPageState='selectable'|DawnBookmarkControlState;
type LoginPage=Readonly<{screen:'login';path:string;login:string;confirm:string}>;
type ConfirmPage=Readonly<{screen:'confirm';path:string;game:string;socket:string;logout:string;
  loginPage:string;state:ConfirmPageState}>;
type Page=LoginPage|ConfirmPage;
type AdmissionOffer=Extract<DawnBookmarkControlOutput,{kind:'choice'}>;
const fixedPaths=(game:string)=>
  [game,game+'/module',game+'/socket',game+'/login',game+'/confirm',game+'/control'];

function readPage(root:HTMLElement,page:Location):Page|null{
  if(!window.isSecureContext||window.top!==window||page.protocol!=='https:'||page.search||page.hash||
      root.tagName!=='MAIN'||root.id!==rootId)return null;
  const data=root.dataset,keys=Object.keys(data);
  const exact=(fields:readonly string[])=>keys.length===fields.length&&fields.every(k=>Object.hasOwn(data,k));
  if(data.screen==='login'&&exact(['screen','login','confirm'])){
    const {login,confirm}=data;
    const game=confirm?.endsWith('/confirm')?confirm.slice(0,-8):null;
    if(!exactGame(game)||confirm!==game+'/confirm'||page.pathname!==game+'/login'||
       !exactAccount(login)||login!=='/v1/meadow-bobo-account/login'||fixedPaths(game).includes(login))return null;
    return Object.freeze({screen:'login',path:page.pathname,login,confirm});
  }
  if(data.screen==='confirm'&&exact(['screen','confirm','socket','game','state','logout','loginPage'])){
    const {confirm,socket,game,state,logout,loginPage}=data;
    if(!exactGame(game)||confirm!==game+'/confirm'||page.pathname!==confirm||socket!==game+'/socket'||
       loginPage!==game+'/login'||!exactAccount(logout)||logout!=='/v1/meadow-bobo-account/logout'||fixedPaths(game).includes(logout)||
       state!=='selectable'&&!isDawnBookmarkControlState(state))return null;
    return Object.freeze({screen:'confirm',path:page.pathname,game,socket,state,logout,loginPage});
  }
  return null;
}
const actualGesture=(e:Event)=>e.isTrusted&&document.visibilityState==='visible'&&
  navigator.userActivation?.isActive===true;
function paragraph(parent:HTMLElement,message:string){
  const p=document.createElement('p');p.textContent=message;parent.append(p);return p;
}
function heading(parent:HTMLElement,message:string){
  const h=document.createElement('h1');h.textContent=message;parent.append(h);
}
function button(parent:HTMLElement,label:string,run:()=>void){
  const b=document.createElement('button');
  b.type='button';b.textContent=label;
  b.addEventListener('click',e=>{if(actualGesture(e))run();});
  parent.append(b);return b;
}
function statusLine(parent:HTMLElement,message:string){
  const p=paragraph(parent,message);
  p.setAttribute('role','status');p.setAttribute('aria-live','polite');return p;
}
function lifecycle(root:HTMLElement,path:string,stop:()=>void){
  const origin=window.location.origin;
  let disposed=false;
  const current=()=>!disposed&&root.isConnected&&window.location.protocol==='https:'&&
    window.location.origin===origin&&window.location.pathname===path&&!window.location.search&&!window.location.hash;
  window.addEventListener('pagehide',e=>{
    if(!e.isTrusted||disposed)return;
    disposed=true;stop();
  });
  window.addEventListener('pageshow',e=>{
    if(!e.isTrusted||!e.persisted||!disposed||!root.isConnected)return;
    root.replaceChildren();
    paragraph(root,'这份页面已离开。请重新读取当前本人会话与选档状态。');
    button(root,'重新读取此页',()=>{if(window.location.origin===origin&&window.location.pathname===path)
      window.location.reload();});
  });
  return current;
}

async function accountPost(path:string,json:string):Promise<'accepted'|'rejected'|'unknown'>{
  const url=new URL(path,window.location.origin);
  if(url.protocol!=='https:'||url.origin!==window.location.origin||url.pathname!==path||url.search||url.hash)
    return 'unknown';
  try{
    const r=await fetch(url.href,{method:'POST',mode:'same-origin',credentials:'same-origin',
      cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
      headers:{'content-type':'application/json; charset=utf-8'},body:json});
    if(r.type!=='basic'||r.redirected||r.url!==url.href)return 'unknown';
    return r.status===204?'accepted':r.status===401?'rejected':'unknown';
  }catch{return 'unknown';}
}
function mountLogin(root:HTMLElement,page:LoginPage){
  root.replaceChildren();heading(root,'晨曦 · 双叉溪湾 · 果园河原 · 已有账号登录');
  paragraph(root,'登录只核本人会话，不创建或打开存档。');
  const form=document.createElement('form');form.method='post';form.autocomplete='off';root.append(form);
  const entry=(labelText:string,type:'text'|'password',max:number)=>{
    const row=document.createElement('p'),label=document.createElement('label'),input=document.createElement('input');
    input.type=type;input.required=true;input.autocomplete='off';input.maxLength=max;
    // Intentionally no name: no default HTTP form can serialize credentials.
    label.textContent=labelText+' ';label.append(input);row.append(label);form.append(row);return input;
  };
  const login=entry('账号','text',32),password=entry('密码','password',256);
  const submit=document.createElement('button');submit.type='submit';submit.textContent='登录';form.append(submit);
  const status=statusLine(root,'请使用已有账号。');
  let busy=false,uncertain=false;
  const current=lifecycle(root,page.path,()=>{password.value='';login.value='';submit.disabled=true;});
  const check=button(root,'查看已登录会话',()=>{if(current()&&!busy)window.location.assign(page.confirm);});
  form.addEventListener('submit',e=>{
    e.preventDefault();
    if(!actualGesture(e)||e.submitter!==submit||!current()||busy||uncertain)return;
    const who=login.value,secret=password.value;
    password.value='';
    const points=Array.from(secret).length,encoded=new TextEncoder().encode(secret);
    if(loginName.exec(who)?.[0]!==who||secret.length>256||points<15||points>128||
       encoded.length>512||new TextDecoder('utf-8',{ignoreBOM:true}).decode(encoded)!==secret){
      encoded.fill(0);status.textContent='账号或密码格式不符，请重新输入。';return;
    }
    encoded.fill(0);
    busy=true;submit.disabled=true;check.disabled=true;status.textContent='正在核对本人登录。';
    void accountPost(page.login,JSON.stringify({login:who,password:secret})).then(result=>{
      if(!current())return;
      busy=false;check.disabled=false;
      if(result==='accepted'){window.location.assign(page.confirm);return;}
      uncertain=result==='unknown';submit.disabled=uncertain;
      status.textContent=uncertain?'未确认登录结果。请先查看当前已登录会话，不重发这次请求。':
        '登录未获确认，请核对已有账号和密码。';
    });
  });
}

const pageStates:Readonly<Record<ConfirmPageState,string>>=Object.freeze({
  selectable:'可先连接本人控制页，再核对新开或续开这一原选档。',
  selecting:'当前正核对所选档。请勿重复确认。',
  'draining-control':'正在确认原控制连接退出。请勿重复确认。',
  'game-ready':'本人档已可进入。进入后仍需在手机页主动连接。',
  held:'原状态仍待核验。请勿重复选档；交由操作方核对。',
  unavailable:'当前没有可进入的本人档状态。',
});
function mountConfirm(root:HTMLElement,page:ConfirmPage){
  root.replaceChildren();heading(root,'晨曦 · 双叉溪湾 · 果园河原 · 本人首趟选档');
  paragraph(root,'范围：本人原双水线、邮班和归灯书签，原西门到溪湾，选一条原工单修复首水并本人见证；再走原北门到河原并原路返回。河原只开放这次到达和返回。');
  paragraph(root,'确认选档后请完成本人入场与正常退场。关闭页面或退出账号不会自动封档。');
  const status=statusLine(root,pageStates[page.state]);
  let socket:WebSocket|null=null,offer:AdmissionOffer|null=null;
  let attempted=false,saidHello=false,responseSeen=false,submitted=false,leavePending=false,leaving=false;
  let seenHeld=false;
  const current=lifecycle(root,page.path,()=>{discard();});
  function discard(){
    const s=socket;socket=null;offer=null;
    if(s){s.onopen=null;s.onmessage=null;s.onerror=null;s.onclose=null;
      try{s.close();}catch{/* the browser cannot attest physical drain */}}
  }
  function paint(){
    connect.hidden=page.state!=='selectable'||attempted;
    confirm.hidden=offer===null;
    connect.disabled=!current()||connect.hidden||leaving;
    confirm.disabled=!current()||confirm.hidden||submitted||leaving;
    refresh.disabled=!current()||socket!==null||leavePending;
    logout.disabled=!current()||leaving;
    if(play)play.disabled=!current()||leaving;
    confirm.textContent=offer?.mode==='create'?'确认新开本人档':offer?.mode==='reopen'?'确认续开本人原档':'确认本人选档';
  }
  function unavailable(message:string){
    discard();status.textContent=message;paint();
  }
  function send(s:WebSocket,payload:DawnBookmarkControlInput):boolean{
    if(!current()||s!==socket||s.readyState!==WebSocket.OPEN||s.bufferedAmount!==0)return false;
    const bytes=JSON.stringify(payload);
    if(!readDawnBookmarkControlInput(bytes))return false;
    try{s.send(bytes);return true;}catch{return false;}
  }
  const connect=button(root,'连接本人控制页',()=>{
    if(!current()||attempted||leaving||page.state!=='selectable')return;
    attempted=true;paint();
    const url=new URL(page.socket,window.location.origin);url.protocol='wss:';
    let s:WebSocket;
    try{s=new WebSocket(url.href);}catch{unavailable('控制连接未确认。请重新读取当前状态。');return;}
    socket=s;status.textContent='正在连接本人控制页。';paint();
    s.onopen=e=>{
      if(!e.isTrusted||!current()||socket!==s||saidHello||leaving)return;
      saidHello=true;
      if(!send(s,{type:DAWN_BOOKMARK_CONTROL_INPUT,kind:'hello'}))
        unavailable('未确认读取选项。请重新读取当前状态。');
    };
    s.onmessage=e=>{
      if(!e.isTrusted||!current()||socket!==s||leaving)return;
      const m=saidHello?readDawnBookmarkControlOutput(e.data):null;
      if(!m){
        unavailable('控制消息未能核对。请重新读取当前状态；不会重发。');return;
      }
      if(m.kind==='choice'){
        if(responseSeen||submitted||seenHeld){
          unavailable('收到未能对应的选项。请重新读取当前状态；不会重发。');return;
        }
        offer=m;
        status.textContent=m.mode==='create'?'可确认新开一份本人的原选档。':'可确认续开已选的本人原档。';
      }else{
        offer=null;
        seenHeld||=m.state==='held'||m.state==='unavailable';
        // Even if this socket were sent a game-ready state, it cannot grant
        // the game button. Only the authenticated confirmation GET can.
        status.textContent=m.state==='game-ready'?'请在原控制连接关闭后重新读取状态。':pageStates[m.state];
      }
      responseSeen=true;paint();
    };
    s.onerror=e=>{if(e.isTrusted&&socket===s&&current()&&!leaving)
      unavailable('原控制连接结果未确认，请重新读取当前状态；不会重发。');};
    s.onclose=e=>{
      if(!e.isTrusted||socket!==s)return;
      socket=null;offer=null;
      if(current()&&!leaving){
        status.textContent=seenHeld?'本次状态仍待核验。请重新读取，不重复选档。':
          '原控制连接已关闭。请重新读取当前本人选档状态。';
        paint();
      }
    };
  });
  const confirm=button(root,'确认本人选档',()=>{
    const s=socket,chosen=offer;
    if(!current()||!s||!chosen||submitted||leaving||page.state!=='selectable')return;
    submitted=true;offer=null;status.textContent='已请求核对本人选档。请等待，不要重复确认。';paint();
    if(!send(s,{type:DAWN_BOOKMARK_CONTROL_INPUT,kind:'confirm',nonce:chosen.nonce}))
      unavailable('本次确认结果不明。请重新读取，不重发原请求。');
  });
  const refresh=button(root,'重新读取当前状态',()=>{if(current()&&socket===null&&!leavePending)window.location.reload();});
  const play=page.state==='game-ready'?button(root,'进入本人当前地点',()=>{
    if(current()&&!leaving&&socket===null)window.location.assign(page.game);
  }):null;
  const logout=button(root,'退出账号（不会封档）',()=>{
    if(!current()||leaving)return;
    leaving=true;leavePending=true;offer=null;status.textContent='正在请求退出账号。该操作不会封档。';paint();
    void accountPost(page.logout,'{}').then(result=>{
      if(!current())return;
      leavePending=false;discard();paint();
      if(result==='accepted'){window.location.assign(page.loginPage);return;}
      status.textContent='退出状态未获确认。请重新读取当前状态；不会重发。';
    });
  });
  paint();
}

if(typeof document!=='undefined'){
  const root=document.getElementById(rootId);
  if(root instanceof HTMLElement){
    const page=readPage(root,window.location);
    if(page?.screen==='login')mountLogin(root,page);
    if(page?.screen==='confirm')mountConfirm(root,page);
  }
}
