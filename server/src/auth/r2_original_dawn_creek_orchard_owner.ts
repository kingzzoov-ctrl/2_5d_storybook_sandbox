/** Exact existing-account entitlement for a distinct three-room selected file.
 * This grant is neither an old Dawn/crossing grant nor any public gate. */
import { createHash } from 'node:crypto';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAccountObservation,
  type LocalAccountPrincipal,type LocalAuthSession} from './original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from './original_local_account_http.ts';

export const DAWN_CREEK_ORCHARD_FORMAT='two-waterlines-postal-bookmark-creek-orchard-v1' as const;
export const ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT=DAWN_CREEK_ORCHARD_FORMAT;
export const ORIGINAL_DAWN_CREEK_ORCHARD_EDITION='dawn-town-two-waterlines@1' as const;
export const ORIGINAL_DAWN_CREEK_ORCHARD_CREEK_MAP='creek-bay-graybox@2' as const;
export const ORIGINAL_DAWN_CREEK_ORCHARD_FILE_BASENAME='dawn-own-creek-orchard.sqlite' as const;
export const ORIGINAL_DAWN_CREEK_ORCHARD_MAP='orchard-valley-first-mill@1' as const;
const orchardPrefix='r2:orchard-own-creek-first:';
const dawnPrefix='r2:dawn-own-two-waterlines:',creekPrefix='r2:creek-own-chapter:';
const regionSet='r2-region-content-set@1',namespace='storybook-r2';
const scalar=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const ownerKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const room=(x:unknown,prefix:string):x is string=>typeof x==='string'&&x.startsWith(prefix)&&scalar(x.slice(prefix.length));
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
export type OriginalDawnCreekOrchardOwnerChoice=Readonly<{
  format:typeof ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT;edition:typeof ORIGINAL_DAWN_CREEK_ORCHARD_EDITION;
  dawnRoomId:string;creekRoomId:string;orchardRoomId:string;worldSaveId:string;saveEpoch:string;
}>;
const keys=['format','edition','dawnRoomId','creekRoomId','orchardRoomId','worldSaveId','saveEpoch'] as const;
export function parseOriginalDawnCreekOrchardOwnerChoice(value:unknown):OriginalDawnCreekOrchardOwnerChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const descriptors=Object.getOwnPropertyDescriptors(value);
    if(Reflect.ownKeys(descriptors).length!==keys.length||
      keys.some(k=>!Object.hasOwn(descriptors,k)||!Object.hasOwn(descriptors[k],'value')))return null;
    const format=descriptors.format.value,edition=descriptors.edition.value,
      dawnRoomId=descriptors.dawnRoomId.value,creekRoomId=descriptors.creekRoomId.value,orchardRoomId=descriptors.orchardRoomId.value,
      worldSaveId=descriptors.worldSaveId.value,saveEpoch=descriptors.saveEpoch.value;
    if(format!==ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT||edition!==ORIGINAL_DAWN_CREEK_ORCHARD_EDITION||
       !room(dawnRoomId,dawnPrefix)||!room(creekRoomId,creekPrefix)||!room(orchardRoomId,orchardPrefix)||
       new Set([dawnRoomId,creekRoomId,orchardRoomId]).size!==3||
       !scalar(worldSaveId)||!scalar(saveEpoch))return null;
    return Object.freeze({format,edition,dawnRoomId,creekRoomId,orchardRoomId,worldSaveId,saveEpoch} as const);
  }catch{return null;}
}
const scopeOf=(c:OriginalDawnCreekOrchardOwnerChoice)=>'r2-own-dawn-creek-orchard-'+digest([
  namespace,regionSet,c.format,c.edition,ORIGINAL_DAWN_CREEK_ORCHARD_CREEK_MAP,ORIGINAL_DAWN_CREEK_ORCHARD_MAP,
  c.dawnRoomId,c.creekRoomId,c.orchardRoomId,c.worldSaveId,c.saveEpoch,
  'original-west-creek-chapter-north-first-return@1',
]);
export function originalDawnCreekOrchardCustodyScope(value:OriginalDawnCreekOrchardOwnerChoice):string|null{
  const c=parseOriginalDawnCreekOrchardOwnerChoice(value);
  return c?scopeOf(c):null;
}
const ownerBrand:unique symbol=Symbol('explicit original Dawn Creek Orchard owner');
export type OriginalDawnCreekOrchardOwner=Readonly<{[ownerBrand]:true}>;
type JourneyView=OriginalDawnCreekOrchardOwnerChoice&Readonly<{
  scope:string;ownerId:string;bindingDigest:string;origin:string;dawnMap:typeof ORIGINAL_DAWN_CREEK_ORCHARD_EDITION;
  creekMap:typeof ORIGINAL_DAWN_CREEK_ORCHARD_CREEK_MAP;
  orchardMap:typeof ORIGINAL_DAWN_CREEK_ORCHARD_MAP;
  current():boolean;observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  uses(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController):boolean;
}>;
const owners=new WeakMap<OriginalDawnCreekOrchardOwner,JourneyView>();
export function readOriginalDawnCreekOrchardOwner(owner:OriginalDawnCreekOrchardOwner):JourneyView|null{
  const v=owners.get(owner);
  return v?.current()===true?v:null;
}
export function selectOriginalDawnCreekOrchardOwner(value:OriginalDawnCreekOrchardOwnerChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession):OriginalDawnCreekOrchardOwner|null{
  try{
    const c=parseOriginalDawnCreekOrchardOwnerChoice(value);
    if(!c||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
    const scope=scopeOf(c),initial=accounts.inspectSession(session);
    if(initial?.session!=='authenticated'||initial.principal.issuer!==accounts.issuer||initial.principal.audience!==accounts.audience)
      return null;
    const grant=accounts.readCharacterCustody(scope,initial.principal);
    if(!grant||grant.scope!==scope||grant.role!=='owner'||grant.entitled!==true||!ownerKey(grant.actorId)||
       !samePrincipal(grant.principal,initial.principal))return null;
    const bindingDigest=digest(['native-dawn-creek-orchard@1',scope,c.format,c.dawnRoomId,c.creekRoomId,c.orchardRoomId,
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
      dawnMap:ORIGINAL_DAWN_CREEK_ORCHARD_EDITION,creekMap:ORIGINAL_DAWN_CREEK_ORCHARD_CREEK_MAP,orchardMap:ORIGINAL_DAWN_CREEK_ORCHARD_MAP,current,observeSameSession,
      uses:(a:LocalAccountAuthenticator,b:LocalAccountHttpController)=>a===accounts&&b===controller&&current(),
    }));
    return readOriginalDawnCreekOrchardOwner(owner)?owner:null;
  }catch{return null;}
}
