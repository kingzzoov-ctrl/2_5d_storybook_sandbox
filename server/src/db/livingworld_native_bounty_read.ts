/** Original ordinary native bounty outcome, no new tables or writer.
 * This narrow reader never repairs a package or grants a reward.
 */
import { originalOrdinaryManagedSqlScope,type SqlConnection } from './driver.sqlite.ts';
import { LIVING_WORLD_DDL } from './livingworld_schema.ts';

type Raw = Readonly<Record<string,unknown>>;
export type NativeBountyKey = Readonly<{
  room:string;quest:string;actor:string;issuer:string;item:number;
}>;
export type NativeBountyRows = Readonly<{
  schema:string;quest:Raw;escrow:Raw|null;stock:Raw|null;relation:Raw|null;issuer:Raw;
}>;
const TABLES=['npcs','quests','quest_escrow','npc_inventory','npc_relations'] as const;
const safe=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
const nonempty=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128;
const isKey=(key:NativeBountyKey)=>[key.room,key.quest,key.actor,key.issuer].every(nonempty)&&safe(key.item,1);
const ownSql=(name:string)=>{
  const first='CREATE TABLE IF NOT EXISTS '+name+' (',i=LIVING_WORLD_DDL.indexOf(first);
  const end=i<0?-1:LIVING_WORLD_DDL.indexOf(';',i);
  return end<0?null:LIVING_WORLD_DDL.slice(i,end).replace('CREATE TABLE IF NOT EXISTS ','CREATE TABLE ');
};
const EXPECTED=new Map(TABLES.map(t=>[t,ownSql(t)]));
const inList=TABLES.map(()=>'?').join(',');
const stable=(row:Raw|null)=>row===null?null:Object.entries(row).sort(([a],[b])=>a<b?-1:a>b?1:0);
function copy(row:Record<string,unknown>|undefined):Raw|null {
  if(row===undefined)return null;
  return Object.freeze({...row});
}
export const packNativeBountyRows=(r:NativeBountyRows)=>JSON.stringify([
  r.schema,stable(r.quest),stable(r.escrow),stable(r.stock),stable(r.relation),stable(r.issuer),
]);

/** A private closure over the already assembled original connection. No
 * arbitrary SQL, path, savepoint, migration or warm-bag write is returned. */
