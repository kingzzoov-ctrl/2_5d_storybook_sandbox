import { withR2AuthorCoastPaving } from './r2_local_dry_retreat.ts';
import { BaseFluid, Elevation, WireColor, WIRE_BIT, type TileFields } from '../../../../shared/types/tile.ts';
import { ARCHIVE_NODES, ARCHIVE_SITES, buildClockworkArchiveScene, type ArchiveCell } from './clockwork_archive_scene.ts';
import { KILN_NODES, type KilnCell } from './night_kiln_scene.ts';
import { buildNightKilnShiftStoryScene } from './night_kiln_shift_story_scene.ts';

export const KILN_ARCHIVE_K9_MAP = 'night-kiln-k9-walking-study@1';
export const KILN_ARCHIVE_FOYER_MAP = 'clockwork-archive-case-opening@1';
export const ARCHIVE_FIRST_CASE = 'clockwork-archive:open-a-case';
const cell = (x: number, y: number): KilnCell => Object.freeze([x, y]);
const site = (anchor: KilnCell, at: KilnCell, obj: number) => Object.freeze({ anchor, at, obj });
export const KILN_ARCHIVE_WALK = Object.freeze([
  KILN_NODES.archive, cell(75, 23), cell(81, 23), cell(81, 19), KILN_NODES.closedForecourt,
]);
export const KILN_ARCHIVE_EXIT = site(KILN_NODES.closedForecourt, cell(85, 18), 516);
export const CASE_SITES = Object.freeze({
  petition: site(ARCHIVE_NODES.foyer, cell(17, 19), 516),
  roster: site(ARCHIVE_NODES.roster, cell(23, 13), 516),
  returns: site(ARCHIVE_NODES.relief, cell(23, 27), 516),
});
export type ArchiveLead = 'roster' | 'returns';

export const CASE_NOTICE = Object.freeze({
  title: '钟只记得今天',
  signedBy: '档案席·公示页',
  line: '墙上四地的牌都盖成清晨。哪怕你没带证词，也可以开一份调查，沿原货道返回。',
});
// Two different originals kept by Clockwork workplaces. Neither is a copy of
// the Night Kiln manual or of Salt Tide's beacon log, or proof a service works now.
export const CASE_ORIGINALS = Object.freeze({
  roster: Object.freeze({
    source: 'old-roster-office/dispatch-stamping-book@1', label: '北阅览台·出班盖印原簿',
    excerpt: '井口、陆岬、甜炉、石桥四列，原各留一空格等回铃。最后一页四格皆被填作「清晨」。',
    next: '到夜窑问：确认上一班有人返回以后，才交班的空格是谁划掉的？',
  }),
  returns: Object.freeze({
    source: 'relief-post/rejected-reply-slip@1', label: '南歇脚台·退信簿原条',
    excerpt: '回信落到柜里，收件时格却被合上；退件理由写着「不在同一个清晨」。',
    next: '到潮盐海隘找独立的出信和收信记录，分清没发信，还是发了却不让回。',
  }),
} satisfies Readonly<Record<ArchiveLead, Readonly<{source: string; label: string; excerpt: string; next: string}>>>);

const kilnFloor: Readonly<TileFields> = Object.freeze({
  elev: Elevation.GROUND, base: BaseFluid.ROCK, floor: 2, obj: 0, wire: 0, meta: 0,
});

