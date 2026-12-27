/** Inert original Lowlands adapter for an already authenticated, direct TLS
 * browser upgrade. No listener, handshake, credential parser, auth issuer,
 * route registration, transport dispatch, or game writer lives here. */
import { Buffer } from 'node:buffer';
import { IncomingMessage } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isOriginalDirectTlsHttp1Socket } from '../auth/r2_lowlands_direct_tls_observation.ts';
import { hasOriginalNodeSqliteAdapter,type SqlConnection } from '../db/driver.sqlite.ts';
import type { LowlandsConnectionHost } from './r2_lowlands_connections.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';
import {
  createOriginalLowlandsVerifiedProvider,
  type OriginalLowlandsProviderSelection, type OriginalLowlandsTrustedIdentity,
} from './r2_lowlands_verified_provider.ts';

type AcceptedRequest<S extends object>=Readonly<{
  request:IncomingMessage;
  connection:TLSSocket;
  session:S;
  verifiedOrigin:string;
  issuer:string;
  clientAudience:string;
  opening:'rfc6455-13-validated-pre-101';
  websocketKey:string;
}>;
export interface OriginalLowlandsUpgradeAuthority<S extends object> extends
    Omit<OriginalLowlandsTrustedIdentity<TLSSocket,S>,'originalSocketIdentity'> {
  /** Private server record from the selected actual WebSocket transport's
   * pre-101 validated opening and authenticated middleware for this exact
   * request, key and physical socket. Not an HTTP header, generic login
   * callback, or self-assertion from an unvalidated Upgrade request. */
  acceptedValidatedWebSocketOpening(request:IncomingMessage):AcceptedRequest<S>|null;
}
export type OriginalLowlandsUpgradeSelection=OriginalLowlandsProviderSelection&Readonly<{
  /** Explicit deployment choice, no default path and never the ordinary '/ws'. */
  path:string;
}>;
const object=(x:unknown):x is object=>x!==null&&typeof x==='object';

type ActualDirectPolicy=Pick<LowlandsConnectionHost<TLSSocket>,'resolve'|'presence'|'hasOwnCharacter'>;
type ConfiguredDirectBridge=Readonly<{raw:SqlConnection;domain:FormalDawnCreekDomain;policy:ActualDirectPolicy}>;
const configuredFormalBridges=new WeakMap<object,ConfiguredDirectBridge>();
const formalMiddlewareBrand=Symbol('selected original formal direct middleware');
export type OriginalFormalSelectedMiddleware=Readonly<{[formalMiddlewareBrand]:true}>;
const consumedFormalBridges=new WeakSet<object>();
const selectedFormalMiddleware=new WeakMap<OriginalFormalSelectedMiddleware,ConfiguredDirectBridge>();
const sameDomain=(a:FormalDawnCreekDomain,b:FormalDawnCreekDomain)=>a.worldNamespace===b.worldNamespace&&
  a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;

/** One deliberately selected future service. A copied policy, a naked
 * provider, mismatched raw/domain or a different wrapper is not the ingress. */
export function selectOriginalFormalDirectMiddleware(bridge:object,raw:SqlConnection,domain:FormalDawnCreekDomain,
    policy:ActualDirectPolicy):OriginalFormalSelectedMiddleware|null {
  try{
    const known=configuredFormalBridges.get(bridge);
    if(!known||consumedFormalBridges.has(bridge)||known.raw!==raw||!sameDomain(known.domain,domain)||
        known.policy.resolve!==policy.resolve||known.policy.presence!==policy.presence||
        known.policy.hasOwnCharacter!==policy.hasOwnCharacter||!hasOriginalNodeSqliteAdapter(raw))return null;
    const selected:OriginalFormalSelectedMiddleware=Object.freeze({[formalMiddlewareBrand]:true as const});
    consumedFormalBridges.add(bridge);selectedFormalMiddleware.set(selected,known);
    return selected;
  }catch{return null;}
}
export function originalFormalMiddlewarePolicy(selected:OriginalFormalSelectedMiddleware):ActualDirectPolicy|null {
  return selectedFormalMiddleware.get(selected)?.policy??null;
}
export function originalFormalMiddlewareIsCurrent(selected:OriginalFormalSelectedMiddleware,raw:SqlConnection,
    domain:FormalDawnCreekDomain):boolean {
  const known=selectedFormalMiddleware.get(selected);
  return !!known&&known.raw===raw&&sameDomain(known.domain,domain)&&hasOriginalNodeSqliteAdapter(raw);
}

