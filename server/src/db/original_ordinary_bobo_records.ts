/** Raw combat words for one separately selected single-owner save. Runtime
 * ports do not import this ledger; the original growth observer can reuse the
 * canonical boss wins without treating a new table as an attack permit. */
import {
  boboCombatFact,boboExact,boboLootCut,boboSafe,BOBO_SPLIT_FRAMES,
  type BoboCombatFact,type BoboLootCut,type BoboLootIdentity,type BoboVictory,
} from '../bosses/original_ordinary_meadow_bobo.ts';
import type { SqlConnection } from './driver.sqlite.ts';

export const BOBO_ATTEMPT='v1_meadow_bobo_attempt' as const;
export const BOBO_STATE='v1_meadow_bobo_combat_state' as const;
const attemptDDL='CREATE TABLE '+BOBO_ATTEMPT+
  ' (seq INTEGER PRIMARY KEY NOT NULL CHECK(seq>=1), installation TEXT NOT NULL, owner_id TEXT NOT NULL,'+
  ' epoch TEXT NOT NULL, action_id TEXT NOT NULL, attempt_id TEXT NOT NULL, frame INTEGER NOT NULL CHECK(frame>=0),'+
  ' kind TEXT NOT NULL, closes INTEGER NOT NULL CHECK(closes BETWEEN 0 AND 2), fact_json TEXT NOT NULL, UNIQUE(epoch,action_id)) STRICT';
const stateDDL='CREATE TABLE '+BOBO_STATE+
  ' (installation TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),'+
  ' frame INTEGER NOT NULL CHECK(frame>=0), seq INTEGER NOT NULL CHECK(seq>=0), drops_word TEXT NOT NULL, cut_json TEXT NOT NULL) WITHOUT ROWID, STRICT';
