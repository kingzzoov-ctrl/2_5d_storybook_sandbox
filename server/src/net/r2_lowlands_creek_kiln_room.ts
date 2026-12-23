/** Exact destination install for the separately selected Creek south / K0
 * round trip. This does not claim a file, open transport, place a character
 * or run a frame. The caller is its explicit new trusted Lowlands owner. */
import { R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,SqliteDb,type SqlConnection } from '../db/driver.sqlite.ts';
import { exactOriginalCreekWitnessTable,pinOriginalCreekWitnessFile } from '../db/r2_native_creek_witness_schema.ts';
import {
  createRoom, getRoom, listRoomChunkCoords, loadChunkCells, loadChunkRoofs, loadWorldState, RoomStatus, setRoomStatus,
} from '../db/repo.ts';
import { CHUNK_W,chunkKey,encodeRoofRle } from '../world/chunk.ts';
import { packFluidAmounts } from '../world/fluid.ts';
import type { DawnOpeningRoomOptions } from './r2_dawn_opening_room.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';
import {
  CREEK_KILN_SOUTH_FIRST_LOOP,KILN_SOUTH_LANDING_MAP,KILN_SOUTH_NATIVE_SEED,preparePrivateKilnSouthLanding,
} from './r2_lowlands_creek_kiln_terrain.ts';
import { RoomRuntime } from './room.ts';

type Phase='installing'|'ready';
type Install=Readonly<{
  db:SqlConnection;store:SqliteDb;domain:FormalDawnCreekDomain;installation:string;ownerId:string;
  dawnRoomId:string;creekRoomId:string;roomId:string;clock:DawnOpeningRoomOptions['clock'];
  revision:typeof CREEK_KILN_SOUTH_FIRST_LOOP;mapVersion:typeof KILN_SOUTH_LANDING_MAP;
  /** The concrete exclusive allocator and the same server-held choice. */
  authorized(active:boolean):boolean;
}>;
const reservation='r2_lowlands_active_kiln_south_v1',table='main.'+reservation;
const reservationDdl=`CREATE TABLE ${reservation} (slot INTEGER PRIMARY KEY CHECK(slot=1),phase TEXT NOT NULL CHECK(phase IN ('installing','ready')),
  installation TEXT NOT NULL, namespace TEXT NOT NULL, content_rev TEXT NOT NULL, world_save TEXT NOT NULL, save_epoch TEXT NOT NULL,
  owner TEXT NOT NULL, room_id TEXT NOT NULL, map_version TEXT NOT NULL, revision TEXT NOT NULL) STRICT`;
const marker=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
const markerDdl=`CREATE TABLE ${marker} (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT`;
const bytes=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const key=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(v);

