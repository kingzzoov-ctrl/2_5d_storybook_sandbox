/** The actual native original Salt solo mechanic. There is no exported
 * generic lever setter. In a true selected action root only the offered
 * original operation can append one confirmed row and, for a turn, change
 * one true original slot0 tile with the real native terrain checkpoint.
 * The enclosing selected carrier also commits the real owner checkpoint. */
import {
  equalOriginalSaltOwnCommand, originalSaltPhoneRef, type SaltOwnOutcome,
} from '../../../shared/types/r2_original_salt_beacon_private_play.ts';
import {
  readOriginalSaltOwnBeaconFile, readOriginalSaltOwnBeaconWorldRoot, runOriginalSaltOwnBeaconTurn,
  type OriginalSaltOwnBeaconFile, type OriginalSaltOwnBeaconRoot,
} from '../db/r2_original_salt_beacon_private_file.ts';
import {
  installOriginalSaltBeaconMechanicalJournal, isOriginalSaltBeaconMechanicalOperation,
  originalSaltBeaconNextMechanicalOperations, prepareOriginalSaltBeaconMechanicalAppend,
  readOriginalSaltBeaconMechanicalInOwnerRoot, readOriginalSaltBeaconMechanics as readMechanicalJournal,
  type OriginalSaltBeaconMechanicalEntry, type OriginalSaltBeaconMechanicalOperation,
  type OriginalSaltBeaconMechanicalRead, type OriginalSaltBeaconPackedWords,
} from '../db/r2_original_salt_beacon_mechanical_journal.ts';
import { ORIGINAL_SALT_BEACON_MECHANICAL_TABLE } from '../db/r2_original_salt_beacon_mechanical_schema.ts';
import { readOriginalNodeSqliteNativeTransactionActive } from '../db/driver.sqlite.ts';
import { readOriginalSaltOwnBeaconGeometry, type SaltOwnBeaconSiteProof } from '../world/r2_salt_own_beacon_geometry.ts';
import {
  readOriginalSaltOwnBeaconTerrain, type SaltOwnBeaconMechanicalCut, type SaltOwnBeaconTurnCheckpoint,
} from '../world/r2_salt_own_beacon_terrain.ts';
import { pinOriginalSaltOwnBeaconActor, type OriginalSaltOwnBeaconHandle } from './r2_original_salt_beacon_private_actor.ts';
import { readOriginalSaltOwnBeaconAttempt, type OriginalSaltOwnBeaconAttempt } from './r2_original_salt_beacon_private_service.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Phase='idle'|'active';
type ColdUse='capture'|'resume';
type PhysicalOp='send-ring'|'receive-ring'|'reply-triangle'|'check-reply';
const physical:Readonly<Partial<Record<OriginalSaltBeaconMechanicalOperation,PhysicalOp>>> = Object.freeze({
  'send-ring-out':'send-ring','receive-island-ring':'receive-ring',
  'send-triangle-back':'reply-triangle','check-headland-reply':'check-reply',
});
const siteFor = Object.freeze({
  'accept-dials':'post','read-closed-basin':'closed-basin','read-dry-high-bank':'dry-high-bank','prepare-dials':'post',
  'send-ring-out':'headland-work','receive-island-ring':'island-work',
  'send-triangle-back':'island-work','check-headland-reply':'headland-work',
} as const);
const bound=new WeakMap<OriginalSaltOwnBeaconFile,Readonly<{room:RoomRuntime;world:WorldSim}>>();
const table='main.'+ORIGINAL_SALT_BEACON_MECHANICAL_TABLE;
const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const eq=(a:readonly number[],b:readonly number[])=>a.length===b.length&&a.every((v,i)=>v===b[i]);
type CutData=Omit<SaltOwnBeaconMechanicalCut,'current'>;
function allWords(c:CutData):OriginalSaltBeaconPackedWords {
  return Object.freeze([c.words[0],c.words[1],...c.other4] as const);
}
function sameCut(a:CutData,b:CutData) {
  return a.frame===b.frame&&a.storedFrame===b.storedFrame&&eq(a.pair,b.pair)&&eq(allWords(a),allWords(b));
}
function proves(row:OriginalSaltBeaconMechanicalRead,c:SaltOwnBeaconMechanicalCut,tick:number) {
  const latest=row.entries.at(-1);
  const lastTurn=row.entries.length>4?latest:undefined;
  return whole(c.frame)&&whole(c.storedFrame)&&whole(tick)&&tick<=0xffffffff&&c.frame===tick&&c.storedFrame<=c.frame&&
    (!latest||(latest.frame<=c.frame&&latest.roomTick<=tick))&&(!lastTurn||lastTurn.frame<=c.storedFrame)&&
    eq(row.pair,c.pair)&&eq(row.words,allWords(c))&&c.current();
}
function point(proof:SaltOwnBeaconSiteProof) {
  return JSON.stringify([
    proof.site,proof.frame,proof.roomTick,proof.actorId,proof.foot,proof.markers,proof.basin,
  ]);
}
function actualBinding(file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim) {
  const w=bound.get(file);
  return w?.room===room&&w.world===world;
}
function readable(file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,phase:Phase) {
  const f=readOriginalSaltOwnBeaconFile(file);
  return actualBinding(file,room,world)&&!!f&&f.ownsRoom(room,world)&&f.current(phase)&&
    readOriginalNodeSqliteNativeTransactionActive(f.raw)===(phase==='active');
}
export function readOriginalSaltBeaconMechanics(file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,phase:Phase):
    OriginalSaltBeaconMechanicalRead|null {
  try {
    if(!readable(file,room,world,phase)) return null;
    const terrain=readOriginalSaltOwnBeaconTerrain(file,room,world);
    const row=readMechanicalJournal(file,phase),tick=room.state.meta.tick;
    const c=terrain?.readMechanicalCut(phase);
    return row&&c&&proves(row,c,tick)&&readable(file,room,world,phase)&&
      room.state.meta.tick===tick&&c.current()?row:null;
  }catch{return null;}
}

