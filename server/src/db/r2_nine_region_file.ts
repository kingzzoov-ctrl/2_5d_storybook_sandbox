/** Explicit nine-region own file actor; there is no ordinary/public binding. */
import {randomUUID} from 'node:crypto';
import type {SqlConnection} from './driver.sqlite.ts';
import {createUser,checksumOf,migrateRoomSystems,migrateWorldPersistence,migrateRoomRuntime,
  readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,readSchemaSql,
  MIGRATION_BASELINE_NAME,MIGRATION_BASELINE_VERSION,PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY,RoomStatus,RoomRole} from './repo.ts';
import {readNineSelection,readNinePeerProof,readNineTerminalProof,
  type NineSelection,type NinePeerProof,type NineTerminalProof} from '../net/r2_nine_region_selection.ts';
import {NINE_FORMAT,NINE_LANES,NINE_LEGS,NINE_LOCATIONS,nineCounter,nineDigest,nineLane,nineLegId,nineRef,nineText,
  parseNineCommand,parseNineOffer,parseNineReceiptData,parseNineTerminalReceipt,
  type NineArgs,type NineBodyPin,type NineCheckpoint,type NineCommand,type NineCrossStage,type NineFoot,type NineLane,
  type NineLanePort,type NineLeg,type NineLegId,type NineLocation,type NineMoveStage,type NineNativeStage,
  type NinePrepared,type NineReceipt,type NineReceiptData,type NineRoomLifecycleView,type NineRootView,
  type NineScope,type NineTerminalReceipt,type NineWorldFactory,type NineWorldHost} from './r2_nine_region_contract.ts';
import {nineEdges,nineRecord,parseNineFoot,parseNineImage,parseNineReceipt,sameNine,type NineImage,type NineSections}
  from './r2_nine_region_ledger.ts';
import {NINE_REGIONAL_DDL,NINE_REGIONAL_MARKER,NINE_STATE_DDL,NINE_STATE_TABLE,digestNineRows,hashNine,openNinePhysical}
  from './r2_nine_region_physical.ts';

type NativeOperation='install'|'resume'|'capture'|'cross'|'move'|'chapter'|'pin';
type FileControl=Readonly<{scope:NineScope;phase():boolean|null;current():boolean;operations:NativeOperation[]}>;
const liveRaw=new WeakMap<SqlConnection,FileControl>();
const lifecycleViews=new WeakMap<object,()=>boolean>(),rootViews=new WeakMap<object,()=>boolean>();
export function isNineRegionNativeRaw(raw:SqlConnection):boolean{return liveRaw.has(raw);}
export function readNineNativeTransactionActive(raw:SqlConnection):boolean|null{return liveRaw.get(raw)?.phase()??null;}
export function isCurrentNineFileOperation(raw:SqlConnection,scope:NineScope,operation:NativeOperation,phase:'idle'|'active'):boolean{
  const f=liveRaw.get(raw);
  return !!f&&f.scope===scope&&f.current()&&f.phase()===(phase==='active')&&f.operations.includes(operation);
}
export function isCurrentNineRootView(value:unknown):value is NineRootView{
  return !!value&&typeof value==='object'&&rootViews.get(value)?.()===true;
}
export function isCurrentNineRoomLifecycleView(value:unknown):value is NineRoomLifecycleView{
  return !!value&&typeof value==='object'&&lifecycleViews.get(value)?.()===true;
}
export type NinePlayerView=Readonly<{region:NineLocation;visit:number;checkpoint:string;frame:number;tick:number;
  bodyRef:string;foot:NineFoot;travelFramesLeft:number|null;lines:readonly string[]}>;
export type NineWorkResult=Readonly<{status:'committed'|'historical';receipt:NineReceipt}>|
  Readonly<{status:'not-run'|'absent'|'unknown'|'native-committed'}>;
export type NineActor=Readonly<{
  current():boolean;
  view():NinePlayerView|null;
  readGround(x:number,y:number):'.'|'X'|'~'|'#'|'?';
  readGroundRect(x0:number,y0:number,width:number,height:number):string|null;
  offers():readonly Readonly<{lane:NineLane|'world';op:string;args:NineArgs}>[];
  move(x:number,y:number):boolean;
  act(lane:NineLane,command:NineCommand):NineWorkResult;
  cross(leg:NineLegId,ref:string):NineWorkResult;
  lookup(ref:string):NineWorkResult;
  detach():boolean;
}>;
export type NineFileAccess=Readonly<{
  admit(proof:NinePeerProof):NineActor|null;
  closeTerminal(proof:NineTerminalProof):NineTerminalReceipt|null;
  current():boolean;
  hold():void;
}>;
const notRun=Object.freeze({status:'not-run'} as const),unknown=Object.freeze({status:'unknown'} as const),
  absent=Object.freeze({status:'absent'} as const);
const answer=(status:'committed'|'historical',receipt:NineReceipt)=>Object.freeze({status,receipt});
const emptyArgs=Object.freeze({}) as NineArgs;
type Header=Readonly<{boot:number;state:'live'|'terminal';image:string;imageSeal:string;terminal:string|null}>;
type Catalog=Map<string,Readonly<{type:string;name:string;owner:string;sql:string}>>;
const expectedBase=Object.freeze([
  ['schema_migrations','table'],
  ['users','table'],
  ['rooms','table'],
  ['user_sessions','table'],
  ['room_players','table'],
  ['room_chunks','table'],
  ['ai_alchemy_recipes','table'],
  ['ai_item_instances','table'],
  ['room_events','table'],
  ['idx_rooms_status_access','index'],
  ['idx_rooms_owner','index'],
  ['idx_room_players_user','index'],
  ['idx_room_chunks_updated','index'],
  ['idx_ai_alchemy_recipes_craft_count','index'],
  ['idx_ai_item_instances_owner','index'],
  ['idx_ai_item_instances_recipe','index'],
  ['idx_user_sessions_user','index'],
  ['idx_room_events_room_tick','index'],
  ['v_public_rooms','view'],
  ['trg_rooms_status_change','trigger'],
  ['room_systems_state','table'],
  ['room_chunk_roofs','table'],
  ['room_world_state','table'],
  ['room_runtime_state','table'],
  ['player_equipment_state','table'],
] as const);
const strip=(s:string)=>s.replace(/\r\n/g,'\n').trim().replace(/;$/,'')
  .replace(/^CREATE (TABLE|VIEW|TRIGGER|INDEX) IF NOT EXISTS /,'CREATE $1 ');
