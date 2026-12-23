/** Optional existing direct HTTPS server selects this account handler. This
 * module never creates a server, opens an auth file or selects a route itself. */
import { IncomingMessage,ServerResponse } from 'node:http';
import { TLSSocket } from 'node:tls';
import { isIP } from 'node:net';
import { isOriginalDirectTlsHttp1Socket } from '../net/r2_lowlands_direct_tls_observation.ts';
import { isOriginalLocalAccountAuthenticator,type LocalAccountAuthenticator,type LocalAuthSession } from './original_local_accounts.ts';
import { pinOriginalLocalAccountRequestTurn } from './original_local_account_http_turn.ts';
const authenticControllers=new WeakMap<object,LocalAccountAuthenticator>();

const cookieName='__Host-storybook-account',bodyMax=4096,maxHttp=32,windowMs=60_000,remoteCap=8,tableCap=2048;
const route=(x:unknown):x is string=>typeof x==='string'&&/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){1,5}$/.exec(x)?.[0]===x;
const token=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.exec(x)?.[0]===x&&
  Buffer.from(x,'base64url').toString('base64url')===x;
const cookieFlags='; Path=/; Secure; HttpOnly; SameSite=Strict';
const newCookie=(value:string)=>cookieName+'='+value+cookieFlags;
const clearedCookie=cookieName+'='+cookieFlags+'; Max-Age=0';
type Choice=Readonly<{registerPath:string;loginPath:string;logoutPath:string}>;
type Peer=Readonly<{c:TLSSocket;remote:string}>;
type Bucket={until:number;attempts:number};
const header=(r:IncomingMessage,h:string):string|null=>{
  const one=r.headersDistinct[h];return one?.length===1&&typeof one[0]==='string'?one[0]:null;
};
function exactBody(raw:unknown,fields:readonly string[]):Record<string,unknown>|null{
  if(raw===null||typeof raw!=='object'||Object.getPrototypeOf(raw)!==Object.prototype)return null;
  const obj=raw as Record<string,unknown>;
  return Object.keys(obj).length===fields.length&&fields.every(k=>Object.hasOwn(obj,k))?obj:null;
}
function cookieToken(r:IncomingMessage){
  const text=header(r,'cookie');if(!text||text.length>4096)return null;
  let seen=false,found:string|null=null;
  for(const chunk of text.split(';')){
    const s=chunk.trim(),cut=s.indexOf('=');
    if(cut<1||s.slice(0,cut)!==cookieName)continue;
    if(seen)return null;seen=true;found=s.slice(cut+1);
  }
  return token(found)?found:null;
}
function smallBody(req:IncomingMessage,declared:number):Promise<unknown>{
  return new Promise((resolve,reject)=>{
    let full=0,done=false;const chunks:Buffer[]=[];
    const until=setTimeout(()=>finish(Error('Bounded account request timed out')),5000);
    until.unref();
    function finish(error?:Error){
      if(done)return;done=true;clearTimeout(until);
      req.removeListener('data',onData);req.removeListener('end',onEnd);
      req.removeListener('aborted',onAbort);req.removeListener('error',onError);
      if(error){
        // Keep a one-shot handler until the owned connection is closed;
        // a late socket error after the bounded parse is not a process crash.
        req.once('error',()=>{});req.pause();reject(error);return;
      }
      try{
        if(full!==declared)throw Error('Unconfirmed body content length');
        const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,full));
        resolve(JSON.parse(raw));
      }catch(e){reject(e);}
    }
    function onData(chunk:Buffer|string){
      if(!Buffer.isBuffer(chunk)||chunk.byteLength+full>declared||chunk.byteLength>bodyMax){
        finish(Error('Account request body invalid or too large'));return;
      }
      full+=chunk.byteLength;chunks.push(chunk);
    }
    function onEnd(){finish();}
    function onAbort(){finish(Error('Original account transport aborted'));}
    function onError(){finish(Error('Original account request error'));}
    req.on('data',onData);req.once('end',onEnd);req.once('aborted',onAbort);req.once('error',onError);
  });
}

