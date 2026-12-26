/** Selected direct TLS adapter over the maintained ws parser. It owns no
 * listener, port, room or new credential. The actual HTTPS composition must
 * explicitly pass its native req/socket/head and one bound game consumer. */
import { createRequire } from 'node:module';
import { IncomingMessage } from 'node:http';
import { TLSSocket } from 'node:tls';
import type { Duplex } from 'node:stream';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';

const expectedWs='8.23.4',maxPeers=128,maxText=8192,framesSecond=32;
const nativePeerBrand=Symbol('actually accepted direct TLS WebSocket');
const nativeDrainBrand=Symbol('actually stopped selected direct TLS transport');
export type OwnedDirectPlayPeer=Readonly<{
  [nativePeerBrand]:true;physical:TLSSocket;session:LocalAuthSession;
  sendText(text:string):boolean;sendBinary(bytes:Uint8Array):boolean;
}>;
export type OwnedDirectPlayDrain=Readonly<{[nativeDrainBrand]:true}>;
type Opening=Readonly<{
  request:IncomingMessage;connection:TLSSocket;session:LocalAuthSession;
  verifiedOrigin:string;issuer:string;clientAudience:string;
  opening:'rfc6455-13-validated-pre-101';websocketKey:string;
}>;
type WsObject={
  readonly readyState:number;readonly bufferedAmount:number;on(event:string,fn:(...args:unknown[])=>void):WsObject;
  send(data:string|Uint8Array,options:Readonly<{binary:boolean;compress:false}>,finish:(error?:Error)=>void):void;
  close(code:number,reason?:string):void;terminate():void;
};
type WsServer={
  handleUpgrade(req:IncomingMessage,socket:TLSSocket,head:Buffer,done:(ws:WsObject,req:IncomingMessage)=>void):void;
  on(event:string,fn:(...args:unknown[])=>void):WsServer;
};
type WsModule=Readonly<{WebSocketServer:new (options:Readonly<{
  noServer:true;path:string;perMessageDeflate:false;clientTracking:false;maxPayload:number;
  verifyClient:(info:{origin:string;secure:boolean;req:IncomingMessage})=>boolean;
}>)=>WsServer;WebSocket:object}>;
type Consumer=Readonly<{
  /** The accepted record is visible only during this synchronous call.
   * Formal uses its existing #908 bridge here; normal Play uses its own
   * selected scope, never a fallback through an unverified username. */
  acceptedBefore101(opening:Opening):'accepted'|'rejected-before-attach'|'unknown';
  onNativePeer(peer:OwnedDirectPlayPeer):boolean;
  onNativeText(peer:OwnedDirectPlayPeer,text:string):void;
  onNativeBinary?(peer:OwnedDirectPlayPeer,bytes:Uint8Array):void;
  /** True means this actual C was accepted as closed by the application.
   * Unknown must preserve the old slot and prohibit same-login rebinding. */
  observeNativeClosed(c:TLSSocket,peer:OwnedDirectPlayPeer|null):boolean;
}>;
type Mounted={
  readonly request:IncomingMessage;readonly c:TLSSocket;readonly session:LocalAuthSession;
  readonly key:string;validated:boolean;appMustObserve:boolean;present:boolean;settled:boolean;
  proof:Opening|null;ws:WsObject|null;peer:OwnedDirectPlayPeer|null;rateAt:number;count:number;
};
const pathShape=(x:unknown):x is string=>typeof x==='string'&&/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){1,6}$/.exec(x)?.[0]===x&&x!=='/ws';
function single(r:IncomingMessage,name:string){
  const all=r.headersDistinct[name];return all?.length===1&&typeof all[0]==='string'?all[0]:null;
}

