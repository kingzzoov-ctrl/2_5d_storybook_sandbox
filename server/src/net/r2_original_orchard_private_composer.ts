/** Exact local carrier assembly order. The region work binder supplies
 * the actual original World/Quest/Economy/NPC/Mill/K native leaves; never
 * use a demo, old Lowlands binder or unverified player to fill a port. */
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession } from '../auth/original_local_accounts.ts';
import { isLocalAccountControllerOf,type LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { ownsOriginalOrchardPrivateWorldRoot,readOriginalOrchardPrivateFile,selectOriginalOrchardPrivateFile,
  type OriginalOrchardOwnClosedCut } from '../db/r2_original_orchard_private_file.ts';
import { observePlayerLedger } from '../db/repo.ts';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { ORCHARD_OWN_LOCAL_EDITION,ORCHARD_OWN_WIDTH,ORCHARD_OWN_HEIGHT,equalOriginalOrchardOwnCommand,
  type OrchardOwnCommand,type OrchardOwnOutcome,type OrchardOwnPhoneView,type OrchardOwnDutyView } from '../../../shared/types/r2_original_orchard_private_play.ts';
import { makeOriginalOrchardPrivateActorRoom,type OriginalOrchardOwnerHandle } from './r2_original_orchard_private_actor.ts';
import { prepareOriginalOrchardPrivatePhone,chooseOriginalOrchardPrivatePhoneService,originalOwnOrchardPhoneCustodyScope,
  originalOwnOrchardPhoneBindingDigest,type PreparedOriginalOrchardPrivatePhone,type OriginalOwnOrchardPhoneNative } from './r2_original_orchard_private_service.ts';
import type { RoomRuntimeOptions } from './room.ts';
import { bindOriginalOrchardPrivateWork } from './r2_original_orchard_private_work.ts';

type SelectedFile=ReturnType<typeof selectOriginalOrchardPrivateFile>;
type Carriage=ReturnType<typeof makeOriginalOrchardPrivateActorRoom>;
type PhoneChoice=Parameters<typeof prepareOriginalOrchardPrivatePhone>[0];
type Stage=Pick<OrchardOwnPhoneView,'frame'|'stage'|'fields'|'offers'|'held'>;
export type OriginalOwnOrchardNativeScope=Readonly<Carriage&{file:SelectedFile;clock:RoomRuntimeOptions['clock']}>;
export interface OriginalOwnOrchardNativeWork {
  installFreshOriginalLeaves():boolean;
  mountInitialOriginalShifts():boolean;
  finishFreshOriginalLeaves():boolean;
  /** Map/clock only; no body, new file writer or old installation. */
  restoreTerrainInOwnerRoot(token:object,terrain:string):boolean;
  prepareOriginalChapterInOwnerRoot(token:object,image:string):boolean;
  attachColdPassiveOriginalLeaves(frame:number,residents:string):boolean;
  resumeOriginalWorkInOwnerRoot(token:object,sections:OriginalOrchardOwnClosedCut['sections']):boolean;
  ready():boolean;
  mayAdvanceNativeWork():boolean;
  mayBeginNativeAction(handle:OriginalOrchardOwnerHandle,command:OrchardOwnCommand):boolean;
  readOwnStage(handle:OriginalOrchardOwnerHandle):Stage|null;
  readOwnDuty(handle:OriginalOrchardOwnerHandle):OrchardOwnDutyView|null;
  dispatchOwn(handle:OriginalOrchardOwnerHandle,command:OrchardOwnCommand,observeFreshJ?:(frame:number)=>void):OrchardOwnOutcome;
  readOwnResult(handle:OriginalOrchardOwnerHandle,command:OrchardOwnCommand):OrchardOwnOutcome;
  finishOriginalHeld(handle:OriginalOrchardOwnerHandle,command:OrchardOwnCommand):OrchardOwnOutcome;
  captureTerrainInOwnerRoot(token:object):string|null;
  captureCropsInOwnerRoot(token:object):string|null;
  captureChapterInOwnerRoot(token:object):string|null;
  captureProductionInOwnerRoot(token:object):string|null;
  captureResidentsLastInOwnerRoot(token:object):string|null;
  retireConfirmedNativeResidents():void;
}

/** Explicit server composition; nothing in scripts/play calls this at import.
 * The sole actual work binder builds the original native leaves on this exact Scope. */
function composeOriginalOrchardPrivatePhone(file:SelectedFile,prepared:PreparedOriginalOrchardPrivatePhone,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,clock:RoomRuntimeOptions['clock']){
  const run=makeOriginalOrchardPrivateActorRoom(file,clock),{room,world,actor}=run;
  const ownRoot=(token:object,phase:'capture'|'resume')=>
    file.ownsRoot(token,phase)&&ownsOriginalOrchardPrivateWorldRoot(token,phase,world,file.raw);
  const work=bindOriginalOrchardPrivateWork(Object.freeze({...run,file,clock}));
  let stopped=false,held=false,closed:'idle'|'confirmed'|'unknown'='idle';
  if(file.mode==='create'){
    actor.installFreshArrival(file.installingCurrent);
    if(!work.installFreshOriginalLeaves()||!work.mountInitialOriginalShifts()||
       !file.sealFreshAfterNativeMount(room,world,phase=>file.installingCurrent(phase)&&
         readOriginalOrchardPrivateFile(file.file)?.installingRoomCurrent(room,world,phase)===true)||!work.finishFreshOriginalLeaves())throw Error('The selected original Orchard work did not mount');
  }else{
    const prepared=file.prepareResumeInOwnerRoot(room,world,(root,cut)=>ownRoot(root,'resume')&&
      work.restoreTerrainInOwnerRoot(root,cut.sections.terrain)&&world.frame===cut.frame&&
      work.prepareOriginalChapterInOwnerRoot(root,cut.sections.chapter)&&ownRoot(root,'resume'));
    if(!prepared||!file.coldCurrent('idle')||
       !work.attachColdPassiveOriginalLeaves(prepared.frame,prepared.residents)||
       !file.resumeInOwnerRoot(world,(root,cut)=>ownRoot(root,'resume')&&
         actor.resumeInOwnerRoot(root,cut.sections.player,cut.sections.arrival)&&
         work.resumeOriginalWorkInOwnerRoot(root,cut.sections)&&ownRoot(root,'resume')))
      throw Error('The original Orchard cut did not resume');
  }
  const ready=()=>!stopped&&!held&&file.current('idle')&&work.ready()===true&&file.current('idle');
  if(!ready())throw Error('Original selected Orchard is not ready');
  function readOwn(h:OriginalOrchardOwnerHandle):OrchardOwnPhoneView|null{
    if(!ready()||!actor.current(h,'idle'))return null;
    const body=world.physics.bodies.get(file.ownerId),frame=world.frame,grid=world.grid,fluid=world.fluid;
    if(!body||body.id!==file.ownerId)return null;
    const pose={x:body.x,y:body.y};
    const stage=work.readOwnStage(h);
    if(!stage||stage.frame!==frame)return null;
    const prior=actor.readRetained(h);
    if(prior&&stage.held&&!equalOriginalOrchardOwnCommand(prior,stage.held))return null;
    const pending=prior??stage.held;
    // This extra local read never admits work. Missing evidence leaves the
    // original frame, offers and receipt behavior exactly as before.
    const duty=pending===null?work.readOwnDuty(h):null;
    const warm=room.exportPlayerLedgers().get(file.ownerId),cold=observePlayerLedger(file.db,file.ownerId);
    const strict=cold.kind==='canonical-empty'||cold.kind==='canonical-positive';
    const same=!!warm&&strict&&!!cold.ledger&&warm.total===cold.ledger.total&&warm.counts.size===cold.ledger.counts.size&&
      [...warm.counts].every(([id,n])=>cold.ledger!.counts.get(id)===n);
    const bag=same?Object.freeze({wheat:warm!.counts.get(123)??0,flour:warm!.counts.get(163)??0}):null;
    let terrain='';
    for(let y=0;y<ORCHARD_OWN_HEIGHT;y++)for(let x=0;x<ORCHARD_OWN_WIDTH;x++){
      const tile=grid.fieldsAt(x,y),obj=grid.objIdAt(x,y),floor=grid.floorIdAt(x,y);
      terrain+=grid.isSolidAt(x,y)?'R':tile.elev===Elevation.DEEP||tile.base===BaseFluid.SHALLOW_WATER||
        fluid.amountAt(x,y)>0?'W':obj===509||obj===516?'S':floor===301?'F':'D';
    }
    return world.frame===frame&&world.grid===grid&&world.fluid===fluid&&
      world.physics.bodies.get(file.ownerId)===body&&body.x===pose.x&&body.y===pose.y&&actor.current(h,'idle')&&ready()?
      Object.freeze({...pose,frame,terrain,bag,stage:stage.stage,fields:stage.fields,
        offers:pending||!same?Object.freeze([]):stage.offers,held:pending,move:pending===null&&work.mayAdvanceNativeWork(),duty}):null;
  }
  function ownResult(h:OriginalOrchardOwnerHandle,c:OrchardOwnCommand,settle:boolean,attemptEpoch?:string|null){
    if(!ready()||!actor.current(h,'idle'))return 'unconfirmed' as const;
    let result=settle?work.finishOriginalHeld(h,c):work.readOwnResult(h,c);
    if(!settle&&result==='unconfirmed'&&typeof attemptEpoch==='string'&&actor.knownNotRunRef(h,c,attemptEpoch)==='exact'){
      // Original native positive history always takes precedence. Only
      // an exact previously server-proven denial in its real initial
      // epoch may resolve an otherwise unavailable pure read.
      const now=work.readOwnStage(h);
      if(now?.held===null&&actor.current(h,'idle'))result='not-run';
    }
    const prior=actor.readRetained(h);
    if(prior&&equalOriginalOrchardOwnCommand(prior,c)&&result!=='unconfirmed'){
      const proved=()=>{const now=work.readOwnStage(h);return now!==null&&now.held===null&&actor.current(h,'idle');};
      if(!actor.finishKnownRetained(h,c,proved))return 'unconfirmed' as const;
    }
    return actor.current(h,'idle')&&ready()?result:'unconfirmed' as const;
  }
  const game=Object.freeze<OriginalOwnOrchardPhoneNative<OriginalOrchardOwnerHandle>>({
    file:file.file,nativeRoom:room,nativeWorld:world,ready,attachOwn:actor.attachOwn,confirmsOwn:actor.confirmsOwn,
    readOwn,observeClosed:actor.observeClosed,
    moveOwn(h,d){if(ready()&&work.mayAdvanceNativeWork())actor.moveOwn(h,d);},
    dispatchOwn(h,c,observeFreshJ){
      if(!ready()||!actor.current(h,'idle')||actor.readRetained(h)!==null)return 'unconfirmed';
      return work.mayBeginNativeAction(h,c)?work.dispatchOwn(h,c,observeFreshJ):'not-run';
    },
    beginOriginalAttempt(h,b,c){
      return ready()&&work.mayAdvanceNativeWork()&&actor.confirmsOwn(h,b)&&
        actor.beginOriginalAttempt(h,b,c)&&actor.confirmsOwn(h,b);
    },
    knownNotRunRef(h,c,attemptEpoch){
      return ready()&&work.mayAdvanceNativeWork()&&actor.current(h,'idle')?actor.knownNotRunRef(h,c,attemptEpoch):null;
    },
    recordConfirmedNotRun(h,b,c,proof){
      return ready()&&actor.confirmsOwn(h,b)&&work.readOwnStage(h)?.held===null&&
        actor.recordConfirmedNotRun(h,b,c,proof)&&actor.confirmsOwn(h,b);
    },
    readOwnResult:(h,c,attemptEpoch)=>ownResult(h,c,false,attemptEpoch),settleHeld:(h,c)=>ownResult(h,c,true),
    advanceOneNativeFrame:()=>ready()&&actor.advanceOneNativeFrame(()=>ready()&&work.mayAdvanceNativeWork()),
    finishAfterNativeTransportDrain(){
      if(!stopped||held||!file.current('idle')||!work.ready()||!work.mayAdvanceNativeWork())return false;
      const sealed=file.captureTerminalInOwnerRoot(world,token=>{
        const frame=world.frame;
        if(!ownRoot(token,'capture'))return null;
        const terrain=work.captureTerrainInOwnerRoot(token),body=terrain?actor.captureInOwnerRoot(token):null;
        const crops=body?work.captureCropsInOwnerRoot(token):null;
        const chapter=crops?work.captureChapterInOwnerRoot(token):null;
        const production=chapter?work.captureProductionInOwnerRoot(token):null;
        const residents=production?work.captureResidentsLastInOwnerRoot(token):null;
        return terrain&&body&&crops&&chapter&&production&&residents&&world.frame===frame&&ownRoot(token,'capture')?
          Object.freeze({frame,sections:Object.freeze({terrain,...body,crops,chapter,production,residents})}):null;
      });
      if(!sealed||!file.terminalConfirmed()){held=true;return false;}
      return true; // Caller below still needs transport's post-drain native readback.
    },
  });
  const service=chooseOriginalOrchardPrivatePhoneService(prepared,game,accounts,controller);
  return Object.freeze({
    handlePage:service.handlePage,handleUpgrade:service.handleUpgrade,advanceNativeFrame:service.advanceNativeFrame,
    stop(){stopped=true;service.stop();},
    finish(){
      if(closed!=='idle')return closed;
      const terminal=service.finish();
      if(terminal!=='confirmed')return terminal;
      if(!file.terminalConfirmed()){closed='unknown';return closed;}
      try{
        work.retireConfirmedNativeResidents(); // Detach only; never do a second original flush.
        closed=file.closeConfirmedTerminalFile()?'confirmed':'unknown';
      }catch{closed='unknown';}
      return closed;
    },
  });
}

type FileChoice=Readonly<{
  edition:typeof ORCHARD_OWN_LOCAL_EDITION;
  path:string;roomId:string;worldSaveId:string;saveEpoch:string;
}&({mode:'create';displayName:string}|{mode:'reopen';installation:string})>;

/** Explicit operator-selected private own play. The operator supplies a
 * genuine current local-account session object, not a browser owner id,
 * raw cookie, URL grant or unchecked binding digest. Existing scoped
 * custody must already entitle this same owner. No provision, invite,
 * listener, default scripts/play or transport registration occurs here. */
export function chooseOriginalOrchardPrivateOwnPlay(choice:FileChoice,phone:PhoneChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,
    selectedSession:LocalAuthSession,clock:RoomRuntimeOptions['clock']){
  if(!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts)||
     choice.edition!==ORCHARD_OWN_LOCAL_EDITION||phone.edition!==ORCHARD_OWN_LOCAL_EDITION||
     (choice.mode!=='create'&&choice.mode!=='reopen'))
    throw Error('Explicit original owner phone and account controller required');
  const fixed=Object.freeze({...choice});
  const scope=originalOwnOrchardPhoneCustodyScope(fixed.roomId,fixed.worldSaveId,fixed.saveEpoch);
  const auth=accounts.inspectSession(selectedSession);
  const grant=auth&&auth.session==='authenticated'?accounts.readCharacterCustody(scope,auth.principal):null;
  if(!auth||auth.session!=='authenticated'||auth.principal.issuer!==accounts.issuer||auth.principal.audience!==accounts.audience||
     !grant||grant.scope!==scope||grant.role!=='owner'||grant.entitled!==true||
     grant.principal.issuer!==auth.principal.issuer||grant.principal.audience!==auth.principal.audience||
     grant.principal.subject!==auth.principal.subject)
    throw Error('No existing authenticated own Orchard character custody');
  const bindingDigest=originalOwnOrchardPhoneBindingDigest(scope,grant.principal.issuer,grant.principal.audience,
    grant.principal.subject,grant.binding,grant.actorId);
  const ownsSelection=()=>{
    const now=accounts.inspectSession(selectedSession);
    if(!now||now.session!=='authenticated'||now.loginGeneration!==auth.loginGeneration||
       now.entitlementRevision!==auth.entitlementRevision||now.principal.issuer!==grant.principal.issuer||
       now.principal.audience!==grant.principal.audience||now.principal.subject!==grant.principal.subject)return false;
    const current=accounts.readCharacterCustody(scope,now.principal);
    return current!==null&&current.scope===scope&&current.role==='owner'&&current.entitled&&
      current.actorId===grant.actorId&&current.binding===grant.binding&&
      current.principal.issuer===grant.principal.issuer&&current.principal.audience===grant.principal.audience&&
      current.principal.subject===grant.principal.subject;
  };
  const selected=Object.freeze({edition:ORCHARD_OWN_LOCAL_EDITION,ownerId:grant.actorId,roomId:fixed.roomId,
    worldSaveId:fixed.worldSaveId,saveEpoch:fixed.saveEpoch,bindingDigest,path:fixed.path});
  if(!ownsSelection())throw Error('Changed original owner custody selection');
  // All deterministic phone module, path, actual account middleware,
  // native ws version and parser setup are resolved without a file or
  // consumer. A bad deployment choice cannot consume the last clean cut.
  const prepared=prepareOriginalOrchardPrivatePhone(phone,accounts,controller);
  if(!ownsSelection())throw Error('Original owner custody changed before file selection');
  const file=fixed.mode==='create'?
    selectOriginalOrchardPrivateFile({...selected,mode:'create',displayName:fixed.displayName,nowMs:clock.nowMs()}):
    selectOriginalOrchardPrivateFile({...selected,mode:'reopen',installation:fixed.installation});
  try{
    if(!ownsSelection())throw Error('Original owner custody was lost before native work');
    const game=composeOriginalOrchardPrivatePhone(file,prepared,accounts,controller,clock);
    if(!ownsSelection()){
      game.stop(); // Never falsely seal the possibly changed live file.
      throw Error('Original owner custody was lost before private phone publication');
    }
    return Object.freeze({...game,installation:file.installation});
  }catch(error){
    // No consumer is published on this exceptional path. Only the same
    // untouched original cold terminal connection may release its own
    // exclusive handle; A proves that directly and refuses any live/actual
    // publication attempt or uncertain native source. Never claim saved,
    // automatically reopen, change custody or hide the original failure.
    if(fixed.mode==='reopen'){
      try{file.releaseUnpublishedColdFile();}
      catch{/* Preserve the original failure and any quarantined file. */}
    }
    throw error;
  }
}
