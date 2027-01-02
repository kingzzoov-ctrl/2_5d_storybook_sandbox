/** Exact picked account + private local archive File assembly. C prepares
 * one File; only the control dispatcher after two real C drain proofs calls H. */
import {createHash} from 'node:crypto';
import {readOriginalArchiveCaseRelayOwner} from '../auth/r2_original_archive_case_relay_owner.ts';
import {
  openOriginalArchiveCaseRelayPrivateFile,readArchiveCaseRelayRoomRoot,readOriginalArchiveCaseRelayFile,
} from '../db/r2_original_archive_case_relay_private_file.ts';
import {RoomRuntime} from './room.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayDrain,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {prepareArchiveCaseRelayActor} from './r2_archive_case_relay_actor.ts';
import {
  chooseOriginalArchiveCaseRelayPhoneService,isArchiveCaseRelayPage,type OriginalArchiveCaseRelayPhoneChoice,
} from './r2_original_archive_case_relay_private_service.ts';
import {
  consumeArchiveCaseRelayOperatorSelection,currentArchiveCaseRelayOperatorConstruction,
  completeArchiveCaseRelayOperatorConstruction,holdArchiveCaseRelayOperatorConstruction,type ArchiveCaseRelayOperatorSelection,
} from './r2_archive_case_relay_operator_selection.ts';
import {getOriginalArchiveCaseRelayPageText,readOriginalArchiveCaseRelayOffers} from './r2_original_archive_case_relay_work.ts';
import {archiveCaseRelayFoot,archiveCaseRelayPackedAt} from '../world/r2_archive_own_case_relay_layout.ts';
import type {ArchiveRelaySample} from '../../../shared/types/r2_original_archive_case_relay_private_play.ts';

export async function selectArchiveCaseRelayOperatorPrivatePlay(grant:ArchiveCaseRelayOperatorSelection,
    phone:OriginalArchiveCaseRelayPhoneChoice){
  if(!isArchiveCaseRelayPage(phone.pagePath))throw Error('Exact Archive game page required');
  const c=consumeArchiveCaseRelayOperatorSelection(grant);
  if(!c)throw Error('No on-carrier confirmed Archive owner selection');
  const {construction,owner,accounts,controller,session,fileChoice}=c;
  const o=readOriginalArchiveCaseRelayOwner(owner);
  if(!o||!o.uses(accounts,controller)||!o.observeSameSession(session))throw Error('Original Archive owner binding unavailable');
  const auth=()=>readOriginalArchiveCaseRelayOwner(owner)===o&&o.uses(accounts,controller)&&
    o.observeSameSession(session)!==null;
  const constructing=()=>auth()&&currentArchiveCaseRelayOperatorConstruction(construction);
  const selected=await openOriginalArchiveCaseRelayPrivateFile(owner,fileChoice,construction);
  if(!selected)throw Error('Original Archive selected physical file unavailable');
  let service:ReturnType<typeof chooseOriginalArchiveCaseRelayPhoneService>|null=null;
  try{
    const {file,mode,raw}=selected,selectedFile=readOriginalArchiveCaseRelayFile(file);
    if(!selectedFile||!constructing()||selectedFile.owner!==owner||selectedFile.mode!==mode||selectedFile.raw!==raw||
       selectedFile.ownerId!==o.ownerId||selectedFile.roomId!==o.roomId||selectedFile.worldSaveId!==o.worldSaveId||selectedFile.saveEpoch!==o.saveEpoch)
      throw Error('Exact Archive file owner and scope did not read back');
    const f=selectedFile;
    const created=selected.createWorld();
    if(!created||!constructing())throw Error('Archive native world construction was not confirmed');
    const world=created;
    const clock=Object.freeze({nowMs:()=>Date.now()});
    const attached=selected.attachRoom((db,w)=>new RoomRuntime({
      roomId:o.roomId,ownerId:o.ownerId,clock,name:'回页发条城·本人案卷',maxPlayers:1,
      host:w,worldSeed:798,spawnOrigin:{x:16.5,y:20.5},
    },db));
    if(!attached||!f.ownsRoom(attached,world)||!constructing())throw Error('Actual Archive native Room not selected');
    const room=attached;
    const actual=()=>auth()&&readOriginalArchiveCaseRelayFile(file)===f&&f.ownsRoom(room,world);
    const transport=chooseOwnedDirectPlayTransport({origin:o.origin,path:phone.pagePath+'/socket'},accounts,controller);
    const actor=prepareArchiveCaseRelayActor(selected,room,world,transport,actual);
    const mounted=mode==='create'?selected.installFresh():selected.resume(actor.restore);
    if(!mounted||!constructing()||!actual()||!actor.ready())throw Error('Archive installation or physical cold V6 readback unavailable');
    const scope=createHash('sha256').update(JSON.stringify([
      'clockwork-archive-owner-phone@1',o.scope,o.bindingDigest,f.installation,f.roomId,f.worldSaveId,f.saveEpoch,
    ])).digest('hex');
    function model(peer:OwnedDirectPlayPeer){
      return actor.read(peer,root=>{
        const v=readArchiveCaseRelayRoomRoot(root,'pin',room,world,raw,'idle');
        const p=f.readProgress();
        if(!v?.current()||!v.body||!p||!actual())return null;
        const operations=readOriginalArchiveCaseRelayOffers(root,p);
        const roster=p.pages.roster?getOriginalArchiveCaseRelayPageText('roster'):null;
        const returns=p.pages.returns?getOriginalArchiveCaseRelayPageText('returns'):null;
        if(p.pages.roster&&roster===null||p.pages.returns&&returns===null||!v.current()||!actual())return null;
        const samples=p.trial?Object.freeze([
          p.trial.reads.coupled as ArchiveRelaySample,p.trial.reads.isolated as ArchiveRelaySample,p.trial.reads.south as ArchiveRelaySample,
        ] as const):null;
        return Object.freeze({frame:v.frame,x:v.body.x,y:v.body.y,seq:p.seq,selected:p.selected,
          roster,returns,lead:p.lead,phase:p.trial?.phase??null,samples,complete:p.complete,operations});
      });
    }
    // A static diagram of original authored dry centers, not current actor
    // movement/collision authority. The game uses actual bodies and cells.
    let map='';
    for(let y=0;y<40;y++)for(let x=0;x<64;x++)map+=archiveCaseRelayFoot(x+.5,y+.5,0,archiveCaseRelayPackedAt)?'1':'0';
    service=chooseOriginalArchiveCaseRelayPhoneService(phone,{origin:o.origin,scope,actor:o.ownerId,map,session,
      issuer:accounts.issuer,audience:accounts.audience},controller,transport,actor,model,actual);
    const s=service;
    if(!constructing()||!completeArchiveCaseRelayOperatorConstruction(construction)||!actual())
      throw Error('Confirmed Archive owner C was lost during admission setup');
    return Object.freeze({service:s,closeConfirmedOperatorTerminal(proof:OwnedDirectPlayDrain){
      if(!actual()||!s.confirmedTerminalAfterPhysicalDrain(proof)||!f.terminalConfirmed())return null;
      return actor.close(proof);
    }});
  }catch(e){
    service?.stop();selected.hold();holdArchiveCaseRelayOperatorConstruction(construction);throw e;
  }
}
