/** Formal D2 function fixtures; the frozen hydraulic map and its author preview
 * stay unchanged. These old object IDs are placeholder visuals, not art approval. */
import { FluidField } from '../fluid.ts';
import { BaseFluid,Elevation,type TileFields } from '../../../../shared/types/tile.ts';
import { CREEK_BAY_GRAYBOX,type GrayboxCell } from './creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from './creek_bay_hydraulics.ts';

const at=(x:number,y:number)=>Object.freeze([x,y] as const);
export const CREEK_POST_STATIONS_VERSION='creek-bay-formal-post@1';
export const CREEK_POST_STATIONS=Object.freeze({
  intake:Object.freeze({obj:516,marker:at(36,48),foot:at(37,48),anchor:'post-office'}),
  stamp:Object.freeze({obj:522,marker:at(36,44),foot:at(37,44),anchor:'post-fork'}),
  receive:Object.freeze({obj:516,marker:at(58,23),foot:at(57,21),anchor:'upper-gate'}),
});
export type CreekPostStation=keyof typeof CREEK_POST_STATIONS;
export function formalPostFixtureAt(x:number,y:number):number|null {
  return Object.values(CREEK_POST_STATIONS).find(s=>s.marker[0]===x&&s.marker[1]===y)?.obj??null;
}
export function isCreekPostDryStand(t:Readonly<TileFields>|null|undefined) {
  return !!t&&t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.wire===0;
}
export function planFormalCreekPostStations(map:string,cell:(x:number,y:number)=>Readonly<TileFields>|undefined,
    amount:(x:number,y:number)=>number, installed:boolean) {
  if(map!==CREEK_BAY_HYDRAULIC_MAP_VERSION)return null;
  const roads=[['R04','post-fork','post-office'],['R11','post-fork','upper-gate']];
  if(!roads.every(([id,from,to])=>CREEK_BAY_GRAYBOX.edges.some(e=>e.id===id&&e.kind==='road'&&e.from===from&&e.to===to)))return null;
  const publicNodes=new Map(CREEK_BAY_GRAYBOX.nodes.filter(n=>n.domain==='public').map(n=>[n.id,n.at]));
  const lines=new Set<string>();
  for(const e of CREEK_BAY_GRAYBOX.edges)if(e.kind==='road'){
    const a=publicNodes.get(e.from),z=publicNodes.get(e.to);
    if(!a||!z)return null;
    let [x,y]=a;
    lines.add(x+','+y);
    for(const [u,v] of [...e.via,z]){
      if(x!==u&&y!==v)return null;
      while(x!==u||y!==v){x+=Math.sign(u-x);y+=Math.sign(v-y);lines.add(x+','+y);}
    }
  }
  const valid=(p:GrayboxCell,obj:number)=>{const c=cell(...p);return isCreekPostDryStand(c)&&c?.obj===obj&&amount(...p)===0;};
  for(const s of Object.values(CREEK_POST_STATIONS)){
    const n=CREEK_BAY_GRAYBOX.nodes.find(n=>n.id===s.anchor&&n.domain==='public');
    if(!n||lines.has(s.marker.join(','))||Math.hypot(n.at[0]-s.foot[0],n.at[1]-s.foot[1])>2||
       !valid(s.foot,0)||!valid(s.marker,installed?s.obj:0))return null;
  }
  return CREEK_POST_STATIONS;
}

/** For these exact dry fixtures WorldGrid's hydraulic collision (351–371)
 * stays open even where the room's actor movement treats the object as furniture.
 * Do not use the actor's isSolidObj rule in the public water path. The trial
 * clones the approved field itself; any altered marker elevation or water closes. */
export function formalPostTrialInput(field:FluidField,installed:boolean):FluidField|null {
  if(!installed)return field;
  for(const {marker:[x,y]} of Object.values(CREEK_POST_STATIONS)){
    const i=field.index(x,y);
    if(field.amountAt(x,y)!==0||field.base[i]!==BaseFluid.GRASS||
       field.elev[i]!==Elevation.GROUND||field.solid[i]!==0)return null;
  }
  return field;
}
