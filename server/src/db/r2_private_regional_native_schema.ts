/** Read-only native schema proof for explicitly selected regional workshops.
 * Own schemas below are the same literals their real initial transactions execute. */
import { R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,type SqlConnection } from './driver.sqlite.ts';
import { checksumOf,readSchemaSql,readStartingInventorySql,readRoomSystemsSql,readWorldPersistenceSql,readRoomRuntimeSql,
  MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,STARTING_INVENTORY_MIGRATION_VERSION,STARTING_INVENTORY_MIGRATION_NAME,
  ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,
  ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME } from './repo.ts';

import { ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE,ORIGINAL_NIGHT_WHITE_BRICK_EDITION }
  from '../net/r2_night_own_white_brick_contract.ts';

const ownerTables=Object.freeze(['r2_night_kiln_joint_host_v1','r2_salt_t3_t4_joint_host_v1',
  'r2_cloud_cable_joint_host_v1',ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE] as const);
type OwnerTable=(typeof ownerTables)[number];
const formatName=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
const formatCols=' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
const ownerCols=(whiteBrick=false)=>" (slot INTEGER PRIMARY KEY CHECK(slot=1),phase TEXT NOT NULL CHECK(phase IN ('installing','ready','joining','occupied','parked','closed')),"+
  'installation TEXT NOT NULL,namespace TEXT NOT NULL,content_rev TEXT NOT NULL,world_save TEXT NOT NULL,save_epoch TEXT NOT NULL,'+
  'room_id TEXT NOT NULL,actor_id TEXT NOT NULL,map_version TEXT NOT NULL,visit INTEGER CHECK(visit=1),'+
  (whiteBrick?"edition TEXT NOT NULL CHECK(edition='"+ORIGINAL_NIGHT_WHITE_BRICK_EDITION+"'),receipt_json TEXT,":'')+
  "CHECK ((phase IN ('installing','ready') AND visit IS NULL) OR (phase IN ('joining','occupied','parked','closed') AND visit=1)),"+
  (whiteBrick?"CHECK (receipt_json IS NULL OR (visit=1 AND phase IN ('occupied','parked','closed'))),":'')+
  'FOREIGN KEY(actor_id) REFERENCES users(id)) STRICT';
type NativeObject=Readonly<{type:string;name:string;tbl_name:string;sql:string|null}>;
type Migration=Readonly<{version:number;name:string;checksum:string;ddl:string;objects:readonly NativeObject[]}>;
const lineEnds=(s:string)=>s.replace(/\r\n/g,'\n');
const asObject=(type:string,name:string,tblName:string,sql:string|null):NativeObject=>
  Object.freeze({type,name,tbl_name:tblName,sql});

/** These exact original DDL files have a fixed declaration form. An
 * unfamiliar statement fails closed, never updates the allow-list. */
function ddlObjects(raw:string,count:number,auto:readonly string[]):readonly NativeObject[]{
  const text=lineEnds(raw),out:NativeObject[]=[];
  const declaration=/^CREATE (TABLE|INDEX|VIEW|TRIGGER) IF NOT EXISTS ([a-z0-9_]+)\b/gm;
  for(const match of text.matchAll(declaration)){
    const [,kind,name]=match;
    if(!kind||!name)throw Error('Unreadable native DDL name');
    const tail=text.slice(match.index!+match[0].length);
    const terminal=kind==='TABLE'?/^\)(?: WITHOUT ROWID)?;$/m:kind==='TRIGGER'?/^END;$/m:/;$/m;
    const finish=terminal.exec(tail);
    if(!finish)throw Error('Unreadable native DDL end');
    const body=tail.slice(0,finish.index+finish[0].length-1);
    if(/^CREATE /m.test(body))throw Error('Overlapping native DDL statements');
    const target=(kind==='INDEX'||kind==='TRIGGER')?/\bON ([a-z0-9_]+)\b/.exec(body)?.[1]:name;
    if(!target)throw Error('Unreadable native DDL target');
    out.push(asObject(kind.toLowerCase(),name,target,'CREATE '+kind+' '+name+body));
  }
  const starts=text.split('\n').filter(s=>s.startsWith('CREATE '));
  if(out.length!==count||starts.length!==count||new Set(out.map(o=>o.name)).size!==out.length||
    auto.some(n=>!out.some(o=>o.type==='table'&&o.name===n)))throw Error('Unexpected native DDL declarations');
  for(const n of auto)out.push(asObject('index','sqlite_autoindex_'+n+'_1',n,null));
  return Object.freeze(out);
}
function migration(version:number,name:string,raw:string,count:number,auto:readonly string[]):Migration {
  return Object.freeze({version,name,checksum:checksumOf(raw),ddl:raw,objects:ddlObjects(raw,count,auto)});
}
function originalMigrations(){
  return Object.freeze({
    base:migration(MIGRATION_BASELINE_VERSION,MIGRATION_BASELINE_NAME,readSchemaSql(),20,
      ['schema_migrations','users','rooms','user_sessions','room_players','ai_alchemy_recipes','ai_item_instances']),
    optional:Object.freeze([
      migration(STARTING_INVENTORY_MIGRATION_VERSION,STARTING_INVENTORY_MIGRATION_NAME,readStartingInventorySql(),1,['user_starting_inventory']),
      migration(ROOM_SYSTEMS_MIGRATION_VERSION,ROOM_SYSTEMS_MIGRATION_NAME,readRoomSystemsSql(),1,['room_systems_state']),
      migration(WORLD_PERSISTENCE_MIGRATION_VERSION,WORLD_PERSISTENCE_MIGRATION_NAME,readWorldPersistenceSql(),2,['room_world_state']),
      migration(ROOM_RUNTIME_MIGRATION_VERSION,ROOM_RUNTIME_MIGRATION_NAME,readRoomRuntimeSql(),2,['room_runtime_state','player_equipment_state']),
    ]),
  });
}

