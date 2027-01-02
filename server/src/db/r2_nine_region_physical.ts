/** Selected private physical Node SQLite file. No ordinary/default opener. */
import {createHash} from 'node:crypto';
import {closeSync,constants as fs,fstatSync,lstatSync,openSync,realpathSync,unlinkSync} from 'node:fs';
import {basename,dirname,isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Buffer} from 'node:buffer';
import {RECOMMENDED_PRAGMAS,R2_PRIVATE_REGIONAL_WORKSHOP_MARKER,SqliteDb,type SqlConnection} from './driver.sqlite.ts';
import {readNineSelection,type NineSelection} from '../net/r2_nine_region_selection.ts';
import {NINE_FILE_BASENAME,NINE_FORMAT,nineDigest,parseNineTerminalReceipt,type NineScope} from './r2_nine_region_contract.ts';

export const NINE_REGIONAL_MARKER=R2_PRIVATE_REGIONAL_WORKSHOP_MARKER;
export const NINE_STATE_TABLE='r2_nine_region_mainline_root_v1';
export const NINE_STATE_DDL='CREATE TABLE '+NINE_STATE_TABLE+
  ' (slot INTEGER PRIMARY KEY CHECK(slot=1), format TEXT NOT NULL, scope_json TEXT NOT NULL, physical_digest TEXT NOT NULL,'+
  " state TEXT NOT NULL CHECK(state IN ('live','terminal')), boot INTEGER NOT NULL CHECK(boot>=0), image TEXT NOT NULL, image_seal TEXT NOT NULL, terminal TEXT) STRICT";
export const NINE_REGIONAL_DDL='CREATE TABLE '+NINE_REGIONAL_MARKER+
  ' (singleton INTEGER PRIMARY KEY CHECK(singleton=1), map_version TEXT NOT NULL) STRICT';
export const hashNine=(value:string)=>createHash('sha256').update(value,'utf8').digest('hex');
type Mode='readonly'|'install'|'write';
type NativeParameters=Parameters<SqlConnection['run']>[1];
type NativeStatement={
  all(...args:NativeParameters):Record<string,unknown>[];
  get(...args:NativeParameters):Record<string,unknown>|undefined;
  run(...args:NativeParameters):{changes:number;lastInsertRowid:number|bigint};
};
type Native={
  readonly isTransaction?:boolean;
  readonly isOpen?:boolean;
  location(dbName?:string):string|null;
  exec(sql:string):void;
  prepare(sql:string):NativeStatement;
  close():void;
  setAuthorizer(cb:(action:number,a:string|null,b:string|null,db:string|null,trigger:string|null)=>number):void;
};
type SqliteBuiltin={DatabaseSync:new(file:string,opts?:{open?:boolean;readOnly?:boolean;allowExtension?:boolean})=>Native;
  constants:Record<string,number>};
type NineOpen=Readonly<{path:string;mode:'create'|'reopen';scope:NineScope;scopeText:string;
  previousChecksum:string|null;previousPhysical:string|null;
  ownerCurrent():boolean;beforeTouch():boolean;markTouched():boolean}>;
type NinePhysical=Readonly<{db:SqliteDb;raw:SqlConnection;physicalDigest:string;phase():boolean|null;
  current():boolean;hold():void;close():boolean;
  run<T>(mode:'install'|'write',work:()=>T):Readonly<{decision:'committed';value:T}|{decision:'rolled-back'|'unknown'}>;
  rootWrite<T>(work:()=>T):T}>;
const leases=new Map<string,object>();
const codeKeys=['SQLITE_OK','SQLITE_DENY','SQLITE_SELECT','SQLITE_READ','SQLITE_INSERT','SQLITE_UPDATE','SQLITE_DELETE',
  'SQLITE_CREATE_TABLE','SQLITE_CREATE_INDEX','SQLITE_CREATE_VIEW','SQLITE_CREATE_TRIGGER','SQLITE_PRAGMA','SQLITE_TRANSACTION',
  'SQLITE_SAVEPOINT','SQLITE_FUNCTION','SQLITE_RECURSIVE'] as const;
const safeName=(v:unknown):v is string=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,95}$/.test(v);
const bigintEq=(a:{dev:bigint;ino:bigint},b:{dev:bigint;ino:bigint})=>a.ino!==0n&&a.ino===b.ino&&a.dev===b.dev;
/** The actual filesystem lock is independent of JavaScript membership. A crash
 * does not silently release an unsealed file to the next process. No automatic
 * stale-lock recovery; never remove another process's or an unknown lock. */
