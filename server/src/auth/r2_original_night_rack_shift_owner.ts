/** Authentic owner selection for the original solo local Night Kiln rack shift only.
 * No registration, room opening, permission assignment or cross-edition reuse. */
import { createHash } from 'node:crypto';
import type { LocalAccountAuthenticator,LocalAccountObservation,LocalAccountPrincipal,LocalAuthSession } from './original_local_accounts.ts';
import type { LocalAccountHttpController } from './original_local_account_http.ts';
import { NIGHT_OWN_LOCAL_EDITION,NIGHT_OWN_LOCAL_VISIT,NIGHT_OWN_MAP_VERSION }
  from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import { NIGHT_OWN_RACK_SHIFT_CHAPTER,NIGHT_OWN_RACK_SHIFT_MAP,NIGHT_OWN_RACK_SHIFT_ROOM_PREFIX }
  from '../world/r2_night_own_rack_shift_layout.ts';

export const NIGHT_OWN_RACK_SHIFT_NAMESPACE='storybook-r2';
export const NIGHT_OWN_RACK_SHIFT_REVISION='r2-region-content-set@1';
export const NIGHT_OWN_RACK_SHIFT_REGION=NIGHT_OWN_RACK_SHIFT_CHAPTER;
const ownerBrand:unique symbol=Symbol('one original private selected Night Kiln account owner');
export type OriginalNightOwnRackShiftOwner=Readonly<{[ownerBrand]:true}>;
export type OriginalNightOwnRackShiftOwnerChoice=Readonly<{
  edition:typeof NIGHT_OWN_LOCAL_EDITION;roomId:string;worldSaveId:string;saveEpoch:string;
}>;
const actorKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const ownerKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
export const originalNightOwnRackShiftRoomId=(x:unknown):x is string=>
  typeof x==='string'&&x.startsWith(NIGHT_OWN_RACK_SHIFT_ROOM_PREFIX)&&
  /^[A-Za-z0-9._-]{1,88}$/.exec(x.slice(NIGHT_OWN_RACK_SHIFT_ROOM_PREFIX.length))?.[0]===x.slice(NIGHT_OWN_RACK_SHIFT_ROOM_PREFIX.length);
function fixedChoice(x:OriginalNightOwnRackShiftOwnerChoice){
  if(!x||typeof x!=='object'||x.edition!==NIGHT_OWN_LOCAL_EDITION||NIGHT_OWN_RACK_SHIFT_MAP!==NIGHT_OWN_MAP_VERSION||
     !originalNightOwnRackShiftRoomId(x.roomId)||
     !ownerKey(x.worldSaveId)||!ownerKey(x.saveEpoch))return null;
  return Object.freeze({edition:NIGHT_OWN_LOCAL_EDITION,roomId:x.roomId,worldSaveId:x.worldSaveId,saveEpoch:x.saveEpoch,
    namespace:NIGHT_OWN_RACK_SHIFT_NAMESPACE,revision:NIGHT_OWN_RACK_SHIFT_REVISION,region:NIGHT_OWN_RACK_SHIFT_REGION,
    mapVersion:NIGHT_OWN_RACK_SHIFT_MAP,visit:NIGHT_OWN_LOCAL_VISIT,entry:'creek' as const,home:'K2' as const});
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function originalNightOwnRackShiftCustodyScope(choice:OriginalNightOwnRackShiftOwnerChoice):string|null{
  const d=fixedChoice(choice);
  return d===null?null:'r2-own-night-rack-shift-'+digest([d.edition,d.namespace,d.revision,d.region,d.mapVersion,
    d.roomId,d.worldSaveId,d.saveEpoch,d.visit,d.entry,d.home]);
}
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
type View=NonNullable<ReturnType<typeof fixedChoice>>&Readonly<{
  ownerId:string;scope:string;bindingDigest:string;origin:string;
  current():boolean;observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  uses(auth:LocalAccountAuthenticator,controller:LocalAccountHttpController):boolean;
}>;
const selected=new WeakMap<OriginalNightOwnRackShiftOwner,View>();
export function readOriginalNightOwnRackShiftOwner(owner:OriginalNightOwnRackShiftOwner):View|null{
  const v=selected.get(owner);
  return v?.current()===true?v:null;
}

/** Preflight is read-only; the opaque handle pins a pre-existing exact
 * authenticated, entitled owner binding, not a chosen actor id or cookie. */
export async function selectOriginalNightOwnRackShiftOwner(choice:OriginalNightOwnRackShiftOwnerChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession):Promise<OriginalNightOwnRackShiftOwner|null>{
  try{
    // Keep the shared SQLite/Room import path free of an eager Node SQLite
    // import. Only this explicit pre-file choice loads the genuine verifier.
    const [{isOriginalLocalAccountAuthenticator},{isLocalAccountControllerOf}]=await Promise.all([
      import('./original_local_accounts.ts'),import('./original_local_account_http.ts'),
    ]);
    const d=fixedChoice(choice),scope=originalNightOwnRackShiftCustodyScope(choice);
    if(!d||!scope||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
    const initial=accounts.inspectSession(session);
    if(!initial||initial.session!=='authenticated'||initial.principal.issuer!==accounts.issuer||
       initial.principal.audience!==accounts.audience)return null;
    const cap=accounts.readCharacterCustody(scope,initial.principal);
    if(!cap||cap.scope!==scope||cap.role!=='owner'||!cap.entitled||!actorKey(cap.actorId)||
       !samePrincipal(cap.principal,initial.principal))return null;
    const bindingDigest=digest([d.edition,scope,cap.principal.issuer,cap.principal.audience,cap.principal.subject,cap.binding,cap.actorId]);
    const observeSameSession=(s:LocalAuthSession):LocalAccountObservation|null=>{
      if(s!==session||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
      try{
        const current=accounts.inspectSession(s);
        if(!current||current.session!=='authenticated'||current.loginGeneration!==initial.loginGeneration||
           current.entitlementRevision!==initial.entitlementRevision||!samePrincipal(current.principal,initial.principal))return null;
        const custody=accounts.readCharacterCustody(scope,current.principal),again=accounts.inspectSession(s);
        return custody?.scope===scope&&custody.actorId===cap.actorId&&custody.binding===cap.binding&&custody.role==='owner'&&
          custody.entitled===true&&samePrincipal(custody.principal,initial.principal)&&again?.session==='authenticated'&&
          again.loginGeneration===current.loginGeneration&&again.entitlementRevision===current.entitlementRevision&&
          samePrincipal(again.principal,current.principal)?current:null;
      }catch{return null;}
    };
    const current=()=>observeSameSession(session)!==null;
    if(!current())return null;
    const owner=Object.freeze({[ownerBrand]:true as const});
    selected.set(owner,Object.freeze({...d,ownerId:cap.actorId,scope,bindingDigest,origin:accounts.origin,current,observeSameSession,
      uses:(a:LocalAccountAuthenticator,b:LocalAccountHttpController)=>a===accounts&&b===controller&&current()}));
    return readOriginalNightOwnRackShiftOwner(owner)?owner:null;
  }catch{return null;}
}