/** Quest must read this actual current native prefix and physical cut. The
 * packed current orientation alone cannot stand for four original receipts. */
export function readOriginalSaltBeaconClosed(
    file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,phase:Phase):OriginalSaltBeaconMechanicalRead|null {
  const current=readOriginalSaltBeaconMechanics(file,room,world,phase);
  return current?.closed===true?current:null;
}
/** Read the saved V5 image and actual canonical mechanic row as a matched
 * pair before the selected cold World is hydrated. This verifies only the
 * actual sealed terminal source; it is not a live body, action or writer. */
export function readOriginalSaltBeaconStoredMechanics(
    root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim):
    OriginalSaltBeaconMechanicalRead|null {
  try {
    const f=readOriginalSaltOwnBeaconFile(file);
    if(!f||!actualBinding(file,room,world)) return null;
    const r=readOriginalSaltOwnBeaconWorldRoot(root,'resume',world,f.raw);
    if(r?.file!==file||r.room!==room||r.world!==world||!r.sections) return null;
    const terrain=readOriginalSaltOwnBeaconTerrain(file,room,world),
      row=readOriginalSaltBeaconMechanicalInOwnerRoot(root,file,room,world,'resume'),
      c=terrain?.readStoredColdSource(root,r.sections.terrain);
    const again=readOriginalSaltOwnBeaconWorldRoot(root,'resume',world,f.raw);
    return row&&c&&row.anchor===r.sections.mechanical&&c.frame===r.frame&&c.storedFrame===r.frame&&
      again?.file===file&&again.room===room&&again.world===world&&again.frame===r.frame&&again.tick===r.tick&&
      again.sections?.mechanical===r.sections.mechanical&&again.sections?.terrain===r.sections.terrain&&
      proves(row,c,r.tick)?row:null;
  }catch{return null;}
}

