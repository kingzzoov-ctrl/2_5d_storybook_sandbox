import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createR2OrchardSugarPassage, createR2SugarFirstCarryChapter, SUGAR_FIRST_RETURN_NOTE,
  type R2SugarFirstCarryOptions, type R2OrchardSugarPassageOptions,
} from '../server/src/sim/r2_orchard_sugar_passage.ts';
import { ORCHARD_NODES as n, ORCHARD_ROADS as o } from '../server/src/world/chapters/orchard_valley_scene.ts';
import { SHOAL_NODES as b, SHOAL_ROADS as s } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';

const opts:R2SugarFirstCarryOptions = {
  mode:'in-process-r2-sugar-first-carry@1',backend:'memory',contentKey:'storybook-r2-preview@1',
  orchardMap:'orchard-valley-first-mill@1',sugarMap:'sugar-tide-shoal-dry-carry@1',
  worldSaveId:'sugar-first-carry-816',saveEpoch:'e1',authorizedActors:['worker','late'],
};
type Member=ReturnType<typeof createR2SugarFirstCarryChapter>[number];
type Visit=ReturnType<Member['current']>;
type Orchard=Extract<Visit,{area:'orchard-valley'}>;
type Sugar=Extract<Visit,{area:'sugar-tide-shoal'}>;
type Walker={
  view():{status:string;position?:{x:number;y:number;z:number}|null};
  move(dx:number,dy:number):{status:string};
};
type Cell=readonly [number,number];
const back=(r:readonly Cell[])=>[...r].reverse();
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const empty={status:'custody',depositedLots:0,flourInEscrow:0,disposition:'depositing',discarded:null} as const;
const nativeReceipt={status:'private-transfer-rehearsal',key:'orchard-valley:sugar-transfer-rehearsal'} as const;
function feet(v:Walker){
  const r=v.view();if(r.status!=='view'||!r.position)throw Error('Missing active authorized body');return r.position;
}
function walk(v:Walker,...road:Cell[]){
  for(const [cx,cy] of road){
    const tx=cx+.5,ty=cy+.5;
    for(let i=0;i<340;i++){
      const {x,y}=feet(v);if(x===tx&&y===ty)break;
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x)),dy=dx?0:Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y));
      if(v.move(dx,dy).status!=='moved')throw Error('Actual authored path blocked at '+[x,y]+' toward '+[tx,ty]);
    }
    eq(feet(v),{x:tx,y:ty,z:0});
  }
}
function orchard(m:Member):Orchard {const v=m.current();if(v.area!=='orchard-valley')throw Error('No active orchard');return v;}
function sugar(m:Member):Sugar {const v=m.current();if(v.area!=='sugar-tide-shoal')throw Error('No active Sugar');return v;}
function ticket(v:Visit){
  const t=v.prepare();if(t.status!=='ready')throw Error('Scoped feet cannot cross: '+t.reason);return t;
}
function cross(v:Visit,to:Visit['area']){
  const t=ticket(v);eq(t.cross(),{status:'crossed',destination:to});return t;
}
function stock(v:Orchard, fromFerry=false) {
  if(fromFerry) walk(v,n.farm,[18,16],n.drying);
  else walk(v,n.drying);
  eq(v.observeTerrace('dry-deck').status,'observed');
  walk(v,[20,16],n.floodedEdge);
  eq(v.observeTerrace('closed-low-terrace').status,'observed');
  walk(v,[20,16],[18,16],n.farm);
  for(const [index,mill] of (['east','west'] as const).entries()) {
    const lot=v.takeBatch(mill);
    if(lot.status!=='checked-out')throw Error('No own charged grain at farm');
    eq([lot.trial.grain,lot.trial.flour],[2,0]);
    if(mill==='east')walk(v,[26,10],n.east);
    else walk(v,[18,16],n.drying,n.west);
    eq(v.mill(mill,'load').status,'trial-operation');
    eq(v.mill(mill,'turn').status,'trial-operation');
    const one=v.mill(mill,'weigh');
    if(one.status!=='trial-operation')throw Error('Must physically weigh assigned own flour');
    eq([one.trial.grain,one.trial.flour],[0,1]);
    if(mill==='east')walk(v,[26,10],n.ferry);
    else walk(v,n.drying,[18,16],n.farm,n.ferry);
    eq(v.deposit(),{status:'transfer-lot-deposited',deposited:index+1});
    if(index===0)walk(v,n.farm);
  }
}
function sample(v:Sugar){
  walk(v,...s.approach,...s.gauge.slice(1));
  const gauge=v.readShore();
  if(gauge.status!=='checked-training-gauge')throw Error('No own actual wet sample');
  eq(gauge.standingWater,260);
  walk(v,...back(s.gauge).slice(1),...back(s.approach).slice(1));
}
function toast(v:Sugar) {
  const k=v.takeBatch();
  if(k.status!=='borrowed-practice-lot')throw Error('No actual own pair from escrow');
  eq([k.batch.flour,k.batch.toast],[2,0]);
  walk(v,...s.approach,...s.oven.slice(1));
  const g=v.bake();
  if(g.status!=='recipe-resealed')throw Error('Oven did not actually consume flour');
  eq([g.batch.flour,g.batch.toast],[0,1]);
}
function backFromReceive(v:Sugar, route:'shade'|'backup'){
  walk(v,...back(route==='shade'?s.shadeDelivery:s.backupDelivery),
    ...back(s[route]).slice(1),...back(s.oven).slice(1),...back(s.approach).slice(1),...back(s.orchardQuay).slice(1));
}
function note(v:Orchard, route:'shade'|'backup'){
  const file=v.fileSugarReturn();
  if(file.status!=='own-sugar-carry-note')throw Error('No personal return note from actual accepted shipment');
  eq(file.note.key,SUGAR_FIRST_RETURN_NOTE);
  eq(file.note.route,route);
  eq(file.note.standingWater,260);
  eq(file.note.source,'two-own-milled-escrow-lots');
  eq(file.note.acceptedLocalToast,1);
  ok(!Object.hasOwn(file.note,'receipt')&&!Object.hasOwn(file.note,'reward')&&!Object.hasOwn(file.note,'publicRev'));
  return file.note;
}

