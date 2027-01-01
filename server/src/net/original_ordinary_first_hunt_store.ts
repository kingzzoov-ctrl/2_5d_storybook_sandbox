/** The selected physical first-hunt file uses one existing native SQLite
 * root for a true gameplay turn, typed evidence and its own original ref.
 * No optimistic network receipt, later profile snapshot, or reopen replay. */
import { createHash } from 'node:crypto';
import { readOriginalFirstHuntGrowthIdentity,type SqlConnection } from '../db/driver.sqlite.ts';
import { originalOrdinaryPlayWriterRoom } from './original_ordinary_play_writer_mount.ts';
import { withGrowthNativeContext,type GrowthNativeContext,type GrowthStage } from './original_ordinary_first_hunt_context.ts';
import type { RoomRuntime } from './room.ts';
import { originalFirstHuntWork as work } from './original_ordinary_first_hunt_work.ts';
import { FIRST_HUNT_EDITION,isGrowthAction,isGrowthEpoch,isGrowthRef,
  type GrowthCommand,type GrowthReceiptEvidence,type GrowthReply,type GrowthAsk,type GrowthAction,
  type GrowthOfferTarget,type GrowthProgress } from '../../../shared/types/v1_original_first_hunt_growth.ts';

const receiptTable='v1_first_hunt_receipt';
const receiptDdl="CREATE TABLE "+receiptTable+"(serial INTEGER PRIMARY KEY,installation TEXT NOT NULL,owner_id TEXT NOT NULL,"+
  "attempt_epoch TEXT NOT NULL,attempt_id TEXT NOT NULL,operation TEXT NOT NULL CHECK(operation IN ('hunt-strike','pickup','make-tea','drink-tea')),"+
  "frame INTEGER NOT NULL CHECK(frame>=0),evidence_json TEXT NOT NULL,UNIQUE(attempt_epoch,attempt_id)) STRICT";