export function readOriginalSaltBeaconMechanicsRoot(
    root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,use:ColdUse):
    OriginalSaltBeaconMechanicalRead|null {
  try {
    const f=readOriginalSaltOwnBeaconFile(file);
    if(!f||!actualBinding(file,room,world)) return null;
    const r=readOriginalSaltOwnBeaconWorldRoot(root,use,world,f.raw);
    if(r?.file!==file||r.room!==room||r.world!==world) return null;
    const terrain=readOriginalSaltOwnBeaconTerrain(file,room,world),
      row=readOriginalSaltBeaconMechanicalInOwnerRoot(root,file,room,world,use),
      c=terrain?.readMechanicalCutCold(root,use);
    const again=readOriginalSaltOwnBeaconWorldRoot(root,use,world,f.raw);
    return row&&c&&c.frame===r.frame&&c.storedFrame===r.frame&&again?.file===file&&again.room===room&&
      again.world===world&&again.frame===r.frame&&again.tick===r.tick&&
      (use==='capture'||(r.sections?.mechanical===row.anchor&&again.sections?.mechanical===row.anchor))&&
      proves(row,c,r.tick)?row:null;
  }catch{return null;}
}
export function readOriginalSaltBeaconClosedCold(
    root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim):
    OriginalSaltBeaconMechanicalRead|null {
  const row=readOriginalSaltBeaconMechanicsRoot(root,file,room,world,'resume');
  return row?.closed===true?row:null;
}

type Lookup=Readonly<{operation:OriginalSaltBeaconMechanicalOperation;requestRef:string;requestEpoch:string|null}>;
export type OriginalSaltBeaconMechanicalResult=Readonly<{
  outcome:SaltOwnOutcome;
  receipt:OriginalSaltBeaconMechanicalEntry|null;
}>;
const result=(outcome:SaltOwnOutcome,receipt:OriginalSaltBeaconMechanicalEntry|null=null):OriginalSaltBeaconMechanicalResult=>
  Object.freeze({outcome,receipt});

/** The exact selected lower registries are consulted on every call. This
 * binder has no caller-supplied SQL, setter, movement or authority callbacks. */
