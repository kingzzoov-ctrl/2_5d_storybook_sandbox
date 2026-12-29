/** The selected native Orchard owner's original station work. This router
 * cannot select a save, mount a room, grant entry, move a body or grow stock.
 * Each deliberate command invokes one old writer, never a replay/work batch. */
import { ORCHARD_OWN_LOCAL_VISIT, originalOrchardOwnRequest, readOriginalOrchardOwnCommand,
  type OrchardOwnCommand, type OrchardOwnOperation, type OrchardOwnOutcome } from '../../../shared/types/r2_original_orchard_private_play.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { bindOrchardOwnLocalFirstChapter } from '../quests/r2_orchard_first_chapter.ts';
import type { bindOrchardOwnLocalTerraces } from './r2_orchard_terraces.ts';
import type { bindOrchardOwnLocalMills } from './r2_orchard_mills.ts';
import type { bindOrchardFirstWheat } from './r2_orchard_first_wheat.ts';
import { isActualNewOriginalJReserveReply } from './r2_orchard_j_reservation.ts';
import type { bindNativeOrchardMillProduct } from './r2_orchard_native_mill_product.ts';
import type { bindOriginalOrchardK } from './r2_orchard_native_k_custody.ts';
import type { bindOriginalKDrySeal } from './r2_original_orchard_k_dry_seal.ts';
import { bindOrchardOwnLocalWorkRoot, ownLocalWorkInt, ownLocalWorkReadStamp,
  type OrchardOwnLocalWorkSelection } from './r2_orchard_own_local_work_root.ts';

type Mode='act'|'check'|'settle';
type OriginalFreshJObserver=(receipt:unknown,request:string,frame:number)=>void;
type Chapter<S>=Pick<ReturnType<typeof bindOrchardOwnLocalFirstChapter<S>>,'actions'|'readOwnLocalRequest'>;
type Terraces<S>=Pick<ReturnType<typeof bindOrchardOwnLocalTerraces<S>>,'actions'|'readOwnRequest'>;
type Brakes<S>=Pick<ReturnType<typeof bindOrchardOwnLocalMills<S>>,'actions'|'readOwnRequest'>;
type Wheat<S>=ReturnType<typeof bindOrchardFirstWheat<S>>['actions'];
type Paid<S>=Pick<ReturnType<typeof bindNativeOrchardMillProduct<S>>,'grind'|'readOwn'|'reconcile'>;
type K<S>=ReturnType<typeof bindOriginalOrchardK<S>>['actions'];
type Seal<S>=ReturnType<typeof bindOriginalKDrySeal<S>>['actions'];
export type OrchardOwnLocalChainHost<S>=Readonly<{
  db:SqlConnection;installation:string;room:string;selection:OrchardOwnLocalWorkSelection;
  frame():number;
  /** Exact current owner, root and native seat, held result included only
   * for its recorded original command. An unbound socket cannot supply this. */
  pin(s:S,mode:Mode,command:OrchardOwnCommand):Readonly<{
    actorId:string;visit:typeof ORCHARD_OWN_LOCAL_VISIT;frame:number;current():boolean;
  }>|null;
  /** The current offered work is a preflight only; the native writer must
   * still prove the real foot, role, source and old rights in its own root. */
  offered(s:S,command:OrchardOwnCommand):boolean;
  chapter:Chapter<S>;terraces:Terraces<S>;brakes:Brakes<S>;wheat:Wheat<S>;paid:Paid<S>;
  /** These are the actual owner-gated local-only actions, not a shipping port. */
  custody:K<S>;seal:Seal<S>;
}>;
const unsure='unconfirmed' as const;
const ownRef=(op:OrchardOwnOperation,ref:string)=>originalOrchardOwnRequest({op,ref});
const stepFor={
  'file-g':1,'file-survey':2,'file-j':3,'file-paid-pair':4,
} as const;
function chapterStep(op:OrchardOwnOperation){
  return Object.hasOwn(stepFor,op)?stepFor[op as keyof typeof stepFor]:null;
}
const isRow=(r:unknown):r is Readonly<Record<string,unknown>>=>typeof r==='object'&&r!==null;
const j=(c:Readonly<{jRef:string}>)=>ownRef('reserve-j',c.jRef);
const k=(c:Readonly<{kRef:string}>)=>ownRef('handoff-k',c.kRef);