export function chooseOwnedDirectPlayTransport(choice:Readonly<{origin:string;path:string}>,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController){
  if(!isLocalAccountControllerOf(controller,accounts))throw Error('Original direct transport requires real native local middleware');
  const origin=new URL(choice.origin),path=choice.path;
  if(origin.protocol!=='https:'||origin.origin!==choice.origin||accounts.origin!==origin.origin||
      !pathShape(path))throw Error('Explicit dedicated same-origin direct WSS route required');
  const require=createRequire(import.meta.url),pkg=require('ws/package.json') as {version?:string};
  if(pkg.version!==expectedWs)throw Error('Selected direct transport needs its reviewed WebSocket dependency');
  const library=require('ws') as WsModule;
  if(typeof library.WebSocketServer!=='function'||typeof library.WebSocket!=='function')
    throw Error('Selected native WebSocket transport unavailable');
  const WsIdentity=library.WebSocket;
  const requests=new WeakMap<IncomingMessage,Mounted>(),physical=new Map<TLSSocket,Mounted>(),sessions=new WeakMap<LocalAuthSession,Mounted>();
  const knownPeers=new WeakMap<OwnedDirectPlayPeer,Mounted>(),receipts=new WeakSet<OwnedDirectPlayDrain>();
  let consumer:Consumer|null=null,draining=false,held=false;
  const keyOf=(req:IncomingMessage,c:TLSSocket)=>{
    if(!(req instanceof IncomingMessage)||req.socket!==c||req.method!=='GET'||req.url!==path||
        req.httpVersionMajor!==1||req.httpVersionMinor!==1||!isOriginalDirectTlsHttp1Socket(c)||
        single(req,'origin')!==origin.origin||single(req,'host')?.toLowerCase()!==origin.host.toLowerCase()||
        single(req,'sec-websocket-version')!=='13'||single(req,'upgrade')?.toLowerCase()!=='websocket'||
        !single(req,'connection')?.toLowerCase().split(',').some(x=>x.trim()==='upgrade')||
        (req.headersDistinct['sec-websocket-extensions']!==undefined&&
         req.headersDistinct['sec-websocket-extensions'].length!==1)||
        req.headersDistinct['sec-websocket-protocol']!==undefined||
        req.headersDistinct['transfer-encoding']!==undefined||req.headersDistinct['content-length']!==undefined)return null;
    const key=single(req,'sec-websocket-key');
    return key&&/^[A-Za-z0-9+/]{22}==$/.exec(key)?.[0]===key&&
      Buffer.from(key,'base64').toString('base64')===key?key:null;
  };
  const local=(m:Mounted)=>!held&&!draining&&m.present&&!m.settled&&
    physical.get(m.c)===m&&sessions.get(m.session)===m&&isOriginalDirectTlsHttp1Socket(m.c);
  const authenticated=(m:Mounted)=>{
    if(!local(m))return false;
    try{return accounts.inspectSession(m.session)?.session==='authenticated'&&local(m);}
    catch{return false;}
  };
  function acceptedOpening(req:IncomingMessage):Opening|null{
    const m=requests.get(req);
    return m&&m.proof!==null&&m.validated&&!m.ws&&local(m)&&m.key===keyOf(req,m.c)?m.proof:null;
  }
  const parser=new library.WebSocketServer({noServer:true,path,perMessageDeflate:false,clientTracking:false,maxPayload:maxText,
    // This synchronous official hook is after the parser's RFC checks and
    // before 101. Cookie authentication already happened in the upgrade handler.
    verifyClient(info){
      const m=requests.get(info.req),app=consumer;
      if(!m||!app||m.validated||m.ws!==null||info.secure!==true||info.origin!==origin.origin||
         !authenticated(m)||keyOf(m.request,m.c)!==m.key)return false;
      m.validated=true;
      m.proof=Object.freeze({request:m.request,connection:m.c,session:m.session,verifiedOrigin:origin.origin,
        issuer:accounts.issuer,clientAudience:accounts.audience,opening:'rfc6455-13-validated-pre-101',websocketKey:m.key});
      m.appMustObserve=true; // retain unknown app state until real C close
      try{
        const result=app.acceptedBefore101(m.proof);
        if(result==='rejected-before-attach')m.appMustObserve=false;
        return result==='accepted'&&authenticated(m)&&keyOf(m.request,m.c)===m.key;
      }catch{return false;}
      finally{m.proof=null;}
    },
  });
  // Don't install a second server error handler that would process frames.
  parser.on('error',()=>{held=true;});
  function settleNativeClose(m:Mounted){
    if(m.settled||!m.c.destroyed||physical.get(m.c)!==m)return;
    m.settled=true;m.present=false;m.proof=null;requests.delete(m.request);
    let confirmed=!m.appMustObserve;
    try{if(m.appMustObserve)confirmed=consumer?.observeNativeClosed(m.c,m.peer)===true;}catch{/* unknown stays held */}
    if(!confirmed){held=true;return;}
    physical.delete(m.c);
    if(sessions.get(m.session)===m)sessions.delete(m.session);
  }
  function onPeer(m:Mounted,ws:WsObject,req:IncomingMessage){
    const app=consumer;
    if(!app||!m.validated||!m.appMustObserve||m.ws!==null||m.request!==req||requests.get(req)!==m||req.socket!==m.c||
       Object.getPrototypeOf(ws)!==(WsIdentity as {prototype?:object}).prototype||ws.readyState!==1||
       !authenticated(m)||keyOf(req,m.c)!==m.key){
      ws.terminate();return;
    }
    m.ws=ws;
    function send(data:string|Uint8Array,binary:boolean){
      if(m.peer!==bridge||m.ws!==ws||ws.readyState!==1||ws.bufferedAmount>64*1024||
         (typeof data==='string'?Buffer.byteLength(data,'utf8'):data.byteLength)>256*1024||!authenticated(m))return false;
      try{
        ws.send(data,{binary,compress:false},error=>{if(error)ws.terminate();});
        return m.peer===bridge&&m.ws===ws&&ws.readyState===1&&local(m);
      }catch{ws.terminate();return false;}
    }
    const bridge:OwnedDirectPlayPeer=Object.freeze({[nativePeerBrand]:true as const,physical:m.c,session:m.session,
      sendText:(text:string)=>typeof text==='string'&&send(text,false),
      sendBinary:(bytes:Uint8Array)=>bytes instanceof Uint8Array&&send(bytes,true),
    });
    m.peer=bridge;knownPeers.set(bridge,m);
    ws.on('error',()=>{ws.terminate();});
    ws.on('message',(data,isBinary)=>{
      if(m.peer!==bridge||m.ws!==ws||ws.readyState!==1||!authenticated(m)||
         (isBinary!==false&&isBinary!==true)||!Buffer.isBuffer(data)||data.byteLength>maxText){ws.close(1008);return;}
      const now=Date.now();
      if(!Number.isSafeInteger(now)||now<m.rateAt){ws.close(1008);return;}
      if(now-m.rateAt>=1000){m.rateAt=now;m.count=0;}
      if(++m.count>framesSecond){ws.close(1008);return;}
      try{
        if(isBinary){
          if(!app.onNativeBinary){ws.close(1008);return;}
          if(authenticated(m)&&m.peer===bridge)app.onNativeBinary(bridge,data);
        }else{
          const text=new TextDecoder('utf-8',{fatal:true}).decode(data);
          if(authenticated(m)&&m.peer===bridge)app.onNativeText(bridge,text);
        }
      }catch{ws.close(1008);}
    });
    try{if(!app.onNativePeer(bridge)||!authenticated(m))ws.close(1008);}
    catch{ws.close(1008);}
  }
  function onUpgrade(req:IncomingMessage,socket:Duplex,head:Buffer):boolean{
    if(req.url!==path)return false;
    if(!(socket instanceof TLSSocket)||!consumer||draining||held||
        physical.size>=maxPeers||physical.has(socket)||!Buffer.isBuffer(head)||head.byteLength>4096){
      socket.destroy();return true;
    }
    const c=socket,key=keyOf(req,c);
    if(!key){c.destroy();return true;}
    try{
      const s=controller.localWebSocketSession(req,c);
      if(!s||sessions.has(s)||keyOf(req,c)!==key||accounts.inspectSession(s)?.session!=='authenticated'){
        c.destroy();return true;
      }
      const m:Mounted={request:req,c,session:s,key,validated:false,appMustObserve:false,present:true,settled:false,proof:null,ws:null,peer:null,
        rateAt:Date.now(),count:0};
      physical.set(c,m);sessions.set(s,m);requests.set(req,m);
      c.once('close',()=>settleNativeClose(m));
      c.once('error',()=>{c.destroy();});
      parser.handleUpgrade(req,c,head,(ws,acceptedRequest)=>onPeer(m,ws,acceptedRequest));
      if(!m.ws&&!c.destroyed)c.destroy();
    }catch{c.destroy();}
    return true;
  }
  function bindConsumer(app:Consumer):boolean{
    if(consumer||draining||held||typeof app?.acceptedBefore101!=='function'||typeof app.onNativePeer!=='function'||
       typeof app.onNativeText!=='function'||typeof app.observeNativeClosed!=='function')return false;
    consumer=Object.freeze({...app});return true;
  }
  /** Selected application may end its exact physically accepted peer
   * after game custody loss. This says nothing about account revocation. */
  function closePeer(peer:OwnedDirectPlayPeer):boolean{
    const m=knownPeers.get(peer),ws=m?.ws;
    if(!m||!ws||m.peer!==peer||m.settled||m.c.destroyed||physical.get(m.c)!==m)return false;
    try{if(ws.readyState===1)ws.close(1008);else m.c.destroy();return true;}
    catch{m.c.destroy();return false;}
  }
  function stopThisTransport(){
    draining=true;
    for(const m of physical.values()){
      if(m.settled)continue;
      try{if(m.ws&&m.ws.readyState===1)m.ws.close(1001,'Service stopping');else m.c.destroy();}
      catch{held=true;}
    }
  }
  function proveEmptyAfterPhysicalDrain():OwnedDirectPlayDrain|null{
    if(!draining||held||!consumer||physical.size!==0)return null;
    const proof=Object.freeze({[nativeDrainBrand]:true as const});receipts.add(proof);return proof;
  }
  const ownsCurrentDrain=(proof:OwnedDirectPlayDrain)=>receipts.has(proof)&&draining&&!held&&physical.size===0;
  const ownsCurrentPeer=(peer:OwnedDirectPlayPeer)=>{
    const m=knownPeers.get(peer);return !!m&&m.peer===peer&&m.ws?.readyState===1&&authenticated(m);
  };
  const ownsLocalPeer=(peer:OwnedDirectPlayPeer)=>{
    const m=knownPeers.get(peer);return !!m&&m.peer===peer&&m.ws?.readyState===1&&local(m);
  };
  function reviewAuthenticatedPeers(){
    // A physical close is not a revocation claim. The original provider
    // decides whether this old seat is terminal, retained, or unknown.
    for(const m of physical.values()){
      if(m.settled||m.ws?.readyState!==1||authenticated(m))continue;
      try{m.ws.close(1008);}catch{m.c.destroy();}
    }
  }
  const intakeCurrent=()=>consumer!==null&&!held&&!draining;
  return Object.freeze({path,bindConsumer,acceptedOpening,onUpgrade,stopThisTransport,proveEmptyAfterPhysicalDrain,
    ownsCurrentDrain,ownsCurrentPeer,ownsLocalPeer,reviewAuthenticatedPeers,closePeer,intakeCurrent});
}
export type OwnedDirectPlayTransport=ReturnType<typeof chooseOwnedDirectPlayTransport>;
