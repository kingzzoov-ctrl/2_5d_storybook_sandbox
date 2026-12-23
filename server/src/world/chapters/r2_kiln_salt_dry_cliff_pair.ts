/** Source geometry for one separately selected K8 / T1 dry cliff pair.
 * No existing local workshop, public region registry or transport is installed. */
import { BaseFluid,Elevation,packTile,type TileFields } from '../../../../shared/types/tile.ts';
import { canEnter } from '../../../../shared/world/passable.ts';
import { buildNightKilnScene,KILN_NODES,KILN_ROADS,KILN_SITES,NIGHT_KILN_CHAPTER,NIGHT_KILN_MAP } from './night_kiln_scene.ts';
import { buildSaltTideStraitScene,SALT_TIDE_CHAPTER,SALT_TIDE_MAP,SALT_TIDE_NODES,SALT_TIDE_ROADS,SALT_TIDE_SITES } from './salt_tide_strait_scene.ts';

import { PRIVATE_K8_T1_DRY_PAIR } from '../../db/r2_k8_t1_dry_allocation_scope.ts';
export { PRIVATE_K8_T1_DRY_PAIR };
export const PRIVATE_K8_DRY_LIP_MAP='night-kiln-k8-dry-cliff-native@1';
export const PRIVATE_T1_DRY_REFUGE_MAP='salt-tide-t1-dry-cliff-native@1';
export type K8T1DryCell=readonly[number,number];
type Tile=Readonly<TileFields>;
type Raw=Readonly<{width:number;height:number;engineSize:number;tiles:readonly Tile[]}>;
const c=(x:number,y:number):K8T1DryCell=>Object.freeze([x,y] as const);
const same=(a:K8T1DryCell,b:K8T1DryCell)=>a[0]===b[0]&&a[1]===b[1];
const key=([x,y]:K8T1DryCell)=>x+','+y;
const dist=([x,y]:K8T1DryCell,[a,b]:K8T1DryCell)=>Math.abs(x-a)+Math.abs(y-b);
const west=c(77,41),bend=c(89,41),coast=c(89,43),oldK0NorthWall=c(14,8);
const THROAT=Object.freeze([c(7,21),c(8,21),c(9,21)]);
const expectedContact=Object.freeze([40,41,42].map(y=>key(c(77,y))+'>'+key(c(78,y))));
const inAuthored=(s:Raw,x:number,y:number)=>Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&
  x>=0&&y>=0&&x<s.width&&y<s.height;
const at=(s:Raw,[x,y]:K8T1DryCell)=>s.tiles[y*s.engineSize+x]!;
const wall=(t:Tile|undefined)=>!!t&&t.elev===Elevation.GROUND&&t.base===BaseFluid.ROCK&&
  t.floor===0&&t.obj===351&&t.wire===0&&t.meta===0&&!canEnter(null,t,0);
const dry=(t:Tile|undefined,base:number)=>!!t&&t.elev===Elevation.GROUND&&t.base===base&&
  t.floor===2&&t.obj===0&&t.wire===0&&t.meta===0&&canEnter(null,t,0);
function verifySquare(s:Raw,w:number,h:number){
  if(s.width!==w||s.height!==h||s.engineSize!==w||s.tiles.length!==w*w)
    throw Error('Original regional storage is a square with a separate authored playable height');
  for(let y=h;y<s.engineSize;y++)for(let x=0;x<s.engineSize;x++)
    if(!wall(at(s,c(x,y))))throw Error('An old out-of-region padding cell is no longer sealed');
}
function expand(points:readonly K8T1DryCell[]){
  if(!points.length)throw Error('No original dry retreat');
  let [x,y]=points[0]!;
  const trail:K8T1DryCell[]=[c(x,y)];
  for(const [tx,ty] of points.slice(1)){
    if(x!==tx&&y!==ty)throw Error('A dry retreat needs an explicit cardinal turn');
    while(x!==tx||y!==ty){
      x+=Math.sign(tx-x);y+=Math.sign(ty-y);trail.push(c(x,y));
    }
  }
  if(trail.length!==new Set(trail.map(key)).size)throw Error('Overlapping dry retreat feet');
  return trail;
}
function checkRoad(s:Raw,route:readonly K8T1DryCell[],base:number){
  return route.every((p,i)=>{
    if(!inAuthored(s,...p)||!dry(at(s,p),base))return false;
    if(!i)return true;
    const q=route[i-1]!;
    return dist(p,q)===1&&canEnter(at(s,p),at(s,q),0)&&canEnter(at(s,q),at(s,p),0);
  });
}

