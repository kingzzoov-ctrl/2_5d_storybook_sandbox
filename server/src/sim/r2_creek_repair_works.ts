/** D1 production works. Requires a real room's durable atomic material /
 * water transaction; no before-and-after UI state or local preview seat. */
import { Buffer } from 'node:buffer';
import {createHash} from 'node:crypto';
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import { Elevation, packTile } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import type { CreekActionEvidence, CreekPublicCommission } from '../quests/r2_creek_bay_chapter.ts';
import type { R2Ch01RequestScope } from '../quests/r2_ch01_progress.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { buildCreekBayHydraulicTerrain, CREEK_BAY_HYDRAULIC_MAP_VERSION as MAP,
  createCreekBayRepairHydraulicTrial, readCreekBayHydraulicGauges } from '../world/chapters/creek_bay_hydraulics.ts';
import { formalPostFixtureAt,formalPostTrialInput } from '../world/chapters/creek_bay_post_stations.ts';
import { FluidField } from '../world/fluid.ts';
import { WorldGrid } from '../world/grid.ts';
import { losBlocked } from '../world/vision.ts';

const BENCH=[28,14] as const;
const CONTROL=[54,22] as const;
export const CREEK_D1_STATIONS=Object.freeze({bench:BENCH,control:CONTROL});
const GATES=[[51,11],[56,40]] as const;
const ITEMS={wood:101,board:151,rope:160,stone:106,bench:502};
const materialOf=(tie:RepairTie)=>tie==='rope'?{151:2,160:1} as const:{151:2,106:2} as const;
const validId=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._/-]{0,90}$/.test(x);
type Pos={x:number;y:number;z:number};
type RepairTie='rope'|'stone';
type RefundRequest=Readonly<{requestId:string;orderId:string}>;
type MaterialAmounts=Readonly<Partial<Record<106|151|160,number>>>;
type Owned={scope:R2Ch01RequestScope;actorId:string};
type BoardOrder=Owned & {
  id:string; tie:RepairTie; phase:'held'|'released'|'installed'; materials:MaterialAmounts;
  harvestEventId:string; boardCraftEventId:string; stockRevision:number;
};
type Source=Owned & ({kind:'gather-warm-pine';eventId:string;naturalObj:101;actualGain:number;applied:true}
  |{kind:'craft-two-boards';eventId:string; stationObj:502; stationAt:readonly[number,number];
    itemId:151;output:number; logConsumed:number;applied:true});
type Water={
  scope:R2Ch01RequestScope;terrainRevision:number;publicRevision:number;minimumSupply:boolean;
  grid:WorldGrid;field:FluidField;
};
type HydraulicImage={gates:readonly {at:readonly[number,number];before:number;after:number}[];field:FluidField};
type WorkReceipt={orderId:string; prepare:CreekActionEvidence; work:CreekActionEvidence; public:CreekPublicCommission};
type CASReject={status:'rejected';reason:string};
type Position={region:'creek-bay';mapVersion:typeof MAP;pos:Pos};
type Bounds=Readonly<{width:number;height:number}>;
export interface CreekRepairWorksHost<Session> {
  actorOf(session:Session):string|null;
  ownRepairAccepted(actor:string):boolean;
  position(actor:string):Position|null;
  mayOperatePublicWater(actor:string):boolean;
  currentWater():Water|null;
  /** Same actor's committed harvest (real gain) and actual crafting at M. */
  sources(actor:string):{harvest:Source;boards:Source;stockRevision:number}|null;
  ownOrder(actor:string):BoardOrder|null;
  finishedOrder(actor:string):WorkReceipt|null;
  // These are normal room authority adapters. Each operation must be exactly
  // atomic with the real inventory, referenced lots and durable outbox.
  // Rejected has written nothing. Unexpected failures remain "verify", not a refund.
  reserveToOrder(input:Omit<BoardOrder,'phase'> & {requestId:string}):{status:'held';order:BoardOrder}|CASReject;
  /** Read the original two released rows on the room's idle real connection. */
  readReturnedOrder(actor:string,orderId:string,atOwnBench:()=>boolean):BoardOrder|null;
  releaseOrder(input:{order:BoardOrder;requestId:string;atOwnBench:()=>boolean}):{status:'returned';orderId:string;physicalReturn:MaterialAmounts}|CASReject;
  commitWater(input:{
    session:Session;actorId:string;order:BoardOrder; requestId:string; expectedPublicRevision:number; expectedTerrainRevision:number;
    image:HydraulicImage;receipt:WorkReceipt;
  }):{status:'committed';receipt:WorkReceipt}|CASReject;
}
const deny=(reason:string)=>({status:'denied' as const,reason});
const unknown=()=>({status:'verify-room-ledger' as const});
const near=(p:Pos,[x,y]:readonly[number,number],reach:number)=>Math.hypot(p.x-x-.5,p.y-y-.5)<=reach;
const sameAt=(a:readonly[number,number],b:readonly[number,number])=>a[0]===b[0]&&a[1]===b[1];

