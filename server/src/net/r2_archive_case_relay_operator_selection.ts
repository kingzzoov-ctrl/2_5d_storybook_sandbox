/** One genuine existing-account, carrier-confirmed selection for the
 * explicit Clockwork Archive case relay file. This is a control token, never a game turn or grant. */
import {Buffer} from 'node:buffer';
import {basename,isAbsolute,normalize} from 'node:path';
import {
  ORIGINAL_ARCHIVE_CASE_RELAY_FILE_BASENAME, ORIGINAL_ARCHIVE_CASE_RELAY_MAP, parseOriginalArchiveCaseRelayOwnerChoice,
  readOriginalArchiveCaseRelayOwner,selectOriginalArchiveCaseRelayOwner,
  type OriginalArchiveCaseRelayOwner,type OriginalArchiveCaseRelayOwnerChoice,
} from '../auth/r2_original_archive_case_relay_owner.ts';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession}
  from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {parseArchiveCaseRelayTerminalReceipt,type ArchiveCaseRelayTerminalReceipt,type ArchiveCaseRelayFileChoice}
  from '../db/r2_original_archive_case_relay_private_file.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease} from './original_owned_private_https.ts';

export type ArchiveCaseRelayOperatorChoice=OriginalArchiveCaseRelayOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';previousTerminal:ArchiveCaseRelayTerminalReceipt}
)>;
const choiceKeys=['format','edition','roomId','worldSaveId','saveEpoch','path','mode'] as const;
export function parseArchiveCaseRelayOperatorChoice(value:unknown):ArchiveCaseRelayOperatorChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const d=Object.getOwnPropertyDescriptors(value),all=Reflect.ownKeys(d);
    if(all.length!==choiceKeys.length+1||all.some(k=>typeof k!=='string'||
       !Object.hasOwn(d[k],'value'))||choiceKeys.some(k=>!Object.hasOwn(d,k)))return null;
    const p=(k:typeof choiceKeys[number])=>d[k].value,
      identity=parseOriginalArchiveCaseRelayOwnerChoice({
        format:p('format'),edition:p('edition'),roomId:p('roomId'),
        worldSaveId:p('worldSaveId'),saveEpoch:p('saveEpoch'),
      });
    const path:unknown=p('path'),mode:unknown=p('mode');
    if(!identity||typeof path!=='string'||path.length>4096||!isAbsolute(path)||normalize(path)!==path||
       basename(path)!==ORIGINAL_ARCHIVE_CASE_RELAY_FILE_BASENAME||/[\u0000-\u001f\u007f]/u.test(path))return null;
    if(mode==='create'&&Object.hasOwn(d,'displayName')){
      const displayName:unknown=d.displayName.value;
      if(typeof displayName!=='string'||displayName.length<1||displayName.length>120||
         displayName.trim()!==displayName||/[\u0000-\u001f\u007f]/u.test(displayName)||
         Buffer.from(displayName,'utf8').toString('utf8')!==displayName)return null;
      return Object.freeze({...identity,path,mode,displayName} as const);
    }
    if(mode==='reopen'&&Object.hasOwn(d,'previousTerminal')){
      const previousTerminal=parseArchiveCaseRelayTerminalReceipt(d.previousTerminal.value);
      if(!previousTerminal||previousTerminal.format!==identity.format||previousTerminal.edition!==identity.edition||
         previousTerminal.roomId!==identity.roomId||previousTerminal.mapVersion!==ORIGINAL_ARCHIVE_CASE_RELAY_MAP||
         previousTerminal.worldSaveId!==identity.worldSaveId||previousTerminal.saveEpoch!==identity.saveEpoch)return null;
      return Object.freeze({...identity,path,mode,previousTerminal} as const);
    }
    return null;
  }catch{return null;}
}
const selectedBrand:unique symbol=Symbol('verified Clockwork Archive case relay operator control selection');
export type ArchiveCaseRelayOperatorSelection=Readonly<{[selectedBrand]:true}>;
const constructionBrand:unique symbol=Symbol('actual Clockwork Archive case relay mode file construction');
export type ArchiveCaseRelayOperatorConstruction=Readonly<{[constructionBrand]:true}>;
type Context=Readonly<{
  choice:ArchiveCaseRelayOperatorChoice;owner:OriginalArchiveCaseRelayOwner;
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  current():boolean;
}>;
const selections=new WeakMap<ArchiveCaseRelayOperatorSelection,Context>();
const constructing=new WeakMap<ArchiveCaseRelayOperatorConstruction,{
  context:Context;fileChoice:ArchiveCaseRelayFileChoice;view:Readonly<{current():boolean;markTouched():boolean}>;phase:'selecting'|'complete'|'held';touched:boolean;
}>();
export function prepareArchiveCaseRelayControlSelection(accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,route:Readonly<{origin:string;path:string}>){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Clockwork Archive case relay control requires actual original account authority');
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let consumed=false;
  return Object.freeze({transport,confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown){
    if(consumed)return null;
    try{
      const choice=parseArchiveCaseRelayOperatorChoice(value);
      const peerCurrent=()=>transport.ownsCurrentPeer(peer)&&
        ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical);
      if(!choice||!peerCurrent())return null;
      const identity=parseOriginalArchiveCaseRelayOwnerChoice({
        format:choice.format,edition:choice.edition,roomId:choice.roomId,
        worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch,
      });
      if(!identity)return null;
      const session=peer.session,owner=selectOriginalArchiveCaseRelayOwner(identity,accounts,controller,session);
      const view=owner&&readOriginalArchiveCaseRelayOwner(owner);
      if(!owner||!view)return null;
      const current=()=>peerCurrent()&&readOriginalArchiveCaseRelayOwner(owner)===view&&
        view.uses(accounts,controller)&&view.observeSameSession(session)!==null&&peerCurrent();
      if(!current())return null;
      const handle=Object.freeze({[selectedBrand]:true as const});
      selections.set(handle,Object.freeze({choice,owner,accounts,controller,session,current}));
      consumed=true;return handle;
    }catch{return null;}
  }});
}
export function consumeArchiveCaseRelayOperatorSelection(handle:ArchiveCaseRelayOperatorSelection){
  const c=selections.get(handle);
  if(!c)return null;
  selections.delete(handle);
  if(!c.current())return null;
  const construction=Object.freeze({[constructionBrand]:true as const});
  const fileChoice:ArchiveCaseRelayFileChoice=Object.freeze(c.choice.mode==='create'?
    {path:c.choice.path,mode:'create' as const,displayName:c.choice.displayName,nowMs:Date.now()}:
    {path:c.choice.path,mode:'reopen' as const,previousTerminal:c.choice.previousTerminal});
  const view=Object.freeze({current:()=>currentArchiveCaseRelayOperatorConstruction(construction),
    markTouched:()=>markArchiveCaseRelayOperatorFileTouched(construction)});
  constructing.set(construction,{context:c,fileChoice,view,phase:'selecting',touched:false});
  return Object.freeze({...c,construction,fileChoice});
}
export function currentArchiveCaseRelayOperatorConstruction(value:ArchiveCaseRelayOperatorConstruction):boolean{
  const c=constructing.get(value);
  return !!c&&c.phase==='selecting'&&c.context.current();
}
/** Called only from the physically selected native open path, before it
 * can touch the canonical file. A failed current read thereafter cannot
 * turn a touched selection into a positive no-selection. */
