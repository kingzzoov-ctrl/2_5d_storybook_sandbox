/** Normal D2 personal custody in the already-opened formal room. This never
 * operates water, adds inventory items, accepts a preview receipt or owns C1. */
import { hasOriginalNodeSqliteAdapter,isOriginalFormalD2NativeRaw,isOriginalFormalD2SelectedRaw,
  originalFormalClaimIsCurrent,readOriginalNodeSqliteNativeTransactionActive,
  type FormalOriginalFileProof,type SqlConnection } from '../db/driver.sqlite.ts';
import { ORIGINAL_CREEK_OWN_D2_POST } from '../../../shared/types/r2_original_creek_own_d2_post.ts';
import { hasOriginalCreekFirstWaterSchema } from './r2_creek_repair_room.ts';
import { isActualOriginalSelectedD2PostAuthority,isActualOriginalSelectedD2PostInvocation } from '../net/r2_lowlands_runtime.ts';
import type { CreekActionEvidence, CreekPublicCommission } from '../quests/r2_creek_bay_chapter.ts';
import type { WorldSim } from './world_sim.ts';
import { FluidKind } from '../world/fluid.ts';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP, readCreekBayHydraulicGauges } from '../world/chapters/creek_bay_hydraulics.ts';
import { CREEK_POST_STATIONS, CREEK_POST_STATIONS_VERSION,
  planFormalCreekPostStations, type CreekPostStation } from '../world/chapters/creek_bay_post_stations.ts';

type Scope=Readonly<{worldNamespace:'storybook-r2'; contentRevision:'r2-region-content-set@1';
  worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP}>;
type Body={actorId:string;scope:Scope};
type Phase='sealed'|'stamped'|'received'|'returned';
export type CreekPostValveProof=Readonly<{scope:Scope;actorId:string;seq:number;eventId:string;
  kind:'own-stamped-spare-at-sluice';stationVersion:typeof CREEK_POST_STATIONS_VERSION}>;
export interface CreekPostAuthority<S>{
  /** Only the approved, already open physical room and its very SQL connection. */
  opened():Readonly<{db:SqlConnection;scope:Scope;world:WorldSim}>|null;
  seatOf(session:S):Body|null;
  ownCourierAccepted(actor:string):boolean;
  /** The world's explicit functional installation switch; never from the player. */
  installationApproved():boolean;
  latestMinimumCommission?():CreekPublicCommission|null;
  /** Same active session, room and actual water-work authority as the first
   * opening; absent authority fails closed only for the uncommissioned route. */
  canBeginCourierCommission?(session:S,actorId:string):boolean;
  /** Original formal host only. Returns a captured native root/body/current
   * intake-foot check that is pure inside and outside its real transaction. */
  pinOriginalIntakeReturn?(session:S,actorId:string):((inside:boolean)=>boolean)|null;
  /** Original formal U compensation only. This is still the old independent,
   * affirmative revocation plus complete same-original own/team outbox gate. */
  authorizeOriginalSluiceReclaim?(session:S,actorId:string,seq:number):boolean;
  /** Only the genuine new claimed native file and its actual, original
   * current same-owner invocation/feet. Never the old generic host. */
  selectedD2?:Readonly<{file:FormalOriginalFileProof;currentWork(session:S,actorId:string,
    op:'pickup'|'stamp'|'receive'|'return',inside:boolean):boolean}>;
}
const id=(a:unknown):a is string=>typeof a==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,90}$/.test(a);
const same=(a:Scope,b:Scope)=>a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&
  a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch&&a.mapVersion===b.mapVersion;
const no=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const sqlKey='world_save=? AND save_epoch=? AND content_rev=?';
// One original DDL source for cold verification and the unchanged installer.
const postDdl=`CREATE TABLE IF NOT EXISTS r2_creek_post_installation (
      world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, map TEXT NOT NULL, station_pack TEXT NOT NULL,
      PRIMARY KEY(world_save,save_epoch,content_rev)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS r2_creek_post_consignment (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL,
      actor TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('sealed','stamped','received','returned'))
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS r2_creek_post_single_open_or_received
      ON r2_creek_post_consignment(world_save,save_epoch,content_rev,actor) WHERE phase!='returned';
    -- A reclaimed parcel retains its original stamp but can only go back to P.
    -- seq is the immutable global primary key of the original consignment.
    CREATE TABLE IF NOT EXISTS r2_creek_post_reclaim (
      seq INTEGER PRIMARY KEY REFERENCES r2_creek_post_consignment(seq)
    ) STRICT;`;
const postSchemaTables=['r2_creek_post_installation','r2_creek_post_consignment','r2_creek_post_reclaim'] as const;
const postOpenIndex='r2_creek_post_single_open_or_received';
const postInstallPk='sqlite_autoindex_r2_creek_post_installation_1';