export function createOriginalLowlandsTrustedUpgradeBridge<S extends object>(
    choice:OriginalLowlandsUpgradeSelection|null, authority:OriginalLowlandsUpgradeAuthority<S>|null) {
  if(!choice||!authority||typeof authority.acceptedValidatedWebSocketOpening!=='function'||
      typeof choice.path!=='string'||
      !/^\/r2-native\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(choice.path))return null;
  const trusted=authority,selection=Object.freeze({...choice,domain:Object.freeze({...choice.domain})});
  const {origin,path,issuer,audience}=selection;
  let host:string;
  try{
    const parsed=new URL(origin);
    if(parsed.protocol!=='https:'||parsed.origin!==origin)return null;
    host=parsed.host.toLowerCase();
  }catch{return null;}
  const bound=new WeakMap<TLSSocket,Readonly<{session:S;acceptedOrigin:string}>>();
  const attempted=new WeakSet<TLSSocket>(),closed=new WeakSet<TLSSocket>();
  const live=(c:TLSSocket)=>!closed.has(c)&&isOriginalDirectTlsHttp1Socket(c);
  const provider=createOriginalLowlandsVerifiedProvider<TLSSocket,S>(selection,{
    originalSocketIdentity(c){
      const proof=bound.get(c);
      return proof&&live(c)?proof:null;
    },
    readAuthenticSession:s=>trusted.readAuthenticSession(s),
    readOriginalOwnership:p=>trusted.readOriginalOwnership(p),
    openedOriginalInstallation:()=>trusted.openedOriginalInstallation(),
  });
  if(!provider)return null;
  const originalProvider=provider;

  const header=(request:IncomingMessage,name:string):string|null=>{
    const values=request.headersDistinct[name];
    return values?.length===1&&typeof values[0]==='string'?values[0]:null;
  };
  function openingKey(r:IncomingMessage,c:TLSSocket):string|null {
    // No X-Forwarded/proxy identity, duplicate authority headers, or
    // pre-handshake TLS. This is not the transport's WebSocket validator.
    if(!(r instanceof IncomingMessage)||r.socket!==c||!live(c)||r.method!=='GET'||
        r.httpVersionMajor!==1||r.httpVersionMinor!==1||r.url!==path||header(r,'origin')!==origin||
        header(r,'host')?.toLowerCase()!==host||header(r,'upgrade')?.toLowerCase()!=='websocket'||
        !header(r,'connection')?.toLowerCase().split(',').some(v=>v.trim()==='upgrade')||
        header(r,'sec-websocket-version')!=='13')return null;
    const key=header(r,'sec-websocket-key');
    if(!key||!(/^[A-Za-z0-9+/]{22}==$/.test(key)))return null;
    const bytes=Buffer.from(key,'base64');
    return bytes.byteLength===16&&bytes.toString('base64')===key?key:null;
  }
  /** Only the trusted service's already accepted pre-101 WebSocket validator
   * callback may supply the actual request and corresponding server record. */
  function acceptVerifiedOpeningBefore101(req:IncomingMessage) {
    if(!(req instanceof IncomingMessage))return null;
    const c=req.socket;
    if(!(c instanceof TLSSocket)||attempted.has(c))return null;
    try{
      const key=openingKey(req,c);
      if(!key)return null;
      attempted.add(c);
      const proof=trusted.acceptedValidatedWebSocketOpening(req);
      if(!proof)return null;
      const {request,connection,session,verifiedOrigin,issuer:verifiedIssuer,clientAudience,websocketKey,opening}=proof;
      if(opening!=='rfc6455-13-validated-pre-101'||request!==req||connection!==c||websocketKey!==key||
          verifiedOrigin!==origin||verifiedIssuer!==issuer||clientAudience!==audience||
          !object(session)||openingKey(req,c)!==key)return null;
      bound.set(c,Object.freeze({session,acceptedOrigin:origin}));
      if(!originalProvider.acceptAuthenticatedSocket(c)){bound.delete(c);return null;}
      if(openingKey(req,c)!==key){
        // Missing or changed upgrade is not an identity revocation.
        closed.add(c);bound.delete(c);originalProvider.observeOriginalClose(c);return null;
      }
      return c; // Exact opaque native object only; no socket write, seat or credential.
    }catch{
      if(bound.has(c)){closed.add(c);bound.delete(c);originalProvider.observeOriginalClose(c);}
      return null;
    }
  }
  /** On the genuine server native close event the owning transport also gives
   * this returned exact C to LowlandsConnections.observePhysicalConnectionClosed.
   * No listener is added here, and no other connection can stand in for it. */
  function observeOriginalPhysicalClose(c:TLSSocket) {
    if(!(c instanceof TLSSocket)||!attempted.has(c)||c.encrypted!==true||!c.destroyed)return null;
    closed.add(c);bound.delete(c);originalProvider.observeOriginalClose(c);
    return c;
  }
  const bridge=Object.freeze({policy:originalProvider.policy,acceptVerifiedOpeningBefore101,observeOriginalPhysicalClose});
  configuredFormalBridges.set(bridge,Object.freeze({raw:selection.raw,domain:selection.domain,policy:originalProvider.policy}));
  return bridge;
}
