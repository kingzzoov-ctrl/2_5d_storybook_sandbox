/** Existing first-person Salt originals inside the explicitly selected local
 * two-dial file only. These receipts are not the public campaign, the old
 * memory record, a transport credential, or permission to turn either dial. */
import { Buffer } from 'node:buffer';
import { BaseFluid,Elevation,packTile } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { SALT_OWN_LOCAL_EDITION,SALT_OWN_LOCAL_VISIT,originalSaltPhoneRef,type SaltOwnArchiveView,type SaltOwnFiledLog }
  from '../../../shared/types/r2_original_salt_beacon_private_play.ts';
import { hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import { ORIGINAL_SALT_OWN_BEACON_ARCHIVE_DDL,ORIGINAL_SALT_OWN_BEACON_ARCHIVE_TABLE } from '../db/r2_original_salt_beacon_archive_schema.ts';
import {
  readOriginalSaltOwnBeaconFile,readOriginalSaltOwnBeaconWorldRoot,
  type OriginalSaltOwnBeaconFile,type OriginalSaltOwnBeaconRoot,
} from '../db/r2_original_salt_beacon_private_file.ts';
import { readOriginalSaltBeaconMechanics,readOriginalSaltBeaconMechanicsRoot,readOriginalSaltBeaconStoredMechanics }
  from '../net/r2_original_salt_beacon_mechanical_work.ts';
import {
  pinOriginalSaltOwnBeaconActor,type OriginalSaltOwnBeaconHandle,
} from '../net/r2_original_salt_beacon_private_actor.ts';
import type { RoomRuntime } from '../net/room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import {
  buildSaltTideBeaconStoryScene,SALT_BEACON_STORY_EVIDENCE,SALT_BEACON_STORY_MAP,
  SALT_BEACON_STORY_ORIGINALS,SALT_BEACON_STORY_SITES,SALT_BEACON_STORY_TEXT,
} from '../world/chapters/salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_SITES } from '../world/chapters/salt_tide_strait_scene.ts';
import { readOriginalSaltOwnBeaconGeometry } from '../world/r2_salt_own_beacon_geometry.ts';
import { losBlocked } from '../world/vision.ts';

const table='main.'+ORIGINAL_SALT_OWN_BEACON_ARCHIVE_TABLE;
const receiptKind='salt-own-beacon-independent-original-receipt@1';
const sectionKind='salt-own-beacon-independent-original-section@1';
const conclusion='reply-window-denied' as const;
const maxReceipt=65536,maxArchiveSection=225280,maxMechanicalAnchor=16384;

const actionSites=Object.freeze({
  'read-outbound-original':Object.freeze({site:'outbound-original',point:SALT_BEACON_STORY_SITES.outboundArchive,reach:1.7}),
  'read-island-original':Object.freeze({site:'island-original',point:SALT_BEACON_STORY_SITES.islandArchive,reach:1.7}),
  'file-beacon-log':Object.freeze({site:'post',point:SALT_TIDE_SITES.notice.at,reach:2.35}),
} as const);
export type OriginalSaltOwnBeaconArchiveOperation=keyof typeof actionSites;
type Operation=OriginalSaltOwnBeaconArchiveOperation;
type Phase='idle'|'active';
type Cut='capture'|'resume';
type FileView=NonNullable<ReturnType<typeof readOriginalSaltOwnBeaconFile>>;
type Mechanics=NonNullable<ReturnType<typeof readOriginalSaltBeaconMechanics>>;
type Geometry=NonNullable<ReturnType<typeof readOriginalSaltOwnBeaconGeometry>>;
type SiteProof=NonNullable<ReturnType<Geometry['pinSite']>>;
type ActorProof=NonNullable<ReturnType<typeof pinOriginalSaltOwnBeaconActor>>;
type Before=Readonly<{mechanics:Mechanics;rows:readonly ArchiveRow[]}>;
type ArchiveRow=Readonly<{
  sequence:number; operation:Operation; requestEpoch:string; requestRef:string;
  turnSeq:number; frame:number; roomTick:number; payload:string;
}>;
type Marker=readonly [number,number,number,number];
type Foot=readonly [number,number,number];
type RootView=NonNullable<ReturnType<typeof readOriginalSaltOwnBeaconWorldRoot>>;
type Turn=NonNullable<RootView['turn']>;
type NotStartedReason='need-modern-closed'|'need-both-originals'|'site-not-proven'|'already-recorded'|'request-conflict';

