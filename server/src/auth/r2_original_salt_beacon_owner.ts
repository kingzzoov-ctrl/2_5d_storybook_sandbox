/** Authentic owner selection for the original solo local Salt beacon only.
 * No registration, room opening, permission assignment or cross-edition reuse. */
import { createHash } from 'node:crypto';
import type { LocalAccountAuthenticator,LocalAccountObservation,LocalAccountPrincipal,LocalAuthSession } from './original_local_accounts.ts';
import type { LocalAccountHttpController } from './original_local_account_http.ts';
import { SALT_OWN_LOCAL_EDITION,SALT_OWN_LOCAL_VISIT } from '../../../shared/types/r2_original_salt_beacon_private_play.ts';
import { SALT_BEACON_STORY_MAP } from '../world/chapters/salt_tide_beacon_story_scene.ts';

export const SALT_OWN_BEACON_NAMESPACE='storybook-r2';
export const SALT_OWN_BEACON_REVISION='r2-region-content-set@1';
export const SALT_OWN_BEACON_REGION='salt-tide-strait';
const ownerBrand:unique symbol=Symbol('one original private selected Salt account owner');
export type OriginalSaltOwnBeaconOwner=Readonly<{[ownerBrand]:true}>;
export type OriginalSaltOwnBeaconOwnerChoice=Readonly<{
  edition:typeof SALT_OWN_LOCAL_EDITION;roomId:string;worldSaveId:string;saveEpoch:string;
}>;
const actorKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const ownerKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
export const originalSaltOwnBeaconRoomId=(x:unknown):x is string=>
  typeof x==='string'&&/^r2:salt-beacon-own:[A-Za-z0-9._-]{1,88}$/.exec(x)?.[0]===x;
function fixedChoice(x:OriginalSaltOwnBeaconOwnerChoice){
  if(!x||typeof x!=='object'||x.edition!==SALT_OWN_LOCAL_EDITION||!originalSaltOwnBeaconRoomId(x.roomId)||
     !ownerKey(x.worldSaveId)||!ownerKey(x.saveEpoch))return null;
  return Object.freeze({edition:SALT_OWN_LOCAL_EDITION,roomId:x.roomId,worldSaveId:x.worldSaveId,saveEpoch:x.saveEpoch,
    namespace:SALT_OWN_BEACON_NAMESPACE,revision:SALT_OWN_BEACON_REVISION,region:SALT_OWN_BEACON_REGION,
    mapVersion:SALT_BEACON_STORY_MAP,visit:SALT_OWN_LOCAL_VISIT});
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function originalSaltOwnBeaconCustodyScope(choice:OriginalSaltOwnBeaconOwnerChoice):string|null{
  const d=fixedChoice(choice);
  return d===null?null:'r2-own-salt-beacon-'+digest([d.edition,d.namespace,d.revision,d.region,d.mapVersion,
    d.roomId,d.worldSaveId,d.saveEpoch,d.visit]);
}
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
type View=NonNullable<ReturnType<typeof fixedChoice>>&Readonly<{
  ownerId:string;scope:string;bindingDigest:string;origin:string;
  current():boolean;observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  uses(auth:LocalAccountAuthenticator,controller:LocalAccountHttpController):boolean;
}>;
const selected=new WeakMap<OriginalSaltOwnBeaconOwner,View>();
export function readOriginalSaltOwnBeaconOwner(owner:OriginalSaltOwnBeaconOwner):View|null{
  const v=selected.get(owner);
  return v?.current()===true?v:null;
}

/** Preflight is read-only; the opaque handle pins a pre-existing exact
 * authenticated, entitled owner binding, not a chosen actor id or cookie. */
export async function selectOriginalSaltOwnBeaconOwner(choice:OriginalSaltOwnBeaconOwnerChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession):Promise<OriginalSaltOwnBeaconOwner|null>{
  try{
    // Keep the shared SQLite/Room import path free of an eager Node SQLite
    // import. Only this explicit pre-file choice loads the genuine verifier.
    const [{isOriginalLocalAccountAuthenticator},{isLocalAccountControllerOf}]=await Promise.all([
      import('./original_local_accounts.ts'),import('./original_local_account_http.ts'),
    ]);
    const d=fixedChoice(choice),scope=originalSaltOwnBeaconCustodyScope(choice);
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
    return readOriginalSaltOwnBeaconOwner(owner)?owner:null;
  }catch{return null;}
}
