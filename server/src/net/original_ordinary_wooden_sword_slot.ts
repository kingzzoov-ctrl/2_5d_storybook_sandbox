/** Selected original owner #711 A count reference; never the old private
 * sword issue, custody or closed equipped_issue_* records. */
import { SqliteDb,isOriginalOwn711InstallingRaw,isOriginalOwn711SelectedRaw,isOriginalOwn711SelectedWriter,
  isOriginalOwn711TerminalRaw,ownsOriginalOwn711FileRoot,readOriginalNodeSqliteNativeTransactionActive,
  readOriginalOwn711MechanicsMode as readOriginalOwn711NativeAssetMode,type SqlConnection,type OriginalOrdinaryPlayWriterView } from '../db/driver.sqlite.ts';
import { observePlayerLedger,ordinaryFinaleTownNativeUsers,STARTING_INVENTORY_MIGRATION_VERSION,
  STARTING_INVENTORY_MIGRATION_NAME,STARTING_INVENTORY_VERSION,checksumOf,readStartingInventorySql } from '../db/repo.ts';
import { originalOrdinaryPlayWriterRoom,originalOrdinaryPlayWriterWorld } from './original_ordinary_play_writer_mount.ts';
import { originalOwn711Hand,originalOwn711Index,isOriginalOwn711MainhandReceipt,
  unavailableOriginalOwn711Mainhand,type OriginalOwn711Mainhand,type OriginalOwn711MainhandReceipt,
  type OriginalOwn711MainhandView } from '../../../shared/types/v1_original_own_711_mainhand.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

const slotTable='v1_original_own_711_mainhand_v1';
const receiptTable='v1_original_own_711_mainhand_receipt_v1';
export const ORIGINAL_OWN_711_SLOT_TABLE=slotTable;
export const ORIGINAL_OWN_711_RECEIPT_TABLE=receiptTable;
const slotDdl='CREATE TABLE '+slotTable+'('+
  "slot INTEGER PRIMARY KEY CHECK(slot=1),owner_id TEXT NOT NULL,"+
  "item_id INTEGER NOT NULL CHECK(item_id IN (0,711)),count_711 INTEGER NOT NULL CHECK(count_711>=0),"+
  "revision INTEGER NOT NULL CHECK(revision>=0),CHECK(item_id=0 OR count_711>0)) STRICT";
const receiptDdl='CREATE TABLE '+receiptTable+'('+
  "slot INTEGER PRIMARY KEY CHECK(slot=1),owner_id TEXT NOT NULL,ref TEXT NOT NULL,epoch TEXT NOT NULL,"+
  "op TEXT NOT NULL CHECK(op IN ('equip','unequip')),before_revision INTEGER NOT NULL CHECK(before_revision>=0),"+
  "after_revision INTEGER NOT NULL CHECK(after_revision=before_revision+1),count_711 INTEGER NOT NULL CHECK(count_711>0),"+
  "before_item INTEGER NOT NULL CHECK(before_item IN (0,711)),after_item INTEGER NOT NULL CHECK(after_item IN (0,711)),"+
  "CHECK((op='equip' AND before_item=0 AND after_item=711) OR (op='unequip' AND before_item=711 AND after_item=0))) STRICT";
const names=[slotTable,receiptTable] as const;
const tagged=(raw:SqlConnection)=>raw.all(
  'SELECT name,type,tbl_name,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',
  [...names,...names]);
const hasTemp=(raw:SqlConnection)=>raw.get(
  'SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?) LIMIT 1',
  [...names,...names])!==undefined;
function schema(raw:SqlConnection):boolean{
  if(raw.nativeTransactionStatusSupported!==true||hasTemp(raw)||
     raw.get('PRAGMA writable_schema',[])?.writable_schema!==0||
     raw.get('PRAGMA ignore_check_constraints',[])?.ignore_check_constraints!==0)return false;
  const objects=tagged(raw);
  return objects.length===2&&[slotDdl,receiptDdl].every((ddl,i)=>{
    const name=names[i];
    if(name===undefined)return false;
    const hit=objects.filter(o=>o.name===name&&o.tbl_name===name&&o.type==='table'&&o.sql===ddl);
    // Fixed local names, no caller-supplied identifier.
    const t=raw.all("PRAGMA main.table_list('"+name+"')",[]);
    return hit.length===1&&t.length===1&&t[0]?.schema==='main'&&t[0].name===name&&
      t[0].type==='table'&&t[0].strict===1;
  });
}
const stamp=(raw:SqlConnection)=>[raw.get('SELECT total_changes() AS n',[])?.n,
  raw.get('PRAGMA main.schema_version',[])?.schema_version,raw.get('PRAGMA main.data_version',[])?.data_version];
