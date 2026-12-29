/** Actual private Orchard station-journal assembly. It does not create,
 * enter or close a Room or select a transport. The selected native file
 * still owns the actual G admission, cold cut, frame and original body. */
import { ORCHARD_OWN_LOCAL_EDITION,ORCHARD_OWN_LOCAL_VISIT } from '../../../shared/types/r2_original_orchard_private_play.ts';
import { SqliteDb,readOriginalNodeSqliteNativeTransactionActive } from '../db/driver.sqlite.ts';
import { ownsOriginalOrchardPrivateWorldRoot,readOriginalOrchardPrivateFile,type OriginalOrchardPrivateFile }
  from '../db/r2_original_orchard_private_file.ts';
import { RoomStatus } from '../db/repo.ts';
import { ORCHARD_FIELDS,ORCHARD_MAP,ORCHARD_MILL_RACES,type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import { bindOriginalOrchardPersonalFullGeometry,isOriginalOrchardPersonalFullWorld,type OriginalOrchardStation } from '../world/r2_orchard_personal_full_geometry.ts';
import { bindOrchardOwnLocalFirstChapter,ownsOrchardChapterRead,type OrchardChapterRoot,
  type OrchardChapterScope,type OrchardOwnLocalArrival } from '../quests/r2_orchard_first_chapter.ts';
import { RoomRuntime } from './room.ts';
import { dawnCreekTransactionState,type TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';
import { bindOrchardOwnLocalTerraces,type OrchardObservationHost } from './r2_orchard_terraces.ts';
import { bindOrchardOwnLocalMills,type OrchardOwnedMillWork } from './r2_orchard_mills.ts';
import type { bindOrchardFirstWheat } from './r2_orchard_first_wheat.ts';
import type { bindNativeOrchardMillProduct } from './r2_orchard_native_mill_product.ts';
import type { bindOriginalOrchardK } from './r2_orchard_native_k_custody.ts';
import type { bindOriginalKDrySeal } from './r2_original_orchard_k_dry_seal.ts';
import { bindOrchardOwnLocalChain,type OrchardOwnLocalChainHost } from './r2_orchard_own_local_chain.ts';
import { bindOrchardOwnLocalStage,type OrchardOwnLocalStageHost } from './r2_orchard_own_local_stage.ts';
import { ownLocalWorkInt,type OrchardOwnLocalWorkColdProof } from './r2_orchard_own_local_work_root.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Phase='idle'|'active';
type Step=1|2|3|4;
type Actor=Readonly<{actorId:string;visit:number}>;
type Origin=Readonly<{evidence:OrchardOwnLocalArrival;current():boolean}>;
type Crops<S>=Pick<ReturnType<typeof bindOrchardFirstWheat<S>>,'readJForChapter'|'actions'>;
type Product<S>=Pick<ReturnType<typeof bindNativeOrchardMillProduct<S>>,
  'attachDrive'|'readForChapter'|'unpaidForChapter'|'grind'|'reconcile'|'readOwn'>&{readonly raceAuthority:OrchardOwnedMillWork<S>};
type K<S>=Pick<ReturnType<typeof bindOriginalOrchardK<S>>,'ownsReadRoot'|'actions'>;
type Seal<S>=ReturnType<typeof bindOriginalKDrySeal<S>>['actions'];
export type OrchardOwnLocalJournalHost<S>=Readonly<{
  file:OriginalOrchardPrivateFile;mode:'create'|'reopen';
  nativeRoom:RoomRuntime;nativeWorld:WorldSim;
  contentRevision:OrchardChapterScope['contentRevision'];
  installingCurrent(phase:Phase):boolean;
  coldCurrent(phase:Phase):boolean;
  /** Durable issuance, not the current coordinates, an old WEST row or a
   * browser payload. Input closure still owns the selected file's phase. */
  readOriginalGAdmission(phase:Phase,root?:object):Origin|null;
  seatOf(s:S,phase:Phase):TrustedDawnCreekSeat|null;
  /** Actual native centre-pad check; callers also check the player's
   * real circle and each original fixed fixture before a write. */
  clearFoot(actor:string,foot:OrchardCell):boolean;
  holdMillWater(on:boolean):void;
  wheat:Crops<S>;production:Product<S>;custody:K<S>;seal:Seal<S>;
}>;

const stations:Readonly<Record<Step,readonly OriginalOrchardStation[]>>=Object.freeze({
  1:['G'],2:['M','N'],3:['J'],4:['M','N'],
});
const chapterPlace={G:'gate',M:'west',N:'east',J:'granary'} as const;
const requestKey=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.exec(v)?.[0]===v;
const nativeTables=[
  {name:'r2_orchard_own_local_first_chapter_v1', order:'step,revision'},
  {name:'r2_orchard_own_local_terrace_v1',order:'seq'},
  {name:'r2_orchard_own_local_brake_v1',order:'seq'},
] as const;

const resumeBrand=Symbol('actual original local Orchard journal owner cut');
export type OrchardOwnLocalJournalResume=Readonly<{[resumeBrand]:true}>;
const resumeTickets=new WeakMap<OrchardOwnLocalJournalResume,Readonly<{
  file:OriginalOrchardPrivateFile;room:RoomRuntime;world:WorldSim;frame:number;image:string;
}>>();
/** Capture the original section during the first actual owner resume root,
 * after terrain/clock restore. This neither creates a writer nor reads
 * rows under a borrowed active transaction. Leaf bind occurs in real idle. */
export function holdOrchardOwnLocalJournalResume(file:OriginalOrchardPrivateFile,room:RoomRuntime,world:WorldSim,
    token:object,section:unknown):OrchardOwnLocalJournalResume|null{
  try{
    const selected=readOriginalOrchardPrivateFile(file);
    if(!selected||!selected.ownsRoom(room,world)||!ownLocalWorkInt(world.frame)||
       typeof section!=='string'||section.length<1||section.length>524288||
       room.members.size!==0||world.playerCount!==0||
       !ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,selected.raw))return null;
    const ticket=Object.freeze({[resumeBrand]:true as const});
    resumeTickets.set(ticket,Object.freeze({file,room,world,frame:world.frame,image:section}));
    return ticket;
  }catch{return null;}
}

/** The three native leaves share the same selected file, active root,
 * frame, actual owner and G. The enclosing Host keeps authority to publish
 * the integrated Room, stop the scheduler, and admit the one physical C. */
export function bindOrchardOwnLocalJournalWork<S>(host:OrchardOwnLocalJournalHost<S>){
  const selected=readOriginalOrchardPrivateFile(host.file),room=host.nativeRoom,world=host.nativeWorld;
  const store=Object.getPrototypeOf(room)===RoomRuntime.prototype&&room.db instanceof SqliteDb?room.db:null;
  if(!selected||!store||room.id!==selected.roomId||room.ownerId!==selected.ownerId||
     SqliteDb.prototype.connection.call(store)!==selected.raw||room.worldSaveHost!==world||!isOriginalOrchardPersonalFullWorld(world)||
     (host.mode==='create'?(!selected.installingRoomCurrent(room,world,'idle')||!host.installingCurrent('idle')):
       !selected.ownsRoom(room,world)||!host.coldCurrent('idle')))
    throw Error('No original selected local Orchard journal room');
  // Fresh construction precedes A's one final Room pin. No live reader or
  // writer can use the same room until that real FileView binding exists.
  const file=selected,adapter=store,db=file.raw,ownerId=file.ownerId,installation=file.installation;
  const geometry=bindOriginalOrchardPersonalFullGeometry(world);
  const scope:OrchardChapterScope=Object.freeze({
    worldNamespace:'storybook-r2',worldSaveId:file.worldSaveId,saveEpoch:file.saveEpoch,
    contentRevision:host.contentRevision,installation,roomId:room.id,
    mapVersion:ORCHARD_MAP,fields:ORCHARD_FIELDS,mills:ORCHARD_MILL_RACES,
  });
  type Cold=Readonly<{image:string;origin:OrchardOwnLocalArrival;frame:number}>;
  let installing=false,attachingCold=false,installed=false,driveBound=false,prepared:Cold|null=null,resumeChecked=false,failed=false;
  let freshSchema:string|null=null;
  const native=(p:Phase)=>dawnCreekTransactionState(db)===p&&
    readOriginalNodeSqliteNativeTransactionActive(db)===(p==='active')&&
    room===host.nativeRoom&&world===host.nativeWorld&&room.db===adapter&&room.worldSaveHost===world&&
    room.id===scope.roomId&&room.ownerId===ownerId&&world.roomId===room.id&&
    (file.ownsRoom(room,world)||host.mode==='create'&&file.installingRoomCurrent(room,world,p)&&
      host.installingCurrent(p)&&file.installingRoomCurrent(room,world,p))&&
    SqliteDb.prototype.connection.call(adapter)===db;
  const published=(p:Phase)=>!failed&&installed&&driveBound&&(host.mode==='create'||resumeChecked)&&
    native(p)&&file.ownsRoom(room,world)&&file.current(p)&&native(p);
  function localCurrent(p:Phase){
    if(failed||!native(p))return false;
    if(installing)return host.mode==='create'&&host.installingCurrent(p)&&native(p);
    if(attachingCold)return host.mode==='reopen'&&file.ownsRoom(room,world)&&host.coldCurrent(p)&&native(p);
    return published(p);
  }
  const selection=Object.freeze({edition:ORCHARD_OWN_LOCAL_EDITION,ownerId,file:host.file,
    nativeRoom:room,nativeWorld:world,current:localCurrent});

  function actorPin(){
    if(room.status!==RoomStatus.OPEN||room.members.size!==1||world.playerCount!==1)return null;
    const real=room.pinOriginalDetachedLowlandsActor(adapter,world,ownerId),physics=world.physics,
      body=physics.bodies.get(ownerId),p=room.playerState(ownerId),m=room.members.get(ownerId);
    const state=room.state,tick=state.meta.tick,frame=world.frame;
    if(!real||!body||!p||m?.connected!==true||!ownLocalWorkInt(frame)||!ownLocalWorkInt(tick)||
       ![body.x,body.y,body.z].every(Number.isFinite))return null;
    const {x,y,z}=body;
    const anchored=()=>real()&&room.state===state&&state.meta.tick===tick&&world.frame===frame&&
      world.physics===physics&&physics.bodies.get(ownerId)===body&&room.playerState(ownerId)===p&&
      body.x===x&&body.y===y&&body.z===z&&room.members.get(ownerId)===m&&m.connected&&
      room.members.size===1&&world.playerCount===1;
    return anchored()?Object.freeze({body,frame,anchored}):null;
  }
  function seat(s:S,p:Phase){
    if(!published(p))return null;
    const a=host.seatOf(s,p),actor=actorPin();
    if(!a||a.actorId!==ownerId||a.visit!==ORCHARD_OWN_LOCAL_VISIT||a.region!=='orchard-valley'||
       a.worldNamespace!==scope.worldNamespace||a.worldSaveId!==scope.worldSaveId||a.saveEpoch!==scope.saveEpoch||
       a.contentRevision!==scope.contentRevision||!actor||!published(p)||!actor.anchored())return null;
    return a;
  }
  function currentSeat(s:S){
    const p=dawnCreekTransactionState(db);
    return p==='idle'||p==='active'?seat(s,p):null;
  }
  function ownsChapterRoot(s:S,root:OrchardChapterRoot,step:Step,actor?:Actor){
    const a=seat(s,'active');
    return !!a&&(actor===undefined||a.actorId===actor.actorId&&a.visit===actor.visit)&&
      ownsOrchardChapterRead(root,db,scope,s,step,a);
  }
  function origin(p:Phase,token?:object){
    const mounted=host.readOriginalGAdmission(p,token),o=mounted?.evidence;
    return mounted&&o?.actorId===ownerId&&o.visit===ORCHARD_OWN_LOCAL_VISIT&&requestKey(o.request)&&
      ownLocalWorkInt(o.frame)&&o.frame<=world.frame&&mounted.current()&&native(p)?mounted:null;
  }
  function originKey(o:OrchardOwnLocalArrival){
    return JSON.stringify([o.actorId,o.visit,o.request,o.frame]);
  }

  const observations:OrchardObservationHost<S>={
    db,world,installation,room:room.id,current:currentSeat,
    clearFoot:(actor,foot)=>actor===ownerId&&host.clearFoot(actor,foot),
    ownChapterRead:ownsChapterRoot,
    // The callback runs only after this constructor has completed. It may
    // reread an existing original H/F after true G, not retime an old ticket.
    pinLateGateSurvey:(s,a)=>chapter.pinLateGateSurvey(s,a),
  };
  const terraces=bindOrchardOwnLocalTerraces(observations,selection);
  const brakes=bindOrchardOwnLocalMills(observations,terraces.actions.read,on=>host.holdMillWater(on),
    host.production.raceAuthority,terraces.readForChapter,{sameFile:selection,readColdTicket:terraces.readColdTicket});
  const chapter=bindOrchardOwnLocalFirstChapter<S>({
    db,scope,opened:localCurrent,current:seat,frame:()=>world.frame,
    captureFoot(s,a,step){
      const at=seat(s,'idle'),physical=actorPin();
      if(!at||!physical||a.actorId!==at.actorId||a.visit!==at.visit)return null;
      for(const station of stations[step]){
        const where=geometry.pinOwnStationFoot(a.actorId,station);
        if(!where||where.frame!==physical.frame)continue;
        if(station!=='G'&&station!=='M'&&station!=='N'&&station!=='J')continue;
        const still=(session:S,who:Actor,p:Phase)=>session===s&&who.actorId===a.actorId&&who.visit===a.visit&&
          native(p)&&where.current()&&physical.anchored()&&native(p);
        if(still(s,a,'idle'))return Object.freeze({place:chapterPlace[station],still});
      }
      return null;
    },
    survey:(s,root,side)=>brakes.readForChapter(s,root,side),
    ownJ:(s,root,request)=>host.wheat.readJForChapter(s,root,3,request),
    unpaid:(s,root,a,request)=>host.production.unpaidForChapter(s,root,a,request),
    ownMills:(s,root,j)=>host.production.readForChapter(s,root,j),
    ownsLocalKReadRoot:(s,root,a)=>a.actorId===ownerId&&a.visit===ORCHARD_OWN_LOCAL_VISIT&&
      !!seat(s,'active')&&host.custody.ownsReadRoot(s,root),
  },{
    ...selection,
    origin(s,root,step){
      if(!ownsChapterRoot(s,root,step))return null;
      const read=origin('active');
      if(!read||!ownsChapterRoot(s,root,step)||!read.current())return null;
      return Object.freeze({...read.evidence});
    },
  });

  function emptyFreshSchema(){
    const schemas=[];
    for(const {name} of nativeTables){
      const objects=db.all('SELECT name,type,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? '+
        'OR tbl_name COLLATE NOCASE=? ORDER BY name COLLATE BINARY LIMIT 5',[name,name]);
      if(!objects.some(r=>r.name===name&&r.tbl_name===name&&r.type==='table'&&ownLocalWorkInt(r.rootpage,1))||
         db.get('SELECT 1 FROM main.'+name+' LIMIT 1',[])!==undefined||
         db.get('SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? LIMIT 1',[name,name]))
        return null;
      schemas.push(objects);
    }
    return JSON.stringify(schemas);
  }
  function installFreshInOwnerRoot(){
    if(failed||host.mode!=='create'||installing||installed||!native('active')||
       !host.installingCurrent('active')||room.members.size!==0||world.playerCount!==0||world.frame!==0)return false;
    installing=true;
    try{
      terraces.install();
      brakes.install();
      chapter.install();
      const physical=emptyFreshSchema();
      if(!physical||!native('active')||!host.installingCurrent('active')||room.members.size!==0||world.playerCount!==0||
         emptyFreshSchema()!==physical)throw Error('Changed original Orchard journal install');
      freshSchema=physical;
      installed=true;
      return true;
    }catch{failed=true;throw Error('Unconfirmed original Orchard chapter, terraces and brakes');}
    finally{installing=false;}
  }
  function attachNativeWheelIdle(){
    if(failed||driveBound||!native('idle')||room.members.size!==0||world.playerCount!==0||
       (host.mode==='create'?(!installed||!host.installingCurrent('idle')):!host.coldCurrent('idle')))return false;
    try{
      if(!brakes.loadedWork||host.mode==='create'&&(!freshSchema||emptyFreshSchema()!==freshSchema))return false;
      host.production.attachDrive(brakes.loadedWork);
      if(!native('idle')||host.mode==='create'&&emptyFreshSchema()!==freshSchema)throw Error('Changed native wheel mount');
      driveBound=true;
      return true;
    }catch{failed=true;return false;}
  }

  function image(p:Phase,token?:object){
    const start=origin(p,token);
    if(!start||!native(p))return null;
    const frame=world.frame,version=db.get('PRAGMA main.data_version',[])?.data_version,
      schemaVersion=db.get('PRAGMA main.schema_version',[])?.schema_version,
      changes=db.get('SELECT total_changes() AS n',[])?.n;
    if(![frame,version,schemaVersion,changes].every(v=>ownLocalWorkInt(v)))return null;
    const original=originKey(start.evidence),results=[];
    for(const {name,order} of nativeTables){
      const objects=db.all('SELECT name,type,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? '+
        'OR tbl_name COLLATE NOCASE=? ORDER BY name COLLATE BINARY LIMIT 5',[name,name]);
      if(!objects.some(r=>r.name===name&&r.tbl_name===name&&r.type==='table'&&ownLocalWorkInt(r.rootpage,1))||
         db.get('SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? LIMIT 1',[name,name]))return null;
      const rows=db.all('SELECT * FROM main.'+name+' ORDER BY '+order+' LIMIT 2049',[]);
      if(rows.length>2048||rows.some(r=>r.installation!==installation||r.room!==room.id||
         r.actor!==ownerId||r.visit!==ORCHARD_OWN_LOCAL_VISIT||!ownLocalWorkInt(r.frame)||r.frame>frame))return null;
      results.push([objects,rows]);
    }
    const after=origin(p,token);
    if(!after||originKey(after.evidence)!==original||!start.current()||!after.current()||!native(p)||
       world.frame!==frame||db.get('PRAGMA main.data_version',[])?.data_version!==version||
       db.get('PRAGMA main.schema_version',[])?.schema_version!==schemaVersion||
       db.get('SELECT total_changes() AS n',[])?.n!==changes)return null;
    return JSON.stringify(['orchard-own-local-journal-cut@1',installation,room.id,ownerId,ORCHARD_OWN_LOCAL_VISIT,
      scope.worldSaveId,scope.saveEpoch,scope.contentRevision,frame,original,...results]);
  }
  function captureInOwnerRoot(token:object){
    try{
      const actual=actorPin();
      if(!actual||!published('active')||!ownsOriginalOrchardPrivateWorldRoot(token,'capture',world,db))return null;
      const captured=image('active',token);
      return captured&&actual.anchored()&&published('active')&&ownsOriginalOrchardPrivateWorldRoot(token,'capture',world,db)?captured:null;
    }catch{return null;}
  }
  function bindColdAfterPreparation(ticket:OrchardOwnLocalJournalResume){
    const cut=resumeTickets.get(ticket);
    if(failed||prepared||!cut||cut.file!==host.file||cut.room!==room||cut.world!==world||installed||attachingCold||
       world.frame!==cut.frame||room.members.size!==0||world.playerCount!==0||host.mode!=='reopen'||
       !host.coldCurrent('idle')||!native('idle'))return false;
    const g=origin('idle');
    if(!g||!g.current()||image('idle')!==cut.image||!host.coldCurrent('idle')||!native('idle'))return false;
    resumeTickets.delete(ticket);
    const old=Object.freeze({image:cut.image,origin:Object.freeze({...g.evidence}),frame:cut.frame});
    prepared=old;
    const current=()=>prepared===old&&!failed&&native('idle')&&file.ownsRoom(room,world)&&
      host.coldCurrent('idle')&&world.frame===old.frame&&room.members.size===0&&world.playerCount===0;
    const witness:OrchardOwnLocalWorkColdProof=Object.freeze({db,installation,room:room.id,ownerId,current});
    attachingCold=true;
    try{
      if(!current()||image('idle')!==old.image||!terraces.bindCold(witness)||!brakes.bindCold(witness)||
         !chapter.bindCold({...witness,scope,arrival:old.origin})||image('idle')!==old.image||!current())
        throw Error('Unconfirmed original Orchard journal reattachment');
      installed=true;
      return true;
    }catch{failed=true;return false;}
    finally{attachingCold=false;}
  }
  /** Called in the second actual owner cut, after reconstructing the real
   * original actor. Any later failure discards this provisional Runtime. */
  function confirmColdInOwnerRoot(token:object,section:unknown){
    const old=prepared;
    try{
      const actual=actorPin();
      if(failed||!old||!installed||!driveBound||resumeChecked||!actual||section!==old.image||actual.frame!==old.frame||
         !host.coldCurrent('active')||!ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,db)||
         image('active',token)!==section||!actual.anchored()||!ownsOriginalOrchardPrivateWorldRoot(token,'resume',world,db))return false;
      resumeChecked=true;
      return true;
    }catch{return false;}
  }

  /** Both visible stage and dispatch use this same set of actual leaves.
   * The owner Host supplies remaining native bag, hold and C/H pin ports. */
  function bindPhoneWork(stage:Omit<OrchardOwnLocalStageHost<S>,
      'db'|'room'|'installation'|'selection'|'frame'|'geometry'|'chapter'|'terraces'|'brakes'|'crops'|'paid'|'custody'|'seal'>,
    chain:Pick<OrchardOwnLocalChainHost<S>,'pin'>){
    const same=Object.freeze({db,room:room.id,installation,selection,frame:()=>world.frame,chapter,terraces,brakes,
      paid:host.production,custody:host.custody.actions,seal:host.seal});
    const display=bindOrchardOwnLocalStage({...stage,...same,geometry,crops:host.wheat.actions.crops});
    const work=bindOrchardOwnLocalChain({...chain,...same,wheat:host.wheat.actions,offered:display.offered});
    return Object.freeze({...display,...work});
  }
  return Object.freeze({geometry,chapter,terraces,brakes,ownsChapterRoot,
    installFreshInOwnerRoot,attachNativeWheelIdle,captureInOwnerRoot,
    bindColdAfterPreparation,confirmColdInOwnerRoot,bindPhoneWork});
}
