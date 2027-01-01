/** Composition of the actual explicit original Windpass private source.
 * No default branch, account creation, browser authority or unreviewed writer. */
import { createHash } from 'node:crypto';
import { readOriginalWindShiftOrderOwner } from '../auth/r2_original_wind_shift_order_owner.ts';
import {
  readOriginalWindShiftOrderFile,readOriginalWindShiftOrderActorRoot,selectOriginalWindShiftOrderFile,
  type OriginalWindShiftOrderFile,
} from '../db/r2_original_wind_shift_order_private_file.ts';
import { windShiftActualClock } from '../quests/r2_original_wind_shift_order_story.ts';
import { applyOriginalWindShiftOrderWork,readOriginalWindShiftOrderWork } from './r2_original_wind_shift_order_work.ts';
import {
  checkpointOriginalWindShiftOrderActorInRoot,makeOriginalWindShiftOrderActorRoom,
  pinOriginalWindShiftOrderActor,type OriginalWindShiftOrderHandle,
} from './r2_original_wind_shift_order_private_actor.ts';
import {
  chooseOriginalWindShiftOrderPhoneService,ownsOriginalWindShiftOrderNativeDrain,prepareOriginalWindShiftOrderPhone,
  readOriginalWindShiftOrderAttempt,type OriginalWindShiftOrderNativeApplication,type OriginalWindShiftOrderPhoneChoice,
  type OriginalWindShiftOrderNativeDrain,type WindShiftOrderDecision,type WindShiftOrderProjection,
} from './r2_original_wind_shift_order_private_service.ts';
import {
  completeWindShiftOrderOperatorConstruction,consumeWindShiftOrderOperatorSelection,
  currentWindShiftOrderOperatorConstruction,completedWindShiftOrderOperatorConstruction,
  holdWindShiftOrderOperatorConstruction,type WindShiftOrderOperatorSelection,
} from './r2_wind_shift_order_operator_selection.ts';
import { WIND_SHIFT_ORDER_FORMAT,readWindShiftOrderReceipt,type WindShiftOrderHold,type WindShiftOrderReceipt }
  from '../../../shared/types/r2_original_wind_shift_order_private_play.ts';
import type { RoomRuntime,RoomRuntimeOptions } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';

type Selected=NonNullable<Awaited<ReturnType<typeof selectOriginalWindShiftOrderFile>>>;
type H=OriginalWindShiftOrderHandle;
type Work=NonNullable<ReturnType<typeof readOriginalWindShiftOrderWork>>;
type Receipt=NonNullable<ReturnType<typeof applyOriginalWindShiftOrderWork>>;
const apps=new WeakMap<OriginalWindShiftOrderNativeApplication,Readonly<{
  file:OriginalWindShiftOrderFile;room:RoomRuntime;world:WorldSim;
}>>();
export function ownsOriginalWindShiftOrderNativeApplication(app:OriginalWindShiftOrderNativeApplication,
    file:OriginalWindShiftOrderFile,room:RoomRuntime,world:WorldSim):boolean{
  const a=apps.get(app);
  return a?.file===file&&a.room===room&&a.world===world;
}
const unknown:WindShiftOrderDecision=Object.freeze({outcome:'unconfirmed',receipt:null});
const digest=(r:Receipt)=>createHash('sha256').update(JSON.stringify(r)).digest('hex');
const publicReceipt=(r:Receipt):WindShiftOrderReceipt|null=>readWindShiftOrderReceipt(Object.freeze({
  op:r.command.action,ref:r.command.ref,attemptEpoch:r.command.attemptEpoch,seq:r.seq,digest:digest(r),
}));
const exact=(r:Receipt,hold:WindShiftOrderHold)=>r.command.action===hold.command.op&&
  r.command.ref===hold.command.ref&&r.command.attemptEpoch===hold.attemptEpoch;
