/**
 * WS-FND-402 · L7「章末 Boss 见证」只记账:库层 `$qp`(V7 / L7)。
 *
 * 沿 `$m`(WS-FND-318)的先例:同一行 `users.inventory_json`、不升 `$v`、没有见证就不写键、读失败时取并集。
 *   1 常量:`$qp` 键名、条数上限 16(不小于内容表八只)、`$v` 仍是 1
 *   2 没见证(省略 / 空数组 / 非数组 / 全是垃圾)⇒ 落盘字节与改前逐字节相同;`$m` 与 `$q` 的落盘串一个字节不变
 *   3 有见证 ⇒ 恰好多一个末尾的 `,"$qp":[…]`(排在 `$q`、`$m` 之后),升序去重,只收非空且不超 64 字符的字符串,至多 16 条
 *   4 读回:`loadPlayerLedger` 给 `witness`(升序去重数组);没有这个键(旧库)⇒ 空且不标坏;形状不对(字符串 / 对象 / 数字 / null)⇒
 *     空并如实标 `witnessInvalid`,背包 / `$q` / `$m` 照读不连坐;数组里夹垃圾 ⇒ 只收好的
 *   5 三键往返:`$q` + `$m` + `$qp` 同一行一次读回
 *   6 并入:带 `mergeStoredWitness`(认得的 Boss id 集)⇒ 在写事务里把库里现有的 `$qp` 取并集再写,只并集合内的 id;
 *     不带 ⇒ 整行覆盖(与改前行为一致);`mergeStoredQuests` 单独带不并见证(两个标记各管各的)
 *   7 写口不抛:坏入参不让整批存档连坐
 *
 * 基线(没有 `$qp`)上这些判据落在「断言红」:新常量取不到 / 落盘串里没有 `$qp` / 读回对象没有 `witness`。
 *
 * 运行:`node tests/WS-FND-402-ledger-witness-key.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS,见 lane_verify.sh)
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { TOTAL_BOSS_COUNT } from '../shared/constants/bosses.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike, PlayerLedgerSnapshot } from '../server/src/db/repo.ts';

const T0 = 1_700_000_000_000;
const JELLY = 'boss_jelly_king';
const BEAVER = 'boss_beaver_mecha';
const FOX = 'boss_fox_kitsune';
const QUEST = 'quest_feed_furnace';

const TMP_ROOT = mkdtempSync('/tmp/d7i_402_');
let dbSeq = 0;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
function freshDb(): SqliteDb {
  dbSeq += 1;
  const db = openNodeSqlite(join(TMP_ROOT, `w_${dbSeq}.db`));
  repo.migrate(db, T0);
  return db;
}
function seed(db: DbLike, id: string, inventoryJson?: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
  if (inventoryJson !== undefined) db.update('users', { id }, { inventory_json: inventoryJson });
}
const rowOf = (db: DbLike, id: string): string => String(db.get('users', { id })?.inventory_json ?? '(无行)');
/** 新字段不在基线的类型里:用宽类型传,基线上不会因类型而链接失败(tsx 不做类型检查),落到断言红。 */
type Snap = PlayerLedgerSnapshot & { witness?: unknown; mergeStoredWitness?: ReadonlySet<string> };
const snap = (extra: Record<string, unknown> = {}, counts: [number, number][] = []): Snap =>
  ({ counts: new Map<number, number>(counts), total: counts.reduce((s, [, n]) => s + n, 0), ...extra }) as Snap;
function write(db: DbLike, id: string, s: Snap): void {
  const r = repo.savePlayerLedgers(db, new Map([[id, s as PlayerLedgerSnapshot]]), T0 + 1);
  eq(r.saved, 1, `前提:${id} 写进了库`);
}
type Read = NonNullable<ReturnType<typeof repo.loadPlayerLedger>> & { witness?: string[]; witnessInvalid?: boolean };
const readOf = (db: DbLike, id: string): Read | undefined => repo.loadPlayerLedger(db, id) as Read | undefined;

test('FND402-1 常量:`$qp` 键名、上限 16(不小于八只 Boss)、`$v` 仍是 1', () => {
  const r = repo as unknown as Record<string, unknown>;
  eq(r['PLAYER_LEDGER_WITNESS_KEY'], '$qp', '键名');
  ok(typeof r['PLAYER_LEDGER_WITNESS_MAX'] === 'number', '前提:有条数上限常量');
  eq(r['PLAYER_LEDGER_WITNESS_MAX'], 16, '上限 16');
  ok((r['PLAYER_LEDGER_WITNESS_MAX'] as number) >= TOTAL_BOSS_COUNT, '上限不小于内容表的 Boss 数');
  eq(repo.PLAYER_LEDGER_VERSION, 1, '★ 不升 `$v`(旧代码遇到不认识的 `$v` 会把整个背包读成「没有账」)');
});

