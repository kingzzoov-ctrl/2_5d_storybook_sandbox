/** Preserve the already live ordinary NPC gather-deliver transaction.
 * Fixed personal quest progress and other modes stay separate. The exact
 * original ordinary one-delivery/one-escrow path can join its own cold bag
 * to this existing native settlement only after a real asset checkpoint.
 */
import { randomUUID } from 'node:crypto';
import { hasOriginalNodeSqliteAdapter, type SqlConnection } from '../db/driver.sqlite.ts';
import { matchesOriginalLivingBountyRead, originalNativeLivingBountyRead,originalNativeLivingBountyOwnCold } from '../db/livingworld_lazy_store.ts';
import { packNativeBountyRows, type NativeBountyKey, type NativeBountyRead, type NativeBountyRows }
  from '../db/livingworld_native_bounty_read.ts';
import type { ItemStack, LivingWorldStore, PlayerInventoryPort, QuestEscrowRow, QuestRow } from '../npc/livingworld_types.ts';

const safe=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
const packed=(r:Readonly<Record<string,unknown>>)=>JSON.stringify(Object.entries(r).sort(([a],[b])=>a<b?-1:a>b?1:0));
const stack=(s:ItemStack|undefined):s is ItemStack=>s!==undefined&&safe(s.itemId,1)&&safe(s.count,1);
const key=(room:string,quest:string)=>JSON.stringify([room,quest]);
const NATIVE_STAMP=['$nativeBounty0','$nativeBounty1','$nativeBounty2','$nativeBounty3'] as const;
type RoomHeld = Readonly<{ actor:string; status():'committed'|'rolled-back'|'unknown' }>;
const openByReader=new WeakMap<NativeBountyRead,Map<string,RoomHeld>>();
function activeFor(read:NativeBountyRead){
  let m=openByReader.get(read);
  if(!m){m=new Map();openByReader.set(read,m);}
  return m;
}

/** Timers never undo an uncertain existing transfer. This is a process-local
 * narrow hold, not a promise of restart recovery or a player-bag freeze. */
export function nativeBountySettlementPending(store:LivingWorldStore,room:string,quest:string):boolean {
  const read=originalNativeLivingBountyRead(store);
  return read!==undefined&&openByReader.get(read)?.has(key(room,quest))===true;
}

export type NativeBountyAttempt = Readonly<{
  settlementProgress():Record<string,number>;
  stage():void;
  exactWarmAfter(count:(id:number)=>number):boolean;
  status():'committed'|'rolled-back'|'unknown';
  repairDefiniteOld(repair:()=>void):boolean;
  holdOwnCold():void;
  release():void;
}>;
function matchingPost(pre:NativeBountyRows,after:NativeBountyRows,units:ItemStack,q:QuestRow,progress:string){
  const count=(pre.stock===null?0:Number(pre.stock.count))+units.count;
  const stock=pre.stock===null?{npc_id:q.issuerNpcId,item_id:units.itemId,count,meta_json:'{}'}:
    {...pre.stock,count};
  const relation={npc_id:q.issuerNpcId,target_id:q.acceptedBy,target_type:'PLAYER',
    affinity:(pre.relation===null?0:Number(pre.relation.affinity))+q.rewards.affinity,
    trust:pre.relation===null?0:pre.relation.trust,
    memory_summary:pre.relation===null?'':pre.relation.memory_summary};
  return safe(count,1)&&pre.schema===after.schema&&after.stock!==null&&after.relation!==null&&after.escrow===null&&
    packed(pre.issuer)===packed(after.issuer)&&
    packed({...pre.quest,status:'SETTLED',progress_json:progress})===packed(after.quest)&&
    packed(stock)===packed(after.stock)&&packed(relation)===packed(after.relation);
}

/** A read from the actual original room context; never part of a payload
 * or the structural inventory-port interface. */
/** Original native receipt over exactly one checkpointed player's row.
 * The Room performs the existing asset checkpoint before the NPC root. */
