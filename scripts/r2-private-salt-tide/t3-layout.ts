/** Off-line/private native T3 source. This separate image is not a tide, a
 * ferry, a chapter registration or a replacement of the old T3 basin. */
import { BaseFluid, Elevation, WIRE_BIT, WireColor, packTile, type TileFields } from '../../shared/types/tile.ts';
import { canEnter } from '../../shared/world/passable.ts';
import { SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,
  buildSaltHighBankMaintenanceAuthorScene } from '../../server/src/world/chapters/salt_archive_landing_scene.ts';
import { SALT_STORY_WATER } from '../../server/src/world/chapters/salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_NODES,SALT_TIDE_ROADS,SALT_TIDE_SITES,type SaltTideCell } from '../../server/src/world/chapters/salt_tide_strait_scene.ts';

export const SALT_T3_NATIVE_MAP='salt-tide-t3-private-outlet-workshop@1';
export const SALT_T3_NATIVE_MODE='in-process-salt-t3-outlet-workshop@1';
export const SALT_T3_NATIVE_SEED=3223;
export const SALT_T3_WORK_CHARGE=256; // units of game water in the new capsule only.
const at=(x:number,y:number):SaltTideCell=>Object.freeze([x,y] as const);
const layout=Object.freeze({
  stand:at(39,52), lever:at(40,50), wire:at(40,51), actuator:at(40,52),
  source:at(41,53), outlet:at(42,53), originalSeparation:at(40,46),
  housing:Object.freeze([at(40,53),at(41,52),at(41,54),at(42,52),at(42,54),at(43,53)]),
  dryNew:Object.freeze([at(39,51),at(39,52)]),
  toOldGauge:Object.freeze([at(39,52),at(39,49),at(38,49),at(38,46),SALT_TIDE_NODES.gauge]),
  westToHigh:Object.freeze([SALT_TIDE_NODES.gauge,at(34,46),at(34,22),SALT_TIDE_NODES.highBank]),
});
export const SALT_T3_LAYOUT=layout;
export function expandSaltT3Path(p:readonly SaltTideCell[]){
  const out:SaltTideCell[]=[];
  for(let i=0;i<p.length;i++){
    const q=p[i]!;
    if(i===0){out.push(q);continue;}
    let [x,y]=p[i-1]!;
    if((x!==q[0]&&y!==q[1])||(x===q[0]&&y===q[1]))throw Error('Need exact dry Salt T3 bends');
    while(x!==q[0]||y!==q[1]){
      x+=Math.sign(q[0]-x);y+=Math.sign(q[1]-y);out.push(at(x,y));
    }
  }
  return Object.freeze(out);
}
const wall:Readonly<TileFields>=Object.freeze({elev:Elevation.GROUND,base:BaseFluid.ROCK, floor:0,obj:351,wire:0,meta:0});
const dry:Readonly<TileFields>=Object.freeze({elev:Elevation.GROUND,base:BaseFluid.GRASS,floor:2,obj:0,wire:0,meta:0});
const well:Readonly<TileFields>=Object.freeze({elev:Elevation.DEEP,base:BaseFluid.SHALLOW_WATER,floor:0,obj:0,wire:0,meta:0});
const plug:Readonly<TileFields>=Object.freeze({...well,obj:351});
const blue=WIRE_BIT[WireColor.BLUE];

export function buildSaltT3NativeOutletScene(){
  const old=buildSaltHighBankMaintenanceAuthorScene(),{engineSize,width,height}=old,cells=old.cells.slice();
  const i=([x,y]:SaltTideCell)=>y*engineSize+x, f=(c:SaltTideCell)=>cells[i(c)];
  const is=(c:SaltTideCell,t:Readonly<TileFields>)=>!!f(c)&&packTile(f(c)!)===packTile(t);
  const x=layout, path=expandSaltT3Path(x.toOldGauge), east=expandSaltT3Path(SALT_TIDE_ROADS.gaugeRetreat),
    west=expandSaltT3Path(x.westToHigh);
  if(old.mapVersion!==SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP||width!==104||height!==72||engineSize!==104||
      ![x.originalSeparation,...x.housing,x.source,x.outlet,x.lever,x.wire,x.actuator,...x.dryNew].every(c=>is(c,wall))||
      !is(SALT_STORY_WATER.at,well)||old.initialAmounts[i(SALT_STORY_WATER.at)]!==SALT_STORY_WATER.amount||
      old.initialAmounts.some((n,k)=>k!==i(SALT_STORY_WATER.at)&&n!==0)||
      f(SALT_TIDE_SITES.gauge.at)?.obj!==516||f(SALT_TIDE_SITES.highBank.at)?.obj!==516)
    throw Error('Unexpected original Salt T3 workshop source');
  for(const p of x.dryNew)cells[i(p)]=dry;
  cells[i(x.lever)]=Object.freeze({...dry,obj:403,wire:blue});
  cells[i(x.wire)]=Object.freeze({...dry,wire:blue});
  cells[i(x.actuator)]=Object.freeze({...dry,obj:427,wire:blue});
  cells[i(x.source)]=well;cells[i(x.outlet)]=plug;
  if(path.length!==14||east.length!==41||west.length!==41||
      ![...path,...east,...west].every(c=>is(c,dry)&&canEnter(null,f(c)!,0))||
      canEnter(null,well,0)||!is(x.originalSeparation,wall)||!x.housing.every(c=>is(c,wall)))
    throw Error('Local Salt T3 outlet cannot change a dry retreat or walk across the throat');
  const amounts=old.initialAmounts.slice();
  amounts[i(x.source)]=SALT_T3_WORK_CHARGE;
  return Object.freeze({...old,cells:Object.freeze(cells),initialAmounts:Object.freeze(amounts),
    mapVersion:SALT_T3_NATIVE_MAP,underlay:old.mapVersion,serviceRetreat:path,entry:SALT_TIDE_NODES.gauge});
}
