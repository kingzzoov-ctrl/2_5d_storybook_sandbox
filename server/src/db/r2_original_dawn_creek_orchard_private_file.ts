/** Runtime-internal, separately selected @5 three-room File views. The
 * lexically owned native Dawn File grants exactly one construction. */
import {Buffer} from 'node:buffer';
import {DAWN_TWO_WATERLINES_EDITION,originalDawnTwoWaterlinesRoomId} from '../auth/r2_original_dawn_two_waterlines_owner.ts';
import {
  DAWN_CREEK_ORCHARD_FORMAT,ORIGINAL_DAWN_CREEK_ORCHARD_FILE_BASENAME,readOriginalDawnCreekOrchardOwner,
  type OriginalDawnCreekOrchardOwner,
} from '../auth/r2_original_dawn_creek_orchard_owner.ts';
import {
  consumeDawnCreekOrchardFileConstruction,type DawnTwoWaterlinesFile,type selectOriginalDawnTwoWaterlinesFile,
  type DawnCreekOrchardFileConstruction,
} from './r2_original_dawn_two_waterlines_private_file.ts';
import {RoomRole,observePlayerLedger} from './repo.ts';
import type {SqliteDb,SqlConnection} from './driver.sqlite.ts';
import type {WorldSim} from '../sim/world_sim.ts';
import type {RoomRuntime} from '../net/room.ts';
import type {DawnWestRoundtripPrior} from './r2_dawn_west_roundtrip_journal.ts';
import {
  DAWN_CREEK_ORCHARD_CROSSING_TABLE,parseDawnCreekOrchardCrossingJournal,parseDawnCreekOrchardCrossingAction,
  reduceDawnCreekOrchardCrossing,lookupDawnCreekOrchardCrossing,nextDawnCreekOrchardCrossing,
  checkDawnCreekOrchardCrossingScope,
  type DawnCreekOrchardVisit,type DawnCreekOrchardRegion,
  type DawnCreekOrchardCrossingAction,type DawnCreekOrchardCrossingReceipt,
} from './r2_dawn_creek_orchard_crossing_journal.ts';
import {
  CREEK_ORCHARD_CHAPTER_TABLE,parseCreekOrchardChapterJournal,prepareCreekOrchardChapterAppend,
  lookupCreekOrchardChapterRequest,projectCreekOrchardChapterCompletion,projectCreekOrchardChapterReceipt,
} from './r2_dawn_creek_orchard_chapter_ledger.ts';
import {
  isCreekOrchardNativeBeaverAction,parseCreekOrchardChapterCommand,type CreekOrchardChapterCommand,type CreekOrchardChapterEvidence,
  type CreekOrchardChapterScope,
} from '../quests/r2_dawn_creek_orchard_chapter.ts';

export {DAWN_CREEK_ORCHARD_FORMAT};
export type DawnCreekOrchardSelected=Awaited<ReturnType<typeof selectOriginalDawnTwoWaterlinesFile>>;
export const DAWN_CREEK_ORCHARD_FILE_BASENAME=ORIGINAL_DAWN_CREEK_ORCHARD_FILE_BASENAME;
export const dawnCreekOrchardRegions=['dawn','creek','orchard'] as const;
const ticks=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
const scalar=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(v)?.[0]===v;
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.exec(v)?.[0]===v;
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.exec(v)?.[0]===v;
const regionRoom=(v:unknown,prefix:string):v is string=>typeof v==='string'&&v.startsWith(prefix)&&scalar(v.slice(prefix.length));
type Region=DawnCreekOrchardRegion;
type Visit=DawnCreekOrchardVisit;
type Phase='idle'|'active';
export type DawnCreekOrchardTerminalReceipt=Readonly<{
  format:typeof DAWN_CREEK_ORCHARD_FORMAT;edition:typeof DAWN_TWO_WATERLINES_EDITION;
  dawnRoomId:string;creekRoomId:string;orchardRoomId:string;worldSaveId:string;saveEpoch:string;
  installation:string;physicalDigest:string;terminalChecksum:string;
  frame:number;tick:number;creekFrame:number;creekTick:number;orchardFrame:number;orchardTick:number;
  visit:Visit;region:Region;
}>;
const terms=['format','edition','dawnRoomId','creekRoomId','orchardRoomId','worldSaveId','saveEpoch','installation',
  'physicalDigest','terminalChecksum','frame','tick','creekFrame','creekTick','orchardFrame','orchardTick','visit','region'] as const;
