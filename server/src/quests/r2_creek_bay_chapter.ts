/** Formal first chapter, no WorldSim construction, transport, or v1 startup.
 * Canonical room actions keep owning the real work, stock, and water field.
 * This journal consumes their committed records, not preview handoff tokens. */
import { r2ChapterOrders } from '../../../shared/content/r2_campaign_book.ts';
import { Elevation } from '../../../shared/types/tile.ts';
import { DAWN_TOWN_NODES } from '../world/chapters/dawn_town_scene.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { CREEK_POST_STATIONS_VERSION } from '../world/chapters/creek_bay_post_stations.ts';
import { hasOriginalFormalCreekPostSchema } from '../sim/r2_creek_formal_post.ts';
import { hasOriginalCreekFirstWaterSchema } from '../sim/r2_creek_repair_room.ts';
import type { CreekD3C1Stamp } from '../sim/r2_creek_beaver_shore.ts';
import type { CreekNativeMaintenanceFact } from './r2_creek_native_maintenance_visit.ts';
import {
  CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP, creekBayDownstreamInRange, readCreekBayHydraulicGauges,
} from '../world/chapters/creek_bay_hydraulics.ts';
import { R2_REGION_CONTENT_REVISION } from '../world/r2_production_regions.ts';
import { hasOriginalCreekSupplyHandoffSchema, hasOriginalCreekSupplyLotSchema } from '../db/r2_creek_workshop_supply.ts';
import { isOriginalFormalD2NativeRaw,isOriginalFormalD2SelectedRaw,pinClaimedOriginalFormalLowlandsScope,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import { verifiesOriginalCreekD2SelectedPin,verifiesOriginalCreekD2Invocation,
  verifiesOriginalCreekD2Observation } from '../net/r2_lowlands_runtime.ts';
import {
  createR2Ch01State, decideR2Ch01, type R2Ch01Command, type R2Ch01Route, type R2Ch01RequestScope,
} from './r2_ch01_progress.ts';
import {
  createR2FixedState, decideR2FixedQuest, captureR2FixedCompletion, R2_FIXED_CREEK_BAY_ID, type R2FixedAction,
  type R2FixedCompletionDraft, type R2FixedPartySnapshot,
} from './r2_fixed_quest.ts';
import { FluidKind, type FluidField } from '../world/fluid.ts';
import {
  nativeCreekPairRootSubmitter,nativeCreekPairRootWater,verifiesNativeCreekPairRoot,
  type NativeCreekPairChapter,type NativeCreekPairScope,
} from './r2_creek_native_paired_order.ts';

const routeList=['repair','courier','ecology'] as const;
const orders=r2ChapterOrders('creek-bay');
const quote=(...parts:unknown[])=>JSON.stringify(parts);
const validId=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,127}$/.test(x);
const nativeD1FilterId=(x:unknown):x is string=>typeof x==='string'&&/^d1-filter:[a-f0-9]{64}$/.test(x);
function nativeMinimumId(route:R2Ch01Route,x:unknown):x is string {
  if(route==='repair')return nativeD1Id(x);
  if(route==='ecology')return typeof x==='string'&&/^d3:[a-f0-9]{64}$/.test(x);
  if(route!=='courier'||typeof x!=='string'||!/^d2-formal:[1-9][0-9]{0,15}$/.test(x))return false;
  return Number.isSafeInteger(Number(x.slice('d2-formal:'.length)));
}
const minimumTable={
  repair:'r2_creek_d1_minimum_v1',courier:'r2_creek_d2_minimum_v1',ecology:'r2_creek_d3_minimum_v1',
} as const;
const nativeD1Id=(x:unknown):x is string=>typeof x==='string'&&/^d1:[a-f0-9]{64}$/.test(x);
const routeOf=(x:unknown):x is R2Ch01Route=>routeList.some(r=>r===x);
const deny=(reason:string)=>({status:'denied' as const,reason});
const quest={source:'fixed',id:R2_FIXED_CREEK_BAY_ID} as const;
const c1JournalDdl=`CREATE TABLE IF NOT EXISTS r2_creek_chapter_events_v1 (
    seq INTEGER PRIMARY KEY, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, event_key TEXT NOT NULL,
    payload TEXT NOT NULL, UNIQUE(world_save,save_epoch,event_key)
  ) STRICT;`;
type P={x:number;y:number;z:number};
export type CreekD2RecoveryPin=Readonly<{actor:string;visit:number;position:P}>;
export type CreekMinimumWitnessPin=Readonly<{revision:number;current(inside:boolean):boolean}>;
type CreekEarlyChapterMark='downstream'|'intake';
type CreekOriginalD3Survey=Readonly<{kind:'d3-original-survey';token:string;sameFrameRetry?:true}>;
export type CreekEarlyChapterOperation=Readonly<{kind:'observe';mark:CreekEarlyChapterMark}|{kind:'accept';route:R2Ch01Route}>;
type CreekOriginalD2Sluice=Readonly<{kind:'d2-original-sluice';revision:number;requestId:string}>;
type CreekOriginalD3Spill=Readonly<{kind:'d3-original-spill';revision:number;requestId:string;token:string}>;
export type CreekNativeStoryBodyOperation=CreekEarlyChapterOperation|Readonly<{kind:'d1-original-fit'|'d2-original-receive'}>|
  Readonly<{kind:'d1-original-install';revision:number;terrainRevision:number}>|CreekOriginalD3Survey|
  ((CreekOriginalD2Sluice|CreekOriginalD3Spill)&Readonly<{terrainRevision:number}>);
type CreekOriginalD2Receive=Readonly<{kind:'d2-original-receive';seq:number|null}>;
/** Snapshot from the mounted native writer. The root check has no host callbacks. */
export type CreekEarlyChapterPin=Readonly<{
  visit:number; position:Readonly<P>; sample:readonly [number,number]|null;
  current(inside:boolean):boolean;
}>;
/** Current native identity only for an explicit historical first-water journal
 * retry. Each route still has its distinct original proof; no live operation
 * or historical visit attribution is implied by this current-visit pin. */
export type CreekFirstWaterJournalRetryPin=Readonly<{visit:number;current(inside:boolean):boolean}>;
export type CreekD1JournalRetryPin=CreekFirstWaterJournalRetryPin;
export type CreekD2JournalRetryPin=CreekFirstWaterJournalRetryPin;
export type CreekD3JournalRetryPin=CreekFirstWaterJournalRetryPin;
/** Only the genuinely selected fresh D2 native first-WEST owner, visit 1.
 * The active/idle checks are original body/member/writer/arrival checks. */
export type CreekOwnD2SelectedPin=Readonly<{visit:1;token:object;current(inside:boolean):boolean}>;
export type CreekOwnD2ChapterImage=Readonly<{
  actor:string;visit:1;downstreamSeen:boolean;intakeSeen:boolean;accepted:boolean;
  parcel:Readonly<{seq:number;phase:'sealed'|'stamped'|'received'}>|null;
  returned:readonly number[];prepared:boolean;worked:boolean;witnessed:boolean;
  publicRevision:0|1;
  water:Readonly<{requestId:string;token:string;revision:1;terrainRevision:number}>|null;
  /** The original exact same-file rows; only for the server-side attempt driver. */
  journal:readonly string[];image:string;
}>;
/** Private current native seat; only the original formal runtime supplies it. */
export type CreekOriginalCourierReclaimPin=Readonly<{
  visit:number;
  current(inside:boolean):boolean;
  moveReceivedToReturnOnly(lastPurePreimage:()=>boolean):boolean;
}>;
export type CreekNativeSwitchAccess='mounted-post'|'no-post';
type Stage='prepare'|'work';
type WorkMode='original'|'equivalent';
type ProofBase={scope:R2Ch01RequestScope;actorId:string;eventId:string;applied:true};
type EvidenceKind='board-fit'|'board-seated-and-flow'|'seal-picked-up'|'seal-checked-and-received'|'branch-survey'|'safe-branch-flow';
export type CreekActionEvidence=ProofBase & {
  route:R2Ch01Route; stage:Stage; kind:EvidenceKind; mode:WorkMode;
};
export type CreekPublicCommission=ProofBase & {
  route:R2Ch01Route; action:'minimum-supply-applied'; priorRevision:number; revision:number;
  // Immutable counters of stability/protection checks from the engine commit.
  homesSupplied:true;nurserySupplied:true;nestProtected:true;
};
export const FORMAL_CREEK_REGISTRATION=Object.freeze({
  chapter:'creek-bay', mapVersion:MAP, fixedIds:Object.freeze(orders.map(o=>o.fixedId)),
  approach:Object.freeze({townFoot:[DAWN_TOWN_NODES.gate[0]-2,DAWN_TOWN_NODES.gate[1]] as const,
    creekFoot:[0,34] as const, firstRoad:'R00' as const, receivingStand:[6,34] as const}),
});
const actionKinds:Record<R2Ch01Route,Record<Stage,EvidenceKind>>={
  repair:{prepare:'board-fit',work:'board-seated-and-flow'},
  courier:{prepare:'seal-picked-up',work:'seal-checked-and-received'},
  ecology:{prepare:'branch-survey',work:'safe-branch-flow'},
};
type Crossing={id:string;from:'dawn-town';to:'creek-bay';townFoot:readonly [number,number];creekFoot:readonly [number,number];actual:true};
export interface FormalCreekHost<S> {
  /** Dedicated save only. Recovery replays the trusted journal before serving any seats. */
  readonly routeIndex?:'fresh'|'recover';
  actorOf(session:S):string|null;
  bodyOf(actor:string):{region:string;mapVersion:string;position:P;visit?:number}|null;
  ownDawnBookmark(actor:string):boolean;
  ownCrossing(actor:string):Crossing|null;
  /** Authoritative character and collision floor, not scene art or an approximate arrow. */
  safeCellAt(x:number,y:number):{elev:number;walkable:boolean}|null;
  fluid():FluidField|null;
  /** Persisted committed records from the actual room action/outbox. */
  ownCommittedWork(actor:string,route:R2Ch01Route,stage:Stage):CreekActionEvidence|null;
  latestMinimumCommission():CreekPublicCommission|null;
  /** Only the mounted native writer may supply a local immutable-frame probe. */
  pinOwnD2Recovery?(session:S,pin:CreekD2RecoveryPin,revision:number):((inside:boolean)=>boolean)|null;
  /** Explicit native Lowlands own body and actual downstream frame, never client input. */
  pinOwnMinimumWitness?(session:S,actor:string):CreekMinimumWitnessPin|null;
  /** Existing stand-alone private report only. No mounted route/work authority. */
  pinOwnStandaloneJournalRead?(session:S,actor:string):(()=>boolean)|null;
  /** Only the original native two-room writer may pin this existing journal retry. */
  pinOwnD1JournalRetry?(session:S,actor:string):CreekD1JournalRetryPin|null;
  /** Separate original D2 historical work retry, only with the mounted original post. */
  pinOwnD2JournalRetry?(session:S,actor:string):CreekD2JournalRetryPin|null;
  /** Original D3 first-flow history: the exact original used rack, separately from signed late work. */
  pinOwnD3JournalRetry?(session:S,actor:string,token:string,revision:number,terrainRevision:number):CreekD3JournalRetryPin|null;
  /** Captures only the existing own Creek lookout/intake/desk, never client coordinates. */
  pinOwnEarlyChapterAction?(session:S,actor:string,operation:CreekNativeStoryBodyOperation):CreekEarlyChapterPin|null;
  /** Selected native D2 only, not the old generic standalone retry or a route grant. */
  pinOwnD2Selected?(session:S,actor:string):CreekOwnD2SelectedPin|null;
  /** The actual original #801 native D3 source plus its pure raw readback. */
  ownD3C1Stamp?(session:S):CreekD3C1Stamp|null;
  pinOwnD3Recovery?(session:S,pin:CreekD2RecoveryPin,fact:CreekNativeMaintenanceFact):((inside:boolean)=>boolean)|null;
  /** Check live target availability and the old route's actual custody. A
   * missing adapter is not permission to discard a held consignment. */
  routeChangeIsClear?(actor:string,from:R2Ch01Route,to:R2Ch01Route):boolean;
  /** The mounted original desk checks its old approval only while the store is idle. */
  ownNativeSwitchAccess?(session:S,actor:string,from:R2Ch01Route,to:R2Ch01Route):CreekNativeSwitchAccess|null;
  /** Trusted same-connection custody transfer after explicit revocation.
   * Called only inside the chapter transaction, never from event replay. */
  reclaimReceivedMail?(session:S,actor:string,seq:number):boolean;
  pinOwnOriginalCourierReclaim?(session:S,actor:string,seq:number):CreekOriginalCourierReclaimPin|null;
  /** Team authority supplies an immutable completion-time snapshot, not current roster. */
  partyFor(actor:string):R2FixedPartySnapshot|null;
  partyCompletion(eventId:string):R2FixedCompletionDraft|null;
  /** Separate explicit author assembly only. The ordinary sealed host omits this. */
  readonly nativePair?:Readonly<{
    roomId:string;
    workRoute(session:S,role:'repair'|'ecology',workId:string):'solo'|'deferred-for-pair'|'unknown';
  }>;
}
type D1FilterRecovery=Readonly<{refunded:string;commission:string}>;
type MinimumSource=Pick<CreekPublicCommission,'actorId'|'eventId'|'route'|'revision'>;
type Event=
  |{kind:'reclaim-courier';actor:string;proof:string;seq:number}
  |{kind:'observation';actor:string;proof:string;mark:'downstream'|'intake';sample:readonly[number,number]}
  |{kind:'public';actor:string;proof:string;route:R2Ch01Route;prior:number}
  |{kind:'fixed';actor:string;proof:string;action:R2FixedAction;party?:R2FixedPartySnapshot;completion?:R2FixedCompletionDraft;
    replacesRefundedD1?:string;rebindsRefundedD1ToFilter?:D1FilterRecovery};
const near=(p:P, t:readonly[number,number],reach:number)=>Math.hypot(p.x-t[0]-.5,p.y-t[1]-.5)<=reach;
const atPair=(a:readonly[number,number],b:readonly[number,number])=>a[0]===b[0]&&a[1]===b[1];
const publicNode=(id:string)=>CREEK_BAY_GRAYBOX.nodes.find(n=>n.id===id&&n.domain==='public')!.at;

