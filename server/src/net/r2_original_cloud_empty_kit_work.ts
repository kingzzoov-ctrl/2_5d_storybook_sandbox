/** Original one-owner Cloud empty kit work port. This module does not
 * select a native file or grant a writer. Every local fact comes from
 * the real current owner, authored original fixture, and one actual
 * selected native journal+V6 transaction. No World/material writes. */
import {
  equalOriginalCloudOwnCommand, originalCloudPhoneRef, readOriginalCloudOwnCommand,
  type CloudOwnCommand, type CloudOwnOutcome,
} from '../../../shared/types/r2_original_cloud_empty_kit_private_play.ts';
import { readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from '../db/driver.sqlite.ts';
import {
  PLAYER_LEDGER_TOTAL_KEY, PLAYER_LEDGER_VERSION, PLAYER_LEDGER_VERSION_KEY,
} from '../db/repo.ts';
import {
  readOriginalCloudOwnEmptyKitFile, readOriginalCloudOwnEmptyKitWorldRoot, runOriginalCloudOwnEmptyKitTurn,
  type OriginalCloudOwnEmptyKitFile, type OriginalCloudOwnEmptyKitRoot,
} from '../db/r2_original_cloud_empty_kit_private_file.ts';
import {
  initializeOriginalCloudEmptyKitJournal, originalCloudEmptyKitObservedNotice, prepareOriginalCloudEmptyKitAppend,
  readOriginalCloudEmptyKitJournalIdle, readOriginalCloudEmptyKitJournalRoot,
  type OriginalCloudEmptyKitJournalEntry, type OriginalCloudEmptyKitJournalRead,
} from '../db/r2_original_cloud_empty_kit_journal.ts';
import { ORIGINAL_CLOUD_EMPTY_KIT_JOURNAL_TABLE } from '../db/r2_original_cloud_empty_kit_journal_schema.ts';
import {
  r2CloudOldActionSite, r2CloudOldSiteFact, type R2CloudOldAction,
} from '../quests/r2_original_cloud_empty_kit_story.ts';
import {
  readOriginalCloudOwnEmptyKitGeometry, type CloudOwnEmptyKitSiteProof,
} from '../world/r2_cloud_own_empty_kit_geometry.ts';
import { readOriginalCloudOwnEmptyKitTerrain } from '../world/r2_cloud_own_empty_kit_terrain.ts';
import {
  pinOriginalCloudOwnEmptyKitActor, type OriginalCloudOwnEmptyKitHandle,
} from './r2_original_cloud_empty_kit_private_actor.ts';
import {
  readOriginalCloudOwnEmptyKitAttempt, type OriginalCloudOwnEmptyKitAttempt,
} from './r2_original_cloud_empty_kit_private_service.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Phase='idle'|'active';
type ColdUse='capture'|'resume';
type NativeTerrain=NonNullable<ReturnType<typeof readOriginalCloudOwnEmptyKitTerrain>>;
type Cut=NonNullable<ReturnType<NativeTerrain['readTerrainCut']>>;
const bound=new WeakMap<OriginalCloudOwnEmptyKitFile,Readonly<{room:RoomRuntime;world:WorldSim}>>();
const table='main.'+ORIGINAL_CLOUD_EMPTY_KIT_JOURNAL_TABLE;
const whole=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const tickNo=(n:unknown):n is number=>whole(n)&&n<=0xffffffff;
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});

function sameCut(a:Cut,b:Cut) {
  return a.frame===b.frame&&a.storedFrame===b.storedFrame&&a.anchor===b.anchor;
}
function proves(row:OriginalCloudEmptyKitJournalRead,c:Cut,tick:number) {
  const last=row.entries.at(-1);
  return tickNo(tick)&&tickNo(c.frame)&&tickNo(c.storedFrame)&&c.frame===tick&&c.storedFrame<=c.frame&&
    // No actuator or per-action V5 write: the latest own receipt may be
    // ahead of stored V5 until a genuine clean native terminal capture.
    (!last||(last.frame<=c.frame&&last.roomTick<=tick))&&c.current();
}
function point(proof:CloudOwnEmptyKitSiteProof) {
  return JSON.stringify([proof.site,proof.frame,proof.roomTick,proof.actorId,proof.foot,proof.marker]);
}
function actualBinding(file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim) {
  const w=bound.get(file);
  return w?.room===room&&w.world===world;
}
function readable(file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim,phase:Phase) {
  const f=readOriginalCloudOwnEmptyKitFile(file);
  return actualBinding(file,room,world)&&!!f&&f.ownsRoom(room,world)&&f.current(phase)&&
    readOriginalNodeSqliteNativeTransactionActive(f.raw)===(phase==='active');
}