test('FND816-1 true Orchard pair, physical shade choice, checked local acceptance and return to the original clerk',()=>{
  const roster=createR2SugarFirstCarryChapter(opts),m=roster[0]!,other=orchard(roster[1]!);
  const old=orchard(m);stock(old);
  eq(old.fileSugarReturn(),deny('missing-own-return-letter'));
  const departure=cross(old,'sugar-tide-shoal'), bay=sugar(m);
  eq(old.fileSugarReturn(),deny('stale-visit'));
  eq(bay.carryNotice(),deny('out-of-reach'));
  walk(bay,...s.orchardQuay);
  eq(bay.carryNotice().status,'posted-carry-case');
  eq(bay.chooseCarryRoute('shade'),deny('read-own-shore-first'));
  eq(bay.takeBatch(),deny('choose-own-carry-route'));
  sample(bay);
  eq(bay.chooseCarryRoute('shade').status,'own-carry-route-chosen');
  toast(bay);
  eq(bay.receive(),deny('need-oven-and-checkpoint'));
  walk(bay,...s.backup);
  eq(bay.checkSeal('backup'),deny('wrong-own-carry-route'));
  walk(bay,...back(s.backup),...s.shade.slice(1));
  const seal=bay.checkSeal('shade');
  if(seal.status!=='checked-dry-seal')throw Error('Own shade shelter not checked');
  eq(seal.marker,'阴棚·方格封签');
  eq(bay.receive(),deny('out-of-reach'));
  walk(bay,...s.shadeDelivery);
  eq(bay.receive(),nativeReceipt);
  eq(bay.receive(),nativeReceipt);
  eq(other.custody(),empty);
  backFromReceive(bay,'shade');
  const cancelled=ticket(bay);
  eq(cancelled.cancel(),{status:'cancelled'});
  eq(cancelled.cross(),deny('cancelled'));
  eq(old.fileSugarReturn(),deny('stale-visit'));
  cross(bay,'orchard-valley');
  const home=orchard(m);
  eq(departure.cross(),{status:'crossed',destination:'sugar-tide-shoal'});
  eq(feet(home),{x:34.5,y:10.5,z:0});
  walk(home,n.farm);
  eq(home.fileSugarReturn(),deny('out-of-reach'));
  walk(home,n.ferry);
  const own=note(home,'shade');
  eq(own.marker,seal.marker);
  ok(note(home,'shade')===own);
  eq(bay.readTransfer(),deny('stale-visit'));
});