test('FND402-2 没见证 ⇒ 落盘字节与改前逐字节相同(省略 / 空数组 / 非数组 / 全是垃圾)', () => {
  const db = freshDb();
  const cases: [string, Snap, string][] = [
    ['u_none', snap(), '{"$v":1,"$total":0}'],
    ['u_empty', snap({ witness: [] }), '{"$v":1,"$total":0}'],
    ['u_junk', snap({ witness: [7, null, '', {}, [JELLY]] }), '{"$v":1,"$total":0}'],
    ['u_str', snap({ witness: JELLY }), '{"$v":1,"$total":0}'],
    ['u_obj', snap({ witness: { [JELLY]: 1 } }), '{"$v":1,"$total":0}'],
    /* 背包条目的键是整数串,JS 对象枚举时整数键排在字符串键之前 ⇒ 真实落盘串是 `{"701":2,"$v":1,"$total":2}`(基线实测,与新键无关)。 */
    ['u_bag', snap({}, [[701, 2]]), '{"701":2,"$v":1,"$total":2}'],
    ['u_q', snap({ quests: { [QUEST]: 2 } }), `{"$v":1,"$total":0,"$q":{"${QUEST}":2}}`],
    ['u_m', snap({ mainline: 3 }), '{"$v":1,"$total":0,"$m":3}'],
    ['u_qm', snap({ quests: { [QUEST]: 1 }, mainline: 2 }, [[701, 1]]), `{"701":1,"$v":1,"$total":1,"$q":{"${QUEST}":1},"$m":2}`],
  ];
  for (const [u, s] of cases) seed(db, u);
  for (const [u, s, expected] of cases) {
    write(db, u, s);
    eq(rowOf(db, u), expected, `${u}:落盘串与改前相同(没有 $qp)`);
    ok(!rowOf(db, u).includes('$qp'), `${u}:没见证就不写这个键`);
  }
  db.close();
});

test('FND402-3 有见证 ⇒ 末尾多一个 `$qp`,升序去重;`$q` `$m` 的串不变,只是后面多了它', () => {
  const db = freshDb();
  for (const u of ['a', 'b', 'c']) seed(db, u);
  write(db, 'a', snap({ witness: [JELLY] }));
  eq(rowOf(db, 'a'), `{"$v":1,"$total":0,"$qp":["${JELLY}"]}`, '只有见证');
  write(db, 'b', snap({ witness: [JELLY, FOX, BEAVER, JELLY, FOX] }));
  eq(rowOf(db, 'b'), `{"$v":1,"$total":0,"$qp":["${BEAVER}","${FOX}","${JELLY}"]}`, '升序去重');
  write(db, 'c', snap({ quests: { [QUEST]: 2 }, mainline: 3, witness: [FOX] }, [[701, 2]]));
  eq(rowOf(db, 'c'),
    `{"701":2,"$v":1,"$total":2,"$q":{"${QUEST}":2},"$m":3,"$qp":["${FOX}"]}`,
    '★ 排在 `$q`、`$m` 之后;改前那一串逐字节不变,只是多了末尾的 `,"$qp":[…]`');
  const withKey = rowOf(db, 'c');
  const without = withKey.replace(/,"\$qp":\[[^\]]*\]/, '');
  eq(without, `{"701":2,"$v":1,"$total":2,"$q":{"${QUEST}":2},"$m":3}`, '去掉 $qp 后就是改前的串');
  db.close();
});

test('FND402-4 清洗:非空且 ≤ 64 字符的字符串才收;至多 16 条(按升序截断);同一份账两次落库逐字节相同', () => {
  const db = freshDb();
  seed(db, 'u');
  const long64 = 'b'.repeat(64);
  const long65 = 'b'.repeat(65);
  write(db, 'u', snap({ witness: [long64, long65, '', 'ok_1', 5, null] }));
  eq(readOf(db, 'u')?.witness, ['ok_1', long64].sort(), '64 字符收、65 字符丢、空串与非字符串丢');
  const many = Array.from({ length: 20 }, (_, i) => `boss_${String(i).padStart(2, '0')}`);
  write(db, 'u', snap({ witness: [...many].reverse() }));
  const got = readOf(db, 'u')?.witness ?? [];
  eq(got.length, 16, '至多 16 条');
  eq(got, many.slice(0, 16), '按升序保留前 16 条(与 `$q` 的按键序截断同口径)');
  write(db, 'u', snap({ witness: [FOX, JELLY] }));
  const first = rowOf(db, 'u');
  write(db, 'u', snap({ witness: [JELLY, FOX] }));
  eq(rowOf(db, 'u'), first, '输入顺序不同、内容相同 ⇒ 落盘串逐字节相同');
  db.close();
});

test('FND402-5 读回:`witness` 升序去重数组;旧库没有这个键 ⇒ 空且不标坏', () => {
  const db = freshDb();
  seed(db, 'old', `{"$v":1,"$total":1,"701":1,"$q":{"${QUEST}":2},"$m":3}`);
  const old = readOf(db, 'old');
  eq(old?.witness, [], '旧存档:没有 $qp ⇒ 空');
  eq(old?.witnessInvalid, false, '旧存档:不标坏');
  eq(old?.quests, { [QUEST]: 2 }, '旧存档:`$q` 照读');
  eq(old?.mainline, 3, '旧存档:`$m` 照读');
  eq(old?.counts.get(701), 1, '旧存档:背包照读');
  seed(db, 'new', `{"$v":1,"$total":0,"$qp":["${JELLY}","${FOX}","${JELLY}"]}`);
  eq(readOf(db, 'new')?.witness, [FOX, JELLY], '手写库里乱序重复 ⇒ 读回升序去重');
  eq(readOf(db, 'new')?.witnessInvalid, false, '形状合法不标坏');
  db.close();
});

