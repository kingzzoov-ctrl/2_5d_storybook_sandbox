/**
 * WS-FND-263 · 悬赏端口契约文件(`npc/bounty_port.ts`)。
 *
 * 守的是模块边界:这个文件存在的唯一理由是让 `net/actions/` 与 `quests/` 对接而不新增依赖边,
 * 所以它必须「只有类型、只 import 同目录的口径文件」。一旦有人往里放运行时代码或 import `quests/`,
 * 244 的边表就会多一条边或成环。
 *
 * 编号说明:方案(`plan_bounty_board.md`)里写的是 260,但 260 已被「同名奇物」占用,悬赏车道统一顺延 +3。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-263-bounty-port-contract.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createNpcLive, type NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';

const FILE = 'server/src/npc/bounty_port.ts';

function codeOf(): string {
  const src = readFileSync(new URL(`../${FILE}`, import.meta.url), 'utf8');
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
}

test('FND263-1 只 import 同目录口径文件,且全部是 import type', () => {
  const code = codeOf();
  const froms = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  eq(froms, ['./livingworld_types.ts'], '唯一允许的依赖是 ./livingworld_types.ts');
  ok(!/^\s*import\s+(?!type\b)/m.test(code), '不许有值 import(会把运行时依赖带进 npc/)');
});

test('FND263-2 没有运行时导出,只有类型与接口', () => {
  const code = codeOf();
  ok(!/\bexport\s+(function|class|const|let|var|enum)\b/.test(code), '出现了运行时导出');
  for (const name of [
    'BountyAcceptReason', 'BountyTurnInReason', 'BountyBoardRow', 'BountyAcceptOutcome', 'BountyTurnInOutcome',
    'BountyBoardPort', 'BountyHostPort',
  ]) {
    ok(new RegExp(`export (interface|type) ${name}\\b`).test(code), `缺少导出 ${name}`);
  }
});

test('FND263-3 端口四个方法的名字钉死(T2 实现、T3 消费,改名会让两边各自漂移)', () => {
  const body = /export interface BountyBoardPort \{([\s\S]*?)\n\}/.exec(codeOf());
  ok(body !== null, '找不到 BountyBoardPort 接口体');
  const names = [...(body?.[1] ?? '').matchAll(/^\s*(\w+)\(/gm)].map((m) => m[1]);
  eq(names, ['list', 'accept', 'turnIn', 'issuerOf'], '端口方法清单');
});

test('FND263-4 宿主端口只有板端口与毫秒时钟(动作层手里没有时钟,到期泵与动作处理器必须共用同一个 nowMs)', () => {
  const body = /export interface BountyHostPort \{([\s\S]*?)\n\}/.exec(codeOf());
  ok(body !== null, '找不到 BountyHostPort 接口体');
  const members = [...(body?.[1] ?? '').matchAll(/^\s*(?:readonly\s+)?(\w+)\s*[(:]/gm)].map((m) => m[1]);
  eq(members, ['board', 'nowMs'], '宿主端口成员');
});

/* ── 居民出口 `NpcLive.livingStore()`(悬赏提案器与板端口要读写「居民库存」,必须与居民内核看到的是同一个库) ──
   方案 1.11 / 1.12:返回的是名册视图(只让内核看见名册里的人),写进去的东西 `inventoryOf` 立刻读得到;
   注入了持久库时,写进去的东西必须落在注入的那个库里(不是另新建一个空库 —— 否则泵与居民各看各的,板永远 NO_CANDIDATE)。 */
const WORLD: NpcLiveWorld = {
  mapSize: () => 512,
  townCenter: () => ({ x: 256, y: 256 }),
  townRadius: () => 20,
  players: () => [],
  blocked: () => false,
};
const DEFS = OVERWORLD_NPCS.slice(0, 3);
const ITEM = 101;

test('FND263-5 居民出口 livingStore():经它写进居民库存,inventoryOf 立刻读得到(同一个库)', () => {
  const live = createNpcLive(WORLD, DEFS, 'r_fnd263', 7);
  ok(typeof (live as unknown as { livingStore?: unknown }).livingStore === 'function', '功能缺失:NpcLive 没有 livingStore()');
  const id = DEFS[0]!.id;
  const before = live.inventoryOf(id).find((s) => s.itemId === ITEM)?.count ?? 0;
  live.livingStore().adjustNpcItem(id, ITEM, 2);
  const after = live.inventoryOf(id).find((s) => s.itemId === ITEM)?.count ?? 0;
  eq(after - before, 2, '经出口写 2 件,居民库存多 2 件');
  eq(live.livingStore().npcItems(id).find((s) => s.itemId === ITEM)?.count, after, '出口读到的与 inventoryOf 一致');
});

test('FND263-6 居民出口:注入了持久库时,经出口写的东西落在注入的那个库里(不是新建的空库)', () => {
  const injected = createMemoryLivingWorldStore();
  const live = createNpcLive(WORLD, DEFS, 'r_fnd263', 7, injected);
  ok(typeof (live as unknown as { livingStore?: unknown }).livingStore === 'function', '功能缺失:NpcLive 没有 livingStore()');
  const id = DEFS[1]!.id;
  const before = injected.npcItems(id).find((s) => s.itemId === ITEM)?.count ?? 0;
  live.livingStore().adjustNpcItem(id, ITEM, 3);
  eq((injected.npcItems(id).find((s) => s.itemId === ITEM)?.count ?? 0) - before, 3, '注入库里多 3 件');
  eq(live.inventoryOf(id).find((s) => s.itemId === ITEM)?.count, injected.npcItems(id).find((s) => s.itemId === ITEM)?.count, 'inventoryOf 与注入库一致');
});

test('FND263-7 居民出口:名册视图 —— 库里名册外的人,经出口也列不出来;两次调用拿到的是同一个视图对象', () => {
  const injected = createMemoryLivingWorldStore();
  /* 名册外的人:库里躺着一行名册已经拿掉的居民(改名册 / 回滚了代码的情形)。出口若不是名册视图,他会被列出来。 */
  injected.upsertNpc({
    npcId: 'npc_outsider_263', roomId: 'r_fnd263', name: '名册外的人', stage: 'ADULT',
    level: 1, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null, state: {},
  });
  const live = createNpcLive(WORLD, DEFS, 'r_fnd263', 7, injected);
  ok(typeof (live as unknown as { livingStore?: unknown }).livingStore === 'function', '功能缺失:NpcLive 没有 livingStore()');
  ok(injected.listNpcs('r_fnd263').some((r) => r.npcId === 'npc_outsider_263'), '前提:名册外的人确实在注入的库里');
  const listed = live.livingStore().listNpcs('r_fnd263').map((r) => r.npcId).sort();
  eq(listed, DEFS.map((d) => d.id).sort(), '只列出名册里的人(名册外的人不可见)');
  ok(live.livingStore() === live.livingStore(), '每次返回同一个视图(不是每次新建)');
});

report('WS-FND-263');
