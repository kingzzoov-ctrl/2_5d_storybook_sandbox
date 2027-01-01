/** Selected owner-local Cloud receipt prefix; the only durable kit journal.
 * No item, stack, crate, public inventory, reward, or pre-sign cancellation
 * is created. The precise belief from a native row is distinct from the
 * physically current proof required for any new action. */
import { Buffer } from 'node:buffer';
import {
  CLOUD_OWN_LOCAL_EDITION, CLOUD_OWN_MAP_VERSION, originalCloudPhoneRef,
  type CloudOwnProgress,
} from '../../../shared/types/r2_original_cloud_empty_kit_private_play.ts';
import { readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from './driver.sqlite.ts';
import {
  readOriginalCloudOwnEmptyKitFile, readOriginalCloudOwnEmptyKitWorldRoot,
  type OriginalCloudOwnEmptyKitFile, type OriginalCloudOwnEmptyKitRoot,
  type OriginalCloudOwnEmptyKitRootUse,
} from './r2_original_cloud_empty_kit_private_file.ts';
import {
  ORIGINAL_CLOUD_EMPTY_KIT_JOURNAL_TABLE as table, ORIGINAL_CLOUD_EMPTY_KIT_JOURNAL_DDL as ddl,
} from './r2_original_cloud_empty_kit_journal_schema.ts';
import {
  R2_CLOUD_OLD_REHEARSAL_KEY, r2CloudOldActionSite, r2CloudOldSiteFact,
  reduceR2CloudOldStory, validateR2CloudOldStoryFact,
  type R2CloudOldAction, type R2CloudOldShape,
} from '../quests/r2_original_cloud_empty_kit_story.ts';
import { matchesOriginalCloudOwnEmptyKitSiteEvidence } from '../world/r2_cloud_own_empty_kit_layout.ts';
import type { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

const qualified = 'main.' + table;
const journalVersion = 'cloud-own-original-empty-kit-journal@1';
const maxJournalBytes = 16 * 1024;
type Foot = readonly [number,number,0];
type Marker = readonly [number,number,number,number];
type Origin = readonly [requestEpoch:string,requestRef:string,attemptSequence:number];
type Notice = Readonly<{shape:R2CloudOldShape;label:string}>;
type Progress = CloudOwnProgress & {stage:'arrival'|'borrowed'|'signed-held'|'signed-returned'};

export type OriginalCloudEmptyKitJournalEntry=Readonly<{
  sequence:number;
  operation:R2CloudOldAction;
  shape:R2CloudOldShape|null;
  requestEpoch:string;
  requestRef:string;
  attemptSequence:number;
  frame:number;
  roomTick:number;
  foot:Foot;
  marker:Marker;
  /** Original posted shape and label, recorded only by own observation. */
  observed:Notice|null;
  /** The first actual native borrow in this one immutable owner/file scope. */
  loanOrigin:Origin;
  /** Exactly one previous original sign; non-null only on the return. */
  signOrigin:Origin|null;
}>;
type NewObservation=Omit<OriginalCloudEmptyKitJournalEntry,'sequence'|'loanOrigin'|'signOrigin'>;
type Scope=Readonly<{
  edition:typeof CLOUD_OWN_LOCAL_EDITION;
  installation:string;
  ownerId:string;
  roomId:string;
  worldSaveId:string;
  saveEpoch:string;
  bindingDigest:string;
  mapVersion:typeof CLOUD_OWN_MAP_VERSION;
  visit:0;
  home:'windDock';
  entry:'windEntry';
}>;
export type OriginalCloudEmptyKitJournalRead=Readonly<Scope&{
  revision:number;
  entries:readonly OriginalCloudEmptyKitJournalEntry[];
  progress:Readonly<Progress>;
  operations:readonly R2CloudOldAction[];
  /** The original kit is logical custody, not item quantity or inventory. */
  custody:'at-home-unissued'|'with-owner'|'at-home-returned';
  /** Same native canonical section kept for the authorized terminal cut. */
  anchor:string;
}>;

const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const tickNo=(x:unknown):x is number=>whole(x)&&x<=0xffffffff;
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const saveKey=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x)?.[0]===x;
const roomKey=(x:unknown):x is string=>typeof x==='string'&&/^r2:cloud-empty-kit-own:[A-Za-z0-9._-]{1,88}$/.exec(x)?.[0]===x;
const digest=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.exec(x)?.[0]===x;
const exact=(x:unknown,y:readonly unknown[]):boolean=>
  Array.isArray(x)&&x.length===y.length&&y.every((v,i)=>x[i]===v);
type ScopedIdentity=Pick<Scope,'edition'|'installation'|'ownerId'|'roomId'|'worldSaveId'|'saveEpoch'|'bindingDigest'|'mapVersion'|'visit'|'home'|'entry'>;
const scopeColumns=(s:ScopedIdentity)=>
  [s.edition,s.installation,s.ownerId,s.roomId,s.worldSaveId,s.saveEpoch,s.bindingDigest,s.mapVersion,s.visit] as const;
const scopeImage=(s:ScopedIdentity)=>[journalVersion,...scopeColumns(s),s.home,s.entry] as const;

function scopeOf(file:OriginalCloudOwnEmptyKitFile):Scope|null {
  const f=readOriginalCloudOwnEmptyKitFile(file);
  if(!f||f.edition!==CLOUD_OWN_LOCAL_EDITION||!originalCloudPhoneRef(f.installation)||
      !key(f.ownerId)||!roomKey(f.roomId)||!saveKey(f.worldSaveId)||!saveKey(f.saveEpoch)||
      !digest(f.bindingDigest)||f.mapVersion!==CLOUD_OWN_MAP_VERSION||f.visit!==0||
      f.home!=='windDock'||f.entry!=='windEntry') return null;
  return Object.freeze({
    edition:f.edition,installation:f.installation,ownerId:f.ownerId,roomId:f.roomId,
    worldSaveId:f.worldSaveId,saveEpoch:f.saveEpoch,bindingDigest:f.bindingDigest,
    mapVersion:f.mapVersion,visit:0,home:f.home,entry:f.entry,
  });
}

function originOf(observation:Pick<NewObservation,'requestEpoch'|'requestRef'|'attemptSequence'>):Origin {
  return Object.freeze([observation.requestEpoch,observation.requestRef,observation.attemptSequence] as const);
}

/** Authored text only. A physical actor/marker proof and a real confirmed
 * native journal row are required before this can be a player's own read. */
export function originalCloudEmptyKitObservedNotice(op:R2CloudOldAction):Notice|null {
  if(op!=='observe-wind'&&op!=='observe-lee') return null;
  const source=r2CloudOldSiteFact(r2CloudOldActionSite(op));
  return source.shape!==null&&source.label!==null?
    Object.freeze({shape:source.shape,label:source.label}):null;
}

const noticeImage=(notice:Notice|null)=>notice===null?null:[notice.shape,notice.label] as const;
function entryImage(e:OriginalCloudEmptyKitJournalEntry) {
  return [
    e.sequence,e.operation,e.shape,e.requestEpoch,e.requestRef,e.attemptSequence,e.frame,e.roomTick,
    e.foot,e.marker,noticeImage(e.observed),e.loanOrigin,e.signOrigin,
  ] as const;
}

function decodedEntry(raw:unknown,prefix:readonly OriginalCloudEmptyKitJournalEntry[]):OriginalCloudEmptyKitJournalEntry|null {
  if(!Array.isArray(raw)||raw.length!==13) return null;
  const [sequence,op,shape,epoch,ref,attempt,frame,roomTick,rawFoot,rawMarker,rawNotice,loanImage,signImage]=raw as unknown[];
  const fact=validateR2CloudOldStoryFact({op,shape}), at=prefix.length+1, prev=prefix.at(-1);
  if(!fact||sequence!==at||!originalCloudPhoneRef(epoch)||!originalCloudPhoneRef(ref)||
      !whole(attempt)||attempt<1||!tickNo(frame)||!tickNo(roomTick)||frame!==roomTick||
      (prev!==undefined&&frame<prev.frame)||
      prefix.some(e=>e.requestRef===ref||(e.requestEpoch===epoch&&attempt<=e.attemptSequence))||
      (prev!==undefined&&epoch!==prev.requestEpoch&&prefix.some(e=>e.requestEpoch===epoch))||
      !Array.isArray(rawFoot)||rawFoot.length!==3||!finite(rawFoot[0])||!finite(rawFoot[1])||
      rawFoot[0]<0||rawFoot[0]>=64||rawFoot[1]<0||rawFoot[1]>=40||rawFoot[2]!==0||
      !Array.isArray(rawMarker)||rawMarker.length!==4||
      !tickNo(rawMarker[0])||!tickNo(rawMarker[1])||!tickNo(rawMarker[2])||!tickNo(rawMarker[3])) return null;
  const foot:Foot=Object.freeze([rawFoot[0],rawFoot[1],0] as const);
  const marker:Marker=Object.freeze([rawMarker[0],rawMarker[1],rawMarker[2],rawMarker[3]] as const);
  if(!matchesOriginalCloudOwnEmptyKitSiteEvidence(r2CloudOldActionSite(fact.op),foot,marker)) return null;
  const observed=originalCloudEmptyKitObservedNotice(fact.op);
  if(fact.op==='observe-wind'||fact.op==='observe-lee') {
    if(!observed||!exact(rawNotice,[observed.shape,observed.label])) return null;
  } else if(rawNotice!==null) return null;
  const ownOrigin=originOf({requestEpoch:epoch,requestRef:ref,attemptSequence:attempt});
  const first=prefix[0];
  const loanOrigin=first?.loanOrigin??ownOrigin;
  if((first===undefined&&fact.op!=='borrow')||!exact(loanImage,loanOrigin)) return null;
  const sign=fact.op==='return-signed-kit'?prefix.find(e=>e.operation==='sign-local'):undefined;
  const signOrigin=sign?originOf(sign):null;
  if(fact.op==='return-signed-kit') {
    if(!signOrigin||!exact(signImage,signOrigin)) return null;
  } else if(signImage!==null) return null;
  return Object.freeze({
    sequence:at,operation:fact.op,shape:fact.shape,requestEpoch:epoch,requestRef:ref,
    attemptSequence:attempt,frame,roomTick,foot,marker,observed,loanOrigin,signOrigin,
  });
}

function decode(scope:Scope,text:unknown,revision:unknown):OriginalCloudEmptyKitJournalRead|null {
  if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>maxJournalBytes||
      Buffer.from(text,'utf8').toString('utf8')!==text||!whole(revision)||revision>8) return null;
  const image=scopeImage(scope);
  const raw:unknown=JSON.parse(text);
  if(!Array.isArray(raw)||raw.length!==image.length+1||!exact(raw.slice(0,-1),image)) return null;
  const rows:unknown=raw[image.length];
  if(!Array.isArray(rows)||rows.length!==revision) return null;
  const entries:OriginalCloudEmptyKitJournalEntry[]=[];
  for(const v of rows) {
    const entry=decodedEntry(v,entries);
    if(!entry) return null;
    entries.push(entry);
  }
  if(JSON.stringify([...image,entries.map(entryImage)])!==text) return null;
  const folded=reduceR2CloudOldStory(entries.map(e=>Object.freeze({op:e.operation,shape:e.shape})));
  if(!folded) return null;
  const sign=folded.signedIndex===null?undefined:entries[folded.signedIndex];
  const returned=folded.returnedIndex===null?undefined:entries[folded.returnedIndex];
  if((folded.signedIndex!==null&&sign?.operation!=='sign-local')||
      (folded.returnedIndex!==null&&(returned?.operation!=='return-signed-kit'||!sign||
        !exact(returned.signOrigin,originOf(sign))||!exact(returned.loanOrigin,sign.loanOrigin)))) return null;
  const observationMatches=(notice:Notice|null,op:'observe-wind'|'observe-lee')=>{
    const row=entries.find(e=>e.operation===op), own=row?.observed??null;
    return notice===null?own===null:own?.shape===notice.shape&&own.label===notice.label;
  };
  if(!observationMatches(folded.wind.observed,'observe-wind')||
      !observationMatches(folded.lee.observed,'observe-lee')) return null;
  const progress:Readonly<Progress>=Object.freeze({
    stage:folded.stage,wind:folded.wind,lee:folded.lee,returnLampChecked:folded.returnLampChecked,
    signed:sign?Object.freeze({
      key:R2_CLOUD_OLD_REHEARSAL_KEY,ref:sign.requestRef,attemptEpoch:sign.requestEpoch,
    }):null,
    returned:returned&&sign?Object.freeze({
      ref:returned.requestRef,attemptEpoch:returned.requestEpoch,signRef:sign.requestRef,
    }):null,
  });
  return Object.freeze({
    ...scope,revision,entries:Object.freeze(entries),progress,
    operations:folded.operations,custody:returned?'at-home-returned':revision===0?'at-home-unissued':'with-owner',
    anchor:text,
  });
}

