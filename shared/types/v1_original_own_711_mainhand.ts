/** Private selected original normal owner #711 count-reference mainhand.
 * No general equipment, ownership, action or permission is granted by a wire
 * value. The genuine selected server file and current physical owner decide. */
export const ORIGINAL_OWN_711_MAINHAND = 'v1-original-own-711-mainhand@1' as const;
export const ORIGINAL_OWN_711_MAINHAND_ACTION = 'ORIGINAL_OWN_711_MAINHAND' as const;
export const ORIGINAL_OWN_711_MAINHAND_CHECK = 'ORIGINAL_OWN_711_MAINHAND_CHECK' as const;
export const ORIGINAL_OWN_711_BASIC_ATTACK = 'ORIGINAL_OWN_711_BASIC_ATTACK' as const;
export const ORIGINAL_OWN_711_BASIC_ATTACK_CHECK = 'ORIGINAL_OWN_711_BASIC_ATTACK_CHECK' as const;

export type OriginalOwn711Mainhand = 0 | 711;
export type OriginalOwn711MainhandOp = 'equip' | 'unequip';
export type OriginalOwn711MainhandView =
  | Readonly<{kind:'known';frame:number;tick:number;mainhand:OriginalOwn711Mainhand;
      count:number;revision:number;canEquip:boolean;canUnequip:boolean}>
  | Readonly<{kind:'unavailable';frame:null;tick:null;mainhand:null;count:null;
      revision:null;canEquip:false;canUnequip:false}>;
export type OriginalOwn711MainhandReceipt=Readonly<{
  ref:string;epoch:string;op:OriginalOwn711MainhandOp;
  beforeRevision:number;afterRevision:number;count:number;
  beforeMainhand:OriginalOwn711Mainhand;afterMainhand:OriginalOwn711Mainhand;
}>;
export type OriginalOwn711MainhandAct=Readonly<{
  t:'own711MainhandAct';edition:typeof ORIGINAL_OWN_711_MAINHAND;epoch:string;ref:string;
  op:OriginalOwn711MainhandOp;revision:number;
}>;
/** A CHECK never retransmits ACT. The current carrier epoch and the
 * exact captured attempt epoch are different fields on purpose. */
export type OriginalOwn711MainhandCheck=Readonly<{
  t:'own711MainhandCheck';edition:typeof ORIGINAL_OWN_711_MAINHAND;epoch:string;ref:string;
  attemptEpoch:string;op:OriginalOwn711MainhandOp;revision:number;
}>;
export type OriginalOwn711MainhandEnvelope=Readonly<{
  t:'own711Mainhand';edition:typeof ORIGINAL_OWN_711_MAINHAND;epoch:string;view:OriginalOwn711MainhandView;
  /** Whether this exact current physical carrier accepts a new gear/basic ref.
   * This is not a slot grant and does not gate move or pure CHECK. */
  accepting:boolean;
}>;
export type OriginalOwn711MainhandResult=Readonly<{
  t:'own711MainhandResult';edition:typeof ORIGINAL_OWN_711_MAINHAND;epoch:string;ref:string;
  attemptEpoch:string;op:OriginalOwn711MainhandOp;revision:number;
  status:'committed'|'historical'|'not-run'|'held';
  view:OriginalOwn711MainhandView;receipt:OriginalOwn711MainhandReceipt|null;
}>;
export type OriginalOwn711BasicAttack=Readonly<{
  t:'own711BasicAttack';edition:typeof ORIGINAL_OWN_711_MAINHAND;epoch:string;ref:string;
  revision:number;mobId:string;
}>;
/** Pure same-physical accepted current carrier lookup only; the server
 * may retain one exact known original report, but never replay an attack. */
export type OriginalOwn711BasicAttackCheck=Readonly<{
  t:'own711BasicAttackCheck';edition:typeof ORIGINAL_OWN_711_MAINHAND;epoch:string;ref:string;
  attemptEpoch:string;revision:number;mobId:string;
}>;
/** Same-call original Room attack report only; not a separate HP/reward
 * settlement or a durable successful-attack claim. */
export type OriginalOwn711BasicReport=Readonly<{
  tick:number;playerId:string;mobId:string;outcome:'OK'|'OUT_OF_AOI';
  hpLoss:number;finalDamage:number;hit:boolean;outOfReach:boolean;dodged:boolean;
  useSkill:false;rejected:string|null;
}>;
export type OriginalOwn711BasicResult=Readonly<{
  t:'own711BasicAttackResult';edition:typeof ORIGINAL_OWN_711_MAINHAND;epoch:string;ref:string;
  attemptEpoch:string;revision:number;mobId:string;
  status:'report'|'not-run'|'held';report:OriginalOwn711BasicReport|null;
  reason:'RATE'|'WORLD_REJECTED'|null;settled:boolean|null;
}>;

