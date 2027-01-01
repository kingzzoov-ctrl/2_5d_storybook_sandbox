/** One genuine existing-account, carrier-confirmed selection for the
 * explicit Sugar Tide Shoal file. This is a control token, never a game turn or grant. */
import {Buffer} from 'node:buffer';
import {basename,isAbsolute,normalize} from 'node:path';
import {
  ORIGINAL_SUGAR_OWN_LOCAL_FILE_BASENAME, parseOriginalSugarOwnLocalOwnerChoice,
  readOriginalSugarOwnLocalOwner,selectOriginalSugarOwnLocalOwner,
  type OriginalSugarOwnLocalOwner,type OriginalSugarOwnLocalOwnerChoice,
} from '../auth/r2_original_sugar_own_local_owner.ts';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession}
  from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {parseSugarOwnLocalTerminalReceipt,type SugarOwnLocalTerminalReceipt}
  from '../db/r2_original_sugar_own_local_private_file.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease} from './original_owned_private_https.ts';

export type SugarOwnLocalOperatorChoice=OriginalSugarOwnLocalOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';previousTerminal:SugarOwnLocalTerminalReceipt}
)>;
const choiceKeys=['format','edition','roomId','worldSaveId','saveEpoch','path','mode'] as const;
export function parseSugarOwnLocalOperatorChoice(value:unknown):SugarOwnLocalOperatorChoice|null{
  try{
    if(!value||typeof value!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(value)))return null;
    const d=Object.getOwnPropertyDescriptors(value),all=Reflect.ownKeys(d);
    if(all.length!==choiceKeys.length+1||all.some(k=>typeof k!=='string'||
       !Object.hasOwn(d[k],'value'))||choiceKeys.some(k=>!Object.hasOwn(d,k)))return null;
    const p=(k:typeof choiceKeys[number])=>d[k].value,
      identity=parseOriginalSugarOwnLocalOwnerChoice({
        format:p('format'),edition:p('edition'),roomId:p('roomId'),
        worldSaveId:p('worldSaveId'),saveEpoch:p('saveEpoch'),
      });
    const path:unknown=p('path'),mode:unknown=p('mode');
    if(!identity||typeof path!=='string'||path.length>4096||!isAbsolute(path)||normalize(path)!==path||
       basename(path)!==ORIGINAL_SUGAR_OWN_LOCAL_FILE_BASENAME||/[\u0000-\u001f\u007f]/u.test(path))return null;
    if(mode==='create'&&Object.hasOwn(d,'displayName')){
      const displayName:unknown=d.displayName.value;
      if(typeof displayName!=='string'||displayName.length<1||displayName.length>120||
         displayName.trim()!==displayName||/[\u0000-\u001f\u007f]/u.test(displayName)||
         Buffer.from(displayName,'utf8').toString('utf8')!==displayName)return null;
      return Object.freeze({...identity,path,mode,displayName} as const);
    }
    if(mode==='reopen'&&Object.hasOwn(d,'previousTerminal')){
      const previousTerminal=parseSugarOwnLocalTerminalReceipt(d.previousTerminal.value);
      if(!previousTerminal||previousTerminal.format!==identity.format||previousTerminal.edition!==identity.edition||
         previousTerminal.roomId!==identity.roomId||
         previousTerminal.worldSaveId!==identity.worldSaveId||previousTerminal.saveEpoch!==identity.saveEpoch)return null;
      return Object.freeze({...identity,path,mode,previousTerminal} as const);
    }
    return null;
  }catch{return null;}
}
const selectedBrand:unique symbol=Symbol('verified Sugar Tide Shoal operator control selection');
export type SugarOwnLocalOperatorSelection=Readonly<{[selectedBrand]:true}>;
const constructionBrand:unique symbol=Symbol('actual Sugar Tide Shoal mode file construction');
export type SugarOwnLocalOperatorConstruction=Readonly<{[constructionBrand]:true}>;
type Context=Readonly<{
  choice:SugarOwnLocalOperatorChoice;owner:OriginalSugarOwnLocalOwner;
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  current():boolean;
}>;
const selections=new WeakMap<SugarOwnLocalOperatorSelection,Context>();
const constructing=new WeakMap<SugarOwnLocalOperatorConstruction,{
  context:Context;phase:'selecting'|'complete'|'held';touched:boolean;
}>();
export function prepareSugarOwnLocalControlSelection(accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,route:Readonly<{origin:string;path:string}>){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))
    throw Error('Sugar Tide Shoal control requires actual original account authority');
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let consumed=false;
  return Object.freeze({transport,confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown){
    if(consumed)return null;
    try{
      const choice=parseSugarOwnLocalOperatorChoice(value);
      const peerCurrent=()=>transport.ownsCurrentPeer(peer)&&
        ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical);
      if(!choice||!peerCurrent())return null;
      const identity=parseOriginalSugarOwnLocalOwnerChoice({
        format:choice.format,edition:choice.edition,roomId:choice.roomId,
        worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch,
      });
      if(!identity)return null;
      const session=peer.session,owner=selectOriginalSugarOwnLocalOwner(identity,accounts,controller,session);
      const view=owner&&readOriginalSugarOwnLocalOwner(owner);
      if(!owner||!view)return null;
      const current=()=>peerCurrent()&&readOriginalSugarOwnLocalOwner(owner)===view&&
        view.uses(accounts,controller)&&view.observeSameSession(session)!==null&&peerCurrent();
      if(!current())return null;
      const handle=Object.freeze({[selectedBrand]:true as const});
      selections.set(handle,Object.freeze({choice,owner,accounts,controller,session,current}));
      consumed=true;return handle;
    }catch{return null;}
  }});
}
export function consumeSugarOwnLocalOperatorSelection(handle:SugarOwnLocalOperatorSelection){
  const c=selections.get(handle);
  if(!c)return null;
  selections.delete(handle);
  if(!c.current())return null;
  const construction=Object.freeze({[constructionBrand]:true as const});
  constructing.set(construction,{context:c,phase:'selecting',touched:false});
  return Object.freeze({...c,construction});
}
export function currentSugarOwnLocalOperatorConstruction(value:SugarOwnLocalOperatorConstruction):boolean{
  const c=constructing.get(value);
  return !!c&&c.phase==='selecting'&&c.context.current();
}
/** Called only from the physically selected native open path, before it
 * can touch the canonical file. A failed current read thereafter cannot
 * turn a touched selection into a positive no-selection. */
