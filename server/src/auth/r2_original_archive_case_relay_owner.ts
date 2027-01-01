/** Exact existing-account entitlement for a distinct one-room local relay file.
 * This grant is neither an old archive preview/crossing grant nor any public gate. */
import { createHash } from 'node:crypto';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAccountObservation,
  type LocalAccountPrincipal,type LocalAuthSession} from './original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from './original_local_account_http.ts';

export const ARCHIVE_CASE_RELAY_FORMAT='archive-own-foyer-case-relay-v1' as const;
export const ORIGINAL_ARCHIVE_CASE_RELAY_FORMAT=ARCHIVE_CASE_RELAY_FORMAT;
export const ORIGINAL_ARCHIVE_CASE_RELAY_EDITION='clockwork-archive-own-case-relay@1' as const;
export const ORIGINAL_ARCHIVE_CASE_RELAY_FILE_BASENAME='archive-own-case-relay.sqlite' as const;
export const ORIGINAL_ARCHIVE_CASE_RELAY_MAP='clockwork-archive-foyer-south-service-study@1' as const;
const archivePrefix='r2:archive-own-case-relay:';
const regionSet='r2-region-content-set@1',namespace='storybook-r2';
const scalar=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const ownerKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const room=(x:unknown,prefix:string):x is string=>typeof x==='string'&&x.startsWith(prefix)&&scalar(x.slice(prefix.length));
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
export type OriginalArchiveCaseRelayOwnerChoice=Readonly<{
  format:typeof ORIGINAL_ARCHIVE_CASE_RELAY_FORMAT;edition:typeof ORIGINAL_ARCHIVE_CASE_RELAY_EDITION;
  roomId:string;worldSaveId:string;saveEpoch:string;
}>;
const keys=['format','edition','roomId','worldSaveId','saveEpoch'] as const;
export function parseOriginalArchiveCaseRelayOwnerChoice(value:unknown):OriginalArchiveCaseRelayOwnerChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const descriptors=Object.getOwnPropertyDescriptors(value);
    if(Reflect.ownKeys(descriptors).length!==keys.length||
      keys.some(k=>!Object.hasOwn(descriptors,k)||!Object.hasOwn(descriptors[k],'value')))return null;
    const format=descriptors.format.value,edition=descriptors.edition.value,
      roomId=descriptors.roomId.value,
      worldSaveId=descriptors.worldSaveId.value,saveEpoch=descriptors.saveEpoch.value;
    if(format!==ORIGINAL_ARCHIVE_CASE_RELAY_FORMAT||edition!==ORIGINAL_ARCHIVE_CASE_RELAY_EDITION||
       !room(roomId,archivePrefix)||
       !scalar(worldSaveId)||!scalar(saveEpoch))return null;
    return Object.freeze({format,edition,roomId,worldSaveId,saveEpoch} as const);
  }catch{return null;}
}
const scopeOf=(c:OriginalArchiveCaseRelayOwnerChoice)=>'r2-own-archive-case-relay-'+digest([
  namespace,regionSet,c.format,c.edition,ORIGINAL_ARCHIVE_CASE_RELAY_MAP,
  c.roomId,c.worldSaveId,c.saveEpoch,
  'original-archive-two-pages-local-relay@1',
]);
export function originalArchiveCaseRelayCustodyScope(value:OriginalArchiveCaseRelayOwnerChoice):string|null{
  const c=parseOriginalArchiveCaseRelayOwnerChoice(value);
  return c?scopeOf(c):null;
}
const ownerBrand:unique symbol=Symbol('explicit original Clockwork Archive relay owner');
export type OriginalArchiveCaseRelayOwner=Readonly<{[ownerBrand]:true}>;
type JourneyView=OriginalArchiveCaseRelayOwnerChoice&Readonly<{
  scope:string;ownerId:string;bindingDigest:string;origin:string;mapVersion:typeof ORIGINAL_ARCHIVE_CASE_RELAY_MAP;
  current():boolean;observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  uses(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController):boolean;
}>;
const owners=new WeakMap<OriginalArchiveCaseRelayOwner,JourneyView>();
export function readOriginalArchiveCaseRelayOwner(owner:OriginalArchiveCaseRelayOwner):JourneyView|null{
  const v=owners.get(owner);
  return v?.current()===true?v:null;
}
export function selectOriginalArchiveCaseRelayOwner(value:OriginalArchiveCaseRelayOwnerChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession):OriginalArchiveCaseRelayOwner|null{
  try{
    const c=parseOriginalArchiveCaseRelayOwnerChoice(value);
    if(!c||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
    const scope=scopeOf(c),initial=accounts.inspectSession(session);
    if(initial?.session!=='authenticated'||initial.principal.issuer!==accounts.issuer||initial.principal.audience!==accounts.audience)
      return null;
    const grant=accounts.readCharacterCustody(scope,initial.principal);
    if(!grant||grant.scope!==scope||grant.role!=='owner'||grant.entitled!==true||!ownerKey(grant.actorId)||
       !samePrincipal(grant.principal,initial.principal))return null;
    const bindingDigest=digest(['native-archive-case-relay@1',scope,c.format,c.dawnRoomId,c.creekRoomId,c.orchardRoomId,
      grant.principal.issuer,grant.principal.audience,grant.principal.subject,grant.binding,grant.actorId]);
    const observeSameSession=(s:LocalAuthSession):LocalAccountObservation|null=>{
      if(s!==session||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
      try{
        const a=accounts.inspectSession(s);
        if(a?.session!=='authenticated'||!samePrincipal(a.principal,initial.principal)||
           a.loginGeneration!==initial.loginGeneration||a.entitlementRevision!==initial.entitlementRevision)return null;
        const b=accounts.readCharacterCustody(scope,a.principal),after=accounts.inspectSession(s);
        return b?.scope===scope&&b.role==='owner'&&b.entitled===true&&b.binding===grant.binding&&b.actorId===grant.actorId&&
          samePrincipal(b.principal,initial.principal)&&after?.session==='authenticated'&&
          after.loginGeneration===a.loginGeneration&&after.entitlementRevision===a.entitlementRevision&&
          samePrincipal(after.principal,a.principal)?after:null;
      }catch{return null;}
    };
    const current=()=>observeSameSession(session)!==null;
    if(!current())return null;
    const owner=Object.freeze({[ownerBrand]:true as const});
    owners.set(owner,Object.freeze({...c,scope,ownerId:grant.actorId,bindingDigest,origin:accounts.origin,
      mapVersion:ORIGINAL_ARCHIVE_CASE_RELAY_MAP,current,observeSameSession,
      uses:(a:LocalAccountAuthenticator,b:LocalAccountHttpController)=>a===accounts&&b===controller&&current(),
    }));
    return readOriginalArchiveCaseRelayOwner(owner)?owner:null;
  }catch{return null;}
}
