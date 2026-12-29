/** Server-side pin used only by the separately selected own local Orchard
 * survey and wheel. Neither a client reference nor a saved row is a lease. */
import { hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive, type SqlConnection } from '../db/driver.sqlite.ts';
import { ORCHARD_OWN_LOCAL_EDITION, ORCHARD_OWN_LOCAL_VISIT } from '../../../shared/types/r2_original_orchard_private_play.ts';
import type { TrustedDawnCreekSeat } from './r2_dawn_creek_formal_host.ts';

type Phase='idle'|'active';
export type OrchardOwnLocalWorkSelection=Readonly<{
  edition:typeof ORCHARD_OWN_LOCAL_EDITION;ownerId:string;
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

export function bindOrchardOwnLocalWorkRoot(db:SqlConnection,installation:string,room:string,choice:OrchardOwnLocalWorkSelection){
  if(choice?.edition!==ORCHARD_OWN_LOCAL_EDITION||!key(choice.ownerId)||!key(installation)||!key(room)||
     typeof choice.current!=='function'||!hasOriginalNodeSqliteAdapter(db))throw Error('Not the selected original local Orchard work file');
  const ownerId=choice.ownerId,selectedCurrent=choice.current.bind(choice),native=(phase:Phase)=>{
    const expected=phase==='active';
    return db.isTransactionActive?.()===expected&&readOriginalNodeSqliteNativeTransactionActive(db)===expected;
  };
  function current(phase:Phase){
    try{return native(phase)&&selectedCurrent(phase)===true&&native(phase);}
    catch{return false;}
  }
  function cold(proof:OrchardOwnLocalWorkColdProof){
    try{
      if(proof.db!==db||proof.installation!==installation||proof.room!==room||proof.ownerId!==ownerId||
         !current('idle')||proof.current()!==true||db.get('PRAGMA main.locking_mode',[])?.locking_mode!=='exclusive')return false;
      const mounts=db.all('PRAGMA database_list',[]);
      return mounts.every(row=>row.name==='main'||row.name==='temp')&&
        mounts.filter(row=>row.name==='main'&&typeof row.file==='string'&&row.file.length>0).length===1&&
        db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])===undefined&&current('idle')&&proof.current()===true&&native('idle');
    }catch{return false;}
  }
  function accepts(a:TrustedDawnCreekSeat|null):a is TrustedDawnCreekSeat{
    return a?.actorId===ownerId&&a.region==='orchard-valley'&&a.visit===ORCHARD_OWN_LOCAL_VISIT;
  }
  return Object.freeze({current,cold,accepts,ownerId});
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
