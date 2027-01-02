/** One real Supply lane for the consolidated edition. No older file selection,
 * crossing or seat token can enter this port. */
import {createHash,randomUUID} from 'node:crypto';
import {nineDigest,nineRef,parseNineArgs,type NineRoomLifecycleView,type NineRootView,type NineCommand,
  type NinePrepared,type NineLeg,type NineReceipt,type NineReceiptData,type NineLanePort,type NineScope,type NineOffer,
  type NineMoveStage} from '../db/r2_nine_region_contract.ts';
import {emptyDcosBusiness,parseDcosAnyBusinessCommand,parseDcosBusiness,checkDcosBusinessFreight,dcosBusinessParcel}
  from '../db/r2_nine_supply_business_journal.ts';
import {SUPPLY_FREIGHT_EMPTY,parseSupplyFreightJournal,stageSupplyFreightCrossing} from '../db/r2_nine_supply_freight.ts';
import {nineSupplyScope,nineSupplySection,readNineSupplyImage,asNineSupply,nineSupplyRoute,
  type NineSupplyImage} from '../db/r2_nine_supply_view.ts';
import {DCOS_BUSINESS_DECLARATIONS,bindDcosBusinessNative,captureDcosBusinessNative,inspectDcosBusinessNative,
  prepareDcosBusinessWork,listDcosBusinessOffers,projectDcosBusinessLines,advanceDcosBusinessFrame,
  advanceDcosDawnIncumbentFrame,captureDcosDawnIncumbent,advanceDawnCreekOrchardSugarNativeFrame,
  readDawnCreekOrchardSugarNativeBeaverCommand,canSealDcosBusiness} from './r2_nine_supply_business_work.ts';
import {captureDcosOrchardClock,inspectDcosOrchardClock,restoreDcosOrchardClock} from '../sim/r2_nine_supply_native.ts';
import {isCreekOrchardNativeBeaverAction} from '../quests/r2_dawn_creek_orchard_chapter.ts';
import {observePlayerLedger} from '../db/repo.ts';

const sides=['dawn','creek','orchard','ferry','sugar'] as const;
const side=(x:unknown):x is typeof sides[number]=>sides.some(a=>a===x);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const hash=(a:unknown)=>createHash('sha256').update(JSON.stringify(a),'utf8').digest('hex');
const scopeProof=(s:NineScope)=>hash(['nine-supply-lane@1',s.ownerId,s.worldSaveId,s.saveEpoch,s.installation,s.bindingDigest,
  sides.map(x=>s.roomIds[x])]);
const evidence=(kind:string,fields:NineReceiptData['witness']):NineReceiptData=>{
  const witness=parseNineArgs(fields);
  if(!witness)throw Error('Unknown original supply evidence shape');
  return Object.freeze({kind,witness});
};
const frames=(v:NineRoomLifecycleView)=>Object.freeze({
  dawn:v.rooms.dawn.world.frame,creek:v.rooms.creek.world.frame,orchard:v.rooms.orchard.world.frame,
  ferry:v.rooms.ferry.world.frame,sugar:v.rooms.sugar.world.frame});