const operation=(v:unknown):v is Operation=>typeof v==='string'&&Object.hasOwn(actionSites,v);
const number=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const nativeTick=(x:unknown):x is number=>number(x)&&x<=0xffffffff;
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const utf8=(s:string,max:number)=>s.length>0&&Buffer.byteLength(s,'utf8')<=max&&Buffer.from(s,'utf8').toString('utf8')===s;
function sameJson(a:unknown,b:unknown){return JSON.stringify(a)===JSON.stringify(b);}
function scope(f:FileView){
  return [SALT_OWN_LOCAL_EDITION,SALT_BEACON_STORY_MAP,f.installation,f.ownerId,f.roomId,f.worldSaveId,f.saveEpoch,f.bindingDigest,f.visit] as const;
}
function realRaw(raw:SqlConnection,phase:Phase){
  return hasOriginalNodeSqliteAdapter(raw)&&readOriginalNodeSqliteNativeTransactionActive(raw)===(phase==='active');
}
function exactSchema(raw:SqlConnection){
  const name=ORIGINAL_SALT_OWN_BEACON_ARCHIVE_TABLE;
  const rows=raw.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',[name,name]);
  const listed=raw.all("PRAGMA main.table_list('"+name+"')",[]);
  const r=rows[0],p=listed[0];
  return rows.length===1&&r?.type==='table'&&r.name===name&&r.tbl_name===name&&
    r.sql===ORIGINAL_SALT_OWN_BEACON_ARCHIVE_DDL&&listed.length===1&&p?.schema==='main'&&
    p.name===name&&p.type==='table'&&p.ncol===2&&p.strict===1&&p.wr===0;
}

