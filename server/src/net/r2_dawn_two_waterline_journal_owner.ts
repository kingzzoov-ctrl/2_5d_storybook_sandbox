/**
 * Owner-only native adapter for Dawn's two waterlines. No Room/World boot,
 * listener, user/account/role creation, migration, permissions or old phase write.
 * Must be called only from the actual dedicated file's lexical native owner turn.
 * The new file issuer's opaque root is required throughout; structural strings
 * or SQLite shape are never authority. The original office source must prove current duty.
 */
import {
  hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive, type SqlConnection,
} from '../db/driver.sqlite.ts';
import { readDawnTwoWaterlinesRoot, type DawnTwoWaterlinesRoot } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {
  DAWN_TWO_WATERLINE_MAP_VERSION, DAWN_TWO_WATERLINE_JOURNAL_TABLE, DAWN_TWO_WATERLINE_JOURNAL_DDL,
  appendDawnTwoWaterlinePreparedJournal, dawnTwoWaterlineExactRequest, hasDawnTwoWaterlineJournalFrameBound,
  parseDawnTwoWaterlineAction,
  parseDawnTwoWaterlineJournal, parseDawnTwoWaterlineOwnScope, prepareDawnTwoWaterlineJournal,
  projectDawnTwoWaterlineCommittedProgress, projectDawnTwoWaterlineCommittedReceipt,
  type DawnTwoWaterlineAction, type DawnTwoWaterlineJournal,
  type DawnTwoWaterlineReceipt,
} from '../db/r2_dawn_two_waterline_journal.ts';
import {
  hasCurrentDawnTwoWaterlineSources, sampleDawnTwoWaterline, samplesDawnTwoWaterlineBody,
} from '../sim/r2_dawn_two_waterlines_native.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { readDawnTwoWaterlineOfficeReceipt } from '../npc/r2_dawn_two_waterline_office.ts';
import { DAWN_TOWN_TWO_WATERLINES } from '../world/chapters/dawn_town_two_waterlines_scene.ts';

type Phase = 'idle' | 'active';
type View = NonNullable<ReturnType<typeof readDawnTwoWaterlinesRoot>>;
type LiveTurn = View & { actor: NonNullable<View['actor']> };
type Stage = Readonly<{
  phase: 'prepared-active' | 'prepared-idle' | 'appended-active';
  pin: LiveTurn; token: object; action: DawnTwoWaterlineAction; receipt: DawnTwoWaterlineReceipt;
  body: string;
}>;
// Only the actual selected edition's native original office reader can
// produce current evidence. There is no setter, caller proof or fallback.

const ownJournalRaws = new WeakSet<SqlConnection>();
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:@#-]{0,127}$/;
const token = (v: unknown): v is string => typeof v === 'string' && TOKEN.exec(v)?.[0] === v;
const isTurn = (r: View): r is LiveTurn => r.actor !== null;
function sameFrame(a: LiveTurn,b: LiveTurn): boolean {
  return a.frame === b.frame && a.tick === b.tick &&
    a.actor.body === b.actor.body && a.actor.bodyRef === b.actor.bodyRef &&
    a.actor.turnRef === b.actor.turnRef && a.actor.attemptEpoch === b.actor.attemptEpoch &&
    a.actor.requestRef === b.actor.requestRef && a.actor.action === b.actor.action &&
    a.actor.aWet === b.actor.aWet && a.actor.bWet === b.actor.bWet;
}
function matchesTurn(r: LiveTurn,action: DawnTwoWaterlineAction): boolean {
  const a=r.actor;
  return a.requestRef===action.ref && a.attemptEpoch===action.attemptEpoch && a.action===action.action &&
    (action.action!=='report-at-office' ? a.aWet===undefined && a.bWet===undefined :
      a.aWet===action.aWet && a.bWet===action.bWet);
}
// Derived only from the fixed original slots, after the native selected-root
// proof; a coordinate string itself is never physical water evidence.
function sourceKey(line:'A'|'B'): string {
  const [x,y]=DAWN_TOWN_TWO_WATERLINES[line].cell;
  return line+':'+x+':'+y;
}
const matchesScopeHistory=(s:DawnTwoWaterlineJournal,epoch:string):boolean=>{
  for(const r of [s.a,s.b,s.office,s.pending]) {
    if (r !== null && (r.terrainEpochRef!==epoch ||
        (r.action!=='report-at-office' && r.sourceRef!==sourceKey(r.line)))) return false;
  }
  return true;
};

/**
 * Install only a single in-memory journal binding after the actual dedicated
 * Driver has installed and verified the exact schema/slot. This function
 * never creates a file/table/row and never opens a connection. The host owns
 * each synchronous outer native transaction, checks actual DB commit and
 * pairs active/idle roots from the same native wire attempt. Null = unavailable.
 */