function persistedOwnEconomyEmpty(raw:SqlConnection,ownerId:string):boolean {
  const owners=raw.all('SELECT id,inventory_json FROM main.users WHERE id=? LIMIT 2',[ownerId]),
    u=owners[0];
  return owners.length===1&&u?.id===ownerId&&u.inventory_json===emptyLedger&&
    raw.get('SELECT instance_id FROM main.ai_item_instances WHERE owner_id=? LIMIT 1',[ownerId])===undefined;
}

/** Pre-hydration: the actual selected terminal journal, V5 and native
 * original empty economy must all be present in the same sealed source.
 * This is not a live body/receipt authority. The selected Host also proves
 * the real independent V6/full profile before any restore. */
export function readOriginalCloudEmptyKitStoredJournal(
    root:OriginalCloudOwnEmptyKitRoot,file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim):
    OriginalCloudEmptyKitJournalRead|null {
  try {
    const f=readOriginalCloudOwnEmptyKitFile(file);
    if(!f||!actualBinding(file,room,world)) return null;
    const r=readOriginalCloudOwnEmptyKitWorldRoot(root,'resume',world,f.raw);
    if(r?.file!==file||r.room!==room||r.world!==world||!r.sections) return null;
    const terrain=readOriginalCloudOwnEmptyKitTerrain(file,room,world),
      row=readOriginalCloudEmptyKitJournalRoot(root,file,room,world,'resume'),
      c=terrain?.readStoredColdSource(root,r.sections.terrain);
    if(!row||!c||row.anchor!==r.sections.journal||c.anchor!==r.sections.terrain||
        c.frame!==r.frame||c.storedFrame!==r.frame||!proves(row,c,r.tick)||
        !persistedOwnEconomyEmpty(f.raw,f.ownerId)) return null;
    const end=readOriginalCloudOwnEmptyKitWorldRoot(root,'resume',world,f.raw);
    return end?.file===file&&end.room===room&&end.world===world&&end.frame===r.frame&&end.tick===r.tick&&
      end.sections?.journal===r.sections.journal&&end.sections?.terrain===r.sections.terrain&&
      end.sections?.player===r.sections.player&&c.current()?row:null;
  }catch{return null;}
}

/** Only after actual physical capture with advanced immutable V5, or
 * after actual unpublished native restoration. Recheck the same persisted
 * positive section, never copy/repair a prior memory receipt. */
function readColdJournal(
    root:OriginalCloudOwnEmptyKitRoot,file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim,use:ColdUse):
    OriginalCloudEmptyKitJournalRead|null {
  try {
    const f=readOriginalCloudOwnEmptyKitFile(file);
    if(!f||!actualBinding(file,room,world)) return null;
    const r=readOriginalCloudOwnEmptyKitWorldRoot(root,use,world,f.raw);
    if(r?.file!==file||r.room!==room||r.world!==world) return null;
    const terrain=readOriginalCloudOwnEmptyKitTerrain(file,room,world),
      row=readOriginalCloudEmptyKitJournalRoot(root,file,room,world,use),c=terrain?.readTerrainCutCold(root,use);
    if(!row||!c||c.frame!==r.frame||c.storedFrame!==r.frame||!proves(row,c,r.tick)||
        !persistedOwnEconomyEmpty(f.raw,f.ownerId)) return null;
    const end=readOriginalCloudOwnEmptyKitWorldRoot(root,use,world,f.raw);
    return end?.file===file&&end.room===room&&end.world===world&&end.frame===r.frame&&end.tick===r.tick&&
      (use==='capture'||(r.sections?.journal===row.anchor&&end.sections?.journal===row.anchor&&
        r.sections?.terrain===c.anchor&&end.sections?.terrain===c.anchor&&
        end.sections?.player===r.sections?.player))&&c.current()?row:null;
  }catch{return null;}
}

type Lookup=Readonly<{command:CloudOwnCommand;requestEpoch:string|null}>;
export type OriginalCloudEmptyKitWorkResult=Readonly<{
  outcome:CloudOwnOutcome;
  receipt:OriginalCloudEmptyKitJournalEntry|null;
}>;
const result=(outcome:CloudOwnOutcome,receipt:OriginalCloudEmptyKitJournalEntry|null=null):
  OriginalCloudEmptyKitWorkResult=>Object.freeze({outcome,receipt});
