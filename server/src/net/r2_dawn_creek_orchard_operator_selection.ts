/** One genuine existing-account, carrier-confirmed selection for the
 * explicit Dawn–Creek–Orchard file. This is a control token, never a game turn or grant. */
import {Buffer} from 'node:buffer';
import {basename,isAbsolute,normalize} from 'node:path';
import {
  ORIGINAL_DAWN_CREEK_ORCHARD_FILE_BASENAME, parseOriginalDawnCreekOrchardOwnerChoice,
  readOriginalDawnCreekOrchardOwner,selectOriginalDawnCreekOrchardOwner,
  type OriginalDawnCreekOrchardOwner,type OriginalDawnCreekOrchardOwnerChoice,
} from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession}
  from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {parseDawnCreekOrchardTerminalReceipt,type DawnCreekOrchardTerminalReceipt}
  from '../db/r2_original_dawn_creek_orchard_private_file.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease} from './original_owned_private_https.ts';

export type DawnCreekOrchardOperatorChoice=OriginalDawnCreekOrchardOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';previousTerminal:DawnCreekOrchardTerminalReceipt}
)>;
const choiceKeys=['format','edition','dawnRoomId','creekRoomId','orchardRoomId','worldSaveId','saveEpoch','path','mode'] as const;
export function parseDawnCreekOrchardOperatorChoice(value:unknown):DawnCreekOrchardOperatorChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const d=Object.getOwnPropertyDescriptors(value),all=Reflect.ownKeys(d);
    if(all.length!==choiceKeys.length+1||all.some(k=>typeof k!=='string'||
       !Object.hasOwn(d[k],'value'))||choiceKeys.some(k=>!Object.hasOwn(d,k)))return null;
    const p=(k:typeof choiceKeys[number])=>d[k].value,
      identity=parseOriginalDawnCreekOrchardOwnerChoice({
        format:p('format'),edition:p('edition'),dawnRoomId:p('dawnRoomId'),creekRoomId:p('creekRoomId'),orchardRoomId:p('orchardRoomId'),
        worldSaveId:p('worldSaveId'),saveEpoch:p('saveEpoch'),
      });
    const path:unknown=p('path'),mode:unknown=p('mode');
    if(!identity||typeof path!=='string'||path.length>4096||!isAbsolute(path)||normalize(path)!==path||
       basename(path)!==ORIGINAL_DAWN_CREEK_ORCHARD_FILE_BASENAME||/[\u0000-\u001f\u007f]/u.test(path))return null;
    if(mode==='create'&&Object.hasOwn(d,'displayName')){
      const displayName:unknown=d.displayName.value;
      if(typeof displayName!=='string'||displayName.length<1||displayName.length>120||
         displayName.trim()!==displayName||/[\u0000-\u001f\u007f]/u.test(displayName)||
         Buffer.from(displayName,'utf8').toString('utf8')!==displayName)return null;
      return Object.freeze({...identity,path,mode,displayName} as const);
    }
    if(mode==='reopen'&&Object.hasOwn(d,'previousTerminal')){
      const previousTerminal=parseDawnCreekOrchardTerminalReceipt(d.previousTerminal.value);
      if(!previousTerminal||previousTerminal.format!==identity.format||previousTerminal.edition!==identity.edition||
         previousTerminal.dawnRoomId!==identity.dawnRoomId||previousTerminal.creekRoomId!==identity.creekRoomId||
         previousTerminal.orchardRoomId!==identity.orchardRoomId||
         previousTerminal.worldSaveId!==identity.worldSaveId||previousTerminal.saveEpoch!==identity.saveEpoch)return null;
      return Object.freeze({...identity,path,mode,previousTerminal} as const);
    }
    return null;
  }catch{return null;}
}
const selectedBrand:unique symbol=Symbol('verified Dawn–Creek–Orchard operator control selection');
export type DawnCreekOrchardOperatorSelection=Readonly<{[selectedBrand]:true}>;
const constructionBrand:unique symbol=Symbol('actual Dawn–Creek–Orchard mode file construction');
export type DawnCreekOrchardOperatorConstruction=Readonly<{[constructionBrand]:true}>;
type Context=Readonly<{
  choice:DawnCreekOrchardOperatorChoice;owner:OriginalDawnCreekOrchardOwner;
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  current():boolean;
}>;
const selections=new WeakMap<DawnCreekOrchardOperatorSelection,Context>();
const constructing=new WeakMap<DawnCreekOrchardOperatorConstruction,{
  context:Context;phase:'selecting'|'complete'|'held';touched:boolean;
}>();
export function prepareDawnCreekOrchardControlSelection(accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,route:Readonly<{origin:string;path:string}>){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Dawn–Creek–Orchard control requires actual original account authority');
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let consumed=false;
  return Object.freeze({transport,confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown){
    if(consumed)return null;
    try{
      const choice=parseDawnCreekOrchardOperatorChoice(value);
      const peerCurrent=()=>transport.ownsCurrentPeer(peer)&&
        ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical);
      if(!choice||!peerCurrent())return null;
      const identity=parseOriginalDawnCreekOrchardOwnerChoice({
        format:choice.format,edition:choice.edition,dawnRoomId:choice.dawnRoomId,creekRoomId:choice.creekRoomId,orchardRoomId:choice.orchardRoomId,
        worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch,
      });
      if(!identity)return null;
      const session=peer.session,owner=selectOriginalDawnCreekOrchardOwner(identity,accounts,controller,session);
      const view=owner&&readOriginalDawnCreekOrchardOwner(owner);
      if(!owner||!view)return null;
      const current=()=>peerCurrent()&&readOriginalDawnCreekOrchardOwner(owner)===view&&
        view.uses(accounts,controller)&&view.observeSameSession(session)!==null&&peerCurrent();
      if(!current())return null;
      const handle=Object.freeze({[selectedBrand]:true as const});
      selections.set(handle,Object.freeze({choice,owner,accounts,controller,session,current}));
      consumed=true;return handle;
    }catch{return null;}
  }});
}
export function consumeDawnCreekOrchardOperatorSelection(handle:DawnCreekOrchardOperatorSelection){
  const c=selections.get(handle);
  if(!c)return null;
  selections.delete(handle);
  if(!c.current())return null;
  const construction=Object.freeze({[constructionBrand]:true as const});
  constructing.set(construction,{context:c,phase:'selecting',touched:false});
  return Object.freeze({...c,construction});
}
export function currentDawnCreekOrchardOperatorConstruction(value:DawnCreekOrchardOperatorConstruction):boolean{
  const c=constructing.get(value);
  return !!c&&c.phase==='selecting'&&c.context.current();
}
/** Called only from the physically selected native open path, before it
 * can touch the canonical file. A failed current read thereafter cannot
 * turn a touched selection into a positive no-selection. */
export function markDawnCreekOrchardOperatorFileTouched(value:DawnCreekOrchardOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!currentDawnCreekOrchardOperatorConstruction(value))return false;
  c.touched=true;
  return currentDawnCreekOrchardOperatorConstruction(value);
}
export function completeDawnCreekOrchardOperatorConstruction(value:DawnCreekOrchardOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!c.touched||!currentDawnCreekOrchardOperatorConstruction(value))return false;
  c.phase='complete';return true;
}
export function completedDawnCreekOrchardOperatorConstruction(value:DawnCreekOrchardOperatorConstruction):boolean{
  const c=constructing.get(value);
  return c?.phase==='complete'&&readOriginalDawnCreekOrchardOwner(c.context.owner)!==null;
}
export function holdDawnCreekOrchardOperatorConstruction(value:DawnCreekOrchardOperatorConstruction):void{
  const c=constructing.get(value);
  if(c)c.phase='held';
}
