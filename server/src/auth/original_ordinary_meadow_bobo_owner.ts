/** Existing scoped local account custody, not registration or grant. */
import { createHash } from 'node:crypto';
import type { LocalAuthSession,LocalAccountAuthenticator } from './original_local_accounts.ts';
import { isOriginalLocalAccountAuthenticator } from './original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from './original_local_account_http.ts';
import { MEADOW_BOBO_EDITION,exactGrowthObject,isGrowthRef } from '../../../shared/types/v1_original_meadow_bobo.ts';
export const MEADOW_BOBO_FILE_BASENAME='own-meadow-bobo.sqlite';
export const MEADOW_BOBO_FORMAT='v1-original-meadow-bobo-cold-v1' as const;
export const growthSelectorKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.exec(v)?.[0]===v;
export const growthCutDigest=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
export const meadowBoboSha256=(x:Uint8Array|string)=>createHash('sha256').update(x).digest('hex');
export function originalMeadowBoboCustodyScope(worldSaveId:string,saveEpoch:string):string|null{
  return growthSelectorKey(worldSaveId)&&growthSelectorKey(saveEpoch)&&worldSaveId!==saveEpoch?
    'ordinary-own-meadow-bobo:'+meadowBoboSha256(JSON.stringify([MEADOW_BOBO_EDITION,worldSaveId,saveEpoch])):null;
}
export type MeadowBoboTerminalReceipt=Readonly<{format:typeof MEADOW_BOBO_FORMAT;edition:typeof MEADOW_BOBO_EDITION;roomId:'play';
  worldSaveId:string;saveEpoch:string;installation:string;frame:number;cutDigest:string}>;
export function parseMeadowBoboTerminalReceipt(v:unknown):MeadowBoboTerminalReceipt|null{
  if(!exactGrowthObject(v,['format','edition','roomId','worldSaveId','saveEpoch','installation','frame','cutDigest'])||
     v.format!==MEADOW_BOBO_FORMAT||v.edition!==MEADOW_BOBO_EDITION||v.roomId!=='play'||
     !growthSelectorKey(v.worldSaveId)||!growthSelectorKey(v.saveEpoch)||!originalMeadowBoboCustodyScope(v.worldSaveId,v.saveEpoch)||
     !isGrowthRef(v.installation)||typeof v.frame!=='number'||!Number.isSafeInteger(v.frame)||v.frame<0||Object.is(v.frame,-0)||
     !growthCutDigest(v.cutDigest))return null;
  return Object.freeze({format:MEADOW_BOBO_FORMAT,edition:MEADOW_BOBO_EDITION,roomId:'play',
    worldSaveId:v.worldSaveId,saveEpoch:v.saveEpoch,installation:v.installation,frame:v.frame,cutDigest:v.cutDigest});
}
export function pinOriginalMeadowBoboOwner(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,
    selection:LocalAuthSession,scope:string){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
  function observe(session:LocalAuthSession){
    const a=accounts.inspectSession(session),g=a?.session==='authenticated'&&accounts.readCharacterCustody(scope,a.principal);
    const b=g&&accounts.inspectSession(session);
    return a?.session==='authenticated'&&g&&b&&b.session==='authenticated'&&g.scope===scope&&g.role==='owner'&&g.entitled===true&&
      a.principal.issuer===accounts.issuer&&a.principal.audience===accounts.audience&&
      a.principal.issuer===g.principal.issuer&&a.principal.audience===g.principal.audience&&a.principal.subject===g.principal.subject&&
      a.principal.issuer===b.principal.issuer&&a.principal.audience===b.principal.audience&&a.principal.subject===b.principal.subject&&
      a.loginGeneration===b.loginGeneration&&a.entitlementRevision===b.entitlementRevision?Object.freeze({a,g}):null;
  }
  const selected=observe(selection);
  if(!selected)return null;
  return Object.freeze({ownerId:selected.g.actorId,custody:selected.g,observe(session:LocalAuthSession){
    try{
      const v=observe(session);
      return v&&v.g.actorId===selected.g.actorId&&v.g.binding===selected.g.binding&&
        v.a.principal.issuer===selected.a.principal.issuer&&v.a.principal.audience===selected.a.principal.audience&&
        v.a.principal.subject===selected.a.principal.subject&&v.a.loginGeneration===selected.a.loginGeneration&&
        v.a.entitlementRevision===selected.a.entitlementRevision?v:null;
    }catch{return null;}
  }});
}