const sameStamp=(a:readonly unknown[],b:readonly unknown[])=>a.length===b.length&&a.every((v,i)=>v===b[i]);

export type OriginalOwn711SlotImage=Readonly<{
  itemId:OriginalOwn711Mainhand;count:number;revision:number;receipt:OriginalOwn711MainhandReceipt|null;word:string;
}>;
/** Exact physical table and single immutable current row. Pure read only:
 * it is intentionally not a selection/actor/business or terminal authority. */
export function readOriginalOwn711SlotImage(raw:SqlConnection,ownerId:string):OriginalOwn711SlotImage|null{
  try{
    if(typeof ownerId!=='string'||ownerId===''||!schema(raw))return null;
    const phase=readOriginalNodeSqliteNativeTransactionActive(raw),before=stamp(raw);
    if(typeof phase!=='boolean'||raw.isTransactionActive?.()!==phase||!before.every(originalOwn711Index))return null;
    const rows=raw.all('SELECT slot,owner_id,item_id,count_711,revision FROM main.'+slotTable+' LIMIT 2',[]);
    const row=rows[0];
    if(rows.length!==1||!row||row.slot!==1||row.owner_id!==ownerId||
       !originalOwn711Hand(row.item_id)||!originalOwn711Index(row.count_711)||!originalOwn711Index(row.revision)||
       (row.item_id===711&&row.count_711===0))return null;
    const remembered=raw.all('SELECT slot,owner_id,ref,epoch,op,before_revision,after_revision,count_711,before_item,after_item FROM main.'+
      receiptTable+' LIMIT 2',[]);
    if(remembered.length>1)return null;
    let receipt:OriginalOwn711MainhandReceipt|null=null;
    if(remembered.length===1){
      const r=remembered[0];
      if(!r||r.slot!==1||r.owner_id!==ownerId)return null;
      const image={ref:r.ref,epoch:r.epoch,op:r.op,beforeRevision:r.before_revision,afterRevision:r.after_revision,
        count:r.count_711,beforeMainhand:r.before_item,afterMainhand:r.after_item};
      if(!isOriginalOwn711MainhandReceipt(image)||image.afterRevision>row.revision||
         (image.afterRevision===row.revision&&(image.afterMainhand!==row.item_id||image.count!==row.count_711)))return null;
      receipt=Object.freeze(image);
    }
    // A later count-only edit can retain a real equip receipt, never invent
    // a current armed slot without its actual latest positive equip.
    if(row.item_id===711&&(!receipt||receipt.afterMainhand!==711))return null;
    if(row.revision===0&&(row.item_id!==0||row.count_711!==0||receipt!==null))return null;
    if(!schema(raw)||readOriginalNodeSqliteNativeTransactionActive(raw)!==phase||raw.isTransactionActive?.()!==phase||
       !sameStamp(before,stamp(raw)))return null;
    return Object.freeze({itemId:row.item_id,count:row.count_711,revision:row.revision,receipt,
      word:JSON.stringify([ownerId,row.item_id,row.count_711,row.revision,receipt])});
  }catch{return null;}
}
/** Called once in the real new selected physical install transaction. Old or
 * existing files cannot gain an empty replacement slot from this function. */
