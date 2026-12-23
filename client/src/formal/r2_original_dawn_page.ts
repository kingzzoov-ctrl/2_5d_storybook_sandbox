/** Entry of the separately selected authenticated Dawn document only. Nothing
 * in the ordinary index or session bootstrap imports this module. */
import { originalFirstChapterPath,readOriginalFirstChapterSeatState } from '../../../shared/types/r2_original_first_chapter_view.ts';
import { mountOriginalDawnMobilePlay } from '../ui/r2_original_dawn_mobile_play.ts';
import { readOriginalDawnFrame } from '../../../shared/types/r2_original_dawn_play.ts';

function startSelectedDocument(d:Document){
  const win=d.defaultView,entry=d.getElementById('original-dawn-root');
  if(!win||win.location.protocol!=='https:'||win.top!==win||!(entry instanceof win.HTMLElement))return;
  const current=d.location,script=new win.URL(import.meta.url);
  const page=entry.dataset.page,path=entry.dataset.socket;
  if(typeof page!=='string'||!/^\/r2\/dawn\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(page)||
     current.pathname!==page||current.search||!originalFirstChapterPath(path)||
     script.protocol!=='https:'||script.origin!==current.origin||script.pathname!=='/assets/r2-dawn.js'||
     script.search||script.hash)return;
  const endpoint=new win.URL(path,current.origin);
  endpoint.protocol='wss:';
  const target=entry,w=win,notice=d.createElement('p'),retry=d.createElement('button'),panel=d.createElement('div');
  notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  retry.type='button';retry.textContent='重新进入原晨曦';retry.hidden=true;
  retry.style.cssText='min-height:44px;padding:.5rem 1rem';
  target.replaceChildren(notice,retry,panel);
  type State={socket:WebSocket;room:ReturnType<typeof mountOriginalDawnMobilePlay>;timer:number|undefined};
  let live:State|null=null;
  function clearTimer(state:State){
    if(state.timer!==undefined){w.clearTimeout(state.timer);state.timer=undefined;}
  }
  function stop(state:State){
    clearTimer(state);state.room?.invalidate();
    if(state.socket.readyState===w.WebSocket.OPEN||state.socket.readyState===w.WebSocket.CONNECTING)
      try{state.socket.close(1000);}catch{/* Browser native lifecycle. */}
  }
  function start(){
    if(live!==null)return;
    notice.textContent='正在通过当前正式账号核对原晨曦。';retry.hidden=true;
    let socket:WebSocket;
    try{socket=new w.WebSocket(endpoint.href);}catch{
      notice.textContent='未能建立正式连接。';retry.hidden=false;return;
    }
    let room:ReturnType<typeof mountOriginalDawnMobilePlay>=null;
    const state:State={socket,room,timer:undefined};live=state;
    function closed(e:Event){
      if(!e.isTrusted||e.currentTarget!==socket||live!==state)return;
      clearTimer(state);
      state.room?.dispose();live=null;
      notice.textContent='正式连接已断开。重新进入只查原记录，不自动重做。';retry.hidden=false;
    }
    socket.addEventListener('close',closed,{once:true});
    socket.addEventListener('error',e=>{
      if(e.isTrusted&&e.currentTarget===socket&&live===state)stop(state);
    });
    try{
      room=mountOriginalDawnMobilePlay(panel,socket,path,()=>{
        // Real close retires the old display and reveals the manual retry.
        if(live===state&&state.socket===socket)stop(state);
      });
      state.room=room;
    }
    catch{/* No visible fake game if the native page cannot mount. */}
    if(!room){
      notice.textContent='当前页面无法显示原晨曦。';stop(state);return;
    }
    let viewEpoch:string|null=null;
    socket.addEventListener('message',e=>{
      if(!e.isTrusted||e.currentTarget!==socket||live!==state||socket.readyState!==w.WebSocket.OPEN)return;
      const seat=readOriginalFirstChapterSeatState(e.data);
      if(seat){
        if(seat.state==='bound'&&viewEpoch===null)viewEpoch=seat.viewEpoch;
        else if(seat.state==='cleared'&&viewEpoch===seat.viewEpoch)stop(state);
        return;
      }
      const frame=readOriginalDawnFrame(e.data);
      // A protocol binding alone is not a usable game. Wait for the actual
      // simultaneous original-body scene on that same verified view epoch.
      if(viewEpoch!==null&&frame?.viewEpoch===viewEpoch&&frame.current!==null){
        clearTimer(state);notice.textContent='';
      }
    });
    state.timer=w.setTimeout(()=>{
      if(live!==state)return;
      notice.textContent='没有收到原晨曦席位确认。';stop(state);
    },8000);
  }
  retry.addEventListener('click',e=>{if(e.isTrusted)start();});
  w.addEventListener('pagehide',()=>{if(live)stop(live);});
  start();
}
function startSelectedLogin(d:Document){
  const w=d.defaultView,entry=d.getElementById('original-dawn-login-root');
  if(!w||w.top!==w||!(entry instanceof w.HTMLElement)||d.location.protocol!=='https:')return;
  const loginPage=entry.dataset.path,path=entry.dataset.login,dawn=entry.dataset.play;
  const script=new w.URL(import.meta.url),here=d.location;
  if(loginPage!=='/r2/account'||here.pathname!==loginPage||here.search||here.hash||
     typeof path!=='string'||!/^\/r2\/account\/[A-Za-z0-9_-]{1,48}$/.test(path)||
     typeof dawn!=='string'||!/^\/r2\/dawn\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(dawn)||
     script.protocol!=='https:'||script.origin!==here.origin||script.pathname!=='/assets/r2-dawn.js'||
     script.search||script.hash)return;
  const form=d.getElementById('original-dawn-login-form'),name=d.getElementById('original-dawn-login-name'),
    password=d.getElementById('original-dawn-login-password'),submit=d.getElementById('original-dawn-login-submit'),
    note=d.getElementById('original-dawn-login-note');
  if(!(form instanceof w.HTMLFormElement)||!(name instanceof w.HTMLInputElement)||
     !(password instanceof w.HTMLInputElement)||!(submit instanceof w.HTMLButtonElement)||
     !(note instanceof w.HTMLElement)||![name,password,submit].every(input=>input.form===form)||
     !entry.contains(form)||!entry.contains(note)||password.type!=='password')return;
  let alive=true,pending:AbortController|null=null;
  submit.disabled=false;note.textContent='';
  w.addEventListener('pagehide',()=>{
    alive=false;password.value='';pending?.abort();pending=null;submit.disabled=true;
  });
  w.addEventListener('pageshow',e=>{
    if(e.isTrusted&&e.persisted===true){
      alive=true;password.value='';pending=null;submit.disabled=false;note.textContent='';
    }
  });
  form.addEventListener('submit',e=>{
    e.preventDefault();
    if(!e.isTrusted||e.currentTarget!==form||pending!==null||!alive)return;
    const login=name.value,secret=password.value;
    if(!login||!secret)return;
    const turn=new AbortController(),endpoint=new w.URL(path,here.origin);
    pending=turn;submit.disabled=true;note.textContent='正在核对账号。';
    password.value='';
    void w.fetch(endpoint.href,{method:'POST',mode:'same-origin',credentials:'same-origin',cache:'no-store',
      redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({login,password:secret}),
      signal:turn.signal}).then(res=>{
      if(!alive||pending!==turn)return;
      if(res.status===204&&res.url===endpoint.href){
        note.textContent='正在进入晨曦镇。';w.location.assign(dawn);return;
      }
      note.textContent=res.status===429?'请求太多，过一会儿再试。':'没有登录，请核对账号与密码。';
      pending=null;submit.disabled=false;
    },()=>{
      if(!alive||pending!==turn)return;
      note.textContent='没有确认登录结果，请稍后再试。';pending=null;submit.disabled=false;
    });
  });
}
startSelectedLogin(document);
startSelectedDocument(document);
