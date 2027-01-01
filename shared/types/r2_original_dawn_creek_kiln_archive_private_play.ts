/** Exact wire for the selected four-region private operator control. */
export const DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT='r2-dawn-creek-kiln-archive-private-control-input@1' as const;
export const DAWN_CREEK_KILN_ARCHIVE_CONTROL_OUTPUT='r2-dawn-creek-kiln-archive-private-control-output@1' as const;
export type DawnCreekKilnArchiveControlMode='create'|'reopen';
export type DawnCreekKilnArchiveControlState='selecting'|'draining-control'|'game-ready'|'held'|'unavailable';
export type DawnCreekKilnArchiveControlInput=Readonly<
  {type:typeof DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT;kind:'hello'}|
  {type:typeof DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT;kind:'status'}|
  {type:typeof DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT;kind:'confirm';nonce:string}
>;
export type DawnCreekKilnArchiveControlOutput=Readonly<
  {type:typeof DAWN_CREEK_KILN_ARCHIVE_CONTROL_OUTPUT;kind:'choice';mode:DawnCreekKilnArchiveControlMode;nonce:string}|
  {type:typeof DAWN_CREEK_KILN_ARCHIVE_CONTROL_OUTPUT;kind:'state';state:DawnCreekKilnArchiveControlState}
>;
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
const noncePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isDawnCreekKilnArchiveChoiceNonce=(v:unknown):v is string=>
  typeof v==='string'&&noncePattern.exec(v)?.[0]===v;
const isMode=(v:unknown):v is DawnCreekKilnArchiveControlMode=>v==='create'||v==='reopen';
export const isDawnCreekKilnArchiveControlState=(v:unknown):v is DawnCreekKilnArchiveControlState=>
  v==='selecting'||v==='draining-control'||v==='game-ready'||v==='held'||v==='unavailable';
function parse(raw:unknown):Record<string,unknown>|null{
  // All valid messages contain ASCII literals and a fixed-width nonce;
  // UTF-16 bound therefore also bounds the valid wire. Reject extra fields.
  if(typeof raw!=='string'||raw.length===0||raw.length>512)return null;
  try{
    const v:unknown=JSON.parse(raw);
    if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)return null;
    // Both shipped consumers emit compact JSON. Round-trip rejects duplicate
    // keys and alternate encodings; it cannot grant a nonce or a session.
    return JSON.stringify(v)===raw?v as Record<string,unknown>:null;
  }catch{return null;}
}
export function readDawnCreekKilnArchiveControlInput(raw:unknown):DawnCreekKilnArchiveControlInput|null{
  const v=parse(raw);if(!v||v.type!==DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))
    return Object.freeze({type:DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT,kind:'hello'});
  if(v.kind==='status'&&exact(v,['type','kind']))
    return Object.freeze({type:DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT,kind:'status'});
  if(v.kind==='confirm'&&exact(v,['type','kind','nonce'])&&isDawnCreekKilnArchiveChoiceNonce(v.nonce))
    return Object.freeze({type:DAWN_CREEK_KILN_ARCHIVE_CONTROL_INPUT,kind:v.kind,nonce:v.nonce});
  return null;
}
export function readDawnCreekKilnArchiveControlOutput(raw:unknown):DawnCreekKilnArchiveControlOutput|null{
  const v=parse(raw);if(!v||v.type!==DAWN_CREEK_KILN_ARCHIVE_CONTROL_OUTPUT)return null;
  if(v.kind==='choice'&&exact(v,['type','kind','mode','nonce'])&&isMode(v.mode)&&isDawnCreekKilnArchiveChoiceNonce(v.nonce))
    return Object.freeze({type:DAWN_CREEK_KILN_ARCHIVE_CONTROL_OUTPUT,kind:v.kind,mode:v.mode,nonce:v.nonce});
  if(v.kind==='state'&&exact(v,['type','kind','state'])&&isDawnCreekKilnArchiveControlState(v.state))
    return Object.freeze({type:DAWN_CREEK_KILN_ARCHIVE_CONTROL_OUTPUT,kind:v.kind,state:v.state});
  return null;
}


