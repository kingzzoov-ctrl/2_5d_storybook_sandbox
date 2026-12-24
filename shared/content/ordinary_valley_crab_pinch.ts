/** Visual-only companion of the original VALLEY river crab's stock pinch.
 *  No uplink, hit decision, inventory, or persisted state uses this frame. */
export const ORIGINAL_VALLEY_CRAB_PINCH=Object.freeze({
  species:'mob_crab_river',legacyView:'v1-play-valley-crab-rings@1',displayPort:5173,socketPort:8791,nativeRadius:1, nativeLeadSec:.6, endAfterFrames:20,
  wireRadius:1.25, maxRings:24, spectatorRadius:7,
});

export type OriginalValleyCrabRing=Readonly<{
  id:string;cx:number;cy:number;cz:number;radius:number;endTick:number;
}>;
export type OriginalValleyCrabRings=Readonly<{tick:number;rings:readonly OriginalValleyCrabRing[]}>;

const isTick=(x:unknown):x is number=>
  typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=0xffffffff;
const inMap=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<512;

/** Fail only this optional view. An explicit empty array clears the old rings. */
export function readOriginalValleyCrabRings(input:unknown):OriginalValleyCrabRings|null{
  if(!input||typeof input!=='object')return null;
  const {tick,rings}=input as {tick?:unknown;rings?:unknown};
  if(!isTick(tick)||!Array.isArray(rings)||rings.length>ORIGINAL_VALLEY_CRAB_PINCH.maxRings)return null;
  const out:OriginalValleyCrabRing[]=[],seen=new Set<string>();
  for(const raw of rings){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
    const {id,cx,cy,cz,radius,endTick}=raw as Record<string,unknown>;
    if(typeof id!=='string'||!/^mob_crab_river#[1-9][0-9]{0,15}$/.test(id)||seen.has(id)||
      !inMap(cx)||!inMap(cy)||cz!==0||radius!==ORIGINAL_VALLEY_CRAB_PINCH.wireRadius||!isTick(endTick)||
      endTick<=tick||endTick-tick>ORIGINAL_VALLEY_CRAB_PINCH.endAfterFrames)return null;
    seen.add(id);
    out.push(Object.freeze({id,cx,cy,cz,radius,endTick}));
  }
  return Object.freeze({tick,rings:Object.freeze(out)});
}
