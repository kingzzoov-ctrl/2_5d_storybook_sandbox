/** First-hunt command/offer broker. The original actual actor still owns C,
 * H, account, scoped inventory, movement, JOIN and normal frame decisions.
 * A wire offer addresses an immutable server observation; never a body,
 * target location, inventory count, XP or writable slot from the client. */
import { randomUUID } from 'node:crypto';
import { readOriginalFirstHuntGrowthIdentity } from '../db/driver.sqlite.ts';
import type { RoomRuntime } from './room.ts';
import { originalOrdinaryPlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
import { isActualOriginalFirstHuntStore,type makeOriginalFirstHuntStore } from './original_ordinary_first_hunt_store.ts';
import { SPAWN_POINT } from '../../../shared/world/overworld.ts';
import { FIRST_HUNT_EDITION,readGrowthAsk,isGrowthEpoch,type GrowthAsk,type GrowthOfferTarget,type GrowthCommand,
  type GrowthReply,type GrowthProgress,type GrowthOffer } from '../../../shared/types/v1_original_first_hunt_growth.ts';
type Store=ReturnType<typeof makeOriginalFirstHuntStore>;
type GrowthView=Readonly<{t:'growth-view';edition:typeof FIRST_HUNT_EDITION;epoch:string;
  progress:GrowthProgress|null;offers:readonly GrowthOffer[];blocked:boolean}>;
const brand:unique symbol=Symbol('actual original first-hunt native bridge');
export type OriginalFirstHuntBridge=Readonly<{[brand]:true}>;
type Current=Readonly<{
  view(proof:object,epoch:string):GrowthView|null;
  action(proof:object,epoch:string,value:unknown):GrowthReply|null;
  moveScale(proof:object,epoch:string):number|null;
  safeTown():boolean;blocked():boolean;
}>;
const bound=new WeakMap<OriginalFirstHuntBridge,Readonly<{room:RoomRuntime;current:Current}>>();
const rooms=new WeakSet<object>();
export function readOriginalFirstHuntBridge(bridge:OriginalFirstHuntBridge,room:RoomRuntime):Current|null{
  const p=bound.get(bridge),r=originalOrdinaryPlayWriterRoom(room);
  return p&&p.room===room&&r&&r.room===room&&readOriginalFirstHuntGrowthIdentity(r.raw,room.ownerId,'live',false)?
    p.current:null;
}
type Offered=Readonly<{action:GrowthOfferTarget;view:GrowthOffer}>;
type Attempt=Readonly<{ask:GrowthAsk;result:GrowthReply|null}>;
const refCap=2048;
function result(ask:GrowthAsk,status:GrowthReply['status']):GrowthReply{
  return Object.freeze({t:'growth-result',edition:FIRST_HUNT_EDITION,epoch:ask.epoch,
    attemptEpoch:ask.t==='growth-check'?ask.attemptEpoch:ask.epoch,id:ask.id,kind:ask.kind,status,receipt:null});
}
export function bindOriginalFirstHuntBridge(room:RoomRuntime,store:Store):OriginalFirstHuntBridge{
  const writer=originalOrdinaryPlayWriterRoom(room);
  if(!writer||rooms.has(room)||!isActualOriginalFirstHuntStore(store,room)||!store.catalog()||!readOriginalFirstHuntGrowthIdentity(writer.raw,room.ownerId,'live',false))
    throw Error('Actual first-hunt physical writer is not bound');
  const r=writer;
  const w=r.world,ownerId=room.ownerId;
  let epoch:string|null=null,held=false,inFlight:GrowthAsk|null=null;
  let inventory=new Map<string,Offered>(),priorKeys=new Map<string,string>(),attempts=new Map<string,Attempt>();
  function ownEpoch(next:string){
    if(!isGrowthEpoch(next))return false;
    if(epoch===next)return true;
    if(inFlight||held)return false;
    epoch=next;inventory=new Map();priorKeys=new Map();attempts=new Map();
    return true;
  }
  function view(proof:object,linkEpoch:string):GrowthView|null{
    try{
      if(!ownEpoch(linkEpoch))return null;
      const output=store.view(proof);
      if(held||inFlight||!output||attempts.size>=refCap)
        return Object.freeze({t:'growth-view',edition:FIRST_HUNT_EDITION,epoch:linkEpoch,
          progress:output?.progress??null,offers:Object.freeze([]),blocked:held||!!inFlight});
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
      return Object.freeze({t:'growth-view',edition:FIRST_HUNT_EDITION,epoch:linkEpoch,progress:output.progress,
        offers:Object.freeze([...next.values()].map(x=>x.view)),blocked:false});
    }catch{return null;}
  }
  function action(proof:object,linkEpoch:string,value:unknown):GrowthReply|null{
    const ask=readGrowthAsk(value);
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
    const command:GrowthCommand=Object.freeze({...found.action,epoch:linkEpoch,id:ask.id});
    let out=result(ask,'unknown');
    try{out=store.handle(proof,ask,command);}catch{/* exact owner root remains retained */}
    if(out.status==='unknown'){held=true;return out;}
    attempts.set(ask.id,Object.freeze({ask,result:out}));inFlight=null;inventory.clear();priorKeys.clear();
    return out;
  }
  function safeTown(){
    try{
      if(held||inFlight||originalOrdinaryPlayWriterRoom(room)!==r||
         !readOriginalFirstHuntGrowthIdentity(r.raw,ownerId,'live',false)||!store.catalog())return false;
      const body=w.physics.bodies.get(ownerId),v=w.vitalsOf(ownerId);
      return !!body&&body.id===ownerId&&body.state==='NORMAL'&&body.z===0&&body.vz===0&&!!v&&
        !v.downed&&Number.isFinite(v.hp)&&v.hp>=1&&w.playerCount===1&&
        Math.hypot(body.x-SPAWN_POINT.x-.5,body.y-SPAWN_POINT.y-.5)<=8&&
        w.physics.groundZAt(body.x,body.y)===0&&!w.physics.isBlockedAt(body.x,body.y,body.radius)&&
        w.fluid.inBounds(Math.floor(body.x),Math.floor(body.y))&&w.fluid.amountAt(Math.floor(body.x),Math.floor(body.y))===0;
    }catch{return false;}
  }
  const bridge=Object.freeze({[brand]:true as const});
  bound.set(bridge,Object.freeze({room,current:Object.freeze({view,action,safeTown,moveScale(proof:object,linkEpoch:string){
      return !held&&!inFlight&&ownEpoch(linkEpoch)?store.moveScale(proof):null;
    },blocked:()=>held||inFlight!==null})}));
  rooms.add(room);return bridge;
}
