/** D3's non-combat, physically moving adult and independently durable shore
 * work. Opening the hydraulic spillway is a separate public transaction. */
import {createHash} from 'node:crypto';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable } from '../db/r2_native_creek_witness_schema.ts';
import { hasOriginalCreekSupplyHandoffSchema,hasOriginalCreekSupplyLotSchema,openCreekWorkshopSupply } from '../db/r2_creek_workshop_supply.ts';
import type { CreekActionEvidence, CreekPublicCommission } from '../quests/r2_creek_bay_chapter.ts';
import { captureCreekMaintenanceVisit,readCreekMaintenanceVisit,type CreekMaintenanceVisitAuthority,type CreekNativeMaintenanceFact }
  from '../quests/r2_creek_native_maintenance_visit.ts';
import { CREEK_PROTECTED_ADULT } from '../mobs/host.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP,readCreekBayHydraulicGauges } from '../world/chapters/creek_bay_hydraulics.ts';
import { FluidKind } from '../world/fluid.ts';
import { WorldSim } from './world_sim.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { canEnter } from '../../../shared/world/passable.ts';

const H=[65,51] as const, HOME=[65,52] as const, TURN=[65,53] as const;
const TAKE=[67,53] as const, RACK=[67,55] as const, VALVE=[71,56] as const, OPERATE=[73,29] as const;
export const D3_BEAVER_SHORE=Object.freeze({rack:RACK,view:H,adultHome:HOME,adultPickup:TAKE,adultDeposits:TURN,control:OPERATE});
type Cell=readonly[number,number];
type Save={worldNamespace:'storybook-r2';contentRevision:'r2-region-content-set@1';worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP};
type Body=Readonly<{x:number;y:number;z:number}>;
type World=Pick<WorldSim,'grid'|'fluid'|'mobHost'|'physics'|'frame'|'playerPosition'|'vitalsOf'|'addMob'>;
type Scene={scope:Save;world:World;publicRevision:number;terrainRevision:number;minimumSupply:boolean};
export interface CreekEcologyWindow {
  readonly scope:{worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP};
  readonly actorId:string;readonly eventId:string;readonly kind:'adult-relocated-shore-branch';
  readonly waterRevision:number;readonly terrainRevision:number;readonly adultId:typeof CREEK_PROTECTED_ADULT;
  readonly pickFrame:number;readonly doneFrame:number;readonly nestLevels:readonly number[];
}
export interface CreekBeaverShoreHost<S>{
  openedSave():{scope:Save;connection:SqlConnection}|null;
  room():Scene|null; // stable live object, not a new or copied snapshot
  seatOf(session:S):{actorId:string;scope:Save;region:'creek-bay'}|null;
  ownEcologyAccepted(actorId:string):boolean;
  /** A narrow current-route check, never a hydraulic authorization. */
  ownsActiveCarry?(actorId:string,insideTransaction:boolean):boolean;
  mayOperatePublicWater(actorId:string):boolean;
  /** Already committed public result, from this room's one water authority. */
  latestMinimumCommission?():CreekPublicCommission|null;
  readonly nativeMaintenanceVisit?:CreekMaintenanceVisitAuthority<S>;
  /** Already chosen original formal visit only; no route or water authority. */
  readonly pinOriginalRackReturn?:(session:S,actor:string)=>((inside:boolean)=>boolean)|null;
  /** Explicit author pair only; reserve and its exact link roll back together. */
  readonly nativePairHold?:(session:S,workId:string)=>'solo'|'paired'|'unknown';
}
type Job={actor:string;token:string;stage:'surveyed'|'offered'|'carrying'|'relocated'|'withdrawn';
  boardEvent:string|null;terrainRevision:number;waterRevision:number;surveyFrame:number;pickFrame:number|null;
  levels:readonly number[];doneFrame:number|null;
  parked?:true;maintenanceAgainst?:string|null;maintenanceSigned?:true;nativeWorkVisit?:unknown;};
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._/-]{0,90}$/.test(v);
const deny=(reason:string)=>({status:'denied' as const,reason});
const finiteCount=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const center=([x,y]:Cell)=>({x:x+.5,y:y+.5});
const near=(p:{x:number;y:number},[x,y]:Cell,reach:number)=>Math.hypot(p.x-x-.5,p.y-y-.5)<=reach;
const d3ShoreDdl=`CREATE TABLE IF NOT EXISTS r2_creek_d3_shore_v1(
    save TEXT NOT NULL,epoch TEXT NOT NULL,actor TEXT NOT NULL,token TEXT NOT NULL,
    stage TEXT NOT NULL CHECK(stage IN ('surveyed','offered','carrying','relocated','withdrawn')),
    detail TEXT NOT NULL, PRIMARY KEY(save,epoch,actor), UNIQUE(save,epoch,token)) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS r2_creek_d3_one_active ON r2_creek_d3_shore_v1(save,epoch)
      WHERE stage IN ('offered','carrying');
    CREATE INDEX IF NOT EXISTS r2_creek_d3_history ON r2_creek_d3_shore_v1(save,epoch,actor)
      WHERE stage='relocated';`;

export type CreekD3C1Stamp=Readonly<{
  fact:CreekNativeMaintenanceFact; unchanged(inside:boolean):boolean;
}>;

function hasOriginalD3C1Schema(db:SqlConnection) {
  try {
    const dbs=db.all('PRAGMA database_list',[]), main=dbs.filter(r=>r.name==='main');
    if(db.nativeTransactionStatusSupported!==true||main.length!==1||main[0]?.seq!==0||
       typeof main[0]?.file!=='string'||main[0].file===''||dbs.some(r=>r.name!=='main'&&r.name!=='temp')||
       db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||
       db.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0||
       db.get('PRAGMA writable_schema',[])?.writable_schema!==0||!hasOriginalCreekSupplyHandoffSchema(db))return false;
    const table='r2_creek_d3_shore_v1', active='r2_creek_d3_one_active', history='r2_creek_d3_history';
    const pk='sqlite_autoindex_'+table+'_1', event='sqlite_autoindex_'+table+'_2';
    const names=[table,active,history,pk,event], selection='name COLLATE NOCASE IN (?,?,?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?,?,?)';
    if(db.all('SELECT name FROM sqlite_temp_schema WHERE '+selection,[...names,...names]).length!==0)return false;
    const rows=db.all('SELECT name,type,tbl_name,sql FROM main.sqlite_schema WHERE '+selection,[...names,...names]);
    const listed=db.all("PRAGMA main.table_list('r2_creek_d3_shore_v1')",[]), native=listed[0];
    if(rows.length!==5||listed.length!==1||native?.schema!=='main'||native.name!==table||native.type!=='table'||
       native.strict!==1)return false;
    const normalize=(s:string)=>s.replace(/\s+/g,' ').trim().replace(/;$/,'')
      .replace(/^CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS /,'CREATE $1 ');
    const known=d3ShoreDdl.split(';').map(normalize);
    const matches=(name:string,type:string,prefix:string)=>{
      const row=rows.find(o=>o.name===name&&o.type===type&&o.tbl_name===table);
      const expect=known.find(sql=>sql.startsWith(prefix));
      return typeof row?.sql==='string'&&expect!==undefined&&normalize(row.sql)===expect;
    };
    return matches(table,'table','CREATE TABLE '+table+'(')&&matches(active,'index','CREATE UNIQUE INDEX '+active+' ON ')&&
      matches(history,'index','CREATE INDEX '+history+' ON ')&&[pk,event].every(name=>
        rows.find(o=>o.name===name&&o.type==='index'&&o.tbl_name===table)?.sql===null);
  } catch {return false;}
}