export function buildKilnArchiveWalkScene() {
  const old = buildNightKilnShiftStoryScene(), tiles = old.tiles.slice();
  const k = (x: number, y: number) => y * old.engineSize + x;
  const [ex, ey] = KILN_ARCHIVE_EXIT.anchor;
  if (tiles[k(ex, ey)]?.obj !== 351) throw new Error('Night Kiln K9 was not a closed exit');
  const center = new Set<number>();
  function paint(x: number, y: number) {
    center.add(k(x, y));
    for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) {
      if (xx < 74 || xx > 87 || yy < 18 || yy > 24) throw new Error('K9 walk exceeds authored apron');
      const i = k(xx, yy), f = tiles[i];
      if (f?.obj === 351 && f.floor === 0 && f.base === BaseFluid.ROCK) tiles[i] = kilnFloor;
      else if (!f || f.obj !== 0 || f.floor !== 2 || f.base !== BaseFluid.ROCK) {
        throw new Error('K9 walk would displace a Night Kiln work fixture');
      }
    }
  }
  // Segment K6→(75,23) uses the existing Night Kiln east-return floor verbatim.
  let [x, y] = KILN_ARCHIVE_WALK[1]!;
  paint(x, y);
  for (const [tx, ty] of KILN_ARCHIVE_WALK.slice(2)) {
    if (x !== tx && y !== ty) throw new Error('K9 walk requires explicit bends');
    while (x !== tx || y !== ty) {
      x += Math.sign(tx - x); y += Math.sign(ty - y); paint(x, y);
    }
  }
  const i = k(...KILN_ARCHIVE_EXIT.at);
  if (tiles[i] !== kilnFloor || center.has(i)) throw new Error('Missing posted exit alcove');
  tiles[i] = Object.freeze({ ...kilnFloor, obj: KILN_ARCHIVE_EXIT.obj });
  return Object.freeze({ ...old, mapVersion: KILN_ARCHIVE_K9_MAP, tiles: Object.freeze(tiles) });
}

export function buildArchiveOpeningScene() {
  const old = buildClockworkArchiveScene(), tiles = old.tiles.slice();
  for (const { at: [x, y], obj } of Object.values(CASE_SITES)) {
    const i = y * old.engineSize + x, f = tiles[i];
    if (f?.elev !== Elevation.GROUND || f.base !== BaseFluid.GRASS || f.floor !== 2 || f.obj !== 0)
      throw new Error('Missing dry case alcove, cannot place original');
    tiles[i] = Object.freeze({ ...f, obj });
  }
  if (tiles[ARCHIVE_NODES.closedDial[1] * old.engineSize + ARCHIVE_NODES.closedDial[0]]?.obj !== 351)
    throw new Error('First case cannot open the Clockwork dial');
  return Object.freeze({ ...old, mapVersion: KILN_ARCHIVE_FOYER_MAP, tiles: Object.freeze(tiles) });
}

export const NIGHT_KILN_MAINTENANCE_AUTHOR_MAP='night-kiln-maintenance-dry-shoulder-study@1';
/** Spare floor for future work, not an installation. Keep the old empty
 * socket/lever and its planned checkout meanings; no crate or actuator is
 * placed on the new reserved candidate cells. */
export function buildNightKilnMaintenanceAuthorScene() {
  const base=buildKilnArchiveWalkScene();
  if (base.width!==96 || base.height!==64 || base.engineSize!==96 || base.mapVersion!==KILN_ARCHIVE_K9_MAP)
    throw Error('Unexpected Night Kiln maintenance underlay');
  const cells=withR2AuthorCoastPaving(base,[
    [45,23,47,29], [44,23,44,25], // east local bypass, 24
    [48,26,49,28], [41,10,43,11], // K3/K4 side shelves, 12
    [78,38,79,39],                // K7 dry waiting extension, 4
  ],BaseFluid.ROCK,40);
  return Object.freeze({
    width:base.width,height:base.height,engineSize:base.engineSize,cells,entry:base.entry,
    mapVersion:NIGHT_KILN_MAINTENANCE_AUTHOR_MAP,underlay:KILN_ARCHIVE_K9_MAP,
  });
}

export const NIGHT_KILN_PRIVATE_HEAT_MAP='night-kiln-private-k3-k4-workshop-native@1';
/** Game units for a finite private charge. No ordinary recipe or chapter. */
export const KILN_NATIVE_HOT_CHARGE=640;
export const KILN_NATIVE_HEAT_LAYOUT=Object.freeze({
  heater:cell(48,27), heatFoot:cell(49,27),
  piston:cell(42,11), lever:cell(43,11), ventFoot:cell(42,10),
  molten:cell(51,27), contact:cell(51,28),
  housing:Object.freeze([cell(50,27),cell(52,27),cell(51,26),cell(50,28),cell(52,28),cell(51,29)]),
  heatRetreat:Object.freeze([cell(49,27),cell(49,28),cell(46,28),cell(46,29),cell(42,29),KILN_NODES.fork,
    cell(32,31),cell(32,28),KILN_NODES.market]),
  ventRetreat:Object.freeze([cell(42,10),cell(41,10),cell(41,13),KILN_NODES.retreat,cell(25,13),KILN_NODES.market]),
  // Private below-floor air-work. Its XY may coincide with walk cells in a
  // newer overlay, but it does not lay floor or open an original rock edge.
  belowFloor:Object.freeze([cell(50,28),cell(50,12),cell(43,12),cell(43,11)]),
});

