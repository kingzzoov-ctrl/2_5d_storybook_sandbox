import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import {
  draftR2RecipeOffline, normalizeR2RecipeMaterials, reviewR2RecipeDraft, R2_RECIPE_ORIGIN, R2_RECIPE_REVIEW,
} from '../server/src/alchemy/r2_generated_recipe_policy.ts';
import { installR2RecipeDiscovery, reopenR2RecipeDiscovery } from '../server/src/sim/r2_recipe_discovery_ledger.ts';

const recipe = [101, 106] as const;
const alternate = [118, 121] as const;
const actors = ['A','B','C','D'] as const;
const anchor = (path: string) => ({ exactDisposablePath: path, worldSaveId: 'r2-alchemy-788', saveEpoch: 'first', authorizedActors: actors });
const readOpts = (path: string) => ({ ...anchor(path), mode: 'read-offline-r2-recipe-discovery@1' as const });
const opts = (path: string, nowMs = () => 100) => ({
  ...anchor(path), mode: 'fresh-offline-r2-recipe-discovery@1' as const, nowMs,
  provisioned: [
    { actorId: 'B', counts: [3,3,4,4], capacity: 4 }, { actorId: 'A', counts: [2,2,3,3], capacity: 4 },
    { actorId: 'D', counts: [1,1,1,1], capacity: 0 }, { actorId: 'C', counts: [1,0,0,0], capacity: 1 },
  ],
});
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
type Port = ReturnType<typeof installR2RecipeDiscovery>[number]['port'];

function open(path: string, readOnly = false): SqlConnection {
  type Native = Parameters<typeof nodeSqliteConnection>[0];
  const m = process.getBuiltinModule('node:sqlite') as unknown as { DatabaseSync: new (name: string, o: {readOnly: boolean}) => Native };
  return nodeSqliteConnection(new m.DatabaseSync(path,{readOnly}));
}
function fixture(action: (db:SqlConnection,path:string,close:()=>void) => void) {
  const dir = mkdtempSync(join(tmpdir(),'r2-discovery-788-')), path = join(dir,'isolated-recipe.sqlite');
  const db = open(path);
  let closed = false;
  const close = () => { if (!closed) { closed = true; db.close(); } };
  try { action(db,path,close); } finally { close(); unlinkSync(path); rmdirSync(dir); }
}
function rejected(f: () => unknown, part: string) {
  let matched = false;
  try { f(); } catch (err) { matched = err instanceof Error && err.message.includes(part); }
  ok(matched,'Expected '+part);
}
function pending(p:Port, order='same-key', materials:readonly number[]=recipe) {
  const r = p.prepareOwn(order,materials);
  if (r.status !== 'candidate-unpaid') throw new Error('No unpaid candidate: '+JSON.stringify(r));
  return r;
}
function credited(p:Port, tok:ReturnType<typeof pending>['token']) {
  const r = p.confirmOwn(tok);
  if (r.status !== 'credited') throw new Error('No owned durable item: '+JSON.stringify(r));
  return r;
}
function allCounts(db:SqlConnection) {
  return ['rd_definition','rd_bag','rd_receipt'].map(k => db.get('SELECT count(*) AS n FROM '+k,[])?.n);
}
const total = (db:SqlConnection) => db.get('SELECT total_changes() AS n',[])?.n;

