/** Lexical existing-account authority for one explicit @3 operator choice.
 * The actual control transport is constructed here; no caller-supplied peer
 * verifier is trusted. Neither this module nor the control wire can provision
 * a grant or open a native file. */
import { isAbsolute } from 'node:path';
import { DAWN_OWN_BOOKMARK_FORMAT } from '../../../shared/types/r2_original_dawn_two_waterlines_private_play.ts';
import { DAWN_TWO_WATERLINES_EDITION,originalDawnTwoWaterlinesCustodyScope,
  type OriginalDawnTwoWaterlinesOwnerChoice } from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,
  type LocalAccountPrincipal,type LocalAuthSession } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';
import { ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease } from './original_owned_private_https.ts';

export type DawnBookmarkOperatorTerminalReceipt=Readonly<{
  format:typeof DAWN_OWN_BOOKMARK_FORMAT;edition:typeof DAWN_TWO_WATERLINES_EDITION;
  worldSaveId:string;saveEpoch:string;installation:string;physicalDigest:string;
  terminalChecksum:string;frame:number;tick:number;
}>;
export type DawnBookmarkOperatorChoice=OriginalDawnTwoWaterlinesOwnerChoice&Readonly<{
  path:string;format:typeof DAWN_OWN_BOOKMARK_FORMAT;
}&({mode:'create';displayName:string}|{mode:'reopen';previousTerminal:DawnBookmarkOperatorTerminalReceipt})>;

const receiptKeys=['format','edition','worldSaveId','saveEpoch','installation','physicalDigest','terminalChecksum','frame','tick'] as const;
const choiceKeys=['format','edition','roomId','worldSaveId','saveEpoch','path','mode'] as const;
const scalar=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{64}$/.exec(x)?.[0]===x;
const uuid=(x:unknown):x is string=>typeof x==='string'&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(x)?.[0]===x;
const wholeFrame=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&
  x>=0&&x<=0xffffffff&&!Object.is(x,-0);
function data(x:unknown):Record<string,unknown>|null{
  if(!x||typeof x!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(x)))return null;
  const d=Object.getOwnPropertyDescriptors(x) as Record<string,PropertyDescriptor>;
  const keys=Reflect.ownKeys(d);
  if(keys.length>receiptKeys.length||!keys.every(k=>typeof k==='string'&&Object.hasOwn(d[k],'value')))return null;
  return Object.fromEntries(keys.map(k=>[k,d[k as string].value]));
}
const exact=(x:Record<string,unknown>,keys:readonly string[])=>Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function parseDawnBookmarkOperatorTerminalReceipt(value:unknown):DawnBookmarkOperatorTerminalReceipt|null{
  try{
    const x=data(value);
    if(!x||!exact(x,receiptKeys)||x.format!==DAWN_OWN_BOOKMARK_FORMAT||x.edition!==DAWN_TWO_WATERLINES_EDITION||
       !scalar(x.worldSaveId)||!scalar(x.saveEpoch)||!uuid(x.installation)||!hex(x.physicalDigest)||
       !hex(x.terminalChecksum)||!wholeFrame(x.frame)||!wholeFrame(x.tick)||x.tick!==x.frame)return null;
    return Object.freeze({format:x.format,edition:x.edition,worldSaveId:x.worldSaveId,saveEpoch:x.saveEpoch,
      installation:x.installation,physicalDigest:x.physicalDigest,terminalChecksum:x.terminalChecksum,frame:x.frame,tick:x.tick} as const);
  }catch{return null;}
}
export function parseDawnBookmarkOperatorChoice(x:unknown):DawnBookmarkOperatorChoice|null{
  try{
    const d=data(x);
    if(!d)return null;
    const create=exact(d,[...choiceKeys,'displayName']),reopen=exact(d,[...choiceKeys,'previousTerminal']);
    if(!create&&!reopen)return null;
    // Inspect a primitive data snapshot rather than calling arbitrary property accessors.
    const {format,edition,roomId,worldSaveId,saveEpoch,path,mode}=d;
    if(format!==DAWN_OWN_BOOKMARK_FORMAT||edition!==DAWN_TWO_WATERLINES_EDITION||typeof roomId!=='string'||
       !scalar(worldSaveId)||!scalar(saveEpoch)||typeof path!=='string'||path.length>4096||
       /[\u0000-\u001f\u007f]/u.test(path)||!isAbsolute(path)||
       originalDawnTwoWaterlinesCustodyScope({edition,roomId,worldSaveId,saveEpoch})===null)return null;
    const head={format,edition,roomId,worldSaveId,saveEpoch,path} as const;
    if(create&&mode==='create'){
      const displayName=d.displayName;
      if(typeof displayName!=='string'||!displayName||displayName.length>120||displayName.trim()!==displayName||
         /[\u0000-\u001f\u007f]/u.test(displayName)||Buffer.from(displayName,'utf8').toString('utf8')!==displayName)return null;
      return Object.freeze({...head,mode,displayName} as const);
    }
    if(reopen&&mode==='reopen'){
      const previousTerminal=parseDawnBookmarkOperatorTerminalReceipt(d.previousTerminal);
      if(!previousTerminal||previousTerminal.worldSaveId!==worldSaveId||previousTerminal.saveEpoch!==saveEpoch)return null;
      return Object.freeze({...head,mode,previousTerminal} as const);
    }
    return null;
  }catch{return null;}
}
const selectionBrand:unique symbol=Symbol('Dawn actual operator control choice');
const constructionBrand:unique symbol=Symbol('Dawn same-control native construction');
export type DawnBookmarkOperatorSelection=Readonly<{[selectionBrand]:true}>;
export type DawnBookmarkOperatorConstruction=Readonly<{[constructionBrand]:true}>;
type Context=Readonly<{
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  choice:DawnBookmarkOperatorChoice;
  current():boolean;
}>;
type ConstructionState={context:Context;state:'pending'|'completed'|'failed';possiblyTouched:boolean};
const selections=new WeakMap<DawnBookmarkOperatorSelection,Context>();
const constructions=new WeakMap<DawnBookmarkOperatorConstruction,ConstructionState>();
const samePrincipal=(a:LocalAccountPrincipal,b:LocalAccountPrincipal)=>a.issuer===b.issuer&&a.audience===b.audience&&a.subject===b.subject;

