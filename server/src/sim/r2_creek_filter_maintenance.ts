/** After public water exists, a private inspection strainer is real dry-station
 * work, not another valve. Only its owner may fit/return the parts. Its two
 * durable cells do not occupy the public WorldGrid, alter flow, or grant loot. */
import { createHash } from 'node:crypto';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { canEnter,isSolidObj } from '../../../shared/world/passable.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { hasOriginalNodeSqliteAdapter,readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import { WorldSim } from './world_sim.ts';
import { exactOriginalCreekWitnessTable } from '../db/r2_native_creek_witness_schema.ts';
import { openCreekWorkshopSupply,hasOriginalCreekSupplyHandoffSchema,hasOriginalCreekSupplyLotSchema,type CreekSupplyPortion } from '../db/r2_creek_workshop_supply.ts';
import type { CreekActionEvidence,CreekPublicCommission } from '../quests/r2_creek_bay_chapter.ts';
import { captureCreekMaintenanceVisit,readCreekMaintenanceVisit,type CreekMaintenanceVisitAuthority }
  from '../quests/r2_creek_native_maintenance_visit.ts';
import { CREEK_D1_STATIONS } from './r2_creek_repair_works.ts';
import type { CreekLiveWater } from './r2_creek_repair_room.ts';
import { FluidKind } from '../world/fluid.ts';
import { losBlocked } from '../world/vision.ts';
import { readCreekBayHydraulicGauges } from '../world/chapters/creek_bay_hydraulics.ts';

type Scope=CreekLiveWater['scope'];
type Ties='rope'|'stone';
type Reading=Readonly<{inlet:number;split:number;homes:number;nursery:number;nest:number}>;
type Cell=readonly [number,number];
type Order={token:string;visitRev:number;terrainRev:number;publicEvent:string;stage:'sampled'|'held'|'installed'|'returned';
  map:string;reading:Reading;tie:Ties|null;board:string|null;nativeWorkVisit?:unknown};
export interface CreekFilterMaintenanceHost<S>{
  openedSave():{connection:SqlConnection;scope:Scope}|null;
  room():CreekLiveWater|null;
  seatOf(session:S):{actorId:string;scope:Scope;region:'creek-bay'}|null;
  ownRepairAccepted(actorId:string):boolean;
  latestMinimumCommission():CreekPublicCommission|null;
  readonly nativeMaintenanceVisit?:CreekMaintenanceVisitAuthority<S>;
  /** Only the original formal native owner at this exact physical return bench. */
  readonly pinOriginalFilterReturn?:(s:S,a:string)=>((active:boolean)=>boolean)|null;
  /** Explicit author pair only; reserve and its exact link roll back together. */
  readonly nativePairHold?:(session:S,workId:string)=>'solo'|'paired'|'unknown';
}
const key=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,90}$/.test(v);
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const knownTie=(v:unknown):v is Ties=>v==='rope'||v==='stone';
const holdKind=(t:Ties)=>t==='rope'?'d1-rope' as const:'d1-stone' as const;
const station=CREEK_D1_STATIONS.control;
const panels=Object.freeze(['intake-left','intake-right'] as const);
const waterMouths=[[57,40],[48,43],[61,48]] as const;
const gatePairs={repair:[[51,11],[56,40]],ecology:[[55,8],[58,40]],courier:[[54,11],[57,39]]} as const;
const fields=['inlet','split','homes','nursery','nest'] as const;
const originalFilterDdl=`CREATE TABLE IF NOT EXISTS r2_creek_d1_filter_order (
    save TEXT NOT NULL,epoch TEXT NOT NULL,content TEXT NOT NULL,actor TEXT NOT NULL,
    token TEXT NOT NULL,stage TEXT NOT NULL CHECK(stage IN ('sampled','held','installed','returned')),detail TEXT NOT NULL,
    PRIMARY KEY(save,epoch,content,actor),UNIQUE(save,epoch,content,actor,token)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS r2_creek_d1_private_filter (
    save TEXT NOT NULL,epoch TEXT NOT NULL,content TEXT NOT NULL,actor TEXT NOT NULL,token TEXT NOT NULL,
    slot TEXT NOT NULL CHECK(slot IN ('intake-left','intake-right')),
    object_id INTEGER NOT NULL CHECK(object_id=151),source_event TEXT NOT NULL,
    CHECK(length(source_event)>0), PRIMARY KEY(save,epoch,content,actor,slot),
    FOREIGN KEY(save,epoch,content,actor,token) REFERENCES r2_creek_d1_filter_order(save,epoch,content,actor,token)
  ) STRICT;`;
