/** Exact wire for the selected supply-journey private operator control. */
export const DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT='r2-dawn-creek-orchard-sugar-private-control-input@1' as const;
export const DAWN_CREEK_ORCHARD_SUGAR_CONTROL_OUTPUT='r2-dawn-creek-orchard-sugar-private-control-output@1' as const;
export type DawnCreekOrchardSugarControlMode='create'|'reopen';
export type DawnCreekOrchardSugarControlState='selecting'|'draining-control'|'game-ready'|'held'|'unavailable';
export type DawnCreekOrchardSugarControlInput=Readonly<
  {type:typeof DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT;kind:'hello'}|
  {type:typeof DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT;kind:'status'}|
  {type:typeof DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT;kind:'confirm';nonce:string}
>;
export type DawnCreekOrchardSugarControlOutput=Readonly<
  {type:typeof DAWN_CREEK_ORCHARD_SUGAR_CONTROL_OUTPUT;kind:'choice';mode:DawnCreekOrchardSugarControlMode;nonce:string}|
  {type:typeof DAWN_CREEK_ORCHARD_SUGAR_CONTROL_OUTPUT;kind:'state';state:DawnCreekOrchardSugarControlState}
>;
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
const noncePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isDawnCreekOrchardSugarChoiceNonce=(v:unknown):v is string=>
  typeof v==='string'&&noncePattern.exec(v)?.[0]===v;
const isMode=(v:unknown):v is DawnCreekOrchardSugarControlMode=>v==='create'||v==='reopen';
export const isDawnCreekOrchardSugarControlState=(v:unknown):v is DawnCreekOrchardSugarControlState=>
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
export function readDawnCreekOrchardSugarControlInput(raw:unknown):DawnCreekOrchardSugarControlInput|null{
  const v=parse(raw);if(!v||v.type!==DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))
    return Object.freeze({type:DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT,kind:'hello'});
  if(v.kind==='status'&&exact(v,['type','kind']))
    return Object.freeze({type:DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT,kind:'status'});
  if(v.kind==='confirm'&&exact(v,['type','kind','nonce'])&&isDawnCreekOrchardSugarChoiceNonce(v.nonce))
    return Object.freeze({type:DAWN_CREEK_ORCHARD_SUGAR_CONTROL_INPUT,kind:v.kind,nonce:v.nonce});
  return null;
}
export function readDawnCreekOrchardSugarControlOutput(raw:unknown):DawnCreekOrchardSugarControlOutput|null{
  const v=parse(raw);if(!v||v.type!==DAWN_CREEK_ORCHARD_SUGAR_CONTROL_OUTPUT)return null;
  if(v.kind==='choice'&&exact(v,['type','kind','mode','nonce'])&&isMode(v.mode)&&isDawnCreekOrchardSugarChoiceNonce(v.nonce))
    return Object.freeze({type:DAWN_CREEK_ORCHARD_SUGAR_CONTROL_OUTPUT,kind:v.kind,mode:v.mode,nonce:v.nonce});
  if(v.kind==='state'&&exact(v,['type','kind','state'])&&isDawnCreekOrchardSugarControlState(v.state))
    return Object.freeze({type:DAWN_CREEK_ORCHARD_SUGAR_CONTROL_OUTPUT,kind:v.kind,state:v.state});
  return null;
}