export function markSugarOwnLocalOperatorFileTouched(value:SugarOwnLocalOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!currentSugarOwnLocalOperatorConstruction(value))return false;
  c.touched=true;
  return currentSugarOwnLocalOperatorConstruction(value);
}
export function completeSugarOwnLocalOperatorConstruction(value:SugarOwnLocalOperatorConstruction):boolean{
  const c=constructing.get(value);
  if(!c||!c.touched||!currentSugarOwnLocalOperatorConstruction(value))return false;
  c.phase='complete';return true;
}
export function completedSugarOwnLocalOperatorConstruction(value:SugarOwnLocalOperatorConstruction):boolean{
  const c=constructing.get(value);
  return c?.phase==='complete'&&readOriginalSugarOwnLocalOwner(c.context.owner)!==null;
}
export function holdSugarOwnLocalOperatorConstruction(value:SugarOwnLocalOperatorConstruction):void{
  const c=constructing.get(value);
  if(c)c.phase='held';
}

export function readSugarOwnLocalOperatorConstruction(mark:SugarOwnLocalOperatorConstruction){
  const r=constructing.get(mark);
  if(!r||!currentSugarOwnLocalOperatorConstruction(mark))return null;
  return Object.freeze({...r.context,current:()=>currentSugarOwnLocalOperatorConstruction(mark),
    markTouched:()=>markSugarOwnLocalOperatorFileTouched(mark)});
}
