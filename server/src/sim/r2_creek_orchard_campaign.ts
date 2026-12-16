import { BaseFluid, Elevation, type TileFields } from '../../../shared/types/tile.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { buildCreekBayHydraulicTerrain } from '../world/chapters/creek_bay_hydraulics.ts';
import { buildOrchardValleyScene, ORCHARD_MAP, ORCHARD_NODES } from '../world/chapters/orchard_valley_scene.ts';
import { SUGAR_TIDE_MAP } from '../world/chapters/sugar_tide_shoal_scene.ts';
import { createDawnCreekJournalPassage, type DawnCreekJournalPassageOptions } from './r2_dawn_creek_passage.ts';
import { createR2SugarFirstCarryChapter } from './r2_orchard_sugar_passage.ts';

const MODE = 'in-process-r2-creek-orchard-campaign@1';
const SUGAR_MODE = 'in-process-r2-creek-orchard-sugar-campaign@1';
const denied = <R extends string>(reason: R) => Object.freeze({status:'denied' as const,reason});
const badInput = denied('unexpected-campaign-input');
const cancelled = Object.freeze({status:'cancelled' as const});
type Area = 'dawn-town' | 'creek-bay' | 'orchard-valley' | 'sugar-tide-shoal';
type Cell = readonly [number,number];
type Foot = Readonly<{x:number;y:number;z:number}>;
type Denied = ReturnType<typeof denied<string>>;
type Options = Readonly<{mode:typeof MODE;journal:DawnCreekJournalPassageOptions}>;
type SugarOptions = Readonly<{mode:typeof SUGAR_MODE;journal:DawnCreekJournalPassageOptions}>;
type Connection = Parameters<typeof createDawnCreekJournalPassage>[1];
type DawnMember = ReturnType<typeof createDawnCreekJournalPassage>['seats'][number];
type DawnVisit = ReturnType<DawnMember['current']>;
type NativeTicket = Extract<ReturnType<DawnVisit['prepare']>,{status:'ready'}>;
type OrchardMember = ReturnType<typeof createR2SugarFirstCarryChapter>[number];
type OrchardVisit = ReturnType<OrchardMember['current']>;
type FerryTicket = Extract<ReturnType<OrchardVisit['prepare']>,{status:'ready'}>;
type NativeOperators = Parameters<Parameters<typeof createDawnCreekJournalPassage>[3]>[0];
type NativeOperator = NativeOperators[number]['port'];
type Operator = Readonly<{actorId:string;port:{
  readonly [K in keyof NativeOperator]: (...extra:never[]) =>
    ReturnType<NativeOperator[K]> | ReturnType<typeof denied<'operator-campaign-inactive'>>;
}}>;
type Crossing = Readonly<{status:'crossed';destination:Area}>;
type Ticket = Readonly<{
  status:'ready';destination:Area;
  cross(...extra:never[]):Crossing|Denied;
  cancel(...extra:never[]):typeof cancelled|Denied;
}>;
const onPad = (p:Foot|null,[x,y]:Cell) => p !== null && p.z === 0 &&
  Math.abs(p.x-x-.5) <= .25 && Math.abs(p.y-y-.5) <= .25;
const dry = (c:Readonly<TileFields>|undefined) =>
  c?.elev === Elevation.GROUND && c.base === BaseFluid.GRASS && c.floor === 2 && c.obj === 0;
