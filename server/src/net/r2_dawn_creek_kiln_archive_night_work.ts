/** Native four-room Night work. V5 exchanges occur only in the selected
 * File's already active transaction; the File owns its exact CAS/COMMIT. */
import {FluidKind} from '../world/fluid.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {readDawnCreekKilnArchiveRoot,type DawnCreekKilnArchiveRoot}
  from '../db/r2_original_dawn_creek_kiln_archive_private_file.ts';
import {pinDawnCreekKilnArchiveLocalAction,stageDawnCreekKilnArchiveCrate}
  from '../sim/r2_dawn_creek_kiln_archive_native.ts';
import {KILN_SITES} from '../world/chapters/night_kiln_scene.ts';
import {NIGHT_OWN_RACK_SHIFT_STOCK,originalNightOwnRackShiftMarkerPoints} from '../world/r2_night_own_rack_shift_layout.ts';
import type {DckaNightRead} from '../quests/r2_dcka_night.ts';
import {dckaNightSiteEvidence} from '../world/r2_dawn_creek_kiln_archive_layout.ts';
import {dckaNightOpOffered,isDckaNightOp,appendDckaNight,type DckaNightOp} from '../quests/r2_dcka_night.ts';
import type {DckaBusinessCommand} from '../../../shared/types/r2_original_dawn_creek_kiln_archive_private_play.ts';

const word=(pin:NonNullable<ReturnType<typeof pinDawnCreekKilnArchiveLocalAction>>)=>
  (x:number,y:number)=>{const t=pin.exactTile(x,y);return t&&t.amount===0&&t.kind===FluidKind.NONE?t.word:null;};
export function listDckaNightOffers(root:DawnCreekKilnArchiveRoot,raw:SqlConnection):readonly DckaNightOp[]{
  const pin=pinDawnCreekKilnArchiveLocalAction(root,raw,'idle','kiln');
  const r=pin?.view;
  if(!pin||!r||r.visit!==2||!pin.current())return Object.freeze([]);
  const state=r.business.night;
  if(state.complete||state.terrain.stage!==r.nightStage)return Object.freeze([]);
  const ops=[...state.progress.operations,'return-to-stock' as const].filter(op=>dckaNightOpOffered(state,op)&&
    dckaNightSiteEvidence(op,state.terrain.stage,pin.x,pin.y,pin.z,word(pin))!==null);
  return pin.current()?Object.freeze(ops):Object.freeze([]);
}

export function stageDckaNightWork(root:DawnCreekKilnArchiveRoot,raw:SqlConnection,c:DckaBusinessCommand){
  if(!isDckaNightOp(c.op)||c.op==='file-story'&&(!('answer' in c)||c.answer!=='confirm-return-first'))return null;
  const p=pinDawnCreekKilnArchiveLocalAction(root,raw,'active','kiln'),r=p?.view;
  if(!p||!r||r.operation!=='chapter'||r.visit!==2||r.seatRef!==c.attemptEpoch||!p.current())return null;
  const current=r.business.night,from=current.terrain.stage;
  if(from!==r.nightStage||!dckaNightOpOffered(current,c.op)||current.complete)return null;
  const proof=dckaNightSiteEvidence(c.op,from,p.x,p.y,p.z,word(p));
  if(!proof||!p.current())return null;
  const next=appendDckaNight(r.business.ownerFileKey,current,{op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch},r.frame,proof);
  if(!next||!p.current())return null;
  const to=next.terrain.stage;
  if(to===from)return Object.freeze({next,settle:()=>true});
  if(c.op!=='take-crate'&&c.op!=='deliver-crate'&&c.op!=='return-to-stock')return null;
  const stage=stageDawnCreekKilnArchiveCrate(root,raw,
    {op:c.op,from,to,frame:r.frame,roomTick:r.tick,foot:proof.foot,markers:proof.markers},r.nowMs);
  if(!stage)throw Error('Dcka Night original #513 transition lost exact native staged proof');
  return Object.freeze({next,settle:(postRoot:DawnCreekKilnArchiveRoot,outcome:'committed'|'rolled-back')=>{
    if(outcome==='rolled-back')return stage.rollback(postRoot);
    const post=readDawnCreekKilnArchiveRoot(postRoot,raw,'idle');
    return !!post&&post.world===r.world&&post.room===r.room&&post.visit===2&&post.frame===r.frame&&
      post.seatRef===c.attemptEpoch&&post.nightStage===to&&post.business.night.entries.at(-1)?.ref===c.ref&&
      post.business.night.terrain.stockChanges===next.terrain.stockChanges&&
      post.business.night.terrain.rackChanges===next.terrain.rackChanges&&post.current()&&stage.publish(postRoot);
  }});
}

const nightLabel:Readonly<Record<DckaNightOp,string>>=Object.freeze({
  'accept-rack':'接原架工单','inspect-dark-socket':'亲看暗插槽','inspect-well-signs':'亲看井灯双牌',
  'take-crate':'在原架取箱','mark-crate':'到东边原杆确认箱记','deliver-crate':'把同一只箱送回井架',
  'confirm-return':'实架确认归还','read-manual':'亲读原手册','read-handoff':'亲读原交班册','file-story':'按原双册登记',
  'return-to-stock':'撤回未交箱，回原取箱架归位',
});
export function projectDckaNightGuide(state:DckaNightRead):readonly string[]{
  if(state.complete)return Object.freeze(['同一原箱已归架、双册已读且地方章已入卷。后续原 K9 货道另凭实际过口。']);
  return Object.freeze([...state.progress.operations,'return-to-stock' as const].filter(op=>dckaNightOpOffered(state,op)).map(op=>{
    // The original mark's third point is an inaccessible recess, never a
    // player standing location. Only the actor-operated lever is a hint.
    const cells=op==='return-to-stock'?[KILN_SITES.loanDesk.at,NIGHT_OWN_RACK_SHIFT_STOCK]:
      op==='mark-crate'?originalNightOwnRackShiftMarkerPoints(op).slice(0,1):originalNightOwnRackShiftMarkerPoints(op);
    return nightLabel[op]+'；到原标记附近干脚：'+cells.map(([x,y])=>'（'+x+'，'+y+'）').join('、')+'。';
  }));
}
