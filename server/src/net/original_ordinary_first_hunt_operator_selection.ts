/** One true existing-account control carrier selection for this one original
 * first-hunt file. Network messages never provide the file path or identity. */
import { basename,isAbsolute,normalize } from 'node:path';
import { Buffer } from 'node:buffer';
import { FIRST_HUNT_FILE_BASENAME,FIRST_HUNT_FORMAT,pinOriginalFirstHuntOwner,
  originalFirstHuntCustodyScope,parseFirstHuntTerminalReceipt,growthSelectorKey,
  type FirstHuntTerminalReceipt } from '../auth/original_ordinary_first_hunt_owner.ts';
import { FIRST_HUNT_EDITION,exactGrowthObject } from '../../../shared/types/v1_original_first_hunt_growth.ts';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { chooseOwnedDirectPlayTransport,type OwnedDirectPlayPeer } from './original_owned_direct_ws.ts';
import { ownsCurrentOriginalHttpsSelectionLease,type OriginalHttpsSelectionLease } from './original_owned_private_https.ts';
type Base=Readonly<{format:typeof FIRST_HUNT_FORMAT;edition:typeof FIRST_HUNT_EDITION;roomId:'play';
  worldSaveId:string;saveEpoch:string;path:string}>;
export type FirstHuntOperatorChoice=Base&(
  Readonly<{mode:'create';displayName:string}>|Readonly<{mode:'reopen';previousTerminal:FirstHuntTerminalReceipt}>);
const baseKeys=['format','edition','roomId','worldSaveId','saveEpoch','path','mode'];
export function parseFirstHuntOperatorChoice(v:unknown):FirstHuntOperatorChoice|null{
  if(!v||typeof v!=='object')return null;
  const d=Object.getOwnPropertyDescriptors(v),keys=Reflect.ownKeys(d);
  if(keys.length!==8||keys.some(k=>typeof k!=='string'||!Object.hasOwn(d[k],'value')))return null;
  const value=Object.fromEntries(Object.entries(d).map(([k,p])=>[k,p.value]));
  const tag=value.mode==='create'?'displayName':value.mode==='reopen'?'previousTerminal':null;
  if(!tag||!exactGrowthObject(value,[...baseKeys,tag])||value.format!==FIRST_HUNT_FORMAT||
     value.edition!==FIRST_HUNT_EDITION||value.roomId!=='play'||!growthSelectorKey(value.worldSaveId)||
     !growthSelectorKey(value.saveEpoch)||!originalFirstHuntCustodyScope(value.worldSaveId,value.saveEpoch)||
     typeof value.path!=='string'||value.path.length>4096||!isAbsolute(value.path)||normalize(value.path)!==value.path||
     basename(value.path)!==FIRST_HUNT_FILE_BASENAME||/[\u0000-\u001f\u007f]/u.test(value.path))return null;
  const base=Object.freeze({format:FIRST_HUNT_FORMAT,edition:FIRST_HUNT_EDITION,roomId:'play' as const,
    path:value.path,worldSaveId:value.worldSaveId,saveEpoch:value.saveEpoch});
  if(value.mode==='create'){
    const n=value.displayName;
    return typeof n==='string'&&n===n.trim()&&n.length>=1&&n.length<=120&&!/[\u0000-\u001f\u007f]/u.test(n)&&
      Buffer.from(n,'utf8').toString('utf8')===n?Object.freeze({...base,mode:'create' as const,displayName:n}):null;
  }
  const t=parseFirstHuntTerminalReceipt(value.previousTerminal);
  return t&&t.worldSaveId===base.worldSaveId&&t.saveEpoch===base.saveEpoch?
    Object.freeze({...base,mode:'reopen' as const,previousTerminal:t}):null;
}
const brand:unique symbol=Symbol('actual original first-hunt authenticated control selection');
export type FirstHuntSelection=Readonly<{[brand]:true}>;
type Bound=Readonly<{accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  owner:NonNullable<ReturnType<typeof pinOriginalFirstHuntOwner>>;scope:string;choice:FirstHuntOperatorChoice;current():boolean}>;
const choices=new WeakMap<FirstHuntSelection,Bound>();
const nativeSelections=new WeakMap<object,Bound>();
export function prepareFirstHuntControlSelection(accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,
    route:Readonly<{origin:string;path:string}>){
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let consumed=false;
  return Object.freeze({transport,confirm(peer:OwnedDirectPlayPeer,lease:OriginalHttpsSelectionLease,value:unknown):FirstHuntSelection|null{
    if(consumed)return null;
    const choice=parseFirstHuntOperatorChoice(value);
    const scope=choice&&originalFirstHuntCustodyScope(choice.worldSaveId,choice.saveEpoch);
    if(!choice||!scope||!transport.ownsCurrentPeer(peer)||
       !ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical))return null;
    const session=peer.session,owner=pinOriginalFirstHuntOwner(accounts,controller,session,scope);
    const current=()=>!!owner&&transport.ownsCurrentPeer(peer)&&
      ownsCurrentOriginalHttpsSelectionLease(lease,controller,peer.physical)&&!!owner.observe(session)&&transport.ownsCurrentPeer(peer);
    if(!owner||!current())return null;
    const key=Object.freeze({[brand]:true as const});
    choices.set(key,Object.freeze({accounts,controller,session,owner,scope,choice,current}));
    consumed=true;return key;
  }});
}
export function consumeFirstHuntControlSelection(selection:FirstHuntSelection):Readonly<Bound&{nativeSelection:object}>|null{
  const c=choices.get(selection);
  if(!c)return null;choices.delete(selection);
  if(!c.current())return null;
  const nativeSelection=Object.freeze({});nativeSelections.set(nativeSelection,c);
  return Object.freeze({...c,nativeSelection});
}
/** Native driver independently observes the exact real selected C lease for
 * initial allocation/reopen only. This is never a live game grant. */
export function isOriginalFirstHuntNativeSelection(proof:object,input:Readonly<{path:string;ownerId:string;identityScope:string;
    accounts:LocalAccountAuthenticator;selectedSession:LocalAuthSession;mode:'create'|'reopen';displayName?:string;installation?:string}>):boolean{
  try{
    const c=nativeSelections.get(proof);
    return !!c&&c.choice.path===input.path&&c.scope===input.identityScope&&c.accounts===input.accounts&&
      c.session===input.selectedSession&&c.owner.ownerId===input.ownerId&&c.choice.mode===input.mode&&
      (c.choice.mode==='create'?c.choice.displayName===input.displayName:c.choice.previousTerminal.installation===input.installation)&&c.current();
  }catch{return false;}
}
