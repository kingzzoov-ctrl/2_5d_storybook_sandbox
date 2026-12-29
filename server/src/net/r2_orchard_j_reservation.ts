/** Optional private J reservation. It holds existing units, never adds or removes them. */
import { isOriginalOrchardPrivateNativeRaw, type SqlConnection } from '../db/driver.sqlite.ts';
import { ownsOriginalOrchardPrivateWorldRoot, readOriginalOrchardPrivateFile, type OriginalOrchardPrivateFile } from '../db/r2_original_orchard_private_file.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { dawnCreekTransactionState } from './r2_dawn_creek_formal_host.ts';
import { createHash } from 'node:crypto';
import type { OrchardPrivateCropPhase } from './r2_orchard_private_crop_checkpoint.ts';

export const ORCHARD_FIRST_GRAIN_RESERVATION='orchard-j-first-grain-reservation@1';
const actualNewReserveReads=new WeakMap<object,SqlConnection>();

/** Pure attribution for the exact reply just made by the original successful
 * reserve call. Never use a cold/duplicate/recovered/released receipt as it. */
export function isActualNewOriginalJReserveReply(db:SqlConnection,reply:unknown):boolean {
  return typeof reply==='object'&&reply!==null&&actualNewReserveReads.get(reply)===db;
}
type Seat=Readonly<{actorId:string;visit:number}>;
export type JGrain=Readonly<{issue:number;ordinal:1|2;pickupRequest:string;plant:number;visit:number}>;
export type JStock=Readonly<{firstPickupRequest:string;through:number;digest:string;units:readonly JGrain[]}>;
type Keeper=Readonly<{frame:number;revision:number;personId:string}>;
type Header=Seat & Readonly<{request:string;firstPickupRequest:string;head:number;digest:string;frame:number;
  units:readonly JGrain[];release:string|null;releaseFrame:number|null}>;
type Pending=Readonly<{before:Header|null;after:Header;request:string}>;
type Source<S>=Readonly<{
  db:SqlConnection;installation:string;room:string;
  current(s:S,recovery:boolean):Seat|null;
  atJ(s:S,a:Seat):boolean;
  frame():number;
  stock(s:S,a:Seat,root:object):JStock|null;
  keeper(s:S,root:object):Keeper|null;
  cropBusy():boolean;
  pause(value:boolean):void;
  privateCold?:Readonly<{file:OriginalOrchardPrivateFile;room:RoomRuntime;world:WorldSim;
    actorId:string;visit:2;mayRead():boolean;owns(root:object,phase:OrchardPrivateCropPhase):boolean}>;
}>;
const table='r2_orchard_j_first_grain_reservation_v1';
const liveIndex='r2_orchard_j_one_current_v1';
const tableBody=`(
      installation TEXT NOT NULL,room TEXT NOT NULL,actor TEXT NOT NULL,visit INTEGER NOT NULL CHECK(visit>=2),
      request TEXT NOT NULL,first_pickup TEXT NOT NULL,head INTEGER NOT NULL CHECK(head>=3),bag_hash TEXT NOT NULL,
      frame INTEGER NOT NULL CHECK(frame>=0),keeper TEXT NOT NULL CHECK(keeper='r2-orchard-hezi'),
      revision INTEGER NOT NULL CHECK(revision=1),units TEXT NOT NULL,release_request TEXT,release_frame INTEGER,
      CHECK((release_request IS NULL AND release_frame IS NULL) OR
        (release_request IS NOT NULL AND release_request<>request AND release_frame IS NOT NULL AND release_frame>=frame)),
      PRIMARY KEY(installation,actor,visit,request),UNIQUE(installation,actor,request),UNIQUE(installation,actor,release_request)
    ) STRICT`;