function readDeclarations(s:readonly string[]):Catalog{
  const out:Catalog=new Map();
  for(const raw of s){
    const text=raw.replace(/\r\n/g,'\n');
    const hits=[...text.matchAll(/^CREATE (TABLE|INDEX|VIEW|TRIGGER) IF NOT EXISTS ([a-z0-9_]+)\b/gm)];
    for(const [i,h] of hits.entries()){
      const type=h[1]!.toLowerCase(),name=h[2]!,segment=text.slice(h.index,hits[i+1]?.index??text.length);
      const ending=(type==='trigger'?/^END;$/m:/^(?![ \t]*--)[^\n]*;[ \t]*$/m).exec(segment);
      const sql=ending?strip(segment.slice(0,ending.index+ending[0].length)):null;
      const owner=type==='index'||type==='trigger'?(sql&&/\bON ([a-z0-9_]+)\b/.exec(sql)?.[1]):name;
      if(!sql||!owner||out.has(name))throw Error('canonical selected schema declaration drift');
      out.set(name,Object.freeze({type,name,owner,sql}));
    }
  }
  return out;
}
function addTable(c:Catalog,name:string,sql:string){
  if(c.has(name)||!/^[a-z][a-z0-9_]{0,95}$/.test(name)||
    !sql.startsWith('CREATE TABLE '+name+'(')&&!sql.startsWith('CREATE TABLE '+name+' ('))throw Error('invalid selected table declaration');
  c.set(name,Object.freeze({type:'table',owner:name,name,sql:strip(sql)}));
}
function exactCatalog(raw:SqlConnection,c:Catalog):boolean{
  const rows=raw.all('SELECT type,name,tbl_name,sql,rootpage FROM main.sqlite_schema LIMIT ?',[3*c.size+2]);
  const seen=new Set<string>();
  if(rows.length>=3*c.size+2)return false;
  for(const r of rows){
    if(typeof r.name!=='string'||typeof r.tbl_name!=='string'||seen.has(r.name)||!nineCounter(r.rootpage))return false;
    seen.add(r.name);
    const a=c.get(r.name);
    if(a){
      if(r.type!==a.type||r.tbl_name!==a.owner||r.sql!==a.sql||((a.type==='table'||a.type==='index')!==(r.rootpage>0)))return false;
    }else if(r.name==='sqlite_sequence'){
      if(r.type!=='table'||r.tbl_name!==r.name||r.sql!=='CREATE TABLE sqlite_sequence(name,seq)'||r.rootpage===0)return false;
    }else if(c.get(r.tbl_name)?.type!=='table'||!r.name.startsWith('sqlite_autoindex_'+r.tbl_name+'_')||
      !/^[1-9][0-9]*$/.test(r.name.slice(('sqlite_autoindex_'+r.tbl_name+'_').length))||r.type!=='index'||r.sql!==null||r.rootpage===0)return false;
  }
  return [...c.keys()].every(n=>seen.has(n));
}
function parseHeader(row:Record<string,unknown>|undefined,scopeText:string,physicalDigest:string):Header|null{
  if(!row||row.slot!==1||row.format!==NINE_FORMAT||row.scope_json!==scopeText||row.physical_digest!==physicalDigest||
    !nineCounter(row.boot)||typeof row.image!=='string'||!nineDigest(row.image_seal)||hashNine(row.image)!==row.image_seal||row.state!=='live'&&row.state!=='terminal'||
    (row.state==='live'?row.terminal!==null:typeof row.terminal!=='string'))return null;
  return Object.freeze({boot:row.boot,state:row.state,image:row.image,imageSeal:row.image_seal,terminal:row.terminal as string|null});
}