export function parseDawnCreekOrchardTerminalReceipt(v:unknown):DawnCreekOrchardTerminalReceipt|null{
  try{
    if(!v||typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v))||
       Reflect.ownKeys(v).length!==terms.length||
       terms.some(k=>!Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value')))return null;
    const {format,edition,dawnRoomId,creekRoomId,orchardRoomId,worldSaveId,saveEpoch,installation,
      physicalDigest,terminalChecksum,frame,tick,creekFrame,creekTick,orchardFrame,orchardTick,visit,region}
      =v as Record<string,unknown>;
    if(format!==DAWN_CREEK_ORCHARD_FORMAT||edition!==DAWN_TWO_WATERLINES_EDITION||
       !originalDawnTwoWaterlinesRoomId(dawnRoomId)||!regionRoom(creekRoomId,'r2:creek-own-chapter:')||
       !regionRoom(orchardRoomId,'r2:orchard-own-creek-first:')||
       !scalar(worldSaveId)||!scalar(saveEpoch)||!uuid(installation)||!hex(physicalDigest)||!hex(terminalChecksum)||
       !ticks(frame)||tick!==frame||!ticks(creekFrame)||creekTick!==creekFrame||
       !ticks(orchardFrame)||orchardTick!==orchardFrame)return null;
    if(!((visit===0||visit===2||visit===4)&&region==='dawn'||
      (visit===1||visit===3)&&region==='creek'||visit===2&&region==='orchard'))return null;
    return Object.freeze({format,edition,dawnRoomId,creekRoomId,orchardRoomId,worldSaveId,saveEpoch,installation,
      physicalDigest,terminalChecksum,frame,tick,creekFrame,creekTick,orchardFrame,orchardTick,visit,region});
  }catch{return null;}
}
export type DawnCreekOrchardCut=Readonly<{
  creekFrame:number;orchardFrame:number;route:string;chapter:string;creekTerrain:string;orchardTerrain:string;
}>;
export function parseDawnCreekOrchardCut(raw:unknown):DawnCreekOrchardCut|null{
  try{
    if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>700*1024)return null;
    const v:unknown=JSON.parse(raw);
    if(!Array.isArray(v)||v.length!==6||!ticks(v[0])||!ticks(v[1])||typeof v[2]!=='string'||v[2].length>32768||
       !hex(v[3])||typeof v[4]!=='string'||!v[4]||typeof v[5]!=='string'||!v[5]||JSON.stringify(v)!==raw)return null;
    return Object.freeze({creekFrame:v[0],orchardFrame:v[1],route:v[2],chapter:v[3],creekTerrain:v[4],orchardTerrain:v[5]});
  }catch{return null;}
}
export function encodeDawnCreekOrchardCut(v:DawnCreekOrchardCut):string|null{
  const raw=JSON.stringify([v.creekFrame,v.orchardFrame,v.route,v.chapter,v.creekTerrain,v.orchardTerrain]);
  return parseDawnCreekOrchardCut(raw)?raw:null;
}
export type DawnCreekOrchardRoomImage=Readonly<{roomId:string;terrainEpochRef:string;frame:number;tick:number}>;
export type DawnCreekOrchardChapterImage=NonNullable<ReturnType<typeof parseCreekOrchardChapterJournal>>;
type Journal=NonNullable<ReturnType<typeof parseDawnCreekOrchardCrossingJournal>>;
export type DawnCreekOrchardScope=CreekOrchardChapterScope&Readonly<{dawnRoomId:string;orchardRoomId:string}>;
type ChapterAnchor=NonNullable<ReturnType<typeof projectCreekOrchardChapterCompletion>>;
const chapterScope=(s:DawnCreekOrchardScope):CreekOrchardChapterScope=>Object.freeze({worldSaveId:s.worldSaveId,
  saveEpoch:s.saveEpoch,ownerId:s.ownerId,installation:s.installation,creekRoomId:s.creekRoomId});
