/** Actual existing-account carrier, four-room native player and one-use turn tokens. */
import {Buffer} from 'node:buffer';
import {createHash,randomUUID} from 'node:crypto';
import {BASE_MOVE_SPEED,BodyState,RADIUS_PLAYER,TICK_MS} from '../../../shared/types/physics.ts';
import {EntityKind,StateFlagIndex} from '../../../shared/types/wire.ts';
import {decodePacket,dequantizePos,quantizePos,PacketOp} from '../../../shared/net/delta.ts';
import {DCKA_CROSS_OPS,isDckaCrossOp,parseDckaGameCommand,type DckaBusinessCommand,type DckaDirection,type DckaGameCommand,
  type DckaGameReceipt,type DckaGroundView,type DckaOp} from '../../../shared/types/r2_original_dawn_creek_kiln_archive_private_play.ts';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession} from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {readOriginalDawnCreekKilnArchiveOwner} from '../auth/r2_original_dawn_creek_kiln_archive_owner.ts';
import {readOriginalNodeSqliteNativeTransactionActive,type SqlConnection} from '../db/driver.sqlite.ts';
import {crossingGameReceipt,readDawnCreekKilnArchiveRoot,readDawnCreekKilnArchiveRoomRoot,readOriginalDawnCreekKilnArchiveFile,
  type DawnCreekKilnArchiveActorOperation,type DawnCreekKilnArchiveFile,type DawnCreekKilnArchiveFileAccess,type DawnCreekKilnArchiveRoot,
  type DawnCreekKilnArchiveRoomRootView} from '../db/r2_original_dawn_creek_kiln_archive_private_file.ts';
import {nextDawnCreekKilnArchiveCrossing,parseDawnCreekKilnArchiveCrossingAction,type DawnCreekKilnArchiveCrossingReceipt}
  from '../db/r2_dawn_creek_kiln_archive_crossing_journal.ts';
import type {DawnWestRoundtripEndpoint} from '../db/r2_dawn_west_roundtrip_journal.ts';
import {RoomRole,RoomStatus,observePlayerLedger,loadPlayerEquipmentState,
  PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_VERSION,PLAYER_LEDGER_TOTAL_KEY} from '../db/repo.ts';
import {canDawnCreekKilnArchiveMove,pinDawnCreekKilnArchiveNativeCrossing,DAWN_CREEK_KILN_ARCHIVE_NATIVE_SITES}
  from '../sim/r2_dawn_creek_kiln_archive_native.ts';
import {advanceDckaDawnIncumbentFrame,advanceDawnCreekKilnArchiveNativeFrame,readDawnCreekKilnArchiveNativeBeaverCommand,
  dckaArchiveLeafCanLeave,listDckaBusinessOffers,projectDckaBusinessLines} from './r2_dawn_creek_kiln_archive_work.ts';
import type {WorldSim} from '../sim/world_sim.ts';
import {RoomRuntime,type TrustedVisitLanding} from './room.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayDrain,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {DCKA_PATHS} from '../world/r2_dawn_creek_kiln_archive_layout.ts';
type RoomScope=DawnCreekKilnArchiveRoomRootView;
const directions=Object.freeze({north:[0,-1],east:[1,0],south:[0,1],west:[-1,0],wait:[0,0]} as const);
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&!Object.is(x,-0);
const frame=(x:unknown):x is number=>whole(x)&&x<=0xffffffff;
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
const digest=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const normal=StateFlagIndex[BodyState.NORMAL];
const emptyLedger=JSON.stringify({[PLAYER_LEDGER_VERSION_KEY]:PLAYER_LEDGER_VERSION,[PLAYER_LEDGER_TOTAL_KEY]:0});
const profile='id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
  'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