/** The original paid-custody layout only. Read-only and never an authority by itself. */
export function hasOriginalFormalCreekPostSchema(db:SqlConnection):boolean {
  try {
    const dbs=db.all('PRAGMA database_list',[]), main=dbs.filter(r=>r.name==='main');
    if(db.nativeTransactionStatusSupported!==true||main.length!==1||main[0]?.seq!==0||
       typeof main[0]?.file!=='string'||main[0].file===''||
       dbs.some(r=>r.name!=='main'&&r.name!=='temp')||
       db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||
       db.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0||
       db.get('PRAGMA writable_schema',[])?.writable_schema!==0)return false;
    const names=[...postSchemaTables,postOpenIndex,postInstallPk];
    const marks=names.map(()=>'?').join(',');
    const namesOrTargets=`name COLLATE NOCASE IN (${marks}) OR tbl_name COLLATE NOCASE IN (${marks})`;
    if(db.all('SELECT name FROM sqlite_temp_schema WHERE '+namesOrTargets,[...names,...names]).length!==0)return false;
    const mainObjects=db.all('SELECT name,type,tbl_name,sql FROM main.sqlite_schema WHERE '+namesOrTargets,[...names,...names]);
    if(mainObjects.length!==5)return false;
    const normalize=(sql:string)=>sql.replace(/\s+/g,' ').trim().replace(/;$/,'')
      .replace(/^CREATE (TABLE|UNIQUE INDEX) IF NOT EXISTS /,'CREATE $1 ');
    const ddl=postDdl.split(';').map(part=>part.slice(part.indexOf('CREATE '))).map(normalize);
    for(const name of postSchemaTables){
      const tables=db.all(`PRAGMA main.table_list('${name}')`,[]), table=tables[0];
      const obj=mainObjects.find(o=>o.name===name&&o.type==='table'&&o.tbl_name===name);
      const def=ddl.find(d=>d.startsWith(`CREATE TABLE ${name} (`));
      if(tables.length!==1||table?.name!==name||table.schema!=='main'||table.type!=='table'||table.strict!==1||
        typeof obj?.sql!=='string'||def===undefined||normalize(obj.sql)!==def)return false;
    }
    const index=mainObjects.find(o=>o.name===postOpenIndex&&o.type==='index'&&o.tbl_name===postSchemaTables[1]);
    const def=ddl.find(d=>d.startsWith(`CREATE UNIQUE INDEX ${postOpenIndex} `));
    const pk=mainObjects.find(o=>o.name===postInstallPk&&o.type==='index'&&o.tbl_name===postSchemaTables[0]);
    return typeof index?.sql==='string'&&def!==undefined&&normalize(index.sql)===def&&pk?.sql===null;
  } catch {return false;}
}

/** For irreversible D2 work only. A body position alone may be a downed player. */
export function hasCreekPostWorkVitals(world:Partial<Pick<WorldSim,'vitalsOf'>>,actorId:string):boolean {
  const vitals=world.vitalsOf?.(actorId);
  return !!vitals&&vitals.downed===false&&Number.isFinite(vitals.hp)&&vitals.hp>0;
}

