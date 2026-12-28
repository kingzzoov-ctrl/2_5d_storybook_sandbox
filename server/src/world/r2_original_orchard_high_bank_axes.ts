/** Read-only geography of the *already constructed* original Orchard
 * first-mill World. No second World, generic terrain stamp, crossing, move
 * or evidence that the owner has travelled the authored high-bank axes. */
import { WorldSim } from '../sim/world_sim.ts';
import { BaseFluid,Elevation,packTile,unpackTile } from '../../../shared/types/tile.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { buildOrchardMillRaces,ORCHARD_ROADS,ORCHARD_SITES,type OrchardCell } from './chapters/orchard_valley_scene.ts';

const ROOM=/^r2:orchard:[A-Za-z0-9._-]{1,88}$/;
const equal=(a:ArrayLike<number>,b:ArrayLike<number>)=>{
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
};
const frozenCell=(x:number,y:number):OrchardCell=>Object.freeze([x,y] as const);
function axis(road:readonly OrchardCell[],edges:number):readonly OrchardCell[]|null{
  let [x,y]=road[0];const result=[frozenCell(x,y)];
  for(const [xx,yy] of road.slice(1)){
    if((x===xx&&y===yy)||(x!==xx&&y!==yy))return null;
    while(x!==xx||y!==yy){
      x+=Math.sign(xx-x);y+=Math.sign(yy-y);result.push(frozenCell(x,y));
      if(result.length>edges+1)return null;
    }
  }
  return result.length===edges+1?Object.freeze(result):null;
}
const outbound=axis(ORCHARD_ROADS.highOutbound,36),homeward=axis(ORCHARD_ROADS.highReturn,48);
// Those same original station routes already exist in the selected map and
// its captured native pages. They are references, never additional passage.
const westMill=axis(ORCHARD_ROADS.west,8),eastMill=axis(ORCHARD_ROADS.east,12),
  wetLookout=axis(ORCHARD_ROADS.dryLookout,12);
const wet=Object.freeze(Array.from({length:27},(_,i)=>frozenCell(22+i%9,17+Math.floor(i/9))));
export type OriginalOrchardNativePage=Readonly<{cx:number;cy:number;version:number;tiles:readonly number[];
  roofs:readonly number[];amounts:readonly number[];fluidBases:readonly number[];fluidElevations:readonly number[];
  fluidSolids:readonly number[]}>;
/** Internal native observation. The caller must independently prove its
 * actual #845 allocation, current owner, visit, member and settled body. */