/** Only for the isolated solver after formal scope admission. Up to 91 ASCII
 * bytes become at most 125 chars in its legacy 128-char alphabet. Do not
 * use these reversible aliases for authority, SQLite or action receipts. */
export function creekSolverIdentity(scope:Pick<R2Ch01RequestScope,'worldSaveId'|'saveEpoch'>){
  const encode=(value:string)=>'r2-'+Buffer.from(value,'utf8').toString('base64url');
  return {worldSaveId:encode(scope.worldSaveId),saveEpoch:encode(scope.saveEpoch)};
}
function atDryWorkStand(p:Pos,grid:WorldGrid,field:FluidField,bounds:Bounds,target:readonly[number,number],objectId:number){
  const x=Math.floor(p.x),y=Math.floor(p.y);
  const outside=(tx:number,ty:number)=>tx<0||ty<0||tx>=bounds.width||ty>=bounds.height;
  const dry=(tx:number,ty:number)=>{
    if(outside(tx,ty))return false;
    const t=grid.fieldsAt(tx,ty);
    return t.elev===Elevation.GROUND&&t.floor===2&&field.amountAt(tx,ty)===0;
  };
  return p.z===0&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&dry(x,y)&&grid.objIdAt(x,y)===0&&
    dry(...target)&&grid.objIdAt(...target)===objectId&&near(p,target,2.5)&&
    !losBlocked(p.x,p.y,target[0]+.5,target[1]+.5,(tx,ty)=>(tx!==target[0]||ty!==target[1])&&
      (outside(tx,ty)||isSolidObj(grid.objIdAt(tx,ty))));
}
export function isCreekD1ControlStand(p:Pos,grid:WorldGrid,field:FluidField,bounds:Bounds){
  return atDryWorkStand(p,grid,field,bounds,CONTROL,0);
}
/** Original 502 bench fit stand, with its unchanged dry foot and sight line. */
export function isCreekD1BenchStand(p:Pos,grid:WorldGrid,field:FluidField,bounds:Bounds){
  return atDryWorkStand(p,grid,field,bounds,BENCH,ITEMS.bench);
}
function sameMaterials(a:MaterialAmounts,b:MaterialAmounts) {
  return Object.keys(a).length===Object.keys(b).length&&([106,151,160] as const).every(k=>a[k]===b[k]);
}

/** The original order ID comes from fit, not from whichever lot is held at retry. */
function readRefundRequest(input:unknown):RefundRequest|null {
  try {
    if(input===null||typeof input!=='object'||Array.isArray(input))return null;
    const requestId:unknown=Object.getOwnPropertyDescriptor(input,'requestId')?.value;
    const orderId:unknown=Object.getOwnPropertyDescriptor(input,'orderId')?.value;
    return validId(requestId)&&typeof orderId==='string'&&/^d1:[a-f0-9]{64}$/.test(orderId)?{requestId,orderId}:null;
  }catch{return null;}
}

