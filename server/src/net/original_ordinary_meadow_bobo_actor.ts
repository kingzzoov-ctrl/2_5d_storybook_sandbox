/** First-hunt command/offer broker. The original actual actor still owns C,
 * H, account, scoped inventory, movement, JOIN and normal frame decisions.
 * A wire offer addresses an immutable server observation; never a body,
 * target location, inventory count, XP or writable slot from the client. */
import { randomUUID } from 'node:crypto';
import { readOriginalMeadowBoboGrowthIdentity } from '../db/driver.sqlite.ts';
import type { RoomRuntime } from './room.ts';
import { originalOrdinaryPlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
import { isActualOriginalMeadowBoboStore,type makeOriginalMeadowBoboStore } from './original_ordinary_meadow_bobo_store.ts';
import { SPAWN_POINT } from '../../../shared/world/overworld.ts';
import { MEADOW_BOBO_EDITION,readBoboAsk,isGrowthEpoch,type BoboAsk,type BoboReply,type BoboOffer,type BoboView } from '../../../shared/types/v1_original_meadow_bobo.ts';
import { mayCaptureBoboCombatRoot } from '../db/original_ordinary_bobo_combat_store.ts';
import { readBoboEconGear } from './original_ordinary_bobo_economy.ts';
import type { BoboCommand,BoboOfferTarget } from './original_ordinary_meadow_bobo_work.ts';
const brand:unique symbol=Symbol('actual original meadow-bobo native bridge');
export type OriginalMeadowBoboBridge=Readonly<{[brand]:true}>;
type Current=Readonly<{
  view(proof:object,epoch:string):BoboView|null;
  action(proof:object,epoch:string,value:unknown):BoboReply|null;
  moveScale(proof:object,epoch:string):number|null;
  safeTown():boolean;blocked():boolean;ownsOriginalWoodControls():boolean;
}>;
const bound=new WeakMap<OriginalMeadowBoboBridge,Readonly<{room:RoomRuntime;current:Current}>>();
const rooms=new WeakSet<object>();
export function readOriginalMeadowBoboBridge(bridge:OriginalMeadowBoboBridge,room:RoomRuntime):Current|null{
  const p=bound.get(bridge),r=originalOrdinaryPlayWriterRoom(room);
  return p&&p.room===room&&r&&r.room===room&&readOriginalMeadowBoboGrowthIdentity(r.raw,room.ownerId,'live',false)?
    p.current:null;
}
type Store=ReturnType<typeof makeOriginalMeadowBoboStore>;
type Offered=Readonly<{action:BoboOfferTarget;view:BoboOffer}>;
type Attempt=Readonly<{ask:BoboAsk;result:BoboReply|null}>;
const refCap=2048;
function result(ask:BoboAsk,status:BoboReply['status']):BoboReply{
  return Object.freeze({t:'growth-result',edition:MEADOW_BOBO_EDITION,epoch:ask.epoch,
    attemptEpoch:ask.t==='growth-check'?ask.attemptEpoch:ask.epoch,id:ask.id,kind:ask.kind,status,receipt:null});
}
export function bindOriginalMeadowBoboBridge(room:RoomRuntime,store:Store):OriginalMeadowBoboBridge{
  const writer=originalOrdinaryPlayWriterRoom(room);
  if(!writer||rooms.has(room)||!isActualOriginalMeadowBoboStore(store,room)||!store.catalog()||!readOriginalMeadowBoboGrowthIdentity(writer.raw,room.ownerId,'live',false))
    throw Error('Actual meadow-bobo physical writer is not bound');
  const r=writer;
  const w=r.world,ownerId=room.ownerId;
  let epoch:string|null=null,held=false,inFlight:BoboAsk|null=null;
  let inventory=new Map<string,Offered>(),priorKeys=new Map<string,string>(),attempts=new Map<string,Attempt>();
  function ownEpoch(next:string){
    if(!isGrowthEpoch(next))return false;
    if(epoch===next)return true;
    if(inFlight||held)return false;
    epoch=next;inventory=new Map();priorKeys=new Map();attempts=new Map();
    return true;
  }
  function view(proof:object,linkEpoch:string):BoboView|null{
    try{
      if(!ownEpoch(linkEpoch))return null;
      const output=store.view(proof);
      if(held||inFlight||!output||attempts.size>=refCap)
        return Object.freeze({t:'growth-view',edition:MEADOW_BOBO_EDITION,epoch:linkEpoch,
          progress:output?.progress??null,gear:output?.gear??null,state:output?.state??null,offers:Object.freeze([]),blocked:held||!!inFlight});
      const next=new Map<string,Offered>(),keys=new Map<string,string>();
      for(const x of output.offers){
        if(typeof x.label!=='string'||x.label.length<1||x.label.length>80)continue;
        const tuple=JSON.stringify(x.op);
        if(keys.has(tuple))continue;
        const key=priorKeys.get(tuple)??randomUUID();
        const offer=Object.freeze({key,kind:x.op.kind,label:x.label});
        next.set(key,Object.freeze({action:x.op,view:offer}));keys.set(tuple,key);
      }
      inventory=next;priorKeys=keys;
      return Object.freeze({t:'growth-view',edition:MEADOW_BOBO_EDITION,epoch:linkEpoch,progress:output.progress,gear:output.gear,state:output.state,
        offers:Object.freeze([...next.values()].map(x=>x.view)),blocked:false});
    }catch{return null;}
  }
  function action(proof:object,linkEpoch:string,value:unknown):BoboReply|null{
    const ask=readBoboAsk(value);
    if(!ask||ask.epoch!==linkEpoch||!ownEpoch(linkEpoch))return null;
    if(ask.t==='growth-check'){
      const c=attempts.get(ask.id);
      if(c?.result?.status==='not-run'&&c.ask.epoch===ask.attemptEpoch&&c.ask.kind===ask.kind)
        return result(ask,'not-run');
      // Only actual persisted positive evidence from this same physical
      // file. Historical proof does not clear a held after-publish cut.
      return store.handle(proof,ask,null);
    }
    if(held||inFlight)return result(ask,'unknown');
    const previous=attempts.get(ask.id);
    if(previous){
      const old=previous.ask;
      if(old.t!=='growth-act'||old.kind!==ask.kind||old.offer!==ask.offer||old.epoch!==ask.epoch)
        return result(ask,'unknown');
      return previous.result?.status==='not-run'?previous.result:store.handle(proof,ask,null);
    }
    if(attempts.size>=refCap)return result(ask,'not-run');
    const found=inventory.get(ask.offer);
    if(!found||found.action.kind!==ask.kind){
      const no=result(ask,'not-run');attempts.set(ask.id,Object.freeze({ask,result:no}));return no;
    }
    inFlight=ask;attempts.set(ask.id,Object.freeze({ask,result:null}));
    const command:BoboCommand=Object.freeze({...found.action,epoch:linkEpoch,id:ask.id});
    let out=result(ask,'unknown');
    try{out=store.handle(proof,ask,command);}catch{/* exact owner root remains retained */}
    if(out.status==='unknown'){held=true;return out;}
    attempts.set(ask.id,Object.freeze({ask,result:out}));inFlight=null;inventory.clear();priorKeys.clear();
    return out;
  }
  function safeTown(){
    try{
      if(held||inFlight||originalOrdinaryPlayWriterRoom(room)!==r||
         !readOriginalMeadowBoboGrowthIdentity(r.raw,ownerId,'live',false)||!store.catalog())return false;
      const id=readOriginalMeadowBoboGrowthIdentity(r.raw,ownerId,'live',false);
      if(!id||!mayCaptureBoboCombatRoot(r.raw,ownerId,id.installation))return false;
      const body=w.physics.bodies.get(ownerId),v=w.vitalsOf(ownerId);
      return !!body&&body.id===ownerId&&body.state==='NORMAL'&&body.z===0&&body.vz===0&&!!v&&
        !v.downed&&Number.isFinite(v.hp)&&v.hp>=1&&w.playerCount===1&&
        Math.hypot(body.x-SPAWN_POINT.x-.5,body.y-SPAWN_POINT.y-.5)<=8&&
        w.physics.groundZAt(body.x,body.y)===0&&!w.physics.isBlockedAt(body.x,body.y,body.radius)&&
        w.fluid.inBounds(Math.floor(body.x),Math.floor(body.y))&&w.fluid.amountAt(Math.floor(body.x),Math.floor(body.y))===0;
    }catch{return false;}
  }
  function ownsOriginalWoodControls(){
    const id=readOriginalMeadowBoboGrowthIdentity(r.raw,ownerId,'live',false);
    const gear=id&&readBoboEconGear(r.raw,ownerId,id.installation),
      worn=w.readOriginalBoboEquippedWearing===Object.getPrototypeOf(w).readOriginalBoboEquippedWearing?
        w.readOriginalBoboEquippedWearing(ownerId):null;
    return !!gear&&!!worn&&gear.weapon===0&&!worn.includes(719)&&worn.includes(727)===(gear.armor===727)&&!held&&!inFlight&&
      mayCaptureBoboCombatRoot(r.raw,ownerId,id!.installation);
  }
  const bridge=Object.freeze({[brand]:true as const});
  bound.set(bridge,Object.freeze({room,current:Object.freeze({view,action,safeTown,ownsOriginalWoodControls,moveScale(proof:object,linkEpoch:string){
      return !held&&!inFlight&&ownEpoch(linkEpoch)?store.moveScale(proof):null;
    },blocked:()=>held||inFlight!==null})}));
  rooms.add(room);return bridge;
}