test('FND788-1 true offline drafting, actual material gate, and review of data only', () => {
  const generated = draftR2RecipeOffline(recipe)!;
  const second = draftR2RecipeOffline(alternate)!;
  eq(draftR2RecipeOffline([106,101]),generated);
  ok(generated!==second);
  const expected = {recipeKey:'101_106',review:R2_RECIPE_REVIEW,itemKey:'r2:charm@1/101_106',
    archetype:'keepsake-charm',label:'松纹云母纪念坠',palette:'mist'};
  eq(reviewR2RecipeDraft(recipe,generated),expected);
  // A hand-authored byte fixture is data, not evidence that a model was invoked.
  const frozenProducerFixture = '{"archetype":"keepsake-charm","palette":"mist","label":"松纹云母纪念坠"}';
  eq(reviewR2RecipeDraft(recipe,frozenProducerFixture),expected);
  for (const malformed of [undefined, {}, ' ', '[1,2]', 'x'.repeat(161), second,
    frozenProducerFixture.replace('mist','javascript:...'), frozenProducerFixture.replace('松纹','<script>'),
    frozenProducerFixture.replace('label','origin'), '{ "effect": 5,'+frozenProducerFixture.slice(1)]) {
    eq(reviewR2RecipeDraft(recipe,malformed),null);
  }
  for (const unavailable of [[101,118],[101,130],[536,537],[101,101,106],[101]]) {
    eq(draftR2RecipeOffline(unavailable),null);
  }
  ok(draftR2RecipeOffline([101,106,121]));
  let ran = false;
  const crafted = [101,106];
  Object.defineProperty(crafted,0,{get(){ran=true;return 101;}});
  eq(normalizeR2RecipeMaterials(crafted),null);
  const revocable=Proxy.revocable([101,106],{ get(){ran=true;return 101;} });
  eq(normalizeR2RecipeMaterials(revocable.proxy),null);
  revocable.revoke();
  eq(normalizeR2RecipeMaterials(revocable.proxy),null);
  ok(!ran);
});

test('FND788-2 same recipe and order string: only the real first payer registers; separate own preview, bag, receipt and reopen', () => fixture((db,path,close) => {
  const [a,b] = installR2RecipeDiscovery(db,opts(path)).map(x => x.port);
  const before = total(db);
  const a1 = pending(a), b1 = pending(b,'same-key',[106,101]);
  eq(a1.label,b1.label); eq(a1.palette,b1.palette); ok(a1.token!==b1.token);
  eq(Object.keys(a1),['status','token','review','label','palette','expiresAt']);
  eq(a.prepareOwn('same-key',recipe),a1);
  eq(a.prepareOwn('same-key',alternate),deny('order-changed'));
  eq(b.confirmOwn(a1.token),deny('foreign-or-stale-offer'));
  eq(a.confirmOwn({...a1.token}),deny('foreign-or-stale-offer'));
  eq(a.readOwn(),{status:'owned',stock:[2,2,3,3],receipts:[]});
  eq(total(db),before);
  eq(allCounts(db),[0,0,0]);
  const winner = credited(b,b1.token).receipt;
  ok(winner.firstPaid);
  eq(winner.origin,R2_RECIPE_ORIGIN);
  eq(winner.consumed,recipe);
  eq(winner.made.quantity,1);
  eq(a.readOwn(),{status:'owned',stock:[2,2,3,3],receipts:[]});
  const follower = credited(a,a1.token).receipt;
  ok(!follower.firstPaid);
  eq(follower.made,winner.made);
  eq(a.confirmOwn(a1.token),{status:'replayed',receipt:follower});
  eq(b.prepareOwn('same-key',recipe),{status:'replayed',receipt:winner});
  eq(b.prepareOwn('same-key',alternate),deny('order-changed'));
  eq(allCounts(db),[1,2,2]);
  eq(db.get('SELECT first_actor,first_order,origin FROM rd_definition WHERE item=?',[winner.made.itemKey]),
    {first_actor:'B',first_order:'same-key',origin:R2_RECIPE_ORIGIN});
  const b2 = credited(b,pending(b,'second-order',alternate).token).receipt;
  ok(b2.firstPaid && b2.made.itemKey!==winner.made.itemKey);
  close();
  const ro = open(path,true);
  try {
    const [readA,readB] = reopenR2RecipeDiscovery(ro,readOpts(path)).map(x=>x.port);
    eq(Object.keys(readA),['readOwn']);
    eq(readA.readOwn(),{status:'owned',stock:[1,1,3,3],receipts:[follower]});
    eq(readB.readOwn(),{status:'owned',stock:[2,2,3,3],receipts:[winner,b2]});
  } finally { ro.close(); }
}));

