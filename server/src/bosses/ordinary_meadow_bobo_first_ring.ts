/** Own one real phase-0 ring on one real original BossState object. Never
 * start a summon, infer a cast from a HUD call or mint a damage receipt. */
import { ORDINARY_MEADOW_BOBO_P1 as rule, ORDINARY_MEADOW_BOBO_P1_WINDUP_FRAMES as windup }
  from '../../../shared/content/ordinary_meadow_bobo_first_ring.ts';
import { TICK_HZ,type DynamicBody } from '../../../shared/types/physics.ts';
import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';
import { MOB_HIT_RADIUS_SLACK } from '../combat/vitals.ts';
import { WarnShape,type WarnGeom } from '../mobs/geometry.ts';
import { phaseIndexFor,skillWarnGeoms,type BossState } from './phases.ts';

type ActualRing=Readonly<{
  serial:number;openedFrame:number;dueFrame:number;geometry:WarnGeom;broken:boolean;
  bodies:ReadonlyMap<string,DynamicBody>;
}>;
type Wave={ring:ActualRing|null};
const bound=(n:number)=>Number.isSafeInteger(n)&&n>=0;

/** This registry is private to the owning WorldSim. The World only enrolls
 * the exact retained original paid meadow #734 spawn, not arbitrary mobs. */
export class OrdinaryMeadowBoboP1Timeline {
  private readonly bound=new WeakMap<BossState,Wave>();
  enrollPaidSpawn(st:BossState):void {
    if(st.bossId===rule.boss&&st.def===BOSS_BY_ID.get(rule.boss)&&st.x===rule.x&&st.y===rule.y&&
        st.phaseIndex===0&&st.casts===0&&!this.bound.has(st))this.bound.set(st,{ring:null});
  }
  selected(st:BossState):boolean {return this.bound.has(st);}
  private stillP1(st:BossState):boolean {
    return st.bossId===rule.boss&&st.def===BOSS_BY_ID.get(rule.boss)&&st.x===rule.x&&st.y===rule.y&&
      st.phaseIndex===0&&st.stunnedSec===0&&Number.isFinite(st.hp)&&st.hp>0&&Number.isFinite(st.maxHp)&&
      st.maxHp>=st.hp&&phaseIndexFor(st.def,st.hp/st.maxHp)===0;
  }
  afterNativeTick(st:BossState,oldSerial:number,frame:number,physicalCourt:boolean,
      bodies:()=>ReadonlyMap<string,DynamicBody>):void {
    const entry=this.bound.get(st);
    if(!entry)return;
    if(!physicalCourt||!this.stillP1(st)){entry.ring=null;return;}
    if(!bound(oldSerial)||!bound(st.casts)||st.casts!==oldSerial+1)return;
    if(!bound(frame)||frame+windup>Number.MAX_SAFE_INTEGER||TICK_HZ!==32||
        MOB_HIT_RADIUS_SLACK!==rule.legacyTolerance||frame%(TICK_HZ/rule.bossRateHz)!==0)return;
    const list=skillWarnGeoms(st,{x:st.x,y:st.y},frame/TICK_HZ),g=list[0];
    // The original hittable volume is unchanged (including its old z window).
    // Its visible ground cross-section is painted at the verified deck height.
    if(list.length!==1||!g||g.kind!==WarnShape.RING||g.cx!==rule.x||g.cy!==rule.y||
        g.radius!==rule.rawOuter||g.innerRadius!==rule.rawInner||g.warnSec!==rule.windupSec||
        !Number.isFinite(g.z)||!Number.isFinite(g.zTolerance)||Math.abs(rule.deckZ-g.z)>g.zTolerance)return;
    const actual=bodies();
    if(actual.size===0)return;
    entry.ring=Object.freeze({serial:st.casts,openedFrame:frame,dueFrame:frame+windup,
      geometry:Object.freeze({...g}),broken:st.breakAchieved,bodies:actual});
  }
  private read(st:BossState,frame:number,physicalCourt:boolean):ActualRing|null {
    const ring=this.bound.get(st)?.ring;
    return ring&&physicalCourt&&this.stillP1(st)&&st.casts===ring.serial&&st.breakAchieved===ring.broken&&
      frame>=ring.openedFrame&&frame<=ring.dueFrame?ring:null;
  }
  warning(st:BossState,frame:number,physicalCourt:boolean):ActualRing|null {
    const ring=this.read(st,frame,physicalCourt);
    return ring&&frame<ring.dueFrame?ring:null;
  }
  consumeDue(st:BossState,frame:number,physicalCourt:boolean):ActualRing|null {
    const entry=this.bound.get(st);
    if(!entry?.ring)return null;
    const ring=this.read(st,frame,physicalCourt);
    if(!ring){entry.ring=null;return null;}
    if(frame!==ring.dueFrame)return null;
    // Disarm before entering the original hit path; never catch up late.
    entry.ring=null;
    return ring;
  }
}