export function bindCreekBeaverShore<S>(db:SqlConnection,input:Save,host:CreekBeaverShoreHost<S>){
  const realm=Object.freeze({...input}), scope={worldSaveId:realm.worldSaveId,saveEpoch:realm.saveEpoch,mapVersion:realm.mapVersion};
  if(realm.worldNamespace!=='storybook-r2'||realm.contentRevision!=='r2-region-content-set@1'||realm.mapVersion!==MAP||
    !id(realm.worldSaveId)||!id(realm.saveEpoch)||db.isTransactionActive?.()!==false)throw Error('Missing exact formal D3 save');
  const base=host.room(),key=[realm.worldSaveId,realm.saveEpoch];
  const same=(s:Save)=>s.worldNamespace===realm.worldNamespace&&s.contentRevision===realm.contentRevision&&s.mapVersion===realm.mapVersion&&
    s.worldSaveId===realm.worldSaveId&&s.saveEpoch===realm.saveEpoch;
  const room=()=>{const r=host.room(),s=host.openedSave();return r&&r===base&&same(r.scope)&&s?.connection===db&&same(s.scope)?r:null;};
  const start=room();
  if(!start)throw Error('D3 room and save must be joined by the normal host');
  const world=start.world,supply=openCreekWorkshopSupply(db,scope);
  db.exec(d3ShoreDdl);
  const stmt=' FROM r2_creek_d3_shore_v1 WHERE save=? AND epoch=?';
  function read(row:Record<string,unknown>|undefined):Job|null{
    if(!row)return null;
    const d=JSON.parse(String(row.detail)) as Job;
    if((d.parked!==undefined&&(d.parked!==true||d.stage!=='surveyed'||!id(d.boardEvent)||
          d.pickFrame!==null||d.doneFrame!==null))||
      (d.stage==='surveyed'&&!d.parked&&d.boardEvent!==null)||
      (d.maintenanceAgainst!=null&&!id(d.maintenanceAgainst))||
      (d.maintenanceSigned!==undefined&&(d.maintenanceSigned!==true||!d.maintenanceAgainst||d.stage!=='relocated'))||
      row.actor!==d.actor||row.token!==d.token||row.stage!==d.stage||!id(d.actor)||!id(d.token)||
      !Array.isArray(d.levels)||d.levels.length!==9||!d.levels.every(n=>Number.isSafeInteger(n)&&n>=280&&n<=650))
      throw Error('Bad durable D3 ecological record');
    return d;
  }
  const own=(a:string)=>read(db.get('SELECT *'+stmt+' AND actor=?',[...key,a]));
  const active=()=>read(db.get('SELECT *'+stmt+" AND stage IN ('offered','carrying')",key));
  // Only cache the absence of work in this single-owner installation.
  // Set dirty BEFORE any write, including a savepoint which may roll back.
  // A positive hint never grants permission, and only a committed read can clear it.
  let mayHaveWork=true,needsRecovery=true;
  function moving(){
    if(!mayHaveWork||needsRecovery||db.isTransactionActive?.()!==false)return null;
    const j=active();
    if(!j&&db.isTransactionActive?.()===false)mayHaveWork=false;
    return j;
  }
  function update(j:Job){
    if(db.isTransactionActive?.()!==true)throw Error('No D3 transaction');
    if(j.stage==='offered'||j.stage==='carrying'||j.stage==='relocated'||j.stage==='withdrawn')mayHaveWork=true;
    const detail=JSON.stringify(j);
    const result=db.run(`INSERT INTO r2_creek_d3_shore_v1 VALUES(?,?,?,?,?,?) ON CONFLICT(save,epoch,actor)
      DO UPDATE SET token=excluded.token,stage=excluded.stage,detail=excluded.detail`,
      [...key,j.actor,j.token,j.stage,detail]);
    if(result.changes!==1||db.get('SELECT detail'+stmt+' AND actor=? AND token=? AND stage=?',
        [...key,j.actor,j.token,j.stage])?.detail!==detail)throw Error('Unconfirmed D3 work');
  }
  const actor=(s:S)=>{const v=host.seatOf(s);return room()&&v?.region==='creek-bay'&&same(v.scope)&&id(v.actorId)?v.actorId:null;};
  function pool():number[]|null {
    const f=world.fluid, levels:number[]=[];
    for(let y=55;y<=57;y++)for(let x=68;x<=70;x++){
      const n=f.amountAt(x,y);
      if(f.kindAt(x,y)!==FluidKind.WATER||n<280||n>650||world.grid.isSolidAt(x,y))return null;
      levels.push(n);
    }
    return world.grid.objIdAt(...VALVE)===351&&f.amountAt(...VALVE)===0?levels:null;
  }
  function dry([x,y]:Cell) {
    const tile=world.grid.fieldsAt(x,y);
    return tile.elev===Elevation.GROUND&&tile.floor===2&&tile.obj===0&&world.fluid.amountAt(x,y)===0;
  }
  function surveyBank(levels:readonly number[]|null,rock:ReturnType<World['grid']['fieldsAt']>) {
    return rock.obj===351&&rock.base===BaseFluid.ROCK&&rock.elev===Elevation.GROUND&&world.fluid.amountAt(...RACK)===0&&
      ([H,HOME,TURN,[66,53] as const,TAKE] as const).every(dry)&&levels!==null;
  }
  function ready(levels=pool()) {
    const rock=world.grid.fieldsAt(...RACK);
    return !!room()&&surveyBank(levels,rock);
  }
  function verifiedPublic(r:Scene) {
    const e=r.minimumSupply?host.latestMinimumCommission?.():null;
    if(!e||!e.applied||e.action!=='minimum-supply-applied'||!id(e.eventId)||e.revision!==r.publicRevision||
        e.revision!==e.priorRevision+1||e.scope.worldSaveId!==realm.worldSaveId||e.scope.saveEpoch!==realm.saveEpoch||
        e.scope.mapVersion!==MAP||e.homesSupplied!==true||e.nurserySupplied!==true||e.nestProtected!==true)return null;
    const f=r.world.fluid,g=readCreekBayHydraulicGauges(f);
    return g.homes>0&&g.nursery>0&&g.split>0&&
      f.kindAt(48,43)===FluidKind.WATER&&f.kindAt(61,48)===FluidKind.WATER&&
      f.kindAt(57,40)===FluidKind.WATER?e:null;
  }
  const ownStand=(a:string,where:Cell)=>{
    const p=world.playerPosition(a);
    return !!p&&p.z===0&&near(p,where,1.2)&&dry([Math.floor(p.x),Math.floor(p.y)]);
  };
  /** Existing formal-only rack-return participant selects the stricter
   * new local work posture. It is never called as authority for work.
   * Existing memory/pair paths without this original participant are unchanged.
   * Only a genuine current native visit/route/body can sustain a new write. */
  const formalSettledWork=host.pinOriginalRackReturn!==undefined;
  const lostWorkFoot=Symbol('lost original settled shore work foot');
  function lostOriginalWorkFoot(){
    try{return hasOriginalNodeSqliteAdapter(db)&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&
      db.isTransactionActive?.()===false?deny('need-original-settled-shore-foot'):deny('shore-work-unconfirmed');}
    catch{return deny('shore-work-unconfirmed');}
  }
  function pinFormalWorkFoot(s:S,a:string,r:Scene,where:Cell):((inside:boolean)=>boolean)|null {
    if(!formalSettledWork)return ()=>true;
    try{
      const phase=(inside:boolean)=>hasOriginalNodeSqliteAdapter(db)&&
        readOriginalNodeSqliteNativeTransactionActive(db)===inside&&db.isTransactionActive?.()===inside;
      if(!phase(false)||!(world instanceof WorldSim)||Object.getPrototypeOf(world)!==WorldSim.prototype||
         !world.terrainCollision||world.worldSeed!==0x7258||world.sizeCells!==96||
         !/^r2:creek:[a-zA-Z0-9._-]{1,88}$/.test(world.roomId))return null;
      const native=world,visit=host.nativeMaintenanceVisit;
      const {grid,fluid,physics,frame}=native,body=physics.bodies.get(a),at=native.playerPosition(a);
      if(!visit||visit.roomId!==native.roomId||!body||!at||!Number.isSafeInteger(frame)||frame<0)return null;
      const pos=Object.freeze({x:at.x,y:at.y,z:at.z}), radius=RADIUS_PLAYER,
        prior=visit.ownVisit(s,a,'idle');
      if(!prior||!Number.isSafeInteger(prior.visit)||prior.visit<1||prior.frame!==frame)return null;
      const publicRevision=r.publicRevision,terrainRevision=r.terrainRevision,minimumSupply=r.minimumSupply;
      function current(inside:boolean){
        try{
          if(!phase(inside)||room()!==r||actor(s)!==a||
             host.nativeMaintenanceVisit!==visit||host.ownsActiveCarry?.(a,inside)!==true)return false;
          const now=visit!.ownVisit(s,a,inside?'active':'idle');
          if(!now||now.visit!==prior!.visit||now.frame!==frame||actor(s)!==a)return false;
          const p=native.playerPosition(a),v=native.vitalsOf(a);
          if(r.world!==world||r.publicRevision!==publicRevision||r.terrainRevision!==terrainRevision||
             r.minimumSupply!==minimumSupply||native.grid!==grid||native.fluid!==fluid||
             native.physics!==physics||native.frame!==frame||!native.terrainCollision||
             fluid.width!==96||fluid.height!==96||!p||![pos.x,pos.y,pos.z].every(Number.isFinite)||
             p.x!==pos.x||p.y!==pos.y||p.z!==pos.z||pos.z!==0||physics.bodies.get(a)!==body||
             body!.id!==a||body!.x!==pos.x||body!.y!==pos.y||body!.z!==pos.z||body!.vz!==0||
             body!.radius!==radius||body!.state!==BodyState.NORMAL||native.bodyStateOf(a)!==BodyState.NORMAL||
             body!.carriedBy!==null||body!.carrying!==null||native.isPlayerAfk(a)||!v||v.downed!==false||
             !Number.isFinite(v.hp)||v.hp<=0||!ownStand(a,where)||physics.groundZAt(pos.x,pos.y)!==0||
             physics.isBlockedAt(pos.x,pos.y,radius))return false;
          // Preserve the old 1.2-cell service radius, but every cell actually
          // touched by the original native foot disk must be real dry road.
          for(let y=Math.floor(pos.y-radius);y<=Math.floor(pos.y+radius);y++)
            for(let x=Math.floor(pos.x-radius);x<=Math.floor(pos.x+radius);x++){
              const dx=Math.max(x-pos.x,0,pos.x-x-1),dy=Math.max(y-pos.y,0,pos.y-y-1);
              if(dx*dx+dy*dy>=radius*radius)continue;
              if(x<0||x>=96||y<0||y>=72)return false;
              const t=grid.fieldsAt(x,y),i=fluid.index(x,y);
              if(t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||t.obj!==0||t.wire!==0||
                 grid.isSolidAt(x,y)||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||fluid.solid[i]!==0||
                 fluid.amountAt(x,y)!==0||!canEnter(null,t,0)||physics.groundZAt(x+.5,y+.5)!==0)return false;
            }
          return phase(inside);
        }catch{return false;}
      }
      return current(false)?current:null;
    }catch{return null;}
  }
  function physicalAdult():Body|null{
    const r=world.mobHost.runtimeOf(CREEK_PROTECTED_ADULT), p=world.physics.bodies.get(CREEK_PROTECTED_ADULT);
    return r&&r===adultRuntime&&r.alive&&r.def.id==='mob_beaver'&&p&&p===adultBody&&p.z===0&&Math.hypot(r.x-p.x,r.y-p.y)<.01?p:null;
  }
  if(!ready())throw Error('D3 approved bank and protected 9-cell pool required');
  if(!world.mobHost.runtimeOf(CREEK_PROTECTED_ADULT)){
    if(world.physics.bodies.has(CREEK_PROTECTED_ADULT))throw Error('Conflicting animal body');
    const p=center(HOME);world.addMob(CREEK_PROTECTED_ADULT,'VALLEY',p.x,p.y,{...p,leash:4});
  }
  const adultRuntime=world.mobHost.runtimeOf(CREEK_PROTECTED_ADULT);
  const adultBody=world.physics.bodies.get(CREEK_PROTECTED_ADULT);
  if(!adultRuntime||!adultBody)throw Error('Missing real adult Creek beaver');
  function permitted(j:Job,r:Scene,inside:boolean){
    const v=world.vitalsOf(j.actor);
    return !!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&
      db.isTransactionActive?.()===inside&&r.terrainRevision===j.terrainRevision&&r.publicRevision===j.waterRevision&&
      (host.ownsActiveCarry?host.ownsActiveCarry(j.actor,inside):host.ownEcologyAccepted(j.actor))===true&&
      (!r.minimumSupply||!!j.maintenanceAgainst&&verifiedPublic(r)?.eventId===j.maintenanceAgainst);
  }
  // This is called only by the ordinary authority's mob update. It has no
  // recipe/write authority and returns a nearby waypoint, never a teleport.
  if(!world.mobHost.installCreekAdult(p=>{
    try {
      if(!mayHaveWork&&near(p,HOME,.01))return null;
      const j=moving(),current=room();
      if(!current||!ready()||!physicalAdult())return null;
      if(j&&permitted(j,current,false)){
        if(j.stage==='offered'){
          if(p.y<53.49)return {x:65.5,y:53.5};
          return center(TAKE);
        }
        if(j.stage==='carrying')return center(TURN);
      }
      if(p.x>65.51)return center(TURN);
      return center(HOME);
    } catch {return null;}
  }))throw Error('Cannot install adult Creek actor policy');
  // A half-finished transfer is not a completed independent event. On a
  // reopened room replay the dry approach with the same held lot and token;
  // stored completed work is never moved backwards or charged a second time.
  function reconcile(){
    try {
      if(db.isTransactionActive?.()!==false||!room())return false;
      if(needsRecovery){
        db.transaction(()=>{
          const j=active();
          if(j)update({...j,stage:'offered',surveyFrame:world.frame,pickFrame:null,doneFrame:null});
        });
      }
      if(db.isTransactionActive?.()!==false)return false;
      const j=active();
      if(db.isTransactionActive?.()!==false)return false;
      mayHaveWork=!!j;
      needsRecovery=false;
      return true;
    } catch {return false;}
  }
  reconcile();
  // A temporarily unavailable worker cannot monopolize the animal. Only
  // after the real adult returns home may we park the job. The original
  // custody remains held. Never consume, refund or select another lot here.
  function sameRackParts(j:Job,raw:unknown){
    if(!id(j.boardEvent)||typeof raw!=='string')return false;
    const parts:unknown=JSON.parse(raw);
    return Array.isArray(parts)&&parts.length===2&&
      parts.some(p=>p?.item===151&&p.count===2&&p.event===j.boardEvent)&&
      parts.some(p=>p?.item===160&&p.count===1&&id(p.event)&&p.event!==j.boardEvent);
  }
  // Only at the two real stations. A job records the plank batch, but the
  // rope is identified by the original handoff. Re-read both exhausted lots
  // under the same actor, save and epoch. A later stock change is legitimate.
  function stationRack(j:Job,state:'held'|'used'){
    if(db.isTransactionActive?.()!==true)return null;
    const source=[...key,j.actor];
    const row=db.get(`SELECT h.parts,h.stockRevision,r.rev FROM main.r2_creek_supply_handoff h
      JOIN main.r2_creek_supply_revision r USING(save,epoch,actor)
      WHERE h.save=? AND h.epoch=? AND h.actor=? AND h.id=? AND h.purpose='d3-branch-rack' AND h.state=?`,
      [...source,j.token,state]);
    if(!row||typeof row.parts!=='string'||!sameRackParts(j,row.parts)||
       !finiteCount(row.stockRevision)||row.stockRevision<1||!finiteCount(row.rev)||row.rev<row.stockRevision||
       (state==='used'&&row.rev===Number.MAX_SAFE_INTEGER))return null;
    const parts=JSON.parse(row.parts) as {item:number;event:string}[];
    const rope=parts.find(p=>p.item===160);
    if(!rope||!id(j.boardEvent)||JSON.stringify(parts)!==row.parts)return null;
    const lots=db.get(`SELECT b.rev AS boardRev,c.rev AS ropeRev FROM main.r2_creek_supply_lot b
      JOIN main.r2_creek_supply_lot c USING(save,epoch,actor)
      WHERE b.save=? AND b.epoch=? AND b.actor=? AND b.event=? AND b.item=151
        AND b.kind='craft-two-boards' AND b.remaining=0
        AND c.event=? AND c.item=160 AND c.kind='craft-rope' AND c.remaining=0`,
      [...source,j.boardEvent,rope.event]);
    if(!lots||!finiteCount(lots.boardRev)||!finiteCount(lots.ropeRev)||lots.boardRev===lots.ropeRev||
       Math.min(lots.boardRev,lots.ropeRev)<1||Math.max(lots.boardRev,lots.ropeRev)>=row.stockRevision||
       db.isTransactionActive?.()!==true)return null;
    return {parts:row.parts,revision:row.stockRevision};
  }
  // Comparison only, never route permission. On a cold open reconcile()
  // returns unfinished work to 'offered', so TAKE must be observed again.
  let picked:{job:string;parts:string;revision:number}|null=null;
  function holdsOriginal(j:Job){
    if(!id(j.boardEvent))return false;
    const h=db.get(`SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=?
      AND id=? AND purpose='d3-branch-rack' AND state='held'`,[...key,j.actor,j.token]);
    return sameRackParts(j,h?.parts);
  }
  const ownWork=(j:Job,waterId:string)=>({kind:'d3-shore-sign' as const,scope:realm,actorId:j.actor,workId:j.token,waterId,
    waterRevision:j.waterRevision,terrainRevision:j.terrainRevision});
  function readSignedMaintenance(session:S,phase:'idle'|'active'='idle') {
    const active=phase==='active';
    try {
      if(db.isTransactionActive?.()!==active)return null;
      const a=actor(session),r=room();
      if(!a||!r)return null;
      const saved=db.get('SELECT *'+stmt+' AND actor=?',[...key,a]);
      const j=read(saved),p=verifiedPublic(r);
      if(!j||!p||j.stage!=='relocated'||j.maintenanceSigned!==true||j.maintenanceAgainst!==p.eventId||
         j.waterRevision!==r.publicRevision||j.terrainRevision!==r.terrainRevision||
         j.pickFrame===null||!Number.isSafeInteger(j.pickFrame)||j.pickFrame<0||
         j.doneFrame===null||!Number.isSafeInteger(j.doneFrame)||j.pickFrame>=j.doneFrame)return null;
      const used=db.get("SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? AND purpose='d3-branch-rack' AND state='used'",
        [...key,a,j.token]);
      if(!sameRackParts(j,used?.parts))return null;
      const work=readCreekMaintenanceVisit(host.nativeMaintenanceVisit,session,ownWork(j,p.eventId),j.nativeWorkVisit,phase);
      return work!==null&&j.doneFrame<=work.frame&&actor(session)===a&&room()===r&&
        db.isTransactionActive?.()===active?{work,detail:saved?.detail,parts:used?.parts}:null;
    } catch {return null;}
  }
  function returnedHome(j:Job,inside:boolean){
    const adult=physicalAdult(),r=room();
    return !!adult&&!!r&&near(adult,HOME,.07)&&dry(HOME)&&db.isTransactionActive?.()===inside&&
      !permitted(j,r,inside);
  }
  function station(j:Job,where:Cell,inside:boolean){
    const p=physicalAdult(),r=room();
    if(!p||!r||!near(p,where,.07)||!permitted(j,r,inside))return null;
    const levels=pool();
    return levels&&ready(levels)?levels:null;
  }
  function verifyStation(j:Job,where:Cell,frame:number){
    const saved=own(j.actor);
    return saved&&JSON.stringify(saved)===JSON.stringify(j)&&world.frame===frame
      ?station(saved,where,true):null;
  }
  let originalReturnInFlight=false;
  /** The already possible unused-rack return on the original live writer.
   * No current water permission, route grant, chapter, or changed route. */
  function returnOriginalRack(s:S){
    const denyReturn=()=>deny('shore-return-unconfirmed');
    const phase=(inside:boolean)=>hasOriginalNodeSqliteAdapter(db)&&
      readOriginalNodeSqliteNativeTransactionActive(db)===inside&&db.isTransactionActive?.()===inside;
    const changes=()=>db.get('SELECT total_changes() AS n',[])?.n;
    const data=()=>db.get('PRAGMA main.data_version',[])?.data_version;
    const schema=()=>db.get('PRAGMA main.schema_version',[])?.schema_version;
    const revDdl='CREATE TABLE IF NOT EXISTS r2_creek_supply_revision(save TEXT,epoch TEXT,actor TEXT,rev INTEGER NOT NULL,\n'+
      '      PRIMARY KEY(save,epoch,actor)) STRICT;';
    const exactSchema=()=>hasOriginalD3C1Schema(db)&&hasOriginalCreekSupplyLotSchema(db)&&
      exactOriginalCreekWitnessTable(db,'r2_creek_supply_revision',revDdl,true,true)&&
      db.all("SELECT name FROM sqlite_temp_schema WHERE name COLLATE NOCASE='r2_creek_supply_revision' OR "+
        "tbl_name COLLATE NOCASE='r2_creek_supply_revision'",[]).length===0;
    if(originalReturnInFlight)return denyReturn();
    originalReturnInFlight=true;
    try{
      if(!phase(false))return denyReturn();
      const a=actor(s),r=room();
      if(!a||!r||!ownStand(a,H))return deny('return-to-own-bank');
      const current=host.pinOriginalRackReturn?.(s,a);
      const n=changes(),d=data(),version=schema();
      if(!current||!finiteCount(n)||n>Number.MAX_SAFE_INTEGER-5||!finiteCount(d)||!finiteCount(version))return denyReturn();
      const stable=(inside:boolean,w:number)=>phase(inside)&&current(inside)&&ownStand(a,H)&&exactSchema()&&
        data()===d&&schema()===version&&changes()===w&&current(inside)&&phase(inside);
      if(!stable(false,n))return denyReturn();
      const source=[...key,a],where='save=? AND epoch=? AND actor=?';
      const order=()=>db.get('SELECT actor,token,stage,detail FROM main.r2_creek_d3_shore_v1 WHERE '+where,source);
      const raw=order(),j=read(raw);
      const eligible=()=>{
        const adult=physicalAdult();
        const staleCarry=j?.stage==='carrying'&&adult&&near(adult,HOME,.25)&&
          (j.waterRevision!==r!.publicRevision||j.terrainRevision!==r!.terrainRevision);
        return !!j&&(j.stage==='offered'||j.parked===true||!!staleCarry);
      };
      if(!j||!eligible()||typeof raw?.detail!=='string'||!id(j.boardEvent))return deny('rack-not-unused');
      const before=raw.detail,token=j.token,stage=j.stage;
      const hold=()=>db.get('SELECT parts,stockRevision,state,purpose FROM main.r2_creek_supply_handoff WHERE '+where+
        ' AND id=?',[...source,token]);
      const rev=()=>db.get('SELECT rev FROM main.r2_creek_supply_revision WHERE '+where,source)?.rev;
      const h=hold(),oldRev=rev();
      if(h?.state!=='held'||h.purpose!=='d3-branch-rack'||typeof h.parts!=='string'||!finiteCount(h.stockRevision)||
          !finiteCount(oldRev)||h.stockRevision<1||h.stockRevision>oldRev||oldRev>=Number.MAX_SAFE_INTEGER)
        return deny('no-returnable-own-material');
      const parts:unknown=JSON.parse(h.parts);
      if(!Array.isArray(parts)||parts.length!==2)return deny('no-returnable-own-material');
      const board=parts.find(p=>p?.item===151),rope=parts.find(p=>p?.item===160);
      if(board?.count!==2||board.event!==j.boardEvent||rope?.count!==1||!id(rope.event)||rope.event===board.event)
        return deny('no-returnable-own-material');
      const lot=(event:string)=>db.get('SELECT event,item,kind,remaining,request,source,rev,inputs_json '+
        'FROM main.r2_creek_supply_lot WHERE '+where+' AND event=?',[...source,event]);
      const boards=lot(board.event),cord=lot(rope.event);
      if(!boards||!cord||boards.kind!=='craft-two-boards'||cord.kind!=='craft-rope'||
          boards.item!==151||cord.item!==160||boards.remaining!==0||cord.remaining!==0)
        return deny('no-returnable-own-material');
      const materialsAre=(released:boolean)=>
        JSON.stringify(lot(board.event))===JSON.stringify({...boards,remaining:released?2:0})&&
        JSON.stringify(lot(rope.event))===JSON.stringify({...cord,remaining:released?1:0});
      const holdIs=(released:boolean)=>{
        const q=hold();
        return q?.purpose==='d3-branch-rack'&&q.state===(released?'released':'held')&&
          q.parts===h.parts&&q.stockRevision===h.stockRevision&&rev()===oldRev+Number(released);
      };
      const after=JSON.stringify({...j,parked:undefined,stage:'withdrawn'});
      const orderIs=(released:boolean)=>{
        const q=order();
        return q?.actor===a&&q.token===token&&q.stage===(released?'withdrawn':stage)&&q.detail===(released?after:before);
      };
      const committed=()=>orderIs(true)&&holdIs(true)&&materialsAre(true);
      // External seat/file checks precede the final pure same-body and
      // original native roots. An old observation is never an authority.
      if(actor(s)!==a||room()!==r||!host.pinOriginalRackReturn?.(s,a)||!stable(false,n))return denyReturn();
      db.transaction(()=>{
        if(!stable(true,n)||!eligible()||!orderIs(false)||!holdIs(false)||!materialsAre(false)||!stable(true,n))
          throw Error('Changed original unused shore rack');
        if(supply.release(a,token).status!=='released'||!stable(true,n+4)||!holdIs(true)||
            !materialsAre(true)||!stable(true,n+4))throw Error('Unconfirmed original shore parts return');
        if(db.run("UPDATE main.r2_creek_d3_shore_v1 SET stage='withdrawn',detail=? WHERE "+where+
            ' AND token=? AND stage=? AND detail=?',[after,...source,token,stage,before]).changes!==1||
            !committed()||!stable(true,n+5))throw Error('Unconfirmed original shore return');
      });
      return actor(s)===a&&room()===r&&!!host.pinOriginalRackReturn?.(s,a)&&stable(false,n+5)&&committed()&&stable(false,n+5)?
        Object.freeze({status:'rack-withdrawn-materials-returned' as const}):denyReturn();
    }catch{return denyReturn();}finally{originalReturnInFlight=false;}
  }
  const freshSurveyResults=new WeakMap<object,string>();
  /** An original same-frame fresh survey may mirror only personal C1
   * preparation. No authority callback enters the returned native check. */
  function pinOriginalC1Survey(session:S,a:string,token:string) {
    try {
      if(db.isTransactionActive?.()!==false||!/^d3:[a-f0-9]{64}$/.test(token)||actor(session)!==a||
         !hasOriginalD3C1Schema(db))return null;
      const r=room(),p=world.playerPosition(a),adult=physicalAdult();
      if(!r||!p||!adult||!ownStand(a,H)||!near(adult,HOME,.25))return null;
      const {grid,fluid,mobHost,physics,frame}=world,pos=Object.freeze({...p});
      const {publicRevision,terrainRevision,minimumSupply}=r;
      const query='SELECT actor,token,stage,detail FROM main.r2_creek_d3_shore_v1 WHERE save=? AND epoch=? AND actor=? AND token=?';
      const saved=db.get(query,[...key,a,token]),j=read(saved);
      if(!j||j.stage!=='surveyed'||j.parked||j.boardEvent!==null||j.pickFrame!==null||j.doneFrame!==null||
         j.surveyFrame!==frame||j.waterRevision!==publicRevision||j.terrainRevision!==terrainRevision||
         (minimumSupply?!id(j.maintenanceAgainst):j.maintenanceAgainst!==null)||typeof saved?.detail!=='string')return null;
      const detail=saved.detail;
      const current=(inside:boolean)=>{
        try{
          if(db.isTransactionActive?.()!==inside||!hasOriginalD3C1Schema(db)||world.grid!==grid||
             world.fluid!==fluid||world.mobHost!==mobHost||world.physics!==physics||world.frame!==frame||
             r.publicRevision!==publicRevision||r.terrainRevision!==terrainRevision||r.minimumSupply!==minimumSupply||
             physicalAdult()!==adult||!near(adult,HOME,.25)||!ownStand(a,H))return false;
          const now=world.playerPosition(a),levels=pool(),vital=world.vitalsOf(a);
          if(now?.x!==pos.x||now.y!==pos.y||now.z!==pos.z||!vital||vital.downed||
             !Number.isFinite(vital.hp)||vital.hp<=0||!levels||
             !surveyBank(levels,grid.fieldsAt(...RACK))||!levels.every((n,i)=>n===j.levels[i]))return false;
          const row=db.get(query,[...key,a,token]);
          return row?.actor===a&&row.token===token&&row.stage==='surveyed'&&row.detail===detail&&
            db.isTransactionActive?.()===inside;
        }catch{return false;}
      };
      return current(false)?current:null;
    }catch{return null;}
  }

  /** Extra authority applies only to the same actual successful native
   * survey, while the original body, trusted session and frame are alive.
   * A raw survey row or a matching numeric frame cannot mint this fact. */
  type OriginalHotSurvey=Readonly<{session:S;actor:string;token:string;frame:number;
    foot(inside:boolean):boolean;original(inside:boolean):boolean}>;
  const hotOwnSurvey=new WeakMap<object,OriginalHotSurvey>();
  const realSurveyPhase=(inside:boolean)=>hasOriginalNodeSqliteAdapter(db)&&
    readOriginalNodeSqliteNativeTransactionActive(db)===inside&&db.isTransactionActive?.()===inside;
  function rememberFreshOriginalSurvey(session:S,a:string,result:object,foot:((inside:boolean)=>boolean)|null){
    try{
      const token=freshSurveyResults.get(result),frame=world.frame,body=world.physics.bodies.get(a),r=room();
      if(!formalSettledWork||!token||!body||!foot||r?.minimumSupply!==false||r.publicRevision!==0||
         !realSurveyPhase(false)||!foot(false))return;
      const native=pinOriginalC1Survey(session,a,token);
      if(!native||!native(false)||!foot(false)||world.frame!==frame||world.physics.bodies.get(a)!==body||
         !realSurveyPhase(false))return;
      hotOwnSurvey.set(body,Object.freeze({session,actor:a,token,frame,foot,original:native}));
    }catch{/* Unavailable extra retry proof does not rewrite the original survey outcome. */}
  }
  function pinSameFrameOriginalC1Survey(session:S,a:string,token:string) {
    try{
      const body=world.physics.bodies.get(a),saved=body?hotOwnSurvey.get(body):undefined;
      if(!formalSettledWork||!body||!saved||saved.session!==session||saved.actor!==a||saved.token!==token||
         saved.frame!==world.frame||!realSurveyPhase(false)||!saved.foot(false)||!saved.original(false))return null;
      // Reuse the existing pure raw/current original survey proof inside
      // the original chapter root; account/seat checks only run while idle.
      const current=(inside:boolean)=>realSurveyPhase(inside)&&hotOwnSurvey.get(body)===saved&&
        world.physics.bodies.get(a)===body&&world.frame===saved.frame&&(inside||saved.foot(false))&&
        saved.original(inside)&&hotOwnSurvey.get(body)===saved&&world.physics.bodies.get(a)===body&&
        world.frame===saved.frame&&realSurveyPhase(inside);
      return current(false)?current:null;
    }catch{return null;}
  }
  return Object.freeze({
    reconcile,
    /** The weak server-side mark exists only on the original successful
     * fresh write result. A same-revision read or an old object cannot create it. */
    freshSurveyWorkId(result:object){return freshSurveyResults.get(result)??null;},
    observe(session:S,request:string){
      const a=actor(session),r=room(),adult=physicalAdult(),levels=pool();
      if(!a||!r||!id(request)||!host.ownEcologyAccepted(a)||!ready(levels)||!adult||!near(adult,HOME,.25)||!levels||
        !ownStand(a,H))return deny('observe-living-adult-from-own-safe-bank');
      const foot=pinFormalWorkFoot(session,a,r,H);
      try{const result=db.transaction(()=>{
        const j=own(a),existing=verifiedPublic(r);
        if(r.minimumSupply&&!existing)return deny('need-real-existing-public-flow');
        if(j&&j.stage!=='withdrawn'){
          if(j.parked||j.stage!=='surveyed')return deny('already-assigned-shore-work');
          if(j.terrainRevision===r.terrainRevision&&j.waterRevision===r.publicRevision)return {status:'own-bank-survey' as const};
          // No hold exists during survey; a fresh physical survey can replace stale measurements.
        }
        const token='d3:'+createHash('sha256').update(JSON.stringify([...key,a,request,r.publicRevision,r.terrainRevision])).digest('hex');
        if(j?.stage==='withdrawn'&&j.token===token)return deny('survey-needs-new-request');
        if(foot?.(true)!==true)return deny('need-original-settled-shore-foot');
        update({actor:a,token,stage:'surveyed',boardEvent:null,terrainRevision:r.terrainRevision,waterRevision:r.publicRevision,
          surveyFrame:world.frame,pickFrame:null,doneFrame:null,levels,maintenanceAgainst:existing?.eventId??null});
        if(foot?.(true)!==true)throw lostWorkFoot;
        const result={status:'own-bank-survey' as const};
        freshSurveyResults.set(result,token);
        return result;
      });
      rememberFreshOriginalSurvey(session,a,result,foot);
      return result;
      }catch(error){if(error===lostWorkFoot)return lostOriginalWorkFoot();throw error;}
    },
    pinOriginalC1Survey,
    pinSameFrameOriginalC1Survey,
    offerRack(session:S){
      if(needsRecovery&&!reconcile())return deny('shore-work-unconfirmed');
      const a=actor(session),r=room();
      if(!a||!r||!host.ownEcologyAccepted(a)||!ready()||!ownStand(a,H)||!physicalAdult()||
          (host.ownsActiveCarry&&host.ownsActiveCarry(a,false)!==true))return deny('return-to-safe-nest-lookout');
      const foot=pinFormalWorkFoot(session,a,r,H);
      if(foot?.(false)!==true)return deny('need-original-settled-shore-foot');
      const ownRoot=host.nativePairHold===undefined||db.isTransactionActive?.()===false,refused=Symbol('unknown paired native rack hold');
      try{return db.transaction(()=>{
        const j=own(a);
        if(!j||j.stage!=='surveyed'||active()||r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision)
          return deny('no-current-observation-or-bank-in-use');
        if(r.minimumSupply&&(!j.maintenanceAgainst||verifiedPublic(r)?.eventId!==j.maintenanceAgainst))
          return deny('need-real-existing-public-flow');
        if(host.ownsActiveCarry&&host.ownsActiveCarry(a,true)!==true)return deny('recheck-current-route');
        if(j.parked){
          const adult=physicalAdult();
          if(!adult||!near(adult,HOME,.07)||!holdsOriginal(j)||!permitted(j,r,true)||actor(session)!==a||
             !ownStand(a,H))return deny('recheck-original-rack');
          const resumed={...j};
          delete resumed.parked;
          if(foot?.(true)!==true)return deny('need-original-settled-shore-foot');
          update({...resumed,stage:'offered',surveyFrame:world.frame});
          if(foot?.(true)!==true)throw lostWorkFoot;
          return {status:'rack-at-rock-with-held-materials' as const};
        }
        const sources=supply.sources(a);
        if(!sources)return deny('no-current-observation-or-bank-in-use');
        if(foot?.(true)!==true)return deny('need-original-settled-shore-foot');
        const link=host.nativePairHold===undefined?'solo':ownRoot?host.nativePairHold(session,j.token):'unknown';
        if(link==='unknown')throw refused;
        if(foot?.(true)!==true)throw lostWorkFoot;
        const held=supply.reserve(a,'d3-branch-rack',j.token,sources.stockRevision,sources.boards.eventId);
        if(held.status!=='held'){
          if(link==='paired')throw refused;
          return deny(held.reason);
        }
        if(foot?.(true)!==true)throw lostWorkFoot;
        update({...j,stage:'offered',boardEvent:sources.boards.eventId});
        if(foot?.(true)!==true)throw lostWorkFoot;
        return {status:'rack-at-rock-with-held-materials' as const};
      });}catch(error){if(error===lostWorkFoot)return lostOriginalWorkFoot();if(error===refused)return deny('own-native-pair-rack-not-held');throw error;}
    },
    readParked(session:S){
      try {
        if(db.isTransactionActive?.()!==false)return null;
        const a=actor(session),j=a?own(a):null;
        if(!a||!j?.parked||!holdsOriginal(j)||actor(session)!==a||db.isTransactionActive?.()!==false)return null;
        return Object.freeze({status:'own-parked-rack' as const,request:j.token,boards:2,rope:1});
      } catch {return null;}
    },
    releaseUnused(session:S){
      if(host.pinOriginalRackReturn)return returnOriginalRack(session);
      try {
        const a=actor(session);
        if(!a||!ownStand(a,H))return deny('return-to-own-bank');
        // The supply release nests on this connection. Only this outer commit
        // makes both the original handoff and the original shore row final.
        if(db.isTransactionActive?.()!==false)return deny('shore-return-unconfirmed');
        const result=db.transaction(()=>{
          if(db.isTransactionActive?.()!==true)throw Error('No shore return transaction');
          const row=db.get('SELECT *'+stmt+' AND actor=?',[...key,a]);
          const j=read(row),r=room(),adult=physicalAdult();
          if(!j||!r||typeof row?.detail!=='string')return deny('rack-not-unused');
          const staleCarry=j.stage==='carrying'&&adult&&near(adult,HOME,.25)&&
            (j.waterRevision!==r.publicRevision||j.terrainRevision!==r.terrainRevision);
          if(j.stage!=='offered'&&!j.parked&&!staleCarry)return deny('rack-not-unused');

          const partsAt=(state:'held'|'released')=>db.get(
            "SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? AND purpose='d3-branch-rack' AND state=?",
            [...key,a,j.token,state])?.parts;
          const held=partsAt('held');
          if(typeof held!=='string'||!id(j.boardEvent))return deny('no-returnable-own-material');
          const parts:unknown=JSON.parse(held);
          if(!Array.isArray(parts)||parts.length!==2)return deny('no-returnable-own-material');
          const board=parts.find(p=>p?.item===151),rope=parts.find(p=>p?.item===160);
          if(board?.count!==2||board.event!==j.boardEvent||rope?.count!==1||!id(rope.event)||rope.event===board.event)
            return deny('no-returnable-own-material');
          const remaining=(event:string,item:number,kind:string)=>db.get(
            'SELECT remaining FROM r2_creek_supply_lot WHERE save=? AND epoch=? AND actor=? AND event=? AND item=? AND kind=?',
            [...key,a,event,item,kind])?.remaining;
          // Both original craft lots were reserved in full (two boards, one rope).
          if(remaining(board.event,151,'craft-two-boards')!==0||remaining(rope.event,160,'craft-rope')!==0)
            return deny('no-returnable-own-material');

          const out=supply.release(a,j.token);
          if(out.status!=='released')return deny(out.reason);
          const detail=JSON.stringify({...j,parked:undefined,stage:'withdrawn'});
          const changed=db.run("UPDATE r2_creek_d3_shore_v1 SET stage='withdrawn',detail=? WHERE save=? AND epoch=? AND actor=? AND token=? AND stage=? AND detail=?",
            [detail,...key,a,j.token,j.stage,row.detail]);
          if(changed.changes!==1||db.get("SELECT detail"+stmt+" AND actor=? AND token=? AND stage='withdrawn'",
              [...key,a,j.token])?.detail!==detail||partsAt('released')!==held||
              remaining(board.event,151,'craft-two-boards')!==2||remaining(rope.event,160,'craft-rope')!==1||
              room()!==r||actor(session)!==a||!ownStand(a,H)||db.isTransactionActive?.()!==true)
            throw Error('Unconfirmed original shore return');
          return {status:'rack-withdrawn-materials-returned' as const};
        });
        return db.isTransactionActive?.()===false?result:deny('shore-return-unconfirmed');
      } catch {
        // A rollback or an unknown outer result is not a return receipt.
        return deny('shore-return-unconfirmed');
      }
    },
    // Call after ordinary WorldSim updates AOI + physical position. No seat,
    // target coordinates, synthetic event, or client time enters this function.
    afterMobTick(){
      if(!mayHaveWork)return;
      if(needsRecovery){reconcile();return;}
      try {
        // If the exact native adult is demonstrably between the original
        // stations, none of the three existing transitions can happen now.
        // Missing or uncertain body/adapter retains the earlier read path.
        if(hasOriginalNodeSqliteAdapter(db)){
          const adult=physicalAdult();
          if(adult&&!near(adult,HOME,.07)&&!near(adult,TAKE,.07)&&!near(adult,TURN,.07))return;
        }
        const j=moving(),frame=world.frame;
        if(!j)return;
        if(returnedHome(j,false)){
          db.transaction(()=>{
            const saved=active();
            if(!saved||JSON.stringify(saved)!==JSON.stringify(j)||world.frame!==frame||
               !holdsOriginal(saved)||!returnedHome(saved,true))return;
            update({...saved,stage:'surveyed',parked:true,pickFrame:null,doneFrame:null});
          });
          return;
        }
        if(j.stage==='offered'&&frame>j.surveyFrame&&station(j,TAKE,false)){
          const proof=db.transaction(()=>{
            const levels=verifyStation(j,TAKE,frame),rack=levels&&stationRack(j,'held');
            if(!levels||!rack)throw Error('Changed Creek pickup');
            const carrying:Job={...j,stage:'carrying',pickFrame:frame,levels};
            update(carrying);
            return {job:JSON.stringify(carrying),...rack};
          });
          picked=db.isTransactionActive?.()===false?proof:null;
          return;
        }
        if(j.stage!=='carrying'||j.pickFrame===null||frame<=j.pickFrame||!station(j,TURN,false))return;
        // Independent durable ecology fact: the same adult crossed two real dry
        // stations on different authority ticks. Never consumes a D1 hold.
        const proof=picked;
        if(!proof||proof.job!==JSON.stringify(j))return deny('shore-work-unconfirmed');
        const result=supply.consumeForWork(j.actor,j.token,'d3-branch-rack',h=>{
          // The supply transaction has just changed held -> used. Reject
          // differences on either side of that write to roll both rows back.
          if(h.state!=='held'||h.id!==j.token||h.stockRevision!==proof.revision||
             JSON.stringify(h.parts)!==proof.parts)return false;
          const levels=verifyStation(j,TURN,frame),rack=levels&&stationRack(j,'used');
          if(!levels||!rack||rack.parts!==proof.parts||rack.revision!==proof.revision)return false;
          update({...j,stage:'relocated',levels,doneFrame:frame});
          return true;
        });
        if(result.status==='consumed-by-authorized-work')picked=null;
        return result;
      } catch {
        // A failed D3 journal or stock read cannot abort the whole room tick.
        // Keep the hint dirty. Re-read the single durable job on the next step.
        mayHaveWork=true;
        return deny('shore-work-unconfirmed');
      }
    },
    installedBranchFrame(){
      const hasFrame=moving()??read(db.get('SELECT *'+stmt+" AND stage='relocated' ORDER BY actor LIMIT 1",key));
      return room()&&hasFrame?{kind:'shore-branch-rack' as const,at:RACK,scope}:null;
    },
    // Presentation only: same logical branch transitions from rack to the
    // living adult's physical body to the dry stash. It is never loot.
    branchBody(){
      if(!room())return null;
      const j=moving();
      if(j?.stage==='offered')return {phase:'on-frame' as const,at:center(RACK)};
      if(j?.stage==='carrying'){
        const p=physicalAdult();return p?{phase:'with-adult' as const,at:{x:p.x,y:p.y}}:null;
      }
      const done=read(db.get('SELECT *'+stmt+" AND stage='relocated' ORDER BY actor LIMIT 1",key));
      return done?{phase:'stashed-on-dry-bank' as const,at:center(TURN)}:null;
    },
    ownPreparation(actorId:string):CreekActionEvidence|null {
      const j=room()?own(actorId):null;
      return j&&j.stage!=='withdrawn'?{scope,actorId,eventId:j.token,applied:true,route:'ecology',
        stage:'prepare',kind:'branch-survey',mode:'original'}:null;
    },
    /** The owner's durable paid work is signed at the genuine inspection stand,
     * against the already commissioned water. This path owns zero public writes. */
    signMaintenance(session:S) {
      const a=actor(session),r=room();
      if(!a||!r||!host.ownEcologyAccepted(a)||!ready()||!ownStand(a,OPERATE))return deny('inspect-own-maintained-shore-at-control');
      const foot=pinFormalWorkFoot(session,a,r,OPERATE);
      try{return db.transaction(()=>{
        const j=own(a),p=verifiedPublic(r);
        if(!p||!j||!j.maintenanceAgainst||j.maintenanceAgainst!==p.eventId||
          j.stage!=='relocated'||j.pickFrame===null||j.doneFrame===null||j.pickFrame>=j.doneFrame||
          r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision)return deny('need-own-adult-transfer-on-current-flow');
        const used=db.get("SELECT parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? AND purpose='d3-branch-rack' AND state='used'",
          [...key,a,j.token]);
        if(!used)return deny('need-own-used-rack');
        if(j.maintenanceSigned!==true){
          if(foot?.(true)!==true)return deny('need-original-settled-shore-foot');
          let visit:ReturnType<typeof captureCreekMaintenanceVisit>=null;
          try {
            if(actor(session)===a&&room()===r&&ownStand(a,OPERATE)&&sameRackParts(j,used.parts)&&
               Number.isSafeInteger(j.pickFrame)&&j.pickFrame>=0&&Number.isSafeInteger(j.doneFrame)&&j.doneFrame<=world.frame)
              visit=captureCreekMaintenanceVisit(host.nativeMaintenanceVisit,session,ownWork(j,p.eventId));
          } catch { /* Only the optional proof is unknown. */ }
          const {nativeWorkVisit:_unstamped,...job}=j;
          if(foot?.(true)!==true)return deny('need-original-settled-shore-foot');
          update({...job,maintenanceSigned:true,...(visit===null?{}:{nativeWorkVisit:visit})});
          if(foot?.(true)!==true)throw lostWorkFoot;
        }
        return Object.freeze({status:'own-shore-maintenance-signed' as const});
      });}catch(error){return error===lostWorkFoot?lostOriginalWorkFoot():deny('maintenance-ledger-unavailable');}
    },
    nativePairPristine(session:S){
      try {
        const a=actor(session);
        return !!a&&db.isTransactionActive?.()===true&&own(a)===null&&!supply.hasHeldHandoff(a);
      }catch{return false;}
    },
    nativeOwnMaintenance(session:S,phase:'idle'|'active'='idle') {return readSignedMaintenance(session,phase)?.work??null;},
    /** The exact #801 receipt and two original rows, no authority call in the C1 root. */
    pinOwnD3C1Maintenance(session:S):CreekD3C1Stamp|null {
      try {
        if(db.isTransactionActive?.()!==false||!hasOriginalD3C1Schema(db))return null;
        const saved=readSignedMaintenance(session);
        if(!saved||saved.work.kind!=='d3-shore-sign'||typeof saved.detail!=='string'||typeof saved.parts!=='string')return null;
        const {work,detail,parts}=saved;
        const unchanged=(inside:boolean)=>{
          try {
            if(db.isTransactionActive?.()!==inside||!hasOriginalD3C1Schema(db))return false;
            const job=db.get(`SELECT stage,detail FROM main.r2_creek_d3_shore_v1
              WHERE save=? AND epoch=? AND actor=? AND token=?`,[...key,work.actorId,work.workId]);
            const hold=db.get(`SELECT parts,purpose,state FROM main.r2_creek_supply_handoff
              WHERE save=? AND epoch=? AND actor=? AND id=?`,[...key,work.actorId,work.workId]);
            return job?.stage==='relocated'&&job.detail===detail&&hold?.purpose==='d3-branch-rack'&&
              hold.state==='used'&&hold.parts===parts&&db.isTransactionActive?.()===inside;
          }catch{return false;}
        };
        return unchanged(false)?Object.freeze({fact:work,unchanged}):null;
      }catch{return null;}
    },
    ownMaintenance(actorId:string):CreekActionEvidence|null {
      const j=room()?own(actorId):null;
      return j?.stage==='relocated'&&j.maintenanceSigned===true
        ?{scope,actorId,eventId:j.token,applied:true,route:'ecology',stage:'work',kind:'safe-branch-flow',mode:'equivalent'}:null;
    },
    /** The original already-relocated rack and used materials from this
     * person's actual first water. Only this pure read is returned to C1. */
    pinOriginalC1FirstFlow(session:S,a:string,token:string,revision:number,terrainRevision:number) {
      try{
        if(db.isTransactionActive?.()!==false||!/^d3:[a-f0-9]{64}$/.test(token)||actor(session)!==a||
           !Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(terrainRevision)||terrainRevision<1||
           !hasOriginalD3C1Schema(db))return null;
        const r=room(),p=world.playerPosition(a);
        if(!r||!p||!ownStand(a,OPERATE))return null;
        const {grid,fluid,physics,frame}=world,pose=Object.freeze({...p});
        const job='SELECT actor,token,stage,detail FROM main.r2_creek_d3_shore_v1 WHERE save=? AND epoch=? AND actor=? AND token=?';
        const custody="SELECT purpose,state,parts FROM main.r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=?";
        const args=[...key,a,token],saved=db.get(job,args),item=db.get(custody,args),j=read(saved);
        if(!j||j.stage!=='relocated'||j.maintenanceAgainst!=null||j.maintenanceSigned===true||
           j.waterRevision!==revision-1||j.terrainRevision!==terrainRevision-1||j.pickFrame===null||j.doneFrame===null||
           !Number.isSafeInteger(j.pickFrame)||!Number.isSafeInteger(j.doneFrame)||j.pickFrame<0||
           j.doneFrame<=j.pickFrame||j.doneFrame>frame||typeof saved?.detail!=='string'||
           item?.purpose!=='d3-branch-rack'||item.state!=='used'||typeof item.parts!=='string'||
           !sameRackParts(j,item.parts))return null;
        const detail=saved.detail,parts=item.parts;
        const current=(inside:boolean)=>{
          try{
            if(db.isTransactionActive?.()!==inside||!hasOriginalD3C1Schema(db)||world.grid!==grid||
               world.fluid!==fluid||world.physics!==physics||world.frame!==frame||!r.minimumSupply||
               r.publicRevision!==revision||r.terrainRevision!==terrainRevision||!ownStand(a,OPERATE)||
               !surveyBank(pool(),grid.fieldsAt(...RACK)))return false;
            const v=world.vitalsOf(a),n=world.playerPosition(a);
            if(!n||n.x!==pose.x||n.y!==pose.y||n.z!==pose.z||!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0)return false;
            const latest=db.get(job,args),handoff=db.get(custody,args);
            return latest?.actor===a&&latest.token===token&&latest.stage==='relocated'&&latest.detail===detail&&
              handoff?.purpose==='d3-branch-rack'&&handoff.state==='used'&&handoff.parts===parts&&db.isTransactionActive?.()===inside;
          }catch{return false;}
        };
        return current(false)?current:null;
      }catch{return null;}
    },
    /** Only the old original first-flow journal retry: the actual original
     * relocated job and used rack, not today's standing place, public water,
     * animal or current frame. Late signed maintenance has its own receipt. */
    pinOriginalC1HistoricalFirstFlow(session:S,a:string,token:string,revision:number,terrainRevision:number) {
      try{
        if(db.isTransactionActive?.()!==false||readOriginalNodeSqliteNativeTransactionActive(db)!==false||
           !/^d3:[a-f0-9]{64}$/.test(token)||!id(a)||actor(session)!==a||!room()||
           !Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(terrainRevision)||terrainRevision<1||
           !hasOriginalD3C1Schema(db))return null;
        const job='SELECT actor,token,stage,detail FROM main.r2_creek_d3_shore_v1 WHERE save=? AND epoch=? AND actor=? AND token=? LIMIT 2';
        const custody='SELECT purpose,state,parts FROM main.r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? LIMIT 2';
        const args=[...key,a,token],jobs=db.all(job,args),items=db.all(custody,args);
        const saved=jobs[0],item=items[0],j=read(saved);
        if(jobs.length!==1||items.length!==1||!j||j.actor!==a||j.token!==token||j.stage!=='relocated'||
           j.maintenanceAgainst!=null||j.maintenanceSigned===true||
           j.waterRevision!==revision-1||j.terrainRevision!==terrainRevision-1||j.pickFrame===null||j.doneFrame===null||
           !Number.isSafeInteger(j.pickFrame)||!Number.isSafeInteger(j.doneFrame)||j.pickFrame<0||j.doneFrame<=j.pickFrame||
           typeof saved?.detail!=='string'||item?.purpose!=='d3-branch-rack'||item.state!=='used'||
           typeof item.parts!=='string'||!sameRackParts(j,item.parts))return null;
        const detail=saved.detail,parts=item.parts;
        const current=(inside:boolean)=>{
          try{
            if(db.isTransactionActive?.()!==inside||readOriginalNodeSqliteNativeTransactionActive(db)!==inside||
               !hasOriginalD3C1Schema(db))return false;
            const latest=db.all(job,args),handoffs=db.all(custody,args),now=latest[0],held=handoffs[0];
            return latest.length===1&&handoffs.length===1&&now?.actor===a&&now.token===token&&now.stage==='relocated'&&
              now.detail===detail&&held?.purpose==='d3-branch-rack'&&held.state==='used'&&held.parts===parts&&
              db.isTransactionActive?.()===inside&&readOriginalNodeSqliteNativeTransactionActive(db)===inside;
          }catch{return false;}
        };
        return actor(session)===a&&current(false)?current:null;
      }catch{return null;}
    },
    /** Paid shore work stays in history. Opening water additionally needs
     * the current living owner, still on this route and at the real control. */
    ownSafeWindow(session:S):CreekEcologyWindow|null{
      try{
        const a=actor(session),r=room();
        if(!a||!r||r.minimumSupply||!ownStand(a,OPERATE))return null;
        const v=world.vitalsOf(a);
        if(!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||
          host.ownEcologyAccepted(a)!==true||host.mayOperatePublicWater(a)!==true||!ready())return null;
        const j=own(a);
        if(!j||j.stage!=='relocated'||j.pickFrame===null||j.doneFrame===null||j.doneFrame<=j.pickFrame||
          r.publicRevision!==j.waterRevision||r.terrainRevision!==j.terrainRevision||room()!==r)return null;
        return Object.freeze({scope:Object.freeze({worldSaveId:realm.worldSaveId,saveEpoch:realm.saveEpoch,mapVersion:realm.mapVersion}),
          actorId:a,eventId:j.token,kind:'adult-relocated-shore-branch' as const,waterRevision:j.waterRevision,
          terrainRevision:j.terrainRevision,adultId:CREEK_PROTECTED_ADULT,pickFrame:j.pickFrame,
          doneFrame:j.doneFrame,nestLevels:Object.freeze([...j.levels])});
      }catch{return null;} // Fail this window read only; do not stall another worker or rewrite history.
    },
  });
}
