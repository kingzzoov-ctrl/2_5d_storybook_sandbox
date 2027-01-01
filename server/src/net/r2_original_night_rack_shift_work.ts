/** Work port for one selected owner, physical empty rack crate and two
 * independent original records. No bag, container, other slot, reward or new
 * writer. The only mutation path exchanges one real same-root V5 cell
 * and appends its matching positive journal record alongside native V6. */
import {
  equalOriginalNightOwnCommand, originalNightPhoneRef, readOriginalNightOwnCommand,
  type NightOwnCommand, type NightOwnOutcome,
} from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import { readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from '../db/driver.sqlite.ts';
import {
  PLAYER_LEDGER_TOTAL_KEY, PLAYER_LEDGER_VERSION, PLAYER_LEDGER_VERSION_KEY,
} from '../db/repo.ts';
import {
  readOriginalNightOwnRackShiftFile, readOriginalNightOwnRackShiftWorldRoot, runOriginalNightOwnRackShiftTurn,
  type OriginalNightOwnRackShiftFile, type OriginalNightOwnRackShiftRoot,
} from '../db/r2_original_night_rack_shift_private_file.ts';
import {
  initializeOriginalNightRackShiftJournal, prepareOriginalNightRackShiftAppend,
  readOriginalNightRackShiftJournalIdle, readOriginalNightRackShiftJournalRoot,
  type OriginalNightRackShiftJournalEntry, type OriginalNightRackShiftJournalRead,
} from '../db/r2_original_night_rack_shift_journal.ts';
import { ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE } from '../db/r2_original_night_rack_shift_journal_schema.ts';
import { r2NightOldActionFact, type R2NightOldAction } from '../quests/r2_original_night_rack_shift_story.ts';
import {
  readOriginalNightOwnRackShiftGeometry, type NightOwnRackShiftStepProof,
} from '../world/r2_night_own_rack_shift_geometry.ts';
import { originalNightOwnRackShiftCrateTransition } from '../world/r2_night_own_rack_shift_layout.ts';
import { readOriginalNightOwnRackShiftTerrain } from '../world/r2_night_own_rack_shift_terrain.ts';
import {
  pinOriginalNightOwnRackShiftActor, type OriginalNightOwnRackShiftHandle,
} from './r2_original_night_rack_shift_private_actor.ts';
import {
  readOriginalNightOwnRackShiftAttempt, type OriginalNightOwnRackShiftAttempt,
} from './r2_original_night_rack_shift_private_service.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Phase='idle'|'active';
type ColdUse='capture'|'resume';
type NativeTerrain=NonNullable<ReturnType<typeof readOriginalNightOwnRackShiftTerrain>>;
type Cut=NonNullable<ReturnType<NativeTerrain['readTerrainCut']>>;
const bound=new WeakMap<OriginalNightOwnRackShiftFile,Readonly<{room:RoomRuntime;world:WorldSim}>>();
const table='main.'+ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE;
const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const tickNo=(n:unknown):n is number=>whole(n)&&n<=0xffffffff;
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});

function sameCut(a:Cut,b:Cut) {
  return a.stage===b.stage&&a.frame===b.frame&&a.storedFrame===b.storedFrame&&a.anchor===b.anchor;
}
function proves(row:OriginalNightRackShiftJournalRead,c:Cut,tick:number) {
  const last=row.entries.at(-1), placement=row.entries.find(e=>e.operation==='deliver-crate'),
    exchange=placement??row.entries.find(e=>e.operation==='take-crate');
  return tickNo(tick)&&tickNo(c.frame)&&tickNo(c.storedFrame)&&c.frame===tick&&c.storedFrame<=c.frame&&
    row.physicalStage===c.stage&&(!last||(last.frame<=c.frame&&last.roomTick<=tick))&&
    // Actual prop mutations checkpoint physical V5 on their own frame. A
    // read, mark, or file only needs the previous physical cut; native close
    // later advances the stored clock without rewriting any other prop.
    (!exchange||exchange.frame<=c.storedFrame)&&c.current();
}
function point(proof:NightOwnRackShiftStepProof) {
  return JSON.stringify([proof.step,proof.stage,proof.frame,proof.roomTick,proof.actorId,proof.foot,proof.markers]);
}
function actualBinding(file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim) {
  const w=bound.get(file);
  return w?.room===room&&w.world===world;
}
function readable(file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim,phase:Phase) {
  const f=readOriginalNightOwnRackShiftFile(file);
  return actualBinding(file,room,world)&&!!f&&f.ownsRoom(room,world)&&f.current(phase)&&
    readOriginalNodeSqliteNativeTransactionActive(f.raw)===(phase==='active');
}

