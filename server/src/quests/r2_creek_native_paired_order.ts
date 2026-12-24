/**
 * An explicitly selected server-only prototype, not a Lowlands player route.
 * Two original Creek maintenance operations remain separately owned. The
 * private shared event is decided only after both are durably complete.
 */
import { readOriginalNodeSqliteNativeTransactionActive,type SqlConnection } from '../db/driver.sqlite.ts';
import type { R2FixedCompletionDraft, R2FixedPartySnapshot } from './r2_fixed_quest.ts';
import { R2_FIXED_CREEK_BAY_ID } from './r2_fixed_quest.ts';
import type { CreekNativeMaintenanceFact } from './r2_creek_native_maintenance_visit.ts';

type Phase='idle'|'active';
export type CreekPairRole='repair'|'ecology';
export type NativeCreekPairScope=Readonly<{
  worldNamespace:'storybook-r2';worldSaveId:string;saveEpoch:string;contentRevision:string;mapVersion:string;roomId:string;
}>;
export type NativeCreekPairWater=readonly [id:string,waterRevision:number,terrainRevision:number];
type Water=NativeCreekPairWater;
type Identity=Readonly<{actorId:string;visit:number}>;
export type NativeCreekPairMember=readonly [actor:string,visit:number,originalPartyRev:number,optIn:string|null,order:string|null];
type Member=NativeCreekPairMember;
type Stage='offered'|'active'|'released'|'completed';
type Run=readonly [format:1,serial:number,revision:number,stage:Stage,water:Water,repair:Member,ecology:Member|null];
export interface NativeCreekPairSource<S>{
  readonly scope:NativeCreekPairScope;
  opened(phase:Phase):SqlConnection|null;
  own(session:S,phase:Phase):Identity|null;
  currentSession(actorId:string):S|null;
  /** Exact existing witnessed native minimum, not a copy of publicRev. */
  minimum(phase:Phase):Water|null;
  /** Native no existing held/installed/rack/relocated order; unknown is false. */
  pristine(session:S,role:CreekPairRole,phase:Phase):boolean;
  /** Active here means re-read the same original facts pre-read idle,
   * inside this paired writer's root, never discover work from a savepoint. */
  originalWork(session:S,role:CreekPairRole,phase:Phase):CreekNativeMaintenanceFact|null;
}
const ownedRoot:unique symbol=Symbol('Creek pair journal root');
export type NativeCreekPairRoot=Readonly<{[ownedRoot]:true}>;
type RootAction='enroll'|'release'|'complete';
const activeRoots=new WeakMap<NativeCreekPairRoot,Readonly<{
  db:SqlConnection;scope:NativeCreekPairScope;action:RootAction;partyId:string;water:Water;submitter:Identity|null;
}>>();
const nativePhase=(db:SqlConnection,active:boolean)=>db.nativeTransactionStatusSupported===true&&
  db.isTransactionActive?.()===active&&readOriginalNodeSqliteNativeTransactionActive(db)===active;
export function verifiesNativeCreekPairRoot(token:NativeCreekPairRoot,db:SqlConnection,scope:NativeCreekPairScope,
    action:RootAction,partyId:string):boolean{
  const root=activeRoots.get(token);
  return !!root&&root.db===db&&root.action===action&&root.partyId===partyId&&sameScope(root.scope,scope)&&
    nativePhase(db,true);
}
export function nativeCreekPairRootWater(token:NativeCreekPairRoot,db:SqlConnection,
    scope:NativeCreekPairScope,partyId:string):NativeCreekPairWater|null{
  return verifiesNativeCreekPairRoot(token,db,scope,'complete',partyId)?activeRoots.get(token)!.water:null;
}
export function nativeCreekPairRootSubmitter(token:NativeCreekPairRoot,db:SqlConnection,
    scope:NativeCreekPairScope,partyId:string):Identity|null{
  return verifiesNativeCreekPairRoot(token,db,scope,'complete',partyId)?activeRoots.get(token)!.submitter:null;
}
export type NativeCreekPairParticipants<S>=readonly [Readonly<{session:S;actorId:string;visit:number;role:'repair';expectedPartyRev:number}>,
  Readonly<{session:S;actorId:string;visit:number;role:'ecology';expectedPartyRev:number}>];
