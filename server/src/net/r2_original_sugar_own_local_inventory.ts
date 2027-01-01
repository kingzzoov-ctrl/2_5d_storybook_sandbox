import {readSugarOwnLocalRoot,type SugarOwnLocalRoot} from '../db/r2_original_sugar_own_local_private_file.ts';
import type {SqlConnection} from '../db/driver.sqlite.ts';
import {observePlayerLedger,savePlayerLedgers} from '../db/repo.ts';
import {sugarDigest,sugarOwnSlots,type SugarOwnJournal,type SugarOwnSlotImage} from '../db/r2_original_sugar_own_local_journal.ts';
import {SUGAR_OWN_LOCAL_SLOTS_TABLE as TABLE} from '../db/r2_original_sugar_own_local_schema.ts';
import {isSugarLocalPublicAction,sugarOwnedCounts,type SugarLocalAction} from '../quests/r2_original_sugar_own_local.ts';
import {SUGAR_SITES} from '../world/r2_sugar_own_local_layout.ts';
import {observeSugarOwnFoot} from '../world/r2_sugar_own_local_footing.ts';

const IDS=[123,163,602] as const;
const deny=():never=>{throw Error('Sugar native bag or slot transition unproved');};
const bag=(j:SugarOwnJournal)=>{
  const count=sugarOwnedCounts(j.state);
  return new Map<number,number>(IDS.flatMap((id,i)=>count[i]!?[[id,count[i]!] as const]:[]));
};
const equal=(a:ReadonlyMap<number,number>,b:ReadonlyMap<number,number>)=>a.size===b.size&&[...a].every(([id,n])=>b.get(id)===n);
const total=(b:ReadonlyMap<number,number>)=>[...b.values()].reduce((sum,n)=>sum+n,0);
export function readSugarOwnBagCut(raw:SqlConnection,j:SugarOwnJournal){
  try{
    const row=raw.get('SELECT inventory_json FROM main.users WHERE id=?',[j.state.scope.ownerId]),expected=bag(j);
    if(!row||typeof row.inventory_json!=='string'||row.inventory_json.length>131072)return null;
    const actual=JSON.parse(row.inventory_json);
    if(!actual||Object.getPrototypeOf(actual)!==Object.prototype)return null;
    const entries=Object.entries(actual).filter(([k])=>/^[1-9][0-9]*$/.test(k));
    if(entries.length!==expected.size||!entries.every(([k,n])=>n===expected.get(Number(k)))||actual.$total!==total(expected))return null;
    return row.inventory_json;
  }catch{return null;}
}
const meta=(value:string)=>JSON.stringify(Object.entries(JSON.parse(value)).filter(([k])=>k!=='$total'&&!/^[1-9][0-9]*$/.test(k)));
type Permit=Readonly<{raw:SqlConnection;action:SugarLocalAction;phase:'idle'|'active';before:ReadonlyMap<number,number>;after:ReadonlyMap<number,number>}>;
const permits=new WeakMap<SugarOwnLocalRoot,Permit>();
export function ownsSugarOwnLocalBagTurn(root:SugarOwnLocalRoot,raw:SqlConnection,before:ReadonlyMap<number,number>,after:ReadonlyMap<number,number>,
  action:SugarLocalAction,phase:'idle'|'active'){
  const p=permits.get(root),r=readSugarOwnLocalRoot(root,raw,phase);
  return !!p&&!!r&&r.current()&&r.operation==='chapter'&&p.raw===raw&&p.before===before&&p.after===after&&p.action===action&&p.phase===phase;
}
function withPermit<T>(root:SugarOwnLocalRoot,p:Permit,f:()=>T):T{
  if(permits.has(root))return deny();
  permits.set(root,p);try{return f();}finally{permits.delete(root);}
}
type BagStage=Readonly<{before:ReadonlyMap<number,number>;after:ReadonlyMap<number,number>;bytes:string;action:SugarLocalAction}>;
export function stageSugarOwnBag(root:SugarOwnLocalRoot,raw:SqlConnection,next:SugarOwnJournal,action:SugarLocalAction):BagStage|null{
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='chapter')return deny();
  const before=bag(r.chapterImage),after=bag(next);
  if(equal(before,after))return null;
  if(!isSugarLocalPublicAction(action))return deny();
  const old=readSugarOwnBagCut(raw,r.chapterImage),saved=observePlayerLedger(r.db,r.ownerId);
  const actual=r.room.observeSugarOwnLocalBag(root,r.world);
  if(!old||!actual||!equal(actual,before)||!saved.ledger||!(saved.kind==='canonical-empty'||saved.kind==='canonical-positive')||
    !equal(saved.ledger.counts,before)||saved.ledger.total!==total(before)||total(after)>4||!r.current())return deny();
  const canStage=withPermit(root,{raw,action,phase:'active',before,after},()=>
    r.room.stageSugarOwnLocalBagSources(root,r.world,before,after,action));
  if(!canStage||!r.current()||readSugarOwnBagCut(raw,r.chapterImage)!==old)return deny();
  const report=savePlayerLedgers(r.db,new Map([[r.ownerId,{...saved.ledger,counts:after,total:total(after)}]]),r.nowMs);
  const nextBytes=readSugarOwnBagCut(raw,next),found=observePlayerLedger(r.db,r.ownerId);
  if(report.saved!==1||report.rows!==1||report.skipped!==0||report.dropped!==0||!nextBytes||nextBytes===old||
    meta(nextBytes)!==meta(old)||!found.ledger||!equal(found.ledger.counts,after)||found.ledger.total!==total(after)||!r.current())return deny();
  return Object.freeze({before,after,bytes:nextBytes,action});
}
export function publishSugarOwnBag(root:SugarOwnLocalRoot,raw:SqlConnection,stage:BagStage|null){
  const r=readSugarOwnLocalRoot(root,raw,'idle');
  if(!r||r.operation!=='chapter')return false;
  if(!stage)return readSugarOwnBagCut(raw,r.chapterImage)!==null;
  if(readSugarOwnBagCut(raw,r.chapterImage)!==stage.bytes)return false;
  const {before,after,action}=stage;
  if(!isSugarLocalPublicAction(action))return false;
  return withPermit(root,{raw,action,phase:'idle',before,after},()=>
    r.room.publishSugarOwnLocalBag(root,r.world,before,after,action)&&r.current());
}
function readExactSlots(raw:SqlConnection,j:SugarOwnJournal){
  const actual=raw.all('SELECT slot,kind,source_ref,revision,lot_ref,item_id,quantity FROM main.'+TABLE+' ORDER BY slot',[]);
  const e=sugarOwnSlots(j);
  if(actual.length!==3||!e.every((x,i)=>{
    const r=actual[i]!;
    return r.slot===x.slot&&r.kind===x.kind&&r.source_ref===x.sourceRef&&r.revision===x.revision&&r.lot_ref===x.lot&&
      r.item_id===(x.lot===null?null:602)&&r.quantity===(x.lot===null?0:1);
  }))return null;
  return e;
}
export function readSugarOwnSlotsCut(raw:SqlConnection,j:SugarOwnJournal){
  const a=readExactSlots(raw,j);return a?sugarDigest(['sugar-own-native-slots@1',a]):null;
}
export function installSugarOwnSlots(root:SugarOwnLocalRoot,raw:SqlConnection){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='install'||r.chapterImage.state.seq!==0)return deny();
  for(const s of sugarOwnSlots(r.chapterImage)){
    if(raw.run('INSERT INTO main.'+TABLE+' (slot,kind,source_ref,revision,lot_ref,item_id,quantity) VALUES(?,?,?,0,NULL,NULL,0)',
      [s.slot,s.kind,s.sourceRef]).changes!==1)return deny();
  }
  return readSugarOwnSlotsCut(raw,r.chapterImage)??deny();
}
function fixtureSlot(i:SugarOwnSlotImage){
  return i.kind==='north'?SUGAR_SITES.shade:i.kind==='south'?SUGAR_SITES.backup:SUGAR_SITES.receive;
}
export function stageSugarOwnSlots(root:SugarOwnLocalRoot,raw:SqlConnection,next:SugarOwnJournal,action:SugarLocalAction){
  const r=readSugarOwnLocalRoot(root,raw,'active');
  if(!r||r.operation!=='chapter'||!r.current())return deny();
  const prior=readExactSlots(raw,r.chapterImage),after=sugarOwnSlots(next);
  if(!prior)return deny();
  const changes=after.filter((now,i)=>now.revision!==prior[i]!.revision||now.lot!==prior[i]!.lot);
  const changeExpected=action==='park'||action==='retrieve'||action==='receive';
  if(changes.length!==(changeExpected?1:0))return deny();
  for(const s of changes){
    const e=prior[s.slot-1]!,fixture=fixtureSlot(s),t=observeSugarOwnFoot(r.world,...fixture.cell);
    if(!t||t.t.obj!==fixture.obj||s.revision!==e.revision+1||s.sourceRef!==e.sourceRef||
      (action==='retrieve'?(s.lot!==null||e.lot!==next.state.lot):(s.lot!==next.state.lot||e.lot!==null)))return deny();
    if(raw.run('UPDATE main.'+TABLE+' SET revision=?,lot_ref=?,item_id=?,quantity=? WHERE slot=? AND kind=? AND source_ref=? '+
      'AND revision=? AND lot_ref IS ? AND item_id IS ? AND quantity=?',
      [s.revision,s.lot,s.lot===null?null:602,s.lot===null?0:1,s.slot,s.kind,s.sourceRef,e.revision,e.lot,e.lot===null?null:602,e.lot===null?0:1]).changes!==1)
      return deny();
  }
  return readSugarOwnSlotsCut(raw,next)??deny();
}
