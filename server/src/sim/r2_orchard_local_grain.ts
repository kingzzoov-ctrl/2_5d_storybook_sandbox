import { randomUUID } from 'node:crypto';
import type { SqliteDb } from '../db/driver.sqlite.ts';
import { loadPlayerLedger } from '../db/repo.ts';
import { BaseFluid,Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { ORCHARD_CHAPTER,ORCHARD_MAP,ORCHARD_NODES,ORCHARD_SITES } from '../world/chapters/orchard_valley_scene.ts';
import { losBlocked } from '../world/vision.ts';
import type { WorldSim } from './world_sim.ts';

export const ORCHARD_LOCAL_GRAIN='orchard-valley/npc-work/warehouse-wheat@1';
const keeper='orchard-grain-keeper';
const wheat=123,units=4,ttl=10*60_000;
type Domain=Readonly<{worldNamespace:'storybook-r2';contentRevision:'r2-region-content-set@1';worldSaveId:string;saveEpoch:string}>;
type World=Pick<WorldSim,'playerPosition'|'grid'|'fluid'|'frame'>;
type Foot=Readonly<{x:number;y:number;z:number}>;
type Room=Domain&Readonly<{world:World;roomId:string;region:typeof ORCHARD_CHAPTER;mapVersion:typeof ORCHARD_MAP}>;
type Seat=Room&Readonly<{actorId:string;visit:number}>;
type Duty=Readonly<{actorId:string;role:typeof keeper;adult:boolean;appointed:boolean;alive:boolean;mayWork:boolean;
  fixedPriority:boolean;segment:'morning'|'day'|'dusk'|'night';world:World;position:Foot;frame:number;approvedWheatTarget:number}>;
export interface OrchardLocalGrainHost<S> {
  openedSave():Readonly<{db:SqliteDb;domain:Domain}>|null;
  room():Room|null;
  seat(session:S):Seat|null;
  currentDuty():Duty|null;
  /** This exact SQLite normal bag is the exclusive live writer, not a stale
   * persistence mirror of RoomRuntime/WorldSim memory or a legacy save. */
  ownsDurableOrdinaryBag(session:S,seat:Seat):boolean;
  nowMs():number;
}
type Row={id:string;phase:'offered'|'claimed'|'completed'|'released'|'expired';owner:string|null;request:string|null;
  intake:string|null;until_ms:number};
type GrainCommand={kind:'claim';order:string;request:string}|{kind:'read'|'deliver'|'release';order:string};
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(x);
const integer=(v:number,upper:number)=>Number.isSafeInteger(v)&&v>=0&&v<=upper;
const deny=(reason:string)=>({status:'denied' as const,reason});
const same=(a:Domain,b:Domain|null)=>b&&a.worldNamespace==='storybook-r2'&&b.worldNamespace===a.worldNamespace&&
  a.contentRevision==='r2-region-content-set@1'&&b.contentRevision===a.contentRevision&&id(a.worldSaveId)&&id(a.saveEpoch)&&
  b.worldSaveId===a.worldSaveId&&b.saveEpoch===a.saveEpoch;

/** Narrow stand-alone Orchard workshop board. Uses the canonical public
 * grain and intake tables, not a second warehouse. No mill, ferry, chapter,
 * reward inventory, gameplay registration or public listener is installed. */
export function installOrchardLocalGrain<S>(host:OrchardLocalGrainHost<S>){
  const opened=host.openedSave();
  if(!opened||!same(opened.domain,opened.domain))return deny('formal-orchard-save-required');
  const db=opened.db,sql=db.connection(),domain=Object.freeze({...opened.domain}),key=[domain.worldSaveId,domain.saveEpoch] as const;
  sql.transaction(()=>sql.exec(`
    CREATE TABLE IF NOT EXISTS r2_supply_stock (
      save_id TEXT NOT NULL,epoch TEXT NOT NULL,
      wheat INTEGER NOT NULL DEFAULT 0 CHECK(wheat BETWEEN 0 AND 9007199254740991),
      toast INTEGER NOT NULL DEFAULT 0 CHECK(toast BETWEEN 0 AND 9007199254740991),PRIMARY KEY(save_id,epoch)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS r2_supply_source (
      save_id TEXT NOT NULL,epoch TEXT NOT NULL,source TEXT NOT NULL,wheat INTEGER NOT NULL CHECK(wheat>0),
      PRIMARY KEY(save_id,epoch,source)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS r2_orchard_local_grain_jobs (
      save_id TEXT NOT NULL,epoch TEXT NOT NULL,id TEXT NOT NULL,
      phase TEXT NOT NULL CHECK(phase IN ('offered','claimed','completed','released','expired')),
      owner TEXT,request TEXT,intake TEXT,until_ms INTEGER NOT NULL,
      PRIMARY KEY(save_id,epoch,id),UNIQUE(save_id,epoch,owner,request),UNIQUE(save_id,epoch,intake)
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS r2_orchard_local_grain_one_live ON r2_orchard_local_grain_jobs(save_id,epoch)
      WHERE phase IN ('offered','claimed');
  `));
  const farm=ORCHARD_SITES.farmLedger;
  const dry=(w:World,x:number,y:number,object:number)=>{
    const c=w.grid.fieldsAt(x,y);
    return c.elev===Elevation.GROUND&&c.base===BaseFluid.GRASS&&c.floor===2&&c.obj===object&&w.fluid.amountAt(x,y)===0;
  };
  function room(){
    const active=host.openedSave(),r=host.room();
    return active&&active.db.connection()===sql&&same(domain,active.domain)&&r&&same(domain,r)&&id(r.roomId)&&
      r.region===ORCHARD_CHAPTER&&r.mapVersion===ORCHARD_MAP&&dry(r.world,...farm.at,farm.obj)?r:null;
  }
  function atFarm(w:World,p:Foot|null){
    if(!p||p.z!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y))return false;
    const x=Math.floor(p.x),y=Math.floor(p.y),[a,b]=ORCHARD_NODES.farm,[f,g]=farm.at;
    return Math.abs(a-x)<=2&&Math.abs(b-y)<=2&&dry(w,x,y,0)&&Math.hypot(p.x-f-.5,p.y-g-.5)<=2.3&&
      !losBlocked(p.x,p.y,f+.5,g+.5,(u,v)=>(u!==f||v!==g)&&isSolidObj(w.grid.objIdAt(u,v)));
  }
  function player(s:S){
    const r=room(),a=host.seat(s);
    return r&&a&&same(domain,a)&&id(a.actorId)&&a.world===r.world&&a.roomId===r.roomId&&a.region===r.region&&a.mapVersion===r.mapVersion&&
      integer(a.visit,Number.MAX_SAFE_INTEGER)&&atFarm(a.world,a.world.playerPosition(a.actorId))?a:null;
  }
  function needed(r:Room){
    const d=host.currentDuty(),publicWheat=Number(sql.get('SELECT wheat FROM r2_supply_stock WHERE save_id=? AND epoch=?',key)?.wheat??0);
    return !!d&&id(d.actorId)&&d.role===keeper&&d.world===r.world&&d.frame===r.world.frame&&d.adult&&d.alive&&d.appointed&&d.mayWork&&
      d.segment==='morning'&&!d.fixedPriority&&atFarm(r.world,d.position)&&integer(d.approvedWheatTarget,12)&&
      d.approvedWheatTarget-publicWheat>=units;
  }
  const where=' WHERE save_id=? AND epoch=?';
  const select='SELECT id,phase,owner,request,intake,until_ms FROM r2_orchard_local_grain_jobs'+where;
  const one=(order:string)=>sql.get(select+' AND id=?',[...key,order]) as unknown as Row|undefined;
  const view=(r:Row)=>Object.freeze({status:'own-local-grain-duty' as const,task:ORCHARD_LOCAL_GRAIN,workId:r.id,phase:r.phase,
    deposited:r.phase==='completed'?units:0,receipt:r.phase==='completed'?r.id:null});
  const offer=(r:Row)=>Object.freeze({task:ORCHARD_LOCAL_GRAIN,workId:r.id,itemId:wheat,units,untilMs:r.until_ms});
  function now(){
    const t=host.nowMs();
    if(!integer(t,Number.MAX_SAFE_INTEGER-ttl))throw Error('Invalid orchard work clock');
    return t;
  }
  function expire(t:number){
    sql.run("UPDATE r2_orchard_local_grain_jobs SET phase='expired'"+where+
      " AND phase IN ('offered','claimed') AND until_ms<=?",[...key,t]);
  }
  return Object.freeze({
    status:'formal-orchard-local-grain' as const,
    /** Server hook on the approved ordinary work turn or inventory change. */
    pulse(){
      return sql.transaction(()=>{
        const r=room();if(!r)return deny('orchard-room-unavailable');
        const t=now();expire(t);
        if(!needed(r))return {status:'local-grain-not-requested' as const};
        const existing=sql.get(select+" AND phase IN ('offered','claimed')",key) as unknown as Row|undefined;
        if(existing)return {status:'local-grain-already-queued' as const};
        const work=randomUUID();
        sql.run("INSERT INTO r2_orchard_local_grain_jobs(save_id,epoch,id,phase,until_ms) VALUES(?,?,?,'offered',?)",
          [...key,work,t+ttl]);
        return {status:'local-grain-posted' as const,order:offer(one(work)!)};
      });
    },
    board(s:S){
      return sql.transaction(()=>{
        const a=player(s);
        if(!a||!needed(a))return [];
        return (sql.all(select+" AND phase='offered' AND until_ms>?",[...key,now()]) as unknown as Row[]).map(offer);
      });
    },
    run(s:S,cmd:GrainCommand){
      return sql.transaction(()=>{
        const a=player(s);
        if(!a||!cmd||typeof cmd!=='object'||!id(cmd.order))return deny('need-own-orchard-farm-desk');
        const t=now();expire(t);
        const r=one(cmd.order);if(!r)return deny('no-such-grain-duty');
        if(cmd.kind==='claim'){
          if(!id(cmd.request))return deny('invalid-grain-claim');
          const retry=sql.get(select+' AND owner=? AND request=?',[...key,a.actorId,cmd.request]) as unknown as Row|undefined;
          if(retry)return retry.id===r.id?view(retry):deny('grain-request-in-use');
          if(r.phase!=='offered'||!needed(a))return deny('local-grain-no-longer-open');
          if(sql.run("UPDATE r2_orchard_local_grain_jobs SET phase='claimed',owner=?,request=?,intake=?,until_ms=?"+where+
            " AND id=? AND phase='offered'",[a.actorId,cmd.request,'local-grain-'+randomUUID(),t+ttl,...key,r.id]).changes!==1)
            throw Error('Orchard grain claim changed');
          return view(one(r.id)!);
        }
        if(r.owner!==a.actorId)return deny('not-own-grain-duty');
        if(cmd.kind==='read'||r.phase!=='claimed')return view(r);
        if(cmd.kind==='release'){
          sql.run("UPDATE r2_orchard_local_grain_jobs SET phase='released'"+where+' AND id=?',[...key,r.id]);
          return view(one(r.id)!);
        }
        if(cmd.kind!=='deliver'||!r.intake||!needed(a)||host.ownsDurableOrdinaryBag(s,a)!==true)
          return deny('need-current-keeper-and-ordinary-bag');
        const raw=sql.get('SELECT inventory_json FROM users WHERE id=?',[a.actorId])?.inventory_json;
        const b=loadPlayerLedger(db,a.actorId),stock=b?.counts.get(wheat)??0;
        if(typeof raw!=='string'||!b||b.drift||!integer(stock,Number.MAX_SAFE_INTEGER)||
          !integer(b.total,Number.MAX_SAFE_INTEGER)||stock<units||b.total<units)return deny('need-own-four-wheat');
        // A strict, top-level v1 bag. Do not deserialize/serialize the rest:
        // that can truncate quests/witnesses or round opaque future fields.
        const fields=sql.all("SELECT key,value,type FROM json_each(?) WHERE key IN ('123','$total','$v')",[raw]);
        const has=(key:string,v:number)=>fields.some(f=>f.key===key&&f.type==='integer'&&f.value===v);
        if(fields.length!==3||!has('123',stock)||!has('$total',b.total)||!has('$v',b.version))return deny('ordinary-bag-format-not-verified');
        const crop='$."123"',total='$."$total"',left=stock-units;
        const edit=left===0?'json_set(json_remove(inventory_json,?),?,?)':'json_set(inventory_json,?,?,?,?)';
        const args=left===0?[crop,total,b.total-units]:[crop,left,total,b.total-units];
        if(sql.run('UPDATE users SET inventory_json='+edit+',updated_at=? WHERE id=? AND inventory_json=?',
          [...args,t,a.actorId,raw]).changes!==1)throw Error('Ordinary grain debit CAS failed');
        if(sql.run('INSERT INTO r2_supply_source(save_id,epoch,source,wheat) VALUES(?,?,?,?)',
          [...key,r.intake,units]).changes!==1||
          sql.run('INSERT INTO r2_supply_stock(save_id,epoch,wheat) VALUES(?,?,?) ON CONFLICT(save_id,epoch) DO UPDATE SET wheat=wheat+excluded.wheat',
            [...key,units]).changes!==1)throw Error('Public grain custody write failed');
        if(sql.run("UPDATE r2_orchard_local_grain_jobs SET phase='completed'"+where+' AND id=? AND owner=? AND phase=?',
          [...key,r.id,a.actorId,'claimed']).changes!==1||host.ownsDurableOrdinaryBag(s,a)!==true)throw Error('Orchard grain custody changed');
        return view(one(r.id)!);
      });
    },
  });
}