export function installOriginalOwn711Slot(raw:SqlConnection,ownerId:string):boolean{
  if(!isOriginalOwn711InstallingRaw(raw,ownerId,true))return false;
  if(readOriginalNodeSqliteNativeTransactionActive(raw)!==true||raw.isTransactionActive?.()!==true||
     tagged(raw).length!==0||hasTemp(raw))return false;
  raw.exec(slotDdl);raw.exec(receiptDdl);
  if(!isOriginalOwn711InstallingRaw(raw,ownerId,true)||!schema(raw)||
     raw.run('INSERT INTO main.'+slotTable+'(slot,owner_id,item_id,count_711,revision) VALUES(1,?,0,0,0)',[ownerId]).changes!==1)
    throw Error('Original selected #711 slot install not confirmed');
  const image=readOriginalOwn711SlotImage(raw,ownerId);
  if(!image||image.itemId!==0||image.count!==0||image.revision!==0||image.receipt!==null||
     !isOriginalOwn711InstallingRaw(raw,ownerId,true))throw Error('Original selected #711 initial slot image not confirmed');
  return true;
}

export type OriginalOwn711GrantAbsence='absent-v3'|'empty-v3';
type OriginalOwn711PresentGrantWord=`owned-v3:${string}`;
export type OriginalOwn711GrantWord=OriginalOwn711GrantAbsence|OriginalOwn711PresentGrantWord;
export type OriginalOwn711GrantState=
  | Readonly<{kind:'absent-v3';word:'absent-v3';grantedAt:null}>
  | Readonly<{kind:'empty-v3';word:'empty-v3';grantedAt:null}>
  | Readonly<{kind:'owned-v3';word:OriginalOwn711PresentGrantWord;grantedAt:number}>;
function originalOwn711GrantSchema(raw:SqlConnection):'absent-v3'|'installed-v3'|null{
  const schema=raw.all("SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE "+
    "name COLLATE NOCASE='user_starting_inventory' OR tbl_name COLLATE NOCASE='user_starting_inventory'",[]);
  const migrations=raw.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version=? LIMIT 2',
    [STARTING_INVENTORY_MIGRATION_VERSION]);
  if(schema.length===0&&migrations.length===0)return 'absent-v3';
  const ddl=readStartingInventorySql();
  const sql=ddl.replace(/\r\n/g,'\n').match(/^CREATE TABLE IF NOT EXISTS user_starting_inventory \(\n[\s\S]*?^\);/m)?.[0];
  if(!sql||schema.length!==2||
     !schema.some(r=>r.type==='table'&&r.name==='user_starting_inventory'&&r.tbl_name==='user_starting_inventory'&&
       typeof r.sql==='string'&&r.sql.replace(/\r\n/g,'\n')===sql.replace('CREATE TABLE IF NOT EXISTS ','CREATE TABLE ').slice(0,-1))||
     !schema.some(r=>r.type==='index'&&r.name==='sqlite_autoindex_user_starting_inventory_1'&&
       r.tbl_name==='user_starting_inventory'&&r.sql===null)||
     migrations.length!==1||migrations[0]?.version!==STARTING_INVENTORY_MIGRATION_VERSION||
     migrations[0].name!==STARTING_INVENTORY_MIGRATION_NAME||migrations[0].checksum!==checksumOf(ddl))return null;
  return 'installed-v3';
}
/** Original core no-grant read. Its exact absent versus installed-empty
 * semantics and its rejection of any existing row remain unchanged. */
export function readOriginalOwn711GrantAbsence(raw:SqlConnection,actor:string):OriginalOwn711GrantAbsence|null{
  try{
    if(typeof actor!=='string'||actor==='')return null;
    const original=originalOwn711GrantSchema(raw);
    if(original!=='installed-v3')return original;
    return raw.get('SELECT 1 FROM main.user_starting_inventory LIMIT 1',[])===undefined?'empty-v3':null;
  }catch{return null;}
}
/** Pure native observation; a positive original row is not proof of a
 * selected file or release to change assets. No tolerant fallback is used. */