export function bindDawnTwoWaterlineJournalOwner(
  first: DawnTwoWaterlinesRoot, world: WorldSim, raw: SqlConnection,
) {
  const selectedRoot = readDawnTwoWaterlinesRoot(first,'turn',world,raw);
  if (!selectedRoot || selectedRoot.phase!=='idle' || selectedRoot.mapVersion!==DAWN_TWO_WATERLINE_MAP_VERSION ||
      selectedRoot.visit!==0 || selectedRoot.raw!==raw || selectedRoot.world!==world ||
      !Object.isFrozen(raw) || !hasOriginalNodeSqliteAdapter(raw) || ownJournalRaws.has(raw) ||
      !token(selectedRoot.terrainEpochRef) || !token(selectedRoot.fileScope) ||
      readOriginalNodeSqliteNativeTransactionActive(raw)!==false || raw.isTransactionActive?.()!==false) return null;
  const parsedScope = parseDawnTwoWaterlineOwnScope({
    worldSaveId: selectedRoot.worldSaveId, saveEpoch: selectedRoot.saveEpoch, ownerId: selectedRoot.ownerId,
    installation: selectedRoot.installation, visit: selectedRoot.visit,
  });
  if (!parsedScope) return null;
  const initial = selectedRoot, scope = parsedScope;
  // Failed initial read cannot be renewed as a second in-memory writer for
  // this raw. Native cold with genuinely new raw can only read retained intent.
  ownJournalRaws.add(raw);
  const all = raw.all, transactionStatus = raw.isTransactionActive;
  let warm: Stage | 'preparing' | 'held' | null = null;
  function live(root: DawnTwoWaterlinesRoot, phase: Phase): View | null {
    const active=phase==='active';
    if (!hasOriginalNodeSqliteAdapter(raw) || raw.all!==all || raw.isTransactionActive!==transactionStatus ||
        typeof transactionStatus!=='function' || transactionStatus.call(raw)!==active ||
        readOriginalNodeSqliteNativeTransactionActive(raw)!==active) return null;
    const r=readDawnTwoWaterlinesRoot(root,'turn',world,raw);
    return r && r.phase===phase && r.file===initial.file && r.raw===raw && r.world===world &&
      r.db===initial.db && r.room===initial.room && r.roomId===initial.roomId &&
      r.fileScope===initial.fileScope && r.terrainEpochRef===initial.terrainEpochRef &&
      r.edition===initial.edition && r.mapVersion===DAWN_TWO_WATERLINE_MAP_VERSION &&
      r.worldSaveId===scope.worldSaveId && r.saveEpoch===scope.saveEpoch &&
      r.ownerId===scope.ownerId && r.installation===scope.installation && r.visit===scope.visit ? r : null;
  }
  function currentTurn(root: DawnTwoWaterlinesRoot, phase: Phase, pin: LiveTurn, action: DawnTwoWaterlineAction) {
    const r=live(root,phase);
    return r && isTurn(r) && sameFrame(r,pin) && matchesTurn(r,action) ? r : null;
  }
  function readAt(root: DawnTwoWaterlinesRoot, phase: Phase) {
    const r=live(root,phase);
    if (!r || !hasCurrentDawnTwoWaterlineSources(root,world,raw,phase)) return null;
    const schema=all.call(raw,'SELECT type,name,tbl_name,sql FROM main.sqlite_schema '+
      'WHERE name COLLATE NOCASE=? OR tbl_name COLLATE NOCASE=?',
      [DAWN_TWO_WATERLINE_JOURNAL_TABLE,DAWN_TWO_WATERLINE_JOURNAL_TABLE]);
    const t=schema[0];
    if (schema.length!==1 || t?.type!=='table' || t.name!==DAWN_TWO_WATERLINE_JOURNAL_TABLE ||
        t.tbl_name!==DAWN_TWO_WATERLINE_JOURNAL_TABLE || t.sql!==DAWN_TWO_WATERLINE_JOURNAL_DDL) return null;
    const rows=all.call(raw,'SELECT slot,world_save,save_epoch,owner_id,installation,visit,body FROM '+
      'main.r2_dawn_own_two_waterlines_v1 LIMIT 2',[]);
    const row=rows[0];
    if (rows.length!==1 || row?.slot!==1 || row.world_save!==scope.worldSaveId ||
        row.save_epoch!==scope.saveEpoch || row.owner_id!==scope.ownerId ||
        row.installation!==scope.installation || row.visit!==0 || typeof row.body!=='string') return null;
    const state=parseDawnTwoWaterlineJournal(row.body);
    const after=live(root,phase);
    return state && hasDawnTwoWaterlineJournalFrameBound(state,r.frame,r.tick) &&
      matchesScopeHistory(state,r.terrainEpochRef) && after && after.frame===r.frame && after.tick===r.tick &&
      (isTurn(r) ? isTurn(after) && sameFrame(after,r) : after.actor===null) &&
      hasCurrentDawnTwoWaterlineSources(root,world,raw,phase)
      ? { state,body:row.body } : null;
  }
  try { if (!readAt(first,'idle')) return null; } catch { return null; }
  function evidence(
    root:DawnTwoWaterlinesRoot, pin:LiveTurn, action:DawnTwoWaterlineAction, state:DawnTwoWaterlineJournal,
  ): Readonly<{ value:unknown; current:()=>boolean }> | null {
    const { action: kind, ref: request, attemptEpoch }=action;
    const { frame, tick, terrainEpochRef, actor:{ body,bodyRef,turnRef } }=pin;
    const common={ action:kind,ref:request,attemptEpoch,frame,tick,turnRef,bodyRef,terrainEpochRef };
    if (kind==='report-at-office') {
      if (!state.a || !state.b || action.aWet!==state.a.wet || action.bWet!==state.b.wet ||
          !hasCurrentDawnTwoWaterlineSources(root,world,raw,'active')) return null;
      const proof=readDawnTwoWaterlineOfficeReceipt(root,world,raw);
      if(!proof || proof.frame!==frame || !currentTurn(root,'active',pin,action)) return null;
      const { issuerPersonRef,assignmentRef,assignmentGeneration,dutyRef,officeRef }=proof;
      return Object.freeze({
        value: Object.freeze({ ...common,aRef:state.a.ref,bRef:state.b.ref,aWet:action.aWet,bWet:action.bWet,
          issuerPersonRef,assignmentRef,assignmentGeneration,dutyRef,officeRef }),
        current:()=>{
          const now=readDawnTwoWaterlineOfficeReceipt(root,world,raw);
          return !!now && now.frame===frame && now.issuerPersonRef===issuerPersonRef &&
            now.assignmentRef===assignmentRef && now.assignmentGeneration===assignmentGeneration &&
            now.dutyRef===dutyRef && now.officeRef===officeRef &&
            !!currentTurn(root,'active',pin,action) && hasCurrentDawnTwoWaterlineSources(root,world,raw,'active');
        },
      });
    }
    const line=kind==='read-a'?'A':'B';
    const sample=sampleDawnTwoWaterline(root,world,raw,line,body);
    if (!samplesDawnTwoWaterlineBody(sample,body,world) || sample.line!==line ||
        sample.frame!==frame || sample.mapVersion!==DAWN_TWO_WATERLINE_MAP_VERSION ||
        sample.cell[0]!==DAWN_TOWN_TWO_WATERLINES[line].cell[0] ||
        sample.cell[1]!==DAWN_TOWN_TWO_WATERLINES[line].cell[1] ||
        sample.threshold!==DAWN_TOWN_TWO_WATERLINES[line].threshold) return null;
    return Object.freeze({
      value: Object.freeze({ ...common,line,amount:sample.amount,threshold:sample.threshold,
        wet:sample.wet,sourceRef:sourceKey(line) }),
      current:()=>samplesDawnTwoWaterlineBody(sample,body,world),
    });
  }
  function hold(): never {
    warm='held';
    // Outer host must abort when active (and report UNKNOWN, not success).
    // Even when rollback is certain there is no second warm ticket here;
    // a real cold reopen may only inspect the retained canonical evidence.
    throw Error('Dawn waterline same-file commit unconfirmed; exact own receipt readback only');
  }
  return Object.freeze({
    readOwnProgress(root:DawnTwoWaterlinesRoot) {
      try {
        const current=readAt(root,'idle');
        return current ? projectDawnTwoWaterlineCommittedProgress(current.state) : null;
      } catch { return null; }
    },
    // A later current session in the same selected file and visit can look
    // up the original epoch/ref. It does not impersonate that old turn/body.
    checkOwn(root:DawnTwoWaterlinesRoot,input:unknown) {
      const action=parseDawnTwoWaterlineAction(input);
      if (!action) return null;
      try {
        const current=readAt(root,'idle');
        if (!current) return null;
        const s=current.state;
        const match=(r:DawnTwoWaterlineReceipt|null)=>
          r!==null && dawnTwoWaterlineExactRequest(r,action);
        for(const r of [s.a,s.b,s.office]) if(r && match(r))
          return Object.freeze({ status:'confirmed' as const,receipt:projectDawnTwoWaterlineCommittedReceipt(r) });
        if(match(s.pending)) return Object.freeze({ status:'awaiting-exact-readback' as const });
        return null; // no proof; never a permit to rerun
      } catch { return null; }
    },
    prepareInRoot(root:DawnTwoWaterlinesRoot,input:unknown):object|null {
      const action=parseDawnTwoWaterlineAction(input);
      if (warm!==null || !action) return null;
      warm='preparing';
      try {
        const r=live(root,'active'), previous=readAt(root,'active');
        if(!r || !isTurn(r) || !matchesTurn(r,action) || !previous || previous.state.pending!==null ||
           [previous.state.a,previous.state.b,previous.state.office].some(e=>e?.ref===action.ref)) return null;
        const proof=evidence(root,r,action,previous.state);
        const next=proof && prepareDawnTwoWaterlineJournal(previous.state,proof.value);
        if(!proof || !next?.pending || !dawnTwoWaterlineExactRequest(next.pending,action) ||
           !currentTurn(root,'active',r,action) || !proof.current() ||
           readAt(root,'active')?.body!==previous.body || warm!=='preparing') return null;
        const ticket=Object.freeze({}), body=JSON.stringify(next);
        const beforeCas=currentTurn(root,'active',r,action);
        if(!beforeCas) return null;
        const stage:Stage=Object.freeze({ phase:'prepared-active',pin:r,token:ticket,action,receipt:next.pending,body });
        warm=stage; // occupy before native CAS, never recycle a possibly issued intent
        if(!beforeCas.casJournal(previous.body,body) || warm!==stage ||
           !proof.current() || !currentTurn(root,'active',r,action) ||
           readAt(root,'active')?.body!==body || warm!==stage) return hold();
        return ticket;
      } catch(error) {
        if(warm!=='preparing') return hold();
        throw error;
      } finally { if(warm==='preparing') warm=null; }
    },
    confirmPreparedIdle(root:DawnTwoWaterlinesRoot,prepared:object):object {
      const s=warm;
      if(!s || s==='held' || s==='preparing' || s.phase!=='prepared-active' || s.token!==prepared) return hold();
      try {
        const recorded=readAt(root,'idle');
        if(!currentTurn(root,'idle',s.pin,s.action) || !recorded || recorded.body!==s.body ||
           !recorded.state.pending || !dawnTwoWaterlineExactRequest(recorded.state.pending,s.action) ||
           warm!==s) return hold();
        const ticket=Object.freeze({});
        warm=Object.freeze({ ...s,phase:'prepared-idle',token:ticket });
        return ticket;
      } catch { return hold(); }
    },
    appendInRoot(root:DawnTwoWaterlinesRoot,ticket:object):void {
      const s=warm;
      if(!s || s==='held' || s==='preparing' || s.phase!=='prepared-idle' || s.token!==ticket) return hold();
      try {
        const r=currentTurn(root,'active',s.pin,s.action), previous=readAt(root,'active');
        if(!r || !previous || previous.body!==s.body || !previous.state.pending) return hold();
        const proof=evidence(root,r,s.action,previous.state);
        // Refresh same real data in the second native root; never replay a
        // stale warm observation or re-authorize from a saved pending shape.
        const proposed=proof && prepareDawnTwoWaterlineJournal({
          ...previous.state,pending:null,
        },proof.value);
        const next=appendDawnTwoWaterlinePreparedJournal(previous.state);
        if(!proof || !proposed || JSON.stringify(proposed)!==previous.body || !next ||
           !proof.current() || readAt(root,'active')?.body!==previous.body || warm!==s) return hold();
        const beforeCas=currentTurn(root,'active',s.pin,s.action);
        if(!beforeCas) return hold();
        const body=JSON.stringify(next);
        const stage:Stage=Object.freeze({ ...s,phase:'appended-active',body });
        warm=stage; // consume append authority, including on error/rollback
        if(!beforeCas.casJournal(previous.body,body) || warm!==stage ||
           !proof.current() || !currentTurn(root,'active',s.pin,s.action) ||
           readAt(root,'active')?.body!==body || warm!==stage) return hold();
      } catch { return hold(); }
    },
    confirmCommittedIdle(root:DawnTwoWaterlinesRoot,ticket:object) {
      const s=warm;
      if(!s || s==='held' || s==='preparing' || s.phase!=='appended-active' || s.token!==ticket) return hold();
      try {
        const actual=readAt(root,'idle');
        if(!currentTurn(root,'idle',s.pin,s.action) || actual?.body!==s.body ||
           actual.state.pending!==null || warm!==s) return hold();
        const exact=[actual.state.a,actual.state.b,actual.state.office].find(e=>e?.ref===s.receipt.ref);
        if(!exact || !dawnTwoWaterlineExactRequest(exact,s.action) ||
           JSON.stringify(exact)!==JSON.stringify(s.receipt)) return hold();
        // This is the only successful action acknowledgement. The committed
        // projection does not invoke FIRST_SHIFT or change old Dawn flags.
        warm=null;
        return projectDawnTwoWaterlineCommittedReceipt(exact);
      } catch { return hold(); }
    },
  });
}