const chosen=(command:CloudOwnCommand)=>
  command.op==='check-wind'||command.op==='check-lee'?command.shape:null;
const matchesCommand=(entry:OriginalCloudEmptyKitJournalEntry,command:CloudOwnCommand)=>
  entry.operation===command.op&&entry.requestRef===command.ref&&entry.shape===chosen(command);
function allowed(row:OriginalCloudEmptyKitJournalRead,command:CloudOwnCommand) {
  if(!row.operations.includes(command.op)) return false;
  if(command.op!=='check-wind'&&command.op!=='check-lee') return true;
  const seen=command.op==='check-wind'?row.progress.wind.observed:row.progress.lee.observed;
  const fixture=r2CloudOldSiteFact(r2CloudOldActionSite(command.op));
  // No answer is supplied by the app. Compare the actual explicit choice
  // to both the own separate positive observation and the original label's
  // const payload, only while at the same actual current fixture.
  return seen!==null&&seen.shape===command.shape&&seen.shape===fixture.shape&&seen.label===fixture.label;
}

/** Binds only the selected concrete File/Room/World; accepts no substitute
 * SQL, movement, write, inventory, or site callbacks. Hard native holds
 * are owned by File, not by a competing work-local writer. */
export function bindOriginalCloudEmptyKitJournal(file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim) {
  const f=readOriginalCloudOwnEmptyKitFile(file);
  if(!f||bound.has(file)||!(
    f.ownsRoom(room,world)||f.installingRoomCurrent(room,world,'idle'))) {
    throw Error('Original Cloud empty kit work requires the genuine unpublished selected room');
  }
  const {raw,ownerId}=f;
  bound.set(file,Object.freeze({room,world}));
  let busy=false;
  function live(h:OriginalCloudOwnEmptyKitHandle,phase:Phase,activeRoot?:OriginalCloudOwnEmptyKitRoot) {
    if((phase==='active')!==(activeRoot!==undefined)||!readable(file,room,world,phase)) return null;
    const actor=pinOriginalCloudOwnEmptyKitActor(h,file,room,world);
    const geometry=readOriginalCloudOwnEmptyKitGeometry(file,room,world);
    const terrain=readOriginalCloudOwnEmptyKitTerrain(file,room,world);
    const row=activeRoot?readOriginalCloudEmptyKitJournalRoot(activeRoot,file,room,world,'turn'):
      readOriginalCloudEmptyKitJournalIdle(file);
    const cut=terrain?.readTerrainCut(phase);
    if(!actor||actor.ownerId!==ownerId||!geometry||!terrain||!row||!cut||actor.frame!==cut.frame||
        !actor.current(phase)||!persistedOwnEconomyEmpty(raw,ownerId)||!proves(row,cut,actor.roomTick)||
        !readable(file,room,world,phase)) return null;
    const pose=Object.freeze([actor.body.x,actor.body.y,actor.body.z] as const);
    return {actor,pose,geometry,terrain,row,cut};
  }
  type Live=NonNullable<ReturnType<typeof live>>;
  function current(l:Live,phase:Phase) {
    const b=l.actor.body;
    return l.actor.current(phase)&&l.pose[0]===b.x&&l.pose[1]===b.y&&l.pose[2]===b.z&&
      l.cut.current()&&readable(file,room,world,phase);
  }
  function sameBodyCut(a:Live,b:Live) {
    return a.actor.body===b.actor.body&&a.actor.epoch===b.actor.epoch&&a.actor.frame===b.actor.frame&&
      a.actor.roomTick===b.actor.roomTick&&a.pose.every((v,i)=>v===b.pose[i])&&
      a.geometry===b.geometry&&a.terrain===b.terrain&&sameCut(a.cut,b.cut);
  }
  function stable(a:Live,b:Live) {
    return a.row.anchor===b.row.anchor&&sameBodyCut(a,b);
  }
  function site(h:OriginalCloudOwnEmptyKitHandle,l:Live,op:R2CloudOldAction,phase:Phase) {
    const originalSite=r2CloudOldActionSite(op),q=l.geometry.pinSite(h,originalSite,phase);
    return q&&q.site===originalSite&&q.actorId===l.actor.ownerId&&q.frame===l.actor.frame&&
      q.roomTick===l.actor.roomTick&&q.foot.every((v,i)=>v===l.pose[i])&&
      l.geometry.isCurrentSiteProof(h,q,phase)&&l.actor.current(phase)?q:null;
  }

  function readRef(h:OriginalCloudOwnEmptyKitHandle,ref:string):'clear'|'used'|'unknown' {
    if(busy||!originalCloudPhoneRef(ref)) return 'unknown';
    try {
      const l=live(h,'idle');
      if(!l||!current(l,'idle')) return 'unknown';
      return l.row.entries.some(e=>e.requestRef===ref)?'used':'clear';
    }catch{return 'unknown';}
  }
  function check(h:OriginalCloudOwnEmptyKitHandle,lookup:Lookup):OriginalCloudEmptyKitWorkResult {
    if(busy||!lookup||(lookup.requestEpoch!==null&&!originalCloudPhoneRef(lookup.requestEpoch)))
      return result('unconfirmed');
    try {
      const command=readOriginalCloudOwnCommand(lookup.command),l=live(h,'idle');
      if(!command||!l||!current(l,'idle')) return result('unconfirmed');
      const e=l.row.entries.find(r=>matchesCommand(r,command)&&
        (lookup.requestEpoch===null||r.requestEpoch===lookup.requestEpoch));
      // One unique globally checked ref in this actual owner journal.
      // Absence is not an old denial. This path neither runs nor unlocks
      // any writer; the actual Host must separately resolve a clean hold.
      return e?result('historical',e):result('unconfirmed');
    }catch{return result('unconfirmed');}
  }
  function view(h:OriginalCloudOwnEmptyKitHandle) {
    if(busy) return null;
    try {
      const l=live(h,'idle');
      if(!l) return null;
      const operations=l.row.operations.filter(op=>site(h,l,op,'idle')!==null);
      return current(l,'idle')?Object.freeze({
        frame:l.actor.frame,roomTick:l.actor.roomTick,operations:Object.freeze(operations),progress:l.row.progress,
      }):null;
    }catch{return null;}
  }
  function offered(h:OriginalCloudOwnEmptyKitHandle,choice:CloudOwnCommand):'offered'|'not-offered'|'unknown' {
    if(busy) return 'unknown';
    try {
      const command=readOriginalCloudOwnCommand(choice),l=live(h,'idle');
      if(!command||!l||l.row.entries.some(e=>e.requestRef===command.ref)) return 'unknown';
      const q=allowed(l.row,command)?site(h,l,command.op,'idle'):null;
      const after=live(h,'idle');
      if(!after||!stable(l,after)||!current(after,'idle')||
          (q&&!after.geometry.isCurrentSiteProof(h,q,'idle'))) return 'unknown';
      return q?'offered':'not-offered';
    }catch{return 'unknown';}
  }

  function act(h:OriginalCloudOwnEmptyKitHandle,attempt:OriginalCloudOwnEmptyKitAttempt):OriginalCloudEmptyKitWorkResult {
    if(busy) return result('unconfirmed');
    try {
      const offer=readOriginalCloudOwnEmptyKitAttempt(file,h,attempt,'idle'),l=live(h,'idle');
      const command=offer?readOriginalCloudOwnCommand(offer.command):null;
      if(!offer||!command||!l||offer.requestEpoch!==l.actor.epoch||offer.frame!==l.actor.frame||
          !whole(offer.seq)||offer.seq<1) return result('unconfirmed');
      const old=l.row.entries.find(e=>e.requestRef===command.ref);
      if(old) return current(l,'idle')&&matchesCommand(old,command)&&old.requestEpoch===offer.requestEpoch?
        result('historical',old):result('unconfirmed');
      const matchesOffer=(phase:Phase)=>{
        const fresh=readOriginalCloudOwnEmptyKitAttempt(file,h,attempt,phase);
        return !!fresh&&fresh.requestEpoch===offer.requestEpoch&&fresh.seq===offer.seq&&fresh.frame===offer.frame&&
          equalOriginalCloudOwnCommand(fresh.command,command);
      };
      const q=allowed(l.row,command)?site(h,l,command.op,'idle'):null;
      if(!q) {
        const after=live(h,'idle');
        // Only this genuine inspected attempt was not run. There was no
        // owned prior ref, all positive current facts are unchanged, and
        // this branch entered no native writer. CHECK never makes this claim.
        return after&&stable(l,after)&&current(after,'idle')&&matchesOffer('idle')?
          result('not-run'):result('unconfirmed');
      }
      if(!matchesOffer('idle')||!current(l,'idle')||!l.geometry.isCurrentSiteProof(h,q,'idle'))
        return result('unconfirmed');
      busy=true;
      try {
        const done=runOriginalCloudOwnEmptyKitTurn<OriginalCloudEmptyKitJournalEntry>(file,h,attempt,root=>{
          const r=readOriginalCloudOwnEmptyKitWorldRoot(root,'turn',world,raw),turn=r?.turn,a=live(h,'active',root);
          if(r?.file!==file||r.room!==room||r.world!==world||r.raw!==raw||!turn||turn.attempt!==attempt||
              turn.handle!==h||turn.requestEpoch!==offer.requestEpoch||turn.seq!==offer.seq||
              !equalOriginalCloudOwnCommand(turn.command,command)||!matchesOffer('active')||
              !a||!stable(l,a)||r.actor?.body!==a.actor.body||r.frame!==a.actor.frame||
              r.tick!==a.actor.roomTick||!whole(r.nowMs)||!allowed(a.row,command)) return null;
          const witness=site(h,a,command.op,'active');
          if(!witness||point(witness)!==point(q)) return null;
          const next=prepareOriginalCloudEmptyKitAppend(a.row,{
            operation:command.op,shape:chosen(command),requestEpoch:offer.requestEpoch,requestRef:command.ref,
            attemptSequence:offer.seq,frame:a.actor.frame,roomTick:a.actor.roomTick,foot:witness.foot,
            marker:witness.marker,observed:originalCloudEmptyKitObservedNotice(command.op),
          });
          if(!next||!proves(next,a.cut,a.actor.roomTick)||!current(a,'active')||
              !a.geometry.isCurrentSiteProof(h,witness,'active')||
              readOriginalCloudEmptyKitJournalRoot(root,file,room,world,'turn')?.anchor!==a.row.anchor||
              readOriginalNodeSqliteNativeTransactionActive(raw)!==true) return null;
          const changed=raw.run('UPDATE '+table+' SET revision=?,journal=? WHERE slot=1 AND edition=? AND installation=?'+
            ' AND owner_id=? AND room_id=? AND world_save=? AND save_epoch=? AND binding_digest=? AND map_version=? AND visit=?'+
            ' AND revision=? AND journal=?',[
              next.revision,next.anchor,a.row.edition,a.row.installation,a.row.ownerId,a.row.roomId,a.row.worldSaveId,
              a.row.saveEpoch,a.row.bindingDigest,a.row.mapVersion,a.row.visit,a.row.revision,a.row.anchor,
            ]).changes;
          const row=readOriginalCloudEmptyKitJournalRoot(root,file,room,world,'turn'),entry=row?.entries.at(-1);
          if(changed!==1||row?.anchor!==next.anchor||!entry||!matchesCommand(entry,command)||
              entry.requestEpoch!==offer.requestEpoch||entry.attemptSequence!==offer.seq||!current(a,'active')||
              !a.geometry.isCurrentSiteProof(h,witness,'active'))
            throw Error('Original Cloud empty kit receipt was not positively installed');
          return Object.freeze({
            value:entry,
            verify(phase:Phase) {
              // Host calls verify under active root after the true V6
              // checkpoint and then again after actual native COMMIT.
              const c=live(h,phase,phase==='active'?root:undefined);
              if(!c||c.row.anchor!==next.anchor||!sameBodyCut(c,a)||!current(c,phase)) return false;
              const same=site(h,c,command.op,phase);
              return !!same&&point(same)===point(witness)&&c.cut.current();
            },
          });
        });
        return done.status==='committed'?result('committed',done.value):result('unconfirmed');
      }catch{return result('unconfirmed');}
      finally{busy=false;}
    }catch{return result('unconfirmed');}
  }

  return Object.freeze({
    installFreshInOwnerRoot:(root:OriginalCloudOwnEmptyKitRoot)=>
      !busy&&initializeOriginalCloudEmptyKitJournal(root,file,room,world),
    view,readRef,offered,check,act,
    captureInOwnerRoot(root:OriginalCloudOwnEmptyKitRoot) {
      return !busy?readColdJournal(root,file,room,world,'capture')?.anchor??null:null;
    },
    restoreInOwnerRoot(root:OriginalCloudOwnEmptyKitRoot,section:string) {
      return !busy&&typeof section==='string'&&readColdJournal(root,file,room,world,'resume')?.anchor===section;
    },
  });
}
