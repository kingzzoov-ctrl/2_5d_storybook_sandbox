/** Selected @4 application: one genuine v4 physical pair and game parser,
 * with the original Dawn predecessor engine as an internal visit-zero
 * executor. No legacy phone service or old custody is selected. */
import {createHash} from 'node:crypto';
import {
  ORIGINAL_DAWN_WEST_FORMAT,readOriginalDawnWestRoundtripOwner,
} from '../auth/r2_original_dawn_west_roundtrip_owner.ts';
import type {LocalAccountAuthenticator,LocalAccountObservation,LocalAuthSession} from '../auth/original_local_accounts.ts';
import type {LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {
  readDawnTwoWaterlinesFile,readOriginalDawnWestRoundtripFile,type DawnTwoWaterlinesFile,
} from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import type {DawnWestRoundtripTerminalReceipt} from '../db/r2_original_dawn_west_roundtrip_private_file.ts';
import {selectDawnWestRoundtripOriginApplication} from './r2_original_dawn_two_waterlines_native_application.ts';
import type {DawnTwoWaterlinesNativeApplication,DawnTwoWaterlinesPhoneBinding}
  from './r2_original_dawn_two_waterlines_private_service.ts';
import {
  completeDawnWestRoundtripOperatorConstruction,currentDawnWestRoundtripOperatorConstruction,
  holdDawnWestRoundtripOperatorConstruction,type DawnWestRoundtripOperatorSelection,
} from './r2_dawn_west_roundtrip_operator_selection.ts';
import {prepareDawnWestRoundtripActor,ownsDawnWestRoundtripActorTransport} from './r2_dawn_west_roundtrip_actor.ts';
import type {OwnedDirectPlayDrain,OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {
  chooseOriginalDawnWestRoundtripPhoneService,type OriginalDawnWestRoundtripPhoneChoice,
} from './r2_original_dawn_west_roundtrip_private_service.ts';

type Actor=NonNullable<ReturnType<typeof prepareDawnWestRoundtripActor>>;
export type DawnWestRoundtripNativeApplication=Readonly<{
  actor:Actor;origin:DawnTwoWaterlinesNativeApplication;originFile:DawnTwoWaterlinesFile;raw:SqlConnection;
  identity():Readonly<{scope:string;actorId:string;installation:string;visit:0|1|2}>|null;
  observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  ready():boolean;
  allowsWestDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object,peer:OwnedDirectPlayPeer):boolean;
  retireOriginAfterPhysicalDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object,peer:OwnedDirectPlayPeer):boolean;
  captureAfterDrain(proof:OwnedDirectPlayDrain):boolean;
  terminalConfirmed():boolean;
}>;
const apps=new WeakMap<DawnWestRoundtripNativeApplication,Readonly<{
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  current():boolean;
}>>();
export function ownsDawnWestRoundtripNativeApplication(app:DawnWestRoundtripNativeApplication,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session?:LocalAuthSession):boolean{
  const x=apps.get(app);
  return !!x&&x.accounts===accounts&&x.controller===controller&&(session===undefined||x.session===session)&&x.current();
}
const page=(p:unknown):p is string=>typeof p==='string'&&
  /^\/r2\/dawn-west-roundtrip\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(p)?.[0]===p;