// These authored data are a backstop when checking a historic row. They
// cannot testify to where a body was or authorize any current interaction.
let authorScene:ReturnType<typeof buildSaltTideBeaconStoryScene>|null=null;
function scene(){return authorScene??=buildSaltTideBeaconStoryScene();}
function expectedMarker(op:Operation):Marker|null{
  const [x,y]=actionSites[op].point,m=scene(),t=m.tiles[y*m.engineSize+x];
  if(m.mapVersion!==SALT_BEACON_STORY_MAP||!t||t.obj!==516||t.elev!==Elevation.GROUND||
     t.base!==BaseFluid.GRASS||t.floor!==2)return null;
  return [x,y,packTile(t)>>>0,0];
}
function footMatches(foot:unknown,op:Operation):foot is Foot{
  if(!Array.isArray(foot)||foot.length!==3||!finite(foot[0])||!finite(foot[1])||foot[2]!==0)return false;
  const [x,y]=foot, p=actionSites[op], [px,py]=p.point,m=scene();
  const inside=(cx:number,cy:number)=>cx>=0&&cy>=0&&cx<m.width&&cy<m.height;
  const ix=Math.floor(x),iy=Math.floor(y);
  if(!inside(ix,iy)||Math.hypot(x-px-.5,y-py-.5)>p.reach)return false;
  const footTile=m.tiles[iy*m.engineSize+ix];
  return !!footTile&&footTile.obj===0&&footTile.elev===Elevation.GROUND&&footTile.base===BaseFluid.GRASS&&footTile.floor===2&&
    !losBlocked(x,y,px+.5,py+.5,(cx,cy)=>(cx!==px||cy!==py)&&(!inside(cx,cy)||
      isSolidObj(m.tiles[cy*m.engineSize+cx]!.obj)));
}
function receiptFact(op:Operation,previous:readonly ArchiveRow[]){
  const originals=SALT_BEACON_STORY_ORIGINALS;
  if(op==='read-outbound-original'){
    const r=originals.outbound;
    return ['original',r.source,r.version,r.day,r.text] as const;
  }
  if(op==='read-island-original'){
    const r=originals.island;
    return ['original',r.source,r.version,r.day,r.text] as const;
  }
  const head=previous.find(r=>r.operation==='read-outbound-original'),
    island=previous.find(r=>r.operation==='read-island-original');
  if(previous.length!==2||!head||!island||head.sequence===island.sequence||head.requestRef===island.requestRef||
     String(originals.outbound.source)===String(originals.island.source)||
     String(originals.outbound.version)===String(originals.island.version)||originals.outbound.day!==originals.island.day)return null;
  return ['filed',SALT_BEACON_STORY_EVIDENCE,conclusion,SALT_BEACON_STORY_TEXT.conclusion.line,
    [head.sequence,head.requestEpoch,head.requestRef,originals.outbound.source,originals.outbound.version,originals.outbound.day],
    [island.sequence,island.requestEpoch,island.requestRef,originals.island.source,originals.island.version,originals.island.day]] as const;
}
function uniqueStage(op:Operation,previous:readonly ArchiveRow[]){
  return !previous.some(r=>r.operation===op)&&
    (op==='file-beacon-log'?previous.length===2&&receiptFact(op,previous)!==null:
      previous.length<2&&!previous.some(r=>r.operation==='file-beacon-log'));
}
function trustedMechanics(m:Mechanics){
  return typeof m.anchor==='string'&&utf8(m.anchor,maxMechanicalAnchor)&&
    m.entries.length<=8&&m.closed===(m.entries.length===8)&&
    m.entries.every((e,i)=>e.sequence===i+1&&originalSaltPhoneRef(e.requestEpoch)&&originalSaltPhoneRef(e.requestRef)&&
      nativeTick(e.frame)&&e.roomTick===e.frame)&&
    new Set(m.entries.map(e=>e.requestRef)).size===m.entries.length;
}
function parseRow(f:FileView,m:Mechanics,sequence:unknown,payload:unknown,prior:readonly ArchiveRow[]):ArchiveRow|null{
  if(!m.closed||sequence!==prior.length+1||!number(sequence)||sequence>3||
     typeof payload!=='string'||!utf8(payload,maxReceipt))return null;
  const j:unknown=JSON.parse(payload);
  if(!Array.isArray(j)||j.length!==13||j[0]!==receiptKind||!sameJson(j[1],scope(f))||j[2]!==m.anchor||
     j[3]!==sequence||JSON.stringify(j)!==payload||!operation(j[4])||!originalSaltPhoneRef(j[5])||
     !originalSaltPhoneRef(j[6])||!number(j[7])||j[7]===0||!nativeTick(j[8])||j[9]!==j[8])return null;
  const op=j[4],requestEpoch=j[5],requestRef=j[6],turnSeq=j[7],frame=j[8],roomTick=j[9],
    marker=expectedMarker(op),facts=receiptFact(op,prior);
  // The selected native File proves World frame===Room tick at capture and
  // resume. Both continue from the actual terminal image across H epochs;
  // only the wire request sequence is ordered within one epoch.
  if(!uniqueStage(op,prior)||m.entries.some(e=>e.requestRef===requestRef||e.frame>frame||
       e.requestEpoch===requestEpoch&&(e.attemptSequence>=turnSeq||e.roomTick>roomTick))||
     prior.some(v=>v.requestRef===requestRef||v.frame>frame||
       v.requestEpoch===requestEpoch&&(v.turnSeq>=turnSeq||v.roomTick>roomTick))||!marker||!footMatches(j[10],op)||!sameJson(j[11],marker)||!facts||!sameJson(j[12],facts))return null;
  return Object.freeze({sequence,operation:op,requestEpoch,requestRef,turnSeq,frame,roomTick,payload});
}
function rowsIn(f:FileView,m:Mechanics,frame:number):readonly ArchiveRow[]|null{
  if(!nativeTick(frame)||!trustedMechanics(m)||!exactSchema(f.raw))return null;
  const selected=f.raw.all('SELECT sequence,payload FROM '+table+' ORDER BY sequence LIMIT 4',[]);
  if(selected.length>3||(!m.closed&&selected.length!==0))return null;
  const rows:ArchiveRow[]=[];
  for(const r of selected){
    const parsed=parseRow(f,m,r.sequence,r.payload,rows);
    if(!parsed||parsed.frame>frame)return null;
    rows.push(parsed);
  }
  return Object.freeze(rows);
}
function sameState(a:Before,b:Before){
  return a.mechanics.anchor===b.mechanics.anchor&&a.rows.length===b.rows.length&&
    a.rows.every((r,i)=>r.payload===b.rows[i]?.payload);
}
function live(f:FileView,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,phase:Phase){
  return readOriginalSaltOwnBeaconFile(file)===f&&f.mapVersion===SALT_BEACON_STORY_MAP&&f.visit===SALT_OWN_LOCAL_VISIT&&
    f.ownsRoom(room,world)&&f.current(phase)&&realRaw(f.raw,phase);
}
function readLive(f:FileView,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,phase:Phase):Before|null{
  if(!live(f,file,room,world,phase))return null;
  const mechanics=readOriginalSaltBeaconMechanics(file,room,world,phase);
  if(!mechanics||!trustedMechanics(mechanics))return null;
  const frame=world.frame,rows=rowsIn(f,mechanics,frame);
  return rows&&world.frame===frame&&live(f,file,room,world,phase)?Object.freeze({mechanics,rows}):null;
}
function cutScope(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,world:WorldSim,use:Cut|'turn'){
  const f=readOriginalSaltOwnBeaconFile(file);
  if(!f||f.mapVersion!==SALT_BEACON_STORY_MAP||f.visit!==SALT_OWN_LOCAL_VISIT||!realRaw(f.raw,'active'))return null;
  const r=readOriginalSaltOwnBeaconWorldRoot(root,use,world,f.raw);
  if(!r||r.file!==file||r.raw!==f.raw||r.world!==world||r.installation!==f.installation||
     r.ownerId!==f.ownerId||r.roomId!==f.roomId||r.worldSaveId!==f.worldSaveId||r.saveEpoch!==f.saveEpoch||
     r.bindingDigest!==f.bindingDigest||r.mapVersion!==f.mapVersion||r.visit!==f.visit||
     !nativeTick(r.frame)||r.tick!==r.frame)return null;
  return Object.freeze({f,r});
}
function sectionIn(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,world:WorldSim,use:Cut,storedOnly=false){
  const s=cutScope(root,file,world,use);
  if(!s||s.r.turn!==null||s.r.actor!==null)return null;
  const {f,r}=s;
  // A stored-only preflight is permitted before the actual unpublished World
  // has been hydrated. It proves neither a current body nor readiness to enter.
  const unhydrated=()=>world.frame===0&&world.grid.chunks.size===0&&r.room.members.size===0&&
    world.playerCount===0&&world.physics.bodies.size===0;
  if(storedOnly&&(use!=='resume'||!unhydrated()))return null;
  const m=storedOnly?readOriginalSaltBeaconStoredMechanics(root,file,r.room,world):
    readOriginalSaltBeaconMechanicsRoot(root,file,r.room,world,use),rows=m&&rowsIn(f,m,r.frame);
  if(!m||!rows||(use==='resume'&&r.sections?.mechanical!==m.anchor))return null;
  const image=JSON.stringify([sectionKind,scope(f),m.anchor,rows.map(a=>JSON.parse(a.payload))]);
  const a=cutScope(root,file,world,use);
  if(!a||a.f!==f||a.r.room!==r.room||a.r.frame!==r.frame||a.r.tick!==r.tick||
     (storedOnly&&!unhydrated())||(use==='resume'&&a.r.sections?.mechanical!==m.anchor)||!utf8(image,maxArchiveSection))return null;
  return {image,sealed:a.r.sections?.archive??null};
}
/** Both cuts read only the real same-file rows. Restore never manufactures
 * marker history, inserts rows or reruns an archive or filing operation. */
