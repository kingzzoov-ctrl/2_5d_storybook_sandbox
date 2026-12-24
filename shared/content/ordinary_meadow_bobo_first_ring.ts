/** Existing wire values for the real native meadow Bobo first wave. No
 * new packet kind, field, public listener, mode or client permission. */
import { TICK_HZ } from '../types/physics.ts';
import { TelegraphShape,type BossState } from '../types/wire.ts';

export const ORDINARY_MEADOW_BOBO_P1=Object.freeze({
  world:'play',boss:'boss_jelly_king',altar:'altar_meadow',item:734,
  x:212,y:312,deckZ:1,rawInner:2.5,rawOuter:3.5,legacyTolerance:.25,windupSec:.8,bossRateHz:8,
} as const);
const rule=ORDINARY_MEADOW_BOBO_P1;
const stride=TICK_HZ/rule.bossRateHz;
export const ORDINARY_MEADOW_BOBO_P1_WINDUP_FRAMES=Math.ceil(rule.windupSec*TICK_HZ/stride)*stride;
export const ORDINARY_MEADOW_BOBO_P1_SHOWN_INNER=rule.rawInner-rule.legacyTolerance;
export const ORDINARY_MEADOW_BOBO_P1_SHOWN_OUTER=rule.rawOuter+rule.legacyTolerance;

/** Read only the actual ordinary, current authority snapshot. A legacy
 * synthetic ring uses 3.5, not the real struck footprint ending at 3.75. */
export function readOrdinaryMeadowBoboP1Ring(
    roomId:string,tick:number,bosses:readonly BossState[]){
  if(roomId!==rule.world||!Number.isSafeInteger(tick)||tick<0)return null;
  const b=bosses.find(row=>row.id==='boss:'+rule.boss&&row.bossId===rule.boss);
  if(!b||b.phase!==0||b.hp<=0||b.telegraphShape!==TelegraphShape.RING||
      b.telegraphX!==rule.x||b.telegraphY!==rule.y||b.telegraphR!==ORDINARY_MEADOW_BOBO_P1_SHOWN_OUTER||
      !Number.isSafeInteger(b.telegraphEndTick)||b.telegraphEndTick>0xffffffff||
      b.telegraphEndTick<=tick||b.telegraphEndTick-tick>ORDINARY_MEADOW_BOBO_P1_WINDUP_FRAMES)return null;
  return {cx:b.telegraphX,cy:b.telegraphY,cz:rule.deckZ,
    radius:b.telegraphR,innerRadius:ORDINARY_MEADOW_BOBO_P1_SHOWN_INNER,
    chargeSec:(b.telegraphEndTick-tick)/TICK_HZ};
}