export type NativeCreekPairChapter<S>=Readonly<{
  canEnroll(person:NativeCreekPairParticipants<S>[number]):boolean;
  enroll(root:NativeCreekPairRoot,roster:R2FixedPartySnapshot,people:NativeCreekPairParticipants<S>):
    readonly [repairOptIn:string,ecologyOptIn:string]|null;
  release(root:NativeCreekPairRoot,roster:R2FixedPartySnapshot,members:readonly [Member,Member]):boolean;
  complete(root:NativeCreekPairRoot,submitter:S,draft:R2FixedCompletionDraft):boolean;
  confirmed(submitter:string,draft:R2FixedCompletionDraft):boolean;
}>;
const runs='r2_creek_native_maintenance_pair_v1', outbox='r2_creek_native_maintenance_pair_outbox_v1';
const scopeColumns='save TEXT NOT NULL,epoch TEXT NOT NULL,content TEXT NOT NULL,map TEXT NOT NULL,room TEXT NOT NULL,';
const scopeKey='save,epoch,content,map,room';
const where='save=? AND epoch=? AND content=? AND map=? AND room=?';
const runDDL='CREATE TABLE '+runs+' ('+scopeColumns+
  ' serial INTEGER NOT NULL CHECK(serial>0), rev INTEGER NOT NULL CHECK(rev>0), detail TEXT NOT NULL,'+
  ' PRIMARY KEY('+scopeKey+')) STRICT, WITHOUT ROWID';
const outboxDDL='CREATE TABLE '+outbox+' ('+scopeColumns+
  ' event TEXT NOT NULL, serial INTEGER NOT NULL CHECK(serial>0), detail TEXT NOT NULL,'+
  ' PRIMARY KEY('+scopeKey+',event)) STRICT, WITHOUT ROWID';
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._/@-]{0,127}$/.test(x);
const int=(x:unknown,n=0):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=n;
const deny=(reason:string)=>Object.freeze({status:'denied' as const,reason});
const quote=(v:unknown)=>JSON.stringify(v);
const sameScope=(a:NativeCreekPairScope,b:NativeCreekPairScope)=>a.worldNamespace===b.worldNamespace&&a.worldSaveId===b.worldSaveId&&
  a.saveEpoch===b.saveEpoch&&a.contentRevision===b.contentRevision&&a.mapVersion===b.mapVersion&&a.roomId===b.roomId;
const water=(v:unknown):v is Water=>Array.isArray(v)&&v.length===3&&id(v[0])&&int(v[1],1)&&int(v[2]);
const member=(m:unknown):m is Member=>Array.isArray(m)&&m.length===5&&id(m[0])&&int(m[1],1)&&int(m[2])&&
  (m[3]===null||id(m[3]))&&(m[4]===null||id(m[4]));
const runId=(r:Run)=>'creek-pair:'+r[1];
const eventId=(r:Run)=>'creek-watercare:'+r[1];
function decodeRun(raw:unknown):Run {
  if(typeof raw!=='string'||raw.length>4096)throw Error('Unconfirmed private Creek pair');
  const r=JSON.parse(raw) as unknown;
  if(!Array.isArray(r)||r.length!==7||r[0]!==1||!int(r[1],1)||!int(r[2],1)||
     (r[3]!=='offered'&&r[3]!=='active'&&r[3]!=='released'&&r[3]!=='completed')||
     !water(r[4])||!member(r[5])||(r[6]!==null&&(!member(r[6])||r[6][0]===r[5][0]))||
     (r[3]==='offered'&&(r[6]!==null||r[5][3]!==null||r[5][4]!==null))||
     ((r[3]==='active'||r[3]==='completed'||(r[3]==='released'&&r[6]!==null))&&
       (r[6]===null||r[5][3]===null||r[6][3]===null||r[5][3]===r[6][3]||
        (r[5][4]!==null&&r[5][4]===r[6][4])))||
     (r[3]==='completed'&&(r[6]===null||r[5][4]===null||r[6][4]===null))||quote(r)!==raw)
    throw Error('Unconfirmed private Creek pair');
  return r as unknown as Run;
}