test('FND788-3 cancellation, expiry, invalid input, missing stock, full bag and partition do not write', () => fixture((db,path,close) => {
  let now = 1;
  const [a,b,c,d] = installR2RecipeDiscovery(db,opts(path,()=>now)).map(x => x.port);
  const before = total(db);
  const cancelled = pending(a,'cancel');
  eq(a.prepareOwn('another',recipe),deny('finish-own-offer'));
  eq(b.cancelOwn(cancelled.token),deny('foreign-or-stale-offer'));
  eq(a.cancelOwn(cancelled.token),{status:'cancelled-unpaid'});
  eq(a.confirmOwn(cancelled.token),deny('foreign-or-stale-offer'));
  eq(a.prepareOwn('cancel',recipe),deny('closed-order'));
  const expired = pending(b,'expiring');
  now = expired.expiresAt;
  eq(b.confirmOwn(expired.token),deny('offer-expired'));
  eq(b.prepareOwn('expiring',recipe),deny('closed-order'));
  eq(b.prepareOwn('bad_key/<',recipe),deny('invalid-order'));
  eq(b.prepareOwn('bad-combo',[101,118]),deny('no-reviewed-draft'));
  const c1 = pending(c,'short');
  eq(c.confirmOwn(c1.token),deny('missing-materials'));
  const d1 = pending(d,'full');
  eq(d.confirmOwn(d1.token),deny('bag-full'));
  eq(total(db),before);
  eq(allCounts(db),[0,0,0]);
  close();
  const ro = open(path,true);
  try {
    const views = reopenR2RecipeDiscovery(ro,readOpts(path)).map(x=>x.port.readOwn());
    for (const v of views) { ok(v.status==='owned' && v.receipts.length===0); }
    rejected(()=>reopenR2RecipeDiscovery(ro,{...readOpts(path),saveEpoch:'other'}),'scope');
    rejected(()=>reopenR2RecipeDiscovery(ro,{...readOpts(path),authorizedActors:['A','B']}),'scope');
  } finally { ro.close(); }
}));

test('FND788-4 actual rollback after insert and fresh read recovery after true COMMIT response loss', () => fixture((db,path,close) => {
  let fault: 'after-receipt' | 'lost-commit' | null = null;
  const conn: SqlConnection = {
    ...db,
    run(sql,args) {
      const r = db.run(sql,args);
      if (fault==='after-receipt' && sql.startsWith('INSERT INTO main.rd_receipt')) { fault=null; throw new Error('fault after real row'); }
      return r;
    },
    exec(sql) {
      db.exec(sql);
      if (fault==='lost-commit' && sql==='COMMIT') { fault=null; throw new Error('lost acknowledgment after real COMMIT'); }
    },
  };
  const [a,b] = installR2RecipeDiscovery(conn,opts(path)).map(x=>x.port);
  const offered = pending(a);
  fault = 'after-receipt';
  eq(a.confirmOwn(offered.token),deny('ledger-unavailable'));
  eq(allCounts(db),[0,0,0]);
  eq(a.readOwn(),{status:'owned',stock:[2,2,3,3],receipts:[]});
  fault = 'lost-commit';
  eq(a.confirmOwn(offered.token),deny('ledger-unavailable'));
  eq(allCounts(db),[1,1,1]);
  eq(b.confirmOwn(offered.token),deny('foreign-or-stale-offer'));
  eq(a.cancelOwn(offered.token),deny('ledger-unavailable'));
  eq(a.confirmOwn(offered.token),deny('ledger-unavailable'));
  eq(a.prepareOwn('same-key',recipe),deny('ledger-unavailable'));
  eq(a.readOwn(),deny('ledger-unavailable'));
  rejected(()=>reopenR2RecipeDiscovery(conn,readOpts(path)),'Quarantined');
  const ro = open(path,true);
  try {
    const [readA,readB] = reopenR2RecipeDiscovery(ro,readOpts(path)).map(x => x.port);
    const owned=readA.readOwn();
    if (owned.status!=='owned') throw new Error('No fresh native recovery');
    eq(owned.stock,[1,1,3,3]);
    eq(owned.receipts.map(r=>[r.order,r.paid,r.firstPaid,r.made.itemKey]),[['same-key',true,true,'r2:charm@1/101_106']]);
    eq(readB.readOwn(),{status:'owned',stock:[3,3,4,4],receipts:[]});
  } finally { ro.close(); }
  close();
}));

