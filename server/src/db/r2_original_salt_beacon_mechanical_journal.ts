/** The single original solo apparatus keeps one bounded native receipt
 * prefix. Reading this file or constructing a matching object does not
 * supply a work permit: only the selected file and its genuine native root
 * can read/install it. The actual effect and CAS are in the private work
 * binder, never in the old memory-only rehearsal or a generic ledger. */
import { Buffer } from 'node:buffer';
import {
  SALT_OWN_LOCAL_EDITION, originalSaltPhoneRef,
} from '../../../shared/types/r2_original_salt_beacon_private_play.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { losBlocked } from '../world/vision.ts';
import { buildSaltTideBeaconStoryScene, SALT_BEACON_STORY_MAP } from '../world/chapters/salt_tide_beacon_story_scene.ts';
import {
  readOriginalSaltOwnBeaconFile, readOriginalSaltOwnBeaconWorldRoot,
  type OriginalSaltOwnBeaconFile, type OriginalSaltOwnBeaconRoot, type OriginalSaltOwnBeaconRootUse,
} from './r2_original_salt_beacon_private_file.ts';
import { readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from './driver.sqlite.ts';
import {
  ORIGINAL_SALT_BEACON_MECHANICAL_DDL as ddl, ORIGINAL_SALT_BEACON_MECHANICAL_TABLE as table,
} from './r2_original_salt_beacon_mechanical_schema.ts';
import type { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

const qualified = 'main.' + table;
const journalVersion = 'salt-own-beacon-original-solo-mechanics@1';
const maxJournalBytes = 16 * 1024;
const dialBaseWord = 0x01930085;
const dryPostWord = 0x02040085;
const dryTowerWord = 0x020a0085;
const basinWord = 0x00000014;
const originalBasin = Object.freeze([41,46,basinWord,480] as const);

export const ORIGINAL_SALT_BEACON_MECHANICAL_OPERATIONS = Object.freeze([
  'accept-dials','read-closed-basin','read-dry-high-bank','prepare-dials',
  'send-ring-out','receive-island-ring','send-triangle-back','check-headland-reply',
] as const);
const [accept,basin,bank,prepare,send,receive,triangle,returning] = ORIGINAL_SALT_BEACON_MECHANICAL_OPERATIONS;
export type OriginalSaltBeaconMechanicalOperation = typeof ORIGINAL_SALT_BEACON_MECHANICAL_OPERATIONS[number];
export type OriginalSaltBeaconMechanicalStage =
  'arrival'|'accepted'|'prepared'|'outbound'|'seen-island'|'reply'|'closed';
export type OriginalSaltBeaconOrientation = 0|1|2|3;
export type OriginalSaltBeaconPair = readonly [OriginalSaltBeaconOrientation,OriginalSaltBeaconOrientation];
export type OriginalSaltBeaconPackedWords = readonly [number,number,number,number,number,number];
type Foot = readonly [number,number,0];
type Marker = readonly [number,number,number,number];
type FixedBasin = readonly [41,46,number,480];
export type OriginalSaltBeaconMechanicalEntry = Readonly<{
  sequence:number;
  operation:OriginalSaltBeaconMechanicalOperation;
  requestEpoch:string;
  requestRef:string;
  attemptSequence:number;
  frame:number;
  roomTick:number;
  foot:Foot;
  markers:readonly Marker[];
  basin:FixedBasin|null;
  /** head0,island0,head1,head2,island1,island2; entire original packed words. */
  before:OriginalSaltBeaconPackedWords;
  after:OriginalSaltBeaconPackedWords;
}>;
type NativeObservation = Omit<OriginalSaltBeaconMechanicalEntry,'sequence'|'foot'|'markers'|'basin'> & Readonly<{
  foot:readonly number[];
  markers:readonly (readonly number[])[];
  basin:readonly number[]|null;
}>;
export type OriginalSaltBeaconMechanicalScope = Readonly<{
  edition:typeof SALT_OWN_LOCAL_EDITION;
  installation:string;
  ownerId:string;
  roomId:string;
  worldSaveId:string;
  saveEpoch:string;
  bindingDigest:string;
  mapVersion:typeof SALT_BEACON_STORY_MAP;
  visit:0;
}>;
export type OriginalSaltBeaconMechanicalRead = Readonly<OriginalSaltBeaconMechanicalScope & {
  revision:number;
  entries:readonly OriginalSaltBeaconMechanicalEntry[];
  stage:OriginalSaltBeaconMechanicalStage;
  shore:Readonly<{closedBasin:480|null;dryHighBank:boolean}>;
  closed:boolean;
  pair:OriginalSaltBeaconPair;
  words:OriginalSaltBeaconPackedWords;
  /** Exact file-scoped canonical record, for server-to-server cold cuts only. */
  anchor:string;
}>;

const whole = (v:unknown):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0;
const nativeTick = (v:unknown):v is number => whole(v) && v<=0xffffffff;
const finite = (v:unknown):v is number => typeof v==='number' && Number.isFinite(v);
const key = (v:unknown):v is string => typeof v==='string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(v)?.[0]===v;
const saveKey = (v:unknown):v is string => typeof v==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(v)?.[0]===v;
const roomKey = (v:unknown):v is string => typeof v==='string' && /^r2:salt-beacon-own:[A-Za-z0-9._-]{1,88}$/.exec(v)?.[0]===v;
const digest = (v:unknown):v is string => typeof v==='string' && /^[a-f0-9]{64}$/.exec(v)?.[0]===v;
const exact = (a:unknown,b:readonly unknown[]):boolean =>
  Array.isArray(a) && a.length===b.length && b.every((v,i)=>a[i]===v);
const initialPair:OriginalSaltBeaconPair = Object.freeze([0,0]);
const stages:readonly OriginalSaltBeaconMechanicalStage[] = Object.freeze([
  'arrival','accepted','accepted','accepted','prepared','outbound','seen-island','reply','closed',
]);
const opt=(x:unknown):x is OriginalSaltBeaconMechanicalOperation =>
  ORIGINAL_SALT_BEACON_MECHANICAL_OPERATIONS.some(op=>op===x);
export const isOriginalSaltBeaconMechanicalOperation = opt;

const byRevision:readonly OriginalSaltBeaconPair[] = Object.freeze([
  initialPair,initialPair,initialPair,initialPair,initialPair,
  Object.freeze([1,0] as const),Object.freeze([1,1] as const),
  Object.freeze([1,2] as const),Object.freeze([3,2] as const),
]);
function wordsFor(pair:OriginalSaltBeaconPair):OriginalSaltBeaconPackedWords {
  return Object.freeze([
    (dialBaseWord | (pair[0]<<30))>>>0,(dialBaseWord | (pair[1]<<30))>>>0,
    dialBaseWord,dialBaseWord,dialBaseWord,dialBaseWord,
  ] as const);
}

/** Original shore reads can be in either order, but each is a separate
 * confirmed native event. After a closed prefix nothing here can advance. */
export function originalSaltBeaconNextMechanicalOperations(
    entries:readonly Pick<OriginalSaltBeaconMechanicalEntry,'operation'>[]):readonly OriginalSaltBeaconMechanicalOperation[] {
  switch (entries.length) {
    case 0:return [accept];
    case 1:return [basin,bank];
    case 2:return entries[1]?.operation===basin?[bank]:entries[1]?.operation===bank?[basin]:[];
    case 3:return [prepare];
    case 4:return [send];
    case 5:return [receive];
    case 6:return [triangle];
    case 7:return [returning];
    default:return [];
  }
}
function scopeOf(file:OriginalSaltOwnBeaconFile):OriginalSaltBeaconMechanicalScope|null {
  const f=readOriginalSaltOwnBeaconFile(file);
  if(!f||!originalSaltPhoneRef(f.installation)||!key(f.ownerId)||!roomKey(f.roomId)||!saveKey(f.worldSaveId)||!saveKey(f.saveEpoch)||
      !digest(f.bindingDigest)||f.mapVersion!==SALT_BEACON_STORY_MAP||f.visit!==0)return null;
  return Object.freeze({
    edition:SALT_OWN_LOCAL_EDITION,installation:f.installation,ownerId:f.ownerId,roomId:f.roomId,
    worldSaveId:f.worldSaveId,saveEpoch:f.saveEpoch,bindingDigest:f.bindingDigest,mapVersion:SALT_BEACON_STORY_MAP,visit:0,
  });
}
function scopeImage(s:OriginalSaltBeaconMechanicalScope) {
  return [
    journalVersion,s.edition,s.installation,s.ownerId,s.roomId,s.worldSaveId,s.saveEpoch,s.bindingDigest,s.mapVersion,s.visit,
  ] as const;
}
function scopeColumns(s:OriginalSaltBeaconMechanicalScope) {
  return [s.edition,s.installation,s.ownerId,s.roomId,s.worldSaveId,s.saveEpoch,s.bindingDigest,s.mapVersion,s.visit] as const;
}
function entryImage(r:NativeObservation & {sequence:number}) {
  return [
    r.sequence,r.operation,r.requestEpoch,r.requestRef,r.attemptSequence,r.frame,r.roomTick,
    r.foot,r.markers,r.basin,r.before,r.after,
  ] as const;
}
function expectedMarkers(op:OriginalSaltBeaconMechanicalOperation, before:OriginalSaltBeaconPackedWords):readonly Marker[] {
  switch(op) {
    case accept:
    case prepare:return [[24,26,dryPostWord,0]];
    case basin:return [[31,45,dryPostWord,0]];
    case bank:return [[47,21,dryPostWord,0]];
    case send:
    case returning:return [[65,20,dryTowerWord,0],[64,22,before[0],0]];
    case receive:
    case triangle:return [[89,37,dryTowerWord,0],[87,39,before[1],0]];
  }
  return [];
}
let authorScene:ReturnType<typeof buildSaltTideBeaconStoryScene>|undefined;
/** A cold row must not name a historically impossible foot, even though
 * these authored constants cannot attest that the owner really stood there.
 * Native current stamped body/fixture facts are still required for writing. */
function possibleOriginalFoot(x:number,y:number,markers:readonly Marker[]) {
  const m=authorScene??=buildSaltTideBeaconStoryScene();
  const at=(cx:number,cy:number)=>cx>=0&&cy>=0&&cx<m.width&&cy<m.height?m.tiles[cy*m.engineSize+cx]:undefined;
  const center=at(Math.floor(x),Math.floor(y));
  if(!center||center.obj!==0||m.mapVersion!==SALT_BEACON_STORY_MAP) return false;
  const r=RADIUS_PLAYER;
  for(let cy=Math.floor(y-r);cy<=Math.floor(y+r);cy+=1) {
    for(let cx=Math.floor(x-r);cx<=Math.floor(x+r);cx+=1) {
      const nx=Math.min(Math.max(x,cx),cx+1),ny=Math.min(Math.max(y,cy),cy+1);
      if(Math.hypot(x-nx,y-ny)>=r) continue;
      const foot=at(cx,cy);
      if(!foot||foot.elev!==Elevation.GROUND||foot.base!==BaseFluid.GRASS||
          foot.floor!==2||isSolidObj(foot.obj)) return false;
    }
  }
  return markers.every(([mx,my])=>!losBlocked(x,y,mx+.5,my+.5,(cx,cy)=>{
    if(cx===mx&&cy===my) return false;
    const t=at(cx,cy);
    return !t||isSolidObj(t.obj);
  }));
}
function readEntry(value:unknown, prefix:readonly OriginalSaltBeaconMechanicalEntry[]):OriginalSaltBeaconMechanicalEntry|null {
  if(!Array.isArray(value)||value.length!==12) return null;
  const [sequence,op,epoch,ref,attempt,frame,roomTick,foot,markers,gauge,before,after]=value as unknown[];
  const at=prefix.length+1, prev=prefix[prefix.length-1];
  const p0=byRevision[at-1],p1=byRevision[at];
  if(sequence!==at||!p0||!p1||!opt(op)||!originalSaltBeaconNextMechanicalOperations(prefix).includes(op)||
      !originalSaltPhoneRef(epoch)||!originalSaltPhoneRef(ref)||!whole(attempt)||attempt===0||!whole(frame)||!nativeTick(roomTick)||frame!==roomTick||
      (prev!==undefined&&(frame<prev.frame||roomTick<prev.roomTick))||
      prefix.some(e=>e.requestRef===ref||(e.requestEpoch===epoch&&attempt<=e.attemptSequence))) return null;
  const w0=wordsFor(p0),w1=wordsFor(p1);
  if(!exact(before,w0)||!exact(after,w1)||!Array.isArray(foot)||foot.length!==3||
      !finite(foot[0])||!finite(foot[1])||foot[0]<0||foot[0]>=104||foot[1]<0||foot[1]>=72||foot[2]!==0) return null;
  const fx=foot[0],fy=foot[1], sites=expectedMarkers(op,w0);
  if(!Array.isArray(markers)||sites.length===0||markers.length!==sites.length||
      sites.some(([x,y,w,r],i)=>!exact(markers[i],[x,y,w,r])||Math.hypot(fx-x-.5,fy-y-.5)>2.35)||
      !possibleOriginalFoot(fx,fy,sites)||(op===basin?!exact(gauge,originalBasin):gauge!==null)) return null;
  return Object.freeze({
    sequence:at,operation:op,requestEpoch:epoch,requestRef:ref,attemptSequence:attempt,frame,roomTick,
    foot:Object.freeze([fx,fy,0] as const),
    markers:Object.freeze(sites.map(([x,y,w,r])=>Object.freeze([x,y,w,r] as const))),
    basin:op===basin?originalBasin:null,before:w0,after:w1,
  });
}
function decode(scope:OriginalSaltBeaconMechanicalScope, serialized:unknown, revision:unknown):
    OriginalSaltBeaconMechanicalRead|null {
  if(typeof serialized!=='string'||Buffer.byteLength(serialized,'utf8')>maxJournalBytes||
      Buffer.from(serialized,'utf8').toString('utf8')!==serialized||!whole(revision)||revision>8) return null;
  const expected=scopeImage(scope);
  const raw:unknown=JSON.parse(serialized);
  if(!Array.isArray(raw)||raw.length!==expected.length+1||!exact(raw.slice(0,-1),expected)) return null;
  const rows:unknown=raw[expected.length];
  if(!Array.isArray(rows)||rows.length!==revision) return null;
  const entries:OriginalSaltBeaconMechanicalEntry[]=[];
  for(const row of rows) {
    const entry=readEntry(row,entries);
    if(!entry) return null;
    entries.push(entry);
  }
  // Canonical encoding is checked from the strict decoded entries, not from
  // the caller's parsed object. This rejects surplus scope or witness fields.
  if(JSON.stringify([...expected,entries.map(entryImage)])!==serialized) return null;
  const stage=stages[revision],pair=byRevision[revision];
  if(!stage||!pair) return null;
  return Object.freeze({
    edition:scope.edition,installation:scope.installation,ownerId:scope.ownerId,roomId:scope.roomId,
    worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch,bindingDigest:scope.bindingDigest,mapVersion:scope.mapVersion,
    visit:scope.visit,revision,entries:Object.freeze(entries),stage,closed:revision===8,pair,words:wordsFor(pair),
    shore:Object.freeze({
      closedBasin:entries.some(e=>e.operation===basin)?480:null,
      dryHighBank:entries.some(e=>e.operation===bank),
    }),
    anchor:serialized,
  });
}
function exactSchema(raw:SqlConnection) {
  const rows=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
    'WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',[table,table]),r=rows[0];
  return rows.length===1&&r?.type==='table'&&r.name===table&&r.tbl_name===table&&r.sql===ddl;
}
function readOwned(raw:SqlConnection,scope:OriginalSaltBeaconMechanicalScope):OriginalSaltBeaconMechanicalRead|null {
  if(!exactSchema(raw)) return null;
  const rows=raw.all('SELECT slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,'+
      'map_version,visit,revision,journal FROM '+qualified+' LIMIT 2',[]),r=rows[0];
  if(rows.length!==1||!r||r.slot!==1||!exact(
    [r.edition,r.installation,r.owner_id,r.room_id,r.world_save,r.save_epoch,r.binding_digest,r.map_version,r.visit],
    scopeColumns(scope))) return null;
  return decode(scope,r.journal,r.revision);
}

export function readOriginalSaltBeaconMechanics(file:OriginalSaltOwnBeaconFile,phase:'idle'|'active'):
    OriginalSaltBeaconMechanicalRead|null {
  try {
    const f=readOriginalSaltOwnBeaconFile(file), scope=scopeOf(file);
    if(!f||!scope||!f.current(phase)||readOriginalNodeSqliteNativeTransactionActive(f.raw)!==(phase==='active')) return null;
    const r=readOwned(f.raw,scope);
    return r&&f.current(phase)&&readOriginalNodeSqliteNativeTransactionActive(f.raw)===(phase==='active')?r:null;
  }catch{return null;}
}
export function readOriginalSaltBeaconMechanicalInOwnerRoot(
    root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,
    use:OriginalSaltOwnBeaconRootUse):OriginalSaltBeaconMechanicalRead|null {
  try {
    const f=readOriginalSaltOwnBeaconFile(file),scope=scopeOf(file);
    if(!f||!scope) return null;
    const current=()=>{
      const r=readOriginalSaltOwnBeaconWorldRoot(root,use,world,f.raw);
      return r?.file===file&&r.room===room&&r.world===world&&r.raw===f.raw&&r.installation===scope.installation&&
        r.ownerId===scope.ownerId&&r.roomId===scope.roomId&&r.worldSaveId===scope.worldSaveId&&
        r.saveEpoch===scope.saveEpoch&&r.mapVersion===scope.mapVersion&&r.bindingDigest===scope.bindingDigest&&r.visit===scope.visit&&
        readOriginalNodeSqliteNativeTransactionActive(f.raw)===true;
    };
    if(!current()) return null;
    const row=readOwned(f.raw,scope);
    return current()?row:null;
  }catch{return null;}
}

/** Only the selected pristine install transaction that already created the
 * exact empty table may initialize this one row. No migration or repair. */
export function installOriginalSaltBeaconMechanicalJournal(
    root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim):boolean {
  const f=readOriginalSaltOwnBeaconFile(file),scope=scopeOf(file);
  if(!f||!scope) return false;
  const r=readOriginalSaltOwnBeaconWorldRoot(root,'install',world,f.raw);
  if(r?.file!==file||r.room!==room||r.world!==world||r.raw!==f.raw||r.installation!==scope.installation||
      r.ownerId!==scope.ownerId||r.frame!==0||!exactSchema(f.raw)||
      f.raw.get('SELECT slot FROM '+qualified+' LIMIT 1',[])!==undefined) return false;
  const anchor=JSON.stringify([...scopeImage(scope),[]]);
  const n=f.raw.run('INSERT INTO '+qualified+
    ' (slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,map_version,visit,revision,journal)'+
    ' VALUES (1,?,?,?,?,?,?,?,?,?,0,?)',[...scopeColumns(scope),anchor]).changes;
  if(n!==1||readOriginalSaltBeaconMechanicalInOwnerRoot(root,file,room,world,'install')?.anchor!==anchor)
    throw Error('Original Salt solo mechanics initialization was not positively read back');
  return true;
}

/** Pure encoding; no authority, currentness or write is conferred. The clamp
 * is the full prefix parser, then the caller must perform a native same-root
 * CAS with a genuine source observation and prove the result active and idle. */
export function prepareOriginalSaltBeaconMechanicalAppend(
    prior:OriginalSaltBeaconMechanicalRead,fact:NativeObservation):
    OriginalSaltBeaconMechanicalRead|null {
  try {
    const n=prior.revision+1;
    if(n>8||prior.entries.length!==prior.revision) return null;
    const anchor=JSON.stringify([...scopeImage(prior),[...prior.entries.map(entryImage),entryImage({...fact,sequence:n})]]);
    return decode(prior,anchor,n);
  }catch{return null;}
}
