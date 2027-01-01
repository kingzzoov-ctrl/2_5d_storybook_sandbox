/** Explicit private game H after operator C; original file carrier only. */
import {Buffer} from 'node:buffer';
import {createHash,randomUUID} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {Duplex} from 'node:stream';
import {TLSSocket} from 'node:tls';
import {isOriginalDirectTlsHttp1Socket} from '../auth/r2_lowlands_direct_tls_observation.ts';
import {DCOS_GAME_OUT,readDcosGameIn,readDcosGameOut,matchesDcosOffer,isDcosCrossOp,sameDcosGameCommand,
  type DcosOffer,type DcosGameOut,type DcosGameCommand,type DcosGameView} from '../../../shared/types/r2_original_dawn_creek_orchard_sugar_private_play.ts';
import {ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FORMAT} from '../auth/r2_original_dawn_creek_orchard_sugar_owner.ts';
import type {LocalAuthSession} from '../auth/original_local_accounts.ts';
import type {LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import type {OwnedDirectPlayDrain,OwnedDirectPlayPeer,chooseOwnedDirectPlayTransport} from './original_owned_direct_ws.ts';
import type {prepareDawnCreekOrchardSugarActor} from './r2_dawn_creek_orchard_sugar_actor.ts';

export type OriginalDawnCreekOrchardSugarPhoneChoice=Readonly<{
  format:typeof ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FORMAT;pagePath:string;browserModule:Uint8Array;browserModuleSha256:string;
}>;
export const isDawnCreekOrchardSugarPage=(p:unknown):p is string=>typeof p==='string'&&
  /^\/r2\/dawn-creek-orchard-sugar\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(p)?.[0]===p;
type Transport=ReturnType<typeof chooseOwnedDirectPlayTransport>;
type Actor=NonNullable<ReturnType<typeof prepareDawnCreekOrchardSugarActor>>;
type Link={
  readonly physical:TLSSocket;peer:OwnedDirectPlayPeer|null;epoch:string|null;
  seq:number;offers:ReadonlyMap<string,DcosOffer>;held:boolean;lastInput:number;
};
const noOffers:ReadonlyMap<string,DcosOffer>=new Map();
const one=(req:IncomingMessage,name:string)=>{
  const a=req.headersDistinct[name];return a?.length===1&&typeof a[0]==='string'?a[0]:null;
};
export function chooseOriginalDawnCreekOrchardSugarPhoneService(phone:OriginalDawnCreekOrchardSugarPhoneChoice,
    identity:Readonly<{origin:string;scope:string;actor:string;session:LocalAuthSession;issuer:string;audience:string}>,
    controller:LocalAccountHttpController,transport:Transport,actor:Actor,authentic:()=>boolean){
  if(phone.format!==ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FORMAT||!isDawnCreekOrchardSugarPage(phone.pagePath)||
     !(phone.browserModule instanceof Uint8Array)||phone.browserModule.byteLength<1||
     phone.browserModule.byteLength>4194304||!/^[a-f0-9]{64}$/.test(phone.browserModuleSha256))
    throw Error('Exact supply-journey phone source selection required');
  const bytes=Buffer.from(phone.browserModule);
  if(createHash('sha256').update(bytes).digest('hex')!==phone.browserModuleSha256)throw Error('Supply-journey phone output mismatch');
  const {pagePath}=phone,socketPath=pagePath+'/socket',modulePath=pagePath+'/module',origin=new URL(identity.origin);
  const headers=Object.freeze({'cache-control':'private, no-store','referrer-policy':'no-referrer',
    'cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff',
    'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self' wss://"+origin.host+
      "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"});
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>河原糖汐供应主线 · 本人私档</title>'+
    '<script type="module" src="'+modulePath+'"></script></head><body>'+
    '<main id="dawn-creek-orchard-sugar-phone" data-socket="'+socketPath+'"><noscript>本页需要 JavaScript。</noscript></main></body></html>';

  let link:Link|null=null,stopped=false,unknown=false,terminal:OwnedDirectPlayDrain|null=null;
  let unresolved:DcosGameCommand|null=null,actorDrain:NonNullable<ReturnType<Actor['drain']>>|null=null;
  const entryReady=()=>!stopped&&!unknown&&authentic()&&actor.ready()&&authentic();
  function send(l:Link,p:OwnedDirectPlayPeer,v:DcosGameOut){
    const raw=JSON.stringify(v);
    return link===l&&l.peer===p&&actor.canSend(p)&&readDcosGameOut(raw)!==null&&p.sendText(raw);
  }
  function stop(){
    if(stopped)return;
    stopped=true;if(link)link.offers=noOffers;
    actor.stop();
  }
  function lose(l:Link,p:OwnedDirectPlayPeer){
    l.held=true;l.offers=noOffers;transport.closePeer(p);
  }
  function view(l:Link,p:OwnedDirectPlayPeer,allow:boolean):DcosGameView|null{
    l.offers=noOffers;
    const m=actor.model(p,allow&&!l.held&&unresolved===null);
    if(!m||!actor.here(p))return null;
    const {operations,...visible}=m;
    const offers=operations.map(work=>Object.freeze({...work,key:randomUUID()}));
    l.offers=new Map(offers.map(o=>[o.key,o]));
    return Object.freeze({...visible,offers:Object.freeze(offers)});
  }
  if(!transport.bindConsumer({
    acceptedBefore101(opening){
      if(!entryReady()||link!==null||opening.session!==identity.session||opening.verifiedOrigin!==origin.origin||
         opening.issuer!==identity.issuer||opening.clientAudience!==identity.audience||opening.request.socket!==opening.connection||
         transport.acceptedOpening(opening.request)!==opening||!entryReady())return 'rejected-before-attach';
      link={physical:opening.connection,peer:null,epoch:null,seq:0,offers:noOffers,held:false,lastInput:0};
      return 'accepted';
    },
    onNativePeer(peer){
      const l=link;
      if(!l||l.peer!==null||l.physical!==peer.physical||peer.session!==identity.session)return false;
      l.peer=peer;return entryReady()&&transport.ownsCurrentPeer(peer);
    },
    onNativeText(peer,raw){
      const l=link;
      if(!l||l.peer!==peer||stopped||!authentic()||!transport.ownsCurrentPeer(peer)){transport.closePeer(peer);return;}
      try{
        const at=Date.now(),p=readDcosGameIn(raw);
        if(!p||at<l.lastInput||l.lastInput!==0&&at-l.lastInput<12){lose(l,peer);return;}
        l.lastInput=at;
        if(p.kind==='hello'){
          if(l.epoch!==null||!entryReady()){lose(l,peer);return;}
          const epoch=actor.attach(peer);
          if(!epoch){lose(l,peer);return;}
          l.epoch=epoch;
          const model=view(l,peer,true);
          if(!model||!send(l,peer,{type:DCOS_GAME_OUT,kind:'ready',scope:identity.scope,actor:identity.actor,
            attemptEpoch:epoch,view:model}))lose(l,peer);
          return;
        }
        if(l.epoch===null||!actor.here(peer)||p.seq!==l.seq+1){lose(l,peer);return;}
        l.seq=p.seq;
        if(p.kind==='view'){
          const pane=view(l,peer,!l.held);
          if(!pane||!send(l,peer,{type:DCOS_GAME_OUT,kind:'view',seq:p.seq,view:pane}))lose(l,peer);
          return;
        }
        if(p.kind==='move'){
          l.offers=noOffers;
          if(l.held||unresolved!==null){lose(l,peer);return;}
          const result=actor.move(peer,p.direction);
          if(result==='unknown'){lose(l,peer);return;}
          const pane=view(l,peer,true);
          if(!pane||!send(l,peer,{type:DCOS_GAME_OUT,kind:'move',seq:p.seq,result,view:pane}))lose(l,peer);
          return;
        }
        const prior=p.kind==='act'?l.offers.get(p.offer):undefined;
        l.offers=noOffers;
        // One server offer, one current physical H. A caller cannot assert
        // successful game work, select source coordinates or replay a turn.
        const canAct=p.kind==='act'&&unresolved===null&&!l.held&&prior!==undefined&&matchesDcosOffer(prior,p.command)&&p.command.attemptEpoch===l.epoch&&
          actor.model(peer,true)?.operations.some(o=>matchesDcosOffer(o,p.command))===true;
        if(canAct)unresolved=Object.freeze({...p.command});
        const r=p.kind==='lookup'?actor.lookup(peer,p.command):canAct?actor.act(peer,p.command):{status:'not-run'} as const;
        const status=r.status,matching=unresolved!==null&&sameDcosGameCommand(unresolved,p.command);
        const receipt=status==='committed'||status==='historical'?r.receipt:null;
        const crossed=canAct&&status==='committed'&&isDcosCrossOp(p.command.op)&&actor.retired(peer);
        if(matching&&(receipt!==null||canAct&&status==='not-run')){
          unresolved=null;l.held=false;
        }
        if(canAct&&status==='unknown')l.held=true;
        const pane=crossed?null:view(l,peer,status!=='unknown');
        if(!send(l,peer,{type:DCOS_GAME_OUT,kind:'result',seq:p.seq,command:p.command,result:status,receipt,view:pane})){
          // A committed crossing may outlive a lost reply. The new physical
          // connection can only query that exact old number, never replay it.
          lose(l,peer);return;
        }
        if(crossed)transport.closePeer(peer);
        else if(!pane&&!l.held)lose(l,peer);
      }catch{lose(l,peer);}
    },
    observeNativeClosed(c,peer){
      const l=link;
      if(!l||l.physical!==c||!c.destroyed||l.peer!==peer)return false;
      if(peer&&l.epoch!==null&&!actor.detach(peer))return false;
      l.offers=noOffers;link=null;return true;
    },
  }))throw Error('Actual supply-journey game carrier already used');

  function handlePage(req:IncomingMessage,res:ServerResponse){
    const c=req.socket,p=req.url;
    if(p!==pagePath&&p!==modulePath)return false;
    const reply=(status:number,type:string,body:string|Buffer)=>{
      if(res.req===req&&!res.headersSent&&!res.destroyed&&!res.writableEnded){
        res.writeHead(status,{...headers,'content-type':type});res.end(body);
      }
      return true;
    };
    const deny=()=>reply(403,'text/plain; charset=utf-8','河原糖汐本人私档尚未就绪。');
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
    finish(proof:OwnedDirectPlayDrain,carrier:()=>boolean,capture:(t:NonNullable<ReturnType<Actor['drain']>>)=>boolean):'pending'|'confirmed'|'unknown'{
      if(unknown)return 'unknown';
      if(!ownsCurrentPhysicalDrain(proof)||!carrier())return 'pending';
      if(terminal!==null)return terminal===proof?'confirmed':'unknown';
      if(unresolved!==null){unknown=true;return 'unknown';}
      const token=actor.drain(proof,carrier);
      if(!token||!capture(token)||!carrier()||!ownsCurrentPhysicalDrain(proof)){unknown=true;return 'unknown';}
      actorDrain=token;terminal=proof;return 'confirmed';
    },
    confirmedTerminalAfterPhysicalDrain:(proof:OwnedDirectPlayDrain)=>terminal===proof&&ownsCurrentPhysicalDrain(proof)?actorDrain:null,
  });
}
