/** Inert server-only provider for the original formal Lowlands.
 * This file does not serve HTTP, accept client claims, or load a world. */
import { randomUUID } from 'node:crypto';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable, pinOriginalCreekWitnessFile } from '../db/r2_native_creek_witness_schema.ts';
import { R2_REGION_CONTENT_REVISION,R2_REGION_NAMESPACE } from '../world/r2_region_content_registry.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';
import type { LowlandsConnectionHost, LowlandsGrant } from './r2_lowlands_connections.ts';

type Installed=Readonly<{
  raw:SqlConnection; domain:FormalDawnCreekDomain; installation:string; ownerId:string;
  dawnRoomId:string; creekRoomId:string; orchardRoomId?:string;
}>;
type Principal=Readonly<{issuer:string; audience:string; subject:string}>;
type Ownership=Readonly<{
  raw:SqlConnection; domain:FormalDawnCreekDomain; issuer:string; subject:string;
  actorId:string; originalBinding:string;
}>;
type Reading=Readonly<{
  principal:Principal; owner:Ownership; loginGeneration:number; entitlementRevision:number;
  role:'owner'|'member'; session:'authenticated'|'revoked'; admission:'allowed'|'revoked'|'unknown';
}>;

export interface OriginalLowlandsTrustedIdentity<Socket extends object, Session extends object> {
  /** Verified upstream's private native socket registry; never raw request data.
   * The only accepted mapping of each physical socket is to its original session. */
  originalSocketIdentity(connection:Socket):Readonly<{session:Session;acceptedOrigin:string}>|null;
  /** Synchronous coherent read of the real login and original entitlement.
   * Unavailable is null, never a revoke. Revocation is specific to this grant. */
  readAuthenticSession(session:Session):Reading|null;
  /** Independent original character custody, including a known revoked login. */
  readOriginalOwnership(principal:Principal):Ownership|null;
  /** The approved native installation, no file opening or world creation here. */
  openedOriginalInstallation():Installed|null;
}
export type OriginalLowlandsProviderSelection=Readonly<{
  issuer:string; audience:string; origin:string; domain:FormalDawnCreekDomain; raw:SqlConnection;
}>;
type ProviderPolicy<C extends object>=Pick<LowlandsConnectionHost<C>,'resolve'|'presence'|'hasOwnCharacter'>;
type Identity<C extends object,S extends object>={
  grant:LowlandsGrant; session:S; principal:Principal; owner:Ownership;
  generation:number; revision:number; highestSeen:number; role:Reading['role']; connection:C|null;
  terminalPending:boolean; revoked:boolean;
};

const marker='r2_lowlands_installation_v1';
const markerDdl='CREATE TABLE '+marker+'('+
    '\n      slot INTEGER PRIMARY KEY CHECK(slot=1),installation TEXT NOT NULL,phase TEXT NOT NULL,'+
    '\n      owner TEXT NOT NULL,world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,content_rev TEXT NOT NULL,'+
    '\n      dawn TEXT NOT NULL,creek TEXT NOT NULL,orchard TEXT'+
    '\n    ) STRICT';
const object=(x:unknown):x is object=>x!==null&&typeof x==='object';
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.test(x);
const text=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=255&&x.trim()===x;
const gen=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const domainIs=(a:FormalDawnCreekDomain,b:FormalDawnCreekDomain)=>
  a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&
  a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;
const principalIs=(a:Principal,b:Principal)=>a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
const grantIs=(a:LowlandsGrant,b:LowlandsGrant)=>a.grantId===b.grantId&&a.actorId===b.actorId&&domainIs(a,b);
const unknown=Object.freeze({state:'unknown' as const});
const revoked=Object.freeze({state:'revoked' as const});
const grace=Object.freeze({state:'grace' as const});

type OriginalTransportRead=Readonly<{installation:string;current:()=>boolean}>;
type RegisteredProviderRead=Readonly<{
  presence:object;hasOwnCharacter:object;
  sample(raw:SqlConnection,connection:object,grant:LowlandsGrant):OriginalTransportRead|null;
}>;
const originalTransportReads=new WeakMap<object,RegisteredProviderRead>();

/** Private server observation for an already published visit. A policy with
 * the same shape cannot mint this proof. Never use this as a cached grant. */
export function pinOriginalLowlandsVerifiedTransport<C extends object>(
    host:ProviderPolicy<C>,raw:SqlConnection,connection:C,grant:LowlandsGrant):OriginalTransportRead|null {
  try{
    const enrolled=originalTransportReads.get(host.resolve);
    return enrolled&&enrolled.presence===host.presence&&enrolled.hasOwnCharacter===host.hasOwnCharacter
      ?enrolled.sample(raw,connection,grant):null;
  }catch{return null;}
}