export function readOriginalOwn711GrantState(raw:SqlConnection,actor:string):OriginalOwn711GrantState|null{
  try{
    if(typeof actor!=='string'||actor==='')return null;
    const phase=readOriginalNodeSqliteNativeTransactionActive(raw),before=stamp(raw);
    if(typeof phase!=='boolean'||raw.isTransactionActive?.()!==phase||!before.every(originalOwn711Index))return null;
    const selected=originalOwn711GrantSchema(raw);
    const current=()=>originalOwn711GrantSchema(raw)===selected&&
      readOriginalNodeSqliteNativeTransactionActive(raw)===phase&&raw.isTransactionActive?.()===phase&&
      sameStamp(before,stamp(raw));
    if(selected==='absent-v3')
      return current()?Object.freeze({kind:'absent-v3',word:'absent-v3',grantedAt:null}):null;
    if(selected!=='installed-v3')return null;
    const rows=raw.all('SELECT user_id,version,granted_at FROM main.user_starting_inventory LIMIT 2',[]),row=rows[0];
    if(rows.length===0)
      return current()?Object.freeze({kind:'empty-v3',word:'empty-v3',grantedAt:null}):null;
    if(rows.length!==1||!row||row.user_id!==actor||STARTING_INVENTORY_VERSION!==1||
       row.version!==STARTING_INVENTORY_VERSION||!originalOwn711Index(row.granted_at)||!current())return null;
    const grantedAt=row.granted_at;
    const word:OriginalOwn711PresentGrantWord=`owned-v3:${JSON.stringify([actor,STARTING_INVENTORY_VERSION,grantedAt])}`;
    return Object.freeze({kind:'owned-v3',word,grantedAt});
  }catch{return null;}
}
/** Only live or persisted terminal selected assets. The separately selected
 * fresh acquisition preload sees 'empty-v3' through its own native
 * initial-owner proof; it cannot use this steady read before the grant. */
export function readOriginalOwn711SelectedGrantWord(raw:SqlConnection,actor:string,
    phase:'live'|'terminal',inside:boolean):OriginalOwn711GrantWord|null{
  try{
    const mode=readOriginalOwn711NativeAssetMode(raw,actor,phase,inside);
    if(mode===null)return null;
    let word:OriginalOwn711GrantWord|null;
    if(mode==='mainhand-core')word=readOriginalOwn711GrantAbsence(raw,actor);
    else if(mode==='original-acquisition-v1'){
      const proof=readOriginalOwn711GrantState(raw,actor);
      word=proof?.kind==='owned-v3'?proof.word:null;
    }else return null;
    return word!==null&&readOriginalOwn711NativeAssetMode(raw,actor,phase,inside)===mode?word:null;
  }catch{return null;}
}

type Phase='idle'|'active';
/** Full original canonical bag bytes and count. This pure internal reader
 * does not mint a selected writer, physical owner or cold session. */
function canonicalNativeBag(db:SqliteDb,raw:SqlConnection,file:string,actor:string,active:boolean,filePhase:'live'|'terminal'){
  try{
    const grant=readOriginalOwn711SelectedGrantWord(raw,actor,filePhase,active);
    if(grant===null)return null;
    const current=()=>Object.getPrototypeOf(db)===SqliteDb.prototype&&
      db.get===SqliteDb.prototype.get&&db.connection===SqliteDb.prototype.connection&&
      SqliteDb.prototype.connection.call(db)===raw&&readOriginalNodeSqliteNativeTransactionActive(raw)===active&&
      raw.isTransactionActive?.()===active&&ordinaryFinaleTownNativeUsers(raw,file,active)&&
      readOriginalOwn711SelectedGrantWord(raw,actor,filePhase,active)===grant;
    if(!current())return null;
    const first=raw.all('SELECT id,inventory_json FROM main.users LIMIT 2',[]),row=first[0];
    if(first.length!==1||!row||row.id!==actor||typeof row.inventory_json!=='string')return null;
    const read=observePlayerLedger(db,actor),later=raw.all(
      'SELECT id,inventory_json FROM main.users LIMIT 2',[]);
    if((read.kind!=='canonical-positive'&&read.kind!=='canonical-empty')||!read.ledger||read.ledger.drift||
       !originalOwn711Index(read.ledger.total)||later.length!==1||later[0]?.id!==actor||
       later[0].inventory_json!==row.inventory_json||!current())return null;
    const count=read.ledger.counts.get(711)??0;
    if(!originalOwn711Index(count))return null;
    return Object.freeze({raw:row.inventory_json,counts:read.ledger.counts,total:read.ledger.total,count,grant});
  }catch{return null;}
}
/** Actual selected native ordinary writer only, no missing/legacy zero or
 * display-only inventory fallback. */