export function captureOriginalSaltOwnBeaconArchive(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,world:WorldSim):string|null {
  try{return sectionIn(root,file,world,'capture')?.image??null;}catch{return null;}
}
/** Reject an inconsistent saved archive/mechanics cut before any hydration of
 * the newly selected World. This is not a substitute for the restored read. */
export function preflightOriginalSaltOwnBeaconArchiveResume(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,
    world:WorldSim,expected:string):boolean {
  try{
    const cut=sectionIn(root,file,world,'resume',true);
    return !!cut&&cut.sealed!==null&&expected===cut.sealed&&cut.image===cut.sealed;
  }catch{return false;}
}
export function checkOriginalSaltOwnBeaconArchiveResume(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,
    world:WorldSim,expected:string):boolean {
  try{
    const cut=sectionIn(root,file,world,'resume');
    return !!cut&&cut.sealed!==null&&expected===cut.sealed&&cut.image===cut.sealed;
  }catch{return false;}
}

function pinnedActor(h:OriginalSaltOwnBeaconHandle,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,
    world:WorldSim,f:FileView,phase:Phase):ActorProof|null{
  if(!live(f,file,room,world,phase))return null;
  const l=pinOriginalSaltOwnBeaconActor(h,file,room,world);
  return l&&l.ownerId===f.ownerId&&originalSaltPhoneRef(l.epoch)&&nativeTick(l.frame)&&l.roomTick===l.frame&&l.current(phase)?l:null;
}
function actualSite(h:OriginalSaltOwnBeaconHandle,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,
    a:ActorProof,op:Operation,phase:Phase):SiteProof|null{
  const p=readOriginalSaltOwnBeaconGeometry(file,room,world)?.pinSite(h,actionSites[op].site,phase);
  const marker=expectedMarker(op);
  return p&&marker&&p.site===actionSites[op].site&&p.actorId===a.ownerId&&p.frame===a.frame&&p.roomTick===a.roomTick&&
    p.basin===null&&p.markers.length===1&&sameJson(p.markers[0],marker)&&footMatches(p.foot,op)&&
    a.current(phase)&&p.current()?p:null;
}
function sameActor(a:ActorProof,b:ActorProof){return a.body===b.body&&a.ownerId===b.ownerId&&a.epoch===b.epoch&&
  a.frame===b.frame&&a.roomTick===b.roomTick;}