function confirmAuthoredPads() {
  const graph = CREEK_BAY_GRAYBOX;
  const north = graph.nodes.find(n => n.domain === 'public' && n.id === 'north-boundary');
  const dike = graph.nodes.find(n => n.domain === 'public' && n.id === 'north-dike');
  const through = (id:string,from:string,to:string) => graph.edges.some(e =>
    e.id === id && e.kind === 'road' && !e.closable && e.from === from && e.to === to);
  if (!north || !dike || north.at[0] !== 88 || north.at[1] !== 0 || dike.at[0] !== 88 || dike.at[1] !== 12 ||
      !through('R09','upper-gate',dike.id) || !through('R14',dike.id,north.id)) {
    throw Error('Expected the authored Creek north dike, not a remote exit');
  }
  const creek = buildCreekBayHydraulicTerrain(), orchard = buildOrchardValleyScene();
  const gate = ORCHARD_NODES.gate;
  const back = gate[1]*orchard.engineSize+gate[0];
  for(let y=0;y<=dike.at[1];y++){
    const i=y*creek.engineSize+north.at[0];
    if(!dry(creek.cells[i])||creek.initialAmounts[i]!==0)throw Error('Creek north dry apron drift');
  }
  if (orchard.entry[0] !== gate[0] || orchard.entry[1] !== gate[1] || !dry(orchard.tiles[back])) {
    throw Error('Expected the authored Orchard high-bank gate');
  }
  return north.at;
}
function feet<V extends {status:string;position?:Foot|null}>(v:V) {
  return {status:v.status,position:v.status==='view'&&v.position?Object.freeze({...v.position}):null};
}
const lean = (s:{status:string;reason?:string}) => Object.freeze(s.reason === undefined
  ? {status:s.status}: {status:s.status,reason:s.reason});

type InstallOperators = (ports:readonly Operator[])=>void;

/** The original trusted local campaign deliberately has no Sugar outlet. */
export function createR2CreekOrchardCampaign(o:Options,memory:Connection,archive:Connection,
  installOperators:InstallOperators) {
  const game=installCampaign(o,memory,archive,installOperators,false);
  return Object.freeze({seats:Object.freeze(game.seats.map(({actorId,current,close})=>Object.freeze({actorId,close,current(){
    const port=current();
    if(port.area==='sugar-tide-shoal')throw Error('Sugar visit not installed in the original profile');
    return port;
  }})))});
}

/** Explicitly adds only the native paired ferry to the local expedition.
 * It does not run a second Orchard scene, move a profile, grant a cargo,
 * or open a public route. Receipts still belong to their actual own port.
 */
