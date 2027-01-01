/** Explicit native owner-local Salt two-tower composition. Nothing calls
 * this from ordinary Play. No listener, public entry, new player rights,
 * origin-file migration, or archived historical material is synthesized. */
import { selectOriginalSaltOwnBeaconOwner,type OriginalSaltOwnBeaconOwnerChoice } from '../auth/r2_original_salt_beacon_owner.ts';
import type { LocalAccountAuthenticator,LocalAuthSession } from '../auth/original_local_accounts.ts';
import type { LocalAccountHttpController } from '../auth/original_local_account_http.ts';
import { readOriginalSaltOwnBeaconFile,readOriginalSaltOwnBeaconWorldRoot,selectOriginalSaltOwnBeaconFile,
  runOriginalSaltOwnBeaconTurn } from '../db/r2_original_salt_beacon_private_file.ts';
import { isOriginalSaltBeaconMechanicalOperation } from '../db/r2_original_salt_beacon_mechanical_journal.ts';
import { bindOriginalSaltBeaconMechanics,readOriginalSaltBeaconStoredMechanics } from './r2_original_salt_beacon_mechanical_work.ts';
import { bindOriginalSaltOwnBeaconGeometry } from '../world/r2_salt_own_beacon_geometry.ts';
import { createOriginalSaltOwnBeaconTerrain } from '../world/r2_salt_own_beacon_terrain.ts';
import { captureOriginalSaltOwnBeaconArchive,checkOriginalSaltOwnBeaconArchiveResume,readOriginalSaltOwnBeaconArchive,
  type OriginalSaltOwnBeaconArchiveCommit,applyOriginalSaltOwnBeaconArchive,verifyOriginalSaltOwnBeaconArchiveActive,confirmOriginalSaltOwnBeaconArchive,
  originalSaltOwnBeaconArchiveRef,readOriginalSaltOwnBeaconArchiveResult,preflightOriginalSaltOwnBeaconArchiveResume }
  from '../quests/r2_original_salt_own_beacon_archive.ts';
import { makeOriginalSaltOwnBeaconActorRoom,checkpointOriginalSaltOwnBeaconActorInRoot,pinOriginalSaltOwnBeaconActor,
  type OriginalSaltOwnBeaconHandle } from './r2_original_salt_beacon_private_actor.ts';
import { chooseOriginalSaltOwnBeaconPhoneService,prepareOriginalSaltOwnBeaconPhone,readOriginalSaltOwnBeaconAttempt,
  type OriginalSaltOwnBeaconNativeApplication,type OriginalSaltOwnBeaconPhoneChoice } from './r2_original_salt_beacon_private_service.ts';
import { ORIGINAL_SALT_OWN_BEACON_ARCHIVE_TABLE } from '../db/r2_original_salt_beacon_archive_schema.ts';
import type { OriginalSaltOwnBeaconFile } from '../db/r2_original_salt_beacon_private_file.ts';
import type { RoomRuntime,RoomRuntimeOptions } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { SALT_OWN_WIDTH,SALT_OWN_HEIGHT,equalOriginalSaltOwnCommand,type SaltOwnCommand,type SaltOwnHold,
  type SaltOwnOutcome,type SaltOwnOperation } from '../../../shared/types/r2_original_salt_beacon_private_play.ts';
import { Elevation,BaseFluid } from '../../../shared/types/tile.ts';
import { BodyState } from '../../../shared/types/physics.ts';

const apps=new WeakMap<OriginalSaltOwnBeaconNativeApplication,
  Readonly<{file:OriginalSaltOwnBeaconFile;room:RoomRuntime;world:WorldSim}>>();
export function ownsOriginalSaltOwnBeaconNativeApplication(app:OriginalSaltOwnBeaconNativeApplication,
    file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim):boolean{
  const mark=apps.get(app);
  return mark?.file===file&&mark.room===room&&mark.world===world;
}
const motionRoots=new WeakMap<OriginalSaltOwnBeaconFile,Readonly<{
  room:RoomRuntime;world:WorldSim;current(h:OriginalSaltOwnBeaconHandle):boolean;
}>>();
/** Only the sole fully selected application can publish this pure genuine
 * live read. Actor consumes it before motion and after an actual own frame. */