export async function selectDawnWestRoundtripOperatorPrivatePlay(grant:DawnWestRoundtripOperatorSelection,
    phone:OriginalDawnWestRoundtripPhoneChoice){
  if(!page(phone.pagePath)||phone.format!==ORIGINAL_DAWN_WEST_FORMAT)
    throw Error('An explicit WEST private phone entry is required');
  const data=await selectDawnWestRoundtripOriginApplication(grant);
  const {selected,app:origin,ops,accounts,controller,session,owner,construction,choice}=data;
  const constructing=()=>currentDawnWestRoundtripOperatorConstruction(construction);
  let service:ReturnType<typeof chooseOriginalDawnWestRoundtripPhoneService>|null=null;
  try{
    const selectedFile=readDawnTwoWaterlinesFile(selected.file),o=readOriginalDawnWestRoundtripOwner(owner),routeAccess=selected.westRoundtrip;
    if(!constructing()||!selectedFile||!o||!routeAccess||readOriginalDawnWestRoundtripFile(selected.file)!==routeAccess||routeAccess.owner!==owner||selectedFile.format!==ORIGINAL_DAWN_WEST_FORMAT||selectedFile.raw!==selected.raw||
       selectedFile.ownerId!==o.ownerId||selectedFile.roomId!==o.dawnRoomId||
       selectedFile.worldSaveId!==o.worldSaveId||selectedFile.saveEpoch!==o.saveEpoch||selectedFile.bindingDigest!==o.bindingDigest||
       selectedFile.format!==choice.format||!o.uses(accounts,controller)||!o.observeSameSession(session))
      throw Error('The explicit same-owner WEST file in both rooms was not positively selected');
    const west=routeAccess;
    const f=selectedFile;
    const authentic=()=>readOriginalDawnWestRoundtripOwner(owner)===o&&o.uses(accounts,controller)&&
      o.observeSameSession(session)!==null&&readDawnTwoWaterlinesFile(selected.file)===f&&
      readOriginalDawnWestRoundtripFile(selected.file)===west;
    const actor=prepareDawnWestRoundtripActor(selected,accounts,controller,{origin:o.origin,path:phone.pagePath+'/socket'});
    if(!actor||!authentic()||!constructing())throw Error('WEST selected actual game actor unavailable');
    const scope=createHash('sha256').update(JSON.stringify([
      'r2-original-own-dawn-west-roundtrip-phone@4',f.fileScope,f.installation,o.scope,o.bindingDigest,
      o.dawnRoomId,o.creekRoomId,f.worldSaveId,f.saveEpoch,
    ])).digest('hex');
    function identity(){
      if(!authentic())return null;
      // f.current is deliberately the old Dawn-origin gate: after departing,
      // only the twice-read actual paired File's current native visit can
      // admit a new C. An unresolved, stale or absent view remains absent.
      const a=west.read();
      if(!a||(a.visit!==0&&a.visit!==1&&a.visit!==2)||!authentic())return null;
      const b=west.read();
      if(!b||a.visit!==b.visit||a.writerGeneration!==b.writerGeneration||a.visit!==a.writerGeneration||
         a.room!==b.room||a.world!==b.world||!authentic())return null;
      return Object.freeze({scope,actorId:f.ownerId,installation:f.installation,visit:a.visit});
    }
    const through=(p:OwnedDirectPlayDrain)=>authentic()&&ownsDawnWestRoundtripActorTransport(selected,actor,p);
    const app:DawnWestRoundtripNativeApplication=Object.freeze({
      actor,origin,originFile:selected.file,raw:selected.raw,identity,
      observeSameSession(s:LocalAuthSession){return s===session&&authentic()?o.observeSameSession(s):null;},
      ready(){return identity()!==null;},
      allowsWestDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object,peer:OwnedDirectPlayPeer){
        return b.physical===peer.physical&&peer.session===session&&authentic()&&actor.transport.ownsCurrentPeer(peer)&&
          ops.allowsDeparture(b,h)&&actor.transport.ownsCurrentPeer(peer);
      },
      retireOriginAfterPhysicalDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object,peer:OwnedDirectPlayPeer){return authentic()&&actor.hasRetiredCrossOrigin(peer)&&ops.retire(b,h);},
      captureAfterDrain(p:OwnedDirectPlayDrain){return through(p)&&ops.capture(actor,p)&&through(p);},
      terminalConfirmed(){return authentic()&&selected.terminalConfirmed();},
    });
    apps.set(app,Object.freeze({accounts,controller,session,current:authentic}));
    service=chooseOriginalDawnWestRoundtripPhoneService(phone,app,accounts,controller);
    const exactService=service;
    if(!authentic()||!completeDawnWestRoundtripOperatorConstruction(construction))
      throw Error('WEST control current selection stopped before its complete native composition');
    return Object.freeze({
      service:exactService,
      closeConfirmedOperatorTerminal(proof:OwnedDirectPlayDrain):DawnWestRoundtripTerminalReceipt|null{
        if(!through(proof)||!exactService.confirmedTerminalAfterPhysicalDrain(proof)||
           !selected.terminalConfirmed()||!through(proof))return null;
        return west.closeOperatorTerminal();
      },
    });
  }catch(e){
    try{service?.stop();}catch{/* Stop is not evidence of a settled close. */}
    selected.holdOperatorSelection();
    holdDawnWestRoundtripOperatorConstruction(construction);
    throw e;
  }
}