export type OriginalNativeBountyOwnCold = Readonly<{
  matches(image:'before'|'after',active:boolean):boolean;
  warm(image:'before'|'after'):boolean;
  stage():void;
  hold():void;
  rawIdleOrFence():boolean;
}>;
export type OriginalNativeBountyNetCapacityRead = Readonly<{
  raw:SqlConnection;room:string;actor:string;
  fits(delivery:ItemStack,reward:ItemStack):boolean;
  checkpoint?(delivery:ItemStack,reward:ItemStack,nowMs:number):OriginalNativeBountyOwnCold|undefined;
}>;
const netRoomReadOf = new WeakMap<object,OriginalNativeBountyNetCapacityRead>();
const netPortReadOf = new WeakMap<PlayerInventoryPort,Readonly<{
  room:OriginalNativeBountyNetCapacityRead;
  count:PlayerInventoryPort['count'];canReceive:PlayerInventoryPort['canReceive'];
  take:PlayerInventoryPort['take'];give:PlayerInventoryPort['give'];
}>>();
const coldPortReadOf = new WeakMap<PlayerInventoryPort,NonNullable<ReturnType<typeof netPortReadOf.get>>>();
const originalNetOutcomeOf = new WeakMap<object,Readonly<{
  store:LivingWorldStore;room:string;read:NativeBountyRead;
}>>();

export function bindOriginalBountyNetActionRead(context:object,read:OriginalNativeBountyNetCapacityRead):void {
  if(read.room==='play'&&hasOriginalNodeSqliteAdapter(read.raw))
    netRoomReadOf.set(context,read);
}
export function carryOriginalBountyNetActionRead(context:object,port:PlayerInventoryPort,actor:string):void {
  const original=netRoomReadOf.get(context);
  if(original===undefined||original.actor!==actor)return;
  netRoomReadOf.delete(context);
  const pin={room:original,count:port.count,canReceive:port.canReceive,take:port.take,give:port.give};
  netPortReadOf.set(port,pin);
  coldPortReadOf.set(port,pin);
}

export function requiresOriginalNativeBountyOwnCold(native:NativeBountyOutcome|undefined):boolean{
  const original=native===undefined?undefined:originalNetOutcomeOf.get(native);
  return original!==undefined&&originalNativeLivingBountyOwnCold(original.store,original.room,original.read);
}

/** Same original accepted, one-real-delivery/one-item escrow category as
 * the native net fix. No other old quest, reward or grant joins this root. */
export function originalNativeBountyOwnColdOrder(q:QuestRow,escrow:QuestEscrowRow,delivery:readonly ItemStack[],nowMs:number):boolean{
  const [objective]=q.objectives,[units]=delivery,[reward]=escrow.items,[posted]=q.rewards.items;
  return q.roomId==='play'&&q.sourceType==='NPC_DYNAMIC'&&q.category==='GATHER_DELIVER'&&
    !!q.acceptedBy&&q.objectives.length===1&&objective?.type==='DELIVER_ITEM'&&delivery.length===1&&
    escrow.items.length===1&&q.rewards.items.length===1&&stack(units)&&stack(reward)&&stack(posted)&&
    units.itemId===objective.itemId&&units.count===objective.count&&posted.itemId===reward.itemId&&posted.count===reward.count&&
    escrow.questId===q.questId&&escrow.escrowId==='esc_'+q.questId&&escrow.npcId===q.issuerNpcId&&
    safe(q.expiresAt)&&safe(escrow.lockedAt)&&escrow.lockedAt<=nowMs&&nowMs<q.expiresAt&&
    escrow.gold===0&&q.rewards.gold===0&&q.rewards.xp===0&&q.rewards.grants?.length===0;
}