export function createNativeBountyRead(c:SqlConnection,room:string,mainFile:()=>string|null|undefined,
    originalAttachment:()=>boolean) {
  const phase=(active:boolean)=>c.nativeTransactionStatusSupported===true&&c.isTransactionActive?.()===active;
  function schema(active:boolean):string|null{
    const file=mainFile();
    if(!originalAttachment()||!phase(active)||!file||file===':memory:'||
       c.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||
       c.get('PRAGMA writable_schema',[])?.writable_schema!==0||
       c.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0)return null;
    const attached=c.all('PRAGMA database_list',[]);
    if(attached.filter(r=>r.name==='main'&&r.file===file).length!==1||
       attached.some(r=>r.name!=='main'&&r.name!=='temp'))return null;
    if(c.get('SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE IN ('+inList+') OR tbl_name COLLATE NOCASE IN ('+
        inList+') LIMIT 1',[...TABLES,...TABLES])!==undefined)return null;
    if(c.get('SELECT 1 FROM main.sqlite_schema WHERE type=\'trigger\' AND tbl_name COLLATE NOCASE IN ('+inList+') LIMIT 1',
        [...TABLES])!==undefined)return null;
    const rows=c.all('SELECT name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE type=\'table\' '+
      'AND name COLLATE NOCASE IN ('+inList+') ORDER BY name COLLATE BINARY',[...TABLES]);
    if(rows.length!==TABLES.length||rows.some(r=>typeof r.name!=='string'||r.name!==r.tbl_name||
        !safe(r.rootpage,1)||!EXPECTED.has(r.name as typeof TABLES[number])||
        typeof r.sql!=='string'||
        r.sql.replace(/^CREATE TABLE IF NOT EXISTS /,'CREATE TABLE ')!==EXPECTED.get(r.name as typeof TABLES[number])))return null;
    return originalAttachment()&&phase(active)?JSON.stringify([file,room,...rows.map(r=>[r.name,r.rootpage,r.sql])]):null;
  }
  function inRoot(key:NativeBountyKey):NativeBountyRows|null{
    try{
      if(key.room!==room||!isKey(key))return null;
      const pin=schema(true);
      if(!pin)return null;
      const quest=copy(c.get('SELECT * FROM main.quests WHERE quest_id=?',[key.quest]));
      const escrow=copy(c.get('SELECT * FROM main.quest_escrow WHERE quest_id=?',[key.quest]));
      const stock=copy(c.get('SELECT * FROM main.npc_inventory WHERE npc_id=? AND item_id=?',[key.issuer,key.item]));
      const relation=copy(c.get('SELECT * FROM main.npc_relations WHERE npc_id=? AND target_id=?',[key.issuer,key.actor]));
      const issuer=copy(c.get('SELECT npc_id,room_id,stage FROM main.npcs WHERE npc_id=?',[key.issuer]));
      if(!quest||quest.quest_id!==key.quest||quest.room_id!==key.room||quest.source_type!=='NPC_DYNAMIC'||
         quest.accepted_by!==key.actor||quest.issuer_npc_id!==key.issuer||!issuer||
         issuer.npc_id!==key.issuer||issuer.room_id!==key.room||
         (escrow!==null&&(escrow.quest_id!==key.quest||escrow.npc_id!==key.issuer))||
         (stock!==null&&(stock.npc_id!==key.issuer||stock.item_id!==key.item||!safe(stock.count)))||
         (relation!==null&&(relation.npc_id!==key.issuer||relation.target_id!==key.actor||
           typeof relation.affinity!=='number'||!Number.isFinite(relation.affinity)||
           typeof relation.trust!=='number'||!Number.isFinite(relation.trust)))||
         schema(true)!==pin)return null;
      return Object.freeze({schema:pin,quest,escrow,stock,relation,issuer});
    }catch{return null;}
  }
  function read(key:NativeBountyKey,active:boolean):NativeBountyRows|null {
    try{
      if(active)return inRoot(key);
      if(!phase(false))return null;
      const snapshot=c.transaction(()=>inRoot(key));
      return phase(false)?snapshot:null;
    }catch{return null;}
  }
  /** Definite old outcome is rechecked under the actual local SQLite
   * writer barrier while the original player's in-process repair runs.
   * The barrier itself does not write or migrate any SQL.
   */
  function repairFence(key:NativeBountyKey,pre:string,repair:()=>void):boolean {
    let started=false;
    try{
      if(!phase(false))return false;
      const original=originalOrdinaryManagedSqlScope(c);
      if(original){
        const checked=original.root(()=>{
          const before=inRoot(key);
          if(!before||packNativeBountyRows(before)!==pre)return false;
          repair();
          const after=inRoot(key);
          if(!after||packNativeBountyRows(after)!==pre)throw Error('Native bounty old store moved during hot repair');
          return true;
        });
        return checked&&phase(false);
      }
      c.exec('BEGIN IMMEDIATE');
      started=true;
      const before=inRoot(key);
      if(!before||packNativeBountyRows(before)!==pre){
        c.exec('ROLLBACK');
        return false;
      }
      repair();
      const after=inRoot(key);
      if(!after||packNativeBountyRows(after)!==pre)throw Error('Native bounty old store moved during hot repair');
      c.exec('COMMIT');
      started=false;
      return phase(false);
    }catch{
      try{if(started&&phase(true))c.exec('ROLLBACK');}catch{/* Unknown remains held. */}
      return false;
    }
  }
  return Object.freeze({read,repairFence});
}
export type NativeBountyRead = ReturnType<typeof createNativeBountyRead>;
