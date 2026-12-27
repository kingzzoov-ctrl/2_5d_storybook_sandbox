/** Optional original first-chapter mobile card, mounted only by an already
 * authenticated formal session. Does not open sockets, send actions, infer a
 * character, or touch the ordinary V1 browser entry. */
import {
  originalFirstChapterPath,originalFirstChapterViewEpoch,readOriginalFirstChapterFrame,readOriginalFirstChapterSeatState,
  type OriginalCreekView,type OriginalDawnView,type OriginalFirstChapterView,
} from '../../../shared/types/r2_original_first_chapter_view.ts';
import { readOriginalCreekWorkingMeterGuideFrame,type OriginalCreekWorkingMeterGuideState }
  from '../../../shared/types/r2_original_creek_working_meter_guide.ts';

const dawnText:Readonly<Record<OriginalDawnView['stage'],string>>=Object.freeze({
  'inspect-bucket':'去喷泉边亲自看原水桶。',
  'confirm-bucket-at-desk':'你已经看过原水桶。去原公所确认。',
  'choose-shift':'到原公所选班。',
  'take-original-post':'去原邮站领取你的封笺。',
  'carry-original-post':'带封笺去外桥交件。首访房主可在显示退件标记时回邮站退件，再去公所选班。',
  'workshop-shift':'到原暖松坊完成获准的木班。',
  'review-workshop-order':'你的原木班单还待核对。不要重复扣料。',
  'read-return-lamp':'到原回程灯看看归路。',
  'keep-own-bookmark':'在林缘门旁的原回程牌存下自己的书签。',
  'original-bookmark-recorded':'你的原书签已记下。这还不算走进溪湾。',
});
const creekText:Readonly<Record<OriginalCreekView['stage'],string>>=Object.freeze({
  'observe-both-sites':'在原干岔和原进水口各亲自看一次。',
  'observe-intake':'你已看过干岔。去原进水口再看一次。',
  'observe-downstream':'你已看过进水口。去原干岔再看一次。',
  'accept-route':'两处都看过了。去原受理台选你的路线。',
  'prepare-own-route':'沿你选择的路线完成自己的准备。',
  'consult-intake-after-reclaim':'到原取件台核对自己的退件，不重复领件。',
  'do-own-route-work':'回你这条路线的原工位完成自己的作业。',
  'witness-at-own-meter':'到原下游水尺做这一次本人见证。',
  'original-witness-recorded':'你的下游水尺见证已记下。这不是到达下一张地图。',
});
const routeText=Object.freeze({repair:'导板',courier:'邮路',ecology:'岸工'});
const creekGuideText:Readonly<Record<OriginalCreekWorkingMeterGuideState,string>>=Object.freeze({
  'reference-route':'沿原邮站向东的旧路。到 (58,49) 往南两格，再往东到 (61,51) 的苗圃南岸。只核过最后这段路面，不要穿水槽或翻岩。',
  'at-reference-foot':'这帧你在苗圃南岸的原干脚。脚位不等于看到了水或已经记下见证。',
  'steady-first':'先让本人落地站稳。水尺在苗圃南岸，不要从水槽直穿。',
  'recover-first':'先恢复，再沿原干路前往水尺。这次没有记录见证。',
  'reference-unconfirmed':'暂未核实这段水尺干路。不要跨水或翻岩。',
});
type OpenSeat=Readonly<{socket:WebSocket;path:string;viewEpoch:string}>;
type Active={
  readonly socket:WebSocket;readonly path:string;readonly viewEpoch:string;
  readonly message:(event:MessageEvent)=>void;readonly closed:(event:Event)=>void;seq:number;
  latest:OriginalFirstChapterView|null;usedGuide:boolean;guideTimer:number|null;
};
const mounted=new WeakSet<HTMLElement>();
const waiting='正在核对当前连接的本人记录。';
const unavailable='本人记录暂未核对。';
const disconnected='连接已断开，当前进度待核。';