import {DAWN_OWN_CREEK_ORCHARD_CHAPTER_OPS} from './r2_original_dawn_creek_orchard_private_play.ts';
import {ARCHIVE_RELAY_OPS} from './r2_original_archive_case_relay_private_play.ts';
export const DCKA_GAME_IN='r2-dawn-creek-kiln-archive-game-input@1' as const;
export const DCKA_GAME_OUT='r2-dawn-creek-kiln-archive-game-output@1' as const;
export const DCKA_REGIONS=Object.freeze(['dawn','creek','kiln','archive'] as const);
export type DckaRegion=typeof DCKA_REGIONS[number];
export type DckaVisit=0|1|2|3|4|5|6;
export const DCKA_CROSS_OPS=Object.freeze([
  'depart-west','depart-south','depart-k9','return-p0','return-south','return-west',
] as const);
export const DCKA_DAWN_OPS=Object.freeze([
  'read-a','read-b','report-at-office','choose-postal','take-postal','deliver-postal','return-postal','read-lamp','keep-bookmark',
] as const);
export const DCKA_KILN_OPS=Object.freeze([
  'accept-rack','inspect-dark-socket','inspect-well-signs','take-crate','mark-crate','return-to-stock','deliver-crate',
  'confirm-return','read-manual','read-handoff','file-story',
] as const);
export const DCKA_ARCHIVE_OPS=Object.freeze([...ARCHIVE_RELAY_OPS,'compare-night-records'] as const);
export const DCKA_BUSINESS_OPS=Object.freeze([
  ...DCKA_DAWN_OPS,...DAWN_OWN_CREEK_ORCHARD_CHAPTER_OPS,...DCKA_KILN_OPS,...DCKA_ARCHIVE_OPS,
] as const);
export type DckaCrossOp=typeof DCKA_CROSS_OPS[number];
export type DckaBusinessOp=typeof DCKA_BUSINESS_OPS[number];
export type DckaOp=DckaBusinessOp|DckaCrossOp;
type CommandId=Readonly<{ref:string;attemptEpoch:string}>;
type AnswerOp='report-at-office'|'file-story'|'compare-night-records';
export type DckaBusinessCommand=Readonly<CommandId&(
  {op:Exclude<DckaBusinessOp,AnswerOp>}|
  {op:'report-at-office';aWet:boolean;bWet:boolean}|
  {op:'file-story';answer:'confirm-return-first'|'ring-together'}|
  {op:'compare-night-records';answer:'different-handoff-rules'|'same-morning-proves-cause'}
)>;
export type DckaCrossCommand=Readonly<CommandId&{op:DckaCrossOp}>;
export type DckaGameCommand=DckaBusinessCommand|DckaCrossCommand;
export type DckaGameReceipt=Readonly<CommandId&{op:DckaOp;frame:number;visit:DckaVisit;region:DckaRegion;summary:string}>;
export type DckaBusinessReceipt=DckaGameReceipt&Readonly<{op:DckaBusinessOp}>;
export type DckaDirection='north'|'east'|'south'|'west'|'wait';
export type DckaOffer=Readonly<{op:DckaOp;key:string}>;
export type DckaGroundView=Readonly<{x0:number;y0:number;width:number;height:number;cells:string}>;
export type DckaGameView=Readonly<{region:DckaRegion;visit:DckaVisit;frame:number;x:number;y:number;
  ground:DckaGroundView;lines:readonly string[];offers:readonly DckaOffer[]}>;
export type DckaGameResult='committed'|'historical'|'not-run'|'unknown'|'absent';
export type DckaGameIn=Readonly<
  {type:typeof DCKA_GAME_IN;kind:'hello'}|
  {type:typeof DCKA_GAME_IN;kind:'view';seq:number}|
  {type:typeof DCKA_GAME_IN;kind:'move';seq:number;direction:DckaDirection}|
  {type:typeof DCKA_GAME_IN;kind:'act';seq:number;command:DckaGameCommand;offer:string}|
  {type:typeof DCKA_GAME_IN;kind:'lookup';seq:number;command:DckaGameCommand}
>;
export type DckaGameOut=Readonly<
  {type:typeof DCKA_GAME_OUT;kind:'ready';scope:string;actor:string;attemptEpoch:string;view:DckaGameView}|
  {type:typeof DCKA_GAME_OUT;kind:'view';seq:number;view:DckaGameView}|
  {type:typeof DCKA_GAME_OUT;kind:'move';seq:number;result:'moved'|'blocked';view:DckaGameView}|
  {type:typeof DCKA_GAME_OUT;kind:'result';seq:number;command:DckaGameCommand;result:DckaGameResult;
    receipt:DckaGameReceipt|null;view:DckaGameView|null}