test('FND402-6 读回容错:`$qp` 形状不对 ⇒ 空并标 witnessInvalid,背包 / `$q` / `$m` 不连坐;数组里夹垃圾 ⇒ 只收好的', () => {
  const db = freshDb();
  const base = `"$v":1,"$total":1,"701":1,"$q":{"${QUEST}":1},"$m":2`;
  const bads = ['"x"', '7', 'null', '{"a":1}', 'true'];
  for (const [i, bad] of bads.entries()) {
    const u = `bad${i}`;
    seed(db, u, `{${base},"$qp":${bad}}`);
    const r = readOf(db, u);
    eq(r?.witness, [], `${bad}:空`);
    eq(r?.witnessInvalid, true, `${bad}:如实标坏`);
    eq(r?.counts.get(701), 1, `${bad}:背包不连坐`);
    eq(r?.quests, { [QUEST]: 1 }, `${bad}:$q 不连坐`);
    eq(r?.mainline, 2, `${bad}:$m 不连坐`);
  }
  seed(db, 'mixed', `{${base},"$qp":[1,null,"${FOX}","",{},["x"],"${JELLY}"]}`);
  const mixed = readOf(db, 'mixed');
  eq(mixed?.witness, [FOX, JELLY], '数组里夹垃圾 ⇒ 只收好的');
  eq(mixed?.witnessInvalid, false, '是数组就不标坏');
  db.close();
});

test('FND402-7 三键往返:`$q` + `$m` + `$qp` 同一行一次读回', () => {
  const db = freshDb();
  seed(db, 'u');
  write(db, 'u', snap({ quests: { [QUEST]: 2 }, mainline: 4, witness: [JELLY, BEAVER] }, [[701, 3]]));
  const r = readOf(db, 'u');
  eq(r?.counts.get(701), 3, '背包');
  eq(r?.quests, { [QUEST]: 2 }, '$q');
  eq(r?.mainline, 4, '$m');
  eq(r?.witness, [BEAVER, JELLY], '$qp');
  eq(r?.version, 1, '$v');
  db.close();
});

test('FND402-8 并入:带 mergeStoredWitness ⇒ 在写事务里与库里现有的 `$qp` 取并集(只并集合内的 id);不带 ⇒ 整行覆盖', () => {
  const db = freshDb();
  const known = new Set([JELLY, BEAVER, FOX]);
  seed(db, 'u', `{"$v":1,"$total":0,"$qp":["${JELLY}","boss_ghost"]}`);
  write(db, 'u', snap({ witness: [FOX], mergeStoredWitness: known }));
  eq(readOf(db, 'u')?.witness, [FOX, JELLY], '★ 库里的 JELLY 并回来;集合外的 boss_ghost 借不到并入上盘');
  write(db, 'u', snap({ witness: [], mergeStoredWitness: known }));
  eq(readOf(db, 'u')?.witness, [FOX, JELLY], '★ 内存是空的(读失败局)也不抹库里的');
  write(db, 'u', snap({ witness: [BEAVER] }));
  eq(readOf(db, 'u')?.witness, [BEAVER], '不带标记 ⇒ 整行覆盖(与改前一致)');
  seed(db, 'v', `{"$v":1,"$total":0,"$qp":["${JELLY}"]}`);
  write(db, 'v', snap({ witness: [FOX], mergeStoredQuests: new Set([QUEST]) }));
  eq(readOf(db, 'v')?.witness, [FOX], '★ 只带 mergeStoredQuests 不并见证(两个标记各管各的)');
  seed(db, 'w', '{not json');
  write(db, 'w', snap({ witness: [FOX], mergeStoredWitness: known }));
  eq(readOf(db, 'w')?.witness, [FOX], '库里整行读不懂 ⇒ 没有可并入的,按快照原样写,不抛');
  db.close();
});

test('FND402-9 写口不抛:坏的 mergeStoredWitness / 超长的 witness 都不让整批存档连坐', () => {
  const db = freshDb();
  for (const u of ['x', 'y']) seed(db, u);
  const batch = new Map<string, PlayerLedgerSnapshot>([
    ['x', snap({ witness: Array.from({ length: 5000 }, (_, i) => `b${i}`) }) as PlayerLedgerSnapshot],
    ['y', snap({ witness: [JELLY], mergeStoredWitness: 'not-a-set' }) as unknown as PlayerLedgerSnapshot],
  ]);
  const r = repo.savePlayerLedgers(db, batch, T0 + 2);
  eq(r.saved, 2, '两个人都写进去了');
  eq(readOf(db, 'x')?.witness?.length, 16, '超长被截到 16');
  eq(readOf(db, 'y')?.witness, [JELLY], '坏标记当没带');
  db.close();
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-402');