export type DawnCreekOrchardHistory=Readonly<{
  raw:string;journal:Journal;prior:DawnWestRoundtripPrior|null;chapter:ChapterAnchor|null;chapterImage:DawnCreekOrchardChapterImage;
}>;
export function readDawnCreekOrchardRouteRow(raw:SqlConnection,s:DawnCreekOrchardScope){
  const rows=raw.all('SELECT * FROM main.'+DAWN_CREEK_ORCHARD_CROSSING_TABLE+' LIMIT 2',[]),r=rows[0];
  return rows.length===1&&r?.slot===1&&r.world_save===s.worldSaveId&&r.save_epoch===s.saveEpoch&&r.owner_id===s.ownerId&&
    r.installation===s.installation&&r.dawn_room===s.dawnRoomId&&r.creek_room===s.creekRoomId&&
    r.orchard_room===s.orchardRoomId&&typeof r.body==='string'?r.body:null;
}
export function readDawnCreekOrchardHistory(raw:SqlConnection,s:DawnCreekOrchardScope,
    rooms:Readonly<Record<Region,DawnCreekOrchardRoomImage>>,prior:DawnWestRoundtripPrior|null,
    current:(inside:boolean)=>boolean,inside:boolean):DawnCreekOrchardHistory|null{
  try{
    if(!current(inside))return null;
    const route=readDawnCreekOrchardRouteRow(raw,s),journal=route&&parseDawnCreekOrchardCrossingJournal(route);
    if(!route||!journal)return null;
    const cuts=raw.all('SELECT * FROM main.'+CREEK_ORCHARD_CHAPTER_TABLE+' LIMIT 2',[]),r=cuts[0];
    if(cuts.length!==1||r?.slot!==1||r.world_save!==s.worldSaveId||r.save_epoch!==s.saveEpoch||r.owner_id!==s.ownerId||
       r.installation!==s.installation||r.creek_room!==s.creekRoomId||typeof r.body!=='string')return null;
    const chapterImage=parseCreekOrchardChapterJournal(chapterScope(s),r.body);
    if(!chapterImage||chapterImage.state.lastFrame>rooms.creek.frame||
      journal.active.visit===0&&chapterImage.receipts.length!==0)return null;
    const chapter=projectCreekOrchardChapterCompletion(chapterImage);
    if((chapterImage.state.completed!==null)!==(chapter!==null)||
       !checkDawnCreekOrchardCrossingScope(journal,{rooms,prior,chapter})||!current(inside))return null;
    return Object.freeze({raw:route,journal,prior,chapter,chapterImage});
  }catch{return null;}
}
type Native=Readonly<{room:RoomRuntime;world:WorldSim;terrainEpochRef:string}>;
type Rooms=Readonly<Record<Region,Native>>;
export type DawnCreekOrchardRoomOperation='install'|'resume'|'move'|'pin'|'checkpoint'|'stage'|'capture'|'settle'|'chapter'|'chapter-read';
const rootBrand:unique symbol=Symbol('native @5 three-room File root');
export type DawnCreekOrchardRoot=Readonly<{[rootBrand]:true}>;
type Landing=Readonly<{fromRoomId:string;x:number;y:number}>;
export type DawnCreekOrchardRoomRootView=Readonly<{
  file:DawnTwoWaterlinesFile;raw:SqlConnection;db:SqliteDb;ownerId:string;visit:Visit;writerGeneration:Visit;region:Region;
  room:RoomRuntime;world:WorldSim;rooms:Rooms;frame:number;tick:number;nowMs:number;terrainEpochRef:string;
  worldSaveId:string;saveEpoch:string;installation:string;operation:DawnCreekOrchardRoomOperation;phase:Phase;
  journal:Journal;prior:DawnWestRoundtripPrior|null;chapter:ChapterAnchor|null;chapterImage:DawnCreekOrchardChapterImage;
  stageLanding:Landing|null;seatRef:string|null;current():boolean;mayCheckpointPlayer():boolean;
  withChapterTerrainStage<T>(work:()=>T):T;
}>;
type Settlement=(source:DawnCreekOrchardRoot,target:DawnCreekOrchardRoot,outcome:'committed'|'rolled-back')=>boolean;
type CrossWork=(source:DawnCreekOrchardRoot,target:DawnCreekOrchardRoot,
  append:(receipt:DawnCreekOrchardCrossingReceipt)=>boolean,registerSettlement:(settlement:Settlement)=>boolean,
  beginStage:()=>boolean)=>boolean;
type ChapterSettlement=(root:DawnCreekOrchardRoot,outcome:'committed'|'rolled-back')=>boolean;
export type DawnCreekOrchardChapterWork=(root:DawnCreekOrchardRoot,
  registerSettlement:(settlement:ChapterSettlement)=>boolean)=>CreekOrchardChapterEvidence|null;
type ChapterView=NonNullable<ReturnType<typeof projectCreekOrchardChapterReceipt>>;
type Result=Readonly<{status:'committed'|'historical';receipt:ChapterView}>|
  Readonly<{status:'native-committed';ref:string;attemptEpoch:string}>|Readonly<{status:'not-run'|'unknown'}>;
type ReadOperation='move'|'pin'|'chapter-read';
export type DawnCreekOrchardTurnOperation=ReadOperation|'cross'|'lookup'|'chapter'|'ecology';
export type DawnCreekOrchardFileAccess=Readonly<{
  owner:OriginalDawnCreekOrchardOwner;
  read():Readonly<{visit:Visit;writerGeneration:Visit;region:Region;room:RoomRuntime;world:WorldSim;journal:Journal;
    prior:DawnWestRoundtripPrior|null;chapter:ChapterAnchor|null;chapterImage:DawnCreekOrchardChapterImage}>|null;
  roomForRegion(region:Region):RoomRuntime|null;worldForRegion(region:Region):WorldSim|null;
  readTurn<T>(op:ReadOperation,confirmedCurrent:()=>boolean,work:(root:DawnCreekOrchardRoot)=>T):T|null;
  runCross(action:DawnCreekOrchardCrossingAction,confirmedCurrent:()=>boolean,work:CrossWork):'committed'|'not-run'|'unknown';
  lookupRequest(action:DawnCreekOrchardCrossingAction,confirmedCurrent:()=>boolean):DawnCreekOrchardCrossingReceipt|null;
  runChapter(command:CreekOrchardChapterCommand,confirmedCurrent:()=>boolean,work:DawnCreekOrchardChapterWork):Result;
  lookupChapter(command:CreekOrchardChapterCommand,confirmedCurrent:()=>boolean):ChapterView|null;
  closeOperatorTerminal():DawnCreekOrchardTerminalReceipt|null;
}>;
const files=new WeakMap<DawnTwoWaterlinesFile,DawnCreekOrchardFileAccess>(),roots=new WeakMap<DawnCreekOrchardRoot,DawnCreekOrchardRoomRootView>();
const adjacent=new WeakMap<DawnCreekOrchardRoot,ReadonlyMap<RoomRuntime,DawnCreekOrchardRoomRootView>>();
export const readOriginalDawnCreekOrchardFile=(file:DawnTwoWaterlinesFile):DawnCreekOrchardFileAccess|null=>files.get(file)??null;
export function readDawnCreekOrchardRoot(root:object,raw:SqlConnection,phase?:Phase):DawnCreekOrchardRoomRootView|null{
  const v=roots.get(root as DawnCreekOrchardRoot);
  return v?.raw===raw&&(phase===undefined||v.phase===phase)&&v.current()?v:null;
}
export function readDawnCreekOrchardRoomRoot(root:object,op:DawnCreekOrchardRoomOperation,room:RoomRuntime,
    world:object,raw:SqlConnection,phase:Phase):DawnCreekOrchardRoomRootView|null{
  const v=readDawnCreekOrchardRoot(root,raw,phase);
  if(!v)return null;
  if(v.room===room&&v.world===world&&(v.operation===op||op==='pin'&&v.operation!=='install'))return v;
  const other=op==='pin'?adjacent.get(root as DawnCreekOrchardRoot)?.get(room):undefined;
  return other?.world===world&&other.current()?other:null;
}