export function markArchiveCaseRelayOperatorFileTouched(value:ArchiveCaseRelayOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||c.touched||!currentArchiveCaseRelayOperatorConstruction(value))return false;
  c.touched=true;
  return currentArchiveCaseRelayOperatorConstruction(value);
}
export function completeArchiveCaseRelayOperatorConstruction(value:ArchiveCaseRelayOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!c.touched||!currentArchiveCaseRelayOperatorConstruction(value))return false;
  c.phase='complete';return true;
}
export function completedArchiveCaseRelayOperatorConstruction(value:ArchiveCaseRelayOperatorConstruction):boolean{
  const c=constructing.get(value);
  return c?.phase==='complete'&&readOriginalArchiveCaseRelayOwner(c.context.owner)!==null;
}
export function holdArchiveCaseRelayOperatorConstruction(value:ArchiveCaseRelayOperatorConstruction):void{
  const c=constructing.get(value);
  if(c)c.phase='held';
}

/** Nominal construction is bound to the exact File choice furnished to the composer. */
export function readArchiveCaseRelayOperatorConstruction(value:ArchiveCaseRelayOperatorConstruction,
    owner:OriginalArchiveCaseRelayOwner,choice:ArchiveCaseRelayFileChoice){
  const c=constructing.get(value);
  return c?.context.owner===owner&&c.fileChoice===choice&&c.view.current()?c.view:null;
}