const profileKeys=profile.split(',');
function readProfile(root:DawnCreekKilnArchiveRoot,v:RoomScope,room:RoomRuntime,world:WorldSim,raw:SqlConnection){
  const actor=v.ownerId;
  if(!v.current()||v.room!==room||v.world!==world||v.raw!==raw)return null;
  const users=raw.all('SELECT '+profile+' FROM main.users LIMIT 2',[]),u=users[0],
    members=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players WHERE room_id=? LIMIT 2',[room.id]),m=members[0],
    gear=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),g=gear[0],
    rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms LIMIT 5',[]),r=rooms.find(x=>x.id===room.id);
  if(users.length!==1||u?.id!==actor||members.length!==1||m?.user_id!==actor||m.room_id!==room.id||
     m.role!==RoomRole.OWNER||!whole(m.joined_at)||!whole(m.last_seen_at)||m.last_seen_at<m.joined_at||
     !(m.snapshot_blob instanceof Uint8Array)||m.snapshot_blob.length===0||m.snapshot_blob.length>65536||
     gear.length!==1||g?.user_id!==actor||!whole(g.saved_at)||g.equipment_json!=='{"$v":1,"data":{"equipment":[]}}'||
     rooms.length!==4||!rooms.every(x=>x.owner_id===actor&&x.status===RoomStatus.CLOSED&&frame(x.world_tick))||
     !Object.values(v.rooms).every(x=>rooms.some(y=>y.id===x.room.id))||
     !r||r.world_tick!==v.frame||v.tick!==v.frame||u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||
     !whole(u.max_hp)||u.max_hp<u.hp||!finite(u.pos_x)||!finite(u.pos_y)||u.pos_z!==0||
     !whole(u.dir)||u.dir>3||u.state_flag!==0||u.carrying_entity_id!==null||
     u.weapon_id!==0&&u.weapon_id!==null||u.held_item_id!==0&&u.held_item_id!==null||
     u.ai_weapon_recipe_hash!==null||u.home_room_id!==null||u.talent_json!=='[]'||u.inventory_json!==emptyLedger||
     !canDawnCreekKilnArchiveMove(root,raw,world,u.pos_x,u.pos_y))return null;
  const bag=observePlayerLedger(v.db,actor),equipment=loadPlayerEquipmentState(v.db,actor),p=decodePacket(m.snapshot_blob);
  if(bag.kind!=='canonical-empty'||bag.ledger.total!==0||bag.ledger.counts.size!==0||
     equipment.corrupt||equipment.equipment.length!==0||p.op!==PacketOp.FULL||p.tick!==v.tick||
     p.ackedSeq!==-1||p.bytesConsumed!==m.snapshot_blob.length||p.removed.length!==0)return null;
  const roomsIn=p.upserts.filter(e=>e.kind===EntityKind.ROOM),people=p.upserts.filter(e=>e.kind===EntityKind.PLAYER),a=people[0];
  const wildlife=p.upserts.filter(e=>e.kind===EntityKind.WILDLIFE);
  // The protected beaver is a scene projection only. Its authentic route and
  // custody are separately restored by the native chapter world. Never use
  // this historical FULL row to mint or reactivate a beaver or move permit.
  if(p.upserts.length!==2+wildlife.length||
     wildlife.length>(v.region==='creek'?1:0)||wildlife.some(w=>
       w.id!=='mob_beaver#r2-creek-protected-adult'||w.fields.mobId!=='mob_beaver'||w.fields.tameOwnerId!==''||
       typeof w.fields.x!=='number'||w.fields.x<0||w.fields.x>=96||
       typeof w.fields.y!=='number'||w.fields.y<0||w.fields.y>=72||
       typeof w.fields.z!=='number'||w.fields.z< -1||w.fields.z>3||
       !whole(w.fields.hp)||w.fields.hp===0||!whole(w.fields.maxHp)||w.fields.hp>w.fields.maxHp)||
     roomsIn.length!==1||roomsIn[0]?.id!==room.id||people.length!==1||
     !a||a.id!==actor||a.fields.x!==dequantizePos(quantizePos(u.pos_x))||
     a.fields.y!==dequantizePos(quantizePos(u.pos_y))||a.fields.z!==0||a.fields.hp!==u.hp||
     a.fields.maxHp!==u.max_hp||a.fields.level!==1||a.fields.dir!==u.dir||
     a.fields.weaponId!==0||a.fields.heldItemId!==0||a.fields.stateFlag!==normal||!v.current())return null;
  const bytes=Buffer.from(m.snapshot_blob),image=JSON.stringify([
    'dawn-creek-kiln-archive-native-v6-owner@1',v.worldSaveId,v.saveEpoch,v.installation,room.id,v.terrainEpochRef,
    v.region,v.visit,v.tick,profileKeys.map(k=>u[k]),m.joined_at,m.last_seen_at,
    bytes.toString('base64'),g.equipment_json,g.saved_at,
  ]);
  return Object.freeze({frame:v.tick,x:u.pos_x,y:u.pos_y,dir:u.dir,hp:u.hp,maxHp:u.max_hp,seenAt:m.last_seen_at,bytes,image,digest:digest(image)});
}
function readBody(root:DawnCreekKilnArchiveRoot,v:RoomScope,room:RoomRuntime,world:WorldSim){
  const p=RoomRuntime.prototype.pinDawnCreekKilnArchiveActor.call(room,root,world),body=p?.body,
    owner=v.ownerId,row=room.playerState(owner),hp=world.vitalsOf(owner),all=world.exportPlayerSnapshots(),one=all[0],
    bag=room.exportPlayerLedgers().get(owner);
  if(!p?.current()||!body||body.radius!==RADIUS_PLAYER||body.state!==BodyState.NORMAL||body.z!==0||
     body.vz!==0||body.carriedBy!==null||body.carrying!==null||!row||row.stateFlag!==normal||
     row.weaponId!==0||row.heldItemId!==0||row.carryingEntityId!==''||row.aiWeaponRecipeHash!==''||
     !hp||hp.downed!==false||!whole(hp.hp)||hp.hp===0||!whole(hp.maxHp)||hp.hp>hp.maxHp||
     all.length!==1||one?.userId!==owner||one.level!==1||one.exp!==0||one.x!==body.x||one.y!==body.y||one.z!==0||
     one.hp!==hp.hp||row.maxHp!==hp.maxHp||one.talent?.length!==0||one.equipment?.length!==0||
     (one.heldItemId??0)!==0||(world.weaponOf(owner)??0)!==0||!bag||bag.total!==0||bag.counts.size!==0||
     Object.keys(bag.quests??{}).length!==0||(bag.mainline??0)!==0||(bag.witness?.length??0)!==0||
     !canDawnCreekKilnArchiveMove(root,v.raw,world,body.x,body.y))return null;
  return Object.freeze({...p,dir:row.dir,hp:hp.hp,maxHp:hp.maxHp});
}
function endpoint(root:DawnCreekKilnArchiveRoot,v:RoomScope,room:RoomRuntime,world:WorldSim,raw:SqlConnection):DawnWestRoundtripEndpoint|null{
  const before=readBody(root,v,room,world);
  if(!before?.current()||!RoomRuntime.prototype.checkpointDawnCreekKilnArchiveActor.call(room,root,world))return null;
  const p=readProfile(root,v,room,world,raw),after=readBody(root,v,room,world);
  if(!p||!after?.current()||!before.current()||after.body!==before.body||before.bodyRef!==after.bodyRef||
     p.x!==after.body.x||p.y!==after.body.y||p.dir!==after.dir||p.hp!==after.hp||p.maxHp!==after.maxHp||
     p.frame!==before.frame||p.frame!==after.frame||p.seenAt<v.nowMs||!v.current())return null;
  return Object.freeze({roomId:room.id,terrainEpochRef:v.terrainEpochRef,frame:p.frame,tick:p.frame,
    bodyRef:before.bodyRef,profileDigest:p.digest});
}

