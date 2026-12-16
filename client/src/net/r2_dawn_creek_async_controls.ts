import {attachKeyboard, InputSource, type KeyboardEventTarget} from './input.ts';
import {AnalogStick, mergeCmd, STICK_RADIUS_PX} from './joystick.ts';
import type {DawnCreekControlAction,DawnCreekControlFrame} from './r2_dawn_creek_local_controls.ts';

const journalMode='r2-dawn-creek-journal-async@1';
export type DawnCreekJournalAction='record-courier-work'|'witness-minimum';
type Intent={op:'move';x:number;y:number}|{op:DawnCreekControlAction|DawnCreekJournalAction};
type Command=Intent&{seq:number;visit:number};
type Denial=Readonly<{status:'denied';reason:string}>;
type Result=Readonly<{status:'ack';seq:number;frame:DawnCreekControlFrame;result:string}>|Denial;
interface AsyncControlHost {
  send(command:Readonly<Command>):Promise<unknown>;
  close():void|Promise<unknown>;
}
const denied=(reason:string):Denial=>Object.freeze({status:'denied',reason});
const terminal=denied('closed'), busy=denied('busy');
function object(value:unknown):Record<string,unknown>|null {
  return typeof value==='object'&&value!==null&&!Array.isArray(value)?value as Record<string,unknown>:null;
}
const nat=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const token=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(v);

function project(value:unknown):DawnCreekControlFrame|null {
  const f=object(value);
  if(!f||f.status!=='live'||!nat(f.ack)||!nat(f.visit)||typeof f.pending!=='boolean'||
    (f.area!=='dawn-town'&&f.area!=='creek-bay'))return null;
  const p=object(f.position), [w,h]=f.area==='dawn-town'?[32,24]:[96,72];
  if(!p||!finite(p.x)||!finite(p.y)||p.z!==0||p.x<0||p.y<0||p.x>=w||p.y>=h)return null;
  return Object.freeze({status:'live',area:f.area,ack:f.ack,visit:f.visit,pending:f.pending,
    position:Object.freeze({x:p.x,y:p.y,z:p.z})});
}

/** Confirmed control only: the trusted owner supplies a real initial frame
 * and a request function. No fetching, prediction, retry or transport. */
export function bindDawnCreekAsyncControls(initial:unknown,host:AsyncControlHost,keyboard:KeyboardEventTarget) {
  return bindConfirmed(initial,host,keyboard).controls;
}

/** Explicit owner-scoped local journal actions. Only the server confirms
 * achievement; a reply exposes ordinary pose/ack and a bounded status. */
export function bindDawnCreekJournalAsyncControls(mode:typeof journalMode, initial:unknown,
  host:AsyncControlHost,keyboard:KeyboardEventTarget) {
  if(mode!==journalMode)throw new Error('Explicit R2 journal async mode required');
  const {controls,emit}=bindConfirmed(initial,host,keyboard);
  return Object.freeze({...controls,journalAction(op:DawnCreekJournalAction) {
    if(op!=='record-courier-work'&&op!=='witness-minimum')
      return Promise.resolve(denied('invalid-journal-action'));
    return emit({op});
  }});
}
const isJournalAction=(op:unknown):op is DawnCreekJournalAction=>
  op==='record-courier-work'||op==='witness-minimum';
function bindConfirmed(initial:unknown,host:AsyncControlHost,keyboard:KeyboardEventTarget) {
  const baseline=project(initial);
  if(!baseline)throw new Error('Expected confirmed live R2 preview frame');
  const keys=new InputSource(),stick=new AnalogStick({maxRadius:STICK_RADIUS_PX});
  const clear=()=>{keys.clear();stick.end();};
  const detach=attachKeyboard(keyboard,keys);
  keyboard.addEventListener('blur',clear);
  let view:DawnCreekControlFrame|Denial=baseline;
  let inflight=false,stopped=false;
  function dispose() {
    if(stopped)return;
    stopped=true;view=terminal;clear();
    try {detach();keyboard.removeEventListener('blur',clear);}
    finally {try {void Promise.resolve(host.close()).catch(()=>{});}catch { /* retired first */ }}
  }
  async function emit(intent:Intent):Promise<Result> {
    if(stopped||view.status!=='live')return terminal;
    if(inflight)return busy;
    const prior=view, seq=prior.ack+1;
    if(!nat(seq)){dispose();return terminal;}
    inflight=true;
    try {
      const ack=object(await host.send(Object.freeze({...intent,seq,visit:prior.visit})));
      if(stopped)return terminal;
      const frame=project(ack?.frame),result=object(ack?.result);
      if(ack?.status!=='ack'||ack.seq!==seq||ack.replayed!==false||!frame||
        frame.ack!==seq||!token(result?.status)){dispose();return terminal;}
      const crossed=intent.op==='cross'&&result.status==='crossed';
      if(crossed ? frame.visit!==prior.visit+1||frame.area===prior.area||frame.pending
                 : frame.visit!==prior.visit||frame.area!==prior.area||result.status==='crossed'){
        dispose();return terminal;
      }
      if(crossed)clear();
      view=frame;
      return Object.freeze({status:'ack',seq,frame,result:result.status});
    } catch {dispose();return terminal;}
    finally {inflight=false;}
  }
  const controls=Object.freeze({
    view:()=>view,
    sample() {
      if(inflight)return Promise.resolve(stopped?terminal:busy);
      const {moveX:x,moveY:y}=mergeCmd(keys.nextCmd(),stick.vector());
      return emit({op:'move',x,y});
    },
    action:(op:DawnCreekControlAction)=>isJournalAction(op)
      ?Promise.resolve(denied('invalid-journal-action')):emit({op}),
    startStick(x:number,y:number){if(!stopped)stick.begin(x,y);},
    moveStick(x:number,y:number){if(!stopped)stick.moveTo(x,y);},
    release:clear, dispose,
  });
  return {controls,emit};
}