/** Same-origin direct TLS only; forwarded headers, arbitrary req.user and
 * gameplay reconnect snapshots are never identity evidence. */
export function configureLocalAccountHttp(selected:Choice,accounts:LocalAccountAuthenticator){
  if(!isOriginalLocalAccountAuthenticator(accounts))throw Error('The original native account directory is required');
  const choice=Object.freeze({...selected}),origin=new URL(accounts.origin);
  const paths=[choice.registerPath,choice.loginPath,choice.logoutPath] as const;
  if(origin.protocol!=='https:'||origin.origin!==accounts.origin||!paths.every(route)||new Set(paths).size!==3)
    throw Error('Exact same-origin account POST routes must be intentionally selected');
  let underway=0,high=0;
  const buckets=new Map<string,Bucket>();
  function peer(req:IncomingMessage):Peer|null{
    if(!(req instanceof IncomingMessage)||req.httpVersionMajor!==1||req.httpVersionMinor!==1||
       header(req,'origin')!==origin.origin||header(req,'host')?.toLowerCase()!==origin.host.toLowerCase())return null;
    const c=req.socket;
    if(!(c instanceof TLSSocket)||!isOriginalDirectTlsHttp1Socket(c))return null;
    const remote=c.remoteAddress;
    return typeof remote==='string'&&isIP(remote)?Object.freeze({c,remote}):null;
  }
  function quota(remote:string){
    const now=Date.now();if(!Number.isSafeInteger(now)||now<0)return false;
    high=Math.max(high,now);
    let b=buckets.get(remote);
    if(b&&high>=b.until){buckets.delete(remote);b=undefined;}
    if(!b){
      if(buckets.size>=tableCap)
        for(const [k,v]of buckets)if(high>=v.until)buckets.delete(k);
      if(buckets.size>=tableCap)return false;
      b={until:high+windowMs,attempts:0};buckets.set(remote,b);
    }
    if(b.attempts>=remoteCap)return false;
    b.attempts++;
    return true;
  }
  const respond=(res:ServerResponse,status:number,clearOrFresh?:string,close=false)=>{
    if(res.headersSent||res.destroyed||res.writableEnded)return false;
    const headers:Record<string,string>={'cache-control':'no-store','content-type':'application/json; charset=utf-8',
      'cross-origin-resource-policy':'same-origin','referrer-policy':'no-referrer','x-content-type-options':'nosniff'};
    if(clearOrFresh)headers['set-cookie']=clearOrFresh;
    if(close)headers.connection='close';
    res.writeHead(status,headers);
    res.end(status===204?undefined:'{"ok":false}');
    return true;
  };
  /** Same-origin cookie preauthentication only for this actual req/C.
   * The selected parser must still affirm the RFC opening before game authority. */
  function localWebSocketSession(req:IncomingMessage,c:TLSSocket):LocalAuthSession|null{
    const before=peer(req);
    if(req.method!=='GET'||before?.c!==c)return null;
    const bearer=cookieToken(req),s=bearer?accounts.recognizeCookie(bearer):null;
    return s&&peer(req)?.c===c&&accounts.inspectSession(s)?.session==='authenticated'?s:null;
  }
  /** Native same-origin document navigation need not send Origin. This read
   * only restores an existing cookie to an opaque account S. It is neither
   * WebSocket acceptance nor role/custody or a page/session grant. */
  function localPageSession(req:IncomingMessage,c:TLSSocket,exactPath:string):LocalAuthSession|null{
    if(typeof exactPath!=='string'||
        /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+){0,5}$/.exec(exactPath)?.[0]!==exactPath||exactPath==='/ws')return null;
    const here=()=>{
      if(!(req instanceof IncomingMessage)||!(c instanceof TLSSocket)||req.socket!==c||req.url!==exactPath||
          req.method!=='GET'||req.httpVersionMajor!==1||req.httpVersionMinor!==1||
          !isOriginalDirectTlsHttp1Socket(c)||header(req,'host')?.toLowerCase()!==origin.host.toLowerCase()||
          req.headersDistinct['upgrade']!==undefined||req.headersDistinct['transfer-encoding']!==undefined||
          req.headersDistinct['content-length']!==undefined||
          (req.headersDistinct['origin']!==undefined&&header(req,'origin')!==origin.origin))return false;
      const site=header(req,'sec-fetch-site');
      return (site==='none'||site==='same-origin')&&header(req,'sec-fetch-mode')==='navigate'&&
        header(req,'sec-fetch-dest')==='document';
    };
    if(!here())return null;
    const value=cookieToken(req),s=value?accounts.recognizeCookie(value):null;
    return s&&accounts.inspectSession(s)?.session==='authenticated'&&here()?s:null;
  }
  async function handleAccountPost(req:IncomingMessage,res:ServerResponse):Promise<boolean>{
    const path=req.url;
    if(path!==choice.loginPath&&path!==choice.registerPath&&path!==choice.logoutPath)return false;
    const original=peer(req);
    if(!original||!(res instanceof ServerResponse)||res.req!==req||req.method!=='POST'){
      try{respond(res,403,undefined,true);}catch{/* do not log auth material */}
      return true;
    }
    const declare=header(req,'content-length'),type=header(req,'content-type'),len=declare===null?NaN:Number(declare);
    if(req.headersDistinct['transfer-encoding']!==undefined||!declare||String(len)!==declare||
      !Number.isSafeInteger(len)||len<2||len>bodyMax||
      (type!=='application/json'&&type?.toLowerCase()!=='application/json; charset=utf-8')){
      respond(res,400,undefined,true);return true;
    }
    if(underway>=maxHttp||(path!==choice.logoutPath&&!quota(original.remote))){
      respond(res,429,undefined,true);return true;
    }
    underway++;
    const current=()=>res.req===req&&!res.headersSent&&!res.destroyed&&!res.writableEnded&&
      peer(req)?.c===original.c&&req.method==='POST'&&req.url===path;
    const turn=path===choice.logoutPath?null:
      pinOriginalLocalAccountRequestTurn(req,res,origin,path,path===choice.loginPath?'login':'register');
    try{
      const parsed=await smallBody(req,len);
      if(!current())return true;
      if(path===choice.loginPath){
        const b=exactBody(parsed,['login','password']),bearer=b&&turn&&await accounts.login(b.login,b.password,turn.turn);
        if(current())respond(res,token(bearer)?204:401,token(bearer)?newCookie(bearer):undefined);
      }else if(path===choice.registerPath){
        const b=exactBody(parsed,['invite','login','displayName','password']);
        const added=b&&turn&&await accounts.register(b.invite,b.login,b.displayName,b.password,turn.turn);
        if(current())respond(res,added?204:400);
      }else{
        const before=cookieToken(req),session=before?accounts.recognizeCookie(before):null;
        const explicit=exactBody(parsed,[])&&session!==null&&current()&&accounts.revokeOwnSession(session);
        if(current())respond(res,explicit?204:401,explicit?clearedCookie:undefined);
      }
    }catch{
      if(current())try{respond(res,400,undefined,true);}catch{/* socket may be gone */}
    }finally{turn?.finish();underway--;}
    return true;
  }
  const controller=Object.freeze({handleAccountPost,localWebSocketSession,localPageSession});
  authenticControllers.set(controller,accounts);
  return controller;
}
export type LocalAccountHttpController=ReturnType<typeof configureLocalAccountHttp>;
export function isLocalAccountControllerOf(controller:LocalAccountHttpController,accounts:LocalAccountAuthenticator):boolean{
  return authenticControllers.get(controller)===accounts&&isOriginalLocalAccountAuthenticator(accounts);
}
