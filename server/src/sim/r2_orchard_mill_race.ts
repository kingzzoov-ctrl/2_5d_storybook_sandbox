/** One manual lift and gravitational return. Only the live solver can turn
 * a wheel. A previous stroke cannot supply shaft work. */
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { TICK_HZ } from '../../../shared/types/physics.ts';
import { CHUNK_W } from '../world/chunk.ts';
import { CAP } from '../world/fluid.ts';
import { MILL_RACES, type OrchardCell } from '../world/chapters/orchard_valley_scene.ts';
import type { WorldSim } from './world_sim.ts';
import { bindOrchardLoadedShaft, type OrchardShaftAuthority, type OrchardShaftColdOperation } from './r2_orchard_loaded_shaft.ts';

export type OrchardWheel = keyof typeof MILL_RACES;

/** Test brake in milligrid-head units per ratchet tooth. A diagnostic
 * stroke dissipates its entire input here. No energy bank for later use. */
export function brakeLoad(side: OrchardWheel) {
  return side === 'west' ? 50 : 100;
}

export function mountOrchardRaces(w: WorldSim, hold: (value: boolean) => void, loadedAuthority?:OrchardShaftAuthority) {
  const { grid, fluid } = w;
  // Keep the real fluid budget per world frame, but do not let repeated
  // attempts at one wheel borrow the other wheel's entire cooldown.
  let advanced = -1;
  const nextFrame = { west: 0, east: 0 };
  let failed = false;
  const cold=loadedAuthority?.privateCold;
  let coldReady=cold?.mode!=='reopen';

  function pin([x, y]: OrchardCell, obj: number) {
    const cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W);
    const chunk = grid.getChunk(cx, cy);
    if (!chunk) throw Error('Missing mill chunk');
    const original = chunk.watchObject(x % CHUNK_W, y % CHUNK_W, obj);
    return () => chunk === grid.getChunk(cx, cy) && original();
  }

  function surface([x, y]: OrchardCell, elev: number, base: number, amount: number, obj = 0) {
    const tile = grid.fieldsAt(x, y), i = fluid.index(x, y);
    return tile.elev === elev && tile.obj === obj && tile.base === base &&
      grid.floorIdAt(x, y) === (base === BaseFluid.GRASS ? 302 : 0) &&
      fluid.elev[i] === elev && fluid.base[i] === base && fluid.amount[i] === amount &&
      fluid.solid[i] === (obj === 351 ? 1 : 0);
  }

  function station(side: OrchardWheel) {
    const { head, pool, mill, scale, foot } = MILL_RACES[side];
    const m = pin(mill, 509), s = pin(scale, 516);
    const [x, y] = head;
    const walls: OrchardCell[] = [[x - 1, y], [x + 1, y], [x, y - 1]];
    return () => !failed && w.grid === grid && w.fluid === fluid && m() && s() &&
      surface(mill, Elevation.GROUND, BaseFluid.GRASS, 0, 509) &&
      surface(scale, Elevation.GROUND, BaseFluid.GRASS, 0, 516) &&
      surface(foot, Elevation.GROUND, BaseFluid.GRASS, 0) &&
      walls.every(c => surface(c, Elevation.GROUND, BaseFluid.ROCK, 0, 351)) &&
      surface(head, Elevation.GROUND, BaseFluid.SHALLOW_WATER, 0) &&
      surface(pool, Elevation.DEEP, BaseFluid.SHALLOW_WATER, CAP) &&
      fluid.kindAt(...pool) === 'WATER' && fluid.kindAt(...head) === 'WATER';
  }

  const original = { west: station('west'), east: station('east') };
  if (!original.west() || !original.east()) throw Error('Invalid Orchard mill installation');

  function stroke(side: OrchardWheel) {
    if (!coldReady || w.frame <= advanced || w.frame < nextFrame[side] || !original[side]()) return null;
    advanced = w.frame;
    nextFrame[side] = advanced + TICK_HZ;
    const { head, pool } = MILL_RACES[side];
    // Stop writes before the first real mutation. An unverified restore
    // leaves both the installation and this mount held, including on throw.
    hold(true);
    failed = true;
    const flow = fluid.stepClosedLift(...head, Math.floor(fluid.amountAt(...pool) / 2));
    failed = false;
    if (advanced !== w.frame || !original[side]()) {
      failed = true;
      throw Error('Orchard race changed');
    }
    hold(false);
    if (!flow) return null;
    const drop = grid.elevAt(...head) - grid.elevAt(...pool);
    return Object.freeze({ flow, drop, frame: w.frame });
  }
  const current=(side:OrchardWheel)=>original[side]();
  if(loadedAuthority===undefined){
    const brakeOnly:Readonly<{original:typeof current;stroke:typeof stroke;loaded?:never}>=
      Object.freeze({original:current,stroke});
    return brakeOnly;
  }
  // Both paths share this exact world's solver, wet restore and frame budget.
  const loaded=bindOrchardLoadedShaft(loadedAuthority,{current,frame:()=>w.frame,pulse:stroke});
  /** The loaded writer owns the exact sealed cut. Retain the old shared
   * per-frame budget and each side's actual cooldown, never spend new water. */
  const shaftCold=loaded.privateCold;
  const safe=(v:unknown,from=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=from;
  function originalBudget(root:object,operation:OrchardShaftColdOperation,at:unknown,left:unknown,right:unknown){
    const frame=w.frame,paid=cold?.paid(root,operation);
    if(!paid||!safe(frame)||frame>Number.MAX_SAFE_INTEGER-TICK_HZ||!safe(at,-1)||!safe(left)||!safe(right)||
       at>frame||left>frame+TICK_HZ||right>frame+TICK_HZ||!current('west')||!current('east')||loaded.blocked())return null;
    if(at===-1?(left!==0||right!==0||paid.length!==0):
        (Math.max(left,right)!==at+TICK_HZ||left===right||
         (left!==0&&left<TICK_HZ)||(right!==0&&right<TICK_HZ)))return null;
    if(paid.some(r=>r.frame>at||r.frame+TICK_HZ>(r.side==='west'?left:right)))return null;
    return {frame,at,left,right,same:()=>w.frame===frame&&current('west')&&current('east')&&
      !loaded.blocked()&&cold?.paid(root,operation)===paid};
  }
  const privateCold=shaftCold===undefined||cold===undefined?undefined:Object.freeze({
    captureInOwnerRoot(root:object){
      try{
        const budget=coldReady?originalBudget(root,'capture',advanced,nextFrame.west,nextFrame.east):null;
        const shaft=budget&&shaftCold.captureInOwnerRoot(root);
        return budget&&shaft&&budget.same()&&advanced===budget.at&&nextFrame.west===budget.left&&nextFrame.east===budget.right?
          JSON.stringify(['orchard-mill-race-cut@1',budget.frame,budget.at,budget.left,budget.right,shaft]):null;
      }catch{return null;}
    },
    resumeInOwnerRoot(root:object,image:unknown){
      try{
        if(coldReady||advanced!==-1||nextFrame.west!==0||nextFrame.east!==0||
           typeof image!=='string'||image.length>524288)return false;
        const raw:unknown=JSON.parse(image);
        if(!Array.isArray(raw)||raw.length!==6||raw[0]!=='orchard-mill-race-cut@1'||
           raw[1]!==w.frame||typeof raw[5]!=='string'||JSON.stringify(raw)!==image)return false;
        const budget=originalBudget(root,'resume',raw[2],raw[3],raw[4]);
        if(!budget||!budget.same()||!shaftCold.resumeInOwnerRoot(root,raw[5])||!budget.same())return false;
        advanced=budget.at;nextFrame.west=budget.left;nextFrame.east=budget.right;
        coldReady=true;
        return true;
      }catch{return false;}
    },
  });
  const product=privateCold===undefined?loaded:Object.freeze({...loaded,privateCold});
  return Object.freeze({original:current,stroke:(side:OrchardWheel)=>loaded.blocked()?null:stroke(side),loaded:product});
}