export const BOBO_COMBAT_DDL=Object.freeze([attemptDDL,stateDDL] as const);
export const BOBO_COMBAT_CATALOG=Object.freeze({[BOBO_ATTEMPT]:attemptDDL,[BOBO_STATE]:stateDDL});
export type Scope=Readonly<{raw:SqlConnection;ownerId:string;installation:string}>;
export type PaidAttempt=Readonly<{attemptId:string;paymentRef:string}>;
type Row=Readonly<{seq:number;fact:BoboCombatFact;closes:0|1|2;word:string}>;
export type BoboPhysicalCut=Readonly<{frame:number;dropsWord:string;cut:BoboLootCut}>;
export type BoboSavedCut=Readonly<BoboPhysicalCut&{installation:string;ownerId:string;version:number;seq:number}>;
export const BOBO_MAX_EVENTS=32000;
const COL='seq,installation,owner_id,epoch,action_id,attempt_id,frame,kind,closes,fact_json';
const closure=(f:BoboCombatFact):0|1|2=>f.kind==='bobo-leave'?1:f.kind==='bobo-strike'&&f.victory!==null?2:0;
const roll=(scope:Scope,r:Readonly<Record<string,unknown>>):Row=>{
  if(!boboSafe(r.seq)||r.seq<1||r.seq>BOBO_MAX_EVENTS||r.installation!==scope.installation||r.owner_id!==scope.ownerId||
    typeof r.fact_json!=='string'||r.fact_json.length>16000)throw Error('Bobo action physical row cannot be identified');
  const f:unknown=JSON.parse(r.fact_json);
  if(!boboCombatFact(scope.ownerId,f)||f.epoch!==r.epoch||f.id!==r.action_id||f.attemptId!==r.attempt_id||
      f.frame!==r.frame||f.kind!==r.kind||closure(f)!==r.closes||JSON.stringify(f)!==r.fact_json)
    throw Error('Bobo action physical row disagrees with canonical gameplay');
  return Object.freeze({seq:r.seq,fact:f,closes:closure(f),word:r.fact_json});
};
export function boboCombatCatalog(raw:SqlConnection):boolean{
  try{
    const t=raw.all("SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE "+
      "tbl_name COLLATE NOCASE IN (?,?) OR name COLLATE NOCASE IN (?,?) ORDER BY name",
      [BOBO_ATTEMPT,BOBO_STATE,BOBO_ATTEMPT,BOBO_STATE]);
    const a=t.find(x=>x.name===BOBO_ATTEMPT),b=t.find(x=>x.name===BOBO_STATE),index=t.find(x=>x.type==='index');
    return t.length===3&&a?.type==='table'&&a.tbl_name===BOBO_ATTEMPT&&a.sql===attemptDDL&&b?.type==='table'&&
      b.tbl_name===BOBO_STATE&&b.sql===stateDDL&&boboSafe(a.rootpage)&&a.rootpage>0&&
      boboSafe(b.rootpage)&&b.rootpage>0&&index!==undefined&&boboSafe(index.rootpage)&&index.rootpage>0&&
      index.name==='sqlite_autoindex_'+BOBO_ATTEMPT+'_1'&&index.tbl_name===BOBO_ATTEMPT&&index.sql===null;
  }catch{return false;}
}
export function readBoboLast(scope:Scope):Row|null {
  const r=scope.raw.get('SELECT '+COL+' FROM main.'+BOBO_ATTEMPT+' ORDER BY seq DESC LIMIT 1',[]);
  return r?roll(scope,r):null;
}
export function appendBoboFact(scope:Scope,fact:BoboCombatFact,previous:Row|null):Row|null{
  if(!boboCombatFact(scope.ownerId,fact)||previous&&fact.frame<previous.fact.frame)return null;
  const seq=(previous?.seq??0)+1,closes=closure(fact),word=JSON.stringify(fact);
  if(seq>BOBO_MAX_EVENTS||word.length>16000)return null;
  const made=scope.raw.run('INSERT INTO main.'+BOBO_ATTEMPT+' VALUES (?,?,?,?,?,?,?,?,?,?)',
    [seq,scope.installation,scope.ownerId,fact.epoch,fact.id,fact.attemptId,fact.frame,fact.kind,closes,word]);
  if(made.changes!==1)return null;
  const last=readBoboLast(scope);
  return last?.seq===seq&&last.word===word?last:null;
}
export function hasBoboPaidAttemptId(scope:Scope,attemptId:string):boolean{
  return scope.raw.get('SELECT seq FROM main.'+BOBO_ATTEMPT+" WHERE kind='bobo-summon' AND attempt_id=? LIMIT 1",
    [attemptId])!==undefined;
}
export function boboAttemptOpen(scope:Scope):boolean{
  const r=readBoboLast(scope);
  return r!==null&&r.closes===0;
}
export function readBoboStateWord(scope:Scope):BoboSavedCut|null {
  const r=scope.raw.all('SELECT installation,owner_id,version,frame,seq,drops_word,cut_json FROM main.'+BOBO_STATE+' LIMIT 2',[]);
  if(r.length===0)return null;
  const x=r[0];
  if(r.length!==1||!x||x.installation!==scope.installation||x.owner_id!==scope.ownerId||
    !boboSafe(x.version)||x.version<1||!boboSafe(x.frame)||!boboSafe(x.seq)||
    typeof x.drops_word!=='string'||x.drops_word.length===0||typeof x.cut_json!=='string')
    throw Error('Bobo combat physical head is not the exact selected owner');
  const cut:unknown=JSON.parse(x.cut_json);
  if(!boboLootCut(cut)||JSON.stringify(cut)!==x.cut_json)throw Error('Bobo exact ground ordinals are not canonical');
  return Object.freeze({installation:scope.installation,ownerId:scope.ownerId,version:x.version,frame:x.frame,
    seq:x.seq,dropsWord:x.drops_word,cut});
}
export function boboReadWorldWord(scope:Scope,cut:BoboLootCut,at?:number):string|null{
  const r=scope.raw.all('SELECT room_id,drops_json,saved_at FROM main.room_runtime_state LIMIT 2',[]),x=r[0];
  if(r.length!==1||x?.room_id!=='play'||typeof x.drops_json!=='string'||!boboSafe(x.saved_at)||
    at!==undefined&&x.saved_at!==at)return null;
  const env:unknown=JSON.parse(x.drops_json);
  if(!boboExact(env,['$v','data'])||env.$v!==1||!boboExact(env.data,['items','own711'])||!Array.isArray(env.data.items)||
      JSON.stringify(env)!==x.drops_json)return null;
  const items=env.data.items;
  for(const {identity,index,remaining} of cut)if(index!==null){
    const s:unknown=items[index];
    if(!boboExact(s,['itemId','count','x','y'])||s.itemId!==identity.itemId||s.count!==remaining||s.x!==identity.x||s.y!==identity.y)
      return null;
  }
  return x.drops_json;
}
export function writeBoboStateWord(scope:Scope,image:BoboPhysicalCut):BoboSavedCut|null {
  if(!boboSafe(image.frame)||!boboLootCut(image.cut)||boboReadWorldWord(scope,image.cut)!==image.dropsWord)return null;
  const before=readBoboStateWord(scope),last=readBoboLast(scope),seq=last?.seq??0,version=(before?.version??0)+1;
  if(!boboSafe(version)||last&&last.fact.frame>image.frame||before&&(image.frame<before.frame||seq<before.seq))return null;
  const cut=JSON.stringify(image.cut);
  const n=!before?
    scope.raw.run('INSERT INTO main.'+BOBO_STATE+' VALUES (?,?,?,?,?,?,?)',
      [scope.installation,scope.ownerId,version,image.frame,seq,image.dropsWord,cut]):
    scope.raw.run('UPDATE main.'+BOBO_STATE+' SET version=?,frame=?,seq=?,drops_word=?,cut_json=?'+
      ' WHERE installation=? AND owner_id=? AND version=? AND frame=? AND seq=? AND drops_word=? AND cut_json=?',
      [version,image.frame,seq,image.dropsWord,cut,scope.installation,scope.ownerId,before.version,before.frame,before.seq,
        before.dropsWord,JSON.stringify(before.cut)]);
  const s=n.changes===1?readBoboStateWord(scope):null;
  return s?.version===version&&s.frame===image.frame&&s.seq===seq&&s.dropsWord===image.dropsWord&&
    JSON.stringify(s.cut)===cut?s:null;
}
/** Read only adjudicated victories for the combined original growth curve.
 * Full attempt/part/HP replay remains mandatory at a sealed cold boundary. */