export function captureOriginalOrchardHighBankAxes(world:WorldSim){
  try{
    if(!(world instanceof WorldSim)||!ROOM.test(world.roomId)||world.sizeCells!==48||world.worldSeed!==743||
      !world.terrainCollision||world.grid.chunks.size!==9||!outbound||!homeward)return null;
    const source=buildOrchardMillRaces(),grid=world.grid,field=world.fluid,physics=world.physics,frame=world.frame;
    if(source.width!==48||source.height!==30||source.engineSize!==48||
      field.width!==48||field.height!==48||field.amount.length!==2304||field.base.length!==2304||
      field.elev.length!==2304||field.solid.length!==2304)return null;
    const {amount,base,elev,solid}=field;
    const chunks=Array.from({length:9},(_,i)=>grid.getChunk(i%3,Math.floor(i/3)));
    const pages:OriginalOrchardNativePage[]=[];
    for(let k=0;k<chunks.length;k++){
      const cx=k%3,cy=Math.floor(k/3),c=chunks[k];
      if(!c||c.cx!==cx||c.cy!==cy||c.cells.length!==256||c.roofs.length!==256||
        !Number.isSafeInteger(c.version)||c.version<0||c.version>0xffffffff)return null;
      const amounts:number[]=[],fluidBases:number[]=[],fluidElevations:number[]=[],fluidSolids:number[]=[];
      for(let i=0;i<256;i++){
        const j=(cy*16+Math.floor(i/16))*48+cx*16+i%16,a=amount[j],b=base[j],e=elev[j],s=solid[j];
        if(!Number.isInteger(a)||a<0||a>1000||!Number.isInteger(b)||b<0||b>9||
          !Number.isInteger(e)||e<0||e>3||(s!==0&&s!==1))return null;
        amounts.push(a);fluidBases.push(b);fluidElevations.push(e);fluidSolids.push(s);
      }
      pages.push(Object.freeze({cx,cy,version:c.version,tiles:Object.freeze(Array.from(c.cells)),roofs:Object.freeze(Array.from(c.roofs)),
        amounts:Object.freeze(amounts),fluidBases:Object.freeze(fluidBases),fluidElevations:Object.freeze(fluidElevations),
        fluidSolids:Object.freeze(fluidSolids)}));
    }
    const sample=([x,y]:OrchardCell)=>{
      const p=grid.cellAt(x,y),f=unpackTile(p),original=source.tiles[y*48+x],j=field.index(x,y);
      const nativeDry=!!original&&p===packTile(original)&&original.elev===Elevation.GROUND&&
        original.base===BaseFluid.GRASS&&original.floor===2&&original.obj===0&&
        base[j]===f.base&&elev[j]===f.elev&&solid[j]===0&&amount[j]===0&&
        world.biomeOfCell(x,y)==='VALLEY'&&canEnter(null,f,0)&&!grid.isSolidAt(x,y)&&
        physics.groundZAt(x+.5,y+.5)===0&&!physics.isBlockedAt(x+.5,y+.5,RADIUS_PLAYER);
      return Object.freeze({x,y,packed:p,amount:amount[j],base:base[j],elev:elev[j],solid:solid[j],originalDry:nativeDry});
    };
    function describe(cells:readonly OrchardCell[],edges:number){
      const samples=Object.freeze(cells.map(sample));
      return Object.freeze({edges,centers:samples,geometry:samples.every(p=>p.originalDry)?
        'observed-original-dry-centerline' as const:'reference-changed-or-unconfirmed' as const});
    }
    const snapshot=()=>Object.freeze({
      outward:describe(outbound!,36),homeward:describe(homeward!,48),
      workBranches:Object.freeze({
        westMill:westMill===null?null:describe(westMill,8),
        eastMill:eastMill===null?null:describe(eastMill,12),
        wetLookout:wetLookout===null?null:describe(wetLookout,12),
      }),
      markers:Object.freeze(Object.values(ORCHARD_SITES).map(site=>{
        const [x,y]=site.at,p=grid.cellAt(x,y),original=source.tiles[y*48+x],j=field.index(x,y);
        return Object.freeze({x,y,object:site.obj,present:!!original&&p===packTile(original)&&
          unpackTile(p).obj===site.obj&&amount[j]===0&&elev[j]===original.elev&&base[j]===original.base&&solid[j]===Number(grid.isSolidAt(x,y))});
      })),
      closedTerrace:Object.freeze(wet.map(([x,y])=>{
        const p=grid.cellAt(x,y),f=unpackTile(p),original=source.tiles[y*48+x],j=field.index(x,y);
        return Object.freeze({x,y,packed:p,amount:amount[j],originalClosedWet:!!original&&
          p===packTile(original)&&f.elev===Elevation.DEEP&&f.base===BaseFluid.SHALLOW_WATER&&
          base[j]===f.base&&elev[j]===f.elev&&solid[j]===Number(grid.isSolidAt(x,y))&&amount[j]>0});
      })),
      geometryOnly:true as const,ownTraversalProved:false as const,navigationGranted:false as const,
    });
    const reading=snapshot(),sameReading=JSON.stringify(reading);
    const current=()=>{
      try{
        if(world.frame!==frame||world.grid!==grid||world.fluid!==field||world.physics!==physics||
          !world.terrainCollision||grid.chunks.size!==9||field.amount!==amount||
          field.base!==base||field.elev!==elev||field.solid!==solid)return false;
        for(let k=0;k<pages.length;k++){
          const p=pages[k],c=grid.getChunk(p.cx,p.cy);
          if(!c||c!==chunks[k]||c.version!==p.version||!equal(c.cells,p.tiles)||!equal(c.roofs,p.roofs))return false;
          for(let i=0;i<256;i++){
            const j=(p.cy*16+Math.floor(i/16))*48+p.cx*16+i%16;
            if(amount[j]!==p.amounts[i]||base[j]!==p.fluidBases[i]||elev[j]!==p.fluidElevations[i]||solid[j]!==p.fluidSolids[i])return false;
          }
        }
        return JSON.stringify(snapshot())===sameReading;
      }catch{return false;}
    };
    return current()?Object.freeze({frame,width:48 as const,height:30 as const,side:48 as const,
      pages:Object.freeze(pages),reading,current}):null;
  }catch{return null;}
}
