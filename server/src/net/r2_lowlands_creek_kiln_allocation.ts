/** Independently selected new private Creek south / K0 file. No default caller. */
import {
  allocateFreshOriginalCreekKilnSouthNativeSqlite,readOriginalNodeSqliteNativeTransactionActive, type SqlConnection,
} from '../db/driver.sqlite.ts';
import { lstatSync } from 'node:fs';

const brand=Symbol('new native Creek–Kiln South only allocation');
export interface FreshCreekKilnSouthAllocation {readonly [brand]:true}
export type CreekKilnSouthAllocationProof=Readonly<{ownerId:string;current(active:boolean):boolean;pristine(active:boolean):boolean}>;
const records=new WeakMap<FreshCreekKilnSouthAllocation,{raw:SqlConnection;trust:CreekKilnSouthAllocationProof;claimed:boolean}>();

/** Same original exclusive file and existing South token. The selected
 * native primitive never issues a generic terrain/W0 allocation token.
 * Its true C++ phase is fenced inside every original statement/savepoint. */
export function allocateFreshCreekKilnSouthSqlite(directory:string,owner:Readonly<{id:string;displayName:string;nowMs:number}>){
  const {db,current:pin}=allocateFreshOriginalCreekKilnSouthNativeSqlite(directory,owner),raw=db.connection();
  try{
    function current(active:boolean){
      try{
        if(raw.nativeTransactionStatusSupported!==true||readOriginalNodeSqliteNativeTransactionActive(raw)!==active||
          raw.isTransactionActive?.()!==active||!pin(active))return false;
        const m=raw.all('PRAGMA database_list',[]).find(r=>r.name==='main');
        return typeof m?.file==='string'&&m.file!==''&&lstatSync(m.file,{bigint:true}).nlink===1n&&
          raw.get('PRAGMA main.journal_mode',[])?.journal_mode==='wal'&&
          raw.get('PRAGMA main.synchronous',[])?.synchronous===1&&
          raw.get('PRAGMA writable_schema',[])?.writable_schema===0&&
          raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints===0&&
          raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&pin(active)&&
          readOriginalNodeSqliteNativeTransactionActive(raw)===active&&raw.isTransactionActive?.()===active;
      }catch{return false;}
    }
    const snapshot=()=>JSON.stringify([
      raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY type COLLATE BINARY,name COLLATE BINARY',[]),
      raw.all('SELECT version,name,checksum,applied_at FROM main.schema_migrations ORDER BY version',[]),
      raw.all('SELECT * FROM main.users ORDER BY id COLLATE BINARY',[]),
      raw.all('SELECT name,seq FROM main.sqlite_sequence ORDER BY name COLLATE BINARY',[]),
    ]);
    if(!current(false))throw Error('Unknown fresh Creek–Kiln South baseline');
    const baseline=snapshot();
    if(!current(false))throw Error('Changed fresh Creek–Kiln South baseline');
    const trust:CreekKilnSouthAllocationProof=Object.freeze({
      ownerId:owner.id,current,
      pristine(active:boolean){
        try{return current(active)&&snapshot()===baseline&&current(active);}
        catch{return false;}
      },
    });
    const stamp:FreshCreekKilnSouthAllocation=Object.freeze({[brand]:true as const});
    records.set(stamp,{raw,trust,claimed:false});
    return Object.freeze({db,allocation:stamp});
  }catch(e){try{db.close();}catch{/* Preserve original refusal. */}throw e;}
}
export function claimFreshCreekKilnSouthAllocation(stamp:FreshCreekKilnSouthAllocation,raw:SqlConnection):CreekKilnSouthAllocationProof|null{
  const row=records.get(stamp);
  if(!row||row.raw!==raw||row.claimed||!row.trust.pristine(false))return null;
  row.claimed=true;
  return row.trust;
}
