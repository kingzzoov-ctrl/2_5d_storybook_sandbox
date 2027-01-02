/** One real selected @5 file and game parser after exact original C/S control.
 * The original Dawn engine is only the internal visit-zero executor. No
 * legacy phone service, old save or unrelated custody is selected. */
import {createHash} from 'node:crypto';
import {
  ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT,readOriginalDawnCreekOrchardOwner,
} from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import type {LocalAccountAuthenticator,LocalAccountObservation,LocalAuthSession} from '../auth/original_local_accounts.ts';
import type {LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {
  readDawnTwoWaterlinesFile,type DawnTwoWaterlinesFile,
} from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {projectCreekOrchardChapter} from '../db/r2_dawn_creek_orchard_chapter_ledger.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readOriginalDawnCreekOrchardFile,type DawnCreekOrchardTerminalReceipt} from '../db/r2_original_dawn_creek_orchard_private_file.ts';
import {selectDawnCreekOrchardOriginApplication} from './r2_original_dawn_two_waterlines_native_application.ts';
import type {DawnTwoWaterlinesNativeApplication,DawnTwoWaterlinesPhoneBinding}
  from './r2_original_dawn_two_waterlines_private_service.ts';
import {
  completeDawnCreekOrchardOperatorConstruction,currentDawnCreekOrchardOperatorConstruction,
  holdDawnCreekOrchardOperatorConstruction,type DawnCreekOrchardOperatorSelection,
} from './r2_dawn_creek_orchard_operator_selection.ts';
import {prepareDawnCreekOrchardActor,ownsDawnCreekOrchardActorTransport} from './r2_dawn_creek_orchard_actor.ts';
import type {OwnedDirectPlayDrain,OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {
  chooseOriginalDawnCreekOrchardPhoneService,type OriginalDawnCreekOrchardPhoneChoice,
} from './r2_original_dawn_creek_orchard_private_service.ts';

type Actor=NonNullable<ReturnType<typeof prepareDawnCreekOrchardActor>>;
export type DawnCreekOrchardNativeApplication=Readonly<{
  actor:Actor;origin:DawnTwoWaterlinesNativeApplication;originFile:DawnTwoWaterlinesFile;raw:SqlConnection;
  identity():Readonly<{scope:string;actorId:string;installation:string;visit:0|1|2|3|4;region:'dawn'|'creek'|'orchard'}>|null;
  chapterOf(visit:0|1|2|3|4,region:'dawn'|'creek'|'orchard'):ReturnType<typeof projectCreekOrchardChapter>|null;
  observeSameSession(session:LocalAuthSession):LocalAccountObservation|null;
  ready():boolean;
  allowsWestDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object,peer:OwnedDirectPlayPeer):boolean;
  retireOriginAfterPhysicalDeparture(b:DawnTwoWaterlinesPhoneBinding,h:object,peer:OwnedDirectPlayPeer):boolean;
  captureAfterDrain(proof:OwnedDirectPlayDrain):boolean;
  terminalConfirmed():boolean;
}>;
const apps=new WeakMap<DawnCreekOrchardNativeApplication,Readonly<{
  accounts:LocalAccountAuthenticator;controller:LocalAccountHttpController;session:LocalAuthSession;
  current():boolean;
}>>();
export function ownsDawnCreekOrchardNativeApplication(app:DawnCreekOrchardNativeApplication,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session?:LocalAuthSession):boolean{
  const x=apps.get(app);
  return !!x&&x.accounts===accounts&&x.controller===controller&&(session===undefined||x.session===session)&&x.current();
}
const page=(p:unknown):p is string=>typeof p==='string'&&
  /^\/r2\/dawn-creek-orchard\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(p)?.[0]===p;
export async function selectDawnCreekOrchardOperatorPrivatePlay(grant:DawnCreekOrchardOperatorSelection,
    phone:OriginalDawnCreekOrchardPhoneChoice){
  if(!page(phone.pagePath)||phone.format!==ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT)
    throw Error('An explicit Creek–Orchard private phone entry is required');
  const data=await selectDawnCreekOrchardOriginApplication(grant);
  const {selected,app:origin,ops,accounts,controller,session,owner,construction,choice}=data;
  const constructing=()=>currentDawnCreekOrchardOperatorConstruction(construction);
  let service:ReturnType<typeof chooseOriginalDawnCreekOrchardPhoneService>|null=null;
  try{
    const selectedFile=readDawnTwoWaterlinesFile(selected.file),o=readOriginalDawnCreekOrchardOwner(owner),routeAccess=selected.creekOrchard;
    if(!constructing()||!selectedFile||!o||!routeAccess||readOriginalDawnCreekOrchardFile(selected.file)!==routeAccess||routeAccess.owner!==owner||selectedFile.format!==ORIGINAL_DAWN_CREEK_ORCHARD_FORMAT||selectedFile.raw!==selected.raw||
       selectedFile.ownerId!==o.ownerId||selectedFile.roomId!==o.dawnRoomId||
       selectedFile.worldSaveId!==o.worldSaveId||selectedFile.saveEpoch!==o.saveEpoch||selectedFile.bindingDigest!==o.bindingDigest||
       selectedFile.format!==choice.format||!o.uses(accounts,controller)||!o.observeSameSession(session))
      throw Error('The explicit same-owner Creek–Orchard file in three rooms was not positively selected');
    const trio=routeAccess;
    const f=selectedFile;
    const authentic=()=>readOriginalDawnCreekOrchardOwner(owner)===o&&o.uses(accounts,controller)&&
      o.observeSameSession(session)!==null&&readDawnTwoWaterlinesFile(selected.file)===f&&
      readOriginalDawnCreekOrchardFile(selected.file)===trio;
    const actor=prepareDawnCreekOrchardActor(selected,accounts,controller,{origin:o.origin,path:phone.pagePath+'/socket'});
    if(!actor||!authentic()||!constructing())throw Error('Creek–Orchard selected actual game actor unavailable');
    const scope=createHash('sha256').update(JSON.stringify([
      'r2-original-own-dawn-creek-orchard-phone@5',f.fileScope,f.installation,o.scope,o.bindingDigest,
      o.dawnRoomId,o.creekRoomId,o.orchardRoomId,f.worldSaveId,f.saveEpoch,
    ])).digest('hex');
    function identity(){
      if(!authentic())return null;
      // f.current is deliberately the old Dawn-origin gate: after leaving,
      // only the twice-read actual trio File's current native visit can
      // admit a new C. An unresolved, stale or absent view remains absent.
      const a=trio.read();
      if(!a||!authentic())return null;
      const b=trio.read();
      if(!b||a.visit!==b.visit||a.writerGeneration!==b.writerGeneration||a.visit!==a.writerGeneration||
         a.region!==b.region||a.room!==b.room||a.world!==b.world||!authentic())return null;
      return Object.freeze({scope,actorId:f.ownerId,installation:f.installation,region:a.region,visit:a.visit});
    }
    const through=(p:OwnedDirectPlayDrain)=>authentic()&&ownsDawnCreekOrchardActorTransport(selected,actor,p);
    const app:DawnCreekOrchardNativeApplication=Object.freeze({
      actor,origin,originFile:selected.file,raw:selected.raw,identity,
      chapterOf(visit,region){
        if(visit===0||!authentic())return null;
        const a=trio.read();
        if(!a||a.visit!==visit||a.region!==region||a.writerGeneration!==visit||!authentic())return null;
        const value=projectCreekOrchardChapter(a.chapterImage),b=trio.read();
        return b&&b.visit===visit&&b.region===region&&b.writerGeneration===visit&&
          b.room===a.room&&b.world===a.world&&b.chapterImage.digest===a.chapterImage.digest&&authentic()?value:null;
      },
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
    service=chooseOriginalDawnCreekOrchardPhoneService(phone,app,accounts,controller);
    const exactService=service;
    if(!authentic()||!completeDawnCreekOrchardOperatorConstruction(construction))
      throw Error('Creek–Orchard control current selection stopped before its complete native composition');
    return Object.freeze({
      service:exactService,
      closeConfirmedOperatorTerminal(proof:OwnedDirectPlayDrain):DawnCreekOrchardTerminalReceipt|null{
        if(!through(proof)||!exactService.confirmedTerminalAfterPhysicalDrain(proof)||
           !selected.terminalConfirmed()||!through(proof))return null;
        return trio.closeOperatorTerminal();
      },
    });
  }catch(e){
    try{service?.stop();}catch{/* Stop is not evidence of a settled close. */}
    selected.holdOperatorSelection();
    holdDawnCreekOrchardOperatorConstruction(construction);
    throw e;
  }
}
