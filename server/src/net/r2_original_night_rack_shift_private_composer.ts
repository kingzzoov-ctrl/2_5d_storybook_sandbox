/** Explicit native owner-local Night Kiln rack shift composition. Nothing
 * calls this from ordinary Play. No listener, public entry, new player rights,
 * generic chest registration, lamp/heat action, or formal chapter. */
import { selectOriginalNightOwnRackShiftOwner,type OriginalNightOwnRackShiftOwnerChoice } from '../auth/r2_original_night_rack_shift_owner.ts';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { readOriginalNightOwnRackShiftFile,readOriginalNightOwnRackShiftWorldRoot,selectOriginalNightOwnRackShiftFile,
  type OriginalNightOwnRackShiftFile } from '../db/r2_original_night_rack_shift_private_file.ts';
import { bindOriginalNightRackShiftJournal,readOriginalNightRackShiftStoredJournal } from './r2_original_night_rack_shift_work.ts';
import { readOriginalNightRackShiftJournalIdle,readOriginalNightRackShiftJournalRoot,type OriginalNightRackShiftJournalEntry }
  from '../db/r2_original_night_rack_shift_journal.ts';
import { bindOriginalNightOwnRackShiftGeometry } from '../world/r2_night_own_rack_shift_geometry.ts';
import { createOriginalNightOwnRackShiftTerrain } from '../world/r2_night_own_rack_shift_terrain.ts';
import { originalNightOwnRackShiftMapRows } from '../world/r2_night_own_rack_shift_layout.ts';
import { makeOriginalNightOwnRackShiftActorRoom,checkpointOriginalNightOwnRackShiftActorInRoot,pinOriginalNightOwnRackShiftActor,
  type OriginalNightOwnRackShiftHandle } from './r2_original_night_rack_shift_private_actor.ts';
import { chooseOriginalNightOwnRackShiftPhoneService,prepareOriginalNightOwnRackShiftPhone,
  readOriginalNightOwnRackShiftAttempt,type OriginalNightOwnRackShiftNativeApplication,type OriginalNightOwnRackShiftPhoneChoice }
  from './r2_original_night_rack_shift_private_service.ts';
import type { RoomRuntime,RoomRuntimeOptions } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { NIGHT_OWN_WIDTH,NIGHT_OWN_HEIGHT,equalOriginalNightOwnCommand,originalNightPhoneRef,
  projectOriginalNightOwnProgress,equalOriginalNightOwnProgress,
  type NightOwnCommand,type NightOwnOutcome } from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import { BodyState } from '../../../shared/types/physics.ts';

const apps=new WeakMap<OriginalNightOwnRackShiftNativeApplication,
  Readonly<{file:OriginalNightOwnRackShiftFile;room:RoomRuntime;world:WorldSim}>>();
export function ownsOriginalNightOwnRackShiftNativeApplication(app:OriginalNightOwnRackShiftNativeApplication,
    file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim):boolean{
  const mark=apps.get(app);
  return mark?.file===file&&mark.room===room&&mark.world===world;
}
const motionRoots=new WeakMap<OriginalNightOwnRackShiftFile,Readonly<{
  room:RoomRuntime;world:WorldSim;current(h:OriginalNightOwnRackShiftHandle):boolean;
}>>();
/** Only the sole fully selected application can publish this pure genuine
 * live read. Actor consumes it before motion and after an actual own frame. */
