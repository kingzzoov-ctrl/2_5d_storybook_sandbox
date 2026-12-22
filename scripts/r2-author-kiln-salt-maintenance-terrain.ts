import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import {
  NIGHT_KILN_MAINTENANCE_AUTHOR, NIGHT_KILN_MAINTENANCE_AUTHOR_MAP, buildNightKilnMaintenanceAuthorScene,
} from './r2-author-night-kiln-maintenance-scene.ts';
import {
  SALT_HIGH_BANK_MAINTENANCE_AUTHOR, SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP, buildSaltHighBankMaintenanceAuthorScene,
} from './r2-author-salt-high-bank-maintenance-scene.ts';
import {
  loadR2AuthorNativeGrid, r2AuthorFoot, reverseR2AuthorWalk,
  type R2AuthorCell, type R2AuthorTerrainLayout,
} from './r2-author-terrain-native.ts';

export const KILN_SALT_MAINTENANCE_AUTHOR_MAPS=Object.freeze([
  NIGHT_KILN_MAINTENANCE_AUTHOR_MAP,SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP,
] as const);
type MapVersion=typeof KILN_SALT_MAINTENANCE_AUTHOR_MAPS[number];
export interface R2KilnSaltMaintenanceTerrainOptions {
  readonly mode:'in-process-kiln-salt-maintenance-terrain@1';
  readonly backend:'memory';
  readonly mapVersion:MapVersion;
}
type Walk=readonly R2AuthorCell[];
type NamedWalk=readonly [name:string,anchors:Walk];
type Mark=Readonly<{at:R2AuthorCell;obj:number}>;
type Footprint=Readonly<{key:string;foot:R2AuthorCell;fixtures:readonly Mark[]}>;
type EmptyReservation=Readonly<{key:string;foot:R2AuthorCell;emptyCell:R2AuthorCell;approach:Walk}>;
interface Selection {
  readonly layout:R2AuthorTerrainLayout;
  readonly region:string;readonly underlay:string;readonly biome:string;readonly seed:number;readonly dryBase:BaseFluid;
  readonly hold:R2AuthorCell;readonly closure:readonly R2AuthorCell[];
  readonly original:NamedWalk;readonly bypass:NamedWalk;readonly more:readonly NamedWalk[];
  readonly reservations:readonly EmptyReservation[];readonly stations:readonly Footprint[];
  readonly retainedEmpty:readonly R2AuthorCell[];readonly retainedDryProps:readonly Mark[];
  readonly markerChecks?:Readonly<{clear:R2AuthorCell;blocked:R2AuthorCell}>;
  readonly standingWater?:Readonly<{at:R2AuthorCell;amount:number}>;
}
function authored(mapVersion:MapVersion):Selection {
  switch(mapVersion) {
    case NIGHT_KILN_MAINTENANCE_AUTHOR_MAP: {
      const s=NIGHT_KILN_MAINTENANCE_AUTHOR;
      return {...s,layout:buildNightKilnMaintenanceAuthorScene(),biome:'CAVERN',seed:779,dryBase:BaseFluid.ROCK,
        original:['original-k3-to-k4',s.toSafety],bypass:['east-k3-shoulder',s.toSafetyShoulder],
        more:[['original-k3-via-market',s.toSafetyViaMarket],['original-market-to-fork',s.marketToShallow],
          ['original-protected-east',s.dryShallowToEast],['retreat-to-original-archive',s.retreatToArchive],
          ['original-k9-side',s.originalArchiveSide]],
        stations:s.serviceFixtures,retainedEmpty:[...s.preservedEmptyCratePads,s.preservedEmptySocket],
        retainedDryProps:s.preservedStockProps,markerChecks:s.preservedRehearsalMarkers};
    }
    case SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP: {
      const s=SALT_HIGH_BANK_MAINTENANCE_AUTHOR;
      return {...s,layout:buildSaltHighBankMaintenanceAuthorScene(),biome:'OASIS',seed:786,dryBase:BaseFluid.GRASS,
        original:['original-t3-rise',s.toSafety],bypass:['dry-west-rise',s.toSafetyShoulder],
        more:[['original-t3-via-post',s.toSafetyViaPost],['existing-t0-east-shoulder',s.inheritedT0Shoulder],
          ['high-bank-to-harbor',s.highBankToHarbor],['original-stone-inspection',s.originalHarborToIsland],
          ['original-t10-side',s.originalArchiveShore]],
        stations:s.serviceFixtures,retainedEmpty:[],retainedDryProps:[],standingWater:s.originalStandingWater};
    }
  }
  throw Error('Unknown author maintenance map');
}

/** Only fixed native terrain and empty candidate spaces. No fixture is
 * installed by requesting this view; no actual duty or fault is claimed. */