import {DAWN_OWN_CREEK_ORCHARD_CHAPTER_OPS} from './r2_original_dawn_creek_orchard_private_play.ts';
import {readOriginalOrchardOwnCommand, type OrchardOwnOperation,type OrchardOwnWork} from './r2_original_orchard_private_play.ts';
export const DCOS_GAME_IN='r2-dawn-creek-orchard-sugar-game-input@1' as const;
export const DCOS_GAME_OUT='r2-dawn-creek-orchard-sugar-game-output@1' as const;
export const DCOS_REGIONS=Object.freeze(['dawn','creek','orchard','ferry','sugar'] as const);
export type DcosRegion=typeof DCOS_REGIONS[number];
export type DcosVisit=0|1|2|3|4|5|6|7|8;
export const DCOS_CROSS_OPS=Object.freeze([
  'depart-west','depart-north','board-k','land-north','board-north','land-k','return-north','return-west',
] as const);
export const DCOS_DAWN_OPS=Object.freeze([
  'read-a','read-b','report-at-office','choose-postal','take-postal','deliver-postal','return-postal','read-lamp','keep-bookmark',
] as const);
export const DCOS_ORCHARD_OPS=Object.freeze([
  'file-g','observe-h','observe-f','brake-m','brake-n','file-survey','take-first-wheat','reserve-j','file-j','file-paid-pair',
  'sow','harvest','pickup','cancel-j','mill-m','mill-n','handoff-k','dry-seal-k',
] as const satisfies readonly OrchardOwnOperation[]);
export const DCOS_FREIGHT_OPS=Object.freeze(['load','cancel-load','unload'] as const);
export const DCOS_SUGAR_OPS=Object.freeze([
  'read-low','read-north','dispatch','bake','choose-north','choose-south','place-north','place-south','take-north','take-south',
  'sign-dry','receive','read-k-receipt',
] as const);
export const DCOS_BUSINESS_OPS=Object.freeze([
  ...DCOS_DAWN_OPS,...DAWN_OWN_CREEK_ORCHARD_CHAPTER_OPS,...DCOS_ORCHARD_OPS,...DCOS_FREIGHT_OPS,...DCOS_SUGAR_OPS,
] as const);
export type DcosCrossOp=typeof DCOS_CROSS_OPS[number];
export type DcosBusinessOp=typeof DCOS_BUSINESS_OPS[number];
export type DcosOp=DcosBusinessOp|DcosCrossOp;
type CommandId=Readonly<{ref:string;attemptEpoch:string}>;
export type DcosOfferedWork=Readonly<{op:Exclude<DcosOp,OrchardOwnOperation>}|OrchardOwnWork>;
export type DcosBusinessCommand=Readonly<CommandId&(
  {op:Exclude<DcosBusinessOp,'report-at-office'|OrchardOwnOperation>}|OrchardOwnWork|
  {op:'report-at-office';aWet:boolean;bWet:boolean}
)>;
export type DcosCrossCommand=Readonly<CommandId&{op:DcosCrossOp}>;
export type DcosGameCommand=DcosBusinessCommand|DcosCrossCommand;
export type DcosGameReceipt=Readonly<CommandId&{op:DcosOp;frame:number;visit:DcosVisit;region:DcosRegion;summary:string}>;
export type DcosBusinessReceipt=DcosGameReceipt&Readonly<{op:DcosBusinessOp}>;
export type DcosDirection='north'|'east'|'south'|'west'|'wait';
export type DcosOffer=Readonly<DcosOfferedWork&{key:string}>;
export type DcosGroundView=Readonly<{x0:number;y0:number;width:number;height:number;cells:string}>;
export type DcosGameView=Readonly<{region:DcosRegion;visit:DcosVisit;frame:number;x:number;y:number;
  ground:DcosGroundView;voyageFramesLeft:number|null;lines:readonly string[];offers:readonly DcosOffer[]}>;
export type DcosGameResult='committed'|'historical'|'not-run'|'unknown'|'absent';
export type DcosGameIn=Readonly<
  {type:typeof DCOS_GAME_IN;kind:'hello'}|
  {type:typeof DCOS_GAME_IN;kind:'view';seq:number}|
  {type:typeof DCOS_GAME_IN;kind:'move';seq:number;direction:DcosDirection}|
  {type:typeof DCOS_GAME_IN;kind:'act';seq:number;command:DcosGameCommand;offer:string}|
  {type:typeof DCOS_GAME_IN;kind:'lookup';seq:number;command:DcosGameCommand}
>;
export type DcosGameOut=Readonly<
  {type:typeof DCOS_GAME_OUT;kind:'ready';scope:string;actor:string;attemptEpoch:string;view:DcosGameView}|
  {type:typeof DCOS_GAME_OUT;kind:'view';seq:number;view:DcosGameView}|
  {type:typeof DCOS_GAME_OUT;kind:'move';seq:number;result:'moved'|'blocked';view:DcosGameView}|
  {type:typeof DCOS_GAME_OUT;kind:'result';seq:number;command:DcosGameCommand;result:DcosGameResult;
    receipt:DcosGameReceipt|null;view:DcosGameView|null}