export function checkpointOriginalNativeBountyOwnCold(native:NativeBountyOutcome,port:PlayerInventoryPort,
    room:string,actor:string,delivery:ItemStack,reward:ItemStack,nowMs:number):OriginalNativeBountyOwnCold|undefined{
  try{
    const original=originalNetOutcomeOf.get(native),pin=coldPortReadOf.get(port);
    if(!original||!pin||!requiresOriginalNativeBountyOwnCold(native)||original.room!==room||
       pin.room.room!==room||pin.room.actor!==actor||port.count!==pin.count||
       port.canReceive!==pin.canReceive||port.take!==pin.take||port.give!==pin.give||
       !matchesOriginalLivingBountyRead(original.store,room,original.read,pin.room.raw))return undefined;
    coldPortReadOf.delete(port);
    return pin.room.checkpoint?.(delivery,reward,nowMs);
  }catch{return undefined;}
}

/** Only the new formerly-refused path needs both exact object identities and
 * one shared original raw. A structural port/outcome never opens it. */
export function fitsOriginalNativeBountyDeliveryNet(native:NativeBountyOutcome|undefined,port:PlayerInventoryPort,
    room:string,actor:string,delivery:ItemStack,reward:ItemStack):boolean {
  try {
    const original=native===undefined?undefined:originalNetOutcomeOf.get(native);
    const pin=netPortReadOf.get(port);
    if(!original||!pin||original.room!==room||pin.room.room!==room||pin.room.actor!==actor||
       port.count!==pin.count||port.canReceive!==pin.canReceive||port.take!==pin.take||port.give!==pin.give||
       !matchesOriginalLivingBountyRead(original.store,room,original.read,pin.room.raw))return false;
    netPortReadOf.delete(port);
    return pin.room.fits(delivery,reward);
  }catch{return false;}
}