const indexBody=` ON ${table}(installation,actor,visit) WHERE release_request IS NULL`;
const ownedSchema=new Map<string,{type:'table'|'index';sql:string|null}>([
  [table,{type:'table',sql:`CREATE TABLE ${table}${tableBody}`}],
  [liveIndex,{type:'index',sql:`CREATE UNIQUE INDEX ${liveIndex}${indexBody}`}],
  ...[1,2,3].map(n=>[`sqlite_autoindex_${table}_${n}`,{type:'index',sql:null}] as const),
]);
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const unknown=()=>deny('orchard-j-reservation-unconfirmed');
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const int=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const sameSeat=(a:Seat|null,b:Seat)=>!!a&&a.actorId===b.actorId&&a.visit===b.visit;
const order=(a:JGrain,b:JGrain)=>a.issue-b.issue||a.ordinal-b.ordinal;
const encode=(grains:readonly JGrain[])=>JSON.stringify(grains.map(g=>[g.issue,g.ordinal,g.pickupRequest,g.plant,g.visit]));
const sorted=(g:readonly JGrain[])=>encode([...g].sort(order));
function decode(raw:unknown,visit:number,head:number):readonly JGrain[]{
  if(typeof raw!=='string')throw Error('Missing J allocation');
  const v:unknown=JSON.parse(raw);
  if(!Array.isArray(v)||v.length!==5)throw Error('Not five original units');
  const units:JGrain[]=[];
  for(const item of v){
    if(!Array.isArray(item)||item.length!==5)throw Error('Invalid J allocation');
    const [issue,ordinal,pickupRequest,plant,savedVisit]=item as unknown[];
    if(!int(issue,3)||issue>head||(ordinal!==1&&ordinal!==2)||!key(pickupRequest)||
       !int(plant,1)||plant>=issue||savedVisit!==visit)throw Error('Invalid original grain');
    const grain=Object.freeze({issue,ordinal,pickupRequest,plant,visit});
    if(units.length&&order(units.at(-1)!,grain)>=0)throw Error('Repeated or misplaced grain');
    for(const g of units)if(g.issue===issue?(g.pickupRequest!==pickupRequest||g.plant!==plant):
        (g.pickupRequest===pickupRequest||g.plant===plant))throw Error('Changed original grain lot');
    units.push(grain);
  }
  if(encode(units)!==raw)throw Error('Noncanonical J allocation');
  return Object.freeze(units);
}
const same=(a:Header|null,b:Header|null)=>a===b||!!a&&!!b&&sameSeat(a,b)&&a.request===b.request&&
  a.firstPickupRequest===b.firstPickupRequest&&a.head===b.head&&a.digest===b.digest&&a.frame===b.frame&&
  a.release===b.release&&a.releaseFrame===b.releaseFrame&&encode(a.units)===encode(b.units);
const reply=(h:Header)=>Object.freeze({status:'own-orchard-j-reservation' as const,request:h.request,
  visit:h.visit,frame:h.frame,state:h.release===null?'reserved' as const:'released' as const,
  west:Object.freeze(h.units.slice(0,2)),east:Object.freeze(h.units.slice(2,4)),seed:h.units[4]!,
  releaseRequest:h.release});