function cardWords(view:OriginalFirstChapterView,guide?:OriginalCreekWorkingMeterGuideState){
  if(view.region==='dawn-town')return {region:'晨曦镇',step:dawnText[view.stage],
    extra:view.stage==='choose-shift'&&view.workshopAvailable?'可选原邮路或已获准的木班。':''};
  const context:string[]=[];
  if(view.route!==null)context.push('你选的是'+routeText[view.route]+'。');
  if(view.work==='self')context.push('已记本人实际出工。');
  if(view.work==='team')context.push('已单独记下你的实际协作出工。');
  if(view.recordedPublicSupply)context.push('公水已另记，不抵本人作业或见证。');
  if(view.stage==='witness-at-own-meter'&&guide!==undefined)context.push(creekGuideText[guide]);
  return {region:'双叉溪湾',step:creekText[view.stage],extra:context.join(' ')};
}

export function mountOriginalFirstChapterCard(host:HTMLElement) {
  if(mounted.has(host))throw Error('Original first chapter card is already mounted');
  const d=host.ownerDocument,win=d.defaultView;
  if(!win)throw Error('Original first chapter card requires a live document');
  const section=d.createElement('section'),heading=d.createElement('h2'),body=d.createElement('div'),
    zone=d.createElement('p'),step=d.createElement('p'),extra=d.createElement('p');
  section.lang='zh-CN';
  section.setAttribute('aria-label','首章：本人的下一步');
  section.className='r2-original-first-chapter-card';
  section.style.boxSizing='border-box';
  section.style.maxInlineSize='28rem';
  section.style.overflowWrap='anywhere';
  section.style.padding='0.75rem';
  section.style.lineHeight='1.5';
  body.setAttribute('role','status');
  body.setAttribute('aria-live','polite');
  body.setAttribute('aria-atomic','true');
  heading.textContent='本人的下一步';
  body.append(zone,step,extra);
  section.append(heading,body);
  const socketKind=win.WebSocket,pageLocation=win.location,URLKind=win.URL,timers=win;
  let current:Active|null=null,alive=true;
  let painted:Readonly<{region:string;step:string;extra:string}>|null=null;
  const usedEpochs=new WeakMap<WebSocket,Set<string>>();

  function render(view:OriginalFirstChapterView|null,notice:string,guide?:OriginalCreekWorkingMeterGuideState){
    const words=view?cardWords(view,guide):{region:'',step:notice,extra:''};
    if(painted&&painted.region===words.region&&painted.step===words.step&&painted.extra===words.extra)return;
    painted=words;
    zone.hidden=words.region==='';
    zone.textContent=words.region;
    step.textContent=words.step;
    extra.textContent=words.extra;
    extra.hidden=words.extra==='';
  }
  function retire(notice:string){
    const prior=current;
    current=null;
    if(prior){
      if(prior.guideTimer!==null)timers.clearTimeout(prior.guideTimer);
      prior.socket.removeEventListener('message',prior.message);
      prior.socket.removeEventListener('close',prior.closed);
    }
    if(alive)render(null,notice);
  }
  function bindAfterVerifiedSeat(seat:OpenSeat):boolean{
    if(!alive)return false;
    try{
      const {socket,path,viewEpoch}=seat;
      // The caller is the actual formal client after its successful verified
      // seat attach. Browser origin/shape checks alone confer no authority.
      if(!(socket instanceof socketKind)||socket.readyState!==socketKind.OPEN||
         !originalFirstChapterPath(path)||!originalFirstChapterViewEpoch(viewEpoch)||pageLocation.protocol!=='https:'){
        retire(unavailable);return false;
      }
      const url=new URLKind(socket.url);
      if(url.protocol!=='wss:'||url.host!==pageLocation.host||url.pathname!==path||
         url.username||url.password||url.search||url.hash){retire(unavailable);return false;}
      if(current?.socket===socket&&current.viewEpoch===viewEpoch&&current.path===path)return true;
      retire(waiting);
      const used=usedEpochs.get(socket)??new Set<string>();
      if(used.has(viewEpoch)||used.size>=256){retire(unavailable);return false;}
      used.add(viewEpoch);
      usedEpochs.set(socket,used);
      const binding:Active={socket,path,viewEpoch,seq:0,latest:null,usedGuide:false,guideTimer:null,
        message(event){
          if(!alive||current!==binding||!event.isTrusted||event.currentTarget!==socket||
             socket.readyState!==socketKind.OPEN)return;
          const frame=readOriginalFirstChapterFrame(event.data);
          if(frame){
            if(frame.viewEpoch!==viewEpoch||frame.seq<=binding.seq)return;
            if(binding.guideTimer!==null)timers.clearTimeout(binding.guideTimer);
            binding.guideTimer=null;
            binding.seq=frame.seq;
            binding.latest=frame.current;
            binding.usedGuide=false;
            render(frame.current,unavailable);
            return;
          }
          const guide=readOriginalCreekWorkingMeterGuideFrame(event.data),view=binding.latest;
          if(!guide||binding.usedGuide||guide.viewEpoch!==viewEpoch||guide.seq!==binding.seq||
              view?.region!=='creek-bay'||view.stage!=='witness-at-own-meter')return;
          binding.usedGuide=true;
          render(view,unavailable,guide.state);
          // Stand/ground reports are snapshots, not permanent route clearance.
          // This timer only reverts the text: it sends nothing and cannot retry.
          binding.guideTimer=timers.setTimeout(()=>{
            if(!alive||current!==binding||binding.seq!==guide.seq)return;
            binding.guideTimer=null;render(binding.latest,unavailable);
          },4000);
        },
        closed(event){
          if(alive&&current===binding&&event.isTrusted&&event.currentTarget===socket)retire(disconnected);
        }};
      current=binding;
      socket.addEventListener('message',binding.message);
      socket.addEventListener('close',binding.closed);
      return true;
    }catch{retire(unavailable);return false;}
  }

  render(null,waiting);
  host.append(section);
  mounted.add(host);
  return Object.freeze({
    bindAfterVerifiedSeat,
    clearSeat(){if(alive)retire(unavailable);},
    dispose(){
      if(!alive)return;
      alive=false;retire(unavailable);section.remove();mounted.delete(host);
    },
  });
}