export function recheckOriginalNightOwnRackShiftOwnMotion(file:OriginalNightOwnRackShiftFile,h:OriginalNightOwnRackShiftHandle,
    room:RoomRuntime,world:WorldSim){
  try{
    const r=motionRoots.get(file);
    return r?.room===room&&r.world===world&&r.current(h)===true;
  }catch{return false;}
}
type Choice=OriginalNightOwnRackShiftOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';installation:string}
)>;
type H=OriginalNightOwnRackShiftHandle;
type Selected=ReturnType<typeof selectOriginalNightOwnRackShiftFile>;
function assemble(selected:Selected,clock:RoomRuntimeOptions['clock']){
  const {file,raw}=selected;
  const f=readOriginalNightOwnRackShiftFile(file);
  if(!f)throw Error('The actual original Night Kiln private file was not selected');
  const run=makeOriginalNightOwnRackShiftActorRoom(selected,clock),{room,world,actor}=run;
  const geometry=bindOriginalNightOwnRackShiftGeometry(file,room,world);
  const terrain=createOriginalNightOwnRackShiftTerrain(file,room,world);
  if(!geometry||!terrain)throw Error('The original Night Kiln rack shift terrain did not bind');
  const journal=bindOriginalNightRackShiftJournal(file,room,world);
  if(f.mode==='create'){
    if(!selected.installFresh(root=>{
      const r=readOriginalNightOwnRackShiftWorldRoot(root,'install',world,raw);
      if(!r||r.file!==file||r.room!==room)return false;
      const physical=terrain.installFreshInOwnerRoot(root,r.nowMs);
      const stock=physical===null?null:terrain.readFreshInstalledCut(root);
      return stock!==null&&stock.stage==='stock'&&stock.frame===0&&stock.current()&&
        journal.installFreshInOwnerRoot(root)&&stock.current()&&
        readOriginalNightOwnRackShiftWorldRoot(root,'install',world,raw)===r;
    }))throw Error('Original Night Kiln rack shift native installation was not positively established');
  }else{
    if(!selected.resume((root,cut)=>{
      const r=readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,raw);
      if(!r||r.sections!==cut.sections)return false;
      const stored=terrain.readStoredColdSource(root,cut.sections.terrain);
      if(!stored||!stored.current()||!actor.checkStoredColdSource(root,cut))return false;
      const paper=readOriginalNightRackShiftStoredJournal(root,file,room,world);
      // Prove the actual durable stage/slot image and native V6 before
      // hydrating anything. No inferred prop or recovered body from old
      // rehearsal. Bind the same selected cold source again after restore.
      if(!paper||paper.anchor!==cut.sections.journal||paper.physicalStage!==stored.stage||!stored.current()||
         !terrain.restoreInOwnerRoot(root,cut.sections.terrain)||!journal.restoreInOwnerRoot(root,cut.sections.journal))return false;
      const restored=terrain.readTerrainCutCold(root,'resume');
      if(!restored||restored.stage!==paper.physicalStage||!restored.current()||
         !actor.resume(root,cut)||!journal.restoreInOwnerRoot(root,cut.sections.journal))return false;
      const after=readOriginalNightRackShiftStoredJournal(root,file,room,world);
      return !!after&&after.anchor===paper.anchor&&after.physicalStage===paper.physicalStage&&stored.current()&&
        restored.current()&&readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,raw)===r;
    }))throw Error('Original Night Kiln rack shift clean native cut was not safely resumed');
  }
  const nativeReady=()=>readOriginalNightOwnRackShiftFile(file)===f&&f.ownsRoom(room,world)&&f.current('idle');
  const localSourceReady=()=>{
    if(!nativeReady())return false;
    const actual=terrain.readTerrainCut('idle'),paper=readOriginalNightRackShiftJournalIdle(file);
    return !!actual&&!!paper&&actual.stage===paper.physicalStage&&actual.current()&&nativeReady();
  };
  if(!localSourceReady())throw Error('Original Night Kiln rack shift native terrain and journal are not ready');
  const rows=originalNightOwnRackShiftMapRows(),map=rows.join('');
  if(rows.length!==NIGHT_OWN_HEIGHT||rows.some(row=>row.length!==NIGHT_OWN_WIDTH||/[^RD]/.test(row)))
    throw Error('Original Night Kiln dry projection is not the exact authored layout');

  function freshProof(h:H){return nativeReady()?pinOriginalNightOwnRackShiftActor(h,file,room,world):null;}
  function options(h:H){
    const a=freshProof(h);
    if(!a||!a.current('idle'))return null;
    const j=journal.view(h),held=actor.retained(h);
    return j&&j.frame===a.frame&&j.roomTick===a.roomTick&&j.operations.length<=1&&a.current('idle')?
      Object.freeze({a,j,held}):null;
  }
  function freshOffered(h:H,c:NightOwnCommand){
    const v=options(h);
    if(!v||v.held!==null)return 'unknown' as const;
    const old=journal.readRef(h,c.ref);
    if(!v.a.current('idle'))return 'unknown' as const;
    if(old!=='clear')return old;
    // A deliberately wrong manual answer is not an original turn and never
    // enters the native writer, even when its operation token is current.
    if(c.op==='file-story'&&c.answer!=='confirm-return-first')return 'not-offered' as const;
    const offered=journal.offered(h,c);
    if(!v.a.current('idle')||offered==='offered'&&!v.j.operations.includes(c.op))return 'unknown' as const;
    return offered;
  }
  function receiptMatches(receipt:OriginalNightRackShiftJournalEntry|null,c:NightOwnCommand,epoch:string|null){
    return receipt!==null&&receipt.operation===c.op&&receipt.requestRef===c.ref&&
      receipt.answer===(c.op==='file-story'?c.answer:null)&&originalNightPhoneRef(receipt.requestEpoch)&&
      (epoch===null||receipt.requestEpoch===epoch);
  }
  function lookup(h:H,c:NightOwnCommand,requestEpoch:string|null):NightOwnOutcome{
    const a=freshProof(h);
    if(!a||!a.current('idle'))return 'unconfirmed';
    const got=journal.check(h,{command:c,requestEpoch});
    return got.outcome==='historical'&&receiptMatches(got.receipt,c,requestEpoch)&&a.current('idle')?
      'historical':'unconfirmed';
  }

  let stopCapture=false;
  const app:OriginalNightOwnRackShiftNativeApplication=Object.freeze({
    file,room,world,ready:()=>!stopCapture&&nativeReady(),
    attach(binding){
      // Confirm the true same V5 slots and canonical custody before and
      // after admitting a real owner with the originally empty item ledger.
      if(stopCapture||!localSourceReady())return Object.freeze({status:'not-admitted' as const});
      const attached=actor.attach(binding);
      return attached.status==='bound'&&!localSourceReady()?Object.freeze({status:'unconfirmed' as const}):attached;
    },
    confirms:actor.confirms,observeClosed:actor.observeClosed,
    move(h,d){return !stopCapture&&nativeReady()&&actor.move(h,d);},
    view(h){
      const v=options(h);
      if(!v||!v.a.current('idle'))return null;
      const b=v.a.body,x=b.x,y=b.y;
      // ECO's warm proof is actual physical slot stage plus full owner
      // native cut, not the immutable presentational R/D floor map.
      const progress=projectOriginalNightOwnProgress(v.j.progress.receipts);
      if(!progress||!equalOriginalNightOwnProgress(progress,v.j.progress)||
         !geometry.dryAt(x,y,b.z,b.radius)||!v.a.current('idle'))return null;
      return Object.freeze({frame:v.a.frame,x,y,terrain:map,
        move:v.held===null&&b.state===BodyState.NORMAL&&b.z===0&&b.vz===0,
        notice:v.held===null&&v.j.notice,
        ...progress,operations:v.held===null?v.j.operations:Object.freeze([]),held:v.held});
    },
    offered:freshOffered,
    act(h,attempt){
      const a=readOriginalNightOwnRackShiftAttempt(file,h,attempt,'idle');
      if(!a||freshOffered(h,a.command)!=='offered')return 'unconfirmed';
      const got=journal.act(h,attempt);
      if(got.outcome==='not-run'&&got.receipt===null)return 'not-run';
      if(got.outcome!=='committed'||!receiptMatches(got.receipt,a.command,a.requestEpoch)||
         got.receipt?.attemptSequence!==a.seq||got.receipt.frame!==a.frame)return 'unconfirmed';
      return 'committed';
    },
    check:lookup,
    releaseVerifiedRetained(h,hold){
      const previous=actor.retained(h);
      // Lost output after a positively known COMMIT is not repaired from
      // a receipt alone. Require the genuine, still same idle V6 body.
      if(!actor.positiveIdleCheckpoint(h))return false;
      if(previous===null)return lookup(h,hold.command,hold.attemptEpoch)==='historical'&&actor.positiveIdleCheckpoint(h);
      if(previous.attemptEpoch!==hold.attemptEpoch||!equalOriginalNightOwnCommand(previous.command,hold.command))return false;
      return actor.releaseVerifiedRetained(h,hold,()=>lookup(h,hold.command,hold.attemptEpoch)==='historical'&&
        actor.positiveIdleCheckpoint(h));
    },
    captureAfterDrain(){
      if(stopCapture||!nativeReady())return false;
      stopCapture=true;
      return selected.capture(root=>{
        const r=readOriginalNightOwnRackShiftWorldRoot(root,'capture',world,raw);
        if(!r||r.file!==file||r.room!==room)return null;
        const physical=terrain.captureInOwnerRoot(root,r.nowMs);
        const cut=physical===null?null:terrain.readTerrainCutCold(root,'capture');
        const player=cut===null?null:checkpointOriginalNightOwnRackShiftActorInRoot(root,file,room,world,'capture');
        const paper=player===null?null:journal.captureInOwnerRoot(root);
        const actual=paper===null?null:readOriginalNightRackShiftJournalRoot(root,file,room,world,'capture');
        return physical!==null&&cut!==null&&cut.current()&&player!==null&&paper!==null&&actual!==null&&
          actual.anchor===paper&&actual.physicalStage===cut.stage&&player.current('active')&&
          readOriginalNightOwnRackShiftWorldRoot(root,'capture',world,raw)===r?
          Object.freeze({terrain:physical,player:player.image,journal:paper}):null;
      })&&selected.terminalConfirmed();
    },
  });
  apps.set(app,Object.freeze({file,room,world}));
  if(motionRoots.has(file))throw Error('Original Night Kiln motion source was already mounted');
  motionRoots.set(file,Object.freeze({room,world,current(h:H){
    if(stopCapture||!nativeReady())return false;
    const v=options(h),b=v?.a.body;
    return !!v&&!!b&&v.held===null&&b.state===BodyState.NORMAL&&b.z===0&&b.vz===0&&
      geometry.dryAt(b.x,b.y,b.z,b.radius)&&v.a.current('idle')&&nativeReady();
  }}));
  return app;
}