export function captureDawnCreekKilnArchivePlayer(root:DawnCreekKilnArchiveRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection):string|null{
  try{
    const v=readDawnCreekKilnArchiveRoomRoot(root,'capture',room,world,raw,'active');
    if(!v)return null;
    const e=endpoint(root,v,room,world,raw),p=readProfile(root,v,room,world,raw);
    return e&&p&&e.profileDigest===p.digest&&v.current()?p.image:null;
  }catch{return null;}
}
export function resumeDawnCreekKilnArchivePlayer(root:DawnCreekKilnArchiveRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection,sealed:string):boolean{
  try{
    const v=readDawnCreekKilnArchiveRoomRoot(root,'resume',room,world,raw,'active');
    if(!v||v.journal.active.visit!==v.visit||v.writerGeneration!==v.visit||
       v.journal.active.region!==v.region||room!==v.rooms[v.region].room)return false;
    const saved=readProfile(root,v,room,world,raw);
    if(!saved||saved.image!==sealed||world.frame!==saved.frame)return false;
    const stable=()=>v.current()&&readProfile(root,v,room,world,raw)?.image===sealed;
    const landing:TrustedVisitLanding=Object.freeze({actorId:v.ownerId,profileRoom:room.id,x:saved.x,y:saved.y,check:stable});
    if(!stable()||!RoomRuntime.prototype.joinDawnCreekKilnArchiveSelected.call(room,root,world,landing,
      {tick:saved.frame,snapshot:saved.bytes}).ok)return false;
    const live=readBody(root,v,room,world);
    return !!live&&live.body.x===saved.x&&live.body.y===saved.y&&live.dir===saved.dir&&live.hp===saved.hp&&
      live.maxHp===saved.maxHp&&live.frame===saved.frame&&live.current()&&stable()&&
      room.lastStartingInventory?.verdict==='SKIPPED'&&room.lastStartingInventory.total===0;
  }catch{return false;}
}


export function admitDawnCreekKilnArchivePlayer(root:DawnCreekKilnArchiveRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection):boolean{
  try{
    const v=readDawnCreekKilnArchiveRoomRoot(root,'admit',room,world,raw,'active');
    if(!v||v.region!=='dawn'||v.visit!==0||v.writerGeneration!==0||v.frame!==0||!v.mayCheckpointPlayer())return false;
    const [tx,ty]=DAWN_CREEK_KILN_ARCHIVE_NATIVE_SITES.dawn.entry,x=tx+.5,y=ty+.5;
    const current=()=>v.current()&&v.mayCheckpointPlayer()&&canDawnCreekKilnArchiveMove(root,raw,world,x,y);
    const landing:TrustedVisitLanding=Object.freeze({actorId:v.ownerId,profileRoom:null,x,y,check:current});
    if(!current()||!RoomRuntime.prototype.joinDawnCreekKilnArchiveSelected.call(room,root,world,landing,null).ok)return false;
    const e=endpoint(root,v,room,world,raw),b=readBody(root,v,room,world);
    return !!e&&!!b?.current()&&b.body.x===x&&b.body.y===y&&room.lastStartingInventory?.verdict==='SKIPPED'&&
      room.lastStartingInventory.total===0&&v.current();
  }catch{return false;}
}