function persistedOwnEconomyEmpty(raw:SqlConnection,ownerId:string):boolean {
  const owners=raw.all('SELECT id,inventory_json FROM main.users WHERE id=? LIMIT 2',[ownerId]),
    u=owners[0];
  return owners.length===1&&u?.id===ownerId&&u.inventory_json===emptyLedger&&
    raw.get('SELECT instance_id FROM main.ai_item_instances WHERE owner_id=? LIMIT 1',[ownerId])===undefined;
}

/** Compare the actual sealed terminal source BEFORE any hydration.
 * The selected Host separately validates native V6/full profile. Neither
 * this read nor the exact rendered text can promote an old attempt. */
export function readOriginalNightRackShiftStoredJournal(
    root:OriginalNightOwnRackShiftRoot,file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim):
    OriginalNightRackShiftJournalRead|null {
  try {
    const f=readOriginalNightOwnRackShiftFile(file);
    if(!f||!actualBinding(file,room,world)) return null;
    const r=readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,f.raw);
    if(r?.file!==file||r.room!==room||r.world!==world||!r.sections) return null;
    const terrain=readOriginalNightOwnRackShiftTerrain(file,room,world),
      row=readOriginalNightRackShiftJournalRoot(root,file,room,world,'resume'),
      c=terrain?.readStoredColdSource(root,r.sections.terrain);
    if(!row||!c||row.anchor!==r.sections.journal||c.anchor!==r.sections.terrain||
        c.frame!==r.frame||c.storedFrame!==r.frame||!proves(row,c,r.tick)||
        !persistedOwnEconomyEmpty(f.raw,f.ownerId)) return null;
    return readOriginalNightOwnRackShiftWorldRoot(root,'resume',world,f.raw)===r&&c.current()?row:null;
  }catch{return null;}
}

/** Only after actual final V5 capture or after unpublished native World
 * restoration; retain the exact canonical physical stage and original rows. */
function readColdJournal(
    root:OriginalNightOwnRackShiftRoot,file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim,use:ColdUse):
    OriginalNightRackShiftJournalRead|null {
  try {
    const f=readOriginalNightOwnRackShiftFile(file);
    if(!f||!actualBinding(file,room,world)) return null;
    const r=readOriginalNightOwnRackShiftWorldRoot(root,use,world,f.raw);
    if(r?.file!==file||r.room!==room||r.world!==world) return null;
    const terrain=readOriginalNightOwnRackShiftTerrain(file,room,world),
      row=readOriginalNightRackShiftJournalRoot(root,file,room,world,use),c=terrain?.readTerrainCutCold(root,use);
    if(!row||!c||c.frame!==r.frame||c.storedFrame!==r.frame||!proves(row,c,r.tick)||
        !persistedOwnEconomyEmpty(f.raw,f.ownerId)) return null;
    return readOriginalNightOwnRackShiftWorldRoot(root,use,world,f.raw)===r&&c.current()&&
      (use==='capture'||(r.sections?.journal===row.anchor&&r.sections?.terrain===c.anchor))?row:null;
  }catch{return null;}
}