test('FND816-2 late visitor sees the notice and chooses the other real dry route, never borrowing a neighbour’s receipt or choice',()=>{
  const [a,late]=createR2SugarFirstCarryChapter(opts), first=orchard(a!), b0=orchard(late!);
  stock(first);cross(first,'sugar-tide-shoal');
  const a1=sugar(a!);walk(a1,...s.orchardQuay);sample(a1);eq(a1.chooseCarryRoute('shade').status,'own-carry-route-chosen');
  toast(a1);walk(a1,...s.shade);eq(a1.checkSeal('shade').status,'checked-dry-seal');
  walk(a1,...s.shadeDelivery);eq(a1.receive(),nativeReceipt);
  walk(b0,...o.highOutbound);cross(b0,'sugar-tide-shoal');
  const b1=sugar(late!);walk(b1,...s.orchardQuay);sample(b1);
  eq(b1.chooseCarryRoute('backup').status,'own-carry-route-chosen');
  eq(b1.custody(),empty);
  eq(Reflect.apply(b1.takeBatch,a1,[{actor:'worker',receipt:nativeReceipt}]),deny('awaiting-complete-pair'));
  eq(b1.receive(),deny('no-own-lot'));
  walk(b1,...back(s.orchardQuay));cross(b1,'orchard-valley');
  const b2=orchard(late!);eq(b2.fileSugarReturn(),deny('missing-own-return-letter'));
  stock(b2,true);cross(b2,'sugar-tide-shoal');
  const b3=sugar(late!);walk(b3,...s.orchardQuay);
  toast(b3); // their real earlier water reading and south choice were kept
  walk(b3,...s.backup);eq(b3.checkSeal('backup').status,'checked-dry-seal');
  walk(b3,...s.backupDelivery);eq(b3.receive(),nativeReceipt);
  backFromReceive(b3,'backup');cross(b3,'orchard-valley');
  const lateNote=note(orchard(late!),'backup');
  eq(lateNote.marker,'干岸·双环封签');
  backFromReceive(a1,'shade');cross(a1,'orchard-valley');
  const own=note(orchard(a!),'shade');
  ok(own!==lateNote&&own.line!==lateNote.line);
  const fresh=orchard(createR2SugarFirstCarryChapter({...opts,saveEpoch:'fresh'}).find(x=>x.actorId==='late')!);
  walk(fresh,...o.highOutbound);eq(fresh.fileSugarReturn(),deny('missing-own-return-letter'));
});

test('FND816-3 dry withdrawal permits a truthful choice change, wet loss stays a real discard and never awards a letter',()=>{
  const m=createR2SugarFirstCarryChapter(opts)[0]!, valley=orchard(m);
  stock(valley);cross(valley,'sugar-tide-shoal');
  const bay=sugar(m);walk(bay,...s.orchardQuay);sample(bay);
  eq(bay.chooseCarryRoute('shade').status,'own-carry-route-chosen');
  eq(bay.takeBatch().status,'borrowed-practice-lot');
  eq(bay.returnBatch().status,'returned-practice-lot');
  const returned=bay.custody();
  ok(returned.status==='custody'&&returned.flourInEscrow===2);
  eq(bay.chooseCarryRoute('backup').status,'own-carry-route-chosen');
  toast(bay);
  walk(bay,...s.backup);eq(bay.checkSeal('backup').status,'checked-dry-seal');
  walk(bay,...back(s.backup),...s.wetTest.slice(1));
  eq(bay.receive(),deny('wet-seal'));
  eq(bay.readTransfer(),deny('no-own-transfer'));
  walk(bay,...back(s.wetTest).slice(1),...back(s.oven).slice(1),...back(s.approach).slice(1));
  eq(bay.chooseCarryRoute('shade'),deny('own-seal-already-checked'));
  eq(bay.returnBatch().status,'returned-practice-lot');
  eq(bay.custody(),{status:'custody',depositedLots:2,flourInEscrow:0,disposition:'discarded',discarded:{item:602,count:1}});
  walk(bay,...back(s.orchardQuay));cross(bay,'orchard-valley');
  eq(orchard(m).fileSugarReturn(),deny('missing-own-return-letter'));
});

test('FND816-4 explicit authoring only; former passage needs no new chapter, and no arbitrary return claim fields are accepted',()=>{
  const original:R2OrchardSugarPassageOptions={...opts,mode:'in-process-orchard-sugar-passage@1'};
  const old=createR2OrchardSugarPassage(original)[0]!, v=old.current();
  if(v.area!=='orchard-valley')throw Error('Changed original entry');
  ok(!Object.hasOwn(v,'fileSugarReturn'));
  walk(v,...o.highOutbound);
  const t=v.prepare();if(t.status!=='ready')throw Error('Legacy ferry denied');
  eq(t.cross(),{status:'crossed',destination:'sugar-tide-shoal'});
  const c=old.current();
  if(c.area!=='sugar-tide-shoal')throw Error('Legacy Sugar region not active');
  for(const name of ['carryNotice','chooseCarryRoute','fileSugarReturn'])ok(!Object.hasOwn(c,name));
  for(const [ctor,bad] of [
    [createR2OrchardSugarPassage,opts],
    [createR2SugarFirstCarryChapter,original],
    [createR2SugarFirstCarryChapter,{...opts,ownReceipt:'fake',position:[34,10]}],
    [createR2SugarFirstCarryChapter,{...opts,backend:'db'}],
  ] as const){
    let reject=false;try{Reflect.apply(ctor,null,[bad]);}catch{reject=true;}
    ok(reject);
  }
});
report('WS-FND-816');