export function loadR2KilnSaltMaintenanceTerrain(o:R2KilnSaltMaintenanceTerrainOptions) {
  const keys=['mode','backend','mapVersion'] as const;
  if (!o || typeof o!=='object' || Object.keys(o).length!==keys.length || !keys.every(k=>Object.hasOwn(o,k)))
    throw Error('An exact author maintenance version is required');
  const {mode,backend,mapVersion}=o;
  if (mode!=='in-process-kiln-salt-maintenance-terrain@1' || backend!=='memory' ||
      (mapVersion!==NIGHT_KILN_MAINTENANCE_AUTHOR_MAP && mapVersion!==SALT_HIGH_BANK_MAINTENANCE_AUTHOR_MAP))
    throw Error('An exact author maintenance version is required');
  const {layout,region,underlay,biome,seed,dryBase,hold,closure,original,bypass,more,reservations,stations,
    retainedEmpty,retainedDryProps,markerChecks,standingWater}=authored(mapVersion);
  const grid=loadR2AuthorNativeGrid(layout,{mapVersion,region,biome,seed});
  const emptyFoot=(at:R2AuthorCell)=>!!grid.readDryWalk([at],dryBase);
  const fixtureAt=({at:[x,y],obj}:Mark,floor=2)=>{
    const t=grid.cellAt(x,y);
    return t?.elev===Elevation.GROUND && t.base===dryBase && t.floor===floor && t.obj===obj && grid.amountAt(x,y)===0;
  };
  if (!emptyFoot(hold) || !closure.every(grid.closedRockAt) ||
      !retainedEmpty.every(emptyFoot) || !retainedDryProps.every(mark=>fixtureAt(mark)))
    throw Error('Author maintenance space, closure or original props changed');
  if (markerChecks && (!fixtureAt({at:markerChecks.clear,obj:516}) || !fixtureAt({at:markerChecks.blocked,obj:516},0)))
    throw Error('Original isolated kiln marker placement changed');
  if (standingWater) {
    const [x,y]=standingWater.at,t=grid.cellAt(x,y);
    if (t?.elev!==Elevation.DEEP || t.base!==BaseFluid.SHALLOW_WATER || t.floor!==0 || t.obj!==0 ||
        grid.amountAt(x,y)!==standingWater.amount) throw Error('Original static basin geometry or amount changed');
  }
  function requiredWalk([name,anchors]:NamedWalk){
    const cells=grid.readDryWalk(anchors,dryBase);
    if (!cells) throw Error('Unconfirmed maintenance dry walk '+name);
    return Object.freeze({name,cells,reverse:reverseR2AuthorWalk(cells)});
  }
  const primary=requiredWalk(original),secondary=requiredWalk(bypass),other=more.map(requiredWalk);
  const routes=Object.freeze([primary,secondary,...other]);
  const isSame=(a:R2AuthorCell,b:R2AuthorCell)=>a[0]===b[0]&&a[1]===b[1];
  const reserved=Object.freeze(reservations.map(({key,foot,emptyCell,approach})=>{
    const walk=requiredWalk([key,approach]);
    if (!isSame(walk.cells.at(-1)!,foot) || !emptyFoot(emptyCell) ||
        Math.abs(foot[0]-emptyCell[0])+Math.abs(foot[1]-emptyCell[1])!==1 ||
        routes.some(r=>r.cells.some(at=>isSame(at,emptyCell))) ||
        walk.cells.some(at=>isSame(at,emptyCell))) throw Error('Invalid separate empty maintenance cell '+key);
    return Object.freeze({key,foot:r2AuthorFoot(foot),uninstalledCell:emptyCell,walk});
  }));
  const serviceFootprints=Object.freeze(stations.map(({key,foot,fixtures})=>{
    if (!emptyFoot(foot) || !fixtures.every(mark=>fixtureAt(mark)))
      throw Error('Unconfirmed original maintenance fixture '+key);
    return Object.freeze({key,foot:r2AuthorFoot(foot),fixtures:Object.freeze(fixtures.map(({at,obj})=>Object.freeze({at,obj})))});
  }));
  const maintenanceLocal=Object.freeze({
    scope:'local-terrain-and-empty-space-only' as const,holdFoot:r2AuthorFoot(hold),
    routes,reservations:reserved,serviceFootprints,
    standingWater:standingWater?Object.freeze({...standingWater,source:'prefill-only' as const}):null,
  });
  const {width,height,engineSize}=layout;
  return Object.freeze({
    status:'isolated-native-terrain' as const,region,mapVersion,underlay,width,height,engineSize,
    standingFoot:r2AuthorFoot(primary.cells[0]!),toSafety:primary.cells,backToFoot:primary.reverse,
    auxiliaryWalk:secondary.cells,reverseAuxiliaryWalk:secondary.reverse,maintenanceLocal,
    cellAt:grid.cellAt,amountAt:grid.amountAt,closedEdge:true as const,publicEntry:false as const,
  });
}