export function bindOriginalSaltBeaconMechanics(file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim) {
  const f=readOriginalSaltOwnBeaconFile(file);
  if(!f||bound.has(file)||!(
    f.ownsRoom(room,world)||f.installingRoomCurrent(room,world,'idle'))) {
    throw Error('Original Salt solo mechanics require the genuine unpublished selected room');
  }
  const {raw,ownerId}=f;
  bound.set(file,Object.freeze({room,world}));
  // A failed entered root is quarantined by the actual File, not by another
  // lane-wide latch. A clean native commit with lost output only retains the
  // original C/H request; it can positively CHECK that same durable receipt.
  let busy=false;
  function live(h:OriginalSaltOwnBeaconHandle,phase:Phase,activeRoot?:OriginalSaltOwnBeaconRoot) {
    if(!readable(file,room,world,phase)) return null;
    const actor=pinOriginalSaltOwnBeaconActor(h,file,room,world);
    const terrain=readOriginalSaltOwnBeaconTerrain(file,room,world);
    const geometry=readOriginalSaltOwnBeaconGeometry(file,room,world);
    const row=activeRoot?readOriginalSaltBeaconMechanicalInOwnerRoot(activeRoot,file,room,world,'turn'):
      readMechanicalJournal(file,phase);
    const c=terrain?.readMechanicalCut(phase);
    if(!actor||actor.ownerId!==ownerId||!geometry||!terrain||!row||!c||actor.frame!==c.frame||
        !actor.current(phase)||!proves(row,c,actor.roomTick)||!readable(file,room,world,phase)) return null;
    return {actor,geometry,terrain,row,c};
  }
  type Live=NonNullable<ReturnType<typeof live>>;
  function still(a:Live,b:Live) {
    return a.actor.body===b.actor.body&&a.actor.epoch===b.actor.epoch&&a.actor.frame===b.actor.frame&&
      a.actor.roomTick===b.actor.roomTick&&a.row.anchor===b.row.anchor&&a.geometry===b.geometry&&a.terrain===b.terrain&&sameCut(a.c,b.c);
  }
  function site(h:OriginalSaltOwnBeaconHandle,l:Live,op:OriginalSaltBeaconMechanicalOperation,phase:Phase) {
    const q=l.geometry.pinSite(h,siteFor[op],phase);
    return q&&q.actorId===l.actor.ownerId&&q.frame===l.actor.frame&&q.roomTick===l.actor.roomTick&&
      q.current()&&l.actor.current(phase)?q:null;
  }
  function readRef(h:OriginalSaltOwnBeaconHandle,ref:string):'clear'|'used'|'unknown' {
    if(busy||!originalSaltPhoneRef(ref)) return 'unknown';
    try {
      const l=live(h,'idle');
      if(!l) return 'unknown';
      return l.row.entries.some(e=>e.requestRef===ref)?'used':'clear';
    }catch{return 'unknown';}
  }
  function check(h:OriginalSaltOwnBeaconHandle,query:Lookup):OriginalSaltBeaconMechanicalResult {
    if(busy||!query||!isOriginalSaltBeaconMechanicalOperation(query.operation)||!originalSaltPhoneRef(query.requestRef)||
        (query.requestEpoch!==null&&!originalSaltPhoneRef(query.requestEpoch))) return result('unconfirmed');
    try {
      const l=live(h,'idle');
      const e=l?.row.entries.find(r=>r.requestRef===query.requestRef&&r.operation===query.operation&&
        (query.requestEpoch===null||r.requestEpoch===query.requestEpoch));
      // An absent row is never a guessed old denial. We only publish an
      // exact historical success on a positive current native read. This
      // does not release a held writer or recreate an original attempt.
      return e?result('historical',e):result('unconfirmed');
    }catch{return result('unconfirmed');}
  }
  function view(h:OriginalSaltOwnBeaconHandle) {
    if(busy) return null;
    try {
      const l=live(h,'idle');
      if(!l) return null;
      const operations=originalSaltBeaconNextMechanicalOperations(l.row.entries).filter(op=>site(h,l,op,'idle')!==null);
      if(!l.actor.current('idle')||!l.c.current()||!readable(file,room,world,'idle')) return null;
      return Object.freeze({stage:l.row.stage,shore:l.row.shore,dials:l.row.pair,
        operations:Object.freeze(operations),frame:l.actor.frame,roomTick:l.actor.roomTick});
    }catch{return null;}
  }

  function act(h:OriginalSaltOwnBeaconHandle,attempt:OriginalSaltOwnBeaconAttempt):OriginalSaltBeaconMechanicalResult {
    if(busy) return result('unconfirmed');
    try {
      const offered=readOriginalSaltOwnBeaconAttempt(file,h,attempt,'idle'),l=live(h,'idle');
      if(!offered||!l||offered.requestEpoch!==l.actor.epoch||offered.frame!==l.actor.frame||
        !whole(offered.seq)||offered.seq===0||!isOriginalSaltBeaconMechanicalOperation(offered.command.op)||
        !originalSaltPhoneRef(offered.command.ref)) return result('unconfirmed');
      const op=offered.command.op, requestRef=offered.command.ref;
      const prior=l.row.entries.find(e=>e.requestRef===requestRef);
      if(prior) return prior.operation===op&&prior.requestEpoch===offered.requestEpoch?
        result('historical',prior):result('unconfirmed');
      const matchesOffer=(phase:Phase) => {
        const current=readOriginalSaltOwnBeaconAttempt(file,h,attempt,phase);
        return !!current&&current.requestEpoch===offered.requestEpoch&&current.seq===offered.seq&&
          current.frame===offered.frame&&equalOriginalSaltOwnCommand(current.command,offered.command);
      };
      const offeredSite=originalSaltBeaconNextMechanicalOperations(l.row.entries).includes(op)?site(h,l,op,'idle'):null;
      if(!offeredSite) {
        const fresh=live(h,'idle');
        // Concrete current attempt, same scope/history, no owned receipt for
        // its fresh ref, and this path entered no native turn at all.
        return fresh&&still(l,fresh)&&matchesOffer('idle')?result('not-run'):result('unconfirmed');
      }
      if(!matchesOffer('idle')||!l.actor.current('idle')||!l.c.current()||!offeredSite.current()) return result('unconfirmed');
      busy=true;
      try {
        const done=runOriginalSaltOwnBeaconTurn<OriginalSaltBeaconMechanicalEntry>(file,h,attempt,root=>{
          const r=readOriginalSaltOwnBeaconWorldRoot(root,'turn',world,raw),active=live(h,'active',root),turn=r?.turn;
          if(r?.file!==file||r.room!==room||r.world!==world||r.raw!==raw||!turn||turn.attempt!==attempt||
              turn.handle!==h||turn.requestEpoch!==offered.requestEpoch||turn.seq!==offered.seq||
              !equalOriginalSaltOwnCommand(turn.command,offered.command)||!whole(r.nowMs)||!active||!still(l,active)||
              r.actor?.body!==active.actor.body||r.frame!==active.actor.frame||r.tick!==active.actor.roomTick)
            return null;
          const witness=site(h,active,op,'active');
          if(!witness||point(witness)!==point(offeredSite)) return null;
          const turnOp=physical[op];
          let write:SaltOwnBeaconTurnCheckpoint|null=null;
          if(turnOp) {
            // Only the lower, registered World actuator may change the
            // actual single tile; it also writes/readbacks the native
            // matching page and frame in this same outer transaction.
            write=active.terrain.turnAndCheckpoint(root,h,witness,turnOp,r.nowMs);
            if(!write||write.op!==turnOp||write.evidence!==witness||!sameCut(write.before,active.c)||
                !write.current('active')) return null;
          }
          const afterCut=active.terrain.readMechanicalCut('active');
          if(!afterCut||afterCut.frame!==active.actor.frame||
              (write ? (!sameCut(afterCut,write.after)||!write.current('active')) :
                (!sameCut(afterCut,active.c)||!witness.current()))) return null;
          const next=prepareOriginalSaltBeaconMechanicalAppend(active.row,{
            operation:op,requestEpoch:offered.requestEpoch,requestRef,attemptSequence:offered.seq,
            frame:active.actor.frame,roomTick:active.actor.roomTick,
            foot:witness.foot,markers:witness.markers,basin:witness.basin,
            before:allWords(active.c),after:allWords(afterCut),
          });
          if(!next||!proves(next,afterCut,active.actor.roomTick)||!active.actor.current('active')||
              readOriginalSaltBeaconMechanicalInOwnerRoot(root,file,room,world,'turn')?.anchor!==active.row.anchor||
              readOriginalNodeSqliteNativeTransactionActive(raw)!==true) return null;
          const changed=raw.run('UPDATE '+table+' SET revision=?,journal=? WHERE slot=1 AND edition=? AND installation=?'+
            ' AND owner_id=? AND room_id=? AND world_save=? AND save_epoch=? AND binding_digest=? AND map_version=? AND visit=?'+
            ' AND revision=? AND journal=?',[
              next.revision,next.anchor,active.row.edition,active.row.installation,active.row.ownerId,active.row.roomId,
              active.row.worldSaveId,active.row.saveEpoch,active.row.bindingDigest,active.row.mapVersion,
              active.row.visit,active.row.revision,active.row.anchor,
            ]).changes;
          const row=readOriginalSaltBeaconMechanicalInOwnerRoot(root,file,room,world,'turn');
          const entry=row?.entries.at(-1);
          if(changed!==1||row?.anchor!==next.anchor||!entry||!afterCut.current()||
              !active.actor.current('active')||(write?!write.current('active'):!witness.current()))
            throw Error('Original Salt solo mechanical receipt was not positively installed');
          return Object.freeze({
            value:entry,
            verify(phase:Phase) {
              const confirmed=live(h,phase,phase==='active'?root:undefined);
              if(!confirmed||confirmed.row.anchor!==next.anchor||confirmed.actor.body!==active.actor.body||
                  confirmed.actor.epoch!==active.actor.epoch||confirmed.actor.frame!==active.actor.frame||
                  confirmed.actor.roomTick!==active.actor.roomTick||!sameCut(confirmed.c,afterCut)) return false;
              if(write) return write.current(phase)&&confirmed.c.current();
              const q=site(h,confirmed,op,phase);
              return !!q&&point(q)===point(witness)&&confirmed.c.current();
            },
          });
        });
        return done.status==='committed'?result('committed',done.value):result('unconfirmed');
      }catch{return result('unconfirmed');}
      finally{busy=false;}
    }catch{return result('unconfirmed');}
  }

  return Object.freeze({
    installFreshInOwnerRoot:(root:OriginalSaltOwnBeaconRoot)=>
      !busy&&installOriginalSaltBeaconMechanicalJournal(root,file,room,world),
    act,check,view,readRef,
    captureInOwnerRoot(root:OriginalSaltOwnBeaconRoot) {
      return !busy?readOriginalSaltBeaconMechanicsRoot(root,file,room,world,'capture')?.anchor??null:null;
    },
    restoreInOwnerRoot(root:OriginalSaltOwnBeaconRoot,section:string) {
      return !busy&&typeof section==='string'&&
        readOriginalSaltBeaconMechanicsRoot(root,file,room,world,'resume')?.anchor===section;
    },
  });
}