export function installPrivateCreekKilnSouthNativeRoom(original:Install){
  const opts=Object.freeze({...original,domain:Object.freeze({...original.domain})});
  const {db,store,roomId,ownerId,installation,dawnRoomId,creekRoomId,domain,clock,revision,mapVersion}=opts;
  const file=pinOriginalCreekWitnessFile(db);
  if(!file||!(store instanceof SqliteDb)||!key(ownerId)||!key(installation)||
      !/^r2:dawn:[a-zA-Z0-9._-]{1,88}$/.test(dawnRoomId)||!/^r2:creek:[a-zA-Z0-9._-]{1,88}$/.test(creekRoomId)||
      new Set([dawnRoomId,creekRoomId,roomId]).size!==3||revision!==CREEK_KILN_SOUTH_FIRST_LOOP||
      mapVersion!==KILN_SOUTH_LANDING_MAP)throw Error('No separate native Creek–Kiln South installation');
  const physical=preparePrivateKilnSouthLanding({roomId,revision,mapVersion}),{world}=physical;
  const scope=[installation,domain.worldNamespace,domain.contentRevision,domain.worldSaveId,domain.saveEpoch,
    ownerId,roomId,mapVersion,revision];
  const which='slot=1 AND installation=? AND namespace=? AND content_rev=? AND world_save=? AND save_epoch=?'+
    ' AND owner=? AND room_id=? AND map_version=? AND revision=?';
  function persistedNative(active:boolean){
    if(SqliteDb.prototype.connection.call(store)!==db||!file!(active)||
        !exactOriginalCreekWitnessTable(db,marker,markerDdl,true,false))return false;
    const rows=db.all('SELECT singleton,map_version FROM main.'+marker+' LIMIT 2',[]);
    return rows.length===1&&rows[0]?.singleton===1&&rows[0].map_version===mapVersion&&file!(active);
  }
  function native(active:boolean){
    return persistedNative(active)&&opts.authorized(active)&&persistedNative(active);
  }
  function owns(phase:Phase){
    return exactOriginalCreekWitnessTable(db,reservation,reservationDdl,true,false)&&
      db.get('SELECT phase FROM '+table+' WHERE '+which,scope)?.phase===phase;
  }
  function onlyRooms(withKiln:boolean){
    const required=withKiln?[dawnRoomId,creekRoomId,roomId]:[dawnRoomId,creekRoomId];
    const rows=db.all('SELECT id,owner_id FROM main.rooms LIMIT 4',[]);
    return rows.length===required.length&&required.every(id=>rows.some(r=>r.id===id&&r.owner_id===ownerId));
  }
  function closedRoom(){
    const row=getRoom(store,roomId);
    return row?.id===roomId&&row.owner_id===ownerId&&row.status===RoomStatus.CLOSED&&
      row.max_players===1&&row.world_seed===KILN_SOUTH_NATIVE_SEED;
  }
  const noBinding=()=>!db.get('SELECT 1 FROM main.room_players LIMIT 1',[]),
    missing=(name:string)=>!db.get('SELECT 1 FROM main.sqlite_schema WHERE name=? LIMIT 1',[name]);
  const now=clock.nowMs();
  if(!Number.isSafeInteger(now)||!native(false)||!onlyRooms(false)||!noBinding()||!missing(reservation))
    throw Error('Unconfirmed empty selected native Creek–Kiln South root');
  db.transaction(()=>{
    if(!native(true)||!onlyRooms(false)||!noBinding()||!missing(reservation)||
        db.get('SELECT 1 FROM main.room_chunks WHERE room_id=? LIMIT 1',[roomId]))
      throw Error('Creek–Kiln South installation is not a separate new room');
    db.exec(reservationDdl.replace('CREATE TABLE ','CREATE TABLE main.'));
    if(db.run('INSERT INTO '+table+" VALUES(1,'installing',?,?,?,?,?,?,?,?,?)",scope).changes!==1||!owns('installing'))
      throw Error('Native Creek–Kiln South destination reservation missing');
    createRoom(store,{id:roomId,ownerId,maxPlayers:1,worldSeed:KILN_SOUTH_NATIVE_SEED,nowMs:now});
    if(setRoomStatus(store,roomId,RoomStatus.CLOSED,now)!==1||!closedRoom()||!onlyRooms(true)||!native(true))
      throw Error('Native K0 destination must never commit an ordinary listed room');
  });
  if(!native(false)||!owns('installing')||!onlyRooms(true)||!closedRoom())
    throw Error('Unconfirmed original K0 native reservation');
  const room=new RoomRuntime({roomId,ownerId,clock,host:world,worldSeed:KILN_SOUTH_NATIVE_SEED,
    maxPlayers:1,requireJoinToken:false,spawnOrigin:physical.foot},store);
  const hold=world.bindR2SmallWaterRoot(store,()=>{
    const active=db.isTransactionActive?.();
    if((active!==true&&active!==false)||!native(active)||!closedRoom()||
        (!owns('installing')&&!owns('ready')))return undefined;
    return active;
  });
  function worldRow(){
    if(!closedRoom()||hold()!==false||room.status!==RoomStatus.OPEN||room.worldSaveHost!==world||
        room.db!==store||room.id!==world.roomId||world.grid!==physical.grid||
        world.fluid!==physical.fluid||world.physics!==physical.physics)return null;
    const s=loadWorldState(store,roomId);
    return s?.room_id===roomId&&s.seed===world.worldSeed&&s.biome===world.biomeName&&s.size_cells===world.sizeCells&&
      s.fluid_blob instanceof Uint8Array&&Number.isSafeInteger(s.frame)&&s.frame>=0&&s.frame<=world.frame?s:null;
  }
  function exactInitial(){
    const s=worldRow(),water=packFluidAmounts(world.fluid),span=world.sizeCells/CHUNK_W;
    const coords=listRoomChunkCoords(store,roomId);
    if(world.frame!==0||world.physics.tickCount!==0||room.state.meta.tick!==0||room.members.size||world.physics.bodies.size||
        !noBinding()||world.dirtyChunkCount()!==0||!s?.fluid_blob||!bytes(water,s.fluid_blob)||!world.matchesR2SmallWaterCheckpoint(store,s)||
        !Number.isInteger(span)||coords.length!==span**2||coords.length!==world.grid.chunks.size)return false;
    return coords.every(({cx,cy})=>{
      if(cx<0||cy<0||cx>=span||cy>=span)return false;
      const c=world.grid.chunks.get(chunkKey(cx,cy)),tiles=loadChunkCells(store,roomId,cx,cy),roof=loadChunkRoofs(store,roomId,cx,cy);
      return !!c&&!!tiles&&!!roof&&tiles.length===c.cells.length&&tiles.every((t,i)=>t===c.cells[i])&&bytes(roof,encodeRoofRle(c.roofs));
    });
  }
  if(!native(false)||!owns('installing')||!room.saveWorldNow('dispose')||!exactInitial())
    throw Error('No original K0 frame-zero native checkpoint');
  const saved=room.lastSaveReport;
  if(!saved||saved.tick!==0||saved.memRow!==1||saved.systemsRow!==1||saved.hpSaved||saved.hpSkipped||
      saved.ledgerSaved||saved.ledgerDropped||saved.systemsDropped)throw Error('Unknown empty K0 native save receipt');
  db.transaction(()=>{
    if(!native(true)||!owns('installing')||!onlyRooms(true)||!exactInitial()||
        db.run('UPDATE '+table+" SET phase='ready' WHERE "+which+" AND phase='installing'",scope).changes!==1||
        !owns('ready')||!native(true))throw Error('Unconfirmed exact native K0 readiness');
  });
  if(!native(false)||!owns('ready')||!onlyRooms(true)||!exactInitial())
    throw Error('New private K0 native readiness is unknown');

  type SavedWater=Readonly<{frame:number;written:number;bytes:Uint8Array}>;
  let previous:SavedWater|null=null;
  function nativeSaveKnown(active:boolean){
    if(!native(active)||!owns('ready')||!onlyRooms(true))return false;
    const s=worldRow();
    if(!s?.fluid_blob||!bytes(s.fluid_blob,packFluidAmounts(world.fluid)))return false;
    if(previous&&previous.frame===s.frame&&previous.written===s.updated_at&&bytes(previous.bytes,s.fluid_blob))return native(active);
    if(active||!world.matchesR2SmallWaterCheckpoint(store,s))return false;
    previous=Object.freeze({frame:s.frame,written:s.updated_at,bytes:Uint8Array.from(s.fluid_blob)});
    return native(false);
  }
  if(!nativeSaveKnown(false))throw Error('No confirmed original private K0 saved water');
  // The original install and checkpoint pin, without calling the outer
  // provider or advancing a state after its final grant/connection check.
  function publicationKnown(){
    if(!persistedNative(false)||!owns('ready')||!onlyRooms(true))return false;
    const s=worldRow(),prior=previous;
    return prior!==null&&!!s?.fluid_blob&&prior.frame===s.frame&&prior.written===s.updated_at&&
      bytes(prior.bytes,s.fluid_blob)&&bytes(s.fluid_blob,packFluidAmounts(world.fluid))&&persistedNative(false);
  }
  return Object.freeze({port:Object.freeze({room,world,store}),nativeSaveKnown,publicationKnown,
    sourceCheckpointConfirmed(){
      const s=room.lastSaveReport;
      return nativeSaveKnown(false)&&world.dirtyChunkCount()===0&&!!s&&s.tick===room.state.meta.tick&&
        s.memRow===1&&s.systemsRow===1&&s.hpSaved===1&&!s.hpSkipped&&s.ledgerSaved===1&&!s.ledgerDropped&&!s.systemsDropped;
    },
  });
}