export function readBoboVictoryProgression(raw:SqlConnection,ownerId:string,installation:string,frame:number):
    readonly Readonly<{frame:number;progressBefore:BoboVictory['progressBefore'];progressAfter:BoboVictory['progressAfter']}>[]|null{
  try{
    const rows=raw.all('SELECT '+COL+' FROM main.'+BOBO_ATTEMPT+' WHERE closes=2 ORDER BY seq LIMIT 1366',[]);
    if(rows.length>1365)return null;
    const out=[];
    for(const r of rows){
      const a=roll({raw,ownerId,installation},r).fact;
      if(a.kind!=='bobo-strike'||!a.victory||a.frame>frame)return null;
      out.push(Object.freeze({frame:a.frame,progressBefore:a.victory.progressBefore,progressAfter:a.victory.progressAfter}));
    }
    return Object.freeze(out);
  }catch{return null;}
}
export function replayBobo(scope:Scope,head:BoboSavedCut,requireClosed:boolean){
  if(!boboCombatCatalog(scope.raw)||boboReadWorldWord(scope,head.cut)!==head.dropsWord)return null;
  const rows=scope.raw.all('SELECT '+COL+' FROM main.'+BOBO_ATTEMPT+' ORDER BY seq LIMIT '+(BOBO_MAX_EVENTS+1),[]);
  if(rows.length!==head.seq||rows.length>BOBO_MAX_EVENTS)return null;
  const paid:PaidAttempt[]=[],drops=new Map<string,BoboLootIdentity>(),ids=new Set<string>();
  let e:{id:string;opened:number;hp:number;revision:number;p:0|1|2;splitFrame:number|null;merged:boolean;hpParts:number[];damage:number}|null=null;
  let last=-1,lastStrike=-1;
  for(let i=0;i<rows.length;i++){
    const r=roll(scope,rows[i]!),f=r.fact;
    if(r.seq!==i+1||f.frame<last||f.frame>head.frame)return null;
    last=f.frame;
    if(f.kind==='bobo-summon'){
      if(e||ids.has(f.attemptId))return null;
      ids.add(f.attemptId);paid.push(Object.freeze({attemptId:f.attemptId,paymentRef:f.epoch+':'+f.id}));
      e={id:f.attemptId,opened:f.frame,hp:2500,p:0,revision:0,splitFrame:null,merged:false,hpParts:[90,90,90,90,90,90],damage:0};
      continue;
    }
    if(!e||e.id!==f.attemptId)return null;
    if(f.kind==='bobo-leave'){if(f.exitFrame<e.opened||f.exitFrame<lastStrike)return null;e=null;continue;}
    if(f.frame<=lastStrike)return null;
    lastStrike=f.frame;
    if(f.target==='boss'&&e.splitFrame!==null&&!e.merged){
      if(f.frame<e.splitFrame+BOBO_SPLIT_FRAMES&&!e.hpParts.every(n=>n===0))return null;
      e.hp+=e.hpParts.reduce((a,b)=>a+b,0);e.merged=true;e.revision++;
    }
    if(f.revision!==e.revision++)return null;
    if(f.target!=='boss'){
      if(e.splitFrame===null||e.merged||f.frame>=e.splitFrame+BOBO_SPLIT_FRAMES||e.hpParts[f.target]!==f.hpBefore)return null;
      e.hpParts[f.target]=f.hpAfter;
      continue;
    }
    if(e.hp!==f.hpBefore||f.hpAfter<(e.p===0?1250:e.p===1?625:0))return null;
    e.damage+=f.hpBefore-f.hpAfter;e.hp=f.hpAfter;
    if(e.p===0&&e.hp===1250){e.p=1;e.splitFrame=f.frame;}
    if(e.p===1&&e.hp===625){if(!e.merged)return null;e.p=2;}
    if(f.victory){
      if(e.p!==2||e.hp!==0||e.damage!==f.victory.damage)return null;
      for(const d of f.victory.drops){if(drops.has(d.ref))return null;drops.set(d.ref,d);}
      e=null;
    }
  }
  const openAttempt=e?.id??null;
  if(openAttempt!==null&&requireClosed||drops.size!==head.cut.length)return null;
  for(const r of head.cut){
    const d=drops.get(r.identity.ref);
    if(!d||JSON.stringify(d)!==JSON.stringify(r.identity))return null;
  }
  return Object.freeze({expectedPaid:Object.freeze(paid),cut:head.cut,openAttempt});
}