export function bindOrchardJReservation<S>(host:Source<S>){
  const {db,room,installation}=host;
  const chosen=host.privateCold,ownerFile=chosen?.file;
  const fileView=ownerFile===undefined?null:readOriginalOrchardPrivateFile(ownerFile);
  const selectedFile=()=>!!chosen&&Object.isFrozen(chosen)&&chosen.visit===2&&host.privateCold===chosen&&ownerFile!==undefined&&
    chosen.file===ownerFile&&!!fileView&&readOriginalOrchardPrivateFile(ownerFile)===fileView&&fileView.raw===db&&
    isOriginalOrchardPrivateNativeRaw(db)&&fileView.installation===installation&&fileView.roomId===room&&
    fileView.ownerId===chosen.actorId&&chosen.room.id===room&&chosen.world.roomId===room;
  const installing=(phase:'idle'|'active')=>!!chosen&&selectedFile()&&
    fileView?.installingRoomCurrent(chosen.room,chosen.world,phase)===true;
  if(chosen&&(!selectedFile()||!(fileView?.ownsRoom(chosen.room,chosen.world)===true||installing('idle'))))
    throw Error('Private Orchard J requires the actual selected native file and original Room');
  const coldOwns=(root:object,phase:OrchardPrivateCropPhase)=>!!chosen&&!!fileView&&selectedFile()&&
    fileView.ownsRoom(chosen.room,chosen.world)&&ownsOriginalOrchardPrivateWorldRoot(root,phase,chosen.world,db)&&
    chosen.owns(root,phase)===true&&selectedFile()&&fileView.ownsRoom(chosen.room,chosen.world)&&
    ownsOriginalOrchardPrivateWorldRoot(root,phase,chosen.world,db);
  const coldReadable=()=>!!chosen&&!!fileView&&selectedFile()&&fileView.ownsRoom(chosen.room,chosen.world)&&
    fileView.current('idle')&&chosen.mayRead()===true&&selectedFile()&&fileView.current('idle');
  const idle=()=>dawnCreekTransactionState(db)==='idle',active=()=>dawnCreekTransactionState(db)==='active';
  // Ordinary selected J business must not use an unpublished terminal
  // body or a structural caller callback. Cold history remains separate.
  function liveBusinessPin(){
    if(!chosen||!fileView||!selectedFile())return null;
    const nativePhase=dawnCreekTransactionState(db),store=chosen.room.db;
    if((nativePhase!=='idle'&&nativePhase!=='active')||!store)return null;
    const body=chosen.room.pinOriginalDetachedLowlandsActor(store,chosen.world,chosen.actorId);
    const current=()=>selectedFile()&&fileView.ownsRoom(chosen.room,chosen.world)&&fileView.current(nativePhase)&&
      dawnCreekTransactionState(db)===nativePhase&&body?.()===true;
    return current()?current:null;
  }
  function businessSeat(s:S,recovery:boolean){
    if(!chosen)return host.current(s,recovery);
    const current=liveBusinessPin();
    if(!current)return null;
    const a=host.current(s,recovery);
    return a?.actorId===chosen.actorId&&a.visit===2&&current()?a:null;
  }
  const businessRow=(a:Seat)=>!chosen||
    a.actorId===chosen.actorId&&a.visit===2&&liveBusinessPin()!==null;
  let busy=false,held:Pending|undefined,root:object|undefined,schemaPin:string|undefined;
  const schemaMatch='name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE=?';
  const schemaKeys=[table,liveIndex,table];
  const shadow=()=>db.get('SELECT 1 FROM temp.sqlite_schema WHERE '+schemaMatch+' LIMIT 1',schemaKeys)!==undefined;
  function schemaIdentity(){
    if(shadow())return undefined;
    const rows=db.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE '+schemaMatch+
      ' ORDER BY name COLLATE BINARY LIMIT ?', [...schemaKeys,ownedSchema.size+1]);
    if(rows.length!==ownedSchema.size||!rows.every(row=>{
      const declared=typeof row.name==='string'?ownedSchema.get(row.name):undefined;
      return !!declared&&row.type===declared.type&&row.tbl_name===table&&
        row.sql===declared.sql&&int(row.rootpage,1);
    }))return undefined;
    return JSON.stringify(rows.map(row=>[row.name,row.rootpage]));
  }
  function install(){
    if(!active()||shadow()||(chosen&&!installing('active')))
      throw Error('Missing original Orchard installation root or shadowed J schema');
    db.exec(`CREATE TABLE main.${table}${tableBody};
      CREATE UNIQUE INDEX main.${liveIndex}${indexBody}`);
    schemaPin=schemaIdentity();
    if(schemaPin===undefined||!active()||(chosen&&!installing('active')))throw Error('Unconfirmed original J schema');
  }
  function requireOriginalSchema(){
    if(schemaPin===undefined||schemaIdentity()!==schemaPin)throw Error('Original J schema changed');
  }
  function read(a:Seat,request?:string):Header|null{
    requireOriginalSchema();
    const rows=db.all(`SELECT * FROM main.${table} WHERE installation=? AND actor=? AND visit=? AND `+
      (request===undefined?'release_request IS NULL':'(request=? OR release_request=?)')+' LIMIT 2',
      request===undefined?[installation,a.actorId,a.visit]:[installation,a.actorId,a.visit,request,request]);
    if(rows.length>1)throw Error('Ambiguous original J history');
    const r=rows[0];
    return r?parseRow(a,r):null;
  }
  function parseRow(a:Seat,r:NonNullable<ReturnType<typeof db.get>>):Header{
    const now=host.frame();
    if(r.room!==room||r.keeper!=='r2-orchard-hezi'||r.revision!==1||!key(r.request)||!key(r.first_pickup)||
       !int(r.head,3)||!hash(r.bag_hash)||!int(r.frame)||r.frame>now||
       (r.release_request===null?r.release_frame!==null:!key(r.release_request)||r.release_request===r.request||
         !int(r.release_frame,r.frame)||r.release_frame>now))throw Error('Invalid original J reservation');
    return {...a,request:r.request,firstPickupRequest:r.first_pickup,head:r.head,digest:r.bag_hash,frame:r.frame,
      units:decode(r.units,a.visit,r.head),release:r.release_request as string|null,releaseFrame:r.release_frame as number|null};
  }
  // A sealed new-edition capture preserves original J history and its one
  // active row. Reopening only pins these same rows; no reserve/cancel/reply
  // or grain reissuance occurs, nor can an old edition reach these methods.
  function readPrivateCold(root:object,phase:OrchardPrivateCropPhase,verifyCropStock:(j:JStock)=>boolean){
    const cold=host.privateCold;
    const known=()=>!!cold&&!busy&&!held&&!rootBusy()&&active()&&coldOwns(root,phase);
    if(!known()||!cold)return null;
    const schema=schemaIdentity();
    if(schema===undefined||(phase==='capture'?schemaPin!==schema:schemaPin!==undefined))return null;
    const a={actorId:cold.actorId,visit:cold.visit},now=host.frame();
    if(!int(now))return null;
    const count=db.get(`SELECT count(*) AS n FROM main.${table}`,[])?.n;
    if(!int(count))return null;
    const h=createHash('sha256').update(JSON.stringify([schema,installation,room,a.actorId,a.visit,count])+'\n');
    let after='',seen=0,live=false;
    while(seen<count){
      const page=db.all(`SELECT * FROM main.${table} WHERE request COLLATE BINARY > ? ORDER BY request COLLATE BINARY LIMIT 128`,[after]);
      if(page.length===0||page.length>count-seen)return null;
      for(const r of page){
        if(r.installation!==installation||r.actor!==a.actorId||r.visit!==a.visit)return null;
        const x=parseRow(a,r);
        if(x.request<=after||(x.release===null&&live)||!verifyCropStock({firstPickupRequest:x.firstPickupRequest,
           through:x.head,digest:x.digest,units:x.units}))return null;
        if(x.release===null)live=true;
        h.update(JSON.stringify([x.request,x.firstPickupRequest,x.head,x.digest,x.frame,encode(x.units),
          x.release,x.releaseFrame])+'\n');
        after=x.request;
        seen++;
      }
    }
    return host.frame()===now&&schemaIdentity()===schema&&known()?Object.freeze({schema,key:h.digest('hex')}):null;
  }
  const rootBusy=()=>root!==undefined;
  function reopenPrivateCold(root:object,expect:string,verifyCropStock:(j:JStock)=>boolean){
    const same=readPrivateCold(root,'resume',verifyCropStock);
    if(!same||same.key!==expect)return false;
    schemaPin=same.schema;
    return true;
  }
  function finish(c:Pending,valid:(a:Seat)=>boolean){
    if(held!==c||!idle()||!valid(c.after))return unknown();
    const seen=read(c.after,c.after.request);
    if(!idle()||!valid(c.after))return unknown();
    const committed=same(seen,c.after);
    if(!committed&&!same(seen,c.before))return unknown();
    held=undefined;
    host.pause(false);
    return committed?reply(c.after):deny('orchard-j-reservation-rolled-back');
  }
  function ownsActiveRoot(raw:object){return schemaPin!==undefined&&busy&&root===raw&&active()&&(!chosen||liveBusinessPin()!==null);}
  /** Only a separately approved private mill root calls this, never the
   * player's reservation lookup or an old inactive row. */
  function readInOwnedMillRoot(a:Seat,request:string){
    if(!active()||busy||held||!key(request)||!businessRow(a))return null;
    const r=read(a);
    if(!r||r.request!==request||r.release!==null||!businessRow(a))return null;
    return originalProjection(a,r);
  }
  /** Internally gated by the Orchard chapter reader, never a stock grant.
   * The first acknowledgement needs an active J row. A later proof may
   * refer to exactly that prior row and distinguish its actual release. */
  function readForOwnedChapter(a:Seat,request?:string){
    if(!active()||busy||held||(request!==undefined&&!key(request))||!businessRow(a))return null;
    const r=read(a,request);
    if(!r||(request===undefined?r.release!==null:r.request!==request)||!businessRow(a))return null;
    return originalProjection(a,r);
  }
  function originalProjection(a:Seat,r:Header){
    const descriptor=(g:JGrain)=>JSON.stringify([g.issue,g.ordinal,g.pickupRequest,g.plant,g.visit]);
    return Object.freeze({actorId:a.actorId,visit:a.visit,request:r.request,firstPickupRequest:r.firstPickupRequest,
      bagBefore:r.digest,frame:r.frame,releaseFrame:r.releaseFrame,
      stock:Object.freeze([descriptor(r.units[0]!),descriptor(r.units[1]!),descriptor(r.units[2]!),
        descriptor(r.units[3]!),descriptor(r.units[4]!)] as const),
      west:Object.freeze([r.units[0]!,r.units[1]!] as const),east:Object.freeze([r.units[2]!,r.units[3]!] as const),
      seed:r.units[4]!});
  }
  function reservedForSow(a:Seat){
    if(!active()||held||busy||!businessRow(a))throw Error('Unknown J allocation boundary');
    const units=read(a)?.units??null;
    if(!businessRow(a))throw Error('Changed selected J allocation boundary');
    return units;
  }
  function mutate(s:S,request:unknown,releasing:boolean,targetRequest?:unknown){
    if(held)return unknown();
    const target=releasing&&key(targetRequest)?targetRequest:null;
    if(schemaPin===undefined||busy||host.cropBusy()||!idle()||!key(request)||
       (releasing&&(target===null||target===request)))return deny('bad-orchard-j-request');
    busy=true;
    const attempt:{pending?:Pending}={};
    try {
      const a=businessSeat(s,false);
      if(!a||!int(a.visit,2)||!idle())return deny('no-own-orchard-visit');
      const current=()=>active()&&sameSeat(businessSeat(s,false),a);
      const out=db.transaction(()=>{
        if(!current())return deny('no-own-orchard-visit');
        const before=read(a);
        const old=db.all(`SELECT visit FROM main.${table} WHERE installation=? AND actor=? AND (request=? OR release_request=?) LIMIT 2`,
          [installation,a.actorId,request,request]);
        if(old.length>1)throw Error('Ambiguous original J request');
        if(old[0]&&old[0].visit!==a.visit)return deny('orchard-j-request-from-another-visit');
        const exact=read(a,request);
        if(releasing&&exact?.release===request)return exact.request===target?reply(exact):deny('orchard-j-cancel-target-conflict');
        if(!releasing&&exact?.request===request)return reply(exact);
        if(old.length||(!releasing&&before))return deny('orchard-j-request-conflict');
        const frame=host.frame(),currentJ=()=>current()&&host.frame()===frame&&host.atJ(s,a)&&current();
        if(!int(frame)||!currentJ())return deny('visit-original-j-desk');
        if(releasing){
          if(target===null)return deny('orchard-j-cancel-target-conflict');
          const wanted=read(a,target);
          if(!wanted||wanted.request!==target||wanted.release!==null||!same(wanted,before))
            return deny('no-matching-active-orchard-j-reservation');
          const after={...wanted,release:request,releaseFrame:frame};
          requireOriginalSchema();
          attempt.pending={before:wanted,after,request};
          if(db.run(`UPDATE main.${table} SET release_request=?,release_frame=? WHERE installation=? AND actor=? AND visit=?
            AND request=? AND release_request IS NULL`,[request,frame,installation,a.actorId,a.visit,target]).changes!==1||
             !same(read(a,target),after)||read(a)!==null||!currentJ())throw Error('Unconfirmed J release');
          return reply(after);
        }
        const token=Object.freeze({});
        root=token;
        const duty=()=>{const k=host.keeper(s,token);return k?.personId==='r2-orchard-hezi'&&k.revision===1&&k.frame===frame;};
        const own=host.stock(s,a,token);
        if(!own||own.units.length!==5||!duty()||!currentJ())return deny('need-five-original-grains-and-j-keeper');
        const units=decode(sorted(own.units),a.visit,own.through);
        const after:Header={...a,request,firstPickupRequest:own.firstPickupRequest,head:own.through,
          digest:own.digest,frame,units,release:null,releaseFrame:null};
        requireOriginalSchema();
        attempt.pending={before:null,after,request};
        if(db.run(`INSERT INTO main.${table}
          (installation,room,actor,visit,request,first_pickup,head,bag_hash,frame,keeper,revision,units)
          VALUES(?,?,?,?,?,?,?,?,?,'r2-orchard-hezi',1,?)`,
          [installation,room,a.actorId,a.visit,request,own.firstPickupRequest,own.through,own.digest,frame,encode(units)]).changes!==1||
           !same(read(a),after)||!currentJ()||!duty())throw Error('Unconfirmed J reservation');
        const again=host.stock(s,a,token);
        if(!again||again.firstPickupRequest!==own.firstPickupRequest||again.through!==own.through||
           again.digest!==own.digest||sorted(again.units)!==encode(units)||!duty()||!currentJ())
          throw Error('J original stock changed');
        return reply(after);
      });
      root=undefined;
      const c=attempt.pending;
      if(!c)return idle()&&sameSeat(businessSeat(s,false),a)?out:deny('orchard-j-unavailable');
      held=c;
      host.pause(true);
      const settled=finish(c,b=>sameSeat(businessSeat(s,true),b));
      if(!releasing&&c.before===null&&settled.status==='own-orchard-j-reservation'&&settled.state==='reserved')
        actualNewReserveReads.set(settled,db);
      return settled;
    }catch{
      if(attempt.pending){held=attempt.pending;host.pause(true);return unknown();}
      return deny('orchard-j-unavailable');
    }finally{root=undefined;busy=false;}
  }
  function lookup(s:S,request:unknown){
    if(schemaPin===undefined||held||busy||host.cropBusy()||!idle()||!key(request))return deny('orchard-j-unavailable');
    busy=true;
    try {
      const a=businessSeat(s,false),r=a&&read(a,request);
      return r&&(request===r.request||request===r.release)&&idle()&&sameSeat(businessSeat(s,false),r)
        ?reply(r):deny('no-own-orchard-j-reservation');
    }catch{return deny('orchard-j-unavailable');}finally{busy=false;}
  }
  function readPrivateOwnCurrent(s:S){
    const selected=host.privateCold;
    if(!selected||busy||held||host.cropBusy()||!idle()||!coldReadable())return null;
    busy=true;
    try{
      const a=businessSeat(s,false);
      if(a?.actorId!==selected.actorId||a.visit!==selected.visit)return null;
      const r=read(a);
      return r&&r.release===null&&sameSeat(businessSeat(s,false),a)&&idle()&&coldReadable()?reply(r):null;
    }catch{return null;}finally{busy=false;}
  }
  function reconcile(s:S,request:unknown){
    const c=held;
    if(!c||busy||request!==c.request)return deny('no-held-orchard-j-reservation');
    busy=true;
    try{return finish(c,a=>sameSeat(businessSeat(s,true),a));}
    catch{return unknown();}finally{busy=false;}
  }
  function settleRevoked(actor:string,visit:number,verified:()=>boolean){
    const c=held;
    if(!c||busy||c.after.actorId!==actor||c.after.visit!==visit||!businessRow(c.after))return false;
    busy=true;
    try{finish(c,chosen?()=>businessRow(c.after)&&verified()&&businessRow(c.after):verified);return !held;}
    catch{return false;}finally{busy=false;}
  }
  return {install,ownsActiveRoot,readInOwnedMillRoot,readForOwnedChapter,reservedForSow,
    hidesFreeStock:(a:Seat)=>{
      if(!chosen)return read(a)?.release===null;
      if(!businessRow(a))return true;
      const hidden=read(a)?.release===null;
      return !businessRow(a)||hidden;
    },
    ...(host.privateCold?{privateCold:Object.freeze({read:readPrivateCold,reopen:reopenPrivateCold,current:readPrivateOwnCurrent})}:{}),
    busy:()=>busy,held:()=>held!==undefined,reconcile,settleRevoked,
    actions:Object.freeze({reserve:(s:S,request:string)=>mutate(s,request,false),
      cancel:(s:S,reservationRequest:string,request:string)=>mutate(s,request,true,reservationRequest),lookup})};
}
