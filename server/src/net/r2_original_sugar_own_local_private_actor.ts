/** Actual Sugar @1 owner, native Room body, and exact physical C/S/H. */
import {Buffer} from 'node:buffer';
import {randomUUID} from 'node:crypto';
import type {TLSSocket} from 'node:tls';
import {BASE_MOVE_SPEED,BodyState,RADIUS_PLAYER,TICK_MS} from '../../../shared/types/physics.ts';
import {EntityKind,StateFlagIndex} from '../../../shared/types/wire.ts';
import {decodePacket,dequantizePos,quantizePos,PacketOp} from '../../../shared/net/delta.ts';
import {isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession} from '../auth/original_local_accounts.ts';
import {isLocalAccountControllerOf,type LocalAccountHttpController} from '../auth/original_local_account_http.ts';
import {readOriginalSugarOwnLocalOwner} from '../auth/r2_original_sugar_own_local_owner.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {RoomRole,RoomStatus,PLAYER_LEDGER_VERSION,PLAYER_LEDGER_VERSION_KEY,PLAYER_LEDGER_TOTAL_KEY} from '../db/repo.ts';
import {
  readSugarOwnLocalFile,readSugarOwnLocalRoot,type SugarOwnLocalFile,type SugarOwnLocalRoot,
  type selectSugarOwnLocalFile,
} from '../db/r2_original_sugar_own_local_private_file.ts';
import type {WorldSim} from '../sim/world_sim.ts';
import {RoomRuntime,type TrustedVisitLanding} from './room.ts';
import {chooseOwnedDirectPlayTransport,type OwnedDirectPlayDrain,type OwnedDirectPlayPeer} from './original_owned_direct_ws.ts';
import {
  advanceSugarOwnLocalNativeFrame,readSugarOwnLocalExposureCommand,
} from '../sim/r2_sugar_own_local_exposure.ts';
import {readSugarOwnLocalOffers} from './r2_original_sugar_own_local_work.ts';
import {isSugarOwnLocalAction,type SugarOwnLocalAttempt,type SugarDirection} from '../../../shared/types/r2_original_sugar_own_local_private_play.ts';

type Selected=Awaited<ReturnType<typeof selectSugarOwnLocalFile>>;
type File=NonNullable<ReturnType<typeof readSugarOwnLocalFile>>;
type Root=NonNullable<ReturnType<typeof readSugarOwnLocalRoot>>;
type ActorOperation='move'|'chapter-read'|'chapter'|'native-exposure'|'admit'|'capture';
const verdicts={notRun:Object.freeze({status:'not-run' as const}),unknown:Object.freeze({status:'unknown' as const})};
const directions=Object.freeze({north:[0,-1],east:[1,0],south:[0,1],west:[-1,0]} as const);
const whole=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&!Object.is(x,-0);
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&!Object.is(x,-0);
const coord=(x:unknown,n:number):x is number=>finite(x)&&x>=RADIUS_PLAYER&&x<=n-RADIUS_PLAYER;
const normal=StateFlagIndex[BodyState.NORMAL];
const profile='id,level,exp,hp,max_hp,pos_x,pos_y,pos_z,dir,state_flag,weapon_id,ai_weapon_recipe_hash,'+
  'held_item_id,carrying_entity_id,inventory_json,talent_json,home_room_id';
const profileKeys=profile.split(',');
type PlayerScope=Readonly<{worldSaveId:string;saveEpoch:string;roomId:string;ownerId:string;installation:string;terrainEpochRef:string}>;
const zero=(x:unknown)=>x===0||x===null;