export function readOriginalOwn711CanonicalBag(room:RoomRuntime,actor:string,phase:Phase){
  try{
    const root=originalOrdinaryPlayWriterRoom(room);
    if(!root||root.writer.ownerId!==actor||!isOriginalOwn711SelectedWriter(root.writer,root.raw,phase))return null;
    const bag=canonicalNativeBag(root.db,root.raw,root.writer.mainFile,actor,phase==='active','live');
    return bag&&isOriginalOwn711SelectedWriter(root.writer,root.raw,phase)?bag:null;
  }catch{return null;}
}
/** The same actual private native terminal root issues this read-only
 * proof, not a caller-provided boolean. Capture uses the live selected
 * writer. Cold read/resume uses the genuine terminal marker and the
 * same active token; it does not materialize a body or issue a lease.
 * Host binds the separately proven canonical player/world/body sections. */
export function readOriginalOwn711TerminalSlotSection(db:SqliteDb,raw:SqlConnection,ownerId:string,
    token:object,operation:'capture'|'resume',writer?:OriginalOrdinaryPlayWriterView):string|null{
  try{
    const current=()=>ownsOriginalOwn711FileRoot(token,raw,operation)&&
      readOriginalNodeSqliteNativeTransactionActive(raw)===true&&raw.isTransactionActive?.()===true&&
      (operation==='capture'?!!writer&&writer.ownerId===ownerId&&isOriginalOwn711SelectedWriter(writer,raw,'active'):
        operation==='resume'&&writer===undefined&&isOriginalOwn711TerminalRaw(raw,ownerId,true));
    if(!current())return null;
    const mains=raw.all('PRAGMA database_list',[]).filter(r=>r.seq===0&&r.name==='main');
    const file=mains[0]?.file;
    if(mains.length!==1||typeof file!=='string'||file===''||(writer&&writer.mainFile!==file))return null;
    const phase=operation==='capture'?'live':'terminal';
    const slot=readOriginalOwn711SlotImage(raw,ownerId),bag=canonicalNativeBag(db,raw,file,ownerId,true,phase);
    if(!slot||!bag||slot.count!==bag.count||!current())return null;
    const actual=readOriginalOwn711SlotImage(raw,ownerId),again=canonicalNativeBag(db,raw,file,ownerId,true,phase);
    return actual?.word===slot.word&&!!again&&again.raw===bag.raw&&again.grant===bag.grant&&current()?
      JSON.stringify([slot.word,bag.grant]):null;
  }catch{return null;}
}
function sameBag(hot:Readonly<{counts:ReadonlyMap<number,number>;total:number}>,
    cold:Readonly<{counts:ReadonlyMap<number,number>;total:number}>):boolean{
  return hot.total===cold.total&&hot.counts.size===cold.counts.size&&
    [...hot.counts].every(([id,count])=>originalOwn711Index(id)&&id>0&&originalOwn711Index(count)&&count>0&&
      cold.counts.get(id)===count);
}
/** A true already seated actual owner. Separate carrier/accepted action
 * authority is mandatory for a writer, not derived from this read. */
