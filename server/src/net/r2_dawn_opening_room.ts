/** Dawn opening for an approved ordinary R2 room. No v1 bootstrap, listener,
 * login, preview seats, or non-atomic substitute for the formal workshop shift. */
import type { Clock } from './anticheat.ts';
import { advanceOriginalFormalRoomConstruction,buildWithOriginalFormalRoomClock,type OriginalFormalRoomConstruction } from './r2_original_formal_install_window.ts';
import { bindDawnBench, type DawnBenchAuthority } from './r2_dawn_bench.ts';
import { RoomRuntime, type TrustedVisitLanding } from './room.ts';
import { SqliteDb, assertNotK8T1DryAllocationForOldLowlands, hasOriginalNodeSqliteAdapter,
  mustHoldOriginalFormalLowlandsOutsideService, readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable as exactOriginalDawnPageTable,
  pinOriginalCreekWitnessFile } from '../db/r2_native_creek_witness_schema.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { BodyState, RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { ORIGINAL_DAWN_HEIGHT,ORIGINAL_DAWN_SITES,ORIGINAL_DAWN_WIDTH,type OriginalDawnBoard,
  type OriginalDawnFoot } from '../../../shared/types/r2_original_dawn_play.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { losBlocked } from '../world/vision.ts';
import { DAWN_TOWN_CHAPTER as REGION, DAWN_TOWN_VERSION as MAP, DAWN_TOWN_SITES as sites,
  DAWN_TOWN_NODES as nodes, buildDawnTownScene } from '../world/chapters/dawn_town_scene.ts';
