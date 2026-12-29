/** Trusted boot of a fresh, exclusive Lowlands installation. A roster may
 * explicitly contain no residents. Never fill an empty seal from defaults. */
import { isSolidObj } from '../../../shared/world/passable.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import type { SqliteDb } from '../db/driver.sqlite.ts';
import { migrateLivingWorld } from '../db/livingworld_schema.ts';
import { createSqliteLivingWorldStore,openExistingOwnOrchardLivingWorldStore,
  encodeOriginalLivingWorldNpcState } from '../db/livingworld_sqlite_store.ts';
import { RoomRole,RoomStatus } from '../db/repo.ts';
import type { NpcRow } from '../npc/livingworld_types.ts';
import type { NpcDef } from '../npc/defs.ts';
import { LIVING_NPC_MAX_ACTIVE } from '../npc/livingworld_limits.ts';
import { createNpcLive, bindNativeNpcPresence } from '../npc/npc_live.ts';
import { seedNpcsFromDefs, readBrain } from '../npc/npc_sim.ts';
import { matchesR2NativeResidentDefs, matchesR2NativeResidentRoom,
  pinR2NativeResidentRoom, type R2NativeResidentRoomScope } from '../npc/r2_native_resident_room_scope.ts';
import { mulberry32 } from '../sim/world_sim.ts';
import { ORCHARD_CHAPTER, ORCHARD_MAP, ORCHARD_NODES } from '../world/chapters/orchard_valley_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { orchardShiftRoutes } from './r2_orchard_shifts.ts';
import { originalOrchardResidentRosterSeal,originalOrchardResidentSelectedPhase,pinOriginalOrchardColdResidents,pinOriginalOrchardTerminalResidents,
  type OriginalOrchardColdResidents,type OriginalOrchardResidentTerminal } from './r2_orchard_cold_resident_scope.ts';
import { ownsOriginalOrchardPrivateWorldRoot } from '../db/r2_original_orchard_private_file.ts';
import { readOriginalOrchardAppointmentRows } from './r2_orchard_shifts.ts';
export type { OriginalOrchardColdResidents,OriginalOrchardResidentTerminal } from './r2_orchard_cold_resident_scope.ts';
import type { OrchardObservationHost } from './r2_orchard_terraces.ts';

type Adult = Readonly<Pick<NpcDef,'id'|'name'|'home'|'lines'> & {origin:'new-adult'}>;
export type OrchardRoster = Readonly<{revision:string; adults:readonly Adult[]}>;
const issued=new WeakSet<OrchardRoster>();
const text=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=256&&
  v.trim()===v&&!/[\u0000-\u001f\uD800-\uDFFF]/u.test(v);

/** Content and current-save approval remain with the server. No browser,
 * pre-existing person, child, role appointment or legacy alias is accepted. */
export function defineOrchardRoster(revision:string,adults:readonly Adult[]):OrchardRoster {
  if(typeof revision!=='string'||!/^orchard-roster@[1-9][0-9]{0,7}$/.test(revision)||
     !Array.isArray(adults)||adults.length>LIVING_NPC_MAX_ACTIVE)throw Error('Invalid Orchard roster');
  const ids=new Set<string>(),homes=new Set<string>();
  const defs=Array.from(adults,(a:Adult)=>{
    const {id,name,origin,home:{x,y}}=a;
    const lines=Object.freeze(Array.from(a.lines));
    const key=x+','+y;
    if(origin!=='new-adult'||typeof id!=='string'||!/^r2-orchard-[a-z0-9-]{1,64}$/.test(id)||ids.has(id)||
       !text(name)||!Array.isArray(a.lines)||lines.length<3||lines.length>32||!lines.every(text)||
       lines.length!==new Set(lines).size||!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||homes.has(key))
      throw Error('Invalid Orchard adult');
    ids.add(id); homes.add(key);
    return Object.freeze({id,name,origin,home:Object.freeze({x,y}),lines});
  });
  const roster=Object.freeze({revision,adults:Object.freeze(defs)});
  issued.add(roster);
  return roster;
}
export const isOrchardRoster=(v:OrchardRoster)=>issued.has(v);
const table='r2_orchard_native_roster_v1';
const deny=()=>Object.freeze({status:'residents-unavailable' as const});