export function openNinePhysical(selection:NineSelection,input:NineOpen,dataTables:ReadonlySet<string>,
    installNames:ReadonlySet<string>):NinePhysical|null{
  const selected=readNineSelection(selection);
  if(!selected||!selected.validBeforeTouch()||!selected.ownerCurrent()||selected.path!==input.path||
    selected.mode!==input.mode||selected.ownerId!==input.scope.ownerId||selected.scope!==input.scope.scope||
    selected.bindingDigest!==input.scope.bindingDigest||selected.worldSaveId!==input.scope.worldSaveId||
    selected.saveEpoch!==input.scope.saveEpoch)return null;
  const e=process.getBuiltinModule('node:sqlite') as unknown as SqliteBuiltin|undefined;
  if(!e||!codeKeys.every(k=>Number.isInteger(e.constants?.[k]))||!e.DatabaseSync?.prototype||
    typeof process.getuid!=='function'||process.platform==='win32'||!Number.isInteger(fs.O_NOFOLLOW)||fs.O_NOFOLLOW===0||
    !isAbsolute(input.path)||basename(input.path)!==NINE_FILE_BASENAME||!input.beforeTouch()||
    [...dataTables,...installNames].some(n=>!safeName(n)))return null;
  const C=e.constants,p=input.path,parent=dirname(p),lock=p+'.writer';
  if(leases.has(p))return null;
  let native:Native|null=null,fd:number|null=null,lockFD:number|null=null;
  let lockId:{dev:bigint;ino:bigint}|null=null,touched=false,ready=false,held=false,closed=false;
  const token=Object.freeze({});
  leases.set(p,token);
  const closeInitial=()=>{
    try{native?.close();}catch{held=true;}
    try{if(fd!==null)closeSync(fd);}catch{held=true;}
    try{if(lockFD!==null)closeSync(lockFD);}catch{held=true;}
    if(!touched&&!held&&lockId)try{
      const l=lstatSync(lock,{bigint:true});if(l.dev===lockId.dev&&l.ino===lockId.ino)unlinkSync(lock);
    }catch{/* unknown lock is not touched */}
    if(!touched&&!held&&leases.get(p)===token)leases.delete(p);
  };
  try{
    const uid=BigInt(process.getuid()),p0=lstatSync(parent,{bigint:true});
    const dir=()=>{const x=lstatSync(parent,{bigint:true});return bigintEq(p0,x)&&x.isDirectory()&&x.uid===uid&&(x.mode&0o077n)===0n;};
    const clean=()=>['-wal','-shm','-journal'].every(s=>lstatSync(p+s,{throwIfNoEntry:false})===undefined);
    if(join(realpathSync(parent),basename(p))!==p||!dir()||!clean())throw Error('noncanonical native nine-region path');
    lockFD=openSync(lock,fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
    const key=fstatSync(lockFD,{bigint:true});lockId=key;
    const locked=()=>{
      if(lockFD===null||leases.get(p)!==token)return false;
      const x=lstatSync(lock,{bigint:true}),f=fstatSync(lockFD,{bigint:true});
      return bigintEq(key,x)&&bigintEq(key,f)&&x.isFile()&&x.uid===uid&&x.nlink===1n&&(x.mode&0o077n)===0n;
    };
    if(!dir()||!locked()||!input.beforeTouch())throw Error('selected file lease was displaced');
    if(input.mode==='create'){
      if(lstatSync(p,{throwIfNoEntry:false})!==undefined||!input.markTouched())throw Error('fresh nine-region file is not vacant');
      touched=true;
      fd=openSync(p,fs.O_RDWR|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
    }else fd=openSync(p,fs.O_RDWR|fs.O_NOFOLLOW);
    const id=fstatSync(fd,{bigint:true}),fileFD=fd;
    const identity=()=>{
      try{
        if(!dir()||!locked()||realpathSync(p)!==p)return false;
        const x=lstatSync(p,{bigint:true});const y=fstatSync(fileFD,{bigint:true});
        return bigintEq(id,x)&&bigintEq(id,y)&&x.isFile()&&x.uid===uid&&x.nlink===1n&&(x.mode&0o077n)===0n;
      }catch{return false;}
    };
    if(!identity()||!clean())throw Error('unknown physical nine-region file');
    const physicalDigest=hashNine(JSON.stringify([NINE_FORMAT,input.scopeText,String(id.dev),String(id.ino)]));
    if(input.mode==='reopen'&&(physicalDigest!==input.previousPhysical||!nineDigest(input.previousChecksum)))
      throw Error('selected cold file is not the acknowledged inode');
    const uri=(access:'ro'|'rw')=>{
      const u=pathToFileURL(p);
      if(u.hostname!=='')throw Error('selected native file cannot be a network URL');
      u.searchParams.set('mode',access);
      return u.href;
    };
    const proto=e.DatabaseSync.prototype,loc=Object.getOwnPropertyDescriptor(proto,'location')?.value;
    const authorizer=Object.getOwnPropertyDescriptor(proto,'setAuthorizer')?.value;
    if(typeof loc!=='function'||typeof authorizer!=='function')throw Error('native selected file capability absent');
    const acknowledgedTerminal=(candidate:Native)=>{
      if(Object.getPrototypeOf(candidate)!==proto||Reflect.apply(loc,candidate,['main'])!==p||!identity()||!clean())return false;
      const schema=candidate.prepare("SELECT type,tbl_name,sql,rootpage FROM main.sqlite_schema WHERE name=?").get(NINE_STATE_TABLE);
      if(!schema||schema.type!=='table'||schema.tbl_name!==NINE_STATE_TABLE||schema.sql!==NINE_STATE_DDL||
        typeof schema.rootpage!=='number'||schema.rootpage<=0)return false;
      const known=candidate.prepare('SELECT format,scope_json,physical_digest,state,terminal FROM main.'+NINE_STATE_TABLE+' WHERE slot=1').get();
      if(!known||known.format!==NINE_FORMAT||known.scope_json!==input.scopeText||known.physical_digest!==physicalDigest||
        known.state!=='terminal'||typeof known.terminal!=='string'||known.terminal.length>64_000)return false;
      const terminal=parseNineTerminalReceipt(JSON.parse(known.terminal));
      return !!terminal&&JSON.stringify(terminal)===known.terminal&&terminal.terminalChecksum===input.previousChecksum&&
        terminal.physicalDigest===physicalDigest&&terminal.installation===input.scope.installation&&
        terminal.worldSaveId===input.scope.worldSaveId&&terminal.saveEpoch===input.scope.saveEpoch;
    };
    if(input.mode==='reopen'){
      // First prove the exact acknowledged terminal on a read-only native
      // handle, never allowing SQLite to create a replacement file.
      const reader=new e.DatabaseSync(uri('ro'),{readOnly:true,allowExtension:false});
      native=reader;
      const openReader=Object.getOwnPropertyDescriptor(reader,'isOpen')?.get;
      if(typeof openReader!=='function'||Reflect.apply(openReader,reader,[])!==true||!acknowledgedTerminal(reader))
        throw Error('unacknowledged terminal header');
      reader.close();
      if(Reflect.apply(openReader,reader,[])!==false)throw Error('terminal reader close unconfirmed');
      native=null;
      if(!identity()||!clean()||!input.beforeTouch()||!input.markTouched())throw Error('selected terminal file was displaced');
      touched=true;
    }
    // Only this exact existing inode may be opened, including a new file
    // already created exclusively above. Never use SQLite's create mode.
    const n=new e.DatabaseSync(uri('rw'),{allowExtension:false});native=n;
    const desc=Object.getOwnPropertyDescriptor(n,'isTransaction'),
      open=Object.getOwnPropertyDescriptor(n,'isOpen')?.get,txn=desc?.get;
    if(Object.getPrototypeOf(n)!==proto||typeof open!=='function'||typeof txn!=='function'||
      Reflect.apply(open,n,[])!==true||Reflect.apply(txn,n,[])!==false||
      Reflect.apply(loc,n,['main'])!==p||!identity())throw Error('native selected file capability absent');
    if(input.mode==='reopen'&&!acknowledgedTerminal(n))throw Error('acknowledged terminal changed before native writer open');
    let mode:Mode='readonly',controls=0,marker=0,constructing=true,depth=0;
    const phase=():boolean|null=>{
      try{
        if(closed||Object.getPrototypeOf(n)!==proto||Object.getOwnPropertyDescriptor(n,'isTransaction')?.get!==txn||
          Object.getOwnPropertyDescriptor(n,'isOpen')?.get!==open||Reflect.apply(open,n,[])!==true)return null;
        const t:unknown=Reflect.apply(txn,n,[]);return typeof t==='boolean'?t:null;
      }catch{return null;}
    };
    const current=()=>!held&&!closed&&identity()&&readNineSelection(selection)===selected&&selected.ownerCurrent()&&
      input.ownerCurrent()&&Reflect.apply(loc,n,['main'])===p&&phase()!==null;
    const control=(statement:string)=>{
      controls++;
      try{n.exec(statement);}finally{controls--;}
    };
    const safeFunctions=new Set(['count','total_changes','coalesce','ifnull','nullif','length','typeof','hex','lower','upper','min','max','round','sum',
      'printf','strftime','abs','substr','replace','instr','like','json','json_object','json_extract','json_valid','json_type','unicode','char']);
    const readPragmas=new Set(['database_list','foreign_keys','locking_mode','journal_mode','synchronous','data_version','schema_version',
      'table_info','table_xinfo','index_list','index_info','index_xinfo','table_list','quick_check','integrity_check','foreign_key_check']);
    const safeRead=new Set(['sqlite_master','sqlite_schema','sqlite_sequence',...dataTables,...installNames]);
    n.setAuthorizer((action,a,b,database,trigger)=>{
      if(database!==null&&database!=='main')return C.SQLITE_DENY;
      if(action===C.SQLITE_SELECT||action===C.SQLITE_RECURSIVE)return C.SQLITE_OK;
      if(action===C.SQLITE_READ)return a!==null&&safeRead.has(a.toLowerCase())?C.SQLITE_OK:C.SQLITE_DENY;
      if(action===C.SQLITE_FUNCTION)return typeof b==='string'&&safeFunctions.has(b.toLowerCase())?C.SQLITE_OK:C.SQLITE_DENY;
      if(action===C.SQLITE_PRAGMA)return a!==null&&(constructing&&controls>0||readPragmas.has(a)&&
        (b===null||['table_info','table_xinfo','index_list','index_info','index_xinfo'].includes(a)&&b!==null&&safeRead.has(b)))?C.SQLITE_OK:C.SQLITE_DENY;
      if(action===C.SQLITE_TRANSACTION||action===C.SQLITE_SAVEPOINT)return controls>0?C.SQLITE_OK:C.SQLITE_DENY;
      if(action===C.SQLITE_CREATE_TABLE||action===C.SQLITE_CREATE_INDEX||action===C.SQLITE_CREATE_VIEW||action===C.SQLITE_CREATE_TRIGGER)
        return mode==='install'&&phase()===true&&typeof a==='string'&&
          (installNames.has(a)||a==='sqlite_sequence'||a.startsWith('sqlite_autoindex_')&&typeof b==='string'&&installNames.has(b))?C.SQLITE_OK:C.SQLITE_DENY;
      if(action===C.SQLITE_INSERT||action===C.SQLITE_UPDATE||action===C.SQLITE_DELETE){
        if(mode==='readonly'||phase()!==true||!a||trigger!==null&&!installNames.has(trigger))return C.SQLITE_DENY;
        if(a===NINE_STATE_TABLE)return marker===1&&action!==C.SQLITE_DELETE?C.SQLITE_OK:C.SQLITE_DENY;
        if(a===NINE_REGIONAL_MARKER)return mode==='install'&&marker===1&&action===C.SQLITE_INSERT?C.SQLITE_OK:C.SQLITE_DENY;
        if(['sqlite_master','sqlite_schema','sqlite_sequence'].includes(a))return mode==='install'||a==='sqlite_sequence'?C.SQLITE_OK:C.SQLITE_DENY;
        return dataTables.has(a)?C.SQLITE_OK:C.SQLITE_DENY;
      }
      return C.SQLITE_DENY;
    });
    const assertCurrent=()=>{if(!current())throw Error('selected native nine-region lease is not current');};
    const raw:SqlConnection=Object.freeze({
      exec(sql:string){
        if(constructing&&RECOMMENDED_PRAGMAS.includes(sql))return;
        assertCurrent();n.exec(sql);
      },
      all(sql:string,params:NativeParameters){assertCurrent();return n.prepare(sql).all(...params);},
      get(sql:string,params:NativeParameters){assertCurrent();return n.prepare(sql).get(...params);},
      run(sql:string,params:NativeParameters){assertCurrent();return n.prepare(sql).run(...params);},
      nativeTransactionStatusSupported:true,
      isTransactionActive(){return phase()===true;},
      transaction<T>(work:()=>T):T{
        assertCurrent();
        if(mode==='readonly'||phase()!==true)throw Error('nested native transaction requires its selected file root');
        const tag='nine_sp_'+ ++depth;
        try{
          control('SAVEPOINT '+tag);
          const value=work();
          if(!current()||phase()!==true)throw Error('selected native savepoint was lost');
          control('RELEASE '+tag);
          return value;
        }catch(err){
          try{control('ROLLBACK TO '+tag);control('RELEASE '+tag);}catch{held=true;}
          throw err;
        }finally{depth--;}
      },
      close(){throw Error('selected nine-region requires confirmed native terminal close');},
    });
    const db=new SqliteDb(raw);
    for(const pragma of ['PRAGMA main.journal_mode=DELETE','PRAGMA main.synchronous=FULL','PRAGMA foreign_keys=ON',
      'PRAGMA main.locking_mode=EXCLUSIVE','PRAGMA busy_timeout=5000','PRAGMA temp_store=MEMORY','PRAGMA main.cache_size=-16000'])
      control(pragma);
    constructing=false;
    if(!current()||phase()!==false||typeof raw.get('PRAGMA main.journal_mode',[])?.journal_mode!=='string'||
      String(raw.get('PRAGMA main.journal_mode',[])?.journal_mode).toLowerCase()!=='delete'||
      raw.get('PRAGMA foreign_keys',[])?.foreign_keys!==1||raw.get('PRAGMA main.synchronous',[])?.synchronous!==2||
      String(raw.get('PRAGMA main.locking_mode',[])?.locking_mode).toLowerCase()!=='exclusive')throw Error('native SQLite durability policy unavailable');
    const access:NinePhysical=Object.freeze({db,raw,physicalDigest,phase,current,
      hold(){held=true;},
      rootWrite<T>(work:()=>T):T{
        if(mode==='readonly'||!current()||phase()!==true||marker!==0)throw Error('selected root row grant absent');
        marker=1;try{return work();}finally{marker=0;}
      },
      run<T>(wanted:'install'|'write',work:()=>T){
        if(mode!=='readonly'||phase()!==false||!current()||wanted==='install'&&input.mode!=='create')
          return Object.freeze({decision:'rolled-back'} as const);
        let entered=false,commitTried=false;
        mode=wanted;
        try{
          control('BEGIN IMMEDIATE');
          if(phase()!==true||!current())throw Error('selected own root did not begin');
          entered=true;
          const value=work();
          if(!current()||phase()!==true||depth!==0)throw Error('selected own root changed inside operation');
          commitTried=true;control('COMMIT');
          if(!current()||phase()!==false)throw Error('selected own root commit unconfirmed');
          return Object.freeze({decision:'committed',value} as const);
        }catch{
          const t=phase();
          let back=!entered&&!commitTried&&t===false;
          if(t===true)try{control('ROLLBACK');back=!commitTried&&phase()===false;}catch{/* ambiguous native state */}
          if(!back)held=true;
          return Object.freeze({decision:back?'rolled-back':'unknown'} as const);
        }finally{mode='readonly';}
      },
      close(){
        if(mode!=='readonly'||phase()!==false||!current())return false;
        try{
          n.close();
          if(Reflect.apply(open,n,[])!==false||!identity()||!clean())return false;
          closed=true;
          closeSync(fileFD);fd=null;
          if(!locked())return false;
          unlinkSync(lock);closeSync(lockFD!);lockFD=null;
          leases.delete(p);
          return true;
        }catch{held=true;return false;}
      },
    });
    ready=true;return access;
  }catch{return null;}finally{if(!ready)closeInitial();}
}
/** Hash exact plain SQLite rows after the native cut, not application defaults.
 * Catalog names are registered first-party identifiers, not a caller query. */
export function digestNineRows(raw:SqlConnection,tables:ReadonlySet<string>):string|null{
  try{
    const h=createHash('sha256');
    for(const t of [...tables].sort()){
      if(!safeName(t))return null;
      const rows=raw.all('SELECT * FROM main.'+t+' LIMIT 16001',[]);
      if(rows.length>16000)return null;
      const values=rows.map(row=>JSON.stringify(Object.keys(row).sort().map(k=>{
        const v=row[k];
        if(v instanceof Uint8Array)return [k,'blob',Buffer.from(v).toString('base64')];
        if(typeof v==='bigint')return [k,'integer',String(v)];
        if(v===null||typeof v==='string'||typeof v==='number'&&Number.isFinite(v))return [k,'scalar',v];
        throw Error('unknown SQLite storage type');
      }))).sort();
      h.update(JSON.stringify([t,values]),'utf8');
    }
    return h.digest('hex');
  }catch{return null;}
}