import { R2_REGION_CONTENT_REVISION, R2_REGION_NAMESPACE } from '../world/r2_region_content_registry.ts';
import { installR2FormalDawnCreek, type FormalDawnCreekDomain, type FormalDawnWorkReceipt,
  type TrustedDawnCreekRuntime, type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';

const valid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const no=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const same=(a:FormalDawnCreekDomain,b:FormalDawnCreekDomain)=>a.worldNamespace===b.worldNamespace&&
  a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;
const fixed=['dawn-town:empty-bucket','dawn-town:first-shift','dawn-town:first-return-bookmark'] as const;
const milestone=[2,4,6] as const;
type PathChoice='workshop'|'postal';
type OwnDawnFact=typeof fixed[number];
type Point=Readonly<{x:number;y:number;z:number}>;
type OpeningState={phase:number;route:PathChoice|null;pending:string|null};
export interface DawnOpeningRuntimeAuthority<S,J> {
  readonly bench?:DawnBenchAuthority<S>;
  /** Existing original live actor-wide writer proof for the selected opening page. */
  pinOriginalBucketWriter?(actor:string,visit:number):(()=>boolean)|null;
  /** The selected first WEST read only, not the old visit0 bucket writer. */
  pinOriginalWestReadWriter?(actor:string,visit:0|2):(()=>boolean)|null;
  /** The host selects an already-open dedicated R2 SQLite shard, never a v1 DB. */
  opened():Readonly<{db:SqlConnection;scope:FormalDawnCreekDomain;roomId:string}>|null;
  /** Reuse established server admission for a real character, not a client actor string. */
  admissionOf(join:J):Readonly<FormalDawnCreekDomain & {actorId:string;region:string;mapVersion:string}>|null;
  seatOf(session:S):TrustedDawnCreekSeat|null;
  /** Wire to the formal world visit gate once materialized. Old visits are not valid seats. */
  allowsLiveBody(session:S):boolean;
}

export interface DawnOpeningRoomOptions {
  readonly db:SqlConnection;readonly domain:FormalDawnCreekDomain;
  readonly roomId:string;readonly ownerId:string;readonly clock:Clock;
  /** Lowlands assembly only. Also requires an explicitly opened, versioned third room. */
  readonly orchardRoomId?:string;
}
export function assembleDawnOpeningRoom<S,J>(options:DawnOpeningRoomOptions, authority:DawnOpeningRuntimeAuthority<S,J>,
    characterDb?:SqliteDb,exclusiveConstruction?:OriginalFormalRoomConstruction) {
  const {db,roomId,ownerId}=options, domain=Object.freeze({...options.domain});
  const originalOwnerFileAllowed=(stage:'enter-dawn'|'write-dawn')=>exclusiveConstruction===undefined?
    !mustHoldOriginalFormalLowlandsOutsideService(db):
    advanceOriginalFormalRoomConstruction(db,domain,exclusiveConstruction,{stage,roomId,ownerId});
  const outerBoundary=()=>{
    try {return db.isTransactionActive?.()===false;}catch{return false;}
  };
  if(!outerBoundary())throw Error('Formal Dawn requires SQLite outer-transaction status');
  if(!originalOwnerFileAllowed('enter-dawn'))
    throw Error('Original formal owner format requires its own installed Dawn service');
  assertNotK8T1DryAllocationForOldLowlands(db);
  const opened=()=>{
    const o=authority.opened();
    return !!o&&o.db===db&&o.roomId===roomId&&same(o.scope,domain);
  };
  if(!opened()||!/^r2:dawn:[a-zA-Z0-9._-]{1,88}$/.test(roomId)||!valid(ownerId)||!valid(domain.worldSaveId)||
     !valid(domain.saveEpoch)||domain.worldNamespace!==R2_REGION_NAMESPACE||domain.contentRevision!==R2_REGION_CONTENT_REVISION)
    throw Error('Requires opened formal Dawn room and a dedicated SQLite save');
  const scene=buildDawnTownScene();
  const inside=(x:number,y:number)=>x>=0&&y>=0&&x<scene.width&&y<scene.height;
  const world=new WorldSim({sizeCells:scene.engineSize,roomId,seed:740,collision:true,mobs:false,wiring:false,
    camps:[],altars:[],archiveSink:null,regionAt:(x,y)=>inside(x,y)?REGION:null,biomeAt:(x,y)=>inside(x,y)?'MEADOW':null});
  for(let y=0;y<scene.engineSize;y++) for(let x=0;x<scene.engineSize;x++)
    world.setCell(x,y,inside(x,y)?scene.tiles[y*scene.width+x]!:scene.tiles[0]!);
  if(exclusiveConstruction===undefined&&!originalOwnerFileAllowed('write-dawn'))
    throw Error('Original formal owner format cannot use the old Dawn room');
  if(exclusiveConstruction!==undefined&&!characterDb)
    throw Error('Original formal Dawn construction requires its existing scoped writer adapter');
  assertNotK8T1DryAllocationForOldLowlands(db);
  const roomDb=characterDb??new SqliteDb(db);
  if(roomDb.connection()!==db)throw Error('Dawn character store connection mismatch');
  const constructDawn=(clock:Clock)=>new RoomRuntime({roomId,ownerId,clock,host:world,
    spawnOrigin:{x:scene.entry[0]+.5,y:scene.entry[1]+.5}},roomDb);
  const runtime=exclusiveConstruction===undefined?constructDawn(options.clock):
    buildWithOriginalFormalRoomClock(options.clock,()=>
      SqliteDb.prototype.connection.call(roomDb)===db&&originalOwnerFileAllowed('write-dawn'),constructDawn);
  const dawnOpeningDdl=`CREATE TABLE IF NOT EXISTS r2_dawn_opening_v1 (
    world_save TEXT NOT NULL, save_epoch TEXT NOT NULL, content_rev TEXT NOT NULL, actor TEXT NOT NULL,
    phase INTEGER NOT NULL CHECK(phase BETWEEN 0 AND 6), route TEXT CHECK(route IS NULL OR route IN ('workshop','postal')),
    pending TEXT, PRIMARY KEY(world_save,save_epoch,content_rev,actor),
    CHECK(pending IS NULL OR (phase=3 AND route='workshop'))
  ) STRICT;`;
  if(exclusiveConstruction===undefined?mustHoldOriginalFormalLowlandsOutsideService(db):
      !advanceOriginalFormalRoomConstruction(db,domain,exclusiveConstruction,{stage:'write-journal',dawn:runtime}))
    throw Error('Original formal owner format cannot use the old Dawn journal');
  assertNotK8T1DryAllocationForOldLowlands(db);
  db.exec(dawnOpeningDdl);
  if(exclusiveConstruction!==undefined&&
      !advanceOriginalFormalRoomConstruction(db,domain,exclusiveConstruction,
        {stage:'finish-journal',dawn:runtime,ddl:dawnOpeningDdl}))
    throw Error('Unconfirmed original formal Dawn journal construction');
  const prefix=[domain.worldSaveId,domain.saveEpoch,domain.contentRevision], key=(a:string)=>[...prefix,a];
  const pred='world_save=? AND save_epoch=? AND content_rev=? AND actor=?';
  function state(a:string):OpeningState {
    const row=db.get('SELECT phase,route,pending FROM r2_dawn_opening_v1 WHERE '+pred,key(a));
    if(!row)return {phase:0,route:null,pending:null};
    if(typeof row.phase!=='number'||!Number.isSafeInteger(row.phase)||row.phase<0||row.phase>6||
       !(row.route===null||row.route==='postal'||row.route==='workshop')||!(row.pending===null||valid(row.pending)))
      throw Error('Corrupt Dawn journal');
    return {phase:row.phase,route:row.route,pending:row.pending};
  }
  function savePlain(a:string,phase:number,route:PathChoice|null) {
    // Plain progress must neither create a pending craft nor clear a legacy one.
    const changed=db.run(`INSERT INTO r2_dawn_opening_v1(world_save,save_epoch,content_rev,actor,phase,route,pending)
       VALUES(?,?,?,?,?,?,NULL) ON CONFLICT(world_save,save_epoch,content_rev,actor)
       DO UPDATE SET phase=excluded.phase,route=excluded.route WHERE r2_dawn_opening_v1.pending IS NULL`,[...key(a),phase,route]);
    if(changed.changes!==1)throw Error('Dawn journal is not writable');
  }
  let closed=false,postalReturnInFlight=false,earlyOpeningInFlight=false;
  const allowed=()=>!closed&&opened();
  function own(s:S) {
    if(!allowed()||!authority.allowsLiveBody(s))return null;
    const seat=authority.seatOf(s);
    if(!seat||!same(seat,domain)||seat.region!==REGION||!valid(seat.actorId)||
       !runtime.members.get(seat.actorId)?.connected)return null;
    const body=world.playerPosition(seat.actorId);
    return body&&Number.isFinite(body.x)&&Number.isFinite(body.y)&&body.z===0?{actor:seat.actorId,visit:seat.visit,body}:null;
  }
  function at(body:Point,site:keyof typeof sites) {
    const s=sites[site], [tx,ty]=s.at, [nx,ny]=nodes[s.anchor], x=Math.floor(body.x), y=Math.floor(body.y);
    if(!inside(x,y)||Math.abs(x-nx)>2||Math.abs(y-ny)>2||Math.hypot(body.x-tx-.5,body.y-ty-.5)>2.35||
       world.blockAt(tx,ty)!==s.obj||world.fluid.amountAt(x,y)!==0||world.fluid.amountAt(tx,ty)!==0)return false;
    const tile=world.grid.fieldsAt(x,y);
    return tile.elev===Elevation.GROUND&&tile.base===BaseFluid.GRASS&&tile.floor===2&&tile.obj===0&&
       !losBlocked(body.x,body.y,tx+.5,ty+.5,(xx,yy)=>(xx!==tx||yy!==ty)&&(!inside(xx,yy)||isSolidObj(world.blockAt(xx,yy))));
  }
  /** Selected formal D0 only. An accepted jump changes vz before z, and
   * a carried or downed body can still occupy a dry station. Keep reads,
   * movement and old room editions separate from a new site interaction. */
  function pinDawnFoot(a:NonNullable<ReturnType<typeof own>>){
    if(exclusiveConstruction===undefined)return (_inside:boolean)=>true;
    const {actor,body:{x,y}}=a,{physics,frame,grid,fluid}=world,body=physics.bodies.get(actor);
    const state=runtime.state,tick=state.meta.tick,member=runtime.pinNativeDawnPostalActor(roomDb,world,actor);
    const life=world.vitals.get(actor);
    return (active:boolean)=>{
      const v=world.vitalsOf(actor);
      return !closed&&db.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(db)===active&&
        SqliteDb.prototype.connection.call(roomDb)===db&&member?.()===true&&runtime.state===state&&state.meta.tick===tick&&
        world.physics===physics&&world.frame===frame&&world.grid===grid&&world.fluid===fluid&&world.terrainCollision&&
        life?.id===actor&&world.vitals.get(actor)===life&&!!v&&Number.isFinite(v.hp)&&v.hp>0&&!v.downed&&
        !world.isPlayerAfk(actor)&&body?.id===actor&&physics.bodies.get(actor)===body&&body.x===x&&body.y===y&&
        body.z===0&&body.vz===0&&body.radius===RADIUS_PLAYER&&body.state===BodyState.NORMAL&&
        world.bodyStateOf(actor)===BodyState.NORMAL&&body.carriedBy===null&&body.carrying===null&&
        physics.groundZAt(x,y)===0&&!physics.isBlockedAt(x,y,body.radius);
    };
  }
  /** Real native D0 body and same-frame view for the optional original
   * formal gameplay consumer. Not an admission, position input, or site rule. */
  function originalDawnPhoneState(s:S,withBoard:boolean):Readonly<{foot:OriginalDawnFoot;board:OriginalDawnBoard|null}>|null{
    if(exclusiveConstruction===undefined||!characterDb||!outerBoundary()||!hasOriginalNodeSqliteAdapter(db)||
       scene.width!==ORIGINAL_DAWN_WIDTH||scene.height!==ORIGINAL_DAWN_HEIGHT||
       world.roomId!==roomId||world.terrainCollision!==true)return null;
    try{
      const actor=own(s);
      if(!actor||actor.visit!==0||!inside(actor.body.x,actor.body.y))return null;
      const {x,y,z}=actor.body,id=actor.actor,state=runtime.state,tick=state.meta.tick,frame=world.frame;
      const grid=world.grid,fluid=world.fluid,span=scene.engineSize/CHUNK_W;
      function fullTerrain(){
        if(!Number.isInteger(span)||span<1||grid.chunks.size!==span*span)return false;
        for(let cy=0;cy<span;cy++)for(let cx=0;cx<span;cx++)if(!grid.hasChunk(cx,cy))return false;
        return true;
      }
      const pin=runtime.pinNativeDawnPostalActor(roomDb,world,id);
      if(!pin||!Number.isSafeInteger(tick)||tick<0||!Number.isSafeInteger(frame)||frame<0)return null;
      const current=()=>{
        const spot=world.playerPosition(id);
        return outerBoundary()&&!closed&&hasOriginalNodeSqliteAdapter(db)&&
          SqliteDb.prototype.connection.call(roomDb)===db&&world.grid===grid&&world.fluid===fluid&&
          runtime.state===state&&state.meta.tick===tick&&world.frame===frame&&pin()&&fullTerrain()&&
          spot!==null&&spot.x===x&&spot.y===y&&spot.z===z;
      };
      if(!current())return null;
      const vitals=world.vitalsOf(id),canAct=!!vitals&&vitals.hp>0&&!vitals.downed;
      const footCurrent=pinDawnFoot(actor),settled=footCurrent(false);
      const reachable=Object.freeze(canAct&&settled?ORIGINAL_DAWN_SITES.filter(site=>at(actor.body,site)):[]);
      const foot:OriginalDawnFoot=Object.freeze({tick,x,y,canAct,reachable});
      let board:OriginalDawnBoard|null=null;
      if(withBoard){
        let terrain='';
        for(let by=0;by<scene.height;by++)for(let bx=0;bx<scene.width;bx++){
          const f=grid.fieldsAt(bx,by);
          terrain+=isSolidObj(f.obj)?'r':fluid.amountAt(bx,by)>0?'w':f.obj!==0?'o':'d';
        }
        const markers=ORIGINAL_DAWN_SITES.flatMap(site=>{
          const fixture=sites[site], [gx,gy]=fixture.at;
          return world.blockAt(gx,gy)===fixture.obj?[Object.freeze({site,x:gx,y:gy})]:[];
        });
        board=Object.freeze({terrain,sites:Object.freeze(markers)});
      }
      const last=own(s); // Same actual owner/visit after preparing the read.
      const afterVitals=world.vitalsOf(id);
      return last?.actor===id&&last.visit===actor.visit&&current()&&footCurrent(false)===settled&&
        (!!afterVitals&&afterVitals.hp>0&&!afterVitals.downed)===canAct?Object.freeze({foot,board}):null;
    }catch{return null;}
  }
  const bench=characterDb&&authority.bench?bindDawnBench<S>({
    store:roomDb,room:runtime,roomId,domain,authority:authority.bench,seat:own,journal:state,
    atBench(s,a){
      const current=own(s),v=world.vitalsOf(a.actor);
      return !!current&&current.actor===a.actor&&current.visit===a.visit&&!!v&&v.hp>0&&!v.downed&&at(current.body,'bench');
    },
  }):null;
  function permitted(s:S,a:{actor:string;visit:number},product:151|201) {
    try {return !!bench&&authority.bench?.current(s,a.actor,a.visit)===true&&
      authority.bench.approved(s,a.actor,a.visit,product)===true;}
    catch {return false;}
  }
  const view=(s:OpeningState,session:S,a:{actor:string;visit:number})=>Object.freeze({status:'own-dawn-opening' as const,
    observed:s.phase>=2, shift:s.phase>=4?s.route:null, route:s.route,
    holdingPostal:s.phase===3&&s.route==='postal',
    lamp:s.phase>=5, bookmark:s.phase===6,
    workshopAvailable:s.phase===2&&s.pending===null&&permitted(session,a,151),
    axeAvailable:s.pending===null&&permitted(session,a,201),workshopReview:s.pending!==null});
  /** Phase 1 (looked) is not phase 2 (reported at the original public desk).
   * Only the original stand-alone report distinguishes the two; no action
   * handler, site, line, shift gate or proof of two water samples follows. */
  function originalBucketCheckpoint(s:S,a:NonNullable<ReturnType<typeof own>>,page:OpeningState) {
    if(!outerBoundary()||!hasOriginalNodeSqliteAdapter(db)||a.visit!==0||
       (page.phase!==0&&page.phase!==1)||page.route!==null||page.pending!==null)return null;
    const state=runtime.state,tick=state.meta.tick,frame=world.frame,physics=world.physics;
    const member=runtime.members.get(a.actor),body=physics.bodies.get(a.actor),p=a.body;
    if(member?.connected!==true||member.userId!==a.actor||body?.id!==a.actor||
        SqliteDb.prototype.connection.call(roomDb)!==db)return null;
    const generation=runtime.pinNativeDawnPostalActor(roomDb,world,a.actor),file=pinOriginalCreekWitnessFile(db),
      writer=authority.pinOriginalBucketWriter?.(a.actor,a.visit);
    const version=db.get('PRAGMA main.data_version',[])?.data_version;
    if(!generation||!file||!writer||typeof version!=='number'||!Number.isSafeInteger(version))return null;
    const current=()=>{
      const now=world.playerPosition(a.actor);
      return !closed&&outerBoundary()&&hasOriginalNodeSqliteAdapter(db)&&runtime.state===state&&
        runtime.state.meta.tick===tick&&world.frame===frame&&world.physics===physics&&
        runtime.members.get(a.actor)===member&&member.connected&&physics.bodies.get(a.actor)===body&&
        !!now&&now.x===p.x&&now.y===p.y&&now.z===p.z&&SqliteDb.prototype.connection.call(roomDb)===db&&
        generation()&&file(false)&&writer()&&exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true)&&
        db.get('PRAGMA main.data_version',[])?.data_version===version&&outerBoundary();
    };
    if(!current())return null;
    const again=own(s); // Last external authority read.
    if(again?.actor!==a.actor||again.visit!==a.visit||!current())return null;
    const rows=db.all('SELECT phase,route,pending FROM main.r2_dawn_opening_v1 WHERE '+pred+' LIMIT 2',key(a.actor));
    const row=rows[0];
    const matches=rows.length===0?page.phase===0:rows.length===1&&!!row&&row.phase===page.phase&&row.route===null&&row.pending===null;
    return matches&&current()?(page.phase===1?'confirm-at-original-desk' as const:'inspect-original-bucket' as const):null;
  }
  const pending=()=>Object.freeze({status:'workshop-review-required' as const});
  const unavailable=()=>no('workshop-unavailable-choose-postal');
  function plain(s:S,command:string,route?:PathChoice) {
    // A nested savepoint cannot acknowledge durable progress for its caller.
    if(!outerBoundary())return no('opening-needs-outer-transaction');
    try {
      const reply=db.transaction(()=>{
        const a=own(s);if(!a)return no('no-current-dawn-seat');
        const foot=pinDawnFoot(a);
        const m=state(a.actor), advance=(phase:number,path:PathChoice|null=m.route)=>{
          const site=command==='inspect-fountain'?'bucket':'briefing';
          if(exclusiveConstruction!==undefined&&(!foot(true)||!at(a.body,site)))return no('wrong-stage-or-physical-site');
          savePlain(a.actor,phase,path);
          const result=view({phase,route:path,pending:null},s,a);
          if(exclusiveConstruction!==undefined){
            // Workshop eligibility is external. Recheck the exact owner,
            // position and written row after it, still in the same root.
            const current=own(s),saved=state(a.actor);
            if(current?.actor!==a.actor||current.visit!==a.visit||saved.phase!==phase||saved.route!==path||
               saved.pending!==null||!at(a.body,site)||!foot(true))throw Error('Changed original Dawn station');
          }
          return result;
        };
        if(m.pending)return pending();
        if(command==='inspect-fountain'&&at(a.body,'bucket')){
          if(m.phase===0)return advance(1);
          if(m.phase===1&&m.route===null&&m.pending===null){
            const member=runtime.members.get(a.actor), body=world.physics.bodies.get(a.actor);
            if(!member?.connected||body?.id!==a.actor)return no('no-current-dawn-seat');
            return {status:'dawn-fountain-existing-stage' as const,actor:a.actor,visit:a.visit,member,body};
          }
        }
        if(command==='confirm-fountain'&&at(a.body,'briefing')&&m.phase===1)return advance(2);
        if(command==='choose-shift'&&m.phase===2&&at(a.body,'briefing')){
          if(route==='postal')return advance(2,route);
          if(route==='workshop')return permitted(s,a,151)?advance(2,route):unavailable();
        }
        if(command==='return-post'&&m.phase===3&&m.route==='postal'&&at(a.body,'dispatch'))return advance(2,null);
        if(command==='deliver-post'&&m.phase===3&&m.route==='postal'&&at(a.body,'relay'))return advance(4);
        return no('wrong-stage-or-physical-site');
      });
      if(reply.status!=='dawn-fountain-existing-stage')return reply;
      // A return to the verified bucket can report the original phase, not a
      // second observation, a completed briefing or a new request receipt.
      const {actor,visit,member,body}=reply;
      const atSameBucket=()=>{
        if(!outerBoundary())return null;
        const now=own(s);
        return now?.actor===actor&&now.visit===visit&&member.connected&&runtime.members.get(actor)===member&&
          world.physics.bodies.get(actor)===body&&at(now.body,'bucket')&&outerBoundary()?now:null;
      };
      const inspection=(m:OpeningState)=>m.phase===1&&m.route===null&&m.pending===null;
      const now=atSameBucket();
      if(!now)return no('opening-store-unavailable');
      const page=state(actor);
      if(!inspection(page))return no('opening-store-unavailable');
      const result=view(page,s,now);
      return atSameBucket()&&inspection(state(actor))&&outerBoundary()?result:no('opening-store-unavailable');
    }catch{return no('opening-store-unavailable');}
  }
  /** Selected original D0's existing opening page and local return bookmark.
   * These old phases are not a water pair, physical parcel or new writer. */
  function originalEarlyOpening(s:S,command:'inspect-fountain'|'confirm-fountain'|'choose-shift'|'take-post'|'deliver-post'|'read-lamp'|'keep-bookmark',route?:PathChoice) {
    if(exclusiveConstruction===undefined)return command==='take-post'?takePost(s):command==='deliver-post'?deliverPost(s):
      command==='read-lamp'?finishReturn(s,'lamp'):command==='keep-bookmark'?finishReturn(s,'returnBoard'):plain(s,command,route);
    if(!outerBoundary())return no('opening-needs-outer-transaction');
    if(!characterDb||!authority.pinOriginalBucketWriter||!hasOriginalNodeSqliteAdapter(db))
      return no('opening-store-unavailable');
    if(earlyOpeningInFlight)return no('opening-store-unavailable');
    earlyOpeningInFlight=true;
    try{
      const first=own(s);
      if(!first||first.visit!==0||first.actor!==ownerId)return no('no-current-dawn-seat');
      const actor=first.actor,site=command==='inspect-fountain'?'bucket':command==='take-post'?'dispatch':
        command==='deliver-post'?'relay':command==='read-lamp'?'lamp':command==='keep-bookmark'?'returnBoard':'briefing';
      const phase=command==='inspect-fountain'?1:2,prior=phase-1;
      const nativeState=runtime.state,tick=nativeState.meta.tick,frame=world.frame;
      const {grid,fluid}=world,member=runtime.pinNativeDawnPostalActor(roomDb,world,actor);
      const file=pinOriginalCreekWitnessFile(db),writer=authority.pinOriginalBucketWriter(actor,0);
      const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
      const readChanges=()=>db.get('SELECT total_changes() AS n',[])?.n,changes=readChanges();
      if(!member||!file||!writer||typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion)||
          typeof changes!=='number'||!Number.isSafeInteger(changes)||changes>=Number.MAX_SAFE_INTEGER)
        return no('opening-store-unavailable');
      const sameNative=(inside:boolean,n:number)=>{
        const p=world.playerPosition(actor);
        return !closed&&hasOriginalNodeSqliteAdapter(db)&&SqliteDb.prototype.connection.call(roomDb)===db&&
          runtime.state===nativeState&&nativeState.meta.tick===tick&&world.frame===frame&&world.grid===grid&&world.fluid===fluid&&
          p!==null&&p.x===first.body.x&&p.y===first.body.y&&p.z===first.body.z&&
          member()&&file(inside)&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&readChanges()===n&&
          db.isTransactionActive?.()===inside&&readOriginalNodeSqliteNativeTransactionActive(db)===inside;
      };
      const foot=pinDawnFoot(first);
      const settled=(inside:boolean)=>at(first.body,site)&&foot(inside);
      const currentIdle=(n:number)=>{
        if(!outerBoundary())return null;
        const now=own(s);
        return now?.actor===actor&&now.visit===0&&writer()&&sameNative(false,n)?now:null;
      };
      const actualPage=():OpeningState|null=>{
        if(!exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true))
          throw Error('Unknown original Dawn fountain journal');
        const rows=db.all('SELECT phase,route,pending FROM main.r2_dawn_opening_v1 WHERE '+pred+' LIMIT 2',key(actor));
        const row=rows[0];
        if(rows.length===0)return null;
        if(rows.length!==1||!row||typeof row.phase!=='number'||!Number.isSafeInteger(row.phase)||row.phase<0||row.phase>6||
            !(row.route===null||row.route==='postal'||row.route==='workshop')||!(row.pending===null||valid(row.pending)))
          throw Error('Ambiguous original Dawn fountain journal');
        return {phase:row.phase,route:row.route,pending:row.pending};
      };
      const isPhase=(p:OpeningState|null,wanted:number)=>p?.phase===wanted&&p.route===null&&p.pending===null;
      if(!currentIdle(changes))return no('opening-store-unavailable');
      const before=actualPage();
      if(before?.pending)return pending(); // Old workshop review still takes precedence.
      // A repeat observation of an already committed bucket remains a read.
      // It does not require a fresh work foot or return a second receipt.
      if(command==='inspect-fountain'&&before&&isPhase(before,1)){
        const now=currentIdle(changes);
        if(!now)return no('opening-store-unavailable');
        if(!at(now.body,'bucket'))return no('wrong-stage-or-physical-site');
        const result=view(before,s,now);
        return currentIdle(changes)&&isPhase(actualPage(),1)&&at(first.body,'bucket')&&sameNative(false,changes)
          ?result:no('opening-store-unavailable');
      }
      // Phase two still means the original unstarted shift. Selection
      // neither collects a letter nor pays for a craft. Evaluate the
      // original workshop approval before entering the native root.
      if(command==='choose-shift'){
        if(!before||before.phase!==2||before.pending!==null||!settled(false)||
            (route!=='postal'&&route!=='workshop'))return no('wrong-stage-or-physical-site');
        const chosen=route,priorRoute=before.route;
        if(chosen==='workshop'&&!permitted(s,first,151))return unavailable();
        const isChoice=(page:OpeningState|null,which:PathChoice|null)=>
          page?.phase===2&&page.route===which&&page.pending===null;
        const now=currentIdle(changes);
        if(!now||!isChoice(actualPage(),priorRoute)||!settled(false)||!sameNative(false,changes))
          return no('opening-store-unavailable');
        if(priorRoute===chosen){
          const result=view(before,s,now);
          return currentIdle(changes)&&isChoice(actualPage(),chosen)&&settled(false)&&sameNative(false,changes)
            ?result:no('opening-store-unavailable');
        }
        db.transaction(()=>{
          if(!sameNative(true,changes)||!settled(true)||!isChoice(actualPage(),priorRoute))
            throw Error('Changed original Dawn shift page');
          if(db.run('UPDATE main.r2_dawn_opening_v1 SET route=? WHERE '+pred+
              ' AND phase=2 AND route IS ? AND pending IS NULL',[chosen,...key(actor),priorRoute]).changes!==1||
              !isChoice(actualPage(),chosen)||!settled(true)||!sameNative(true,changes+1))
            throw Error('Unconfirmed original Dawn shift choice');
        });
        const current=currentIdle(changes+1),page=actualPage();
        if(!current||!page||!isChoice(page,chosen)||!settled(false)||!sameNative(false,changes+1))
          return no('opening-store-unavailable');
        const result=view(page,s,current);
        return currentIdle(changes+1)&&isChoice(actualPage(),chosen)&&settled(false)&&sameNative(false,changes+1)
          ?result:no('opening-store-unavailable');
      }
      // Only the original postal journal, not a new physical parcel.
      // Phase two with postal chosen is the one legal pickup preimage.
      if(command==='take-post'){
        const postal=(page:OpeningState|null,step:number)=>
          page?.phase===step&&page.route==='postal'&&page.pending===null;
        if(!postal(before,2)||!settled(false))return no('wrong-stage-or-physical-site');
        if(!currentIdle(changes)||!postal(actualPage(),2)||!settled(false)||!sameNative(false,changes))
          return no('opening-store-unavailable');
        db.transaction(()=>{
          if(!sameNative(true,changes)||!settled(true)||!postal(actualPage(),2))
            throw Error('Changed original Dawn pickup page');
          if(db.run('UPDATE main.r2_dawn_opening_v1 SET phase=3 WHERE '+pred+
              " AND phase=2 AND route='postal' AND pending IS NULL",key(actor)).changes!==1||
              !postal(actualPage(),3)||!settled(true)||!sameNative(true,changes+1))
            throw Error('Unconfirmed original Dawn pickup');
        });
        const current=currentIdle(changes+1),page=actualPage();
        if(!current||!page||!postal(page,3)||!settled(false)||!sameNative(false,changes+1))
          return no('opening-store-unavailable');
        const result=view(page,s,current);
        return currentIdle(changes+1)&&postal(actualPage(),3)&&settled(false)&&sameNative(false,changes+1)
          ?result:no('opening-store-unavailable');
      }
      // The original relay step is this same owner's held postal page.
      // It is not a physical recipient, parcel or new reward receipt.
      if(command==='deliver-post'){
        const postal=(page:OpeningState|null,step:number)=>
          page?.phase===step&&page.route==='postal'&&page.pending===null;
        if(!postal(before,3)||!settled(false))return no('wrong-stage-or-physical-site');
        if(!currentIdle(changes)||!postal(actualPage(),3)||!settled(false)||!sameNative(false,changes))
          return no('opening-store-unavailable');
        db.transaction(()=>{
          if(!sameNative(true,changes)||!settled(true)||!postal(actualPage(),3))
            throw Error('Changed original Dawn relay page');
          if(db.run('UPDATE main.r2_dawn_opening_v1 SET phase=4 WHERE '+pred+
              " AND phase=3 AND route='postal' AND pending IS NULL",key(actor)).changes!==1||
              !postal(actualPage(),4)||!settled(true)||!sameNative(true,changes+1))
            throw Error('Unconfirmed original Dawn relay');
        });
        const current=currentIdle(changes+1),page=actualPage();
        if(!current||!page||!postal(page,4)||!settled(false)||!sameNative(false,changes+1))
          return no('opening-store-unavailable');
        const result=view(page,s,current);
        return currentIdle(changes+1)&&postal(actualPage(),4)&&settled(false)&&sameNative(false,changes+1)
          ?result:no('opening-store-unavailable');
      }
      // The genuine local lamp records the original completed shift's
      // return leg only. Preserve the original postal or workshop route.
      if(command==='read-lamp'){
        if(!before||before.phase!==4||before.pending!==null||
            (before.route!=='postal'&&before.route!=='workshop')||!settled(false))
          return no('wrong-stage-or-physical-site');
        const originalRoute=before.route;
        const lamp=(page:OpeningState|null,step:number)=>
          page?.phase===step&&page.route===originalRoute&&page.pending===null;
        if(!currentIdle(changes)||!lamp(actualPage(),4)||!settled(false)||!sameNative(false,changes))
          return no('opening-store-unavailable');
        db.transaction(()=>{
          if(!sameNative(true,changes)||!settled(true)||!lamp(actualPage(),4))
            throw Error('Changed original Dawn lamp page');
          if(db.run('UPDATE main.r2_dawn_opening_v1 SET phase=5 WHERE '+pred+
              ' AND phase=4 AND route IS ? AND pending IS NULL',[...key(actor),originalRoute]).changes!==1||
              !lamp(actualPage(),5)||!settled(true)||!sameNative(true,changes+1))
            throw Error('Unconfirmed original Dawn lamp');
        });
        const current=currentIdle(changes+1),page=actualPage();
        if(!current||!page||!lamp(page,5)||!settled(false)||!sameNative(false,changes+1))
          return no('opening-store-unavailable');
        const result=view(page,s,current);
        return currentIdle(changes+1)&&lamp(actualPage(),5)&&settled(false)&&sameNative(false,changes+1)
          ?result:no('opening-store-unavailable');
      }
      // Only the existing local return board can record this bookmark.
      // It does not move the actor or prove a destination visit.
      if(command==='keep-bookmark'){
        if(!before||before.phase!==5||before.pending!==null||
            (before.route!=='postal'&&before.route!=='workshop')||!settled(false))
          return no('wrong-stage-or-physical-site');
        const originalRoute=before.route;
        const bookmark=(page:OpeningState|null,step:number)=>
          page?.phase===step&&page.route===originalRoute&&page.pending===null;
        if(!currentIdle(changes)||!bookmark(actualPage(),5)||!settled(false)||!sameNative(false,changes))
          return no('opening-store-unavailable');
        db.transaction(()=>{
          if(!sameNative(true,changes)||!settled(true)||!bookmark(actualPage(),5))
            throw Error('Changed original Dawn bookmark page');
          if(db.run('UPDATE main.r2_dawn_opening_v1 SET phase=6 WHERE '+pred+
              ' AND phase=5 AND route IS ? AND pending IS NULL',[...key(actor),originalRoute]).changes!==1||
              !bookmark(actualPage(),6)||!settled(true)||!sameNative(true,changes+1))
            throw Error('Unconfirmed original Dawn bookmark');
        });
        const current=currentIdle(changes+1),page=actualPage();
        if(!current||!page||!bookmark(page,6)||!settled(false)||!sameNative(false,changes+1))
          return no('opening-store-unavailable');
        const result=view(page,s,current);
        return currentIdle(changes+1)&&bookmark(actualPage(),6)&&settled(false)&&sameNative(false,changes+1)
          ?result:no('opening-store-unavailable');
      }
      const absent=before===null;
      if((absent?prior!==0:!isPhase(before,prior))||!settled(false))
        return no('wrong-stage-or-physical-site');
      if(!currentIdle(changes)||!sameNative(false,changes))return no('opening-store-unavailable');
      // No provider callbacks or view construction run inside this exact
      // original native phase transition.
      db.transaction(()=>{
        if(!sameNative(true,changes)||!settled(true))throw Error('Changed original Dawn fountain source');
        const actual=actualPage();
        if(absent?actual!==null:!isPhase(actual,prior))throw Error('Changed original Dawn fountain page');
        const changed=absent
          ?db.run('INSERT INTO main.r2_dawn_opening_v1(world_save,save_epoch,content_rev,actor,phase,route,pending) VALUES(?,?,?,?,?,NULL,NULL)',
              [...key(actor),phase])
          :db.run('UPDATE main.r2_dawn_opening_v1 SET phase=? WHERE '+pred+' AND phase=? AND route IS NULL AND pending IS NULL',
              [phase,...key(actor),prior]);
        if(changed.changes!==1||!isPhase(actualPage(),phase)||!settled(true)||!sameNative(true,changes+1))
          throw Error('Unconfirmed original Dawn fountain progress');
      });
      const now=currentIdle(changes+1),page=actualPage();
      if(!now||!page||!isPhase(page,phase)||!settled(false)||!sameNative(false,changes+1))
        return no('opening-store-unavailable');
      const result=view(page,s,now);
      return currentIdle(changes+1)&&isPhase(actualPage(),phase)&&settled(false)&&sameNative(false,changes+1)
        ?result:no('opening-store-unavailable');
    }catch{return no('opening-store-unavailable');}
    finally{earlyOpeningInFlight=false;}
  }
  /** The last two original D0 steps cannot acknowledge a stale visit or a
   * phase only staged in an outer transaction. No extra task or passage. */
  function finishReturn(s:S,site:'lamp'|'returnBoard') {
    if(!outerBoundary())return no('opening-needs-outer-transaction');
    const prior=site==='lamp'?4:5, next=prior+1;
    try {
      const a=own(s);
      if(!a)return no('no-current-dawn-seat');
      const member=runtime.members.get(a.actor), physics=world.physics, body=physics.bodies.get(a.actor);
      if(!member?.connected||member.userId!==a.actor||body?.id!==a.actor)return no('no-current-dawn-seat');
      const foot=pinDawnFoot(a);
      const sceneState=runtime.state, tick=sceneState.meta.tick, frame=world.frame, roomStatus=runtime.status;
      const hasBoundary=(active:boolean)=>db.isTransactionActive?.()===active;
      const pinnedBody=(active:boolean)=>{
        const p=world.playerPosition(a.actor);
        return !closed&&hasBoundary(active)&&runtime.status===roomStatus&&runtime.state===sceneState&&
          runtime.state.meta.tick===tick&&world.frame===frame&&world.physics===physics&&
          member.connected&&runtime.members.get(a.actor)===member&&physics.bodies.get(a.actor)===body&&
          p!==null&&p.x===a.body.x&&p.y===a.body.y&&p.z===a.body.z?p:null;
      };
      const nativeSite=(active:boolean)=>{
        const p=pinnedBody(active);return p!==null&&at(p,site)&&foot(active);
      };
      const currentSeat=(active:boolean)=>{
        if(!hasBoundary(active))return null;
        const now=own(s);
        return now?.actor===a.actor&&now.visit===a.visit&&pinnedBody(active)!==null?now:null;
      };
      const equalsPage=(page:OpeningState,phase:number,route:PathChoice|null)=>
        page.phase===phase&&page.route===route&&page.pending===null;
      if(!outerBoundary())return no('opening-needs-outer-transaction');
      const staged=db.transaction(()=>{
        if(!currentSeat(true))return no('no-current-dawn-seat');
        const m=state(a.actor);
        if(m.pending!==null)return pending();
        if(m.phase!==prior||!nativeSite(true))return no('wrong-stage-or-physical-site');
        const changed=db.run(`UPDATE r2_dawn_opening_v1 SET phase=? WHERE ${pred}
          AND phase=? AND route IS ? AND pending IS NULL`,[next,...key(a.actor),prior,m.route]);
        if(changed.changes!==1||!currentSeat(true)||!equalsPage(state(a.actor),next,m.route)||!nativeSite(true))
          throw Error('Unconfirmed original Dawn return step');
        return {status:'dawn-return-staged' as const,route:m.route};
      });
      if(staged.status!=='dawn-return-staged')return staged;
      const now=currentSeat(false);
      if(!now)return no('opening-store-unavailable');
      const saved=state(a.actor);
      if(!equalsPage(saved,next,staged.route)||!nativeSite(false))return no('opening-store-unavailable');
      const result=view(saved,s,now);
      return currentSeat(false)&&equalsPage(state(a.actor),next,staged.route)&&nativeSite(false)?
        result:no('opening-store-unavailable');
    }catch{return no('opening-store-unavailable');}
  }
  /** The original dispatch action advances only this person's postal journal.
   * A staged row or an old body cannot acknowledge a new pickup. */
  function takePost(s:S) {
    if(!outerBoundary())return no('opening-needs-outer-transaction');
    try {
      const a=own(s);
      if(!a)return no('no-current-dawn-seat');
      const member=runtime.members.get(a.actor), body=world.physics.bodies.get(a.actor);
      if(!member?.connected||!body||body.id!==a.actor)return no('no-current-dawn-seat');
      const foot=pinDawnFoot(a);
      const seatAt=(inside:boolean)=>{
        if(db.isTransactionActive?.()!==inside)return null;
        const now=own(s);
        return now&&now.actor===a.actor&&now.visit===a.visit&&runtime.members.get(a.actor)===member&&
          member.connected&&world.physics.bodies.get(a.actor)===body&&db.isTransactionActive?.()===inside?now:null;
      };
      const dispatchAt=(inside:boolean)=>{
        const now=seatAt(inside);
        return now&&at(now.body,'dispatch')&&foot(inside)?now:null;
      };
      const postalHeld=(m:OpeningState)=>m.phase===3&&m.route==='postal'&&m.pending===null;
      if(!outerBoundary())return no('opening-needs-outer-transaction');
      const staged=db.transaction(()=>{
        const current=seatAt(true);
        if(!current)return no('no-current-dawn-seat');
        const m=state(a.actor);
        if(m.pending)return pending();
        if(m.phase!==2||m.route!=='postal'||!dispatchAt(true))return no('wrong-stage-or-physical-site');
        if(db.run(`UPDATE r2_dawn_opening_v1 SET phase=3 WHERE ${pred}
          AND phase=2 AND route='postal' AND pending IS NULL`,key(a.actor)).changes!==1||
          !postalHeld(state(a.actor))||!dispatchAt(true))throw Error('Unconfirmed Dawn postal pickup');
        return {status:'dawn-postal-staged' as const};
      });
      if(staged.status!=='dawn-postal-staged')return staged;
      const current=dispatchAt(false);
      if(!current)return no('opening-store-unavailable');
      const saved=state(a.actor);
      if(!postalHeld(saved)||!dispatchAt(false))return no('opening-store-unavailable');
      const result=view(saved,s,current);
      // Optional workshop approval is evaluated for the view; recheck after it
      // without treating the view as the source of the committed postal row.
      return dispatchAt(false)&&postalHeld(state(a.actor))&&outerBoundary()?result:no('opening-store-unavailable');
    }catch{return no('opening-store-unavailable');}
  }
  /** In the mounted original Lowlands room, the old postal delivery reports
   * phase four only after the actor at the actual relay signed it durably. */
  function deliverPost(s:S) {
    if(characterDb===undefined)return plain(s,'deliver-post');
    if(!outerBoundary())return no('opening-needs-outer-transaction');
    try {
      const a=own(s);
      if(!a)return no('no-current-dawn-seat');
      const member=runtime.pinNativeDawnPostalActor(roomDb,world,a.actor);
      if(!member||roomDb.connection()!==db)return no('no-current-dawn-seat');
      const grid=world.grid,fluid=world.fluid,stateNow=runtime.state,tick=stateNow.meta.tick,frame=world.frame;
      const sameNative=(inside:boolean)=>{
        const p=world.playerPosition(a.actor);
        return !closed&&db.isTransactionActive?.()===inside&&roomDb.connection()===db&&member()&&
          runtime.state===stateNow&&runtime.state.meta.tick===tick&&world.frame===frame&&world.grid===grid&&world.fluid===fluid&&
          p!==null&&p.x===a.body.x&&p.y===a.body.y&&p.z===a.body.z;
      };
      const foot=pinDawnFoot(a);
      const sameRelay=(inside:boolean)=>sameNative(inside)&&at(a.body,'relay')&&foot(inside);
      const actualPage=()=>{
        if(!exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true))
          throw Error('Unknown original Dawn postal journal');
        const rows=db.all('SELECT phase,route,pending FROM main.r2_dawn_opening_v1 WHERE '+pred+' LIMIT 2',key(a.actor));
        const page=rows[0];
        if(rows.length>1||(page!==undefined&&(
           typeof page.phase!=='number'||!Number.isSafeInteger(page.phase)||page.phase<0||page.phase>6||
           !(page.route===null||page.route==='postal'||page.route==='workshop')||
           !(page.pending===null||valid(page.pending)))))
          throw Error('Ambiguous original Dawn postal journal');
        return page;
      };
      const delivered=(p:ReturnType<typeof actualPage>)=>p?.phase===4&&p.route==='postal'&&p.pending===null;
      const ownerAtRelay=()=>{
        if(!outerBoundary())return null;
        const now=own(s);
        return now?.actor===a.actor&&now.visit===a.visit&&sameRelay(false)?now:null;
      };
      if(!sameNative(false))return no('no-current-dawn-seat');
      const staged=db.transaction(()=>{
        if(!sameNative(true))return no('no-current-dawn-seat');
        const page=actualPage();
        // The original review notice takes precedence, even away from the postal relay.
        if(page?.pending)return pending();
        if(page?.phase!==3||page.route!=='postal'||page.pending!==null||!sameRelay(true))return no('wrong-stage-or-physical-site');
        const writes=db.run(`UPDATE main.r2_dawn_opening_v1 SET phase=4 WHERE ${pred}
          AND phase=3 AND route='postal' AND pending IS NULL`,key(a.actor)).changes;
        if(writes!==1||!delivered(actualPage())||!sameRelay(true))throw Error('Unconfirmed original Dawn post delivery');
        return {status:'dawn-post-delivery-staged' as const};
      });
      if(staged.status!=='dawn-post-delivery-staged')return staged;
      const now=ownerAtRelay();
      if(!now||!delivered(actualPage())||!sameRelay(false))return no('opening-store-unavailable');
      const result=view({phase:4,route:'postal',pending:null},s,now);
      return ownerAtRelay()&&delivered(actualPage())&&sameRelay(false)?result:no('opening-store-unavailable');
    }catch{return no('opening-store-unavailable');}
  }
  /** In only the selected authentic original two-room server, dropping the
   * original sealed letter back at the dispatch desk is a real 3→2 write.
   * A read at the relay (or elsewhere in town) never releases custody. */
  function returnOriginalPost(s:S) {
    if(exclusiveConstruction===undefined)return plain(s,'return-post');
    if(!outerBoundary())return no('opening-needs-outer-transaction');
    if(!characterDb||!authority.pinOriginalBucketWriter||!hasOriginalNodeSqliteAdapter(db))
      return no('opening-store-unavailable');
    if(postalReturnInFlight)return no('opening-store-unavailable');
    postalReturnInFlight=true;
    try{
      const first=own(s);
      if(!first||first.visit!==0||first.actor!==ownerId)return no('no-current-dawn-seat');
      const actor=first.actor,state=runtime.state,tick=state.meta.tick,frame=world.frame;
      const {grid,fluid}=world, member=runtime.pinNativeDawnPostalActor(roomDb,world,actor);
      const file=pinOriginalCreekWitnessFile(db),writer=authority.pinOriginalBucketWriter(actor,0);
      const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
      const readChanges=()=>db.get('SELECT total_changes() AS n',[])?.n;
      const changes=readChanges();
      if(!member||!file||!writer||typeof dataVersion!=='number'||!Number.isSafeInteger(dataVersion)||
          typeof changes!=='number'||!Number.isSafeInteger(changes)||changes>=Number.MAX_SAFE_INTEGER)return no('opening-store-unavailable');
      const sameNative=(inside:boolean,n:number)=>{
        const p=world.playerPosition(actor);
        return !closed&&hasOriginalNodeSqliteAdapter(db)&&SqliteDb.prototype.connection.call(roomDb)===db&&
          runtime.state===state&&state.meta.tick===tick&&world.frame===frame&&world.grid===grid&&world.fluid===fluid&&
          p!==null&&p.x===first.body.x&&p.y===first.body.y&&p.z===first.body.z&&
          member()&&file(inside)&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&readChanges()===n&&
          db.isTransactionActive?.()===inside;
      };
      const foot=pinDawnFoot(first);
      const dispatch=(inside=false)=>{
        const v=world.vitalsOf(actor);
        return !!v&&Number.isFinite(v.hp)&&v.hp>0&&!v.downed&&at(first.body,'dispatch')&&foot(inside);
      };
      const currentIdle=(n:number)=>{
        if(!outerBoundary())return null;
        const now=own(s); // Run original authority before the pure native proof.
        return now?.actor===actor&&now.visit===0&&writer()&&sameNative(false,n)?now:null;
      };
      const actualPage=():OpeningState|null=>{
        if(!exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true))
          throw Error('Unknown original Dawn return journal');
        const rows=db.all('SELECT phase,route,pending FROM main.r2_dawn_opening_v1 WHERE '+pred+' LIMIT 2',key(actor));
        const row=rows[0];
        if(rows.length===0)return null;
        if(rows.length!==1||!row||typeof row.phase!=='number'||!Number.isSafeInteger(row.phase)||row.phase<0||row.phase>6||
            !(row.route===null||row.route==='postal'||row.route==='workshop')||!(row.pending===null||valid(row.pending)))
          throw Error('Ambiguous original Dawn return journal');
        return {phase:row.phase,route:row.route,pending:row.pending};
      };
      const returned=(page:OpeningState|null)=>page?.phase===2&&page.route===null&&page.pending===null;
      if(!currentIdle(changes))return no('opening-store-unavailable');
      const held=actualPage();
      // Preserve the previous review notice, including outside the dispatch desk.
      if(held?.pending)return pending();
      if(held?.phase!==3||held.route!=='postal'||held.pending!==null||!dispatch())
        return no('wrong-stage-or-physical-site');
      if(!sameNative(false,changes))return no('opening-store-unavailable');
      // No external callbacks intervene between the idle writer/visit read
      // and COMMIT. The original file/data-version and actual member pin are
      // rechecked in the outer snapshot on both sides of this exact CAS.
      db.transaction(()=>{
        if(!sameNative(true,changes)||!dispatch(true))throw Error('Changed original postal return source');
        const before=actualPage();
        if(before?.phase!==3||before.route!=='postal'||before.pending!==null)
          throw Error('Original postal letter is not held by this actor');
        if(db.run(`UPDATE main.r2_dawn_opening_v1 SET phase=2,route=NULL WHERE ${pred}
          AND phase=3 AND route='postal' AND pending IS NULL`,key(actor)).changes!==1||
           !returned(actualPage())||!dispatch(true)||!sameNative(true,changes+1))
          throw Error('Unconfirmed original postal return');
      });
      const now=currentIdle(changes+1),page=actualPage();
      if(!now||!page||!returned(page)||!dispatch()||!sameNative(false,changes+1))return no('opening-store-unavailable');
      const result=view(page,s,now);
      // view() evaluates an optional workshop approval; that is not a
      // receipt or grounds to claim the original letter has been released.
      return currentIdle(changes+1)&&returned(actualPage())&&dispatch()&&sameNative(false,changes+1)
        ?result:no('opening-store-unavailable');
    }catch{return no('opening-store-unavailable');}
    finally{postalReturnInFlight=false;}
  }
  function craft(s:S,actionId:unknown) {
    if(!outerBoundary())return no('opening-needs-outer-transaction');
    if(!valid(actionId))return no('bad-action-id');
    if(bench)return bench.run(s,actionId,151);
    try {
      const a=own(s);if(!a)return no('no-current-dawn-seat');
      // A standalone room has no mounted writer. Keep legacy review intact.
      return state(a.actor).pending?pending():unavailable();
    }catch{return no('opening-store-unavailable');}
  }
  // Unchanged historical receipt reader, used by the existing bridge and
  // the selected original first WEST display only. Not an independent write.
  function committedDawnWork(a:string,f:OwnDawnFact):FormalDawnWorkReceipt|null {
      try {
        if(!allowed()||!valid(a))return null;
        const i=fixed.indexOf(f), level=milestone[i];
        // The original bucket report is an already-earned historical
        // phase. A later lawful visit need not have its old Dawn body.
        if(exclusiveConstruction!==undefined&&level===2){
          if(a!==ownerId||!characterDb||!authority.pinOriginalBucketWriter||!hasOriginalNodeSqliteAdapter(db))
            return null;
          const inside=readOriginalNodeSqliteNativeTransactionActive(db);
          const readMainFile=()=>{
            const names=db.all('PRAGMA database_list',[]),main=names.filter(r=>r.name==='main'),file=main[0]?.file;
            return main.length===1&&names.every(r=>r.name==='main'||r.name==='temp')&&
              typeof file==='string'&&file.length>0&&file!==':memory:'?file:null;
          };
          const file=readMainFile(),dataVersion=db.get('PRAGMA main.data_version',[])?.data_version,
            schemaVersion=db.get('PRAGMA main.schema_version',[])?.schema_version,
            changes=db.get('SELECT total_changes() AS n',[])?.n;
          const current=()=>typeof inside==='boolean'&&!closed&&hasOriginalNodeSqliteAdapter(db)&&
            SqliteDb.prototype.connection.call(roomDb)===db&&db.isTransactionActive?.()===inside&&
            readOriginalNodeSqliteNativeTransactionActive(db)===inside&&file!==null&&readMainFile()===file&&
            db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
            db.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion&&db.get('SELECT total_changes() AS n',[])?.n===changes&&
            db.isTransactionActive?.()===inside&&readOriginalNodeSqliteNativeTransactionActive(db)===inside;
          if(!Number.isSafeInteger(dataVersion)||!Number.isSafeInteger(schemaVersion)||!Number.isSafeInteger(changes)||!current()||
              !exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true))return null;
          const read=()=>db.all('SELECT phase,route,pending FROM main.r2_dawn_opening_v1 WHERE '+pred+' LIMIT 2',key(a));
          const rows=read(),page=rows[0];
          // An unchosen/returned shift, or a later work review, cannot
          // erase the previously committed original bucket report.
          if(rows.length!==1||!page||typeof page.phase!=='number'||!Number.isSafeInteger(page.phase)||page.phase<2||page.phase>6||
              !(page.route==='postal'||page.route==='workshop'||(page.phase===2&&page.route===null))||
              !(page.pending===null||(page.phase===3&&page.route==='workshop'&&valid(page.pending))))return null;
          if(!allowed()||!current()||!exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true))return null;
          const again=read();
          if(again.length!==1||again[0]?.phase!==page.phase||again[0]?.route!==page.route||
              again[0]?.pending!==page.pending||!current())return null;
          return Object.freeze({...domain,actorId:a,mapVersion:MAP,fact:f,eventId:'d0-committed-'+level,committed:true});
        }
        // Only the exclusive original owner service requires the already
        // paid #151 receipt when its own workshop milestone is consumed.
        // C1 and a lawful re-entry may read this after the old Dawn body left.
        if(exclusiveConstruction!==undefined&&level!==undefined&&level>=4){
          if(a!==ownerId||!characterDb||!authority.pinOriginalBucketWriter||!hasOriginalNodeSqliteAdapter(db))
            return null;
          const inside=readOriginalNodeSqliteNativeTransactionActive(db);
          const dataVersion=db.get('PRAGMA main.data_version',[])?.data_version;
          const schemaVersion=db.get('PRAGMA main.schema_version',[])?.schema_version;
          const changes=db.get('SELECT total_changes() AS n',[])?.n;
          const current=()=>typeof inside==='boolean'&&!closed&&hasOriginalNodeSqliteAdapter(db)&&
            SqliteDb.prototype.connection.call(roomDb)===db&&db.isTransactionActive?.()===inside&&
            readOriginalNodeSqliteNativeTransactionActive(db)===inside&&db.get('PRAGMA main.data_version',[])?.data_version===dataVersion&&
            db.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion&&db.get('SELECT total_changes() AS n',[])?.n===changes;
          if(!Number.isSafeInteger(dataVersion)||!Number.isSafeInteger(schemaVersion)||!Number.isSafeInteger(changes)||!current()||
              !exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true))return null;
          const read=()=>db.all('SELECT phase,route,pending FROM main.r2_dawn_opening_v1 WHERE '+pred+' LIMIT 2',key(a));
          const rows=read(),page=rows[0];
          if(rows.length!==1||!page||typeof page.phase!=='number'||!Number.isSafeInteger(page.phase)||page.phase<level||page.phase>6||
              page.pending!==null||(page.route!=='postal'&&page.route!=='workshop'))return null;
          // A postal milestone still uses its original committed journal;
          // do not demand a wood receipt or manufacture a real sealed parcel.
          if(page.route==='workshop'&&(typeof inside!=='boolean'||bench?.confirmsOriginalPaidWoodShift(a,page.phase,inside)!==true))
            return null;
          if(!allowed()||!current()||!exactOriginalDawnPageTable(db,'r2_dawn_opening_v1',dawnOpeningDdl,true,true))return null;
          const again=read();
          if(again.length!==1||again[0]?.phase!==page.phase||again[0]?.route!==page.route||again[0]?.pending!==null||!current())
            return null;
          return Object.freeze({...domain,actorId:a,mapVersion:MAP,fact:f,eventId:'d0-committed-'+level,committed:true});
        }
        return level!==undefined&&state(a).phase>=level
          ?Object.freeze({...domain,actorId:a,mapVersion:MAP,fact:f,eventId:'d0-committed-'+level,committed:true}):null;
      } catch {return null;}
  }
  /** Read only the existing original personal bookmark in the selected
   * first WEST carrier. A current visit2 is not the old D0 body and cannot
   * trigger a phase action or spend a second workshop receipt. */
  function readOriginalWestRoundTripBookmark(s:S){
    if(exclusiveConstruction===undefined||!characterDb||!authority.pinOriginalWestReadWriter||
       !outerBoundary()||!hasOriginalNodeSqliteAdapter(db))return null;
    try{
      const a=own(s);
      if(!a||a.actor!==ownerId||(a.visit!==0&&a.visit!==2))return null;
      const id=a.actor,visit=a.visit,state=runtime.state,tick=state.meta.tick,frame=world.frame,
        physics=world.physics,body=physics.bodies.get(id),grid=world.grid,fluid=world.fluid;
      if(body?.id!==id||!Number.isSafeInteger(tick)||!Number.isSafeInteger(frame)||
         SqliteDb.prototype.connection.call(roomDb)!==db)return null;
      const generation=runtime.pinNativeDawnPostalActor(roomDb,world,id),
        file=pinOriginalCreekWitnessFile(db),writer=authority.pinOriginalWestReadWriter(id,visit);
      const version=db.get('PRAGMA main.data_version',[])?.data_version,
        schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
        changes=db.get('SELECT total_changes() AS n',[])?.n;
      if(!generation||!file||!writer||!Number.isSafeInteger(version)||!Number.isSafeInteger(schema)||
         !Number.isSafeInteger(changes))return null;
      const current=()=>{
        const pos=world.playerPosition(id);
        return !closed&&outerBoundary()&&hasOriginalNodeSqliteAdapter(db)&&
          readOriginalNodeSqliteNativeTransactionActive(db)===false&&SqliteDb.prototype.connection.call(roomDb)===db&&
          runtime.state===state&&state.meta.tick===tick&&world.frame===frame&&world.physics===physics&&
          world.grid===grid&&world.fluid===fluid&&physics.bodies.get(id)===body&&
          pos?.x===a.body.x&&pos.y===a.body.y&&pos.z===a.body.z&&generation()&&file(false)&&writer()&&
          db.get('PRAGMA main.data_version',[])?.data_version===version&&
          db.get('PRAGMA main.schema_version',[])?.schema_version===schema&&db.get('SELECT total_changes() AS n',[])?.n===changes&&
          outerBoundary()&&readOriginalNodeSqliteNativeTransactionActive(db)===false;
      };
      if(!current())return null;
      // The same three independent receipts already required by the original
      // WEST bridge. A mere flag/page or another player's proof is not enough.
      const facts=fixed.map(f=>committedDawnWork(id,f));
      if(!facts.every((r,k)=>r&&same(r,domain)&&r.actorId===id&&r.mapVersion===MAP&&
          r.fact===fixed[k]&&r.committed===true&&valid(r.eventId))||
          new Set(facts.map(r=>r!.eventId)).size!==fixed.length||!current())return null;
      const last=own(s); // Last external owner/session check before pure tail.
      return last?.actor===id&&last.visit===visit&&current()?Object.freeze({
        status:'own-original-first-chapter' as const,region:'dawn-town' as const,
        stage:'original-bookmark-recorded' as const,workshopAvailable:false,
      }):null;
    }catch{return null;}
  }
  return Object.freeze({
    // Server-owned composition ports. Do not expose WorldSim, RoomRuntime,
    // admission, account tables or old room tokens to a browser.
    world,runtime,normalEntry:false as const,
    admit(join:J,landing?:TrustedVisitLanding) {
      if(!outerBoundary())return no('opening-needs-outer-transaction');
      if(!allowed())return no('closed-world');
      const a=authority.admissionOf(join);
      if(!a||!valid(a.actorId)||!same(a,domain)||a.region!==REGION||a.mapVersion!==MAP)
        return no('no-approved-dawn-admission');
      // Already verified at the normal host. The legacy room token is not used or returned.
      const j=runtime.join({userId:a.actorId},landing);
      return j.ok?{status:'dawn-member' as const}:no(j.reason??'room-join-denied');
    },
    readOwn(s:S) {
      if(!outerBoundary())return no('opening-needs-outer-transaction');
      try {
        const a=own(s);if(!a)return no('no-current-dawn-seat');
        const page=state(a.actor);
        if(authority.pinOriginalBucketWriter&&a.visit===0&&page.phase<2){
          const result=view(page,s,a);
          const bucketStep=originalBucketCheckpoint(s,a,page);
          return bucketStep===null?no('opening-store-unavailable'):Object.freeze({...result,bucketStep});
        }
        if(bench===null||page.phase<4||page.route!=='workshop'||page.pending!==null)return view(page,s,a);
        const member=runtime.members.get(a.actor), body=world.physics.bodies.get(a.actor);
        const sceneState=runtime.state, tick=sceneState.meta.tick;
        const sameBody=()=>{
          const now=world.playerPosition(a.actor);
          return !closed&&outerBoundary()&&runtime.state===sceneState&&runtime.state.meta.tick===tick&&
            member?.connected===true&&runtime.members.get(a.actor)===member&&body?.id===a.actor&&
            world.physics.bodies.get(a.actor)===body&&now!==null&&now.x===a.body.x&&now.y===a.body.y&&now.z===a.body.z;
        };
        const result=view(page,s,a);
        const receipt=sameBody()?bench.readWoodShift(s,a,page.phase,sameBody):null;
        return receipt===null?result:Object.freeze({...result,woodShiftReceipt:receipt});
      }catch{return no('opening-store-unavailable');}
    },
    originalDawnPhoneState,
    inspectFountain:(s:S)=>originalEarlyOpening(s,'inspect-fountain'),
    confirmFountain:(s:S)=>originalEarlyOpening(s,'confirm-fountain'),
    chooseShift:(s:S,r:PathChoice)=>originalEarlyOpening(s,'choose-shift',r),
    takePost:(s:S)=>originalEarlyOpening(s,'take-post'),
    returnPost:returnOriginalPost,
    deliverPost:(s:S)=>originalEarlyOpening(s,'deliver-post'),
    readReturnLamp:(s:S)=>originalEarlyOpening(s,'read-lamp'),
    keepBookmark:(s:S)=>originalEarlyOpening(s,'keep-bookmark'),
    craftOnBench:craft,
    craftAxe:(s:S,request:unknown)=>bench?.run(s,request,201)??no('ordinary-axe-unavailable'),
    readBench:(s:S,request:unknown)=>bench?.read(s,request)??no('bench-read-unavailable'),
    settleRevokedBench:(actor:string,visit:number)=>bench?.settleRevoked(actor,visit)===true,
    reconcileBench:(s:S,request:unknown)=>bench?.recover(s,request)??no('bench-read-unavailable'),
    // Read-only inside the trusted bridge's own crossing transaction; not a
    // player command or an independent publish/commit boundary.
    committedDawnWork,
    readOriginalWestRoundTripBookmark,
    close(){closed=true;},
  });
}