export function buildPrivateK8T1DryCliffPair(){
  const originalNight=buildNightKilnScene(),originalSalt=buildSaltTideStraitScene();
  verifySquare(originalNight,96,64);verifySquare(originalSalt,104,72);
  if(!same(KILN_NODES.closedCoast,coast)||!same(KILN_NODES.east,c(75,41))||
      !same(KILN_NODES.market,c(25,28))||!same(SALT_TIDE_NODES.cliffPath,c(8,18))||
      !same(SALT_TIDE_NODES.post,c(25,27))||
      ![KILN_NODES.closedCoast,KILN_NODES.closedForecourt,KILN_NODES.closedDeep,KILN_NODES.closedSweets,
        oldK0NorthWall].every(p=>wall(at(originalNight,p)))||
      ![SALT_TIDE_NODES.cloudClosed,SALT_TIDE_NODES.arenaClosed,SALT_TIDE_NODES.archiveClosed].every(p=>wall(at(originalSalt,p)))||
      at(originalNight,KILN_SITES.eastCheck.at).obj!==516||at(originalSalt,SALT_TIDE_SITES.notice.at).obj!==516)
    throw Error('Original K7, K8 or T1 refuge gates/placards changed');
  const oldNightRetreat=expand([...Array.from(KILN_ROADS.protectedEast).reverse(),
    ...Array.from(KILN_ROADS.fork).reverse().slice(1)]);
  const newShoulder=expand([coast,bend,west,KILN_NODES.east]);
  const nightRetreat=Object.freeze([...newShoulder,...oldNightRetreat.slice(1)]);
  const saltRetreat=Object.freeze(expand(SALT_TIDE_ROADS.cliffPath));
  if(oldNightRetreat.length!==64||newShoulder.length!==17||nightRetreat.length!==80||saltRetreat.length!==27||
      !same(oldNightRetreat[0]!,KILN_NODES.east)||!same(oldNightRetreat.at(-1)!,KILN_NODES.market)||
      !same(saltRetreat[0]!,SALT_TIDE_NODES.cliffPath)||!same(saltRetreat.at(-1)!,SALT_TIDE_NODES.post)||
      !checkRoad(originalNight,oldNightRetreat,BaseFluid.ROCK)||!dry(at(originalNight,west),BaseFluid.ROCK)||
      !checkRoad(originalSalt,saltRetreat,BaseFluid.GRASS)||
      !THROAT.every(p=>dry(at(originalSalt,p),BaseFluid.GRASS))||
      ![c(6,21),c(10,21)].every(p=>wall(at(originalSalt,p))))
    throw Error('Original dry routes or the actual T1 three-foot neck changed');

  const delta:K8T1DryCell[]=[];
  for(let y=40;y<=42;y++)for(let x=78;x<=90;x++)delta.push(c(x,y));
  for(let y=43;y<=44;y++)for(let x=88;x<=90;x++)delta.push(c(x,y));
  const changed=new Set(delta.map(key)),contacts:string[]=[];
  if(delta.length!==45||changed.size!==45||!delta.every(p=>inAuthored(originalNight,...p)&&wall(at(originalNight,p))))
    throw Error('Each of the exact 45 shoulder tiles must still be original sealed rock');
  for(const p of delta)for(const [dx,dy] of [[0,1],[-1,0],[0,-1],[1,0]] as const){
    const q=c(p[0]+dx,p[1]+dy);
    if(changed.has(key(q)))continue;
    if(!inAuthored(originalNight,...q))throw Error('Private shoulder must stay inside the original playable map');
    const link=key(q)+'>'+key(p);
    if(expectedContact.includes(link)){
      if(!dry(at(originalNight,q),BaseFluid.ROCK))throw Error('Original K7 contact is no longer actually dry');
      contacts.push(link);
    }else if(!wall(at(originalNight,q)))throw Error('An unexpected original outside contact is not sealed rock');
  }
  if(contacts.sort().join('|')!==Array.from(expectedContact).sort().join('|'))
    throw Error('Only original manual K7 apron may physically meet the 45-cell shoulder');
  const tiles=originalNight.tiles.slice();
  for(const p of delta){
    const i=p[1]*originalNight.engineSize+p[0];
    tiles[i]=Object.freeze({...tiles[i]!,floor:2,obj:0});
  }
  const night=Object.freeze({...originalNight,tiles:Object.freeze(tiles),region:NIGHT_KILN_CHAPTER,
    originalMap:NIGHT_KILN_MAP,mapVersion:PRIVATE_K8_DRY_LIP_MAP,foot:coast,retreat:nightRetreat,
    changed:Object.freeze(delta)});
  const salt=Object.freeze({...originalSalt,region:SALT_TIDE_CHAPTER,originalMap:SALT_TIDE_MAP,
    mapVersion:PRIVATE_T1_DRY_REFUGE_MAP,foot:SALT_TIDE_NODES.cliffPath,retreat:saltRetreat,neck:THROAT});
  if(!checkRoad(night,nightRetreat,BaseFluid.ROCK)||
      night.tiles.filter((t,i)=>packTile(t)!==packTile(originalNight.tiles[i]!)).length!==45||
      salt.tiles!==originalSalt.tiles)throw Error('A private cliff pair touched the wrong original terrain');
  return Object.freeze({revision:PRIVATE_K8_T1_DRY_PAIR,night,salt});
}

export type PrivateK8T1DryPlan=ReturnType<typeof buildPrivateK8T1DryCliffPair>;
