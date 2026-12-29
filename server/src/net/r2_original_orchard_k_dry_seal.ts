/** Future separately approved K packing. It binds the existing local parcel
 * to an original dry-desk check; it grants no goods, release or voyage. */
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { BodyState,RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { readOriginalNodeSqliteNativeTransactionActive,SqliteDb,type SqlConnection } from '../db/driver.sqlite.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { ORCHARD_NODES, ORCHARD_SITES } from '../world/chapters/orchard_valley_scene.ts';
import { RoomStatus } from '../db/repo.ts';
import type { RoomRuntime } from './room.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import type { OriginalOrchardKLocalDeposit,OriginalOrchardKLocalRead } from './r2_orchard_native_k_custody.ts';
import { parseOriginalOrchardColdAttempts, parseOriginalOrchardColdImage, pinOriginalOrchardOwnLocalCold,
  type OriginalOrchardOwnColdOperation,type OriginalOrchardOwnColdSection,type OriginalOrchardOwnColdSelection }
  from './r2_orchard_mill_inventory_scope.ts';
import type { FormalDawnCreekDomain } from './r2_dawn_creek_formal_host.ts';

export const ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL='orchard-original-k-dry-seal@1';
type Scope=Readonly<FormalDawnCreekDomain&{roomId:string;installation:string}>;
type Seat=Readonly<{actorId:string;visit:number}>;
export type OriginalKDryRoot=Readonly<{kind:'original-k-dry-seal-root';connection:SqlConnection}>;
export type OriginalKDryHistoryRoot=Readonly<{kind:'original-k-dry-seal-history';connection:SqlConnection}>;
type Reading<S>=Readonly<{s:S;root:OriginalKDryHistoryRoot;k:string;local():boolean}>;
type Keeper=Readonly<{personId:string;revision:number;frame:number}>;
type Held<S>=Readonly<{s:S;actor:Seat;root:OriginalKDryRoot;k:string;request:string;before:string;frame:number;
  nativeFoot():boolean}>;
export interface OriginalKDrySealOwner<S>{
  readonly room:RoomRuntime;readonly world:WorldSim;readonly db:SqliteDb;
  readonly scope:Scope;
  readonly ownLocalCold?:OriginalOrchardOwnColdSelection;
  /** Cold cut proof from the already confirmed native K writer only. */
  ownLocalColdDeposit?(root:object,operation:OriginalOrchardOwnColdOperation,request:string):OriginalOrchardKLocalDeposit|null;
  opened(phase:'fresh-install'|'ready'):boolean;
  current(s:S,recovery:boolean):Seat|null;
  /** Read the existing original passed K receipt and its *active local* slot;
   * no dry seal yet and no generic reconstructed parcel. */
  originalLocal(s:S,root:OriginalKDryRoot,request:string,phase:'active'|'recovery'):OriginalOrchardKLocalDeposit|null;
  originalLocalDetached(actor:string,visit:number,root:OriginalKDryRoot,request:string):OriginalOrchardKLocalDeposit|null;
  detached(actor:string,visit:number):boolean;
  readonly ownHistory?:Readonly<{
    original(s:S,root:OriginalKDryHistoryRoot,k:string):OriginalOrchardKLocalRead|null;
    writer(actor:string,visit:number):(()=>boolean)|null;
  }>;
  /** The actual original roster service, callable only in this root. */
  ferryman(s:S,root:OriginalKDryRoot):Keeper|null;
  holdWriters():void;
  writersPaused():boolean;
  /** Actual original runtime's private synchronous release. No authority
   * callback may run after calling done() or clearing the native stop. */
  releaseOriginalHeld(root:OriginalKDryRoot,done:()=>void):boolean;
}
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x);
const int=(x:unknown,min=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=min;
const same=(a:Seat|null,b:Seat)=>a!==null&&a.actorId===b.actorId&&a.visit===b.visit;
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const unknown=()=>deny('original-k-dry-seal-unconfirmed');
const finished=(r:Pick<Held<unknown>,'k'|'request'|'frame'>)=>Object.freeze({status:'own-original-k-dry-seal' as const,
  originalK:r.k,request:r.request,frame:r.frame,sealedLots:2 as const,placement:'held-at-k' as const});
const table='r2_orchard_original_k_dry_seal_v1';
const ddl=`(
 installation TEXT NOT NULL,room TEXT NOT NULL,actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>=2),
 k_request TEXT NOT NULL,seal_request TEXT NOT NULL CHECK(seal_request<>k_request),parcel TEXT NOT NULL,
 frame INTEGER NOT NULL CHECK(frame>=0),keeper TEXT NOT NULL CHECK(keeper='r2-orchard-ferryman'),
 revision INTEGER NOT NULL CHECK(revision=1),
 PRIMARY KEY(installation,actor,visit,k_request),UNIQUE(installation,actor,seal_request)
) STRICT`;
const mounts=new WeakSet<object>();
const [fx,fy]=ORCHARD_NODES.ferry;
const {at:[tx,ty],obj}=ORCHARD_SITES.ferryLedger;
const sameScope=(a:Scope,b:Scope)=>a.worldNamespace===b.worldNamespace&&a.worldSaveId===b.worldSaveId&&
  a.saveEpoch===b.saveEpoch&&a.contentRevision===b.contentRevision&&a.installation===b.installation&&a.roomId===b.roomId;
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function pack(p:OriginalOrchardKLocalDeposit,scope:Scope){
  return JSON.stringify([p.kind,scope.worldNamespace,scope.worldSaveId,scope.saveEpoch,scope.contentRevision,scope.installation,
    p.roomId,p.actorId,p.visit,p.request,p.j,p.west,p.east,p.seed,p.westUnits,p.eastUnits,p.before,p.after,p.frame,p.flour]);
}
export function bindOriginalKDrySeal<S>(host:OriginalKDrySealOwner<S>,version:typeof ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL){
  const {room,world,db}=host,scope=Object.freeze({...host.scope}),orchardInstallation=scope.installation,sql=db.connection();
  const state=()=>dawnCreekTransactionState(sql),idle=()=>state()==='idle',active=()=>state()==='active';
  const cold=host.ownLocalCold&&pinOriginalOrchardOwnLocalCold(room,db,orchardInstallation,host.ownLocalCold);
  const reopen=cold?.mode==='reopen',selectedSeat=(a:Seat|null)=>!cold||cold.accepts(a);
  type SealProof=Readonly<{k:string;request:string;frame:number;before:string}>;
  const published=new Map<string,SealProof>();
  const {grid,fluid}=world,cx=Math.floor(tx/CHUNK_W),cy=Math.floor(ty/CHUNK_W);
  const chunk=grid.getChunk(cx,cy),file=sql.all('PRAGMA database_list',[]).find(r=>r.name==='main')?.file;
  if(version!==ORIGINAL_PRIVATE_ORCHARD_K_DRY_SEAL||!(db instanceof SqliteDb)||!(world instanceof WorldSim)||
     mounts.has(sql)||!idle()||sql.nativeTransactionStatusSupported!==true||typeof file!=='string'||!file||
     !key(orchardInstallation)||scope.roomId!==room.id||world.roomId!==room.id||room.worldSaveHost!==world||
     room.db!==db||!chunk||obj!==516||grid.objIdAt(tx,ty)!==obj||
     (reopen?(!host.ownLocalColdDeposit||cold?.current('idle')!==true):!host.opened('fresh-install')))
    throw Error('No fresh original K dry-seal service');
  const fixture=chunk.watchObject(tx%CHUNK_W,ty%CHUNK_W,obj);
  let ready=false,busy=false,pin:string|undefined,staged:Held<S>|undefined,held:Held<S>|undefined;
  let recovery:Readonly<{s:S;held:Held<S>}>|undefined,detaching:Held<S>|undefined,certified:Held<S>|undefined;
  let reading:Reading<S>|null=null;
  const localOwner=()=>host.room===room&&host.world===world&&host.db===db&&
    sameScope(host.scope,scope)&&room.db===db&&room.worldSaveHost===world&&
    room.id===scope.roomId&&world.roomId===room.id&&db.connection()===sql&&
    // A different freight selection must explicitly replace this no-exit
    // basis with its real current local-custody overlay, never assume old K.
    !sql.get("SELECT 1 FROM main.sqlite_schema WHERE name COLLATE NOCASE='r2_orchard_k_paid_freight_exit_v1' LIMIT 1",[])&&
    !sql.get("SELECT 1 FROM temp.sqlite_schema WHERE name COLLATE NOCASE='r2_orchard_k_paid_freight_exit_v1' LIMIT 1",[])&&
    sql.get('PRAGMA main.locking_mode',[])?.locking_mode==='exclusive'&&
    sql.all('PRAGMA database_list',[]).find(r=>r.name==='main')?.file===file;
  const owner=()=>!cold?host.opened(ready?'ready':'fresh-install')&&localOwner():
    localOwner()&&(reopen&&!ready?cold.current('idle'):
      host.opened(ready?'ready':'fresh-install')&&(ready?
        (active()?cold.businessCurrent('active'):idle()&&cold.businessCurrent('idle')):
        (active()?cold.installingCurrent('active'):idle()&&cold.installingCurrent('idle'))));
  if(!owner())throw Error('Changed original K dry owner');
  mounts.add(sql);
  const where='name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',args=[table,table];
  function identity(){
    if(sql.get('SELECT 1 FROM temp.sqlite_schema WHERE '+where+' LIMIT 1',args)!==undefined)return null;
    const rows=sql.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+where+' ORDER BY name COLLATE BINARY LIMIT 4',args);
    return rows.length===3&&rows.every(r=>r.tbl_name===table&&int(r.rootpage,1)&&(r.name===table?
      r.type==='table'&&r.sql===`CREATE TABLE ${table}${ddl}`:r.type==='index'&&r.sql===null&&
      (r.name===`sqlite_autoindex_${table}_1`||r.name===`sqlite_autoindex_${table}_2`)))?
      JSON.stringify(rows.map(r=>[r.name,r.rootpage])):null;
  }
  function installInOwnerRoot(){
    if(reopen||ready||pin||!active()||!owner())throw Error('No original K dry installation root');
    sql.exec(`CREATE TABLE main.${table}${ddl}`);
    pin=identity()??undefined;
    if(!pin||!active()||!owner())throw Error('Unconfirmed K seal storage');
  }
  function bindAfterOwnerReady(){
    if(reopen||ready||!idle()||!pin||identity()!==pin||!host.opened('ready'))throw Error('K seal store unconfirmed');
    ready=true;
    if(!owner())throw Error('Lost original K seal owner');
  }
  const ownedStore=()=>ready&&owner()&&pin!==undefined&&identity()===pin;
  function point(a:Seat){
    const frame=world.frame,physics=world.physics,m=room.members.get(a.actorId),projection=room.playerState(a.actorId);
    const body=physics.bodies.get(a.actorId),x=body?.x,y=body?.y;
    if(!m||!projection||!body||x===undefined||y===undefined||!Number.isFinite(x)||!Number.isFinite(y))return null;
    return ()=>{
      const t=grid.fieldsAt(fx,fy),v=world.vitalsOf(a.actorId),i=fluid.index(fx,fy);
      if(room.status!==RoomStatus.OPEN||room.members.get(a.actorId)!==m||!m.connected||m.userId!==a.actorId||
         room.playerState(a.actorId)!==projection||projection.id!==a.actorId||world.frame!==frame||
         world.grid!==grid||world.fluid!==fluid||world.physics!==physics||physics.bodies.get(a.actorId)!==body||
         body.id!==a.actorId||body.x!==x||body.y!==y||body.z!==0||body.vz!==0||
         body.radius!==RADIUS_PLAYER||body.state!==BodyState.NORMAL||world.bodyStateOf(a.actorId)!==BodyState.NORMAL||
         body.carriedBy!==null||body.carrying!==null||physics.groundZAt(x,y)!==0||
         Math.floor(x)!==fx||Math.floor(y)!==fy||!v||v.downed||!Number.isFinite(v.hp)||v.hp<=0||
         t.elev!==Elevation.GROUND||t.base!==BaseFluid.GRASS||t.floor!==2||t.obj!==0||t.wire!==0||
         fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||fluid.amount[i]!==0||
         grid.getChunk(cx,cy)!==chunk||!fixture()||physics.isBlockedAt(x,y,body.radius))return false;
      for(const other of physics.bodies.values())if(other!==body&&
         (![other.x,other.y,other.z,other.radius].every(Number.isFinite)||other.radius<=0||
          (Math.abs(other.z)<=Math.max(other.radius,body.radius)&&Math.hypot(other.x-x,other.y-y)<other.radius+body.radius)))return false;
      return true;
    };
  }
  function original(p:OriginalOrchardKLocalDeposit|null,a:Seat,k:string):p is OriginalOrchardKLocalDeposit{
    return p!==null&&selectedSeat(a)&&p.kind==='original-orchard-k-local-deposit@1'&&p.roomId===scope.roomId&&
      p.actorId===a.actorId&&p.visit===a.visit&&p.installation===orchardInstallation&&p.request===k&&
      key(p.j)&&key(p.west)&&key(p.east)&&p.west!==p.east&&int(p.frame)&&int(p.flour)&&
      typeof p.seed==='string'&&typeof p.westUnits==='string'&&typeof p.eastUnits==='string'&&
      hash(p.before)&&hash(p.after)&&p.before!==p.after;
  }
  function byK(a:Seat,k:string){
    if(!ownedStore())throw Error('Changed original K dry storage');
    return readByK(a,k);
  }
  const readByK=(a:Seat,k:string)=>sql.get(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND visit=? AND k_request=?`,
    [orchardInstallation,a.actorId,a.visit,k]);
  const byRequest=(a:Seat,request:string)=>sql.get(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND seal_request=?`,
    [orchardInstallation,a.actorId,request]);
  const exact=(r:Record<string,unknown>|undefined,c:Pick<Held<S>,'actor'|'k'|'request'|'before'|'frame'>)=>!!r&&r.installation===orchardInstallation&&r.room===room.id&&
    r.actor===c.actor.actorId&&r.visit===c.actor.visit&&r.k_request===c.k&&r.seal_request===c.request&&
    r.parcel===c.before&&r.frame===c.frame&&r.keeper==='r2-orchard-ferryman'&&r.revision===1;
  const proved=(c:SealProof)=>{
    const real=published.get(c.k);
    return real!==undefined&&real.k===c.k&&real.request===c.request&&real.frame===c.frame&&real.before===c.before;
  };
  const note=(c:SealProof)=>{published.set(c.k,Object.freeze({k:c.k,request:c.request,frame:c.frame,before:c.before}));};
  function ownsRoot(s:S,root:OriginalKDryRoot,request:string,phase:'active'|'recovery'){
    const a=phase==='active'?staged:held;
    return !!a&&a.root===root&&a.k===request&&root.connection===sql&&root.kind==='original-k-dry-seal-root'&&
      (phase==='active'?a.s===s&&active():recovery!==undefined&&recovery.s===s&&recovery.held===a&&idle()&&host.writersPaused()===true)&&
      ownedStore()&&a.nativeFoot();
  }
  function ownsDetachedRoot(actor:string,visit:number,root:object,request:string){
    const c=detaching;
    return !!c&&c===held&&c.actor.actorId===actor&&c.actor.visit===visit&&c.root===root&&c.k===request&&
      c.root.connection===sql&&idle()&&host.writersPaused()===true&&ownedStore()&&host.detached(actor,visit)&&c.nativeFoot();
  }
  function ownsAttendanceRoot(root:object){
    const c=staged;
    return !!c&&root===c.root&&active()&&ownedStore()&&c.nativeFoot();
  }
  function recheck(s:S,c:Held<S>,recovering:boolean){
    if(!ownedStore()||!same(host.current(s,recovering),c.actor))return false;
    const r=host.originalLocal(s,c.root,c.k,recovering?'recovery':'active');
    const okay=original(r,c.actor,c.k)&&pack(r,scope)===c.before;
    if(recovering)return okay&&idle()&&c.nativeFoot();
    const g=host.ferryman(s,c.root);
    return okay&&g?.personId==='r2-orchard-ferryman'&&g.revision===1&&g.frame===c.frame&&
      same(host.current(s,false),c.actor)&&c.nativeFoot()&&active();
  }
  function stop(){
    try{host.holdWriters();return host.writersPaused()===true;}catch{return false;}
  }
  function coldHeldResult(c:Held<S>){
    // Pure final read on the actual pinned original raw connection. The
    // caller has just rechecked the original provider, still under freeze.
    if(held!==c||!idle()||pin===undefined||identity()!==pin)return 'unknown';
    const r=readByK(c.actor,c.k),other=byRequest(c.actor,c.request);
    const result=exact(r,c)&&exact(other,c)?'committed':r===undefined&&other===undefined?'aborted':'unknown';
    return idle()&&c.nativeFoot()?result:'unknown';
  }
  function readyToRelease(root:OriginalKDryRoot){
    return busy&&certified!==undefined&&held===certified&&certified.root===root&&root.connection===sql;
  }
  function releaseHeld(c:Held<S>):boolean{
    certified=c;
    let cleared=false;
    try{
      return host.releaseOriginalHeld(c.root,()=>{
        // Exact module-only state change inside the native owner's final
        // primitive. No account/visit/SQL/plug-in callbacks in this closure.
        held=undefined;
        cleared=true;
      })&&cleared;
    }finally{certified=undefined;}
  }
  function finish(s:S,c:Held<S>){
    if(held!==c||!idle()||host.writersPaused()!==true||!recheck(s,c,true))return unknown();
    const result=coldHeldResult(c);
    if(result==='unknown'||!releaseHeld(c))return unknown();
    if(cold&&result==='committed')note(c);
    return result==='committed'?finished(c):deny('original-k-seal-not-written');
  }
  const attempted=new Set<string>();
  function sealAtK(s:S,k:unknown,request:unknown){
    if(!ready||busy||held||!idle()||host.writersPaused()!==false||!key(k)||!key(request)||k===request)return unknown();
    busy=true;
    let pending:Held<S>|undefined;
    try{
      const a=host.current(s,false);
      if(!a||!selectedSeat(a)||!int(a.visit,2)||!key(a.actorId)||!ownedStore())return deny('no-current-original-k-owner');
      const actor=Object.freeze({actorId:a.actorId,visit:a.visit}),nativeFoot=point(actor);
      if(!nativeFoot||!nativeFoot())return deny('not-at-original-dry-k');
      const frame=world.frame,token=JSON.stringify([a.actorId,a.visit,request]);
      const out=sql.transaction(()=>{
        if(!active()||!same(host.current(s,false),actor)||!nativeFoot())return deny('changed-original-k-owner');
        // Own root is staged before the existing holder and original duty
        // are fetched. No new package or receipt is created by those reads.
        const root:OriginalKDryRoot=Object.freeze({kind:'original-k-dry-seal-root',connection:sql});
        staged={s,actor,root,k,request,before:'',frame,nativeFoot};
        const p=host.originalLocal(s,root,k,'active');
        if(!original(p,actor,k))return deny('not-own-original-local-k-cargo');
        if(!int(frame)||frame<=p.frame)return deny('original-k-seal-await-own-later-frame');
        const c:Held<S>={...staged,before:pack(p,scope)};
        staged=c;
        if(!recheck(s,c,false))return deny('not-at-original-dry-k-with-ferryman');
        const seen=byK(actor,k),other=byRequest(actor,request),priorFrame=seen?.frame;
        if(seen||other){
          if(!int(priorFrame)||priorFrame<=p.frame||priorFrame>frame)return deny('original-k-seal-already-assigned');
          const prior={...c,frame:priorFrame};
          return exact(seen,prior)&&exact(other,prior)&&(!cold||proved(prior))?
            finished(prior):deny('original-k-seal-already-assigned');
        }
        if(attempted.size>=256||attempted.has(token))return deny('original-k-seal-request-unavailable');
        if(!recheck(s,c,false))return deny('changed-original-dry-k-work');
        attempted.add(token);
        pending=c;
        if(sql.run(`INSERT INTO main.${table}(installation,room,actor,visit,k_request,seal_request,parcel,frame,keeper,revision)
          VALUES(?,?,?,?,?,?,?,?,'r2-orchard-ferryman',1)`,[orchardInstallation,room.id,actor.actorId,actor.visit,k,request,c.before,frame]).changes!==1||
          !exact(byK(actor,k),c)||!exact(byRequest(actor,request),c)||!recheck(s,c,false))
          throw Error('Unconfirmed original K dry parcel seal');
        return finished(c);
      });
      if(!pending)return out;
      held=pending;
      if(!stop())return unknown();
      recovery={s,held:pending};
      return finish(s,pending);
    }catch{
      if(pending){held=pending;stop();return unknown();}
      return deny('original-k-seal-unavailable');
    }finally{staged=undefined;recovery=undefined;busy=false;}
  }
  function reconcile(s:S,request:unknown){
    const c=held;
    if(!c||busy||request!==c.request)return unknown();
    busy=true;
    try{
      recovery={s,held:c};
      return finish(s,c);
    }catch{return unknown();}finally{recovery=undefined;busy=false;}
  }
  /** A definitely revoked original visit can settle only its existing pure
   * cold note or its exact absence; never create or re-seal a package. */
  function settleRevoked(actor:string,visit:number){
    const c=held;
    if(!c||busy||c.actor.actorId!==actor||c.actor.visit!==visit||!idle()||host.writersPaused()!==true)return false;
    busy=true;
    detaching=c;
    try{
      const own=()=>{
        if(!ownsDetachedRoot(actor,visit,c.root,c.k))return false;
        const p=host.originalLocalDetached(actor,visit,c.root,c.k);
        return original(p,c.actor,c.k)&&pack(p,scope)===c.before&&c.nativeFoot()&&idle();
      };
      if(!cold)return own()&&coldHeldResult(c)!=='unknown'&&releaseHeld(c);
      const result=own()?coldHeldResult(c):'unknown';
      if(result==='unknown'||!releaseHeld(c))return false;
      if(result==='committed')note(c);
      return true;
    }catch{stop();return false;}finally{detaching=undefined;busy=false;}
  }
  const trueIdle=()=>idle()&&readOriginalNodeSqliteNativeTransactionActive(sql)===false;
  function ownsHistoryRoot(s:S,root:object,k:string){
    const c=reading;
    return c!==null&&c.s===s&&c.root===root&&c.k===k&&c.root.connection===sql&&busy&&c.local();
  }
  /** Read only an existing local record on the current authorized owner's
   * real K foot. The historical signature never replaces current duty for
   * creating a new seal; this path has no INSERT, fund, bag or keeper port. */
  function readOwn(s:S,k:unknown){
    const unavailable=()=>deny('own-original-k-dry-seal-read-unconfirmed');
    const history=host.ownHistory;
    if(!history||!ready||busy||held||!key(k))return unavailable();
    busy=true;
    try{
      if(!trueIdle()||host.writersPaused()!==false||!ownedStore())return unavailable();
      const a=host.current(s,false);
      if(!a||!selectedSeat(a)||!key(a.actorId)||!int(a.visit,2))return unavailable();
      const actor=Object.freeze({actorId:a.actorId,visit:a.visit}),foot=point(actor);
      const body=world.physics.bodies.get(actor.actorId);
      const pinBody=room.pinOriginalDetachedLowlandsActor(db,world,actor.actorId);
      const writer=history.writer(actor.actorId,actor.visit),frame=world.frame,tick=room.state.meta.tick;
      const version=sql.get('PRAGMA main.data_version',[])?.data_version;
      const schemaVersion=sql.get('PRAGMA main.schema_version',[])?.schema_version;
      const changes=sql.get('SELECT total_changes() AS n',[])?.n;
      if(!foot||!pinBody||!writer||!body||!int(frame)||!int(tick)||!int(version)||
          !int(schemaVersion)||!int(changes))return unavailable();
      const root=Object.freeze({kind:'original-k-dry-seal-history' as const,connection:sql});
      function local(){
        return ready&&!held&&!staged&&reading?.root===root&&pin!==undefined&&trueIdle()&&
          localOwner()&&identity()===pin&&writer?.()===true&&pinBody?.()===true&&foot?.()===true&&
          world.frame===frame&&room.state.meta.tick===tick&&world.physics.bodies.get(actor.actorId)===body&&
          world.bodyStateOf(actor.actorId)===BodyState.NORMAL&&body!==undefined&&body.state===BodyState.NORMAL&&
          body.vz===0&&world.physics.groundZAt(body.x,body.y)===0&&body.carriedBy===null&&body.carrying===null&&
          sql.get('PRAGMA main.data_version',[])?.data_version===version&&
          sql.get('PRAGMA main.schema_version',[])?.schema_version===schemaVersion&&
          sql.get('SELECT total_changes() AS n',[])?.n===changes&&trueIdle();
      }
      reading=Object.freeze({s,root,k,local});
      if(!local())return unavailable();
      const origin=history.original(s,root,k),p=origin?.deposit??null;
      if(!origin||!original(p,actor,k)||p.frame>frame||!origin.current()||!local())return unavailable();
      const parcel=pack(p,scope);
      const projection=()=>{
        const row=readByK(actor,k),at=row?.frame,request=row?.seal_request;
        if(row===undefined)return Object.freeze({status:'own-original-k-dry-seal-not-recorded' as const,
          originalK:k,scope:'local-record-only' as const});
        if(!int(at)||at<=p.frame||at>frame||!key(request)||request===k)return null;
        const wanted={actor,k,request,before:parcel,frame:at};
        return exact(row,wanted)&&exact(byRequest(actor,request),wanted)&&(!cold||proved(wanted))?
          Object.freeze({status:'own-original-k-dry-seal-read' as const,originalK:k,request,frame:at,
            sealedLots:2 as const,scope:'local-record-only' as const}):null;
      };
      const first=projection();
      // After the original external owner/selection checks only exact
      // same raw, current local body/writer and cold original rows remain.
      if(!first||!ownedStore()||host.writersPaused()!==false||!same(host.current(s,false),actor)||
          !origin.current()||!local())return unavailable();
      const again=projection();
      return again&&JSON.stringify(first)===JSON.stringify(again)&&local()?again:unavailable();
    }catch{return unavailable();}finally{reading=null;busy=false;}
  }
  /** Private exact record read. A future carrier must newly prove that the
   * original local slot is still active in its authorized transfer root. */
  function readMatchingSeal(s:S,p:OriginalOrchardKLocalDeposit){
    if(cold||!ownedStore()||held||busy||(!idle()&&!active()))return null;
    const a=host.current(s,false);
    if(!a||!original(p,a,p.request))return null;
    const foot=point(a),r=byK(a,p.request),frame=r?.frame,request=r?.seal_request;
    return foot&&int(frame)&&frame>p.frame&&frame<=world.frame&&key(request)&&request!==p.request&&
      exact(r,{actor:a,before:pack(p,scope),k:p.request,request,frame})&&same(host.current(s,false),a)&&foot()?
      Object.freeze({status:'own-original-k-dry-seal' as const,originalK:p.request,request,frame}):null;
  }
  const cutFree=()=>!busy&&!held&&!staged&&!recovery&&!detaching&&!certified&&!reading;
  function closedSeals(root:object,operation:OriginalOrchardOwnColdOperation,shape:string,frame:number){
    const reader=host.ownLocalColdDeposit;
    if(!cold||!reader||identity()!==shape)return null;
    const actor={actorId:cold.ownerId,visit:cold.visit};
    const rows=sql.all(`SELECT * FROM main.${table} ORDER BY k_request COLLATE BINARY LIMIT 257`,[]);
    if(rows.length>256)return null;
    const history:SealProof[]=[];
    for(const row of rows){
      const {k_request:k,seal_request:request,frame:when}=row;
      if(!key(k)||!key(request)||k===request||!int(when)||when>frame)return null;
      const deposit=reader.call(host,root,operation,k);
      if(!original(deposit,actor,k)||when<=deposit.frame)return null;
      const before=pack(deposit,scope),proof={actor,k,request,before,frame:when};
      if(!exact(row,proof)||!exact(byRequest(actor,request),proof)||
         !exact(readByK(actor,k),proof))return null;
      history.push(Object.freeze({k,request,before,frame:when}));
    }
    return Object.freeze(history);
  }
  const privateCold:OriginalOrchardOwnColdSection|undefined=cold===undefined?undefined:Object.freeze({
    captureInOwnerRoot(root:object){
      try{
        const shape=pin;
        if(!shape||!ready||!cutFree()||!ownedStore()||host.writersPaused()!==false)return null;
        const cut=cold.cut(root,'capture'),rows=cut&&closedSeals(root,'capture',shape,cut.frame);
        const tries=parseOriginalOrchardColdAttempts([...attempted].sort(),cold.ownerId);
        if(!cut||!rows||!tries||rows.length!==published.size||
           rows.some(r=>!proved(r)||!attempted.has(JSON.stringify([cold.ownerId,cold.visit,r.request])))||
           !cut.same()||JSON.stringify(closedSeals(root,'capture',shape,cut.frame))!==JSON.stringify(rows)||
           !cut.same()||!cutFree()||!ownedStore()||host.writersPaused()!==false)return null;
        return JSON.stringify(['orchard-own-k-seal-cut@1',orchardInstallation,room.id,cold.ownerId,cold.visit,
          cut.frame,cut.digest,shape,tries,rows]);
      }catch{return null;}
    },
    resumeInOwnerRoot(root:object,image:unknown){
      try{
        const raw=parseOriginalOrchardColdImage(image,10);
        if(!reopen||ready||pin!==undefined||!cutFree()||attempted.size||published.size||
           !raw||raw[0]!=='orchard-own-k-seal-cut@1'||raw[1]!==orchardInstallation||raw[2]!==room.id||
           raw[3]!==cold.ownerId||raw[4]!==cold.visit||typeof raw[7]!=='string'||
           !localOwner()||host.writersPaused()!==false)return false;
        const shape=raw[7],cut=cold.cut(root,'resume'),tries=parseOriginalOrchardColdAttempts(raw[8],cold.ownerId);
        const rows=cut&&closedSeals(root,'resume',shape,cut.frame);
        if(!cut||cut.frame!==raw[5]||cut.digest!==raw[6]||!tries||!rows||JSON.stringify(rows)!==JSON.stringify(raw[9]))return false;
        const numbers=new Set(tries);
        if(rows.some(r=>!numbers.has(JSON.stringify([cold.ownerId,cold.visit,r.request])))||!cut.same()||
           JSON.stringify(closedSeals(root,'resume',shape,cut.frame))!==JSON.stringify(rows)||
           !cut.same()||!cutFree()||!localOwner()||host.writersPaused()!==false)return false;
        for(const r of rows)note(r);
        for(const attempt of tries)attempted.add(attempt);
        pin=shape;ready=true;
        return true;
      }catch{return false;}
    },
  });
  return Object.freeze({installInOwnerRoot,bindAfterOwnerReady,ownsRoot,ownsAttendanceRoot,ownsDetachedRoot,
    ...(privateCold===undefined?{}:{privateCold}),
    readyToRelease,ownsHistoryRoot,readMatchingSeal,settleRevoked,
    actions:Object.freeze({sealAtK,reconcile,readOwn})});
}