function exactSchema(raw:SqlConnection) {
  const rows=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
    'WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',[table,table]),r=rows[0];
  return rows.length===1&&r?.type==='table'&&r.name===table&&r.tbl_name===table&&r.sql===ddl;
}
function readOwned(raw:SqlConnection,scope:Scope):OriginalCloudEmptyKitJournalRead|null {
  if(!exactSchema(raw)) return null;
  const rows=raw.all('SELECT slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,'+
    'map_version,visit,revision,journal FROM '+qualified+' LIMIT 2',[]),r=rows[0];
  if(rows.length!==1||!r||r.slot!==1||!exact(
    [r.edition,r.installation,r.owner_id,r.room_id,r.world_save,r.save_epoch,r.binding_digest,r.map_version,r.visit],
    scopeColumns(scope))) return null;
  return decode(scope,r.journal,r.revision);
}

export function readOriginalCloudEmptyKitJournalIdle(file:OriginalCloudOwnEmptyKitFile):
    OriginalCloudEmptyKitJournalRead|null {
  try {
    const f=readOriginalCloudOwnEmptyKitFile(file),s=scopeOf(file);
    if(!f||!s||!f.current('idle')||readOriginalNodeSqliteNativeTransactionActive(f.raw)!==false) return null;
    const row=readOwned(f.raw,s);
    return row&&f.current('idle')&&readOriginalNodeSqliteNativeTransactionActive(f.raw)===false?row:null;
  }catch{return null;}
}

