/** One genuine existing-account, carrier-confirmed selection for the
 * explicit Dawn–Creek–Orchard–Sugar file. This is a control token, never a game turn or grant. */
import {Buffer} from 'node:buffer';
import {basename,isAbsolute,normalize} from 'node:path';
import {
  ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FILE_BASENAME, parseOriginalDawnCreekOrchardSugarOwnerChoice,
  readOriginalDawnCreekOrchardSugarOwner,selectOriginalDawnCreekOrchardSugarOwner,
  type OriginalDawnCreekOrchardSugarOwner,type OriginalDawnCreekOrchardSugarOwnerChoice,
} from '../auth/r2_original_dawn_creek_orchard_sugar_owner.ts';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession}
  from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {parseDawnCreekOrchardSugarTerminalReceipt,type DawnCreekOrchardSugarTerminalReceipt}
  from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease} from './original_owned_private_https.ts';

export type DawnCreekOrchardSugarOperatorChoice=OriginalDawnCreekOrchardSugarOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';previousTerminal:DawnCreekOrchardSugarTerminalReceipt}
)>;
const choiceKeys=['format','edition','dawnRoomId','creekRoomId','orchardRoomId','ferryRoomId','sugarRoomId','worldSaveId','saveEpoch','path','mode'] as const;
export function parseDawnCreekOrchardSugarOperatorChoice(value:unknown):DawnCreekOrchardSugarOperatorChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const d=Object.getOwnPropertyDescriptors(value),all=Reflect.ownKeys(d);
    if(all.length!==choiceKeys.length+1||all.some(k=>typeof k!=='string'||
       !Object.hasOwn(d[k],'value'))||choiceKeys.some(k=>!Object.hasOwn(d,k)))return null;
    const p=(k:typeof choiceKeys[number])=>d[k].value,
      identity=parseOriginalDawnCreekOrchardSugarOwnerChoice({
        format:p('format'),edition:p('edition'),dawnRoomId:p('dawnRoomId'),creekRoomId:p('creekRoomId'),orchardRoomId:p('orchardRoomId'),ferryRoomId:p('ferryRoomId'),sugarRoomId:p('sugarRoomId'),
        worldSaveId:p('worldSaveId'),saveEpoch:p('saveEpoch'),
      });
    const path:unknown=p('path'),mode:unknown=p('mode');
    if(!identity||typeof path!=='string'||path.length>4096||!isAbsolute(path)||normalize(path)!==path||
       basename(path)!==ORIGINAL_DAWN_CREEK_ORCHARD_SUGAR_FILE_BASENAME||/[\u0000-\u001f\u007f]/u.test(path))return null;
    if(mode==='create'&&Object.hasOwn(d,'displayName')){
      const displayName:unknown=d.displayName.value;
      if(typeof displayName!=='string'||displayName.length<1||displayName.length>120||
         displayName.trim()!==displayName||/[\u0000-\u001f\u007f]/u.test(displayName)||
         Buffer.from(displayName,'utf8').toString('utf8')!==displayName)return null;
      return Object.freeze({...identity,path,mode,displayName} as const);
    }
    if(mode==='reopen'&&Object.hasOwn(d,'previousTerminal')){
      const previousTerminal=parseDawnCreekOrchardSugarTerminalReceipt(d.previousTerminal.value);
      if(!previousTerminal||previousTerminal.format!==identity.format||previousTerminal.edition!==identity.edition||
         previousTerminal.dawnRoomId!==identity.dawnRoomId||previousTerminal.creekRoomId!==identity.creekRoomId||
         previousTerminal.orchardRoomId!==identity.orchardRoomId||previousTerminal.ferryRoomId!==identity.ferryRoomId||previousTerminal.sugarRoomId!==identity.sugarRoomId||
         previousTerminal.worldSaveId!==identity.worldSaveId||previousTerminal.saveEpoch!==identity.saveEpoch)return null;
      return Object.freeze({...identity,path,mode,previousTerminal} as const);
    }
    return null;
  }catch{return null;}
}
const selectedBrand:unique symbol=Symbol('verified Dawn–Creek–Orchard–Sugar operator control selection');
export type DawnCreekOrchardSugarOperatorSelection=Readonly<{[selectedBrand]:true}>;
const constructionBrand:unique symbol=Symbol('actual Dawn–Creek–Orchard–Sugar mode file construction');
export type DawnCreekOrchardSugarOperatorConstruction=Readonly<{[constructionBrand]:true}>;
type Context=Readonly<{
  choice:DawnCreekOrchardSugarOperatorChoice;owner:OriginalDawnCreekOrchardSugarOwner;
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  current():boolean;
}>;
const selections=new WeakMap<DawnCreekOrchardSugarOperatorSelection,Context>();
const constructing=new WeakMap<DawnCreekOrchardSugarOperatorConstruction,{
  context:Context;phase:'selecting'|'complete'|'held';touched:boolean;
}>();
export function prepareDawnCreekOrchardSugarControlSelection(accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,route:Readonly<{origin:string;path:string}>){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Dawn–Creek–Orchard–Sugar control requires actual original account authority');
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let consumed=false;
  return Object.freeze({transport,confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown){
    if(consumed)return null;
    try{
      const choice=parseDawnCreekOrchardSugarOperatorChoice(value);
      const peerCurrent=()=>transport.ownsCurrentPeer(peer)&&
        ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical);
      if(!choice||!peerCurrent())return null;
      const identity=parseOriginalDawnCreekOrchardSugarOwnerChoice({
        format:choice.format,edition:choice.edition,dawnRoomId:choice.dawnRoomId,creekRoomId:choice.creekRoomId,orchardRoomId:choice.orchardRoomId,ferryRoomId:choice.ferryRoomId,sugarRoomId:choice.sugarRoomId,
        worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch,
      });
      if(!identity)return null;
      const session=peer.session,owner=selectOriginalDawnCreekOrchardSugarOwner(identity,accounts,controller,session);
      const view=owner&&readOriginalDawnCreekOrchardSugarOwner(owner);
      if(!owner||!view)return null;
      const current=()=>peerCurrent()&&readOriginalDawnCreekOrchardSugarOwner(owner)===view&&
        view.uses(accounts,controller)&&view.observeSameSession(session)!==null&&peerCurrent();
      if(!current())return null;
      const handle=Object.freeze({[selectedBrand]:true as const});
      selections.set(handle,Object.freeze({choice,owner,accounts,controller,session,current}));
      consumed=true;return handle;
    }catch{return null;}
  }});
}
export function consumeDawnCreekOrchardSugarOperatorSelection(handle:DawnCreekOrchardSugarOperatorSelection){
  const c=selections.get(handle);
  if(!c)return null;
  selections.delete(handle);
  if(!c.current())return null;
  const construction=Object.freeze({[constructionBrand]:true as const});
  constructing.set(construction,{context:c,phase:'selecting',touched:false});
  return Object.freeze({...c,construction});
}
export function currentDawnCreekOrchardSugarOperatorConstruction(value:DawnCreekOrchardSugarOperatorConstruction):boolean{
  const c=constructing.get(value);
  return !!c&&c.phase==='selecting'&&c.context.current();
}
/** Called only from the physically selected native open path, before it
 * can touch the canonical file. A failed current read thereafter cannot
 * turn a touched selection into a positive no-selection. */
export function markDawnCreekOrchardSugarOperatorFileTouched(value:DawnCreekOrchardSugarOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!currentDawnCreekOrchardSugarOperatorConstruction(value))return false;
  c.touched=true;
  return currentDawnCreekOrchardSugarOperatorConstruction(value);
}
export function completeDawnCreekOrchardSugarOperatorConstruction(value:DawnCreekOrchardSugarOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!c.touched||!currentDawnCreekOrchardSugarOperatorConstruction(value))return false;
  c.phase='complete';return true;
}
export function completedDawnCreekOrchardSugarOperatorConstruction(value:DawnCreekOrchardSugarOperatorConstruction):boolean{
  const c=constructing.get(value);
  return c?.phase==='complete'&&readOriginalDawnCreekOrchardSugarOwner(c.context.owner)!==null;
}
export function holdDawnCreekOrchardSugarOperatorConstruction(value:DawnCreekOrchardSugarOperatorConstruction):void{
  const c=constructing.get(value);
  if(c)c.phase='held';
}

export function readDawnCreekOrchardSugarOperatorConstruction(value:DawnCreekOrchardSugarOperatorConstruction):Context|null{
  const c=constructing.get(value);
  return c?.phase==='selecting'&&c.context.current()?c.context:null;
}