const watchedFormalSockets=new WeakSet<WebSocket>();

/** For the actual selected formal page's existing native socket. Install
 * before its first server frame. No socket is opened here, no ID or
 * epoch enters from the page, and no user action is sent. */
export function mountOriginalFirstChapterCardOnSocket(
    host:HTMLElement,socket:WebSocket,path:string){
  const win=host.ownerDocument.defaultView;
  if(!win||typeof win.WebSocket!=='function'||!(socket instanceof win.WebSocket)||
     !originalFirstChapterPath(path)||win.location.protocol!=='https:'||watchedFormalSockets.has(socket)||
     (socket.readyState!==win.WebSocket.CONNECTING&&socket.readyState!==win.WebSocket.OPEN))return null;
  try{
    const url=new win.URL(socket.url);
    if(url.protocol!=='wss:'||url.host!==win.location.host||url.pathname!==path||
       url.search||url.hash||url.username||url.password)return null;
  }catch{return null;}

  const card=mountOriginalFirstChapterCard(host), open=win.WebSocket.OPEN;
  watchedFormalSockets.add(socket);
  const seen=new Set<string>();
  let current:string|null=null,stopped=false;
  function invalidate(){
    if(stopped)return;
    stopped=true;
    current=null;
    socket.removeEventListener('message',message);
    socket.removeEventListener('close',terminal);
    socket.removeEventListener('error',terminal);
    card.clearSeat();
  }
  function terminal(event:Event){
    if(event.isTrusted&&event.currentTarget===socket)invalidate();
  }
  function message(event:MessageEvent){
    if(stopped||!event.isTrusted||event.currentTarget!==socket||socket.readyState!==open)return;
    const state=readOriginalFirstChapterSeatState(event.data);
    if(!state)return;
    const {viewEpoch}=state;
    if(state.state==='cleared'){
      if(current===viewEpoch){current=null;card.clearSeat();}
      return;
    }
    if(current===viewEpoch||seen.has(viewEpoch))return;
    if(seen.size>=256||!card.bindAfterVerifiedSeat({socket,path,viewEpoch})){invalidate();return;}
    seen.add(viewEpoch);
    current=viewEpoch;
  }
  socket.addEventListener('message',message);
  socket.addEventListener('close',terminal);
  socket.addEventListener('error',terminal);
  return Object.freeze({invalidate,dispose(){invalidate();card.dispose();}});
}
