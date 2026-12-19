/** Server-only assembly of the working Dawn / Creek route. The caller already
 * verifies admissions; this assembly opens no sockets and creates no credential. */
import { RoomRuntime, type TrustedVisitLanding } from './room.ts';
import { bindLowlandsWriters } from './r2_lowlands_writer.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { Elevation } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { DAWN_CREEK_THRESHOLDS as pads } from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import { bindCreekWorkshopSupply } from '../sim/r2_creek_workshop_supply_host.ts';
import { mountFormalCreekPost } from '../sim/r2_creek_formal_post.ts';
import { bindCreekFilterMaintenance } from '../sim/r2_creek_filter_maintenance.ts';
import { bindCreekBeaverShore } from '../sim/r2_creek_beaver_shore.ts';
import { bindFormalCreekRepairRoom,type CreekLiveWater } from '../sim/r2_creek_repair_room.ts';
import { CREEK_SUPPLY_VERSION, planCreekSupplySites } from '../world/chapters/creek_bay_supply_sites.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP, buildCreekBayHydraulicTerrain } from '../world/chapters/creek_bay_hydraulics.ts';
import { DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { R2_REGION_CONTENT_REVISION,R2_REGION_NAMESPACE } from '../world/r2_region_content_registry.ts';
import { assembleFormalDawnAndCreekOpening,type DawnOpeningRoomOptions } from './r2_dawn_opening_room.ts';
import type { FormalCreekHost } from '../quests/r2_creek_bay_chapter.ts';
import { dawnCreekTransactionState,type FormalDawnCreekDomain,type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';

const dawn='dawn-town',creek='creek-bay';
type Area=typeof dawn|typeof creek;
type Party<S>=Pick<FormalCreekHost<S>,'partyFor'|'partyCompletion'>;
const version={ [dawn]:DAWN_TOWN_VERSION,[creek]:MAP } as const;
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,90}$/.test(v);
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
function same(a:FormalDawnCreekDomain,b:FormalDawnCreekDomain){
  return a.worldNamespace===b.worldNamespace&&a.contentRevision===b.contentRevision&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch;
}
export interface R2LowlandsAuthority<S,J> extends Party<S> {
  opened():Readonly<{db:DawnOpeningRoomOptions['db'];domain:FormalDawnCreekDomain;dawnRoomId:string;creekRoomId:string}>|null;
  admissionOf(j:J):Readonly<FormalDawnCreekDomain & {actorId:string}>|null;
  seatOf(s:S):TrustedDawnCreekSeat|null;
  /** Read a still-authorized live session for this actor, not persisted identity alone. */
  currentSessionOf(actor:string):S|null;
  hasOwnCharacter(actor:string):boolean;
  mayOperatePublicWater(actor:string):boolean;
  /** Optional narrower approved courier duty. Cannot authorize other gates. */
  mayOperateCourierSluice?(actor:string):boolean;
  /** Server-only, synchronous, serialized with the current visit and team
   * outbox. Only attest revocation if no unjournaled work for this original
   * exists. A timeout, incomplete party history or missing provider is unknown. */
  courierRecoveryStatus?(session:S,seat:TrustedDawnCreekSeat,consignmentSeq:number):
    'revoked-no-pending-work'|'authorized'|'work-pending'|'unknown';
  hasActiveAxeLoan(actor:string):boolean;
  /** Authorize Dawn boards and paid axes independently. Missing = both closed. */
  mayCraftDawn?(session:S,actor:string,visit:number,product:151|201):boolean;
  /** Explicit normal-world feature approval. No production station by default. */
  mayInstallFormalPost?():boolean;
}

export function assembleR2LowlandsRuntime<S,J>(options:DawnOpeningRoomOptions&{
    readonly creekRoomId:string;
    /** Trusted boot only, after verifying this journal and excluding older writers. */
    readonly recoverCreekRouteIndex?:true;
  }, authority:R2LowlandsAuthority<S,J>){
  const {db,roomId,creekRoomId}=options, domain=Object.freeze({...options.domain});
  // An unverified/ambient SQL transaction is not an authoritative boundary
  // for either publishing hydraulics or returning durable route receipts.
  if(dawnCreekTransactionState(db)!=='idle')throw Error('R2 Lowlands requires SQLite outer-transaction status');
  let retired=false,arrivalUnconfirmed=false,benchPaused=false;
  let bound:ReturnType<typeof assembleFormalDawnAndCreekOpening<S,J>>|null=null;
  function validSave() {return !benchPaused&&openedSave();}
  function openedSave() {
    if(retired||(bound&&bound.bridge.unconfirmedCrossing()!==null))return false;
    let o:ReturnType<typeof authority.opened>;
    try {o=authority.opened();} catch {o=null;}
    if(o?.db!==db||o.dawnRoomId!==roomId||o.creekRoomId!==creekRoomId||!same(o.domain,domain)){
      retired=true;return false;
    }
    return true;
  }
  if(domain.worldNamespace!==R2_REGION_NAMESPACE||domain.contentRevision!==R2_REGION_CONTENT_REVISION||
     !key(domain.worldSaveId)||!key(domain.saveEpoch)||!/^r2:creek:[a-zA-Z0-9._-]{1,88}$/.test(creekRoomId)||!validSave())
    throw Error('Must use the approved opened R2 Lowlands save');
  const terrain=buildCreekBayHydraulicTerrain(), side=terrain.engineSize;
  const inside=(x:number,y:number)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=0&&y>=0&&x<terrain.width&&y<terrain.height;
  const scope=Object.freeze({...domain,mapVersion:MAP});
  const supplyScope=Object.freeze({...scope,regionKey:creek,supplyVersion:CREEK_SUPPLY_VERSION});
  let attachedWater:CreekLiveWater|null=null;
  const world=new WorldSim({sizeCells:side,roomId:creekRoomId,seed:0x7258,collision:true,mobs:true,wiring:false,camps:[],altars:[],
    archiveSink:null,regionAt:(x,y)=>inside(x,y)?creek:null,biomeAt:(x,y)=>inside(x,y)?'MEADOW':null,
    allowFluidAdvance:()=>validSave()&&attachedWater?.minimumSupply===true});
  const workPlan=planCreekSupplySites(MAP,(x,y)=>inside(x,y)?terrain.cells[y*side+x]:undefined);
  if(!workPlan)throw Error('Missing admitted Creek workshop footprint');
  for(let i=0;i<terrain.cells.length;i++){
    const x=i%side,y=Math.floor(i/side),t=terrain.cells[i]!;
    const cell=x===workPlan.bench.at[0]&&y===workPlan.bench.at[1]?{...t,obj:workPlan.bench.itemId}:t;
    world.setCell(x,y,cell);
    world.fluid.setCell(x,y,{elev:cell.elev,base:cell.base,solid:world.grid.isSolidAt(x,y),amount:terrain.initialAmounts[i]});
  }
  const writers=bindLowlandsWriters(db,domain,{[dawn]:roomId,[creek]:creekRoomId},version,openedSave,()=>!benchPaused);
  const roomDb=writers.adapters[creek];
  const rt=new RoomRuntime({roomId:creekRoomId,ownerId:options.ownerId,clock:options.clock,host:world,
    spawnOrigin:{x:terrain.entry[0]+.5,y:terrain.entry[1]+.5}},roomDb);
  const live:CreekLiveWater & {readonly world:WorldSim}={scope,world,terrainRevision:0,publicRevision:0,minimumSupply:false};
  attachedWater=live;
  const bodies=new Map<string,{visit:number;region:Area;body:object}>();
  let placing=false;
  let transferring:{actor:string;region:Area;visit:number;to:Area}|null=null;
  let releaseSource:(()=>boolean)|undefined;
  function runtime(r:Area):RoomRuntime {return r===dawn?bound!.opening.runtime:rt;}
  function sim(r:Area):WorldSim {return r===dawn?bound!.opening.world:world;}
  function stand(r:Area,map:string,[x,y]:readonly[number,number],_a:string) {
    if(!validSave()||map!==version[r]||(r===creek&&!inside(x,y)))return false;
    const w=sim(r),c=w.grid.fieldsAt(x,y);
    return c.elev===Elevation.GROUND&&c.floor===2&&c.obj===0&&!w.grid.isSolidAt(x,y)&&w.fluid.amountAt(x,y)===0;
  }
  function absent(r:Area,actor:string) {
    const room=runtime(r),w=sim(r);
    return !room.members.has(actor)&&!room.playerState(actor)&&!w.physics.bodies.has(actor)&&!w.vitalsOf(actor);
  }
  function padFree(r:Area,[x,y]:readonly[number,number],placed?:object) {
    const physics=sim(r).physics;
    const cx=x+.5,cy=y+.5;
    if(physics.isBlockedAt(cx,cy,RADIUS_PLAYER))return false;
    // Preserve native same-cell exclusion, including non-members. A neighbouring
    // circle can also overlap the new body and push it away on its first tick.
    for(const b of physics.bodies.values()) {
      if(b===placed)continue;
      if(!Number.isFinite(b.x)||!Number.isFinite(b.y)||!Number.isFinite(b.z)||
          !Number.isFinite(b.radius)||b.radius<=0)return false;
      if(Math.floor(b.x)===x&&Math.floor(b.y)===y)return false;
      if(Math.abs(b.z)<=Math.max(RADIUS_PLAYER,b.radius)&&Math.hypot(b.x-cx,b.y-cy)<RADIUS_PLAYER+b.radius)return false;
    }
    return true;
  }
  function arrivalClear(r:Area,foot:readonly[number,number],actor:string) {
    return absent(r,actor)&&padFree(r,foot);
  }
  function seat(s:S) {
    if(!bound||bound.bridge.unconfirmedCrossing()!==null||!validSave()||!bound.bridge.allowsLiveBody(s))return null;
    const a=authority.seatOf(s);
    return a&&same(a,domain)&&key(a.actorId)&&writers.current(a.actorId,a.region,a.visit)?a:null;
  }
  function crew(s:S) {const a=seat(s);return a?.region===creek?a:null;}
  function ownsRoute(a:string,route:'repair'|'courier'|'ecology') {
    const s=authority.currentSessionOf(a);
    if(s===null||crew(s)?.actorId!==a)return false;
    const j=bound!.bridge.creek.readOwn(s);
    return j.status==='own-creek-journal'&&j.route===route&&
      (route!=='courier'||!j.conditions.courierReclaimed);
  }
  let publicWater:ReturnType<typeof bindFormalCreekRepairRoom<S>>['latestMinimumCommission']=()=>null;
  let canBeginCourierCommission:ReturnType<typeof bindFormalCreekRepairRoom<S>>['canBeginCourierCommission']=()=>false;
  const post=mountFormalCreekPost(db,scope,world,{
    opened:()=>validSave()?{db,scope,world}:null,
    seatOf(s:S){const a=crew(s);return a?{actorId:a.actorId,scope}:null;},
    ownCourierAccepted:a=>ownsRoute(a,'courier'),
    installationApproved:()=>authority.mayInstallFormalPost?.()===true,
    latestMinimumCommission:()=>publicWater(),
    canBeginCourierCommission:(s,a)=>canBeginCourierCommission(s,a),
  });
  const workshop=bindCreekWorkshopSupply(db,{
    room:()=>validSave()?{domain:supplyScope,world}:null,save:()=>validSave()?supplyScope:null,
    actorOf(s:S){const a=crew(s);return a?{actorId:a.actorId,
      canCutPine:(rt.inventoryOf(a.actorId)?.items[201]??0)>0||authority.hasActiveAxeLoan(a.actorId)}:null;},
  });
  if(workshop.status!=='workshop-bound')throw Error('Cannot bind the placed Creek workshop');
  const waterAuthority={
    openedSave:()=>validSave()?{connection:db,scope}:null,room:()=>validSave()?live:null,
    seatOf(s:S){const a=crew(s);return a?{actorId:a.actorId,scope,region:creek as typeof creek}:null;},
    mayOperatePublicWater:(a:string)=>authority.mayOperatePublicWater(a),
  };
  const shore=bindCreekBeaverShore(db,scope,{...waterAuthority,ownEcologyAccepted:a=>ownsRoute(a,'ecology'),
    ownsActiveCarry(a,inside){
      const s=authority.currentSessionOf(a);
      if(!bound||s===null||crew(s)?.actorId!==a)return false;
      const chapter=bound.bridge.creek;
      const valid=inside?chapter.ecologyTransferStillOwned(s):chapter.currentRoute(s)==='ecology';
      return valid&&authority.currentSessionOf(a)===s;
    },
    latestMinimumCommission:()=>publicWater()});
  const repair=bindFormalCreekRepairRoom(db,scope,{
    ...waterAuthority,ownRepairAccepted:a=>ownsRoute(a,'repair'),
    ownEcologyWindow:shore.ownSafeWindow,registeredPostFixtures:()=>post?.active()===true,
    ownCourierValveReceipt:(s:S)=>post?.ownValveProof(s)??null,
    mayOperateCourierSluice:(a:string)=>{
      try { return (authority.mayOperateCourierSluice?.(a)??authority.mayOperatePublicWater(a))===true; }
      catch {return false;}
    },
  });
  publicWater=repair.latestMinimumCommission;
  canBeginCourierCommission=repair.canBeginCourierCommission;
  const filterWork=bindCreekFilterMaintenance(db,scope,{...waterAuthority,
    ownRepairAccepted:a=>ownsRoute(a,'repair'),latestMinimumCommission:repair.latestMinimumCommission});
  function admit(j:J){
    const a=validSave()?authority.admissionOf(j):null;
    return a&&same(a,domain)&&key(a.actorId)&&authority.hasOwnCharacter(a.actorId)?a:null;
  }
  function placeOwn(j:J) {
    if(arrivalUnconfirmed)return deny('arrival-unconfirmed');
    if(bridge.unconfirmedCrossing()!==null)return deny('crossing-commit-unconfirmed');
    if(dawnCreekTransactionState(db)!=='idle')return deny('arrival-needs-own-transaction');
    const actor=admit(j)?.actorId;
    if(!actor)return deny('no-verified-join');
    const r=bridge.provisionOrRestoreOwn(j,actor);if(r.status==='denied')return r;
    const {region,visit,returnPosition:f,mapVersion}=r.active;
    const w=sim(region),room=runtime(region),other=region===dawn?creek:dawn;
    const linked=bodies.get(actor);
    if(linked) {
      // A repeated request for the same visit must not respawn or move a live player.
      if(linked.region!==region||linked.visit!==visit||!room.members.get(actor)?.connected||
          !writers.current(actor,region,visit)||
          !room.playerState(actor)||w.physics.bodies.get(actor)!==linked.body||!w.vitalsOf(actor)||
          !absent(other,actor)||!bridge.matchesArrival(j,actor,region,visit))return deny('previous-body-not-retired');
      return Object.freeze({status:'live-member' as const,region,visit});
    }
    const foot=[Math.floor(f.x),Math.floor(f.y)] as const;
    if(!absent(other,actor)||!arrivalClear(region,foot,actor))return deny('arrival-occupied');
    let profileRoom:string|null;
    try {profileRoom=writers.mount(actor,region,visit);}
    catch {return deny('character-writer-unavailable');}
    let placed:object|undefined;
    let written=false,confirmed=false;
    const landing:TrustedVisitLanding={
      actorId:actor,x:f.x,y:f.y,profileRoom,
      holdUncertainGrant(){retired=arrivalUnconfirmed=true;},
      check(phase){
        const expected=phase==='saving'||phase==='written'?'active':'idle';
        if(dawnCreekTransactionState(db)!==expected||!writers.current(actor,region,visit)||
            !bridge.matchesArrival(j,actor,region,visit)||
            !stand(region,mapVersion,foot,actor)||bodies.has(actor)||!absent(other,actor)||
            dawnCreekTransactionState(db)!==expected)return false;
        if(phase==='saving'&&profileRoom===null&&!writers.pristine(actor))return false;
        if(phase==='empty')return arrivalClear(region,foot,actor);
        const own=w.physics.bodies.get(actor);
        if(!own||own.id!==actor||own.radius!==RADIUS_PLAYER||own.x!==f.x||own.y!==f.y||own.z!==0||
            !w.vitalsOf(actor)||(placed&&own!==placed)||!padFree(region,foot,own))return false;
        placed=own;
        if(phase==='written')written=true;
        return true;
      },
    };
    try {
      const joined=region===dawn?opening.admit(j,landing).status==='dawn-member':rt.join({userId:actor},landing).ok;
      if(!joined&&!written)return deny(region===dawn?'dawn-not-ready':'creek-not-ready');
      if(!joined||!written||!placed||!landing.check('placed')||w.physics.bodies.get(actor)!==placed||
          !room.members.get(actor)?.connected)return deny('arrival-unconfirmed');
      bodies.set(actor,{visit,region,body:placed});
      confirmed=true;
      return Object.freeze({status:'live-member' as const,region,visit});
    } finally {
      if(!confirmed&&!written)writers.unmount(actor);
      // The engine may have committed before the caller saw an error. Do not
      // advance either room, resave or issue a replacement admission on a guess.
      if(written&&!confirmed){
        arrivalUnconfirmed=true;
        // Invalidate local read-only consumers as well as the SQL-backed gates.
        // Keep the visit and native state intact for reconciliation.
        retired=true;
      }
    }
  }
  function transfer(actor:string,region:Area,visit:number,to:Area) {
    const live=bodies.get(actor),vitals=sim(region).vitalsOf(actor);
    if(!transferring||transferring.actor!==actor||transferring.region!==region||
        transferring.visit!==visit||transferring.to!==to||releaseSource||!live||live.visit!==visit||live.region!==region||
        sim(region).physics.bodies.get(actor)!==live.body||!vitals||vitals.downed||
        !Number.isFinite(vitals.hp)||vitals.hp<=0||
        !writers.current(actor,region,visit)||dawnCreekTransactionState(db)!=='active')
      throw Error('Missing character at handoff');
    releaseSource=runtime(region).checkpointVisit(writers.adapters[region],actor);
    writers.move(actor,region,visit,to);
  }
  function release(actor:string,region:Area) {
    try {
      if(!releaseSource?.()||!absent(region,actor))throw Error('Source was not removed');
      writers.unmount(actor);
      bodies.delete(actor);
      return true;
    } catch {
      retired=arrivalUnconfirmed=true;
      return false;
    }
  }
  bound=assembleFormalDawnAndCreekOpening(options,{
    opened:()=>validSave()?{db,scope:domain,roomId}:null,
    bench:{
      approved:(s,actor,visit,product)=>!benchPaused&&authority.mayCraftDawn?.(s,actor,visit,product)===true,
      pause:value=>{benchPaused=value;},
      current(s,actor,visit){
        if(placing||transferring||!openedSave()||!authority.hasOwnCharacter(actor))return false;
        const a=authority.seatOf(s),b=bodies.get(actor);
        return !!a&&same(a,domain)&&a.actorId===actor&&a.visit===visit&&a.region===dawn&&
          b?.region===dawn&&b.visit===visit&&sim(dawn).physics.bodies.get(actor)===b.body&&
          runtime(dawn).members.get(actor)?.connected===true&&authority.currentSessionOf(actor)===s&&
          writers.current(actor,dawn,visit);
      },
    },
    admissionOf(j:J){const a=admit(j);return a?{...a,region:dawn,mapVersion:version[dawn]}:null;},
    seatOf:(s:S)=>authority.seatOf(s),
  },{
    openedSave:()=>validSave()?{connection:db,domain}:null,
    actionPaused:()=>benchPaused,
    characterWrites:{begin:writers.begin,transfer,verify:writers.verify},
    roomContent(r){
      if(!validSave())return null;
      const read=()=>validSave()?{...domain,regionKey:r,mapVersion:version[r]}:null;
      return {readRoomDomain:read,readOpenedSaveDomain:read};
    },
    admissionOf:admit,seatOf:(s:S)=>authority.seatOf(s),hasOwnCharacter:a=>authority.hasOwnCharacter(a),
    authoritativeBody(a){
      const b=bodies.get(a);if(!validSave()||!b||!runtime(b.region).members.get(a)?.connected)return null;
      if(sim(b.region).physics.bodies.get(a)!==b.body||!writers.current(a,b.region,b.visit))return null;
      const p=sim(b.region).playerPosition(a);
      return p?{position:p,mapVersion:version[b.region],region:b.region,visit:b.visit}:null;
    },
    canStand:stand,
    creek:{
      routeIndex:options.recoverCreekRouteIndex===true?'recover':'fresh',
      safeCellAt:(x,y)=>inside(x,y)?{elev:world.grid.fieldsAt(x,y).elev,walkable:!world.grid.isSolidAt(x,y)}:null,
      fluid:()=>validSave()?world.fluid:null,
      ownCommittedWork:(a,r,k)=>r==='courier'?repair.ownCommittedWork(a,r,k)??post?.ownCommittedWork(a,k)??null:
        repair.ownCommittedWork(a,r,k)??(r==='ecology'?(k==='prepare'?shore.ownPreparation(a):shore.ownMaintenance(a)):filterWork.ownEvidence(a,k)),
      latestMinimumCommission:repair.latestMinimumCommission,
      routeChangeIsClear:(a,_from,to)=>
        (to!=='courier'||post?.allowsWork()===true)&&(!post||!post.blocksRouteChange(a))&&
        !workshop.authority.hasHeldHandoff(a),
      reclaimReceivedMail(s:S,a,seq){
        const current=crew(s);
        if(!post||current?.actorId!==a||authority.currentSessionOf(a)!==s||
           authority.courierRecoveryStatus?.(s,Object.freeze({...current}),seq)!=='revoked-no-pending-work')return false;
        // Do not reuse the ordinary fail-closed permission wrapper: an error
        // reading permission must never authorize the reverse operation.
        const allowed=authority.mayOperateCourierSluice
          ?authority.mayOperateCourierSluice(a):authority.mayOperatePublicWater(a);
        if(allowed!==false||workshop.authority.hasHeldHandoff(a)||!repair.canReclaimBeforeFirstWater()||
           authority.currentSessionOf(a)!==s||crew(s)?.visit!==current.visit)return false;
        return post.reclaimAtSluice(s,a,seq);
      },
      partyFor:a=>authority.partyFor(a),partyCompletion:e=>authority.partyCompletion(e),
    },
  },writers.adapters[dawn]);
  const bridge=bound.bridge, opening=bound.opening;
  /** Only a trusted host may bind this synchronous read port. Capture the
   * materialization as well as the visit: rejoining the same saved visit
   * must not resurrect a card from the departed body. Only explicit reads
   * consult authority and durable water data. */
  function waterworks(session:S) {
    try {
      if(db.isTransactionActive?.()!==false)return null;
      const seat=crew(session);
      if(!seat)return null;
      const {actorId,visit}=seat,body=bodies.get(actorId);
      const nativeBody=world.physics.bodies.get(actorId);
      if(!body||!nativeBody||body.region!==creek||body.visit!==visit||authority.currentSessionOf(actorId)!==session)return null;
      let closed=false;
      // Rendering can only retire a snapshot. This local guard cannot authorize
      // a new one. In particular it must not replay the visit journal per frame.
      function present(){
        try{
          if(!closed&&!retired&&bridge.unconfirmedCrossing()===null&&bodies.get(actorId)===body&&
            world.physics.bodies.get(actorId)===nativeBody&&rt.members.get(actorId)?.connected===true&&
            repair.atWaterworks(actorId))return true;
        }catch{/* Never keep the last picture on an unreadable body. */}
        closed=true;
        return false;
      }
      function current(){
        if(!present()||db.isTransactionActive?.()!==false)return false;
        const now=crew(session);
        return now?.actorId===actorId&&now.visit===visit&&authority.currentSessionOf(actorId)===session&&
          validSave()&&present();
      }
      return Object.freeze({
        present,
        read(){
          try{
            if(current()){
              const sample=repair.readWaterworks(session,actorId);
              if(sample&&current())return Object.freeze({profile:'r2-creek-waterworks@1' as const,visit,...sample});
            }
          }catch{/* A failed seat check must also revoke this reader. */}
          closed=true;
          return null;
        },
        close(){closed=true;},
      });
    }catch{return null;}
  }
  return Object.freeze({
    normalEntry:false as const,
    /** Trusted server scheduler owns both initial join and destination materialization. */
    materializeOwn(j:J){
      if(placing||transferring)return deny('arrival-in-progress');
      placing=true;
      try{return placeOwn(j);}
      catch{return deny(arrivalUnconfirmed?'arrival-unconfirmed':'arrival-unavailable');}
      finally{placing=false;}
    },
    crossOwn(s:S,request:unknown){
      if(placing||transferring)return deny('transfer-in-progress');
      const hold=bridge.unconfirmedCrossing();
      if(hold!==null)return hold;
      if(dawnCreekTransactionState(db)!=='idle')return deny('crossing-needs-own-transaction');
      const a=seat(s);
      if(!a||!key(request))return deny('no-current-crossing-request');
      const source=a.region===dawn?pads.town:pads.creek,target=a.region===dawn?pads.creek:pads.town;
      const p=sim(a.region).playerPosition(a.actorId);
      if(!p||p.z!==0||Math.floor(p.x)!==source.crossing[0]||Math.floor(p.y)!==source.crossing[1]||
         !stand(source.area,source.version,source.crossing,a.actorId)||!stand(target.area,target.version,target.crossing,a.actorId))
        return deny('need-actual-threshold');
      if(a.region===creek&&post?.holdsMail(a.actorId))return deny('return-or-receive-your-sealed-mail');
      // Both Room instances use the bridge's actual SQL connection. Do not run
      // the source save inside an unrelated transaction and treat its return as a commit.
      if(dawnCreekTransactionState(db)!=='idle')return deny('crossing-needs-own-transaction');
      transferring={actor:a.actorId,region:a.region,visit:a.visit,to:target.area};
      try {
        if(!runtime(a.region).saveWorldNow('manual'))return deny('save-before-crossing-required');
        if(!arrivalClear(target.area,target.crossing,a.actorId))return deny('arrival-occupied');
        const current=seat(s);
        if(!current||current.actorId!==a.actorId||current.region!==a.region||current.visit!==a.visit)
          return deny('changed-crossing-seat');
        const result=bridge.crossOwn(s,request);
        // Never call ordinary leave after the commit. If cleanup fails the
        // crossing is still durable, so keep its receipt and freeze the host.
        if(result.status==='crossed')release(a.actorId,a.region);
        return result;
      } finally {
        releaseSource=undefined;
        transferring=null;
      }
    },
    leaveOwn(s:S){
      if(placing||transferring||dawnCreekTransactionState(db)!=='idle')return false;
      const a=seat(s);if(!a)return false;
      transferring={actor:a.actorId,region:a.region,visit:a.visit,to:a.region};
      let ready=false;
      try {
        if(!runtime(a.region).saveWorldNow('leave')||dawnCreekTransactionState(db)!=='idle')return false;
        db.transaction(()=>{
          const current=seat(s);
          if(!current||current.actorId!==a.actorId||current.region!==a.region||current.visit!==a.visit)
            throw Error('Changed departure seat');
          transfer(a.actorId,a.region,a.visit,a.region);
          writers.verify(a.actorId,a.region,a.visit);
          ready=true;
        });
        if(!ready||dawnCreekTransactionState(db)!=='idle')throw Error('Unknown departure commit');
        return release(a.actorId,a.region);
      } catch {
        if(ready||dawnCreekTransactionState(db)!=='idle')retired=arrivalUnconfirmed=true;
        return false;
      } finally {
        releaseSource=undefined;
        transferring=null;
      }
    },
    moveOwn(s:S,move:Parameters<RoomRuntime['applyMove']>[1]){
      const a=seat(s);return a?runtime(a.region).applyMove(a.actorId,move):null;
    },
    /** No authority/preview tool, unrestricted legacy RoomRuntime action or identity is projected. */
    dawn:Object.freeze({read:opening.readOwn,inspect:opening.inspectFountain,confirm:opening.confirmFountain,
      choose:opening.chooseShift,take:opening.takePost,return:opening.returnPost,deliver:opening.deliverPost,
      lamp:opening.readReturnLamp,bookmark:opening.keepBookmark,craft:opening.craftOnBench,
      craftAxe:opening.craftAxe,readBench:opening.readBench,reconcileBench:opening.reconcileBench}),
    creek:Object.freeze({
      read:bridge.creek.readOwn,observe:bridge.creek.observe,waterworks,
      accept(s:S,r:'repair'|'courier'|'ecology'){
        return r==='repair'||r==='ecology'||(r==='courier'&&post?.allowsWork())?
          bridge.creek.accept(s,r):deny('route-not-installed');
      },
      switchUnstartedRoute:bridge.creek.switchUnstartedRoute,
      gather:workshop.actions.gather,craft:workshop.actions.craft,
      fit(...args:Parameters<typeof repair.actions.fit>){
        const work=repair.actions.fit(...args);
        if(work.status!=='guide-board-held')return work;
        try {return Object.freeze({...work,journal:bridge.creek.workFromRoom(args[0],'prepare')});}
        catch {return Object.freeze({...work,journalStatus:'read-owned-preparation-again' as const});}
      },
      install(...args:Parameters<typeof repair.actions.install>){
        const work=repair.actions.install(...args);
        if(work.status!=='installed-and-flowing')return work;
        // The real commit is already durable. If C1 bookkeeping fails, expose
        // the committed water and explicit retry of the journal only (no re-spend).
        try {return Object.freeze({...work,journal:bridge.creek.workFromRoom(args[0],'work'),
          commission:bridge.creek.syncMinimumFromRoom()});}
        catch {return Object.freeze({...work,journalStatus:'read-committed-water-again' as const});}
      },
      refund:repair.actions.refundUnused,
      filter:Object.freeze({
        sample:filterWork.sample,fit:filterWork.fit,return:filterWork.return,read:filterWork.read,
        install(s:S){
          const work=filterWork.install(s);
          if(work.status!=='own-filter-fitted')return work;
          try{
            const p=bridge.creek.workFromRoom(s,'prepare');
            if(p.status!=='own-creek-journal')return Object.freeze({...work,journal:p});
            return Object.freeze({...work,journal:bridge.creek.workFromRoom(s,'work')});
          }catch{return Object.freeze({...work,journalStatus:'read-own-fitted-filter-again' as const});}
        },
      }),
      post:Object.freeze({
        read:(s:S)=>post?.actions.read(s)??deny('formal-post-not-installed'),
        reclaim:bridge.creek.reclaimCourier,
        pickup:(s:S)=>post?.actions.pickup(s)??deny('formal-post-not-installed'),
        stamp:(s:S)=>post?.actions.stamp(s)??deny('formal-post-not-installed'),
        return:(s:S)=>post?.actions.return(s)??deny('formal-post-not-installed'),
        receive(s:S){
          const received=post?.actions.receive(s)??deny('formal-post-not-installed');
          if(received.status!=='own-registered-post')return received;
          // Both facts derive from one already received batch. Durable mail is
          // never reissued or re-signed to retry a C1 write.
          try {
            const prep=bridge.creek.workFromRoom(s,'prepare');
            if(prep.status!=='own-creek-journal')return Object.freeze({...received,journal:prep});
            // A delivered packet without live water cannot sign work. The
            // same physical batch remains available to the qualified courier.
            if(!repair.latestMinimumCommission())return Object.freeze({...received,journal:prep});
            return Object.freeze({...received,journal:bridge.creek.workFromRoom(s,'work')});
          } catch {return Object.freeze({...received,journalStatus:'read-committed-mail-again' as const});}
        },
        openSluice(s:S,raw:Parameters<typeof repair.actions.openCourierSluice>[1]){
          const request=repair.readCourierSluiceRequest(raw);
          if(!request)return deny('invalid-d2-water-request');
          if(request.expectedPublicRevision!==live.publicRevision||live.minimumSupply||
             !repair.canOperateReceivedCourierSluice(s))
            return deny('need-own-signed-spare-and-active-worker-at-actual-sluice');
          if(!repair.readCourierSluiceRequest(request))return deny('invalid-d2-water-request');
          // On restart/after an ambiguous receive-journal response, re-read
          // the single durably received packet; no additional pickup/debit.
          try {
            const prep=bridge.creek.workFromRoom(s,'prepare');
            if(prep.status!=='own-creek-journal'||prep.route!=='courier'||!prep.conditions.prepared)return prep;
          }catch{return deny('read-committed-mail-again');}
          const work=repair.actions.openCourierSluice(s,request);
          if(work.status!=='courier-sluice-installed-and-flowing')return work;
          try{return Object.freeze({...work,journal:bridge.creek.workFromRoom(s,'work'),
            commission:bridge.creek.syncMinimumFromRoom()});}
          catch{return Object.freeze({...work,journalStatus:'read-committed-d2-water-again' as const});}
        },
      }),
      ecology:Object.freeze({
        observe(s:S,request:string){
          const work=shore.observe(s,request);
          if(work.status!=='own-bank-survey')return work;
          try{return Object.freeze({...work,journal:bridge.creek.workFromRoom(s,'prepare')});}
          catch{return Object.freeze({...work,journalStatus:'read-committed-survey-again' as const});}
        },
        offer:shore.offerRack,refund:shore.releaseUnused,
        maintain(s:S){
          const work=shore.signMaintenance(s);
          if(work.status!=='own-shore-maintenance-signed')return work;
          try {return Object.freeze({...work,journal:bridge.creek.workFromRoom(s,'work')});}
          catch {return Object.freeze({...work,journalStatus:'read-own-maintenance-again' as const});}
        },
        spill(...args:Parameters<typeof repair.actions.openEcologySpillway>){
          const work=repair.actions.openEcologySpillway(...args);
          if(work.status!=='ecology-spillway-installed-and-flowing')return work;
          try {return Object.freeze({...work,journal:bridge.creek.workFromRoom(args[0],'work'),
            commission:bridge.creek.syncMinimumFromRoom()});}
          catch {return Object.freeze({...work,journalStatus:'read-committed-water-again' as const});}
        },
      }),
      record(s:S,k:'prepare'|'work'){return bridge.creek.workFromRoom(s,k);},
      witness:bridge.creek.witness,
      /** Authoritative inventory and station data only; no visual bundle is approved here. */
      workshopState(s:S){return workshop.actions.read(s);},
    }),
    advance() {
      // Room steps also save current bodies and bags in the background.
      if(placing||transferring||bridge.unconfirmedCrossing()!==null||!validSave())return false;
      for(const [actor,b] of bodies)if(!writers.current(actor,b.region,b.visit))return false;
      opening.runtime.step(null);rt.step(null);shore.afterMobTick();return true;
    },
    // Actual stage hosts stay server-only. The room owner uses them for private render/input and shutdown.
    internal:Object.freeze({dawn:opening.world,creek:world}),
    retire(){retired=true;bound!.close();bodies.clear();},
  });
}
