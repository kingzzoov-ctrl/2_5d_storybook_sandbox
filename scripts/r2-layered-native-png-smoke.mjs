/** FND799: exact R2 native art diagnostic, no game room, server or player browser. */
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildLayeredLocalPackage} from './build-r2-layered-local-mount.mjs';

const origin='https://r2-package-native.invalid';
const entry='layered-local-mount.mjs';
const home=origin+'/pkg/';
const types=new Map([
  [entry,'application/javascript'],['assets/neutral-back.json','application/json'],
  ['assets/neutral-back.png','image/png'],['assets/neutral-face.json','application/json'],
  ['assets/neutral-face.png','image/png'],
]);
// A changed package must deliberately re-pin and pass Chromium; do not auto-approve new bytes.
const pins=new Map(Object.entries({
  'layered-local-mount.mjs':'6ae6a0c8e86c020570f2cc9121a6401338f1d5bb5f2adaafc2b542262899a21a',
  'assets/neutral-back.json':'a0a650a2ddf5e9a98118637acdf3ac61e4fc4648cad4ae9c300332fc8c2e4101',
  'assets/neutral-back.png':'2b1512cc8e7108e4212e51fb629d90374a1dd2f64ae9ef8a11c14f6c3a633aac',
  'assets/neutral-face.json':'dbdd10d2b2c43b87f0df1712631ca1b325d6bee939bdf493168b4792098a5d0b',
  'assets/neutral-face.png':'4c3bc18301e6b34862dd292357d70b0c73c75cd984835dfb202df3ab90c05a44',
}));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=(reason)=>({status:'fail',reason});
const unsupported=(reason)=>({status:'unsupported',reason});
export const nativeProbeOrigin=origin;

export function createNativeFixtureResponse(files,fault='none') {
  if(!['none','tamper','short','redirect'].includes(fault)||files.size!==pins.size)throw new Error('invalid fixture');
  const owned=new Map();
  for(const [key,expected] of pins) {
    const bytes=files.get(key);
    if(!Buffer.isBuffer(bytes)||bytes.length>1024*1024||digest(bytes)!==expected) throw new Error('wrong pinned artifact');
    owned.set(key,Buffer.from(bytes));
  }
  return function response(request) {
    if(request?.method!=='GET'||typeof request.url!=='string'||!request.url.startsWith(home))return null;
    const name=request.url.slice(home.length);
    const type=name===''?'text/html; charset=utf-8':types.get(name);
    if(!type)return null;
    const headers=[
      {name:'Content-Type',value:type},{name:'Cache-Control',value:'no-store'},
      {name:'X-Content-Type-Options',value:'nosniff'},
    ];
    let body;
    if(name==='') {
      headers.push({name:'Content-Security-Policy',value:"default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'"});
      body=Buffer.from('<!doctype html><meta charset="utf-8"><title>Offline native R2 art diagnostic</title>');
    } else {
      body=owned.get(name);
      if(name==='assets/neutral-face.png') {
        if(fault==='tamper'){body=Buffer.from(body);body[30]^=1;}
        if(fault==='short')body=body.subarray(0,body.length-1);
        if(fault==='redirect')return {name,responseCode:302,responseHeaders:[...headers,{name:'Location',value:home+'forbidden-redirect'}]};
      }
    }
    return {name,responseCode:200,responseHeaders:headers,body:body.toString('base64')};
  };
}