>;
const uuid=isDawnCreekKilnArchiveChoiceNonce;
const oneOf=<T extends string>(v:unknown,allowed:readonly T[]):v is T=>typeof v==='string'&&(allowed as readonly string[]).includes(v);
export const isDckaCrossOp=(v:unknown):v is DckaCrossOp=>oneOf(v,DCKA_CROSS_OPS);
export const isDckaBusinessOp=(v:unknown):v is DckaBusinessOp=>oneOf(v,DCKA_BUSINESS_OPS);
const anyOp=(v:unknown):v is DckaOp=>isDckaCrossOp(v)||isDckaBusinessOp(v);
const ids=(v:Record<string,unknown>)=>uuid(v.ref)&&uuid(v.attemptEpoch)&&v.ref!==v.attemptEpoch;
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
export const isDckaVisit=(v:unknown):v is DckaVisit=>integer(v)&&v<=6;
export const isDckaRegion=(v:unknown):v is DckaRegion=>oneOf(v,DCKA_REGIONS);
const direction=(v:unknown):v is DckaDirection=>oneOf(v,['north','east','south','west','wait'] as const);
const point=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<96&&!Object.is(v,-0);
const safeLine=(v:unknown):v is string=>typeof v==='string'&&v.length<=1024&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const actorKey=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(v)?.[0]===v;
const sha=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
const idKeys=['op','ref','attemptEpoch'] as const;
export function parseDckaBusinessCommand(v:unknown):DckaBusinessCommand|null{
  try{
    if(!v||typeof v!=='object')return null;
    const k=Object.getOwnPropertyDescriptor(v,'op');
    if(!k||!Object.hasOwn(k,'value')||!isDckaBusinessOp(k.value))return null;
    const op=k.value,keys=op==='report-at-office'?[...idKeys,'aWet','bWet']:
      op==='file-story'||op==='compare-night-records'?[...idKeys,'answer']:idKeys;
    if(!exact(v,keys)||!ids(v))return null;

    const ref=v.ref as string,attemptEpoch=v.attemptEpoch as string;
    if(op==='report-at-office')return typeof v.aWet==='boolean'&&typeof v.bWet==='boolean'?
      Object.freeze({op,ref,attemptEpoch,aWet:v.aWet,bWet:v.bWet}):null;
    if(op==='file-story')return oneOf(v.answer,['confirm-return-first','ring-together'] as const)?
      Object.freeze({op,ref,attemptEpoch,answer:v.answer}):null;
    if(op==='compare-night-records')return oneOf(v.answer,['different-handoff-rules','same-morning-proves-cause'] as const)?
      Object.freeze({op,ref,attemptEpoch,answer:v.answer}):null;
    return Object.freeze({op,ref,attemptEpoch});
  }catch{return null;}
}
export function parseDckaGameCommand(v:unknown):DckaGameCommand|null{
  try{
    if(exact(v,idKeys)&&isDckaCrossOp(v.op)&&ids(v))
      return Object.freeze({op:v.op,ref:v.ref as string,attemptEpoch:v.attemptEpoch as string});
    return parseDckaBusinessCommand(v);
  }catch{return null;}
}
export function sameDckaGameCommand(a:DckaGameCommand,b:DckaGameCommand):boolean{
  return a.op===b.op&&a.ref===b.ref&&a.attemptEpoch===b.attemptEpoch&&
    (a.op!=='report-at-office'||b.op==='report-at-office'&&a.aWet===b.aWet&&a.bWet===b.bWet)&&
    (!('answer' in a)||'answer' in b&&a.answer===b.answer);
}
function packet(raw:unknown,max:number):Record<string,unknown>|null{
  if(typeof raw!=='string'||!raw||raw.length>max)return null;
  try{
    const v:unknown=JSON.parse(raw);
    return v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&JSON.stringify(v)===raw
      ?v as Record<string,unknown>:null;
  }catch{return null;}
}
export function readDckaGameIn(raw:unknown):DckaGameIn|null{
  const v=packet(raw,8192);
  if(!v||v.type!==DCKA_GAME_IN)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))return Object.freeze({type:DCKA_GAME_IN,kind:v.kind});
  if(!integer(v.seq)||v.seq===0)return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq']))return Object.freeze({type:DCKA_GAME_IN,kind:v.kind,seq:v.seq as number});
  if(v.kind==='move'&&exact(v,['type','kind','seq','direction'])&&direction(v.direction))
    return Object.freeze({type:DCKA_GAME_IN,kind:v.kind,seq:v.seq as number,direction:v.direction});
  if((v.kind==='act'||v.kind==='lookup')&&exact(v,v.kind==='act'?['type','kind','seq','command','offer']:['type','kind','seq','command'])){
    const command=parseDckaGameCommand(v.command);
    if(!command)return null;
    if(v.kind==='lookup')return Object.freeze({type:DCKA_GAME_IN,kind:v.kind,seq:v.seq as number,command});
    if(uuid(v.offer))return Object.freeze({type:DCKA_GAME_IN,kind:v.kind,seq:v.seq as number,command,offer:v.offer});
  }
  return null;
}
function ground(v:unknown):v is DckaGroundView{
  return exact(v,['x0','y0','width','height','cells'])&&integer(v.x0)&&integer(v.y0)&&integer(v.width)&&integer(v.height)&&
    v.width>0&&v.width<=15&&v.height>0&&v.height<=15&&v.x0+v.width<=96&&v.y0+v.height<=96&&
    typeof v.cells==='string'&&v.cells.length===v.width*v.height&&/^[.X#~]+$/.exec(v.cells)?.[0]===v.cells;
}
function view(v:unknown):v is DckaGameView{
  if(!exact(v,['region','visit','frame','x','y','ground','lines','offers'])||!isDckaRegion(v.region)||!isDckaVisit(v.visit)||
     !integer(v.frame)||!point(v.x)||!point(v.y)||!ground(v.ground)||!Array.isArray(v.lines)||v.lines.length>16||!v.lines.every(safeLine)||
     !Array.isArray(v.offers)||v.offers.length>64)return false;
  const keys=new Set(),ops=new Set();
  return v.offers.every(o=>{
    if(!exact(o,['op','key'])||!anyOp(o.op)||!uuid(o.key)||keys.has(o.key)||ops.has(o.op))return false;
    keys.add(o.key);ops.add(o.op);return true;
  });
}
const result=(v:unknown):v is DckaGameResult=>oneOf(v,['committed','historical','not-run','unknown','absent'] as const);
export function readDckaGameReceipt(v:unknown,c:DckaGameCommand):DckaGameReceipt|null{
  if(!exact(v,['op','ref','attemptEpoch','frame','visit','region','summary'])||v.op!==c.op||v.ref!==c.ref||
     v.attemptEpoch!==c.attemptEpoch||!integer(v.frame)||!isDckaVisit(v.visit)||!isDckaRegion(v.region)||!safeLine(v.summary))return null;
  return Object.freeze({op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame:v.frame,visit:v.visit,region:v.region,summary:v.summary});
}
export function readDckaGameOut(raw:unknown):DckaGameOut|null{
  const v=packet(raw,64*1024);
  if(!v||v.type!==DCKA_GAME_OUT)return null;
  if(v.kind==='ready'&&exact(v,['type','kind','scope','actor','attemptEpoch','view'])&&sha(v.scope)&&actorKey(v.actor)&&
    uuid(v.attemptEpoch)&&view(v.view))return v as unknown as DckaGameOut;
  if(!integer(v.seq)||v.seq===0)return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq','view'])&&view(v.view))return v as unknown as DckaGameOut;
  if(v.kind==='move'&&exact(v,['type','kind','seq','result','view'])&&oneOf(v.result,['moved','blocked'] as const)&&view(v.view))
    return v as unknown as DckaGameOut;
  if(v.kind==='result'&&exact(v,['type','kind','seq','command','result','receipt','view'])&&result(v.result)&&
     (v.view===null||view(v.view))){
    const c=parseDckaGameCommand(v.command);
    if(!c)return null;
    const positive=v.result==='committed'||v.result==='historical';
    if(positive?readDckaGameReceipt(v.receipt,c)!==null:v.receipt===null)return v as unknown as DckaGameOut;
  }
  return null;
}
