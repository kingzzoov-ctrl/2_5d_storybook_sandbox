/** Explicit native Sugar @1 composition. Selection is the actual control C/S. */
import {createHash} from 'node:crypto';
import {SUGAR_OWN_LOCAL_FORMAT,readOriginalSugarOwnLocalOwner} from '../auth/r2_original_sugar_own_local_owner.ts';
import type {LocalAccountAuthenticator,LocalAuthSession} from '../auth/original_local_accounts.ts';
import type {LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {selectSugarOwnLocalFile,readSugarOwnLocalFile,parseSugarOwnLocalTerminalReceipt,type SugarOwnLocalTerminalReceipt}
  from '../db/r2_original_sugar_own_local_private_file.ts';
import {completeSugarOwnLocalOperatorConstruction,consumeSugarOwnLocalOperatorSelection,currentSugarOwnLocalOperatorConstruction,
  holdSugarOwnLocalOperatorConstruction,type SugarOwnLocalOperatorSelection} from './r2_sugar_own_local_operator_selection.ts';
import {ownsSugarOwnLocalActorTransport,prepareSugarOwnLocalActor} from './r2_original_sugar_own_local_private_actor.ts';
import {ownsSugarOwnLocalCarrier,type SugarOwnLocalCarrier} from './r2_original_sugar_own_local_operator_https.ts';
import type {OwnedDirectPlayDrain} from './original_owned_direct_ws.ts';
import {chooseOriginalSugarOwnLocalPhoneService,type OriginalSugarOwnLocalPhoneChoice} from './r2_original_sugar_own_local_private_service.ts';
type Actor=NonNullable<ReturnType<typeof prepareSugarOwnLocalActor>>;
type View=Readonly<{scope:string;actorId:string;installation:string}>;
export type SugarOwnLocalNativeApplication=Readonly<{
  actor:Actor;
  identity():View|null;
  carrierGameReady():boolean;
  observeSameSession(s:LocalAuthSession):ReturnType<NonNullable<ReturnType<typeof readOriginalSugarOwnLocalOwner>>['observeSameSession']>;
  captureAfterDrain(p:OwnedDirectPlayDrain):boolean;
  terminalConfirmed(p:OwnedDirectPlayDrain):boolean;
}>;
const apps=new WeakMap<SugarOwnLocalNativeApplication,Readonly<{
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;current():boolean;
}>>();
export function ownsSugarOwnLocalNativeApplication(app:SugarOwnLocalNativeApplication,accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController):boolean{
  const a=apps.get(app);return !!a&&a.accounts===accounts&&a.controller===controller&&a.current();
}
const page=(p:unknown):p is string=>typeof p==='string'&&
  /^\/r2\/sugar-own-local\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(p)?.[0]===p;
export async function selectSugarOwnLocalOperatorPrivatePlay(grant:SugarOwnLocalOperatorSelection,phone:OriginalSugarOwnLocalPhoneChoice,
    carrier:SugarOwnLocalCarrier){
  if(!page(phone.pagePath)||phone.format!==SUGAR_OWN_LOCAL_FORMAT||!ownsSugarOwnLocalCarrier(carrier,grant,'selection'))throw Error('Explicit Sugar @1 phone entry required');
  const c=consumeSugarOwnLocalOperatorSelection(grant);
  if(!c)throw Error('Actual confirmed control C/S selection required');
  const {choice,owner,accounts,controller,session,construction}=c;
  const constructing=()=>ownsSugarOwnLocalCarrier(carrier,grant,'selection')&&currentSugarOwnLocalOperatorConstruction(construction);
  let service:ReturnType<typeof chooseOriginalSugarOwnLocalPhoneService>|null=null;
  let selected:Awaited<ReturnType<typeof selectSugarOwnLocalFile>>|null=null;
  try{
    const clock=Object.freeze({nowMs:()=>Math.floor(performance.timeOrigin+performance.now())});
    selected=await selectSugarOwnLocalFile(construction,clock);
    const s=selected;
    if(!s||!constructing())throw Error('Actual protected Sugar local @1 file was not selected');
    const f=readSugarOwnLocalFile(s.file),o=readOriginalSugarOwnLocalOwner(owner);
    if(!f||!o||f.owner!==owner||f.raw!==s.raw||f.ownerId!==o.ownerId||f.roomId!==o.roomId||
       f.worldSaveId!==o.worldSaveId||f.saveEpoch!==o.saveEpoch||f.bindingDigest!==o.bindingDigest||
       !o.uses(accounts,controller)||!o.observeSameSession(session))throw Error('Original Sugar native file identity unavailable');
    const current=()=>readSugarOwnLocalFile(s.file)===f&&readOriginalSugarOwnLocalOwner(owner)===o&&
      o.uses(accounts,controller)&&o.observeSameSession(session)!==null;
    const actor=prepareSugarOwnLocalActor(s,accounts,controller,session,{origin:o.origin,path:phone.pagePath+'/socket'});
    if(!actor||!constructing()||!current())throw Error('Actual Sugar local game C not prepared');
    const scope=createHash('sha256').update(JSON.stringify(['r2-sugar-own-local-phone@1',f.worldSaveId,
      f.saveEpoch,f.roomId,f.installation,o.scope,o.bindingDigest])).digest('hex');
    const identity=Object.freeze({scope,actorId:o.ownerId,installation:f.installation});
    const transport=(p:OwnedDirectPlayDrain)=>ownsSugarOwnLocalActorTransport(s.file,actor,p);
    const terminalProof=(p:OwnedDirectPlayDrain)=>ownsSugarOwnLocalCarrier(carrier,grant,'terminal')&&transport(p);
    let confirmed:Readonly<{p:OwnedDirectPlayDrain;receipt:SugarOwnLocalTerminalReceipt}>|null=null,held=false;
    const app:SugarOwnLocalNativeApplication=Object.freeze({
      actor,identity:()=>!held&&!confirmed&&current()?identity:null,
      carrierGameReady:()=>ownsSugarOwnLocalCarrier(carrier,grant,'game'),
      observeSameSession(s:LocalAuthSession){return s===session&&!held&&!confirmed&&current()?o.observeSameSession(s):null;},
      captureAfterDrain(p){
        if(confirmed)return confirmed.p===p&&terminalProof(p);
        if(held||!current()||!terminalProof(p))return false;
        try{
          const receipt=parseSugarOwnLocalTerminalReceipt(actor.capture(p));
          if(!receipt||!terminalProof(p)||receipt.roomId!==choice.roomId||receipt.worldSaveId!==choice.worldSaveId||
             receipt.saveEpoch!==choice.saveEpoch||receipt.format!==choice.format||receipt.edition!==choice.edition||
             receipt.installation!==f.installation){held=true;return false;}
          confirmed=Object.freeze({p,receipt});return true;
        }catch{held=true;return false;}
      },
      terminalConfirmed:p=>!held&&confirmed?.p===p&&terminalProof(p),
    });
    apps.set(app,Object.freeze({accounts,controller,current}));
    service=chooseOriginalSugarOwnLocalPhoneService(phone,app,accounts,controller);
    const exactService=service;
    if(!current()||!completeSugarOwnLocalOperatorConstruction(construction))throw Error('Sugar selected control lease retired early');
    return Object.freeze({service:exactService,
      closeConfirmedOperatorTerminal(p:OwnedDirectPlayDrain):SugarOwnLocalTerminalReceipt|null{
        return exactService.confirmedTerminalAfterPhysicalDrain(p)&&confirmed?.p===p&&terminalProof(p)?confirmed.receipt:null;
      },
    });
  }catch(e){
    try{service?.stop();}catch{/* no inferred drain */}
    try{if(selected)readSugarOwnLocalFile(selected.file)?.hold();}catch{/* held */}
    holdSugarOwnLocalOperatorConstruction(construction);
    throw e;
  }
}
