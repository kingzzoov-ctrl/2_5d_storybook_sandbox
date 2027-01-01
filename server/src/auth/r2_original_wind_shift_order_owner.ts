/** Exact existing-account entitlement for a distinct Windpass single-room selected file.
 * This grant is neither an old Wind preview/visit grant nor any public gate. */
import { createHash } from 'node:crypto';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAccountObservation,
  type LocalAccountPrincipal,type LocalAuthSession} from './original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from './original_local_account_http.ts';

export const ORIGINAL_WIND_SHIFT_ORDER_FORMAT='crimson-own-local-shift-order-v1' as const;
export const ORIGINAL_WIND_SHIFT_ORDER_EDITION='crimson-windpass-own-shift-order@1' as const;
export const ORIGINAL_WIND_SHIFT_ORDER_MAP='crimson-windpass-w8-passage@1' as const;
export const ORIGINAL_WIND_SHIFT_ORDER_APPOINTMENTS='wind-own-station-appointments@1' as const;
export const ORIGINAL_WIND_SHIFT_ORDER_FILE_BASENAME='windpass-own-shift-order.sqlite' as const;
const prefix='r2:wind-own-shift-order:';
const regionSet='r2-region-content-set@1',namespace='storybook-r2';
const scalar=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const ownerKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const room=(x:unknown,prefix:string):x is string=>typeof x==='string'&&x.startsWith(prefix)&&scalar(x.slice(prefix.length));
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
export type OriginalWindShiftOrderOwnerChoice=Readonly<{
  format:typeof ORIGINAL_WIND_SHIFT_ORDER_FORMAT;edition:typeof ORIGINAL_WIND_SHIFT_ORDER_EDITION;
  roomId:string;worldSaveId:string;saveEpoch:string;
}>;
const keys=['format','edition','roomId','worldSaveId','saveEpoch'] as const;
export function parseOriginalWindShiftOrderOwnerChoice(value:unknown):OriginalWindShiftOrderOwnerChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const d=Object.getOwnPropertyDescriptors(value);
    if(Reflect.ownKeys(d).length!==keys.length||keys.some(k=>!Object.hasOwn(d,k)||!Object.hasOwn(d[k],'value')))return null;
    const {format,edition,roomId,worldSaveId,saveEpoch}=Object.fromEntries(keys.map(k=>[k,d[k].value]));
    if(format!==ORIGINAL_WIND_SHIFT_ORDER_FORMAT||edition!==ORIGINAL_WIND_SHIFT_ORDER_EDITION||
       !room(roomId,prefix)||!scalar(worldSaveId)||!scalar(saveEpoch))return null;
    return Object.freeze({format,edition,roomId,worldSaveId,saveEpoch});
  }catch{return null;}
}
const scopeOf=(c:OriginalWindShiftOrderOwnerChoice)=>'r2-own-wind-shift-order-'+digest([
  namespace,regionSet,'crimson-windpass',c.format,c.edition,ORIGINAL_WIND_SHIFT_ORDER_MAP,c.roomId,c.worldSaveId,c.saveEpoch,
  'original-local-w0@1',ORIGINAL_WIND_SHIFT_ORDER_APPOINTMENTS,
]);
export function originalWindShiftOrderCustodyScope(value:OriginalWindShiftOrderOwnerChoice):string|null{
  const c=parseOriginalWindShiftOrderOwnerChoice(value);return c?scopeOf(c):null;
}
const ownerBrand:unique symbol=Symbol('explicit original Windpass own shift order owner');
export type OriginalWindShiftOrderOwner=Readonly<{[ownerBrand]:true}>;
type WindView=OriginalWindShiftOrderOwnerChoice&Readonly<{
  scope:string;ownerId:string;bindingDigest:string;origin:string;visit:0;
  mapVersion:typeof ORIGINAL_WIND_SHIFT_ORDER_MAP;appointmentVersion:typeof ORIGINAL_WIND_SHIFT_ORDER_APPOINTMENTS;
  current():boolean;observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  uses(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController):boolean;
}>;
const owners=new WeakMap<OriginalWindShiftOrderOwner,WindView>();
export function readOriginalWindShiftOrderOwner(owner:OriginalWindShiftOrderOwner):WindView|null{
  const v=owners.get(owner);
  return v?.current()===true?v:null;
}
export function selectOriginalWindShiftOrderOwner(value:OriginalWindShiftOrderOwnerChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession):OriginalWindShiftOrderOwner|null{
  try{
    const c=parseOriginalWindShiftOrderOwnerChoice(value);
    if(!c||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
    const scope=scopeOf(c),initial=accounts.inspectSession(session);
    if(initial?.session!=='authenticated'||initial.principal.issuer!==accounts.issuer||initial.principal.audience!==accounts.audience)
      return null;
    const grant=accounts.readCharacterCustody(scope,initial.principal);
    if(!grant||grant.scope!==scope||grant.role!=='owner'||grant.entitled!==true||!ownerKey(grant.actorId)||
       !samePrincipal(grant.principal,initial.principal))return null;
    const bindingDigest=digest(['native-wind-shift-order@1',scope,c.format,c.roomId,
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
      visit:0,mapVersion:ORIGINAL_WIND_SHIFT_ORDER_MAP,appointmentVersion:ORIGINAL_WIND_SHIFT_ORDER_APPOINTMENTS,current,observeSameSession,
      uses:(a:LocalAccountAuthenticator,b:LocalAccountHttpController)=>a===accounts&&b===controller&&current(),
    }));
    return readOriginalWindShiftOrderOwner(owner)?owner:null;
  }catch{return null;}
}