export function installFormalCreekChapter<S>(options:{
  worldNamespace:'storybook-r2';worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP;
},db:SqlConnection,host:FormalCreekHost<S>) {
  if(options.worldNamespace!=='storybook-r2'||options.mapVersion!==MAP||
    !validId(options.worldSaveId)||!validId(options.saveEpoch))throw new Error('Formal Creek chapter requires its exact R2 map and save');
  const scope={worldSaveId:options.worldSaveId,saveEpoch:options.saveEpoch,mapVersion:options.mapVersion};
  const key=[scope.worldSaveId,scope.saveEpoch];
  const pair=host.nativePair;
  if(isOriginalFormalD2SelectedRaw(db)&&(pair!==undefined||host.routeIndex!=='fresh'||!host.pinOwnD2Selected))
    throw Error('New original D2 private chapter requires the exact fresh single-owner host');
  if(pair!==undefined&&!/^r2:creek:[A-Za-z0-9._-]{1,88}$/.test(pair.roomId))
    throw Error('Native Creek pairs require their exact original room');
  const pairScope:NativeCreekPairScope|undefined=pair===undefined?undefined:Object.freeze({...scope,
    worldNamespace:options.worldNamespace,contentRevision:R2_REGION_CONTENT_REVISION,roomId:pair.roomId});
  // Same v1/D2 isolated table/schema untouched; formal outbox/events are separate.
  db.exec(c1JournalDdl);
  const same=(s:R2Ch01RequestScope)=>s.worldSaveId===scope.worldSaveId&&s.saveEpoch===scope.saveEpoch&&s.mapVersion===MAP;
  function fresh(){return {
    chapter:createR2Ch01State(scope), fixed:createR2FixedState(scope), observations:new Map<string,number>(),
    reclaimedCouriers:new Set<string>(),
    reboundD1Work:new Map<string,{refunded:string;installed:string}>(),
    minimumSource:null as MinimumSource|null,
    reboundD1FilterWork:new Map<string,D1FilterRecovery&{installed:string}>(),
  };}
  type Replay=ReturnType<typeof fresh>;
  function replaceableD1Preparation(s:Replay,a:string,refunded:string) {
    const m=s.fixed.players.get(a),p=s.chapter.players.get(a);
    // partyRev never goes back to zero when a person leaves or changes routes.
    // Absence of a CURRENT party alone is not negative evidence of team work.
    return validId(a)&&nativeD1Id(refunded)&&m?.route==='repair'&&m.preparedWith==='prepare:'+refunded&&
      m.party===null&&m.partyRev===0&&!m.work&&!m.witnessedWith&&p?.preparedRoutes.length===1&&
      p.preparedRoutes[0]==='repair'&&!p.contributedRoutes.length&&!p.witnessedMinimum&&!p.firstRewardIntentKey?m:null;
  }
  function canReclaim(s:Replay,a:string,seq:number) {
    const fixed=s.fixed.players.get(a),personal=s.chapter.players.get(a);
    if(!fixed||fixed.route!=='courier'||s.reclaimedCouriers.has(a)||fixed.party||fixed.work||fixed.witnessedWith||
      s.chapter.public.minimumSupply||personal?.contributedRoutes.length||personal?.witnessedMinimum||
      personal?.firstRewardIntentKey)return false;
    // The original receive can have committed just before its journal write
    // failed. Either both projections lack preparation, or both name this parcel.
    if(!fixed.preparedWith)return !personal?.preparedRoutes.length;
    return fixed.preparedWith==='prepare:d2-formal:'+seq&&
      personal?.preparedRoutes.length===1&&personal.preparedRoutes[0]==='courier';
  }
  function project(s:Replay,e:Event) {
    if(e.kind==='reclaim-courier'){
      if(!Number.isSafeInteger(e.seq)||e.seq<=0||e.proof!=='d2-formal:'+e.seq||
        !canReclaim(s,e.actor,e.seq))return false;
      // Revoke only this preparation. Keep all original requests, observations,
      // party revisions and the accepted route, including across a restart.
      const fixed=s.fixed.players.get(e.actor)!;
      s.fixed={...s.fixed,players:new Map(s.fixed.players).set(e.actor,{...fixed,preparedWith:null})};
      const p=s.chapter.players.get(e.actor);
      if(p)s.chapter={...s.chapter,players:new Map(s.chapter.players).set(e.actor,{...p,preparedRoutes:[]})};
      s.reclaimedCouriers.add(e.actor);
      return true;
    }
    if(e.kind==='observation') {
      if(!e.sample.every(n=>Number.isSafeInteger(n)&&n>=0)||(e.mark==='intake'&&e.sample[0]===0))return false;
      const old=s.observations.get(e.actor)??0, bit=e.mark==='downstream'?1:2;
      if(old&bit)return false;
      s.observations.set(e.actor,old|bit);return true;
    }
    const change=(actorId:string,requestId:string,command:R2Ch01Command)=>
      decideR2Ch01(s.chapter,{scope,requestId,command},{save:scope,actorId,authorized:true,compatibleMapVersions:[MAP],verified:command});
    if(e.kind==='public') {
      const r=change(e.actor,e.proof,{kind:'minimum-supply',route:e.route,expectedPublicRev:e.prior});
      if(r.status!=='committed'||!r.state.public.minimumSupply)return false;
      s.chapter=r.state;
      s.minimumSource={actorId:e.actor,eventId:e.proof,route:e.route,revision:r.state.public.publicRev};
      return true;
    }
    let fixedState=s.fixed;
    let rebound:{refunded:string;installed:string}|undefined;
    let reboundFilter:(D1FilterRecovery&{installed:string})|undefined;
    if(e.replacesRefundedD1!==undefined){
      const refunded=e.replacesRefundedD1,installed=e.proof.startsWith('work:')?e.proof.slice(5):'';
      const m=replaceableD1Preparation(s,e.actor,refunded);
      if(!m||!nativeD1Id(installed)||installed===refunded||e.party!==undefined||e.completion!==undefined||
         e.action.kind!=='work'||e.action.route!=='repair'||e.action.mode!=='original')return false;
      // Keep A's old event. This same work event binds B's original prepare
      // to the existing personal route, without running prepare/work twice.
      fixedState={...fixedState,players:new Map(fixedState.players).set(e.actor,{...m,preparedWith:'prepare:'+installed})};
      rebound={refunded,installed};
    }
    if(e.rebindsRefundedD1ToFilter!==undefined){
      const fix=e.rebindsRefundedD1ToFilter,source=s.minimumSource;
      const installed=e.proof.startsWith('work:')?e.proof.slice(5):'';
      if(!fix||!source||!validId(source.actorId)||source.actorId===e.actor||source.eventId!==fix.commission||
         !nativeMinimumId(source.route,fix.commission)||fix.refunded===fix.commission||!nativeD1FilterId(installed)||
         e.replacesRefundedD1!==undefined||e.party!==undefined||e.completion!==undefined||
         e.action.kind!=='work'||e.action.route!=='repair'||e.action.mode!=='equivalent')return false;
      const m=replaceableD1Preparation(s,e.actor,fix.refunded);if(!m)return false;
      // Rebind only the personal projection. Keep A's historical prepare and B's actual work key.
      fixedState={...fixedState,players:new Map(fixedState.players).set(e.actor,{...m,preparedWith:'prepare:'+installed})};
      reboundFilter={refunded:fix.refunded,commission:fix.commission,installed};
    }
    const r=decideR2FixedQuest(fixedState,{scope,quest,requestId:e.proof,action:e.action},{
      actorId:e.actor,authorized:true,compatibleMaps:[MAP],chapter:s.chapter,party:e.party,
      proof:{id:e.proof,scope,actorId:e.actor,requestId:e.proof,fixedQuestId:quest.id,action:e.action,
        completion:e.completion?captureR2FixedCompletion(e.completion):undefined},
    });
    if(r.status!=='recorded')return false;
    const cmd=e.action;
    // A delayed pickup after returning at P must not create a new parcel.
    // Only a genuine subsequent route change ends the cancelled assignment.
    if(cmd.kind==='switch-unstarted')s.reclaimedCouriers.delete(e.actor);
    // Personal ledger mirrors the fixed ledger, never the public transition.
    if(cmd.kind==='prepare'||cmd.kind==='work'||cmd.kind==='witness'||cmd.kind==='team-work') {
      let next=s.chapter;
      for(const actor of r.actors) {
        const me=r.state.players.get(actor)!;
        const command:R2Ch01Command=cmd.kind==='prepare'?{kind:'prepare',route:me.route}:
          cmd.kind==='witness'?{kind:'witness'}:{kind:'contribute',route:me.route};
        const v=decideR2Ch01(next,{scope,requestId:e.proof,command},
          {save:scope,actorId:actor,authorized:true,compatibleMapVersions:[MAP],verified:command});
        if(v.status!=='committed'||v.intents.length!==0||v.state.public!==next.public)return false;
        next=v.state;
      }
      s.chapter=next;
    }
    s.fixed=r.state;
    if(rebound)s.reboundD1Work.set(e.actor,rebound);
    if(reboundFilter)s.reboundD1FilterWork.set(e.actor,reboundFilter);
    return true;
  }
  // A journal written by an older assembly has no current route guarantee.
  // Invalidate on *any* external edit, including edits of the derived table.
  // Only the same transaction that verified a transition may seal it again.
  const tracking=host.routeIndex!==undefined;
  const cursor='r2_creek_route_cursor_v1', heads='r2_creek_route_head_v1';
  const journal='r2_creek_chapter_events_v1';
  const where='world_save=? AND save_epoch=?';
  const revision=[R2_REGION_CONTENT_REVISION,MAP];
  const c1IndexDdl=`CREATE TABLE IF NOT EXISTS ${cursor}(
      world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content TEXT NOT NULL, map TEXT NOT NULL,
      valid INTEGER NOT NULL CHECK(valid IN (0,1)), PRIMARY KEY(world_save,save_epoch)) STRICT;
      CREATE TABLE IF NOT EXISTS ${heads}(
      world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, actor TEXT NOT NULL,
      event_key TEXT NOT NULL, route TEXT NOT NULL CHECK(route IN ('repair','courier','ecology')),
      reclaimed INTEGER NOT NULL CHECK(reclaimed IN (0,1)), PRIMARY KEY(world_save,save_epoch,actor)) STRICT;`;
  const c1TriggerActions=['INSERT','UPDATE','DELETE'] as const;
  function c1TriggerDdl(table:string,action:(typeof c1TriggerActions)[number]) {
    const invalidate=(ref:string)=>`UPDATE ${cursor} SET valid=0
          WHERE world_save=${ref}.world_save AND save_epoch=${ref}.save_epoch;`;
    return `CREATE TRIGGER IF NOT EXISTS ${table}_invalidate_route_${action}
          AFTER ${action} ON ${table} BEGIN
          ${action==='INSERT'?'':invalidate('OLD')}
          ${action==='DELETE'?'':invalidate('NEW')}
          END;`;
  }
  function createIndex() {
    db.exec(c1IndexDdl);
    for(const table of [journal,heads])for(const action of c1TriggerActions)db.exec(c1TriggerDdl(table,action));
  }
  function exactC1RecoverySchema() {
    const tables=[journal,heads,cursor], auto=(name:string)=>'sqlite_autoindex_'+name+'_1';
    const triggers=[journal,heads].flatMap(table=>c1TriggerActions.map(action=>({
      name:`${table}_invalidate_route_${action}`,table,sql:c1TriggerDdl(table,action),
    })));
    const names=[...tables,...tables.map(auto),...triggers.map(r=>r.name)], params=names.map(()=>'?').join(',');
    const selection=`name COLLATE NOCASE IN (${params}) OR tbl_name COLLATE NOCASE IN (${params})`;
    if(db.all('SELECT name FROM sqlite_temp_schema WHERE '+selection,[...names,...names]).length!==0)return false;
    const objects=db.all('SELECT name,type,tbl_name,sql FROM main.sqlite_schema WHERE '+selection,[...names,...names]);
    if(objects.length!==names.length)return false;
    const normalize=(s:string)=>s.replace(/\s+/g,' ').trim().replace(/;$/,'')
      .replace(/^CREATE (TABLE|TRIGGER) IF NOT EXISTS /,'CREATE $1 ');
    const ddl=[c1JournalDdl,...c1IndexDdl.split(';')].map(normalize);
    for(const name of tables) {
      const rows=db.all(`PRAGMA main.table_list('${name}')`,[]), table=rows[0];
      const row=objects.find(r=>r.name===name&&r.type==='table'&&r.tbl_name===name);
      const pk=objects.find(r=>r.name===auto(name)&&r.type==='index'&&r.tbl_name===name);
      const expected=ddl.find(d=>d.startsWith(`CREATE TABLE ${name}(`)||d.startsWith(`CREATE TABLE ${name} (`));
      if(rows.length!==1||table?.schema!=='main'||table.name!==name||table.type!=='table'||table.strict!==1||
         typeof row?.sql!=='string'||expected===undefined||normalize(row.sql)!==expected||pk?.sql!==null)return false;
    }
    return triggers.every(t=>{
      const row=objects.find(r=>r.name===t.name&&r.type==='trigger'&&r.tbl_name===t.table);
      return typeof row?.sql==='string'&&normalize(row.sql)===normalize(t.sql);
    });
  }
  function trusted(){
    return tracking&&db.get(`SELECT valid FROM ${cursor} WHERE ${where} AND content=? AND map=?`,
      [...key,...revision])?.valid===1;
  }
  function seal(){
    if(db.isTransactionActive?.()!==true||db.run(`UPDATE ${cursor} SET valid=1 WHERE ${where}
        AND content=? AND map=? AND valid=0`,[...key,...revision]).changes!==1||!trusted())
      throw Error('Creek route index commit failed');
  }
  function writeRoute(s:Replay,a:string,k:string) {
    const player=s.fixed.players.get(a);
    if(!player||!routeOf(player.route)||!validId(a))throw Error('Missing current Creek route');
    const reclaimed=s.reclaimedCouriers.has(a)?1:0;
    if(db.run(`INSERT INTO ${heads}(world_save,save_epoch,actor,event_key,route,reclaimed) VALUES(?,?,?,?,?,?)
        ON CONFLICT(world_save,save_epoch,actor) DO UPDATE SET
        event_key=excluded.event_key,route=excluded.route,reclaimed=excluded.reclaimed`,
        [...key,a,k,player.route,reclaimed]).changes!==1)throw Error('Missing Creek route update');
    const row=db.get(`SELECT event_key,route,reclaimed FROM ${heads} WHERE ${where} AND actor=?`,[...key,a]);
    if(row?.event_key!==k||row.route!==player.route||row.reclaimed!==reclaimed)
      throw Error('Creek route readback mismatch');
  }
  function changesRoute(e:Event){
    return e.kind==='reclaim-courier'||(e.kind==='fixed'&&
      (e.action.kind==='accept'||e.action.kind==='switch-unstarted'));
  }
  // Controlled startup only. A normal read or an ordinary append cannot
  // repair an older journal. Never infer a revision from the player's name.
  if(tracking){
    if(db.isTransactionActive?.()!==false)throw Error('Creek route index requires idle storage');
    db.transaction(()=>{
      // Idempotent DDL may recreate a missing invalidation trigger; the
      // previous valid cursor cannot establish that trigger's prior history.
      let priorTriggersExact=false;
      try {
        const expected=[journal,heads].flatMap(table=>c1TriggerActions.map(action=>({
          name:`${table}_invalidate_route_${action}`,table,sql:c1TriggerDdl(table,action),
        })));
        const names=expected.map(t=>t.name);
        const rows=db.all("SELECT name,tbl_name,sql FROM main.sqlite_schema WHERE type='trigger' AND name COLLATE NOCASE IN ("+
          names.map(()=>'?').join(',')+")",names);
        const normalize=(s:string)=>s.replace(/\s+/g,' ').trim().replace(/;$/,'')
          .replace(/^CREATE TRIGGER IF NOT EXISTS /,'CREATE TRIGGER ');
        priorTriggersExact=rows.length===expected.length&&expected.every(t=>{
          const row=rows.find(r=>r.name===t.name&&r.tbl_name===t.table);
          return typeof row?.sql==='string'&&normalize(row.sql)===normalize(t.sql);
        });
      }catch{ /* Unknown is not evidence of a previously trusted seal. */ }
      createIndex();
      if(trusted()){
        if(!priorTriggersExact)throw Error('Unconfirmed previous Creek route invalidation triggers');
        return;
      }
      const prior=db.get(`SELECT content,map FROM ${cursor} WHERE ${where}`,key);
      if(prior&&(prior.content!==revision[0]||prior.map!==MAP))throw Error('Creek route version mismatch');
      if(host.routeIndex!=='recover'&&(prior||db.get(`SELECT 1 FROM ${journal} WHERE ${where} LIMIT 1`,key)))
        return;
      if(!prior&&db.run(`INSERT INTO ${cursor} VALUES(?,?,?,?,0)`,[...key,...revision]).changes!==1)
        throw Error('Creek route cursor unavailable');
      db.run(`DELETE FROM ${heads} WHERE ${where}`,key);
      const selected=new Map<string,string>();
      const state=replay(selected);
      if(state.fixed.players.size!==selected.size)throw Error('Incomplete Creek route history');
      for(const [a,k] of selected)writeRoute(state,a,k);
      seal();
    });
    if(db.isTransactionActive?.()!==false)throw Error('Unconfirmed Creek route installation');
  }
  /** Only the transfer's own transactional recheck accepts a savepoint.
   * The body comes from the active visit bridge, never a previous socket. */
  function currentRoute(session:S,inside=false):R2Ch01Route|null {
    try {
      if(!tracking||db.isTransactionActive?.()!==inside)return null;
      const a=actor(session);
      if(!a)return null;
      const body=host.bodyOf(a),visit=body?.visit;
      if(!body||body.region!=='creek-bay'||body.mapVersion!==MAP||
          typeof visit!=='number'||!Number.isSafeInteger(visit)||visit<1)return null;
      const row=db.get(`SELECT r.route,r.event_key,r.reclaimed,e.payload FROM ${heads} r
        JOIN ${cursor} c USING(world_save,save_epoch)
        JOIN ${journal} e USING(world_save,save_epoch,event_key)
        WHERE r.world_save=? AND r.save_epoch=? AND r.actor=? AND c.valid=1 AND c.content=? AND c.map=?`,
        [...key,a,...revision]);
      if(!row||row.reclaimed!==0||!routeOf(row.route)||typeof row.payload!=='string'||row.payload.length>1024)return null;
      const e=JSON.parse(row.payload) as Event;
      if(e.kind!=='fixed'||e.actor!==a||typeof e.proof!=='string'||quote(e.kind,a,e.proof)!==row.event_key||
          (e.action.kind!=='accept'&&e.action.kind!=='switch-unstarted')||e.action.route!==row.route)return null;
      // Bound only the request suffix. The durable proof includes a server prefix.
      const prefix='choose-new-route:';
      if(e.action.kind==='accept'?e.proof!=='accept:'+row.route:
          !e.proof.startsWith(prefix)||!validId(e.proof.slice(prefix.length)))return null;
      const final=host.bodyOf(a);
      return final?.region==='creek-bay'&&final.mapVersion===MAP&&final.visit===visit&&
        actor(session)===a&&db.isTransactionActive?.()===inside?row.route:null;
    } catch {return null;}
  }
  function replay(selected?:Map<string,string>) {
    const s=fresh();
    for(const row of db.all('SELECT event_key,payload FROM r2_creek_chapter_events_v1 WHERE world_save=? AND save_epoch=? ORDER BY seq',key)){
      if(typeof row.payload!=='string')throw Error('Corrupt Creek chapter journal');
      const e=JSON.parse(row.payload) as Event;
      if((e.kind==='fixed'&&(e.replacesRefundedD1!==undefined||e.rebindsRefundedD1ToFilter!==undefined)&&
          row.event_key!==quote('fixed',e.actor,e.proof))||!project(s,e))throw Error('Corrupt Creek chapter journal');
      // Do not treat a legacy public row with the wrong key as the filter's original source.
      if(e.kind==='public'&&row.event_key!==quote('public',e.actor,e.proof))s.minimumSource=null;
      if(selected){
        const k=quote(e.kind,e.actor,e.proof);
        if(row.event_key!==k)throw Error('Corrupt Creek route proof');
        if(changesRoute(e))selected.set(e.actor,k);
      }
    }
    return s;
  }
  function append(s:Replay,e:Event){
    const k=quote(e.kind,e.actor,e.proof);
    const data=JSON.stringify(e);
    const old=db.get('SELECT payload FROM r2_creek_chapter_events_v1 WHERE world_save=? AND save_epoch=? AND event_key=?',[...key,k]);
    if(old)return old.payload===data;
    if(!project(s,e))return false;
    const maintain=trusted();
    const write=db.run('INSERT INTO r2_creek_chapter_events_v1(world_save,save_epoch,event_key,payload) VALUES(?,?,?,?)',[...key,k,data]);
    if(write.changes!==1)throw Error('Missing Creek chapter event');
    if(maintain){
      if(db.isTransactionActive?.()!==true||trusted())throw Error('Missing Creek route invalidation');
      if(changesRoute(e))writeRoute(s,e.actor,k);
      seal();
    }
    return true;
  }
  const actor=(session:S)=>{const a=host.actorOf(session);return validId(a)?a:null;};
  function roomPos(a:string) {
    const b=host.bodyOf(a);
    if(!b||b.region!=='creek-bay'||b.mapVersion!==MAP)return null;
    const p=b.position;
    if(p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y))return null;
    const t=host.safeCellAt(Math.floor(p.x),Math.floor(p.y));
    const field=host.fluid();
    return t?.walkable&&t.elev===Elevation.GROUND&&field&&field.amountAt(Math.floor(p.x),Math.floor(p.y))===0?p:null;
  }
  function gauges() {
    const field=host.fluid();return field?readCreekBayHydraulicGauges(field):null;
  }
  function witnessedWater(requireWorkingRange=false) {
    const f=host.fluid();if(!f)return false;
    const g=readCreekBayHydraulicGauges(f),w=CREEK_BAY_GRAYBOX.water;
    // Only a new personal witness uses the current T3 range. Public evidence
    // keeps its original commission, positive amount and water-kind checks.
    if(requireWorkingRange&&!creekBayDownstreamInRange(g))return false;
    return g.homes>0&&g.nursery>0&&g.split>0&&f.kindAt(...w.split.at)===FluidKind.WATER&&
      w.recipients.slice(0,2).every(r=>f.kindAt(...r.at)===FluidKind.WATER);
  }
  function entered(a:string) {
    const p=host.ownCrossing(a),i=FORMAL_CREEK_REGISTRATION.approach;
    return host.ownDawnBookmark(a)&&!!p&&p.actual===true&&p.from==='dawn-town'&&p.to==='creek-bay'&&validId(p.id)&&
      atPair(p.townFoot,i.townFoot)&&atPair(p.creekFoot,i.creekFoot);
  }
  function currentMinimumEvent(prior:number):Extract<Event,{kind:'public'}>|null {
    const p=host.latestMinimumCommission();
    if(!p||!same(p.scope)||!validId(p.eventId)||!validId(p.actorId)||!routeOf(p.route)||p.applied!==true||
       p.action!=='minimum-supply-applied'||p.priorRevision!==prior||p.revision!==prior+1||
       p.homesSupplied!==true||p.nurserySupplied!==true||p.nestProtected!==true||!witnessedWater())return null;
    return {kind:'public',actor:p.actorId,proof:p.eventId,route:p.route,prior:p.priorRevision};
  }
  function recordPost(s:Replay) {
    if(s.chapter.public.minimumSupply)return true;
    const e=currentMinimumEvent(s.chapter.public.publicRev);
    return e!==null&&append(s,e);
  }
  function fixed(s:Replay,a:string,proof:string,action:R2FixedAction,party?:R2FixedPartySnapshot,completion?:R2FixedCompletionDraft){
    return append(s,{kind:'fixed',actor:a,proof,action,party,completion});
  }
  function readOwnRoomEvidence(a:string,route:R2Ch01Route,stage:Stage):CreekActionEvidence|null {
    const e=host.ownCommittedWork(a,route,stage);
    return e&&e.scope&&same(e.scope)&&e.actorId===a&&validId(e.eventId)&&e.applied===true&&e.route===route&&
      e.stage===stage&&e.kind===actionKinds[route][stage]&&(e.mode==='original'||e.mode==='equivalent')?e:null;
  }
  // Read the existing first-water outbox header, not an inferred public
  // water state. The evidence port can also return null for unreadable proof.
  function readOriginalD1Commit(a:string,inside=true):{committed:false}|{committed:true;orderId:string}|null {
    try{
      if(db.isTransactionActive?.()!==inside)return null;
      const row=db.get(`SELECT w.actor,w.token,w.content,w.map,o.state AS order_state FROM r2_creek_d1_minimum_v1 w
        LEFT JOIN r2_creek_d1_orders_v1 o ON o.save=w.save AND o.epoch=w.epoch AND o.actor=w.actor AND o.token=w.token
        WHERE w.save=? AND w.epoch=?`,key);
      if(row===undefined)return {committed:false};
      if(row?.content!==R2_REGION_CONTENT_REVISION||row.map!==MAP||row.order_state!=='installed'||
         !validId(row.actor)||!nativeD1Id(row.token))return null;
      return row.actor===a?{committed:true,orderId:row.token}:{committed:false};
    }catch{return null;}
  }
  function handoff(session:S,inside:boolean){
    try {
      if(db.isTransactionActive?.()!==inside)return null;
      const a=actor(session);if(!a||db.isTransactionActive?.()!==inside)return null;
      const s=replay(),me=s.fixed.players.get(a);
      if(me?.witnessedWith!=='witness:minimum'||!me.work||s.chapter.players.get(a)?.witnessedMinimum!==true||
         actor(session)!==a||db.isTransactionActive?.()!==inside)return null;
      return Object.freeze({chapter:'creek-bay' as const,key:'creek-bay:return-water-witness' as const,
        route:me.route,work:me.work.via});
    }catch{return null;}
  }
  // The old order and its original released custody are independent of B.
  // Current stock is not proof: B can legally reuse the same refunded lots.
  function hasReleasedD1Order(a:string,orderId:string):boolean {
    try{
      if(db.isTransactionActive?.()!==true||!nativeD1Id(orderId))return false;
      const row=db.get(`SELECT o.data,h.purpose,h.parts FROM r2_creek_d1_orders_v1 o
        JOIN r2_creek_supply_handoff h ON h.save=o.save AND h.epoch=o.epoch AND h.actor=o.actor AND h.id=o.token
        WHERE o.save=? AND o.epoch=? AND o.actor=? AND o.token=? AND o.state='released' AND h.state='released'`,
        [...key,a,orderId]);
      if(typeof row?.data!=='string'||typeof row.parts!=='string')return false;
      const old=JSON.parse(row.data) as {actorId?:unknown;id?:unknown;scope?:R2Ch01RequestScope;
        tie?:unknown;phase?:unknown;boardCraftEventId?:unknown}|null;
      // The release changes the indexed row, not the original held payload.
      if(!old?.scope||!same(old.scope)||old.actorId!==a||old.id!==orderId||old.phase!=='held'||
         !validId(old.boardCraftEventId)||(old.tie!=='rope'&&old.tie!=='stone')||row.purpose!=='d1-'+old.tie)return false;
      const parts:unknown=JSON.parse(row.parts);
      if(!Array.isArray(parts)||parts.length<2||parts.length>3)return false;
      const tieItem=old.tie==='rope'?160:106,tieCount=old.tie==='rope'?1:2;
      let boards=0,ties=0;
      const seen=new Set<string>();
      for(const p of parts){
        if(!validId(p?.event)||seen.has(p.event)||!Number.isSafeInteger(p.count)||p.count<1||p.count>2)return false;
        seen.add(p.event);
        if(p.item===151&&p.event===old.boardCraftEventId&&p.count===2)boards+=p.count;
        else if(p.item===tieItem&&p.event!==old.boardCraftEventId)ties+=p.count;
        else return false;
      }
      return boards===2&&ties===tieCount;
    }catch{return false;}
  }
  function canReadReboundD1Sources(session:S,a:string,refunded:string,installed:string) {
    if(!nativeD1Id(installed)||installed===refunded||actor(session)!==a||!hasReleasedD1Order(a,refunded))return false;
    const original=readOriginalD1Commit(a),prep=readOwnRoomEvidence(a,'repair','prepare');
    return original?.committed===true&&original.orderId===installed&&prep?.mode==='original'&&prep.eventId===installed&&
      actor(session)===a&&db.isTransactionActive?.()===true;
  }
  function currentD1FilterSources(session:S,a:string,refunded:string,installed:string):MinimumSource|null {
    try{
      if(!nativeD1FilterId(installed)||actor(session)!==a||!hasReleasedD1Order(a,refunded))return null;
      // The installed-filter adapter checks both actual private panels and the used original hold.
      const prepare=readOwnRoomEvidence(a,'repair','prepare'),work=readOwnRoomEvidence(a,'repair','work');
      if(prepare?.mode!=='equivalent'||work?.mode!=='equivalent'||prepare.eventId!==installed||work.eventId!==installed)return null;
      const c=host.latestMinimumCommission();
      if(!c||!same(c.scope)||!validId(c.actorId)||c.actorId===a||!routeOf(c.route)||
         !nativeMinimumId(c.route,c.eventId)||c.eventId===refunded||c.action!=='minimum-supply-applied'||c.applied!==true||
         !Number.isSafeInteger(c.priorRevision)||c.priorRevision<0||!Number.isSafeInteger(c.revision)||
         c.revision!==c.priorRevision+1||c.homesSupplied!==true||c.nurserySupplied!==true||c.nestProtected!==true)return null;
      // The existing water port confirms the exclusive live winner. Match its original indexed row,
      // and its producer's original work outbox (not the courier/shore maintenance fallback).
      const saved=db.get('SELECT actor,token,content,map,priorPublic,nextPublic FROM '+minimumTable[c.route]+' WHERE save=? AND epoch=?',key);
      const original=readOwnRoomEvidence(c.actorId,c.route,'work');
      if(saved?.actor!==c.actorId||saved.token!==c.eventId||saved.content!==R2_REGION_CONTENT_REVISION||saved.map!==MAP||
         saved.priorPublic!==c.priorRevision||saved.nextPublic!==c.revision||original?.mode!=='original'||original.eventId!==c.eventId)return null;
      if(c.route==='repair'){
        const d1=readOriginalD1Commit(c.actorId);
        if(d1?.committed!==true||d1.orderId!==c.eventId)return null;
      }
      // Its typed action receipts do not carry the water event on which this filter was installed.
      const row=db.get("SELECT detail FROM r2_creek_d1_filter_order WHERE save=? AND epoch=? AND content=? AND actor=? AND token=? AND stage='installed'",
        [...key,R2_REGION_CONTENT_REVISION,a,installed]);
      if(typeof row?.detail!=='string')return null;
      const d=JSON.parse(row.detail) as {token?:unknown;stage?:unknown;map?:unknown;publicEvent?:unknown;visitRev?:unknown}|null;
      if(d?.token!==installed||d.stage!=='installed'||d.map!==MAP||d.publicEvent!==c.eventId||d.visitRev!==c.revision||
         actor(session)!==a||db.isTransactionActive?.()!==true)return null;
      return {actorId:c.actorId,eventId:c.eventId,route:c.route,revision:c.revision};
    }catch{return null;}
  }
  function sameMinimumSource(s:Replay,c:MinimumSource) {
    const source=s.minimumSource;
    return source!==null&&source.actorId===c.actorId&&source.eventId===c.eventId&&source.route===c.route&&source.revision===c.revision;
  }
  function stillReceivedOriginalD2(a:string,eventId:string,phase:'received'|'stamped'='received') {
    if(!nativeMinimumId('courier',eventId))return false;
    const seq=Number(eventId.slice('d2-formal:'.length)), meta=[...key,R2_REGION_CONTENT_REVISION];
    const installed=db.get(`SELECT map,station_pack FROM main.r2_creek_post_installation
      WHERE world_save=? AND save_epoch=? AND content_rev=?`,meta);
    if(installed?.map!==MAP||installed.station_pack!==CREEK_POST_STATIONS_VERSION)return false;
    const rows=db.all(`SELECT c.seq,c.phase,r.seq AS reclaimed FROM main.r2_creek_post_consignment c
      LEFT JOIN main.r2_creek_post_reclaim r ON r.seq=c.seq
      WHERE c.world_save=? AND c.save_epoch=? AND c.content_rev=? AND c.actor=? AND c.phase!='returned' LIMIT 2`,[...meta,a]);
    const row=rows[0];
    return rows.length===1&&row?.seq===seq&&row.phase===phase&&row.reclaimed===(phase==='received'?null:seq);
  }
  function sameOriginalD2Water(event:Extract<Event,{kind:'public'}>) {
    const rows=db.all('SELECT actor,token,content,map,priorPublic,nextPublic FROM main.'+minimumTable[event.route]+
      ' WHERE save=? AND epoch=? LIMIT 2',key), row=rows[0];
    return rows.length===1&&row?.actor===event.actor&&row.token===event.proof&&row.content===R2_REGION_CONTENT_REVISION&&row.map===MAP&&
      row.priorPublic===event.prior&&row.nextPublic===event.prior+1;
  }
  function durableD2Fixed(event:Extract<Event,{kind:'fixed'}>) {
    return db.get(`SELECT payload FROM main.${journal} WHERE world_save=? AND save_epoch=? AND event_key=?`,
      [...key,quote('fixed',event.actor,event.proof)])?.payload===JSON.stringify(event);
  }
  function exactD2Recovered(s:Replay,a:string,source:Extract<Event,{kind:'public'}>,prepare:string,work:string) {
    const own=s.fixed.players.get(a), personal=s.chapter.players.get(a);
    return sameMinimumSource(s,{actorId:source.actor,eventId:source.proof,route:source.route,revision:source.prior+1})&&
      own?.route==='courier'&&own.preparedWith===prepare&&own.work?.id===work&&
      own.work.mode==='equivalent'&&own.work.via==='self'&&personal?.preparedRoutes.length===1&&
      personal.preparedRoutes[0]==='courier'&&personal.contributedRoutes.length===1&&personal.contributedRoutes[0]==='courier';
  }
  function ownD2RecoveryPin(session:S,a:string):CreekD2RecoveryPin|null {
    const b=host.bodyOf(a),p=b?.position,visit=b?.visit;
    return b?.region==='creek-bay'&&b.mapVersion===MAP&&p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&
      Number.isFinite(p.z)&&typeof visit==='number'&&Number.isSafeInteger(visit)&&visit>=1&&actor(session)===a?
      {actor:a,visit,position:{x:p.x,y:p.y,z:p.z}}:null;
  }
  function pristineD2Recovery(s:Replay,a:string) {
    const own=s.fixed.players.get(a), personal=s.chapter.players.get(a);
    return own?.route==='courier'&&own.preparedWith===null&&own.work===null&&own.witnessedWith===null&&
      own.party===null&&own.partyRev===0&&!s.reclaimedCouriers.has(a)&&!personal?.preparedRoutes.length&&
      !personal?.contributedRoutes.length&&!personal?.witnessedMinimum&&!personal?.firstRewardIntentKey;
  }
  /** Use only the old explicit own C1 work recovery port. All authority,
   * body and live-source callbacks complete while idle, never in this root. */
  function recoverIdleSignedD2Work(session:S,a:string) {
    const bind=host.pinOwnD2Recovery, fail=()=>deny('recheck-own-d2-signed-work');
    let considered=false;
    try {
      if(!bind||db.isTransactionActive?.()!==false||!trusted())return null;
      const candidate=db.get(`SELECT route,reclaimed FROM main.${heads} WHERE ${where} AND actor=?`,[...key,a]);
      if(candidate?.route!=='courier'||candidate.reclaimed!==0)return null;
      const before=replay(), publicBefore=before.chapter.public;
      if(!pristineD2Recovery(before,a)||!hasOriginalFormalCreekPostSchema(db))return null;
      const w=readOwnRoomEvidence(a,'courier','work');
      if(w?.mode!=='equivalent'||!nativeMinimumId('courier',w.eventId))return null;
      considered=true;
      const original=w.eventId, p=readOwnRoomEvidence(a,'courier','prepare');
      const source=currentMinimumEvent(publicBefore.publicRev-(publicBefore.minimumSupply?1:0));
      const pin=ownD2RecoveryPin(session,a);
      if(p?.mode!=='original'||p.eventId!==original||!pin||!source||source.actor===a||
         !nativeMinimumId(source.route,source.proof)||currentRoute(session)!=='courier')return fail();
      const first=readOwnRoomEvidence(source.actor,source.route,'work');
      if(first?.eventId!==source.proof||first.mode!=='original')return fail();
      const check=bind(session,pin,source.prior+1);
      if(check===null||!check(false)||!hasOriginalFormalCreekPostSchema(db)||
         !hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema())return fail();
      const minimum={actorId:source.actor,eventId:source.proof,route:source.route,revision:source.prior+1};
      const prepare={kind:'fixed',actor:a,proof:'prepare:'+original,action:{kind:'prepare',route:'courier'}} as const;
      const work={kind:'fixed',actor:a,proof:'work:'+original,action:{kind:'work',route:'courier',mode:'equivalent'}} as const;
      const result=db.transaction(()=>{
        if(!check(true)||!trusted()||!hasOriginalFormalCreekPostSchema(db)||
           !hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema()||!stillReceivedOriginalD2(a,original)||
           !sameOriginalD2Water(source))return fail();
        // Fresh native replay after all external reads, immediately before the
        // two existing personal writes and any existing public mirror write.
        const s=replay(), pub=s.chapter.public;
        if(!pristineD2Recovery(s,a)||pub.publicRev-(pub.minimumSupply?1:0)!==source.prior||
           (pub.minimumSupply&&!sameMinimumSource(s,minimum))||!check(true))return fail();
        if((!pub.minimumSupply&&!append(s,source))||!append(s,prepare)||!append(s,work)||
           !exactD2Recovered(s,a,source,prepare.proof,work.proof)||!durableD2Fixed(prepare)||!durableD2Fixed(work)||
           !stillReceivedOriginalD2(a,original)||!sameOriginalD2Water(source)||!check(true))
          throw Error('D2 signed own work must roll back');
        return state(s,a);
      });
      if(result.status!=='own-creek-journal')return result;
      if(!check(false)||currentRoute(session)!=='courier'||!check(false)||!hasOriginalFormalCreekPostSchema(db)||
         !hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema()||!stillReceivedOriginalD2(a,original)||
         !sameOriginalD2Water(source)||!durableD2Fixed(prepare)||!durableD2Fixed(work))return fail();
      const saved=replay();
      return exactD2Recovered(saved,a,source,prepare.proof,work.proof)&&check(false)?state(saved,a):fail();
    }catch{return considered?fail():null;}
  }
  function pristineD3Recovery(s:Replay,a:string) {
    const own=s.fixed.players.get(a), personal=s.chapter.players.get(a);
    return own?.route==='ecology'&&own.preparedWith===null&&own.work===null&&own.witnessedWith===null&&
      own.party===null&&own.partyRev===0&&!s.reclaimedCouriers.has(a)&&!personal?.preparedRoutes.length&&
      !personal?.contributedRoutes.length&&!personal?.witnessedMinimum&&!personal?.firstRewardIntentKey;
  }
  function exactD3Recovered(s:Replay,a:string,source:Extract<Event,{kind:'public'}>,prepare:string,work:string) {
    const own=s.fixed.players.get(a), personal=s.chapter.players.get(a);
    return sameMinimumSource(s,{actorId:source.actor,eventId:source.proof,route:source.route,revision:source.prior+1})&&
      own?.route==='ecology'&&own.preparedWith===prepare&&own.work?.id===work&&
      own.work.mode==='equivalent'&&own.work.via==='self'&&personal?.preparedRoutes.length===1&&
      personal.preparedRoutes[0]==='ecology'&&personal.contributedRoutes.length===1&&personal.contributedRoutes[0]==='ecology';
  }
  /** Original signed D3 own work only. The older animal movement and another
   * person's public source cannot replace the #801 physical player signature. */
  function recoverIdleSignedD3Work(session:S,a:string) {
    const readStamp=host.ownD3C1Stamp, bind=host.pinOwnD3Recovery, fail=()=>deny('recheck-own-d3-signed-work');
    let considered=false;
    try {
      if(!readStamp||!bind||db.isTransactionActive?.()!==false||!trusted())return null;
      const candidate=db.get(`SELECT route,reclaimed FROM main.${heads} WHERE ${where} AND actor=?`,[...key,a]);
      if(candidate?.route!=='ecology'||candidate.reclaimed!==0)return null;
      const before=replay(), publicBefore=before.chapter.public;
      if(!pristineD3Recovery(before,a))return null;
      const w=readOwnRoomEvidence(a,'ecology','work');
      if(w?.mode!=='equivalent'||!nativeMinimumId('ecology',w.eventId))return null;
      considered=true;
      const original=w.eventId, p=readOwnRoomEvidence(a,'ecology','prepare');
      const stamp=readStamp(session),fact=stamp?.fact,pin=ownD2RecoveryPin(session,a);
      const source=currentMinimumEvent(publicBefore.publicRev-(publicBefore.minimumSupply?1:0));
      if(p?.mode!=='original'||p.eventId!==original||!stamp||!fact||!pin||fact.kind!=='d3-shore-sign'||
         fact.actorId!==a||fact.visit!==pin.visit||fact.workId!==original||!same(fact.scope)||
         fact.scope.worldNamespace!=='storybook-r2'||fact.scope.contentRevision!==R2_REGION_CONTENT_REVISION||
         !source||source.actor===a||source.proof!==fact.waterId||source.prior+1!==fact.waterRevision||
         !nativeMinimumId(source.route,source.proof)||currentRoute(session)!=='ecology')return fail();
      const first=readOwnRoomEvidence(source.actor,source.route,'work');
      if(first?.eventId!==source.proof||first.mode!=='original')return fail();
      const check=bind(session,pin,fact);
      if(check===null||!check(false)||!stamp.unchanged(false)||
         !hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema())return fail();
      const minimum={actorId:source.actor,eventId:source.proof,route:source.route,revision:source.prior+1};
      const prepare={kind:'fixed',actor:a,proof:'prepare:'+original,action:{kind:'prepare',route:'ecology'}} as const;
      const work={kind:'fixed',actor:a,proof:'work:'+original,action:{kind:'work',route:'ecology',mode:'equivalent'}} as const;
      // The earlier D2 validators also verify these generic original C1 rows
      // and raw minimum headers; neither calls any external authority.
      const result=db.transaction(()=>{
        if(!check(true)||!trusted()||!stamp.unchanged(true)||!hasOriginalCreekFirstWaterSchema(db)||
           !exactC1RecoverySchema()||!sameOriginalD2Water(source))return fail();
        const s=replay(),pub=s.chapter.public;
        if(!pristineD3Recovery(s,a)||pub.publicRev-(pub.minimumSupply?1:0)!==source.prior||
           (pub.minimumSupply&&!sameMinimumSource(s,minimum))||!check(true))return fail();
        if((!pub.minimumSupply&&!append(s,source))||!append(s,prepare)||!append(s,work)||
           !exactD3Recovered(s,a,source,prepare.proof,work.proof)||!durableD2Fixed(prepare)||!durableD2Fixed(work)||
           !stamp.unchanged(true)||!sameOriginalD2Water(source)||!check(true))
          throw Error('D3 signed own work must roll back');
        return state(s,a);
      });
      if(result.status!=='own-creek-journal')return result;
      if(!check(false)||currentRoute(session)!=='ecology'||!check(false)||!stamp.unchanged(false)||
         !hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema()||!sameOriginalD2Water(source)||
         !durableD2Fixed(prepare)||!durableD2Fixed(work))return fail();
      const saved=replay();
      return exactD3Recovered(saved,a,source,prepare.proof,work.proof)&&check(false)?state(saved,a):fail();
    }catch{return considered?fail():null;}
  }
  function nativeWitnessSource(e:Extract<Event,{kind:'public'}>) {
    const fields='actor,token,content,map,priorPublic,nextPublic,priorTerrain,nextTerrain,outbox';
    const all=db.all(routeList.map(r=>"SELECT '"+r+"' AS route,"+fields+" FROM main."+minimumTable[r]+
      ' WHERE save=? AND epoch=?').join(' UNION ALL '),routeList.flatMap(()=>key));
    const row=all[0];
    if(all.length!==1||row?.route!==e.route||row.actor!==e.actor||row.token!==e.proof||
       row.content!==R2_REGION_CONTENT_REVISION||row.map!==MAP||row.priorPublic!==e.prior||
       row.nextPublic!==e.prior+1||typeof row.priorTerrain!=='number'||!Number.isSafeInteger(row.priorTerrain)||
       row.priorTerrain<0||row.nextTerrain!==row.priorTerrain+1||typeof row.outbox!=='string')return null;
    const saved=JSON.parse(row.outbox) as {orderId?:unknown;public?:CreekPublicCommission;work?:CreekActionEvidence}|null;
    const commission=saved?.public, work=saved?.work;
    if(saved?.orderId!==e.proof||!commission?.scope||!same(commission.scope)||commission.actorId!==e.actor||
       commission.eventId!==e.proof||commission.route!==e.route||commission.applied!==true||
       commission.action!=='minimum-supply-applied'||commission.priorRevision!==e.prior||commission.revision!==e.prior+1||
       commission.homesSupplied!==true||commission.nurserySupplied!==true||commission.nestProtected!==true||
       !work?.scope||!same(work.scope)||work.actorId!==e.actor||work.eventId!==e.proof||work.route!==e.route||
       work.applied!==true||work.stage!=='work'||work.kind!==actionKinds[e.route].work||work.mode!=='original')return null;
    return quote(e.route,e.actor,e.proof,row.priorTerrain,row.nextTerrain,row.outbox);
  }
  function nativeOwnWitness(a:string,proof:string,meter:CreekMinimumWitnessPin,externalOwner:()=>boolean,
      completed:(s:Replay)=>boolean) {
    const fail=()=>deny('recheck-own-witness');
    const schemas=()=>exactC1RecoverySchema()&&hasOriginalCreekFirstWaterSchema(db);
    if(!meter.current(false)||!schemas()||!trusted())return fail();
    const observed=replay(), initial=observed.chapter.public;
    if(!observed.fixed.players.get(a)?.work)return deny('own-work-or-live-water-missing');
    const source=currentMinimumEvent(initial.publicRev-(initial.minimumSupply?1:0));
    if(!source||!nativeMinimumId(source.route,source.proof)||source.prior+1!==meter.revision)
      return deny('own-work-or-live-water-missing');
    // All opened/seat/commission provider reads finish before the final pure source and frame proof.
    if(!externalOwner()||!schemas()||!trusted()||!meter.current(false))return fail();
    const sourceBytes=nativeWitnessSource(source);
    if(sourceBytes===null||!meter.current(false))return fail();
    const minimum={actorId:source.actor,eventId:source.proof,route:source.route,revision:source.prior+1};
    const event={kind:'fixed',actor:a,proof,action:{kind:'witness'}} as const;
    const committed=()=>{
      if(!schemas()||!trusted()||nativeWitnessSource(source)!==sourceBytes||!durableD2Fixed(event))return null;
      const actual=replay();
      return completed(actual)&&sameMinimumSource(actual,minimum)?actual:null;
    };
    const result=db.transaction(()=>{
      if(!meter.current(true)||!schemas()||!trusted()||nativeWitnessSource(source)!==sourceBytes)return fail();
      const s=replay(), pub=s.chapter.public;
      if(pub.minimumSupply?!sameMinimumSource(s,minimum):pub.publicRev!==source.prior)return fail();
      if(completed(s))return durableD2Fixed(event)&&meter.current(true)?state(s,a):fail();
      if(!s.fixed.players.get(a)?.work)return deny('own-work-or-live-water-missing');
      // No host callback can intervene between this real same-frame proof and COMMIT.
      if(!meter.current(true))return fail();
      if((!pub.minimumSupply&&!append(s,source))||!append(s,event)||!committed()||!meter.current(true))
        throw Error('Native Creek witness must roll back');
      return state(s,a);
    });
    if(result.status!=='own-creek-journal')return result;
    if(!externalOwner()||!meter.current(false))return fail();
    const final=committed();
    return final&&meter.current(false)?state(final,a):fail();
  }
  let earlyChapterInFlight=false;
  /** Existing native observations and first route acceptance, not a new quest or reward. */
  function nativeEarlyChapter(session:S,operation:CreekEarlyChapterOperation) {
    const fail=()=>deny('creek-journal-read-unavailable');
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      if(db.isTransactionActive?.()!==false)return fail();
      const a=actor(session), mark=operation.kind==='observe'?operation.mark:null;
      if(!a||!entered(a))return deny(mark?'walk-through-lin-edge':'no-own-entrance-or-route');
      // New selected D2 requires the genuine lexical Runtime command, not
      // a structurally supplied host pin or a current read token.
      const originalSelected=(inside:boolean)=>selectedD2FileOwner(a,inside)&&(operation.kind==='observe'?
        verifiesOriginalCreekD2Observation(db,session,a,operation.mark,inside):
        operation.route==='courier'&&verifiesOriginalCreekD2Invocation(db,session,a,'accept-courier',inside));
      if(isOriginalFormalD2SelectedRaw(db)&&!originalSelected(false))return fail();
      const originalPin=host.pinOwnEarlyChapterAction?.(session,a,operation);
      const pin=isOriginalFormalD2SelectedRaw(db)&&originalPin?
        Object.freeze({...originalPin,current:(inside:boolean)=>originalSelected(inside)&&originalPin.current(inside)&&originalSelected(inside)}):originalPin;
      if(!pin||!pin.current(false))return deny(mark?'no-safe-observation':'go-to-route-work-desk');
      const enteredBySameOwner=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      const {position:p,sample}=pin;
      let e:Extract<Event,{kind:'observation'|'fixed'}>;
      if(operation.kind==='observe'){
        if(!sample||!sample.every(n=>Number.isSafeInteger(n)&&n>=0))return deny('no-safe-observation');
        if(operation.mark==='downstream'){
          if(!near(p,publicNode('fork-bay'),2.5))return deny('go-to-dry-fork-lookout');
        }else if(sample[0]<=0||!near(p,CREEK_BAY_GRAYBOX.water.inlet.at,3))return deny('go-to-different-wet-inlet');
        e={kind:'observation',actor:a,proof:operation.mark,mark:operation.mark,sample};
      }else{
        const desk=CREEK_BAY_GRAYBOX.water.routes.find(r=>r.id===operation.route);
        if(!desk||!near(p,publicNode(desk.start),2.5))return deny('go-to-route-work-desk');
        e={kind:'fixed',actor:a,proof:'accept:'+operation.route,action:{kind:'accept',route:operation.route}};
      }
      if(!enteredBySameOwner()||!exactC1RecoverySchema()||!trusted())return fail();
      const eventKey=quote(e.kind,e.actor,e.proof), expected=JSON.stringify(e);
      const bit=mark==='downstream'?1:2;
      const stored=()=>{
        const rows=db.all('SELECT payload FROM main.'+journal+' WHERE '+where+' AND event_key=? LIMIT 2',[...key,eventKey]);
        if(!rows.length)return null;
        if(rows.length!==1||typeof rows[0]?.payload!=='string')throw Error('Unknown original Creek early chapter event');
        return rows[0].payload;
      };
      const seen=(s:Replay)=>((s.observations.get(a)??0)&bit)!==0;
      const existingObservation=(bytes:string)=>{
        const o=JSON.parse(bytes) as Event;
        return o.kind==='observation'&&o.actor===a&&o.proof===mark&&o.mark===mark&&Array.isArray(o.sample)&&
          o.sample.length===2&&o.sample.every(n=>Number.isSafeInteger(n)&&n>=0)&&(mark!=='intake'||o.sample[0]>0);
      };
      const headMatches=(s:Replay,selected:Map<string,string>)=>{
        const me=s.fixed.players.get(a),k=selected.get(a);
        if(!me||!k||s.observations.get(a)!==3)return false;
        const headsAtActor=db.all('SELECT event_key,route,reclaimed FROM main.'+heads+' WHERE '+where+' AND actor=? LIMIT 2',[...key,a]);
        return headsAtActor.length===1&&headsAtActor[0].event_key===k&&headsAtActor[0].route===me.route&&
          headsAtActor[0].reclaimed===(s.reclaimedCouriers.has(a)?1:0);
      };
      const staged=db.transaction(()=>{
        if(!pin.current(true)||!exactC1RecoverySchema()||!trusted())return fail();
        const selected=new Map<string,string>(),s=replay(selected),before=stored();
        if(e.kind==='observation'&&seen(s)){
          // A return to the original lookout reads the saved sample; never replace it with current water.
          return before!==null&&existingObservation(before)&&pin.current(true)
            ?{status:'creek-early-original-staged' as const,bytes:before}:fail();
        }
        if(e.kind==='fixed'&&s.observations.get(a)!==3)return deny('observe-both-sides-or-route-locked');
        if(!pin.current(true))return fail();
        if(!append(s,e))return deny(e.kind==='observation'?'unverified-observation':'observe-both-sides-or-route-locked');
        if(e.kind==='fixed'&&before===null)selected.set(a,eventKey);
        if(stored()!==expected||!trusted()||!(e.kind==='observation'?seen(s):headMatches(s,selected))||!pin.current(true))
          throw Error('Native Creek early chapter must roll back');
        return {status:'creek-early-original-staged' as const,bytes:expected};
      });
      if(staged.status!=='creek-early-original-staged')return staged;
      if(!enteredBySameOwner()||!exactC1RecoverySchema()||!trusted()||stored()!==staged.bytes)return fail();
      const selected=new Map<string,string>(),actual=replay(selected);
      return (e.kind==='observation'?seen(actual)&&existingObservation(staged.bytes):headMatches(actual,selected))&&
        pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Only the existing hold and original D2 open row. Old released/returned rows stay as history. */
  function nativeSwitchCustodyClear(a:string,access:CreekNativeSwitchAccess,to:R2Ch01Route) {
    if(!hasOriginalCreekSupplyHandoffSchema(db)||db.get(
      "SELECT 1 FROM main.r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND state='held' LIMIT 1",[...key,a]))
      return false;
    const postObjects=db.all("SELECT name FROM main.sqlite_schema WHERE name COLLATE NOCASE IN ("+
      "'r2_creek_post_installation','r2_creek_post_consignment','r2_creek_post_reclaim','r2_creek_post_single_open_or_received')",[]);
    if(postObjects.length===0)return access==='no-post'&&to!=='courier';
    if(!hasOriginalFormalCreekPostSchema(db))return false;
    const installs=db.all('SELECT map,station_pack FROM main.r2_creek_post_installation WHERE '+
      where+' AND content_rev=? LIMIT 2',[...key,R2_REGION_CONTENT_REVISION]);
    if(access==='no-post'){
      if(installs.length!==0||to==='courier')return false;
    }else if(installs.length!==1||installs[0].map!==MAP||installs[0].station_pack!==CREEK_POST_STATIONS_VERSION)return false;
    return db.get("SELECT 1 FROM main.r2_creek_post_consignment WHERE "+where+
      " AND content_rev=? AND actor=? AND phase!='returned' LIMIT 1",[...key,R2_REGION_CONTENT_REVISION,a])===undefined;
  }
  function nativeSwitchUnstartedRoute(session:S,route:R2Ch01Route,requestId:string) {
    const locked=()=>deny('return-held-work-or-finish-before-switching');
    const uncertain=()=>deny('creek-journal-read-unavailable');
    if(earlyChapterInFlight)return uncertain();
    earlyChapterInFlight=true;
    try {
      if(db.isTransactionActive?.()!==false)return uncertain();
      const a=actor(session);
      if(!a||!entered(a))return deny('no-own-route-to-switch');
      const pin=host.pinOwnEarlyChapterAction?.(session,a,Object.freeze({kind:'accept',route}));
      const desk=CREEK_BAY_GRAYBOX.water.routes.find(r=>r.id===route);
      if(!pin||!desk||!near(pin.position,publicNode(desk.start),2.5))return deny('go-to-new-route-work-desk');
      const ready=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted();
      const own=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      const head=()=>{
        const rows=db.all('SELECT event_key,route,reclaimed FROM main.'+heads+' WHERE '+where+' AND actor=? LIMIT 2',[...key,a]);
        const row=rows[0];
        return rows.length===1&&routeOf(row?.route)&&typeof row.event_key==='string'&&(row.reclaimed===0||row.reclaimed===1)
          ?{route:row.route,key:row.event_key,reclaimed:row.reclaimed}:null;
      };
      if(!ready(false))return uncertain();
      const before=head();
      if(!before)return locked();
      const authority=()=>host.ownNativeSwitchAccess?.(session,a,before.route,route)??null;
      const access=authority();
      if(access===null||!own()||!ready(false)||!nativeSwitchCustodyClear(a,access,route))return locked();
      const e={kind:'fixed',actor:a,proof:'choose-new-route:'+requestId,action:{kind:'switch-unstarted',route}} as const;
      const eventKey=quote(e.kind,e.actor,e.proof),bytes=JSON.stringify(e);
      const stored=()=>{
        const rows=db.all('SELECT payload FROM main.'+journal+' WHERE '+where+' AND event_key=? LIMIT 2',[...key,eventKey]);
        if(!rows.length)return null;
        if(rows.length!==1||typeof rows[0].payload!=='string')throw Error('Unknown original Creek route change');
        return rows[0].payload;
      };
      const sameHead=(s:Replay,selected:Map<string,string>,expect:string)=>{
        const me=s.fixed.players.get(a),actual=head();
        return !!me&&!!actual&&s.observations.get(a)===3&&actual.key===expect&&selected.get(a)===expect&&
          actual.route===me.route&&actual.reclaimed===(s.reclaimedCouriers.has(a)?1:0);
      };
      const staged=db.transaction(()=>{
        if(!ready(true)||!nativeSwitchCustodyClear(a,access,route))return locked();
        const selected=new Map<string,string>(),s=replay(selected),old=s.fixed.players.get(a);
        if(!old||old.route!==before.route||!sameHead(s,selected,before.key))return locked();
        // At the very same desk this is still the original readback, not a new switch request.
        if(old.route===route)return {status:'own-native-switch-staged' as const,key:before.key,event:false,d1:false};
        const leavingD1=old.route==='repair'&&!old.preparedWith&&!old.work;
        if(leavingD1){
          if(!hasOriginalCreekFirstWaterSchema(db))return deny('recheck-own-d1-room-ledger');
          const source=readOriginalD1Commit(a);
          if(source===null)return deny('recheck-own-d1-room-ledger');
          if(source.committed)return deny('read-own-committed-d1-work-before-switching');
        }
        const saved=stored();
        if(!append(s,e))return deny('own-preparation-or-team-already-started');
        const actualKey=saved===null?eventKey:before.key;
        if(saved===null)selected.set(a,eventKey);
        if(stored()!==bytes||!trusted()||!sameHead(s,selected,actualKey)||
           !pin.current(true)||!nativeSwitchCustodyClear(a,access,route)||
           (leavingD1&&(!hasOriginalCreekFirstWaterSchema(db)||readOriginalD1Commit(a)?.committed!==false)))
          throw Error('Native Creek route change must roll back');
        return {status:'own-native-switch-staged' as const,key:actualKey,event:true,d1:leavingD1};
      });
      if(staged.status!=='own-native-switch-staged')return staged;
      if(authority()!==access||!own()||!ready(false)||!nativeSwitchCustodyClear(a,access,route)||
         (staged.event&&stored()!==bytes)||(staged.d1&&(!hasOriginalCreekFirstWaterSchema(db)||readOriginalD1Commit(a,false)?.committed!==false)))
        return uncertain();
      const selected=new Map<string,string>(),actual=replay(selected);
      return sameHead(actual,selected,staged.key)&&pin.current(false)?state(actual,a):uncertain();
    }catch{return uncertain();}
    finally{earlyChapterInFlight=false;}
  }
  /** The actual original fit / installation's own order and parts, not a requested item. */
  function nativeD1PartLineage(a:string,orderId:string,phase:'held'|'installed'='held') {
    if(!nativeD1Id(orderId)||!hasOriginalCreekFirstWaterSchema(db)||!hasOriginalCreekSupplyHandoffSchema(db)||
       !hasOriginalCreekSupplyLotSchema(db))return null;
    const selected=db.all("SELECT o.data,h.parts,h.purpose,h.stockRevision FROM main.r2_creek_d1_orders_v1 o "+
      "JOIN main.r2_creek_supply_handoff h ON h.save=o.save AND h.epoch=o.epoch AND h.actor=o.actor AND h.id=o.token "+
      "WHERE o.save=? AND o.epoch=? AND o.actor=? AND o.token=? AND o.state=? AND h.state=? LIMIT 2",
      [...key,a,orderId,phase,phase==='held'?'held':'used']);
    const row=selected[0];
    if(selected.length!==1||typeof row?.data!=='string'||typeof row.parts!=='string')return null;
    const order=JSON.parse(row.data) as {scope?:R2Ch01RequestScope;actorId?:unknown;id?:unknown;tie?:unknown;phase?:unknown;
      materials?:Record<string,unknown>;boardCraftEventId?:unknown;harvestEventId?:unknown;stockRevision?:unknown}|null;
    if(!order?.scope||!same(order.scope)||order.actorId!==a||order.id!==orderId||order.phase!=='held'||
       (order.tie!=='rope'&&order.tie!=='stone')||row.purpose!=='d1-'+order.tie||!validId(order.boardCraftEventId)||
       !validId(order.harvestEventId)||typeof order.stockRevision!=='number'||!Number.isSafeInteger(order.stockRevision)||
       order.stockRevision<0||typeof row.stockRevision!=='number'||!Number.isSafeInteger(row.stockRevision)||
       row.stockRevision!==order.stockRevision+1)return null;
    const {stockRevision,harvestEventId,boardCraftEventId}=order;
    const tieItem=order.tie==='rope'?160:106,needed=order.tie==='rope'?1:2;
    if(!order.materials||typeof order.materials!=='object'||Array.isArray(order.materials)||Object.keys(order.materials).length!==2||
       order.materials['151']!==2||order.materials[String(tieItem)]!==needed)return null;
    const parts:unknown=JSON.parse(row.parts);
    if(!Array.isArray(parts)||parts.length<2||parts.length>3)return null;
    const lot=(event:string)=>{
      const rows=db.all("SELECT event,kind,item,remaining,source,rev,inputs_json "+
        "FROM main.r2_creek_supply_lot WHERE save=? AND epoch=? AND actor=? AND event=? LIMIT 2",[...key,a,event]);
      const r=rows[0];
      return rows.length===1&&r.event===event&&typeof r.rev==='number'&&Number.isSafeInteger(r.rev)&&r.rev>0&&
        r.rev<=stockRevision&&typeof r.remaining==='number'&&Number.isSafeInteger(r.remaining)&&r.remaining>=0
        ?{event,kind:r.kind,item:r.item,rev:r.rev,remaining:r.remaining,source:r.source,inputs_json:r.inputs_json}:null;
    };
    const pine=lot(harvestEventId),boards=lot(boardCraftEventId);
    if(!pine||pine.kind!=='gather-warm-pine'||pine.item!==101||pine.source!=='pine'||pine.remaining!==0||!boards||
       boards.kind!=='craft-two-boards'||boards.item!==151||boards.remaining!==0||boards.source!==harvestEventId||
       boards.rev<=pine.rev||typeof boards.inputs_json!=='string')return null;
    const logs:unknown=JSON.parse(boards.inputs_json);
    if(!Array.isArray(logs)||logs.length!==1||logs[0]?.event!==harvestEventId||logs[0]?.item!==101||logs[0]?.count!==1)return null;
    const seen=new Set<string>(),stoneRevisions=new Set<number>(),ties:unknown[]=[];
    let plankCount=0,tieCount=0;
    for(const part of parts){
      if(!validId(part?.event)||seen.has(part.event)||!Number.isSafeInteger(part.count)||part.count<1||part.count>2)return null;
      seen.add(part.event);
      if(part.item===151&&part.event===boardCraftEventId&&part.count===2){plankCount+=part.count;continue;}
      if(part.item!==tieItem||part.event===boardCraftEventId)return null;
      const original=lot(part.event);
      if(!original||original.item!==tieItem||original.kind!==(tieItem===160?'craft-rope':'gather-round-stone'))return null;
      // Each original stones-pocket draw produces exactly one unit, with a
      // distinct own stock revision and no inputs. The same native hold has
      // already spent that entire lot, both before and after installation.
      // This is a personal pocket receipt, not a removed map rock or cargo.
      if(tieItem===106){
        if(part.count!==1||original.source!=='stones'||original.remaining!==0||original.inputs_json!=='[]'||
           stoneRevisions.has(original.rev))return null;
        stoneRevisions.add(original.rev);
      }
      tieCount+=part.count;ties.push(original);
    }
    return plankCount===2&&tieCount===needed?quote(row.data,row.parts,row.stockRevision,pine,boards,ties):null;
  }
  function recordOwnNativeD1Fit(session:S,orderId:string) {
    const fail=()=>deny('recheck-own-d1-room-ledger');
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      if(db.isTransactionActive?.()!==false)return fail();
      const a=actor(session);
      if(!a||!entered(a))return deny('no-active-owner');
      const pin=host.pinOwnEarlyChapterAction?.(session,a,Object.freeze({kind:'d1-original-fit'}));
      if(!pin||!pin.current(false)||!exactC1RecoverySchema()||!trusted())return fail();
      const original=nativeD1PartLineage(a,orderId);
      if(original===null)return deny('real-route-action-not-committed');
      const own=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      const matches=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted()&&nativeD1PartLineage(a,orderId)===original;
      if(!own()||!matches(false))return fail();
      const event={kind:'fixed',actor:a,proof:'prepare:'+orderId,action:{kind:'prepare',route:'repair'}} as const;
      const consistent=(s:Replay)=>s.fixed.players.get(a)?.route==='repair'&&
        s.fixed.players.get(a)?.preparedWith===event.proof&&s.chapter.players.get(a)?.preparedRoutes.includes('repair')===true;
      const staged=db.transaction(()=>{
        if(!matches(true))return fail();
        const s=replay(new Map());
        if(s.fixed.players.get(a)?.route!=='repair')return deny('accept-first');
        if(!append(s,event))return deny('preparation-or-current-work-required');
        if(!consistent(s)||!durableD2Fixed(event)||!matches(true))throw Error('Native original D1 fit journal must roll back');
        return {status:'native-own-d1-fit-staged' as const};
      });
      if(staged.status!=='native-own-d1-fit-staged')return staged;
      if(!own()||!matches(false)||!durableD2Fixed(event))return fail();
      const actual=replay(new Map());
      return consistent(actual)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Exact first-water order belonging to the same original install response. */
  function originalNativeInstallation(a:string,revision:number) {
    if(!Number.isSafeInteger(revision)||revision<1||!hasOriginalCreekFirstWaterSchema(db))return null;
    const rows=db.all('SELECT actor,token,nextPublic,nextTerrain,outbox FROM main.r2_creek_d1_minimum_v1 WHERE save=? AND epoch=? LIMIT 2',key);
    const w=rows[0];
    if(rows.length!==1||w.actor!==a||!nativeD1Id(w.token)||w.nextPublic!==revision||typeof w.outbox!=='string'||
       typeof w.nextTerrain!=='number'||!Number.isSafeInteger(w.nextTerrain)||w.nextTerrain<1)return null;
    const source={kind:'public',actor:a,proof:w.token,route:'repair',prior:revision-1} as const;
    const bytes=nativeWitnessSource(source), used=nativeD1PartLineage(a,w.token,'installed');
    if(bytes===null||used===null)return null;
    const out=JSON.parse(w.outbox) as {prepare?:CreekActionEvidence}|null;
    if(!out?.prepare?.scope||!same(out.prepare.scope)||out.prepare.actorId!==a||out.prepare.eventId!==w.token||
       out.prepare.applied!==true||out.prepare.route!=='repair'||out.prepare.kind!=='board-fit'||out.prepare.stage!=='prepare'||
       out.prepare.mode!=='original')return null;
    return {token:w.token,terrain:w.nextTerrain,bytes:quote(bytes,used)};
  }
  /** Only the already-prepared ordinary original D1 case. Existing later or rebound
   * recovery remains in its own legacy branch and cannot use this shortcut. */
  function ownNativeD1InstallJournal(session:S,revision:number) {
    const fail=()=>deny('recheck-own-d1-room-ledger');
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      if(db.isTransactionActive?.()!==false)return fail();
      const a=actor(session);
      if(!a)return deny('no-active-owner');
      const earlier=replay(),mine=earlier.fixed.players.get(a);
      if(mine?.route!=='repair')return deny('accept-first');
      // Give original missing-prepare / rebound recovery its old path first.
      // Its independent source verifier does not use the new normal-fit lineage.
      if(!mine.preparedWith||earlier.reboundD1Work.has(a)||earlier.reboundD1FilterWork.has(a))return null;
      const rows=db.all('SELECT token FROM main.r2_creek_d1_minimum_v1 WHERE save=? AND epoch=? AND actor=? AND nextPublic=? LIMIT 2',
        [...key,a,revision]);
      const token=rows[0]?.token;
      if(rows.length!==1||!nativeD1Id(token))return fail();
      const prepared='prepare:'+token,worked='work:'+token;
      if(mine.preparedWith!==prepared)return null;
      if(!entered(a)||!exactC1RecoverySchema()||!trusted())return fail();
      const source=originalNativeInstallation(a,revision);
      if(!source||source.token!==token)return fail();
      const belongs=(s:Replay)=>s.fixed.players.get(a)?.route==='repair'&&
        s.fixed.players.get(a)?.preparedWith===prepared&&!s.reboundD1Work.has(a)&&!s.reboundD1FilterWork.has(a);
      const pin=host.pinOwnEarlyChapterAction?.(session,a,Object.freeze({kind:'d1-original-install',revision,terrainRevision:source.terrain}));
      if(!pin||!pin.current(false))return fail();
      const own=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      const exact=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted()&&
        originalNativeInstallation(a,revision)?.bytes===source.bytes;
      const event={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'repair',mode:'original'}} as const;
      const prepare={kind:'fixed',actor:a,proof:prepared,action:{kind:'prepare',route:'repair'}} as const;
      const completed=(s:Replay)=>{
        const w=s.fixed.players.get(a)?.work;
        return belongs(s)&&w?.id===worked&&w.mode==='original'&&w.via==='self'&&
          s.chapter.players.get(a)?.contributedRoutes.includes('repair')===true;
      };
      if(!own()||!exact(false)||!durableD2Fixed(prepare))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true)||!durableD2Fixed(prepare))return fail();
        const s=replay(new Map());
        if(!belongs(s))return fail();
        if(!append(s,event))return deny('preparation-or-current-work-required');
        if(!completed(s)||!durableD2Fixed(event)||!exact(true))throw Error('Native original D1 work journal must roll back');
        return {status:'native-own-d1-work-staged' as const};
      });
      if(staged.status!=='native-own-d1-work-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(prepare)||!durableD2Fixed(event))return fail();
      const actual=replay(new Map());
      return completed(actual)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Existing explicit journal-only retry of an already installed, already
   * prepared original order. Its durable receipt is owner/save-bound, not
   * tagged by the historical visit; only this retry's current visit is pinned.
   * Nothing here re-installs the gate, spends parts or needs the old station. */
  function ownNativePreparedD1JournalRetry(session:S,a:string) {
    const fail=()=>deny('recheck-own-d1-room-ledger');
    if(db.isTransactionActive?.()!==false||readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
    let installed:string;
    try{
      const initial=replay(),mine=initial.fixed.players.get(a),prepared=mine?.preparedWith;
      if(mine?.route!=='repair'||mine.work!==null||!prepared?.startsWith('prepare:')||
         initial.reboundD1Work.has(a)||initial.reboundD1FilterWork.has(a))return null;
      installed=prepared.slice(8);
      if(!nativeD1Id(installed))return null;
      const header=readOriginalD1Commit(a,false);
      if(!header?.committed||header.orderId!==installed)return null;
    }catch{return null;}
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      // All existing room/seat callbacks are made while idle. If another
      // original source is offered, the unchanged old branches decide it.
      const e=readOwnRoomEvidence(a,'repair','work');
      if(e?.mode!=='original'||e.eventId!==installed)return null;
      const pin=host.pinOwnD1JournalRetry?.(session,a);
      if(!pin||!Number.isSafeInteger(pin.visit)||pin.visit<1||!pin.current(false))return fail();
      const prep=readOwnRoomEvidence(a,'repair','prepare');
      if(prep?.mode!=='original'||prep.eventId!==installed||!pin.current(false))return fail();
      const own=()=>pin.current(false)&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&
        actor(session)===a&&entered(a)&&actor(session)===a&&pin.current(false);
      if(!own()||!hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema()||!trusted())return fail();
      const rows=db.all('SELECT actor,token,nextPublic FROM main.r2_creek_d1_minimum_v1 WHERE save=? AND epoch=? LIMIT 2',key);
      const row=rows[0],revision=row?.nextPublic;
      if(rows.length!==1||row?.actor!==a||row.token!==installed||typeof revision!=='number')return fail();
      const source=originalNativeInstallation(a,revision);
      if(!source||source.token!==installed)return fail();
      const prepared='prepare:'+installed,worked='work:'+installed;
      const prepare={kind:'fixed',actor:a,proof:prepared,action:{kind:'prepare',route:'repair'}} as const;
      const work={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'repair',mode:'original'}} as const;
      const belongs=(s:Replay)=>s.fixed.players.get(a)?.route==='repair'&&
        s.fixed.players.get(a)?.preparedWith===prepared&&!s.reboundD1Work.has(a)&&!s.reboundD1FilterWork.has(a)&&
        s.chapter.players.get(a)?.preparedRoutes.includes('repair')===true;
      const completed=(s:Replay)=>{
        const saved=s.fixed.players.get(a)?.work;
        return belongs(s)&&saved?.id===worked&&saved.mode==='original'&&saved.via==='self'&&
          s.chapter.players.get(a)?.contributedRoutes.includes('repair')===true;
      };
      const exact=(inside:boolean)=>pin.current(inside)&&readOriginalNodeSqliteNativeTransactionActive(db)===inside&&
        exactC1RecoverySchema()&&trusted()&&originalNativeInstallation(a,revision)?.bytes===source.bytes&&
        durableD2Fixed(prepare)&&pin.current(inside);
      if(!exact(false))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true))return fail();
        const s=replay(new Map());
        const mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
        if(!belongs(s)||mine?.work!==null||mine.witnessedWith!==null||personal?.contributedRoutes.length!==0||
           personal.witnessedMinimum||personal.firstRewardIntentKey||
           db.get('SELECT payload FROM main.'+journal+' WHERE world_save=? AND save_epoch=? AND event_key=?',
             [...key,quote('fixed',a,worked)])!==undefined||!exact(true))return fail();
        if(!append(s,work))return deny('preparation-or-current-work-required');
        if(!completed(s)||!durableD2Fixed(work)||!exact(true))throw Error('Original D1 journal retry must roll back');
        return {status:'native-own-d1-work-retry-staged' as const};
      });
      if(staged.status!=='native-own-d1-work-retry-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(work))return fail();
      const actual=replay(new Map());
      return completed(actual)&&exact(false)&&durableD2Fixed(work)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Read only the just-committed same-person original U water, not a public
   * minimum projection, a different route's water, or a late courier receipt. */
  function originalNativeCourierCommission(a:string,work:CreekOriginalD2Sluice) {
    const {revision,requestId}=work;
    if(!Number.isSafeInteger(revision)||revision<1||!hasOriginalCreekFirstWaterSchema(db)||
       !hasOriginalFormalCreekPostSchema(db))return null;
    const rows=db.all('SELECT actor,token,request,nextPublic,nextTerrain,outbox FROM main.r2_creek_d2_minimum_v1'+
      ' WHERE save=? AND epoch=? LIMIT 2',key),row=rows[0];
    if(rows.length!==1||row.actor!==a||!nativeMinimumId('courier',row.token)||
       row.request!==requestId||row.nextPublic!==revision||typeof row.outbox!=='string'||
       typeof row.nextTerrain!=='number'||!Number.isSafeInteger(row.nextTerrain)||row.nextTerrain<1||
       !stillReceivedOriginalD2(a,row.token))return null;
    const source={kind:'public',actor:a,proof:row.token,route:'courier',prior:revision-1} as const;
    const bytes=nativeWitnessSource(source);
    const saved=JSON.parse(row.outbox) as {prepare?:CreekActionEvidence}|null, prep=saved?.prepare;
    if(bytes===null||!prep?.scope||!same(prep.scope)||prep.actorId!==a||prep.eventId!==row.token||
       prep.applied!==true||prep.route!=='courier'||prep.kind!=='seal-picked-up'||prep.stage!=='prepare'||
       prep.mode!=='original')return null;
    return {token:row.token,terrain:row.nextTerrain,bytes:quote(requestId,bytes)};
  }
  /** Only the original opening call after the same prepared parcel. A generic
   * explicit journal retry and the older signed-late branch do not enter here. */
  function recordOwnNativeD2Commission(session:S,work:CreekOriginalD2Sluice) {
    const fail=()=>deny('recheck-own-d2-original-water-work');
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      if(db.isTransactionActive?.()!==false)return fail();
      const a=actor(session);
      if(!a||!entered(a))return deny('no-active-owner');
      const source=originalNativeCourierCommission(a,work);
      if(!source||!exactC1RecoverySchema()||!trusted())return fail();
      const selected=(inside:boolean)=>selectedD2FileOwner(a,inside)&&verifiesOriginalCreekD2Invocation(db,session,a,'post-open-sluice',inside,work.requestId);
      if(isOriginalFormalD2SelectedRaw(db)&&!selected(false))return fail();
      const originalPin=host.pinOwnEarlyChapterAction?.(session,a,Object.freeze({...work,terrainRevision:source.terrain}));
      const pin=isOriginalFormalD2SelectedRaw(db)&&originalPin?
        Object.freeze({...originalPin,current:(inside:boolean)=>selected(inside)&&originalPin.current(inside)&&selected(inside)}):originalPin;
      if(!pin||!pin.current(false))return fail();
      const prepared='prepare:'+source.token,worked='work:'+source.token;
      const prep={kind:'fixed',actor:a,proof:prepared,action:{kind:'prepare',route:'courier'}} as const;
      const event={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'courier',mode:'original'}} as const;
      const own=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      const exact=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted()&&
        originalNativeCourierCommission(a,work)?.bytes===source.bytes&&durableD2Fixed(prep);
      const belongs=(s:Replay)=>s.fixed.players.get(a)?.route==='courier'&&
        s.fixed.players.get(a)?.preparedWith===prepared&&!s.reclaimedCouriers.has(a)&&
        s.chapter.players.get(a)?.preparedRoutes.includes('courier')===true;
      const completed=(s:Replay)=>{
        const w=s.fixed.players.get(a)?.work;
        return belongs(s)&&w?.id===worked&&w.mode==='original'&&w.via==='self'&&
          s.chapter.players.get(a)?.contributedRoutes.includes('courier')===true;
      };
      if(!own()||!exact(false))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true))return fail();
        const s=replay(new Map());
        if(!belongs(s))return fail();
        if(!append(s,event))return deny('preparation-or-current-work-required');
        if(!completed(s)||!durableD2Fixed(event)||!exact(true))throw Error('Native original D2 work journal must roll back');
        return {status:'native-own-d2-work-staged' as const};
      });
      if(staged.status!=='native-own-d2-work-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(event))return fail();
      const actual=replay(new Map());
      return completed(actual)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Existing original D2 first-water journal retry, never a late parcel,
   * another worker's minimum, another receive, reclaim or sluice operation.
   * The stored consignment/outbox names its original owner and save, not
   * the historical visit; keep the old legal off-station/cross-visit read. */
  function ownNativePreparedD2JournalRetry(session:S,a:string) {
    const fail=()=>deny('recheck-own-d2-original-water-work');
    if(db.isTransactionActive?.()!==false||readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
    let installed:string;
    try{
      const initial=replay(),mine=initial.fixed.players.get(a),prepared=mine?.preparedWith;
      if(mine?.route!=='courier'||mine.work!==null||!prepared?.startsWith('prepare:')||
         initial.reclaimedCouriers.has(a))return null;
      installed=prepared.slice(8);
      if(!nativeMinimumId('courier',installed)||!hasOriginalCreekFirstWaterSchema(db))return null;
      const rows=db.all('SELECT actor,token FROM main.r2_creek_d2_minimum_v1 WHERE save=? AND epoch=? LIMIT 2',key);
      if(rows.length!==1||rows[0]?.actor!==a||rows[0]?.token!==installed)return null;
    }catch{return null;}
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      // Read the old original room ports while idle, before opening our
      // independent journal transaction. Other work modes keep the old path.
      const e=readOwnRoomEvidence(a,'courier','work');
      if(e?.mode!=='original'||e.eventId!==installed)return null;
      const pin=host.pinOwnD2JournalRetry?.(session,a);
      if(!pin||!Number.isSafeInteger(pin.visit)||pin.visit<1||!pin.current(false))return fail();
      const prep=readOwnRoomEvidence(a,'courier','prepare');
      if(prep?.mode!=='original'||prep.eventId!==installed||!pin.current(false))return fail();
      const own=()=>pin.current(false)&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&
        actor(session)===a&&entered(a)&&actor(session)===a&&pin.current(false);
      if(!own()||!hasOriginalCreekFirstWaterSchema(db)||!hasOriginalFormalCreekPostSchema(db)||
         !exactC1RecoverySchema()||!trusted())return fail();
      const rows=db.all('SELECT actor,token,request,nextPublic FROM main.r2_creek_d2_minimum_v1 WHERE save=? AND epoch=? LIMIT 2',key);
      const row=rows[0],revision=row?.nextPublic,requestId=row?.request;
      if(rows.length!==1||row?.actor!==a||row.token!==installed||typeof revision!=='number'||
         typeof requestId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,90}$/.test(requestId))return fail();
      // The exact original committed row supplies this old request and
      // revision. No client input, station pin or new parcel operation.
      const origin={kind:'d2-original-sluice',revision,requestId} as const;
      const source=originalNativeCourierCommission(a,origin);
      if(!source||source.token!==installed)return fail();
      const prepared='prepare:'+installed,worked='work:'+installed;
      const prepare={kind:'fixed',actor:a,proof:prepared,action:{kind:'prepare',route:'courier'}} as const;
      const work={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'courier',mode:'original'}} as const;
      const belongs=(s:Replay)=>s.fixed.players.get(a)?.route==='courier'&&
        s.fixed.players.get(a)?.preparedWith===prepared&&!s.reclaimedCouriers.has(a)&&
        s.chapter.players.get(a)?.preparedRoutes.includes('courier')===true;
      const completed=(s:Replay)=>{
        const saved=s.fixed.players.get(a)?.work;
        return belongs(s)&&saved?.id===worked&&saved.mode==='original'&&saved.via==='self'&&
          s.chapter.players.get(a)?.contributedRoutes.includes('courier')===true;
      };
      const exact=(inside:boolean)=>pin.current(inside)&&readOriginalNodeSqliteNativeTransactionActive(db)===inside&&
        exactC1RecoverySchema()&&trusted()&&originalNativeCourierCommission(a,origin)?.bytes===source.bytes&&
        durableD2Fixed(prepare)&&pin.current(inside);
      if(!exact(false))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true))return fail();
        const s=replay(new Map()),mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
        if(!belongs(s)||mine?.work!==null||mine.witnessedWith!==null||personal?.contributedRoutes.length!==0||
           personal.witnessedMinimum||personal.firstRewardIntentKey||
           db.get('SELECT payload FROM main.'+journal+' WHERE world_save=? AND save_epoch=? AND event_key=?',
             [...key,quote('fixed',a,worked)])!==undefined||!exact(true))return fail();
        if(!append(s,work))return deny('preparation-or-current-work-required');
        if(!completed(s)||!durableD2Fixed(work)||!exact(true))throw Error('Original D2 journal retry must roll back');
        return {status:'native-own-d2-work-retry-staged' as const};
      });
      if(staged.status!=='native-own-d2-work-retry-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(work))return fail();
      const actual=replay(new Map());
      return completed(actual)&&exact(false)&&durableD2Fixed(work)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Original committed D3 outbox only, shared by its unchanged normal
   * first-flow receipt and the separately verified historical journal retry. */
  function originalNativeEcologyCommission(a:string,work:CreekOriginalD3Spill,source:Extract<Event,{kind:'public'}>) {
    if(!hasOriginalCreekFirstWaterSchema(db))return null;
    const rows=db.all('SELECT actor,token,nextPublic,nextTerrain,request,outbox FROM main.r2_creek_d3_minimum_v1'+
      ' WHERE save=? AND epoch=? LIMIT 2',key),row=rows[0];
    if(rows.length!==1||row.actor!==a||row.token!==work.token||row.nextPublic!==work.revision||row.request!==work.requestId||
       typeof row.nextTerrain!=='number'||!Number.isSafeInteger(row.nextTerrain)||row.nextTerrain<1||
       typeof row.outbox!=='string')return null;
    const bytes=nativeWitnessSource(source),saved=JSON.parse(row.outbox) as {prepare?:CreekActionEvidence}|null,prep=saved?.prepare;
    if(bytes===null||!prep?.scope||!same(prep.scope)||prep.actorId!==a||prep.eventId!==work.token||
       prep.applied!==true||prep.route!=='ecology'||prep.kind!=='branch-survey'||
       prep.stage!=='prepare'||prep.mode!=='original')return null;
    return {terrain:row.nextTerrain,bytes:quote(work.requestId,bytes)};
  }
  /** Existing real D3 first water only; the distinct signed late recovery is
   * intentionally not a substitute for this original same-token work. */
  function recordOwnNativeD3Spill(session:S,work:CreekOriginalD3Spill) {
    const fail=()=>deny('recheck-own-d3-original-water-work');
    if(earlyChapterInFlight||!nativeMinimumId('ecology',work.token)||!Number.isSafeInteger(work.revision)||work.revision<1)
      return fail();
    earlyChapterInFlight=true;
    try{
      if(db.isTransactionActive?.()!==false)return fail();
      const a=actor(session);
      if(!a||!entered(a))return deny('no-active-owner');
      const prepared='prepare:'+work.token,worked='work:'+work.token;
      const prior=replay().fixed.players.get(a);
      if(prior?.route!=='ecology')return deny('accept-first');
      // Existing recovered, re-surveyed or older work still uses its original
      // journal path. Do not replace an earlier legal C1 prepare token.
      if(prior.preparedWith!==prepared)return null;
      const source={kind:'public',actor:a,route:'ecology',proof:work.token,prior:work.revision-1} as const;
      const original=()=>originalNativeEcologyCommission(a,work,source);
      const bound=original();
      if(!bound||!exactC1RecoverySchema()||!trusted())return fail();
      const pin=host.pinOwnEarlyChapterAction?.(session,a,Object.freeze({...work,terrainRevision:bound.terrain}));
      if(!pin||!pin.current(false))return fail();
      const prep={kind:'fixed',actor:a,proof:prepared,action:{kind:'prepare',route:'ecology'}} as const;
      const event={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'ecology',mode:'original'}} as const;
      const own=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      const exact=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted()&&
        original()?.bytes===bound.bytes&&durableD2Fixed(prep);
      const belongs=(s:Replay)=>s.fixed.players.get(a)?.route==='ecology'&&s.fixed.players.get(a)?.preparedWith===prepared&&
        s.chapter.players.get(a)?.preparedRoutes.includes('ecology')===true;
      const completed=(s:Replay)=>{
        const w=s.fixed.players.get(a)?.work;
        return belongs(s)&&w?.id===worked&&w.via==='self'&&w.mode==='original'&&
          s.chapter.players.get(a)?.contributedRoutes.includes('ecology')===true;
      };
      if(!own()||!exact(false))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true))return fail();
        const s=replay(new Map());
        if(!belongs(s))return fail();
        if(!append(s,event))return deny('preparation-or-current-work-required');
        if(!completed(s)||!durableD2Fixed(event)||!exact(true))throw Error('Native original D3 work journal must roll back');
        return {status:'native-own-d3-work-staged' as const};
      });
      if(staged.status!=='native-own-d3-work-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(event))return fail();
      const actual=replay(new Map());
      return completed(actual)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Existing explicit work-journal retry for the already committed original
   * D3 first spill with neither first personal fact recorded. The old outbox
   * names both real facts; the actual old used rack and native owner pin
   * must agree. This is not a new survey, animal transfer, water operation
   * or a reconstruction of the earlier player's visit. */
  function ownNativeMissingD3FirstFlowJournalRetry(session:S,a:string) {
    const fail=()=>deny('recheck-own-d3-original-water-work');
    if(isOriginalFormalD2SelectedRaw(db)||db.isTransactionActive?.()!==false||
       readOriginalNodeSqliteNativeTransactionActive(db)!==false||!host.pinOwnD3JournalRetry)return null;
    let considered=false;
    try {
      // A prior route reset must not turn any earlier legal preparation or
      // personal/team work into a new first fact.
      const initial=replay(new Map());
      if(!pristineD3Recovery(initial,a)||!ownD3PreparationHistory(a))return null;
      const workPort=readOwnRoomEvidence(a,'ecology','work');
      if(workPort?.mode!=='original'||!nativeMinimumId('ecology',workPort.eventId))return null;
      considered=true;
      if(earlyChapterInFlight||!hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema()||!trusted())return fail();
      earlyChapterInFlight=true;
      try {
        const token=workPort.eventId;
        const rows=db.all('SELECT actor,token,request,nextPublic,nextTerrain FROM main.r2_creek_d3_minimum_v1 WHERE save=? AND epoch=? LIMIT 2',key);
        const row=rows[0],revision=row?.nextPublic,terrainRevision=row?.nextTerrain,requestId=row?.request;
        if(rows.length!==1||row?.actor!==a||row.token!==token||
           typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1||
           typeof terrainRevision!=='number'||!Number.isSafeInteger(terrainRevision)||terrainRevision<1||
           typeof requestId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,90}$/.test(requestId))return fail();
        const source={kind:'public',actor:a,route:'ecology',proof:token,prior:revision-1} as const;
        const origin={kind:'d3-original-spill',token,revision,requestId} as const;
        const saved=originalNativeEcologyCommission(a,origin,source);
        if(!saved||saved.terrain!==terrainRevision)return fail();
        // The old helper pins the actual same current native visit/body plus
        // the immutable original relocated rack and used exact materials.
        // The original receipt names the actor/save, not its historic visit.
        const pin=host.pinOwnD3JournalRetry(session,a,token,revision,terrainRevision);
        const prepPort=readOwnRoomEvidence(a,'ecology','prepare');
        if(!pin||!Number.isSafeInteger(pin.visit)||pin.visit<1||!pin.current(false)||
           prepPort?.mode!=='original'||prepPort.eventId!==token)return fail();
        const prepare={kind:'fixed',actor:a,proof:'prepare:'+token,action:{kind:'prepare',route:'ecology'}} as const;
        const work={kind:'fixed',actor:a,proof:'work:'+token,action:{kind:'work',route:'ecology',mode:'original'}} as const;
        const publicBefore=initial.chapter.public,minimumBefore=initial.minimumSource,publicBytes=JSON.stringify(publicBefore);
        const publicUnchanged=(s:Replay)=>JSON.stringify(s.chapter.public)===publicBytes&&
          (minimumBefore===null?s.minimumSource===null:sameMinimumSource(s,minimumBefore));
        if(publicBefore.minimumSupply?publicBefore.publicRev!==revision||
             !sameMinimumSource(initial,{actorId:a,eventId:token,route:'ecology',revision}):
             publicBefore.publicRev!==revision-1||minimumBefore!==null)return fail();
        // Only an exact already published old commission may repair this
        // personal journal. Do not turn old row existence into a live result
        // or require the player to perform/witness any new physical action.
        const published=()=>{
          const p=host.latestMinimumCommission();
          return !!p&&same(p.scope)&&p.actorId===a&&p.eventId===token&&p.route==='ecology'&&
            p.applied===true&&p.action==='minimum-supply-applied'&&p.priorRevision===revision-1&&p.revision===revision&&
            p.homesSupplied===true&&p.nurserySupplied===true&&p.nestProtected===true;
        };
        const own=()=>pin.current(false)&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&
          actor(session)===a&&entered(a)&&currentRoute(session)==='ecology'&&published()&&pin.current(false);
        const exact=(inside:boolean)=>pin.current(inside)&&readOriginalNodeSqliteNativeTransactionActive(db)===inside&&
          exactC1RecoverySchema()&&trusted()&&originalNativeEcologyCommission(a,origin,source)?.bytes===saved.bytes&&pin.current(inside);
        const absent=(e:Extract<Event,{kind:'fixed'}>)=>db.get('SELECT payload FROM main.'+journal+
          ' WHERE world_save=? AND save_epoch=? AND event_key=?',[...key,quote('fixed',a,e.proof)])===undefined;
        const pristine=(s:Replay)=>pristineD3Recovery(s,a)&&ownD3PreparationHistory(a)&&publicUnchanged(s)&&absent(prepare)&&absent(work);
        const done=(s:Replay)=>{
          const mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
          return publicUnchanged(s)&&mine?.route==='ecology'&&mine.party===null&&mine.partyRev===0&&
            mine.preparedWith===prepare.proof&&mine.work?.id===work.proof&&mine.work.mode==='original'&&mine.work.via==='self'&&
            mine.witnessedWith===null&&!s.reclaimedCouriers.has(a)&&personal?.preparedRoutes.length===1&&
            personal.preparedRoutes[0]==='ecology'&&personal.contributedRoutes.length===1&&personal.contributedRoutes[0]==='ecology'&&
            !personal.witnessedMinimum&&!personal.firstRewardIntentKey;
        };
        if(!own()||!exact(false)||!pristine(replay(new Map()))||!own())return fail();
        const staged=db.transaction(()=>{
          if(!exact(true))return fail();
          const s=replay(new Map());
          if(!pristine(s)||!exact(true))return fail();
          if(!append(s,prepare)||!append(s,work)||!done(s)||!durableD2Fixed(prepare)||!durableD2Fixed(work)||!exact(true))
            throw Error('Original D3 missing personal journal must roll back');
          return {status:'native-own-d3-missing-first-journal-staged' as const};
        });
        if(staged.status!=='native-own-d3-missing-first-journal-staged')return staged;
        if(!own()||!exact(false)||!durableD2Fixed(prepare)||!durableD2Fixed(work))return fail();
        const actual=replay(new Map());
        return done(actual)&&exact(false)&&own()?state(actual,a):fail();
      }finally{earlyChapterInFlight=false;}
    }catch{return considered?fail():null;}
  }
  /** Existing original D3 first-flow journal retry only. Late maintenance,
   * current animal movement and later public water cannot stand in for it. */
  function ownNativePreparedD3JournalRetry(session:S,a:string) {
    const fail=()=>deny('recheck-own-d3-original-water-work');
    if(db.isTransactionActive?.()!==false||readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
    let installed:string;
    try{
      const initial=replay(),mine=initial.fixed.players.get(a),prepared=mine?.preparedWith;
      if(mine?.route!=='ecology'||mine.work!==null||!prepared?.startsWith('prepare:'))return null;
      installed=prepared.slice(8);
      if(!nativeMinimumId('ecology',installed)||!hasOriginalCreekFirstWaterSchema(db))return null;
      const rows=db.all('SELECT actor,token FROM main.r2_creek_d3_minimum_v1 WHERE save=? AND epoch=? LIMIT 2',key);
      if(rows.length!==1||rows[0]?.actor!==a||rows[0]?.token!==installed)return null;
    }catch{return null;}
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      const e=readOwnRoomEvidence(a,'ecology','work');
      if(e?.mode!=='original'||e.eventId!==installed)return null;
      if(!hasOriginalCreekFirstWaterSchema(db)||!exactC1RecoverySchema()||!trusted())return fail();
      const rows=db.all('SELECT actor,token,request,nextPublic,nextTerrain FROM main.r2_creek_d3_minimum_v1 WHERE save=? AND epoch=? LIMIT 2',key);
      const row=rows[0],revision=row?.nextPublic,terrainRevision=row?.nextTerrain,requestId=row?.request;
      if(rows.length!==1||row?.actor!==a||row.token!==installed||
         typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1||
         typeof terrainRevision!=='number'||!Number.isSafeInteger(terrainRevision)||terrainRevision<1||
         typeof requestId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,90}$/.test(requestId))return fail();
      // The actual old first-flow row supplies these immutable identities.
      // The separate pin proves the historical used rack, not today's bank.
      const origin={kind:'d3-original-spill',token:installed,revision,requestId} as const;
      const source={kind:'public',actor:a,route:'ecology',proof:installed,prior:revision-1} as const;
      const installedWater=originalNativeEcologyCommission(a,origin,source);
      if(!installedWater||installedWater.terrain!==terrainRevision)return fail();
      const pin=host.pinOwnD3JournalRetry?.(session,a,installed,revision,terrainRevision);
      if(!pin||!Number.isSafeInteger(pin.visit)||pin.visit<1||!pin.current(false))return fail();
      const prep=readOwnRoomEvidence(a,'ecology','prepare');
      if(prep?.mode!=='original'||prep.eventId!==installed||!pin.current(false))return fail();
      const own=()=>pin.current(false)&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&
        actor(session)===a&&entered(a)&&actor(session)===a&&pin.current(false);
      const prepared='prepare:'+installed,worked='work:'+installed;
      const prepare={kind:'fixed',actor:a,proof:prepared,action:{kind:'prepare',route:'ecology'}} as const;
      const work={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'ecology',mode:'original'}} as const;
      const belongs=(s:Replay)=>s.fixed.players.get(a)?.route==='ecology'&&s.fixed.players.get(a)?.preparedWith===prepared&&
        s.chapter.players.get(a)?.preparedRoutes.includes('ecology')===true;
      const completed=(s:Replay)=>{
        const saved=s.fixed.players.get(a)?.work;
        return belongs(s)&&saved?.id===worked&&saved.mode==='original'&&saved.via==='self'&&
          s.chapter.players.get(a)?.contributedRoutes.includes('ecology')===true;
      };
      const exact=(inside:boolean)=>pin.current(inside)&&readOriginalNodeSqliteNativeTransactionActive(db)===inside&&
        exactC1RecoverySchema()&&trusted()&&originalNativeEcologyCommission(a,origin,source)?.bytes===installedWater.bytes&&
        durableD2Fixed(prepare)&&pin.current(inside);
      if(!own()||!exact(false))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true))return fail();
        const s=replay(new Map()),mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
        if(!belongs(s)||mine?.work!==null||mine.witnessedWith!==null||personal?.contributedRoutes.length!==0||
           personal.witnessedMinimum||personal.firstRewardIntentKey||
           db.get('SELECT payload FROM main.'+journal+' WHERE world_save=? AND save_epoch=? AND event_key=?',
             [...key,quote('fixed',a,worked)])!==undefined||!exact(true))return fail();
        if(!append(s,work))return deny('preparation-or-current-work-required');
        if(!completed(s)||!durableD2Fixed(work)||!exact(true))throw Error('Original D3 journal retry must roll back');
        return {status:'native-own-d3-work-retry-staged' as const};
      });
      if(staged.status!=='native-own-d3-work-retry-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(work))return fail();
      const actual=replay(new Map());
      return completed(actual)&&exact(false)&&durableD2Fixed(work)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** The existing U receipt and its original same-person C1 preparation. */
  function recordOwnNativeD2Receipt(session:S,seq:number|null) {
    const fail=()=>deny('recheck-own-d2-received-preparation');
    if(earlyChapterInFlight||seq===null||!Number.isSafeInteger(seq)||seq<=0)return fail();
    earlyChapterInFlight=true;
    try {
      if(db.isTransactionActive?.()!==false)return fail();
      const a=actor(session);
      if(!a||!entered(a))return deny('no-active-owner');
      const selected=(inside:boolean)=>selectedD2FileOwner(a,inside)&&verifiesOriginalCreekD2Invocation(db,session,a,'post-receive',inside);
      if(isOriginalFormalD2SelectedRaw(db)&&!selected(false))return fail();
      const originalPin=host.pinOwnEarlyChapterAction?.(session,a,Object.freeze({kind:'d2-original-receive'}));
      const pin=isOriginalFormalD2SelectedRaw(db)&&originalPin?
        Object.freeze({...originalPin,current:(inside:boolean)=>selected(inside)&&originalPin.current(inside)&&selected(inside)}):originalPin;
      if(!pin||!pin.current(false))return fail();
      const parcel='d2-formal:'+seq;
      const own=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      // A missing, returned or reclaimed original parcel cannot be a new prep proof.
      const received=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted()&&
        hasOriginalFormalCreekPostSchema(db)&&stillReceivedOriginalD2(a,parcel);
      if(!own()||!received(false))return fail();
      const event={kind:'fixed',actor:a,proof:'prepare:'+parcel,action:{kind:'prepare',route:'courier'}} as const;
      const recorded=(s:Replay)=>s.fixed.players.get(a)?.route==='courier'&&
        s.fixed.players.get(a)?.preparedWith===event.proof&&!s.reclaimedCouriers.has(a)&&
        s.chapter.players.get(a)?.preparedRoutes.includes('courier')===true;
      const staged=db.transaction(()=>{
        if(!received(true))return fail();
        const s=replay(new Map());
        if(s.fixed.players.get(a)?.route!=='courier')return deny('accept-first');
        if(!append(s,event))return deny('preparation-or-current-work-required');
        if(!recorded(s)||!durableD2Fixed(event)||!received(true))throw Error('Native original D2 preparation must roll back');
        return {status:'native-own-d2-preparation-staged' as const};
      });
      if(staged.status!=='native-own-d2-preparation-staged')return staged;
      if(!own()||!received(false)||!durableD2Fixed(event))return fail();
      const actual=replay(new Map());
      return recorded(actual)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Known absence of a committed first-water winner in all three original
   * native tables. Never infer it from the current public water projection. */
  function noNativeFirstWaterForOriginalPreparation(inside:boolean) {
    if(db.isTransactionActive?.()!==inside||readOriginalNodeSqliteNativeTransactionActive(db)!==inside||
       !hasOriginalCreekFirstWaterSchema(db))return false;
    const winners=db.all(routeList.map(r=>'SELECT token FROM main.'+minimumTable[r]+
      ' WHERE save=? AND epoch=?').join(' UNION ALL '),routeList.flatMap(()=>key));
    return winners.length===0&&db.isTransactionActive?.()===inside&&
      readOriginalNodeSqliteNativeTransactionActive(db)===inside;
  }
  /** The existing pre-water received-parcel journal-only retry. In particular,
   * the old openSluice caller uses this preparation between its preflight
   * and the independently checked actual U operation. No new postal receipt,
   * U operation or parcel/parts changes are made here. */
  function ownNativeD2PreWaterPreparationRetry(session:S,a:string) {
    const fail=()=>deny('recheck-own-d2-received-preparation');
    if(db.isTransactionActive?.()!==false||readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
    const beforeFirstWater=(s:Replay)=>!s.chapter.public.minimumSupply&&s.chapter.public.publicRev===0&&s.minimumSource===null;
    const eligible=(s:Replay)=>{
      const mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
      return beforeFirstWater(s)&&mine?.route==='courier'&&mine.preparedWith===null&&mine.work===null&&
        mine.witnessedWith===null&&!s.reclaimedCouriers.has(a)&&!personal?.preparedRoutes.length&&
        !personal?.contributedRoutes.length&&!personal?.witnessedMinimum&&!personal?.firstRewardIntentKey;
    };
    let parcel:string;
    try{
      if(!eligible(replay(new Map()))||!noNativeFirstWaterForOriginalPreparation(false)||!hasOriginalFormalCreekPostSchema(db))return null;
      const rows=db.all("SELECT seq FROM main.r2_creek_post_consignment WHERE world_save=? AND save_epoch=? AND content_rev=? AND actor=? AND phase='received' LIMIT 2",
        [...key,R2_REGION_CONTENT_REVISION,a]),seq=rows[0]?.seq;
      if(rows.length!==1||typeof seq!=='number'||!Number.isSafeInteger(seq)||seq<1)return null;
      parcel='d2-formal:'+seq;
      if(!stillReceivedOriginalD2(a,parcel))return null;
    }catch{return null;}
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      const prep=readOwnRoomEvidence(a,'courier','prepare');
      // The old port still has to confirm this exact original receipt. A
      // different/unknown initial source is not selected by this correction.
      if(prep?.mode!=='original'||prep.eventId!==parcel)return null;
      const pin=host.pinOwnD2JournalRetry?.(session,a);
      if(!pin||!Number.isSafeInteger(pin.visit)||pin.visit<1||!pin.current(false))return fail();
      const own=()=>pin.current(false)&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&
        actor(session)===a&&entered(a)&&actor(session)===a&&pin.current(false);
      const exact=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted()&&
        noNativeFirstWaterForOriginalPreparation(inside)&&hasOriginalFormalCreekPostSchema(db)&&
        stillReceivedOriginalD2(a,parcel)&&pin.current(inside);
      const event={kind:'fixed',actor:a,proof:'prepare:'+parcel,action:{kind:'prepare',route:'courier'}} as const;
      const recorded=(s:Replay)=>{
        const mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
        return beforeFirstWater(s)&&mine?.route==='courier'&&mine.preparedWith===event.proof&&mine.work===null&&
          mine.witnessedWith===null&&!s.reclaimedCouriers.has(a)&&personal?.preparedRoutes.length===1&&
          personal.preparedRoutes[0]==='courier'&&personal.contributedRoutes.length===0&&
          !personal.witnessedMinimum&&!personal.firstRewardIntentKey;
      };
      if(!own()||!exact(false))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true))return fail();
        const s=replay(new Map());
        if(!eligible(s)||db.get('SELECT payload FROM main.'+journal+' WHERE world_save=? AND save_epoch=? AND event_key=?',
          [...key,quote('fixed',a,event.proof)])!==undefined||!exact(true))return fail();
        if(!append(s,event))return deny('preparation-or-current-work-required');
        if(!recorded(s)||!durableD2Fixed(event)||!exact(true))throw Error('Original D2 pre-water preparation retry must roll back');
        return {status:'native-own-d2-preparation-retry-staged' as const};
      });
      if(staged.status!=='native-own-d2-preparation-retry-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(event))return fail();
      const actual=replay(new Map());
      return recorded(actual)&&exact(false)&&durableD2Fixed(event)&&pin.current(false)?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  function ownD3PreparationHistory(a:string,expected?:string) {
    // A route reversal can reset a derived personal value. Do not turn a
    // genuinely older prepare/contribution into this first missing journal.
    const prefix=quote('fixed',a).slice(0,-1)+',';
    const rows=db.all('SELECT event_key,payload FROM main.'+journal+' WHERE '+where+
      ' AND substr(event_key,1,length(?))=? ORDER BY seq LIMIT 2049',[...key,prefix,prefix]);
    if(rows.length>2048)return false;
    let found=0;
    for(const row of rows){
      if(typeof row.payload!=='string')return false;
      const e=JSON.parse(row.payload) as Extract<Event,{kind:'fixed'}>;
      if(e.kind!=='fixed'||e.actor!==a||row.event_key!==quote(e.kind,e.actor,e.proof))return false;
      if(e.action.kind==='work'||e.action.kind==='team-work'||e.action.kind==='witness')return false;
      if(e.action.kind==='prepare'){
        if(expected===undefined||e.proof!==expected||e.action.route!=='ecology')return false;
        found++;
      }
    }
    return found===(expected===undefined?0:1);
  }
  function missingOriginalD3Preparation(s:Replay,a:string) {
    const mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
    return !s.chapter.public.minimumSupply&&s.chapter.public.publicRev===0&&s.minimumSource===null&&
      mine?.route==='ecology'&&mine.party===null&&mine.partyRev===0&&mine.preparedWith===null&&
      mine.work===null&&mine.witnessedWith===null&&!s.reclaimedCouriers.has(a)&&
      !personal?.preparedRoutes.length&&!personal?.contributedRoutes.length&&
      !personal?.witnessedMinimum&&!personal?.firstRewardIntentKey&&ownD3PreparationHistory(a);
  }
  /** Same native hot survey retry, not a reconstructed historic visit.
   * The actual selected Runtime must return its already-published,
   * same-original-body/session survey proof; a journal row alone is insufficient. */
  function ownNativeD3SameFramePreparationRetry(session:S,a:string) {
    if(db.isTransactionActive?.()!==false||readOriginalNodeSqliteNativeTransactionActive(db)!==false||
       !host.pinOwnD3JournalRetry||!host.pinOwnEarlyChapterAction)return null;
    let survey:CreekOriginalD3Survey,pin:CreekEarlyChapterPin;
    try{
      if(!missingOriginalD3Preparation(replay(new Map()),a)||!noNativeFirstWaterForOriginalPreparation(false))return null;
      const e=readOwnRoomEvidence(a,'ecology','prepare');
      if(e?.mode!=='original'||!nativeMinimumId('ecology',e.eventId))return null;
      survey=Object.freeze({kind:'d3-original-survey',token:e.eventId,sameFrameRetry:true});
      const actual=host.pinOwnEarlyChapterAction(session,a,survey);
      if(!actual||!Number.isSafeInteger(actual.visit)||actual.visit<1||!actual.current(false))return null;
      pin=actual;
    }catch{return null;}
    return recordOwnNativeD3Survey(session,survey,Object.freeze({actorId:a,pin}));
  }
  /** Fresh original bank survey only, or the exact old same-frame hot
   * journal retry. An older prepared token still follows the existing
   * re-survey journal semantics, not a new fact. */
  function recordOwnNativeD3Survey(session:S,survey:CreekOriginalD3Survey,
      retry?:Readonly<{actorId:string;pin:CreekEarlyChapterPin}>) {
    const fail=()=>deny('recheck-own-d3-original-survey');
    if(earlyChapterInFlight||!nativeMinimumId('ecology',survey.token))return fail();
    earlyChapterInFlight=true;
    try {
      if(db.isTransactionActive?.()!==false)return fail();
      const a=actor(session);
      if(!a||!entered(a))return deny('no-active-owner');
      const firstRetry=survey.sameFrameRetry===true;
      if(retry!==undefined&&(!firstRetry||retry.actorId!==a))return fail();
      const prepared='prepare:'+survey.token,prior=replay().fixed.players.get(a);
      if(prior?.route!=='ecology')return deny('accept-first');
      if(prior.preparedWith&&prior.preparedWith!==prepared)return firstRetry?fail():null;
      if(firstRetry&&(!host.pinOwnD3JournalRetry||!missingOriginalD3Preparation(replay(new Map()),a)||
         !noNativeFirstWaterForOriginalPreparation(false)))return fail();
      const pin=retry?.pin??host.pinOwnEarlyChapterAction?.(session,a,survey);
      if(!pin||!pin.current(false))return fail();
      const own=()=>db.isTransactionActive?.()===false&&entered(a)&&actor(session)===a&&pin.current(false);
      const exact=(inside:boolean)=>pin.current(inside)&&exactC1RecoverySchema()&&trusted()&&
        (!firstRetry||noNativeFirstWaterForOriginalPreparation(inside)&&pin.current(inside));
      const event={kind:'fixed',actor:a,proof:prepared,action:{kind:'prepare',route:'ecology'}} as const;
      const completed=(s:Replay)=>{
        const mine=s.fixed.players.get(a),personal=s.chapter.players.get(a);
        return mine?.route==='ecology'&&mine.preparedWith===prepared&&personal?.preparedRoutes.includes('ecology')===true&&
          (!firstRetry||(!s.chapter.public.minimumSupply&&s.chapter.public.publicRev===0&&s.minimumSource===null&&
            mine.party===null&&mine.partyRev===0&&mine.work===null&&mine.witnessedWith===null&&!s.reclaimedCouriers.has(a)&&
            personal.preparedRoutes.length===1&&personal.contributedRoutes.length===0&&!personal.witnessedMinimum&&
            !personal.firstRewardIntentKey&&ownD3PreparationHistory(a,prepared)));
      };
      if(!own()||!exact(false))return fail();
      const staged=db.transaction(()=>{
        if(!exact(true))return fail();
        const s=replay(new Map()),mine=s.fixed.players.get(a);
        if(mine?.route!=='ecology'||(mine.preparedWith!==null&&mine.preparedWith!==prepared))return fail();
        if(firstRetry&&(!missingOriginalD3Preparation(s,a)||
           db.get('SELECT payload FROM main.'+journal+' WHERE world_save=? AND save_epoch=? AND event_key=?',
             [...key,quote('fixed',a,event.proof)])!==undefined||!exact(true)))return fail();
        if(!append(s,event))return deny('preparation-or-current-work-required');
        if(!completed(s)||!durableD2Fixed(event)||!exact(true))throw Error('Native original D3 survey journal must roll back');
        return {status:'native-own-d3-survey-staged' as const};
      });
      if(staged.status!=='native-own-d3-survey-staged')return staged;
      if(!own()||!exact(false)||!durableD2Fixed(event))return fail();
      const actual=replay(new Map());
      return completed(actual)&&pin.current(false)&&(!firstRetry||exact(false)&&durableD2Fixed(event))?state(actual,a):fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** Existing QUE-02 compensation only. A transaction return is not a postal or
   * chapter receipt without the exact original U row and native own journal. */
  function reclaimOwnOriginalCourier(session:S,seq:number) {
    const fail=()=>deny('recheck-own-post');
    if(earlyChapterInFlight)return fail();
    earlyChapterInFlight=true;
    try{
      if(readOriginalNodeSqliteNativeTransactionActive(db)!==false||db.isTransactionActive?.()!==false)return fail();
      const a=actor(session);
      if(!a||!roomPos(a)||!entered(a))return deny('no-active-courier');
      const pin=host.pinOwnOriginalCourierReclaim?.(session,a,seq);
      if(!pin||!pin.current(false))return fail();
      const proof='d2-formal:'+seq,event={kind:'reclaim-courier',actor:a,proof,seq} as const;
      const eventKey=quote(event.kind,a,proof),bytes=JSON.stringify(event);
      const count=()=>db.get('SELECT total_changes() AS n',[])?.n;
      const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
      const schemaVersion=db.get('PRAGMA main.schema_version',[])?.schema_version;
      const before=count();
      const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
      if(!integer(dataVersion)||!integer(schemaVersion)||!integer(before)||before>Number.MAX_SAFE_INTEGER-8)return fail();
      const versions=()=>db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
        db.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion;
      const exact=(inside:boolean,changes:number)=>pin.current(inside)&&
        exactC1RecoverySchema()&&trusted()&&hasOriginalFormalCreekPostSchema(db)&&hasOriginalCreekFirstWaterSchema(db)&&
        versions()&&count()===changes&&
        pin.current(inside)&&readOriginalNodeSqliteNativeTransactionActive(db)===inside;
      const own=()=>actor(session)===a&&entered(a)&&actor(session)===a&&pin.current(false);
      const durable=()=>db.get('SELECT payload FROM main.'+journal+' WHERE '+where+' AND event_key=?',
        [...key,eventKey]);
      const head=(keyAtRead:string|undefined,reclaimed:number)=>keyAtRead!==undefined&&
        db.get('SELECT 1 AS yes FROM main.'+heads+' WHERE '+where+' AND actor=? AND event_key=? AND route=? AND reclaimed=?',
          [...key,a,keyAtRead,'courier',reclaimed])?.yes===1;
      const completed=(s:Replay)=>{
        const m=s.fixed.players.get(a),p=s.chapter.players.get(a);
        return s.reclaimedCouriers.has(a)&&m?.route==='courier'&&m.preparedWith===null&&m.party===null&&
          m.work===null&&m.witnessedWith===null&&!s.chapter.public.minimumSupply&&
          !p?.preparedRoutes.length&&!p?.contributedRoutes.length&&!p?.witnessedMinimum&&!p?.firstRewardIntentKey;
      };
      if(!own()||!exact(false,before)||!stillReceivedOriginalD2(a,proof)||durable()!==undefined)return fail();
      const staged=db.transaction(()=>{
        if(!exact(true,before))return fail();
        const receipt=readOwnRoomEvidence(a,'courier','prepare');
        if(receipt?.eventId!==proof||receipt.mode!=='original')return deny('need-original-received-mail');
        if(!exact(true,before)||!stillReceivedOriginalD2(a,proof)||durable()!==undefined)return fail();
        const selected=new Map<string,string>(),s=replay(selected);
        if(!canReclaim(s,a,seq))return deny('courier-work-or-party-locked');
        if(!head(selected.get(a),0)||!exact(true,before))return fail();
        // The original explicit revocation and own/team outbox may call the
        // host. The mailbox applies this pure last check after that policy.
        if(!pin.moveReceivedToReturnOnly(()=>exact(true,before)&&stillReceivedOriginalD2(a,proof)&&
          durable()===undefined&&head(selected.get(a),0)))return deny('cannot-reclaim-at-sluice');
        if(!exact(true,before+2)||!stillReceivedOriginalD2(a,proof,'stamped')||
           !append(s,event)||!completed(s)||durable()?.payload!==bytes||!head(eventKey,1))
          throw Error('Original D2 reclaim and personal compensation must roll back together');
        // Existing heads UPSERT updates the existing row. Journal INSERT
        // invalidates once; route UPDATE invalidates OLD and NEW; seal once.
        if(!exact(true,before+8))throw Error('Original D2 reclaim root changed or is unconfirmed');
        return {status:'original-d2-reclaim-staged' as const};
      });
      if(staged.status!=='original-d2-reclaim-staged')return staged;
      if(!own()||!exact(false,before+8)||!stillReceivedOriginalD2(a,proof,'stamped')||
         durable()?.payload!==bytes||!head(eventKey,1))return fail();
      const savedHead=new Map<string,string>(),saved=replay(savedHead);
      return savedHead.get(a)===eventKey&&completed(saved)&&exact(false,before+8)?
        {status:'return-original-at-intake' as const,consignmentSeq:seq}:fail();
    }catch{return fail();}
    finally{earlyChapterInFlight=false;}
  }
  /** No old-file or generic host callback can select this new D2-only reader.
   * All original journal and postal rows are on this genuinely marked fresh
   * file. A partial native receipt stays a receipt, not a completed chapter. */
  function selectedD2Pin(session:S,a:string):CreekOwnD2SelectedPin|null {
    if(pair!==undefined||!host.pinOwnD2Selected||!isOriginalFormalD2NativeRaw(db)||
       db.isTransactionActive?.()!==false||readOriginalNodeSqliteNativeTransactionActive(db)!==false||
       actor(session)!==a||!entered(a))return null;
    const pin=host.pinOwnD2Selected(session,a);
    if(pin?.visit!==1||typeof pin.token!=='object'||pin.token===null)return null;
    const token=pin.token;
    const current=(inside:boolean)=>verifiesOriginalCreekD2SelectedPin(db,session,a,token,inside)&&
      pin.current(inside)&&verifiesOriginalCreekD2SelectedPin(db,session,a,token,inside);
    return current(false)&&isOriginalFormalD2NativeRaw(db)&&selectedD2FileOwner(a,false)&&
      actor(session)===a&&entered(a)&&current(false)?Object.freeze({visit:1 as const,token,current}):null;
  }
  function selectedD2FileOwner(a:string,inside:boolean){
    const native=pinClaimedOriginalFormalLowlandsScope(db,{worldNamespace:'storybook-r2',
      contentRevision:R2_REGION_CONTENT_REVISION,worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch});
    if(!native||!native(inside))return false;
    const owner=db.get('SELECT owner_id,namespace,revision,world_save,save_epoch FROM main.r2_formal_original_file_owner_v1 WHERE slot=1',[]);
    if(!owner||owner.owner_id!==a||owner.namespace!=='storybook-r2'||owner.revision!==R2_REGION_CONTENT_REVISION||
       owner.world_save!==key[0]||owner.save_epoch!==key[1]||!native(inside))return false;
    const winners=db.all(routeList.map(r=>"SELECT '"+r+"' AS route,save,epoch,actor,token FROM main."+minimumTable[r]).join(' UNION ALL '),[]);
    const ownHeads=db.all('SELECT world_save,save_epoch,actor,route,reclaimed FROM main.'+heads+' LIMIT 2',[]);
    const cursors=db.all('SELECT world_save,save_epoch,content,map,valid FROM main.'+cursor+' LIMIT 2',[]),c=cursors[0];
    const foreign=db.get('SELECT seq FROM main.r2_creek_post_consignment WHERE world_save<>? OR save_epoch<>? OR content_rev<>? OR actor<>? LIMIT 1',
      [...key,R2_REGION_CONTENT_REVISION,a]);
    return winners.length<=1&&winners.every(r=>r.route==='courier'&&r.save===key[0]&&r.epoch===key[1]&&r.actor===a)&&
      ownHeads.length<=1&&ownHeads.every(r=>r.world_save===key[0]&&r.save_epoch===key[1]&&r.actor===a&&r.route==='courier'&&r.reclaimed===0)&&
      cursors.length===1&&!!c&&c.world_save===key[0]&&c.save_epoch===key[1]&&c.content===R2_REGION_CONTENT_REVISION&&c.map===MAP&&c.valid===1&&
      foreign===undefined&&db.get('SELECT seq FROM main.r2_creek_post_reclaim LIMIT 1',[])===undefined&&native(inside);
  }
  function selectedD2Phase(inside:boolean,pin:CreekOwnD2SelectedPin) {
    return pin.visit===1&&isOriginalFormalD2NativeRaw(db)&&db.isTransactionActive?.()===inside&&
      readOriginalNodeSqliteNativeTransactionActive(db)===inside&&pin.current(inside)&&
      exactC1RecoverySchema()&&trusted()&&hasOriginalFormalCreekPostSchema(db)&&hasOriginalCreekFirstWaterSchema(db)&&pin.current(inside);
  }
  function readOriginalOwnD2(session:S):CreekOwnD2ChapterImage|null {
    try{
      const a=actor(session);
      if(!a)return null;
      const pin=selectedD2Pin(session,a);
      if(!pin||!selectedD2Phase(false,pin))return null;
      const postKey=[...key,R2_REGION_CONTENT_REVISION];
      // Fresh dedicated file. Other actors, epochs, old reclaims and
      // multiple active parcels are not valid new local progress.
      const installs=db.all('SELECT world_save,save_epoch,content_rev,map,station_pack FROM main.r2_creek_post_installation LIMIT 2',[]);
      const installed=installs[0];
      if(installs.length!==1||installed?.world_save!==key[0]||installed.save_epoch!==key[1]||
         installed.content_rev!==R2_REGION_CONTENT_REVISION||installed.map!==MAP||installed.station_pack!==CREEK_POST_STATIONS_VERSION||
         db.get('SELECT seq FROM main.r2_creek_post_reclaim LIMIT 1',[])!==undefined)return null;
      const parcels=db.all('SELECT seq,world_save,save_epoch,content_rev,actor,phase FROM main.r2_creek_post_consignment ORDER BY seq',[]);
      let parcel:CreekOwnD2ChapterImage['parcel']=null,last=0;
      const returned:number[]=[];
      for(const row of parcels){
        if(typeof row.seq!=='number'||!Number.isSafeInteger(row.seq)||row.seq<=last||
           row.world_save!==postKey[0]||row.save_epoch!==postKey[1]||row.content_rev!==postKey[2]||row.actor!==a||
           parcel!==null)return null;
        last=row.seq;
        if(row.phase==='returned')returned.push(last);
        else if(row.phase==='sealed'||row.phase==='stamped'||row.phase==='received')parcel=Object.freeze({seq:last,phase:row.phase});
        else return null;
      }
      const token=parcel?.phase==='received'?'d2-formal:'+parcel.seq:null;
      const actualWater=db.all('SELECT save,epoch,actor,token,request,nextPublic,nextTerrain FROM main.r2_creek_d2_minimum_v1 LIMIT 2',[]);
      const globalWinners=db.all(routeList.map(r=>"SELECT '"+r+"' AS route,save,epoch,actor,token FROM main."+minimumTable[r]).join(' UNION ALL '),[]);
      if(globalWinners.length!==actualWater.length||actualWater.length>1||
         globalWinners.some(row=>row.route!=='courier'||row.save!==key[0]||row.epoch!==key[1]||row.actor!==a||row.token!==token))return null;
      let water:CreekOwnD2ChapterImage['water']=null,waterBytes:string|null=null;
      if(actualWater.length){
        const row=actualWater[0];
        if(actualWater.length!==1||!row||row.save!==key[0]||row.epoch!==key[1]||row.actor!==a||row.token!==token||token===null||
           typeof row.request!=='string'||!/^d2-own:[0-9a-f]{32}$/.test(row.request)||
           row.nextPublic!==1||row.nextTerrain!==1)return null;
        const native=originalNativeCourierCommission(a,{kind:'d2-original-sluice',revision:1,requestId:row.request});
        if(!native||native.token!==token||native.terrain!==row.nextTerrain)return null;
        water=Object.freeze({requestId:row.request,token,revision:1,terrainRevision:row.nextTerrain});
        waterBytes=native.bytes;
      }else if(!noNativeFirstWaterForOriginalPreparation(false))return null;
      const routeHeads=new Map<string,string>(),saved=replay(routeHeads),mine=saved.fixed.players.get(a),personal=saved.chapter.players.get(a);
      const observed=saved.observations.get(a)??0;
      if([...saved.observations.keys(),...saved.fixed.players.keys(),...saved.chapter.players.keys(),...routeHeads.keys()]
           .some(actorId=>actorId!==a)||saved.reclaimedCouriers.size!==0||saved.reboundD1Work.size!==0||
         saved.reboundD1FilterWork.size!==0||observed<0||observed>3||
         mine!==undefined&&(mine.route!=='courier'||mine.party!==null||mine.partyRev!==0||observed!==3))return null;
      const workFact=mine?.work??null;
      const accepted=mine!==undefined,prepared=mine?.preparedWith!==null&&mine?.preparedWith!==undefined,
        worked=workFact!==null,witnessed=mine?.witnessedWith!==null&&mine?.witnessedWith!==undefined;
      if((parcel!==null||returned.length>0)&&!accepted||
         prepared&&(token===null||mine?.preparedWith!=='prepare:'+token)||
         worked&&(!prepared||water===null||!workFact||workFact.id!=='work:'+water.token||
           workFact.mode!=='original'||workFact.via!=='self')||
         water!==null&&!prepared||witnessed&&(!worked||mine?.witnessedWith!=='witness:minimum')||
         JSON.stringify(personal?.preparedRoutes??[])!==JSON.stringify(prepared?['courier']:[])||
         JSON.stringify(personal?.contributedRoutes??[])!==JSON.stringify(worked?['courier']:[])||
         (personal?.witnessedMinimum===true)!==witnessed||personal?.firstRewardIntentKey)return null;
      const publicRevision=saved.chapter.public.publicRev;
      if((publicRevision!==0&&publicRevision!==1)||saved.chapter.public.minimumSupply!==(publicRevision===1)||
         publicRevision===0&&saved.minimumSource!==null||publicRevision===1&&
           (!worked||water===null||!sameMinimumSource(saved,{actorId:a,eventId:water.token,route:'courier',revision:1}))||
         witnessed&&publicRevision!==1)return null;
      const cursors=db.all('SELECT world_save,save_epoch,content,map,valid FROM main.'+cursor+' LIMIT 2',[]),cursorRow=cursors[0];
      if(cursors.length!==1||!cursorRow||cursorRow.world_save!==key[0]||cursorRow.save_epoch!==key[1]||
         cursorRow.content!==R2_REGION_CONTENT_REVISION||cursorRow.map!==MAP||cursorRow.valid!==1)return null;
      const headsAtActor=db.all('SELECT world_save,save_epoch,actor,event_key,route,reclaimed FROM main.'+heads+' LIMIT 2',[]);
      if(accepted?(headsAtActor.length!==1||headsAtActor[0]?.world_save!==key[0]||headsAtActor[0]?.save_epoch!==key[1]||
         headsAtActor[0]?.actor!==a||headsAtActor[0]?.route!=='courier'||
         headsAtActor[0]?.reclaimed!==0||headsAtActor[0]?.event_key!==quote('fixed',a,'accept:courier')||
         routeHeads.get(a)!==headsAtActor[0]?.event_key):(headsAtActor.length!==0||routeHeads.size!==0))return null;
      // Exact original receipts, not a reconstructed projection or a new
      // event from the current view. All allowed payloads must be canonical.
      const expected:Event[]=[];
      if(accepted)expected.push({kind:'fixed',actor:a,proof:'accept:courier',action:{kind:'accept',route:'courier'}});
      if(prepared&&token!==null)expected.push({kind:'fixed',actor:a,proof:'prepare:'+token,action:{kind:'prepare',route:'courier'}});
      if(worked&&water!==null)expected.push({kind:'fixed',actor:a,proof:'work:'+water.token,action:{kind:'work',route:'courier',mode:'original'}});
      if(publicRevision===1&&water!==null)expected.push({kind:'public',actor:a,proof:water.token,route:'courier',prior:0});
      if(witnessed)expected.push({kind:'fixed',actor:a,proof:'witness:minimum',action:{kind:'witness'}});
      const all=db.all('SELECT world_save,save_epoch,event_key,payload FROM main.'+journal+' ORDER BY seq',[]);
      const actual:string[]=[],facts:string[]=[];
      let observedBits=0;
      for(const row of all){
        if(row.world_save!==key[0]||row.save_epoch!==key[1]||typeof row.payload!=='string')return null;
        const e=JSON.parse(row.payload) as Event;
        if(e.actor!==a||row.event_key!==quote(e.kind,a,e.proof))return null;
        if(e.kind==='observation'){
          const bit=e.mark==='downstream'?1:e.mark==='intake'?2:0;
          if(!bit||(observedBits&bit)!==0||e.proof!==e.mark||!Array.isArray(e.sample)||e.sample.length!==2||
             !e.sample.every(n=>Number.isSafeInteger(n)&&n>=0)||e.mark==='intake'&&e.sample[0]<=0||
             row.payload!==JSON.stringify({kind:'observation',actor:a,proof:e.mark,mark:e.mark,sample:e.sample}))return null;
          observedBits|=bit;
        }else facts.push(row.payload);
        actual.push(quote(row.event_key,row.payload));
      }
      if(observedBits!==observed||facts.length!==expected.length||facts.some((part,i)=>part!==JSON.stringify(expected[i])))return null;
      const image=quote(actual,parcels.map(p=>[p.seq,p.phase]),waterBytes,headsAtActor);
      if(!selectedD2Phase(false,pin)||!selectedD2FileOwner(a,false)||actor(session)!==a||!entered(a)||!selectedD2Phase(false,pin))return null;
      return Object.freeze({actor:a,visit:1 as const,downstreamSeen:!!(observed&1),intakeSeen:!!(observed&2),
        accepted,parcel,returned:Object.freeze(returned),prepared,worked,witnessed,publicRevision,water,journal:Object.freeze(actual),image});
    }catch{return null;}
  }
  function acceptOriginalOwnD2(session:S):boolean {
    const before=readOriginalOwnD2(session);
    if(!before||before.accepted||!before.downstreamSeen||!before.intakeSeen||
       !verifiesOriginalCreekD2Invocation(db,session,before.actor,'accept-courier',false))return false;
    nativeEarlyChapter(session,Object.freeze({kind:'accept',route:'courier'}));
    return readOriginalOwnD2(session)?.accepted===true;
  }
  /** Only the original confirmed received postal source can fill this
   * missing preparation. No new packet, repeated receive or U operation. */
  function prepareOriginalOwnD2(session:S,seq:number):boolean {
    const before=readOriginalOwnD2(session);
    if(!before||before.parcel?.phase!=='received'||before.parcel.seq!==seq||before.water!==null||
       !verifiesOriginalCreekD2Invocation(db,session,before.actor,'post-receive',false))return false;
    if(before.prepared)return true;
    recordOwnNativeD2Receipt(session,seq);
    const after=readOriginalOwnD2(session);
    return !!after&&!!after.parcel&&after.parcel.seq===seq&&after.parcel.phase==='received'&&after.prepared&&after.water===null;
  }
  /** Journal-only recovery for the already actual selected U first winner.
   * Only the same exact request/source and same true current U actor may
   * fill either missing original work/public entry; no second water call. */
  function workOriginalOwnD2(session:S,requestId:string):boolean {
    const initial=readOriginalOwnD2(session),water=initial?.water;
    if(!initial||!water||water.requestId!==requestId||!initial.prepared||
       !verifiesOriginalCreekD2Invocation(db,session,initial.actor,'post-open-sluice',false,requestId))return false;
    const origin={kind:'d2-original-sluice',revision:water.revision,requestId} as const;
    if(!initial.worked)recordOwnNativeD2Commission(session,origin);
    const ready=readOriginalOwnD2(session);
    if(!ready?.worked||ready.water?.requestId!==requestId||ready.water.token!==water.token)return false;
    if(ready.publicRevision===1)return true;
    const a=ready.actor,source={kind:'public',actor:a,proof:water.token,route:'courier',prior:0} as const;
    if(earlyChapterInFlight)return false;
    earlyChapterInFlight=true;
    try{
      const selection=selectedD2Pin(session,a);
      const pin=host.pinOwnEarlyChapterAction?.(session,a,Object.freeze({...origin,terrainRevision:water.terrainRevision}));
      const receipt=originalNativeCourierCommission(a,origin);
      if(!selection||!pin||pin.visit!==1||!receipt||receipt.token!==water.token||
         !selectedD2Phase(false,selection)||!pin.current(false))return false;
      // Verify the original physically applied source from the old repair
      // reader before the final native-only checks inside the journal root.
      const observed=currentMinimumEvent(0);
      if(JSON.stringify(observed)!==JSON.stringify(source))return false;
      const prepare={kind:'fixed',actor:a,proof:'prepare:'+water.token,action:{kind:'prepare',route:'courier'}} as const;
      const work={kind:'fixed',actor:a,proof:'work:'+water.token,action:{kind:'work',route:'courier',mode:'original'}} as const;
      const exact=(inside:boolean)=>{
        if(!verifiesOriginalCreekD2Invocation(db,session,a,'post-open-sluice',inside,requestId)||
           !selectedD2Phase(inside,selection)||!selectedD2FileOwner(a,inside)||!pin.current(inside))return false;
        const winners=db.all(routeList.map(r=>"SELECT '"+r+"' AS route,save,epoch,actor,token FROM main."+minimumTable[r]).join(' UNION ALL '),[]);
        return winners.length===1&&winners[0]?.route==='courier'&&winners[0]?.save===key[0]&&winners[0]?.epoch===key[1]&&
          winners[0]?.actor===a&&winners[0]?.token===water.token&&originalNativeCourierCommission(a,origin)?.bytes===receipt.bytes&&
          durableD2Fixed(prepare)&&durableD2Fixed(work)&&pin.current(inside)&&
          verifiesOriginalCreekD2Invocation(db,session,a,'post-open-sluice',inside,requestId);
      };
      const completed=(s:Replay)=>s.chapter.public.minimumSupply&&s.chapter.public.publicRev===1&&
        sameMinimumSource(s,{actorId:a,eventId:water.token,route:'courier',revision:1});
      if(!exact(false)||actor(session)!==a||!entered(a)||!exact(false))return false;
      const committed=db.transaction(()=>{
        if(!exact(true))return false;
        const s=replay(new Map());
        if(s.chapter.public.minimumSupply||s.chapter.public.publicRev!==0||s.minimumSource!==null||
           s.fixed.players.get(a)?.work?.id!==work.proof||!exact(true))return false;
        if(!append(s,source)||!completed(s)||!exact(true))throw Error('Original selected D2 public journal must roll back');
        return true;
      });
      if(!committed||!exact(false))return false;
      const final=readOriginalOwnD2(session);
      return final?.worked===true&&final.publicRevision===1&&final.water?.requestId===requestId;
    }catch{return false;}
    finally{earlyChapterInFlight=false;}
  }
  /** Current original independent nursery meter, never F observation. */
  function witnessOriginalOwnD2(session:S):boolean {
    try{
      const b=readOriginalOwnD2(session);
      if(!b||!b.worked||b.publicRevision!==1||b.witnessed||!b.water||
         !verifiesOriginalCreekD2Invocation(db,session,b.actor,'witness-minimum',false))return false;
      const a=b.actor,selection=selectedD2Pin(session,a),meter=host.pinOwnMinimumWitness?.(session,a);
      if(!selection||!meter||meter.revision!==1)return false;
      const exactMeter=Object.freeze({revision:1,current:(inside:boolean)=>
        verifiesOriginalCreekD2Invocation(db,session,a,'witness-minimum',inside)&&selectedD2Phase(inside,selection)&&
        selectedD2FileOwner(a,inside)&&meter.current(inside)&&verifiesOriginalCreekD2Invocation(db,session,a,'witness-minimum',inside)});
      const own=()=>actor(session)===a&&entered(a)&&exactMeter.current(false);
      const completed=(s:Replay)=>s.fixed.players.get(a)?.witnessedWith==='witness:minimum'&&
        s.fixed.players.get(a)?.work?.id==='work:'+b.water!.token&&s.chapter.players.get(a)?.witnessedMinimum===true;
      if(!own())return false;
      nativeOwnWitness(a,'witness:minimum',exactMeter,own,completed);
      const final=readOriginalOwnD2(session);
      return final?.witnessed===true&&final.water?.requestId===b.water.requestId;
    }catch{return false;}
  }
  function state(s:Replay,a:string) {
    const m=s.fixed.players.get(a),marks=s.observations.get(a)??0;
    return {status:'own-creek-journal' as const, route:m?.route??null, conditions:{
      downstreamSeen:!!(marks&1),intakeSeen:!!(marks&2),prepared:!!m?.preparedWith,
      courierReclaimed:s.reclaimedCouriers.has(a),
      work:m?.work?.via??null,completed:!!m?.witnessedWith,
    }, partyRev:m?.partyRev??0, publicSupply:{revision:s.chapter.public.publicRev,restored:s.chapter.public.minimumSupply}};
  }
  const eligibleForPairedOrder=(s:Replay,p:Parameters<NativeCreekPairChapter<S>['canEnroll']>[0])=>{
    const live=host.bodyOf(p.actorId),me=s.fixed.players.get(p.actorId);
    return actor(p.session)===p.actorId&&live?.region==='creek-bay'&&live.mapVersion===MAP&&live.visit===p.visit&&
      !!me&&me.route===p.role&&me.party===null&&me.partyRev===p.expectedPartyRev&&
      me.preparedWith===null&&me.work===null&&me.witnessedWith===null;
  };
  const nativePairedChapter:NativeCreekPairChapter<S>|undefined=pairScope===undefined?undefined:{
    canEnroll(p) {return db.isTransactionActive?.()===true&&eligibleForPairedOrder(replay(),p);},
    enroll(token,roster,people) {
      if(pairScope===undefined||!verifiesNativeCreekPairRoot(token,db,pairScope,'enroll',roster.partyId))return null;
      const s=replay();
      const plans=people.map(p=>{
        if(!eligibleForPairedOrder(s,p))return null;
        return {actor:p.actorId,proof:'native-pair-opt:'+roster.partyId+':'+p.role+':'+p.expectedPartyRev,
          action:{kind:'party',partyId:roster.partyId,expectedPartyRev:p.expectedPartyRev} as const};
      });
      const first=plans[0],second=plans[1];
      if(!first||!second||first.actor===second.actor)return null;
      for(const p of [first,second]){
        if(!fixed(s,p.actor,p.proof,p.action,roster)||s.fixed.players.get(p.actor)?.party?.optInProofId!==p.proof)
          throw Error('Native Creek pair consent must roll back');
      }
      return [first.proof,second.proof];
    },
    release(token,roster,members) {
      if(pairScope===undefined||!verifiesNativeCreekPairRoot(token,db,pairScope,'release',roster.partyId))return false;
      const s=replay();
      for(const m of members){
        const live=s.fixed.players.get(m[0]);
        if(!live||m[3]===null||live.party?.id!==roster.partyId||live.party.optInProofId!==m[3]||
           live.partyRev!==m[2]+1||live.work!==null||live.witnessedWith!==null)return false;
      }
      for(const m of members){
        const expectedPartyRev=m[2]+1;
        if(!fixed(s,m[0],'native-pair-release:'+roster.partyId+':'+expectedPartyRev,
            {kind:'party',partyId:null,expectedPartyRev})||s.fixed.players.get(m[0])?.party!==null)
          throw Error('Native Creek pair release must roll back');
      }
      return true;
    },
    complete(token,submitter,done) {
      if(pairScope===undefined)return false;
      const owner=nativeCreekPairRootSubmitter(token,db,pairScope,done.partyId);
      const a=actor(submitter),water=nativeCreekPairRootWater(token,db,pairScope,done.partyId);
      if(!a||owner===null||a!==owner.actorId||water===null||done.fixedQuestId!==quest.id||done.members.length!==2||
         !done.members.some(m=>m.actorId===a)||done.members[0]?.actorId===done.members[1]?.actorId)return false;
      const s=replay(),pub=s.chapter.public;
      const commission=currentMinimumEvent(pub.publicRev-(pub.minimumSupply?1:0));
      if(commission===null||commission.proof!==water[0]||commission.prior+1!==water[1])return false;
      const source={actorId:commission.actor,eventId:commission.proof,route:commission.route,revision:commission.prior+1};
      if(pub.minimumSupply&&!sameMinimumSource(s,source))return false;
      for(const member of done.members){
        const p=member.contribution,me=s.fixed.players.get(member.actorId);
        if(!p||!me||!member.active||!member.eligible||p.mode!=='equivalent'||me.route!==p.route||
           me.party?.id!==done.partyId||me.party.optInProofId!==p.optInProofId||me.work!==null||me.witnessedWith!==null||
           (me.preparedWith!==null&&me.preparedWith!==p.preparationProofId))return false;
        const prep=readOwnRoomEvidence(member.actorId,p.route,'prepare'),work=readOwnRoomEvidence(member.actorId,p.route,'work');
        if(!prep||!work||work.mode!==p.mode||p.preparationProofId!=='prepare:'+prep.eventId||
           p.workProofId!=='work:'+work.eventId)return false;
      }
      const sameSubmittingVisit=()=>actor(submitter)===a&&host.bodyOf(a)?.visit===owner.visit&&
        actor(submitter)===a&&verifiesNativeCreekPairRoot(token,db,pairScope,'complete',done.partyId);
      // The physical outbox and the C1 event must have exactly the same
      // native submitter and visit. No changed seat or split credit.
      if(!sameSubmittingVisit())return false;
      if(!pub.minimumSupply&&!append(s,commission))throw Error('Native Creek pair minimum must roll back');
      for(const m of done.members){
        if(s.fixed.players.get(m.actorId)?.preparedWith!==null)continue;
        const p=m.contribution!;
        if(!fixed(s,m.actorId,p.preparationProofId,{kind:'prepare',route:p.route}))
          throw Error('Native Creek pair preparation must roll back');
      }
      const work={kind:'team-work',partyId:done.partyId,eventId:done.eventId,membershipRev:done.membershipRev} as const;
      if(!fixed(s,a,'team:'+done.eventId,work,undefined,done)||
         done.members.some(m=>{
           const n=s.fixed.players.get(m.actorId)?.work;
           return n?.via!=='team'||n.id!==m.contribution?.workProofId;
         })||!sameSubmittingVisit())
        throw Error('Native Creek pair C1 receipt must roll back');
      return true;
    },
    confirmed(a,done) {
      if(db.isTransactionActive?.()!==false||done.fixedQuestId!==quest.id||done.members.length!==2||
         !done.members.some(m=>m.actorId===a))return false;
      const action={kind:'team-work',partyId:done.partyId,eventId:done.eventId,membershipRev:done.membershipRev} as const;
      const proof='team:'+done.eventId;
      const own=db.get('SELECT payload FROM r2_creek_chapter_events_v1 WHERE world_save=? AND save_epoch=? AND event_key=?',
        [...key,quote('fixed',a,proof)]);
      if(own?.payload!==JSON.stringify({kind:'fixed',actor:a,proof,action,completion:done}))return false;
      const s=replay();
      return s.fixed.appliedTeamEvents.get(JSON.stringify([done.partyId,done.eventId]))==='credited'&&
        done.members.every(m=>{
          const w=s.fixed.players.get(m.actorId)?.work;
          return m.contribution!==undefined&&w?.id===m.contribution.workProofId&&w.via==='team';
        })&&db.isTransactionActive?.()===false;
    },
  };
  return Object.freeze({
    ...(nativePairedChapter===undefined?{}:{nativePairedChapter:Object.freeze(nativePairedChapter)}),
    registration:FORMAL_CREEK_REGISTRATION,
    // New selected private D2 driver only. Every operation self-pins the
    // genuine selected native file, owner and first visit, independently of
    // the old generic chapter API. No operation is attached to the old phone.
    readOriginalOwnD2,acceptOriginalOwnD2,prepareOriginalOwnD2,workOriginalOwnD2,witnessOriginalOwnD2,
    currentRoute:(session:S)=>currentRoute(session),
    ecologyTransferStillOwned:(session:S)=>currentRoute(session,true)==='ecology',
    ownHandoff(session:S) {
      if(isOriginalFormalD2SelectedRaw(db))return null;
      // Only return committed work, never an ambient caller's savepoint.
      return handoff(session,false);
    },
    /** Recheck the already committed personal witness in the transfer's
     * root transaction, before changing the active body or the visit. */
    verifiesDeparture(session:S,expected:NonNullable<ReturnType<typeof handoff>>){
      if(isOriginalFormalD2SelectedRaw(db))return false;
      const current=handoff(session,true);
      return !!current&&current.key===expected.key&&current.route===expected.route&&current.work===expected.work;
    },
    readOwn(session:S){const a=actor(session);return a?state(replay(),a):deny('no-active-owner');},
    readOwnCommittedNative(session:S) {
      const unavailable=()=>deny('creek-journal-read-unavailable');
      try {
        if(db.isTransactionActive?.()!==false)return unavailable();
        const a=actor(session);
        if(!a)return deny('no-active-owner');
        const current=host.pinOwnStandaloneJournalRead?.(session,a);
        if(!current)return unavailable();
        // All provider callbacks were above. Failures never masquerade as a
        // new player's empty journal, and a genuine empty journal still is empty.
        const exact=()=>db.isTransactionActive?.()===false&&current()&&
          exactC1RecoverySchema()&&trusted()&&current();
        if(!exact())return unavailable();
        const saved=replay(new Map());
        return exact()?state(saved,a):unavailable();
      }catch{return unavailable();}
    },
    /** Pure exact original own observation receipt for the separately
     * selected first WEST C1 carrier. No new observation, proof or grant. */
    readOwnCommittedEarlyObservation(session:S,mark:'downstream'|'intake'){
      try {
        if((mark!=='downstream'&&mark!=='intake')||db.isTransactionActive?.()!==false||
            readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
        const a=actor(session);
        if(!a||!entered(a))return null;
        const current=host.pinOwnStandaloneJournalRead?.(session,a);
        if(!current||!current())return null;
        const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version,
          schemaVersion=db.get('PRAGMA main.schema_version',[])?.schema_version,
          changes=db.get('SELECT total_changes() AS n',[])?.n;
        const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
        if(!integer(dataVersion)||!integer(schemaVersion)||!integer(changes))return null;
        const exact=()=>db.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&current()&&
          exactC1RecoverySchema()&&trusted()&&current()&&
          db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
          db.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion&&
          db.get('SELECT total_changes() AS n',[])?.n===changes&&
          db.isTransactionActive?.()===false&&readOriginalNodeSqliteNativeTransactionActive(db)===false;
        if(!exact())return null;
        const saved=replay(new Map()),bit=mark==='downstream'?1:2,
          seen=((saved.observations.get(a)??0)&bit)!==0;
        const rows=db.all('SELECT payload FROM main.'+journal+' WHERE '+where+' AND event_key=? LIMIT 2',
          [...key,quote('observation',a,mark)]);
        const still=()=>actor(session)===a&&entered(a)&&exact();
        if(rows.length===0)return !seen&&still()?Object.freeze({status:'absent' as const}):null;
        if(rows.length!==1||!seen||typeof rows[0]?.payload!=='string')return null;
        const raw=rows[0].payload,o=JSON.parse(raw) as Event;
        if(o.kind!=='observation'||o.actor!==a||o.proof!==mark||o.mark!==mark||
            !Array.isArray(o.sample)||o.sample.length!==2)return null;
        const n0=o.sample[0],n1=o.sample[1];
        if(typeof n0!=='number'||typeof n1!=='number'||!Number.isSafeInteger(n0)||!Number.isSafeInteger(n1)||
            n0<0||n1<0||(mark==='intake'&&n0<=0))return null;
        const sample=Object.freeze([n0,n1] as const);
        if(raw!==JSON.stringify({kind:'observation',actor:a,proof:mark,mark,sample})||!still())return null;
        return Object.freeze({status:'recorded' as const,sample});
      }catch{return null;}
    },
    reclaimCourier(session:S,seq:number){
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      if(!Number.isSafeInteger(seq)||seq<=0)return deny('need-original-consignment');
      if(host.pinOwnOriginalCourierReclaim)return reclaimOwnOriginalCourier(session,seq);
      try {
        if(db.isTransactionActive?.()!==false)return deny('reclaim-requires-own-transaction');
        const result=db.transaction(()=>{
          const a=actor(session);
          if(db.isTransactionActive?.()!==true||!a||!entered(a)||!roomPos(a))return deny('no-active-courier');
          const s=replay(),proof='d2-formal:'+seq;
          if(!canReclaim(s,a,seq))return deny('courier-work-or-party-locked');
          const receipt=host.ownCommittedWork(a,'courier','prepare');
          if(!receipt||receipt.actorId!==a||!same(receipt.scope)||receipt.eventId!==proof||
             receipt.route!=='courier'||receipt.stage!=='prepare'||receipt.applied!==true||
             receipt.kind!=='seal-picked-up'||receipt.mode!=='original')return deny('need-original-received-mail');
          if(host.reclaimReceivedMail?.(session,a,seq)!==true)return deny('cannot-reclaim-at-sluice');
          // From here any failure must abort the physical transfer too.
          if(!append(s,{kind:'reclaim-courier',actor:a,proof,seq})||actor(session)!==a||
             db.isTransactionActive?.()!==true)throw Error('D2 reclaim must roll back');
          return {status:'return-original-at-intake' as const,consignmentSeq:seq};
        });
        return db.isTransactionActive?.()===false?result:deny('recheck-own-post');
      }catch{return deny('recheck-own-post');}
    },
    // Server-only basis for the party service to bind verified contributors
    // at physical completion; do not expose these proof IDs in player UI.
    ownParticipationBasis(session:S) {
      const a=actor(session);if(!a)return null;
      const me=replay().fixed.players.get(a);
      return me?.party&&me.preparedWith?{actorId:a,partyId:me.party.id,route:me.route,
        optInProofId:me.party.optInProofId,preparationProofId:me.preparedWith}:null;
    },
    // Called only by normal room handlers or the canonical room outbox.
    // Through the network expose normal actions, never raw proof objects.
    observe(session:S,mark:'downstream'|'intake') {
      if(isOriginalFormalD2SelectedRaw(db)){
        const a=actor(session);
        if(!a||!selectedD2FileOwner(a,false)||!verifiesOriginalCreekD2Observation(db,session,a,mark,false))
          return deny('selected-original-d2-only');
      }
      if(host.pinOwnEarlyChapterAction){
        if(mark!=='downstream'&&mark!=='intake')return deny('go-to-different-wet-inlet');
        return nativeEarlyChapter(session,Object.freeze({kind:'observe',mark}));
      }
      const a=actor(session);if(!a||!entered(a))return deny('walk-through-lin-edge');
      const p=roomPos(a),g=gauges();
      if(!p||!g)return deny('no-safe-observation');
      if(mark==='downstream') {
        if(!near(p,publicNode('fork-bay'),2.5))return deny('go-to-dry-fork-lookout');
      }else if(mark!=='intake'||g.inlet<=0||!near(p,CREEK_BAY_GRAYBOX.water.inlet.at,3))return deny('go-to-different-wet-inlet');
      return db.transaction(()=>{const s=replay();return ((s.observations.get(a)??0)&(mark==='downstream'?1:2))||append(s,{kind:'observation',actor:a,proof:mark,mark,
        sample:mark==='downstream'?[g.homes,g.nursery]:[g.inlet,g.split]})?state(s,a):deny('unverified-observation');});
    },
    accept(session:S,route:R2Ch01Route){
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      if(host.pinOwnEarlyChapterAction){
        if(!routeOf(route))return deny('no-own-entrance-or-route');
        return nativeEarlyChapter(session,Object.freeze({kind:'accept',route}));
      }
      const a=actor(session);if(!a||!entered(a)||!routeOf(route))return deny('no-own-entrance-or-route');
      const p=roomPos(a),r=CREEK_BAY_GRAYBOX.water.routes.find(x=>x.id===route);
      if(!p||!r||!near(p,publicNode(r.start),2.5))return deny('go-to-route-work-desk');
      return db.transaction(()=>{const s=replay();return s.observations.get(a)===3&&fixed(s,a,'accept:'+route,{kind:'accept',route})
        ?state(s,a):deny('observe-both-sides-or-route-locked');});
    },
    switchUnstartedRoute(session:S,route:R2Ch01Route,requestId:string){
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      if(host.ownNativeSwitchAccess&&host.pinOwnEarlyChapterAction){
        if(!routeOf(route)||!validId(requestId))return deny('no-own-route-to-switch');
        return nativeSwitchUnstartedRoute(session,route,requestId);
      }
      const a=actor(session),p=a?roomPos(a):null;
      if(!a||!p||!entered(a)||!routeOf(route)||!validId(requestId))return deny('no-own-route-to-switch');
      const target=CREEK_BAY_GRAYBOX.water.routes.find(x=>x.id===route);
      if(!target||!near(p,publicNode(target.start),2.5))return deny('go-to-new-route-work-desk');
      const startedOutermost=db.isTransactionActive?.()===false;
      let checkedD1Switch=false;
      const result=db.transaction(()=>{
        const s=replay(),old=s.fixed.players.get(a);
        if(!old||s.observations.get(a)!==3||host.routeChangeIsClear?.(a,old.route,route)!==true)
          return deny('return-held-work-or-finish-before-switching');
        if(old.route===route)return state(s,a);
        const leavingUnpreparedD1=old.route==='repair'&&!old.preparedWith&&!old.work;
        if(leavingUnpreparedD1){
          if(!startedOutermost)return deny('d1-route-change-requires-own-transaction');
          const original=readOriginalD1Commit(a);
          if(!original||actor(session)!==a||db.isTransactionActive?.()!==true)return deny('recheck-own-d1-room-ledger');
          if(original.committed)return deny('read-own-committed-d1-work-before-switching');
        }
        if(!fixed(s,a,'choose-new-route:'+requestId,{kind:'switch-unstarted',route}))
          return deny('own-preparation-or-team-already-started');
        if(leavingUnpreparedD1){
          if(actor(session)!==a||db.isTransactionActive?.()!==true)throw Error('D1 route change must roll back');
          checkedD1Switch=true;
        }
        return state(s,a);
      });
      return checkedD1Switch&&db.isTransactionActive?.()!==false?deny('recheck-own-d1-room-ledger'):result;
    },
    workFromRoom(session:S,stage:Stage,preparedAt?:string|CreekOriginalD2Receive|CreekOriginalD3Survey,
        installedAt?:number|CreekOriginalD2Sluice|CreekOriginalD3Spill){
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      if(stage==='prepare'&&host.pinOwnEarlyChapterAction){
        if(typeof preparedAt==='string')return recordOwnNativeD1Fit(session,preparedAt);
        if(preparedAt?.kind==='d2-original-receive')return recordOwnNativeD2Receipt(session,preparedAt.seq);
        if(preparedAt?.kind==='d3-original-survey'&&pair===undefined){
          const ownSurvey=recordOwnNativeD3Survey(session,preparedAt);
          if(ownSurvey!==null)return ownSurvey;
        }
      }
      if(stage==='work'&&installedAt!==undefined&&host.pinOwnEarlyChapterAction){
        if(typeof installedAt==='number'){
          const ownWork=ownNativeD1InstallJournal(session,installedAt);
          if(ownWork!==null)return ownWork;
        }else if(installedAt.kind==='d2-original-sluice')return recordOwnNativeD2Commission(session,installedAt);
        else if(pair===undefined){
          const ownWork=recordOwnNativeD3Spill(session,installedAt);
          if(ownWork!==null)return ownWork;
        }
      }
      const a=actor(session);if(!a||(stage!=='prepare'&&stage!=='work'))return deny('no-active-owner');
      // Never seek the additional two-fact recovery inside a caller's savepoint.
      if(stage==='work'&&db.isTransactionActive?.()===false){
        const lateD2=recoverIdleSignedD2Work(session,a);
        if(lateD2!==null)return lateD2;
        const lateD3=recoverIdleSignedD3Work(session,a);
        if(lateD3!==null)return lateD3;
      }
      const rootAtEntry=db.isTransactionActive?.()===false;
      const startedOutermost=stage==='work'&&rootAtEntry;
      // A truly idle no-winner original D2 preparation, not a caller's
      // staged absence, and not the explicit station-bound receive path.
      if(stage==='prepare'&&preparedAt===undefined&&installedAt===undefined&&rootAtEntry&&
         pair===undefined&&host.pinOwnD2JournalRetry!==undefined){
        const own=ownNativeD2PreWaterPreparationRetry(session,a);
        if(own!==null)return own;
      }
      // A repeated same-revision D3 bank read does not mint another survey.
      // Recover a first missing preparation only from the true still-hot
      // original native survey, not an old row or a caller's savepoint.
      if(stage==='prepare'&&preparedAt===undefined&&installedAt===undefined&&rootAtEntry&&pair===undefined&&
         host.pinOwnD3JournalRetry!==undefined){
        const own=ownNativeD3SameFramePreparationRetry(session,a);
        if(own!==null)return own;
      }
      const preparedD1Retry=stage==='work'&&preparedAt===undefined&&installedAt===undefined&&
        pair===undefined&&host.pinOwnD1JournalRetry!==undefined;
      if(preparedD1Retry&&rootAtEntry){
        const own=ownNativePreparedD1JournalRetry(session,a);
        if(own!==null)return own;
      }
      const preparedD2Retry=stage==='work'&&preparedAt===undefined&&installedAt===undefined&&
        pair===undefined&&host.pinOwnD2JournalRetry!==undefined;
      if(preparedD2Retry&&rootAtEntry){
        const own=ownNativePreparedD2JournalRetry(session,a);
        if(own!==null)return own;
      }
      const preparedD3Retry=stage==='work'&&preparedAt===undefined&&installedAt===undefined&&
        pair===undefined&&host.pinOwnD3JournalRetry!==undefined;
      if(preparedD3Retry&&rootAtEntry){
        const missing=ownNativeMissingD3FirstFlowJournalRetry(session,a);
        if(missing!==null)return missing;
        const own=ownNativePreparedD3JournalRetry(session,a);
        if(own!==null)return own;
      }
      let reconciledD1=false,checkedReboundD1=false,checkedFilter=false;
      const record=()=>db.transaction(()=>{
        const s=replay(),m=s.fixed.players.get(a);if(!m)return deny('accept-first');
        const e=readOwnRoomEvidence(a,m.route,stage);
        if(!e)return deny('real-route-action-not-committed');
        if(pair!==undefined&&e.mode==='equivalent'&&(m.route==='repair'||m.route==='ecology')){
          const disposition=pair.workRoute(session,m.route,e.eventId);
          if(disposition==='unknown'||(disposition==='deferred-for-pair'&&
             (stage==='work'||(m.preparedWith!==null&&m.preparedWith!=='prepare:'+e.eventId))))
            return deny('own-native-pair-needs-confirmation');
        }
        if(m.route==='repair'&&e.mode==='equivalent'&&nativeD1FilterId(e.eventId)){
          const installed=e.eventId,prepared='prepare:'+installed,worked='work:'+installed;
          const known=s.reboundD1FilterWork.get(a);
          // A prior mismatched work event stays in history, but is not a successful recovery receipt.
          if(known||(m.preparedWith!==prepared&&(m.preparedWith!==null||m.work!==null))){
            checkedFilter=true;
            if(!rootAtEntry)return deny('recheck-own-d1-filter-ledger');
            if(known){
              const work=m.work;
              if(known.installed!==installed||m.preparedWith!==prepared||!work||work.id!==worked||
                 work.mode!=='equivalent'||work.via!=='self')return deny('recheck-own-d1-filter-ledger');
              const c=currentD1FilterSources(session,a,known.refunded,installed);
              return c&&c.eventId===known.commission&&sameMinimumSource(s,c)?state(s,a):deny('recheck-own-d1-filter-ledger');
            }
            const old=m.preparedWith,refunded=old?.startsWith('prepare:')?old.slice(8):'';
            if(!replaceableD1Preparation(s,a,refunded))return deny('recheck-own-d1-filter-ledger');
            const c=currentD1FilterSources(session,a,refunded,installed);
            if(!c)return deny('recheck-own-d1-filter-ledger');
            if(!recordPost(s)||!sameMinimumSource(s,c))throw Error('Cannot confirm the filter water source');
            // Both ports have proof only after B physically exists. The normal prepare-first
            // caller and an explicit work-journal retry must therefore reach this same row.
            const event={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'repair',mode:'equivalent'},
              rebindsRefundedD1ToFilter:{refunded,commission:c.eventId}} as const;
            if(!append(s,event)||s.fixed.players.get(a)?.preparedWith!==prepared||s.fixed.players.get(a)?.work?.id!==worked||
               db.get('SELECT payload FROM r2_creek_chapter_events_v1 WHERE world_save=? AND save_epoch=? AND event_key=?',
                 [...key,quote('fixed',a,worked)])?.payload!==JSON.stringify(event)||
               actor(session)!==a||db.isTransactionActive?.()!==true)throw Error('D1 filter journal work must roll back');
            return state(s,a);
          }
        }
        if(stage==='work'&&m.route==='repair'&&e.mode==='original'){
          const installed=e.eventId,prepared='prepare:'+installed,worked='work:'+installed;
          const known=s.reboundD1Work.get(a);
          if(known?.installed===installed){
            checkedReboundD1=true;
            return startedOutermost&&m.preparedWith===prepared&&m.work?.id===worked&&
              canReadReboundD1Sources(session,a,known.refunded,installed)?state(s,a):deny('recheck-own-d1-room-ledger');
          }
          if(m.preparedWith!==null&&m.preparedWith!==prepared&&m.work===null){
            checkedReboundD1=true;
            const old=m.preparedWith,refunded=old.startsWith('prepare:')?old.slice(8):'';
            if(!startedOutermost||!replaceableD1Preparation(s,a,refunded)||
               !canReadReboundD1Sources(session,a,refunded,installed))return deny('recheck-own-d1-room-ledger');
            const event={kind:'fixed',actor:a,proof:worked,action:{kind:'work',route:'repair',mode:'original'},
              replacesRefundedD1:refunded} as const;
            if(!append(s,event)||s.fixed.players.get(a)?.preparedWith!==prepared||s.fixed.players.get(a)?.work?.id!==worked||
               db.get('SELECT payload FROM r2_creek_chapter_events_v1 WHERE world_save=? AND save_epoch=? AND event_key=?',
                 [...key,quote('fixed',a,worked)])?.payload!==JSON.stringify(event)||
               actor(session)!==a||db.isTransactionActive?.()!==true)throw Error('Rebound D1 journal work must roll back');
            return state(s,a);
          }
          // A matching native prepared retry must not fall through to the
          // generic staged success if its own committed proof was unavailable.
          if(preparedD1Retry&&m.preparedWith===prepared&&m.work===null&&nativeD1Id(installed)&&
             !s.reboundD1Work.has(a)&&!s.reboundD1FilterWork.has(a))
            return deny(startedOutermost?'recheck-own-d1-room-ledger':'d1-recovery-requires-own-transaction');
        }
        if(stage==='work'&&m.route==='repair'&&e.mode==='original'&&!m.preparedWith){
          // A real installation can outlive a missed C1 prepare write. Import
          // both original proofs from this one order, never a second room action.
          if(!startedOutermost)return deny('d1-recovery-requires-own-transaction');
          const personal=s.chapter.players.get(a);
          if(m.work||m.witnessedWith||personal?.preparedRoutes.length||personal?.contributedRoutes.length||
             personal?.witnessedMinimum||personal?.firstRewardIntentKey)return deny('recheck-own-d1-room-ledger');
          const original=readOriginalD1Commit(a);
          if(!original?.committed||original.orderId!==e.eventId)return deny('need-same-own-original-d1-order');
          const prep=readOwnRoomEvidence(a,'repair','prepare');
          if(prep?.mode!=='original'||prep.eventId!==original.orderId||actor(session)!==a||
             db.isTransactionActive?.()!==true)return deny('need-same-own-original-d1-order');
          const prepared='prepare:'+original.orderId,worked='work:'+original.orderId;
          if(!fixed(s,a,prepared,{kind:'prepare',route:'repair'})||s.fixed.players.get(a)?.preparedWith!==prepared||
             !fixed(s,a,worked,{kind:'work',route:'repair',mode:'original'})||s.fixed.players.get(a)?.work?.id!==worked||
             actor(session)!==a||db.isTransactionActive?.()!==true)throw Error('D1 journal recovery must roll back');
          reconciledD1=true;
          return state(s,a);
        }
        // A matching original D2 retry without its own committed proof
        // cannot report the generic savepoint as the first completed work.
        if(preparedD2Retry&&m.route==='courier'&&e.mode==='original'&&m.work===null&&
           nativeMinimumId('courier',e.eventId)&&m.preparedWith==='prepare:'+e.eventId)
          return deny('recheck-own-d2-original-water-work');
        // Distinct original D3 history only; do not rebind the earlier legal
        // survey or consume the separate signed-late recovery here.
        if(preparedD3Retry&&m.route==='ecology'&&e.mode==='original'&&m.work===null&&
           nativeMinimumId('ecology',e.eventId)&&m.preparedWith==='prepare:'+e.eventId)
          return deny('recheck-own-d3-original-water-work');
        if(e.mode==='equivalent'&&!recordPost(s))return deny('no-real-maintenance-baseline');
        const action:R2FixedAction=stage==='prepare'?{kind:'prepare',route:m.route}:{kind:'work',route:m.route,mode:e.mode};
        return fixed(s,a,stage+':'+e.eventId,action)?state(s,a):deny('preparation-or-current-work-required');
      });
      try{
        const result=record();
        if(checkedFilter)
          return db.isTransactionActive?.()===false&&actor(session)===a&&db.isTransactionActive?.()===false
            ?result:deny('recheck-own-d1-filter-ledger');
        if(checkedReboundD1)
          return db.isTransactionActive?.()===false&&actor(session)===a&&db.isTransactionActive?.()===false
            ?result:deny('recheck-own-d1-room-ledger');
        return reconciledD1&&db.isTransactionActive?.()!==false?deny('recheck-own-d1-room-ledger'):result;
      }catch(e){
        if(checkedFilter)return deny('recheck-own-d1-filter-ledger');
        if(checkedReboundD1)return deny('recheck-own-d1-room-ledger');
        throw e;
      }
    },
    syncMinimumFromRoom(){
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      return db.transaction(()=>{const s=replay();return recordPost(s)?{status:'actual-water-journal' as const,revision:s.chapter.public.publicRev}
        :deny('no-committed-water-with-live-recipients');});
    },
    ownPartyChoice(session:S,join:boolean,expectedPartyRev:number){
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      if(pair!==undefined)return deny('use-original-native-pair-consent');
      const a=actor(session);if(!a||typeof join!=='boolean'||!Number.isSafeInteger(expectedPartyRev)||expectedPartyRev<0)return deny('no-active-owner');
      return db.transaction(()=>{
        const s=replay(), roster=join?host.partyFor(a):null, partyId=roster?.partyId??null;
        if(join&&(!roster||!partyId))return deny('live-party-not-found');
        const action={kind:'party',partyId,expectedPartyRev} as const;
        return fixed(s,a,quote('party',expectedPartyRev,partyId),action,roster??undefined)?state(s,a):deny('party-revision-or-consent');
      });
    },
    ownTeamWorkFromRoom(session:S,eventId:string) {
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      if(pair!==undefined)return deny('use-original-native-pair-completion');
      try {
        if(db.isTransactionActive?.()!==false||!validId(eventId))return deny('no-active-owner');
        const a=actor(session);if(!a)return deny('no-active-owner');
        const body=host.bodyOf(a),visit=body?.visit;
        if(body?.region!=='creek-bay'||body.mapVersion!==MAP||
           typeof visit!=='number'||!Number.isSafeInteger(visit)||visit<1)return deny('no-active-owner');
        const sameVisit=(active:boolean)=>{
          if(db.isTransactionActive?.()!==active||actor(session)!==a)return false;
          const now=host.bodyOf(a);
          return now?.region==='creek-bay'&&now.mapVersion===MAP&&now.visit===visit&&
            db.isTransactionActive?.()===active;
        };
        const answer=db.transaction(()=>{
          if(!sameVisit(true))return deny('recheck-own-team-work');
          const s=replay(),draft=host.partyCompletion(eventId);
          if(!draft||draft.eventId!==eventId||draft.fixedQuestId!==quest.id)return deny('no-completion-snapshot');
          const c=captureR2FixedCompletion(draft);
          const action={kind:'team-work',partyId:c.partyId,eventId,membershipRev:c.membershipRev} as const;
          const e={kind:'fixed',actor:a,proof:'team:'+eventId,action,completion:c} as const;
          const prior=db.get('SELECT payload FROM r2_creek_chapter_events_v1 WHERE world_save=? AND save_epoch=? AND event_key=?',
            [...key,quote('fixed',a,e.proof)]);
          if(prior!==undefined)return prior.payload===JSON.stringify(e)?state(s,a):deny('no-completion-snapshot');

          const receipts=new Set<string>();
          for(const member of c.members){
            const p=member.contribution;
            if(p===undefined)continue;
            if(!p||!validId(p.workProofId)||receipts.has(p.workProofId))return deny('no-distinct-team-work');
            receipts.add(p.workProofId);
          }

          // Evaluate only in a scratch replay. An unproven team request cannot
          // record public water before we know who actually has personal work.
          const staged={...s};
          let publicEvent:Extract<Event,{kind:'public'}>|null=null;
          if(c.members.some(m=>m.contribution?.mode==='equivalent')){
            const pub=staged.chapter.public;
            const source=currentMinimumEvent(pub.publicRev-(pub.minimumSupply?1:0));
            if(source===null)return deny('no-real-maintenance-baseline');
            if(pub.minimumSupply){
              if(!sameMinimumSource(staged,{actorId:source.actor,eventId:source.proof,route:source.route,
                  revision:source.prior+1}))return deny('no-real-maintenance-baseline');
            }else{
              if(!project(staged,source))return deny('no-real-maintenance-baseline');
              publicEvent=source;
            }
          }
          if(!project(staged,e))return deny('no-eligible-team-contribution');
          let proven=0;
          for(const member of c.members){
            const p=member.contribution,old=s.fixed.players.get(member.actorId);
            const next=staged.fixed.players.get(member.actorId);
            if(!p||old?.work||next?.work?.via!=='team')continue;
            const prepared=readOwnRoomEvidence(member.actorId,p.route,'prepare');
            const worked=readOwnRoomEvidence(member.actorId,p.route,'work');
            if(!prepared||!worked||worked.mode!==p.mode||p.preparationProofId!=='prepare:'+prepared.eventId||
               p.workProofId!=='work:'+worked.eventId)return deny('no-native-own-team-work');
            proven++;
          }
          if(proven===0||!sameVisit(true))return deny('no-native-own-team-work');
          if((publicEvent!==null&&!append(s,publicEvent))||!append(s,e)||!sameVisit(true))
            throw Error('Creek team journal must roll back');
          return state(s,a);
        });
        return sameVisit(false)?answer:deny('recheck-own-team-work');
      } catch {return deny('recheck-own-team-work');}
    },
    witness(session:S){
      if(isOriginalFormalD2SelectedRaw(db))return deny('selected-original-d2-only');
      try {
        if(db.isTransactionActive?.()!==false)return deny('witness-requires-own-transaction');
        const a=actor(session);if(!a)return deny('no-active-owner');
        const proof='witness:minimum';
        const beforeOrAfterCommit=()=>db.isTransactionActive?.()===false&&actor(session)===a&&db.isTransactionActive?.()===false;
        const insideOwnCommit=()=>db.isTransactionActive?.()===true&&actor(session)===a&&db.isTransactionActive?.()===true;
        const completed=(s:Replay)=>{
          const me=s.fixed.players.get(a);
          return me?.witnessedWith===proof&&!!me.work&&s.chapter.players.get(a)?.witnessedMinimum===true;
        };
        // The existing unique key is only a replay hint. A request from
        // elsewhere need not replay the full journal unless this own key exists.
        if(!beforeOrAfterCommit())return deny('recheck-own-witness');
        const known=db.get('SELECT 1 FROM r2_creek_chapter_events_v1 WHERE world_save=? AND save_epoch=? AND event_key=?',
          [...key,quote('fixed',a,proof)]);
        if(known!==undefined){
          const previous=replay();
          return completed(previous)&&beforeOrAfterCommit()?state(previous,a):deny('recheck-own-witness');
        }

        if(host.pinOwnMinimumWitness){
          const meter=host.pinOwnMinimumWitness(session,a);
          return meter?nativeOwnWitness(a,proof,meter,beforeOrAfterCommit,completed):deny('visit-working-downstream-meter');
        }
        const atWorkingMeter=()=>{
          const p=roomPos(a);
          return !!p&&near(p,CREEK_BAY_GRAYBOX.water.recipients[1]!.at,4)&&witnessedWater(true);
        };
        if(!atWorkingMeter())return deny('visit-working-downstream-meter');
        if(!beforeOrAfterCommit())return deny('recheck-own-witness');
        const result=db.transaction(()=>{
          if(!insideOwnCommit())return deny('recheck-own-witness');
          const s=replay();
          // Another real invocation may already have committed after the read.
          if(completed(s))return state(s,a);
          if(!s.fixed.players.get(a)?.work)return deny('own-work-or-live-water-missing');
          if(!atWorkingMeter())return deny('visit-working-downstream-meter');
          if(!insideOwnCommit())return deny('recheck-own-witness');
          if(!recordPost(s))return deny('own-work-or-live-water-missing');
          if(!atWorkingMeter()||!insideOwnCommit()||!fixed(s,a,proof,{kind:'witness'})||
             !completed(s)||!insideOwnCommit())throw Error('Creek witness must roll back');
          return state(s,a);
        });
        // A failure or stale visit after COMMIT is resolved by reading again,
        // not by repeating work, moving the player, or granting an award.
        return beforeOrAfterCommit()?result:deny('recheck-own-witness');
      }catch{return deny('recheck-own-witness');}
    },
  });
}