const ledger=(view:NineRoomLifecycleView,j:NineSupplyImage['business'])=>{
  const a=observePlayerLedger(view.db,view.ownerId),p=j.playerBag;
  return (a.kind==='canonical-empty'||a.kind==='canonical-positive')&&!!a.ledger&&!a.ledger.drift&&a.ledger.counts.size===p.size&&
    a.ledger.total===[...p.values()].reduce((s,n)=>s+n,0)&&[...p].every(([i,n])=>a.ledger.counts.get(i)===n);
};
function hasJourney(v:NineRootView,i:NineSupplyImage,extra?:NineReceipt){
  const c=nineSupplyRoute(v,extra);
  if(!c||v.rooms.dawn.terrainEpochRef!==i.business.body.registry.dawnTerrainEpochRef||!ledger(v,i.business))return false;
  const rooms=Object.freeze({
    dawn:{roomId:v.roomIds.dawn,terrainEpochRef:v.rooms.dawn.terrainEpochRef,frame:v.rooms.dawn.world.frame},
    creek:{roomId:v.roomIds.creek,terrainEpochRef:v.rooms.creek.terrainEpochRef,frame:v.rooms.creek.world.frame},
    orchard:{roomId:v.roomIds.orchard,terrainEpochRef:v.rooms.orchard.terrainEpochRef,frame:v.rooms.orchard.world.frame},
    ferry:{roomId:v.roomIds.ferry,terrainEpochRef:v.rooms.ferry.terrainEpochRef,frame:v.rooms.ferry.world.frame},
    sugar:{roomId:v.roomIds.sugar,terrainEpochRef:v.rooms.sugar.terrainEpochRef,frame:v.rooms.sugar.world.frame}});
  const h=extra?[...v.history,extra]:v.history;
  for(const x of h){
    if(x.lane!=='world'||!x.target||!['west-out','orchard-out','wind-out','kiln-out'].includes(x.op))continue;
    const west=x.op==='west-out',j=i.business,ref=west?j.bookmark.bookmark?.ref:j.chapter?.ref,
      digest=west?j.prior?.digest:j.chapter?.digest,o=x.crossing?.supply?.witness,
      record=j.body.records.find(r=>r.command.ref===ref);
    if(!ref||!digest||!record||o?.scopeProof!==scopeProof(v)||o?.gateRef!==ref||o?.gateDigest!==digest||
       record.cut.visit>x.at.visit||record.cut.visit===x.at.visit&&(west?record.frame>=x.frame:record.frame>x.frame))return false;
  }
  return checkDcosBusinessFreight(i.business,i.freight,{ownerId:v.ownerId,saveEpoch:v.saveEpoch,installation:v.installation,rooms,crossings:c});
}
function hasHistory(v:NineRootView,i:NineSupplyImage){
  const receipts=new Map<string,Readonly<{outer:NineReceipt;data:NineReceiptData}>>();
  for(const h of v.history){
    const d=h.lane==='supply'?h.data:h.lane==='world'&&h.target===null?h.crossing?.supply:null;
    if(!d||d.kind==='supply-terminal-cut')continue;
    const ref=d.witness.supplyRef;
    if(!nineRef(ref)||receipts.has(ref))return false;
    receipts.set(ref,{outer:h,data:d});
  }
  const records=i.business.body.records;
  return receipts.size===records.length&&records.every(r=>{
    const item=receipts.get(r.command.ref),h=item?.outer,d=item?.data,w=d?.witness;
    const hidden=isCreekOrchardNativeBeaverAction(r.command.op);
    return !!h&&!!w&&w.scopeProof===scopeProof(v)&&w.sourceDigest===r.digest&&w.supplyOp===r.command.op&&
      (hidden?(h.lane==='world'&&h.target===null):h.lane==='supply'&&h.op===r.command.op&&h.ref===r.command.ref)&&
      (hidden?Number(w.supplyFrame)===r.frame:h.frame===r.frame)&&w.supplyVisit===r.cut.visit&&
      h.at.visit===r.cut.visit&&h.at.inboundRef===r.cut.inboundRef&&h.at.writerGeneration===r.cut.writerGeneration&&
      h.attemptEpoch===r.command.attemptEpoch;
  });
}

