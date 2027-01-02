/** Selected owner H, after actual operator C has physically drained.
 * The browser sends one-time opaque offer keys; the selected native actor
 * alone evaluates current body/seam, work inputs and durable receipts. */
import {Buffer} from 'node:buffer';
import {randomUUID} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {Duplex} from 'node:stream';
import {TLSSocket} from 'node:tls';
import {
  NINE_GAME_OUTPUT,NINE_ROOM_CAPTIONS,readNineGameIn,readNineGameOut,sameNineWireTurn,
  type NineGameOut,type NineWireDirection,type NineWireOffer,type NineWireReceipt,type NineWireTurn,type NineWireView,
} from '../../../shared/types/r2_nine_region_private_play.ts';
import {windShiftActualClock} from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import {isOriginalDirectTlsHttp1Socket} from '../auth/r2_lowlands_direct_tls_observation.ts';
import type {LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {nineLegId,type NineArgs,type NineReceipt,type NineLane} from '../db/r2_nine_region_contract.ts';
import type {openSelectedNineRegionFile} from '../db/r2_nine_region_file.ts';
import type {OwnedDirectPlayDrain,OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {prepareNineGameCustody,readNineSelection,type NineSelection} from './r2_nine_region_selection.ts';

type File=NonNullable<Awaited<ReturnType<typeof openSelectedNineRegionFile>>>;
type Actor=NonNullable<ReturnType<File['admit']>>;
type Offered=Readonly<{lane:NineLane|'world';op:string;args:NineArgs}>;
type Link={
  readonly physical:TLSSocket;peer:OwnedDirectPlayPeer|null;
  proof:ReturnType<ReturnType<typeof prepareNineGameCustody>['admit']>;
  actor:Actor|null;seq:number;offers:ReadonlyMap<string,Offered>;
};
type LabelFn=(o:Offered)=>Readonly<{caption:string;detail:string}>;
const directions:Readonly<Record<NineWireDirection,readonly[number,number]>>=Object.freeze({
  north:[0,-1],west:[-1,0],wait:[0,0],east:[1,0],south:[0,1],
});
const one=(r:IncomingMessage,h:string)=>{
  const v=r.headersDistinct[h];return v?.length===1&&typeof v[0]==='string'?v[0]:null;
};
const noOffers:ReadonlyMap<string,Offered>=new Map();
const sameText=(left:NineWireTurn|null,right:NineWireTurn)=>left!==null&&sameNineWireTurn(left,right);

export function prepareNinePhoneService(selection:NineSelection,selected:File,controller:LocalAccountHttpController,
    originString:string,pagePath:string,bytes:Uint8Array,controlDrained:()=>boolean,label:LabelFn){
  const s=readNineSelection(selection);if(!s||!s.ownerCurrent())throw Error('Actual selected nine-region file required');
  const origin=new URL(originString),socketPath=pagePath+'/socket',modulePath=pagePath+'/module';
  const g=prepareNineGameCustody(selection,socketPath,controlDrained);
  const transport=g.transport,source=Buffer.from(bytes);
  if(source.byteLength<1||source.byteLength>256*1024)throw Error('Explicit reviewed nine-region browser module required');
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>九区统一主线 · 本人私档</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="r2-nine-region-own-phone" data-socket="'+socketPath+'"><noscript>启用 JavaScript 后才能入场。</noscript></main></body></html>';
  const headers=Object.freeze({'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self' wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"});

  let link:Link|null=null,stopped=false,held=false,unresolved:NineWireTurn|null=null;
  let terminal:ReturnType<File['closeTerminal']>|null=null;
  const bindingCurrent=()=>!stopped&&!held&&g.current()&&readNineSelection(selection)===s;
  const entryReady=()=>bindingCurrent()&&selected.current()&&bindingCurrent();
  const here=(l:Link,p:OwnedDirectPlayPeer)=>link===l&&l.peer===p&&l.physical===p.physical&&
    p.session===g.session&&bindingCurrent()&&transport.ownsCurrentPeer(p);
  function send(l:Link,p:OwnedDirectPlayPeer,x:NineGameOut):boolean{
    const raw=JSON.stringify(x);return here(l,p)&&readNineGameOut(raw)!==null&&p.sendText(raw);
  }
  function lose(l:Link,p:OwnedDirectPlayPeer){
    l.offers=noOffers;transport.closePeer(p);
  }
  function hold(l:Link,p:OwnedDirectPlayPeer){
    held=true;selected.hold();lose(l,p);
  }
  function view(l:Link,p:OwnedDirectPlayPeer,allow:boolean):NineWireView|null{
    l.offers=noOffers;
    const actor=l.actor;
    if(!actor||!here(l,p)||!actor.current())return null;
    const v=actor.view();if(!v)return null;
    const offers: NineWireOffer[]=[];
    const binds=new Map<string,Offered>();
    for(const work of allow&&unresolved===null?actor.offers():[]){
      if(binds.size>=120)return null;
      const {caption,detail}=label(work),key=randomUUID();
      if(binds.has(key))return null;
      offers.push(Object.freeze({key,caption,detail,kind:work.lane==='world'?'travel':'work'}));
      binds.set(key,work);
    }
    const x0=Math.max(0,Math.floor(v.foot.x)-3),y0=Math.max(0,Math.floor(v.foot.y)-3);
    const width=7,height=7;
    const terrain=actor.readGroundRect(x0,y0,width,height);
    const cells=typeof terrain==='string'&&terrain.length===49&&/^[.X~#?]+$/.test(terrain)?
      terrain:'?'.repeat(width*height);
    const clock=(v.region==='wind'||v.region==='cloud')&&v.frame===v.tick?windShiftActualClock(v.frame):null;
    const caption=clock?'本站原生时间 '+String(Math.floor(clock.minute/60)).padStart(2,'0')+':'+
      String(clock.minute%60).padStart(2,'0')+'；时窗内也须本人实际对接当值席。':null;
    const live=(v.lines??[]).filter(line=>typeof line==='string'&&line.length>0&&line.length<=200&&
      !/[\x00-\x1f\x7f]/u.test(line)).slice(0,18);
    const lines=[
      '当前段：'+stageText(v.checkpoint),
      ...live,
      ...regionGuide(v.region),
      ...(caption?[caption]:[]),
    ];
    if(!here(l,p)||!actor.current())return null;
    l.offers=binds;
    return Object.freeze({room:v.region,visit:v.visit,frame:v.frame,x:v.foot.x,y:v.foot.y,
      ground:Object.freeze({x0,y0,width,height,cells}),travelFramesLeft:v.travelFramesLeft,lines:Object.freeze(lines),offers:Object.freeze(offers)});
  }
  function compact(r:NineReceipt):NineWireReceipt{
    const place=NINE_ROOM_CAPTIONS[r.at.region],target=r.target?NINE_ROOM_CAPTIONS[r.target.region]:null;
    const described=label({lane:r.lane,op:r.op,args:r.args}).caption;
    const line=r.data.witness.line;
    const evidence=typeof line==='string'&&line.length&& !/[\x00-\x1f\x7f]/u.test(line)?'。'+line.slice(0,112):'';
    return Object.freeze({turn:Object.freeze({ref:r.ref}),visit:r.target?.visit??r.at.visit,room:r.target?.region??r.at.region,
      summary:target?place+' → '+target+'，实际到达访次 '+r.target?.visit:place+'，本人访次 '+r.at.visit+'：'+described+evidence,
      crossed:r.target!==null});
  }
  if(!transport.bindConsumer({
    acceptedBefore101(op){
      if(!entryReady()||link!==null||op.session!==g.session||op.verifiedOrigin!==origin.origin||
         op.request.socket!==op.connection||transport.acceptedOpening(op.request)!==op)return 'rejected-before-attach';
      link={physical:op.connection,peer:null,proof:null,actor:null,seq:0,offers:noOffers};return 'accepted';
    },
    onNativePeer(peer){
      const l=link;
      if(!l||l.peer!==null||l.physical!==peer.physical||peer.session!==g.session)return false;
      l.peer=peer;return here(l,peer);
    },
    onNativeText(peer,raw){
      const l=link;
      if(!l||!here(l,peer)){transport.closePeer(peer);return;}
      try{
        const m=readNineGameIn(raw);
        if(!m){lose(l,peer);return;}
        if(m.kind==='hello'){
          if(l.proof||l.actor){lose(l,peer);return;}
          const proof=g.admit(peer);
          if(!proof){lose(l,peer);return;}
          l.proof=proof;
          const actor=selected.admit(proof);
          if(!actor||!actor.current()){hold(l,peer);return;}
          l.actor=actor;
          const pane=view(l,peer,true);
          if(!pane||!send(l,peer,{type:NINE_GAME_OUTPUT,kind:'ready',scope:s.scope.slice(-64),view:pane,pending:unresolved}))
            lose(l,peer);
          return;
        }
        const a=l.actor;
        if(!a||!a.current()||m.seq!==l.seq+1){lose(l,peer);return;}
        l.seq=m.seq;
        if(m.kind==='view'){
          const pane=view(l,peer,true);
          if(!pane||!send(l,peer,{type:NINE_GAME_OUTPUT,kind:'view',seq:m.seq,view:pane}))lose(l,peer);
          return;
        }
        if(m.kind==='move'){
          l.offers=noOffers;
          if(unresolved!==null){lose(l,peer);return;}
          const [dx,dy]=directions[m.direction],advanced=a.move(dx,dy);
          if(!a.current()){hold(l,peer);return;}
          const pane=view(l,peer,true);
          if(!pane||!send(l,peer,{type:NINE_GAME_OUTPUT,kind:'move',seq:m.seq,
            result:advanced?(m.direction==='wait'?'waited':'moved'):'blocked',view:pane}))lose(l,peer);
          return;
        }
        const work=m.kind==='act'&&unresolved===null?l.offers.get(m.offer):undefined;
        l.offers=noOffers;
        if(work)unresolved=Object.freeze({...m.turn});
        const w=work?.lane==='world'?work.op:null;
        const r=m.kind==='lookup'?a.lookup(m.turn.ref):
          !work?{status:'not-run'} as const:
          w!==null?nineLegId(w)?a.cross(w,m.turn.ref):{status:'not-run'} as const:
          work.lane!=='world'?a.act(work.lane,{ref:m.turn.ref,op:work.op,args:work.args}):{status:'not-run'} as const;
        // A durable change without this work's exact owner receipt is not
        // an acknowledgment or a positive no-op. Keep the selected file held.
        if(r.status==='native-committed'){hold(l,peer);return;}
        const receipt=r.status==='committed'||r.status==='historical'?compact(r.receipt):null;
        if(receipt!==null&&!sameNineWireTurn(receipt.turn,m.turn)){hold(l,peer);return;}
        const crossed=!!work&&r.status==='committed'&&receipt?.crossed===true;
        if(sameText(unresolved,m.turn)&&(receipt!==null||(work!==undefined&&r.status==='not-run')))unresolved=null;
        if(!a.current()&&!crossed){hold(l,peer);return;}
        // A positively committed crossing retires the old attempt. Pass
        // only its own result on the still-authenticated physical link.
        const pane=crossed?null:view(l,peer,r.status!=='unknown');
        if((!pane&&!crossed)||!send(l,peer,{type:NINE_GAME_OUTPUT,kind:'result',seq:m.seq,turn:m.turn,
          result:r.status,receipt,view:pane})){lose(l,peer);return;}
        if(crossed)transport.closePeer(peer);
      }catch{hold(l,peer);}
    },
    observeNativeClosed(physical,peer){
      const l=link;
      if(!l||l.physical!==physical||l.peer!==peer||!physical.destroyed)return false;
      if(peer&&l.proof&&!g.observeClose(physical,peer))return false;
      if(l.actor&&!l.actor.detach())return false;
      l.offers=noOffers;link=null;return true;
    },
  }))throw Error('One genuine nine-region H consumer required');

  function handlePage(req:IncomingMessage,res:ServerResponse):boolean{
    if(req.url!==pagePath&&req.url!==modulePath)return false;
    const c=req.socket;
    const reply=(status:number,type:string,body:string|Buffer)=>{
      if(res.req===req&&!res.headersSent&&!res.destroyed&&!res.writableEnded){
        res.writeHead(status,{...headers,'content-type':type});res.end(body);
      }
      return true;
    };
    const deny=()=>reply(403,'text/plain; charset=utf-8','九区本人私档当前未就绪。');
    if(!entryReady()||!(c instanceof TLSSocket)||!isOriginalDirectTlsHttp1Socket(c)||req.method!=='GET'||
       req.httpVersionMajor!==1||req.httpVersionMinor!==1||one(req,'host')?.toLowerCase()!==origin.host.toLowerCase()||
       req.headersDistinct['upgrade']!==undefined||req.headersDistinct['content-length']!==undefined||
       req.headersDistinct['transfer-encoding']!==undefined||
       (req.headersDistinct.origin!==undefined&&one(req,'origin')!==origin.origin))return deny();
    if(req.url===modulePath)return one(req,'sec-fetch-site')==='same-origin'&&one(req,'sec-fetch-mode')==='cors'&&
      one(req,'sec-fetch-dest')==='script'?reply(200,'text/javascript; charset=utf-8',source):deny();
    return controller.localPageSession(req,c,pagePath)===g.session&&entryReady()&&
      (one(req,'sec-fetch-site')==='same-origin'||one(req,'sec-fetch-site')==='none')&&
      one(req,'sec-fetch-mode')==='navigate'&&one(req,'sec-fetch-dest')==='document'?
      reply(200,'text/html; charset=utf-8',html):deny();
  }
  function handleUpgrade(req:IncomingMessage,c:Duplex,head:Buffer):boolean{
    if(req.url!==socketPath)return false;
    if(!entryReady()||!(c instanceof TLSSocket)||req.socket!==c||controller.localWebSocketSession(req,c)!==g.session||
      !entryReady()){c.destroy();return true;}
    return transport.onUpgrade(req,c,head);
  }
  function stop(){
    stopped=true;if(link)link.offers=noOffers;g.stop();
  }
  function finish(proof:OwnedDirectPlayDrain,carrierDrained:()=>boolean):ReturnType<File['closeTerminal']>|null{
    if(!stopped||held||unresolved!==null||link!==null||!carrierDrained())return null;
    if(terminal!==null)return terminal;
    const token=g.terminal(proof,carrierDrained);
    if(!token)return null;
    const actual=selected.closeTerminal(token);
    if(!actual||!carrierDrained()){held=true;return null;}
    terminal=actual;return actual;
  }
  return Object.freeze({entryReady,handlePage,handleUpgrade,stop,provePhysicalDrain:g.proveDrained,finish});
}

const stages:Readonly<Record<string,string>>=Object.freeze({
  'dawn-start':'晨曦开幕','creek-first':'溪湾初至','orchard-first':'河原初至','wind-first':'绯樱初至',
  'kiln-first':'夜窑初至','archive-first':'回页前庭','sugar-first':'糖汐北岸','salt-first':'潮盐入岸',
  'cloud-first':'云缆迎风站','ferry-out':'原船去程','ferry-back':'原船返程',
});
function stageText(s:string){return stages[s]??'当前原生访次';}
function regionGuide(s:NineWireView['room']):readonly string[]{
  switch(s){
    case 'dawn':return ['先亲办本站实际可办的开篇动作。西门只在实际本人条件满足时给通行选项。'];
    case 'creek':return ['本人实作与去向分开；合格后可择河原、绯樱或夜窑，来回走原接缝。'];
    case 'orchard':return ['核对当前原批与 K 现场；返程查同批原收据不等于再做一次。'];
    case 'ferry':return ['经过真船舱才到对岸；等候推进原生帧，不按页面停留时间自动到达。'];
    case 'sugar':return ['原批到北岸后以现场工单和实收为准，先查水尺和保鲜线。'];
    case 'wind':return ['上下班各有当值时窗，以现场真签为准；原信只交当前合资格本人。'];
    case 'wind-bridge':return ['在实际桥面走到对侧才会给下桥动作；也可沿同桥回原岸。'];
    case 'cloud':return ['迎风站和背风站分别办理。可循南避风道往返，不能拿旧空检具当工作信。'];
    case 'kiln':return ['依本人所在地方工作、原归架与原交班对照。去潮盐和回页须各自真正到门脚。'];
    case 'salt-bridge':return ['走到对侧实际落脚处，再从 K8 或 T1 原边下桥。'];
    case 'salt':return ['两塔与回哨原联独立核对；现时设备作用不证明两地同日旧史。'];
    case 'archive':return ['可先查前庭和本人原案。地方原证不等于九区终章结案，缺证时可返。'];
  }
}
