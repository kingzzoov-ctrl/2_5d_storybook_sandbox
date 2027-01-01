/** Native authored site work. A replay, browser field, or a named NPC is
 * never evidence; only this actual actor/File/root/appointment can stage a CAS. */
import { createHash } from 'node:crypto';
import { RoomRole } from '../db/repo.ts';
import { readOriginalWindShiftOrderJournal } from '../db/r2_original_wind_shift_order_journal_schema.ts';
import { prepareOriginalWindShiftOrderAppend } from '../db/r2_original_wind_shift_order_journal.ts';
import {
  readOriginalWindShiftOrderFile,readOriginalWindShiftOrderRoot,stageOriginalWindShiftOrderJournal,
  type OriginalWindShiftOrderFile,type OriginalWindShiftOrderRoot,
} from '../db/r2_original_wind_shift_order_private_file.ts';
import {
  isOriginalWindShiftOrderActorPin,type OriginalWindShiftOrderActorPin,
} from './r2_original_wind_shift_order_private_actor.ts';
import type { RoomRuntime } from './room.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { observeOriginalWindShiftOrderDuty } from '../npc/r2_wind_own_shift_order_incumbents.ts';
import { WIND_SHIFT_ORDER_DUTIES,WIND_SHIFT_ORDER_NAMES,WIND_SHIFT_ORDER_SITE_LABELS,
  type WindShiftOrderDutySite } from '../npc/r2_wind_own_shift_order_schedule.ts';
import { windShiftOrderBodyCurrent,windShiftOrderSiteAt } from '../world/r2_wind_own_shift_order_geometry.ts';
import {
  canAttemptWindShiftOrder,parseWindShiftOrderCommand,WIND_SHIFT_ORDER_ACTIONS,WIND_SHIFT_ORDER_SITE,
  type WindShiftOrderAction,type WindShiftOrderEvidence,type WindShiftOrderReceipt,
} from '../quests/r2_original_wind_shift_order_story.ts';

type Phase='idle'|'active';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const SITES=['shelf','bath','lower','upper','w8'] as const;
function physical(file:OriginalWindShiftOrderFile,actor:OriginalWindShiftOrderActorPin,
    room:RoomRuntime,world:WorldSim,phase:Phase){
  const f=readOriginalWindShiftOrderFile(file),b=actor.body;
  const current=()=>!!f&&f.current(phase)&&f.ownsRoom(room,world)&&room.members.size===1&&
    room.members.get(f.ownerId)?.role===RoomRole.OWNER&&world.frame===room.state.meta.tick&&
    actor.frame===world.frame&&actor.roomTick===room.state.meta.tick&&actor.ownerId===f.ownerId&&
    isOriginalWindShiftOrderActorPin(actor,file,room,world,phase)&&
    world.playerCount===1&&windShiftOrderBodyCurrent(world,f.ownerId,b);
  return f&&current()?Object.freeze({f,b,current}):null;
}
export function readOriginalWindShiftOrderWork(file:OriginalWindShiftOrderFile,actor:OriginalWindShiftOrderActorPin,
    room:RoomRuntime,world:WorldSim){
  try{
    const p=physical(file,actor,room,world,'idle');
    if(!p)return null;
    const j=readOriginalWindShiftOrderJournal(p.f.raw,p.f.scope);
    if(!j)return null;
    let site:WindShiftOrderDutySite|null=null;
    for(const q of SITES)if(windShiftOrderSiteAt(world,q,p.b.x,p.b.y)){site=q;break;}
    const d=site?observeOriginalWindShiftOrderDuty(p.f.raw,p.f.scope,world,site,'idle'):null;
    if(site&&!d)return null;
    const duty=d?Object.freeze({station:WIND_SHIFT_ORDER_SITE_LABELS[d.site],
      person:WIND_SHIFT_ORDER_NAMES[WIND_SHIFT_ORDER_DUTIES[d.site].person],onDuty:d.appointed!==null}):null;
    const offers:readonly WindShiftOrderAction[]=Object.freeze(site&&d?.appointed?WIND_SHIFT_ORDER_ACTIONS.filter(
      a=>WIND_SHIFT_ORDER_SITE[a]===site&&canAttemptWindShiftOrder(j.state,a)):[]);
    return p.current()?Object.freeze({state:j.state,receipts:j.receipts,duty,offers}):null;
  }catch{return null;}
}
export function applyOriginalWindShiftOrderWork(root:OriginalWindShiftOrderRoot):WindShiftOrderReceipt|null{
  const r=readOriginalWindShiftOrderRoot(root,'turn');
  if(!r?.actor||!r.turn)return null;
  const turn=parseWindShiftOrderCommand(r.turn),pin=r.actor;
  if(!turn)return null;
  const p=physical(r.file,pin,r.room,r.world,'active');
  if(!p||r.raw!==p.f.raw||r.frame!==r.world.frame||r.tick!==r.room.state.meta.tick)return null;
  const j=readOriginalWindShiftOrderJournal(r.raw,r.scope),site=WIND_SHIFT_ORDER_SITE[turn.action];
  if(!j||!canAttemptWindShiftOrder(j.state,turn.action)||j.receipts.some(x=>x.command.ref===turn.ref)||
     !windShiftOrderSiteAt(r.world,site,p.b.x,p.b.y))return null;
  const duty=observeOriginalWindShiftOrderDuty(r.raw,r.scope,r.world,site,'active'),a=duty?.appointed;
  if(!duty||!a||a.frame!==r.frame)return null;
  const position=()=>JSON.stringify([p.b.x,p.b.y,p.b.z,p.b.vx,p.b.vy,p.b.vz,p.b.state,p.b.stateTimer,p.b.carriedBy,p.b.carrying]);
  const pose=position();
  const bodyRef=hash([r.installation,r.ownerId,pin.epoch,r.room.id]);
  const orderId=j.state.orderId??turn.ref;
  const evidence:WindShiftOrderEvidence=Object.freeze({
    frame:r.frame,tick:r.tick,nativeRef:hash([r.scope,turn,bodyRef,site,a,duty.personRef,pose,j.digest]),
    site,bodyRef,personRef:duty.personRef,appointmentId:a.appointmentId,day:a.day,
    minute:a.minute,dutyRef:a.dutyRef,orderId,
  });
  const append=prepareOriginalWindShiftOrderAppend(j,turn,evidence);
  const exact=()=>{
    if(!r.current()||!p.current()||pose!==position()||!windShiftOrderSiteAt(r.world,site,p.b.x,p.b.y))return false;
    const now=observeOriginalWindShiftOrderDuty(r.raw,r.scope,r.world,site,'active');
    return !!now&&now.personRef===duty.personRef&&now.appointed?.dutyRef===a.dutyRef&&now.appointed.frame===a.frame;
  };
  return append&&exact()&&stageOriginalWindShiftOrderJournal(root,append,exact)?append.receipt:null;
}