export type DawnCreekOrchardPorts=Readonly<{
  file:DawnTwoWaterlinesFile;owner:OriginalDawnCreekOrchardOwner;scope:DawnCreekOrchardScope;
  db:SqliteDb;raw:SqlConnection;clock:Readonly<{nowMs():number}>;
  rooms():Rooms|null;
  physical(phase:Phase):boolean;
  live(phase:Phase):boolean;
  historical():boolean;
  history(phase:Phase,roomFrames?:Readonly<Record<Region,number>>):DawnCreekOrchardHistory|null;
  image():string|null;
  withWorking<T>(run:()=>T):T;
  gate<T>(phase:'co-cross'|'co-chapter',work:()=>T):T;
  hold():void;
  isWorking():boolean;
  ownedTurn(check:()=>boolean,op:DawnCreekOrchardTurnOperation):boolean;
  turnSeat(check:()=>boolean,op:DawnCreekOrchardTurnOperation):string|null;
  terrainStage<T>(run:()=>T):T;
  casCross(before:string,next:string,action:DawnCreekOrchardCrossingAction):boolean;
  casChapter(before:string,next:string,command:CreekOrchardChapterCommand,evidence:CreekOrchardChapterEvidence):boolean;
  inspectCreek(history:DawnCreekOrchardHistory):string|null;
  confirmCreekTerrain(root:DawnCreekOrchardRoot):boolean;
  canSealCreekBeaver(root:DawnCreekOrchardRoot):boolean;
  absent(room:RoomRuntime,root:DawnCreekOrchardRoot,world:WorldSim):boolean;
  closeOperatorTerminal():DawnCreekOrchardTerminalReceipt|null;
}>;
export function attachDawnCreekOrchardFile(input:DawnCreekOrchardPorts,ticket:DawnCreekOrchardFileConstruction){
  if(!consumeDawnCreekOrchardFileConstruction(ticket,input)||files.has(input.file))throw Error('Actual @5 File construction absent');
  const {file,owner,scope,raw,db}=input;
  const stillOwner=()=>readOriginalDawnCreekOrchardOwner(owner)!==null;
  const sameRooms=(a:Rooms,b:Rooms)=>dawnCreekOrchardRegions.every(r=>a[r].room===b[r].room&&a[r].world===b[r].world);
  function root<T>(operation:DawnCreekOrchardRoomOperation,phase:Phase,visit:Visit,region:Region,frame:number,
      history:DawnCreekOrchardHistory,check:()=>boolean,work:(r:DawnCreekOrchardRoot)=>T,mutation:()=>boolean=()=>false,
      stageLanding:Landing|null=null,seatRef:string|null=null,companionVisits:Readonly<Partial<Record<Region,Visit>>>={},terrainWriter=false):T{
    const rooms=input.rooms(),token=Object.freeze({[rootBrand]:true as const});
    if(!rooms||!ticks(frame))throw Error('Actual @5 room missing');
    const {room,world,terrainEpochRef}=rooms[region],nowMs=input.clock.nowMs();
    const atFrame=()=>operation==='resume'?(world.frame===0||world.frame===frame)&&(room.state.meta.tick===0||room.state.meta.tick===frame):
      operation==='move'?(world.frame===frame||ticks(frame+1)&&world.frame===frame+1)&&room.state.meta.tick===world.frame:
      world.frame===frame&&room.state.meta.tick===frame;
    const current=()=>{
      const actual=input.rooms();
      return input.isWorking()&&input.physical(phase)&&!!actual&&sameRooms(actual,rooms)&&stillOwner()&&
        atFrame()&&Number.isSafeInteger(nowMs)&&nowMs>=0&&check();
    };
    if(!current())throw Error('Unknown @5 exact scoped room state');
    const active=history.journal.active;
    const view:DawnCreekOrchardRoomRootView=Object.freeze({file,raw,db,ownerId:scope.ownerId,visit,
      writerGeneration:active.writerGeneration,region,room,world,rooms,frame,tick:frame,nowMs,terrainEpochRef,
      worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch,installation:scope.installation,
      operation,phase,journal:history.journal,prior:history.prior,chapter:history.chapter,chapterImage:history.chapterImage,stageLanding,seatRef,
      withChapterTerrainStage<T>(run:()=>T):T{
        if(!terrainWriter||operation!=='chapter'||phase!=='active'||region!=='creek'||visit!==1||!view.current()||seatRef===null)
          throw Error('Actual @5 chapter terrain authority is not current');
        return input.terrainStage(run);
      },
      current:()=>roots.get(token)===view&&current(),
      mayCheckpointPlayer:()=>phase==='active'&&view.current()&&readDawnCreekOrchardRouteRow(raw,scope)===history.raw&&
        (operation==='capture'?active.visit===visit&&active.region===region&&active.writerGeneration===visit:
         (operation==='checkpoint'||operation==='stage')&&mutation())});
    roots.set(token,view);
    if(operation!=='install'&&operation!=='move'){
      const others=new Map<RoomRuntime,DawnCreekOrchardRoomRootView>();
      for(const name of dawnCreekOrchardRegions){
        if(name===region)continue;
        const p=rooms[name],at=p.world.frame;
        const o:DawnCreekOrchardRoomRootView=Object.freeze({...view,...p,region:name,visit:companionVisits[name]??active.visit,frame:at,tick:at,
          operation:'pin',stageLanding:null,seatRef:null,mayCheckpointPlayer:()=>false,
          withChapterTerrainStage:()=>{throw Error('Adjacent @5 room is read-only');},
          current:()=>adjacent.get(token)?.get(p.room)===o&&view.current()&&ticks(at)&&p.world.frame===at&&p.room.state.meta.tick===at});
        others.set(p.room,o);
      }
      adjacent.set(token,others);
    }
    try{return work(token);}finally{adjacent.delete(token);roots.delete(token);}
  }
  const bodyAt=(r:Native)=>r.world.physics.bodies.get(scope.ownerId);
  const present=(r:Native)=>r.room.members.size===1&&r.world.playerCount===1&&!!bodyAt(r);
  const likelyAbsent=(r:Native)=>r.room.members.size===0&&r.world.playerCount===0&&!bodyAt(r);
  const verifyOthers=(token:DawnCreekOrchardRoot,rooms:Rooms,region:Region)=>dawnCreekOrchardRegions.every(r=>r===region||
    input.absent(rooms[r].room,token,rooms[r].world));
  function readReady(){
    const rooms=input.rooms();
    if(!rooms||input.isWorking()||!input.live('idle')||!stillOwner())return null;
    const history=input.history('idle');
    if(!history)return null;
    const {visit,region,writerGeneration}=history.journal.active,p=rooms[region],frame=p.world.frame;
    if(!present(p)&&(visit!==0||!likelyAbsent(p)))return null;
    const exact=()=>input.live('idle')&&readDawnCreekOrchardRouteRow(raw,scope)===history.raw;
    const ok=input.withWorking(()=>root('pin','idle',visit,region,frame,history,exact,
      token=>verifyOthers(token,rooms,region)));
    return ok&&exact()?{rooms,history,visit,region,writerGeneration,p}:null;
  }
  function readTurn<T>(op:ReadOperation,confirm:()=>boolean,work:(r:DawnCreekOrchardRoot)=>T):T|null{
    try{
      const a=readReady();
      if(!a||!present(a.p)||!input.ownedTurn(confirm,op)||op==='chapter-read'&&a.region!=='creek')return null;
      const seat=input.turnSeat(confirm,op),p=bodyAt(a.p);
      if(seat===null)return null;
      const exact=()=>input.live('idle')&&input.ownedTurn(confirm,op)&&bodyAt(a.p)===p&&
        input.turnSeat(confirm,op)===seat&&readDawnCreekOrchardRouteRow(raw,scope)===a.history.raw;
      return input.withWorking(()=>root(op,'idle',a.visit,a.region,a.p.world.frame,a.history,exact,work,undefined,null,seat));
    }catch{return null;}
  }
  function runCross(req:DawnCreekOrchardCrossingAction,confirm:()=>boolean,work:CrossWork){
    const action=parseDawnCreekOrchardCrossingAction(req),held=()=>input.hold();
    try{
      const a=readReady(),turn=()=>input.ownedTurn(confirm,'cross');
      if(!action||!a||!turn())return 'unknown' as const;
      if(!a.history.prior)return 'not-run' as const;
      const terrain=input.inspectCreek(a.history);
      if(!terrain)return 'unknown' as const;
      const edge=nextDawnCreekOrchardCrossing(a.history.journal,action.action);
      if(!edge)return 'not-run' as const;
      if(lookupDawnCreekOrchardCrossing(a.history.journal,action)?.status!=='missing'||
         edge.fromRegion!==a.region||edge.fromVisit!==a.visit)return 'unknown' as const;
      if(action.action==='depart-north'&&!a.history.chapter)return 'not-run' as const;
      const source=a.p,target=a.rooms[edge.toRegion],sf=source.world.frame,tf=target.world.frame;
      const before=input.image(),sourceBody=bodyAt(source);
      if(!before||!sourceBody||!present(source)||!likelyAbsent(target))return 'not-run' as const;
      const targetPoint=action.action==='depart-west'?[0.5,34.5]:
        action.action==='return-west'?[2.5,12.5]:action.action==='depart-north'?[4.5,16.5]:[88.5,0.5];
      const landing=Object.freeze({fromRoomId:source.room.id,x:targetPoint[0]!,y:targetPoint[1]!});
      const frames=()=>source.world.frame===sf&&target.world.frame===tf&&source.room.state.meta.tick===sf&&target.room.state.meta.tick===tf;
      const oldSource=()=>present(source)&&bodyAt(source)===sourceBody;
      const sameHistory=(h:DawnCreekOrchardHistory|null)=>!!h&&h.prior?.digest===a.history.prior?.digest&&
        h.chapterImage.digest===a.history.chapterImage.digest&&h.chapter?.digest===a.history.chapter?.digest;
      const savedWhole=(r:Native,frame:number)=>{
        const row=raw.get('SELECT role,snapshot_blob FROM main.room_players WHERE room_id=? AND user_id=?',[r.room.id,scope.ownerId]);
        return row?.role===RoomRole.OWNER&&row.snapshot_blob instanceof Uint8Array&&row.snapshot_blob.byteLength>0&&
          raw.get('SELECT world_tick FROM main.rooms WHERE id=?',[r.room.id])?.world_tick===frame;
      };
      const savedActor=(b:NonNullable<typeof sourceBody>)=>{
        const row=raw.get('SELECT pos_x,pos_y,pos_z FROM main.users WHERE id=?',[scope.ownerId]);
        // Chapter material/custody lives in its own exact native row, not
        // in an ordinary inventory. This edition has no ordinary bag writer.
        const bag=observePlayerLedger(db,scope.ownerId);
        return row?.pos_x===b.x&&row.pos_y===b.y&&row.pos_z===0&&bag.kind==='canonical-empty'&&
          bag.ledger.counts.size===0&&bag.ledger.total===0;
      };
      const staged=()=>{
        const b=bodyAt(target);
        return !!b&&present(target)&&b.x===landing.x&&b.y===landing.y&&savedWhole(source,sf)&&savedWhole(target,tf)&&savedActor(b);
      };
      return input.withWorking(()=>{
        // A truly reached but unconfirmed original wildlife waypoint cannot
        // be forgotten by changing room, actor generation or connection.
        const checkBeaver=()=>input.live('idle')&&turn()&&confirm()&&frames()&&oldSource()&&
          readDawnCreekOrchardRouteRow(raw,scope)===a.history.raw;
        if(a.region==='creek'&&!root('pin','idle',a.visit,'creek',sf,a.history,checkBeaver,input.canSealCreekBeaver)){
          held();return 'unknown' as const;
        }
        let settlement:Settlement|null=null,af:string|null=null,proposed:string|null=null,committed=false,cas=false,entered=false;
        try{
          committed=input.gate('co-cross',()=>{
            entered=true;
            const during=()=>{
              const h=input.history('active');
              return input.live('active')&&turn()&&confirm()&&frames()&&oldSource()&&sameHistory(h)&&
                !!h&&h.raw===(proposed??a.history.raw)&&input.inspectCreek(h)===terrain;
            };
            if(!during()||input.image()!==before||!likelyAbsent(target))throw Error('Actual @5 source changed before crossing');
            type WriteSide='source'|'target'|'none';
            let side:WriteSide='source';
            const writable=(s:WriteSide)=>()=>side===s;
            const ok=root('checkpoint','active',edge.fromVisit,edge.fromRegion,sf,a.history,during,f=>
              root('stage','active',edge.toVisit,edge.toRegion,tf,a.history,during,t=>
                work(f,t,r=>{
                  if(!writable('target')()||cas||!settlement||!during()||!staged())return false;
                  side='none';cas=true;
                  const next=reduceDawnCreekOrchardCrossing(a.history.journal,r);
                  if(!next||r.action!==action.action||r.ref!==action.ref||r.attemptEpoch!==action.attemptEpoch||
                    r.from.roomId!==source.room.id||r.to.roomId!==target.room.id||
                    r.from.terrainEpochRef!==source.terrainEpochRef||r.to.terrainEpochRef!==target.terrainEpochRef||
                    r.from.frame!==sf||r.to.frame!==tf)return false;
                  const value=JSON.stringify(next);
                  if(!input.casCross(a.history.raw,value,action))return false;
                  proposed=value;
                  return during();
                },fn=>{
                  if(settlement||cas||!during()||typeof fn!=='function')return false;
                  settlement=fn;return true;
                },()=>{
                  if(!writable('source')()||cas||!settlement||!during()||!likelyAbsent(target)||
                     !savedWhole(source,sf)||!savedActor(sourceBody))return false;
                  side='target';return true;
                }),writable('target'),landing,null,{[edge.fromRegion]:edge.fromVisit}),
              writable('source'),null,null,{[edge.toRegion]:edge.toVisit});
            if(!ok||!cas||!settlement||!proposed||!staged()||!during())throw Error('Actual @5 crossing was not confirmed');
            af=input.image();
            if(!af||af===before)throw Error('Actual @5 crossing image absent');
            return true;
          })===true;
        }catch{/* Only readback of the actual native idle cut can classify. */}
        const h=input.history('idle'),now=input.image();
        if(!h||!input.live('idle')||!frames()||!sameHistory(h)||input.inspectCreek(h)!==terrain){held();return 'unknown' as const;}
        const verdict=committed&&proposed&&af&&now===af&&h.raw===proposed&&oldSource()&&staged()
          ?'committed':!committed&&now===before&&h.raw===a.history.raw&&oldSource()?'rolled-back':null;
        if(!verdict){held();return 'unknown' as const;}
        const exact=()=>input.live('idle')&&frames()&&readDawnCreekOrchardRouteRow(raw,scope)===h.raw&&input.image()===now;
        const finish=settlement as Settlement|null;
        if(finish){
          const removeSource=verdict==='committed';
          const ok=root(removeSource?'settle':'pin','idle',edge.fromVisit,edge.fromRegion,sf,h,exact,f=>
            root(removeSource?'pin':'settle','idle',edge.toVisit,edge.toRegion,tf,h,exact,t=>finish(f,t,verdict)));
          if(!ok||!exact()){held();return 'unknown' as const;}
        }else if(verdict==='committed'||entered&&!likelyAbsent(target)){held();return 'unknown' as const;}
        const kept=verdict==='committed'?edge.toRegion:edge.fromRegion;
        const active=a.rooms[kept];
        const clean=present(active)&&root('pin','idle',h.journal.active.visit,kept,active.world.frame,h,exact,
          r=>verifyOthers(r,a.rooms,kept));
        if(!clean){held();return 'unknown' as const;}
        return verdict==='committed'?'committed' as const:'not-run' as const;
      });
    }catch{held();return 'unknown' as const;}
  }
  const unknown=Object.freeze({status:'unknown'} as const),notRun=Object.freeze({status:'not-run'} as const);
  function runChapter(req:CreekOrchardChapterCommand,confirm:()=>boolean,work:DawnCreekOrchardChapterWork):Result{
    const command=parseCreekOrchardChapterCommand(req);
    if(!command)return unknown;
    const ecology=isCreekOrchardNativeBeaverAction(command.action),operation=ecology?'ecology':'chapter';
    const waterWork=command.action==='repair-water'||command.action==='courier-water'||command.action==='ecology-water';
    try{
      const a=readReady(),turn=()=>input.ownedTurn(confirm,operation);
      if(!a||!turn())return unknown;
      const previous=lookupCreekOrchardChapterRequest(a.history.chapterImage,command);
      if(previous.status==='committed'){
        if(ecology){input.hold();return unknown;}
        const receipt=projectCreekOrchardChapterReceipt(a.history.chapterImage,command);
        return receipt?Object.freeze({status:'historical',receipt}):unknown;
      }
      if(previous.status!=='missing'||a.region!=='creek'||a.visit!==1||!present(a.p))return notRun;
      const before=input.image(),prior=a.history.chapterImage,actor=bodyAt(a.p),frame=a.p.world.frame,seat=input.turnSeat(confirm,operation),
        beforeTerrain=input.inspectCreek(a.history);
      if(!before||!actor||seat===null||!beforeTerrain)return unknown;
      const geometry=()=>present(a.p)&&bodyAt(a.p)===actor&&a.p.world.frame===frame&&a.p.room.state.meta.tick===frame;
      return input.withWorking(()=>{
        const idleBefore=()=>input.live('idle')&&geometry()&&turn()&&confirm()&&
          input.turnSeat(confirm,operation)===seat&&input.image()===before;
        if(!ecology&&!root('chapter-read','idle',1,'creek',frame,a.history,idleBefore,input.canSealCreekBeaver,undefined,null,seat)){
          input.hold();return unknown;
        }
        let settlement:ChapterSettlement|null=null,proposed:string|null=null,snapshot:string|null=null,
          afterTerrain:string|null=null,committed=false,changesWater=false;
        let receipt:ChapterView|null=null,nativeReceipt=false;
        const stable=(h:DawnCreekOrchardHistory|null)=>!!h&&h.raw===a.history.raw&&h.journal.active.region==='creek'&&h.journal.active.visit===1&&
          h.prior?.digest===a.history.prior?.digest;
        const beforeTurn=()=>input.live('active')&&geometry()&&turn()&&confirm()&&input.turnSeat(confirm,operation)===seat;
        try{
          committed=input.gate('co-chapter',()=>{
            const initial=input.history('active');
            if(!stable(initial)||initial?.chapterImage.raw!==prior.raw||input.image()!==before||!beforeTurn())
              throw Error('Actual @5 chapter preimage changed');
            const evidence=root('chapter','active',1,'creek',frame,a.history,
              ()=>beforeTurn()&&readDawnCreekOrchardRouteRow(raw,scope)===a.history.raw,token=>
                work(token,fn=>{
                  if(settlement||typeof fn!=='function'||!beforeTurn())return false;
                  settlement=fn;return true;
                }),undefined,null,seat,undefined,waterWork);
            if(!evidence||evidence.frame!==frame||!beforeTurn())throw Error('Actual @5 chapter action not proved');
            changesWater=evidence.detail.kind==='water';
            if((changesWater||ecology)&&!settlement)throw Error('Actual @5 physical event must have one scoped postcommit publication');
            const next=prepareCreekOrchardChapterAppend(chapterScope(scope),prior.raw,command,evidence);
            if(!next||!input.casChapter(prior.raw,next.nextRaw,command,evidence))throw Error('Actual @5 chapter CAS refused');
            proposed=next.nextRaw;
            const h=input.history('active');
            const actual=h?lookupCreekOrchardChapterRequest(h.chapterImage,command):null;
            nativeReceipt=ecology&&actual?.status==='committed'&&actual.receipt.evidence.frame===frame;
            receipt=!ecology&&h?projectCreekOrchardChapterReceipt(h.chapterImage,command):null;
            snapshot=input.image();afterTerrain=h?input.inspectCreek(h):null;
            if(!h||!stable(h)||h.chapterImage.raw!==proposed||(ecology?!nativeReceipt:!receipt)||!snapshot||snapshot===before||
               !afterTerrain||(afterTerrain!==beforeTerrain)!==changesWater||!beforeTurn())
              throw Error('Actual @5 chapter physical proof changed or was not persisted');
            return true;
          })===true;
        }catch{/* No publication from an unknown native cut. */}
        const h=input.history('idle'),now=input.image();
        if(!input.live('idle')||!geometry()||!stable(h)||!h){input.hold();return unknown;}
        const observedTerrain=input.inspectCreek(h);
        if(!observedTerrain){input.hold();return unknown;}
        const outcome=committed&&proposed&&(ecology?nativeReceipt:receipt)&&snapshot&&now===snapshot&&h.chapterImage.raw===proposed&&observedTerrain===afterTerrain
          ?'committed':!committed&&now===before&&h.chapterImage.raw===prior.raw&&observedTerrain===beforeTerrain?'rolled-back':null;
        if(!outcome||ecology&&outcome!=='committed'){input.hold();return unknown;}
        const settle=settlement as ChapterSettlement|null;
        const exact=()=>input.live('idle')&&geometry()&&input.ownedTurn(confirm,operation)&&
          input.turnSeat(confirm,operation)===seat&&input.image()===now&&input.history('idle')?.chapterImage.raw===h.chapterImage.raw;
        const hot=root('chapter-read','idle',1,'creek',frame,h,exact,r=>
          (!settle||settle(r,outcome))&&input.confirmCreekTerrain(r)&&input.canSealCreekBeaver(r),undefined,null,seat);
        if(!hot||!exact()){input.hold();return unknown;}
        if(outcome==='committed'&&ecology&&nativeReceipt)
          return Object.freeze({status:'native-committed',ref:command.ref,attemptEpoch:command.attemptEpoch} as const);
        return outcome==='committed'&&receipt?Object.freeze({status:'committed',receipt} as const):notRun;
      });
    }catch{input.hold();return unknown;}
  }
  const access:DawnCreekOrchardFileAccess=Object.freeze({
    owner,read(){
      try{const a=readReady();return a?Object.freeze({visit:a.visit,region:a.region,writerGeneration:a.writerGeneration,
        room:a.p.room,world:a.p.world,journal:a.history.journal,prior:a.history.prior,chapter:a.history.chapter,
        chapterImage:a.history.chapterImage}):null;}catch{return null;}
    },
    roomForRegion:(r:Region)=>input.rooms()?.[r]?.room??null,worldForRegion:(r:Region)=>input.rooms()?.[r]?.world??null,
    readTurn,runCross,runChapter,
    lookupRequest(request,confirm){
      try{
        const a=parseDawnCreekOrchardCrossingAction(request);
        if(!a||input.isWorking()||!input.historical()||!input.ownedTurn(confirm,'lookup'))return null;
        const h=input.history('idle'),r=h&&lookupDawnCreekOrchardCrossing(h.journal,a);
        return r?.status==='committed'&&input.historical()&&input.ownedTurn(confirm,'lookup')?r.receipt:null;
      }catch{return null;}
    },
    lookupChapter(request,confirm){
      try{
        const a=parseCreekOrchardChapterCommand(request);
        if(!a||isCreekOrchardNativeBeaverAction(a.action)||input.isWorking()||!input.historical()||!input.ownedTurn(confirm,'chapter-read'))return null;
        const h=input.history('idle'),r=h&&projectCreekOrchardChapterReceipt(h.chapterImage,a);
        return r&&input.historical()&&input.ownedTurn(confirm,'chapter-read')?r:null;
      }catch{return null;}
    },
    closeOperatorTerminal:input.closeOperatorTerminal,
  });
  files.set(file,access);
  return Object.freeze({access,root,verifyOthers});
}
