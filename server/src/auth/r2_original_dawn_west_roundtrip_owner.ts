/** Authority for one explicitly selected, owner-only Dawn–Creek pair.
 * A pair grant is not an old Dawn grant, a public gate, or a provisioning API. */
import { createHash } from 'node:crypto';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAccountObservation,
  type LocalAccountPrincipal,type LocalAuthSession} from './original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from './original_local_account_http.ts';

export const ORIGINAL_DAWN_WEST_FORMAT='two-waterlines-postal-bookmark-west-roundtrip-v1' as const;
export const ORIGINAL_DAWN_WEST_EDITION='dawn-town-two-waterlines@1' as const;
export const ORIGINAL_DAWN_WEST_CREEK_MAP='creek-bay-graybox@2' as const;
export const ORIGINAL_DAWN_WEST_FILE_BASENAME='dawn-own-west-roundtrip.sqlite' as const;
const dawnPrefix='r2:dawn-own-two-waterlines:',creekPrefix='r2:creek-own-west-roundtrip:';
const regionSet='r2-region-content-set@1',namespace='storybook-r2';
const scalar=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const ownerKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const room=(x:unknown,prefix:string):x is string=>typeof x==='string'&&x.startsWith(prefix)&&scalar(x.slice(prefix.length));
const digest=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>
  a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;
export type OriginalDawnWestRoundtripOwnerChoice=Readonly<{
  format:typeof ORIGINAL_DAWN_WEST_FORMAT;edition:typeof ORIGINAL_DAWN_WEST_EDITION;
  dawnRoomId:string;creekRoomId:string;worldSaveId:string;saveEpoch:string;
}>;
const keys=['format','edition','dawnRoomId','creekRoomId','worldSaveId','saveEpoch'] as const;
export function parseOriginalDawnWestRoundtripOwnerChoice(value:unknown):OriginalDawnWestRoundtripOwnerChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const descriptors=Object.getOwnPropertyDescriptors(value);
    if(Reflect.ownKeys(descriptors).length!==keys.length||
      keys.some(k=>!Object.hasOwn(descriptors,k)||!Object.hasOwn(descriptors[k],'value')))return null;
    const format=descriptors.format.value,edition=descriptors.edition.value,
      dawnRoomId=descriptors.dawnRoomId.value,creekRoomId=descriptors.creekRoomId.value,
      worldSaveId=descriptors.worldSaveId.value,saveEpoch=descriptors.saveEpoch.value;
    if(format!==ORIGINAL_DAWN_WEST_FORMAT||edition!==ORIGINAL_DAWN_WEST_EDITION||
       !room(dawnRoomId,dawnPrefix)||!room(creekRoomId,creekPrefix)||dawnRoomId===creekRoomId||
       !scalar(worldSaveId)||!scalar(saveEpoch))return null;
    return Object.freeze({format,edition,dawnRoomId,creekRoomId,worldSaveId,saveEpoch} as const);
  }catch{return null;}
}
const scopeOf=(c:OriginalDawnWestRoundtripOwnerChoice)=>'r2-own-dawn-west-roundtrip-'+digest([
  namespace,regionSet,c.format,c.edition,ORIGINAL_DAWN_WEST_CREEK_MAP,
  c.dawnRoomId,c.creekRoomId,c.worldSaveId,c.saveEpoch,'original-west-first-return',0,1,2,
]);
export function originalDawnWestRoundtripCustodyScope(value:OriginalDawnWestRoundtripOwnerChoice):string|null{
  const c=parseOriginalDawnWestRoundtripOwnerChoice(value);
  return c?scopeOf(c):null;
}
const ownerBrand:unique symbol=Symbol('explicit original Dawn WEST paired owner');
export type OriginalDawnWestRoundtripOwner=Readonly<{[ownerBrand]:true}>;
type PairView=OriginalDawnWestRoundtripOwnerChoice&Readonly<{
  scope:string;ownerId:string;bindingDigest:string;origin:string;dawnMap:typeof ORIGINAL_DAWN_WEST_EDITION;
  creekMap:typeof ORIGINAL_DAWN_WEST_CREEK_MAP;
  current():boolean;observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  uses(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController):boolean;
}>;
const owners=new WeakMap<OriginalDawnWestRoundtripOwner,PairView>();
export function readOriginalDawnWestRoundtripOwner(owner:OriginalDawnWestRoundtripOwner):PairView|null{
  const v=owners.get(owner);
  return v?.current()===true?v:null;
}
export function selectOriginalDawnWestRoundtripOwner(value:OriginalDawnWestRoundtripOwnerChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession):OriginalDawnWestRoundtripOwner|null{
  try{
    const c=parseOriginalDawnWestRoundtripOwnerChoice(value);
    if(!c||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
    const scope=scopeOf(c),initial=accounts.inspectSession(session);
    if(initial?.session!=='authenticated'||initial.principal.issuer!==accounts.issuer||initial.principal.audience!==accounts.audience)
      return null;
    const grant=accounts.readCharacterCustody(scope,initial.principal);
    if(!grant||grant.scope!==scope||grant.role!=='owner'||grant.entitled!==true||!ownerKey(grant.actorId)||
       !samePrincipal(grant.principal,initial.principal))return null;
    const bindingDigest=digest(['native-dawn-west-pair@1',scope,c.format,c.dawnRoomId,c.creekRoomId,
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
      dawnMap:ORIGINAL_DAWN_WEST_EDITION,creekMap:ORIGINAL_DAWN_WEST_CREEK_MAP,current,observeSameSession,
      uses:(a:LocalAccountAuthenticator,b:LocalAccountHttpController)=>a===accounts&&b===controller&&current(),
    }));
    return readOriginalDawnWestRoundtripOwner(owner)?owner:null;
  }catch{return null;}
}
