/** Single explicitly selected R2 journey. No client identity, wall-clock,
 * coordinate, receipt, or branch claim is authoritative on this wire. */
export const NINE_CONTROL_INPUT='r2.nine-own.control.in@1';
export const NINE_CONTROL_OUTPUT='r2.nine-own.control.out@1';
export const NINE_GAME_INPUT='r2.nine-own.game.in@1';
export const NINE_GAME_OUTPUT='r2.nine-own.game.out@1';

export const NINE_ROOM_CAPTIONS=Object.freeze({
  dawn:'晨曦镇',creek:'双叉溪湾',orchard:'果园河原',wind:'绯樱风廊',kiln:'夜窑槽',
  salt:'潮盐海隘',sugar:'糖汐滩',cloud:'云缆群岛',archive:'回页发条城',
  ferry:'河原·糖汐渡船','wind-bridge':'绯樱·云缆安全桥','salt-bridge':'夜窑·潮盐安全桥',
} as const);
export type NineWireRoom=keyof typeof NINE_ROOM_CAPTIONS;
export type NineWireDirection='north'|'west'|'wait'|'east'|'south';
export type NineWireTurn=Readonly<{ref:string}>;
export type NineWireOffer=Readonly<{key:string;caption:string;kind:'work'|'travel';detail:string}>;
export type NineWireTerrain=Readonly<{x0:number;y0:number;width:number;height:number;cells:string}>;
export type NineWireView=Readonly<{
  room:NineWireRoom;visit:number;frame:number;x:number;y:number;ground:NineWireTerrain;
  travelFramesLeft:number|null;
  lines:readonly string[];
  offers:readonly NineWireOffer[];
}>;
export type NineWireReceipt=Readonly<{
  turn:NineWireTurn;visit:number;room:NineWireRoom;summary:string;crossed:boolean;
}>;
export type NineWireResult='committed'|'historical'|'not-run'|'absent'|'unknown';
export type NineControlState='selecting'|'draining-control'|'game-ready'|'held'|'unavailable';
export type NineControlIn=
  {type:typeof NINE_CONTROL_INPUT;kind:'hello'}|
  {type:typeof NINE_CONTROL_INPUT;kind:'confirm';nonce:string}|
  {type:typeof NINE_CONTROL_INPUT;kind:'state'};
export type NineControlOut=
  {type:typeof NINE_CONTROL_OUTPUT;kind:'choice';nonce:string;mode:'create'|'reopen';save:string}|
  {type:typeof NINE_CONTROL_OUTPUT;kind:'state';state:NineControlState};
export type NineGameIn=
  {type:typeof NINE_GAME_INPUT;kind:'hello'}|
  {type:typeof NINE_GAME_INPUT;kind:'view';seq:number}|
  {type:typeof NINE_GAME_INPUT;kind:'move';seq:number;direction:NineWireDirection}|
  {type:typeof NINE_GAME_INPUT;kind:'act';seq:number;offer:string;turn:NineWireTurn}|
  {type:typeof NINE_GAME_INPUT;kind:'lookup';seq:number;turn:NineWireTurn};
export type NineGameOut=
  {type:typeof NINE_GAME_OUTPUT;kind:'ready';scope:string;view:NineWireView;pending:NineWireTurn|null}|
  {type:typeof NINE_GAME_OUTPUT;kind:'view';seq:number;view:NineWireView}|
  {type:typeof NINE_GAME_OUTPUT;kind:'move';seq:number;result:'moved'|'blocked'|'waited';view:NineWireView}|
  {type:typeof NINE_GAME_OUTPUT;kind:'result';seq:number;turn:NineWireTurn;result:NineWireResult;receipt:NineWireReceipt|null;view:NineWireView|null};

const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const count=(v:unknown,lo=0,hi=Number.MAX_SAFE_INTEGER):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=lo&&v<=hi;
const point=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<4096;
const words=(v:unknown,max:number,empty=false):v is string=>typeof v==='string'&&v.length<=max&&
  (v.length>0||empty)&&!/[\x00-\x1f\x7f]/u.test(v);
