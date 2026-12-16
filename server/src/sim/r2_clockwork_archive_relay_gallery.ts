import { BaseFluid, Elevation, WireColor, type TileFields } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { SignalGraph } from '../wiring/graph.ts';
import { ARCHIVE_CONTENT, ARCHIVE_NODES, buildClockworkArchiveScene, type ArchiveCell } from '../world/chapters/clockwork_archive_scene.ts';
import { buildArchiveOpeningScene, CASE_SITES } from '../world/chapters/kiln_archive_case_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

export const RELAY_MAP='clockwork-archive-relay-gallery-study@1';
export const RELAY_REHEARSAL='clockwork-archive:isolated-relay-rehearsal';
export const CLOCKWORK_CASE_RELAY_MAP='clockwork-archive-case-relay-workshop@1';
const cell=(x:number,y:number):ArchiveCell=>Object.freeze([x,y]);
export const RELAY_PADS=Object.freeze({
  source:cell(46,26), breaker:cell(51,26), north:cell(56,23), south:cell(56,29),
  throat:cell(43,26), relief:ARCHIVE_NODES.relief,
});
const p=RELAY_PADS;
const site=(at:ArchiveCell,anchor:ArchiveCell,obj:number)=>Object.freeze({at,anchor,obj});
const fixtures=Object.freeze({
  source:site(cell(46,25),p.source,502),breaker:site(cell(51,25),p.breaker,516),
  north:site(cell(57,23),p.north,522),south:site(cell(57,29),p.south,522),
  freight:site(cell(6,13),ARCHIVE_NODES.freight,516),landing:site(cell(6,25),ARCHIVE_NODES.landing,516),
  relief:site(cell(25,27),ARCHIVE_NODES.relief,522),
  petition:CASE_SITES.petition,
});
export const RELAY_SOFT_APRONS=Object.freeze([fixtures.north,fixtures.south] as const);
const ground:Readonly<TileFields>=Object.freeze({elev:Elevation.GROUND,base:BaseFluid.GRASS,floor:2,obj:0,wire:0,meta:0});
type Site=keyof typeof fixtures;
type Entry='freight'|'landing';
type Terminal='north'|'south';
type Phase='coupled'|'north-only'|'south-only'|'deenergized';
const StudyColor=WireColor.BLUE; // a fictional SignalGraph identifier, not a real electrical convention
const taps={north:{source:[1,1],out:[8,1]},south:{source:[1,5],out:[8,5]}} as const;
const midpoint=[4,3] as const;
function makeGraph() {
  const graph=new SignalGraph(10,7);
  for(const y of [1,5]) for(let x=1;x<=8;x++) graph.addWire(x,y,StudyColor);
  for(let y=2;y<=4;y++) graph.addWire(4,y,StudyColor);
  return graph;
}
function authoredGallery<Scene extends ReturnType<typeof buildClockworkArchiveScene>>(base:Scene) {
  const tiles=base.tiles.slice();
  const at=(x:number,y:number)=>y*base.engineSize+x;
  function paint(x:number,y:number) {
    if(tiles[at(x,y)]?.obj!==351) throw new Error('Relay extension would overwrite foyer fixture');
    tiles[at(x,y)]=ground;
  }
  for(let x=43;x<46;x++) paint(x,26);
  for(let y=22;y<=31;y++) for(let x=46;x<=60;x++) paint(x,y);
  for(const {at:[x,y],obj} of [fixtures.source,fixtures.breaker,fixtures.north,fixtures.south]) {
    if(tiles[at(x,y)]!==ground) throw new Error('Missing relay apron');
    tiles[at(x,y)]=Object.freeze({...ground,obj});
  }
  if(tiles[at(...ARCHIVE_NODES.closedDial)]?.obj!==351) throw new Error('Relay does not open Clockwork dial');
  return Object.freeze({...base,tiles:Object.freeze(tiles)});
}
/** The only combined layout: fixed real case foyer plus the original relay
 * overlay. No supplied geometry, updated dial, third room or alternate exit. */
export function buildClockworkCaseRelayScene() {
  return Object.freeze({...authoredGallery(buildArchiveOpeningScene()),mapVersion:CLOCKWORK_CASE_RELAY_MAP});
}
export interface ClockworkRelayOptions {
  readonly mode:'in-process-clockwork-relay-gallery@1';
  readonly backend:'memory';
  readonly contentKey:typeof ARCHIVE_CONTENT;
  readonly mapVersion:typeof RELAY_MAP;
  readonly entry:Entry;
  readonly authorizedActors:readonly string[];
}
const seatTag=Symbol('relay-gallery-seat'),receiptTag=Symbol('relay-gallery-receipt');
export interface RelayGallerySeat {readonly [seatTag]:true}
export interface RelayGalleryReceipt {readonly [receiptTag]:true}
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const valid=(v:unknown):v is string=>typeof v==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);