const terminalDawn=new WeakMap<object,string>();
const terminalClock=new WeakMap<object,string>();
function bootRoom(v:NineRoomLifecycleView,raw:string,mode:'install'|'resume'){
  const j=readNineSupplyImage(v,raw);
  if(!j||!v.current()||v.phase!=='active'||(mode==='install'&&j.nativeSeal!==null)||
     (mode==='resume'&&(!j.nativeSeal||!j.clockSeal)))return false;
  if(!side(v.region))return true;
  return asNineSupply(v,j,mode,r=>{
    if(mode==='resume'){
      if(inspectDcosBusinessNative(v.raw,j.business,frames(v))!==j.nativeSeal)return false;
      if(v.region==='orchard'&&(!j.clockSeal||!restoreDcosOrchardClock(r,v.raw,j.clockSeal)))return false;
    }
    return bindDcosBusinessNative(r,v.raw,mode);
  })===true;
}
function captureRoom(v:NineRoomLifecycleView,raw:string){
  const j=readNineSupplyImage(v,raw);
  if(!j||!v.current()||v.phase!=='active')return false;
  if(v.region==='dawn'){
    const a=asNineSupply(v,j,'capture',r=>captureDcosDawnIncumbent(r,v.raw));
    if(!a)return false;
    terminalDawn.set(v.raw,a);
  }else if(v.region==='orchard'){
    const a=asNineSupply(v,j,'capture',r=>captureDcosOrchardClock(r,v.raw));
    if(!a)return false;
    terminalClock.set(v.raw,a);
  }
  return v.current();
}
function summarize(v:NineRootView,i:NineSupplyImage,r:NineSupplyImage['business']['body']['records'][number],summary:string):NineReceiptData{
  const op=r.command.op,j=i.business,f=i.freight;
  if(op==='read-k-receipt'){
    return evidence('supply-return-note',{scopeProof:scopeProof(v),supplyRef:r.command.ref,sourceDigest:r.digest,
      supplyVisit:r.cut.visit,supplyFrame:r.frame,supplyOp:op,summary,batchId:f.batchId,receivedRef:j.sugar.received,
      returnNoteRef:j.returnRead});
  }
  return evidence('supply-original-local-work',{scopeProof:scopeProof(v),supplyRef:r.command.ref,sourceDigest:r.digest,
    supplyVisit:r.cut.visit,supplyFrame:r.frame,supplyOp:op,batchId:f.batchId,summary});
}
function prepare(v:NineRootView,section:string,c:NineCommand,system=false):NinePrepared|null{
  const i=readNineSupplyImage(v,section),attemptEpoch=v.attemptEpoch;
  if(!i||v.phase!=='active'||!nineRef(attemptEpoch)||!v.current()||
     (!system&&(!hasJourney(v,i)||!hasHistory(v,i)))||Object.hasOwn(c.args,'op')||
     Object.hasOwn(c.args,'ref')||Object.hasOwn(c.args,'attemptEpoch'))return null;
  const cmd=parseDcosAnyBusinessCommand({op:c.op,ref:c.ref,attemptEpoch,...c.args});
  if(!cmd||isCreekOrchardNativeBeaverAction(cmd.op)!==system)return null;
  const u=asNineSupply(v,i,'chapter',r=>prepareDcosBusinessWork(r,v.raw,cmd));
  if(!u)return null;
  const business=parseDcosBusiness(nineSupplyScope(v),u.next),freightRaw=u.freight?.next??i.freightRaw,
    freight=parseSupplyFreightJournal(freightRaw),last=business?.body.records.at(-1);
  if(!business||!freight||!last||last.command.ref!==cmd.ref||!v.current())
    throw Error('Original supply stage has no exact proposed business/freight cut');
  const result=Object.freeze({...i,business,freight,freightRaw}), data=summarize(v,result,last,u.receipt?.summary??'');
  return Object.freeze({next:nineSupplySection(business.raw,freightRaw,i.nativeSeal,i.clockSeal),
    receipt:data,commit(after){return asNineSupply(after,result,'chapter-read',r=>u.settle(r,'committed'))===true;},
    rollback(before){return !!before&&asNineSupply(before,i,'chapter-read',r=>u.settle(r,'rolled-back'))===true;}});
}

