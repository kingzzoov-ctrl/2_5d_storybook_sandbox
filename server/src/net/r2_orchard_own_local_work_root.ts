/** Server-side pin used only by the separately selected own local Orchard
 * survey and wheel. Neither a client reference nor a saved row is a lease. */
import { hasOriginalNodeSqliteAdapter,isOriginalOrchardPrivateNativeRaw,readOriginalNodeSqliteNativeTransactionActive,
  R2_ORIGINAL_ORCHARD_PRIVATE_FILE_MARKER as fileMarker,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER as regionalMarker,
  type SqlConnection } from '../db/driver.sqlite.ts';
import { readOriginalOrchardPrivateFile,type OriginalOrchardPrivateFile } from '../db/r2_original_orchard_private_file.ts';
import { ORCHARD_OWN_LOCAL_EDITION, ORCHARD_OWN_LOCAL_VISIT } from '../../../shared/types/r2_original_orchard_private_play.ts';
import { R2_REGION_CONTENT_REVISION,R2_REGION_NAMESPACE } from '../world/r2_region_content_registry.ts';
import type { TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Phase='idle'|'active';
type FileRole='installing'|'live'|'terminal';
export type OrchardOwnLocalWorkSelection=Readonly<{
  edition:typeof ORCHARD_OWN_LOCAL_EDITION;ownerId:string;file:OriginalOrchardPrivateFile;
  nativeRoom:RoomRuntime;nativeWorld:WorldSim;
  current(phase:Phase):boolean;
}>;
export type OrchardOwnLocalWorkColdProof=Readonly<{
  db:SqlConnection;installation:string;room:string;ownerId:string;
  /** Actual same-file verified closed cut is still unpublished and exclusive. */
  current():boolean;
}>;
type DbIdentity=Readonly<{name:string;type:'table'|'index';table:string;sql:string|null}>;
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/.exec(x)?.[0]===x;
export const ownLocalWorkInt=(x:unknown,min=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;

export function bindOrchardOwnLocalWorkRoot(db:SqlConnection,installation:string,room:string,
    choice:OrchardOwnLocalWorkSelection,domain?:Readonly<{worldSaveId:string;saveEpoch:string}>,sourceWorld?:WorldSim){
  const branded=choice&&readOriginalOrchardPrivateFile(choice.file);
  if(choice?.edition!==ORCHARD_OWN_LOCAL_EDITION||!branded||branded.raw!==db||branded.ownerId!==choice.ownerId||
     branded.installation!==installation||branded.roomId!==room||!key(choice.ownerId)||!key(installation)||!key(room)||
     (domain&&(branded.worldSaveId!==domain.worldSaveId||branded.saveEpoch!==domain.saveEpoch))||
     typeof choice.current!=='function'||!hasOriginalNodeSqliteAdapter(db)||!isOriginalOrchardPrivateNativeRaw(db))
    throw Error('Not the selected original local Orchard work file');
  const file=branded,token=choice.file,ownerId=file.ownerId,selectedCurrent=choice.current.bind(choice);
  const {nativeRoom,nativeWorld}=choice;
  const sameAliases=()=>choice.file===token&&readOriginalOrchardPrivateFile(token)===file&&
    choice.nativeRoom===nativeRoom&&choice.nativeWorld===nativeWorld&&nativeRoom?.worldSaveHost===nativeWorld&&
    nativeRoom?.id===room&&nativeWorld?.roomId===room&&nativeRoom?.ownerId===ownerId&&
    (sourceWorld===undefined||sourceWorld===nativeWorld);
  const native=(phase:Phase)=>{
    const expected=phase==='active';
    return sameAliases()&&db.isTransactionActive?.()===expected&&readOriginalNodeSqliteNativeTransactionActive(db)===expected;
  };
  function marker(phase:Phase,expected?:FileRole){
    if(!native(phase)||db.get('SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR '+
        'tbl_name COLLATE NOCASE IN (?,?) LIMIT 1',[fileMarker,regionalMarker,fileMarker,regionalMarker])!==undefined)return false;
    const actual=db.all('SELECT slot,edition,installation,owner_id,room_id,world_save,save_epoch,binding_digest,state,frame,capsule IS NULL AS empty_capsule,checksum IS NULL AS empty_checksum '+
      'FROM main.'+fileMarker+' LIMIT 2',[]),row=actual[0],
      regional=db.all('SELECT singleton,map_version FROM main.'+regionalMarker+' LIMIT 2',[]);
    if(actual.length!==1||row?.slot!==1||row.edition!==ORCHARD_OWN_LOCAL_EDITION||row.installation!==installation||
       row.owner_id!==ownerId||row.room_id!==room||row.world_save!==file.worldSaveId||row.save_epoch!==file.saveEpoch||
       row.binding_digest!==file.bindingDigest||regional.length!==1||regional[0]?.singleton!==1||
       regional[0].map_version!==ORCHARD_OWN_LOCAL_EDITION||
       (expected!==undefined&&row.state!==expected))return false;
    if(row.state==='live')return file.ownsRoom(nativeRoom,nativeWorld)&&file.current(phase)&&native(phase);
    if(row.state==='terminal')return phase==='idle'&&file.ownsRoom(nativeRoom,nativeWorld)&&file.terminalConfirmed()&&native(phase);
    // Before publication File A observes its one born World and the actual
    // original empty native Room; a structural caller flag cannot substitute.
    return row.state==='installing'&&row.frame===null&&row.empty_capsule===1&&row.empty_checksum===1&&
      file.installingRoomCurrent(nativeRoom,nativeWorld,phase)&&native(phase);
  }
  const bindingPhase=readOriginalNodeSqliteNativeTransactionActive(db);
  if(typeof bindingPhase!=='boolean'||!marker(bindingPhase?'active':'idle'))
    throw Error('Not the selected original Orchard Room and World');
  function within(phase:Phase,role:FileRole){
    try{return marker(phase,role)&&selectedCurrent(phase)===true&&marker(phase,role);}
    catch{return false;}
  }
  const current=(phase:Phase)=>within(phase,'live');
  const installing=(phase:Phase)=>within(phase,'installing');
  const terminal=()=>within('idle','terminal');
  function cold(proof:OrchardOwnLocalWorkColdProof){
    try{
      if(proof.db!==db||proof.installation!==installation||proof.room!==room||proof.ownerId!==ownerId||
         !terminal()||proof.current()!==true||
         db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive')return false;
      const mounts=db.all('PRAGMA database_list',[]);
      return mounts.every(row=>row.name==='main'||row.name==='temp')&&
        mounts.filter(row=>row.name==='main'&&typeof row.file==='string'&&row.file.length>0).length===1&&
        db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&terminal()&&proof.current()===true&&terminal();
    }catch{return false;}
  }
  function accepts(a:TrustedDawnCreekSeat|null):a is TrustedDawnCreekSeat{
    return a?.actorId===ownerId&&a.region==='orchard-valley'&&a.visit===ORCHARD_OWN_LOCAL_VISIT&&
      a.worldNamespace===R2_REGION_NAMESPACE&&a.worldSaveId===file.worldSaveId&&a.saveEpoch===file.saveEpoch&&
      a.contentRevision===R2_REGION_CONTENT_REVISION;
  }
  return Object.freeze({current,installing,cold,accepts,ownerId});
}

/** The CREATE strings are the exact owner-authored MAIN objects. No TEMP,
 * unexpected indexes or trigger may stand in for the cold work table. */
export function ownLocalWorkSchema(db:SqlConnection,table:string,objects:readonly DbIdentity[],legacyTable:string){
  const match='name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',args=[table,table];
  if(db.get('SELECT 1 FROM temp.sqlite_schema WHERE '+match+' LIMIT 1',args)!==undefined||
     db.get('SELECT 1 FROM main.sqlite_schema WHERE '+match+' LIMIT 1',[legacyTable,legacyTable])!==undefined)return null;
  const rows=db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+match+
    ' ORDER BY name COLLATE BINARY LIMIT '+(objects.length+1),args);
  if(rows.length!==objects.length||rows.some(row=>!ownLocalWorkInt(row.rootpage,1)||
     !objects.some(o=>o.name===row.name&&o.type===row.type&&o.table===row.tbl_name&&o.sql===row.sql)))return null;
  return JSON.stringify(rows.map(r=>[r.name,r.rootpage]));
}
export function ownLocalWorkReadStamp(db:SqlConnection,frame:number,tick?:number){
  if(!ownLocalWorkInt(frame)||(tick!==undefined&&!ownLocalWorkInt(tick))||
     readOriginalNodeSqliteNativeTransactionActive(db)!==false)return null;
  const data=db.get('PRAGMA main.data_version',[])?.data_version,schema=db.get('PRAGMA main.schema_version',[])?.schema_version,
    changes=db.get('SELECT total_changes() AS observed',[])?.observed;
  return ownLocalWorkInt(data)&&ownLocalWorkInt(schema)&&ownLocalWorkInt(changes)&&
    readOriginalNodeSqliteNativeTransactionActive(db)===false?JSON.stringify([data,schema,changes,frame,tick??null]):null;
}