export function readOriginalCloudEmptyKitJournalRoot(
    root:OriginalCloudOwnEmptyKitRoot,file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim,
    use:OriginalCloudOwnEmptyKitRootUse):OriginalCloudEmptyKitJournalRead|null {
  try {
    const f=readOriginalCloudOwnEmptyKitFile(file),s=scopeOf(file);
    if(!f||!s) return null;
    const current=()=>{
      const r=readOriginalCloudOwnEmptyKitWorldRoot(root,use,world,f.raw);
      return !!r&&r.file===file&&r.room===room&&r.world===world&&r.raw===f.raw&&
        exact(scopeImage(r),scopeImage(s))&&readOriginalNodeSqliteNativeTransactionActive(f.raw)===true;
    };
    if(!current()) return null;
    const row=readOwned(f.raw,s);
    return current()?row:null;
  }catch{return null;}
}

/** Sole row creation, under the fresh selected file's existing real
 * installation transaction after the exact table creation. This path
 * cannot repair a prior archive, resume, or initialize an active owner. */
export function initializeOriginalCloudEmptyKitJournal(
    root:OriginalCloudOwnEmptyKitRoot,file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim):boolean {
  const f=readOriginalCloudOwnEmptyKitFile(file),s=scopeOf(file);
  if(!f||!s) return false;
  const r=readOriginalCloudOwnEmptyKitWorldRoot(root,'install',world,f.raw);
  if(!r||r.file!==file||r.room!==room||r.world!==world||r.raw!==f.raw||!exact(scopeImage(r),scopeImage(s))||
      r.frame!==0||r.tick!==0||readOriginalNodeSqliteNativeTransactionActive(f.raw)!==true||
      !exactSchema(f.raw)||f.raw.get('SELECT slot FROM '+qualified+' LIMIT 1',[])!==undefined) return false;
  const anchor=JSON.stringify([...scopeImage(s),[]]);
  const n=f.raw.run('INSERT INTO '+qualified+
    ' (slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,map_version,visit,revision,journal)'+
    ' VALUES (1,?,?,?,?,?,?,?,?,?,0,?)',[...scopeColumns(s),anchor]).changes;
  if(n!==1||readOriginalCloudEmptyKitJournalRoot(root,file,room,world,'install')?.anchor!==anchor)
    throw Error('Original Cloud empty kit journal initialization was not positively read back');
  return true;
}

/** Pure prospective image, not a permit. The real private work port
 * rechecks exact owner/connection/body/site/terrain and same active SQL
 * and V6 root both before applying this image and after native commit. */
export function prepareOriginalCloudEmptyKitAppend(prior:OriginalCloudEmptyKitJournalRead,fact:NewObservation):
    OriginalCloudEmptyKitJournalRead|null {
  try {
    const at=prior.revision+1,old=decode(prior,prior.anchor,prior.revision);
    if(!old||at>8||!old.operations.includes(fact.operation)) return null;
    const signed=fact.operation==='return-signed-kit'?old.entries.find(e=>e.operation==='sign-local'):undefined;
    if(fact.operation==='return-signed-kit'&&!signed) return null;
    const entry:OriginalCloudEmptyKitJournalEntry={
      ...fact,sequence:at,loanOrigin:old.entries[0]?.loanOrigin??originOf(fact),
      signOrigin:signed?originOf(signed):null,
    };
    return decode(old,JSON.stringify([...scopeImage(old),[...old.entries.map(entryImage),entryImage(entry)]]),at);
  }catch{return null;}
}