const isRoom=(v:unknown):v is NineWireRoom=>typeof v==='string'&&Object.hasOwn(NINE_ROOM_CAPTIONS,v);
const isDirection=(v:unknown):v is NineWireDirection=>v==='north'||v==='west'||v==='wait'||v==='east'||v==='south';
const tag=(v:unknown,options:readonly string[])=>typeof v==='string'&&options.includes(v);
const shape=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype;
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  return shape(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
function raw(text:unknown,max:number):Record<string,unknown>|null{
  if(typeof text!=='string'||text.length<1||text.length>max)return null;
  try{
    const v:unknown=JSON.parse(text);
    // Both ends emit canonical JSON; reject duplicate keys and ambiguous text.
    return shape(v)&&JSON.stringify(v)===text?v:null;
  }catch{return null;}
}
export function parseNineWireTurn(v:unknown):NineWireTurn|null{
  return exact(v,['ref'])&&uuid(v.ref)?Object.freeze({ref:v.ref}):null;
}
export const sameNineWireTurn=(a:NineWireTurn,b:NineWireTurn)=>a.ref===b.ref;
function terrain(v:unknown):v is NineWireTerrain{
  return exact(v,['x0','y0','width','height','cells'])&&count(v.x0,0,4095)&&count(v.y0,0,4095)&&
    count(v.width,1,17)&&count(v.height,1,17)&&v.x0+v.width<=4096&&v.y0+v.height<=4096&&
    typeof v.cells==='string'&&v.cells.length===v.width*v.height&&/^[.X~#?]+$/.test(v.cells);
}
function offer(v:unknown):v is NineWireOffer{
  return exact(v,['key','caption','kind','detail'])&&uuid(v.key)&&words(v.caption,98)&&
    (v.kind==='travel'||v.kind==='work')&&words(v.detail,160,true);
}
function view(v:unknown):v is NineWireView{
  if(!exact(v,['room','visit','frame','x','y','ground','travelFramesLeft','lines','offers'])||
     !isRoom(v.room)||!count(v.visit)||!count(v.frame)||!point(v.x)||!point(v.y)||!terrain(v.ground)||
     Math.floor(v.x)<v.ground.x0||Math.floor(v.x)>=v.ground.x0+v.ground.width||
     Math.floor(v.y)<v.ground.y0||Math.floor(v.y)>=v.ground.y0+v.ground.height||
     (v.travelFramesLeft!==null&&!count(v.travelFramesLeft,0,32768))||
     !Array.isArray(v.lines)||v.lines.length>24||!v.lines.every(l=>words(l,200))||
     !Array.isArray(v.offers)||v.offers.length>120||!v.offers.every(offer))return false;
  return new Set(v.offers.map(o=>o.key)).size===v.offers.length;
}
function receipt(v:unknown):v is NineWireReceipt{
  return exact(v,['turn','visit','room','summary','crossed'])&&parseNineWireTurn(v.turn)!==null&&
    count(v.visit)&&isRoom(v.room)&&words(v.summary,256)&&typeof v.crossed==='boolean';
}
export function readNineControlIn(text:unknown):NineControlIn|null{
  const v=raw(text,512);
  if(!v||v.type!==NINE_CONTROL_INPUT)return null;
  if((v.kind==='hello'||v.kind==='state')&&exact(v,['type','kind']))return v as NineControlIn;
  return v.kind==='confirm'&&exact(v,['type','kind','nonce'])&&uuid(v.nonce)?v as NineControlIn:null;
}
export function readNineControlOut(text:unknown):NineControlOut|null{
  const v=raw(text,512);
  if(!v||v.type!==NINE_CONTROL_OUTPUT)return null;
  if(v.kind==='choice'&&exact(v,['type','kind','nonce','mode','save'])&&uuid(v.nonce)&&tag(v.mode,['create','reopen'])&&words(v.save,128))return v as NineControlOut;
  return v.kind==='state'&&exact(v,['type','kind','state'])&&tag(v.state,['selecting','draining-control','game-ready','held','unavailable'])?v as NineControlOut:null;
}
export function readNineGameIn(text:unknown):NineGameIn|null{
  const v=raw(text,1024);
  if(!v||v.type!==NINE_GAME_INPUT)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))return v as NineGameIn;
  if(!count(v.seq,1,0xffffffff))return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq']))return v as NineGameIn;
  if(v.kind==='move'&&exact(v,['type','kind','seq','direction'])&&isDirection(v.direction))return v as NineGameIn;
  if(v.kind==='lookup'&&exact(v,['type','kind','seq','turn'])&&parseNineWireTurn(v.turn))return v as NineGameIn;
  return v.kind==='act'&&exact(v,['type','kind','seq','offer','turn'])&&uuid(v.offer)&&parseNineWireTurn(v.turn)?v as NineGameIn:null;
}
export function readNineGameOut(text:unknown):NineGameOut|null{
  const v=raw(text,65536);
  if(!v||v.type!==NINE_GAME_OUTPUT)return null;
  if(v.kind==='ready'&&exact(v,['type','kind','scope','view','pending'])&&hash(v.scope)&&
     view(v.view)&&(v.pending===null||parseNineWireTurn(v.pending)&&v.view.offers.length===0))return v as NineGameOut;
  if(!count(v.seq,1,0xffffffff))return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq','view'])&&view(v.view))return v as NineGameOut;
  if(v.kind==='move'&&exact(v,['type','kind','seq','result','view'])&&tag(v.result,['moved','blocked','waited'])&&view(v.view))return v as NineGameOut;
  if(v.kind!=='result'||!exact(v,['type','kind','seq','turn','result','receipt','view']))return null;
  const t=parseNineWireTurn(v.turn),present=v.result==='committed'||v.result==='historical';
  if(!t||!tag(v.result,['committed','historical','not-run','absent','unknown'])||
     (present?!(receipt(v.receipt)&&sameNineWireTurn(t,v.receipt.turn)):v.receipt!==null))return null;
  const crossed=v.result==='committed'&&receipt(v.receipt)&&v.receipt.crossed;
  if(crossed?v.view!==null:!view(v.view))return null;
  if(v.result==='unknown'&&view(v.view)&&v.view.offers.length!==0)return null;
  return v as NineGameOut;
}
