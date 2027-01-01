/** Explicit native owner-local Cloud empty kit composition. Nothing calls
 * this from ordinary Play. No listener, public entry, new player rights,
 * old preview authority, cargo, or formal chapter is synthesized. */
import { selectOriginalCloudOwnEmptyKitOwner,type OriginalCloudOwnEmptyKitOwnerChoice } from '../auth/r2_original_cloud_empty_kit_owner.ts';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { readOriginalCloudOwnEmptyKitFile,readOriginalCloudOwnEmptyKitWorldRoot,selectOriginalCloudOwnEmptyKitFile,
  type OriginalCloudOwnEmptyKitFile } from '../db/r2_original_cloud_empty_kit_private_file.ts';
import { bindOriginalCloudEmptyKitJournal,readOriginalCloudEmptyKitStoredJournal } from './r2_original_cloud_empty_kit_work.ts';
import { readOriginalCloudEmptyKitJournalIdle,type OriginalCloudEmptyKitJournalEntry }
  from '../db/r2_original_cloud_empty_kit_journal.ts';
import { bindOriginalCloudOwnEmptyKitGeometry } from '../world/r2_cloud_own_empty_kit_geometry.ts';
import { createOriginalCloudOwnEmptyKitTerrain } from '../world/r2_cloud_own_empty_kit_terrain.ts';
import { originalCloudOwnEmptyKitMapRows } from '../world/r2_cloud_own_empty_kit_layout.ts';
import { makeOriginalCloudOwnEmptyKitActorRoom,checkpointOriginalCloudOwnEmptyKitActorInRoot,pinOriginalCloudOwnEmptyKitActor,
  type OriginalCloudOwnEmptyKitHandle } from './r2_original_cloud_empty_kit_private_actor.ts';
import { chooseOriginalCloudOwnEmptyKitPhoneService,prepareOriginalCloudOwnEmptyKitPhone,
  readOriginalCloudOwnEmptyKitAttempt,type OriginalCloudOwnEmptyKitNativeApplication,type OriginalCloudOwnEmptyKitPhoneChoice }
  from './r2_original_cloud_empty_kit_private_service.ts';
import type { RoomRuntime,RoomRuntimeOptions } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { CLOUD_OWN_WIDTH,CLOUD_OWN_HEIGHT,equalOriginalCloudOwnCommand,originalCloudPhoneRef,
  type CloudOwnCommand,type CloudOwnOutcome } from '../../../shared/types/r2_original_cloud_empty_kit_private_play.ts';
import { BodyState } from '../../../shared/types/physics.ts';

const apps=new WeakMap<OriginalCloudOwnEmptyKitNativeApplication,
  Readonly<{file:OriginalCloudOwnEmptyKitFile;room:RoomRuntime;world:WorldSim}>>();
export function ownsOriginalCloudOwnEmptyKitNativeApplication(app:OriginalCloudOwnEmptyKitNativeApplication,
    file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim):boolean{
  const mark=apps.get(app);
  return mark?.file===file&&mark.room===room&&mark.world===world;
}
const motionRoots=new WeakMap<OriginalCloudOwnEmptyKitFile,Readonly<{
  room:RoomRuntime;world:WorldSim;current(h:OriginalCloudOwnEmptyKitHandle):boolean;
}>>();
/** Only the sole fully selected application can publish this pure genuine
 * live read. Actor consumes it before motion and after an actual own frame. */