const no=Object.freeze({status:'not-run'} as const);
const unknown=Object.freeze({status:'unknown'} as const);
type Outcome=Readonly<{status:'committed'|'historical';receipt:DckaGameReceipt}|{status:'not-run'|'unknown'|'absent'}>;
type Link={peer:OwnedDirectPlayPeer;epoch:string;visit:RoomScope['visit'];region:RoomScope['region'];
  retired:boolean;lastAt:number|null};
type Turn=Readonly<{file:DawnCreekKilnArchiveFile;op:DawnCreekKilnArchiveActorOperation;seatRef:string;current():boolean}>;
const turns=new WeakMap<()=>boolean,Turn>();
export function readDawnCreekKilnArchiveActorTurn(verify:()=>boolean,file:DawnCreekKilnArchiveFile,op:DawnCreekKilnArchiveActorOperation):Turn|null{
  const t=turns.get(verify);
  return t?.file===file&&t.op===op&&t.current()&&verify()?t:null;
}
const drainBrand:unique symbol=Symbol('actual physically drained four-region game carrier');
export type DawnCreekKilnArchiveActorDrain=Readonly<{[drainBrand]:true}>;
const drains=new WeakMap<DawnCreekKilnArchiveActorDrain,Readonly<{file:DawnCreekKilnArchiveFile;current():boolean}>>();
export function readDawnCreekKilnArchiveActorDrain(file:DawnCreekKilnArchiveFile,token:DawnCreekKilnArchiveActorDrain){
  const p=drains.get(token);
  return p?.file===file&&p.current()?p:null;
}
function available(v:RoomScope,op:typeof DCKA_CROSS_OPS[number]){
  if(!v.prior||!nextDawnCreekKilnArchiveCrossing(v.journal,op))return false;
  if(op==='depart-south'&&!v.chapter||op==='depart-k9'&&(!v.nightComplete||v.nightStage==='held')||
     op==='return-south'&&v.nightStage==='held'||op==='return-p0'&&!dckaArchiveLeafCanLeave(v))return false;
  return true;
}
function nativeGround(v:RoomScope,x:number,y:number):DckaGroundView|null{
  try{
    const site=DAWN_CREEK_KILN_ARCHIVE_NATIVE_SITES[v.region],{grid,fluid}=v.world,{width:w,height:h}=site;
    const x0=Math.max(0,Math.min(w-15,Math.floor(x)-7)),y0=Math.max(0,Math.min(h-15,Math.floor(y)-7));
    const width=Math.min(w-x0,15),height=Math.min(h-y0,15);
    let cells='';
    for(let j=y0;j<y0+height;j++)for(let i=x0;i<x0+width;i++){
      const q=grid.getChunk(i>>4,j>>4);
      if(!q||!fluid.inBounds(i,j))return null;
      const tile=grid.fieldsAt(i,j),water=fluid.amountAt(i,j);
      if(!tile||!Number.isFinite(water))return null;
      cells+=grid.isSolidAt(i,j)?'X':water>0?'~':tile.obj>0?'#':'.';
    }
    return v.current()&&grid===v.world.grid&&fluid===v.world.fluid?Object.freeze({x0,y0,width,height,cells}):null;
  }catch{return null;}
}
const crossingLabels:Readonly<Record<typeof DCKA_CROSS_OPS[number],string>>=Object.freeze({
  'depart-west':'晨曦西门','depart-south':'溪湾南崖','depart-k9':'夜窑班后货道','return-p0':'回页货道入口',
  'return-south':'夜窑溪湾口','return-west':'溪湾晨曦口',
});
export function prepareDawnCreekKilnArchiveActor(file:DawnCreekKilnArchiveFileAccess,accounts:LocalAccountAuthenticator,
    controller:LocalAccountHttpController,session:LocalAuthSession,route:Readonly<{origin:string;path:string}>){
  const initial=readOriginalDawnCreekKilnArchiveOwner(file.owner),{raw}=file;
  if(!initial||readOriginalDawnCreekKilnArchiveFile(file.file)!==file||route.origin!==initial.origin||
     !isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts)||
     !initial.uses(accounts,controller)||!initial.observeSameSession(session))return null;
  const transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let link:Link|null=null,held=false,working=false,stopped=false;
  let drainToken:DawnCreekKilnArchiveActorDrain|null=null;
  const sameOwner=()=>readOriginalDawnCreekKilnArchiveOwner(file.owner)===initial&&initial.uses(accounts,controller)&&
    initial.observeSameSession(session)!==null&&readOriginalDawnCreekKilnArchiveFile(file.file)===file;
  const truePeer=(l:Link)=>link===l&&l.peer.session===session&&sameOwner()&&transport.ownsCurrentPeer(l.peer);
  const here=(p:OwnedDirectPlayPeer)=>link?.peer===p&&!link.retired&&!stopped&&truePeer(link);
  const canSend=(p:OwnedDirectPlayPeer)=>link?.peer===p&&!stopped&&truePeer(link);
  const holdUnknown=()=>{held=true;file.hold();return unknown;};
  function scoped<T>(l:Link,op:DawnCreekKilnArchiveActorOperation,allowed:()=>boolean,work:(p:()=>boolean)=>T):T|null{
    const current=()=>truePeer(l)&&allowed();
    if(!current())return null;
    const p:()=>boolean=()=>turns.get(p)?.current()===true;
    turns.set(p,Object.freeze({file:file.file,op,seatRef:l.epoch,current}));
    try{return p()?work(p):null;}finally{turns.delete(p);}
  }
  function attach(peer:OwnedDirectPlayPeer):string|null{
    if(link||working||held||stopped||peer.session!==session||!sameOwner()||!transport.ownsCurrentPeer(peer))return null;
    const a=file.read();
    if(!a||!sameOwner())return null;
    const l:Link={peer,epoch:randomUUID(),visit:a.visit,region:a.region,retired:false,lastAt:null};
    link=l;
    const pinned=scoped(l,'pin',()=>!stopped&&!held,p=>file.readTurn('pin',p,t=>{
      const v=readDawnCreekKilnArchiveRoot(t,raw,'idle');
      return !!v&&v.visit===l.visit&&v.region===l.region&&!!readBody(t,v,v.room,v.world)?.current();
    }));
    if(!pinned){link=null;return null;}
    return l.epoch;
  }
  function detach(peer:OwnedDirectPlayPeer){
    const l=link;
    if(!l||peer!==l.peer||!peer.physical.destroyed||working)return false;
    link=null;return true;
  }
  function model(peer:OwnedDirectPlayPeer,allow:boolean){
    const l=link;
    if(!l||!here(peer)||working)return null;
    return scoped(l,'chapter-read',()=>!stopped&&!l.retired,p=>file.readTurn('chapter-read',p,t=>{
      const v=readDawnCreekKilnArchiveRoot(t,raw,'idle');
      if(!v||v.visit!==l.visit||v.region!==l.region)return null;
      const b=readBody(t,v,v.room,v.world);
      if(!b?.current())return null;
      const ops:DckaOp[]=[];
      if(allow&&!held){
        for(const op of DCKA_CROSS_OPS)if(available(v,op)&&pinDawnCreekKilnArchiveNativeCrossing(t,raw,'idle',op)?.current())
          ops.push(op);
        ops.push(...listDckaBusinessOffers(t,raw));
      }
      const ground=nativeGround(v,b.body.x,b.body.y);
      if(!b.current()||!ground)return null;
      const seams=DCKA_CROSS_OPS.filter(op=>!!nextDawnCreekKilnArchiveCrossing(v.journal,op)).map(op=>{
        const [x,y]=DCKA_PATHS[op].foot;return crossingLabels[op]+'（'+x+'，'+y+'）';
      });
      const lines=[...projectDckaBusinessLines(v.business,v.region),...(seams.length?['原路脚点：'+seams.join('；')]:[])];
      return Object.freeze({region:v.region,visit:v.visit,frame:v.frame,x:b.body.x,y:b.body.y,ground,
        lines:Object.freeze(lines),operations:Object.freeze([...new Set(ops)])});
    }));
  }
  function sealNativeFrame(l:Link,frameNo:number):boolean{
    if(l.region!=='creek'||l.visit!==1)return true;
    const allowed=()=>working&&truePeer(l)&&!l.retired&&!held&&!stopped;
    let loops=0;
    while(++loops<=4){
      const next=scoped(l,'chapter-read',allowed,p=>file.readTurn('chapter-read',p,t=>{
        const v=readDawnCreekKilnArchiveRoot(t,raw,'idle');
        if(!v||v.frame!==frameNo||v.region!=='creek'||v.visit!==1)return undefined;
        return readDawnCreekKilnArchiveNativeBeaverCommand(t,raw);
      }));
      if(!next)return false;
      if(next.status==='none')return true;
      const q=next.command;
      if((q.action!=='native-beaver-pick'&&q.action!=='native-beaver-deposit'&&q.action!=='native-beaver-home')||
        q.attemptEpoch!==l.epoch)return false;
      const op=q.action;
      const done=scoped(l,'ecology',allowed,p=>file.runInternalWork({op,ref:q.ref,attemptEpoch:q.attemptEpoch},p));
      if(done?.status!=='native-committed')return false;
    }
    return false;
  }
  function move(peer:OwnedDirectPlayPeer,dir:DckaDirection):'moved'|'blocked'|'unknown'{
    const l=link;
    if(!l||!here(peer)||held||working||!Object.hasOwn(directions,dir))return 'unknown';
    working=true;
    const allowed=()=>working&&truePeer(l)&&!l.retired&&!held&&!stopped;
    try{
      const started=scoped(l,'move',allowed,p=>file.readTurn('move',p,root=>{
        const v=readDawnCreekKilnArchiveRoot(root,raw,'idle');
        if(!v||v.visit!==l.visit||v.region!==l.region)return null;
        const b=readBody(root,v,v.room,v.world),now=v.room.clock.nowMs();
        if(!b?.current()||!whole(now)||l.lastAt!==null&&now-l.lastAt<TICK_MS)return null;
        const {body}=b,[dx,dy]=directions[dir],sx=body.x,sy=body.y,d=BASE_MOVE_SPEED*TICK_MS/1000,x=sx+dx*d,y=sy+dy*d;
        if(!canDawnCreekKilnArchiveMove(root,raw,v.world,x,y)||!canDawnCreekKilnArchiveMove(root,raw,v.world,(x+sx)/2,(y+sy)/2))
          return Object.freeze({kind:'blocked' as const});
        const advance=()=>RoomRuntime.prototype.advanceDawnCreekKilnArchiveSelected.call(v.room,root,v.world);
        const advanced=v.region==='dawn'?advanceDckaDawnIncumbentFrame(root,raw,advance):
          v.region==='creek'&&v.visit===1?advanceDawnCreekKilnArchiveNativeFrame(root,raw,v.world,advance):advance();
        if(!advanced){holdUnknown();return null;}
        l.lastAt=now;
        return Object.freeze({kind:'advanced' as const,body,frame:b.frame,bodyRef:b.bodyRef,room:v.room,world:v.world,sx,sy,x,y,d});
      }));
      if(held)return 'unknown';
      if(!started||started.kind==='blocked')return 'blocked';
      if(!sealNativeFrame(l,started.frame+1)){holdUnknown();return 'unknown';}
      if(dir==='wait')return 'moved';
      const result=scoped(l,'move',allowed,p=>file.readTurn('move',p,root=>{
        const v=readDawnCreekKilnArchiveRoot(root,raw,'idle');
        if(!v||v.room!==started.room||v.world!==started.world||v.visit!==l.visit)return null;
        const b=readBody(root,v,v.room,v.world);
        if(!b?.current()||b.frame!==started.frame+1||b.body!==started.body||b.bodyRef!==started.bodyRef||
           b.body.x!==started.sx||b.body.y!==started.sy||!allowed())return null;
        const moved=RoomRuntime.prototype.moveDawnCreekKilnArchiveSelected.call(v.room,root,v.world,
          {tick:b.frame,x:started.x,y:started.y,z:0,speedMul:1});
        if(!b.current()||!allowed()||Math.hypot(b.body.x-started.sx,b.body.y-started.sy)>started.d+1e-6||
          !canDawnCreekKilnArchiveMove(root,raw,v.world,(b.body.x+started.sx)/2,(b.body.y+started.sy)/2)||
          !canDawnCreekKilnArchiveMove(root,raw,v.world,b.body.x,b.body.y))return null;
        return moved.allowed;
      }));
      if(typeof result!=='boolean'){holdUnknown();return 'unknown';}
      return result?'moved':'blocked';
    }catch{holdUnknown();return 'unknown';}finally{working=false;}
  }
  function lookup(peer:OwnedDirectPlayPeer,value:unknown):Outcome{
    const l=link,c=parseDckaGameCommand(value);
    if(!l||!c||!canSend(peer)||working)return unknown;
    const r=scoped(l,'lookup',()=>!working&&!stopped,p=>file.lookup(c,p));
    if(!r||r.status==='native-committed')return unknown;
    return r;
  }
  function cross(l:Link,c:DckaGameCommand):Outcome{
    const action=parseDawnCreekKilnArchiveCrossingAction({action:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch});
    if(!action||l.retired||held||working||!here(l.peer)||action.attemptEpoch!==l.epoch)return unknown;
    const checkable=scoped(l,'pin',()=>!working&&!held&&!l.retired,p=>file.readTurn('pin',p,root=>{
      const v=readDawnCreekKilnArchiveRoot(root,raw,'idle');
      return !!v&&v.visit===l.visit&&v.region===l.region&&available(v,action.action)&&
        pinDawnCreekKilnArchiveNativeCrossing(root,raw,'idle',action.action)?.current()===true;
    }));
    if(!checkable)return no;
    let outcome:'committed'|'not-run'|'unknown'|null=null;
    const accepted:{receipt:DawnCreekKilnArchiveCrossingReceipt|null}={receipt:null};
    working=true;
    const current=()=>working&&truePeer(l)&&!l.retired&&!held;
    try{
      outcome=scoped(l,'cross',current,proof=>file.runCross(action,proof,(sourceRoot,targetRoot,commit,captureSettlement,beginStage)=>{
        const before=readDawnCreekKilnArchiveRoot(sourceRoot,raw,'active'),
          target=readDawnCreekKilnArchiveRoot(targetRoot,raw,'active'),
          witness=pinDawnCreekKilnArchiveNativeCrossing(sourceRoot,raw,'active',action.action),
          edge=before?nextDawnCreekKilnArchiveCrossing(before.journal,action.action):null;
        if(!before||!target||!edge||!available(before,action.action)||before.visit!==l.visit||before.region!==l.region||
           edge.fromVisit!==before.visit||edge.fromRegion!==before.region||edge.toVisit!==target.visit||edge.toRegion!==target.region||
           before.prior===null||before.journal!==target.journal||before.journal.active.visit!==l.visit||before.journal.active.region!==l.region||
           before.writerGeneration!==l.visit||target.writerGeneration!==before.writerGeneration||
           !witness?.current()||!current()||before.room===target.room||
           before.room.id!==witness.source.roomId||target.room.id!==witness.target.roomId)return false;
        const originBody=readBody(sourceRoot,before,before.room,before.world);
        if(!originBody?.current()||originBody.afk||originBody.body!==witness.source.body||
           originBody.bodyRef!==witness.source.bodyRef)return false;
        const sx=originBody.body.x,sy=originBody.body.y;
        let targetBodyRef:string|null=null,nativeReceipt:DawnCreekKilnArchiveCrossingReceipt|null=null,
          nativeTarget:typeof originBody.body|null=null;
        if(!captureSettlement((sourceSettle,targetSettle,verdict)=>{
          // File independently distinguishes exact durable commit/rollback.
          // Re-read the correct actual native seats before removing either
          // side; absence or a queued deletion cannot prove a valid settle.
          const old=readDawnCreekKilnArchiveRoot(sourceSettle,raw,'idle'),
            next=readDawnCreekKilnArchiveRoot(targetSettle,raw,'idle');
          if(!old||!next||old.room!==before.room||old.world!==before.world||old.visit!==before.visit||old.region!==before.region||
             next.room!==target.room||next.world!==target.world||next.visit!==target.visit||next.region!==target.region||old.journal!==next.journal)return false;
          const retained=()=> {
            const p=readBody(sourceSettle,old,old.room,old.world);
            return !!p?.current()&&p.body===originBody.body&&p.bodyRef===originBody.bodyRef&&
              p.frame===originBody.frame&&p.body.x===sx&&p.body.y===sy&&p.hp===originBody.hp&&
              p.maxHp===originBody.maxHp&&p.dir===originBody.dir;
          };
          if(verdict==='rolled-back')return old.journal.active.visit===old.visit&&old.journal.active.region===old.region&&
            old.journal.active.writerGeneration===old.writerGeneration&&retained()&&
            RoomRuntime.prototype.settleDawnCreekKilnArchiveRemoval.call(next.room,targetSettle,next.world,targetBodyRef)&&
            retained()&&next.current()&&old.current();
          const savedReceipt=nativeReceipt;
          if(!savedReceipt||!nativeTarget||!targetBodyRef||next.journal.active.visit!==next.visit||next.journal.active.region!==next.region||
             next.journal.active.writerGeneration!==next.writerGeneration)return false;
          const copied=next.journal.receipts.at(-1);
          if(!copied||JSON.stringify(copied)!==JSON.stringify(savedReceipt))return false;
          const provesTarget=()=>{
            const p=readBody(targetSettle,next,next.room,next.world),image=readProfile(targetSettle,next,next.room,next.world,raw);
            return !!p?.current()&&p.body===nativeTarget&&p.bodyRef===targetBodyRef&&
              p.frame===copied.to.frame&&image?.digest===copied.to.profileDigest&&image.frame===p.frame&&
              image.x===p.body.x&&image.y===p.body.y&&image.hp===p.hp&&image.maxHp===p.maxHp&&image.dir===p.dir&&
              next.current();
          };
          return retained()&&provesTarget()&&
            RoomRuntime.prototype.settleDawnCreekKilnArchiveRemoval.call(old.room,sourceSettle,old.world,originBody.bodyRef)&&
            provesTarget()&&old.current();
        }))return false;
        const from=endpoint(sourceRoot,before,before.room,before.world,raw);
        if(!from||!witness.current()||!current())return false;
        const stable=()=>current()&&before.current()&&target.current()&&originBody.current();
        const landing:TrustedVisitLanding=Object.freeze({
          actorId:before.ownerId,profileRoom:before.room.id,x:witness.target.x,y:witness.target.y,
          check(kind:Parameters<TrustedVisitLanding['check']>[0]){
            if(!stable())return false;
            if(kind==='empty')return witness.current();
            const p=target.world.physics.bodies.get(before.ownerId);
            return !!p&&p.id===before.ownerId&&p.x===witness.target.x&&p.y===witness.target.y&&
              p.z===0&&p.vz===0&&p.state===BodyState.NORMAL&&p.radius===RADIUS_PLAYER&&
              p.carriedBy===null&&p.carrying===null&&target.world.playerCount===1&&canDawnCreekKilnArchiveMove(targetRoot,raw,target.world,p.x,p.y);
          },
        });
        if(!beginStage()||!stable()||!target.mayCheckpointPlayer())return false;
        const joined=RoomRuntime.prototype.joinDawnCreekKilnArchiveSelected.call(target.room,targetRoot,target.world,landing,null);
        const own=RoomRuntime.prototype.pinDawnCreekKilnArchiveActor.call(target.room,targetRoot,target.world);
        targetBodyRef=own?.bodyRef??null;
        if(!joined.ok||!own?.current()||!witness.staged(own.body,own.bodyRef,targetRoot)||!stable()||
           target.room.lastStartingInventory?.verdict!=='SKIPPED'||target.room.lastStartingInventory.total!==0)return false;
        const to=endpoint(targetRoot,target,target.room,target.world,raw),after=readBody(targetRoot,target,target.room,target.world);
        if(!to||!after?.current()||to.bodyRef!==own.bodyRef||after.body!==own.body||
           after.hp!==originBody.hp||after.maxHp!==originBody.maxHp||after.dir!==originBody.dir||
           !witness.staged(own.body,own.bodyRef,targetRoot)||!stable())return false;
        const receipt:DawnCreekKilnArchiveCrossingReceipt=Object.freeze({
          ...action,...edge,transferRef:randomUUID(),from,to,prior:before.prior,
          chapter:action.action==='depart-west'?null:before.chapter,
          night:before.business.anchors.night,comparison:before.business.anchors.comparison,
        });
        nativeReceipt=receipt;nativeTarget=own.body;
        if(!commit(receipt)||!current())return false;
        accepted.receipt=receipt;return true;
      }));
      if(outcome==='committed'){
        // Old actual H becomes read-only immediately. The destination can
        // only bind after this exact old physical C positively retires.
        l.retired=true;
        if(accepted.receipt)return Object.freeze({status:'committed',receipt:crossingGameReceipt(accepted.receipt)} as const);
        return holdUnknown();
      }
      if(outcome==='not-run')return no;
      return holdUnknown();
    }catch{return holdUnknown();}
    finally{working=false;}
  }

  function act(peer:OwnedDirectPlayPeer,value:unknown):Outcome{
    const l=link,c=parseDckaGameCommand(value);
    if(!l||!c||!here(peer)||held||working||c.attemptEpoch!==l.epoch)return unknown;
    if(isDckaCrossOp(c.op))return cross(l,c);
    working=true;
    try{
      const out=scoped(l,'chapter',()=>working&&!held&&!l.retired&&!stopped,
        proof=>file.runWork(c as DckaBusinessCommand,proof));
      if(!out||out.status==='unknown'||out.status==='native-committed')return holdUnknown();
      return out;
    }catch{return holdUnknown();}finally{working=false;}
  }
  function ready(){
    return !held&&!stopped&&!working&&sameOwner()&&transport.intakeCurrent()&&file.read()!==null;
  }
  function stop(){
    stopped=true;
    transport.stopThisTransport();
  }
  function drain(proof:OwnedDirectPlayDrain,carrier:()=>boolean){
    const current=()=>stopped&&!held&&!working&&link===null&&sameOwner()&&transport.ownsCurrentDrain(proof)&&carrier();
    if(!current()||drainToken!==null)return null;
    const token:DawnCreekKilnArchiveActorDrain=Object.freeze({[drainBrand]:true as const});
    drains.set(token,Object.freeze({file:file.file,current}));drainToken=token;
    return current()?token:null;
  }
  return Object.freeze({transport,attach,detach,here,canSend,model,move,act,lookup,ready,stop,drain,
    retired:(p:OwnedDirectPlayPeer)=>link?.peer===p&&link.retired&&canSend(p)});
}