/** Same game's private relay control, on one installer-owned actual body. */
function bindRelayOperations(world:WorldSim,actor:string,entry:Entry|'petition',width:number,height:number) {
  const inside=(x:number,y:number)=>x>=0&&y>=0&&x<width&&y<height;
  const body=()=>world.playerPosition(actor);
  function near(key:Site) {
    const b=body(),{at:[x,y],anchor:[ax,ay],obj}=fixtures[key];
    if(!b||b.z!==0||!Number.isFinite(b.x)||!Number.isFinite(b.y))return false;
    const bx=Math.floor(b.x),by=Math.floor(b.y);
    if(!inside(bx,by)||!inside(x,y)||Math.abs(bx-ax)>2||Math.abs(by-ay)>2||
        Math.hypot(b.x-x-.5,b.y-y-.5)>2.35||world.blockAt(x,y)!==obj)return false;
    const t=world.grid.fieldsAt(bx,by);
    return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===0&&
      !losBlocked(b.x,b.y,x+.5,y+.5,(a,v)=>!inside(a,v)||((a!==x||v!==y)&&isSolidObj(world.blockAt(a,v))));
  }
  let trial:{graph:SignalGraph;phase:Phase;seen:Set<Terminal>}|null=null;
  let receipt:RelayGalleryReceipt|null=null;
  const sample=(g:SignalGraph,channel:Terminal)=>{
    const [x,y]=taps[channel].out;
    return g.liveAt(x,y,StudyColor);
  };
  function feed(graph:SignalGraph,source:Terminal|null) {
    for(const key of ['north','south'] as const) {
      const [x,y]=taps[key].source;
      graph.drive(x,y,StudyColor,key===source);
    }
    graph.tick();
  }
  function output() {return {status:'private-relay-rehearsal' as const,key:RELAY_REHEARSAL,receipt:receipt!};}
  return {
    view:()=>({status:'view' as const,position:body(),phase:trial?.phase??null,signed:receipt!==null}),
    step(dx:number,dy:number){
      if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.hypot(dx,dy)>0.5)return deny('invalid-step');
      const b=body();
      if(!b)return deny('missing-body');
      return {status:world.applyPlayerMove(actor,b.x+dx,b.y+dy) ? 'moved' as const:'blocked' as const,position:body()};
    },
    start(){
      if(receipt||trial)return deny('wrong-stage');
      if(!near('source'))return deny('out-of-reach');
      const graph=makeGraph();
      feed(graph,'north'); // real coupled baseline, no second source
      trial={graph,phase:'coupled',seen:new Set()};
      return {status:'coupled-source-driven' as const};
    },
    readTerminal(terminal:Terminal){
      if(terminal!=='north'&&terminal!=='south')return deny('invalid-terminal');
      if(!trial||trial.phase==='deenergized')return deny('wrong-stage');
      if(!near(terminal))return deny('out-of-reach');
      const live=sample(trial.graph,terminal);
      const expected=trial.phase==='coupled'||trial.phase===(terminal==='north'?'north-only':'south-only');
      if(live!==expected)return deny('unexpected-signal');
      trial.seen.add(terminal);
      return {status:'local-observed-terminal' as const,terminal,live,
        label:terminal==='north'?'方记端':'环记端'};
    },
    isolate(){
      if(!trial||trial.phase!=='coupled'||trial.seen.size!==2)return deny('wrong-stage');
      if(!near('breaker'))return deny('out-of-reach');
      if(!trial.graph.removeWire(...midpoint,StudyColor))return deny('unexpected-signal');
      trial.graph.tick();
      trial.phase='north-only';
      trial.seen.clear();
      return {status:'local-bridge-opened' as const};
    },
    selectSouth(){
      if(!trial||trial.phase!=='north-only'||trial.seen.size!==2)return deny('wrong-stage');
      if(!near('source'))return deny('out-of-reach');
      feed(trial.graph,'south');
      trial.phase='south-only';
      trial.seen.clear();
      return {status:'local-south-driven' as const};
    },
    end(){
      if(!trial||trial.phase!=='south-only'||trial.seen.size!==2)return deny('wrong-stage');
      if(!near('source'))return deny('out-of-reach');
      feed(trial.graph,null);
      if(sample(trial.graph,'north')||sample(trial.graph,'south'))return deny('unexpected-signal');
      trial.phase='deenergized';
      return {status:'local-study-off' as const};
    },
    abort(){
      if(!trial||receipt)return deny('wrong-stage');
      if(!near('source')&&!near('relief')&&!near(entry))return deny('out-of-reach');
      feed(trial.graph,null);
      trial=null;
      return {status:'local-study-aborted' as const};
    },
    sign(){
      if(!trial||trial.phase!=='deenergized')return deny('wrong-stage');
      if(!near(entry))return deny('out-of-reach');
      receipt??=Object.freeze({[receiptTag]:true as const});
      return output();
    },
    read(r:RelayGalleryReceipt){
      return receipt!==null&&r===receipt ? output():deny('stale-receipt');
    },
  };
}

