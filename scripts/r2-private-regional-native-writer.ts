/** The original dedicated regional native write bounds. This module never
 * opens a file, chooses an owner, exposes a room, or schedules a frame.
 * The selected real host supplies its same raw native lifetime witness. */
import { readOriginalNodeSqliteNativeTransactionActive,SqliteDb,type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { type KeyParts,type Row,RoomStatus,PLAYER_EQUIPMENT_TABLE,STARTING_INVENTORY_TABLE,
  observePlayerLedger } from '../server/src/db/repo.ts';

const actorTables=new Set(['users','room_players',STARTING_INVENTORY_TABLE,PLAYER_EQUIPMENT_TABLE]);
const roomTables=new Set(['room_chunks','room_chunk_roofs','room_world_state','room_systems_state','room_runtime_state','room_events']);

/** Same actual native SQLite. Native RoomRuntime saves still own SQL
 * layout/grant/bytes. This adapter only narrows the owner-root write port. */
export class PrivateRegionalNativeWriter extends SqliteDb{
  private readonly actorId:string;
  private readonly roomId:string;
  private readonly check:(actor:boolean,active?:boolean)=>void;
  private readonly holdWrite:()=>void;
  private readonly knownDdl:(sql:string)=>Readonly<{version:number;name:string;checksum:string}>|null;
  private readonly diagnosticRegion:string;
  private pendingDdl:Readonly<{version:number;name:string;checksum:string}>|null=null;
  private readonly requireOriginalNativePhase:boolean;
  constructor(db:SqlConnection,actorId:string,roomId:string,check:(actor:boolean,active?:boolean)=>void,
      holdWrite:()=>void,knownDdl:(sql:string)=>Readonly<{version:number;name:string;checksum:string}>|null,diagnosticRegion:string,
      requireOriginalNativePhase=false){
    super(db);this.actorId=actorId;this.roomId=roomId;this.check=check;
    this.holdWrite=holdWrite;this.knownDdl=knownDdl;this.diagnosticRegion=diagnosticRegion;
    this.requireOriginalNativePhase=requireOriginalNativePhase;
  }
  private phaseOf(root:SqlConnection):boolean|undefined {
    if(!this.requireOriginalNativePhase)return root.isTransactionActive?.();
    const actual=readOriginalNodeSqliteNativeTransactionActive(root);
    if(actual===null||root.isTransactionActive?.()!==actual)throw Error('Original private native root phase is unconfirmed');
    return actual;
  }
  private assertSelectedPhase(root:SqlConnection,active:boolean):void {
    if(this.requireOriginalNativePhase&&this.phaseOf(root)!==active)throw Error('Original private native root phase changed');
  }
  override transaction<T>(fn:()=>T):T {
    try{
      const root=this.connection(),was=this.phaseOf(root);
      // Check before the legacy facade can open a new native savepoint.
      if(was!==true&&was!==false)throw Error('Unconfirmed private native transaction entry');
      const out=super.transaction(this.requireOriginalNativePhase?()=>{
        this.assertSelectedPhase(root,true);
        const value=fn();
        this.assertSelectedPhase(root,true);
        return value;
      }:fn);
      if(this.phaseOf(root)!==was)throw Error('Unconfirmed private native transaction exit');
      return out;
    }catch(error){this.holdWrite();throw error;}
  }
  override exec(sql:string):void {
    try{
      const root=this.connection(),active=this.phaseOf(root),entry=this.knownDdl(sql);
      if((active!==true&&active!==false)||!entry||this.pendingDdl!==null)
        throw Error('Unproved original private native DDL');
      this.check(false,active);
      const prior=root.get('SELECT version,name,checksum FROM main.schema_migrations WHERE version=?',[entry.version]);
      if(prior!==undefined&&(prior.version!==entry.version||prior.name!==entry.name||prior.checksum!==entry.checksum))
        throw Error('Unproved original private native migration registration');
      this.assertSelectedPhase(root,active);
      super.exec(sql);
      this.assertSelectedPhase(root,active);
      if(prior===undefined)this.pendingDdl=entry;
      else this.check(false,active);
    }catch(error){this.holdWrite();throw error;}
  }
  private apply<T>(table:string,row:Row,patch:Row|undefined,op:()=>T):T{
    try{return this.applyKnown(table,row,patch,op);}
    catch(error){this.holdWrite();throw error;}
  }
  private applyKnown<T>(table:string,row:Row,patch:Row|undefined,op:()=>T):T{
    const root=this.connection(),pending=this.pendingDdl;
    if(!actorTables.has(table)&&!roomTables.has(table)&&table!=='rooms'&&table!=='schema_migrations')
      throw Error('Unknown private regional native write table');
    if(pending!==null?(table!=='schema_migrations'||patch!==undefined||row.version!==pending.version||
        row.name!==pending.name||row.checksum!==pending.checksum||typeof row.applied_at!=='number'||
        !Number.isSafeInteger(row.applied_at)||row.applied_at<0):table==='schema_migrations')
      throw Error('Only the matching original native migration row may follow its DDL');
    const pinnedActor=actorTables.has(table);
    const subject=table==='users'?'id':'user_id';
    if(pinnedActor&&(row[subject]!==this.actorId||(table==='room_players'&&row.room_id!==this.roomId)||
        (patch&&(subject in patch||'room_id' in patch))))throw Error(`Wrong private ${this.diagnosticRegion} character write`);
    if(table==='rooms'&&(row.id!==this.roomId||patch?.id!==undefined||
        (patch?.status!==undefined&&patch.status!==RoomStatus.CLOSED)))
      throw Error('The joint Night Kiln must not appear in room listings');
    if(roomTables.has(table)&&(row.room_id!==this.roomId||patch?.room_id!==undefined))throw Error(`Wrong private ${this.diagnosticRegion} map write`);
    return this.transaction(()=>{
      this.check(pinnedActor);
      const hasBag=pinnedActor&&table==='users'&&(patch?.inventory_json!==undefined||row.inventory_json!==undefined);
      const before=hasBag?observePlayerLedger(this,this.actorId):undefined;
      if(before?.kind==='missing-user'||before?.kind==='unreadable'||before?.kind==='tolerated-empty'||
          before?.kind==='tolerated-positive')throw Error(`Unproved original private ${this.diagnosticRegion} bag before write`);
      this.assertSelectedPhase(root,true);
      const result=op();
      this.assertSelectedPhase(root,true);
      if(pending!==null){
        if(this.pendingDdl!==pending||root.get('SELECT changes() AS n',[])?.n!==1)
          throw Error('Unconfirmed original private native migration row');
        const actual=root.get('SELECT version,name,checksum FROM main.schema_migrations WHERE version=?',[pending.version]);
        if(actual?.version!==pending.version||actual.name!==pending.name||actual.checksum!==pending.checksum)
          throw Error('Unconfirmed native migration original readback');
        this.pendingDdl=null;
      }
      if(table==='rooms'&&(typeof result==='number'?result!==1:root.get('SELECT changes() AS n',[])?.n!==1))
        throw Error('The original native private room row write was not confirmed');
      if(pinnedActor){
        if(typeof result==='number'?result!==1:root.get('SELECT changes() AS n',[])?.n!==1)
          throw Error(`Private ${this.diagnosticRegion} native character write not confirmed`);
        if(before){
          const after=observePlayerLedger(this,this.actorId);
          if((after.kind!=='canonical-empty'&&after.kind!=='canonical-positive')||
              (before.ledger&&(!after.ledger||after.ledger.mainline<before.ledger.mainline||
               before.ledger.witness.some(w=>!after.ledger?.witness.includes(w))||
               Object.entries(before.ledger.quests).some(([q,n])=>(after.ledger?.quests[q]??0)<n))))
            throw Error(`Private ${this.diagnosticRegion} write lost original character proof`);
        }
      }
      this.check(pinnedActor);return result;
    });
  }
  override insert(t:string,r:Row){return this.apply(t,r,undefined,()=>super.insert(t,r));}
  override update(t:string,r:KeyParts,p:Row){return this.apply(t,r,p,()=>super.update(t,r,p));}
  override delete(t:string,r:KeyParts){
    if(t==='room_events'){
      // The original bounded retention loop supplies only its chosen id.
      // This dedicated store can delete strictly one event of this room.
      const id=r.id;
      if(Reflect.ownKeys(r).length!==1||!Object.hasOwn(r,'id')||typeof id!=='number'||
          !Number.isSafeInteger(id)||id<=0){
        this.holdWrite();throw Error('Invalid original private room event retention key');
      }
      const own={id,room_id:this.roomId};
      return this.apply(t,own,undefined,()=>{
        const removed=super.delete(t,own);
        if(removed!==1)throw Error('Original private room event retention was not confirmed');
        return removed;
      });
    }
    if(t==='rooms'||t==='users'){
      this.holdWrite();throw Error('No private host room or profile deletion');
    }
    return this.apply(t,r,undefined,()=>super.delete(t,r));
  }
}