export function mountOrchardResidents<S>(host:OrchardObservationHost<S>,adapter:SqliteDb,
    scope:R2NativeResidentRoomScope,roster:OrchardRoster,nowMs:number,
    owns:(phase:'installing'|'ready')=>boolean,dayShifts=false,cold?:OriginalOrchardColdResidents,
    privateTerminal?:OriginalOrchardResidentTerminal){
  const {db,world,installation,room}=host;
  const {grid,fluid}=world;
  const idle=()=>db.isTransactionActive?.()===false;
  const active=()=>db.isTransactionActive?.()===true;
  let stopped=false;
  const here=()=>!stopped&&grid===world.grid&&fluid===world.fluid&&room===world.roomId;
  if(!issued.has(roster)||scope.regionKey!==ORCHARD_CHAPTER||scope.mapVersion!==ORCHARD_MAP||
     scope.roomId!==room||adapter.connection()!==db||!idle()||!here()||
     (cold===undefined&&!owns('installing')))
    throw Error('Missing Orchard resident authority');
  const defs=roster.adults,seal=JSON.stringify(roster);
  const selectedFile=privateTerminal===undefined?null:Object.freeze({
    file:privateTerminal.file,ownerId:privateTerminal.ownerId,nativeRoom:privateTerminal.room,
  });
  const selectedPhase=(kind:'installing'|'live'|'live-or-installing'='live')=>selectedFile!==null&&
    originalOrchardResidentSelectedPhase(host,adapter,scope,selectedFile,active()?'active':'idle',kind);
  const installing=()=>owns('installing')&&(privateTerminal===undefined||selectedPhase('installing'));
  if(privateTerminal!==undefined&&(!Object.isFrozen(privateTerminal)||!dayShifts||roster.revision!=='orchard-roster@1'||
     !originalOrchardResidentRosterSeal(seal)||
     privateTerminal.room.id!==room||privateTerminal.room.ownerId!==privateTerminal.ownerId||
     privateTerminal.room.worldSaveHost!==world||privateTerminal.room.db!==adapter||
     (cold===undefined&&!installing())))
    throw Error('Wrong Orchard resident terminal selection');
  if(cold!==undefined&&(!Object.isFrozen(cold)||!privateTerminal||privateTerminal.file!==cold.file||privateTerminal.room!==cold.nativeRoom||
     privateTerminal.ownerId!==cold.ownerId||typeof cold.image!=='string'||
     world.npcWirePositions()!==null))
    throw Error('Missing original independent Orchard cold roster authority');
  const resume=cold===undefined?null:pinOriginalOrchardColdResidents(host,adapter,scope,defs,seal,cold);
  if(cold!==undefined&&(!dayShifts||roster.revision!=='orchard-roster@1'||!resume))
    throw Error('Unconfirmed actual original independent Orchard closed roster');
  const observed=resume?.total();
  function dry(x:number,y:number){
    if(!fluid.inBounds(x,y))return false;
    const t=grid.fieldsAt(x,y);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===0&&
      !grid.isSolidAt(x,y)&&fluid.amountAt(x,y)===0&&(!resume||resume.originalPacked(x,y));
  }
  // The cold route map is the authored graph, not whatever transient wet
  // paths happen to be visible at this exact saved frame.
  const mapDry=resume?.originalDry??dry;
  // Reject isolated ground even if the player's gate itself is walkable.
  const reachable=new Set<number>();
  const queue=[ORCHARD_NODES.gate];
  for(let i=0;i<queue.length;i++){
    const [x,y]=queue[i]!;
    if(!mapDry(x,y)||reachable.has(fluid.index(x,y)))continue;
    reachable.add(fluid.index(x,y));
    queue.push([x-1,y],[x+1,y],[x,y-1],[x,y+1]);
  }
  for(const {home:{x,y}} of defs){
    if(!mapDry(x,y)||!reachable.has(fluid.index(x,y))||
       Object.values(ORCHARD_NODES).some(([nx,ny])=>nx===x&&ny===y))
      throw Error('Orchard home must be reachable and distinct from service feet');
  }
  if(!resume&&(migrateLivingWorld(adapter,nowMs).drift||!idle()))throw Error('Unverified native resident schema');
  const store=resume?openExistingOwnOrchardLivingWorldStore(db,resume.boot):createSqliteLivingWorldStore(db);
  if(!resume)pinR2NativeResidentRoom(db,scope,defs);
  function pinned(){
    if(!matchesR2NativeResidentRoom(db,scope))return false;
    const rows=db.all('SELECT npc_id FROM r2_native_resident_id_reservation_v1 WHERE room_id=?',[room]);
    const ids=new Set(rows.map(r=>r.npc_id));
    return ids.size===defs.length&&defs.every(d=>ids.has(d.id));
  }
  function sealed(){
    const row=db.get(`SELECT * FROM ${table} WHERE slot=1`,[]);
    return row?.installation===installation&&row.room===room&&row.defs===seal&&pinned();
  }
  function backed(){
    if(resume)return resume.readPeople(store)!==null;
    return store.listNpcs(room).length===defs.length&&defs.every(d=>{
      const row=store.getNpc(d.id),b=row&&readBrain(row.state);
      return row?.roomId===room&&row.name===d.name&&row.stage==='ADULT'&&!store.getGenealogy(d.id)&&
        b?.homeX===d.home.x+.5&&b.homeY===d.home.y+.5;
    });
  }
  if(!resume){
    if(!matchesR2NativeResidentDefs(db,scope,defs))throw Error('Unconfirmed Orchard ID reservation');
    db.transaction(()=>{
      // Acquire the SQLite writer before rechecking reservations and both
      // native tables. A previous install, including an empty one, is terminal.
      db.exec(`CREATE TABLE ${table}(slot INTEGER PRIMARY KEY CHECK(slot=1),
      installation TEXT NOT NULL,room TEXT NOT NULL,defs TEXT NOT NULL) STRICT`);
      if(!active()||!installing()||!here()||!pinned()||store.listNpcs(room).length||
         store.listGenealogy(room,1).length||defs.some(d=>store.getNpc(d.id)||store.getGenealogy(d.id)||
           store.npcItems(d.id).length||db.get('SELECT 1 FROM npc_relations WHERE npc_id=? OR target_id=? LIMIT 1',[d.id,d.id])))
        throw Error('Orchard native identity already in use');
      if(db.run(`INSERT INTO ${table} VALUES(1,?,?,?)`,[installation,room,seal]).changes!==1||!sealed())
        throw Error('Unconfirmed Orchard roster seal');
      const seeded=seedNpcsFromDefs(store,defs,room,mulberry32(743),()=>[]);
      if(seeded.skipped.length||seeded.created.length!==defs.length||!backed()||!sealed()||
         !active()||!installing())throw Error('Unconfirmed Orchard residents');
    });
    if(!idle()||!matchesR2NativeResidentDefs(db,scope,defs)||!sealed()||!backed()||!installing())
      throw Error('Unconfirmed native resident commit');
  }else if(typeof observed!=='number'||!Number.isSafeInteger(observed)||observed<0||
           !resume.boot()||!matchesR2NativeResidentDefs(db,scope,defs)||!sealed()||!backed()||
           resume.image(store)!==cold?.image||resume.total()!==observed)
    throw Error('Unknown committed original Orchard roster, no re-seed');

  // createNpcLive also calls the normal seeder. Disallow *all* inserts
  // during loading. Only this attached native hook may persist existing
  // bodies after the installation transitions to ready.
  const save=store.upsertNpc.bind(store);
  let attached:()=>boolean=()=>false, coldShiftsMounted=false, terminalHeld=false;
  const owner=()=>!terminalHeld&&owns('ready')&&here()&&attached()&&sealed()&&
    (privateTerminal===undefined||selectedPhase(resume===null?'live-or-installing':'live'))&&
    (!resume||(coldShiftsMounted&&resume.pinned(active())));
  const preparing=()=>!!resume&&!coldShiftsMounted&&resume.boot()&&here()&&attached()&&sealed();
  let flushing=false;
  // A separate verified Host cut owns its existing SQLite root. It can
  // write only the real native flush, never reopen normal resident actions.
  let recorder:Readonly<{current():boolean;record(row:NpcRow):boolean}>|undefined;
  const writer=()=>recorder===undefined?owner():recorder.current();
  store.upsertNpc=row=>{
    const write=()=>{
      if(!active()||!writer()||row.roomId!==room||row.stage!=='ADULT'||
         !defs.some(d=>d.id===row.npcId&&d.name===row.name)||!backed())
        throw Error('Stale Orchard resident writer');
      save(row);
      if(!active()||!writer()||!backed()||(recorder&&!recorder.record(row)))
        throw Error('Lost Orchard resident writer');
    };
    if(idle()){
      db.transaction(write);
      if(!idle()||!owner())throw Error('Unconfirmed Orchard resident save');
    }
    else if(flushing&&active())write();
    else throw Error('Unexpected native resident transaction');
  };
  store.adjustNpcItem=()=>{throw Error('Orchard NPC trade is not installed');};
  const port=world.npcLiveWorld('move-and-attend');
  const routes=dayShifts?orchardShiftRoutes(host,scope,dry,resume??undefined):null;
  const coldPeople=resume?.readPeople(store);
  if(resume&&(!coldPeople||routes?.committedColdShiftBoot()!==true||resume.total()!==observed||
       world.npcWirePositions()!==null))throw Error('Unconfirmed cold Orchard roster and appointments');
  const live=createNpcLive(port,defs,room,743,store,undefined,undefined,routes?.path);
  if(!idle()||!here()||!(resume?resume.boot():installing())||!sealed()||!backed())
    throw Error('Changed resident load');
  if(resume){
    const at=live.positions();
    if(!coldPeople||at.length!==coldPeople.length||live.stats().ticks!==0||
       !coldPeople.every(p=>at.filter(v=>v.id===p.id&&v.x===p.x&&v.y===p.y).length===1)||
       JSON.stringify(coldPeople)!==JSON.stringify(resume.readPeople(store))||
       resume.total()!==observed||world.npcWirePositions()!==null||!resume.boot()||
       resume.image(store)!==cold?.image)
      throw Error('Cold Orchard NPC did not load from its exact saved brain');
  }
  world.attachNpcLive(live);
  const binding=world.captureNpcLiveAttachment(live,port);
  const presence=bindNativeNpcPresence(live,world,store);
  if(!binding||!presence){
    if(resume&&binding?.current())world.attachNpcLive(null);
    throw Error('Missing native resident binding');
  }
  const {bodyOf,inFrame}=presence;
  attached=binding.current;
  function nearbyAt(s:S,permittedRead:()=>boolean){
    try{
      if(!permittedRead()||!owner()||live.storeHealth().failing||!backed())return deny();
      const a=host.current(s),frame=world.frame;
      // An empty roster still needs the current attachment's first native step.
      if(!a||(privateTerminal&&a.actorId!==privateTerminal.ownerId)||(resume&&a.actorId!==resume.ownerId)||!inFrame(frame))return deny();
      const p=world.physics.bodies.get(a.actorId),v=world.vitalsOf(a.actorId);
      if(!p||p.id!==a.actorId||p.z!==0||p.radius!==RADIUS_PLAYER||!v||v.downed||!Number.isFinite(v.hp)||
         v.hp<=0||!dry(Math.floor(p.x),Math.floor(p.y))||world.physics.isBlockedAt(p.x,p.y,p.radius))return deny();
      for(const other of world.physics.bodies.values()){
        if(p===other)continue;
        if(![other.x,other.y,other.z,other.radius].every(Number.isFinite)||other.radius<=0||
           (Math.abs(p.z-other.z)<=Math.max(p.radius,other.radius)&&
             Math.hypot(p.x-other.x,p.y-other.y)<p.radius+other.radius))return deny();
      }
      const people=[];
      for(const d of defs){
        const b=bodyOf(d.id,frame);
        if(!b||b.stage!=='ADULT')return deny();
        if(!dry(Math.floor(b.x),Math.floor(b.y))||Math.hypot(p.x-b.x,p.y-b.y)>2.35||
           losBlocked(p.x,p.y,b.x,b.y,(x,y)=>!fluid.inBounds(x,y)||isSolidObj(grid.objIdAt(x,y))))continue;
        people.push(Object.freeze({id:d.id,name:d.name,x:b.x,y:b.y}));
      }
      const last=host.current(s);
      if(last?.actorId!==a.actorId||last.visit!==a.visit||frame!==world.frame||!owner()||!permittedRead())return deny();
      return Object.freeze({status:'nearby-residents' as const,visit:a.visit,frame,people:Object.freeze(people)});
    }catch{return deny();}
  }
  const nearby=(s:S)=>nearbyAt(s,idle);
  let shifts:ReturnType<NonNullable<typeof routes>['mount']>|undefined;
  function startShifts(ownsJRoot?: (root:object)=>boolean,ownsMillRoot?: (root:object,side:'west'|'east')=>boolean,
      ownsKRoot?: (root:object)=>boolean){
    if(!routes||shifts||!(resume?preparing():owner())||!idle()||!backed())throw Error('No initial shift authority');
    try{
      shifts=routes.mount(store,live,resume?()=>preparing()||owner():owner,(s,id,x,y,root)=>{
        const seen=root===undefined?nearby(s):nearbyAt(s,()=>active()&&
          (ownsJRoot?.(root)===true||ownsMillRoot?.(root,'west')===true||ownsMillRoot?.(root,'east')===true||ownsKRoot?.(root)===true));
        return seen.status==='nearby-residents'&&seen.people.some(p=>p.id===id&&p.x===x&&p.y===y);
      },ownsJRoot,ownsMillRoot,ownsKRoot);
      if(resume){
        if(!preparing()||!routes.committedColdShiftBoot()||resume.image(store)!==cold?.image)
          throw Error('Unconfirmed committed Orchard shift attachment');
        coldShiftsMounted=true;
      }
      return shifts.actions;
    }catch(e){
      if(resume)stop();
      throw e;
    }
  }
  function readOwnedShiftConversation(s:S,desk:'farm'|'west'|'east'|'ferry',actorId:string,visit:number){
    return shifts?.ownedShiftForConversation(s,desk,actorId,visit)??null;
  }
  /** Pure final geometry after the original player/appointment/read authority
   * has been resolved. Never use a cached wire/body, install or open a role. */
  function finalShiftConversation(expected:Readonly<{personId:string;x:number;y:number;frame:number}>,
      player:Readonly<{x:number;y:number;z:number;radius:number}>){
    try{
      const {physics,vitals}=world;
      const id='id' in player&&typeof player.id==='string'?player.id:null;
      const actual=id===null?undefined:physics.bodies.get(id);
      if(id===null||(privateTerminal&&id!==privateTerminal.ownerId)||(resume&&id!==resume.ownerId)||!actual||actual!==player)return null;
      const {x,y,z,radius}=actual,hp=vitals.get(id);
      // The original receipt remains a receipt even when the current
      // reader has just jumped, been carried, or lost this actual body.
      // z=0 alone is not a settled native foot (jump first changes vz).
      const settled=()=>{
        const position=world.playerPosition(id);
        return world.physics===physics&&world.vitals===vitals&&physics.bodies.get(id)===actual&&
          vitals.get(id)===hp&&!!hp&&!hp.downed&&Number.isFinite(hp.hp)&&hp.hp>0&&
          actual.id===id&&actual.x===x&&actual.y===y&&actual.z===z&&actual.radius===radius&&
          z===0&&actual.vz===0&&radius===RADIUS_PLAYER&&actual.state===BodyState.NORMAL&&
          world.bodyStateOf(id)===BodyState.NORMAL&&actual.carriedBy===null&&actual.carrying===null&&
          Number.isFinite(x)&&Number.isFinite(y)&&!!position&&position.x===x&&position.y===y&&position.z===z&&
          physics.groundZAt(x,y)===0&&dry(Math.floor(x),Math.floor(y));
      };
      if(!idle()||!here()||!attached()||!sealed()||!backed()||live.storeHealth().failing||
          (privateTerminal!==undefined&&!owner())||expected.frame!==world.frame||!inFrame(expected.frame)||!settled())return null;
      const d=defs.find(p=>p.id===expected.personId);
      const body=d&&bodyOf(d.id,expected.frame);
      if(!d||!body||body.npcId!==d.id||body.stage!=='ADULT'||body.x!==expected.x||body.y!==expected.y||
          !dry(Math.floor(body.x),Math.floor(body.y))||Math.hypot(body.x-player.x,body.y-player.y)<=.5||
          Math.hypot(body.x-player.x,body.y-player.y)>2.35||world.physics.isBlockedAt(player.x,player.y,player.radius)||
          losBlocked(player.x,player.y,body.x,body.y,(x,y)=>!dry(x,y))||!settled()||
          expected.frame!==world.frame||!here()||!attached()||!idle()||(privateTerminal!==undefined&&!owner()))return null;
      return Object.freeze({id:d.id,name:d.name,frame:expected.frame});
    }catch{return null;}
  }
  function farmInOwnedRoot(s:S,root:object){return shifts?.farmInOwnedRoot(s,root)??null;}
  function millInOwnedRoot(s:S,side:'west'|'east',root:object){return shifts?.millInOwnedRoot(s,side,root)??null;}
  function ferryInOwnedRoot(s:S,root:object){return shifts?.ferryInOwnedRoot(s,root)??null;}
  /** Same original live native adults, flushed inside the selected owner's
   * terminal transaction before their attachment is torn down. No role grant. */
  function captureInOwnerRoot(root:object):string|null{
    const selected=privateTerminal, rr=selected?.room;
    if(!selected||!rr||terminalHeld||flushing||recorder||!active()||!shifts||
       !here()||!attached()||(resume&&!coldShiftsMounted))return null;
    try{
      const ownerId=selected.ownerId, frame=world.frame,tick=rr.state.meta.tick, member=rr.members.get(ownerId),
        native=rr.pinOriginalDetachedLowlandsActor(adapter,world,ownerId),body=world.physics.bodies.get(ownerId),
        originalPhysics=world.physics;
      if(!native||!member||!body||body.id!==ownerId||member.role!==RoomRole.OWNER||
         !Number.isSafeInteger(frame)||frame<0||!Number.isSafeInteger(tick)||tick<0)return null;
      const nativeCut=()=>selectedPhase()&&ownsOriginalOrchardPrivateWorldRoot(root,'capture',world,db);
      const cut=()=>active()&&nativeCut()&&selected.ownsCaptureRoot(root)===true&&here()&&attached()&&
        rr.worldSaveHost===world&&rr.db===adapter&&rr.ownerId===ownerId&&rr.id===room&&rr.status===RoomStatus.OPEN&&
        rr.members.size===1&&rr.members.get(ownerId)===member&&member.connected&&member.role===RoomRole.OWNER&&
        world.playerCount===1&&world.physics===originalPhysics&&originalPhysics.bodies.get(ownerId)===body&&
        world.frame===frame&&rr.state.meta.tick===tick&&native()&&selected.ownsCaptureRoot(root)===true&&nativeCut()&&active();
      if(!cut()||live.storeHealth().failing||!sealed()||!backed())return null;
      const pin=pinOriginalOrchardTerminalResidents(host,adapter,scope,defs,seal,Object.freeze({
        ownerId,installation,frame,file:selected.file,nativeRoom:rr,captureRoot:root,current:phase=>phase==='active'&&cut(),
      }));
      if(!pin?.captured()||!pin.image(store))return null;
      const roleRows=JSON.stringify(readOriginalOrchardAppointmentRows(db,scope,frame));
      const rawBefore=db.all('SELECT * FROM main.npcs ORDER BY npc_id LIMIT 4',[]),
        coldBodies=pin.readPeople(store),positions=live.positions(),ticks=live.stats().ticks;
      if(roleRows==='null'||rawBefore.length!==defs.length||!coldBodies||positions.length!==defs.length||
         !Number.isSafeInteger(ticks)||ticks<0)return null;
      const expected=new Map(positions.map(p=>[p.id,p]));
      if(expected.size!==defs.length||defs.some(d=>!expected.has(d.id)))return null;
      const bodiesCurrent=()=>{
        if(live.storeHealth().failing||live.stats().ticks!==ticks||!cut())return false;
        const shown=live.positions();
        if(shown.length!==defs.length)return false;
        if(ticks===0&&inFrame(frame))return false;
        return defs.every(d=>{
          const p=expected.get(d.id),b=ticks===0?coldBodies.find(c=>c.id===d.id):bodyOf(d.id,frame);
          return !!p&&!!b&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&
            (ticks===0||('stage' in b&&b.stage==='ADULT'))&&p.x===b.x&&p.y===b.y&&
            shown.filter(v=>v.id===d.id&&v.x===p.x&&v.y===p.y).length===1;
        });
      };
      const current=()=>cut()&&pin.captured()&&bodiesCurrent()&&
        JSON.stringify(readOriginalOrchardAppointmentRows(db,scope,frame))===roleRows;
      const changes=pin.total();
      if(!current()||typeof changes!=='number'||!Number.isSafeInteger(changes)||changes<0||
         changes+defs.length>Number.MAX_SAFE_INTEGER)return null;
      const written=new Set<string>(),round=(n:number)=>Math.round(n*100)/100;
      const record=(row:NpcRow)=>{
        const p=expected.get(row.npcId), b=readBrain(row.state),old=rawBefore.find(r=>r.npc_id===row.npcId),
          saved=db.get('SELECT * FROM main.npcs WHERE npc_id=?',[row.npcId]);
        // The old move-and-attend port has no level, economy or lineage
        // producer. Its final real flush can replace only this NPC's brain.
        if(!p||!b||!old||!saved||written.has(row.npcId)||b.x!==round(p.x)||b.y!==round(p.y)||
           saved.state_json!==encodeOriginalLivingWorldNpcState(row.state)||
           Object.keys(old).some(k=>k!=='state_json'&&old[k]!==saved[k])||!current())return false;
        written.add(row.npcId);
        return true;
      };
      // Once attempted, any unknown outer commit quarantines this selected
      // live hook. Host must not advance or retry after the captured boundary.
      terminalHeld=true;
      recorder={current,record};
      flushing=true;
      try{
        live.flush();
        if(written.size!==defs.length||pin.total()!==changes+defs.length||!current()||!pin.readPeople(store))return null;
        const image=pin.image(store);
        return image!==null&&current()&&pin.image(store)===image?image:null;
      }finally{flushing=false;recorder=undefined;}
    }catch{return null;}
  }
  function stop(){
    shifts?.retire();
    stopped=true;
    if(attached())world.attachNpcLive(null);
  }
  function finish(){
    // A selected private cold carrier can only flush in its verified
    // native terminal root. The old separately committing finish is not it.
    if(privateTerminal!==undefined)return false;
    if(!idle()||!owner()||(resume&&routes?.originalColdAppointments()!==true))return false;
    flushing=true;
    try{
      db.transaction(()=>{
        if(!active()||!owner()||!backed())throw Error('Lost Orchard roster');
        live.flush();
        if(!active()||!owner()||!backed())throw Error('Unverified resident flush');
      });
      if(!idle()||!owner()||!backed())return false;
      stop();
      return true;
    }finally{flushing=false;}
  }
  return {stop,finish,nearby,startShifts,readOwnedShiftConversation,finalShiftConversation,farmInOwnedRoot,millInOwnedRoot,ferryInOwnedRoot,
    ...(privateTerminal===undefined?{}:{captureInOwnerRoot})};
}
