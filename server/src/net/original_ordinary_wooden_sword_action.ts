/** Original selected owner #711, actual count-reference only.
 * No generic equip handler or old private issue/custody mutation. The
 * selected actor parser/physical session and native writer are mandatory. */
import { isOriginalOwn711SelectedWriter,readOriginalNodeSqliteNativeTransactionActive,
  type SqlConnection } from '../db/driver.sqlite.ts';
import { originalOrdinaryPlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
import { pinOriginalOrdinaryActorAction } from './original_ordinary_play_actor.ts';
import { isActualOriginalOwn711BagChangeProof } from './original_ordinary_wooden_sword_inventory.ts';
import { ORIGINAL_OWN_711_SLOT_TABLE,ORIGINAL_OWN_711_RECEIPT_TABLE,
  pinOriginalOwn711SeatedSlot,readOriginalOwn711CanonicalBag,readOriginalOwn711MainhandView,
  readOriginalOwn711SlotImage,type OriginalOwn711SlotImage } from './original_ordinary_wooden_sword_slot.ts';
import { ORIGINAL_OWN_711_MAINHAND,ORIGINAL_OWN_711_MAINHAND_ACTION,ORIGINAL_OWN_711_MAINHAND_CHECK,
  isOriginalOwn711MainhandAct,isOriginalOwn711MainhandCheck,originalOwn711Index,
  unavailableOriginalOwn711Mainhand,type OriginalOwn711MainhandAct,type OriginalOwn711MainhandCheck,
  type OriginalOwn711MainhandReceipt,type OriginalOwn711MainhandResult } from '../../../shared/types/v1_original_own_711_mainhand.ts';
import type { RoomRuntime,ActionPayload } from './room.ts';

type Act=ActionPayload&OriginalOwn711MainhandAct;
type Check=ActionPayload&OriginalOwn711MainhandCheck;
const slot='main.'+ORIGINAL_OWN_711_SLOT_TABLE,receipt='main.'+ORIGINAL_OWN_711_RECEIPT_TABLE;
const receiptWord=(r:OriginalOwn711MainhandReceipt|null)=>JSON.stringify(r);
const sameReceipt=(a:OriginalOwn711MainhandReceipt|null,b:OriginalOwn711MainhandReceipt|null)=>receiptWord(a)===receiptWord(b);
const desired=(op:OriginalOwn711MainhandAct['op'])=>op==='equip'?711 as const:0 as const;
function result(input:OriginalOwn711MainhandAct|OriginalOwn711MainhandCheck,
    status:OriginalOwn711MainhandResult['status'],
    view:OriginalOwn711MainhandResult['view'],r:OriginalOwn711MainhandReceipt|null):OriginalOwn711MainhandResult{
  return Object.freeze({t:'own711MainhandResult',edition:ORIGINAL_OWN_711_MAINHAND,epoch:input.epoch,
    ref:input.ref,attemptEpoch:input.t==='own711MainhandCheck'?input.attemptEpoch:input.epoch,
    op:input.op,revision:input.revision,status,view,receipt:r});
}
function matching(r:OriginalOwn711MainhandReceipt|null,input:OriginalOwn711MainhandAct|OriginalOwn711MainhandCheck){
  const epoch=input.t==='own711MainhandCheck'?input.attemptEpoch:input.epoch;
  return !!r&&r.epoch===epoch&&r.ref===input.ref&&r.op===input.op&&r.beforeRevision===input.revision;
}
function writeCurrentSlot(raw:SqlConnection,actor:string,old:OriginalOwn711SlotImage,
    itemId:0|711,count:number,revision:number):void{
  if(raw.run('UPDATE '+slot+' SET item_id=?,count_711=?,revision=? WHERE slot=1 AND owner_id=? AND item_id=? AND count_711=? AND revision=?',
      [itemId,count,revision,actor,old.itemId,old.count,old.revision]).changes!==1)
    throw Error('Original #711 slot compare-and-write not confirmed');
}
function writeEquipReceipt(raw:SqlConnection,actor:string,old:OriginalOwn711MainhandReceipt|null,r:OriginalOwn711MainhandReceipt):void{
  if(old!==null&&raw.run('DELETE FROM '+receipt+' WHERE slot=1 AND owner_id=? AND ref=? AND epoch=? AND op=? AND before_revision=? AND after_revision=? AND count_711=? AND before_item=? AND after_item=?',
      [actor,old.ref,old.epoch,old.op,old.beforeRevision,old.afterRevision,old.count,old.beforeMainhand,old.afterMainhand]).changes!==1)
    throw Error('Original #711 prior own receipt changed');
  if(raw.run('INSERT INTO '+receipt+'(slot,owner_id,ref,epoch,op,before_revision,after_revision,count_711,before_item,after_item) VALUES(1,?,?,?,?,?,?,?,?,?)',
      [actor,r.ref,r.epoch,r.op,r.beforeRevision,r.afterRevision,r.count,r.beforeMainhand,r.afterMainhand]).changes!==1)
    throw Error('Original #711 actual own receipt not written');
}
/** Only exact current ACT from the actual newly selected carrier. A known
 * current no-op has no inventory/slot/receipt effect. A duplicate has only
 * a historical read; it never calls ACT again from absence. */
export function applyOriginalOwn711Mainhand(room:RoomRuntime,actor:string,input:Act):OriginalOwn711MainhandResult|null{
  if(!isOriginalOwn711MainhandAct(input))return null;
  const accepted=pinOriginalOrdinaryActorAction(room,input,actor,ORIGINAL_OWN_711_MAINHAND_ACTION);
  if(!accepted)return null;
  const p=pinOriginalOwn711SeatedSlot(room,actor);
  if(!p||p.root.writer!==accepted.writer||!accepted.current('idle'))
    return result(input,'held',unavailableOriginalOwn711Mainhand(),null);
  const {raw,writer,world}=p.root;
  const previous=p.initial.image,before=p.initial.cold.raw,grant=p.initial.cold.grant;
  const readView=()=>readOriginalOwn711MainhandView(room,actor,true);
  const held=()=>result(input,'held',unavailableOriginalOwn711Mainhand(),null);
  const living=()=>{const v=world.vitalsOf(actor);return !!v&&v.downed===false&&Number.isFinite(v.hp)&&v.hp>0;};
  const same=(phase:'idle'|'active')=>accepted.current(phase)&&p.current(phase)&&living()&&
    isOriginalOwn711SelectedWriter(writer,raw,phase)&&accepted.current(phase);
  const beforeStill=()=>{
    if(!accepted.current('idle')||!p.current('idle'))return false;
    const now=p.read('idle');
    return !!now&&now.image.word===previous.word&&now.cold.raw===before&&now.cold.grant===grant&&
      accepted.current('idle')&&p.current('idle');
  };
  const prior=previous.receipt;
  const initialView=readView();
  if(initialView.kind!=='known'||!beforeStill()||
     initialView.revision!==previous.revision||initialView.count!==previous.count||initialView.mainhand!==previous.itemId)
    return held();
  if(matching(prior,input))return beforeStill()?result(input,'historical',initialView,prior):held();
  // One retained reference may not be redefined as a different command,
  // even if a later connection uses the same spelling.
  if(prior!==null&&prior.ref===input.ref)return held();
  const target=desired(input.op);
  if(input.revision!==previous.revision||previous.itemId===target||previous.count===0||
     previous.revision===Number.MAX_SAFE_INTEGER||!living()||
     (input.op==='equip'?!initialView.canEquip:!initialView.canUnequip))
    return beforeStill()?result(input,'not-run',initialView,null):held();
  const r:OriginalOwn711MainhandReceipt=Object.freeze({ref:input.ref,epoch:input.epoch,op:input.op,
    beforeRevision:previous.revision,afterRevision:previous.revision+1,count:previous.count,
    beforeMainhand:previous.itemId,afterMainhand:target});
  const exactAfter=(phase:'idle'|'active')=>{
    if(!same(phase))return false;
    const n=p.read(phase);
    return !!n&&n.cold.raw===before&&n.cold.grant===grant&&n.image.itemId===target&&n.image.count===previous.count&&
      n.image.revision===r.afterRevision&&sameReceipt(n.image.receipt,r)&&same(phase);
  };
  try{
    if(!same('idle')||!beforeStill())return held();
    raw.transaction(()=>{
      if(!same('active')||readOriginalNodeSqliteNativeTransactionActive(raw)!==true)
        throw Error('Original #711 ACT lost actual accepted native owner');
      const current=p.read('active');
      if(!current||current.image.word!==previous.word||current.cold.raw!==before||current.cold.grant!==grant)
        throw Error('Original #711 prior canonical bag/slot changed');
      writeCurrentSlot(raw,actor,previous,target,previous.count,r.afterRevision);
      writeEquipReceipt(raw,actor,prior,r);
      if(!exactAfter('active'))throw Error('Original #711 native slot/receipt not confirmed before commit');
    });
    if(!exactAfter('idle'))throw Error('Original #711 native commit/readback not confirmed');
    // The same actual C may close before another simulation frame. Publish
    // the real read-only slot projection on its actual owner row now, never
    // a legacy wearing setter or a fabricated post-commit frame.
    const project=room.projectOriginalOwn711CommittedMainhand;
    if(Object.getPrototypeOf(room)?.projectOriginalOwn711CommittedMainhand!==project||
       !project.call(room,actor,input)||room.projectOriginalOwn711CommittedMainhand!==project||!exactAfter('idle'))
      throw Error('Original #711 committed owner projection not confirmed');
    const view=readView();
    if(!exactAfter('idle')||view.kind!=='known'||view.mainhand!==target||view.count!==previous.count||
       view.revision!==r.afterRevision||!accepted.current('idle'))throw Error('Original #711 native commit/readback not confirmed');
    return result(input,'committed',view,r);
  }catch{writer.holdUnknown();return held();}
}
/** Pure exact old committed receipt lookup under actual accepted CHECK.
 * No receipt by itself is not evidence of a rejected/unexecuted request.
 * Same-physical known not-run replies are retained by the real carrier,
 * not reconstructed from an absent row here. */
export function checkOriginalOwn711Mainhand(room:RoomRuntime,actor:string,input:Check):OriginalOwn711MainhandResult|null{
  if(!isOriginalOwn711MainhandCheck(input))return null;
  const accepted=pinOriginalOrdinaryActorAction(room,input,actor,ORIGINAL_OWN_711_MAINHAND_CHECK);
  if(!accepted)return null;
  const p=pinOriginalOwn711SeatedSlot(room,actor),view=readOriginalOwn711MainhandView(room,actor,true);
  const r=p?.initial.image.receipt??null;
  const held=()=>result(input,'held',unavailableOriginalOwn711Mainhand(),null);
  if(!p||p.root.writer!==accepted.writer||!accepted.current('idle')||!p.current('idle')||
     view.kind!=='known'||view.revision!==p.initial.image.revision||view.count!==p.initial.image.count||
     view.mainhand!==p.initial.image.itemId||!matching(r,input))return held();
  const now=p.read('idle');
  if(!now||now.image.word!==p.initial.image.word||now.cold.raw!==p.initial.cold.raw||
     now.cold.grant!==p.initial.cold.grant||!accepted.current('idle')||!p.current('idle'))return held();
  return result(input,'historical',view,r);
}

export type OriginalOwn711BagChangeEvidence=Readonly<{proof:object;beforeCount:number;afterCount:number}>;
/** The actual original complete logical bag operation owns the outer native
 * transaction, real AC/physical result and exact before/after full canonical
 * bag. A temporary debit then refund is not a change. Never invoke this
 * function on per-op deltas. Any post-write discrepancy must abort the same
 * outer native transaction. Callers may not treat an exception as success. */
export function stageOriginalOwn711BagChange(raw:SqlConnection,room:RoomRuntime,actor:string,
    evidence:OriginalOwn711BagChangeEvidence):OriginalOwn711SlotImage{
  const root=originalOrdinaryPlayWriterRoom(room),before=evidence.beforeCount,after=evidence.afterCount;
  const current=()=>!!root&&root.raw===raw&&root.writer.ownerId===actor&&
    isOriginalOwn711SelectedWriter(root.writer,raw,'active')&&
    readOriginalNodeSqliteNativeTransactionActive(raw)===true&&raw.isTransactionActive?.()===true&&
    isActualOriginalOwn711BagChangeProof(evidence.proof,room,raw,actor,before,after)&&
    isOriginalOwn711SelectedWriter(root.writer,raw,'active');
  if(!originalOwn711Index(before)||!originalOwn711Index(after)||!current())
    throw Error('Original #711 bag-change proof is not the actual selected native root');
  const old=readOriginalOwn711SlotImage(raw,actor),cold=readOriginalOwn711CanonicalBag(room,actor,'active');
  if(!old||old.count!==before||!cold||cold.count!==after||!current())
    throw Error('Original #711 whole logical count/slot is not confirmed');
  const sameCanonicalAfter=()=>{
    const now=readOriginalOwn711CanonicalBag(room,actor,'active');
    return !!now&&now.raw===cold.raw&&now.grant===cold.grant;
  };
  if(before===after){
    if(readOriginalOwn711SlotImage(raw,actor)?.word!==old.word||
       !sameCanonicalAfter()||!current())
      throw Error('Original #711 unchanged whole logical count lost proof');
    return old;
  }
  if(old.revision===Number.MAX_SAFE_INTEGER)throw Error('Original #711 slot revision unavailable');
  const itemId=after===0?0:old.itemId,revision=old.revision+1;
  writeCurrentSlot(raw,actor,old,itemId,after,revision);
  const image=readOriginalOwn711SlotImage(raw,actor);
  if(!image||image.itemId!==itemId||image.count!==after||image.revision!==revision||
     !sameReceipt(image.receipt,old.receipt)||!sameCanonicalAfter()||!current())
    throw Error('Original #711 bag and slot change not confirmed in the same native root');
  return image;
}