const originalSupplyRevDdl=`CREATE TABLE IF NOT EXISTS r2_creek_supply_revision(save TEXT,epoch TEXT,actor TEXT,rev INTEGER NOT NULL,
      PRIMARY KEY(save,epoch,actor)) STRICT;`;
function validReading(d:Reading|null|undefined){
  return !!d&&fields.every(k=>Number.isSafeInteger(d[k])&&d[k]>0)&&d.nest>=280&&d.nest<=650;
}

export function bindCreekFilterMaintenance<S>(db:SqlConnection,scope:Scope,host:CreekFilterMaintenanceHost<S>) {
  const expected=Object.freeze({...scope}), initial=host.room();
  const same=(d:Scope)=>d.worldNamespace===expected.worldNamespace&&d.contentRevision===expected.contentRevision&&
    d.worldSaveId===expected.worldSaveId&&d.saveEpoch===expected.saveEpoch&&d.mapVersion===expected.mapVersion;
  const room=()=>{const r=host.room(),o=host.openedSave();return r&&r===initial&&o?.connection===db&&same(r.scope)&&same(o.scope)?r:null;};
  if(!room()||!key(scope.worldSaveId)||!key(scope.saveEpoch)||db.isTransactionActive?.()!==false)
    throw Error('Open current formal Creek save before mounting the strainer bench');
  const supply=openCreekWorkshopSupply(db,expected), prefix=[scope.worldSaveId,scope.saveEpoch,scope.contentRevision];
  const where='save=? AND epoch=? AND content=? AND actor=?';
  const ownKey=(a:string)=>[...prefix,a];
  db.exec(originalFilterDdl);
  function actor(s:S){const a=host.seatOf(s);return room()&&a?.region==='creek-bay'&&same(a.scope)&&key(a.actorId)?a.actorId:null;}
  function own(a:string):Order|null {
    const r=db.get('SELECT token,stage,detail FROM r2_creek_d1_filter_order WHERE '+where,ownKey(a));
    if(!r)return null;
    const d=JSON.parse(String(r.detail)) as Order;
    if(r.token!==d.token||r.stage!==d.stage||d.map!==expected.mapVersion||!key(d.token)||!key(d.publicEvent)||
       !Number.isSafeInteger(d.visitRev)||d.visitRev<1||!Number.isSafeInteger(d.terrainRev)||d.terrainRev<0||
       !validReading(d.reading)||(d.tie!==null&&!knownTie(d.tie))||
       ((d.stage==='held'||d.stage==='installed')&&(!d.tie||!key(d.board))))throw Error('Damaged private filter order');
    return d;
  }
  function set(a:string,d:Order){
    db.run(`INSERT INTO r2_creek_d1_filter_order VALUES(?,?,?,?,?,?,?) ON CONFLICT(save,epoch,content,actor)
      DO UPDATE SET token=excluded.token,stage=excluded.stage,detail=excluded.detail`,[...ownKey(a),d.token,d.stage,JSON.stringify(d)]);
  }
  function meter(r:CreekLiveWater) {
    const c=r.minimumSupply?host.latestMinimumCommission():null;
    if(!c||c.action!=='minimum-supply-applied'||!c.applied||!key(c.eventId)||c.revision!==r.publicRevision||
       c.revision!==c.priorRevision+1||c.scope.worldSaveId!==scope.worldSaveId||c.scope.saveEpoch!==scope.saveEpoch||
       c.scope.mapVersion!==scope.mapVersion||!c.homesSupplied||!c.nurserySupplied||!c.nestProtected||
       (c.route!=='repair'&&c.route!=='ecology'&&c.route!=='courier'))return null;
    const w=r.world;
    if(!gatePairs[c.route].every(([x,y])=>w.grid.objIdAt(x,y)===0&&w.grid.fieldsAt(x,y).base===BaseFluid.SHALLOW_WATER)||
       w.grid.objIdAt(71,56)!==351||w.fluid.amountAt(71,56)!==0||
       !waterMouths.every(([x,y])=>w.fluid.kindAt(x,y)===FluidKind.WATER))return null;
    const g=readCreekBayHydraulicGauges(w.fluid);
    return validReading(g)?{id:c.eventId,rev:c.revision,terrain:r.terrainRevision,reading:g}:null;
  }
  const unchanged=(d:Order,m:NonNullable<ReturnType<typeof meter>>)=>
    d.publicEvent===m.id&&d.visitRev===m.rev&&d.terrainRev===m.terrain;
  function there(a:string,r:CreekLiveWater,at:Cell,expectedObj:number){
    const w=r.world,p=w.playerPosition(a);
    if(!p||p.z!==0||Math.hypot(p.x-at[0]-.5,p.y-at[1]-.5)>2.5)return false;
    const ownCell=w.grid.fieldsAt(Math.floor(p.x),Math.floor(p.y)),t=w.grid.fieldsAt(...at);
    return ownCell.obj===0&&ownCell.floor===2&&ownCell.elev===Elevation.GROUND&&t.obj===expectedObj&&
      t.floor===2&&t.elev===Elevation.GROUND&&w.fluid.amountAt(Math.floor(p.x),Math.floor(p.y))===0&&w.fluid.amountAt(...at)===0&&
      !losBlocked(p.x,p.y,at[0]+.5,at[1]+.5,(x,y)=>(x!==at[0]||y!==at[1])&&isSolidObj(w.grid.objIdAt(x,y)));
  }
  /** Existing formal-only filter-return participant selects the stricter
   * new private strainer work posture. Never call that return permission
   * for an inspection, material hold or installation. Other editions retain
   * the old behavior, and a missing native proof cannot pick that fallback. */
  const formalSettledWork=host.pinOriginalFilterReturn!==undefined;
  const lostWorkFoot=Symbol('lost original settled strainer work foot');
  function lostOriginalWorkFoot(){
    try{return hasOriginalNodeSqliteAdapter(db)&&readOriginalNodeSqliteNativeTransactionActive(db)===false&&
      db.isTransactionActive?.()===false?deny('need-original-settled-filter-foot'):deny('verify-filter-ledger');}
    catch{return deny('verify-filter-ledger');}
  }
  function pinFormalWorkFoot(s:S,a:string,r:CreekLiveWater,target:Cell,obj:number):((inside:boolean)=>boolean)|null{
    if(!formalSettledWork)return ()=>true;
    try{
      const phase=(inside:boolean)=>hasOriginalNodeSqliteAdapter(db)&&
        readOriginalNodeSqliteNativeTransactionActive(db)===inside&&db.isTransactionActive?.()===inside;
      const w=r.world;
      if(!phase(false)||!(w instanceof WorldSim)||Object.getPrototypeOf(w)!==WorldSim.prototype||
         !w.terrainCollision||w.worldSeed!==0x7258||w.sizeCells!==96||
         !/^r2:creek:[a-zA-Z0-9._-]{1,88}$/.test(w.roomId))return null;
      const visit=host.nativeMaintenanceVisit,{grid,fluid,physics,frame}=w,
        body=physics.bodies.get(a),at=w.playerPosition(a);
      if(!visit||visit.roomId!==w.roomId||!body||!at||!Number.isSafeInteger(frame)||frame<0)return null;
      const pos=Object.freeze({x:at.x,y:at.y,z:at.z}),radius=RADIUS_PLAYER,
        prior=visit.ownVisit(s,a,'idle');
      if(!prior||!Number.isSafeInteger(prior.visit)||prior.visit<1||prior.frame!==frame)return null;
      const publicRevision=r.publicRevision,terrainRevision=r.terrainRevision,minimumSupply=r.minimumSupply;
      const current=(inside:boolean)=>{ // 不写成函数声明:声明会提升,上面的 instanceof WorldSim 带不进来
        try{
          if(!phase(inside)||room()!==r||actor(s)!==a||host.nativeMaintenanceVisit!==visit||
             host.ownRepairAccepted(a)!==true)return false;
          const now=visit.ownVisit(s,a,inside?'active':'idle');
          if(!now||now.visit!==prior.visit||now.frame!==frame||actor(s)!==a)return false;
          const p=w.playerPosition(a),v=w.vitalsOf(a);
          if(r.world!==w||r.publicRevision!==publicRevision||r.terrainRevision!==terrainRevision||
             r.minimumSupply!==minimumSupply||w.grid!==grid||w.fluid!==fluid||w.physics!==physics||
             w.frame!==frame||!w.terrainCollision||fluid.width!==96||fluid.height!==96||
             !p||![pos.x,pos.y,pos.z].every(Number.isFinite)||p.x!==pos.x||p.y!==pos.y||p.z!==pos.z||pos.z!==0||
             physics.bodies.get(a)!==body||body.id!==a||body.x!==pos.x||body.y!==pos.y||body.z!==pos.z||
             body.vz!==0||body.radius!==radius||body.state!==BodyState.NORMAL||w.bodyStateOf(a)!==BodyState.NORMAL||
             body.carriedBy!==null||body.carrying!==null||w.isPlayerAfk(a)||!v||v.downed!==false||
             !Number.isFinite(v.hp)||v.hp<=0||!there(a,r,target,obj)||physics.groundZAt(pos.x,pos.y)!==0||
             physics.isBlockedAt(pos.x,pos.y,radius))return false;
          // The original 2.5-cell reach and actual LOS are unchanged. All
          // cells touched by the native body disk must actually be dry road.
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
      };
      return current(false)?current:null;
    }catch{return null;}
  }
  function partsMatch(rows:readonly CreekSupplyPortion[],o:Order) {
    if(!o.tie||!o.board)return false;
    const a=rows.filter(p=>p.item===151), b=rows.filter(p=>p.item===(o.tie==='rope'?160:106));
    return a.length===1&&a[0]?.event===o.board&&a[0].count===2&&a.length+b.length===rows.length&&
      b.reduce((n,p)=>n+p.count,0)===(o.tie==='rope'?1:2);
  }
  const ownWork=(a:string,d:Order)=>({kind:'d1-filter-install' as const,scope:expected,actorId:a,workId:d.token,
    waterId:d.publicEvent,waterRevision:d.visitRev,terrainRevision:d.terrainRev});
  function filter(a:string,d:Order) {
    if(d.stage!=='installed')return null;
    const rows=db.all('SELECT token,slot,object_id,source_event FROM r2_creek_d1_private_filter WHERE '+where,ownKey(a));
    const used=db.get("SELECT purpose,parts FROM r2_creek_supply_handoff WHERE save=? AND epoch=? AND actor=? AND id=? AND state='used'",
      [scope.worldSaveId,scope.saveEpoch,a,d.token]);
    if(!used||!d.tie||used.purpose!==holdKind(d.tie)||!partsMatch(JSON.parse(String(used.parts)) as CreekSupplyPortion[],d)||
      rows.length!==panels.length||!panels.every(slot=>rows.some(r=>r.slot===slot&&r.token===d.token&&r.object_id===151&&r.source_event===d.board)))return null;
    return Object.freeze({status:'own-filter-fitted' as const,
      dryStation:station,panels,publicRevision:d.visitRev});
  }

  let returning=false;
  // The existing approved owner can leave an unfitted strainer at its
  // real bench without any current public-water or route grant. Stock and
  // the private order change together, followed by native readback only.
  function confirmedNativeReturn(s:S,a:string,r:CreekLiveWater){
    const fail=()=>deny('filter-return-unavailable');
    if(returning||db.isTransactionActive?.()!==false||!hasOriginalNodeSqliteAdapter(db))return fail();
    returning=true;
    try{
      const w=r.world;
      if(!(w instanceof WorldSim)||Object.getPrototypeOf(w)!==WorldSim.prototype)return fail();
      const physics=w.physics,body=physics.bodies.get(a),foot=w.playerPosition(a);
      const current=host.pinOriginalFilterReturn?.(s,a);
      if(!body||!foot||!current)return fail();
      const isAtBench=()=>{
        const now=w.playerPosition(a),v=w.vitalsOf(a);
        return r.world===w&&w.physics===physics&&physics.bodies.get(a)===body&&!!now&&now.x===foot.x&&now.y===foot.y&&now.z===foot.z&&
          body.id===a&&body.state===BodyState.NORMAL&&body.carriedBy===null&&body.carrying===null&&
          body.vz===0&&body.radius===RADIUS_PLAYER&&v?.downed===false&&Number.isFinite(v.hp)&&v.hp>0&&
          there(a,r,CREEK_D1_STATIONS.bench,502)&&!physics.isBlockedAt(foot.x,foot.y,body.radius);
      };
      const exact=()=>{
        const schema=db.all("SELECT name,type,sql FROM main.sqlite_schema WHERE tbl_name COLLATE NOCASE='r2_creek_d1_filter_order'",[]);
        const known=schema.find(o=>o.type==='table'&&o.name==='r2_creek_d1_filter_order');
        const norm=(sql:string)=>sql.trim().replace(/;$/,'').replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ');
        const pieces=originalFilterDdl.split(';');
        const table=db.all("PRAGMA main.table_list('r2_creek_d1_filter_order')",[]),entry=table[0];
        return schema.length===3&&table.length===1&&entry?.schema==='main'&&entry.name==='r2_creek_d1_filter_order'&&
          entry.type==='table'&&entry.strict===1&&entry.wr===0&&typeof known?.sql==='string'&&
          norm(known.sql)===norm(pieces[0]!)&&[1,2].every(i=>schema.some(o=>o.type==='index'&&
            o.name==='sqlite_autoindex_r2_creek_d1_filter_order_'+i&&o.sql===null))&&
          exactOriginalCreekWitnessTable(db,'r2_creek_d1_private_filter',pieces[1]!,true,true)&&
          exactOriginalCreekWitnessTable(db,'r2_creek_supply_revision',originalSupplyRevDdl,true,true)&&
          hasOriginalCreekSupplyHandoffSchema(db)&&hasOriginalCreekSupplyLotSchema(db);
      };
      const stable=(active:boolean)=>db.isTransactionActive?.()===active&&current(active)&&isAtBench()&&exact()&&
        current(active)&&isAtBench()&&db.isTransactionActive?.()===active;
      if(actor(s)!==a||room()!==r||!stable(false))return fail();
      const orderRow=()=>db.get('SELECT token,stage,detail FROM main.r2_creek_d1_filter_order WHERE '+where,ownKey(a));
      const first=orderRow(),before=own(a);
      if(!before||before.stage!=='held'||!before.tie||!before.board||before.nativeWorkVisit!==undefined||
          !/^d1-filter:[a-f0-9]{64}$/.test(before.token)||first?.token!==before.token||
          first.stage!=='held'||typeof first.detail!=='string')return deny('no-held-own-filter');
      const detail=first.detail,token=before.token,purpose=holdKind(before.tie),source=[scope.worldSaveId,scope.saveEpoch,a];
      const held=()=>db.get('SELECT purpose,parts,stockRevision,state FROM main.r2_creek_supply_handoff '+
        'WHERE save=? AND epoch=? AND actor=? AND id=?',[...source,token]);
      const h=held(),revision=()=>db.get('SELECT rev FROM main.r2_creek_supply_revision WHERE save=? AND epoch=? AND actor=?',source)?.rev;
      const rev=revision();
      if(h?.state!=='held'||h.purpose!==purpose||typeof h.parts!=='string'||typeof rev!=='number'||
          !Number.isSafeInteger(rev)||rev<1||rev>=Number.MAX_SAFE_INTEGER||typeof h.stockRevision!=='number'||
          !Number.isSafeInteger(h.stockRevision)||h.stockRevision<1||h.stockRevision>rev)return fail();
      const decoded:unknown=JSON.parse(h.parts);
      if(!Array.isArray(decoded)||decoded.length<2||decoded.length>3||
          !decoded.every(p=>p&&key(p.event)&&(p.item===106||p.item===151||p.item===160)&&
            Number.isSafeInteger(p.count)&&p.count>0)||!partsMatch(decoded,before)||
          new Set(decoded.map(p=>p.event)).size!==decoded.length)return fail();
      const readLot=(event:string)=>db.get('SELECT item,remaining FROM main.r2_creek_supply_lot '+
        'WHERE save=? AND epoch=? AND actor=? AND event=?',[...source,event]);
      const lots=decoded.map((p:CreekSupplyPortion)=>{
        const lot=readLot(p.event),q=lot?.remaining;
        if(lot?.item!==p.item||typeof q!=='number'||!Number.isSafeInteger(q)||q<0||q>Number.MAX_SAFE_INTEGER-p.count)
          throw Error('Original filter lot not readable');
        return Object.freeze({...p,remaining:q});
      });
      const orderIs=(stage:'held'|'returned',text:string)=>{
        const row=orderRow();
        return row?.token===token&&row.stage===stage&&row.detail===text;
      };
      const holdIs=(stage:'held'|'released',n:number)=>{
        const row=held();
        return row?.state===stage&&row.purpose===purpose&&row.parts===h.parts&&row.stockRevision===h.stockRevision&&revision()===n;
      };
      const lotsAre=(released:boolean)=>lots.every(p=>{
        const lot=readLot(p.event);
        return lot?.item===p.item&&lot.remaining===p.remaining+(released?p.count:0);
      });
      const noPanel=()=>db.get('SELECT 1 FROM main.r2_creek_d1_private_filter WHERE '+where+' LIMIT 1',ownKey(a))===undefined;
      const returned=JSON.stringify({...before,stage:'returned'});
      const committed=()=>orderIs('returned',returned)&&holdIs('released',rev+1)&&lotsAre(true)&&noPanel();
      if(!stable(false))return fail();
      const result=db.transaction(()=>{
        // The stock release's original nested commit is not a final reply.
        if(!stable(true)||!orderIs('held',detail)||!holdIs('held',rev)||!lotsAre(false)||!noPanel())
          throw Error('Changed original filter return');
        const returnedLots=supply.release(a,token);
        if(returnedLots.status!=='released'||db.run("UPDATE main.r2_creek_d1_filter_order SET stage='returned',detail=? WHERE "+
          where+" AND token=? AND stage='held' AND detail=?",[returned,...ownKey(a),token,detail]).changes!==1||
          !committed()||!stable(true))throw Error('Unconfirmed original filter return');
        return true;
      });
      return result&&actor(s)===a&&room()===r&&stable(false)&&committed()&&stable(false)?
        Object.freeze({status:'own-filter-parts-returned' as const}):fail();
    }catch{return fail();}finally{returning=false;}
  }

  return Object.freeze({
    sample(s:S,request:unknown){
      const a=actor(s),r=room(),m=r?meter(r):null;
      if(!a||!r||!m||!key(request)||!host.ownRepairAccepted(a)||!there(a,r,station,0))return deny('sample-already-functioning-water-at-control');
      const foot=pinFormalWorkFoot(s,a,r,station,0);
      if(foot?.(false)!==true)return deny('need-original-settled-filter-foot');
      try{return db.transaction(()=>{
        const d=own(a);
        if(d?.stage==='held'||d?.stage==='installed')return deny('finish-or-return-own-filter-first');
        const token='d1-filter:'+createHash('sha256').update(JSON.stringify([...ownKey(a),request,m.id,m.terrain])).digest('hex');
        if(d?.stage==='returned'&&d.token===token)return deny('need-new-inspection-request');
        if(foot?.(true)!==true)return deny('need-original-settled-filter-foot');
        set(a,{token,visitRev:m.rev,terrainRev:m.terrain,publicEvent:m.id,stage:'sampled',map:expected.mapVersion,
          reading:m.reading,tie:null,board:null});
        if(foot?.(true)!==true)throw lostWorkFoot;
        return Object.freeze({status:'own-flow-sampled' as const,reading:m.reading});
      });}catch(error){return error===lostWorkFoot?lostOriginalWorkFoot():deny('filter-journal-unavailable');}
    },
    fit(s:S,t:unknown){
      const a=actor(s),r=room(),m=r?meter(r):null;
      if(!a||!r||!m||!knownTie(t)||!host.ownRepairAccepted(a)||!there(a,r,CREEK_D1_STATIONS.bench,502))
        return deny('fit-own-two-boards-at-actual-workbench');
      const foot=pinFormalWorkFoot(s,a,r,CREEK_D1_STATIONS.bench,502);
      if(foot?.(false)!==true)return deny('need-original-settled-filter-foot');
      const ownRoot=host.nativePairHold===undefined||db.isTransactionActive?.()===false;
      try{return db.transaction(()=>{
        const o=own(a),src=supply.sources(a);
        if(!o||o.stage!=='sampled'||!unchanged(o,m)||!src)return deny('need-active-sample-and-own-two-boards');
        if(foot?.(true)!==true)return deny('need-original-settled-filter-foot');
        const link=host.nativePairHold===undefined?'solo':ownRoot?host.nativePairHold(s,o.token):'unknown';
        if(link==='unknown')throw Error('No original pair hold root');
        if(foot?.(true)!==true)throw lostWorkFoot;
        const h=supply.reserve(a,holdKind(t),o.token,src.stockRevision,src.boards.eventId);
        if(h.status!=='held'){
          if(link==='paired')throw Error('Pair filter hold must roll back');
          return deny(h.reason);
        }
        if(foot?.(true)!==true)throw lostWorkFoot;
        set(a,{...o,stage:'held',tie:t,board:src.boards.eventId});
        if(foot?.(true)!==true)throw lostWorkFoot;
        return Object.freeze({status:'own-filter-parts-held' as const});
      });}catch(error){return error===lostWorkFoot?lostOriginalWorkFoot():deny('filter-hold-unavailable');}
    },
    return(s:S){
      const a=actor(s),r=room();
      if(!a||!r||!there(a,r,CREEK_D1_STATIONS.bench,502))return deny('return-to-own-actual-workbench');
      if(host.pinOriginalFilterReturn)return confirmedNativeReturn(s,a,r);
      try{return db.transaction(()=>{
        const o=own(a);if(!o||o.stage!=='held')return deny('no-held-own-filter');
        const f=supply.release(a,o.token);if(f.status!=='released')return deny(f.reason);
        set(a,{...o,stage:'returned'});return Object.freeze({status:'own-filter-parts-returned' as const});
      });}catch{return deny('filter-return-unavailable');}
    },
    install(s:S){
      const a=actor(s),r=room();
      if(!a||!r||!host.ownRepairAccepted(a)||!there(a,r,station,0))return deny('mount-own-filter-at-dry-inspection-stand');
      try{
        const d=own(a);if(!d)return deny('no-held-own-filter');
        if(d.stage==='installed')return filter(a,d)??deny('verify-filter-ledger');
        const m=meter(r);
        if(!m||!d.tie||!d.board||d.stage!=='held'||!unchanged(d,m)||db.isTransactionActive?.()!==false)
          return deny('flow-or-work-changed-return-own-parts');
        const foot=pinFormalWorkFoot(s,a,r,station,0);
        if(foot?.(false)!==true)return deny('need-original-settled-filter-foot');
        const wrote=supply.consumeForWork(a,d.token,holdKind(d.tie),h=>{
          const now=room(),sample=now===r?meter(r):null;
          if(!sample||!unchanged(d,sample)||!partsMatch(h.parts,d)||!there(a,r,station,0))return false;
          const held=own(a);if(held?.stage!=='held')return false;
          // consumeForWork already staged its original lot state before
          // this callback. A false/throw here rolls that same root back.
          if(foot?.(true)!==true)throw lostWorkFoot;
          for(const panel of panels)if(db.run('INSERT INTO r2_creek_d1_private_filter VALUES(?,?,?,?,?,?,151,?)',
            [...ownKey(a),d.token,panel,d.board]).changes!==1)throw Error('Incomplete physical filter');
          let visit:ReturnType<typeof captureCreekMaintenanceVisit>=null;
          // Seal only this new installation by this native actor on this water.
          // Any optional ambiguity leaves the original solo transaction unchanged.
          try {
            if(held.token===d.token&&held.board===d.board&&held.tie===d.tie&&unchanged(held,sample)&&
               actor(s)===a&&room()===r&&there(a,r,station,0))
              visit=captureCreekMaintenanceVisit(host.nativeMaintenanceVisit,s,ownWork(a,d));
          } catch { /* Only the optional proof is unknown. */ }
          const {nativeWorkVisit:_unstamped,...order}=d;
          if(foot?.(true)!==true)throw lostWorkFoot;
          set(a,{...order,stage:'installed',...(visit===null?{}:{nativeWorkVisit:visit})});
          if(foot?.(true)!==true)throw lostWorkFoot;
          return true;
        });
        if(wrote.status!=='consumed-by-authorized-work')return deny('filter-not-installed');
        return filter(a,{...d,stage:'installed'})??deny('verify-filter-ledger');
      }catch(error){return error===lostWorkFoot?lostOriginalWorkFoot():deny('verify-filter-ledger');}
    },
    read(s:S){try{const a=actor(s),d=a?own(a):null;return a&&d?
      filter(a,d)??Object.freeze({status:'own-filter-order' as const,stage:d.stage}):deny('no-active-own-filter');}
      catch{return deny('verify-filter-ledger');}},
    nativePairPristine(session:S){
      try {
        const a=actor(session);
        return !!a&&db.isTransactionActive?.()===true&&own(a)===null&&!supply.hasHeldHandoff(a);
      }catch{return false;}
    },
    nativeOwnMaintenance(session:S,phase:'idle'|'active'='idle') {
      const active=phase==='active';
      try {
        if(db.isTransactionActive?.()!==active)return null;
        const a=actor(session),r=room();
        if(!a||!r)return null;
        const d=own(a),m=meter(r);
        if(!d||!m||!unchanged(d,m)||!filter(a,d))return null;
        const work=readCreekMaintenanceVisit(host.nativeMaintenanceVisit,session,ownWork(a,d),d.nativeWorkVisit,phase);
        return work!==null&&actor(session)===a&&room()===r&&db.isTransactionActive?.()===active?work:null;
      } catch {return null;}
    },
    /** Both facts point to the same actual fitted device, never a gauge sighting. */
    ownEvidence(a:string,stage:'prepare'|'work'):CreekActionEvidence|null {
      try{
        const d=room()&&key(a)?own(a):null;
        return d&&filter(a,d)?{scope:expected,actorId:a,eventId:d.token,route:'repair',applied:true,stage,
          kind:stage==='prepare'?'board-fit':'board-seated-and-flow',mode:'equivalent'}:null;
      }catch{return null;}
    },
  });
}