/** Only branches that cannot commit/publish this requested work. An
 * unrecognized denial after a call is not a proof of non-execution. */
const noWork:Readonly<Partial<Record<OrchardOwnOperation,readonly string[]>>>=Object.freeze({
  'file-g':['finish-own-prior-orchard-step','need-current-original-orchard-foot','personal-orchard-request-conflict'],
  'file-survey':['finish-own-prior-orchard-step','need-current-original-orchard-foot','personal-orchard-request-conflict'],
  'file-j':['finish-own-prior-orchard-step','need-current-original-orchard-foot','personal-orchard-request-conflict'],
  'file-paid-pair':['finish-own-prior-orchard-step','need-current-original-orchard-foot','personal-orchard-request-conflict'],
  'observe-h':['need-new-reading-at-original-sign','terrace-request-from-another-visit'],
  'observe-f':['need-new-reading-at-original-sign','terrace-request-from-another-visit'],
  'brake-m':['compare-terraces-first','need-new-trial-at-original-wheel-or-wait','mill-request-from-another-visit'],
  'brake-n':['compare-terraces-first','need-new-trial-at-original-wheel-or-wait','mill-request-from-another-visit'],
  'take-first-wheat':['wheat-already-taken','not-at-original-wheat','wheat-bag-unconfirmed','wheat-rolled-back','wheat-capacity-unavailable','bench-throttled'],
  sow:['crop-request-conflict','no-earned-seed','wrong-plot-or-stage',
    'orchard-first-grains-reserved-or-free-grain-unconfirmed','crop-rolled-back','bench-throttled'],
  harvest:['crop-request-conflict','wrong-plot-or-stage','harvest-not-allowed','crop-rolled-back'],
  pickup:['crop-request-conflict','wrong-plot-or-stage','crop-rolled-back','wheat-capacity-unavailable','bench-throttled'],
  'reserve-j':['orchard-j-request-conflict','visit-original-j-desk',
    'need-five-original-grains-and-j-keeper','orchard-j-reservation-rolled-back'],
  'cancel-j':['orchard-j-cancel-target-conflict','orchard-j-request-conflict','visit-original-j-desk',
    'no-matching-active-orchard-j-reservation','orchard-j-reservation-rolled-back'],
  'mill-m':['mill-request-conflict','original-mill-request-already-attempted','original-side-already-processed',
    'need-own-original-j-grains-and-mill-keeper','changed-other-original-mill','no-original-loaded-water-stroke','orchard-original-mill-not-completed'],
  'mill-n':['mill-request-conflict','original-mill-request-already-attempted','original-side-already-processed',
    'need-own-original-j-grains-and-mill-keeper','changed-other-original-mill','no-original-loaded-water-stroke','orchard-original-mill-not-completed'],
  'handoff-k':['original-k-request-conflict','original-k-request-already-attempted','original-k-job-already-handed-over',
    'need-original-k-ferryman-and-cargo','changed-original-k-ferryman-or-cargo','original-k-not-handed-over'],
  'dry-seal-k':['not-at-original-dry-k','not-own-original-local-k-cargo','original-k-seal-await-own-later-frame',
    'not-at-original-dry-k-with-ferryman','original-k-seal-already-assigned','original-k-seal-request-unavailable',
    'original-k-seal-not-written'],
});