/** The operator must explicitly select this exact edition, already existing
 * own local account custody, physical file create/reopen and reviewed stand-
 * alone module. Return only route handlers; no socket listen or timer start. */
export async function chooseOriginalNightOwnRackShiftPrivatePlay(choice:Choice,phone:OriginalNightOwnRackShiftPhoneChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession){
  const c=Object.freeze({...choice});
  // The selected real Room gets the host's clock, not a caller's simulated
  // ticks/timestamps; the actor denies a rollback rather than guessing.
  const clock:RoomRuntimeOptions['clock']=Object.freeze({nowMs:()=>Date.now()});
  if(c.edition!==phone.edition||c.mode!=='create'&&c.mode!=='reopen')throw Error('Explicit original Night Kiln own selection required');
  const owner=await selectOriginalNightOwnRackShiftOwner(c,accounts,controller,session);
  if(!owner)throw Error('No exact pre-existing selected Night Kiln owner custody');
  const prepared=await prepareOriginalNightOwnRackShiftPhone(phone,accounts,controller);
  const selected=c.mode==='create'?
    selectOriginalNightOwnRackShiftFile(owner,{mode:'create',path:c.path,displayName:c.displayName,nowMs:clock.nowMs()}):
    selectOriginalNightOwnRackShiftFile(owner,{mode:'reopen',path:c.path,installation:c.installation});
  try{
    const app=assemble(selected,clock),service=chooseOriginalNightOwnRackShiftPhoneService(prepared,app,accounts,controller);
    let terminal:'pending'|'confirmed'|'unknown'='pending';
    return Object.freeze({installation:selected.installation,handlePage:service.handlePage,handleUpgrade:service.handleUpgrade,
      stop:service.stop,
      finish(){
        if(terminal!=='pending')return terminal;
        const drained=service.finish();
        if(drained==='pending')return drained;
        terminal=drained==='confirmed'&&selected.terminalConfirmed()&&selected.closeConfirmedTerminalFile()?'confirmed':'unknown';
        return terminal;
      },
    });
  }catch(error){
    if(c.mode==='reopen'){
      try{selected.releaseUnpublishedColdFile();}catch{/* Do not hide the original failure or claim release. */}
    }
    throw error;
  }
}