function pipeProtocol(child,dispatch) {
  const output=child.stdio[3],input=child.stdio[4];
  let serial=0,buffer=Buffer.alloc(0),dead=false;
  const pending=new Map();
  const stop=()=>{
    if(dead)return;
    dead=true;
    for(const {reject,timer} of pending.values()){clearTimeout(timer);reject(new Error('CDP pipe closed'));}
    pending.clear();
  };
  child.on('error',stop);child.on('exit',stop);input.on('error',stop);output.on('error',stop);
  input.on('data',bytes=>{
    if(dead)return;
    if(buffer.length+bytes.length>2*1024*1024){stop();return;}
    buffer=Buffer.concat([buffer,bytes]);
    let end;
    while(!dead&&(end=buffer.indexOf(0))>=0) {
      const packet=buffer.subarray(0,end);buffer=buffer.subarray(end+1);
      let msg;
      try {msg=JSON.parse(packet.toString('utf8'));}catch {stop();return;}
      if(!msg||typeof msg!=='object'||Array.isArray(msg)){stop();return;}
      if(msg.id!==undefined) {
        const waiter=pending.get(msg.id);
        if(!waiter)continue;
        pending.delete(msg.id);clearTimeout(waiter.timer);
        if(msg.error)waiter.reject(new Error('CDP command rejected'));else waiter.ok(msg.result??{});
      } else dispatch(msg);
    }
  });
  return (method,params={},sessionId)=>new Promise((ok,reject)=>{
    if(dead||pending.size>=24){reject(new Error('CDP unavailable'));return;}
    const id=++serial;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP deadline'));},5000);
    pending.set(id,{ok,reject,timer});
    output.write(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})})+'\0',e=>{if(e)stop();});
  });
}

const expected={kind:'art-probe',rgba:[96,66,54,255],size:[128,128],center:[.5,19/128],foot:[4.5,12.5,0]};
const same=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
async function scenario(send,session,response,fault) {
  const here=await send('Runtime.evaluate',{expression:'location.origin === '+JSON.stringify(origin)+' && isSecureContext === true && typeof crypto.subtle.digest === "function" && typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function"',returnByValue:true},session);
  if(here.result?.value!==true)throw new Error('native secure context unavailable');
  const run=async (expression)=>{
    const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},session);
    if(r.exceptionDetails)throw new Error('native evaluation failed: '+String(r.exceptionDetails.exception?.description??r.exceptionDetails.text).slice(0,160));
    return r.result?.value;
  };
  if(!same(await run('(async()=>Object.keys(await import('+JSON.stringify(home+entry)+')).sort())()'),
    ['mountR2LayeredLocalPackage','probeR2LayeredLocalPackage']))throw new Error('unexpected native package exports');
  if(!same(response.requests,['',entry]))throw new Error('package import was not inert');
  const result=await run('(async()=>{const m=await import('+JSON.stringify(home+entry)+');try{return {ok:true,value:await m.probeR2LayeredLocalPackage()};}catch(e){return {ok:false,message:String(e?.message)};}})()');
  const error = fault==='tamper'?'Layered package art approval or readback failed':fault==='short'?'Layered asset differs from its declared length':'Failed to fetch';
  if(fault==='none'?!same(result,{ok:true,value:expected}):!same(result,{ok:false,message:error}))throw new Error('unexpected actual native art result '+fault+': '+JSON.stringify(result).slice(0,180));
  if(!same([...response.requests].sort(),['',...types.keys()].sort()))throw new Error('unexpected art requests');
}