function allows(v:NineRootView,i:NineSupplyImage,leg:NineLeg){
  if(!v.current()||v.region!==leg.from)return false;
  const j=i.business,f=i.freight,h=v.history;
  switch(leg.id){
    case 'west-out':return !!j.prior&&!!j.bookmark.bookmark&&v.frame>j.bookmark.bookmark.frame;
    case 'orchard-out':case 'wind-out':case 'kiln-out':return !!j.chapter;
    case 'board-k':return f.phase==='loaded'&&!!f.source&&v.inboundSeam==='orchard-out';
    case 'land-north':return f.phase==='outbound'&&v.inboundSeam==='board-k';
    case 'board-north':return j.sugar.held!=='carrier'&&f.events.some(e=>e.action==='unload'&&e.visit===v.visit)&&v.inboundSeam==='land-north';
    case 'land-k':return v.inboundSeam==='board-north';
    case 'orchard-back':return f.phase!=='loaded';
    default:return true;
  }
}
function cross(from:NineRootView,to:NineRootView,section:string,leg:NineLeg,draft:NineReceipt):NinePrepared|undefined|null{
  const i=readNineSupplyImage(from,section);
  if(!i||!allows(from,i,leg)||!hasJourney(from,i)||!hasHistory(from,i)||
     !to.current()||draft.lane!=='world'||draft.op!==leg.id||draft.at.visit!==from.visit||
     draft.target?.visit!==to.visit||draft.target.inboundRef!==draft.ref||draft.target.region!==leg.to||
     from.terrainEpochRef!==draft.terrainEpochRef||to.terrainEpochRef!==draft.targetTerrainEpochRef)return null;
  const j=i.business, carrying=leg.id==='board-k'||leg.id==='land-north';
  if(!carrying&&leg.id!=='west-out'&&leg.id!=='orchard-out'&&leg.id!=='wind-out'&&leg.id!=='kiln-out')return undefined;
  const source=dcosBusinessParcel(j),basis=leg.id==='west-out'?j.prior:j.chapter;
  if(carrying&&(!source||!same(source,i.freight.source)))return null;
  const receipt=carrying&&source?evidence('supply-physical-freight-crossing',{scopeProof:scopeProof(from),
      parcelRef:source.ref,parcelDigest:source.digest,batchId:i.freight.batchId}):
    evidence('supply-chapter-gated-crossing',{scopeProof:scopeProof(from),
      gateRef:leg.id==='west-out'?j.bookmark.bookmark?.ref??null:j.chapter?.ref??null,gateDigest:basis?.digest??null});
  const r=Object.freeze({...draft,crossing:Object.freeze({...draft.crossing,supply:receipt})});
  const route=nineSupplyRoute(to,r);
  const cargo=carrying&&route?stageSupplyFreightCrossing(i.freight,route.receipts.at(-1)!):null;
  if(carrying&&!cargo)return null;
  const next=nineSupplySection(j.raw,cargo?.next??i.freightRaw,i.nativeSeal,i.clockSeal);
  return Object.freeze({next,receipt,commit(after){const q=readNineSupplyImage(after,next);return !!q&&after.current()&&
      hasJourney(after,q)&&hasHistory(after,q);},
    rollback(before){return !!before&&before.current()&&hasJourney(before,i);}});
}
function around(v:NineRootView,section:string,advance:()=>NineMoveStage|null):NineMoveStage|null{
  const j=readNineSupplyImage(v,section);
  if(!j||!v.current()||v.phase!=='active'||v.operation!=='move')return null;
  if(v.region!=='dawn'&&v.region!=='creek'&&v.region!=='orchard'&&v.region!=='sugar')return advance();
  const staged:{value:NineMoveStage|null}={value:null};
  const world=()=>{staged.value=advance();return staged.value!==null;};
  const ok=asNineSupply(v,j,'move',r=>v.region==='dawn'?advanceDcosDawnIncumbentFrame(r,v.raw,world):
    v.region==='creek'?advanceDawnCreekOrchardSugarNativeFrame(r,v.raw,v.world,world):advanceDcosBusinessFrame(r,v.raw,world));
  if(!ok&&staged.value)throw Error('Original supply move cannot be confirmed after native advance');
  return ok?staged.value:null;
}
function prepareStep(from:NineRootView,to:NineRootView,section:string,draft:NineReceipt):NinePrepared|undefined|null{
  if(to.region!=='creek')return undefined;
  const i=readNineSupplyImage(to,section);
  if(!i||from.visit!==to.visit||to.frame!==from.frame+1||!to.current()||draft.lane!=='world'||draft.target!==null)return null;
  if(to.inboundSeam!=='west-out')return undefined;
  const result=asNineSupply(to,i,'chapter',r=>readDawnCreekOrchardSugarNativeBeaverCommand(r,to.raw,'active'));
  if(!result)return null;
  if(result.status==='none')return undefined;
  return prepare(to,section,{ref:result.command.ref,op:result.command.action,args:{}},true);
}
function offers(v:NineRootView,section:string):readonly NineOffer[]{
  const j=readNineSupplyImage(v,section);
  if(!j||!v.current()||!hasJourney(v,j)||!hasHistory(v,j))return Object.freeze([]);
  const o=asNineSupply(v,j,v.phase==='active'?'chapter':'chapter-read',r=>listDcosBusinessOffers(r,v.raw,v.phase))??[];
  return Object.freeze(o.flatMap(({op,...fields})=>{
    if(op==='report-at-office')return [false,true].flatMap(aWet=>[false,true].map(bWet=>Object.freeze({op,args:Object.freeze({aWet,bWet})})));
    const args=parseNineArgs(fields);
    return args?[Object.freeze({op,args})]:[];
  }));
}
export function nineSupplyGuide(v:NineRootView,section:string):readonly string[]{
  const j=readNineSupplyImage(v,section);
  return !!j&&v.current()&&side(v.region)&&hasJourney(v,j)&&hasHistory(v,j)?
    projectDcosBusinessLines(j.business,v.region):Object.freeze([]);
}