export function recheckOriginalCloudOwnEmptyKitOwnMotion(file:OriginalCloudOwnEmptyKitFile,h:OriginalCloudOwnEmptyKitHandle,
    room:RoomRuntime,world:WorldSim){
  try{
    const r=motionRoots.get(file);
    return r?.room===room&&r.world===world&&r.current(h)===true;
  }catch{return false;}
}
type Choice=OriginalCloudOwnEmptyKitOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';installation:string}
)>;
type H=OriginalCloudOwnEmptyKitHandle;
type Selected=ReturnType<typeof selectOriginalCloudOwnEmptyKitFile>;
function assemble(selected:Selected,clock:RoomRuntimeOptions['clock']){
  const {file,raw}=selected;
  const f=readOriginalCloudOwnEmptyKitFile(file);
  if(!f)throw Error('The actual original Cloud private file was not selected');
  const run=makeOriginalCloudOwnEmptyKitActorRoom(selected,clock),{room,world,actor}=run;
  const geometry=bindOriginalCloudOwnEmptyKitGeometry(file,room,world);
  const terrain=createOriginalCloudOwnEmptyKitTerrain(file,room,world);
  if(!geometry||!terrain)throw Error('The original Cloud empty kit terrain did not bind');
  const journal=bindOriginalCloudEmptyKitJournal(file,room,world);
  if(f.mode==='create'){
    if(!selected.installFresh(root=>{
      const r=readOriginalCloudOwnEmptyKitWorldRoot(root,'install',world,raw);
      if(!r||r.file!==file||r.room!==room)return false;
      const physical=terrain.installFreshInOwnerRoot(root,r.nowMs);
      return physical!==null&&journal.installFreshInOwnerRoot(root)&&
        readOriginalCloudOwnEmptyKitWorldRoot(root,'install',world,raw)===r;
    }))throw Error('Original Cloud empty kit native installation was not positively established');
  }else{
    if(!selected.resume((root,cut)=>{
      const r=readOriginalCloudOwnEmptyKitWorldRoot(root,'resume',world,raw);
      const stored=terrain.readStoredColdSource(root,cut.sections.terrain);
      // Exact sealed real V5 and independent V6/journal first, actual
      // unpublished original World restore second, actual body last.
      return !!r&&r.sections===cut.sections&&!!stored&&stored.current()&&actor.checkStoredColdSource(root,cut)&&
        readOriginalCloudEmptyKitStoredJournal(root,file,room,world)?.anchor===cut.sections.journal&&stored.current()&&
        terrain.restoreInOwnerRoot(root,cut.sections.terrain)&&journal.restoreInOwnerRoot(root,cut.sections.journal)&&
        actor.resume(root,cut)&&journal.restoreInOwnerRoot(root,cut.sections.journal)&&stored.current()&&
        readOriginalCloudOwnEmptyKitWorldRoot(root,'resume',world,raw)===r;
    }))throw Error('Original Cloud empty kit clean native cut was not safely resumed');
  }
  const nativeReady=()=>readOriginalCloudOwnEmptyKitFile(file)===f&&f.ownsRoom(room,world)&&f.current('idle');
  const localSourceReady=()=>nativeReady()&&terrain.idleCurrent()&&
    readOriginalCloudEmptyKitJournalIdle(file)!==null&&nativeReady();
  if(!localSourceReady())throw Error('Original Cloud empty kit native terrain and journal are not ready');
  const rows=originalCloudOwnEmptyKitMapRows(),map=rows.join('');
  if(rows.length!==CLOUD_OWN_HEIGHT||rows.some(row=>row.length!==CLOUD_OWN_WIDTH||/[^RD]/.test(row)))
    throw Error('Original Cloud dry projection is not the exact authored layout');

  function freshProof(h:H){return nativeReady()?pinOriginalCloudOwnEmptyKitActor(h,file,room,world):null;}
  function options(h:H){
    const a=freshProof(h);
    if(!a||!a.current('idle'))return null;
    const j=journal.view(h),held=actor.retained(h);
    return j&&j.frame===a.frame&&j.roomTick===a.roomTick&&j.operations.length<=1&&a.current('idle')?
      Object.freeze({a,j,held}):null;
  }
  function freshOffered(h:H,c:CloudOwnCommand){
    const v=options(h);
    if(!v||v.held!==null)return 'unknown' as const;
    const old=journal.readRef(h,c.ref);
    if(!v.a.current('idle'))return 'unknown' as const;
    if(old!=='clear')return old;
    const offered=journal.offered(h,c);
    if(!v.a.current('idle')||offered==='offered'&&!v.j.operations.includes(c.op))return 'unknown' as const;
    return offered;
  }
  function receiptMatches(receipt:OriginalCloudEmptyKitJournalEntry|null,c:CloudOwnCommand,epoch:string|null){
    return receipt!==null&&receipt.operation===c.op&&receipt.requestRef===c.ref&&
      receipt.shape===('shape' in c?c.shape:null)&&originalCloudPhoneRef(receipt.requestEpoch)&&
      (epoch===null||receipt.requestEpoch===epoch);
  }
  function lookup(h:H,c:CloudOwnCommand,requestEpoch:string|null):CloudOwnOutcome{
    const a=freshProof(h);
    if(!a||!a.current('idle'))return 'unconfirmed';
    const got=journal.check(h,{command:c,requestEpoch});
    return got.outcome==='historical'&&receiptMatches(got.receipt,c,requestEpoch)&&a.current('idle')?
      'historical':'unconfirmed';
  }

  let stopCapture=false;
  const app:OriginalCloudOwnEmptyKitNativeApplication=Object.freeze({
    file,room,world,ready:()=>!stopCapture&&nativeReady(),
    attach(binding){
      // Before trusting even the first actual blank native owner actor,
      // positively reprove this real V5 and the same selected own journal.
      return !stopCapture&&localSourceReady()?actor.attach(binding):Object.freeze({status:'not-admitted' as const});
    },
    confirms:actor.confirms,observeClosed:actor.observeClosed,
    move(h,d){return !stopCapture&&nativeReady()&&actor.move(h,d);},
    view(h){
      const v=options(h);
      if(!v||!v.a.current('idle'))return null;
      const b=v.a.body,x=b.x,y=b.y;
      // Read the real warm terrain proof from ECO options; the flat
      // presentational R/D map above is never its physical authority.
      if(!geometry.dryAt(x,y,b.z,b.radius)||!v.a.current('idle'))return null;
      return Object.freeze({frame:v.a.frame,x,y,terrain:map,
        move:v.held===null&&b.state===BodyState.NORMAL&&b.z===0&&b.vz===0,
        ...v.j.progress,operations:v.held===null?v.j.operations:Object.freeze([]),held:v.held});
    },
    offered:freshOffered,
    act(h,attempt){
      const a=readOriginalCloudOwnEmptyKitAttempt(file,h,attempt,'idle');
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
      if(previous.attemptEpoch!==hold.attemptEpoch||!equalOriginalCloudOwnCommand(previous.command,hold.command))return false;
      return actor.releaseVerifiedRetained(h,hold,()=>lookup(h,hold.command,hold.attemptEpoch)==='historical'&&
        actor.positiveIdleCheckpoint(h));
    },
    captureAfterDrain(){
      if(stopCapture||!nativeReady())return false;
      stopCapture=true;
      return selected.capture(root=>{
        const r=readOriginalCloudOwnEmptyKitWorldRoot(root,'capture',world,raw);
        if(!r||r.file!==file||r.room!==room)return null;
        const physical=terrain.captureInOwnerRoot(root,r.nowMs);
        const player=physical===null?null:checkpointOriginalCloudOwnEmptyKitActorInRoot(root,file,room,world,'capture');
        const paper=player===null?null:journal.captureInOwnerRoot(root);
        return physical!==null&&player!==null&&paper!==null&&player.current('active')&&
          readOriginalCloudOwnEmptyKitWorldRoot(root,'capture',world,raw)===r?
          Object.freeze({terrain:physical,player:player.image,journal:paper}):null;
      })&&selected.terminalConfirmed();
    },
  });
  apps.set(app,Object.freeze({file,room,world}));
  if(motionRoots.has(file))throw Error('Original Cloud motion source was already mounted');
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
export async function chooseOriginalCloudOwnEmptyKitPrivatePlay(choice:Choice,phone:OriginalCloudOwnEmptyKitPhoneChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession){
  const c=Object.freeze({...choice});
  // The selected real Room gets the host's clock, not a caller's simulated
  // ticks/timestamps; the actor denies a rollback rather than guessing.
  const clock:RoomRuntimeOptions['clock']=Object.freeze({nowMs:()=>Date.now()});
  if(c.edition!==phone.edition||c.mode!=='create'&&c.mode!=='reopen')throw Error('Explicit original Cloud own selection required');
  const owner=await selectOriginalCloudOwnEmptyKitOwner(c,accounts,controller,session);
  if(!owner)throw Error('No exact pre-existing selected Cloud owner custody');
  const prepared=await prepareOriginalCloudOwnEmptyKitPhone(phone,accounts,controller);
  const selected=c.mode==='create'?
    selectOriginalCloudOwnEmptyKitFile(owner,{mode:'create',path:c.path,displayName:c.displayName,nowMs:clock.nowMs()}):
    selectOriginalCloudOwnEmptyKitFile(owner,{mode:'reopen',path:c.path,installation:c.installation});
  try{
    const app=assemble(selected,clock),service=chooseOriginalCloudOwnEmptyKitPhoneService(prepared,app,accounts,controller);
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