/** Production-callable composition. This does not act as an admission provider,
 * load Creek, or move an already-live body to a different room. The caller
 * materializes/retires actors against the durable visit supplied by the bridge. */
export function assembleFormalDawnAndCreekOpening<S,J>(
  options:DawnOpeningRoomOptions,
  dawn:Omit<DawnOpeningRuntimeAuthority<S,J>,'allowsLiveBody'>,
  worldHost:Omit<TrustedDawnCreekRuntime<S,J>,'committedDawnWork'>,
  characterDb?:SqliteDb,
  exclusiveConstruction?:Readonly<{ticket:OriginalFormalRoomConstruction;creek:RoomRuntime}>,
) {
  let current:ReturnType<typeof installR2FormalDawnCreek<S,J>>|null=null;
  const opening=assembleDawnOpeningRoom(options,{
    opened:()=>dawn.opened(),admissionOf:(j:J)=>dawn.admissionOf(j),seatOf:(s:S)=>worldHost.seatOf(s),
    ...(dawn.bench?{bench:dawn.bench}:{}),
    ...(dawn.pinOriginalBucketWriter?{pinOriginalBucketWriter:dawn.pinOriginalBucketWriter}:{}),
    ...(dawn.pinOriginalWestReadWriter?{pinOriginalWestReadWriter:dawn.pinOriginalWestReadWriter}:{}),
    allowsLiveBody:(s:S)=>current?.allowsLiveBody(s)===true,
  },characterDb,exclusiveConstruction?.ticket);
  try {
    const bridge=installR2FormalDawnCreek(options.db,options.domain,{
      admissionOf:(j:J)=>worldHost.admissionOf(j),openedSave:()=>worldHost.openedSave(),
      roomContent:(r)=>worldHost.roomContent(r),seatOf:(s:S)=>worldHost.seatOf(s),
      hasOwnCharacter:(a)=>worldHost.hasOwnCharacter(a),authoritativeBody:(a)=>worldHost.authoritativeBody(a),
      committedDawnWork:opening.committedDawnWork,canStand:(r,v,p,a)=>worldHost.canStand(r,v,p,a),
      creek:worldHost.creek,
      ...(worldHost.orchardBanksClear?{orchardBanksClear:(a:string,returningFromOrchard?:boolean)=>
        worldHost.orchardBanksClear!(a,returningFromOrchard)}:{}),
      ...(worldHost.actionPaused?{actionPaused:worldHost.actionPaused}:{}),
      ...(worldHost.firstWindpassLoop?{firstWindpassLoop:worldHost.firstWindpassLoop}:{}),
      ...(worldHost.firstKilnSouthLoop?{firstKilnSouthLoop:worldHost.firstKilnSouthLoop}:{}),
      ...(worldHost.ownsOrchardChapterOrigin?{ownsOrchardChapterOrigin:worldHost.ownsOrchardChapterOrigin}:{}),
      ...(worldHost.characterWrites?{characterWrites:worldHost.characterWrites}:{}),
    },exclusiveConstruction===undefined?undefined:
      {ticket:exclusiveConstruction.ticket,dawn:opening.runtime,creek:exclusiveConstruction.creek});
    current=bridge;
    return Object.freeze({opening,bridge,normalEntry:false as const,close(){opening.close();bridge.retire();}});
  } catch(error) {opening.close();throw error;}
}
