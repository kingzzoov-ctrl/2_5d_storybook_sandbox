/** Explicit operator opt-in only; not imported by ordinary play or startup.
 * Expects a separately authorized private TLS host and an existing local
 * account authority, and independently reviewed module/manifest bytes. This
 * program cannot register an account, grant custody or migrate an older file.
 * A real browser owner must still confirm the one selected native file. */
import { closeSync,constants,fstatSync,fsyncSync,lstatSync,openSync,readSync,realpathSync,writeFileSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { basename,dirname,isAbsolute,normalize,relative,resolve,sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openLocalAccountAuthority } from '../server/src/auth/original_local_accounts.ts';
import { DAWN_TWO_WATERLINES_EDITION,DAWN_TWO_WATERLINES_FILE_BASENAME } from '../server/src/auth/r2_original_dawn_two_waterlines_owner.ts';
import {
  dawnBookmarkOperatorSourceRoot,isDawnBookmarkArtifactDigest,isDawnBookmarkSourceCommit,loadDawnBookmarkOperatorBundles,
} from '../server/src/net/r2_dawn_bookmark_operator_bundles.ts';
import {
  parseDawnBookmarkOperatorChoice,parseDawnBookmarkOperatorTerminalReceipt,
  type DawnBookmarkOperatorTerminalReceipt,
} from '../server/src/net/r2_dawn_bookmark_operator_selection.ts';
import { prepareOriginalDawnBookmarkOperatorHttps } from '../server/src/net/r2_original_dawn_bookmark_operator_https.ts';
import {ORIGINAL_DAWN_WEST_FORMAT,ORIGINAL_DAWN_WEST_EDITION,ORIGINAL_DAWN_WEST_FILE_BASENAME}
  from '../server/src/auth/r2_original_dawn_west_roundtrip_owner.ts';

const fixedAccountPaths=Object.freeze({
  loginPath:'/r2/dawn-bookmark/account/login',logoutPath:'/r2/dawn-bookmark/account/logout',
  registerPath:'/r2/dawn-bookmark/account/register',
});
const format='two-waterlines-postal-bookmark-v1';
const configMode='r2-dawn-bookmark-private-operator@1';
const absolute=(x:unknown):x is string=>typeof x==='string'&&x.length>1&&x.length<=4096&&
  isAbsolute(x)&&normalize(x)===x&&!/[\x00-\x1f\x7f]/u.test(x);
const identifier=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const robustPath=(x:unknown):x is string=>typeof x==='string'&&
  /^\/r2\/dawn-two-waterlines\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(x)?.[0]===x;
const bound=()=>typeof process.getuid==='function'&&process.platform!=='win32'&&constants.O_NOFOLLOW&&
  constants.O_NONBLOCK&&constants.O_DIRECTORY;
function uid(){
  if(!bound()||typeof process.getuid!=='function')throw Error('Trusted native Linux file custody required');
  return BigInt(process.getuid());
}
function protectedParent(path:string):BigIntStats{
  if(!absolute(path))throw Error('Explicit absolute native path required');
  const p=dirname(path),s=lstatSync(p,{bigint:true});
  if(!s.isDirectory()||s.uid!==uid()||s.ino===0n||(s.mode&0o077n)!==0n||realpathSync(p)!==p)
    throw Error('Owner-only local parent required');
  return s;
}
const sameNode=(a:BigIntStats,b:BigIntStats)=>a.dev===b.dev&&a.ino!==0n&&a.ino===b.ino&&a.uid===b.uid&&a.mode===b.mode;
const sameRead=(a:BigIntStats,b:BigIntStats)=>sameNode(a,b)&&a.nlink===b.nlink&&a.size===b.size&&
  a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
function readProtected(path:string,max:number):Buffer{
  const d=protectedParent(path),initial=lstatSync(path,{bigint:true});
  if(!initial.isFile()||initial.uid!==uid()||initial.ino===0n||initial.nlink!==1n||(initial.mode&0o077n)!==0n||
    initial.size<1n||initial.size>BigInt(max)||realpathSync(path)!==path)throw Error('Verified owner-only input required');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let bytes:Buffer|null=null;
  try{
    const s=fstatSync(fd,{bigint:true});
    if(!s.isFile()||!sameRead(initial,s))throw Error('Native input changed');
    bytes=Buffer.alloc(Number(s.size));
    let pos=0;
    while(pos<bytes.length){
      const n=readSync(fd,bytes,pos,bytes.length-pos,pos);
      if(n===0)throw Error('Native input ended early');
      pos+=n;
    }
    if(!sameRead(s,fstatSync(fd,{bigint:true}))||!sameRead(s,lstatSync(path,{bigint:true}))||
      !sameNode(d,protectedParent(path))||realpathSync(path)!==path)throw Error('Native input changed during read');
    return bytes;
  }catch(e){bytes?.fill(0);throw e;}finally{closeSync(fd);}
}
function readProtectedJson(path:string,max:number):unknown{
  const b=readProtected(path,max);
  try{
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(b),v:unknown=JSON.parse(raw);
    // Reject ambiguous duplicate fields/noncanonical encodings; permit the
    // standard compact or two-space operator JSON with one LF terminator.
    if(raw!==JSON.stringify(v)+'\n'&&raw!==JSON.stringify(v,null,2)+'\n')throw Error('Canonical operator JSON required');
    return v;
  }finally{b.fill(0);}
}
function exact(value:unknown,names:readonly string[]):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype&&
    Reflect.ownKeys(value).length===names.length&&names.every(k=>Object.hasOwn(value,k));
}
function outsideSource(path:string):boolean{
  const r=relative(dawnBookmarkOperatorSourceRoot,path);
  return r==='..'||r.startsWith('..'+sep)||isAbsolute(r);
}
function configured(c:unknown,configPath:string){
  const names=['kind','mode','origin','issuer','audience','siteId','bindAddress','port','pagePath','accountsPath',
    'certificatePath','privateKeyPath','sourceCommit','bundleManifestSha256','roomId','worldSaveId','saveEpoch','savePath','receiptOut'];
  const fresh=exact(c,[...names,'displayName'])&&c.mode==='create';
  if(!fresh&&(!exact(c,[...names,'receiptIn'])||c.mode!=='reopen'))throw Error('Exact selected operator config required');
  // Re-narrow for TypeScript without treating an unvalidated choice as authoritative.
  if(!exact(c,[...names,fresh?'displayName':'receiptIn']))throw Error('Exact selected operator fields required');
  const {kind,mode,origin,issuer,audience,siteId,bindAddress,port,pagePath,accountsPath,certificatePath,privateKeyPath,
    sourceCommit,bundleManifestSha256,roomId,worldSaveId,saveEpoch,savePath,receiptOut}=c;
  if(kind!==configMode||typeof origin!=='string'||typeof issuer!=='string'||!identifier(audience)||!identifier(siteId)||
    typeof bindAddress!=='string'||typeof port!=='number'||!Number.isInteger(port)||port<1||port>65535||!robustPath(pagePath)||
    !absolute(accountsPath)||!accountsPath.endsWith('.accounts.sqlite')||
    !absolute(certificatePath)||!absolute(privateKeyPath)||!outsideSource(certificatePath)||!outsideSource(privateKeyPath)||
    !isDawnBookmarkSourceCommit(sourceCommit)||!isDawnBookmarkArtifactDigest(bundleManifestSha256)||
    !absolute(savePath)||basename(savePath)!==DAWN_TWO_WATERLINES_FILE_BASENAME||!absolute(receiptOut))
    throw Error('Selected operator settings or independent provenance pin invalid');
  const o=new URL(origin),iss=new URL(issuer);
  if(o.protocol!=='https:'||o.origin!==origin||Number(o.port||443)!==port||iss.href!==issuer||
    iss.origin!==origin||iss.username||iss.password||iss.search||iss.hash||iss.pathname==='/')
    throw Error('Explicit matching HTTPS origin and account issuer required');
  const receiptIn=fresh?null:c.receiptIn;
  if(!fresh&&!absolute(receiptIn))throw Error('Same-file reopen requires its actual prior terminal receipt');
  const paths=[configPath,accountsPath,certificatePath,privateKeyPath,savePath,receiptOut,...(absolute(receiptIn)?[receiptIn]:[])];
  if(new Set(paths).size!==paths.length)throw Error('Distinct account, world, key and receipt paths required');
  const head={format,edition:DAWN_TWO_WATERLINES_EDITION,roomId,worldSaveId,saveEpoch,path:savePath};
  const choice=parseDawnBookmarkOperatorChoice(fresh?
    {...head,mode,displayName:c.displayName}:
    {...head,mode,previousTerminal:readProtectedJson(receiptIn as string,8192)});
  if(!choice)throw Error('Exact supported Dawn selection required');
  // Preflight receipt custody but do not open the target save or output;
  // the user must still confirm on a genuine authenticated connection.
  const receiptParent=protectedParent(receiptOut);
  if(lstatSync(receiptOut,{throwIfNoEntry:false})!==undefined)throw Error('Select a new non-overwriting receipt path');
  return Object.freeze({origin,issuer,audience,siteId,bindAddress,port,pagePath,accountsPath,certificatePath,privateKeyPath,
    sourceCommit,bundleManifestSha256,choice,receiptOut,receiptParent});
}
function publishTerminal(path:string,expectedParent:BigIntStats,receipt:DawnBookmarkOperatorTerminalReceipt):void{
  const value=parseDawnBookmarkOperatorTerminalReceipt(receipt);
  if(!value)throw Error('Exact v3 terminal receipt required');
  writeVerifiedTerminal(path,expectedParent,value);
}
function writeVerifiedTerminal(path:string,expectedParent:BigIntStats,value:object):void{
  if(!sameNode(expectedParent,protectedParent(path)))throw Error('Confirmed terminal and original receipt parent required');
  const data=Buffer.from(JSON.stringify(value)+'\n','utf8'),parent=dirname(path);
  const dir=openSync(parent,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{
    if(!sameNode(expectedParent,fstatSync(dir,{bigint:true}))||!sameNode(expectedParent,protectedParent(path)))
      throw Error('Receipt parent changed before output');
    const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{writeFileSync(fd,data);fsyncSync(fd);}finally{closeSync(fd);}
    fsyncSync(dir);
    if(!sameNode(expectedParent,protectedParent(path))||!readProtected(path,8192).equals(data))
      throw Error('Receipt output was not positively read back');
  }finally{closeSync(dir);}
}
type LocalAuthority=ReturnType<typeof openLocalAccountAuthority>;
type OperatorRuntime<R>=Readonly<{
  listenSelected():Promise<boolean>;stopSelected():void;
  finishSelected():Readonly<{status:'pending'|'unknown'|'no-selection'}|{status:'confirmed';receipt:R}>;
}>;
type OperatorReceiptLocation=Readonly<{receiptOut:string;receiptParent:BigIntStats}>;
function monitor<R>(runtime:OperatorRuntime<R>,authority:LocalAuthority,c:OperatorReceiptLocation,
    publish:(path:string,parent:BigIntStats,receipt:R)=>void):Promise<number>{
  return new Promise(resolveExit=>{
    let stopping=false,held=false;
    let poller:ReturnType<typeof setInterval>|null=null;
    const stopPolling=()=>{if(poller!==null){clearInterval(poller);poller=null;}};
    const finish=(code:number)=>{
      stopPolling();process.off('SIGINT',stop);process.off('SIGTERM',stop);
      resolveExit(code);
    };
    const hold=()=>{
      if(held)return;
      held=true;stopPolling();
      // Never release an uncertain owner by automatic exit or retry. Keep the
      // actual process and its native custody fenced for operator review.
      setInterval(()=>{},60*60*1000);
      console.error('原生连接或档案仍待核；未重开、未清除、未签发续档回执。');
    };
    const check=()=>{
      if(held)return;
      try{
        const final=runtime.finishSelected();
        if(final.status==='pending')return;
        if(final.status==='unknown'){hold();return;}
        if(final.status==='confirmed'){
          try{publish(c.receiptOut,c.receiptParent,final.receipt);}
          catch{
            if(!authority.closeWhenIdle()){hold();return;}
            console.error('原生结档已确认，但续档回执写入未确认；不重写、不宣称可续。');
            finish(1);return;
          }
        }
        if(!authority.closeWhenIdle()){hold();return;}
        if(final.status==='confirmed')console.log('本人专档已封闭，已核对本次续档回执。');
        else console.log('连接已排空；本次未选档。');
        finish(0);
      }catch{hold();}
    };
    function stop(){
      if(stopping||held)return;
      stopping=true;
      try{runtime.stopSelected();}catch{hold();return;}
      poller=setInterval(check,250);check();
    }
    process.on('SIGINT',stop);process.on('SIGTERM',stop);
    try{
      void runtime.listenSelected().then(ok=>{
        if(!ok){stop();return;}
        if(!stopping)console.log('私有入口已准备；仍须由已有账号本人登录并明确确认选档。');
      },stop);
    }catch{stop();}
  });
}
async function main(args:readonly string[]):Promise<number>{
  if(args.length!==2||args[0]!=='--select-existing-account-private-v1'||!absolute(args[1])||!outsideSource(args[1])){
    console.error('用法：node scripts/play-dawn-bookmark-private.ts --select-existing-account-private-v1 <仓库外的本人专用配置>');
    return 2;
  }
  let certificate:Buffer|null=null,key:Buffer|null=null,authority:LocalAuthority|null=null,handedOff=false;
  try{
    const c=configured(readProtectedJson(args[1],32*1024),args[1]);
    const bundles=loadDawnBookmarkOperatorBundles(c.sourceCommit,c.bundleManifestSha256);
    certificate=readProtected(c.certificatePath,1024*1024);
    key=readProtected(c.privateKeyPath,65536);
    authority=openLocalAccountAuthority({mode:'reopen',path:c.accountsPath,siteId:c.siteId,origin:c.origin,
      issuer:c.issuer,audience:c.audience});
    const runtime=prepareOriginalDawnBookmarkOperatorHttps({bindAddress:c.bindAddress,port:c.port,certificate,
      privateKey:key,accountPaths:fixedAccountPaths},c.pagePath,c.choice,bundles,authority.accounts);
    certificate.fill(0);key.fill(0);
    // The only route to physical listening is this explicit operator CLI.
    // Closing and receipt issuance remain bound to positive native drains.
    handedOff=true;
    return await monitor(runtime,authority,c,publishTerminal);
  }catch{
    if(!handedOff){try{authority?.closeWhenIdle();}catch{/* no new authority or retry */}}
    else {
      // Unexpected operator-monitor failure is not proof of native closure.
      setInterval(()=>{},60*60*1000);
      console.error('运行接力未确认；保留原生持核，未实际重开。');
      return 1;
    }
    console.error('私有入口未确认；未自动注册、赋权、重选或公开。');
    return 1;
  }finally{certificate?.fill(0);key?.fill(0);}
}


const westPath=(x:unknown):x is string=>typeof x==='string'&&
  /^\/r2\/dawn-west-roundtrip\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(x)?.[0]===x;
const westAccountPaths=Object.freeze({
  loginPath:'/r2/dawn-west/account/login',logoutPath:'/r2/dawn-west/account/logout',
  registerPath:'/r2/dawn-west/account/register',
});
function westConfigured(c:unknown,configPath:string,
  parseDawnWestRoundtripOperatorChoice:typeof import('../server/src/net/r2_dawn_west_roundtrip_operator_selection.ts').parseDawnWestRoundtripOperatorChoice){
  const names=['kind','mode','origin','issuer','audience','siteId','bindAddress','port','pagePath','accountsPath',
    'certificatePath','privateKeyPath','sourceCommit','bundleManifestSha256','dawnRoomId','creekRoomId','worldSaveId','saveEpoch','savePath','receiptOut'];
  const fresh=exact(c,[...names,'displayName'])&&c.mode==='create';
  if(!fresh&&(!exact(c,[...names,'receiptIn'])||c.mode!=='reopen'))throw Error('Exact selected operator config required');
  // Re-narrow for TypeScript without treating an unvalidated choice as authoritative.
  if(!exact(c,[...names,fresh?'displayName':'receiptIn']))throw Error('Exact selected operator fields required');
  const {kind,mode,origin,issuer,audience,siteId,bindAddress,port,pagePath,accountsPath,certificatePath,privateKeyPath,
    sourceCommit,bundleManifestSha256,dawnRoomId,creekRoomId,worldSaveId,saveEpoch,savePath,receiptOut}=c;
  if(kind!=='r2-dawn-west-roundtrip-private-operator@1'||typeof origin!=='string'||typeof issuer!=='string'||!identifier(audience)||!identifier(siteId)||
    typeof bindAddress!=='string'||typeof port!=='number'||!Number.isInteger(port)||port<1||port>65535||!westPath(pagePath)||
    !absolute(accountsPath)||!accountsPath.endsWith('.accounts.sqlite')||
    !absolute(certificatePath)||!absolute(privateKeyPath)||!outsideSource(certificatePath)||!outsideSource(privateKeyPath)||
    !isDawnBookmarkSourceCommit(sourceCommit)||!isDawnBookmarkArtifactDigest(bundleManifestSha256)||
    !absolute(savePath)||basename(savePath)!==ORIGINAL_DAWN_WEST_FILE_BASENAME||!absolute(receiptOut))
    throw Error('Selected operator settings or independent provenance pin invalid');
  const o=new URL(origin),iss=new URL(issuer);
  if(o.protocol!=='https:'||o.origin!==origin||Number(o.port||443)!==port||iss.href!==issuer||
    iss.origin!==origin||iss.username||iss.password||iss.search||iss.hash||iss.pathname==='/')
    throw Error('Explicit matching HTTPS origin and account issuer required');
  const receiptIn=fresh?null:c.receiptIn;
  if(!fresh&&!absolute(receiptIn))throw Error('Same-file reopen requires its actual prior terminal receipt');
  const paths=[configPath,accountsPath,certificatePath,privateKeyPath,savePath,receiptOut,...(absolute(receiptIn)?[receiptIn]:[])];
  if(new Set(paths).size!==paths.length)throw Error('Distinct account, world, key and receipt paths required');
  const head={format:ORIGINAL_DAWN_WEST_FORMAT,edition:ORIGINAL_DAWN_WEST_EDITION,dawnRoomId,creekRoomId,worldSaveId,saveEpoch,path:savePath};
  const choice=parseDawnWestRoundtripOperatorChoice(fresh?
    {...head,mode,displayName:c.displayName}:
    {...head,mode,previousTerminal:readProtectedJson(receiptIn as string,8192)});
  if(!choice)throw Error('Exact supported Dawn selection required');
  // Preflight receipt custody but do not open the target save or output;
  // the user must still confirm on a genuine authenticated connection.
  const receiptParent=protectedParent(receiptOut);
  if(lstatSync(receiptOut,{throwIfNoEntry:false})!==undefined)throw Error('Select a new non-overwriting receipt path');
  return Object.freeze({origin,issuer,audience,siteId,bindAddress,port,pagePath,accountsPath,certificatePath,privateKeyPath,
    sourceCommit,bundleManifestSha256,choice,receiptOut,receiptParent});
}

/** Only the separate explicit v4 launcher invokes this. Same protected
 * runtime platform and existing account reopen; no migration or grant. */
export async function runDawnWestRoundtripPrivateOperator(args:readonly string[]):Promise<number>{
  if(args.length!==2||args[0]!=='--select-existing-account-west-roundtrip-v1'||!absolute(args[1])||!outsideSource(args[1])){
    console.error('用法：node scripts/play-dawn-west-roundtrip-private.ts --select-existing-account-west-roundtrip-v1 <仓库外的本人专用配置>');
    return 2;
  }
  let certificate:Buffer|null=null,key:Buffer|null=null,authority:LocalAuthority|null=null,handedOff=false;
  try{
    const [{parseDawnWestRoundtripOperatorChoice},{parseDawnWestRoundtripTerminalReceipt},
      {loadDawnWestRoundtripOperatorBundles},{prepareOriginalDawnWestRoundtripOperatorHttps}]=await Promise.all([
        import('../server/src/net/r2_dawn_west_roundtrip_operator_selection.ts'),
        import('../server/src/db/r2_original_dawn_west_roundtrip_private_file.ts'),
        import('../server/src/net/r2_dawn_bookmark_operator_bundles.ts'),
        import('../server/src/net/r2_original_dawn_west_roundtrip_operator_https.ts'),
      ]);
    const c=westConfigured(readProtectedJson(args[1],32*1024),args[1],parseDawnWestRoundtripOperatorChoice);
    const bundles=loadDawnWestRoundtripOperatorBundles(c.sourceCommit,c.bundleManifestSha256);
    certificate=readProtected(c.certificatePath,1024*1024);
    key=readProtected(c.privateKeyPath,65536);
    authority=openLocalAccountAuthority({mode:'reopen',path:c.accountsPath,siteId:c.siteId,origin:c.origin,
      issuer:c.issuer,audience:c.audience});
    const runtime=prepareOriginalDawnWestRoundtripOperatorHttps({bindAddress:c.bindAddress,port:c.port,certificate,
      privateKey:key,accountPaths:westAccountPaths},c.pagePath,c.choice,bundles,authority.accounts);
    certificate.fill(0);key.fill(0);
    handedOff=true;
    return await monitor(runtime,authority,c,(path,parent,receipt)=>{
      const v=parseDawnWestRoundtripTerminalReceipt(receipt);
      if(!v||v.format!==c.choice.format||v.edition!==c.choice.edition||v.dawnRoomId!==c.choice.dawnRoomId||
         v.creekRoomId!==c.choice.creekRoomId||v.worldSaveId!==c.choice.worldSaveId||v.saveEpoch!==c.choice.saveEpoch)
        throw Error('WEST receipt does not match its actual selected pair');
      writeVerifiedTerminal(path,parent,v);
    });
  }catch{
    if(!handedOff){try{authority?.closeWhenIdle();}catch{/* no retry or new authority */}}
    else {
      setInterval(()=>{},60*60*1000);
      console.error('往返档原生状态仍待核；未重新开档。');
      return 1;
    }
    console.error('往返私有入口未确认；未自动注册、赋权、重选或公开。');
    return 1;
  }finally{certificate?.fill(0);key?.fill(0);}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  process.exitCode=await main(process.argv.slice(2));
