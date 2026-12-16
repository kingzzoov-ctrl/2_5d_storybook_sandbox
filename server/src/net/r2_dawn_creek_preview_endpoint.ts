/** Captive R2 service seam. The enclosing server authenticates the principal;
 * this module does not start transport, accept login claims, or discover rooms. */
type Frame = Readonly<{status:'live';area:'dawn-town'|'creek-bay';visit:number;ack:number;
  pending:boolean;position:Readonly<{x:number;y:number;z:number}>|null}>;
type Denied = Readonly<{status:'denied';reason:string}>;
type Ack = Readonly<{status:'ack';seq:number;replayed:boolean;
  result:Readonly<{status:string;reason?:string}>;frame:Frame|Denied}>;
interface Port {
  read():Frame|Denied;
  send(command:unknown):Ack|Denied;
  close():void;
}
type Seat=Readonly<{actorId:string;open:()=>{status:'connected';port:Port}|Denied}>;
type Scope=Readonly<{profile:string;worldSaveId:string;saveEpoch:string}>;
type Grant=Scope&Readonly<{actorId:string}>;
const deny=(reason:string):Denied=>Object.freeze({status:'denied',reason});
const absent=deny('not-authorized');
const closed=deny('closed');
const malformed=deny('invalid-request');
const atom=(value:string)=>/^[a-z0-9][a-z0-9-]{0,63}$/.test(value);
function project(frame:Frame) {
  const p=frame.position;
  return Object.freeze({status:frame.status,area:frame.area,visit:frame.visit,ack:frame.ack,
    pending:frame.pending,position:p===null?null:Object.freeze({x:p.x,y:p.y,z:p.z})});
}
function command(raw:string): unknown {
  if(typeof raw!=='string'||raw.length>256)return null;
  let input:unknown;
  try {input=JSON.parse(raw);} catch {return null;}
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const keys=Object.keys(input).sort().join(',');
  if(keys!=='op,seq,visit'&&keys!=='op,seq,visit,x,y')return null;
  return input;
}

export function createDawnCreekPreviewEndpoint<Principal>(mode:'in-process-r2-preview-endpoint@1',
  scope:Scope,seats:readonly Seat[],authorize:(principal:Principal)=>Grant|null) {
  if(mode!=='in-process-r2-preview-endpoint@1')throw new Error('Explicit captive preview endpoint required');
  const {profile,worldSaveId,saveEpoch}=scope;
  const configured=new Map(seats.map(seat=>[seat.actorId,seat.open]));
  if(configured.size!==seats.length)throw new Error('Duplicate configured preview seat');
  const used=new Set<string>();
  return Object.freeze({open(principal:Principal) {
    function grant() {
      const a=authorize(principal);
      return a&&a.profile===profile&&a.worldSaveId===worldSaveId&&a.saveEpoch===saveEpoch?a:null;
    }
    const a=grant();
    if(!a||used.has(a.actorId))return absent;
    const open=configured.get(a.actorId);
    if(!open)return absent;
    const actor=a.actorId;
    used.add(actor); // Reserve before installer invocation, even on failure.
    const connection=open();
    if(connection.status!=='connected')return absent;
    const port=connection.port;
    let retired=false;
    function close() {
      if(retired)return false;
      retired=true;
      port.close();
      return true;
    }
    function active() {
      if(retired)return false;
      if(grant()?.actorId===actor)return true;
      close();
      return false;
    }
    const endpoint=Object.freeze({
      read() {
        if(!active())return closed;
        const f=port.read();
        if(f.status!=='live'){close();return closed;}
        return project(f);
      },
      dispatch(raw:string) {
        if(!active())return closed;
        const input=command(raw);
        if(input===null)return malformed;
        const result=port.send(input);
        if(result.status==='denied') {
          if(result.reason==='closed'){close();return closed;}
          return deny(atom(result.reason)?result.reason:'command-rejected');
        }
        if(result.frame.status!=='live'){close();return closed;}
        return Object.freeze({status:'ack' as const,seq:result.seq,replayed:result.replayed,
          frame:project(result.frame),
          result:Object.freeze({status:atom(result.result.status)?result.result.status:'unknown',
            ...(result.result.reason&&atom(result.result.reason)?{reason:result.result.reason}:{})})});
      },
      close,
    });
    return Object.freeze({status:'connected' as const,endpoint});
  }});
}
