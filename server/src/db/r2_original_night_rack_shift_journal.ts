/** One bounded journal for the original role-neutral, owner-local on-site
 * empty crate, separate return confirmation, and two independent original reads.
 * Prefix validation describes facts. It does not grant a live actor or a writer. */
import { Buffer } from 'node:buffer';
import {
  NIGHT_OWN_HEIGHT, NIGHT_OWN_LOCAL_EDITION, NIGHT_OWN_MAP_VERSION, NIGHT_OWN_ROOM_PREFIX, NIGHT_OWN_WIDTH,
  originalNightPhoneActor, originalNightPhoneRef, originalNightPhoneScope, projectOriginalNightOwnProgress,
  type NightOwnProgress, type NightOwnReceipt,
} from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import { readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from './driver.sqlite.ts';
import {
  readOriginalNightOwnRackShiftFile, readOriginalNightOwnRackShiftWorldRoot,
  type OriginalNightOwnRackShiftFile, type OriginalNightOwnRackShiftRoot,
  type OriginalNightOwnRackShiftRootUse,
} from './r2_original_night_rack_shift_private_file.ts';
import {
  ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_TABLE as table, ORIGINAL_NIGHT_RACK_SHIFT_JOURNAL_DDL as ddl,
} from './r2_original_night_rack_shift_journal_schema.ts';
import {
  reduceR2NightOldStory, validateR2NightOldStoryFact, type R2NightOldAction,
} from '../quests/r2_original_night_rack_shift_story.ts';
import { matchesOriginalNightOwnRackShiftEvidence } from '../world/r2_night_own_rack_shift_layout.ts';
import type { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

const qualified = 'main.' + table;
const journalVersion = 'night-own-original-rack-shift-journal@1';
const maxJournalBytes = 16 * 1024;
const maxRevision = 10;
type Foot = readonly [number,number,0];
type Marker = readonly [number,number,number,0];
type Origin = readonly [requestEpoch:string,requestRef:string,attemptSequence:number];
type CanonicalFact = NonNullable<ReturnType<typeof validateR2NightOldStoryFact>>;
export type OriginalNightRackShiftPhysicalStage = 'stock'|'held'|'rack';

export type OriginalNightRackShiftJournalEntry = Readonly<{
  sequence:number;
  operation:R2NightOldAction;
  answer:'confirm-return-first'|null;
  requestEpoch:string;
  requestRef:string;
  attemptSequence:number;
  frame:number;
  roomTick:number;
  foot:Foot;
  /** The original current site at this fact's BEFORE prop stage. */
  markers:readonly Marker[];
  fact:CanonicalFact;
  /** One actual native slot-zero pickup and, separately, rack placement. */
  crateOrigin:Origin|null;
  deliveryOrigin:Origin|null;
}>;
type NewFact = Omit<OriginalNightRackShiftJournalEntry,'sequence'|'crateOrigin'|'deliveryOrigin'>;
type Scope = Readonly<{
  edition:typeof NIGHT_OWN_LOCAL_EDITION;
  installation:string;
  ownerId:string;
  roomId:string;
  worldSaveId:string;
  saveEpoch:string;
  bindingDigest:string;
  mapVersion:typeof NIGHT_OWN_MAP_VERSION;
  visit:0;
  home:'K2';
  entry:'creek';
}>;
export type OriginalNightRackShiftJournalRead = Readonly<Scope&{
  revision:number;
  entries:readonly OriginalNightRackShiftJournalEntry[];
  receipts:readonly NightOwnReceipt[];
  progress:NightOwnProgress;
  operations:readonly R2NightOldAction[];
  physicalStage:OriginalNightRackShiftPhysicalStage;
  anchor:string;
}>;

const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const tickNo=(x:unknown):x is number=>whole(x)&&x<=0xffffffff;
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const saveKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const roomKey=(x:unknown):x is string=>{
  if(typeof x!=='string'||!x.startsWith(NIGHT_OWN_ROOM_PREFIX)) return false;
  const suffix=x.slice(NIGHT_OWN_ROOM_PREFIX.length);
  return /^[A-Za-z0-9._-]{1,88}$/.exec(suffix)?.[0]===suffix;
};
const exact=(x:unknown,y:readonly unknown[]):boolean=>
  Array.isArray(x)&&x.length===y.length&&y.every((v,i)=>x[i]===v);
const exactOrigin=(x:unknown,y:Origin|null)=>y===null?x===null:exact(x,y);
const scopeColumns=(s:Scope)=>
  [s.edition,s.installation,s.ownerId,s.roomId,s.worldSaveId,s.saveEpoch,s.bindingDigest,s.mapVersion,s.visit] as const;
const scopeImage=(s:Scope)=>[journalVersion,...scopeColumns(s),s.home,s.entry] as const;

function scopeOf(file:OriginalNightOwnRackShiftFile):Scope|null {
  const f=readOriginalNightOwnRackShiftFile(file);
  if(!f||f.edition!==NIGHT_OWN_LOCAL_EDITION||!originalNightPhoneRef(f.installation)||
      !originalNightPhoneActor(f.ownerId)||!roomKey(f.roomId)||!saveKey(f.worldSaveId)||!saveKey(f.saveEpoch)||
      !originalNightPhoneScope(f.bindingDigest)||f.mapVersion!==NIGHT_OWN_MAP_VERSION||f.visit!==0||
      f.home!=='K2'||f.entry!=='creek') return null;
  return Object.freeze({
    edition:f.edition,installation:f.installation,ownerId:f.ownerId,roomId:f.roomId,
    worldSaveId:f.worldSaveId,saveEpoch:f.saveEpoch,bindingDigest:f.bindingDigest,
    mapVersion:f.mapVersion,visit:0,home:f.home,entry:f.entry,
  });
}

const originOf=(event:Pick<NewFact,'requestEpoch'|'requestRef'|'attemptSequence'>):Origin=>
  Object.freeze([event.requestEpoch,event.requestRef,event.attemptSequence] as const);
function origins(prefix:readonly OriginalNightRackShiftJournalEntry[],event:Pick<NewFact,
    'operation'|'requestEpoch'|'requestRef'|'attemptSequence'>) {
  const prev=prefix.at(-1);
  return {
    crateOrigin:event.operation==='take-crate'?originOf(event):prev?.crateOrigin??null,
    deliveryOrigin:event.operation==='deliver-crate'?originOf(event):prev?.deliveryOrigin??null,
  };
}
function propStage(prefix:readonly OriginalNightRackShiftJournalEntry[]):OriginalNightRackShiftPhysicalStage {
  const prev=prefix.at(-1);
  return prev?.deliveryOrigin?'rack':prev?.crateOrigin?'held':'stock';
}
function entryImage(e:OriginalNightRackShiftJournalEntry) {
  return [
    e.sequence,e.operation,e.answer,e.requestEpoch,e.requestRef,e.attemptSequence,e.frame,e.roomTick,
    e.foot,e.markers,e.fact,e.crateOrigin,e.deliveryOrigin,
  ] as const;
}

function decodedEntry(raw:unknown,prefix:readonly OriginalNightRackShiftJournalEntry[]):
    OriginalNightRackShiftJournalEntry|null {
  if(!Array.isArray(raw)||raw.length!==13) return null;
  const [seq,op,answer,epoch,ref,attempt,frame,roomTick,rawFoot,rawMarkers,rawFact,crateImage,rackImage]=raw as unknown[];
  const fact=validateR2NightOldStoryFact(rawFact), at=prefix.length+1, prev=prefix.at(-1);
  if(!fact||op!==fact.op||seq!==at||answer!==(op==='file-story'?'confirm-return-first':null)||
      !originalNightPhoneRef(epoch)||!originalNightPhoneRef(ref)||
      !whole(attempt)||attempt<1||!tickNo(frame)||!tickNo(roomTick)||frame!==roomTick||
      (prev!==undefined&&frame<prev.frame)||
      prefix.some(e=>e.requestRef===ref||(e.requestEpoch===epoch&&attempt<=e.attemptSequence))||
      (prev!==undefined&&epoch!==prev.requestEpoch&&prefix.some(e=>e.requestEpoch===epoch))||
      !Array.isArray(rawFoot)||rawFoot.length!==3||!finite(rawFoot[0])||!finite(rawFoot[1])||
      rawFoot[0]<0||rawFoot[0]>=NIGHT_OWN_WIDTH||rawFoot[1]<0||rawFoot[1]>=NIGHT_OWN_HEIGHT||rawFoot[2]!==0||
      !Array.isArray(rawMarkers)||rawMarkers.length<1||rawMarkers.length>8) return null;
  const foot:Foot=Object.freeze([rawFoot[0],rawFoot[1],0] as const);
  // The genuine selected native actor cannot move without a new frame.
  if(prev&&frame===prev.frame&&prev.foot.some((v,i)=>v!==foot[i])) return null;
  const markers:Marker[]=[];
  for(const m of rawMarkers as unknown[]) {
    if(!Array.isArray(m)||m.length!==4||!whole(m[0])||m[0]>=NIGHT_OWN_WIDTH||!whole(m[1])||m[1]>=NIGHT_OWN_HEIGHT||
        !tickNo(m[2])||m[3]!==0) return null;
    markers.push(Object.freeze([m[0],m[1],m[2],0] as const));
  }
  if(!matchesOriginalNightOwnRackShiftEvidence(fact.op,propStage(prefix),foot,markers)) return null;
  const os=origins(prefix,{operation:fact.op,requestEpoch:epoch,requestRef:ref,attemptSequence:attempt});
  if(!exactOrigin(crateImage,os.crateOrigin)||!exactOrigin(rackImage,os.deliveryOrigin)) return null;
  return Object.freeze({
    sequence:at,operation:fact.op,answer:fact.op==='file-story'?'confirm-return-first':null,
    requestEpoch:epoch,requestRef:ref,attemptSequence:attempt,frame,roomTick,foot,
    markers:Object.freeze(markers),fact,...os,
  });
}

function decode(scope:Scope,text:unknown,revision:unknown):OriginalNightRackShiftJournalRead|null {
  if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>maxJournalBytes||
      Buffer.from(text,'utf8').toString('utf8')!==text||!whole(revision)||revision>maxRevision) return null;
  const image=scopeImage(scope);
  const raw:unknown=JSON.parse(text);
  if(!Array.isArray(raw)||raw.length!==image.length+1||!exact(raw.slice(0,-1),image)) return null;
  const rows:unknown=raw[image.length];
  if(!Array.isArray(rows)||rows.length!==revision) return null;
  const entries:OriginalNightRackShiftJournalEntry[]=[];
  for(const v of rows) {
    const entry=decodedEntry(v,entries);
    if(!entry) return null;
    entries.push(entry);
  }
  if(JSON.stringify([...image,entries.map(entryImage)])!==text) return null;
  const folded=reduceR2NightOldStory(entries.map(e=>e.fact));
  if(!folded) return null;
  const take=folded.takenIndex===null?undefined:entries[folded.takenIndex];
  const delivered=folded.deliveredIndex===null?undefined:entries[folded.deliveredIndex];
  const last=entries.at(-1);
  if((folded.takenIndex!==null&&take?.operation!=='take-crate')||
      (folded.deliveredIndex!==null&&(delivered?.operation!=='deliver-crate'||!take||
        !exactOrigin(delivered.crateOrigin,originOf(take))))||
      !exactOrigin(last?.crateOrigin??null,take?originOf(take):null)||
      !exactOrigin(last?.deliveryOrigin??null,delivered?originOf(delivered):null)) return null;
  const physicalStage=propStage(entries);
  if(physicalStage!==(folded.crateState==='checked'?'held':folded.crateState)) return null;
  const receipts:readonly NightOwnReceipt[]=Object.freeze(entries.map(e=>Object.freeze({
    op:e.operation,ref:e.requestRef,attemptEpoch:e.requestEpoch,
  })));
  const progress=projectOriginalNightOwnProgress(receipts);
  if(!progress||progress.stage!==folded.stage||progress.crateState!==folded.crateState) return null;
  return Object.freeze({
    ...scope,revision,entries:Object.freeze(entries),receipts:progress.receipts,progress,
    operations:folded.operations,physicalStage,anchor:text,
  });
}

function exactSchema(raw:SqlConnection) {
  const rows=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
    'WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',[table,table]),r=rows[0];
  return rows.length===1&&r?.type==='table'&&r.name===table&&r.tbl_name===table&&r.sql===ddl;
}
function readOwned(raw:SqlConnection,scope:Scope):OriginalNightRackShiftJournalRead|null {
  if(!exactSchema(raw)) return null;
  const rows=raw.all('SELECT slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,'+
    'map_version,visit,revision,journal FROM '+qualified+' LIMIT 2',[]),r=rows[0];
  if(rows.length!==1||!r||r.slot!==1||!exact(
    [r.edition,r.installation,r.owner_id,r.room_id,r.world_save,r.save_epoch,r.binding_digest,r.map_version,r.visit],
    scopeColumns(scope))) return null;
  return decode(scope,r.journal,r.revision);
}

