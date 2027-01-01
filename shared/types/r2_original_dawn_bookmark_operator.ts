/** Exact wire for the selected private Dawn @3 operator control, not the
 * game protocol and not a permission to create/reopen a database. No caller
 * actor, path, format, installation, session or grant enters these messages.
 * An actual native peer/current owner and the lexical selected-choice nonce
 * are checked by the operator composition before any physical file I/O. */
export const DAWN_BOOKMARK_CONTROL_INPUT='r2-dawn-bookmark-private-control-input@1' as const;
export const DAWN_BOOKMARK_CONTROL_OUTPUT='r2-dawn-bookmark-private-control-output@1' as const;
export type DawnBookmarkControlMode='create'|'reopen';
export type DawnBookmarkControlState='selecting'|'draining-control'|'game-ready'|'held'|'unavailable';
export type DawnBookmarkControlInput=Readonly<
  {type:typeof DAWN_BOOKMARK_CONTROL_INPUT;kind:'hello'}|
  {type:typeof DAWN_BOOKMARK_CONTROL_INPUT;kind:'status'}|
  {type:typeof DAWN_BOOKMARK_CONTROL_INPUT;kind:'confirm';nonce:string}
>;
export type DawnBookmarkControlOutput=Readonly<
  {type:typeof DAWN_BOOKMARK_CONTROL_OUTPUT;kind:'choice';mode:DawnBookmarkControlMode;nonce:string}|
  {type:typeof DAWN_BOOKMARK_CONTROL_OUTPUT;kind:'state';state:DawnBookmarkControlState}
>;
function exact(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)return false;
  return Reflect.ownKeys(v).length===keys.length&&keys.every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k);
    return d!==undefined&&Object.hasOwn(d,'value');
  });
}
const noncePattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isDawnBookmarkChoiceNonce=(v:unknown):v is string=>
  typeof v==='string'&&noncePattern.exec(v)?.[0]===v;
const isMode=(v:unknown):v is DawnBookmarkControlMode=>v==='create'||v==='reopen';
export const isDawnBookmarkControlState=(v:unknown):v is DawnBookmarkControlState=>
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
export function readDawnBookmarkControlInput(raw:unknown):DawnBookmarkControlInput|null{
  const v=parse(raw);if(!v||v.type!==DAWN_BOOKMARK_CONTROL_INPUT)return null;
  if(v.kind==='hello'&&exact(v,['type','kind']))
    return Object.freeze({type:DAWN_BOOKMARK_CONTROL_INPUT,kind:'hello'});
  if(v.kind==='status'&&exact(v,['type','kind']))
    return Object.freeze({type:DAWN_BOOKMARK_CONTROL_INPUT,kind:'status'});
  if(v.kind==='confirm'&&exact(v,['type','kind','nonce'])&&isDawnBookmarkChoiceNonce(v.nonce))
    return Object.freeze({type:DAWN_BOOKMARK_CONTROL_INPUT,kind:v.kind,nonce:v.nonce});
  return null;
}
export function readDawnBookmarkControlOutput(raw:unknown):DawnBookmarkControlOutput|null{
  const v=parse(raw);if(!v||v.type!==DAWN_BOOKMARK_CONTROL_OUTPUT)return null;
  if(v.kind==='choice'&&exact(v,['type','kind','mode','nonce'])&&isMode(v.mode)&&isDawnBookmarkChoiceNonce(v.nonce))
    return Object.freeze({type:DAWN_BOOKMARK_CONTROL_OUTPUT,kind:v.kind,mode:v.mode,nonce:v.nonce});
  if(v.kind==='state'&&exact(v,['type','kind','state'])&&isDawnBookmarkControlState(v.state))
    return Object.freeze({type:DAWN_BOOKMARK_CONTROL_OUTPUT,kind:v.kind,state:v.state});
  return null;
}