>;
const uuid=isDawnCreekOrchardSugarChoiceNonce;
const oneOf=<T extends string>(v:unknown,allowed:readonly T[]):v is T=>typeof v==='string'&&(allowed as readonly string[]).includes(v);
export const isDcosCrossOp=(v:unknown):v is DcosCrossOp=>oneOf(v,DCOS_CROSS_OPS);
export const isDcosBusinessOp=(v:unknown):v is DcosBusinessOp=>oneOf(v,DCOS_BUSINESS_OPS);
const anyOp=(v:unknown):v is DcosOp=>isDcosCrossOp(v)||isDcosBusinessOp(v);
const ids=(v:Record<string,unknown>)=>uuid(v.ref)&&uuid(v.attemptEpoch)&&v.ref!==v.attemptEpoch;
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
export const isDcosVisit=(v:unknown):v is DcosVisit=>integer(v)&&v<=8;
export const isDcosRegion=(v:unknown):v is DcosRegion=>oneOf(v,DCOS_REGIONS);
const direction=(v:unknown):v is DcosDirection=>oneOf(v,['north','east','south','west','wait'] as const);
const point=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<96&&!Object.is(v,-0);
const safeLine=(v:unknown):v is string=>typeof v==='string'&&v.length<=1024&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v);
const actorKey=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(v)?.[0]===v;
const sha=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
const idKeys=['op','ref','attemptEpoch'] as const;
const ownArgumentKeys=(op:OrchardOwnOperation):readonly string[]=>{
  if(op==='sow')return ['plot'];
  if(op==='harvest'||op==='pickup')return ['plot','plant'];
  if(op==='cancel-j'||op==='mill-m'||op==='mill-n'||op==='handoff-k')return ['jRef'];
  if(op==='dry-seal-k')return ['kRef'];
  return [];
};
function orchardArguments(v:Record<string,unknown>,op:OrchardOwnOperation,ref:string):OrchardOwnWork|null{
  const result=readOriginalOrchardOwnCommand({op,ref,...Object.fromEntries(ownArgumentKeys(op).map(k=>[k,v[k]]))});
  if(!result)return null;
  const {ref:_ref,...work}=result;
  return Object.freeze(work);
}
const shapeNonce='00000000-0000-4000-8000-000000000000';
export function readDcosOfferedWork(x:unknown,extra:readonly string[]=[]):DcosOfferedWork|null{
  try{
    const p=x&&typeof x==='object'?Object.getOwnPropertyDescriptor(x,'op'):null;
    if(!p||!Object.hasOwn(p,'value')||!anyOp(p.value))return null;
    const op=p.value;
    if(oneOf(op,DCOS_ORCHARD_OPS)){
      if(!exact(x,['op',...ownArgumentKeys(op),...extra]))return null;
      return orchardArguments(x,op,shapeNonce);
    }
    if(!exact(x,['op',...extra]))return null;
    return Object.freeze({op});
  }catch{return null;}
}
export function parseDcosBusinessCommand(v:unknown):DcosBusinessCommand|null{
  try{
    const k=v&&typeof v==='object'?Object.getOwnPropertyDescriptor(v,'op'):null;
    if(!k||!Object.hasOwn(k,'value')||!isDcosBusinessOp(k.value))return null;
    const op=k.value,args=oneOf(op,DCOS_ORCHARD_OPS)?ownArgumentKeys(op):op==='report-at-office'?['aWet','bWet']:[];
    if(!exact(v,[...idKeys,...args])||!ids(v))return null;
    const ref=v.ref as string,attemptEpoch=v.attemptEpoch as string;
    if(op==='report-at-office')return typeof v.aWet==='boolean'&&typeof v.bWet==='boolean'?
      Object.freeze({op,ref,attemptEpoch,aWet:v.aWet,bWet:v.bWet}):null;
    if(oneOf(op,DCOS_ORCHARD_OPS)){
      const work=orchardArguments(v,op,ref);
      return work?Object.freeze({...work,ref,attemptEpoch}):null;
    }
    return Object.freeze({op,ref,attemptEpoch});
  }catch{return null;}
}
export function parseDcosGameCommand(v:unknown):DcosGameCommand|null{
  try{
    if(exact(v,idKeys)&&isDcosCrossOp(v.op)&&ids(v))
      return Object.freeze({op:v.op,ref:v.ref as string,attemptEpoch:v.attemptEpoch as string});
    return parseDcosBusinessCommand(v);
  }catch{return null;}
}
export function sameDcosGameCommand(a:DcosGameCommand,b:DcosGameCommand):boolean{
  const x=parseDcosGameCommand(a),y=parseDcosGameCommand(b);
  return x!==null&&y!==null&&JSON.stringify(x)===JSON.stringify(y);
}
export function matchesDcosOffer(o:DcosOfferedWork,c:DcosGameCommand):boolean{
  if(o.op!==c.op)return false;
  if(!oneOf(c.op,DCOS_ORCHARD_OPS))return true;
  const a=o as unknown as Record<string,unknown>,b=c as unknown as Record<string,unknown>;
  return ownArgumentKeys(c.op).every(k=>Object.hasOwn(a,k)&&Object.hasOwn(b,k)&&a[k]===b[k]);
}
function packet(raw:unknown,max:number):Record<string,unknown>|null{
  if(typeof raw!=='string'||!raw||raw.length>max)return null;
  try{
    const v:unknown=JSON.parse(raw);
    return v!==null&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&JSON.stringify(v)===raw
      ?v as Record<string,unknown>:null;
  }catch{return null;}
}
export function readDcosGameIn(raw:unknown):DcosGameIn|null{
  const v=packet(raw,8192);
  if(!v||v.type!==DCOS_GAME_IN)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))return Object.freeze({type:DCOS_GAME_IN,kind:v.kind});
  if(!integer(v.seq)||v.seq===0)return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq']))return Object.freeze({type:DCOS_GAME_IN,kind:v.kind,seq:v.seq as number});
  if(v.kind==='move'&&exact(v,['type','kind','seq','direction'])&&direction(v.direction))
    return Object.freeze({type:DCOS_GAME_IN,kind:v.kind,seq:v.seq as number,direction:v.direction});
  if((v.kind==='act'||v.kind==='lookup')&&exact(v,v.kind==='act'?['type','kind','seq','command','offer']:['type','kind','seq','command'])){
    const command=parseDcosGameCommand(v.command);
    if(!command)return null;
    if(v.kind==='lookup')return Object.freeze({type:DCOS_GAME_IN,kind:v.kind,seq:v.seq as number,command});
    if(uuid(v.offer))return Object.freeze({type:DCOS_GAME_IN,kind:v.kind,seq:v.seq as number,command,offer:v.offer});
  }
  return null;
}
function ground(v:unknown):v is DcosGroundView{
  return exact(v,['x0','y0','width','height','cells'])&&integer(v.x0)&&integer(v.y0)&&integer(v.width)&&integer(v.height)&&
    v.width>0&&v.width<=15&&v.height>0&&v.height<=15&&v.x0+v.width<=96&&v.y0+v.height<=96&&
    typeof v.cells==='string'&&v.cells.length===v.width*v.height&&/^[.X#~]+$/.exec(v.cells)?.[0]===v.cells;
}
function view(v:unknown):v is DcosGameView{
  if(!exact(v,['region','visit','frame','x','y','ground','voyageFramesLeft','lines','offers'])||!isDcosRegion(v.region)||!isDcosVisit(v.visit)||
     !integer(v.frame)||(v.region==='ferry'?(!integer(v.voyageFramesLeft)||v.voyageFramesLeft>480):v.voyageFramesLeft!==null)||!point(v.x)||!point(v.y)||!ground(v.ground)||!Array.isArray(v.lines)||v.lines.length>16||!v.lines.every(safeLine)||
     !Array.isArray(v.offers)||v.offers.length>64)return false;
  const keys=new Set(),ops=new Set();
  return v.offers.every(o=>{
    const decoded=readDcosOfferedWork(o,['key']);
    if(!decoded||!o||!uuid(o.key)||keys.has(o.key))return false;
    const signature=JSON.stringify(decoded);if(ops.has(signature))return false;
    keys.add(o.key);ops.add(signature);return true;
  });
}
const result=(v:unknown):v is DcosGameResult=>oneOf(v,['committed','historical','not-run','unknown','absent'] as const);
export function readDcosGameReceipt(v:unknown,c:DcosGameCommand):DcosGameReceipt|null{
  if(!exact(v,['op','ref','attemptEpoch','frame','visit','region','summary'])||v.op!==c.op||v.ref!==c.ref||
     v.attemptEpoch!==c.attemptEpoch||!integer(v.frame)||!isDcosVisit(v.visit)||!isDcosRegion(v.region)||!safeLine(v.summary))return null;
  return Object.freeze({op:c.op,ref:c.ref,attemptEpoch:c.attemptEpoch,frame:v.frame,visit:v.visit,region:v.region,summary:v.summary});
}
export function readDcosGameOut(raw:unknown):DcosGameOut|null{
  const v=packet(raw,64*1024);
  if(!v||v.type!==DCOS_GAME_OUT)return null;
  if(v.kind==='ready'&&exact(v,['type','kind','scope','actor','attemptEpoch','view'])&&sha(v.scope)&&actorKey(v.actor)&&
    uuid(v.attemptEpoch)&&view(v.view))return v as unknown as DcosGameOut;
  if(!integer(v.seq)||v.seq===0)return null;
  if(v.kind==='view'&&exact(v,['type','kind','seq','view'])&&view(v.view))return v as unknown as DcosGameOut;
  if(v.kind==='move'&&exact(v,['type','kind','seq','result','view'])&&oneOf(v.result,['moved','blocked'] as const)&&view(v.view))
    return v as unknown as DcosGameOut;
  if(v.kind==='result'&&exact(v,['type','kind','seq','command','result','receipt','view'])&&result(v.result)&&
     (v.view===null||view(v.view))){
    const c=parseDcosGameCommand(v.command);
    if(!c)return null;
    const positive=v.result==='committed'||v.result==='historical';
    if(positive?readDcosGameReceipt(v.receipt,c)!==null:v.receipt===null)return v as unknown as DcosGameOut;
  }
  return null;
}