export function pinOriginalOwn711SeatedSlot(room:RoomRuntime,actor:string){
  try{
    const root=originalOrdinaryPlayWriterRoom(room);
    if(!root||root.room!==room||root.writer.ownerId!==actor||!isOriginalOwn711SelectedWriter(root.writer,root.raw,'idle')||
       originalOrdinaryPlayWriterWorld(root.world)!==root||room.members.size!==1||root.world.playerCount!==1)return null;
    const {world,raw,writer,state}=root,member=room.members.get(actor),physics=world.physics,
      body=physics.bodies.get(actor),frame=world.frame,tick=state.meta.tick;
    if(!member?.connected||member.userId!==actor||!body||body.id!==actor||
       ![body.x,body.y,body.z].every(Number.isFinite)||!originalOwn711Index(frame)||!originalOwn711Index(tick))return null;
    const pose=Object.freeze({x:body.x,y:body.y,z:body.z});
    const pinHot=room.pinOriginalOwn711HotBag;
    if(Object.getPrototypeOf(room)?.pinOriginalOwn711HotBag!==pinHot)return null;
    const hot=pinHot.call(room,actor);
    if(!hot)return null;
    const current=(phase:Phase)=>{
      try{
        return originalOrdinaryPlayWriterRoom(room)===root&&originalOrdinaryPlayWriterWorld(world)===root&&
          room.worldSaveHost===world&&room.state===state&&room.id==='play'&&world.roomId==='play'&&
          room.pinOriginalOwn711HotBag===pinHot&&Object.getPrototypeOf(room)?.pinOriginalOwn711HotBag===pinHot&&
          room.members.size===1&&room.members.get(actor)===member&&member.connected&&world.playerCount===1&&
          world.frame===frame&&state.meta.tick===tick&&world.physics===physics&&physics.bodies.get(actor)===body&&
          body.id===actor&&body.x===pose.x&&body.y===pose.y&&body.z===pose.z&&
          isOriginalOwn711SelectedWriter(writer,raw,phase)&&hot.current(phase)&&
          isOriginalOwn711SelectedWriter(writer,raw,phase);
      }catch{return false;}
    };
    const read=(phase:Phase)=>{
      if(!current(phase))return null;
      const cold=readOriginalOwn711CanonicalBag(room,actor,phase),image=readOriginalOwn711SlotImage(raw,actor);
      if(!cold||!image||cold.count!==image.count||!sameBag(hot,cold)||!current(phase))return null;
      const meta=readOriginalOwn711CanonicalBag(room,actor,phase),now=readOriginalOwn711SlotImage(raw,actor);
      return !!meta&&meta.raw===cold.raw&&meta.grant===cold.grant&&now?.word===image.word&&current(phase)?{cold,image}:null;
    };
    const initial=read('idle');
    return initial?Object.freeze({root,member,body,frame,tick,hot,current,read,initial}):null;
  }catch{return null;}
}
export function readOriginalOwn711MainhandView(room:RoomRuntime,actor:string,offers:boolean):OriginalOwn711MainhandView{
  const p=pinOriginalOwn711SeatedSlot(room,actor);
  if(!p)return unavailableOriginalOwn711Mainhand();
  try{
    const image=p.initial.image,v=p.root.world.vitalsOf(actor);
    // Even a read with no offers needs the actual same current native
    // owner, body/frame, full canonical bag/slot and no-grant proof after
    // reading vitals. Disabling a button is not a stale-slot receipt.
    const now=p.read('idle');
    if(!now||now.image.word!==image.word||now.cold.raw!==p.initial.cold.raw||
       now.cold.grant!==p.initial.cold.grant||!p.current('idle'))return unavailableOriginalOwn711Mainhand();
    const live=offers&&!!v&&v.downed===false&&Number.isFinite(v.hp)&&v.hp>0;
    return Object.freeze({kind:'known',frame:p.frame,tick:p.tick,mainhand:image.itemId,count:image.count,revision:image.revision,
      canEquip:live&&image.itemId===0&&image.count>0&&image.revision<Number.MAX_SAFE_INTEGER,
      canUnequip:live&&image.itemId===711&&image.revision<Number.MAX_SAFE_INTEGER});
  }catch{return unavailableOriginalOwn711Mainhand();}
}
/** Negative selected-routing fence, retained while the actual native file
 * is held or its current proof is lost. No equipment or write grant. */
export function isOriginalOwn711WorldSelected(world:WorldSim):boolean{
  const root=originalOrdinaryPlayWriterWorld(world);
  return root!==null&&isOriginalOwn711SelectedRaw(root.raw);
}
/** Actual selected World read only. Downed owner still owns a confirmed
 * slot; attack rights use their own old health/control/source gates. No
 * legacy wearing array is changed or accepted as evidence here. */
export function readOriginalOwn711WorldSlot(world:WorldSim,actor:string):'unselected'|0|711|null{
  try{
    const root=originalOrdinaryPlayWriterWorld(world);
    if(!root||!isOriginalOwn711SelectedRaw(root.raw))return 'unselected';
    if(root.writer.ownerId!==actor)return null;
    const p=pinOriginalOwn711SeatedSlot(root.room,actor);
    return p&&p.root===root&&p.root.world===world?p.initial.image.itemId:null;
  }catch{return null;}
}