export function readOriginalNightRackShiftJournalIdle(file:OriginalNightOwnRackShiftFile):
    OriginalNightRackShiftJournalRead|null {
  try {
    const f=readOriginalNightOwnRackShiftFile(file),s=scopeOf(file);
    if(!f||!s||!f.current('idle')||readOriginalNodeSqliteNativeTransactionActive(f.raw)!==false) return null;
    const row=readOwned(f.raw,s);
    return row&&f.current('idle')&&readOriginalNodeSqliteNativeTransactionActive(f.raw)===false?row:null;
  }catch{return null;}
}

export function readOriginalNightRackShiftJournalRoot(
    root:OriginalNightOwnRackShiftRoot,file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim,
    use:OriginalNightOwnRackShiftRootUse):OriginalNightRackShiftJournalRead|null {
  try {
    const f=readOriginalNightOwnRackShiftFile(file),s=scopeOf(file);
    if(!f||!s) return null;
    const current=()=>{
      const r=readOriginalNightOwnRackShiftWorldRoot(root,use,world,f.raw);
      return !!r&&r.file===file&&r.room===room&&r.world===world&&r.raw===f.raw&&
        exact(scopeImage(r),scopeImage(s))&&readOriginalNodeSqliteNativeTransactionActive(f.raw)===true;
    };
    if(!current()) return null;
    const row=readOwned(f.raw,s);
    return current()?row:null;
  }catch{return null;}
}