export const nineSupplyLane:NineLanePort=Object.freeze({
  lane:'supply',declarations:DCOS_BUSINESS_DECLARATIONS,
  initial(scope,rooms){
    const dispatch=randomUUID();let relay=randomUUID();
    while(relay===dispatch)relay=randomUUID();
    const b=emptyDcosBusiness(nineSupplyScope(scope),{dawnTerrainEpochRef:rooms.dawn.terrainEpochRef,dispatch,relay});
    if(!b)throw Error('No exact nine-region Supply installation scope');
    return nineSupplySection(b,SUPPLY_FREIGHT_EMPTY,null,null);
  },
  validate(section,scope){return readNineSupplyImage(scope,section)!==null;},
  installRoom(v,s){return bootRoom(v,s,'install');},resumeRoom(v,s){return bootRoom(v,s,'resume');},
  captureRoom,aroundStep:around,prepareStep,offers,guide:nineSupplyGuide,
  allowCross(v,s,leg){const i=readNineSupplyImage(v,s);return !!i&&allows(v,i,leg);},
  prepareCross:cross,prepare:(v,s,c)=>prepare(v,s,c),
  validateWorld(v,s){
    const i=readNineSupplyImage(v,s);
    return !!i&&v.current()&&hasJourney(v,i)&&hasHistory(v,i)&&
      asNineSupply(v,i,'pin',r=>canSealDcosBusiness(r,v.raw))===true;
  },
  capture(v,s){
    const i=readNineSupplyImage(v,s),d=terminalDawn.get(v.raw),clock=terminalClock.get(v.raw);
    terminalDawn.delete(v.raw);terminalClock.delete(v.raw);
    if(!i||!d||!clock||!v.current()||!hasJourney(v,i)||!hasHistory(v,i)||
       !inspectDcosOrchardClock(v.raw,v.roomIds.orchard,v.rooms.orchard.world.frame,clock))return null;
    const native=asNineSupply(v,i,'capture',r=>captureDcosBusinessNative(r,v.raw,d));
    if(!native)return null;
    return Object.freeze({next:nineSupplySection(i.business.raw,i.freightRaw,native,clock),
      receipt:evidence('supply-terminal-cut',{scopeProof:scopeProof(v),nativeDigest:hash(native),clockDigest:hash(clock)}),
      commit(after){return after.current()&&inspectDcosBusinessNative(after.raw,i.business,frames(after))===native;},
      rollback(){return false;}});
  },
});

/** Projection only. Call with the actual verified File's history;
 * possession of arbitrary JSON cannot award or perform any action. */
export function readNineSupplyHandoff(scope:NineScope,history:readonly NineReceipt[]){
  const file=scopeProof(scope);
  const last=history.find(r=>r.lane==='supply'&&r.op==='read-k-receipt'&&r.data.kind==='supply-return-note');
  if(!last)return null;
  const w=last.data.witness,b=w.batchId,received=w.receivedRef,returned=w.returnNoteRef;
  if(w.scopeProof!==file||!nineDigest(b)||!nineRef(received)||!nineRef(returned)||returned!==last.ref||
     !nineDigest(w.sourceDigest)||last.at.region!=='orchard'||last.at.inboundSeam!=='land-k')return null;
  const crossAt=(op:string)=>history.findIndex(r=>r.lane==='world'&&r.op===op&&r.crossing?.supply?.witness.scopeProof===file&&
    r.crossing?.supply?.witness.batchId===b);
  const action=(r:NineReceipt,op:string)=>r.lane==='supply'&&r.op===op&&r.data.witness.scopeProof===file&&
    r.data.witness.batchId===b;
  const actionAt=(op:string)=>history.findIndex(r=>action(r,op));
  const board=crossAt('board-k'),load=history.slice(0,Math.max(0,board)).findLastIndex(r=>action(r,'load')||action(r,'cancel-load')),
    land=crossAt('land-north'),unload=actionAt('unload'),bake=actionAt('bake'),
    got=actionAt('receive'),back=history.findIndex(r=>r.lane==='world'&&r.op==='land-k'&&r.ref===last.at.inboundRef),done=history.indexOf(last);
  return load>=0&&history[load]?.op==='load'&&load<board&&board<land&&land<unload&&unload<bake&&bake<got&&got<back&&back<done&&history[got]?.ref===received?
    Object.freeze({ref:last.ref,digest:w.sourceDigest,batchId:b,receivedRef:received,returnNoteRef:returned}):null;
}