function classify(c:OrchardOwnCommand,x:unknown,mode:Mode,frame:number):OrchardOwnOutcome{
  if(!isRow(x))return unsure;
  if(x.status==='denied')return mode!=='check'&&typeof x.reason==='string'&&noWork[c.op]?.includes(x.reason)?'not-run':unsure;
  const request=originalOrchardOwnRequest(c),op=c.op,step=chapterStep(op);
  const visit=x.visit===ORCHARD_OWN_LOCAL_VISIT,now=x.frame===undefined||ownLocalWorkInt(x.frame)&&x.frame<=frame;
  if(!now)return unsure;
  let match=false,historical=mode==='check'||x.provenance==='own-closed-cut';
  if(step!==null){
    match=visit&&x.status==='own-local-orchard-filed-request'&&x.step===step&&x.request===request&&
      (x.state==='filed-current'||x.state==='filed-history');
    historical=historical||x.state==='filed-history';
  }else switch(op){
    case 'observe-h':case 'observe-f':
      match=visit&&(mode==='check'?typeof x.latest==='boolean':x.status==='own-terrace-receipt')&&x.request===request&&
        x.point===(op==='observe-h'?'dry':'flood');
      break;
    case 'brake-m':case 'brake-n':
      match=visit&&(mode==='check'?typeof x.latest==='boolean':x.status==='own-brake-receipt')&&x.request===request&&
        x.side===(op==='brake-m'?'west':'east');
      break;
    case 'take-first-wheat':
      match=visit&&x.status==='own-wheat-receipt'&&x.request===request&&x.itemId===123&&x.quantity===1&&x.destination==='ordinary-bag';
      break;
    case 'sow':case 'harvest':case 'pickup':
      match=visit&&x.status==='own-crop-receipt'&&x.request===request&&x.action===op&&x.plot===c.plot&&
        (op==='sow'?ownLocalWorkInt(x.plant,1):x.plant===c.plant);
      break;
    case 'reserve-j':
      match=visit&&x.status==='own-orchard-j-reservation'&&x.request===request&&
        (x.state==='reserved'||x.state==='released');
      historical=historical||x.state==='released';
      break;
    case 'cancel-j':
      match=visit&&x.status==='own-orchard-j-reservation'&&x.request===j(c)&&x.state==='released'&&x.releaseRequest===request;
      break;
    case 'mill-m':case 'mill-n':
      // A cold-only unconfirmed warm publication is deliberately not a receipt.
      match=visit&&x.status==='own-orchard-mill-scale-receipt'&&x.request===request&&x.j===j(c)&&
        x.side===(op==='mill-m'?'west':'east')&&x.itemId===163&&x.produced===1;
      break;
    case 'handoff-k':
      match=visit&&x.status==='own-orchard-k-receipt'&&x.request===request&&x.j===j(c)&&
        x.custody==='held-at-k'&&x.itemId===163&&x.count===2;
      break;
    case 'dry-seal-k':
      // The old K root is already for this exact local visit; the historic
      // read intentionally discloses no actor or raw native bag fields.
      match=x.status===(mode==='check'?'own-original-k-dry-seal-read':'own-original-k-dry-seal')&&
        x.request===request&&x.originalK===k(c)&&x.sealedLots===2;
      break;
  }
  return match?historical?'historical':'committed':unsure;
}