/** The sole original empty prefix is created only under the fresh file's
 * actual installation root. Never auto-repair a cold or active row. */
export function initializeOriginalNightRackShiftJournal(
    root:OriginalNightOwnRackShiftRoot,file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim):boolean {
  const f=readOriginalNightOwnRackShiftFile(file),s=scopeOf(file);
  if(!f||!s) return false;
  const r=readOriginalNightOwnRackShiftWorldRoot(root,'install',world,f.raw);
  if(!r||r.file!==file||r.room!==room||r.world!==world||r.raw!==f.raw||!exact(scopeImage(r),scopeImage(s))||
      r.frame!==0||r.tick!==0||readOriginalNodeSqliteNativeTransactionActive(f.raw)!==true||
      !exactSchema(f.raw)||f.raw.get('SELECT slot FROM '+qualified+' LIMIT 1',[])!==undefined) return false;
  const anchor=JSON.stringify([...scopeImage(s),[]]);
  const n=f.raw.run('INSERT INTO '+qualified+
    ' (slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,map_version,visit,revision,journal)'+
    ' VALUES (1,?,?,?,?,?,?,?,?,?,0,?)',[...scopeColumns(s),anchor]).changes;
  const same=readOriginalNightRackShiftJournalRoot(root,file,room,world,'install');
  if(n!==1||!same||same.anchor!==anchor||same.physicalStage!=='stock')
    throw Error('Original Night rack shift journal initialization was not positively read back');
  return true;
}

/** Pure prospective row, never a permit, mutation or history repair. */
export function prepareOriginalNightRackShiftAppend(prior:OriginalNightRackShiftJournalRead,fact:NewFact):
    OriginalNightRackShiftJournalRead|null {
  try {
    const old=decode(prior,prior.anchor,prior.revision);
    if(!old||old.revision>=maxRevision||!old.operations.includes(fact.operation)) return null;
    const entry:OriginalNightRackShiftJournalEntry={
      ...fact,sequence:old.revision+1,...origins(old.entries,fact),
    };
    return decode(old,JSON.stringify([...scopeImage(old),[...old.entries.map(entryImage),entryImage(entry)]]),entry.sequence);
  }catch{return null;}
}
