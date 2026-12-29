/** Optional first-day appointments. Only physical attendance is reported.
 * Nothing here selects a player's fixed step, moves grain or opens a mill. */
import { pinOrchardFoot } from './r2_orchard_foot.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { TICK_HZ } from '../../../shared/types/physics.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { ORCHARD_CHAPTER, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_SITES,
  type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import { NPC_LIVE_TICK_HZ, type NpcLive } from '../npc/npc_live.ts';
import type { ResidentPath } from '../npc/npc_sim.ts';
import type { LivingWorldStore } from '../npc/livingworld_types.ts';
import type { R2NativeResidentRoomScope } from '../npc/r2_native_resident_room_scope.ts';
import { createR2ResidentRoleRegistry, type R2ResidentRoleKey } from '../npc/r2_resident_role_registry.ts';
import { mountR2ResidentRoles, type R2ResidentScene } from '../npc/r2_resident_role_runtime.ts';
import type { OrchardObservationHost } from './r2_orchard_terraces.ts';
import type { pinOriginalOrchardColdResidents } from './r2_orchard_cold_resident_scope.ts';

export const ORCHARD_DAY_SHIFTS='orchard-day-shifts@1';
const hezi='r2-orchard-hezi',laojiang='r2-orchard-laojiang',ferryman='r2-orchard-ferryman';
type Desk='farm'|'west'|'east'|'ferry';
const desks:readonly Desk[]=['farm','west','east','ferry'];
const plans={
  farm:{id:'orchard-grain-keeper',person:hezi,at:[17,10],fixtures:[ORCHARD_SITES.farmLedger]},
  west:{id:'west-mill-keeper',person:laojiang,at:[9,8],fixtures:[ORCHARD_SITES.westMill,ORCHARD_SITES.westScale]},
  east:{id:'east-mill-keeper',person:laojiang,at:[25,6],fixtures:[ORCHARD_SITES.eastMill,ORCHARD_SITES.eastScale]},
  ferry:{id:'ferry-receiver',person:ferryman,at:[35,10],fixtures:[ORCHARD_SITES.ferryLedger]},
} as const;
const role=(desk:Desk):R2ResidentRoleKey=>`orchard-valley:${plans[desk].id}`;
const scales:OrchardCell=[11,8];
const waiting=(reason:string)=>Object.freeze({status:'waiting' as const,reason});

/** Exact original appointed-role rows, not current physical attendance. */
export function readOriginalOrchardAppointmentRows(db:SqlConnection,scope:R2NativeResidentRoomScope,frame:number){
  try{
    const raw=db.all('SELECT * FROM main.r2_resident_role_journal_v1 ORDER BY role_key COLLATE BINARY LIMIT 5',[]);
    const clock=Math.floor(frame*1000/TICK_HZ), issued=raw[0]?.issued_at;
    const known=Number.isSafeInteger(frame)&&frame>=0&&raw.length===desks.length&&typeof issued==='number'&&
      Number.isSafeInteger(issued)&&Number.isSafeInteger(clock)&&issued>=0&&issued<=clock&&desks.every(d=>{
      const rows=raw.filter(r=>r.role_key===role(d)), r=rows[0];
      return rows.length===1&&r?.world_namespace===scope.worldNamespace&&r.content_revision===scope.contentRevision&&
        r.world_save===scope.worldSaveId&&r.save_epoch===scope.saveEpoch&&r.region_key===ORCHARD_CHAPTER&&
        r.map_version===ORCHARD_MAP&&r.room_id===scope.roomId&&r.revision===1&&r.issued_at===issued&&
        r.kind==='appoint'&&r.subject===plans[d].person&&r.holder===plans[d].person&&
        r.delegate===null&&r.delegate_instance===null&&r.until_ms===null;
    });
    return known?raw:null;
  }catch{return null;}
}

export function orchardShiftRoutes<S>(host:OrchardObservationHost<S>,scope:R2NativeResidentRoomScope,
    dry:(x:number,y:number)=>boolean,cold?:NonNullable<ReturnType<typeof pinOriginalOrchardColdResidents>>){
  const {db,world:w,installation}=host,{grid,fluid,physics}=w;
  const sameGround=()=>w.grid===grid&&w.fluid===fluid&&w.physics===physics;
  const index=(x:number,y:number)=>fluid.index(x,y);
  const pins=desks.map(d=>plans[d].fixtures.map(({at:[x,y],obj})=>{
    const cx=Math.floor(x/CHUNK_W),cy=Math.floor(y/CHUNK_W),chunk=grid.getChunk(cx,cy);
    if(!chunk)throw Error('Missing Orchard station');
    const original=chunk.watchObject(x%CHUNK_W,y%CHUNK_W,obj);
    if(cold&&!cold.originalPacked(x,y))throw Error('Wrong original cold Orchard station');
    return ()=>w.grid===grid&&grid.getChunk(cx,cy)===chunk&&original()&&w.fluid.amountAt(x,y)===0&&
      (!cold||cold.originalPacked(x,y));
  }));
  function assignment(id:string):Desk|'scales'|null {
    if(w.isNightNow())return null;
    const hour=w.hourOfDay();
    if(id===hezi)return w.weather()==='CLEAR'&&hour>=10&&hour<13?'scales':'farm';
    if(id===laojiang)return Math.floor(hour/2)%2===1?'west':'east';
    return id===ferryman?'ferry':null;
  }
  // Pin each goal's original open connected graph at native roster mount.
  // A later matching floor outside that original graph never becomes a new
  // staff route. Inside it a current dry detour may replace a blocked route.
  const neighbours=(x:number,y:number):OrchardCell[]=>[[x,y-1],[x-1,y],[x+1,y],[x,y+1]];
  function reversePath(goal:OrchardCell,inside?:(x:number,y:number)=>boolean,walkable=dry){
    const path=new Map<number,OrchardCell>();
    if(!walkable(...goal)||inside?.(...goal)===false)return path;
    const queue:OrchardCell[]=[goal];
    path.set(index(...goal),goal);
    for(let i=0;i<queue.length;i++){
      const point=queue[i]!;
      for(const next of neighbours(...point)){
        if(!walkable(...next)||inside?.(...next)===false||path.has(index(...next)))continue;
        path.set(index(...next),point);
        queue.push(next);
      }
    }
    return path;
  }
  const originalPaths=new Map<OrchardCell,ReadonlyMap<number,OrchardCell>>();
  for(const goal of [...desks.map(d=>plans[d].at),scales]){
    // Cold water or a blocked foot may delay work but cannot redefine the
    // previously authored graph or bring newly matching floors into it.
    const path=reversePath(goal,undefined,cold?.originalDry??dry);
    if(!path.has(index(...ORCHARD_NODES.gate)))throw Error('Unreachable original Orchard shift');
    originalPaths.set(goal,path);
  }
  // Most ticks follow the original path. Only a real obstruction on its
  // complete chain pays for a replan, not every resident on every native tick.
  function stillDryAlong(path:ReadonlyMap<number,OrchardCell>,at:OrchardCell,x:number,y:number){
    const goal=index(...at);
    let here=index(x,y);
    for(let left=path.size;left>0;left--){
      const step=path.get(here);
      if(!step||!dry(...step))return false;
      if(here===goal)return true;
      here=index(...step);
    }
    return false;
  }
  const currentPaths=new Map<OrchardCell,Readonly<{frame:number;path:ReadonlyMap<number,OrchardCell>}>>();
  const arrangements=new Map<string,{duty:Desk|'scales';frame:number}>();
  const arrivals=new Map<string,{desk:Desk;frame:number}>();
  const path:ResidentPath={
    next(body){
      arrivals.delete(body.npcId);
      arrangements.delete(body.npcId);
      const duty=assignment(body.npcId);
      if(!sameGround()||!duty||body.stage!=='ADULT'||!Number.isFinite(body.x)||!Number.isFinite(body.y))return null;
      const at=duty==='scales'?scales:plans[duty].at;
      const x=Math.floor(body.x),y=Math.floor(body.y),frame=w.frame;
      const original=originalPaths.get(at);
      if(!Number.isSafeInteger(frame)||frame<0||!fluid.inBounds(x,y)||!original||!original.has(index(x,y)))return null;
      // Only the original PATROL consumes this stationary target. Native
      // rest, hunger, fear and conversation keep their normal decisions.
      const wait={x:body.x,y:body.y};
      if(!dry(x,y)||!dry(...at)||(duty!=='scales'&&!pins[desks.indexOf(duty)]!.every(pin=>pin())))return wait;
      let next=original.get(index(x,y));
      if(!stillDryAlong(original,at,x,y)){
        let livePath=currentPaths.get(at);
        if(!livePath||livePath.frame!==frame){
          // Search all the way to the same goal, or a locally dry step may
          // bounce between two squares without ever reaching the post.
          livePath={frame,path:reversePath(at,(u,v)=>original.has(index(u,v)))};
          currentPaths.set(at,livePath);
        }
        next=livePath.path.get(index(x,y));
      }
      if(!next||!dry(...next)||!dry(x,y)||w.frame!==frame||!sameGround())return wait;
      arrangements.set(body.npcId,{duty,frame});
      return {x:next[0]+.5,y:next[1]+.5};
    },
    arrived(body){
      const desk=assignment(body.npcId),planned=arrangements.get(body.npcId);
      if(!sameGround()||!desk||desk==='scales'||body.stage!=='ADULT'||!planned||planned.duty!==desk||planned.frame!==w.frame)return;
      const [x,y]=plans[desk].at;
      if(dry(x,y)&&pins[desks.indexOf(desk)]!.every(pin=>pin())&&Math.hypot(body.x-x-.5,body.y-y-.5)<=.05)
        arrivals.set(body.npcId,{desk,frame:w.frame});
    },
  };

  function originalColdAppointments(){
    return cold!==undefined&&readOriginalOrchardAppointmentRows(db,scope,w.frame)!==null;
  }
  const committedColdShiftBoot=()=>cold?.boot()===true&&originalColdAppointments()&&cold.boot();

  function mount(store:LivingWorldStore,live:NpcLive,current:()=>boolean,
      visible:(s:S,id:string,x:number,y:number,root?:object)=>boolean,ownsJRoot?: (root:object)=>boolean,
      ownsMillRoot?: (root:object,side:'west'|'east')=>boolean,
      ownsKRoot?: (root:object)=>boolean){
    const scene:R2ResidentScene={...scope,instanceId:installation,regionKey:ORCHARD_CHAPTER};
    const registry=createR2ResidentRoleRegistry(desks.map(d=>({
      roleKey:role(d),roleId:plans[d].id,regionKey:ORCHARD_CHAPTER,mapVersion:ORCHARD_MAP,
      anchorId:d,at:plans[d].at,board:null,
      fixed:[{stepKey:d==='ferry'?'orchard-valley:first-mill-load':'orchard-valley:stage-two-loads',boardGuidance:false}],
    })));
    const observed=cold?.total();
    if(cold&&(typeof observed!=='number'||!Number.isSafeInteger(observed)||observed<0||!committedColdShiftBoot()))
      throw Error('Unknown committed original Orchard appointments');
    let installing=cold===undefined;
    const roles=mountR2ResidentRoles<Desk,never>(db,scene,w,registry,{
      opened:()=>current()?{db,world:w,scene,nowMs:Math.floor(w.frame*1000/TICK_HZ)}:null,
      residentStore:()=>({db,live,store}),
      publishedMapFor:r=>r===ORCHARD_CHAPTER?ORCHARD_MAP:null,
      existingAppointments:()=>[],
      approvedChange:d=>installing?{kind:'appoint',roleKey:role(d),personId:plans[d].person,expectedRevision:0}:null,
      viewer:()=>null,
      ...(!ownsJRoot&&!ownsMillRoot&&!ownsKRoot?{}:{ownsAttendanceRoot:(root:object)=>
        ownsJRoot?.(root)===true||ownsMillRoot?.(root,'west')===true||ownsMillRoot?.(root,'east')===true||
        ownsKRoot?.(root)===true}),
      onDuty(now,key,id){
        const a=arrivals.get(id);
        return sameGround()&&!!a&&role(a.desk)===key&&assignment(id)===a.desk&&now.frame>=a.frame&&
          now.frame-a.frame<TICK_HZ/NPC_LIVE_TICK_HZ&&dry(plans[a.desk].at[0],plans[a.desk].at[1])&&
          pins[desks.indexOf(a.desk)]!.every(pin=>pin());
      },
    },cold===undefined?undefined:committedColdShiftBoot);
    if(cold===undefined){
      // One first-shift authorization, no public appointment command. No
      // partial opening if a single journal row cannot be confirmed.
      db.transaction(()=>{
        for(const d of desks){
          const result=roles.record(d);
          if(result.status!=='role-change-recorded'||result.revision!==1||db.isTransactionActive?.()!==true)
            throw Error('Orchard shift appointment failed');
        }
      });
    }
    installing=false;
    if(db.isTransactionActive?.()!==false||!current()||
        (cold&&(!committedColdShiftBoot()||cold.total()!==observed))){
      if(cold)roles.retireInstance();
      throw Error('Unconfirmed Orchard shifts');
    }
    function inspect(s:S,desk:Desk,root?:object,
        expectedListener?:Readonly<{actorId:string;visit:number}>){
      const permitted=()=>root===undefined?db.isTransactionActive?.()===false:db.isTransactionActive?.()===true&&
        (desk==='farm'?ownsJRoot?.(root)===true:desk==='ferry'?ownsKRoot?.(root)===true:
          (desk==='west'||desk==='east')&&ownsMillRoot?.(root,desk)===true);
      try{
        if(!permitted()||!current())return waiting('unavailable');
        const a=host.current(s),frame=w.frame;
        if(!a||(cold&&a.actorId!==cold.ownerId)||
           (expectedListener&&(a.actorId!==expectedListener.actorId||a.visit!==expectedListener.visit)))
          return waiting('no-current-visit');
        if(cold&&!originalColdAppointments())return waiting('unavailable');
        const person=plans[desk].person,foot=ORCHARD_NODES[desk],p=w.playerPosition(a.actorId);
        const grounded=pinOrchardFoot(w,a.actorId,foot);
        if(!grounded||!p||p.z!==0||Math.floor(p.x)!==foot[0]||Math.floor(p.y)!==foot[1])return waiting('visit-original-desk');
        // Keep the two original feet distinct even if another visitor
        // walks onto the NPC, which lives outside the player body map.
        if(!host.clearFoot(a.actorId,foot)||!host.clearFoot(a.actorId,plans[desk].at))
          return waiting('station-occupied');
        if(assignment(person)!==desk)return waiting(w.isNightNow()?'night':'other-shift');
        const witness=root===undefined?roles.attendingHolder(role(desk),person):
          roles.attendingHolderInOwnedRoot(role(desk),person,root);
        if(!witness||witness.frame!==frame||witness.revision!==1||!visible(s,person,witness.x,witness.y,root))
          return waiting('no-verified-attendance');
        const b=host.current(s);
        if(b?.actorId!==a.actorId||b.visit!==a.visit||!current()||frame!==w.frame||
           !pins[desks.indexOf(desk)]!.every(pin=>pin())||!permitted()||!grounded()||
           (cold&&!originalColdAppointments()))return waiting('station-changed');
        return Object.freeze({status:'on-duty' as const,desk,role:role(desk),visit:a.visit,...witness});
      }catch{return waiting('unavailable');}
    }
    return {retire:roles.retireInstance,
      // Display only, after the real read of the same actual listener's receipt.
      ownedShiftForConversation:(s:S,desk:Desk,actorId:string,visit:number)=>
        inspect(s,desk,undefined,{actorId,visit}),
      farmInOwnedRoot:(s:S,root:object)=>{
      const fact=inspect(s,'farm',root);
      return fact.status==='on-duty'?fact:null;
    },millInOwnedRoot:(s:S,side:'west'|'east',root:object)=>{
      const fact=inspect(s,side,root);
      return fact.status==='on-duty'?fact:null;
    },ferryInOwnedRoot:(s:S,root:object)=>{
      const fact=inspect(s,'ferry',root);
      return fact.status==='on-duty'?fact:null;
    },actions:Object.freeze({
      farm:(s:S)=>inspect(s,'farm'),west:(s:S)=>inspect(s,'west'),
      east:(s:S)=>inspect(s,'east'),ferry:(s:S)=>inspect(s,'ferry'),
    })};
  }
  return {path,mount,committedColdShiftBoot,originalColdAppointments};
}
