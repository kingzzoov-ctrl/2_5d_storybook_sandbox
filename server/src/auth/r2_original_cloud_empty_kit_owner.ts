/** Authentic owner selection for the original solo local Cloud empty kit only.
 * No registration, room opening, permission assignment or cross-edition reuse. */
import { createHash } from 'node:crypto';
import type { LocalAccountAuthenticator,LocalAccountObservation,LocalAccountPrincipal,LocalAuthSession } from './original_local_accounts.ts';
import type { LocalAccountHttpController } from './original_local_account_http.ts';
import { CLOUD_OWN_LOCAL_EDITION,CLOUD_OWN_LOCAL_VISIT,CLOUD_OWN_MAP_VERSION }
  from '../../../shared/types/r2_original_cloud_empty_kit_private_play.ts';
import { CLOUD_DOCK_CHAPTER,CLOUD_DOCK_MAP } from '../world/chapters/cloud_cable_isles_scene.ts';
import { CLOUD_OWN_EMPTY_KIT_ROOM_PREFIX } from '../world/r2_cloud_own_empty_kit_layout.ts';

export const CLOUD_OWN_EMPTY_KIT_NAMESPACE='storybook-r2';
export const CLOUD_OWN_EMPTY_KIT_REVISION='r2-region-content-set@1';
export const CLOUD_OWN_EMPTY_KIT_REGION=CLOUD_DOCK_CHAPTER;
const ownerBrand:unique symbol=Symbol('one original private selected Cloud account owner');
export type OriginalCloudOwnEmptyKitOwner=Readonly<{[ownerBrand]:true}>;
export type OriginalCloudOwnEmptyKitOwnerChoice=Readonly<{
  edition:typeof CLOUD_OWN_LOCAL_EDITION;roomId:string;worldSaveId:string;saveEpoch:string;
}>;
const actorKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const ownerKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
export const originalCloudOwnEmptyKitRoomId=(x:unknown):x is string=>
  typeof x==='string'&&x.startsWith(CLOUD_OWN_EMPTY_KIT_ROOM_PREFIX)&&
  /^[A-Za-z0-9._-]{1,88}$/.exec(x.slice(CLOUD_OWN_EMPTY_KIT_ROOM_PREFIX.length))?.[0]===x.slice(CLOUD_OWN_EMPTY_KIT_ROOM_PREFIX.length);
function fixedChoice(x:OriginalCloudOwnEmptyKitOwnerChoice){
  if(!x||typeof x!=='object'||x.edition!==CLOUD_OWN_LOCAL_EDITION||CLOUD_DOCK_MAP!==CLOUD_OWN_MAP_VERSION||
     !originalCloudOwnEmptyKitRoomId(x.roomId)||
     !ownerKey(x.worldSaveId)||!ownerKey(x.saveEpoch))return null;
  return Object.freeze({edition:CLOUD_OWN_LOCAL_EDITION,roomId:x.roomId,worldSaveId:x.worldSaveId,saveEpoch:x.saveEpoch,
    namespace:CLOUD_OWN_EMPTY_KIT_NAMESPACE,revision:CLOUD_OWN_EMPTY_KIT_REVISION,region:CLOUD_OWN_EMPTY_KIT_REGION,
    mapVersion:CLOUD_DOCK_MAP,visit:CLOUD_OWN_LOCAL_VISIT,entry:'windEntry' as const,home:'windDock' as const});
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function originalCloudOwnEmptyKitCustodyScope(choice:OriginalCloudOwnEmptyKitOwnerChoice):string|null{
  const d=fixedChoice(choice);
  return d===null?null:'r2-own-cloud-empty-kit-'+digest([d.edition,d.namespace,d.revision,d.region,d.mapVersion,
    d.roomId,d.worldSaveId,d.saveEpoch,d.visit,d.entry,d.home]);
}
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
type View=NonNullable<ReturnType<typeof fixedChoice>>&Readonly<{
  ownerId:string;scope:string;bindingDigest:string;origin:string;
  current():boolean;observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  uses(auth:LocalAccountAuthenticator,controller:LocalAccountHttpController):boolean;
}>;
const selected=new WeakMap<OriginalCloudOwnEmptyKitOwner,View>();
export function readOriginalCloudOwnEmptyKitOwner(owner:OriginalCloudOwnEmptyKitOwner):View|null{
  const v=selected.get(owner);
  return v?.current()===true?v:null;
}

/** Preflight is read-only; the opaque handle pins a pre-existing exact
 * authenticated, entitled owner binding, not a chosen actor id or cookie. */
export async function selectOriginalCloudOwnEmptyKitOwner(choice:OriginalCloudOwnEmptyKitOwnerChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession):Promise<OriginalCloudOwnEmptyKitOwner|null>{
  try{
    // Keep the shared SQLite/Room import path free of an eager Node SQLite
    // import. Only this explicit pre-file choice loads the genuine verifier.
    const [{isOriginalLocalAccountAuthenticator},{isLocalAccountControllerOf}]=await Promise.all([
      import('./original_local_accounts.ts'),import('./original_local_account_http.ts'),
    ]);
    const d=fixedChoice(choice),scope=originalCloudOwnEmptyKitCustodyScope(choice);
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
    return readOriginalCloudOwnEmptyKitOwner(owner)?owner:null;
  }catch{return null;}
}