export function bindNativeBountyOutcome(store:LivingWorldStore,room:string) {
  const read=originalNativeLivingBountyRead(store);
  if(!read)return undefined;
  const pending=activeFor(read);
  const bound=Object.freeze({
    /** Later client requests are not proof of the earlier warm inventory
     * on either outcome. Only the same synchronous turn can release it. */
    held(quest:string):boolean { return pending.has(key(room,quest)); },
    prepare(q:QuestRow,escrow:QuestEscrowRow,given:readonly ItemStack[],
      hotBefore:ReadonlyMap<number,number>,ownCold?:OriginalNativeBountyOwnCold):NativeBountyAttempt|undefined {
      const [objective]=q.objectives,[units]=given,[reward]=escrow.items;
      // Only the already-mounted NPC pump's one delivery / one original
      // escrow reward path; no other quest/price or AI-driven outcome.
      if(q.sourceType!=='NPC_DYNAMIC'||q.category!=='GATHER_DELIVER'||q.objectives.length!==1||
         objective?.type!=='DELIVER_ITEM'||given.length!==1||escrow.items.length!==1||
         !stack(units)||!stack(reward)||units.itemId!==objective.itemId||units.count!==objective.count)
        return undefined;
      const issue=q.issuerNpcId,actor=q.acceptedBy;
      if(q.roomId!==room||!issue||!actor||escrow.questId!==q.questId||escrow.npcId!==issue||
         NATIVE_STAMP.some(k=>Object.hasOwn(q.progress,k)))
        throw Error('NATIVE_BOUNTY_PREIMAGE_UNCONFIRMED');
      const id=key(room,q.questId),criteria:NativeBountyKey={room,quest:q.questId,actor,issuer:issue,item:units.itemId};
      const before=read.read(criteria,true);
      if(!before||pending.has(id)||before.quest.status!==q.status||before.quest.category!==q.category||
         before.quest.objectives_json!==JSON.stringify(q.objectives)||before.quest.rewards_json!==JSON.stringify(q.rewards)||
         before.quest.progress_json!==JSON.stringify(q.progress)||before.quest.expires_at!==q.expiresAt||
         before.escrow?.escrow_id!==escrow.escrowId||before.escrow.items_json!==JSON.stringify(escrow.items)||
         before.escrow.gold!==escrow.gold||before.escrow.locked_at!==escrow.lockedAt)
        throw Error('NATIVE_BOUNTY_PREIMAGE_UNCONFIRMED');
      const expected=new Map(hotBefore);
      expected.set(units.itemId,(expected.get(units.itemId)??0)-units.count);
      expected.set(reward.itemId,(expected.get(reward.itemId)??0)+reward.count);
      if([...expected.values()].some(n=>!safe(n)))throw Error('NATIVE_BOUNTY_HOT_PREIMAGE_UNCONFIRMED');
      if(ownCold&&(!ownCold.matches('before',true)||!ownCold.warm('before')))
        throw Error('NATIVE_BOUNTY_OWN_COLD_PREIMAGE_UNCONFIRMED');
      const pre=packNativeBountyRows(before);
      // Same quest and actor alone are not proof that THIS native root paid:
      // a different process could settle that same old row after a rollback.
      const random=randomUUID().replaceAll('-','');
      const progress=Object.freeze({...q.progress,...Object.fromEntries(NATIVE_STAMP.map((k,i)=>
        [k,Number.parseInt(random.slice(i*8,i*8+8),16)]))});
      const progressText=JSON.stringify(progress);
      let post:string|undefined,working=true,triedRepair=false,stamped=false;
      const permit:RoomHeld=Object.freeze({actor,status(){
        // No read while original callbacks are still working; a later error
        // must leave the outer transaction before using this proof.
        if(working)return 'unknown';
        const stored=read.read(criteria,false);
        if(!stored)return 'unknown';
        const cold=packNativeBountyRows(stored);
        if(post!==undefined&&cold===post&&(!ownCold||ownCold.matches('after',false)))return 'committed';
        if(cold===pre&&(!ownCold||ownCold.matches('before',false)))return 'rolled-back';
        return 'unknown';
      }});
      pending.set(id,permit);
      return Object.freeze({
        settlementProgress(){
          if(!working||stamped||pending.get(id)!==permit)throw Error('NATIVE_BOUNTY_STAMP_ALREADY_USED');
          stamped=true;
          return {...progress};
        },
        stage(){
          if(ownCold&&(!working||!stamped||post!==undefined||pending.get(id)!==permit))
            throw Error('NATIVE_BOUNTY_OWN_COLD_STAGE_UNCONFIRMED');
          ownCold?.stage();
          const done=read.read(criteria,true);
          if(!working||!stamped||post!==undefined||pending.get(id)!==permit||!done||
             !matchingPost(before,done,units,q,progressText))
            throw Error('NATIVE_BOUNTY_POSTIMAGE_UNCONFIRMED');
          post=packNativeBountyRows(done);
        },
        exactWarmAfter(count:(id:number)=>number){
          try{return [...expected].every(([item,n])=>count(item)===n)&&(!ownCold||ownCold.warm('after'));}
          catch{return false;}
        },
        status(){
          working=false;
          return permit.status();
        },
        repairDefiniteOld(repair:()=>void){
          if(working||triedRepair||pending.get(id)!==permit||permit.status()!=='rolled-back')return false;
          triedRepair=true;
          return read.repairFence(criteria,pre,()=>{
            if(ownCold&&!ownCold.matches('before',true))throw Error('NATIVE_BOUNTY_OWN_COLD_ROLLBACK_UNCONFIRMED');
            repair();
            if(ownCold&&(!ownCold.matches('before',true)||!ownCold.warm('before')))
              throw Error('NATIVE_BOUNTY_OWN_COLD_ROLLBACK_UNCONFIRMED');
          });
        },
        holdOwnCold(){
          ownCold?.hold();
        },
        release(){
          working=false;
          if(pending.get(id)===permit)pending.delete(id);
        },
      });
    },
  });
  originalNetOutcomeOf.set(bound,{store,room,read});
  return bound;
}
export type NativeBountyOutcome = NonNullable<ReturnType<typeof bindNativeBountyOutcome>>;
