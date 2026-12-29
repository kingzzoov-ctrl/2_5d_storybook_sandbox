/** Entry of the separately selected authenticated Dawn document only. Nothing
 * in the ordinary index or session bootstrap imports this module. */
import { originalFirstChapterPath,readOriginalFirstChapterSeatState } from '../../../shared/types/r2_original_first_chapter_view.ts';
import { mountOriginalDawnMobilePlay,type OriginalDawnOwnExitObservation,type OriginalWestMobileObservation } from '../ui/r2_original_dawn_mobile_play.ts';
import { readOriginalDawnFrame } from '../../../shared/types/r2_original_dawn_play.ts';
import { readOriginalWestRoundTripFrame } from '../../../shared/types/r2_original_west_round_trip.ts';

function startSelectedDocument(d:Document){
  const win=d.defaultView,entry=d.getElementById('original-dawn-root');
  if(!win||win.location.protocol!=='https:'||win.top!==win||!(entry instanceof win.HTMLElement))return;
  const current=d.location,script=new win.URL(import.meta.url);
  const page=entry.dataset.page,path=entry.dataset.socket;
  if(typeof page!=='string'||!/^\/r2\/dawn\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(page)||
     current.pathname!==page||current.search||!originalFirstChapterPath(path)||
     script.protocol!=='https:'||script.origin!==current.origin||script.pathname!=='/assets/r2-dawn.js'||
     script.search||script.hash)return;
  const socketPath=path,endpoint=new win.URL(socketPath,current.origin);
  endpoint.protocol='wss:';
  const target=entry,w=win,notice=d.createElement('p'),retry=d.createElement('button'),panel=d.createElement('div');
  notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  retry.type='button';retry.textContent='重新进入原晨曦';retry.hidden=true;
  retry.style.cssText='min-height:44px;padding:.5rem 1rem';
  target.replaceChildren(notice,retry,panel);
  type State={socket:WebSocket;room:ReturnType<typeof mountOriginalDawnMobilePlay>;timer:number|undefined;
    ownExit:OriginalDawnOwnExitObservation|null;west:OriginalWestMobileObservation|null};
  let live:State|null=null,westSeen=false;
  function d2Waiting(status:OriginalWestMobileObservation|null){
    return status==='d2-pending'||status==='d2-held'||status==='d2-known';
  }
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
    notice.textContent=westSeen?'正在通过当前正式账号核对本人实际访次。':'正在通过当前正式账号核对原晨曦。';retry.hidden=true;
    let socket:WebSocket;
    try{socket=new w.WebSocket(endpoint.href);}catch{
      notice.textContent='未能建立正式连接。';retry.hidden=false;return;
    }
    let room:ReturnType<typeof mountOriginalDawnMobilePlay>=null;
    const state:State={socket,room,timer:undefined,ownExit:null,west:null};live=state;
    function closed(e:Event){
      if(!e.isTrusted||e.currentTarget!==socket||live!==state)return;
      clearTimer(state);
      const outcome=state.ownExit;
      state.room?.dispose();live=null;
      notice.textContent=outcome==='visit-saved'?'此访次已保存，当前连接已断开。':
        outcome==='saving'||outcome==='save-unconfirmed'?
          '连接已断开，未确认这次是否保存。重新进入先核对，不会自动重试。':
          state.west==='crossed'?'原门提交已确认，旧连接已实际关闭。重新进入核对本人真实访次。':
          state.west==='pending'||state.west==='held'?'旧连接已断开，原门结果待核。重新进入只核对，不重做。':
          d2Waiting(state.west)?'旧连接已实际断开，原邮路或当前画面待核；只查原记录，不重做。':
          state.west==='observation-pending'||state.west==='observation-held'||state.west==='observation-known'?
            '旧连接已实际断开，原观察或当前画面待核。只查原记录，不重做。':
          '正式连接已断开。重新进入只查原记录，不自动重做。';
      retry.hidden=false;
    }
    socket.addEventListener('close',closed,{once:true});
    socket.addEventListener('error',e=>{
      if(!e.isTrusted||e.currentTarget!==socket||live!==state)return;
      if(d2Waiting(state.west)&&socket.readyState===w.WebSocket.OPEN){
        notice.textContent='旧连接暂有异常，原邮路仍待核，只核对同一原号。';return;
      }
      if((state.west==='observation-pending'||state.west==='observation-held'||state.west==='observation-known')&&
          socket.readyState===w.WebSocket.OPEN){notice.textContent='旧连接暂有异常，原观察仍待核，只核对原号。';return;}
      if((state.west==='pending'||state.west==='held'||state.west==='not-crossed')&&socket.readyState===w.WebSocket.OPEN){
        notice.textContent=state.west==='not-crossed'?'原门已知未通过，旧连接暂有异常，只核对原号和本访次画面。':
          '旧连接暂有异常，这次原门仍待核，不重走。';return;
      }
      stop(state);
    });
    try{
      room=mountOriginalDawnMobilePlay(panel,socket,socketPath,()=>{
        // Real close retires the old display and reveals the manual retry.
        if(live===state&&state.socket===socket)stop(state);
      },status=>{
        if(live!==state||state.socket!==socket)return;
        state.ownExit=status;
        notice.textContent=status==='saving'?'正在确认此访次的保存。':
          status==='visit-saved'?'此访次已保存，正在退出当前连接。':
          status==='save-unconfirmed'?'没有确认这次保存。请重新进入核对，不会自动重试。':'此刻不能执行保存退出。';
      },status=>{
        if(live!==state||state.socket!==socket)return;
        state.west=status;
        // A real selected scene, not a crossing terminal or a page label,
        // confirms that this document is carrying the selected first visit.
        if(status==='current'){
          westSeen=true;retry.textContent='重新进入当前正式访次';
          if(state.ownExit===null||state.ownExit==='unavailable')notice.textContent='';
        }else if(status==='crossed')notice.textContent='原门提交已确认，等旧连接实际关闭后，重新进入核对真实访次。';
        else if(status==='held')notice.textContent='原门结果待核；当前旧连接只可核对这一次原请求。';
        else if(status==='pending')notice.textContent='正在核对原门，不自动重做。';
        else if(status==='not-crossed')notice.textContent='原门已知未通过，等待本访次实际画面；只核对原号。';
        else if(status==='observation-pending')notice.textContent='正在核对本人原观察，不自动重做。';
        else if(status==='observation-held')notice.textContent='本人原观察待核；当前旧连接只可核对原请求。';
        else if(status==='observation-known')notice.textContent='本人原观察已有原回执，等待本访次实际画面。';
        else if(status==='d2-pending')notice.textContent='正在核对本人原邮路，不自动重做。';
        else if(status==='d2-held')notice.textContent='本人原邮路待核；旧连接只可核对同一原请求。';
        else if(status==='d2-known')notice.textContent='本人原邮路已有原回执，等待本访次实际画面。';
        else notice.textContent='等原访次的下一次实际画面。';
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
        else if(seat.state==='cleared'&&viewEpoch===seat.viewEpoch){
          if(d2Waiting(state.west)&&socket.readyState===w.WebSocket.OPEN){
            notice.textContent='本人原邮路和当前席位待核，保留旧连接，只核对同一原号。';return;
          }
          if((state.west==='observation-pending'||state.west==='observation-held'||state.west==='observation-known')&&
              socket.readyState===w.WebSocket.OPEN){notice.textContent='本人原观察和当前席位待核，保留旧连接，只核对原号。';return;}
          if(state.west==='not-crossed'&&socket.readyState===w.WebSocket.OPEN){
            notice.textContent='原门已知未通过，当前席位画面待核，保留旧连接，只核对原号。';return;
          }
          stop(state);
        }
        return;
      }
      const frame=readOriginalDawnFrame(e.data);
      // A protocol binding alone is not a usable game. Wait for the actual
      // simultaneous original-body scene on that same verified view epoch.
      if(viewEpoch!==null&&frame?.viewEpoch===viewEpoch&&frame.current!==null){
        clearTimer(state);
        if(state.ownExit===null||state.ownExit==='unavailable')notice.textContent='';
      }
      const west=readOriginalWestRoundTripFrame(e.data);
      // C1 and returned Dawn have their own real selected scene type. The
      // component must already have accepted it on this exact bound epoch.
      if(viewEpoch!==null&&west?.viewEpoch===viewEpoch&&west.current.visit!==0&&state.west==='current'){
        clearTimer(state);
        if(state.ownExit===null||state.ownExit==='unavailable')notice.textContent='';
      }
    });
    state.timer=w.setTimeout(()=>{
      if(live!==state)return;
      notice.textContent=westSeen?'没有收到当前本人访次的实际画面。':'没有收到原晨曦席位确认。';stop(state);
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