test('FND788-5 reject foreign files/DDL/mode and never roll back an ambient host transaction', () => fixture((db,path) => {
  rejected(()=>installR2RecipeDiscovery(db,opts(path+'.other')),'Unapproved');
  rejected(()=>installR2RecipeDiscovery(db,{...opts(path),provisioned:[]}),'provisioned');
  rejected(()=>installR2RecipeDiscovery(db,{...opts(path),mode:'wrong'} as never),'fresh');
  eq(db.all('SELECT name FROM sqlite_schema',[]),[]);
  db.exec('CREATE TABLE owned_other(x TEXT); INSERT INTO owned_other VALUES (\'untouched\')');
  rejected(()=>installR2RecipeDiscovery(db,opts(path)),'Nonempty');
  eq(db.get('SELECT x FROM owned_other',[]),{x:'untouched'});
  db.exec('DROP TABLE owned_other'); // disposable exact test only
  const port = installR2RecipeDiscovery(db,opts(path))[0]!.port;
  const p = pending(port);
  db.exec('BEGIN IMMEDIATE; UPDATE rd_stock SET count=19 WHERE actor=\'A\' AND ingredient=101');
  eq(port.confirmOwn(p.token),deny('ledger-unavailable'));
  eq(port.readOwn(),deny('ledger-unavailable'));
  eq(port.cancelOwn(p.token),deny('ledger-unavailable'));
  eq(db.get('SELECT count FROM rd_stock WHERE actor=? AND ingredient=?',['A',101]),{count:19});
  db.exec('ROLLBACK');
  eq(port.readOwn(),{status:'owned',stock:[2,2,3,3],receipts:[]});
  credited(port,p.token);
  eq(allCounts(db),[1,1,1]);
}));

test('FND788-6 failed COMMIT and failed rollback never publish session-local unpaid rows as durable', () => fixture((db,path,close) => {
  let failure = false, touched = 0;
  const uncertain: SqlConnection = {
    ...db,
    exec(sql) {
      if (failure && (sql==='COMMIT' || sql==='ROLLBACK')) {
        touched++;
        throw new Error('Fault before native ' + sql);
      }
      db.exec(sql);
    },
  };
  const [a,b] = installR2RecipeDiscovery(uncertain,opts(path)).map(x=>x.port);
  const offer = pending(a);
  failure = true;
  eq(a.confirmOwn(offer.token),deny('ledger-unavailable'));
  eq(touched,2);
  // The dangerous setup is REAL: the writer still sees its own unpaid local
  // writes, but our capabilities must expose neither them nor a cancellation.
  eq(allCounts(db),[1,1,1]);
  eq(a.readOwn(),deny('ledger-unavailable'));
  eq(b.readOwn(),deny('ledger-unavailable'));
  eq(a.confirmOwn(offer.token),deny('ledger-unavailable'));
  eq(a.prepareOwn('same-key',recipe),deny('ledger-unavailable'));
  eq(a.cancelOwn(offer.token),deny('ledger-unavailable'));
  rejected(()=>reopenR2RecipeDiscovery(uncertain,readOpts(path)),'Quarantined');
  eq(touched,2);
  const fresh = open(path,true);
  try {
    const read = reopenR2RecipeDiscovery(fresh,readOpts(path))[0]!.port;
    eq(read.readOwn(),{status:'owned',stock:[2,2,3,3],receipts:[]});
    eq(allCounts(fresh),[0,0,0]);
    close(); // actual engine closes/rolls back its uncommitted write
    eq(read.readOwn(),{status:'owned',stock:[2,2,3,3],receipts:[]});
  } finally { fresh.close(); }
}));

report('WS-FND-788');