export function createR2CreekOrchardSugarCampaign(o:SugarOptions,memory:Connection,archive:Connection,
  installOperators:InstallOperators) {
  return installCampaign(o,memory,archive,installOperators,true);
}
function sugarOnly<B extends boolean,T extends object>(enabled:B,extra:T) {
  return (enabled?extra:{}) as B extends true ? T : Record<never,never>;
}
function installCampaign<Sugar extends boolean>(o:Options|SugarOptions,memory:Connection,archive:Connection,
  installOperators:InstallOperators,withSugar:Sugar) {
  if(!o||typeof o!=='object'||Reflect.ownKeys(o).length!==2||!Object.hasOwn(o,'mode')||
    !Object.hasOwn(o,'journal')||o.mode!==(withSugar?SUGAR_MODE:MODE)||typeof installOperators!=='function') {
    throw Error('Explicit private Creek–Orchard campaign required');
  }
  const north=confirmAuthoredPads(), gate=ORCHARD_NODES.gate;
  const j=o.journal;
  if(!j||!j.passage||!Array.isArray(j.passage.authorizedActors))throw Error('Expected a single trusted journal roster');
  const {contentKey,worldSaveId,saveEpoch}=j.passage;
  const authorizedActors=Object.freeze([...j.passage.authorizedActors]);
  const orch=createR2SugarFirstCarryChapter({
    mode:'in-process-r2-sugar-first-carry@1',backend:'memory',contentKey,
    orchardMap:ORCHARD_MAP,sugarMap:SUGAR_TIDE_MAP,worldSaveId,saveEpoch,authorizedActors,
  });
  const capture:{operators?:NativeOperators}={};
  const native=createDawnCreekJournalPassage(j,memory,archive,ports=>{capture.operators=ports;});
  if(!capture.operators||orch.length!==native.seats.length)throw Error('Mismatched native campaign members');

  const operatorActive=new Map<string,()=>boolean>();
  function bind(dawn:DawnMember, orchard:OrchardMember) {
    let area:Area='dawn-town',rev=0,closed=false,seenReturn=false,pending:Ticket|null=null;
    function stopped(from:Area,visit:number) {
      return closed ? denied('closed') : from!==area||visit!==rev ? denied('stale-visit') :
        pending ? denied('passage-pending') : null;
    }
    function branchGate(to:Area):Denied|null {
      const c=dawn.current(),valley=orchard.current();
      if(c.area!=='creek-bay'||valley.area!=='orchard-valley')return denied('unpaired-landing');
      const here=c.view(),there=valley.view();
      if(here.status!=='view'||there.status!=='view'||!onPad(here.position,north)||!onPad(there.position,gate))
        return denied('north-gate-unavailable');
      if(to==='orchard-valley'){
        if(!seenReturn)return denied('own-return-required');
        const story=c.readOwnMilestones();
        if(story.status!=='own-milestones'||story.milestones.at(-1)?.stage!=='witnessed'){
          return denied('own-witness-unavailable');
        }
      }
      const held=valley.custody();
      if(held.status!=='custody')return denied('north-gate-unavailable');
      if(there.batch!==null||held.disposition==='held')return denied('orchard-local-custody-active');
      return null;
    }
    function prepare(from:Area,to:Area,visit:number,nativeTicket?:NativeTicket|FerryTicket):Ticket {
      let settled:Crossing|'cancelled'|null=null;
      const t:Ticket=Object.freeze({status:'ready',destination:to,
        cross(...extra:never[]){
          if(extra.length)return badInput;
          if(closed)return denied('closed');
          if(settled==='cancelled')return denied('cancelled');
          if(settled)return settled; // receipt only; cannot change this or a subsequent active visit
          if(pending!==t||area!==from||rev!==visit)return denied('stale-visit');
          if(nativeTicket){
            const r=nativeTicket.cross();
            if(r.status==='denied')return r;
            if(r.destination!==to)throw Error('Native journey destination drift');
          }else{
            const no=branchGate(to);
            if(no)return no;
          }
          settled=Object.freeze({status:'crossed',destination:to});
          pending=null;area=to;rev++;current=makeVisit(to,rev);
          return settled;
        },
        cancel(...extra:never[]){
          if(extra.length)return badInput;
          if(closed)return denied('closed');
          if(settled==='cancelled')return cancelled;
          if(settled)return denied('already-crossed');
          if(pending!==t||area!==from||rev!==visit)return denied('stale-visit');
          const r=nativeTicket?.cancel();
          if(r?.status==='denied')return r;
          settled='cancelled';pending=null;
          return cancelled;
        },
      });
      return pending=t;
    }
    function makeVisit(now:Area,visit:number) {
      const act=<A extends unknown[],R>(arity:number,fn:(...args:A)=>R)=>(...args:A)=>
        stopped(now,visit)??(args.length===arity?fn(...args):badInput);
      const connect=(to:Area)=>act(0,()=>{
        const blocked=branchGate(to);
        return blocked??prepare(now,to,visit);
      });
      const nativeFerry=(ask:()=>ReturnType<OrchardVisit['prepare']>)=>act(0,()=>{
        if(!withSugar)return denied('sugar-ferry-not-installed');
        const t=ask();
        return t.status==='ready'?prepare(now,t.destination,visit,t):t;
      });
      if(now==='sugar-tide-shoal'){
        const body=orchard.current();
        if(!withSugar||body.area!==now)throw Error('Sugar side lost its own paired body');
        return Object.freeze({
          area:now,view:act(0,()=>feet(body.view())),move:act(2,body.move),custody:act(0,body.custody),
          carryNotice:act(0,body.carryNotice),readShore:act(0,body.readShore),chooseCarryRoute:act(1,body.chooseCarryRoute),
          takeBatch:act(0,body.takeBatch),bake:act(0,body.bake),checkSeal:act(1,body.checkSeal),
          receive:act(0,()=>lean(body.receive())),returnBatch:act(0,body.returnBatch),
          readTransfer:act(0,()=>lean(body.readTransfer())),prepare:nativeFerry(body.prepare),
        });
      }
      if(now==='orchard-valley'){
        const body=orchard.current();
        if(body.area!==now)throw Error('Orchard side lost its own parked body');
        return Object.freeze({
          area:now,view:act(0,()=>feet(body.view())),move:act(2,body.move),
          observeTerrace:act(1,body.observeTerrace),takeBatch:act(1,body.takeBatch),
          mill:act(2,body.mill),returnBatch:act(0,body.returnBatch),
          deposit:act(0,()=>lean(body.deposit())),prepare:connect('creek-bay'),
          ...sugarOnly(withSugar,{
            custody:act(0,body.custody),prepareSugar:nativeFerry(body.prepare),
            fileSugarReturn:act(0,()=>Object.freeze(body.fileSugarReturn())),
          }),
        });
      }
      const body=dawn.current();
      if(body.area!==now)throw Error('Creek–Dawn side lost its own parked body');
      const west=act(0,()=>{
        const t=body.prepare();
        return t.status==='ready'?prepare(now,t.destination,visit,t):t;
      });
      if(body.area==='dawn-town')return Object.freeze({
        area:body.area,view:act(0,()=>feet(body.view())),move:act(2,body.move),readBucket:act(0,body.readBucket),
        chooseShift:act(1,body.chooseShift),takeShift:act(0,body.takeShift),operateLever:act(1,body.operateLever),
        finishShift:act(0,body.finishShift),returnShift:act(0,body.returnShift),verifyLamp:act(0,body.verifyLamp),
        sign:act(0,body.sign),reportCourierReturn:act(0,()=>{
          const r=body.reportCourierReturn();
          if(r.status==='return-confirmed')seenReturn=true;
          return lean(r);
        }), prepare:west,
      });
      return Object.freeze({
        area:body.area,view:act(0,()=>feet(body.view())),move:act(2,body.move),acceptCourier:act(0,()=>lean(body.acceptCourier())),
        collect:act(0,()=>lean(body.collect())),check:act(0,()=>lean(body.check())),
        receive:act(0,()=>lean(body.receive())),cancelTrip:act(0,()=>lean(body.cancelTrip())),
        recordWork:act(0,()=>lean(body.recordWork())),witness:act(0,()=>lean(body.witness())),
        prepare:west,prepareOrchard:connect('orchard-valley'),
      });
    }
    let current=makeVisit(area,rev);
    operatorActive.set(dawn.actorId,()=>!closed&&area==='creek-bay'&&pending===null);
    return Object.freeze({actorId:dawn.actorId,current:()=>current,close(...extra:never[]){
      if(extra.length)return badInput;
      try{pending?.cancel();}finally{pending=null;closed=true;}
      return Object.freeze({status:'closed' as const});
    }});
  }
  const seats=Object.freeze(native.seats.map(dawn=>{
    const theirs=orch.find(m=>m.actorId===dawn.actorId);
    if(!theirs)throw Error('Missing matched own Orchard member');
    return bind(dawn,theirs);
  }));
  const inactive=denied('operator-campaign-inactive');
  installOperators(Object.freeze(capture.operators.map(({actorId,port}):Operator=>{
    const use=(key:keyof NativeOperator)=>(...extra:never[])=>operatorActive.get(actorId)?.()?port[key](...extra):inactive;
    return Object.freeze({actorId,port:Object.freeze({
      begin:use('begin'),step:use('step'),openTail:use('openTail'),installMinimum:use('installMinimum'),
    })});
  })));
  return Object.freeze({seats});
}