function assemble(selected:Selected,clock:RoomRuntimeOptions['clock']){
  const {file,raw}=selected,f=readOriginalWindShiftOrderFile(file);
  if(!f)throw Error('Actual original Windpass selected file unavailable');
  const {room,world,actor}=makeOriginalWindShiftOrderActorRoom(selected,clock);
  if(f.mode==='create'){
    if(!selected.install(root=>readOriginalWindShiftOrderActorRoot(root,'install',room,world,raw,'active')!==null))
      throw Error('Original Windpass terrain, roster and journal not installed');
  }else if(!selected.resume(root=>actor.resume(root)))throw Error('Original Windpass cold profile has not been confirmed');
  if(!selected.mount(root=>readOriginalWindShiftOrderActorRoot(root,'mount',room,world,raw,'idle')!==null))
    throw Error('Original Windpass native current appointments not mounted');

  const ready=()=>actor.healthy()&&f.ownsRoom(room,world)&&f.current('idle');
  function fresh(h:H){
    if(!ready())return null;
    const p=pinOriginalWindShiftOrderActor(h,file,room,world);
    if(!p?.current('idle'))return null;
    const w=readOriginalWindShiftOrderWork(file,p,room,world);
    return w&&p.current('idle')?Object.freeze({p,w}):null;
  }
  function view(h:H):WindShiftOrderProjection|null{
    const v=fresh(h);
    if(!v)return null;
    const time=windShiftActualClock(v.p.frame),s=v.w.state,retained=actor.retained(h);
    if(!time||s.seq!==v.w.receipts.length||!v.p.current('idle'))return null;
    const last=s.filed,filing=last?publicReceipt(last):null;
    if(last&&!filing)return null;
    const sealed=last&&filing?Object.freeze({seq:filing.seq,day:last.evidence.day,minute:last.evidence.minute,
      ref:filing.ref,digest:filing.digest}):null;
    return Object.freeze({x:v.p.body.x,y:v.p.body.y,frame:v.p.frame,day:time.day,minute:time.minute,
      move:retained===null,duty:v.w.duty,sealed,progress:Object.freeze({order:s.filed?'filed':s.accepted?'held':'none',
        lowerRead:s.lowerRead!==null,upperRead:s.upperRead!==null,lowerSigned:s.lowerSigned!==null,
        upperSigned:s.upperSigned!==null,shelfVerified:s.shelfVerified!==null,lowerPhase:s.lowerPhase!==null,
        upperPhase:s.upperPhase!==null,receiptCount:s.seq}),operations:retained?Object.freeze([]):v.w.offers,held:retained});
  }
  function exactRead(w:Work,h:WindShiftOrderHold){
    const matches=w.receipts.filter(r=>r.command.ref===h.command.ref);
    return matches.length===1&&matches[0]&&exact(matches[0],h)?publicReceipt(matches[0]):null;
  }
  function decision(h:H,hold:WindShiftOrderHold){
    const v=fresh(h);
    if(!v||actor.retained(h)!==null||hold.attemptEpoch!==v.p.epoch)return 'unknown';
    if(v.w.receipts.some(r=>r.command.ref===hold.command.ref))return 'used';
    return v.w.offers.includes(hold.command.op)?'offered':'not-offered';
  }
  const app:OriginalWindShiftOrderNativeApplication=Object.freeze({
    file,room,world,ready,attach:actor.attach,confirms:actor.confirms,observeClosed:actor.observeClosed,view,
    move:actor.motion,decision,
    act(h,a){
      const attempt=readOriginalWindShiftOrderAttempt(file,h,a),old=fresh(h);
      if(!attempt||!old||old.p.frame!==attempt.frame||attempt.hold.attemptEpoch!==old.p.epoch||
         decision(h,attempt.hold)!=='offered'||!old.p.current('idle'))return unknown;
      const hold=attempt.hold,command=Object.freeze({action:hold.command.op,ref:hold.command.ref,attemptEpoch:hold.attemptEpoch});
      const actual=selected.turn(command,old.p,root=>{
        if(!old.p.current('active')||readOriginalWindShiftOrderAttempt(file,h,a,'active')!==attempt||
           !readOriginalWindShiftOrderActorRoot(root,'turn',room,world,raw,'active'))return null;
        const appended=applyOriginalWindShiftOrderWork(root);
        return appended&&exact(appended,hold)&&appended.seq===old.w.state.seq+1&&old.p.current('active')&&
          readOriginalWindShiftOrderAttempt(file,h,a,'active')===attempt?appended:null;
      });
      if(!actual||!exact(actual,hold))return unknown;
      const now=fresh(h),sent=now&&exactRead(now.w,hold);
      return now&&sent&&sent.digest===digest(actual)&&now.w.state.seq===old.w.state.seq+1&&now.p.current('idle')?
        Object.freeze({outcome:'committed',receipt:sent}):unknown;
    },
    check(h,hold){
      const v=fresh(h),receipt=v&&exactRead(v.w,hold);
      return v&&receipt&&v.p.current('idle')?Object.freeze({outcome:'historical',receipt}):unknown;
    },
    clearVerified:actor.clearVerified,
    captureAfterDrain(proof){
      if(!ready()||!ownsOriginalWindShiftOrderNativeDrain(proof,file))return false;
      return selected.capture(proof,root=>{
        const saved=checkpointOriginalWindShiftOrderActorInRoot(root,file,room,world,'capture');
        return !!saved&&saved.current('active')&&ownsOriginalWindShiftOrderNativeDrain(proof,file);
      });
    },
  });
  apps.set(app,Object.freeze({file,room,world}));
  return app;
}

