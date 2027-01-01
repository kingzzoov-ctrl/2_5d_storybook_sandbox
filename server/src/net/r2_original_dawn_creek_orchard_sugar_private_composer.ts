/** Selected C owner confirms one new private supply-journey file. H only after physical control drain. */
import {createHash} from 'node:crypto';
import {readOriginalDawnCreekOrchardSugarOwner} from '../auth/r2_original_dawn_creek_orchard_sugar_owner.ts';
import {openOriginalDawnCreekOrchardSugarFile,readOriginalDawnCreekOrchardSugarFile}
  from '../db/r2_original_dawn_creek_orchard_sugar_private_file.ts';
import type {OwnedDirectPlayDrain} from './original_owned_direct_ws.ts';
import {prepareDawnCreekOrchardSugarActor} from './r2_dawn_creek_orchard_sugar_actor.ts';
import {chooseOriginalDawnCreekOrchardSugarPhoneService,isDawnCreekOrchardSugarPage,type OriginalDawnCreekOrchardSugarPhoneChoice}
  from './r2_original_dawn_creek_orchard_sugar_private_service.ts';
import {consumeDawnCreekOrchardSugarOperatorSelection,currentDawnCreekOrchardSugarOperatorConstruction,
  completeDawnCreekOrchardSugarOperatorConstruction,holdDawnCreekOrchardSugarOperatorConstruction,type DawnCreekOrchardSugarOperatorSelection}
  from './r2_dawn_creek_orchard_sugar_operator_selection.ts';

export async function selectDawnCreekOrchardSugarOperatorPrivatePlay(grant:DawnCreekOrchardSugarOperatorSelection,
    phone:OriginalDawnCreekOrchardSugarPhoneChoice){
  if(!isDawnCreekOrchardSugarPage(phone.pagePath))throw Error('Exact supply-journey private page required');
  const c=consumeDawnCreekOrchardSugarOperatorSelection(grant);
  if(!c)throw Error('Supply-journey operator selection not carrier-confirmed');
  const {construction,owner,accounts,controller,session}=c,o=readOriginalDawnCreekOrchardSugarOwner(owner);
  if(!o||!o.uses(accounts,controller)||!o.observeSameSession(session))throw Error('Supply-journey actual owner unavailable');
  const ownerCurrent=()=>readOriginalDawnCreekOrchardSugarOwner(owner)===o&&o.uses(accounts,controller)&&o.observeSameSession(session)!==null;
  const constructing=()=>ownerCurrent()&&currentDawnCreekOrchardSugarOperatorConstruction(construction);
  let file:Awaited<ReturnType<typeof openOriginalDawnCreekOrchardSugarFile>>|null=null;
  let service:ReturnType<typeof chooseOriginalDawnCreekOrchardSugarPhoneService>|null=null;
  try{
    const f=await openOriginalDawnCreekOrchardSugarFile(construction);file=f;
    if(!constructing()||f.owner!==owner||f.ownerId!==o.ownerId||f.scope!==o.scope||
       f.dawnRoomId!==o.dawnRoomId||f.creekRoomId!==o.creekRoomId||f.orchardRoomId!==o.orchardRoomId||f.ferryRoomId!==o.ferryRoomId||f.sugarRoomId!==o.sugarRoomId||
       f.worldSaveId!==o.worldSaveId||f.saveEpoch!==o.saveEpoch||!f.read())throw Error('Supply-journey selected native owner failed readback');
    const authentic=()=>ownerCurrent()&&readOriginalDawnCreekOrchardSugarFile(f.file)===f;
    const actor=prepareDawnCreekOrchardSugarActor(f,accounts,controller,session,{origin:o.origin,path:phone.pagePath+'/socket'});
    if(!actor||!authentic()||!constructing())throw Error('Supply-journey actual game actor unavailable');
    const scope=createHash('sha256').update(JSON.stringify([
      'supply-journey-owner-phone@1',o.scope,o.bindingDigest,f.installation,o.dawnRoomId,o.creekRoomId,o.orchardRoomId,o.ferryRoomId,o.sugarRoomId,
      f.worldSaveId,f.saveEpoch,
    ])).digest('hex');
    service=chooseOriginalDawnCreekOrchardSugarPhoneService(phone,{origin:o.origin,scope,actor:o.ownerId,session,
      issuer:accounts.issuer,audience:accounts.audience},controller,actor.transport,actor,authentic);
    const actual=service;
    if(!constructing()||!actual.entryReady()||!completeDawnCreekOrchardSugarOperatorConstruction(construction)||!authentic())
      throw Error('Supply-journey owner lost before complete native preparation');
    return Object.freeze({service:Object.freeze({...actual,
      finish(proof:OwnedDirectPlayDrain,carrier:()=>boolean){
        return actual.finish(proof,carrier,t=>authentic()&&f.capture(t)&&f.confirmedTerminal(t));
      },
    }),closeConfirmedOperatorTerminal(proof:OwnedDirectPlayDrain){
      const token=actual.confirmedTerminalAfterPhysicalDrain(proof);
      return token&&authentic()&&f.confirmedTerminal(token)?f.closeTerminal(token):null;
    }});
  }catch(error){
    service?.stop();file?.hold();holdDawnCreekOrchardSugarOperatorConstruction(construction);throw error;
  }
}