export function expandNativeKilnPoints(points:readonly KilnCell[]){
  const out:KilnCell[]=[];
  for(let i=0;i<points.length;i++){
    const finish=points[i]!;
    if(i===0){out.push(finish);continue;}
    let [x,y]=points[i-1]!;
    if((x!==finish[0]&&y!==finish[1])||(x===finish[0]&&y===finish[1]))
      throw Error('Native kiln path needs distinct straight edges');
    while(x!==finish[0]||y!==finish[1]){
      x+=Math.sign(finish[0]-x);y+=Math.sign(finish[1]-y);out.push(cell(x,y));
    }
  }
  return Object.freeze(out);
}

/** Exact new source image; old K9, old #403 line-of-sight rehearsal, and
 * the approved empty-foot/geography versions keep their original bytes. */
export function buildNightKilnPrivateHeatScene(){
  const base=buildNightKilnMaintenanceAuthorScene(), k=KILN_NATIVE_HEAT_LAYOUT;
  const cells=base.cells.slice(), index=([x,y]:KilnCell)=>y*base.engineSize+x;
  const foot=(p:KilnCell)=>{
    const t=cells[index(p)];
    return t?.elev===Elevation.GROUND&&t.base===BaseFluid.ROCK&&t.floor===2&&t.obj===0&&t.wire===0&&t.meta===0;
  };
  const wall=(p:KilnCell)=>{
    const t=cells[index(p)];
    return t?.elev===Elevation.GROUND&&t.base===BaseFluid.ROCK&&t.floor===0&&t.obj===351&&t.wire===0&&t.meta===0;
  };
  if(base.mapVersion!==NIGHT_KILN_MAINTENANCE_AUTHOR_MAP||base.engineSize!==96||base.height!==64||
      ![k.heater,k.piston,k.lever,k.heatFoot,k.ventFoot].every(foot)||
      ![k.molten,k.contact,...k.housing].every(wall))throw Error('Changed exact private kiln equipment preimage');
  const red=WIRE_BIT[WireColor.RED];
  for(const [p,obj,wire] of [[k.heater,503,0],[k.piston,424,red],[k.lever,403,red]] as const){
    const i=index(p);
    cells[i]=Object.freeze({...cells[i]!,obj,wire});
  }
  for(const p of [k.molten,k.contact]){
    cells[index(p)]=Object.freeze({elev:Elevation.DEEP,base:BaseFluid.LAVA,floor:0,obj:0,wire:0,meta:0});
  }
  if(![...expandNativeKilnPoints(k.heatRetreat),...expandNativeKilnPoints(k.ventRetreat)].every(foot)||
      ![...k.housing,KILN_NODES.closedDeep,KILN_NODES.closedCoast,KILN_NODES.closedSweets].every(wall))
    throw Error('Private kiln changes an old retreat or closed region edge');
  const initialAmounts=new Array<number>(cells.length).fill(0);
  initialAmounts[index(k.molten)]=KILN_NATIVE_HOT_CHARGE;
  return Object.freeze({...base,mapVersion:NIGHT_KILN_PRIVATE_HEAT_MAP,underlay:base.mapVersion,
    cells:Object.freeze(cells),initialAmounts:Object.freeze(initialAmounts)});
}