export function installCreekRepairWorks<S>(options:{
  worldNamespace:'storybook-r2';worldSaveId:string;saveEpoch:string;mapVersion:typeof MAP;registeredPostFixtures?:boolean;
},host:CreekRepairWorksHost<S>){
  const plank=ITEM_BY_ID.get(ITEMS.board), rope=ITEM_BY_ID.get(ITEMS.rope);
  if(options.worldNamespace!=='storybook-r2'||options.mapVersion!==MAP||
    !validId(options.worldSaveId)||!validId(options.saveEpoch)||
    plank?.station!==ITEMS.bench||plank.recipe?.[ITEMS.wood]!==1||plank.output!==2||
    rope?.recipe?.[118]!==2||rope.station!==ITEMS.bench||!ITEM_BY_ID.has(ITEMS.stone)) {
    throw new Error('Formal Creek D1 map or approved recipe mismatch');
  }
  const terrain=buildCreekBayHydraulicTerrain();
  const scope={worldSaveId:options.worldSaveId,saveEpoch:options.saveEpoch,mapVersion:MAP};
  const same=(s:R2Ch01RequestScope)=>s.worldSaveId===scope.worldSaveId&&s.saveEpoch===scope.saveEpoch&&s.mapVersion===MAP;
  const owns=(a:string,x:Owned)=>x.actorId===a&&same(x.scope);
  const actor=(s:S)=>{const a=host.actorOf(s);return validId(a)?a:null;};
  const safeRevision=(x:number)=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
  function held(actor:string) {
    const o=host.ownOrder(actor);
    return o&&owns(actor,o)&&o.phase==='held'&&validId(o.id)&&(o.tie==='rope'||o.tie==='stone')&&
      sameMaterials(o.materials,materialOf(o.tie))?o:null;
  }
  function station(a:string,w:Water,site:'bench'|'control'){
    const body=host.position(a);
    if(!body||body.region!=='creek-bay'||body.mapVersion!==MAP||!same(w.scope))return false;
    return site==='bench'?isCreekD1BenchStand(body.pos,w.grid,w.field,terrain):
      isCreekD1ControlStand(body.pos,w.grid,w.field,terrain);
  }
  function solve(w:Water):HydraulicImage|null {
    if(w.field.width!==terrain.engineSize||w.field.height!==terrain.engineSize)return null;
    // Exclude even harmless-looking world drift outside the one reviewed apron
    // fixture. Never overwrite a new house, altered canal, or another worker.
    const n=terrain.engineSize;
    for(let i=0;i<terrain.cells.length;i++) {
      const x=i%n,y=Math.floor(i/n), t=terrain.cells[i]!;
      const approved=x===BENCH[0]&&y===BENCH[1]?ITEMS.bench:
        options.registeredPostFixtures===true?formalPostFixtureAt(x,y):null;
      const expected=approved===null?t:{...t,obj:approved};
      if(w.grid.cellAt(x,y)!==packTile(expected)||w.grid.poweredAt(x,y)||
        w.grid.isSolidAt(x,y)!==!!w.field.solid[i])return null;
    }
    const input=formalPostTrialInput(w.field,options.registeredPostFixtures===true);
    if(!input)return null;
    const trial=createCreekBayRepairHydraulicTrial({...creekSolverIdentity(scope),mapVersion:MAP,
      mode:'in-process-hydraulics',backend:'memory',
      contentKey:CREEK_BAY_GRAYBOX.contentKey,route:'repair'},input,BENCH);
    if(!trial?.openSource())return null;
    while(trial.phase()==='source-flow')trial.step();
    if(!trial.openTail())return null;
    while(trial.phase()==='tail-flow')trial.step();
    const out=trial.cloneObservedRepair();
    if(!out||out.gates.some((p,i)=>!sameAt(p.at,GATES[i]!)))return null;
    const old=readCreekBayHydraulicGauges(w.field), now=readCreekBayHydraulicGauges(out.field);
    if(now.homes<=old.homes||now.nursery<=old.nursery||now.nest!==old.nest||out.field.total()!==w.field.total())return null;
    if(!formalPostTrialInput(out.field,options.registeredPostFixtures===true))return null;
    return {gates:out.gates.map(g=>({at:g.at,before:packTile(g.before),after:packTile(g.after)})),field:out.field};
  }
  const prepared=(o:BoardOrder):CreekActionEvidence=>({scope,actorId:o.actorId,eventId:o.id,applied:true,
    route:'repair',stage:'prepare',kind:'board-fit',mode:'original'});
  const works=(o:BoardOrder,rev:number):WorkReceipt=>({orderId:o.id,prepare:prepared(o),
    work:{...prepared(o),stage:'work',kind:'board-seated-and-flow'},
    public:{scope,actorId:o.actorId,eventId:o.id,applied:true,route:'repair',action:'minimum-supply-applied',
      priorRevision:rev,revision:rev+1,homesSupplied:true,nurserySupplied:true,nestProtected:true}});
  return Object.freeze({
    fit(session:S,tie:RepairTie,requestId:string){
      const a=actor(session);if(!a||!validId(requestId)||(tie!=='rope'&&tie!=='stone')||!host.ownRepairAccepted(a))return deny('accept-own-d1-first');
      const w=host.currentWater();if(!w||!station(a,w,'bench'))return deny('stand-at-working-502-workbench');
      const existing=held(a);if(existing)return existing.tie===tie?{status:'guide-board-held' as const,orderId:existing.id}:deny('release-existing-boards-first');
      if(w.minimumSupply)return deny('only-currently-unrestored-d1'); // late-maintenance work intentionally not fabricated
      const d=host.sources(a);
      if(!d||!safeRevision(d.stockRevision)||!owns(a,d.harvest)||!owns(a,d.boards)||!validId(d.harvest.eventId)||!validId(d.boards.eventId)||
        d.harvest.kind!=='gather-warm-pine'||d.harvest.applied!==true||d.harvest.naturalObj!==ITEMS.wood||!Number.isSafeInteger(d.harvest.actualGain)||d.harvest.actualGain<1||
        d.boards.kind!=='craft-two-boards'||d.boards.applied!==true||d.boards.stationObj!==ITEMS.bench||!sameAt(d.boards.stationAt,BENCH)||
        d.boards.itemId!==ITEMS.board||d.boards.output!==2||d.boards.logConsumed!==1)return deny('need-owned-real-board-source');
      const token=createHash('sha256').update(JSON.stringify([scope.worldSaveId,scope.saveEpoch,a,requestId])).digest('hex');
      const o={scope,actorId:a,id:'d1:'+token,tie,materials:materialOf(tie),harvestEventId:d.harvest.eventId,
        boardCraftEventId:d.boards.eventId,stockRevision:d.stockRevision};
      try{
        const r=host.reserveToOrder({...o,requestId});
        if(r.status==='rejected')return deny(r.reason);
        const now=held(a);
        return now&&now.id===o.id&&r.order.id===o.id&&now.boardCraftEventId===o.boardCraftEventId&&now.harvestEventId===o.harvestEventId
          ?{status:'guide-board-held' as const,orderId:o.id}:unknown();
      }catch{return unknown();}
    },
    refundUnused(session:S,input:RefundRequest) {
      try {
        const a=actor(session);if(!a)return deny('no-active-owner');
        const request=readRefundRequest(input);
        if(!request)return deny('need-original-guide-board-order');
        const atOwnBench=()=>{
          const w=host.currentWater();
          return !!w&&actor(session)===a&&station(a,w,'bench')&&actor(session)===a;
        };
        if(!atOwnBench())return deny('return-unused-materials-at-workbench');
        const replay=()=>{
          const o=host.readReturnedOrder(a,request.orderId,atOwnBench);
          if(!o)return null;
          if(o.id!==request.orderId||!owns(a,o)||o.phase!=='released'||(o.tie!=='rope'&&o.tie!=='stone')||
             !sameMaterials(o.materials,materialOf(o.tie)))return unknown();
          return {status:'materials-return-already-committed' as const,orderId:o.id,returned:o.materials};
        };
        const prior=replay();
        if(prior)return prior;
        const o=held(a);
        if(!o)return deny('return-unused-materials-at-workbench');
        if(o.id!==request.orderId)return deny('need-original-guide-board-order');
        try{
          const r=host.releaseOrder({order:o,requestId:request.requestId,atOwnBench});
          if(r.status==='rejected')return replay()??deny(r.reason);
          return r.orderId===o.id&&sameMaterials(r.physicalReturn,o.materials)
            ?{status:'materials-returned' as const,returned:r.physicalReturn}:unknown();
        }catch{return replay()??unknown();}
      }catch{return unknown();}
    },
    install(session:S,input:{requestId:string;expectedPublicRevision:number;direction:'south-then-east'}){
      const a=actor(session);if(!a||!input||!validId(input.requestId)||!safeRevision(input.expectedPublicRevision)||
        input.direction!=='south-then-east'||!host.ownRepairAccepted(a)||!host.mayOperatePublicWater(a))return deny('wrong-calibration-or-public-permission');
      const w=host.currentWater();
      if(!w||!station(a,w,'control'))return deny('go-to-dry-upper-gate-control');
      if(w.publicRevision!==input.expectedPublicRevision||w.minimumSupply)return deny('refresh-public-waterwork-no-consumption');
      const o=held(a);if(!o)return deny('need-held-guide-board');
      if(!safeRevision(w.terrainRevision))return deny('incompatible-world-revision');
      const image=solve(w);if(!image)return deny('unsafe-or-incompatible-waterwork-materials-stay-held');
      if(host.currentWater()?.terrainRevision!==w.terrainRevision||host.currentWater()?.publicRevision!==w.publicRevision||
        !host.mayOperatePublicWater(a)||!station(a,w,'control'))return deny('refresh-public-waterwork-no-consumption');
      const expected=works(o,w.publicRevision);
      try{
        const r=host.commitWater({session,actorId:a,order:o,requestId:input.requestId,expectedPublicRevision:w.publicRevision,
          expectedTerrainRevision:w.terrainRevision,image,receipt:expected});
        if(r.status==='rejected')return deny(r.reason);
        const live=host.currentWater(),saved=host.finishedOrder(a);
        if(!live||!same(live.scope)||!live.minimumSupply||live.publicRevision!==expected.public.revision||!saved||
          saved.orderId!==expected.orderId||JSON.stringify(r.receipt)!==JSON.stringify(expected)||
          JSON.stringify(saved)!==JSON.stringify(expected)||held(a)||
          image.gates.some(p=>live.grid.cellAt(...p.at)!==p.after)||
          !image.field.amount.every((v,i)=>live.field.amount[i]===v&&live.field.base[i]===image.field.base[i]))return unknown();
        return {status:'installed-and-flowing' as const,revision:live.publicRevision};
      }catch{return unknown();}
    },
    // Existing C1 consumes only durable records read via the same owner.
    ownCommittedWork(a:string,stage:'prepare'|'work') {
      const complete=host.finishedOrder(a);
      if(complete) {
        const record=stage==='prepare'?complete.prepare:complete.work;
        return owns(a,record)&&record.eventId===complete.orderId?record:null;
      }
      const o=stage==='prepare'?held(a):null;
      return o?prepared(o):null;
    },
  });
}
