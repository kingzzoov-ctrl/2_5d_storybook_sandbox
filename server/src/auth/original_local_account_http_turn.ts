/** One internal, native direct TLS HTTP request lifetime. Used to check the
 * exact login/register turn again after the async password KDF and before
 * any durable mutation, never exposed as a browser token. */
import { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isOriginalDirectTlsHttp1Socket } from '../net/r2_lowlands_direct_tls_observation.ts';
const requestTurnBrand=Symbol('original live local account request');
export type OriginalLocalAccountRequestTurn=Readonly<{[requestTurnBrand]:true}>;
type Purpose='login'|'register';
type Tracked=Readonly<{origin:string;use:Purpose;current:()=>boolean}>;
const turns=new WeakMap<OriginalLocalAccountRequestTurn,Tracked>();
function single(req:IncomingMessage,key:string){
  const r=req.headersDistinct[key];return r?.length===1&&typeof r[0]==='string'?r[0]:null;
}
export function pinOriginalLocalAccountRequestTurn(req:IncomingMessage,res:ServerResponse,origin:URL,path:string,use:Purpose){
  const c=req.socket;
  if(!(c instanceof TLSSocket)||!(req instanceof IncomingMessage)||!(res instanceof ServerResponse)||
    origin.protocol!=='https:'||(use!=='login'&&use!=='register'))return null;
  const expectedOrigin=origin.origin,expectedHost=origin.host.toLowerCase();
  let alive=true;
  const current=()=>alive&&req.socket===c&&res.req===req&&req.method==='POST'&&req.url===path&&
    req.httpVersionMajor===1&&req.httpVersionMinor===1&&single(req,'origin')===expectedOrigin&&
    single(req,'host')?.toLowerCase()===expectedHost&&!res.headersSent&&!res.destroyed&&!res.writableEnded&&
    isOriginalDirectTlsHttp1Socket(c);
  if(!current())return null;
  const turn=Object.freeze({[requestTurnBrand]:true as const});
  turns.set(turn,Object.freeze({origin:expectedOrigin,use,current}));
  return Object.freeze({turn,finish(){alive=false;turns.delete(turn);}});
}
export function originalLocalAccountRequestIsCurrent(turn:OriginalLocalAccountRequestTurn,origin:string,use:Purpose):boolean{
  const t=turns.get(turn);return !!t&&t.origin===origin&&t.use===use&&t.current();
}