export const CLOCKWORK_CASE_RELAY_MAP='clockwork-archive-case-relay-workshop@1';
const relayCell=(x:number,y:number):ArchiveCell=>Object.freeze([x,y]);
export const RELAY_PADS=Object.freeze({
  source:relayCell(46,26), breaker:relayCell(51,26), north:relayCell(56,23), south:relayCell(56,29),
  throat:relayCell(43,26), relief:ARCHIVE_NODES.relief,
});
const p=RELAY_PADS;
const relaySite=(at:ArchiveCell,anchor:ArchiveCell,obj:number)=>Object.freeze({at,anchor,obj});
export const CLOCKWORK_RELAY_FIXTURES=Object.freeze({
  source:relaySite(relayCell(46,25),p.source,502),breaker:relaySite(relayCell(51,25),p.breaker,516),
  north:relaySite(relayCell(57,23),p.north,522),south:relaySite(relayCell(57,29),p.south,522),
  freight:relaySite(relayCell(6,13),ARCHIVE_NODES.freight,516),landing:relaySite(relayCell(6,25),ARCHIVE_NODES.landing,516),
  relief:relaySite(relayCell(25,27),ARCHIVE_NODES.relief,522),
  petition:CASE_SITES.petition,
});
export const RELAY_SOFT_APRONS=Object.freeze([CLOCKWORK_RELAY_FIXTURES.north,CLOCKWORK_RELAY_FIXTURES.south] as const);
const ground:Readonly<TileFields>=Object.freeze({elev:Elevation.GROUND,base:BaseFluid.GRASS,floor:2,obj:0,wire:0,meta:0});
export function buildClockworkRelayGalleryLayout<Scene extends ReturnType<typeof buildClockworkArchiveScene>>(base:Scene) {
  const tiles=base.tiles.slice();
  const at=(x:number,y:number)=>y*base.engineSize+x;
  function paint(x:number,y:number) {
    if(tiles[at(x,y)]?.obj!==351) throw new Error('Relay extension would overwrite foyer fixture');
    tiles[at(x,y)]=ground;
  }
  for(let x=43;x<46;x++) paint(x,26);
  for(let y=22;y<=31;y++) for(let x=46;x<=60;x++) paint(x,y);
  for(const {at:[x,y],obj} of [CLOCKWORK_RELAY_FIXTURES.source,CLOCKWORK_RELAY_FIXTURES.breaker,CLOCKWORK_RELAY_FIXTURES.north,CLOCKWORK_RELAY_FIXTURES.south]) {
    if(tiles[at(x,y)]!==ground) throw new Error('Missing relay apron');
    tiles[at(x,y)]=Object.freeze({...ground,obj});
  }
  if(tiles[at(...ARCHIVE_NODES.closedDial)]?.obj!==351) throw new Error('Relay does not open Clockwork dial');
  return Object.freeze({...base,tiles:Object.freeze(tiles)});
}
/** The only combined layout: fixed real case foyer plus the original relay
 * overlay. No supplied geometry, updated dial, third room or alternate exit. */
export function buildClockworkCaseRelayScene() {
  return Object.freeze({...buildClockworkRelayGalleryLayout(buildArchiveOpeningScene()),mapVersion:CLOCKWORK_CASE_RELAY_MAP});
}

export const ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP='clockwork-archive-foyer-south-service-study@1';

export function buildArchiveFoyerServiceCircuitLayout() {
  const base=buildClockworkCaseRelayScene();
  if(base.mapVersion!==CLOCKWORK_CASE_RELAY_MAP||base.width!==64||base.height!==40||base.engineSize!==64)
    throw Error('Archive service underlay changed');
  const mark=(id:string,at:ArchiveCell,obj:number)=>Object.freeze({id,at,obj});
  const retained=Object.freeze([
    ...Object.entries(ARCHIVE_SITES).map(([id,s])=>mark(id,s.pos,s.obj)),
    ...Object.entries(CASE_SITES).map(([id,s])=>mark('case-'+id,s.at,s.obj)),
    ...(['source','breaker','north','south'] as const).map(id=>{
      const f=CLOCKWORK_RELAY_FIXTURES[id];return mark('relay-'+id,f.at,f.obj);
    }),
  ]);
  const rectangles=[[37,29,39,29],[37,30,45,31]] as const;
  // The original WLD-06 rule applies to cell centres, not arbitrary live feet.
  for(const [left,top,right,bottom] of rectangles)
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++)
      if(retained.some(s=>Math.hypot(s.at[0]-x,s.at[1]-y)<=2.35))
        throw Error('Archive service lane cannot add a device contact cell');
  const cells=withR2AuthorCoastPaving(base,rectangles,BaseFluid.GRASS,21);
  return Object.freeze({width:base.width,height:base.height,engineSize:base.engineSize,cells,
    mapVersion:ARCHIVE_FOYER_SERVICE_CIRCUIT_MAP,underlay:CLOCKWORK_CASE_RELAY_MAP,retained});
}