function savedBag(raw:unknown):ReadonlyMap<number,number>|null{
  if(typeof raw!=='string'||raw.length>180)return null;
  try{
    const x=JSON.parse(raw) as Record<string,unknown>;
    if(!x||Object.getPrototypeOf(x)!==Object.prototype||JSON.stringify(x)!==raw||
       x[PLAYER_LEDGER_VERSION_KEY]!==PLAYER_LEDGER_VERSION||!whole(x[PLAYER_LEDGER_TOTAL_KEY])||x[PLAYER_LEDGER_TOTAL_KEY]>4)return null;
    let total=0;const out=new Map<number,number>();
    const caps:Readonly<Record<string,number>>={'123':4,'163':2,'602':1};
    for(const [k,v] of Object.entries(x)){
      if(k===PLAYER_LEDGER_VERSION_KEY||k===PLAYER_LEDGER_TOTAL_KEY)continue;
      if(!Object.hasOwn(caps,k)||!whole(v)||v===0||v>caps[k])return null;
      total+=v;out.set(Number(k),v);
    }
    return total===x[PLAYER_LEDGER_TOTAL_KEY]?out:null;
  }catch{return null;}
}
function readProfile(raw:SqlConnection,s:PlayerScope,frame:number){
  if(!whole(frame)||frame>0xffffffff)return null;
  const users=raw.all('SELECT '+profile+' FROM main.users LIMIT 2',[]),u=users[0],
    seats=raw.all('SELECT room_id,user_id,role,joined_at,last_seen_at,snapshot_blob FROM main.room_players LIMIT 2',[]),m=seats[0],
    gear=raw.all('SELECT user_id,equipment_json,saved_at FROM main.player_equipment_state LIMIT 2',[]),g=gear[0],
    rooms=raw.all('SELECT id,owner_id,status,world_tick FROM main.rooms LIMIT 2',[]),r=rooms[0];
  if(users.length!==1||u.id!==s.ownerId||seats.length!==1||m.user_id!==s.ownerId||m.room_id!==s.roomId||
     m.role!==RoomRole.OWNER||!whole(m.joined_at)||!whole(m.last_seen_at)||m.last_seen_at<m.joined_at||
     !(m.snapshot_blob instanceof Uint8Array)||m.snapshot_blob.length<1||m.snapshot_blob.length>65536||
     gear.length!==1||g.user_id!==s.ownerId||!whole(g.saved_at)||g.equipment_json!=='{"$v":1,"data":{"equipment":[]}}'||
     rooms.length!==1||r.id!==s.roomId||r.owner_id!==s.ownerId||r.status!==RoomStatus.CLOSED||r.world_tick!==frame||
     u.level!==1||u.exp!==0||!whole(u.hp)||u.hp===0||!whole(u.max_hp)||u.hp>u.max_hp||
     !coord(u.pos_x,88)||!coord(u.pos_y,64)||u.pos_z!==0||!whole(u.dir)||u.dir>3||u.state_flag!==0||
     !zero(u.weapon_id)||!zero(u.held_item_id)||u.carrying_entity_id!==null||u.ai_weapon_recipe_hash!==null||
     u.home_room_id!==null||u.talent_json!=='[]')return null;
  const bag=savedBag(u.inventory_json);
  if(!bag)return null;
  const bytes=Buffer.from(m.snapshot_blob),p=decodePacket(bytes),room=p.upserts.filter(e=>e.kind===EntityKind.ROOM),
    people=p.upserts.filter(e=>e.kind===EntityKind.PLAYER),a=people[0];
  // The only live player in this room's actual FULL is the same native owner.
  // Static station people are not authoritative player rows and never mint a cold player.
  if(p.op!==PacketOp.FULL||p.tick!==frame||p.ackedSeq!==-1||p.bytesConsumed!==bytes.length||p.removed.length!==0||
     p.upserts.length!==2||room.length!==1||room[0]?.id!==s.roomId||people.length!==1||!a||a.id!==s.ownerId||
     a.fields.x!==dequantizePos(quantizePos(u.pos_x))||a.fields.y!==dequantizePos(quantizePos(u.pos_y))||
     a.fields.z!==0||a.fields.hp!==u.hp||a.fields.maxHp!==u.max_hp||a.fields.level!==1||a.fields.dir!==u.dir||
     a.fields.weaponId!==0||a.fields.heldItemId!==0||a.fields.stateFlag!==normal)return null;
  const image=JSON.stringify(['sugar-own-local-v6-full@1',s.worldSaveId,s.saveEpoch,s.roomId,s.ownerId,s.installation,
    s.terrainEpochRef,frame,profileKeys.map(k=>u[k]),m.joined_at,m.last_seen_at,bytes.toString('base64'),g.equipment_json,g.saved_at]);
  return {image,bytes,bag,frame,x:u.pos_x,y:u.pos_y,dir:u.dir,hp:u.hp,maxHp:u.max_hp};
}
export function inspectSugarOwnLocalPlayer(raw:SqlConnection,scope:PlayerScope,frame:number):string|null{
  try{return readProfile(raw,scope,frame)?.image??null;}catch{return null;}
}
function profileBody(room:RoomRuntime,world:WorldSim,v:Root,root:SugarOwnLocalRoot){
  const p=RoomRuntime.prototype.pinSugarOwnLocalActor.call(room,root,world),body=p?.body,
    owner=v.ownerId,row=room.playerState(owner),hp=world.vitalsOf(owner),all=world.exportPlayerSnapshots(),one=all[0],
    bag=room.exportPlayerLedgers().get(owner);
  if(!p?.current()||!body||v.room!==room||v.world!==world||p.frame!==world.frame||p.frame!==v.frame||
     body.radius!==RADIUS_PLAYER||body.state!==BodyState.NORMAL||body.z!==0||body.vz!==0||
     body.carriedBy!==null||body.carrying!==null||!row||row.stateFlag!==normal||row.weaponId!==0||row.heldItemId!==0||
     row.carryingEntityId!==''||row.aiWeaponRecipeHash!==''||!hp||hp.downed!==false||!whole(hp.hp)||hp.hp===0||
     !whole(hp.maxHp)||hp.hp>hp.maxHp||all.length!==1||one?.userId!==owner||one.level!==1||one.exp!==0||
     one.x!==body.x||one.y!==body.y||one.z!==0||one.hp!==hp.hp||row.maxHp!==hp.maxHp||
     one.talent?.length!==0||one.equipment?.length!==0||(one.heldItemId??0)!==0||!bag||
     [...bag.counts].reduce((n,[id,k])=>n+(whole(k)&&k>0&&k<=(id===123?4:id===163?2:id===602?1:0)?k:100),0)!==bag.total||
     bag.total>4||Object.keys(bag.quests??{}).length!==0||(bag.mainline??0)!==0||(bag.witness?.length??0)!==0||
     !coord(body.x,88)||!coord(body.y,64))return null;
  return Object.freeze({...p,dir:row.dir,hp:hp.hp,maxHp:hp.maxHp,bag});
}
function profileScope(v:Root):PlayerScope{return {...v.scope,ownerId:v.ownerId};}
function sameP(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>){
  return a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
}
export function captureSugarOwnLocalPlayer(root:SugarOwnLocalRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection):string|null{
  try{
    const v=readSugarOwnLocalRoot(root,raw,'active');
    if(!v||v.operation!=='capture'||v.room!==room||v.world!==world||v.tick!==v.frame)return null;
    const before=profileBody(room,world,v,root);
    if(!before||!RoomRuntime.prototype.checkpointSugarOwnLocalActor.call(room,root,world))return null;
    const after=profileBody(room,world,v,root),wanted=readProfile(raw,profileScope(v),v.frame);
    if(!after||!wanted||before.body!==after.body||before.bodyRef!==after.bodyRef||after.body.x!==wanted.x||
       after.body.y!==wanted.y||after.dir!==wanted.dir||after.hp!==wanted.hp||after.maxHp!==wanted.maxHp||
       !sameP(after.bag.counts,wanted.bag)||!v.current()||!after.current())return null;
    return wanted.image;
  }catch{return null;}
}
export function resumeSugarOwnLocalPlayer(root:SugarOwnLocalRoot,room:RoomRuntime,world:WorldSim,raw:SqlConnection,sealed:string):boolean{
  try{
    const v=readSugarOwnLocalRoot(root,raw,'active');
    if(!v||v.operation!=='resume'||v.room!==room||v.world!==world||v.frame!==world.frame||v.tick!==v.frame)return false;
    const p=readProfile(raw,profileScope(v),v.frame);
    if(!p||p.image!==sealed)return false;
    const stable=()=>v.current()&&inspectSugarOwnLocalPlayer(raw,profileScope(v),v.frame)===sealed;
    const landing:TrustedVisitLanding=Object.freeze({actorId:v.ownerId,profileRoom:room.id,x:p.x,y:p.y,check:stable});
    if(!stable()||!RoomRuntime.prototype.joinSugarOwnLocalSelected.call(room,root,world,landing,{tick:p.frame,snapshot:p.bytes}).ok)return false;
    const live=profileBody(room,world,v,root);
    return !!live&&live.body.x===p.x&&live.body.y===p.y&&live.dir===p.dir&&live.hp===p.hp&&live.maxHp===p.maxHp&&
      sameP(live.bag.counts,p.bag)&&live.current()&&v.current()&&room.lastStartingInventory?.verdict==='SKIPPED';
  }catch{return false;}
}
const handleBrand:unique symbol=Symbol('actual Sugar local game C/H');
export type SugarOwnLocalHandle=Readonly<{[handleBrand]:true}>;
type Transport=ReturnType<typeof chooseOwnedDirectPlayTransport>;
type Opening=NonNullable<ReturnType<Transport['acceptedOpening']>>;
type Link={opening:Opening;peer:OwnedDirectPlayPeer|null;h:SugarOwnLocalHandle|null;epoch:string;admitted:boolean;lastAt:number|null};
const turns=new WeakMap<()=>boolean,Readonly<{file:SugarOwnLocalFile;op:ActorOperation;seatRef:string;current():boolean}>>();
const drainCalls=new WeakMap<()=>boolean,Readonly<{file:SugarOwnLocalFile;proof:OwnedDirectPlayDrain;current():boolean}>>();
export function ownsSugarOwnLocalDrain(proof:unknown,p:()=>boolean,file:SugarOwnLocalFile):boolean{
  const x=drainCalls.get(p);
  return !!x&&x.file===file&&x.proof===proof&&ownsSugarOwnLocalActorTurn(p,file,'capture')&&x.current();
}
const actors=new WeakMap<object,Readonly<{file:SugarOwnLocalFile;drained(p:OwnedDirectPlayDrain):boolean}>>();
export function readSugarOwnLocalActorTurn(check:()=>boolean,file:SugarOwnLocalFile,op:ActorOperation){
  const x=turns.get(check);
  return x?.file===file&&x.op===op&&x.current()?x:null;
}
export function ownsSugarOwnLocalActorTurn(check:()=>boolean,file:SugarOwnLocalFile,op:ActorOperation):boolean{
  return readSugarOwnLocalActorTurn(check,file,op)!==null;
}
export function ownsSugarOwnLocalActorTransport(file:SugarOwnLocalFile,actor:object,p:OwnedDirectPlayDrain):boolean{
  const a=actors.get(actor);return a?.file===file&&a.drained(p);
}
export function prepareSugarOwnLocalActor(selected:Selected,accounts:LocalAccountAuthenticator,controller:LocalAccountHttpController,
    session:LocalAuthSession,route:Readonly<{origin:string;path:string}>){
  if(!selected||!isOriginalLocalAccountAuthenticator(accounts)||!isLocalAccountControllerOf(controller,accounts))return null;
  const file=selected.file,selectedFile=readSugarOwnLocalFile(file),observedOwner=selectedFile&&readOriginalSugarOwnLocalOwner(selectedFile.owner);
  if(!selectedFile||!observedOwner||observedOwner.origin!==route.origin||!observedOwner.uses(accounts,controller)||!observedOwner.observeSameSession(session))return null;
  const o=observedOwner;
  const f=selectedFile;
  const raw=f.raw,transport=chooseOwnedDirectPlayTransport(route,accounts,controller);
  let link:Link|null=null,working=false,held=false,everAdmitted=false,observedAdmittedClose=false;
  let retained:SugarOwnLocalAttempt|null=null,lastClosedEpoch:string|null=null;
  const currentFile=()=>readSugarOwnLocalFile(file)===f&&readOriginalSugarOwnLocalOwner(f.owner)===o;
  const actual=(l:Link)=>link===l&&l.peer!==null&&l.peer.physical===l.opening.connection&&l.peer.session===session&&
    l.opening.session===session&&transport.ownsCurrentPeer(l.peer)&&currentFile()&&o.observeSameSession(session)!==null&&transport.ownsCurrentPeer(l.peer);
  const match=(h:SugarOwnLocalHandle)=>link&&link.h===h&&actual(link)?link:null;
  const allow=(l:Link)=>actual(l)&&l.admitted&&!held;
  const entryReady=()=>!held&&!working&&!retained&&currentFile()&&f.ready&&f.current('idle')&&o.observeSameSession(session)!==null;
  const turn=<T>(key:string,op:ActorOperation,current:()=>boolean,apply:(p:()=>boolean)=>T):T=>{
    const proof=()=>current();
    turns.set(proof,Object.freeze({file,op,seatRef:key,current:proof}));
    try{return apply(proof);}finally{turns.delete(proof);}
  };
  const read=<T>(l:Link,op:'move'|'chapter-read',current:()=>boolean,apply:(r:SugarOwnLocalRoot,v:Root)=>T)=>
    turn(l.epoch,op,current,proof=>selected.readTurn(op,proof,r=>{
      const v=readSugarOwnLocalRoot(r,raw,'idle');
      return v?.current()&&v.room===f.room&&v.world===f.world&&v.seatRef===l.epoch?apply(r,v):null;
    }));
  function acceptedBefore101(a:Opening):'accepted'|'rejected-before-attach' {
    if(link||!entryReady()||a.session!==session||a.verifiedOrigin!==route.origin||a.issuer!==accounts.issuer||
       a.clientAudience!==accounts.audience||a.request.socket!==a.connection||transport.acceptedOpening(a.request)!==a)
      return 'rejected-before-attach';
    link={opening:a,peer:null,h:null,epoch:randomUUID(),admitted:false,lastAt:null};
    return 'accepted';
  }
  function onNativePeer(peer:OwnedDirectPlayPeer){
    const l=link;
    if(!l||l.peer||l.opening.connection!==peer.physical||peer.session!==session)return false;
    l.peer=peer;return entryReady()&&actual(l);
  }
  function bindPeer(peer:OwnedDirectPlayPeer){
    const l=link;
    if(!l||l.peer!==peer||l.h||!entryReady()||!actual(l))return null;
    l.h=Object.freeze({[handleBrand]:true as const});
    return Object.freeze({handle:l.h,epoch:l.epoch});
  }
  function admit(h:SugarOwnLocalHandle):boolean{
    const l=match(h);
    if(!l||l.admitted||!entryReady())return false;
    working=true;
    const gate=()=>working&&!held&&actual(l)&&!l.admitted;
    try{
      const existing=read(l,'chapter-read',gate,(r,v)=>!!profileBody(v.room,v.world,v,r));
      if(existing!==true){
        if(everAdmitted||existing!==false){held=true;return false;}
        const fresh=turn(l.epoch,'admit',gate,p=>selected.runAdmit(p,r=>{
          const v=readSugarOwnLocalRoot(r,raw,'active');
          if(!v||v.seatRef!==l.epoch||v.room!==f.room||v.world!==f.world||v.frame!==0||v.tick!==0||!gate())return false;
          const landing:TrustedVisitLanding=Object.freeze({actorId:v.ownerId,profileRoom:null,x:10.5,y:18.5,check:()=>v.current()&&gate()});
          return RoomRuntime.prototype.joinSugarOwnLocalSelected.call(v.room,r,v.world,landing,null).ok&&
            !!profileBody(v.room,v.world,v,r)?.current()&&v.current()&&gate();
        }));
        if(fresh!==true){held=true;return false;}
      }
      if(!gate()||read(l,'chapter-read',gate,(r,v)=>!!profileBody(v.room,v.world,v,r))!==true){held=true;return false;}
      everAdmitted=true;l.admitted=true;return true;
    }catch{held=true;return false;}finally{working=false;}
  }
  function view(h:SugarOwnLocalHandle){
    const l=match(h);
    if(!l||!l.admitted||held||working)return null;
    const gate=()=>allow(l)&&!working;
    return read(l,'chapter-read',gate,(r,v)=>{
      const p=profileBody(v.room,v.world,v,r);
      if(!p)return null;
      const offers=readSugarOwnLocalOffers(r,raw);
      if(!offers||offers.attemptEpoch!==l.epoch||!gate()||!p.current())return null;
      return Object.freeze({frame:p.frame,x:p.body.x,y:p.body.y,dir:p.dir,hp:p.hp,chapter:offers.progress,
        operations:retained?Object.freeze([]):offers.enabled,move:!retained});
    });
  }
  function step(h:SugarOwnLocalHandle,dir:SugarDirection|null):'accepted'|'not-started'|'unknown'{
    const l=match(h);
    if(!l||!allow(l)||working||retained||dir!==null&&!Object.hasOwn(directions,dir))return 'not-started';
    const now=f.room.clock.nowMs();
    if(!Number.isFinite(now)||l.lastAt!==null&&now-l.lastAt<TICK_MS)return 'not-started';
    let attempted=false;
    working=true;
    const gate=()=>working&&allow(l)&&!retained;
    try{
      const moved=read(l,'move',gate,(r,v)=>{
        const p=profileBody(v.room,v.world,v,r);
        if(!p||!p.current()||!gate())return false;
        const [dx,dy]=dir?directions[dir]:[0,0],distance=BASE_MOVE_SPEED*TICK_MS/1000;
        const intent=dir===null?null:{tick:p.frame+1,x:p.body.x+dx*distance,y:p.body.y+dy*distance,z:0,speedMul:1};
        attempted=true;l.lastAt=now;
        return advanceSugarOwnLocalNativeFrame(r,raw,()=>RoomRuntime.prototype.advanceSugarOwnLocalSelected.call(v.room,r,v.world,intent));
      });
      if(moved!==true){if(attempted)held=true;return attempted?'unknown':'not-started';}
      const pending=read(l,'chapter-read',gate,(r,v)=>profileBody(v.room,v.world,v,r)?.current()?
        readSugarOwnLocalExposureCommand(r,raw):null);
      if(!pending||!gate()){held=true;return 'unknown';}
      if(pending.status==='none')return 'accepted';
      if(pending.status!=='ready'||pending.command.attemptEpoch!==l.epoch||
         (pending.command.action!=='native-wet'&&pending.command.action!=='native-expired')){
        held=true;return 'unknown';
      }
      const q=turn(l.epoch,'native-exposure',gate,p=>selected.runChapter(pending.command,p));
      if(q.status!=='native-committed'||q.ref!==pending.command.ref||q.attemptEpoch!==l.epoch||!gate()){
        held=true;return 'unknown';
      }
      return 'accepted';
    }catch{held=true;return 'unknown';}finally{working=false;}
  }
  const command=(a:SugarOwnLocalAttempt)=>Object.freeze({action:a.op,ref:a.ref,attemptEpoch:a.attemptEpoch});
  function act(h:SugarOwnLocalHandle,a:SugarOwnLocalAttempt){
    const l=match(h);
    if(!l||!allow(l)||working||retained||a.attemptEpoch!==l.epoch||!isSugarOwnLocalAction(a.op))return verdicts.notRun;
    working=true;retained=a;
    const gate=()=>working&&allow(l);
    try{
      const q=turn(l.epoch,'chapter',gate,p=>selected.runChapter(command(a),p));
      if((q.status==='committed'||q.status==='historical'||q.status==='not-run')&&gate()){
        retained=null;return q;
      }
      return verdicts.unknown;
    }catch{return verdicts.unknown;}finally{working=false;}
  }
  function check(h:SugarOwnLocalHandle,a:SugarOwnLocalAttempt){
    const l=match(h);
    if(!l||!l.admitted||working||!isSugarOwnLocalAction(a.op))return verdicts.unknown;
    return turn(l.epoch,'chapter-read',()=>actual(l),p=>selected.lookupChapter(command(a),p))??verdicts.unknown;
  }
  function observeClosed(c:TLSSocket,p:OwnedDirectPlayPeer|null):boolean{
    const l=link;
    if(!l||l.opening.connection!==c||!c.destroyed||(l.peer!==p&&!(l.peer===null&&p?.physical===c&&p.session===session)))return false;
    if(working||held||retained){held=true;return false;}
    if(l.admitted&&l.h&&l.peer===p&&p){observedAdmittedClose=true;lastClosedEpoch=l.epoch;}
    link=null;return true;
  }
  function provePhysicalDrain():OwnedDirectPlayDrain|null{
    if(link||held||working||retained||!everAdmitted||!observedAdmittedClose||!lastClosedEpoch)return null;
    const p=transport.proveEmptyAfterPhysicalDrain();
    return p&&transport.ownsCurrentDrain(p)?p:null;
  }
  function capture(proof:OwnedDirectPlayDrain){
    const live=()=>currentFile()&&link===null&&!working&&!held&&!retained&&observedAdmittedClose&&
      transport.ownsCurrentDrain(proof)&&o.observeSameSession(session)!==null;
    if(!lastClosedEpoch||!live())return null;
    return turn(lastClosedEpoch,'capture',live,p=>{
      drainCalls.set(p,Object.freeze({file,proof,current:live}));
      try{return selected.captureAfterDrain(proof,p);}finally{drainCalls.delete(p);}
    });
  }
  const out=Object.freeze({transport,acceptedBefore101,onNativePeer,bindPeer,admit,observeClosed,
    view,step,act,check,capture,entryReady,provePhysicalDrain,current(h:SugarOwnLocalHandle){return !!match(h)?.admitted;}});
  actors.set(out,Object.freeze({file,drained:p=>!held&&!working&&!retained&&link===null&&observedAdmittedClose&&
    transport.ownsCurrentDrain(p)}));
  return out;
}
