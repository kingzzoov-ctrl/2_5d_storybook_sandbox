/** An explicitly selected, server-owned local account directory. Independent
 * of game saves and reconnect snapshots. No routes/listeners or default DB.
 * The sole trusted composition will keep the operator facade off the wire. */
import { createHash,randomBytes,randomUUID,scrypt,timingSafeEqual } from 'node:crypto';
import { closeSync,lstatSync,openSync,realpathSync } from 'node:fs';
import { basename,dirname,isAbsolute,join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { originalLocalAccountRequestIsCurrent,type OriginalLocalAccountRequestTurn } from './original_local_account_http_turn.ts';

const KDF_SCHEME='scrypt-131072-8-1-v1',KDF=Object.freeze({N:131072,r:8,p:1,maxmem:192*1024*1024});
let activeKdf=0;
const ADMIN_INVITE_MS=15*60*1000,AUTH_MS=12*60*60*1000;
const Session=Symbol('local authentic session');
const localAccountAuthenticators=new WeakSet<object>();
export type LocalAuthSession=Readonly<{[Session]:true}>;
export type LocalAccountPrincipal=Readonly<{issuer:string;audience:string;subject:string}>;
export type LocalAccountObservation=Readonly<{
  principal:LocalAccountPrincipal;loginGeneration:number;entitlementRevision:number;
  session:'authenticated'|'revoked';
}>;
export type LocalCharacterCustody=Readonly<{
  principal:LocalAccountPrincipal;scope:string;actorId:string;binding:string;role:'owner'|'member';entitled:boolean;
}>;
type Selection=Readonly<{path:string;mode:'create'|'reopen';siteId:string;origin:string;issuer:string;audience:string}>;
type Row=Record<string,unknown>;
const root='local_site_identity_v1', accounts='local_accounts_v1', invites='local_registration_invites_v1',
  sessions='local_browser_sessions_v1',custody='local_character_custody_v1';
const schema=Object.freeze({
  [root]:'(slot INTEGER PRIMARY KEY CHECK(slot=1),site TEXT NOT NULL,origin TEXT NOT NULL,issuer TEXT NOT NULL,'+
    'audience TEXT NOT NULL,boot TEXT NOT NULL,watermark INTEGER NOT NULL CHECK(watermark>=0)) STRICT',
  [accounts]:'(id TEXT PRIMARY KEY,login TEXT NOT NULL UNIQUE,display_name TEXT NOT NULL,scheme TEXT NOT NULL,'+
    'salt BLOB NOT NULL,verifier BLOB NOT NULL,generation INTEGER NOT NULL CHECK(generation>=0),'+
    'revision INTEGER NOT NULL CHECK(revision>0),disabled INTEGER NOT NULL CHECK(disabled IN (0,1))) STRICT',
  [invites]:'(digest TEXT PRIMARY KEY,issued_boot TEXT NOT NULL,deadline INTEGER NOT NULL,used_by TEXT REFERENCES '+accounts+'(id)) STRICT',
  [sessions]:'(digest TEXT PRIMARY KEY,subject TEXT NOT NULL REFERENCES '+accounts+'(id),'+
    'generation INTEGER NOT NULL CHECK(generation>0),issued_boot TEXT NOT NULL,issued_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,'+
    'state TEXT NOT NULL CHECK(state IN (\'active\',\'revoked\')),ended_at INTEGER,'+
    'UNIQUE(subject,generation),CHECK((state=\'active\')=(ended_at IS NULL))) STRICT',
  [custody]:'(scope TEXT NOT NULL,subject TEXT NOT NULL REFERENCES '+accounts+'(id),actor_id TEXT NOT NULL,'+
    'binding TEXT NOT NULL UNIQUE,role TEXT NOT NULL CHECK(role IN (\'owner\',\'member\')),'+
    'entitled INTEGER NOT NULL CHECK(entitled IN (0,1)),PRIMARY KEY(scope,subject),UNIQUE(scope,actor_id)) STRICT',
});
const schemaNames=Object.keys(schema);
const ddl=(n:keyof typeof schema)=>'CREATE TABLE '+n+schema[n];
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(x)?.[0]===x;
const identifier=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/.exec(x)?.[0]===x;
const integer=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
const exactToken=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.exec(x)?.[0]===x&&
  Buffer.from(x,'base64url').toString('base64url')===x;
const token=()=>randomBytes(32).toString('base64url');
const digest=(kind:'login'|'invite',clear:string)=>createHash('sha256').update('storybook-local-'+kind+':','ascii')
  .update(Buffer.from(clear,'base64url')).digest('hex');
const passwordShape=(s:unknown):s is string=>typeof s==='string'&&s.length<=256&&
  Array.from(s).length>=15&&Array.from(s).length<=128&&Buffer.byteLength(s,'utf8')<=512&&
  Buffer.from(s,'utf8').toString('utf8')===s;
const displayShape=(s:unknown):s is string=>typeof s==='string'&&Array.from(s).length>0&&
  Array.from(s).length<=60&&s===s.trim()&&!/[\x00-\x1f\x7f]/u.test(s)&&Buffer.from(s,'utf8').toString('utf8')===s;
const equalBytes=(a:unknown,b:Uint8Array)=>a instanceof Uint8Array&&a.byteLength===b.byteLength&&timingSafeEqual(a,b);
function derive(password:string,salt:Uint8Array):Promise<Buffer|null>{
  if(activeKdf>=2)return Promise.resolve(null);
  activeKdf++;
  const secret=Buffer.from(password,'utf8');
  return new Promise<Buffer|null>((resolve)=>{
    try{
      scrypt(secret,salt,32,KDF,(error,result)=>{
        secret.fill(0);activeKdf--;
        resolve(error?null:result);
      });
    }catch{secret.fill(0);activeKdf--;resolve(null);}
  });
}

export function openLocalAccountAuthority(input:Selection){
  if(!input||typeof input.path!=='string'||!isAbsolute(input.path)||!input.path.endsWith('.accounts.sqlite')||
    (input.mode!=='create'&&input.mode!=='reopen')||!key(input.siteId)||!key(input.audience))
    throw Error('Explicit local account directory selection is required');
  const cfg=Object.freeze({...input}),origin=new URL(cfg.origin),iss=new URL(cfg.issuer);
  if(origin.protocol!=='https:'||origin.origin!==cfg.origin||iss.origin!==cfg.origin||iss.href!==cfg.issuer||
      iss.username||iss.password||iss.search||iss.hash||iss.pathname==='/')
    throw Error('Explicit matching HTTPS origin and account issuer are required');
  const parent=realpathSync(dirname(cfg.path)),path=join(parent,basename(cfg.path)),uri=pathToFileURL(path);
  const ownDir=lstatSync(parent,{bigint:true});
  // Hold pending until a platform-specific custody proof exists on other OSes.
  if(process.platform==='win32'||typeof process.getuid!=='function'||!ownDir.isDirectory()||
     ownDir.uid!==BigInt(process.getuid())||(ownDir.mode&0o077n)!==0n||uri.hostname!=='')
    throw Error('Selected account directory needs owner-only local file custody');
  if(cfg.mode==='create')closeSync(openSync(path,'wx',0o600));
  const original=lstatSync(path,{bigint:true});
  const noSidecars=()=>['-wal','-shm','-journal'].every(s=>lstatSync(path+s,{throwIfNoEntry:false})===undefined);
  const sameFile=()=>{
    const f=lstatSync(path,{bigint:true}),dir=lstatSync(parent,{bigint:true});
    return f.isFile()&&f.ino!==0n&&f.dev===original.dev&&f.ino===original.ino&&f.nlink===1n&&
      f.uid===ownDir.uid&&(f.mode&0o077n)===0n&&dir.isDirectory()&&dir.dev===ownDir.dev&&
      dir.ino===ownDir.ino&&dir.uid===ownDir.uid&&(dir.mode&0o077n)===0n&&realpathSync(path)===path;
  };
  if(!sameFile()||!noSidecars()||(cfg.mode==='create'&&original.size!==0n))
    throw Error('Local account file is not a confirmed own local clean source');
  // First inspect a real readonly existing file; a wrong file never reaches
  // writable PRAGMAs. Recheck the catalog/identity again under the write lock.
  function readCatalog(c:DatabaseSync){
    const rows=c.prepare("SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all();
    return rows.length===schemaNames.length&&rows.every(s=>s.type==='table'&&s.name===s.tbl_name&&
      typeof s.name==='string'&&Object.hasOwn(schema,s.name)&&s.sql===ddl(s.name as keyof typeof schema));
  }
  function readRoot(c:DatabaseSync){
    const r=c.prepare('SELECT slot,site,origin,issuer,audience,boot,watermark FROM main.'+root+' LIMIT 2').all(),v=r[0];
    return r.length===1&&v?.slot===1&&v.site===cfg.siteId&&v.origin===cfg.origin&&v.issuer===cfg.issuer&&
      v.audience===cfg.audience&&key(v.boot)&&integer(v.watermark)?v:null;
  }
  let previous:ReturnType<typeof readRoot>=null;
  if(cfg.mode==='reopen'){
    const check=new URL(uri);check.searchParams.set('mode','ro');
    const readOnly=new DatabaseSync(check.href,{readOnly:true});
    try{
      if(!sameFile()||readOnly.prepare('PRAGMA main.journal_mode').get()?.journal_mode!=='delete'||
          !readCatalog(readOnly)||!(previous=readRoot(readOnly))||
          readOnly.prepare('PRAGMA quick_check(1)').get()?.quick_check!=='ok')
        throw Error('Existing local account file is not this configured authority');
    }finally{readOnly.close();}
  }
  if(!sameFile()||!noSidecars())throw Error('Native local account file changed during preflight');
  uri.searchParams.set('mode','rw');
  const raw=new DatabaseSync(uri.href),boot=randomUUID();
  let held=false,closed=false,clockHigh=0;
  const phase=(active:boolean)=>raw.isOpen===true&&raw.isTransaction===active;
  const at=()=>{const n=Date.now();if(!integer(n))return null;clockHigh=Math.max(clockHigh,n);return clockHigh;};
  const get=(sql:string,...values:(string|number|Uint8Array|null)[]):Row|undefined=>raw.prepare(sql).get(...values);
  const run=(sql:string,...values:(string|number|Uint8Array|null)[])=>raw.prepare(sql).run(...values).changes===1;
  const rows=(sql:string,...values:(string|number|Uint8Array|null)[]):Row[]=>raw.prepare(sql).all(...values);
  function nativeHere(active:boolean){
    return !held&&!closed&&phase(active)&&sameFile()&&
      get('PRAGMA main.locking_mode')?.locking_mode==='exclusive'&&get('PRAGMA main.journal_mode')?.journal_mode==='delete'&&
      get('PRAGMA main.synchronous')?.synchronous===2&&get('PRAGMA foreign_keys')?.foreign_keys===1&&
      rows('PRAGMA database_list').filter(r=>r.name==='main'&&r.seq===0&&r.file===path).length===1&&
      rows('PRAGMA database_list').every(r=>r.name==='main'||(r.name==='temp'&&r.seq===1))&&phase(active)&&sameFile();
  }
  function actual(active:boolean):boolean{
    try{const mark=nativeHere(active)&&readRoot(raw);return !!mark&&mark.boot===boot&&nativeHere(active);}
    catch{return false;}
  }
  function transact<T>(selected:boolean,write:()=>T):T{
    const verified=selected?actual:nativeHere;
    if(!verified(false))throw Error('Local account writer is not current');
    let entered=false,committing=false;
    try{
      raw.exec('BEGIN IMMEDIATE');entered=true;
      if(!verified(true))throw Error('Local account writer changed before this transaction');
      const out=write();
      if(!verified(true))throw Error('Local account writer changed before commit');
      committing=true;raw.exec('COMMIT');
      if(!verified(false))throw Error('Local account commit is unconfirmed');
      return out;
    }catch(e){
      let reverted=false;
      try{
        if(phase(true)){raw.exec('ROLLBACK');reverted=entered&&phase(false);}
        else reverted=!entered&&phase(false);
      }catch{/* keep original error */}
      if(!reverted||committing)held=true;
      throw e;
    }
  }
  try{
    // Begin exclusively BEFORE main access or reading the first catalog.
    if(get('PRAGMA main.locking_mode = EXCLUSIVE')?.locking_mode!=='exclusive')throw Error('No native account lock mode');
    raw.exec('PRAGMA main.synchronous = FULL; PRAGMA foreign_keys = ON;');
    const current=at();
    if(current===null||!nativeHere(false)||(previous!==null&&current<Number(previous.watermark)))
      throw Error('Local account native baseline or authoritative clock cannot be confirmed');
    transact(false,()=>{
      if(cfg.mode==='create'){
        if(get('SELECT 1 FROM main.sqlite_schema LIMIT 1')!==undefined)throw Error('Local account source is not empty');
        raw.exec(schemaNames.map(n=>ddl(n as keyof typeof schema)).join(';'));
        if(!run('INSERT INTO main.'+root+' VALUES(1,?,?,?,?,?,?)',cfg.siteId,cfg.origin,cfg.issuer,cfg.audience,boot,current))
          throw Error('Initial local authority root was not created');
      }else{
        const r=readCatalog(raw)&&readRoot(raw);
        if(!r||!previous||r.boot!==previous.boot||r.watermark!==previous.watermark||
           !run('UPDATE main.'+root+' SET boot=?,watermark=? WHERE slot=1 AND boot=? AND watermark=?',
             boot,current,previous.boot as string,previous.watermark as number))
          throw Error('Existing native local account root changed before exclusive custody');
      }
    });
    if(!readCatalog(raw)||!actual(false))throw Error('Local account installation remains unconfirmed');
  }catch(e){try{raw.close();}catch{/* not a recovery */}throw e;}
  const principal=(subject:string)=>Object.freeze({issuer:cfg.issuer,audience:cfg.audience,subject});
  const dummySalt=randomBytes(16),dummyVerifier=randomBytes(32);
  type ServerKey=Readonly<{hash:string;subject:string;generation:number}>;
  const handles=new WeakMap<LocalAuthSession,ServerKey>();
  // Same genuine credential yields the exact same live opaque S. A bound
  // peer, retained settlement or provider must keep the old opaque S alive.
  // A dead reference is not evidence of a revoke and does not remove a row.
  const canonical=new Map<string,WeakRef<LocalAuthSession>>();
  const intern=(s:ServerKey)=>{
    const same=canonical.get(s.hash)?.deref();
    if(same){
      const existing=handles.get(same);
      return existing?.subject===s.subject&&existing.generation===s.generation?same:null;
    }
    canonical.delete(s.hash);
    if(canonical.size>=4096){
      for(const [hash,ref]of canonical)if(ref.deref()===undefined)canonical.delete(hash);
      if(canonical.size>=4096)return null;
    }
    const out=Object.freeze({[Session]:true as const});
    handles.set(out,Object.freeze({...s}));
    canonical.set(s.hash,new WeakRef(out));return out;
  };
  function knownAccount(row:Row|undefined){
    return row&&key(row.id)&&row.scheme===KDF_SCHEME&&row.salt instanceof Uint8Array&&row.salt.length===16&&
      row.verifier instanceof Uint8Array&&row.verifier.length===32&&integer(row.generation)&&integer(row.revision)&&
      (row.disabled===0||row.disabled===1)?row:null;
  }
  function bumpWatermark(n:number){
    if(!run('UPDATE main.'+root+' SET watermark=MAX(watermark,?) WHERE slot=1 AND boot=?',n,boot))
      throw Error('Local account clock row changed');
  }
  function issueRegistrationInvite():string|null{
    const now=at();if(now===null||!actual(false))return null;
    try{
      const clear=token(),hash=digest('invite',clear);
      transact(true,()=>{
        if(!run('INSERT INTO main.'+invites+' VALUES(?,?,?,NULL)',hash,boot,now+ADMIN_INVITE_MS))throw Error('Registration invite not stored');
        bumpWatermark(now);
      });
      return actual(false)&&get('SELECT deadline,used_by FROM main.'+invites+' WHERE digest=? AND issued_boot=? AND used_by IS NULL',hash,boot)?.deadline===now+ADMIN_INVITE_MS?clear:null;
    }catch{return null;}
  }
  async function register(invite:unknown,name:unknown,display:unknown,password:unknown,
      turn:OriginalLocalAccountRequestTurn):Promise<LocalAccountPrincipal|null>{
    const currentRequest=()=>originalLocalAccountRequestIsCurrent(turn,cfg.origin,'register');
    if(!exactToken(invite)||!identifier(name)||!displayShape(display)||!passwordShape(password)||!currentRequest()||!actual(false))return null;
    const hash=digest('invite',invite),login=name.toLowerCase(),salt=randomBytes(16);
    try{
      const now=at();
      if(now===null||!get('SELECT 1 FROM main.'+invites+' WHERE digest=? AND issued_boot=? AND used_by IS NULL AND deadline>?',hash,boot,now))return null;
    }catch{return null;}
    // Consume precisely one real unused invite with the account in one root.
    const verifier=await derive(password,salt);
    if(!verifier)return null;
    try{
      const now=at();if(now===null||!actual(false)||!currentRequest())return null;
      const subject=randomUUID();
      const made=transact(true,()=>{
        if(!currentRequest())return false;
        if(get('SELECT 1 FROM main.'+accounts+' WHERE login=?',login)||
          !get('SELECT 1 FROM main.'+invites+' WHERE digest=? AND issued_boot=? AND used_by IS NULL AND deadline>?',hash,boot,now))return false;
        if(!currentRequest())return false;
        if(!run('INSERT INTO main.'+accounts+' VALUES(?,?,?,?,?,?,0,1,0)',subject,login,display,KDF_SCHEME,salt,verifier)||
            !run('UPDATE main.'+invites+' SET used_by=? WHERE digest=? AND issued_boot=? AND used_by IS NULL AND deadline>?',subject,hash,boot,now))
          throw Error('One-use local registration did not settle');
        bumpWatermark(now);return true;
      });
      if(!made||!actual(false))return null;
      const result=knownAccount(get('SELECT * FROM main.'+accounts+' WHERE id=?',subject));
      return result?.id===subject&&result.login===login&&result.display_name===display&&
        equalBytes(result.verifier,verifier)&&get('SELECT used_by FROM main.'+invites+' WHERE digest=? AND issued_boot=?',hash,boot)?.used_by===subject&&
        actual(false)?principal(subject):null;
    }catch{return null;}finally{verifier.fill(0);}
  }
  async function login(name:unknown,password:unknown,turn:OriginalLocalAccountRequestTurn):Promise<string|null>{
    const currentRequest=()=>originalLocalAccountRequestIsCurrent(turn,cfg.origin,'login');
    if(!identifier(name)||!passwordShape(password)||!currentRequest()||!actual(false))return null;
    let before:Row|null;
    try{before=knownAccount(get('SELECT * FROM main.'+accounts+' WHERE login=?',name.toLowerCase()));}
    catch{return null;}
    const out=await derive(password,(before?.salt as Uint8Array|undefined)??dummySalt);
    if(!out)return null;
    try{
      const valid=equalBytes(before?.verifier??dummyVerifier,out);
      const now=at();
      if(!valid||!before||before.disabled!==0||now===null||!actual(false)||!currentRequest())return null;
      const subject=before.id as string,oldGeneration=before.generation as number;
      if(oldGeneration>=Number.MAX_SAFE_INTEGER)return null;
      const clear=token(),hash=digest('login',clear),generation=oldGeneration+1;
      const ok=transact(true,()=>{
        if(!currentRequest())return false;
        const current=knownAccount(get('SELECT * FROM main.'+accounts+' WHERE id=?',subject));
        if(!current||current.disabled!==0||current.generation!==oldGeneration||current.revision!==before?.revision||
            !equalBytes(current.salt,before?.salt as Uint8Array)||!equalBytes(current.verifier,out))return false;
        if(!currentRequest())return false;
        raw.prepare('UPDATE main.'+sessions+" SET state='revoked',ended_at=? WHERE subject=? AND issued_boot=? AND state='active'").run(now,subject,boot);
        if(!run('UPDATE main.'+accounts+' SET generation=? WHERE id=? AND generation=?',generation,subject,oldGeneration)||
            !run('INSERT INTO main.'+sessions+" VALUES(?,?,?,?,?,?,'active',NULL)",hash,subject,generation,boot,now,now+AUTH_MS))
          throw Error('Local session rotation did not settle');
        bumpWatermark(now);return true;
      });
      if(!ok||!actual(false))return null;
      const r=rowFor(hash);
      return r?.subject===subject&&r.generation===generation&&r.current_generation===generation&&
        r.state==='active'&&r.issued_boot===boot&&r.expires_at===now+AUTH_MS&&r.disabled===0&&actual(false)?clear:null;
    }catch{return null;}finally{out.fill(0);}
  }
  function rowFor(hash:string){
    return get('SELECT s.subject,s.generation,s.issued_boot,s.expires_at,s.state,a.revision,a.disabled,a.generation AS current_generation FROM main.'+
      sessions+' s JOIN main.'+accounts+' a ON a.id=s.subject WHERE s.digest=?',hash);
  }
  function recognizeCookie(clear:unknown):LocalAuthSession|null{
    const now=at();if(!exactToken(clear)||now===null||!actual(false))return null;
    try{
      const hash=digest('login',clear),row=rowFor(hash);
      // A previous native auth boot is inactive, not a revocation. A clock
      // reset cannot revive an expired credential from a prior process.
      return row?.state==='active'&&row.issued_boot===boot&&row.disabled===0&&key(row.subject)&&integer(row.generation)&&
        row.generation===row.current_generation&&integer(row.expires_at)&&now<row.expires_at&&actual(false)
        ?intern({hash,subject:row.subject,generation:row.generation}):null;
    }catch{return null;}
  }
  function inspectSession(session:LocalAuthSession):LocalAccountObservation|null{
    const now=at(),s=handles.get(session);if(!s||now===null||!actual(false))return null;
    try{
      const r=rowFor(s.hash);
      if(!r||r.subject!==s.subject||r.generation!==s.generation||r.issued_boot!==boot||!integer(r.revision)||!actual(false))return null;
      if(r.state==='revoked')return Object.freeze({principal:principal(s.subject),loginGeneration:s.generation,
        entitlementRevision:r.revision,session:'revoked'});
      return r.state==='active'&&r.disabled===0&&r.current_generation===s.generation&&integer(r.expires_at)&&now<r.expires_at?
        Object.freeze({principal:principal(s.subject),loginGeneration:s.generation,entitlementRevision:r.revision,session:'authenticated'}):null;
    }catch{return null;}
  }
  function revokeOwnSession(session:LocalAuthSession):boolean{
    const s=handles.get(session),now=at();
    if(!s||now===null||!actual(false))return false;
    try{
      const ok=transact(true,()=>{
        const r=rowFor(s.hash);
        if(!r||r.subject!==s.subject||r.generation!==s.generation||r.issued_boot!==boot)return false;
        if(r.state==='revoked')return true;
        if(r.state!=='active'||!run('UPDATE main.'+sessions+" SET state='revoked',ended_at=? WHERE digest=? AND subject=? AND generation=? AND state='active'",
            now,s.hash,s.subject,s.generation))return false;
        bumpWatermark(now);return true;
      });
      return ok&&inspectSession(session)?.session==='revoked';
    }catch{return false;}
  }
  function readCharacterCustody(scope:string,p:LocalAccountPrincipal):LocalCharacterCustody|null{
    if(!key(scope)||!p||p.issuer!==cfg.issuer||p.audience!==cfg.audience||!key(p.subject)||!actual(false))return null;
    try{
      const r=get('SELECT actor_id,binding,role,entitled FROM main.'+custody+' WHERE scope=? AND subject=?',scope,p.subject);
      return r&&key(r.actor_id)&&key(r.binding)&&(r.role==='owner'||r.role==='member')&&
        (r.entitled===0||r.entitled===1)&&actual(false)?Object.freeze({principal:principal(p.subject),scope,
          actorId:r.actor_id,binding:r.binding,role:r.role,entitled:r.entitled===1}):null;
    }catch{return null;}
  }
  // Only the chosen game-owner operator may call this internal administrative
  // operation after the real game scope/actor ownership is independently confirmed.
  // No self-service owner assignment and no updates to previous actor binding.
  function provisionNewCharacterCustody(scope:string,p:LocalAccountPrincipal,actorId:string,
      role:'owner'|'member'):LocalCharacterCustody|null{
    if(!key(scope)||!key(actorId)||!p||p.issuer!==cfg.issuer||p.audience!==cfg.audience||!key(p.subject)||
       (role!=='owner'&&role!=='member')||!actual(false))return null;
    try{
      const now=at();if(now===null)return null;
      const placed=transact(true,()=>{
        const account=knownAccount(get('SELECT * FROM main.'+accounts+' WHERE id=?',p.subject));
        if(!account||account.disabled!==0||Number(account.revision)>=Number.MAX_SAFE_INTEGER||
            get('SELECT 1 FROM main.'+custody+' WHERE scope=? AND (actor_id=? OR subject=?) LIMIT 1',scope,actorId,p.subject)||
            (role==='owner'&&get('SELECT 1 FROM main.'+custody+" WHERE scope=? AND role='owner' LIMIT 1",scope)))return false;
        if(!run('INSERT INTO main.'+custody+' VALUES(?,?,?,?,?,1)',scope,p.subject,actorId,randomUUID(),role)||
            !run('UPDATE main.'+accounts+' SET revision=revision+1 WHERE id=? AND revision=?',p.subject,Number(account.revision)))
          throw Error('Local character custody is not confirmed');
        bumpWatermark(now);return true;
      });
      return placed?readCharacterCustody(scope,p):null;
    }catch{return null;}
  }
  function revokeCharacterEntitlement(scope:string,p:LocalAccountPrincipal):boolean{
    if(!key(scope)||!p||p.issuer!==cfg.issuer||p.audience!==cfg.audience||!key(p.subject)||!actual(false))return false;
    try{
      const now=at(),before=readCharacterCustody(scope,p);
      if(now===null||!before)return false;
      if(!before.entitled)return true;
      const ok=transact(true,()=>{
        const a=knownAccount(get('SELECT * FROM main.'+accounts+' WHERE id=?',p.subject));
        if(!a||Number(a.revision)>=Number.MAX_SAFE_INTEGER||
          !get('SELECT 1 FROM main.'+custody+' WHERE scope=? AND subject=? AND actor_id=? AND binding=? AND role=? AND entitled=1',
            scope,p.subject,before.actorId,before.binding,before.role))return false;
        if(!run('UPDATE main.'+custody+' SET entitled=0 WHERE scope=? AND subject=? AND actor_id=? AND binding=? AND role=? AND entitled=1',
            scope,p.subject,before.actorId,before.binding,before.role)||
           !run('UPDATE main.'+accounts+' SET revision=revision+1 WHERE id=? AND revision=?',p.subject,Number(a.revision)))
          throw Error('Local character entitlement revocation did not settle');
        bumpWatermark(now);return true;
      });
      const after=ok&&readCharacterCustody(scope,p);
      return !!after&&!after.entitled&&after.actorId===before.actorId&&after.binding===before.binding&&after.role===before.role;
    }catch{return false;}
  }
  // Operator setup is deliberately not the authentication/HTTP facade.
  // Future composition supplies only .accounts to its network adapters.
  const accountsPort=Object.freeze({issuer:cfg.issuer,audience:cfg.audience,origin:cfg.origin,
    register,login,recognizeCookie,inspectSession,revokeOwnSession,readCharacterCustody});
  localAccountAuthenticators.add(accountsPort);
  return Object.freeze({accounts:accountsPort,operator:Object.freeze({issueRegistrationInvite,provisionNewCharacterCustody,revokeCharacterEntitlement}),
    closeWhenIdle(){
      if(!actual(false))return false;
      try{raw.close();closed=raw.isOpen===false;return closed;}catch{return false;}
    }});
}
export type LocalAccountAuthority=ReturnType<typeof openLocalAccountAuthority>;
export type LocalAccountAuthenticator=LocalAccountAuthority['accounts'];
export function isOriginalLocalAccountAuthenticator(x:unknown):x is LocalAccountAuthenticator{
  return x!==null&&typeof x==='object'&&localAccountAuthenticators.has(x);
}