function viewOf(rows:readonly ArchiveRow[]){
  const archives:SaltOwnArchiveView=Object.freeze({
    outbound:rows.some(r=>r.operation==='read-outbound-original')?SALT_BEACON_STORY_ORIGINALS.outbound:null,
    island:rows.some(r=>r.operation==='read-island-original')?SALT_BEACON_STORY_ORIGINALS.island:null,
  });
  const filed:SaltOwnFiledLog|null=rows.some(r=>r.operation==='file-beacon-log')?
    Object.freeze({conclusion,key:SALT_BEACON_STORY_EVIDENCE,notice:SALT_BEACON_STORY_TEXT.conclusion.line}):null;
  return Object.freeze({archives,filed});
}
function confirmed(row:ArchiveRow,rows:readonly ArchiveRow[]){
  return Object.freeze({operation:row.operation,requestEpoch:row.requestEpoch,requestRef:row.requestRef,...viewOf(rows)});
}
/** Server-only current projection. Offers require the original site and actual
 * current H/frame even if the same account already saw those words elsewhere. */
export function readOriginalSaltOwnBeaconArchive(h:OriginalSaltOwnBeaconHandle,file:OriginalSaltOwnBeaconFile,
    room:RoomRuntime,world:WorldSim){
  try{
    const f=readOriginalSaltOwnBeaconFile(file);
    if(!f)return null;
    const a=pinnedActor(h,file,room,world,f,'idle'),c=a&&readLive(f,file,room,world,'idle');
    if(!a||!c||!a.current('idle'))return null;
    const offered=c.mechanics.closed?(Object.keys(actionSites) as Operation[]).filter(op=>uniqueStage(op,c.rows)&&
      actualSite(h,file,room,world,a,op,'idle')!==null):[];
    return a.current('idle')?Object.freeze({...viewOf(c.rows),offers:Object.freeze(offered)}):null;
  }catch{return null;}
}
/** A separate source-certain anti-collision read. It is not a CHECK result. */
export function originalSaltOwnBeaconArchiveRef(h:OriginalSaltOwnBeaconHandle,file:OriginalSaltOwnBeaconFile,
    room:RoomRuntime,world:WorldSim,ref:unknown):'clear'|'used'|'unknown'{
  try{
    const f=readOriginalSaltOwnBeaconFile(file);
    if(!f||!originalSaltPhoneRef(ref))return 'unknown';
    const a=pinnedActor(h,file,room,world,f,'idle'),c=a&&readLive(f,file,room,world,'idle');
    if(!a||!c||!a.current('idle'))return 'unknown';
    return c.rows.some(r=>r.requestRef===ref)?'used':'clear';
  }catch{return 'unknown';}
}
/** Duplicate/unknown former attempts may be checked by the real current same
 * selected owner. Only a positive native row is returned, never "not run". */