/** Projection for the authored case workshop, not a body or movement port.
 * The caller is the trusted single-room case installer; every action derives
 * its position from the installed WorldSim and its one bound member. */
export function bindClockworkCaseRelayDuty(world:WorldSim,actor:string) {
  const {width,height}=buildClockworkArchiveScene();
  if(!world.playerPosition(actor)||!(['source','breaker','north','south','petition'] as const).every(key=>{
    const {at:[x,y],obj}=fixtures[key];
    return world.blockAt(x,y)===obj;
  })) throw new Error('Relay case gallery not installed for own body');
  const {step:_movement,view,...operations}=bindRelayOperations(world,actor,'petition',width,height);
  return Object.freeze({...operations,status(){
    const r=view();
    return {phase:r.phase,signed:r.signed};
  }});
}

/** Optional two-signal teaching bench; this neither powers Archive devices nor
 * changes any clock. Each seat owns a separate captive body/graph. */
export function createClockworkRelayGallery(o:ClockworkRelayOptions) {
  const keys=['mode','backend','contentKey','mapVersion','entry','authorizedActors'];
  if(!o||typeof o!=='object'||Reflect.ownKeys(o).length!==keys.length||!keys.every(k=>Object.hasOwn(o,k))||
      o.mode!=='in-process-clockwork-relay-gallery@1'||o.backend!=='memory'||o.contentKey!==ARCHIVE_CONTENT||
      o.mapVersion!==RELAY_MAP||(o.entry!=='freight'&&o.entry!=='landing')||!Array.isArray(o.authorizedActors)||
      o.authorizedActors.length<1||o.authorizedActors.length>2||!Array.from(o.authorizedActors).every(valid)||
      new Set(o.authorizedActors).size!==o.authorizedActors.length) throw new Error('Explicit private relay gallery required');
  const map=authoredGallery(buildClockworkArchiveScene()),entry=o.entry;
  function member(actor:string) {
    const world=new WorldSim({sizeCells:map.engineSize,roomId:JSON.stringify([o.mode,actor]),seed:791,
      collision:true,mobs:false,wiring:false,camps:[],altars:[],archiveSink:null,regionAt:()=> 'clockwork-archive',biomeAt:()=>null});
    for(let y=0;y<map.engineSize;y++) for(let x=0;x<map.engineSize;x++) world.setCell(x,y,map.tiles[y*map.engineSize+x]!);
    const [sx,sy]=ARCHIVE_NODES[entry];
    world.addPlayer(actor,sx+0.5,sy+0.5);
    return bindRelayOperations(world,actor,entry,map.width,map.height);
  }
  const members=new Map<RelayGallerySeat,ReturnType<typeof member>>();
  const seats=Object.freeze(Array.from(o.authorizedActors,actor=>{
    const seat:RelayGallerySeat=Object.freeze({[seatTag]:true as const});
    members.set(seat,member(actor));
    return Object.freeze({actor,seat});
  }));
  return Object.freeze({
    seats,
    view:(seat:RelayGallerySeat)=>members.get(seat)?.view()??deny('foreign-seat'),
    step:(seat:RelayGallerySeat,dx:number,dy:number)=>members.get(seat)?.step(dx,dy)??deny('foreign-seat'),
    start:(seat:RelayGallerySeat)=>members.get(seat)?.start()??deny('foreign-seat'),
    isolate:(seat:RelayGallerySeat)=>members.get(seat)?.isolate()??deny('foreign-seat'),
    readTerminal:(seat:RelayGallerySeat,t:Terminal)=>members.get(seat)?.readTerminal(t)??deny('foreign-seat'),
    selectSouth:(seat:RelayGallerySeat)=>members.get(seat)?.selectSouth()??deny('foreign-seat'),
    end:(seat:RelayGallerySeat)=>members.get(seat)?.end()??deny('foreign-seat'),
    abort:(seat:RelayGallerySeat)=>members.get(seat)?.abort()??deny('foreign-seat'),
    sign:(seat:RelayGallerySeat)=>members.get(seat)?.sign()??deny('foreign-seat'),
    read:(seat:RelayGallerySeat,r:RelayGalleryReceipt)=>members.get(seat)?.read(r)??deny('foreign-seat'),
  });
}
