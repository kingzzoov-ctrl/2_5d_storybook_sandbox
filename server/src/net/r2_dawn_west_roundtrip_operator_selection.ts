/** One genuine existing-account, carrier-confirmed selection for the
 * explicit WEST pair. This is a control token, never a game turn or grant. */
import {Buffer} from 'node:buffer';
import {basename,isAbsolute,normalize} from 'node:path';
import {
  ORIGINAL_DAWN_WEST_FILE_BASENAME, parseOriginalDawnWestRoundtripOwnerChoice,
  readOriginalDawnWestRoundtripOwner,selectOriginalDawnWestRoundtripOwner,
  type OriginalDawnWestRoundtripOwner,type OriginalDawnWestRoundtripOwnerChoice,
} from '../auth/r2_original_dawn_west_roundtrip_owner.ts';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession}
  from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {parseDawnWestRoundtripTerminalReceipt,type DawnWestRoundtripTerminalReceipt}
  from '../db/r2_original_dawn_west_roundtrip_private_file.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease} from './original_owned_private_https.ts';

export type DawnWestRoundtripOperatorChoice=OriginalDawnWestRoundtripOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';previousTerminal:DawnWestRoundtripTerminalReceipt}
)>;
const choiceKeys=['format','edition','dawnRoomId','creekRoomId','worldSaveId','saveEpoch','path','mode'] as const;
export function parseDawnWestRoundtripOperatorChoice(value:unknown):DawnWestRoundtripOperatorChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const d=Object.getOwnPropertyDescriptors(value),all=Reflect.ownKeys(d);
    if(all.length!==choiceKeys.length+1||all.some(k=>typeof k!=='string'||
       !Object.hasOwn(d[k],'value'))||choiceKeys.some(k=>!Object.hasOwn(d,k)))return null;
    const p=(k:typeof choiceKeys[number])=>d[k].value,
      identity=parseOriginalDawnWestRoundtripOwnerChoice({
        format:p('format'),edition:p('edition'),dawnRoomId:p('dawnRoomId'),creekRoomId:p('creekRoomId'),
        worldSaveId:p('worldSaveId'),saveEpoch:p('saveEpoch'),
      });
    const path:unknown=p('path'),mode:unknown=p('mode');
    if(!identity||typeof path!=='string'||path.length>4096||!isAbsolute(path)||normalize(path)!==path||
       basename(path)!==ORIGINAL_DAWN_WEST_FILE_BASENAME||/[\u0000-\u001f\u007f]/u.test(path))return null;
    if(mode==='create'&&Object.hasOwn(d,'displayName')){
      const displayName:unknown=d.displayName.value;
      if(typeof displayName!=='string'||displayName.length<1||displayName.length>120||
         displayName.trim()!==displayName||/[\u0000-\u001f\u007f]/u.test(displayName)||
         Buffer.from(displayName,'utf8').toString('utf8')!==displayName)return null;
      return Object.freeze({...identity,path,mode,displayName} as const);
    }
    if(mode==='reopen'&&Object.hasOwn(d,'previousTerminal')){
      const previousTerminal=parseDawnWestRoundtripTerminalReceipt(d.previousTerminal.value);
      if(!previousTerminal||previousTerminal.format!==identity.format||previousTerminal.edition!==identity.edition||
         previousTerminal.dawnRoomId!==identity.dawnRoomId||previousTerminal.creekRoomId!==identity.creekRoomId||
         previousTerminal.worldSaveId!==identity.worldSaveId||previousTerminal.saveEpoch!==identity.saveEpoch)return null;
      return Object.freeze({...identity,path,mode,previousTerminal} as const);
    }
    return null;
  }catch{return null;}
}
const selectedBrand:unique symbol=Symbol('verified WEST operator control selection');
export type DawnWestRoundtripOperatorSelection=Readonly<{[selectedBrand]:true}>;
const constructionBrand:unique symbol=Symbol('actual WEST mode file construction');
export type DawnWestRoundtripOperatorConstruction=Readonly<{[constructionBrand]:true}>;
type Context=Readonly<{
  choice:DawnWestRoundtripOperatorChoice;owner:OriginalDawnWestRoundtripOwner;
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  current():boolean;
}>;
const selections=new WeakMap<DawnWestRoundtripOperatorSelection,Context>();
const constructing=new WeakMap<DawnWestRoundtripOperatorConstruction,{
  context:Context;phase:'selecting'|'complete'|'held';
}>();
export function prepareDawnWestRoundtripControlSelection(accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,route:Readonly<{origin:string;path:string}>){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('WEST control requires actual original account authority');
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let consumed=false;
  return Object.freeze({transport,confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown){
    if(consumed)return null;
    try{
      const choice=parseDawnWestRoundtripOperatorChoice(value);
      const peerCurrent=()=>transport.ownsCurrentPeer(peer)&&
        ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical);
      if(!choice||!peerCurrent())return null;
      const identity=parseOriginalDawnWestRoundtripOwnerChoice({
        format:choice.format,edition:choice.edition,dawnRoomId:choice.dawnRoomId,creekRoomId:choice.creekRoomId,
        worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch,
      });
      if(!identity)return null;
      const session=peer.session,owner=selectOriginalDawnWestRoundtripOwner(identity,accounts,controller,session);
      const view=owner&&readOriginalDawnWestRoundtripOwner(owner);
      if(!owner||!view)return null;
      const current=()=>peerCurrent()&&readOriginalDawnWestRoundtripOwner(owner)===view&&
        view.uses(accounts,controller)&&view.observeSameSession(session)!==null&&peerCurrent();
      if(!current())return null;
      const handle=Object.freeze({[selectedBrand]:true as const});
      selections.set(handle,Object.freeze({choice,owner,accounts,controller,session,current}));
      consumed=true;return handle;
    }catch{return null;}
  }});
}
export function consumeDawnWestRoundtripOperatorSelection(handle:DawnWestRoundtripOperatorSelection){
  const c=selections.get(handle);
  if(!c)return null;
  selections.delete(handle);
  if(!c.current())return null;
  const construction=Object.freeze({[constructionBrand]:true as const});
  constructing.set(construction,{context:c,phase:'selecting'});
  return Object.freeze({...c,construction});
}
export function currentDawnWestRoundtripOperatorConstruction(value:DawnWestRoundtripOperatorConstruction):boolean{
  const c=constructing.get(value);
  return !!c&&c.phase==='selecting'&&c.context.current();
}
export function completeDawnWestRoundtripOperatorConstruction(value:DawnWestRoundtripOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!currentDawnWestRoundtripOperatorConstruction(value))return false;
  c.phase='complete';return true;
}
export function completedDawnWestRoundtripOperatorConstruction(value:DawnWestRoundtripOperatorConstruction):boolean{
  const c=constructing.get(value);
  return c?.phase==='complete'&&readOriginalDawnWestRoundtripOwner(c.context.owner)!==null;
}
export function holdDawnWestRoundtripOperatorConstruction(value:DawnWestRoundtripOperatorConstruction):void{
  const c=constructing.get(value);
  if(c)c.phase='held';
}