export function recheckOriginalSaltOwnBeaconOwnMotion(file:OriginalSaltOwnBeaconFile,h:OriginalSaltOwnBeaconHandle,
    room:RoomRuntime,world:WorldSim){
  try{
    const r=motionRoots.get(file);
    return r?.room===room&&r.world===world&&r.current(h)===true;
  }catch{return false;}
}
type Choice=OriginalSaltOwnBeaconOwnerChoice&Readonly<{path:string}&(
  {mode:'create';displayName:string}|{mode:'reopen';installation:string}
)>;
type H=OriginalSaltOwnBeaconHandle;
type Selected=ReturnType<typeof selectOriginalSaltOwnBeaconFile>;
function assemble(selected:Selected,clock:RoomRuntimeOptions['clock']){
  const {file,raw}=selected;
  const f=readOriginalSaltOwnBeaconFile(file);
  if(!f)throw Error('The actual original Salt private file was not selected');
  const run=makeOriginalSaltOwnBeaconActorRoom(selected,clock),{room,world,actor}=run;
  const geometry=bindOriginalSaltOwnBeaconGeometry(file,room,world);
  const terrain=createOriginalSaltOwnBeaconTerrain(file,room,world),mechanics=bindOriginalSaltBeaconMechanics(file,room,world);
  if(!geometry||!terrain)throw Error('The exact original Salt geometry and terminal terrain holder did not bind');
  if(f.mode==='create'){
    if(!selected.installFresh(root=>{
      const r=readOriginalSaltOwnBeaconWorldRoot(root,'install',world,raw);
      if(!r||r.file!==file||r.room!==room)return false;
      const land=terrain.installFreshInOwnerRoot(root,r.nowMs);
      return land!==null&&mechanics.installFreshInOwnerRoot(root)&&
        raw.get('SELECT 1 FROM main.'+ORIGINAL_SALT_OWN_BEACON_ARCHIVE_TABLE+' LIMIT 1',[])===undefined&&
        readOriginalSaltOwnBeaconWorldRoot(root,'install',world,raw)===r;
    }))throw Error('Original Salt true native source was not fully established');
  }else{
    if(!selected.resume((root,cut)=>{
      const before=terrain.readStoredColdSource(root,cut.sections.terrain);
      // First exact stored authorities, then unpublished physical World,
      // then both original histories, then the actual V6 original body.
      return !!before&&before.current()&&actor.checkStoredColdSource(root,cut)&&
        readOriginalSaltBeaconStoredMechanics(root,file,room,world)?.anchor===cut.sections.mechanical&&
        preflightOriginalSaltOwnBeaconArchiveResume(root,file,world,cut.sections.archive)&&before.current()&&
        terrain.restoreInOwnerRoot(root,cut.sections.terrain)&&before.current()&&
        mechanics.restoreInOwnerRoot(root,cut.sections.mechanical)&&
        checkOriginalSaltOwnBeaconArchiveResume(root,file,world,cut.sections.archive)&&
        actor.resume(root,cut)&&before.current();
    }))throw Error('The exact clean original Salt cut was not safely resumed');
  }
  const nativeReady=()=>readOriginalSaltOwnBeaconFile(file)===f&&f.ownsRoom(room,world)&&f.current('idle');
  if(!nativeReady()||!terrain.idleCurrent())throw Error('Original Salt selected terrain is not ready');

  function freshProof(h:H){return nativeReady()?pinOriginalSaltOwnBeaconActor(h,file,room,world):null;}
  function options(h:H){
    const a=freshProof(h);
    if(!a||!a.current('idle'))return null;
    const m=mechanics.view(h),q=readOriginalSaltOwnBeaconArchive(h,file,room,world),held=actor.retained(h);
    if(!m||!q||m.frame!==a.frame||m.roomTick!==a.roomTick||!a.current('idle')||
       m.stage!=='closed'&&(q.archives.outbound!==null||q.archives.island!==null||q.filed!==null))return null;
    const operations:readonly SaltOwnOperation[]=Object.freeze([...m.operations,...q.offers]);
    return Object.freeze({a,m,q,held,operations});
  }
  const mapFor=(h:H):string|null=>{
    const one=freshProof(h);
    if(!one||!one.current('idle'))return null;
    const grid=world.grid,fluid=world.fluid;
    let map='';
    for(let y=0;y<SALT_OWN_HEIGHT;y++)for(let x=0;x<SALT_OWN_WIDTH;x++){
      const tile=grid.fieldsAt(x,y);
      map+=grid.isSolidAt(x,y)||tile.base===BaseFluid.ROCK?'R':
        tile.elev===Elevation.DEEP||tile.base===BaseFluid.SHALLOW_WATER||fluid.amountAt(x,y)>0?'W':'D';
    }
    return world.grid===grid&&world.fluid===fluid&&one.current('idle')?map:null;
  };
  function freshOffered(h:H,c:SaltOwnCommand){
    const v=options(h);
    if(!v||v.held!==null)return 'unknown' as const;
    const old=mechanics.readRef(h,c.ref),oldArchive=originalSaltOwnBeaconArchiveRef(h,file,room,world,c.ref);
    if(!v.a.current('idle')||old==='unknown'||oldArchive==='unknown')return 'unknown' as const;
    if(old==='used'||oldArchive==='used')return 'used' as const;
    return v.operations.includes(c.op)?'offered' as const:'not-offered' as const;
  }
  function lookup(h:H,c:SaltOwnCommand,attemptEpoch:string|null):SaltOwnOutcome {
    const proof=freshProof(h);
    if(!proof||!proof.current('idle'))return 'unconfirmed';
    const checked=isOriginalSaltBeaconMechanicalOperation(c.op)?
      mechanics.check(h,{operation:c.op,requestRef:c.ref,requestEpoch:attemptEpoch}).outcome:
      readOriginalSaltOwnBeaconArchiveResult(h,file,room,world,c.op,attemptEpoch,c.ref)!==null?'historical':'unconfirmed';
    return checked==='historical'&&proof.current('idle')?'historical':'unconfirmed';
  }
  let stopCapture=false;
  const app:OriginalSaltOwnBeaconNativeApplication=Object.freeze({
    file,room,world,ready:()=>!stopCapture&&nativeReady(),
    attach:actor.attach,confirms:actor.confirms,observeClosed:actor.observeClosed,
    move(h,d){return !stopCapture&&nativeReady()&&actor.move(h,d);},
    view(h){
      const v=options(h),map=v?mapFor(h):null;
      if(!v||map===null||!v.a.current('idle'))return null;
      const b=v.a.body,x=b.x,y=b.y;
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>=SALT_OWN_WIDTH||y<0||y>=SALT_OWN_HEIGHT)return null;
      return Object.freeze({frame:v.a.frame,x,y,terrain:map,stage:v.q.filed!==null?'filed' as const:v.m.stage,
        move:v.held===null&&b.state===BodyState.NORMAL&&b.z===0&&b.vz===0,
        shore:v.m.shore,dials:v.m.dials,archives:v.q.archives,filed:v.q.filed,
        operations:v.held===null?v.operations:Object.freeze([]),held:v.held});
    },
    offered:freshOffered,
    act(h,attempt){
      const offered=readOriginalSaltOwnBeaconAttempt(file,h,attempt,'idle');
      if(!offered||freshOffered(h,offered.command)!=='offered')return 'unconfirmed';
      if(isOriginalSaltBeaconMechanicalOperation(offered.command.op))return mechanics.act(h,attempt).outcome;
      const done=runOriginalSaltOwnBeaconTurn<OriginalSaltOwnBeaconArchiveCommit>(file,h,attempt,root=>{
        const r=readOriginalSaltOwnBeaconWorldRoot(root,'turn',world,raw);
        if(!r||r.turn?.attempt!==attempt||r.turn.handle!==h||!equalOriginalSaltOwnCommand(r.turn.command,offered.command))return null;
        const staged=applyOriginalSaltOwnBeaconArchive(root,file,room,world);
        if(staged?.status!=='ready-after-commit')return null; // Never infer a safe denial after entering the real writer.
        return Object.freeze({value:staged.candidate,verify(phase:'active'|'idle'){
          if(phase==='active')return verifyOriginalSaltOwnBeaconArchiveActive(staged.candidate,root,file,room,world);
          const got=confirmOriginalSaltOwnBeaconArchive(staged.candidate,h,file,room,world);
          return !!got&&got.operation===offered.command.op&&got.requestRef===offered.command.ref&&got.requestEpoch===offered.requestEpoch;
        }});
      });
      return done.status==='committed'?'committed':'unconfirmed';
    },
    check:lookup,
    releaseVerifiedRetained(h,hold){
      const previous=actor.retained(h);
      // A clean known-commit whose outbound result went missing is not
      // republished from a receipt row alone. Confirm the actual true V6
      // body/empty profile on this selected idle current H before release.
      if(!actor.positiveIdleCheckpoint(h))return false;
      if(previous===null)return lookup(h,hold.command,hold.attemptEpoch)==='historical'&&actor.positiveIdleCheckpoint(h);
      if(previous.attemptEpoch!==hold.attemptEpoch||!equalOriginalSaltOwnCommand(previous.command,hold.command))return false;
      return actor.releaseVerifiedRetained(h,hold,()=>lookup(h,hold.command,hold.attemptEpoch)==='historical'&&
        actor.positiveIdleCheckpoint(h));
    },
    captureAfterDrain(){
      if(stopCapture||!nativeReady())return false;
      stopCapture=true;
      return selected.capture(root=>{
        const a=readOriginalSaltOwnBeaconWorldRoot(root,'capture',world,raw);
        if(!a||a.file!==file||a.room!==room)return null;
        const terrainImage=terrain.captureInOwnerRoot(root,a.nowMs);
        const profile=terrainImage===null?null:checkpointOriginalSaltOwnBeaconActorInRoot(root,file,room,world,'capture');
        const mechanical=profile===null?null:mechanics.captureInOwnerRoot(root);
        const archive=mechanical===null?null:captureOriginalSaltOwnBeaconArchive(root,file,world);
        return terrainImage!==null&&profile!==null&&mechanical!==null&&archive!==null&&profile.current('active')&&
          readOriginalSaltOwnBeaconWorldRoot(root,'capture',world,raw)===a?
          Object.freeze({terrain:terrainImage,player:profile.image,mechanical,archive}):null;
      })&&selected.terminalConfirmed();
    },
  });
  apps.set(app,Object.freeze({file,room,world}));
  if(motionRoots.has(file))throw Error('Original Salt motion source was already mounted');
  motionRoots.set(file,Object.freeze({room,world,current(h:H){
    if(stopCapture||!nativeReady())return false;
    const v=options(h);
    return !!v&&v.held===null&&v.a.body.state===BodyState.NORMAL&&v.a.body.z===0&&v.a.body.vz===0&&
      v.a.current('idle')&&nativeReady();
  }}));
  return app;
}