/** The authentic one-use control C remains current across actual native
 * selection. After it drains, only the same authentic login can obtain H. */
export async function selectWindShiftOrderOperatorPrivatePlay(selection:WindShiftOrderOperatorSelection,
    phone:OriginalWindShiftOrderPhoneChoice){
  const c=consumeWindShiftOrderOperatorSelection(selection);
  if(!c||phone.format!==WIND_SHIFT_ORDER_FORMAT||c.choice.format!==phone.format||!c.current())
    throw Error('Use one actual original Windpass private control selection');
  const owner=readOriginalWindShiftOrderOwner(c.owner),clock:RoomRuntimeOptions['clock']=Object.freeze({nowMs:()=>Date.now()});
  if(!owner||!owner.observeSameSession(c.session))throw Error('Actual Windpass selection owner changed');
  try{
    const prepared=prepareOriginalWindShiftOrderPhone(phone,c.accounts,c.controller);
    const choice=c.choice.mode==='create'?Object.freeze({mode:'create' as const,path:c.choice.path,
      displayName:c.choice.displayName,nowMs:clock.nowMs()}):Object.freeze({mode:'reopen' as const,path:c.choice.path,
      previousTerminal:c.choice.previousTerminal});
    const selected=await selectOriginalWindShiftOrderFile(c.owner,choice,c.construction);
    if(!selected||!currentWindShiftOrderOperatorConstruction(c.construction)||!c.current())
      throw Error('Unconfirmed selected original Windpass file');
    const app=assemble(selected,clock),service=chooseOriginalWindShiftOrderPhoneService(prepared,app,c.accounts,c.controller);
    if(!c.current()||!completeWindShiftOrderOperatorConstruction(c.construction))
      throw Error('The selected original Windpass control construction did not settle');
    let closing=false;
    return Object.freeze({service,closeConfirmedOperatorTerminal(proof:OriginalWindShiftOrderNativeDrain){
      if(closing||!completedWindShiftOrderOperatorConstruction(c.construction)||
         !ownsOriginalWindShiftOrderNativeDrain(proof,app.file)||!service.confirmedTerminalAfterPhysicalDrain(proof))return null;
      closing=true;
      const closed=selected.close();
      if(!closed)holdWindShiftOrderOperatorConstruction(c.construction);
      return closed;
    }});
  }catch(e){
    // Unknown outcomes retain the physical lease under the selected source.
    // Do not close, unlink, re-open or treat a touched choice as unused.
    holdWindShiftOrderOperatorConstruction(c.construction);throw e;
  }
}