export async function openSelectedNineRegionFile(selection:NineSelection,hostFactory:NineWorldFactory,
    supplied:readonly NineLanePort[]):Promise<NineFileAccess|null>{
  const choice=readNineSelection(selection);
  if(!choice||!choice.ownerCurrent()||!choice.validBeforeTouch()||typeof hostFactory!=='function'||supplied.length!==NINE_LANES.length||
    !nineText(choice.ownerId)||!nineText(choice.worldSaveId)||!nineText(choice.saveEpoch)||!nineDigest(choice.bindingDigest)||
    typeof choice.scope!=='string'||!choice.scope||choice.scope.length>512)return null;
  const prior=choice.previousTerminal===null?null:parseNineTerminalReceipt(choice.previousTerminal);
  if(choice.mode==='create'?prior!==null||choice.previousTerminal!==null:
    choice.mode!=='reopen'||!prior||prior.worldSaveId!==choice.worldSaveId||prior.saveEpoch!==choice.saveEpoch)return null;
  const display=choice.displayName;
  if(choice.mode==='create'&&(typeof display!=='string'||!display||display.trim()!==display||display.length>120||/[\u0000-\u001f\u007f]/u.test(display)))return null;
  const roomIds=nineRecord(NINE_LOCATIONS,r=>choice.roomIds[r]);
  if(!NINE_LOCATIONS.every(r=>typeof roomIds[r]==='string'&&roomIds[r].startsWith('r2:nine:'+r+':')&&
    nineText(roomIds[r].slice(('r2:nine:'+r+':').length)))||new Set(Object.values(roomIds)).size!==NINE_LOCATIONS.length)return null;
  const scope:NineScope=Object.freeze({ownerId:choice.ownerId,worldSaveId:choice.worldSaveId,saveEpoch:choice.saveEpoch,
    installation:prior?.installation??randomUUID(),bindingDigest:choice.bindingDigest,scope:choice.scope,roomIds});
  const scopeText=JSON.stringify(scope);
  const ownerCurrent=()=>choice.ownerCurrent()&&readNineSelection(selection)===choice;
  const ports=new Map<NineLane,NineLanePort>();
  let catalog:Catalog,base:string;
  const custom=new Map<string,string>();
  let tables:ReadonlySet<string>,scanTables:ReadonlySet<string>;
  try{
    for(const p of supplied){
      if(!p||!nineLane(p.lane)||ports.has(p.lane)||typeof p.initial!=='function'||typeof p.prepare!=='function'||
        typeof p.offers!=='function'||typeof p.validate!=='function')return null;
      ports.set(p.lane,Object.freeze({...p}));
      for(const {name,sql} of p.declarations??[]){
        if(custom.has(name)&&custom.get(name)!==sql)return null;
        custom.set(name,sql);
      }
    }
    base=readSchemaSql();
    catalog=readDeclarations([base,readRoomSystemsSql(),readWorldPersistenceSql(),readRoomRuntimeSql()]);
    if(catalog.size!==expectedBase.length||!expectedBase.every(([name,type])=>catalog.get(name)?.type===type))return null;
    addTable(catalog,NINE_REGIONAL_MARKER,NINE_REGIONAL_DDL);
    addTable(catalog,NINE_STATE_TABLE,NINE_STATE_DDL);
    for(const [name,ddl] of custom)addTable(catalog,name,ddl);
    tables=new Set([...catalog].filter(([,x])=>x.type==='table').map(([n])=>n));
    scanTables=new Set([...tables,'sqlite_sequence'].filter(n=>n!==NINE_STATE_TABLE));
  }catch{return null;}
  const phys=openNinePhysical(selection,{path:choice.path,mode:choice.mode,scope,scopeText,previousChecksum:prior?.terminalChecksum??null,
    previousPhysical:prior?.physicalDigest??null,ownerCurrent,beforeTouch:()=>ownerCurrent()&&choice.validBeforeTouch(),
    markTouched:()=>ownerCurrent()&&choice.markTouched()},tables,new Set(catalog.keys()));
  if(!phys)return null;
  const {db,raw}=phys;
  let host:NineWorldHost|null=null,image:NineImage|null=null,head:Header|null=null;
  let startupSections:NineSections|null=null,captureSections:NineSections|null=null;
  let held=false,ready=false,closed=false,busy=false;
  let seat:Readonly<{proof:NinePeerProof;view:NonNullable<ReturnType<typeof readNinePeerProof>>;seatRef:string;attemptEpoch:string}>|null=null;
  const operations:NativeOperation[]=[];
  const current=()=>!held&&!closed&&phys.current()&&ownerCurrent();
  const readHead=()=>parseHeader(raw.get('SELECT * FROM main.'+NINE_STATE_TABLE+' WHERE slot=1',[]),scopeText,phys.physicalDigest);
  const known=()=>{
    if(!head)return false;
    const row=raw.get('SELECT format,scope_json,physical_digest,state,boot,image_seal,terminal FROM main.'+
      NINE_STATE_TABLE+' WHERE slot=1',[]);
    return row?.format===NINE_FORMAT&&row.scope_json===scopeText&&row.physical_digest===phys.physicalDigest&&
      row.state===head.state&&row.boot===head.boot&&row.image_seal===head.imageSeal&&row.terminal===head.terminal;
  };
  liveRaw.set(raw,Object.freeze({scope,phase:phys.phase,current,operations}));
  const hold=()=>{held=true;try{host?.hold();}finally{phys.hold();}};
  function op<R>(operation:NativeOperation,work:()=>R):R{
    operations.push(operation);try{return work();}finally{operations.pop();}
  }
  const rawFrames=()=>host?nineRecord(NINE_LOCATIONS,r=>host!.rooms[r].world.frame):null;
  const epochs=()=>host?nineRecord(NINE_LOCATIONS,r=>host!.rooms[r].terrainEpochRef):null;
  const fixedPorts=NINE_LANES.map(n=>ports.get(n)!);
  const pinOk=(p:NineBodyPin|undefined|null,at:NineCheckpoint):p is NineBodyPin=>!!p&&p.bodyRef===at.bodyRef&&
    p.terrainEpochRef===host?.rooms[at.region].terrainEpochRef&&nineCounter(p.frame)&&nineCounter(p.tick)&&
    !!parseNineFoot(p.foot)&&p.current()&&host.rooms[at.region].world.frame===p.frame&&
    host.rooms[at.region].world.physics.bodies.get(scope.ownerId)===p.body;
  function withRoom<R>(region:NineLocation,phase:'active'|'idle',work:(v:NineRoomLifecycleView)=>R):R{
    const h=host!,n=h.rooms[region];let open=true;
    const ok=()=>open&&current()&&phys.phase()===(phase==='active')&&host===h&&h.rooms[region]===n;
    const v:NineRoomLifecycleView=Object.freeze({...scope,...n,region,raw,db,nowMs:Date.now(),rooms:h.rooms,phase,
      current:ok,mutationCurrent:()=>phase==='active'&&ok(),
      ambientCurrent:()=>current()&&host===h&&h.rooms[region]===n});
    lifecycleViews.set(v,ok);
    try{return work(v);}finally{open=false;lifecycleViews.delete(v);}
  }
  function withView<R>(at:NineCheckpoint,hist:readonly NineReceipt[],operation:NineRootView['operation'],
    phase:'active'|'idle',work:(v:NineRootView)=>R,given?:NineBodyPin):R|null{
    return op('pin',()=>{
    const h=host!,p=given??h.pin(at);
    if(!pinOk(p,at))return null;
    return withRoom(at.region,phase,room=>{
      let open=true;const seatAt=seat;
      let v:NineRootView;
      const stable=()=>open&&room.current()&&seat===seatAt&&(!seatAt||seatAt.view.current());
      const ok=()=>stable()&&pinOk(p,at);
      v=Object.freeze({...room,...at,body:p.body,foot:parseNineFoot(p.foot)!,frame:p.frame,tick:p.tick,
        seatRef:seatAt?.seatRef??null,attemptEpoch:seatAt?.attemptEpoch??null,operation,history:hist,
        current:ok,mutationCurrent:()=>phase==='active'&&stable(),
        pinOwner:()=>ok()?p:null,
        publishBag:(before,next)=>ok()&&h.publishBag(v,before,next),
        withChapterTerrainStage:<T,>(fn:()=>T)=>{if(phase!=='active'||!stable())throw Error('actual chapter terrain write scope is not current');return h.withChapterTerrainStage(v,fn);},
      });
      lifecycleViews.set(v,room.current);
      rootViews.set(v,ok);
      try{return work(v);}finally{open=false;rootViews.delete(v);lifecycleViews.delete(v);}
    });
    });
  }
  const validateSections=(s:NineSections)=>fixedPorts.every(p=>p.validate(s[p.lane],scope));
  const validateLive=(q:NineImage)=>current()&&phys.phase()===false&&sameNine(rawFrames(),q.frames)&&op('pin',()=>
    host?.validateHotCut(q.at,q.cut)===true&&withView(q.at,q.history,'chapter-read','idle',
      v=>fixedPorts.every(p=>!p.validateWorld||p.validateWorld(v,q.sections[p.lane])))===true);
  function buildImage(at:NineCheckpoint,sections:NineSections,history:readonly NineReceipt[],revision:number,terminal=false,
    onUnregisteredMutation:()=>void=()=>{}){
    if(!host||!validateSections(sections)||!nineCounter(revision))return null;
    return op('capture',()=>{
      const previous=captureSections;captureSections=sections;
      try{
      if(!terminal)for(const region of NINE_LOCATIONS)for(const p of fixedPorts)if(p.checkpointRoom){
        // A lifecycle writer has no lane settlement handle. If a subsequent
        // failure rolls SQLite back, do not assume its native cache rolled back.
        onUnregisteredMutation();
        if(!withRoom(region,'active',v=>p.checkpointRoom!(v,sections[p.lane])))return null;
      }
      onUnregisteredMutation();
      const cut=host!.capture(at),frames=rawFrames(),ep=epochs();
      if(!cut||!frames||!ep||!host!.validateCut(at,cut))return null;
      const output=JSON.stringify({revision,at,sections,frames,cut,history});
      return parseNineImage(output,ep);
      }finally{captureSections=previous;}
    });
  }
  function put(before:Header,after:Header):boolean{
    return phys.rootWrite(()=>raw.run('UPDATE main.'+NINE_STATE_TABLE+
      ' SET state=?,boot=?,image=?,image_seal=?,terminal=? WHERE slot=1 AND scope_json=? AND physical_digest=? AND boot=? AND state=? AND image=? AND image_seal=? AND terminal IS ?',
      [after.state,after.boot,after.image,after.imageSeal,after.terminal,scopeText,phys.physicalDigest,before.boot,before.state,before.image,before.imageSeal,before.terminal]).changes===1)&&
      sameNine(after,readHead());
  }
  function closeChecksum(q:NineImage,boot:number,rows:string):string{
    return hashNine(JSON.stringify([scopeText,phys.physicalDigest,boot,hashNine(JSON.stringify(q)),rows]));
  }
  const fenceRows=()=>{
    const u=raw.all('SELECT id FROM main.users LIMIT 2',[]);
    const rooms=raw.all('SELECT id,owner_id,status,max_players,world_seed FROM main.rooms LIMIT ?',[NINE_LOCATIONS.length+1]);
    const rp=raw.all('SELECT room_id,user_id,role FROM main.room_players LIMIT ?',[NINE_LOCATIONS.length+1]);
    return u.length===1&&u[0]?.id===scope.ownerId&&rooms.length===NINE_LOCATIONS.length&&
      NINE_LOCATIONS.every(r=>rooms.filter(x=>x.id===scope.roomIds[r]&&x.owner_id===scope.ownerId&&x.status===RoomStatus.CLOSED&&
        x.max_players===1&&nineCounter(x.world_seed)&&(!host||x.world_seed===host.rooms[r].world.worldSeed)).length===1)&&
      rp.length<=NINE_LOCATIONS.length&&rp.every(x=>x.user_id===scope.ownerId&&x.role===RoomRole.OWNER&&NINE_LOCATIONS.some(r=>scope.roomIds[r]===x.room_id))&&
      raw.get('SELECT 1 FROM main.user_sessions LIMIT 1',[])===undefined&&
      raw.get('SELECT map_version FROM main.'+NINE_REGIONAL_MARKER+' WHERE singleton=1',[])?.map_version===NINE_FORMAT;
  };
  const fresh=choice.mode==='create';
  const startup=op(fresh?'install':'resume',()=>phys.run(fresh?'install':'write',()=>{
    if(fresh){
      if(raw.get('SELECT 1 FROM main.sqlite_schema LIMIT 1',[])!==undefined)throw Error('selected native file is not empty');
      raw.exec(base.replace(/^[ \t]*PRAGMA [^\n;]+;[ \t]*$/gmi,''));
      raw.exec(NINE_REGIONAL_DDL);raw.exec(NINE_STATE_DDL);
      for(const ddl of custom.values())raw.exec(ddl);
      phys.rootWrite(()=>{
        if(raw.run('INSERT INTO main.'+NINE_REGIONAL_MARKER+' VALUES(1,?)',[NINE_FORMAT]).changes!==1)throw Error('private marker unavailable');
      });
      const now=Date.now();
      db.insert('schema_migrations',{version:MIGRATION_BASELINE_VERSION,name:MIGRATION_BASELINE_NAME,checksum:checksumOf(base),applied_at:now});
      createUser(db,{id:scope.ownerId,displayName:display!,nowMs:now});
      const ledger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
      if(raw.run("UPDATE main.users SET inventory_json=? WHERE id=? AND inventory_json='{}'",[ledger,scope.ownerId]).changes!==1||
        !migrateRoomSystems(db,now).applied||!migrateWorldPersistence(db,now).applied||!migrateRoomRuntime(db,now).applied)
        throw Error('selected nine-region V5/V6 baseline unavailable');
    }else{
      const prev=readHead();
      if(!prior||!prev||prev.state!=='terminal'||!sameNine(prior,parseNineTerminalReceipt(JSON.parse(prev.terminal!)))||
        !exactCatalog(raw,catalog)||!fenceRows())throw Error('cold selected file is not the exact own terminal');
      head=prev;
    }
    if(!exactCatalog(raw,catalog))throw Error('selected schema is not exact');
    host=hostFactory(scope,db,raw,l=>captureSections?.[l]??image?.sections[l]??startupSections?.[l]??null);
    if(!host||!NINE_LOCATIONS.every(r=>{
      const n=host!.rooms[r];
      return !!n&&n.room.id===scope.roomIds[r]&&n.world.roomId===scope.roomIds[r]&&n.room.db===db&&
        n.room.worldSaveHost===n.world&&n.room.ownerId===scope.ownerId&&nineText(n.terrainEpochRef);
    }))throw Error('genuine selected native Room set is missing');
    let q:NineImage|null=null,next:Header;
    if(fresh){
      const at:NineCheckpoint=Object.freeze({region:'dawn',visit:0,writerGeneration:0,inboundSeam:'dawn-start',inboundRef:null,
        checkpoint:'dawn-start',bodyRef:randomUUID()});
      let called=false,mounted=false;
      const beforeJoin=()=>{
        if(called||!current()||phys.phase()!==true)return false;
        called=true;
        const authored=nineRecord(NINE_LANES,l=>ports.get(l)!.initial(scope,host!.rooms));
        startupSections=authored;
        if(!validateSections(authored))return false;
        for(const r of NINE_LOCATIONS)for(const p of fixedPorts)if(p.installRoom&&
          !withRoom(r,'active',v=>p.installRoom!(v,authored[p.lane])))return false;
        mounted=true;return true;
      };
      if(!host.install(at,beforeJoin)||!mounted||!startupSections)throw Error('actual selected rooms or native lane startup failed before owner join');
      q=buildImage(at,startupSections,[],0);
      if(!q||!fenceRows())throw Error('complete installed selected file image unavailable');
      const imageText=JSON.stringify(q);
      next=Object.freeze({state:'live',boot:0,image:imageText,imageSeal:hashNine(imageText),terminal:null});
      const made=phys.rootWrite(()=>raw.run('INSERT INTO main.'+NINE_STATE_TABLE+' VALUES(1,?,?,?,?,?,?,?,NULL)',
        [NINE_FORMAT,scopeText,phys.physicalDigest,next.state,next.boot,next.image,next.imageSeal]).changes===1);
      if(!made||!sameNine(next,readHead()))throw Error('selected file root did not settle exactly');
    }else{
      const ep=epochs()!,prev=head!,rows=digestNineRows(raw,scanTables);
      q=parseNineImage(prev.image,ep);
      startupSections=q?.sections??null;
      if(!q||!rows||!prior||!validateSections(q.sections)||q.at.visit!==prior.visit||q.at.writerGeneration!==prior.writerGeneration||
        q.at.region!==prior.region||!sameNine(q.frames,prior.frames)||closeChecksum(q,prev.boot,rows)!==prior.terminalChecksum||
        !host.validateCut(q.at,q.cut))throw Error('cold same-file image differs');
      const cold=q;
      let called=false,mounted=false;
      const beforeJoin=()=>{
        if(called||!current()||phys.phase()!==true||!sameNine(rawFrames(),cold.frames))return false;
        called=true;
        for(const r of NINE_LOCATIONS)for(const p of fixedPorts)if(p.resumeRoom&&
          !withRoom(r,'active',v=>p.resumeRoom!(v,cold.sections[p.lane])))return false;
        mounted=true;return true;
      };
      if(!host.resume(cold.at,cold.cut,beforeJoin)||!mounted||!sameNine(rawFrames(),cold.frames)||!pinOk(host.pin(cold.at),cold.at))
        throw Error('actual native cold body/terrain/lane validation failed');
      if(digestNineRows(raw,scanTables)!==rows||!fenceRows()||!nineCounter(prev.boot+1))throw Error('cold rebind edited verified durable preimages');
      next=Object.freeze({state:'live',boot:prev.boot+1,image:prev.image,imageSeal:prev.imageSeal,terminal:null});
      if(!put(prev,next))throw Error('cold exact writer CAS did not settle');
    }
    return Object.freeze({image:q,head:next});
  }));
  if(startup.decision!=='committed'||!startup.value.image){hold();return null;}
  image=startup.value.image;head=startup.value.head;startupSections=null;ready=true;
  try{if(!current()||!known()||!op('pin',()=>validateLive(image!))){hold();return null;}}catch{hold();return null;}

  const locked=(canSeat:boolean):boolean=>ready&&!busy&&current()&&phys.phase()===false&&head?.state==='live'&&known()&&
    !!image&&!!host&&(!canSeat||!!seat&&seat.view.current()&&seat.view.local());
  function legNow(v:NineRootView,id:NineLegId):NineLeg|null{
    const leg=host!.leg(v,id);
    if(!leg||leg.id!==id||leg.from!==v.region||leg.checkpoint!==id||leg.from!==nineEdges[id][0]||leg.to!==nineEdges[id][1])return null;
    if(!fixedPorts.every(p=>!p.allowCross||p.allowCross(v,image!.sections[p.lane],leg)))return null;
    return leg;
  }
  const sameOffer=(want:NineCommand,o:unknown)=>{
    const x=parseNineOffer(o);return x?.op===want.op&&sameNine(x.args,want.args);
  };
  type WorkPlan=Readonly<{kind:'move';x:number;y:number;cmd:NineCommand}|{kind:'cross';id:NineLegId;cmd:NineCommand}|
    {kind:'chapter';lane:NineLane;cmd:NineCommand}>;
  function execute(plan:WorkPlan):NineWorkResult{
    if(!locked(true))return notRun;
    const before=image!,h0=head!,world=host!,seatAt=seat!;
    const duplicate=before.history.find(r=>r.ref===plan.cmd.ref);
    if(duplicate){
      return duplicate.op===plan.cmd.op&&sameNine(duplicate.args,plan.cmd.args)&&
        duplicate.lane===(plan.kind==='chapter'?plan.lane:'world')?answer('historical',duplicate):notRun;
    }
    if(!nineCounter(before.revision+1))return notRun;
    let offered:Readonly<{pin:NineBodyPin;frame:number;tick:number;foot:NineFoot}>|null=null;
    if(plan.kind==='chapter'){
      const chosen=op('pin',()=>withView(before.at,before.history,'chapter-read','idle',v=>{
        const p=ports.get(plan.lane)!,pin=v.pinOwner();
        return pin&&p.offers(v,before.sections[plan.lane]).some(o=>sameOffer(plan.cmd,o))?
          Object.freeze({pin,frame:v.frame,tick:v.tick,foot:v.foot}):null;
      }));
      if(!chosen||!locked(true)||image!==before||seat!==seatAt)return notRun;
      offered=chosen;
    }
    busy=true;
    const stages:Readonly<{lane:NineLane;stage:NinePrepared}>[]=[];
    let enlisted: NineNativeStage|null=null,persisted=false,uncertainNativeMutation=false;
    const markUnregisteredMutation=()=>{uncertainNativeMutation=true;};
    // A callback can touch live native state before it returns a settlement
    // handle. SQLite rollback alone cannot prove that hidden change is gone.
    const callNative=<T,>(work:()=>T):T=>{
      try{return work();}catch(error){markUnregisteredMutation();throw error;}
    };
    const demand=()=>{if(seat!==seatAt||!seatAt.view.current()||!seatAt.view.local()||!current()||!known())
      throw Error('actual writer action revoked');};
    try{return op(plan.kind,()=>{
      const result=phys.run('write',()=>{
        demand();
        const staged=withView(before.at,before.history,plan.kind,'active',from=>{
          const nextSections:Record<NineLane,string>={...before.sections};
          const remember=(lane:NineLane,p:NinePrepared)=>{
            stages.push({lane,stage:p});
            const good=parseNineReceiptData(p.receipt);
            if(!good||!ports.get(lane)!.validate(p.next,scope))throw Error('selected lane emitted an invalid cut');
            nextSections[lane]=p.next;return good;
          };
          const at0=before.at;
          const baseReceipt={...plan.cmd,at:at0,frame:from.frame,tick:from.tick,seatRef:from.seatRef,attemptEpoch:from.attemptEpoch,
            terrainEpochRef:from.terrainEpochRef,foot:from.foot};
          if(plan.kind==='chapter'){
            const p=ports.get(plan.lane)!;
            if(!offered||offered.pin.body!==from.body||offered.pin.bodyRef!==from.bodyRef||offered.frame!==from.frame||
              offered.tick!==from.tick||!sameNine(offered.foot,from.foot))throw Error('exact selected action offer was displaced');
            const provisional=callNative(()=>p.prepare(from,before.sections[plan.lane],plan.cmd));
            if(!provisional)throw Error('authorized lane refused the current native action');
            const data=remember(plan.lane,provisional);
            const receipt=parseNineReceipt({...baseReceipt,target:null,targetFrame:null,targetTick:null,targetFoot:null,targetTerrainEpochRef:null,
              lane:plan.lane,data,crossing:null});
            if(!receipt)throw Error('exact authored work receipt rejected');
            return Object.freeze({at:at0,sections:nineRecord(NINE_LANES,l=>nextSections[l]),receipt});
          }
          const crossing:Partial<Record<NineLane,NineReceiptData>>={};
          let at=at0,pin:NineBodyPin;
          if(plan.kind==='cross'){
            const leg=legNow(from,plan.id);
            if(!leg||!nineCounter(at0.visit+1)||!nineCounter(at0.writerGeneration+1))throw Error('requested crossing lacks actual current geometry');
            at=Object.freeze({region:leg.to,visit:at0.visit+1,writerGeneration:at0.writerGeneration+1,inboundSeam:plan.id,
              inboundRef:plan.cmd.ref,checkpoint:leg.checkpoint,bodyRef:randomUUID()});
            const transition:NineCrossStage|null=callNative(()=>world.stageCross(from,leg,at));
            if(!transition)throw Error('native physical crossing could not stage');
            enlisted=transition;pin=transition.landed;
            const ok=withView(at,before.history,'cross','active',to=>{
              const draft:NineReceipt=Object.freeze({...baseReceipt,target:at,targetFrame:to.frame,targetTick:to.tick,
                targetFoot:to.foot,targetTerrainEpochRef:to.terrainEpochRef,lane:'world',data:Object.freeze({kind:'cross',witness:emptyArgs}),
                crossing:Object.freeze({})});
              for(const p of fixedPorts){
                const prepared=callNative(()=>p.prepareCross?.(from,to,before.sections[p.lane],leg,draft));
                if(prepared===null)throw Error('native lane opposed staged crossing');
                if(prepared!==undefined)crossing[p.lane]=remember(p.lane,prepared);
              }
              return true;
            },pin);
            if(ok!==true)throw Error('actual target body or receipt unavailable');
          }else{
            for(const p of fixedPorts)if(p.beforeStep&&!callNative(()=>p.beforeStep!(from,before.sections[p.lane])))
              throw Error('current native frame rejected before stepping');
            let hit=0,actual:NineMoveStage|null=null;
            const move=()=>{
              if(++hit!==1)throw Error('cannot run physical MOVE twice');
              actual=callNative(()=>world.stageMove(from,plan.x,plan.y));enlisted=actual;return actual;
            };
            let wrapped=move;
            for(const p of [...fixedPorts].reverse())if(p.aroundStep){
              const next=wrapped;
              wrapped=()=>callNative(()=>p.aroundStep!(from,before.sections[p.lane],next));
            }
            const stepped=wrapped();
            if(!stepped)throw Error('current native MOVE did not produce an actual staged frame');
            if(hit!==1||stepped!==actual)throw Error('native MOVE staging replaced by lane');
            pin=(stepped as NineMoveStage).moved;
            const ok=withView(at,before.history,'move','active',to=>{
              if(to.frame!==from.frame+1||to.tick!==from.tick+1||from.body!==to.body)throw Error('native MOVE frame or body not unique');
              const draft:NineReceipt=Object.freeze({...baseReceipt,target:null,targetFrame:to.frame,targetTick:to.tick,
                targetFoot:to.foot,targetTerrainEpochRef:to.terrainEpochRef,lane:'world',data:Object.freeze({kind:'move',witness:emptyArgs}),
                crossing:Object.freeze({})});
              for(const p of fixedPorts){
                const prepared=callNative(()=>p.prepareStep?.(from,to,before.sections[p.lane],draft));
                if(prepared===null)throw Error('native lane opposed staged MOVE');
                if(prepared!==undefined)crossing[p.lane]=remember(p.lane,prepared);
              }
              return true;
            },pin);
            if(ok!==true)throw Error('actual MOVE after-frame unavailable');
          }
          const crossingOrEvidence=plan.kind==='cross'||Object.keys(crossing).length>0;
          const receipt=crossingOrEvidence?parseNineReceipt({...baseReceipt,target:plan.kind==='cross'?at:null,
            targetFrame:pin.frame,targetTick:pin.tick,targetFoot:pin.foot,targetTerrainEpochRef:pin.terrainEpochRef,
            lane:'world',data:{kind:plan.kind,witness:emptyArgs},crossing: Object.freeze(crossing)}):null;
          if(crossingOrEvidence&&!receipt)throw Error('selected native action receipt did not validate');
          return Object.freeze({at,sections:nineRecord(NINE_LANES,l=>nextSections[l]),receipt});
        });
        if(!staged)throw Error('selected action had no exact current before/after');
        demand();
        const history=staged.receipt?Object.freeze([...before.history,staged.receipt]):before.history;
        const q=buildImage(staged.at,staged.sections,history,before.revision+1,false,markUnregisteredMutation);
        if(!q||!fenceRows())throw Error('native after-cut incomplete');
        const imageText=JSON.stringify(q);
        const h1:Header=Object.freeze({...h0,image:imageText,imageSeal:hashNine(imageText)});
        if(!put(h0,h1))throw Error('current file writer CAS rejected');
        return Object.freeze({q,h1,receipt:staged.receipt});
      });
      const nativeStage=enlisted as NineNativeStage|null;
      if(result.decision==='unknown'){hold();return unknown;}
      if(result.decision==='rolled-back'){
        // A thrown mutator or a started unregistered checkpoint/capture
        // invalidates the hot writer even if the physical SQL rollback is definite.
        if(uncertainNativeMutation){hold();return unknown;}
        if(nativeStage&&!nativeStage.rollback()){hold();return unknown;}
        for(const {stage} of [...stages].reverse()){
          const okay=withView(before.at,before.history,'chapter-read','idle',v=>stage.rollback(v));
          if(okay!==true&&!(okay===null&&stage.rollback(null))){hold();return unknown;}
        }
        if(!current()||!known()||!validateLive(before)) {hold();return unknown;}
        return notRun;
      }
      persisted=true;
      image=result.value.q;head=result.value.h1;
      if(!current()||!known()||nativeStage&&!nativeStage.commit()) {hold();return unknown;}
      for(const {stage} of stages){
        if(withView(image.at,image.history,'chapter-read','idle',v=>stage.commit(v))!==true){hold();return unknown;}
      }
      if(!validateLive(image)) {hold();return unknown;}
      return result.value.receipt?answer('committed',result.value.receipt):
        Object.freeze({status:'native-committed'} as const);
    });}catch{if(persisted||enlisted||stages.length||uncertainNativeMutation){hold();return unknown;}return notRun;}finally{busy=false;}
  }

  const access:NineFileAccess=Object.freeze({
    current:()=>{try{return locked(false);}catch{return false;}},
    hold,
    admit(proof){
      try{
        const v=readNinePeerProof(selection,proof);
        if(seat||!v||!v.current()||!v.local()||v.closed()||!locked(false))return null;
        const s=Object.freeze({proof,view:v,seatRef:randomUUID(),attemptEpoch:randomUUID()});seat=s;
        const here=()=>seat===s&&s.view.current()&&s.view.local()&&!s.view.closed()&&locked(true);
        const read=<T,>(work:(v:NineRootView)=>T):T|null=>{
          if(!here())return null;
          return op('pin',()=>withView(image!.at,image!.history,'chapter-read','idle',work));
        };
        const actor:NineActor=Object.freeze({
          current:()=>{try{return here();}catch{return false;}},
          view:()=>{try{return read(v=>{
            const embark=v.region==='ferry'&&v.inboundRef?v.history.find(r=>r.ref===v.inboundRef&&r.target?.region==='ferry'&&
              (r.op==='board-k'||r.op==='board-north')):null;
            const travelFramesLeft=embark&&embark.targetFrame!==null?Math.max(0,480-(v.frame-embark.targetFrame)):null;
            return Object.freeze({region:v.region,visit:v.visit,checkpoint:v.checkpoint,frame:v.frame,tick:v.tick,
              bodyRef:v.bodyRef,foot:v.foot,travelFramesLeft,
              lines:Object.freeze(fixedPorts.flatMap(p=>(p.guide?.(v,image!.sections[p.lane])??[]).filter(x=>typeof x==='string'&&x.length>0&&x.length<=160&&!/[\u0000-\u001f\u007f]/u.test(x))).slice(0,16))});
          });}catch{return null;}},
          readGround(x:number,y:number){
            try{return read(v=>Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&Math.abs(x-Math.floor(v.foot.x))<=12&&
              Math.abs(y-Math.floor(v.foot.y))<=12?host!.presentGround?.(v,x,y)??'?':'?')??'?';}catch{return '?';}
          },
          readGroundRect(x0:number,y0:number,width:number,height:number){
            try{
              if(![x0,y0,width,height].every(Number.isSafeInteger)||width<1||width>7||height<1||height>7)return null;
              return read(v=>{
                const x=Math.floor(v.foot.x),y=Math.floor(v.foot.y);
                if(x0<x-12||x0+width-1>x+12||y0<y-12||y0+height-1>y+12)return null;
                let out='';
                for(let dy=0;dy<height;dy++)for(let dx=0;dx<width;dx++)out+=host!.presentGround?.(v,x0+dx,y0+dy)??'?';
                return out;
              });
            }catch{return null;}
          },
          offers(){
            try{return read(v=>{
              const result:Readonly<{lane:NineLane|'world';op:string;args:NineArgs}>[]=[];
              for(const p of fixedPorts)for(const item of p.offers(v,image!.sections[p.lane])){
                const o=parseNineOffer(item);if(o)result.push(Object.freeze({...o,lane:p.lane}));
                if(result.length>=120)return Object.freeze(result);
              }
              for(const id of NINE_LEGS)if(legNow(v,id))result.push(Object.freeze({lane:'world',op:id,args:emptyArgs}));
              return Object.freeze(result);
            })??Object.freeze([]);}catch{return Object.freeze([]);}
          },
          move(x:number,y:number){
            try{
              if(!here()||![-1,0,1].includes(x)||![-1,0,1].includes(y)||Math.abs(x)+Math.abs(y)>1)return false;
              const result=execute({kind:'move',x,y,cmd:Object.freeze({ref:randomUUID(),op:'move',args:Object.freeze({x,y})})});
              return result.status==='committed'||result.status==='native-committed';
            }catch{return false;}
          },
          act(lane,value){
            try{const command=parseNineCommand(value);return here()&&nineLane(lane)&&command?execute({kind:'chapter',lane,cmd:command}):notRun;}
            catch{return notRun;}
          },
          cross(id,ref){
            try{return here()&&nineLegId(id)&&nineRef(ref)?execute({kind:'cross',id,cmd:Object.freeze({ref,op:id,args:emptyArgs})}):notRun;}
            catch{return notRun;}
          },
          lookup(ref){
            try{
              if(!here()||!nineRef(ref))return notRun;
              const r=image!.history.find(x=>x.ref===ref);
              return r?answer('historical',r):absent;
            }catch{return notRun;}
          },
          detach(){
            if(seat!==s)return seat===null;
            if(!s.view.closed()||busy)return false;
            seat=null;return true;
          },
        });
        return actor;
      }catch{return null;}
    },
    closeTerminal(proof){
      if(seat||!readNineTerminalProof(selection,proof)||!locked(false))return null;
      busy=true;
      try{return op('capture',()=>{
        const h0=head!,before=image!,sealedStages:NinePrepared[]=[];
        let enteredCapture=false;
        const seal=phys.run('write',()=>{
          if(!known()||!readNineTerminalProof(selection,proof)||!fenceRows())throw Error('actual game drain unconfirmed');
          enteredCapture=true;
          for(const r of NINE_LOCATIONS)for(const p of fixedPorts)if(p.captureRoom&&
            !withRoom(r,'active',v=>p.captureRoom!(v,before.sections[p.lane])))throw Error('actual lane terminal room cut incomplete');
          const next={...before.sections};
          for(const p of fixedPorts)if(p.capture){
            const staged=withView(before.at,before.history,'capture','active',v=>p.capture!(v,before.sections[p.lane]));
            if(!staged||!parseNineReceiptData(staged.receipt)||!p.validate(staged.next,scope))throw Error('actual lane terminal seal incomplete');
            sealedStages.push(staged);next[p.lane]=staged.next;
          }
          const q=buildImage(before.at,nineRecord(NINE_LANES,l=>next[l]),before.history,before.revision,true);
          if(!q||!sameNine(q.at,before.at)||!sameNine(q.frames,before.frames)||!sameNine(q.history,before.history)||
            q.revision!==before.revision||!exactCatalog(raw,catalog))throw Error('selected final cut is not the same exact native visit');
          const rows=digestNineRows(raw,scanTables);
          if(!rows||!readNineTerminalProof(selection,proof))throw Error('native terminal row capture absent');
          const receipt=parseNineTerminalReceipt({format:NINE_FORMAT,worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch,
            installation:scope.installation,physicalDigest:phys.physicalDigest,terminalChecksum:closeChecksum(q,h0.boot,rows),
            visit:q.at.visit,writerGeneration:q.at.writerGeneration,region:q.at.region,frames:q.frames});
          if(!receipt)throw Error('terminal image does not assemble');
          const imageText=JSON.stringify(q);
          const done:Header=Object.freeze({...h0,state:'terminal',image:imageText,imageSeal:hashNine(imageText),terminal:JSON.stringify(receipt)});
          if(!put(h0,done))throw Error('same file terminal CAS unconfirmed');
          return Object.freeze({done,q,receipt,rows});
        });
        if(seal.decision!=='committed'){
          // Native terminal participants are allowed to retire a live mount.
          // Once capture began, an unsuccessful seal is not a playable rollback.
          if(seal.decision==='unknown'||enteredCapture)hold();
          return null;
        }
        head=seal.value.done;image=seal.value.q;
        for(const st of sealedStages)if(withView(image.at,image.history,'chapter-read','idle',v=>st.commit(v))!==true){hold();return null;}
        if(!known()||!readNineTerminalProof(selection,proof)||seal.value.rows!==digestNineRows(raw,scanTables)||
          !phys.close()){hold();return null;}
        closed=true;liveRaw.delete(raw);
        try{host?.hold();}catch{/* physical writer is already verifiably closed */}
        return seal.value.receipt;
      });}catch{hold();return null;}finally{busy=false;}
    },
  });
  return access;
}