type Lookup=Readonly<{command:NightOwnCommand;requestEpoch:string|null}>;
export type OriginalNightRackShiftWorkResult=Readonly<{
  outcome:NightOwnOutcome;
  receipt:OriginalNightRackShiftJournalEntry|null;
}>;
const result=(outcome:NightOwnOutcome,receipt:OriginalNightRackShiftJournalEntry|null=null):
  OriginalNightRackShiftWorkResult=>Object.freeze({outcome,receipt});
const answerOf=(command:NightOwnCommand)=>command.op==='file-story'?command.answer:null;
const matchesCommand=(entry:OriginalNightRackShiftJournalEntry,command:NightOwnCommand)=>
  entry.operation===command.op&&entry.requestRef===command.ref&&entry.answer===answerOf(command);
function allowed(row:OriginalNightRackShiftJournalRead,command:NightOwnCommand) {
  // The native caller's original explicit answer is required. A shown
  // agreement, two successful reads, or a saved final file is no choice.
  return row.operations.includes(command.op)&&
    (command.op!=='file-story'||command.answer==='confirm-return-first');
}

/** Binds an actual selected native File/Room/World exactly once. No
 * pluggable SQL, geometry, actor, or economy callbacks. */
export function bindOriginalNightRackShiftJournal(file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim) {
  const f=readOriginalNightOwnRackShiftFile(file);
  if(!f||bound.has(file)||!(
    f.ownsRoom(room,world)||f.installingRoomCurrent(room,world,'idle'))) {
    throw Error('Original Night rack shift work requires the genuine unpublished selected room');
  }
  const {raw,ownerId}=f;
  bound.set(file,Object.freeze({room,world}));
  let busy=false;
  /** A pending physical exchange has a distinct, exact native read permit
   * until Host acknowledges both the active and committed idle cuts. */
  function live(h:OriginalNightOwnRackShiftHandle,phase:Phase,activeRoot?:OriginalNightOwnRackShiftRoot,
      workRoot?:OriginalNightOwnRackShiftRoot) {
    if((phase==='active')!==(activeRoot!==undefined)||
        (phase==='active'&&workRoot!==undefined&&workRoot!==activeRoot)||!readable(file,room,world,phase)) return null;
    const actor=pinOriginalNightOwnRackShiftActor(h,file,room,world),
      geometry=readOriginalNightOwnRackShiftGeometry(file,room,world),
      terrain=readOriginalNightOwnRackShiftTerrain(file,room,world);
    const row=activeRoot?readOriginalNightRackShiftJournalRoot(activeRoot,file,room,world,'turn'):
      readOriginalNightRackShiftJournalIdle(file);
    const cut=workRoot?terrain?.readTerrainWorkCut(workRoot,phase):terrain?.readTerrainCut(phase);
    if(!actor||actor.ownerId!==ownerId||!geometry||!terrain||!row||!cut||actor.frame!==cut.frame||
        !actor.current(phase)||!persistedOwnEconomyEmpty(raw,ownerId)||!proves(row,cut,actor.roomTick)||
        !readable(file,room,world,phase)) return null;
    const pose=Object.freeze([actor.body.x,actor.body.y,actor.body.z] as const);
    return {actor,pose,geometry,terrain,row,cut};
  }
  type Live=NonNullable<ReturnType<typeof live>>;
  function identicalBody(l:Live,phase:Phase) {
    const b=l.actor.body;
    return l.actor.current(phase)&&l.pose[0]===b.x&&l.pose[1]===b.y&&l.pose[2]===b.z&&readable(file,room,world,phase);
  }
  function current(l:Live,phase:Phase) {
    return identicalBody(l,phase)&&l.cut.current()&&identicalBody(l,phase);
  }
  function sameOwnerPose(a:Live,b:Live) {
    return a.actor.ownerId===b.actor.ownerId&&a.actor.body===b.actor.body&&a.actor.epoch===b.actor.epoch&&
      a.actor.frame===b.actor.frame&&a.actor.roomTick===b.actor.roomTick&&a.pose.every((v,i)=>v===b.pose[i])&&
      a.geometry===b.geometry&&a.terrain===b.terrain;
  }
  function stable(a:Live,b:Live) {
    return a.row.anchor===b.row.anchor&&sameOwnerPose(a,b)&&sameCut(a.cut,b.cut);
  }
  function site(h:OriginalNightOwnRackShiftHandle,l:Live,op:R2NightOldAction,phase:Phase) {
    const q=l.geometry.pinStep(h,op,phase);
    return q&&q.step===op&&q.stage===l.row.physicalStage&&q.actorId===l.actor.ownerId&&q.frame===l.actor.frame&&
      q.roomTick===l.actor.roomTick&&q.foot.every((v,i)=>v===l.pose[i])&&
      l.geometry.isCurrentStepProof(h,q,phase)&&l.actor.current(phase)?q:null;
  }

  function readRef(h:OriginalNightOwnRackShiftHandle,ref:string):'clear'|'used'|'unknown' {
    if(busy||!originalNightPhoneRef(ref)) return 'unknown';
    try {
      const l=live(h,'idle');
      if(!l||!current(l,'idle')) return 'unknown';
      return l.row.entries.some(e=>e.requestRef===ref)?'used':'clear';
    }catch{return 'unknown';}
  }
  function check(h:OriginalNightOwnRackShiftHandle,lookup:Lookup):OriginalNightRackShiftWorkResult {
    if(busy||!lookup||(lookup.requestEpoch!==null&&!originalNightPhoneRef(lookup.requestEpoch)))
      return result('unconfirmed');
    try {
      const command=readOriginalNightOwnCommand(lookup.command),l=live(h,'idle');
      if(!command||!l||!current(l,'idle')) return result('unconfirmed');
      const e=l.row.entries.find(r=>matchesCommand(r,command)&&
        (lookup.requestEpoch===null||r.requestEpoch===lookup.requestEpoch));
      // Only a real uniquely matching retained row. Nothing is attempted
      // or unlocked here; absence never proves a past response was denied.
      return e?result('historical',e):result('unconfirmed');
    }catch{return result('unconfirmed');}
  }
  function view(h:OriginalNightOwnRackShiftHandle) {
    if(busy) return null;
    try {
      const l=live(h,'idle');
      if(!l) return null;
      const operations=l.row.operations.filter(op=>site(h,l,op,'idle')!==null);
      const q=l.geometry.pinNotice(h,'idle');
      const notice=!!q&&q.actorId===l.actor.ownerId&&q.frame===l.actor.frame&&q.roomTick===l.actor.roomTick&&
        q.foot.every((v,i)=>v===l.pose[i])&&q.current();
      const after=live(h,'idle');
      return after&&stable(l,after)&&current(after,'idle')&&(!notice||(q!==null&&q.current()))?Object.freeze({
        frame:after.actor.frame,roomTick:after.actor.roomTick,operations:Object.freeze(operations),
        progress:after.row.progress,physicalStage:after.row.physicalStage,receipts:after.row.receipts,notice,
      }):null;
    }catch{return null;}
  }
  function offered(h:OriginalNightOwnRackShiftHandle,choice:NightOwnCommand):'offered'|'not-offered'|'unknown' {
    if(busy) return 'unknown';
    try {
      const command=readOriginalNightOwnCommand(choice),l=live(h,'idle');
      if(!command||!l||l.row.entries.some(e=>e.requestRef===command.ref)) return 'unknown';
      const q=allowed(l.row,command)?site(h,l,command.op,'idle'):null;
      const after=live(h,'idle');
      if(!after||!stable(l,after)||!current(after,'idle')||
          (q&&!after.geometry.isCurrentStepProof(h,q,'idle'))) return 'unknown';
      return q?'offered':'not-offered';
    }catch{return 'unknown';}
  }

  function act(h:OriginalNightOwnRackShiftHandle,attempt:OriginalNightOwnRackShiftAttempt):OriginalNightRackShiftWorkResult {
    if(busy) return result('unconfirmed');
    try {
      const offer=readOriginalNightOwnRackShiftAttempt(file,h,attempt,'idle'),l=live(h,'idle');
      const command=offer?readOriginalNightOwnCommand(offer.command):null;
      if(!offer||!command||!l||offer.requestEpoch!==l.actor.epoch||offer.frame!==l.actor.frame||
          !whole(offer.seq)||offer.seq<1) return result('unconfirmed');
      const old=l.row.entries.find(e=>e.requestRef===command.ref);
      if(old) return current(l,'idle')&&matchesCommand(old,command)&&old.requestEpoch===offer.requestEpoch?
        result('historical',old):result('unconfirmed');
      const matchesOffer=(phase:Phase)=>{
        const fresh=readOriginalNightOwnRackShiftAttempt(file,h,attempt,phase);
        return !!fresh&&fresh.requestEpoch===offer.requestEpoch&&fresh.seq===offer.seq&&fresh.frame===offer.frame&&
          equalOriginalNightOwnCommand(fresh.command,command);
      };
      const q=allowed(l.row,command)?site(h,l,command.op,'idle'):null;
      if(!q) {
        const after=live(h,'idle');
        return after&&stable(l,after)&&current(after,'idle')&&matchesOffer('idle')?
          result('not-run'):result('unconfirmed');
      }
      if(!matchesOffer('idle')||!current(l,'idle')||!l.geometry.isCurrentStepProof(h,q,'idle'))
        return result('unconfirmed');
      busy=true;
      try {
        const done=runOriginalNightOwnRackShiftTurn<OriginalNightRackShiftJournalEntry>(file,h,attempt,root=>{
          const r=readOriginalNightOwnRackShiftWorldRoot(root,'turn',world,raw),turn=r?.turn,a=live(h,'active',root);
          if(r?.file!==file||r.room!==room||r.world!==world||r.raw!==raw||!turn||turn.attempt!==attempt||
              turn.handle!==h||turn.requestEpoch!==offer.requestEpoch||turn.seq!==offer.seq||
              !equalOriginalNightOwnCommand(turn.command,command)||!matchesOffer('active')||
              !a||!stable(l,a)||r.actor?.body!==a.actor.body||r.frame!==a.actor.frame||
              r.tick!==a.actor.roomTick||!whole(r.nowMs)||!allowed(a.row,command)) return null;
          const witness=site(h,a,command.op,'active'),fact=r2NightOldActionFact(command.op);
          if(!witness||point(witness)!==point(q)||!fact) return null;
          const transition=originalNightOwnRackShiftCrateTransition(command.op);
          const movesProp=command.op==='take-crate'||command.op==='deliver-crate';
          if(movesProp!==(transition!==null)||(transition!==null&&transition.from!==a.row.physicalStage)) return null;
          const next=prepareOriginalNightRackShiftAppend(a.row,{
            operation:command.op,answer:command.op==='file-story'?'confirm-return-first':null,
            requestEpoch:offer.requestEpoch,requestRef:command.ref,attemptSequence:offer.seq,
            frame:a.actor.frame,roomTick:a.actor.roomTick,foot:witness.foot,markers:witness.markers,fact,
          });
          if(!next||next.physicalStage!==(transition?.to??a.row.physicalStage)||!current(a,'active')||
              !a.geometry.isCurrentStepProof(h,witness,'active')||
              readOriginalNightRackShiftJournalRoot(root,file,room,world,'turn')?.anchor!==a.row.anchor||
              readOriginalNodeSqliteNativeTransactionActive(raw)!==true) return null;
          const post=transition?a.terrain.writeCrateInOwnerWork(root,witness,r.nowMs):a.cut;
          // No positive business result after an uncertain physical or SQL
          // write. The actual selected Host holds the file on this path;
          // we never retry/undo a physical operation with a second writer.
          if(!post||!proves(next,post,a.actor.roomTick)||
              (transition!==null&&(post.storedFrame!==r.frame||post.anchor===a.cut.anchor))||
              !identicalBody(a,'active')||!matchesOffer('active')||
              readOriginalNightOwnRackShiftWorldRoot(root,'turn',world,raw)!==r||
              readOriginalNightRackShiftJournalRoot(root,file,room,world,'turn')?.anchor!==a.row.anchor||
              readOriginalNodeSqliteNativeTransactionActive(raw)!==true)
            throw Error('Original Night rack shift physical/native pre-receipt cut was not confirmed');
          const changed=raw.run('UPDATE '+table+' SET revision=?,journal=? WHERE slot=1 AND edition=? AND installation=?'+
            ' AND owner_id=? AND room_id=? AND world_save=? AND save_epoch=? AND binding_digest=? AND map_version=? AND visit=?'+
            ' AND revision=? AND journal=?',[
              next.revision,next.anchor,a.row.edition,a.row.installation,a.row.ownerId,a.row.roomId,a.row.worldSaveId,
              a.row.saveEpoch,a.row.bindingDigest,a.row.mapVersion,a.row.visit,a.row.revision,a.row.anchor,
            ]).changes;
          const row=readOriginalNightRackShiftJournalRoot(root,file,room,world,'turn'),entry=row?.entries.at(-1);
          const expected=next.anchor, before=a, after=post;
          const matchAfter=(c:Live|null,phase:Phase)=>
            !!c&&c.row.anchor===expected&&sameOwnerPose(c,before)&&sameCut(c.cut,after)&&current(c,phase);
          const verify=(phase:Phase)=>{
            const c=live(h,phase,phase==='active'?root:undefined,transition?root:undefined);
            if(!c||!matchAfter(c,phase)) return false;
            if(transition) return c.cut.current();
            const same=site(h,c,command.op,phase);
            return !!same&&point(same)===point(witness)&&c.cut.current();
          };
          if(changed!==1||row?.anchor!==next.anchor||!entry||!matchesCommand(entry,command)||
              entry.requestEpoch!==offer.requestEpoch||entry.attemptSequence!==offer.seq||!verify('active'))
            throw Error('Original Night rack shift receipt was not positively installed');
          return Object.freeze({
            value:entry,
            verify,
            // Host calls this only after the complete active native V6+V5+
            // journal image is confirmed again on actual idle COMMIT.
            ...(transition?{settle:()=>a.terrain.acceptCommittedCrateWork(root)}:{}),
          });
        });
        return done.status==='committed'?result('committed',done.value):result('unconfirmed');
      }catch{return result('unconfirmed');}
      finally{busy=false;}
    }catch{return result('unconfirmed');}
  }

  return Object.freeze({
    installFreshInOwnerRoot(root:OriginalNightOwnRackShiftRoot) {
      if(busy) return false;
      const terrain=readOriginalNightOwnRackShiftTerrain(file,room,world),before=terrain?.readFreshInstalledCut(root);
      if(!before||before.stage!=='stock'||before.frame!==0||before.storedFrame!==0||!before.current()||
          !initializeOriginalNightRackShiftJournal(root,file,room,world)) return false;
      const after=terrain?.readFreshInstalledCut(root);
      return !!after&&sameCut(before,after)&&after.current()&&
        readOriginalNightRackShiftJournalRoot(root,file,room,world,'install')?.physicalStage==='stock';
    },
    view,readRef,offered,check,act,
    captureInOwnerRoot(root:OriginalNightOwnRackShiftRoot) {
      return !busy?readColdJournal(root,file,room,world,'capture')?.anchor??null:null;
    },
    restoreInOwnerRoot(root:OriginalNightOwnRackShiftRoot,section:string) {
      return !busy&&typeof section==='string'&&readColdJournal(root,file,room,world,'resume')?.anchor===section;
    },
  });
}
