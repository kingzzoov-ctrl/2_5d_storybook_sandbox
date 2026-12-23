/** Exact private one-world Salt T3 fault cell + real T4 encounter,
 * never read by a default registry. Preserve the #781 old gauge water. */
import { BaseFluid,Elevation,packTile } from '../../shared/types/tile.ts';
import { SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,
  buildSaltHighBankMaintenanceAuthorScene } from '../../server/src/world/chapters/salt_archive_landing_scene.ts';
import { SALT_STORY_WATER } from '../../server/src/world/chapters/salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_NODES,SALT_TIDE_ROADS,type SaltTideCell } from '../../server/src/world/chapters/salt_tide_strait_scene.ts';
import { buildSaltT3NativeOutletScene,expandSaltT3Path,SALT_T3_NATIVE_MAP,SALT_T3_LAYOUT } from './t3-layout.ts';
import { buildSaltT4SluiceAnnex,SALT_T4_ANNEX_MAP,SALT_T4_WATER } from './layout.ts';

export const SALT_T3_T4_MAP='salt-tide-private-t3-t4-native@1';
export const SALT_T3_T4_MODE='in-process-salt-tide-private-t3-t4-native@1';
export const SALT_T3_T4_SEED=3787;

export function buildSaltT3T4NativeScene(){
  const root=buildSaltHighBankMaintenanceAuthorScene(),a=buildSaltT3NativeOutletScene(),b=buildSaltT4SluiceAnnex(),w=root.engineSize;
  if(root.mapVersion!==SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP||a.mapVersion!==SALT_T3_NATIVE_MAP||
      b.mapVersion!==SALT_T4_ANNEX_MAP||a.underlay!==root.mapVersion||b.underlay!==root.mapVersion||
      [a,b].some(s=>s.width!==root.width||s.height!==root.height||s.engineSize!==w||
        s.cells.length!==root.cells.length||s.initialAmounts.length!==root.initialAmounts.length))
    throw Error('Mismatched actual Salt Tide native underlays');
  const {serviceRetreat}=a,protect3=new Set([...serviceRetreat,...SALT_T3_LAYOUT.housing].map(([x,y])=>y*w+x));
  let delta3=0,delta4=0,wet3=0,wet4=0;
  const amounts=root.initialAmounts.slice(),oldGauge=SALT_STORY_WATER.at[1]*w+SALT_STORY_WATER.at[0];
  const cells=root.cells.map((old,i)=>{
    const af=a.cells[i]!,bf=b.cells[i]!,under=packTile(old),changed3=packTile(af)!==under,changed4=packTile(bf)!==under;
    const water3=a.initialAmounts[i]!==root.initialAmounts[i],water4=b.initialAmounts[i]!==root.initialAmounts[i];
    if((changed3||water3)&&(changed4||water4)||changed4&&protect3.has(i)||
        (i===oldGauge&&(changed3||changed4||water3||water4)))
      throw Error('Salt T3/T4 would share terrain, current water, or a dry service foot');
    if(changed3)delta3++;
    if(changed4)delta4++;
    if(water3){amounts[i]=a.initialAmounts[i]!;wet3++;}
    if(water4){amounts[i]=b.initialAmounts[i]!;wet4++;}
    return changed3?af:changed4?bf:old;
  });
  // 169 original rocks were opened in T4 authoring, but six of those
  // cells were then written back to their original rocks as the rim.
  if(delta3!==7||delta4!==163||wet3!==1||wet4!==1||
      amounts[oldGauge]!==SALT_STORY_WATER.amount||
      amounts[SALT_T4_WATER.source[1]*w+SALT_T4_WATER.source[0]]!==SALT_T4_WATER.charged)
    throw Error('Unexpected combined Salt Tide native sources');
  // Local native movement belongs only to the actual two stations/annex
  // and the original dry returns, including the native T1 refuge route.
  const localDry=(c:typeof cells[number]|undefined)=>c?.elev===Elevation.GROUND&&c.base===BaseFluid.GRASS&&
    c.floor===2&&c.obj===0;
  const walking=new Array<boolean>(cells.length).fill(false);
  const allow=([x,y]:SaltTideCell)=>{
    if(x<0||y<0||x>=root.width||y>=root.height||!localDry(cells[y*w+x]))return;
    walking[y*w+x]=true;
  };
  const paths=[serviceRetreat,expandSaltT3Path(SALT_T3_LAYOUT.westToHigh),expandSaltT3Path(SALT_TIDE_ROADS.gaugeRetreat),
    expandSaltT3Path(SALT_TIDE_ROADS.gauge),expandSaltT3Path(SALT_TIDE_ROADS.highBank),expandSaltT3Path(SALT_TIDE_ROADS.cliffPath)];
  for(const path of paths)for(const [x,y] of path)
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)allow([x+dx,y+dy]);
  for(let i=0;i<cells.length;i++)if(packTile(b.cells[i]!)!==packTile(root.cells[i]!))allow([i%w,Math.floor(i/w)]);
  // The two real, unmodified high-bank contact cells are deliberately not
  // in T4's delta. Admit just these in the native movement mask, not terrain.
  const contacts:readonly SaltTideCell[]=[[49,24],[50,24]];
  for(const [x,y] of contacts){
    const i=y*w+x,underlay=root.cells[i]!;
    if(!localDry(underlay)||packTile(cells[i]!)!==packTile(underlay))throw Error('Actual old T4 contact is not dry');
    allow([x,y]);
  }
  if(![SALT_TIDE_NODES.highBank,SALT_TIDE_NODES.cliffPath,SALT_T3_LAYOUT.stand,SALT_T4_WATER.foot,...contacts].every(
      ([x,y])=>walking[y*w+x]))throw Error('Missing exact Salt Tide native room walking surface');
  return Object.freeze({...b, mapVersion:SALT_T3_T4_MAP, underlay:root.mapVersion,cells:Object.freeze(cells),
    initialAmounts:Object.freeze(amounts), serviceRetreat,walking:Object.freeze(walking),entry:SALT_TIDE_NODES.highBank});
}