export function mountFormalCreekPost<S>(db:SqlConnection,scope:Scope,world:WorldSim,host:CreekPostAuthority<S>) {
  const worldScope=Object.freeze({...scope});
  const newD2=isOriginalFormalD2SelectedRaw(db),selected=host.selectedD2;
  if(newD2!==(selected!==undefined))return null;
  const selectedFile=(inside:boolean)=>{
    if(!newD2)return true;
    const f=selected?.file;
    return !!f&&f.d2Edition===ORIGINAL_CREEK_OWN_D2_POST&&
      f.choice.worldNamespace===scope.worldNamespace&&f.choice.contentRevision===scope.contentRevision&&
      f.choice.worldSaveId===scope.worldSaveId&&f.choice.saveEpoch===scope.saveEpoch&&
      db.isTransactionActive?.()===inside&&readOriginalNodeSqliteNativeTransactionActive(db)===inside&&
      isOriginalFormalD2NativeRaw(db)&&originalFormalClaimIsCurrent(db,f,inside)&&
      isActualOriginalSelectedD2PostAuthority(selected!,db,world,inside);
  };
  const matches=()=>{
    const o=host.opened();
    if(o?.db!==db||o.world!==world||!same(o.scope,worldScope))return false;
    if(!newD2)return true;
    const inside=db.isTransactionActive?.();
    return typeof inside==='boolean'&&selectedFile(inside);
  };
  // Selected D2 is the sole first native postal route. No late equivalent
  // delivery, preexisting winner or reclaimed packet joins this file.
  const selectedWork=(s:S,a:string,op:'pickup'|'stamp'|'receive'|'return',inside:boolean)=>{
    if(!newD2)return true;
    try{
      if(!selected||selected.file.ownerId!==a||!selectedFile(inside)||
         !isActualOriginalSelectedD2PostInvocation(selected,db,world,s,a,op,inside)||!selected.currentWork(s,a,op,inside)||
         !hasOriginalFormalCreekPostSchema(db)||!hasOriginalCreekFirstWaterSchema(db))return false;
      const winner=db.all(['d1','d2','d3'].map(r=>'SELECT token FROM main.r2_creek_'+r+'_minimum_v1').join(' UNION ALL '),[]);
      const install=db.all('SELECT world_save,save_epoch,content_rev,map,station_pack FROM main.r2_creek_post_installation LIMIT 2',[]),mark=install[0];
      const foreign=db.get('SELECT seq FROM main.r2_creek_post_consignment WHERE world_save<>? OR save_epoch<>? OR content_rev<>? OR actor<>? LIMIT 1',
        [scope.worldSaveId,scope.saveEpoch,scope.contentRevision,a]);
      return winner.length===0&&install.length===1&&mark?.world_save===scope.worldSaveId&&mark.save_epoch===scope.saveEpoch&&
        mark.content_rev===scope.contentRevision&&mark.map===MAP&&mark.station_pack===CREEK_POST_STATIONS_VERSION&&foreign===undefined&&
        db.get('SELECT seq FROM main.r2_creek_post_reclaim LIMIT 1',[])===undefined&&
        selectedFile(inside)&&selected.currentWork(s,a,op,inside)&&
        isActualOriginalSelectedD2PostInvocation(selected,db,world,s,a,op,inside);
    }catch{return false;}
  };
  if(!matches()||scope.worldNamespace!=='storybook-r2'||scope.contentRevision!=='r2-region-content-set@1'||
     scope.mapVersion!==MAP||!id(scope.worldSaveId)||!id(scope.saveEpoch))return null;
  const cells=(x:number,y:number)=>world.grid.fieldsAt(x,y), water=(x:number,y:number)=>world.fluid.amountAt(x,y);
  const prefix=[scope.worldSaveId,scope.saveEpoch,scope.contentRevision];
  const hasTable=db.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='r2_creek_post_installation'",[])!==undefined;
  const registered=hasTable&&!!db.get('SELECT 1 FROM r2_creek_post_installation WHERE '+sqlKey,prefix);
  if(newD2&&(registered||!selectedFile(false)||!host.pinOriginalIntakeReturn||!host.authorizeOriginalSluiceReclaim||
      host.installationApproved()!==true))return null;
  if(!registered&&!host.installationApproved())return null;
  if(!planFormalCreekPostStations(scope.mapVersion,cells,water,false))throw Error('Cannot install postal fixtures over occupied or wet ground');
  db.transaction(()=>{
    if(newD2&&(!selectedFile(true)||!host.installationApproved()))throw Error('Original selected D2 postal installation changed');
    db.exec(postDdl);
    const e=db.get('SELECT map,station_pack FROM r2_creek_post_installation WHERE '+sqlKey,prefix);
    if(e&&(e.map!==scope.mapVersion||e.station_pack!==CREEK_POST_STATIONS_VERSION))throw Error('Postal installation belongs to another version');
    if(!e)db.run('INSERT INTO r2_creek_post_installation VALUES(?,?,?,?,?)',[...prefix,scope.mapVersion,CREEK_POST_STATIONS_VERSION]);
    if(newD2&&(!selectedFile(true)||!hasOriginalFormalCreekPostSchema(db)))throw Error('Unconfirmed selected D2 postal schema');
  });
  if(newD2&&(!selectedFile(false)||!host.installationApproved()||!hasOriginalFormalCreekPostSchema(db)))return null;
  // After the explicit installation is persisted, apply registered dry fixtures to
  // this freshly initialized realm. On restart the same ledger re-applies them.
  for(const s of Object.values(CREEK_POST_STATIONS))world.setCell(...s.marker,{...cells(...s.marker),obj:s.obj});
  function active() {
    if(!matches()||!planFormalCreekPostStations(scope.mapVersion,cells,water,true))return false;
    const i=db.get('SELECT map,station_pack FROM r2_creek_post_installation WHERE '+sqlKey,prefix);
    return i?.map===scope.mapVersion&&i.station_pack===CREEK_POST_STATIONS_VERSION;
  }
  function actor(s:S){
    if(!active())return null;
    const a=host.seatOf(s);return a&&same(a.scope,worldScope)&&id(a.actorId)&&
      (!newD2||selected?.file.ownerId===a.actorId)?a.actorId:null;
  }
  function physical(a:string,k:CreekPostStation) {
    const p=world.playerPosition(a),f=CREEK_POST_STATIONS[k].foot;
    return !!p&&p.z===0&&Math.floor(p.x)===f[0]&&Math.floor(p.y)===f[1];
  }
  /** Only the existing original formal two-room caller supplies both of
   * these already distinct D2 return/reclaim participants. An old local
   * or memory caller must retain its old physical work behavior. Losing
   * native proof never falls back to that old implementation. */
  const selectedFormalWork=host.pinOriginalIntakeReturn!==undefined&&host.authorizeOriginalSluiceReclaim!==undefined;
  function pinSettledFormalPostFoot(a:string,k:CreekPostStation,purpose:'work'|'return'){
    if(!selectedFormalWork||!hasOriginalNodeSqliteAdapter(db)||!world.terrainCollision||
       !/^r2:creek:[a-zA-Z0-9._-]{1,88}$/.test(world.roomId)||world.worldSeed!==0x7258||world.sizeCells!==96)return null;
    const {grid,fluid,physics}=world,body=physics.bodies.get(a),at=world.playerPosition(a),frame=world.frame;
    if(!body||!at||!Number.isSafeInteger(frame)||frame<0)return null;
    const p=Object.freeze({x:at.x,y:at.y,z:at.z}),r=RADIUS_PLAYER;
    function current(){
      const v=world.playerPosition(a);
      if(!hasOriginalNodeSqliteAdapter(db)||world.grid!==grid||world.fluid!==fluid||world.physics!==physics||
         world.frame!==frame||fluid.width!==96||fluid.height!==96||!world.terrainCollision||
         !v||![p.x,p.y,p.z].every(Number.isFinite)||v.x!==p.x||v.y!==p.y||v.z!==p.z||
         physics.bodies.get(a)!==body||body!.id!==a||body!.x!==p.x||body!.y!==p.y||body!.z!==p.z||
         p.z!==0||body!.vz!==0||body!.radius!==r||body!.carriedBy!==null||body!.carrying!==null)return false;
      // A return releases custody. It shares the physical station check,
      // but must remain possible without work eligibility or a vitals row.
      if(purpose==='work'&&(body!.state!==BodyState.NORMAL||world.bodyStateOf(a)!==BodyState.NORMAL||
         world.isPlayerAfk(a)||!hasCreekPostWorkVitals(world,a)))return false;
      if(!physical(a,k)||physics.groundZAt(p.x,p.y)!==0||physics.isBlockedAt(p.x,p.y,r))return false;
      // Keep the original entire station cell service range, but prove all
      // cells actually touched by the original native .35 foot circle.
      // No bridge, wet shoulder or fixture may stand in for a dry work foot.
      for(let y=Math.floor(p.y-r);y<=Math.floor(p.y+r);y++)for(let x=Math.floor(p.x-r);x<=Math.floor(p.x+r);x++){
        const dx=Math.max(x-p.x,0,p.x-x-1),dy=Math.max(y-p.y,0,p.y-y-1);
        if(dx*dx+dy*dy>=r*r)continue;
        if(x<0||x>=96||y<0||y>=72)return false;
        const t=grid.fieldsAt(x,y),i=fluid.index(x,y);
        if(t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||t.obj!==0||t.wire!==0||
           grid.isSolidAt(x,y)||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||fluid.solid[i]!==0||
           fluid.amountAt(x,y)!==0||!canEnter(null,t,0)||physics.groundZAt(x+.5,y+.5)!==0)return false;
      }
      return true;
    }
    return current()?current:null;
  }
  function own(a:string) {
    const r=db.get(`SELECT c.seq,c.phase,r.seq AS reclaimed FROM r2_creek_post_consignment c
      LEFT JOIN r2_creek_post_reclaim r ON r.seq=c.seq
      WHERE `+sqlKey+" AND actor=? AND phase!='returned'",[...prefix,a]);
    if(!r)return null;
    if(typeof r.seq!=='number'||!Number.isSafeInteger(r.seq)||r.seq<=0||
       (r.phase!=='sealed'&&r.phase!=='stamped'&&r.phase!=='received'))throw Error('Invalid D2 custody record');
    if(r.reclaimed!==null&&r.phase!=='stamped')throw Error('Inconsistent D2 reclaim');
    return {seq:r.seq,phase:r.phase,returnOnly:r.reclaimed!==null};
  }
  function state(a:string){
    const r=own(a);return Object.freeze({status:'own-registered-post' as const,pack:CREEK_POST_STATIONS_VERSION,
      consignmentSeq:r?.seq??null,returnOnly:r?.returnOnly??false,
      holding:r?.phase==='sealed'||r?.phase==='stamped',stamped:r?.phase==='stamped'||r?.phase==='received',received:r?.phase==='received'});
  }
  type ReceivePin=Readonly<{actor:string;seq:number;body:object;workFoot?:()=>boolean}>;
  const receiveUnconfirmed=()=>no('post-receive-commit-unconfirmed');
  function committedReceive(s:S,pin:ReceivePin):boolean {
    const idle=()=>db.isTransactionActive?.()===false;
    const sameSeat=()=>actor(s)===pin.actor&&world.physics.bodies.get(pin.actor)===pin.body&&
      physical(pin.actor,'receive')&&(pin.workFoot===undefined||pin.workFoot());
    if(!idle()||!sameSeat()||!host.installationApproved()||!host.ownCourierAccepted(pin.actor)||
       !sameSeat()||!idle())return false;
    // Only the original just-written parcel may confirm this response. No
    // history lookup that could treat a returned parcel as current custody.
    const row=db.get(`SELECT c.seq,c.phase,r.seq AS reclaimed FROM r2_creek_post_consignment c
      LEFT JOIN r2_creek_post_reclaim r ON r.seq=c.seq
      WHERE `+sqlKey+' AND c.actor=? AND c.seq=?',[...prefix,pin.actor,pin.seq]);
    return row?.seq===pin.seq&&row.phase==='received'&&row.reclaimed===null&&idle()&&
      world.physics.bodies.get(pin.actor)===pin.body&&physical(pin.actor,'receive')&&
      (pin.workFoot===undefined||pin.workFoot());
  }
  /** The already selected original formal host only. A stale touch may
   * carry the old sequence even if a later envelope is now in this bag.
   * Only the original two-room P desk can read its last committed return
   * again. The separately selected D2 edition has its own request journal. */
  function returnOriginal(s:S,seq:unknown){
    if(typeof seq!=='number'||!Number.isSafeInteger(seq)||seq<1)return no('return-needs-the-original-consignment');
    const expected=seq;
    let attempted=false;
    try{
      const idle=()=>db.isTransactionActive?.()===false;
      if(!idle())return no('post-intake-requires-own-transaction');
      if(!hasOriginalNodeSqliteAdapter(db)||!hasOriginalFormalCreekPostSchema(db))return no('post-store-unavailable');
      const a=actor(s);
      if(!a||!physical(a,'intake')||!selectedWork(s,a,'return',false))return no('go-to-registered-station');
      // The old return remains possible if postal-work permission has been
      // withdrawn. Only the same still-authorized native claimant may return.
      const originalDesk=selectedFormalWork&&!newD2;
      const foot=originalDesk?pinSettledFormalPostFoot(a,'intake','return'):null;
      if(originalDesk&&!foot)return no('need-original-settled-post-foot');
      const body=host.pinOriginalIntakeReturn?.(s,a);
      if(!body)return no('need-current-owner-at-original-post-intake');
      const x=db.get('PRAGMA main.data_version',[])?.data_version, changes=db.get('SELECT total_changes() AS n',[])?.n;
      if(typeof x!=='number'||!Number.isSafeInteger(x)||typeof changes!=='number'||
          !Number.isSafeInteger(changes)||changes<0||changes>=Number.MAX_SAFE_INTEGER)
        return no('post-store-unavailable');
      const exact=(inside:boolean,n:number)=>{
        if(!body(inside)||!selectedWork(s,a,'return',inside)||!hasOriginalNodeSqliteAdapter(db)||!hasOriginalFormalCreekPostSchema(db)||
            !planFormalCreekPostStations(scope.mapVersion,cells,water,true)||!physical(a,'intake'))return false;
        const mark=db.get('SELECT map,station_pack FROM main.r2_creek_post_installation WHERE '+sqlKey,prefix);
        return mark?.map===scope.mapVersion&&mark.station_pack===CREEK_POST_STATIONS_VERSION&&
          body(inside)&&(!originalDesk||(foot!==null&&foot()&&
            readOriginalNodeSqliteNativeTransactionActive(db)===inside))&&
          db.get('PRAGMA main.data_version',[])?.data_version===x&&db.get('SELECT total_changes() AS n',[])?.n===n;
      };
      const original=()=>{
        const rows=db.all(`SELECT c.seq,c.phase,r.seq AS reclaimed FROM main.r2_creek_post_consignment c
          LEFT JOIN main.r2_creek_post_reclaim r ON r.seq=c.seq
          WHERE `+sqlKey+' AND c.actor=? AND c.seq=? LIMIT 2',[...prefix,a,expected]);
        return rows.length===1&&rows[0]?.seq===expected?rows[0]:null;
      };
      const open=()=>db.all('SELECT seq FROM main.r2_creek_post_consignment WHERE '+sqlKey+
        " AND actor=? AND phase!='returned' LIMIT 2",[...prefix,a]);
      const first=original();
      if(originalDesk&&first?.phase==='returned'){
        // Lost acknowledgement: prove this very row, never infer a return
        // from an empty hand. No writes, no claim that this call returned it.
        const latest=()=>db.get('SELECT seq FROM main.r2_creek_post_consignment WHERE '+sqlKey+
          ' AND actor=? AND seq>? LIMIT 1',[...prefix,a,expected])===undefined;
        if((first.reclaimed!==null&&first.reclaimed!==expected)||actor(s)!==a||
           !exact(false,changes)||open().length!==0||!latest())return no('need-same-own-sealed-batch');
        const row=original();
        if(row?.phase!=='returned'||row.reclaimed!==first.reclaimed||!exact(false,changes))
          return no('post-return-commit-unconfirmed');
        return Object.freeze({status:'already-returned-original-post' as const,returnedSeq:expected});
      }
      if(!first||(first.phase!=='sealed'&&first.phase!=='stamped')||newD2&&first.reclaimed!==null||
          (first.reclaimed!==null&&(first.phase!=='stamped'||first.reclaimed!==expected)))
        return no('need-same-own-sealed-batch');
      const before=first.phase, reclaim=first.reclaimed;
      const matchesFirst=(inside:boolean)=>{
        const row=original(),live=open();
        return row?.phase===before&&row.reclaimed===reclaim&&live.length===1&&live[0]?.seq===expected&&exact(inside,changes);
      };
      const returned=(inside:boolean)=>{
        const row=original();
        return row?.phase==='returned'&&row.reclaimed===reclaim&&open().length===0&&exact(inside,changes+1);
      };
      if(actor(s)!==a||!matchesFirst(false))return no('go-to-registered-station');
      db.transaction(()=>{
        if(!matchesFirst(true))throw Error('Original postal return changed before its own root');
        attempted=true;
        if(db.run("UPDATE main.r2_creek_post_consignment SET phase='returned' WHERE "+sqlKey+
            ' AND actor=? AND seq=? AND phase=?',[...prefix,a,expected,before]).changes!==1||
            !returned(true))throw Error('Original postal return did not reach the same row');
      });
      if(!attempted||!idle()||actor(s)!==a||!returned(false))return no('post-return-commit-unconfirmed');
      return Object.freeze({status:'own-registered-post' as const,pack:CREEK_POST_STATIONS_VERSION,
        consignmentSeq:null,returnOnly:false,holding:false,stamped:false,received:false,returnedSeq:expected});
    }catch{return no(attempted?'post-return-commit-unconfirmed':'post-store-unavailable');}
  }

  function transact(s:S,loc:CreekPostStation,op:'pickup'|'stamp'|'receive'|'return'){
    const possible:{receive?:ReceivePin}={};
    try{
      if((op==='receive'||op==='return')&&db.isTransactionActive?.()!==false)return no('post-intake-requires-own-transaction');
      const ownD2Actor=newD2?actor(s):null;
      if(newD2&&(!ownD2Actor||op==='return'||!selectedWork(s,ownD2Actor,op,false)))return no('selected-original-d2-only');
      const result=db.transaction(()=>{
        if((op==='receive'||op==='return')&&db.isTransactionActive?.()!==true)return no('post-intake-requires-own-transaction');
        const a=actor(s);
        if(!a||!physical(a,loc)||newD2&&(a!==ownD2Actor||!selectedWork(s,a,op,true)))return no('go-to-registered-station');
        const newFormalWork=selectedFormalWork&&op!=='return';
        const foot=newFormalWork?pinSettledFormalPostFoot(a,loc,'work'):null;
        if(newFormalWork&&!foot)return no('need-original-settled-post-foot');
        const workCurrent=()=>selectedWork(s,a,op,true)&&(!newFormalWork||(foot!==null&&foot()&&actor(s)===a&&foot()));
        if(op!=='return'&&(!host.installationApproved()||!host.ownCourierAccepted(a)))return no('own-courier-required');
        const row=own(a);
        if(op==='pickup'){
          if(row)return no('already-has-own-post');
          if(!workCurrent())return no('need-original-settled-post-foot');
          if(db.run('INSERT INTO r2_creek_post_consignment(world_save,save_epoch,content_rev,actor,phase) VALUES(?,?,?,?,?)',
            [...prefix,a,'sealed']).changes!==1)throw Error('Missing own sealed batch');
        }else{
          if(row?.returnOnly&&op!=='return')return no('return-reclaimed-post-at-intake');
          if(!row||row.phase==='received'||(op==='stamp'&&row.phase!=='sealed')||(op==='receive'&&row.phase!=='stamped'))
            return no('need-same-own-sealed-batch');
          if(op==='receive'){
            // At U the next update is irreversible. A stamp alone must never
            // trap a courier who is unable to commission the first water.
            const body=world.physics.bodies.get(a);
            if(!body||body.id!==a||!hasCreekPostWorkVitals(world,a))return no('post-intake-needs-active-body');
            if((newD2||!supplyIsReal())&&host.canBeginCourierCommission?.(s,a)!==true)
              return no('return-stamped-post-or-wait-for-live-water');
            if(actor(s)!==a||!physical(a,loc)||!host.installationApproved()||!host.ownCourierAccepted(a))
              return no('go-to-registered-station');
            if(world.physics.bodies.get(a)!==body||!hasCreekPostWorkVitals(world,a))
              return no('post-intake-needs-active-body');
            if(db.isTransactionActive?.()!==true)return no('post-intake-requires-own-transaction');
            if(!workCurrent())return no('need-original-settled-post-foot');
            possible.receive={actor:a,seq:row.seq,body,...(foot?{workFoot:foot}:{})};
          }
          const next:Phase=op==='return'?'returned':op==='stamp'?'stamped':'received';
          if(!workCurrent())return no('need-original-settled-post-foot');
          if(db.run('UPDATE r2_creek_post_consignment SET phase=? WHERE '+sqlKey+' AND actor=? AND seq=? AND phase=?',
            [next,...prefix,a,row.seq,row.phase]).changes!==1)throw Error('D2 custody changed');
        }
        const current=state(a),pin=possible.receive;
        if(!workCurrent())throw Error('Original formal post work lost its same settled body inside the root');
        if(pin&&(current.consignmentSeq!==pin.seq||!current.received||current.returnOnly||
                 db.isTransactionActive?.()!==true))throw Error('D2 received row did not match the original');
        return current;
      });
      if(newD2&&result.status==='own-registered-post'&&(!ownD2Actor||!selectedWork(s,ownD2Actor,op,false)))return no('post-store-unavailable');
      if(op!=='receive'||result.status!=='own-registered-post')return result;
      const pin=possible.receive;
      return pin&&committedReceive(s,pin)?result:receiveUnconfirmed();
    }catch{return possible.receive?receiveUnconfirmed():no('post-store-unavailable');}
  }
  function supplyIsReal(){
    const p=host.latestMinimumCommission?.();
    if(!p||p.applied!==true||p.action!=='minimum-supply-applied'||p.homesSupplied!==true||p.nurserySupplied!==true||p.nestProtected!==true||
      (p.route!=='repair'&&p.route!=='courier'&&p.route!=='ecology')||!Number.isSafeInteger(p.priorRevision)||
      p.priorRevision<0||!Number.isSafeInteger(p.revision)||p.revision!==p.priorRevision+1||
      p.scope.worldSaveId!==scope.worldSaveId||p.scope.saveEpoch!==scope.saveEpoch||p.scope.mapVersion!==MAP)return false;
    const f=world.fluid,g=readCreekBayHydraulicGauges(f),w=CREEK_BAY_GRAYBOX.water;
    return g.homes>=330&&g.nursery>=330&&g.split>=340&&f.kindAt(...w.split.at)===FluidKind.WATER&&
      w.recipients.slice(0,2).every(r=>f.kindAt(...r.at)===FluidKind.WATER);
  }
  /** Selected first WEST return only. Prove the original postal custody
   * image without requiring a working station, accepting a new parcel,
   * completing a chapter, or treating unavailable custody as empty. The
   * same read can be rechecked inside the original native handoff root. */
  function pinOriginalD2DepartureMail(a:string) {
    try {
      if(!newD2||!selected||selected.file.ownerId!==a||!id(a))return null;
      const physics=world.physics,body=physics.bodies.get(a),position=world.playerPosition(a),frame=world.frame;
      if(!body||body.id!==a||world.playerCount!==1||!position||
          ![position.x,position.y,position.z].every(Number.isFinite)||!Number.isSafeInteger(frame)||frame<0)return null;
      const pose=Object.freeze({x:position.x,y:position.y,z:position.z});
      const sameBody=()=>{
        const p=world.playerPosition(a);
        return world.physics===physics&&world.playerCount===1&&world.frame===frame&&physics.bodies.get(a)===body&&
          body.id===a&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
          p?.x===pose.x&&p.y===pose.y&&p.z===pose.z;
      };
      const counters=()=>[db.get('SELECT total_changes() AS n',[])?.n,
        db.get('PRAGMA main.schema_version',[])?.schema_version,db.get('PRAGMA main.data_version',[])?.data_version];
      const source=(inside:boolean)=>sameBody()&&selectedFile(inside)&&matches()&&hasOriginalFormalCreekPostSchema(db)&&
        selectedFile(inside)&&sameBody();
      const read=(inside:boolean)=>{
        if(!source(inside))return null;
        const stamp=counters();
        if(!stamp.every(n=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0))return null;
        const installation=db.all('SELECT world_save,save_epoch,content_rev,map,station_pack FROM main.r2_creek_post_installation LIMIT 2',[]),
          mark=installation[0];
        if(installation.length!==1||!mark||mark.world_save!==prefix[0]||mark.save_epoch!==prefix[1]||
            mark.content_rev!==prefix[2]||mark.map!==scope.mapVersion||mark.station_pack!==CREEK_POST_STATIONS_VERSION)return null;
        // This new selected file has one original owner, and never authorizes
        // reclaim. Read its whole original postal image, not a missing row
        // from a possibly foreign, incomplete or changed installation.
        const rows=db.all('SELECT seq,world_save,save_epoch,content_rev,actor,phase FROM main.r2_creek_post_consignment ORDER BY seq',[]);
        if(db.get('SELECT seq FROM main.r2_creek_post_reclaim LIMIT 1',[])!==undefined)return null;
        let prior=0,live:Exclude<Phase,'returned'>|null=null;
        for(const row of rows){
          if(typeof row.seq!=='number'||!Number.isSafeInteger(row.seq)||row.seq<=prior||
              row.world_save!==prefix[0]||row.save_epoch!==prefix[1]||row.content_rev!==prefix[2]||row.actor!==a||
              (row.phase!=='sealed'&&row.phase!=='stamped'&&row.phase!=='received'&&row.phase!=='returned')||
              live!==null)return null;
          prior=row.seq;
          if(row.phase!=='returned')live=row.phase;
        }
        if(!source(inside)||!counters().every((n,i)=>n===stamp[i]))return null;
        // World/player saves may legitimately change total_changes across
        // rechecks. They may not change the original postal image or schema.
        return Object.freeze({kind:live==='sealed'||live==='stamped'?'held' as const:'free' as const,
          word:JSON.stringify([installation,rows,stamp[1],stamp[2]])});
      };
      const initial=read(false);
      if(!initial)return null;
      const current=(inside:boolean)=>{
        try{const now=read(inside);return !!now&&now.kind===initial.kind&&now.word===initial.word;}
        catch{return false;}
      };
      return current(false)?Object.freeze({kind:initial.kind,current}):null;
    }catch{return null;}
  }
  return Object.freeze({
    active,
    ...(newD2?{pinOriginalD2DepartureMail}:{}),
    allowsWork:()=>active()&&host.installationApproved(),
    actions:Object.freeze({
      read(s:S){try{const a=actor(s);return a?state(a):no('no-active-courier');}catch{return no('post-store-unavailable');}},
      pickup:(s:S)=>transact(s,'intake','pickup'),
      stamp:(s:S)=>transact(s,'stamp','stamp'),
      receive:(s:S)=>transact(s,'receive','receive'),
      return:(s:S,expectedSeq?:unknown)=>host.pinOriginalIntakeReturn?
        returnOriginal(s,expectedSeq):transact(s,'intake','return'),
    }),
    // Read the prior custody row even when a station is damaged/revoked:
    // an unavailable physical station cannot erase a held consignment.
    holdsMail(a:string){const p=matches()&&id(a)?own(a)?.phase:null;return p==='sealed'||p==='stamped';},
    blocksRouteChange(a:string){return !matches()||!id(a)||own(a)!==null;},
    /** Private participant in the chapter's outer transaction. Never expose
     * this as a stand-alone player action or issue a replacement parcel. */
    reclaimAtSluice(s:S,a:string,seq:number){
      if(newD2)return false;
      if(db.isTransactionActive?.()!==true||actor(s)!==a||!physical(a,'receive'))return false;
      const row=own(a);
      if(!row||row.seq!==seq||row.phase!=='received')return false;
      const change=db.run("UPDATE r2_creek_post_consignment SET phase='stamped' WHERE "+sqlKey+
        " AND actor=? AND seq=? AND phase='received'",[...prefix,a,seq]);
      if(change.changes!==1||db.run('INSERT INTO r2_creek_post_reclaim(seq) VALUES(?)',[seq]).changes!==1)
        throw Error('D2 reclaim did not preserve the original consignment');
      const held=own(a);
      if(held?.seq!==seq||!held.returnOnly)throw Error('Missing return-only D2 original');
      return true;
    },
    /** Mounted exclusive formal chapter only. The runtime owns revocation
     * and the original frame; this participant never opens a transaction. */
    reclaimOriginalAtSluice(s:S,a:string,seq:number,stillOwn:()=>boolean,lastPurePreimage:()=>boolean){
      if(newD2)return false;
      const current=()=>readOriginalNodeSqliteNativeTransactionActive(db)===true&&stillOwn()&&
        readOriginalNodeSqliteNativeTransactionActive(db)===true;
      if(!id(a)||!Number.isSafeInteger(seq)||seq<1||!current()||!physical(a,'receive')||
         !hasOriginalFormalCreekPostSchema(db)||actor(s)!==a||host.authorizeOriginalSluiceReclaim?.(s,a,seq)!==true)
        return false;
      const row=own(a);
      if(!row||row.seq!==seq||row.phase!=='received'||!lastPurePreimage()||!current())return false;
      if(db.run("UPDATE main.r2_creek_post_consignment SET phase='stamped' WHERE "+sqlKey+
          " AND actor=? AND seq=? AND phase='received'",[...prefix,a,seq]).changes!==1||
          !current()||db.run('INSERT INTO main.r2_creek_post_reclaim(seq) VALUES(?)',[seq]).changes!==1||
          !current())throw Error('Original native D2 custody did not return the same parcel');
      const held=own(a);
      if(held?.seq!==seq||held.phase!=='stamped'||!held.returnOnly||!current())
        throw Error('Missing return-only D2 original');
      return true;
    },
    ownValveProof(s:S):CreekPostValveProof|null{
      const a=actor(s);
      if(!a||!host.installationApproved()||!host.ownCourierAccepted(a)||!physical(a,'receive'))return null;
      const r=own(a);
      return r?.phase==='received'?Object.freeze({scope:worldScope,actorId:a,seq:r.seq,
        eventId:'d2-formal:'+r.seq,kind:'own-stamped-spare-at-sluice',stationVersion:CREEK_POST_STATIONS_VERSION}):null;
    },
    /** Delivery proves own preparation without proving flow. Once another
     * real commission exists, that same signed task can count as maintenance. */
    ownCommittedWork(a:string,stage:'prepare'|'work'):CreekActionEvidence|null{
      // New D2 work is only the real original U winner owned by repair;
      // this postal receipt can prove its own preparation, never equivalent work.
      if(newD2&&(a!==selected?.file.ownerId||stage==='work'))return null;
      const r=active()&&id(a)?own(a):null;
      if(r?.phase!=='received'||(stage==='work'&&!supplyIsReal()))return null;
      return Object.freeze({scope:worldScope,actorId:a,eventId:'d2-formal:'+r.seq,route:'courier',applied:true,stage,
        kind:stage==='prepare'?'seal-picked-up':'seal-checked-and-received',mode:stage==='prepare'?'original':'equivalent'});
    },
  });
}