/** The operator must explicitly select this exact edition, already existing
 * own local account custody, physical file create/reopen and reviewed stand-
 * alone module. Return only route handlers; no socket listen or timer start. */
export async function chooseOriginalSaltOwnBeaconPrivatePlay(choice:Choice,phone:OriginalSaltOwnBeaconPhoneChoice,
    accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,session:LocalAuthSession,
    clock:RoomRuntimeOptions['clock']){
  const c=Object.freeze({...choice});
  if(c.edition!==phone.edition||c.mode!=='create'&&c.mode!=='reopen')throw Error('Explicit original Salt own selection required');
  const owner=await selectOriginalSaltOwnBeaconOwner(c,accounts,controller,session);
  if(!owner)throw Error('No exact pre-existing selected Salt owner custody');
  const prepared=await prepareOriginalSaltOwnBeaconPhone(phone,accounts,controller);
  const selected=c.mode==='create'?
    selectOriginalSaltOwnBeaconFile(owner,{mode:'create',path:c.path,displayName:c.displayName,nowMs:clock.nowMs()}):
    selectOriginalSaltOwnBeaconFile(owner,{mode:'reopen',path:c.path,installation:c.installation});
  try{
    const app=assemble(selected,clock),service=chooseOriginalSaltOwnBeaconPhoneService(prepared,app,accounts,controller);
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