export function readOriginalSaltOwnBeaconArchiveResult(h:OriginalSaltOwnBeaconHandle,file:OriginalSaltOwnBeaconFile,
    room:RoomRuntime,world:WorldSim,op:unknown,requestEpoch:unknown,requestRef:unknown){
  try{
    const f=readOriginalSaltOwnBeaconFile(file);
    if(!f||!operation(op)||!originalSaltPhoneRef(requestRef)||
       (requestEpoch!==null&&!originalSaltPhoneRef(requestEpoch)))return null;
    const a=pinnedActor(h,file,room,world,f,'idle'),c=a&&readLive(f,file,room,world,'idle');
    if(!a||!c||!a.current('idle'))return null;
    const result=c.rows.filter(r=>r.operation===op&&r.requestRef===requestRef&&
      (requestEpoch===null||requestEpoch===r.requestEpoch));
    return result.length===1&&result[0]&&a.current('idle')?confirmed(result[0],c.rows):null;
  }catch{return null;}
}

const commitBrand:unique symbol=Symbol('same-native selected Salt original archive active receipt');
export type OriginalSaltOwnBeaconArchiveCommit=Readonly<{[commitBrand]:true}>;
type Pending=Readonly<{
  root:OriginalSaltOwnBeaconRoot;file:OriginalSaltOwnBeaconFile;room:RoomRuntime;world:WorldSim;f:FileView;
  h:OriginalSaltOwnBeaconHandle;a:ActorProof;site:SiteProof;turn:Turn;row:ArchiveRow;after:Before;
}>;
type ArchiveApplyResult=Readonly<{status:'not-started';reason:NotStartedReason}|
  {status:'ready-after-commit';candidate:OriginalSaltOwnBeaconArchiveCommit}>;
const pending=new WeakMap<OriginalSaltOwnBeaconArchiveCommit,Pending>();
const notStarted=(reason:NotStartedReason):ArchiveApplyResult=>Object.freeze({status:'not-started',reason});
function currentTurn(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim,
    f:FileView,t:Turn,a:ActorProof){
  const current=cutScope(root,file,world,'turn'),r=current?.r, turn=r?.turn;
  return !!r&&!!turn&&current?.f===f&&r.room===room&&r.actor?.body===a.body&&r.frame===a.frame&&r.tick===a.roomTick&&
    turn.handle===t.handle&&turn.requestEpoch===t.requestEpoch&&turn.seq===t.seq&&
    turn.command.op===t.command.op&&turn.command.ref===t.command.ref&&a.current('active');
}
/** Only the genuine registered Host turn may append one new record to this
 * table. Request, actor, file and scope come from the active native root.
 * Caller owns the outer transaction; after a possible INSERT any failure
 * throws so the native Host retains its hold / unknown-commit discipline. */