/** Wrapper binds this exact parser to its one control route. After the real
 * accepted peer manually confirms the wrapper's one-use nonce, it can ask
 * this origin and carrier for a choice; a browser has no inputs for identity,
 * file path, prior terminal receipt, format or grant. */
export function prepareDawnBookmarkOperatorControlSelection(accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,route:Readonly<{origin:string;path:string}>){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Private Dawn operator requires current real local accounts');
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let confirmed=false;
  return Object.freeze({transport,confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown){
    if(confirmed)return null;
    try{
      const choice=parseDawnBookmarkOperatorChoice(value),session=peer.session;
      const currentPeer=()=>transport.ownsCurrentPeer(peer)&&ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical);
      if(!choice||!currentPeer())return null;
      const scope=originalDawnTwoWaterlinesCustodyScope({edition:choice.edition,roomId:choice.roomId,
        worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch});
      const first=accounts.inspectSession(session);
      if(!scope||first?.session!=='authenticated'||first.principal.issuer!==accounts.issuer||
         first.principal.audience!==accounts.audience)return null;
      const grant=accounts.readCharacterCustody(scope,first.principal);
      if(!grant||grant.scope!==scope||grant.role!=='owner'||!grant.entitled||
         !samePrincipal(grant.principal,first.principal))return null;
      const current=()=>{
        try{
          if(!currentPeer())return false;
          const a=accounts.inspectSession(session);
          if(a?.session!=='authenticated'||!samePrincipal(a.principal,first.principal)||
             a.loginGeneration!==first.loginGeneration||a.entitlementRevision!==first.entitlementRevision)return false;
          const b=accounts.readCharacterCustody(scope,a.principal),end=accounts.inspectSession(session);
          return b?.scope===scope&&b.role==='owner'&&b.entitled&&b.actorId===grant.actorId&&b.binding===grant.binding&&
            samePrincipal(b.principal,first.principal)&&end?.session==='authenticated'&&samePrincipal(end.principal,first.principal)&&
            end.loginGeneration===first.loginGeneration&&end.entitlementRevision===first.entitlementRevision&&currentPeer();
        }catch{return false;}
      };
      if(!current())return null;
      const handle=Object.freeze({[selectionBrand]:true as const});
      selections.set(handle,Object.freeze({accounts,controller,session,choice,current}));
      confirmed=true;return handle;
    }catch{return null;}
  }});
}
/** App-only one-use handoff; also burns a known stale token on refusal. */
export function consumeDawnBookmarkOperatorSelection(selection:DawnBookmarkOperatorSelection){
  const context=selections.get(selection);
  if(!context)return null;
  selections.delete(selection);
  if(!context.current())return null;
  const construction=Object.freeze({[constructionBrand]:true as const});
  constructions.set(construction,{context,state:'pending',possiblyTouched:false});
  return Object.freeze({...context,construction});
}
export function currentDawnBookmarkOperatorConstruction(construction:DawnBookmarkOperatorConstruction){
  const x=constructions.get(construction);
  return x?.state==='pending'&&x.context.current();
}
export function readDawnBookmarkOperatorPreviousTerminal(construction:DawnBookmarkOperatorConstruction){
  const x=constructions.get(construction);
  return x?.context.choice.mode==='reopen'?x.context.choice.previousTerminal:null;
}
export function noteDawnBookmarkOperatorNativeTouch(construction:DawnBookmarkOperatorConstruction):boolean{
  const x=constructions.get(construction);
  if(!x||x.state!=='pending'||!x.context.current())return false;
  x.possiblyTouched=true;return true;
}
export function didDawnBookmarkOperatorPossiblyTouch(construction:DawnBookmarkOperatorConstruction):boolean{
  return constructions.get(construction)?.possiblyTouched===true;
}
export function completeDawnBookmarkOperatorConstruction(construction:DawnBookmarkOperatorConstruction):boolean{
  const x=constructions.get(construction);
  if(!x||x.state!=='pending'||!x.possiblyTouched||!x.context.current())return false;
  x.state='completed';return true;
}
export function completedDawnBookmarkOperatorConstruction(construction:DawnBookmarkOperatorConstruction):boolean{
  return constructions.get(construction)?.state==='completed';
}
export function failDawnBookmarkOperatorConstruction(construction:DawnBookmarkOperatorConstruction):void{
  const x=constructions.get(construction);
  if(x?.state==='pending')x.state='failed';
}