export function pinPrivateRegionalNativeSchema(db:SqlConnection,ownerName:OwnerTable){
  if(!ownerTables.includes(ownerName))throw Error('Unexpected private native owner table');
  const {base,optional}=originalMigrations(),whiteBrick=ownerName===ORIGINAL_NIGHT_WHITE_BRICK_OWNER_TABLE;
  const original=[...base.objects,asObject('table','sqlite_sequence','sqlite_sequence','CREATE TABLE sqlite_sequence(name,seq)')];
  const brand=[asObject('table',formatName,formatName,'CREATE TABLE '+formatName+formatCols),
    asObject('table',ownerName,ownerName,'CREATE TABLE '+ownerName+ownerCols(whiteBrick))];
  const nativeFormat='main.'+formatName,ownerSlot='main.'+ownerName;
  // Source literals given to the original trusted transaction; this proof
  // itself never executes SQL with a write, initializes or opens anything.
  const formatDdl='CREATE TABLE '+nativeFormat+formatCols,ownerDdl='CREATE TABLE '+ownerSlot+ownerCols(whiteBrick);
  const knownSql=(actual:unknown,expected:string|null)=>typeof actual==='string'&&expected!==null?
    lineEnds(actual)===expected:actual===expected;
  function known(installed:boolean,active:boolean){
    try{
      if(db.nativeTransactionStatusSupported!==true||db.isTransactionActive?.()!==active||
          db.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||
          db.get('PRAGMA writable_schema',[])?.writable_schema!==0||
          db.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0||
          db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined)return false;
      const actual=db.all('SELECT type,name,tbl_name,sql FROM main.sqlite_schema',[]);
      const exact=(o:NativeObject)=>actual.some(r=>r.type===o.type&&r.name===o.name&&r.tbl_name===o.tbl_name&&knownSql(r.sql,o.sql));
      const expected=installed?[...original,...brand]:original.slice();
      const migrationVersions=[base.version],rows=db.all('SELECT version,name,checksum FROM main.schema_migrations',[]);
      const has=(m:Migration)=>rows.some(r=>r.version===m.version&&r.name===m.name&&r.checksum===m.checksum);
      if(!has(base))return false;
      if(installed){
        for(const m of optional){
          const present=m.objects.some(o=>actual.some(r=>r.name===o.name));
          if(present){
            expected.push(...m.objects);
            // Original DDL precedes the migration row in the same native
            // writer. Idle callers never accept an unregistered lazy table.
            if(has(m))migrationVersions.push(m.version);
            else if(!active)return false;
          }
        }
        const list=db.all('PRAGMA main.table_list',[]);
        const real=(name:string,ncol:number)=>list.some(r=>r.schema==='main'&&r.name===name&&
          r.type==='table'&&r.ncol===ncol&&r.wr===0&&r.strict===1);
        if(!real(formatName,2)||!real(ownerName,whiteBrick?13:11))return false;
      }
      return actual.length===expected.length&&expected.every(exact)&&rows.length===migrationVersions.length&&
        rows.every(r=>migrationVersions.some(v=>v===r.version))&&db.isTransactionActive?.()===active;
    }catch{return false;}
  }
  function formatMatches(mapVersion:string){
    try{
      const rows=db.all('SELECT singleton,map_version FROM '+nativeFormat+' LIMIT 2',[]);
      return rows.length===1&&rows[0]?.singleton===1&&rows[0].map_version===mapVersion;
    }catch{return false;}
  }
  /** Exact original lazy DDL and its own unchanged migration row. */
  function originalLazyDdl(sql:string){
    const m=optional.find(x=>x.ddl===sql);
    return m===undefined?null:Object.freeze({version:m.version,name:m.name,checksum:m.checksum});
  }
  return Object.freeze({known,formatMatches,formatDdl,ownerDdl,originalLazyDdl});
}