export function applyOriginalSaltOwnBeaconArchive(root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,
    room:RoomRuntime,world:WorldSim):ArchiveApplyResult|null{
  let mayHaveWritten=false;
  try{
    const s=cutScope(root,file,world,'turn'),r=s?.r,t=r?.turn;
    if(!s||!r||!t||r.room!==room||!operation(t.command.op)||!originalSaltPhoneRef(t.command.ref)||
       !originalSaltPhoneRef(t.requestEpoch)||!number(t.seq)||t.seq===0)return null;
    const {f}=s,op=t.command.op,ref=t.command.ref,h=t.handle;
    const a=pinnedActor(h,file,room,world,f,'active');
    if(!a||a.epoch!==t.requestEpoch||!currentTurn(root,file,room,world,f,t,a))return null;
    const before=readLive(f,file,room,world,'active');
    const now=()=>currentTurn(root,file,room,world,f,t,a);
    if(!before||!now())return null;
    if(before.mechanics.entries.some(e=>e.requestRef===ref)||before.rows.some(e=>e.requestRef===ref))
      return notStarted('request-conflict');
    if(!before.mechanics.closed)return notStarted('need-modern-closed');
    if(before.rows.some(e=>e.operation===op))return notStarted('already-recorded');
    if(!uniqueStage(op,before.rows))return notStarted('need-both-originals');
    const site=actualSite(h,file,room,world,a,op,'active');
    if(!site)return now()?notStarted('site-not-proven'):null;
    const sequence=before.rows.length+1,marker=site.markers[0],fact=receiptFact(op,before.rows);
    if(!marker||!fact||!site.current()||!now())return null;
    const payload=JSON.stringify([receiptKind,scope(f),before.mechanics.anchor,sequence,op,t.requestEpoch,ref,
      t.seq,site.frame,site.roomTick,site.foot,marker,fact]);
    const row=parseRow(f,before.mechanics,sequence,payload,before.rows);
    if(!row||!site.current()||!now())return null;
    mayHaveWritten=true;
    if(f.raw.run('INSERT INTO '+table+' (sequence,payload) VALUES (?,?)',[sequence,payload]).changes!==1)
      throw Error('Selected Salt original archive INSERT outcome is not exact');
    const after=readLive(f,file,room,world,'active');
    if(!after||after.mechanics.anchor!==before.mechanics.anchor||after.rows.length!==sequence||
       !before.rows.every((v,i)=>v.payload===after.rows[i]?.payload)||after.rows[sequence-1]?.payload!==payload||
       !site.current()||!now())throw Error('Selected Salt original archive native active readback was lost');
    const candidate:OriginalSaltOwnBeaconArchiveCommit=Object.freeze({[commitBrand]:true as const});
    pending.set(candidate,Object.freeze({root,file,room,world,f,h,a,site,turn:t,row,after}));
    return Object.freeze({status:'ready-after-commit',candidate});
  }catch(error){
    if(mayHaveWritten)throw error;
    return null;
  }
}
/** The checkpoint writer may recheck the exact positively observed active
 * archive image immediately before committing the same outer native root. */
export function verifyOriginalSaltOwnBeaconArchiveActive(candidate:OriginalSaltOwnBeaconArchiveCommit,
    root:OriginalSaltOwnBeaconRoot,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim):boolean{
  try{
    const p=pending.get(candidate);
    if(!p||p.root!==root||p.file!==file||p.room!==room||p.world!==world||
       !p.site.current()||!currentTurn(root,file,room,world,p.f,p.turn,p.a))return false;
    const c=readLive(p.f,file,room,world,'active');
    return !!c&&sameState(c,p.after)&&p.site.current()&&currentTurn(root,file,room,world,p.f,p.turn,p.a);
  }catch{return false;}
}
/** Only after actual COMMIT and a fresh idle real-body/physical readback may
 * the one active result become visible. Loss stays unknown; no redispatch. */
export function confirmOriginalSaltOwnBeaconArchive(candidate:OriginalSaltOwnBeaconArchiveCommit,
    h:OriginalSaltOwnBeaconHandle,file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim){
  try{
    const p=pending.get(candidate);
    if(!p||p.h!==h||p.file!==file||p.room!==room||p.world!==world)return null;
    pending.delete(candidate);
    const a=pinnedActor(h,file,room,world,p.f,'idle');
    if(!a||!sameActor(a,p.a))return null;
    const site=actualSite(h,file,room,world,a,p.row.operation,'idle');
    if(!site||!sameJson(site.foot,p.site.foot)||!sameJson(site.markers,p.site.markers))return null;
    const c=readLive(p.f,file,room,world,'idle');
    return c&&sameState(c,p.after)&&site.current()&&a.current('idle')?confirmed(p.row,c.rows):null;
  }catch{return null;}
}