const exact=(v:unknown,fields:readonly string[]):v is Record<string,unknown>=>v!==null&&
  typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===fields.length&&
  fields.every(k=>Object.hasOwn(v,k));
export const originalOwn711Ref=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
export const originalOwn711Index=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
export const originalOwn711Hand=(v:unknown):v is OriginalOwn711Mainhand=>v===0||v===711;
const op=(v:unknown):v is OriginalOwn711MainhandOp=>v==='equip'||v==='unequip';
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128&&
  /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(v);
const mobId=(v:unknown):v is string=>{
  if(typeof v!=='string'||v.length>128)return false;
  const m=/^mob_[A-Za-z0-9_]+#([1-9][0-9]*)$/.exec(v);
  return m!==null&&Number.isSafeInteger(Number(m[1]));
};
const amount=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
export function unavailableOriginalOwn711Mainhand():OriginalOwn711MainhandView{
  return Object.freeze({kind:'unavailable',frame:null,tick:null,mainhand:null,count:null,
    revision:null,canEquip:false,canUnequip:false});
}
export function isOriginalOwn711MainhandView(v:unknown):v is OriginalOwn711MainhandView{
  if(!exact(v,['kind','frame','tick','mainhand','count','revision','canEquip','canUnequip']))return false;
  if(v.kind==='unavailable')return v.frame===null&&v.tick===null&&v.mainhand===null&&
    v.count===null&&v.revision===null&&v.canEquip===false&&v.canUnequip===false;
  return v.kind==='known'&&originalOwn711Index(v.frame)&&originalOwn711Index(v.tick)&&
    originalOwn711Hand(v.mainhand)&&originalOwn711Index(v.count)&&originalOwn711Index(v.revision)&&
    (v.mainhand===0||v.count>0)&&typeof v.canEquip==='boolean'&&typeof v.canUnequip==='boolean'&&
    (!v.canEquip||(v.mainhand===0&&v.count>0))&&(!v.canUnequip||v.mainhand===711);
}
export function isOriginalOwn711MainhandReceipt(v:unknown):v is OriginalOwn711MainhandReceipt{
  return exact(v,['ref','epoch','op','beforeRevision','afterRevision','count','beforeMainhand','afterMainhand'])&&
    originalOwn711Ref(v.ref)&&originalOwn711Ref(v.epoch)&&op(v.op)&&
    originalOwn711Index(v.beforeRevision)&&originalOwn711Index(v.afterRevision)&&
    v.beforeRevision<Number.MAX_SAFE_INTEGER&&v.afterRevision===v.beforeRevision+1&&
    originalOwn711Index(v.count)&&v.count>0&&
    (v.op==='equip'?v.beforeMainhand===0&&v.afterMainhand===711:v.beforeMainhand===711&&v.afterMainhand===0);
}
export function isOriginalOwn711MainhandAct(v:unknown):v is OriginalOwn711MainhandAct{
  return exact(v,['t','edition','epoch','ref','op','revision'])&&v.t==='own711MainhandAct'&&
    v.edition===ORIGINAL_OWN_711_MAINHAND&&originalOwn711Ref(v.epoch)&&originalOwn711Ref(v.ref)&&
    op(v.op)&&originalOwn711Index(v.revision);
}
export function isOriginalOwn711MainhandCheck(v:unknown):v is OriginalOwn711MainhandCheck{
  return exact(v,['t','edition','epoch','ref','attemptEpoch','op','revision'])&&v.t==='own711MainhandCheck'&&
    v.edition===ORIGINAL_OWN_711_MAINHAND&&originalOwn711Ref(v.epoch)&&originalOwn711Ref(v.ref)&&
    originalOwn711Ref(v.attemptEpoch)&&op(v.op)&&originalOwn711Index(v.revision);
}
export function isOriginalOwn711MainhandEnvelope(v:unknown):v is OriginalOwn711MainhandEnvelope{
  return exact(v,['t','edition','epoch','view','accepting'])&&v.t==='own711Mainhand'&&
    v.edition===ORIGINAL_OWN_711_MAINHAND&&originalOwn711Ref(v.epoch)&&isOriginalOwn711MainhandView(v.view)&&
    typeof v.accepting==='boolean'&&(!v.accepting||v.view.kind==='known');
}
export function isOriginalOwn711MainhandResult(v:unknown):v is OriginalOwn711MainhandResult{
  if(!exact(v,['t','edition','epoch','ref','attemptEpoch','op','revision','status','view','receipt'])||
    v.t!=='own711MainhandResult'||v.edition!==ORIGINAL_OWN_711_MAINHAND||!originalOwn711Ref(v.epoch)||
    !originalOwn711Ref(v.ref)||!originalOwn711Ref(v.attemptEpoch)||!op(v.op)||
    !originalOwn711Index(v.revision)||!isOriginalOwn711MainhandView(v.view))return false;
  if(v.status==='held')return v.receipt===null&&v.view.kind==='unavailable';
  if(v.status==='not-run')return v.epoch===v.attemptEpoch&&v.receipt===null&&v.view.kind==='known';
  if(v.status!=='committed'&&v.status!=='historical')return false;
  const r=v.receipt;
  if(!isOriginalOwn711MainhandReceipt(r)||r.ref!==v.ref||r.epoch!==v.attemptEpoch||
     r.op!==v.op||r.beforeRevision!==v.revision||v.view.kind!=='known')return false;
  if(v.view.revision<r.afterRevision)return false;
  if(v.view.revision===r.afterRevision&&(v.view.mainhand!==r.afterMainhand||v.view.count!==r.count))return false;
  return v.status==='historical'||v.epoch===v.attemptEpoch&&v.view.revision===r.afterRevision;
}
export function isOriginalOwn711BasicAttack(v:unknown):v is OriginalOwn711BasicAttack{
  return exact(v,['t','edition','epoch','ref','revision','mobId'])&&v.t==='own711BasicAttack'&&
    v.edition===ORIGINAL_OWN_711_MAINHAND&&originalOwn711Ref(v.epoch)&&originalOwn711Ref(v.ref)&&
    originalOwn711Index(v.revision)&&mobId(v.mobId);
}
export function isOriginalOwn711BasicAttackCheck(v:unknown):v is OriginalOwn711BasicAttackCheck{
  return exact(v,['t','edition','epoch','ref','attemptEpoch','revision','mobId'])&&v.t==='own711BasicAttackCheck'&&
    v.edition===ORIGINAL_OWN_711_MAINHAND&&originalOwn711Ref(v.epoch)&&originalOwn711Ref(v.ref)&&
    originalOwn711Ref(v.attemptEpoch)&&originalOwn711Index(v.revision)&&mobId(v.mobId);
}
export function isOriginalOwn711BasicReport(v:unknown):v is OriginalOwn711BasicReport{
  return exact(v,['tick','playerId','mobId','outcome','hpLoss','finalDamage','hit','outOfReach','dodged','useSkill','rejected'])&&
    originalOwn711Index(v.tick)&&id(v.playerId)&&mobId(v.mobId)&&(v.outcome==='OK'||v.outcome==='OUT_OF_AOI')&&
    amount(v.hpLoss)&&amount(v.finalDamage)&&typeof v.hit==='boolean'&&typeof v.outOfReach==='boolean'&&
    typeof v.dodged==='boolean'&&v.useSkill===false&&(v.rejected===null||id(v.rejected)&&v.rejected!=='INTERNAL')&&
    (v.hit||v.hpLoss===0&&v.finalDamage===0);
}
export function isOriginalOwn711BasicResult(v:unknown):v is OriginalOwn711BasicResult{
  if(!exact(v,['t','edition','epoch','ref','attemptEpoch','revision','mobId','status','report','reason','settled'])||
    v.t!=='own711BasicAttackResult'||v.edition!==ORIGINAL_OWN_711_MAINHAND||!originalOwn711Ref(v.epoch)||
    !originalOwn711Ref(v.ref)||!originalOwn711Ref(v.attemptEpoch)||!originalOwn711Index(v.revision)||!mobId(v.mobId))return false;
  if(v.status==='held')return v.report===null&&v.reason===null&&v.settled===null;
  if(v.epoch!==v.attemptEpoch)return false;
  if(v.status==='not-run')return v.report===null&&(v.reason==='RATE'||v.reason==='WORLD_REJECTED')&&v.settled===false;
  if(v.status!=='report'||!isOriginalOwn711BasicReport(v.report)||v.report.mobId!==v.mobId||v.reason!==null)return false;
  return v.settled===(v.report.rejected===null&&v.report.hit&&v.report.outOfReach!==true);
}
