/** Separate game H: exact source, actual TLS + account pin, native actions only.
 * This neither mounts an ordinary route nor starts the carrier. */
import {Buffer} from 'node:buffer';
import {createHash,randomUUID} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {Duplex} from 'node:stream';
import {TLSSocket} from 'node:tls';
import {isOriginalDirectTlsHttp1Socket} from '../auth/r2_lowlands_direct_tls_observation.ts';
import {
  ARCHIVE_RELAY_OUT,readArchiveRelayInput,readArchiveRelayOutput,
  equalArchiveRelayRequest,type ArchiveRelayOp,type ArchiveRelayOffer,type ArchiveRelayOutput,type ArchiveRelayView,type ArchiveRelayRequest,
} from '../../../shared/types/r2_original_archive_case_relay_private_play.ts';
import {ORIGINAL_ARCHIVE_CASE_RELAY_FORMAT} from '../auth/r2_original_archive_case_relay_owner.ts';
import type {LocalAuthSession} from '../auth/original_local_accounts.ts';
import type {LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import type {OwnedDirectPlayDrain,OwnedDirectPlayPeer,chooseOwnedDirectPlayTransport} from './original_owned_direct_ws.ts';
import type {prepareArchiveCaseRelayActor} from './r2_archive_case_relay_actor.ts';

export type OriginalArchiveCaseRelayPhoneChoice=Readonly<{
  format:typeof ORIGINAL_ARCHIVE_CASE_RELAY_FORMAT;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
}>;
export const isArchiveCaseRelayPage=(p:unknown):p is string=>typeof p==='string'&&
  /^\/r2\/archive-case-relay\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(p)?.[0]===p;
type Transport=ReturnType<typeof chooseOwnedDirectPlayTransport>;
type Actor=ReturnType<typeof prepareArchiveCaseRelayActor>;
type Model=Readonly<Omit<ArchiveRelayView,'offers'>&{operations:readonly ArchiveRelayOp[]}>;
type Link={
  readonly physical:TLSSocket;peer:OwnedDirectPlayPeer|null;epoch:string|null;
  seq:number;offers:ReadonlyMap<string,ArchiveRelayOffer>;held:boolean;lastInput:number;
};
const noOffers:ReadonlyMap<string,ArchiveRelayOffer>=new Map();
const one=(req:IncomingMessage,name:string)=>{
  const a=req.headersDistinct[name];return a?.length===1&&typeof a[0]==='string'?a[0]:null;
};
export function chooseOriginalArchiveCaseRelayPhoneService(phone:OriginalArchiveCaseRelayPhoneChoice,
    identity:Readonly<{origin:string;scope:string;actor:string;map:string;session:LocalAuthSession;issuer:string;audience:string}>,
    controller:LocalAccountHttpController,transport:Transport,actor:Actor,
    model:(peer:OwnedDirectPlayPeer)=>Model|null,authentic:()=>boolean){
  if(phone.format!==ORIGINAL_ARCHIVE_CASE_RELAY_FORMAT||!isArchiveCaseRelayPage(phone.pagePath)||
     !(phone.browserModule instanceof Uint8Array)||phone.browserModule.byteLength<1||
     phone.browserModule.byteLength>4194304||!/^[a-f0-9]{64}$/.test(phone.browserModuleSha256))
    throw Error('Exact Archive phone source selection required');
  const bytes=Buffer.from(phone.browserModule);
  if(createHash('sha256').update(bytes).digest('hex')!==phone.browserModuleSha256)throw Error('Archive phone output mismatch');
  const {pagePath}=phone,socketPath=pagePath+'/socket',modulePath=pagePath+'/module',origin=new URL(identity.origin);
  const headers=Object.freeze({'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self' wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"});
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>回页发条城 · 本人案卷</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="archive-case-relay-phone" data-socket="'+socketPath+'"><noscript>本页需要 JavaScript。</noscript></main></body></html>';
  let link:Link|null=null,stopped=false,unknown=false,terminal:OwnedDirectPlayDrain|null=null;
  let unresolved:ArchiveRelayRequest|null=null;
  const entryReady=()=>!stopped&&!unknown&&authentic()&&actor.ready()&&authentic();
  function send(l:Link,p:OwnedDirectPlayPeer,v:ArchiveRelayOutput){
    const raw=JSON.stringify(v);
    return link===l&&l.peer===p&&actor.here(p)&&readArchiveRelayOutput(raw)!==null&&p.sendText(raw);
  }
  function stop(){
    if(stopped)return;
    stopped=true;if(link)link.offers=noOffers;
    actor.stop();
  }
  function lose(l:Link,p:OwnedDirectPlayPeer){
    l.held=true;l.offers=noOffers;transport.closePeer(p);
  }
  function view(l:Link,p:OwnedDirectPlayPeer,allow:boolean){
    l.offers=noOffers;
    if(!actor.here(p))return null;
    const m=model(p);
    if(!m||!actor.here(p))return null;
    const {operations,...visible}=m;
    const offers=allow&&!l.held&&unresolved===null?operations.map(op=>Object.freeze({op,key:randomUUID()})):[];
    l.offers=new Map(offers.map(o=>[o.key,o]));
    return Object.freeze({...visible,offers:Object.freeze(offers)});
  }
  if(!transport.bindConsumer({
    acceptedBefore101(opening){
      if(!entryReady()||link!==null||opening.session!==identity.session||opening.verifiedOrigin!==origin.origin||
         opening.issuer!==identity.issuer||opening.clientAudience!==identity.audience||
         opening.request.socket!==opening.connection||transport.acceptedOpening(opening.request)!==opening||
         !entryReady())return 'rejected-before-attach';
      link={physical:opening.connection,peer:null,epoch:null,seq:0,offers:noOffers,held:false,lastInput:0};
      return 'accepted';
    },
    onNativePeer(peer){
      const l=link;
      if(!l||l.peer!==null||l.physical!==peer.physical||peer.session!==identity.session)return false;
      l.peer=peer;
      return entryReady()&&transport.ownsCurrentPeer(peer);
    },
    onNativeText(peer,raw){
      const l=link;
      if(!l||l.peer!==peer||!entryReady()||!transport.ownsCurrentPeer(peer)){transport.closePeer(peer);return;}
      try{
        const at=Date.now(),m=readArchiveRelayInput(raw);
        if(!m||at<l.lastInput){lose(l,peer);return;}
        // Carrier still enforces exact frame/text bounds; do not create a new
        // native turn from a burst, stalled old socket or double-click.
        if(l.lastInput!==0&&at-l.lastInput<15){lose(l,peer);return;}
        l.lastInput=at;
        if(m.kind==='hello'){
          if(l.epoch!==null){lose(l,peer);return;}
          const epoch=actor.attach(peer);
          if(!epoch){lose(l,peer);return;}
          l.epoch=epoch;
          const pane=view(l,peer,true);
          if(!pane||!send(l,peer,{type:ARCHIVE_RELAY_OUT,kind:'ready',scope:identity.scope,actor:identity.actor,
            attemptEpoch:epoch,map:identity.map,view:pane}))lose(l,peer);
          return;
        }
        if(l.epoch===null||!actor.here(peer)||m.seq!==l.seq+1){lose(l,peer);return;}
        l.seq=m.seq;
        if(m.kind==='view'){
          const pane=view(l,peer,true);
          if(!pane||!send(l,peer,{type:ARCHIVE_RELAY_OUT,kind:'view',seq:m.seq,view:pane}))lose(l,peer);
          return;
        }
        if(m.kind==='move'){
          l.offers=noOffers;
          const result=l.held||unresolved?'unknown':actor.move(peer,m.direction);
          if(result==='unknown'){lose(l,peer);return;}
          const pane=view(l,peer,true);
          if(!pane||!send(l,peer,{type:ARCHIVE_RELAY_OUT,kind:'move',seq:m.seq,result,view:pane}))lose(l,peer);
          return;
        }
        const previousOffer=m.kind==='act'?l.offers.get(m.offer):undefined;
        l.offers=noOffers;
        // A previously issued offer is consumed before any work, and must
        // still resolve against the real footing and current graph ledger.
        const canAct=m.kind==='act'&&unresolved===null&&previousOffer?.op===m.command.op&&
          m.command.attemptEpoch===l.epoch&&!l.held&&model(peer)?.operations.includes(m.command.op)===true;
        if(canAct)unresolved=Object.freeze({...m.command});
        const a=m.kind==='lookup'?actor.lookup(peer,m.command):canAct?actor.act(peer,m.command):{kind:'denied'} as const;
        const result=a?.kind??'uncertain';
        const matching=unresolved!==null&&equalArchiveRelayRequest(unresolved,m.command);
        if(result==='uncertain'&&canAct)l.held=true;
        if(matching&&(result==='committed'||result==='recorded'||canAct&&result==='denied')){
          unresolved=null;l.held=false;
        }
        const receipt=a?.kind==='committed'||a?.kind==='recorded'?a.receipt:null;
        const pane=view(l,peer,result!=='uncertain');
        if(!send(l,peer,{type:ARCHIVE_RELAY_OUT,kind:'result',seq:m.seq,command:m.command,
          result,receipt,view:pane})||pane===null)lose(l,peer);
      }catch{lose(l,peer);}
    },
    observeNativeClosed(c,peer){
      const l=link;
      if(!l||l.physical!==c||!c.destroyed||l.peer!==peer)return false;
      if(peer&&l.epoch!==null&&!actor.detach(peer))return false;
      l.offers=noOffers;link=null;return true;
    },
  }))throw Error('Exact Archive game carrier is already consumed');

  function handlePage(req:IncomingMessage,res:ServerResponse){
    const c=req.socket,p=req.url;
    if(p!==pagePath&&p!==modulePath)return false;
    const reply=(status:number,type:string,body:string|Buffer)=>{
      if(res.req===req&&!res.headersSent&&!res.destroyed&&!res.writableEnded){
        res.writeHead(status,{...headers,'content-type':type});res.end(body);
      }
      return true;
    };
    const deny=()=>reply(403,'text/plain; charset=utf-8','回页本人私档尚未就绪。');
    if(!entryReady()||!(c instanceof TLSSocket)||!isOriginalDirectTlsHttp1Socket(c)||c.destroyed||
       req.method!=='GET'||req.httpVersionMajor!==1||req.httpVersionMinor!==1||
       one(req,'host')?.toLowerCase()!==origin.host.toLowerCase()||req.headersDistinct['upgrade']!==undefined||
       req.headersDistinct['content-length']!==undefined||req.headersDistinct['transfer-encoding']!==undefined||
       req.headersDistinct.origin!==undefined&&one(req,'origin')!==origin.origin||!entryReady())return deny();
    if(p===modulePath)return one(req,'sec-fetch-site')==='same-origin'&&one(req,'sec-fetch-mode')==='cors'&&
      one(req,'sec-fetch-dest')==='script'?reply(200,'text/javascript; charset=utf-8',bytes):deny();
    return controller.localPageSession(req,c,p)===identity.session&&entryReady()&&
      (one(req,'sec-fetch-site')==='same-origin'||one(req,'sec-fetch-site')==='none')&&
      one(req,'sec-fetch-mode')==='navigate'&&one(req,'sec-fetch-dest')==='document'?
      reply(200,'text/html; charset=utf-8',html):deny();
  }
  function handleUpgrade(req:IncomingMessage,c:Duplex,head:Buffer){
    if(req.url!==socketPath)return false;
    if(!entryReady()||!(c instanceof TLSSocket)||req.socket!==c||controller.localWebSocketSession(req,c)!==identity.session||
      !entryReady()){c.destroy();return true;}
    return transport.onUpgrade(req,c,head);
  }
  const ownsCurrentPhysicalDrain=(proof:OwnedDirectPlayDrain)=>stopped&&link===null&&transport.ownsCurrentDrain(proof);
  return Object.freeze({entryReady,handlePage,handleUpgrade,stop,ownsCurrentPhysicalDrain,
    provePhysicalDrain(){
      if(!stopped||link!==null)return null;
      const proof=transport.proveEmptyAfterPhysicalDrain();
      return proof&&ownsCurrentPhysicalDrain(proof)?proof:null;
    },
    finish(proof:OwnedDirectPlayDrain,carrier:()=>boolean):'pending'|'confirmed'|'unknown'{
      if(unknown)return 'unknown';
      if(!ownsCurrentPhysicalDrain(proof)||!carrier())return 'pending';
      if(terminal!==null)return terminal===proof?'confirmed':'unknown';
      if(unresolved!==null||!actor.capture(proof,carrier)){unknown=true;return 'unknown';}
      terminal=proof;return 'confirmed';
    },
    confirmedTerminalAfterPhysicalDrain:(proof:OwnedDirectPlayDrain)=>terminal===proof&&ownsCurrentPhysicalDrain(proof),
  });
}