/** Explicit author install only. No default index/transport/runtime caller. */
export function installNativeCreekPairedOrder<S>(db:SqlConnection,source:NativeCreekPairSource<S>,
    chapter:NativeCreekPairChapter<S>){
  const scope=Object.freeze({...source.scope}),key=[scope.worldSaveId,scope.saveEpoch,scope.contentRevision,scope.mapVersion,scope.roomId];
  const phase=(p:Phase)=>nativePhase(db,p==='active')&&source.opened(p)===db&&sameScope(source.scope,scope)&&
    nativePhase(db,p==='active');
  function nativeSchema() {
    const dbs=db.all('PRAGMA database_list',[]);
    if(!dbs.some(v=>v.name==='main'&&typeof v.file==='string'&&v.file!=='')||
       dbs.some(v=>v.name!=='main'&&v.name!=='temp')||db.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1',[])!==undefined)
      throw Error('Private Creek pair requires its native main root');
    const rows=db.all('SELECT name,tbl_name,type,sql FROM main.sqlite_schema WHERE name COLLATE NOCASE IN (?,?) OR tbl_name COLLATE NOCASE IN (?,?)',
      [runs,outbox,runs,outbox]);
    if(rows.length===0)return false;
    if(rows.length!==2||![[runs,runDDL],[outbox,outboxDDL]].every(([name,sql])=>rows.some(v=>
      v.name===name&&v.tbl_name===name&&v.type==='table'&&v.sql===sql)))throw Error('Unexpected private Creek pair schema');
    return true;
  }
  if(scope.worldNamespace!=='storybook-r2'||!key.every(id)||!phase('idle'))throw Error('Need original private Creek pair authority');
  db.transaction(()=>{
    if(!phase('active'))throw Error('No exclusive Creek pair setup root');
    if(!nativeSchema()){
      if(!nativePhase(db,true))throw Error('No active native pair schema root');
      db.exec(runDDL.replace('CREATE TABLE ','CREATE TABLE main.'));
      if(!nativePhase(db,true))throw Error('No active native pair outbox root');
      db.exec(outboxDDL.replace('CREATE TABLE ','CREATE TABLE main.'));
    }
    if(!nativeSchema()||!nativePhase(db,true))throw Error('Private Creek pair schema unavailable');
  });
  if(!phase('idle')||!nativeSchema())throw Error('Unconfirmed Creek pair setup');
  function read():Run|null {
    const row=db.get('SELECT serial,rev,detail FROM main.'+runs+' WHERE '+where,key);
    if(row===undefined)return null;
    const r=decodeRun(row.detail);
    if(row.serial!==r[1]||row.rev!==r[2])throw Error('Private Creek pair header mismatch');
    return r;
  }
  function store(previous:Run|null,next:Run) {
    if(!phase('active')||!nativeSchema()||!int(next[2],1))throw Error('No original Creek pair writer');
    const raw=quote(next);
    if(!nativePhase(db,true))throw Error('Private Creek pair root no longer active');
    const result=previous===null?
      db.run('INSERT INTO main.'+runs+'('+scopeKey+',serial,rev,detail) VALUES(?,?,?,?,?,?,?,?)',[...key,next[1],next[2],raw]):
      db.run('UPDATE main.'+runs+' SET serial=?,rev=?,detail=? WHERE '+where+' AND serial=? AND rev=?',
        [next[1],next[2],raw,...key,previous[1],previous[2]]);
    if(result.changes!==1||!nativePhase(db,true)||quote(read())!==raw||!nativePhase(db,true))
      throw Error('Private Creek pair live row did not settle');
  }
  function gate<T>(r:Run,action:RootAction,fn:(token:NativeCreekPairRoot)=>T,submitter:Identity|null=null):T{
    if(!phase('active')||(action==='complete'?
          !submitter||![r[5],r[6]].some(m=>m!==null&&m[0]===submitter.actorId&&m[1]===submitter.visit):submitter!==null))
      throw Error('No sealed original Creek pair root');
    const token=Object.freeze({[ownedRoot]:true as const});
    activeRoots.set(token,Object.freeze({db,scope,action,partyId:runId(r),water:Object.freeze([...r[4]] as const),
      submitter:submitter&&Object.freeze({...submitter})}));
    try {return fn(token);}
    finally {activeRoots.delete(token);}
  }
  const current=(s:S,m:Member,p:Phase)=>{
    const mine=source.own(s,p);
    return mine?.actorId===m[0]&&mine.visit===m[1]&&source.currentSession(m[0])===s&&phase(p);
  };
  // A newly verified visit of the same member may abandon an uncredited
  // pair, never submit its work or replace the original visit in a proof.
  const canAbandon=(s:S,m:Member,p:Phase)=>{
    const mine=source.own(s,p);
    return mine?.actorId===m[0]&&int(mine.visit,1)&&source.currentSession(m[0])===s&&phase(p);
  };
  const min=(r:Run,p:Phase)=>{const now=source.minimum(p);return water(now)&&quote(now)===quote(r[4])&&phase(p);};
  function roster(r:Run,b:Member):R2FixedPartySnapshot {
    return Object.freeze({save:Object.freeze({worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch}),
      fixedQuestId:R2_FIXED_CREEK_BAY_ID,partyId:runId(r),membershipRev:2,
      members:Object.freeze([Object.freeze({actorId:r[5][0],active:true,eligible:true}),
        Object.freeze({actorId:b[0],active:true,eligible:true})])});
  }
  function settled(r:Run,confirmChapter=false){
    const hit=db.get('SELECT serial,detail FROM main.'+outbox+' WHERE '+where+' AND event=?',[...key,eventId(r)]);
    if(hit===undefined)return null;
    if(hit.serial!==r[1]||typeof hit.detail!=='string'||hit.detail.length>8192||r[6]===null)
      throw Error('Unconfirmed pair completion record');
    const d=JSON.parse(hit.detail) as {runId?:unknown;water?:unknown;members?:unknown;submitter?:unknown;
      work?:readonly (CreekNativeMaintenanceFact|null)[];completion?:unknown}|null;
    const draft=formDraft(r,r[6]);
    if(d?.runId!==runId(r)||(d.submitter!==r[5][0]&&d.submitter!==r[6][0])||
       quote(d.water)!==quote(r[4])||quote(d.members)!==quote([r[5],r[6]])||
       !Array.isArray(d.work)||d.work.length!==2||!actionMatches(d.work[0]??null,r,r[5],'repair')||
       !actionMatches(d.work[1]??null,r,r[6],'ecology')||quote(d.completion)!==quote(draft)||quote(d)!==hit.detail||
       (confirmChapter&&(!nativePhase(db,false)||!chapter.confirmed(d.submitter,draft)||!nativePhase(db,false))))
      throw Error('Unconfirmed pair completion record');
    return hit.detail;
  }
  const actionMatches=(f:CreekNativeMaintenanceFact|null,r:Run,m:Member,role:CreekPairRole)=>{
    const [waterId,waterRevision,terrainRevision]=r[4];
    const kind=role==='repair'?'d1-filter-install':'d3-shore-sign';
    return !!f&&f.kind===kind&&f.roomId===scope.roomId&&f.scope.worldNamespace===scope.worldNamespace&&
      f.scope.worldSaveId===scope.worldSaveId&&f.scope.saveEpoch===scope.saveEpoch&&
      f.scope.contentRevision===scope.contentRevision&&f.scope.mapVersion===scope.mapVersion&&
      f.actorId===m[0]&&f.visit===m[1]&&f.workId===m[4]&&f.waterId===waterId&&
      f.waterRevision===waterRevision&&f.terrainRevision===terrainRevision&&int(f.frame);
  };
  function formDraft(r:Run,b:Member):R2FixedCompletionDraft {
    const ro=roster(r,b);
    return Object.freeze({...ro,eventId:eventId(r),members:Object.freeze(ro.members.map((m,i)=>{
      const v=i===0?r[5]:b,route=i===0?'repair':'ecology';
      if(v[3]===null||v[4]===null)throw Error('Missing real Creek pair receipt');
      return Object.freeze({...m,contribution:Object.freeze({optInProofId:v[3],preparationProofId:'prepare:'+v[4],
        workProofId:'work:'+v[4],route,mode:'equivalent' as const})});
    }))});
  }
  const live=()=>phase('idle')&&nativeSchema();
  function settledChange<T>(apply:(saved:(r:Run)=>void)=>T){
    let expected:string|undefined;
    const answer=db.transaction(()=>apply(r=>{expected=quote(r);}));
    return expected!==undefined&&(!live()||quote(read())!==expected||!nativePhase(db,false))?deny('recheck-pair-order'):answer;
  }
  function confirmedOwnCompletion(s:S,m:Member,r:Run,expected?:string):boolean {
    if(!live()||!current(s,m,'idle')||!nativeSchema()||quote(read())!==quote(r))return false;
    const record=settled(r,true);
    return record!==null&&(expected===undefined||record===expected)&&
      quote(read())===quote(r)&&nativePhase(db,false);
  }
  return Object.freeze({
    readOwn(s:S){
      try {
        if(!live())return null;
        const r=read();
        if(!r)return null;
        const authorize=r[3]==='active'||r[3]==='offered'?canAbandon:current;
        if(!authorize(s,r[5],'idle')&&(!r[6]||!authorize(s,r[6],'idle')))return null;
        if(r[3]==='completed'&&settled(r,true)===null)return null;
        return Object.freeze({partyId:runId(r),stage:r[3],membershipRev:r[6]===null?1:2,
          ...(r[3]==='completed'?{eventId:eventId(r)}:{})});
      }catch{return null;}
    },
    offer(s:S,expectedPartyRev:number){
      try {
        if(!live()||!int(expectedPartyRev))return deny('unavailable');
        const me=source.own(s,'idle'),w=source.minimum('idle'),previous=read();
        if(!me||!id(me.actorId)||!int(me.visit,1)||!water(w))return deny('need-current-own-visit-and-water');
        if(previous?.[3]==='completed'&&settled(previous,true)===null)return deny('recheck-pair-order');
        const first:Member=[me.actorId,me.visit,expectedPartyRev,null,null];
        return settledChange(saved=>{
          if(!phase('active')||!current(s,first,'active')||!source.pristine(s,'repair','active')||
             !chapter.canEnroll({session:s,actorId:me.actorId,visit:me.visit,role:'repair',expectedPartyRev}))
            return deny('need-pristine-own-repair');
          const old=read(),serial=(old?.[1]??0)+1;
          if(quote(old)!==quote(previous))return deny('recheck-pair-order');
          if(old&&(old[3]==='active'||old[3]==='offered'))return deny('one-local-pair-at-a-time');
          if(old&&(old[3]==='completed')!==(settled(old)!==null))return deny('recheck-pair-order');
          if(!int(serial,1))return deny('pair-sequence-exhausted');
          const r:Run=[1,serial,1,'offered',w,first,null];
          if(!min(r,'active'))return deny('need-current-original-water');
          store(old,r);saved(r);
          return Object.freeze({status:'offered' as const,partyId:runId(r),membershipRev:1});
        });
      }catch{return deny('recheck-pair-order');}
    },
    accept(s:S,invitation:string,expectedMembershipRev:number,expectedPartyRev:number){
      try {
        if(!live()||!id(invitation)||expectedMembershipRev!==1||!int(expectedPartyRev))return deny('unavailable');
        return settledChange(saved=>{
          if(!phase('active'))return deny('unavailable');
          const r=read(),b=source.own(s,'active');
          if(!r||r[3]!=='offered'||runId(r)!==invitation||!b||!id(b.actorId)||!int(b.visit,1)||b.actorId===r[5][0]||
             !min(r,'active'))return deny('need-own-invitation-and-original-water');
          const a=source.currentSession(r[5][0]);
          const second:Member=[b.actorId,b.visit,expectedPartyRev,null,null];
          if(a===null||!current(a,r[5],'active')||!current(s,second,'active')||
             !source.pristine(a,'repair','active')||!source.pristine(s,'ecology','active'))
            return deny('need-two-current-pristine-roles');
          const ro=roster(r,second);
          const links=gate(r,'enroll',root=>chapter.enroll(root,ro,[
            {session:a,actorId:r[5][0],visit:r[5][1],role:'repair',expectedPartyRev:r[5][2]},
            {session:s,actorId:b.actorId,visit:b.visit,role:'ecology',expectedPartyRev},
          ]));
          if(!links||!links.every(id)||links[0]===links[1]||
             !current(a,r[5],'active')||!current(s,second,'active')||!min(r,'active'))throw Error('Unconfirmed pair consent');
          const next:Run=[1,r[1],r[2]+1,'active',r[4],[r[5][0],r[5][1],r[5][2],links[0],null],
            [b.actorId,b.visit,expectedPartyRev,links[1],null]];
          store(r,next);saved(next);
          return Object.freeze({status:'active' as const,partyId:invitation,membershipRev:2});
        });
      }catch{return deny('recheck-pair-order');}
    },
    /** The original D1 fit / D3 offer calls this before its own hold, in that
     * exact transaction. Caller must roll back this link if that hold fails. */
    stageOriginalHold(s:S,role:CreekPairRole,workId:string){
      try {
        if(!phase('active')||!nativeSchema()||!id(workId))return 'unknown' as const;
        const r=read(),me=source.own(s,'active');
        if(!r||r[3]!=='active')return nativePhase(db,true)?'solo' as const:'unknown' as const;
        if(!r[6]||!me)return 'unknown' as const;
        if(me.actorId!==r[5][0]&&me.actorId!==r[6][0])
          return nativePhase(db,true)?'solo' as const:'unknown' as const;
        const position=role==='repair'?5:6,m=r[position];
        if(m===null||!current(s,m,'active')||!min(r,'active'))return 'unknown' as const;
        if(m[4]!==null)return m[4]===workId&&nativePhase(db,true)?'paired' as const:'unknown' as const;
        const o=role==='repair'?r[6]:r[5];
        if(o[4]===workId)return 'unknown' as const;
        const part:Member=[m[0],m[1],m[2],m[3],workId];
        const next:Run=[1,r[1],r[2]+1,'active',r[4],position===5?part:r[5],position===6?part:r[6]];
        store(r,next);
        if(!nativePhase(db,true))throw Error('Unknown original native paired hold');
        return 'paired' as const;
      }catch{return 'unknown' as const;}
    },
    ownWorkRoute(s:S,role:CreekPairRole,workId:string,phaseName:Phase){
      try {
        if(!phase(phaseName)||!nativeSchema())return 'unknown' as const;
        const r=read();
        const active=phaseName==='active';
        if(!r||r[3]!=='active')return nativePhase(db,active)?'solo' as const:'unknown' as const;
        const me=source.own(s,phaseName),m=r[role==='repair'?5:6];
        if(!me||!r[6]||!m)return 'unknown' as const;
        if(me.actorId!==r[5][0]&&me.actorId!==r[6][0])
          return nativePhase(db,active)?'solo' as const:'unknown' as const;
        return current(s,m,phaseName)&&m[4]===workId&&nativePhase(db,active)?
          'deferred-for-pair' as const:'unknown' as const;
      }catch{return 'unknown' as const;}
    },
    cancel(s:S,invitation:string){
      try {
        if(!live()||!id(invitation))return deny('unavailable');
        return settledChange(saved=>{
          if(!phase('active'))return deny('unavailable');
          const r=read();
          if(!r||runId(r)!==invitation||(r[3]!=='active'&&r[3]!=='offered')||settled(r)!==null||
             (!canAbandon(s,r[5],'active')&&(!r[6]||!canAbandon(s,r[6],'active'))))return deny('no-current-cancellable-pair');
          if(r[3]==='active'&&(!r[6]||!gate(r,'release',root=>chapter.release(root,roster(r,r[6]!),[r[5],r[6]!]))))
            throw Error('Unconfirmed release to original solo');
          if(!canAbandon(s,r[5],'active')&&(!r[6]||!canAbandon(s,r[6],'active')))
            throw Error('Original pair cancellation seat changed');
          const next:Run=[1,r[1],r[2]+1,'released',r[4],r[5],r[6]];
          store(r,next);saved(next);
          return Object.freeze({status:'released-to-original-solo' as const});
        });
      }catch{return deny('recheck-pair-order');}
    },
    complete(s:S,invitation:string){
      try {
        if(!live()||!id(invitation))return deny('unavailable');
        const r=read();
        if(!r||runId(r)!==invitation||!r[6]||r[5][4]===null||r[6][4]===null||r[5][4]===r[6][4])
          return deny('need-two-owned-original-work-ids');
        const m=r[5],n=r[6];
        const observed=source.own(s,'idle');
        const ownMember=observed?.actorId===m[0]&&observed.visit===m[1]?m:
          observed?.actorId===n[0]&&observed.visit===n[1]?n:null;
        if(ownMember===null||!current(s,ownMember,'idle'))return deny('no-current-owner');
        const submitting=Object.freeze({actorId:ownMember[0],visit:ownMember[1]});
        if(r[3]==='completed')return confirmedOwnCompletion(s,ownMember,r)?
          Object.freeze({status:'committed-pair' as const,eventId:eventId(r)}):deny('recheck-pair-order');
        if(r[3]!=='active'||!min(r,'idle'))return deny('need-current-original-water');
        const a=source.currentSession(m[0]),b=source.currentSession(n[0]);
        if(a===null||b===null||!current(a,m,'idle')||!current(b,n,'idle'))return deny('need-both-original-live-visits');
        const workA=source.originalWork(a,'repair','idle'),workB=source.originalWork(b,'ecology','idle');
        if(!actionMatches(workA,r,m,'repair')||!actionMatches(workB,r,n,'ecology'))return deny('need-two-committed-original-work-facts');
        const payload=quote({runId:runId(r),submitter:submitting.actorId,water:r[4],members:[m,n],work:[workA,workB],completion:formDraft(r,n)});
        const finished:Run=[1,r[1],r[2]+1,'completed',r[4],m,n];
        const result=db.transaction(()=>{
          if(!phase('active')||quote(read())!==quote(r)||!current(a,m,'active')||!current(b,n,'active')||!min(r,'active')||
             quote(source.originalWork(a,'repair','active'))!==quote(workA)||
             quote(source.originalWork(b,'ecology','active'))!==quote(workB)||!current(s,ownMember,'active')||
             settled(r)!==null||quote(read())!==quote(r)||!nativePhase(db,true))
            return false;
          const event=eventId(r);
          if(db.run('INSERT INTO main.'+outbox+'('+scopeKey+',event,serial,detail) VALUES(?,?,?,?,?,?,?,?)',
               [...key,event,r[1],payload]).changes!==1||
             settled(r)!==payload||!gate(r,'complete',root=>chapter.complete(root,s,formDraft(r,n)),submitting)||
             !current(a,m,'active')||!current(b,n,'active')||!min(r,'active')||!current(s,ownMember,'active'))
            throw Error('Private paired work must roll back');
          store(r,finished);
          if(!current(s,ownMember,'active')||quote(read())!==quote(finished)||settled(finished)!==payload||
             !nativePhase(db,true))throw Error('Original pair submitter or completed readback changed');
          return true;
        });
        if(!result||!confirmedOwnCompletion(s,ownMember,finished,payload))return deny('recheck-pair-order');
        return Object.freeze({status:'committed-pair' as const,eventId:eventId(r)});
      }catch{return deny('recheck-pair-order');}
    },
  });
}