async function runBrowser(browser,profile,files) {
  const child=spawn('/usr/bin/timeout',['--kill-after=4s','45s','/usr/bin/unshare','--net','--fork','--kill-child=TERM','--',
    '/usr/sbin/runuser','--user','nobody','--preserve-environment','--',browser,'--headless','--no-first-run',
    '--no-default-browser-check','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync',
    '--disable-extensions','--disable-default-apps','--user-data-dir='+join(profile,'browser-profile'),
    '--remote-debugging-pipe','about:blank'],
    {cwd:profile,env:{PATH:'/usr/bin:/bin',HOME:profile,LANG:'C.UTF-8',XDG_CONFIG_HOME:join(profile,'config'),XDG_CACHE_HOME:join(profile,'cache')},
      stdio:['ignore','ignore','ignore','pipe','pipe']});
  const ended=new Promise(ok=>{child.once('close',ok);});
  const sessions=new Map(),events=new Map();
  let violated=false;
  const send=pipeProtocol(child,msg=>{
    if(msg.method==='Page.loadEventFired')events.get(msg.sessionId)?.();
    if(msg.method!=='Fetch.requestPaused')return;
    const ctx=sessions.get(msg.sessionId),p=msg.params;
    if(typeof p?.requestId!=='string'||p.requestId.length>120){violated=true;return;}
    const item=ctx?.answer(p.request);
    if(!item||ctx.requests.includes(item.name)||ctx.requests.length>=6||p.responseStatusCode!==undefined) {
      violated=true;void send('Fetch.failRequest',{requestId:p.requestId,errorReason:'BlockedByClient'},msg.sessionId).catch(()=>{});
      return;
    }
    const {name,...reply}=item;ctx.requests.push(name);
    void send('Fetch.fulfillRequest',{requestId:p.requestId,...reply},msg.sessionId).catch(()=>{violated=true;});
  });
  let started=false;
  try {
    await send('Browser.getVersion');
    started=true;
    for(const fault of ['none','tamper','short','redirect']) {
      const {browserContextId}=await send('Target.createBrowserContext',{disposeOnDetach:true});
      if(typeof browserContextId!=='string')throw new Error('fresh browser context missing');
      let sessionId;
      try {
        const {targetId}=await send('Target.createTarget',{browserContextId,url:'about:blank'});
        ({sessionId}=await send('Target.attachToTarget',{targetId,flatten:true}));
        if(typeof sessionId!=='string')throw new Error('target did not attach');
        const ctx={answer:createNativeFixtureResponse(files,fault),requests:[]};
        sessions.set(sessionId,ctx);
        await send('Page.enable',{},sessionId);
        await send('Network.enable',{},sessionId);
        await send('Network.setBypassServiceWorker',{bypass:true},sessionId);
        await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]},sessionId);
        let timer;
        try {
          const loaded=new Promise(ok=>{timer=setTimeout(()=>ok(false),4500);events.set(sessionId,()=>ok(true));});
          const nav=await send('Page.navigate',{url:home},sessionId);
          if(nav.errorText||!await loaded)throw new Error('fixture navigation failed');
          await scenario(send,sessionId,ctx,fault);
        } finally {clearTimeout(timer);events.delete(sessionId);}
      } finally {
        try {await send('Target.disposeBrowserContext',{browserContextId});}
        finally {sessions.delete(sessionId);}
      }
    }
    if(violated)return fail('unexpected or duplicate browser request was denied');
    return {status:'pass',artifact:pins.get(entry),native:{...expected},rejected:['tamper','short','redirect'],scope:'art-only offline Chrome; no room/scene/device'};
  } catch(e){return started?fail(String(e.message)):unsupported('sandboxed Chrome inherited pipe unavailable');}
  finally {
    child.kill('SIGTERM');
    await ended;
  }
}

async function probe(browserArg) {
  if(process.platform!=='linux'||process.getuid?.()!==0||!browserArg||!isAbsolute(browserArg))return unsupported('explicit Linux browser launcher required');
  let browser,uid,gid;
  try {
    browser=await realpath(browserArg);
    uid=Number(execFileSync('/usr/bin/id',['-u','nobody'],{encoding:'utf8'}).trim());
    gid=Number(execFileSync('/usr/bin/id',['-g','nobody'],{encoding:'utf8'}).trim());
    if(!Number.isSafeInteger(uid)||uid<=0||!Number.isSafeInteger(gid)||gid<=0)return unsupported('unprivileged account unavailable');
    execFileSync('/usr/bin/unshare',['--net','--','/bin/true'],{stdio:'ignore',timeout:4000});
  }catch{return unsupported('browser or offline kernel namespace unavailable');}
  const {files}=await buildLayeredLocalPackage();
  createNativeFixtureResponse(files); // exact package pin before browser creation
  const {chown,chmod}=await import('node:fs/promises');
  const profile=await mkdtemp(join(tmpdir(),'r2-layered-native-'));
  try {
    await chmod(profile,0o700);await chown(profile,uid,gid);
    return await runBrowser(browser,profile,files);
  }finally{await rm(profile,{recursive:true,force:true});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const result=await probe(process.argv.length===3?process.argv[2]:null);
    console.log(JSON.stringify(result));
    process.exitCode=result.status==='pass'?0:result.status==='unsupported'?3:1;
  }catch(e){console.log(JSON.stringify(fail(String(e.message))));process.exitCode=1;}
}