const limit=16000;
export interface GrowthWork {
  install(ctx:GrowthNativeContext):boolean;
  catalog(raw:SqlConnection):boolean;
  stage(ctx:GrowthNativeContext,command:GrowthCommand):GrowthStage;
  offers(ctx:GrowthNativeContext):readonly Readonly<{op:GrowthOfferTarget;label:string}>[]|null;
  progress(ctx:GrowthNativeContext):GrowthProgress|null;
  moveScale(ctx:GrowthNativeContext):number|null;
  capture(ctx:GrowthNativeContext):Readonly<{combat:string;econ:string}>|null;
  verifyCold(raw:SqlConnection,ownerId:string,installation:string,frame:number,combat:string,econ:string):boolean;
  restore(ctx:GrowthNativeContext,combat:string,econ:string):boolean;
}
const digest=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const normalObj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
function safeJson(value:unknown,depth=0):boolean{
  if(depth>8)return false;
  if(value===null||typeof value==='boolean')return true;
  if(typeof value==='number')return Number.isFinite(value)&&!Object.is(value,-0);
  if(typeof value==='string')return value.length<=4096;
  if(Array.isArray(value))return value.length<=96&&value.every(v=>safeJson(v,depth+1));
  return normalObj(value)&&Object.keys(value).length<=96&&Object.entries(value).every(([k,v])=>
    /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(k)&&safeJson(v,depth+1));
}
function evidenceWord(value:unknown):string|null{
  try{if(!normalObj(value)||!safeJson(value))return null;
    const s=JSON.stringify(value);return s.length<=16000&&JSON.stringify(JSON.parse(s))===s?s:null;}catch{return null;}
}
function decodeEvidence(word:unknown):GrowthReceiptEvidence|null{
  try{if(typeof word!=='string'||word.length>16000)return null;
    const v:unknown=JSON.parse(word);return normalObj(v)&&evidenceWord(v)===word?Object.freeze(v):null;}catch{return null;}
}
function ownSchema(raw:SqlConnection,name:string,ddl:string):boolean{
  const a=raw.all("SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=? ORDER BY type", [name,name]),
    t=a.find(v=>v.type==='table'),idx=a.find(v=>v.type==='index');
  return a.length===2&&t?.name===name&&t.tbl_name===name&&t.sql===ddl&&typeof t.rootpage==='number'&&t.rootpage>0&&
    idx?.name==='sqlite_autoindex_'+name+'_1'&&idx.tbl_name===name&&idx.sql===null&&
    typeof idx.rootpage==='number'&&idx.rootpage>0;
}
const validFrame=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0);
const rowFields='serial,installation,owner_id,attempt_epoch,attempt_id,operation,frame,evidence_json';
function exactRow(row:Record<string,unknown>,owner:string,installation:string,maxFrame:number){
  return row.installation===installation&&row.owner_id===owner&&isGrowthEpoch(row.attempt_epoch)&&
    isGrowthRef(row.attempt_id)&&isGrowthAction(row.operation)&&validFrame(row.serial)&&row.serial>0&&
    validFrame(row.frame)&&row.frame<=maxFrame&&decodeEvidence(row.evidence_json)!==null;
}
function tail(raw:SqlConnection,owner:string,installation:string,frame:number){
  const row=raw.get('SELECT '+rowFields+' FROM main.'+receiptTable+' ORDER BY serial DESC LIMIT 1',[]);
  return row===undefined?Object.freeze({serial:0,word:null}):
    exactRow(row,owner,installation,frame)&&Number(row.serial)<=limit?
    Object.freeze({serial:Number(row.serial),word:JSON.stringify(row)}):null;
}
function receiptRow(raw:SqlConnection,epoch:string,id:string){
  const rows=raw.all('SELECT '+rowFields+' FROM main.'+receiptTable+' WHERE attempt_epoch=? AND attempt_id=? LIMIT 2',[epoch,id]);
  if(rows.length>1)throw Error('Duplicate actual first-hunt receipt');
  return rows[0]??null;
}
function receiptDigest(raw:SqlConnection,owner:string,installation:string,frame:number):string|null{
  const rows=raw.all('SELECT '+rowFields+' FROM main.'+receiptTable+' ORDER BY serial LIMIT '+(limit+1),[]);
  if(rows.length>limit||rows.some((v,i)=>v.serial!==i+1||!exactRow(v,owner,installation,frame)||
    i>0&&Number(v.frame)<Number(rows[i-1]?.frame)))return null;
  return digest(JSON.stringify(rows));
}
const makeReply=(a:GrowthAsk,status:GrowthReply['status'],receipt:GrowthReceiptEvidence|null):GrowthReply=>
  Object.freeze({t:'growth-result',edition:FIRST_HUNT_EDITION,epoch:a.epoch,
    attemptEpoch:a.t==='growth-act'?a.epoch:a.attemptEpoch,id:a.id,kind:a.kind,status,receipt});
