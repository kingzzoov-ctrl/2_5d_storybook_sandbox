/** Independent private Orchard allocations. Neither stamp is an entry or a resume. */
import {
  allocateFreshOriginalOrchardChapterNativeSqlite,type SqlConnection,
} from '../db/driver.sqlite.ts';
import { lstatSync } from 'node:fs';

const brand=Symbol('new native Orchard chapter-only allocation');
const localKBrand=Symbol('new native Orchard personal local K allocation');
export interface FreshOrchardChapterAllocation {readonly [brand]:true}
export interface FreshOrchardPersonalLocalKAllocation {readonly [localKBrand]:true}
type Trust=Readonly<{ownerId:string;current(active:boolean):boolean;pristine(active:boolean):boolean}>;
type Issued={raw:SqlConnection;trust:Trust;claimed:boolean};
type FreshOwner=Readonly<{id:string;displayName:string;nowMs:number}>;
const records=new WeakMap<FreshOrchardChapterAllocation,Issued>();
const localKRecords=new WeakMap<FreshOrchardPersonalLocalKAllocation,Issued>();
const localKSources=new WeakSet<SqlConnection>();

/** Reuse the physical native engine, not either product selection. */
function freshOriginalOrchardFile(directory:string,owner:FreshOwner){
  const {db,current:originalNative}=allocateFreshOriginalOrchardChapterNativeSqlite(directory,owner),raw=db.connection();
  try{
    function current(active:boolean){
      try{
        if(raw.isTransactionActive?.()!==active||!originalNative(active))return false;
        const m=raw.all('PRAGMA database_list',[]).find(r=>r.name==='main');
        return typeof m?.file==='string'&&m.file!==''&&lstatSync(m.file,{bigint:true}).nlink===1n&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='wal'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&originalNative(active);
      }catch{return false;}
    }
    const snapshot=()=>JSON.stringify([
      raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY type COLLATE BINARY,name COLLATE BINARY',[]),
      raw.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version',[]),
      raw.all('SELECT * FROM main.users ORDER BY id COLLATE BINARY',[]),
      raw.all('SELECT name,seq FROM main.sqlite_sequence ORDER BY name COLLATE BINARY',[]),
    ]);
    if(!current(false))throw Error('Unknown fresh Orchard chapter baseline');
    const baseline=snapshot();
    if(!current(false))throw Error('Changed fresh Orchard chapter baseline');
    const trust:Trust=Object.freeze({
      ownerId:owner.id,current,
      pristine(active:boolean){
        try{return current(active)&&snapshot()===baseline&&current(active);}
        catch{return false;}
      },
    });
    return {db,raw,trust};
  }catch(e){try{db.close();}catch{/* Preserve original refusal. */}throw e;}
}
/** Original #845 chapter-only stamp. Never accepted by the Local K host. */
export function allocateFreshOrchardChapterSqlite(directory:string,owner:FreshOwner){
  const {db,raw,trust}=freshOriginalOrchardFile(directory,owner);
  const stamp:FreshOrchardChapterAllocation=Object.freeze({[brand]:true as const});
  records.set(stamp,{raw,trust,claimed:false});
  return Object.freeze({db,allocation:stamp});
}

export function allocateFreshOrchardPersonalLocalKSqlite(directory:string,owner:FreshOwner){
  const {db,raw,trust}=freshOriginalOrchardFile(directory,owner);
  const stamp:FreshOrchardPersonalLocalKAllocation=Object.freeze({[localKBrand]:true as const});
  localKRecords.set(stamp,{raw,trust,claimed:false});
  localKSources.add(raw);
  return Object.freeze({db,allocation:stamp});
}

function claim(row:Issued|undefined,raw:SqlConnection):Trust|null{
  if(!row||row.raw!==raw||row.claimed||!row.trust.pristine(false))return null;
  row.claimed=true;
  return row.trust;
}
export function claimFreshOrchardChapterAllocation(stamp:FreshOrchardChapterAllocation,raw:SqlConnection):Trust|null{
  return claim(records.get(stamp),raw);
}
export function claimFreshOrchardPersonalLocalKAllocation(stamp:FreshOrchardPersonalLocalKAllocation,raw:SqlConnection):Trust|null{
  return claim(localKRecords.get(stamp),raw);
}
export function isFreshOrchardPersonalLocalKSource(raw:SqlConnection):boolean{
  return localKSources.has(raw);
}
