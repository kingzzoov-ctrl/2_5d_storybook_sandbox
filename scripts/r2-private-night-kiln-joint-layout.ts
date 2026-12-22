/** Pure composition for the separately approved private Night Kiln host.
 * The two isolated versions and the old sealed layout are never altered. */
import { packTile } from '../shared/types/tile.ts';
import { KILN_ARCHIVE_EXIT,KILN_NATIVE_HEAT_LAYOUT,buildNightKilnMaintenanceAuthorScene,buildNightKilnPrivateHeatScene,expandNativeKilnPoints,
  NIGHT_KILN_MAINTENANCE_AUTHOR_MAP,NIGHT_KILN_PRIVATE_HEAT_MAP } from '../server/src/world/chapters/kiln_archive_case_scene.ts';
import { buildNightKilnWestEncounters,NIGHT_KILN_ENCOUNTER_MAP,NIGHT_KILN_WEST_CAMPS,
  NIGHT_KILN_PRIVATE_JOINT_MAP,NIGHT_KILN_PRIVATE_JOINT_SEED } from './r2-private-night-kiln/encounter-scene.ts';
import { KILN_NODES } from '../server/src/world/chapters/night_kiln_scene.ts';

export { NIGHT_KILN_PRIVATE_JOINT_MAP,NIGHT_KILN_PRIVATE_JOINT_SEED };
export const NIGHT_KILN_PRIVATE_JOINT_MODE='in-process-night-kiln-joint-workshop@1';
export const NIGHT_KILN_PRIVATE_JOINT_ENTRY=KILN_NODES.market;

export function buildNightKilnPrivateJointScene(){
  const base=buildNightKilnMaintenanceAuthorScene(),heat=buildNightKilnPrivateHeatScene(),west=buildNightKilnWestEncounters();
  if(base.mapVersion!==NIGHT_KILN_MAINTENANCE_AUTHOR_MAP||heat.mapVersion!==NIGHT_KILN_PRIVATE_HEAT_MAP||
      west.mapVersion!==NIGHT_KILN_ENCOUNTER_MAP||heat.underlay!==base.mapVersion||west.underlay!==base.mapVersion||
      [heat,west].some(x=>x.width!==base.width||x.height!==base.height||x.engineSize!==base.engineSize||
        x.cells.length!==base.cells.length)||heat.initialAmounts.length!==base.cells.length)
    throw Error('Night Kiln joint geometry lacks the two exact original overlays');
  const k=KILN_NATIVE_HEAT_LAYOUT,n=base.engineSize;
  const index=([x,y]:readonly [number,number])=>y*n+x;
  const protectedIndexes=new Set([k.heater,k.heatFoot,k.piston,k.lever,k.ventFoot,k.molten,k.contact,...k.housing].map(index));
  const protectedWalks=new Set([KILN_NODES.fork,KILN_NODES.retreat,KILN_NODES.market,KILN_NODES.closedDeep,
    KILN_NODES.closedCoast,KILN_NODES.closedSweets,KILN_NODES.closedForecourt,KILN_ARCHIVE_EXIT.at,
    ...expandNativeKilnPoints(k.heatRetreat),...expandNativeKilnPoints(k.ventRetreat)].map(index));
  let h=0,w=0;
  const cells=base.cells.map((b,i)=>{
    const hv=heat.cells[i]!,wv=west.cells[i]!;
    const heatHere=packTile(hv)!==packTile(b),westHere=packTile(wv)!==packTile(b);
    if((westHere&&(heatHere||protectedIndexes.has(i)||protectedWalks.has(i)))||
        (heatHere&&protectedWalks.has(i))||(heat.initialAmounts[i]!>0&&!heatHere))
      throw Error('Night Kiln annex overlapped actual furnace, sealed slag housing or original dry return');
    if(heatHere)h++;
    if(westHere)w++;
    return heatHere?hv:westHere?wv:b;
  });
  if(h!==5||w!==228)throw Error('Unexpected exact joint changes');
  return Object.freeze({...base,cells:Object.freeze(cells),initialAmounts:heat.initialAmounts,entry:NIGHT_KILN_PRIVATE_JOINT_ENTRY,
    mapVersion:NIGHT_KILN_PRIVATE_JOINT_MAP,underlay:base.mapVersion,camps:NIGHT_KILN_WEST_CAMPS});
}