function readStored(raw:SqlConnection,owner:string,install:string,frame:number,a:GrowthAsk){
  const e=a.t==='growth-act'?a.epoch:a.attemptEpoch,row=receiptRow(raw,e,a.id);
  return row&&exactRow(row,owner,install,frame)&&row.operation===a.kind?decodeEvidence(row.evidence_json):null;
}
const actualStores=new WeakMap<object,RoomRuntime>();
export function isActualOriginalFirstHuntStore(store:object,room:RoomRuntime):boolean{return actualStores.get(store)===room;}
export function makeOriginalFirstHuntStore(room:RoomRuntime,worldGeneration:string,now:()=>number){
  const root=originalOrdinaryPlayWriterRoom(room);
  if(!root||!isGrowthRef(worldGeneration))throw Error('Actual first-hunt store mount unavailable');
  const {raw,world}=root,owner=room.ownerId;
  const idFor=(p:'installing'|'live'|'terminal',inside:boolean)=>readOriginalFirstHuntGrowthIdentity(raw,owner,p,inside);
  const identity=idFor('installing',false)??idFor('terminal',false);
  if(!identity)throw Error('Actual original growth physical selection unavailable');
  const installation=identity.installation,catalog=()=>ownSchema(raw,receiptTable,receiptDdl)&&work.catalog(raw);
  // No new epoch from the browser. An opaque ref always belongs to the
  // actual trusted C+H turn for this unique physical attachment.
  const terminalEpoch='00000000000000000000000000000000';
  const turn=<T>(proof:object,actionRef:string|null,rollbackers:Array<()=>boolean>,fn:(ctx:GrowthNativeContext)=>T)=>
    withGrowthNativeContext({room,frame:world.frame,nowMs:now(),worldGeneration,
      lane:{mode:'turn',proof,actionRef,rollbackers}},fn);
  function install(){
    if(!idFor('installing',false)||raw.get('SELECT 1 FROM main.sqlite_schema WHERE name=? OR tbl_name=?',[receiptTable,receiptTable])!==undefined)
      return false;
    try{
      raw.transaction(()=>{
        if(!idFor('installing',true))throw Error('Actual installing growth root changed');
        raw.exec(receiptDdl.replace('CREATE TABLE ','CREATE TABLE main.'));
        if(!withGrowthNativeContext({room,frame:world.frame,nowMs:now(),worldGeneration,
            lane:{mode:'install'}},ctx=>work.install(ctx))||!catalog()||tail(raw,owner,installation,0)?.serial!==0||
           !idFor('installing',true))throw Error('Actual growth schema install uncertain');
      });
      return !!idFor('installing',false)&&catalog()&&tail(raw,owner,installation,0)?.serial===0;
    }catch{return false;}
  }
  function view(proof:object){
    return turn(proof,null,[],ctx=>{
      if(!ctx.current('idle')||!catalog())return null;
      const progress=work.progress(ctx),offers=work.offers(ctx);
      return progress&&offers&&offers.length<=64&&ctx.current('idle')?Object.freeze({progress,offers}):null;
    });
  }
  function moveScale(proof:object){
    return turn(proof,null,[],ctx=>{
      if(!ctx.current('idle'))return null;
      const actual=work.moveScale(ctx);
      return typeof actual==='number'&&Number.isFinite(actual)&&actual>=1&&ctx.current('idle')?actual:null;
    });
  }
  function handle(proof:object,ask:GrowthAsk,command:GrowthCommand|null):GrowthReply{
    const unknown=makeReply(ask,'unknown',null),rollbackers:Array<()=>boolean>=[];
    try{return turn(proof,ask.id,rollbackers,ctx=>{
      if(ctx.epoch!==ask.epoch||!catalog()||!ctx.current('idle'))return unknown;
      const first=readStored(raw,owner,installation,ctx.frame,ask);
      if(first&&ctx.current('idle'))return makeReply(ask,'historical',first);
      if(ask.t==='growth-check'||!command||command.epoch!==ctx.epoch||command.id!==ask.id||command.kind!==ask.kind||
         receiptRow(raw,ask.epoch,ask.id)!==null)return unknown;
      const before=tail(raw,owner,installation,ctx.frame);
      if(!before||before.serial>=limit)return unknown;
      let staged:GrowthStage|null=null,attempted=false,denied=false,postWord:string|null=null;
      try{
        raw.transaction(()=>{
          if(!ctx.current('active')||!catalog()||receiptRow(raw,ask.epoch,ask.id)!==null||
             tail(raw,owner,installation,ctx.frame)?.word!==before.word)throw Error('Actual growth preimage changed');
          attempted=true;
          const s=work.stage(ctx,command);staged=s;
          if(s.kind==='denied'){
            if(rollbackers.length!==0||!ctx.current('active'))throw Error('First-hunt denial moved a native body');
            denied=true;return;
          }
          const word=evidenceWord(s.receipt);
          if(!word||!s.verify('active')||!ctx.current('active')||
            raw.run('INSERT INTO main.'+receiptTable+'('+rowFields+') VALUES(?,?,?,?,?,?,?,?)',
             [before.serial+1,installation,owner,ask.epoch,ask.id,ask.kind,ctx.frame,word]).changes!==1)
            throw Error('Actual first-hunt same-root stage unknown');
          const stored=receiptRow(raw,ask.epoch,ask.id);
          if(!stored||stored.serial!==before.serial+1||stored.evidence_json!==word||
             !exactRow(stored,owner,installation,ctx.frame)||!s.verify('active')||!ctx.current('active'))
            throw Error('Actual growth in-root result not current');
          postWord=JSON.stringify(stored);
        });
      }catch{
        // Do not repaint after a commit has possibly passed. A precise
        // missing receipt, unchanged prior native stroke and physical idle
        // root are necessary before *any* lexical rollback is attempted.
        try{
          if(!ctx.current('idle')||!catalog()||receiptRow(raw,ask.epoch,ask.id)!==null||
             tail(raw,owner,installation,ctx.frame)?.word!==before.word)return unknown;
          const s=staged as GrowthStage|null;
          if(rollbackers.length){
            for(const undo of rollbackers.reverse())if(!undo())return unknown;
          }else if(s?.kind==='staged'?!s.rollback():attempted&&!denied)return unknown;
          if(!ctx.current('idle'))return unknown;
          return makeReply(ask,'not-run',null);
        }catch{return unknown;}
      }
      const finish=staged as GrowthStage|null;
      if(denied)return finish?.kind==='denied'&&ctx.current('idle')&&catalog()&&
        tail(raw,owner,installation,ctx.frame)?.word===before.word?makeReply(ask,'not-run',null):unknown;
      const row=receiptRow(raw,ask.epoch,ask.id);
      if(finish?.kind!=='staged'||!postWord||!row||JSON.stringify(row)!==postWord||
         !ctx.current('idle')||!finish.verify('idle')||!finish.publish()||!ctx.current('idle')||
         JSON.stringify(receiptRow(raw,ask.epoch,ask.id))!==postWord)return unknown;
      const value=decodeEvidence(row.evidence_json);
      return value?makeReply(ask,'committed',value):unknown;
    });}catch{return unknown;}
  }
  function readCut(word:string,frame:number){
    try{
      const v=JSON.parse(word);
      if(!normalObj(v)||Object.keys(v).length!==7||v.format!==FIRST_HUNT_EDITION||v.installation!==installation||
         v.ownerId!==owner||v.frame!==frame||typeof v.combat!=='string'||typeof v.econ!=='string'||
         typeof v.receipts!=='string'||!catalog()||receiptDigest(raw,owner,installation,frame)!==v.receipts||
         !work.verifyCold(raw,owner,installation,frame,v.combat,v.econ))return null;
      const exact=Object.freeze({format:FIRST_HUNT_EDITION,installation,ownerId:owner,frame,
        combat:v.combat,econ:v.econ,receipts:v.receipts});
      return JSON.stringify(exact)===word?exact:null;
    }catch{return null;}
  }
  function capture(token:object,frame:number):string|null{
    try{
      if(frame!==world.frame)return null;
      return withGrowthNativeContext({room,worldGeneration,nowMs:now(),frame,
        lane:{mode:'capture',proof:token,epoch:terminalEpoch}},ctx=>{
        if(!ctx.current('active')||!catalog())return null;
        const s=work.capture(ctx),receipts=receiptDigest(raw,owner,installation,frame);
        if(!s||!receipts||!ctx.current('active'))return null;
        const word=JSON.stringify({format:FIRST_HUNT_EDITION,installation,ownerId:owner,frame,
          combat:s.combat,econ:s.econ,receipts});
        return readCut(word,frame)&&ctx.current('active')?word:null;
      });
    }catch{return null;}
  }
  function restore(token:object,word:string,frame:number):boolean{
    try{
      const cut=readCut(word,frame);
      return !!cut&&withGrowthNativeContext({room,worldGeneration,nowMs:now(),frame,
        lane:{mode:'restore',proof:token,epoch:terminalEpoch}},ctx=>
        ctx.current('active')&&work.restore(ctx,cut.combat,cut.econ)&&ctx.current('active')&&!!readCut(word,frame));
    }catch{return false;}
  }
  const actual=Object.freeze({install,catalog,view,moveScale,handle,capture,restore,checkCut:(word:string,frame:number)=>!!readCut(word,frame)});
  actualStores.set(actual,room);return actual;
}
