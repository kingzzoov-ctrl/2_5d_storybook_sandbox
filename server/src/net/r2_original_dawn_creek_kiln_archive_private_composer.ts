/** Selected C owner confirms one new private four-region file. H only after physical control drain. */
import {createHash} from 'node:crypto';
import {readOriginalDawnCreekKilnArchiveOwner} from '../auth/r2_original_dawn_creek_kiln_archive_owner.ts';
import {openOriginalDawnCreekKilnArchiveFile,readOriginalDawnCreekKilnArchiveFile}
  from '../db/r2_original_dawn_creek_kiln_archive_private_file.ts';
import type {OwnedDirectPlayDrain} from './original_owned_direct_ws.ts';
import {prepareDawnCreekKilnArchiveActor} from './r2_dawn_creek_kiln_archive_actor.ts';
import {chooseOriginalDawnCreekKilnArchivePhoneService,isDawnCreekKilnArchivePage,type OriginalDawnCreekKilnArchivePhoneChoice}
  from './r2_original_dawn_creek_kiln_archive_private_service.ts';
import {consumeDawnCreekKilnArchiveOperatorSelection,currentDawnCreekKilnArchiveOperatorConstruction,
  completeDawnCreekKilnArchiveOperatorConstruction,holdDawnCreekKilnArchiveOperatorConstruction,type DawnCreekKilnArchiveOperatorSelection}
  from './r2_dawn_creek_kiln_archive_operator_selection.ts';

export async function selectDawnCreekKilnArchiveOperatorPrivatePlay(grant:DawnCreekKilnArchiveOperatorSelection,
    phone:OriginalDawnCreekKilnArchivePhoneChoice){
  if(!isDawnCreekKilnArchivePage(phone.pagePath))throw Error('Exact four-region private page required');
  const c=consumeDawnCreekKilnArchiveOperatorSelection(grant);
  if(!c)throw Error('Four-region operator selection not carrier-confirmed');
  const {construction,owner,accounts,controller,session}=c,o=readOriginalDawnCreekKilnArchiveOwner(owner);
  if(!o||!o.uses(accounts,controller)||!o.observeSameSession(session))throw Error('Four-region actual owner unavailable');
  const ownerCurrent=()=>readOriginalDawnCreekKilnArchiveOwner(owner)===o&&o.uses(accounts,controller)&&o.observeSameSession(session)!==null;
  const constructing=()=>ownerCurrent()&&currentDawnCreekKilnArchiveOperatorConstruction(construction);
  let file:Awaited<ReturnType<typeof openOriginalDawnCreekKilnArchiveFile>>|null=null;
  let service:ReturnType<typeof chooseOriginalDawnCreekKilnArchivePhoneService>|null=null;
  try{
    const f=await openOriginalDawnCreekKilnArchiveFile(construction);file=f;
    if(!constructing()||f.owner!==owner||f.ownerId!==o.ownerId||f.scope!==o.scope||
       f.dawnRoomId!==o.dawnRoomId||f.creekRoomId!==o.creekRoomId||f.kilnRoomId!==o.kilnRoomId||f.archiveRoomId!==o.archiveRoomId||
       f.worldSaveId!==o.worldSaveId||f.saveEpoch!==o.saveEpoch||!f.read())throw Error('Four-region selected native owner failed readback');
    const authentic=()=>ownerCurrent()&&readOriginalDawnCreekKilnArchiveFile(f.file)===f;
    const actor=prepareDawnCreekKilnArchiveActor(f,accounts,controller,session,{origin:o.origin,path:phone.pagePath+'/socket'});
    if(!actor||!authentic()||!constructing())throw Error('Four-region actual game actor unavailable');
    const scope=createHash('sha256').update(JSON.stringify([
      'four-region-owner-phone@1',o.scope,o.bindingDigest,f.installation,o.dawnRoomId,o.creekRoomId,o.kilnRoomId,o.archiveRoomId,
      f.worldSaveId,f.saveEpoch,
    ])).digest('hex');
    service=chooseOriginalDawnCreekKilnArchivePhoneService(phone,{origin:o.origin,scope,actor:o.ownerId,session,
      issuer:accounts.issuer,audience:accounts.audience},controller,actor.transport,actor,authentic);
    const actual=service;
    if(!constructing()||!actual.entryReady()||!completeDawnCreekKilnArchiveOperatorConstruction(construction)||!authentic())
      throw Error('Four-region owner lost before complete native preparation');
    return Object.freeze({service:Object.freeze({...actual,
      finish(proof:OwnedDirectPlayDrain,carrier:()=>boolean){
        return actual.finish(proof,carrier,t=>authentic()&&f.capture(t)&&f.confirmedTerminal(t));
      },
    }),closeConfirmedOperatorTerminal(proof:OwnedDirectPlayDrain){
      const token=actual.confirmedTerminalAfterPhysicalDrain(proof);
      return token&&authentic()&&f.confirmedTerminal(token)?f.closeTerminal(token):null;
    }});
  }catch(error){
    service?.stop();file?.hold();holdDawnCreekKilnArchiveOperatorConstruction(construction);throw error;
  }
}