export function bindOrchardOwnLocalChain<S>(host:OrchardOwnLocalChainHost<S>){
  const {chapter,terraces,brakes,wheat,paid,custody,seal,db}=host;
  const root=bindOrchardOwnLocalWorkRoot(db,host.installation,host.room,host.selection);
  let busy=false;

  function read(s:S,c:OrchardOwnCommand,request:string):unknown{
    const step=chapterStep(c.op);
    if(step!==null)return chapter.readOwnLocalRequest(s,request,step);
    switch(c.op){
      case 'observe-h':return terraces.readOwnRequest(s,'dry',request);
      case 'observe-f':return terraces.readOwnRequest(s,'flood',request);
      case 'brake-m':return brakes.readOwnRequest(s,'west',request);
      case 'brake-n':return brakes.readOwnRequest(s,'east',request);
      case 'take-first-wheat':return wheat.lookup(s,request);
      case 'sow':case 'harvest':case 'pickup':return wheat.crops.inspect(s,request);
      case 'reserve-j':case 'cancel-j':return wheat.crops.grainReservation?.lookup(s,request);
      case 'mill-m':case 'mill-n':return paid.readOwn(s,request);
      case 'handoff-k':return custody.readOwn(s,request);
      case 'dry-seal-k':return seal.readOwn(s,k(c));
      default:return null;
    }
  }
  function work(s:S,c:OrchardOwnCommand,request:string):unknown{
    switch(c.op){
      case 'file-g':return chapter.actions.arrive(s,request);
      case 'observe-h':return terraces.actions.dry(s,request);
      case 'observe-f':return terraces.actions.flood(s,request);
      case 'brake-m':return brakes.actions.west(s,request);
      case 'brake-n':return brakes.actions.east(s,request);
      case 'file-survey':return chapter.actions.registerSurvey(s,request);
      case 'take-first-wheat':return wheat.gather(s,request);
      case 'sow':return wheat.crops.sow(s,request,c.plot);
      case 'harvest':return wheat.crops.harvest(s,request,c.plot,c.plant);
      case 'pickup':return wheat.crops.pickup(s,request,c.plot,c.plant);
      case 'reserve-j':return wheat.crops.grainReservation?.reserve(s,request);
      case 'cancel-j':return wheat.crops.grainReservation?.cancel(s,j(c),request);
      case 'file-j':return chapter.actions.registerOwnLoads(s,request);
      case 'mill-m':return paid.grind(s,j(c),request,'west');
      case 'mill-n':return paid.grind(s,j(c),request,'east');
      case 'file-paid-pair':return chapter.actions.witnessOwnMills(s,request);
      case 'handoff-k':return custody.handoff(s,j(c),request);
      case 'dry-seal-k':return seal.sealAtK(s,k(c),request);
    }
  }
  function settle(s:S,c:OrchardOwnCommand,request:string):unknown{
    switch(c.op){
      case 'take-first-wheat':return wheat.reconcile(s,request);
      case 'sow':case 'harvest':case 'pickup':case 'reserve-j':case 'cancel-j':return wheat.crops.reconcile(s,request);
      case 'mill-m':case 'mill-n':return paid.reconcile(s,request);
      case 'handoff-k':return custody.reconcile(s,request);
      case 'dry-seal-k':return seal.reconcile(s,request);
      default:return null;
    }
  }
  function run(s:S,input:unknown,mode:Mode,observeFreshJ?:OriginalFreshJObserver):OrchardOwnOutcome{
    if(busy)return unsure;
    busy=true;
    let called=false;
    try{
      const c=readOriginalOrchardOwnCommand(input);
      if(!c||!root.current('idle'))return mode==='act'?'not-run':unsure;
      const pin=host.pin(s,mode,c);
      const current=()=>pin?.actorId===root.ownerId&&pin.visit===ORCHARD_OWN_LOCAL_VISIT&&
        ownLocalWorkInt(pin.frame)&&pin.frame===host.frame()&&root.current('idle')&&pin.current()&&
        root.current('idle')&&pin.frame===host.frame();
      if(!current())return mode==='act'?'not-run':unsure;
      const request=originalOrchardOwnRequest(c);
      if(mode==='check'){
        const before=ownLocalWorkReadStamp(db,host.frame()),r=read(s,c,request);
        return before!==null&&current()&&ownLocalWorkReadStamp(db,host.frame())===before?
          classify(c,r,mode,host.frame()):unsure;
      }
      if(mode==='act'&&(host.offered(s,c)!==true||!current()))return 'not-run';
      called=true;
      const r=mode==='act'?work(s,c,request):settle(s,c,request);
      if(!current())return unsure;
      const result=classify(c,r,mode,host.frame());
      // Only the native original freshly made J reply has this WeakMap
      // attribution. Neither a historical lookup nor a repeated reserve
      // result may enter the optional original NPC word read.
      try{
        if(observeFreshJ&&mode==='act'&&c.op==='reserve-j'&&result==='committed'&&
           isActualNewOriginalJReserveReply(db,r)&&current())observeFreshJ(r,request,pin!.frame);
      }catch{/* Optional words never alter the original receipt. */}
      if(result!=='unconfirmed'||!isRow(r)||r.status!=='own-orchard-first-milestones'||chapterStep(c.op)===null)return result;
      // The old journal returns a milestone view, not a per-request token.
      // A fresh affirmative answer needs the exact native filed row as well.
      const before=ownLocalWorkReadStamp(db,host.frame()),exact=read(s,c,request);
      return before!==null&&current()&&ownLocalWorkReadStamp(db,host.frame())===before?
        classify(c,exact,mode,host.frame()):unsure;
    }catch{return !called&&mode==='act'?'not-run':unsure;}
    finally{busy=false;}
  }
  return Object.freeze({
    dispatchOwn:(s:S,c:unknown,observeFreshJ?:OriginalFreshJObserver)=>run(s,c,'act',observeFreshJ),
    readOwnResult:(s:S,c:unknown)=>run(s,c,'check'),
    // Caller has already positively pinned this exact existing native hold.
    // This path cannot dispatch a fresh attempt, even if the read stays unknown.
    settleHeld:(s:S,c:unknown)=>run(s,c,'settle'),
  });
}