export function createOriginalLowlandsVerifiedProvider<C extends object,S extends object>(
  selection:OriginalLowlandsProviderSelection|null, upstream:OriginalLowlandsTrustedIdentity<C,S>|null
) {
  if(!selection||!upstream)return null;
  const source=upstream,{issuer,audience,origin,raw}=selection,domain=Object.freeze({...selection.domain});
  if(domain.worldNamespace!==R2_REGION_NAMESPACE||domain.contentRevision!==R2_REGION_CONTENT_REVISION||
      !key(domain.worldSaveId)||!key(domain.saveEpoch)||!text(audience)||
      typeof issuer!=='string'||issuer.length>2048||typeof origin!=='string'||origin.length>2048)return null;
  try{
    const i=new URL(issuer),o=new URL(origin);
    if(i.protocol!=='https:'||i.hash!==''||i.search!==''||i.username!==''||i.password!==''||
        o.protocol!=='https:'||o.origin!==origin)return null;
  }catch{return null;}
  const nativeFile=pinOriginalCreekWitnessFile(raw);
  if(!nativeFile)return null;
  const file=nativeFile;
  const grants=new Map<string,Identity<C,S>>(),sessions=new WeakMap<S,Identity<C,S>>();
  const physical=new WeakMap<C,Identity<C,S>>(),closed=new WeakSet<C>();
  const owners=new Map<string,Readonly<{principal:Principal;owner:Ownership}>>();
  let installation:string|null=null,sampling=false,turn:object={};
  const rotate=()=>{turn={};};
  // No evict-and-regrant on unknown original settlement. At the bound refuse
  // new grants until composition can prove original release and add collection.
  const grantLimit=128;

  function opened() {
    const p=source.openedOriginalInstallation();
    return p&&p.raw===raw&&domainIs(p.domain,domain)&&key(p.installation)&&key(p.ownerId)&&
      /^r2:dawn:[A-Za-z0-9._-]{1,88}$/.test(p.dawnRoomId)&&/^r2:creek:[A-Za-z0-9._-]{1,88}$/.test(p.creekRoomId)&&
      (p.orchardRoomId===undefined||/^r2:orchard:[A-Za-z0-9._-]{1,88}$/.test(p.orchardRoomId))
      ? {installation:p.installation,ownerId:p.ownerId,dawn:p.dawnRoomId,creek:p.creekRoomId,orchard:p.orchardRoomId??null}:null;
  }
  function stillOpened(o:NonNullable<ReturnType<typeof opened>>) {
    const phase=raw.isTransactionActive?.();
    if((phase!==true&&phase!==false)||file(phase)!==true||
        (installation!==null&&o.installation!==installation)||
        !exactOriginalCreekWitnessTable(raw,marker,markerDdl,true,false))return false;
    const rows=raw.all('SELECT * FROM main.'+marker+' LIMIT 2',[]),row=rows[0];
    return rows.length===1&&row?.slot===1&&row.phase==='ready'&&row.installation===o.installation&&row.owner===o.ownerId&&
      row.world_save===domain.worldSaveId&&row.save_epoch===domain.saveEpoch&&row.content_rev===domain.contentRevision&&
      row.dawn===o.dawn&&row.creek===o.creek&&row.orchard===o.orchard&&file(phase)===true;
  }
  const knownPrincipal=(p:Principal)=>p.issuer===issuer&&p.audience===audience&&text(p.subject);
  const knownOwnership=(p:Principal,o:Ownership)=>o.raw===raw&&domainIs(o.domain,domain)&&
    o.issuer===p.issuer&&o.subject===p.subject&&key(o.actorId)&&key(o.originalBinding);
  const sameOwner=(a:Ownership,b:Ownership)=>a.actorId===b.actorId&&a.originalBinding===b.originalBinding&&
    a.issuer===b.issuer&&a.subject===b.subject&&a.raw===b.raw&&domainIs(a.domain,b.domain);
  const ownsNativeRow=(a:string)=>raw.get('SELECT id FROM main.users WHERE id=?',[a])?.id===a;
  function read(s:S) {
    const a=source.readAuthenticSession(s);
    if(!a||!knownPrincipal(a.principal)||!knownOwnership(a.principal,a.owner)||!gen(a.loginGeneration)||
        !gen(a.entitlementRevision)||(a.role!=='owner'&&a.role!=='member')||
        (a.session!=='authenticated'&&a.session!=='revoked')||
        !['allowed','revoked','unknown'].includes(a.admission))return null;
    return {principal:Object.freeze({...a.principal}),owner:Object.freeze({...a.owner,domain}),
      generation:a.loginGeneration,revision:a.entitlementRevision,role:a.role,session:a.session,admission:a.admission};
  }
  function onLane<T>(fn:()=>T,failure:T):T {
    if(sampling)return failure;
    sampling=true;
    try{return fn();}catch{return failure;}finally{sampling=false;}
  }
  function owns(known:Readonly<{principal:Principal;owner:Ownership}>) {
    try{
      const v=source.readOriginalOwnership(known.principal);
      return !!v&&knownOwnership(known.principal,v)&&sameOwner(known.owner,v);
    }catch{return false;} // Transport/directory failure is not two-source revocation proof.
  }
  function exactSocket(c:C) {
    if(!object(c)||closed.has(c))return null;
    const link=source.originalSocketIdentity(c);
    return link?.acceptedOrigin===origin&&object(link.session)&&!closed.has(c)?link.session:null;
  }
  type Proof=NonNullable<ReturnType<typeof read>>;
  const sameLogin=(e:Identity<C,S>,a:Proof)=>
    principalIs(e.principal,a.principal)&&sameOwner(e.owner,a.owner)&&e.generation===a.generation;
  const terminal=(a:Proof)=>a.session==='revoked'||a.admission==='revoked';
  function onTerminal(e:Identity<C,S>,custody:boolean) {
    if(custody){if(!e.revoked){e.revoked=true;rotate();}return revoked;}
    // A real original terminal reading with unavailable custody is not a
    // release authority. Do not resurrect its input using stale allowed facts.
    if(!e.terminalPending){e.terminalPending=true;rotate();}
    return unknown;
  }
  function observeRevision(e:Identity<C,S>,a:Proof) {
    if(a.revision<e.highestSeen)return false;
    if(a.revision>e.highestSeen){e.highestSeen=a.revision;rotate();}
    return true;
  }
  function nativeTail(o:NonNullable<ReturnType<typeof opened>>,before:object,actor:string,idle=false) {
    try{
      return before===turn&&stillOpened(o)&&ownsNativeRow(actor)&&(!idle||raw.isTransactionActive?.()===false);
    }catch{return false;}
  }
  function holdAuthenticChange(e:Identity<C,S>,a:Proof) {
    // A positively identified update may make this already-known grant less
    // usable, never more. Failure of our final native reads cannot authorize
    // departure, and must not revive an older allowed read.
    if(!sameLogin(e,a)||!observeRevision(e,a))return;
    if(terminal(a))onTerminal(e,false);
  }
  function claimAt(c:C) {
    return onLane(()=>{
      if(!object(c)||closed.has(c)||physical.has(c)||raw.isTransactionActive?.()!==false)return false;
      const before=turn,where=opened(),session=exactSocket(c);
      if(!where||!session)return false;
      const a=read(session);
      if(!a)return false;
      const prior=sessions.get(session),known=owners.get(a.owner.actorId);
      const originalCustody=owns(prior&&sameLogin(prior,a)?prior:a);
      if(closed.has(c)||!nativeTail(where,before,a.owner.actorId,true)){
        if(prior)holdAuthenticChange(prior,a);
        return false;
      }
      if(prior&&sameLogin(prior,a)){
        if(!observeRevision(prior,a))return false;
        if(terminal(a)){onTerminal(prior,originalCustody);return false;}
      }
      if(!originalCustody||a.session!=='authenticated'||a.admission!=='allowed'||
          (known&&(!principalIs(known.principal,a.principal)||!sameOwner(known.owner,a.owner)))||
          (prior&&(prior.revoked||prior.terminalPending||!sameLogin(prior,a)||prior.revision!==a.revision||prior.role!==a.role))||
          (!prior&&grants.size>=grantLimit))return false;
      if(prior){
        prior.connection=c; physical.set(c,prior);
      }else{
        const id=randomUUID();
        if(grants.has(id))return false;
        const grant=Object.freeze({...domain,actorId:a.owner.actorId,grantId:id});
        const entry:Identity<C,S>={grant,session,principal:a.principal,owner:a.owner,
          generation:a.generation,revision:a.revision,highestSeen:a.revision,role:a.role,connection:c,
          terminalPending:false,revoked:false};
        owners.set(grant.actorId,Object.freeze({principal:a.principal,owner:a.owner}));
        sessions.set(session,entry); grants.set(id,entry); physical.set(c,entry);
      }
      installation=where.installation;
      rotate();
      return true;
    },false);
  }
  function observeOriginalClose(c:C) {
    if(!object(c)||closed.has(c))return;
    closed.add(c); // May invalidate an in-flight authority read, not a different physical connection.
    const e=physical.get(c);
    if(e?.connection===c)e.connection=null;
    rotate();
  }
  function review(e:Identity<C,S>):ReturnType<ProviderPolicy<C>['presence']> {
    return onLane<ReturnType<ProviderPolicy<C>['presence']>>(()=>{
      const before=turn,where=opened();
      if(!where)return unknown;
      if(e.revoked){
        const original=owns(e);
        return original&&nativeTail(where,before,e.grant.actorId)?revoked:unknown;
      }
      const c=e.connection,s=c===null?null:exactSocket(c),a=read(e.session);
      if(!a||!sameLogin(e,a))return unknown;
      const originalCustody=terminal(a)?owns(e):false;
      if(!nativeTail(where,before,e.grant.actorId)){
        holdAuthenticChange(e,a);
        return unknown;
      }
      if(!observeRevision(e,a))return unknown;
      if(terminal(a))return onTerminal(e,originalCustody);
      if(e.terminalPending||a.admission!=='allowed'||a.revision!==e.revision||a.role!==e.role)return unknown;
      if(c===null)return grace; // Only the original physical close clears that established connection.
      return s===e.session&&e.connection===c&&!closed.has(c)&&physical.get(c)===e
        ? Object.freeze({state:'live' as const,connection:c}):unknown;
    },unknown);
  }
  const inconsistentTransportRoles=new WeakSet<Identity<C,S>>();
  /** Reaffirm exact original role/custody on an already accepted physical
   * connection, then return a wholly provider-callback-free native tail. */
  function sampleOriginalPublishedTransport(expectedRaw:SqlConnection,c:C,g:LowlandsGrant):OriginalTransportRead|null {
    return onLane<OriginalTransportRead|null>(()=>{
      if(expectedRaw!==raw||!object(c)||closed.has(c)||raw.isTransactionActive?.()!==false)return null;
      const e=physical.get(c);
      if(!e||e.connection!==c||!grantIs(e.grant,g)||e.revoked||e.terminalPending||inconsistentTransportRoles.has(e))return null;
      const before=turn,where=opened(),s=exactSocket(c);
      if(!where||s!==e.session||!owns(e))return null;
      const a=read(e.session); // Last upstream read; keep the rest strictly native/local.
      if(!a||!sameLogin(e,a))return null;
      if(a.revision===e.revision&&a.role!==e.role){
        // The same authentic revision cannot attest two roles. Deny this
        // proof without inventing revocation or loosening the old policy.
        inconsistentTransportRoles.add(e);
        rotate();
      }
      if(terminal(a)||a.session!=='authenticated'||a.admission!=='allowed'||a.role!==e.role||
          a.revision!==e.revision||a.revision!==e.highestSeen){
        holdAuthenticChange(e,a);
        return null;
      }
      const current=()=>physical.get(c)===e&&e.connection===c&&!closed.has(c)&&!e.revoked&&
        !e.terminalPending&&!inconsistentTransportRoles.has(e)&&e.highestSeen===e.revision&&nativeTail(where,before,e.grant.actorId,true);
      return current()?Object.freeze({installation:where.installation,current}):null;
    },null);
  }
  const policy:ProviderPolicy<C>=Object.freeze({
    resolve(c:C) {
      const e=object(c)?physical.get(c):undefined;
      if(!e||e.connection!==c||closed.has(c))return null;
      const p=review(e);
      return p.state==='live'&&p.connection===c&&e.connection===c&&!closed.has(c)?e.grant:null;
    },
    presence(grant:LowlandsGrant) {
      if(!grant||!key(grant.grantId))return unknown;
      const e=grants.get(grant.grantId);
      return e&&grantIs(e.grant,grant)?review(e):unknown;
    },
    hasOwnCharacter(actorId:string) {
      return onLane(()=>{
        const own=owners.get(actorId),before=turn,where=opened();
        return !!own&&!!where&&owns(own)&&nativeTail(where,before,actorId);
      },false);
    },
  });
  originalTransportReads.set(policy.resolve,Object.freeze({
    presence:policy.presence,hasOwnCharacter:policy.hasOwnCharacter,
    sample:(native:SqlConnection,c:object,grant:LowlandsGrant)=>sampleOriginalPublishedTransport(native,c as C,grant),
  }));
  return Object.freeze({policy,acceptAuthenticatedSocket:claimAt,observeOriginalClose});
}
