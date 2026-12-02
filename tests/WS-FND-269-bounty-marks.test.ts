/**
 * WS-FND-269 · 悬赏的客户端折叠与回执人话(`client/src/stage/bounty_marks.ts`,方案 T7)。
 *
 * 守的是「服务端回执怎么变成玩家看到的东西」:
 *  1 键名对拍:服务端 `flattenBoardRows` 的回执键名约定,客户端 `parseBountyList` 必须逐键读回;
 *  2 脏回执:缺键 / NaN / 夸大的 n / null / 非 LIST 都不抛,坏行被跳过;
 *  3 头顶标识:卷轴 / 锁 / 问号各一条场景,过期单不显示锁,别的居民的单不串;
 *  4 共享对象复位:上一位居民的标识不许留到下一位头上(boot.ts 的 npcFacts 是循环外的同一个对象);
 *  5 拒绝码人话:服务端联合类型里的每个码都有一条中文,屏幕上不出现英文码;
 *  6 回执:列表 / 接取 / 交付 / 被拒 / 没有板 / 开发者长句 / 无权限 / 缺字段,各一条;
 *  7 轮询节拍:未连接不轮询、首次立即、之后按 BOUNTY_POLL_MS、钟回拨视为到点;
 *  8 接线判据(对「补丁应用后的文本」的字符串夹具):boot.ts / main.ts 不在本车道的树里改,
 *    探测函数先用夹具钉牙齿,合并后由主代理把同一个探测函数指向真文件;
 *  9 导出清单与 stage 边界:导出名逐个对上方案 T7 接口,文件只 import `./npc_marks.ts`、不碰时钟与随机。
 *
 * ## 关于服务端对拍
 * WS-FND-269 用字面量夹具;与服务端 flattenBoardRows 的真对拍待合并后由主代理补
 * (服务端动作处理器在 WS-FND-266 车道的树里,本树没有 `server/src/net/actions/bounty_board.ts`)。
 * 键名约定依据:方案 `plan_bounty_board.md` 第 409 行(拍平键清单)与 1682–1705 行(`flattenBoardRows` 函数体)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-269-bounty-marks.test.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import type { BountyBoardRow } from '../server/src/npc/bounty_port.ts';
import { NpcMark, pickNpcMark, type NpcQuestFacts } from '../client/src/stage/npc_marks.ts';
import type { BountyNpcFacts, BountyReceiptInput, BountyRowView } from '../client/src/stage/bounty_marks.ts';

/* ═════════════════ 被测模块的动态加载(缺失 ⇒ 每条用例红在「功能缺失」,而不是加载崩) ═════════════════ */

type Mod = typeof import('../client/src/stage/bounty_marks.ts');
const MOD_URL = new URL('../client/src/stage/bounty_marks.ts', import.meta.url);
const MOD_PATH = fileURLToPath(MOD_URL);
/* 文件在却有语法 / 导出错误 ⇒ 照常抛出来,不吞(与 255 同一纪律)。 */
const mod: Mod | null = existsSync(MOD_PATH) ? ((await import(MOD_URL.href)) as Mod) : null;

function M(): Mod {
  if (mod === null) {
    ok(false, '功能缺失:client/src/stage/bounty_marks.ts 尚不存在(悬赏的客户端折叠 / 回执人话 / 轮询节拍还没做)');
    throw new Error('功能缺失');
  }
  return mod;
}

/* ═════════════════ 夹具 ═════════════════ */

const NOW = 5_000_000;
const LOG = 101;
const GRASS = 118;

/* ── 字面量夹具(WS-FND-269 用字面量夹具;与服务端 flattenBoardRows 的真对拍待合并后由主代理补) ──
   三行里每个字段的值都互不相同(dt ≠ rt ≠ lv、item ≠ n),键名错位或两个字段互换都会读出不同的行。 */
const SERVER_LIST_EFFECT: Record<string, string | number | boolean> = {
  op: 'LIST', n: 3, trunc: 0, now: NOW,
  q0_id: 'dyn_r1_00000001', q0_npc: 'npc_smith', q0_cat: 'GATHER_DELIVER',
  q0_dt: 1, q0_rt: 2, q0_lv: 3, q0_exp: NOW + 600_000, q0_lock: 0, q0_why: '', q0_mine: 0, q0_item: LOG, q0_n: 5,
  q1_id: 'dyn_r1_00000002', q1_npc: 'npc_herbal', q1_cat: 'GATHER_DELIVER',
  q1_dt: 4, q1_rt: 5, q1_lv: 10, q1_exp: NOW + 90_000, q1_lock: 1, q1_why: 'LEVEL_TOO_LOW', q1_mine: 0, q1_item: GRASS, q1_n: 3,
  q2_id: 'dyn_r1_00000003', q2_npc: 'npc_smith', q2_cat: 'GATHER_DELIVER',
  q2_dt: 2, q2_rt: 3, q2_lv: 1, q2_exp: NOW + 5_000, q2_lock: 0, q2_why: '', q2_mine: 1, q2_item: LOG, q2_n: 7,
};

/** 服务端板行上限(`BOUNTY_LIST_MAX_ROWS`)的字面量抄本;合并后真对拍。 */
const SERVER_LIST_MAX_ROWS = 8;

/** 方案 1682–1705 行 `flattenBoardRows` 函数体的逐字抄本(只换了常量名),用来按需造更多回执样本。 */
function mirrorFlatten(rows: readonly BountyBoardRow[], nowMs: number): Record<string, string | number | boolean> {
  const shown = rows.slice(0, SERVER_LIST_MAX_ROWS);
  const out: Record<string, string | number | boolean> = {
    op: 'LIST', n: shown.length, trunc: rows.length > shown.length ? 1 : 0, now: nowMs,
  };
  shown.forEach((r, i) => {
    const want = r.objectives[0];
    const deliver = want !== undefined && want.type === 'DELIVER_ITEM' ? want : null;
    out[`q${i}_id`] = r.questId;
    out[`q${i}_npc`] = r.issuerNpcId;
    out[`q${i}_cat`] = r.category;
    out[`q${i}_dt`] = r.difficultyTier;
    out[`q${i}_rt`] = r.rewardPreviewTier;
    out[`q${i}_lv`] = r.minPlayerLevel;
    out[`q${i}_exp`] = r.expiresAt ?? 0;
    out[`q${i}_lock`] = r.locked ? 1 : 0;
    out[`q${i}_why`] = r.reason ?? '';
    out[`q${i}_mine`] = r.mine ? 1 : 0;
    out[`q${i}_item`] = deliver === null ? 0 : deliver.itemId;
    out[`q${i}_n`] = deliver === null ? 0 : deliver.count;
  });
  return out;
}

const srow = (over: Partial<BountyBoardRow> = {}): BountyBoardRow => ({
  questId: 'dyn_r1_00000001', issuerNpcId: 'npc_smith', category: 'GATHER_DELIVER', minPlayerLevel: 1, difficultyTier: 1,
  rewardPreviewTier: 2, expiresAt: NOW + 600_000, locked: false, reason: null,
  objectives: [{ type: 'DELIVER_ITEM', itemId: LOG, count: 5 }], mine: false, ...over,
});
const view = (o: Partial<BountyRowView> = {}): BountyRowView => ({
  questId: 'q1', npcId: 'npc_smith', category: 'GATHER_DELIVER', difficultyTier: 1, rewardTier: 2, minLevel: 1,
  leftMs: 600_000, locked: false, why: '', mine: false, itemId: LOG, need: 5, ...o,
});
const nameOf = (id: number): string | undefined => (id === GRASS ? '柔韧风草' : undefined);
const bare = (): NpcQuestFacts => ({ canTurnIn: false, canAccept: false, hasBounty: false, hasLockedBounty: false });
const markOf = (f: BountyNpcFacts | undefined): NpcMark => {
  const t = bare();
  M().foldNpcFacts(t, false, f);
  return pickNpcMark(t);
};
const noLatinWords = (text: string): boolean => !/[A-Za-z_]{3,}/.test(text);
const R = (over: Partial<BountyReceiptInput>): BountyReceiptInput =>
  ({ action: 'BOUNTY_BOARD', ok: true, kind: 'OK', ...over });

/* ═════════════════ 1 键名对拍 ═════════════════ */

test('FND269-1 键名对拍:服务端回执的拍平键,客户端 parseBountyList 逐键读回', () => {
  const m = M();
  const rows = m.parseBountyList(SERVER_LIST_EFFECT);
  eq(rows.length, 3);
  eq(rows[0], {
    questId: 'dyn_r1_00000001', npcId: 'npc_smith', category: 'GATHER_DELIVER', difficultyTier: 1, rewardTier: 2, minLevel: 3,
    leftMs: 600_000, locked: false, why: '', mine: false, itemId: LOG, need: 5,
  });
  eq(rows[1], {
    questId: 'dyn_r1_00000002', npcId: 'npc_herbal', category: 'GATHER_DELIVER', difficultyTier: 4, rewardTier: 5, minLevel: 10,
    leftMs: 90_000, locked: true, why: 'LEVEL_TOO_LOW', mine: false, itemId: GRASS, need: 3,
  });
  eq(rows[2], {
    questId: 'dyn_r1_00000003', npcId: 'npc_smith', category: 'GATHER_DELIVER', difficultyTier: 2, rewardTier: 3, minLevel: 1,
    leftMs: 5_000, locked: false, why: '', mine: true, itemId: LOG, need: 7,
  });
  /* 行上限是两边各写的一份(客户端不 import 服务端):字面量 8,合并后与 BOUNTY_LIST_MAX_ROWS 真对拍。 */
  eq(m.BOUNTY_ROWS_CAP, SERVER_LIST_MAX_ROWS, '两边的行数上限是各写的一份,必须相等');
});

test('FND269-1b 字面量夹具与服务端函数体抄本同键同值(夹具自身不许漂移),抄本产出也能读回', () => {
  const mirrored = mirrorFlatten([
    srow({ minPlayerLevel: 3, difficultyTier: 1, rewardPreviewTier: 2 }),
    srow({
      questId: 'dyn_r1_00000002', issuerNpcId: 'npc_herbal', difficultyTier: 4, rewardPreviewTier: 5, minPlayerLevel: 10,
      expiresAt: NOW + 90_000, locked: true, reason: 'LEVEL_TOO_LOW', objectives: [{ type: 'DELIVER_ITEM', itemId: GRASS, count: 3 }],
    }),
    srow({
      questId: 'dyn_r1_00000003', difficultyTier: 2, rewardPreviewTier: 3, minPlayerLevel: 1,
      expiresAt: NOW + 5_000, mine: true, objectives: [{ type: 'DELIVER_ITEM', itemId: LOG, count: 7 }],
    }),
  ], NOW);
  eq(mirrored, SERVER_LIST_EFFECT, '字面量夹具必须与「服务端函数体抄本」的产出逐键逐值一致');
  const m = M();
  eq(m.parseBountyList(mirrored), m.parseBountyList(SERVER_LIST_EFFECT));
});

test('FND269-1c 行数:n 超过上限只认前 8 行;n = 0 / 负数 / 小数的取整口径', () => {
  const m = M();
  const nine: Record<string, string | number | boolean> = { op: 'LIST', n: 9, trunc: 1, now: NOW };
  for (let i = 0; i < 9; i += 1) {
    for (const k of ['id', 'npc', 'cat', 'dt', 'rt', 'lv', 'exp', 'lock', 'why', 'mine', 'item', 'n']) {
      nine[`q${i}_${k}`] = SERVER_LIST_EFFECT[`q0_${k}`];
    }
    nine[`q${i}_id`] = `dyn_r1_${i}`;
  }
  const rows = m.parseBountyList(nine);
  eq(rows.length, 8, '第 9 行(下标 8)即使键齐全也不许读');
  eq(rows[7].questId, 'dyn_r1_7');
  eq(m.parseBountyList({ ...SERVER_LIST_EFFECT, n: 0 }), []);
  eq(m.parseBountyList({ ...SERVER_LIST_EFFECT, n: -3 }), []);
  eq(m.parseBountyList({ ...SERVER_LIST_EFFECT, n: 1.9 }).length, 1, '小数 n 向零取整');
});

/* ═════════════════ 2 脏回执 ═════════════════ */

test('FND269-2 脏回执不抛:缺键 / NaN / 夸大的 n / null / 非 LIST,坏行被跳过', () => {
  const m = M();
  const good = mirrorFlatten([srow()], NOW);
  eq(m.parseBountyList(undefined), []);
  eq(m.parseBountyList(null as unknown as undefined), [], 'JSON 里的 null 不许抛');
  eq(m.parseBountyList([] as unknown as undefined), [], '数组不是回执');
  eq(m.parseBountyList({ op: 'ACCEPT' }), []);
  eq(m.parseBountyList({ op: 'LIST', n: 1, now: NOW }), [], '头键在、行键缺');
  eq(m.parseBountyList({ op: 'LIST', n: 99, now: NOW }), [], 'n 夸大且行键全缺');
  eq(m.parseBountyList({ ...good, n: 50 }).length, 1, 'n 夸大只认到上限,缺的行跳过,好的行保留');
  eq(m.parseBountyList({ ...good, now: undefined }), [], '没有服务端时间 ⇒ 算不出剩余时间 ⇒ 整份不要');
  eq(m.parseBountyList({ ...good, now: Number.NaN }), []);
  eq(m.parseBountyList({ ...good, n: undefined }), []);
  eq(m.parseBountyList({ ...good, n: '1' }), [], 'n 是字符串 ⇒ 不要');
  eq(m.parseBountyList({ ...good, q0_exp: Number.NaN }), []);
  eq(m.parseBountyList({ ...good, q0_exp: 0 }), [], '没有到期时间的不是合法动态悬赏');
  eq(m.parseBountyList({ ...good, q0_exp: -5 }), []);
  eq(m.parseBountyList({ ...good, q0_item: 0 }), []);
  eq(m.parseBountyList({ ...good, q0_item: Number.POSITIVE_INFINITY }), []);
  eq(m.parseBountyList({ ...good, q0_n: -1 }), []);
  eq(m.parseBountyList({ ...good, q0_n: 0 }), [], '要交付 0 件不是合法悬赏');
  eq(m.parseBountyList({ ...good, q0_id: '' }), []);
  eq(m.parseBountyList({ ...good, q0_id: 7 }), [], 'id 不是字符串 ⇒ 坏行');
  eq(m.parseBountyList({ ...good, q0_dt: undefined }), []);
  eq(m.parseBountyList({ ...good, q0_rt: Number.NaN }), []);
  eq(m.parseBountyList({ ...good, q0_lv: undefined }), []);
});

test('FND269-2b 坏行只丢自己:好行夹在中间仍然保留,顺序不变;锁 / 自己的单只认 1', () => {
  const m = M();
  const two = mirrorFlatten([srow({ questId: 'a' }), srow({ questId: 'b' }), srow({ questId: 'c' })], NOW);
  const rows = m.parseBountyList({ ...two, q1_item: 0 });
  eq(rows.map((r) => r.questId), ['a', 'c'], '坏的是中间一行 ⇒ 只丢它');
  const odd = m.parseBountyList({ ...mirrorFlatten([srow()], NOW), q0_lock: 2, q0_mine: true });
  eq([odd[0].locked, odd[0].mine], [false, false], '锁 / 自己的单只认数值 1(服务端只发 0 / 1)');
  const missing = m.parseBountyList({ ...mirrorFlatten([srow()], NOW), q0_npc: undefined, q0_cat: undefined, q0_why: undefined });
  eq([missing[0].npcId, missing[0].category, missing[0].why], ['', '', ''], '可选文本缺失 ⇒ 空串,不是 undefined');
});

/* ═════════════════ 3 头顶标识 ═════════════════ */

test('FND269-3 头顶标识:卷轴 / 锁 / 问号;过期单不显示锁;别的居民的单不串;优先级与 pickNpcMark 一致', () => {
  const m = M();
  const have5 = (id: number): number => (id === LOG ? 5 : 0);
  const have4 = (id: number): number => (id === LOG ? 4 : 0);
  const f = (rows: BountyRowView[], npc: string, have = have5): BountyNpcFacts | undefined => m.bountyFactsOf(rows, npc, have);
  eq(markOf(f([view()], 'npc_smith')), NpcMark.SCROLL, '能接的单 ⇒ 蓝色卷轴');
  eq(markOf(f([view()], 'npc_other')), NpcMark.NONE, '别的居民头上什么都没有');
  eq(markOf(f([view({ locked: true, why: 'LEVEL_TOO_LOW', minLevel: 10 })], 'npc_smith')), NpcMark.LOCK, '只因等级锁着 ⇒ 灰金锁');
  eq(markOf(f([view({ locked: true, why: 'QUEST_EXPIRED' })], 'npc_smith')), NpcMark.NONE, '到期未清的单不是「需要更高等级」');
  eq(markOf(f([view({ locked: true, why: '' })], 'npc_smith')), NpcMark.NONE, '锁着但没有原因码 ⇒ 不显示锁');
  eq(markOf(f([view({ mine: true })], 'npc_smith', have5)), NpcMark.QUESTION, '我已接且材料够 ⇒ 问号');
  eq(markOf(f([view({ mine: true })], 'npc_smith', have4)), NpcMark.NONE, '材料差 1 件 ⇒ 不显示');
  eq(markOf(f([view({ mine: true, need: 4 })], 'npc_smith', have4)), NpcMark.QUESTION, '材料刚好等于需求 ⇒ 问号(边界)');
  eq(markOf(f([view({ mine: true, leftMs: 0 })], 'npc_smith', have5)), NpcMark.NONE, '已到期 ⇒ 不显示');
  eq(markOf(f([view({ leftMs: 0 })], 'npc_smith')), NpcMark.NONE, '已到期的可接单 ⇒ 不显示卷轴');
  eq(markOf(f([view({ leftMs: -1 })], 'npc_smith')), NpcMark.NONE);
  eq(markOf(f([view({ leftMs: 1 })], 'npc_smith')), NpcMark.SCROLL, '还剩 1 毫秒 ⇒ 仍显示(边界)');
  eq(markOf(f([view({ locked: true, why: 'LEVEL_TOO_LOW', leftMs: 0 })], 'npc_smith')), NpcMark.NONE, '已到期的锁 ⇒ 不显示');
  eq(markOf(f([view({ mine: true, npcId: 'npc_other' })], 'npc_smith', have5)), NpcMark.NONE, '别人发布的我的单,不标在这位头上');
  eq(markOf(f([view(), view({ questId: 'q2', mine: true })], 'npc_smith', have5)), NpcMark.QUESTION, '可交付压过可接');
  eq(markOf(f([view(), view({ questId: 'q3', locked: true, why: 'LEVEL_TOO_LOW' })], 'npc_smith')), NpcMark.SCROLL, '卷轴压过锁');
  eq(f([view({ mine: true })], 'npc_smith', have5), { canTurnIn: true, hasBounty: false, hasLockedBounty: false }, '我的单不算「能接」');
  eq(f([view({ locked: true, why: 'LEVEL_TOO_LOW' })], 'npc_smith'), { canTurnIn: false, hasBounty: false, hasLockedBounty: true }, '锁着的单不算「能接」');
  eq(f([], 'npc_smith'), undefined, '没有任何单 ⇒ undefined(boot 里 ?? false)');
  eq(f([view({ mine: true })], 'npc_smith', have4), undefined, '只有一张材料不够的我的单 ⇒ 三个事实全假 ⇒ undefined');
});

test('FND269-3b 头顶标识读的是回执里的数据:字面量夹具走完整条链(回执 → 行 → 居民 → 标识)', () => {
  const m = M();
  const rows = m.parseBountyList(SERVER_LIST_EFFECT);
  const haveLog = (id: number): number => (id === LOG ? 7 : 0);
  eq(markOf(m.bountyFactsOf(rows, 'npc_smith', haveLog)), NpcMark.QUESTION, '铁匠:一张能接的 + 一张我已接且材料够的 ⇒ 问号');
  eq(markOf(m.bountyFactsOf(rows, 'npc_smith', () => 0)), NpcMark.SCROLL, '铁匠:材料不够 ⇒ 回到能接的卷轴');
  eq(markOf(m.bountyFactsOf(rows, 'npc_herbal', haveLog)), NpcMark.LOCK, '草药师:只有一张等级不够的 ⇒ 灰金锁');
  eq(markOf(m.bountyFactsOf(rows, 'npc_nobody', haveLog)), NpcMark.NONE);
});

/* ═════════════════ 4 共享对象复位 ═════════════════ */

test('FND269-4 共享对象复位:上一位居民的标识不许留到下一位头上;静态差事的黄叹号仍在', () => {
  const m = M();
  const t = bare();
  m.foldNpcFacts(t, true, { canTurnIn: true, hasBounty: true, hasLockedBounty: true });
  eq(t, { canTurnIn: true, canAccept: true, hasBounty: true, hasLockedBounty: true });
  m.foldNpcFacts(t, false, undefined);
  eq(t, bare(), '四个字段每次都要写');
  m.foldNpcFacts(t, true, { canTurnIn: false, hasBounty: true, hasLockedBounty: false });
  eq(t, { canTurnIn: false, canAccept: true, hasBounty: true, hasLockedBounty: false }, '部分字段为假时也要覆盖上一位留下的真值');
  eq(pickNpcMark(t), NpcMark.EXCLAIM, '静态差事(黄叹号)优先于悬赏卷轴:这是 pickNpcMark 既有的优先级');
  m.foldNpcFacts(t, false, undefined);
  eq(t.canAccept, false, '上一位有静态差事、这一位没有 ⇒ canAccept 必须被复位');
  m.foldNpcFacts(t, false, { canTurnIn: true, hasBounty: false, hasLockedBounty: false });
  m.foldNpcFacts(t, false, { canTurnIn: false, hasBounty: false, hasLockedBounty: true });
  eq(t, { canTurnIn: false, canAccept: false, hasBounty: false, hasLockedBounty: true }, '问号居民之后紧跟锁居民 ⇒ 问号不残留');
  /* 模拟 boot.ts 的循环:同一个 npcFacts 依次过四位居民,每位的标识只由自己决定。 */
  const shared = bare();
  const seq: Array<[boolean, BountyNpcFacts | undefined]> = [
    [false, { canTurnIn: false, hasBounty: true, hasLockedBounty: false }],
    [false, undefined],
    [true, undefined],
    [false, { canTurnIn: false, hasBounty: false, hasLockedBounty: true }],
  ];
  const marks = seq.map(([quest, b]) => { m.foldNpcFacts(shared, quest, b); return pickNpcMark(shared); });
  eq(marks, [NpcMark.SCROLL, NpcMark.NONE, NpcMark.EXCLAIM, NpcMark.LOCK], '逐位居民的标识互不串');
});

/* ═════════════════ 5 拒绝码人话 ═════════════════ */

test('FND269-5 拒绝码人话:服务端联合类型里的每个码都有中文,屏幕上没有英文码', () => {
  const m = M();
  const src = readFileSync(new URL('../server/src/npc/bounty_port.ts', import.meta.url), 'utf8');
  const unionOf = (name: string): string[] => {
    const hit = new RegExp(`export type ${name} =([\\s\\S]*?);`).exec(src);
    return [...(hit?.[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]);
  };
  const codes = [...new Set([...unionOf('BountyAcceptReason'), ...unionOf('BountyTurnInReason')])];
  ok(codes.length >= 13, `从 bounty_port.ts 只解析出 ${codes.length} 个码(期望 ≥ 13)`);
  for (const c of [...codes, 'TOO_FAR', 'TURN_IN_FAILED']) {
    const t = m.BOUNTY_REASON_TEXT[c];
    ok(typeof t === 'string' && t.length > 0, `拒绝码 ${c} 没有中文`);
    ok(/[一-鿿]/.test(t ?? ''), `拒绝码 ${c} 的文案里没有汉字:${t}`);
    ok(noLatinWords(t ?? ''), `拒绝码 ${c} 的中文里混进了英文词:${t}`);
    ok(!/BOUNTY/i.test(t ?? ''), `拒绝码 ${c} 的文案里出现了 BOUNTY 前缀:${t}`);
  }
  for (const [k, t] of Object.entries(m.BOUNTY_REASON_TEXT)) {
    ok(noLatinWords(t) && t.length > 0, `BOUNTY_REASON_TEXT.${k} 的文案不合格:${t}`);
  }
  for (let tier = 1; tier <= 5; tier += 1) ok(noLatinWords(m.tierLabel(tier)) && m.tierLabel(tier) !== '', `tierLabel(${tier})`);
  eq([1, 2, 3, 4, 5].map((t) => m.tierLabel(t)), ['一阶', '二阶', '三阶', '四阶', '五阶']);
  eq(m.tierLabel(0), '未知阶');
  eq(m.tierLabel(6), '未知阶');
  eq(m.tierLabel(1.5), '未知阶');
  eq(m.tierLabel(Number.NaN), '未知阶');
});

/* ═════════════════ 6 回执 ═════════════════ */

test('FND269-6 回执:列表 / 接取 / 交付 / 被拒 / 没有板 / 开发者长句 / 无权限', () => {
  const m = M();
  const list = m.bountyReceiptOf(R({ effect: mirrorFlatten([srow()], NOW) }), nameOf);
  eq([list.rows?.length, list.text, list.refreshList, list.unavailable], [1, '', false, false]);
  const acc = m.bountyReceiptOf(R({ effect: { op: 'ACCEPT', questId: 'q', npcId: 'npc_smith' } }), nameOf);
  eq([acc.rows, acc.refreshList, acc.unavailable], [null, true, false]);
  ok(acc.text.includes('交付'), `接取成功要告诉玩家下一步:${acc.text}`);
  ok(noLatinWords(acc.text), acc.text);
  const done = m.bountyReceiptOf(R({ effect: { op: 'TURN_IN', questId: 'q', npcId: 'npc_smith', rewarded_item: GRASS, rewarded_n: 5 } }), nameOf);
  eq([done.text, done.refreshList, done.rows], ['交付完成:获得 柔韧风草 ×5', true, null]);
  const anon = m.bountyReceiptOf(R({ effect: { op: 'TURN_IN', rewarded_item: 999, rewarded_n: 5 } }), nameOf);
  eq(anon.text, '交付完成:获得 物品 999 ×5', '名表里没有的物品不许显示 undefined');
  const full = m.bountyReceiptOf(R({ ok: false, kind: 'INVALID', reason: 'BOUNTY_INVENTORY_FULL', effect: undefined }), nameOf);
  eq([full.text, full.rows, full.refreshList, full.unavailable], [m.BOUNTY_REASON_TEXT.INVENTORY_FULL, null, true, false]);
  const far = m.bountyReceiptOf(R({ ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR', effect: undefined }), nameOf);
  eq(far.text, m.BOUNTY_REASON_TEXT.TOO_FAR);
  const generic = '悬赏没办成:稍后再试';
  const devLines = [
    '附近 2.5 格内没有发布者 npc_smith(你站在 50.0,51.0)⇒ 走近一点',
    'BOUNTY_BOARD 需要 op(LIST / ACCEPT / TURN_IN)',
    'BOUNTY_BRAND_NEW_CODE',
    'BOUNTY_inventory_full',
    'xBOUNTY_INVENTORY_FULL',
    'BOUNTY_INVENTORY_FULL 背包满了',
    '',
    undefined,
  ];
  for (const reason of devLines) {
    const out = m.bountyReceiptOf(R({ ok: false, kind: 'INVALID', reason, effect: undefined }), nameOf);
    eq(out.text, generic, `开发者长句 / 未知码不回显:${String(reason)}`);
    eq(out.refreshList, false, `未知码不触发刷新:${String(reason)}`);
    ok(noLatinWords(out.text), out.text);
  }
  const none = m.bountyReceiptOf(R({ ok: false, kind: 'NOT_IMPLEMENTED', reason: '这个世界没有悬赏板', effect: undefined }), nameOf);
  eq([none.rows, none.unavailable], [[], true]);
  ok(none.text.includes('悬赏') && noLatinWords(none.text), none.text);
  const perm = m.bountyReceiptOf(R({ ok: false, kind: 'PERMISSION', reason: 'x', effect: undefined }), nameOf);
  ok(perm.text !== '' && noLatinWords(perm.text), perm.text);
  eq([perm.rows, perm.refreshList, perm.unavailable], [null, false, false]);
  eq(m.bountyReceiptOf({ action: 'GATHER', ok: true }, nameOf), { rows: null, text: '', refreshList: false, unavailable: false });
  eq(m.bountyReceiptOf({ action: 'GATHER', ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' }, nameOf),
    { rows: null, text: '', refreshList: false, unavailable: false }, '别的动作的回执一律不理,哪怕 reason 长得像悬赏码');
});

test('FND269-6b 失败回执永远不冒充成功:被拒的文案里没有「完成 / 接下了」,也不带 rows', () => {
  const m = M();
  const kinds = ['INVALID', 'PERMISSION', 'NOT_IMPLEMENTED', 'CONFLICT', undefined];
  const reasons = ['BOUNTY_INVENTORY_FULL', 'BOUNTY_ALREADY_ACCEPTED', 'BOUNTY_NOT_OPEN', 'BOUNTY_TURN_IN_FAILED', undefined, 'x'];
  for (const kind of kinds) {
    for (const reason of reasons) {
      /* 失败回执带着成功形状的 effect:仍然不许当成功处理(按 ok 判,不按 effect 判)。 */
      for (const effect of [undefined, { op: 'TURN_IN', rewarded_item: GRASS, rewarded_n: 5 }, { op: 'ACCEPT' }, mirrorFlatten([srow()], NOW)]) {
        const out = m.bountyReceiptOf(R({ ok: false, kind, reason, effect }), nameOf);
        const tag = `${String(kind)}/${String(reason)}/${String(effect?.op)}`;
        ok(!out.text.includes('交付完成') && !out.text.includes('接下了'), `失败被当成了成功:${tag} ⇒ ${out.text}`);
        eq(out.rows === null || (kind === 'NOT_IMPLEMENTED' && out.rows.length === 0), true, `失败回执不许带板面数据:${tag}`);
        ok(out.text !== '', `失败回执必须有话说:${tag}`);
      }
    }
  }
});

test('FND269-6c 回执缺字段不兜底成英文 / undefined / NaN:交付的奖励字段缺失、非数、非正', () => {
  const m = M();
  const plain = '交付完成';
  const t = (effect: Record<string, unknown> | undefined): string => m.bountyReceiptOf(R({ effect }), nameOf).text;
  eq(t({ op: 'TURN_IN' }), plain, '奖励字段全缺');
  eq(t({ op: 'TURN_IN', rewarded_item: GRASS }), plain, '缺数量');
  eq(t({ op: 'TURN_IN', rewarded_n: 5 }), plain, '缺物品');
  eq(t({ op: 'TURN_IN', rewarded_item: 0, rewarded_n: 5 }), plain, '物品 0 = 没有奖励物');
  eq(t({ op: 'TURN_IN', rewarded_item: -3, rewarded_n: 5 }), plain, '物品为负');
  eq(t({ op: 'TURN_IN', rewarded_item: Number.NaN, rewarded_n: 5 }), plain, '物品 NaN');
  eq(t({ op: 'TURN_IN', rewarded_item: GRASS, rewarded_n: Number.NaN }), plain, '数量 NaN');
  eq(t({ op: 'TURN_IN', rewarded_item: String(GRASS), rewarded_n: '5' }), plain, '数值被写成字符串 ⇒ 不认');
  eq(t({ op: 'TURN_IN', rewarded_item: GRASS, rewarded_n: 5 }), '交付完成:获得 柔韧风草 ×5');
  eq(m.bountyReceiptOf(R({ effect: { op: 'TURN_IN' } }), nameOf).refreshList, true, '缺字段的交付成功也要刷新板面');
  eq(m.bountyReceiptOf(R({ effect: undefined }), nameOf), { rows: null, text: '', refreshList: false, unavailable: false }, '成功但没有 effect ⇒ 什么都不做');
  eq(m.bountyReceiptOf(R({ effect: { op: 'SOMETHING_NEW' } }), nameOf), { rows: null, text: '', refreshList: false, unavailable: false }, '未知 op ⇒ 什么都不做');
  eq(m.bountyReceiptOf(R({ effect: { op: 'LIST', n: 'x' } }), nameOf).rows, [], 'LIST 头键坏 ⇒ 空板,不抛');
  eq(m.bountyReceiptOf(R({ ok: false, kind: 'INVALID', reason: 42 as unknown as string }), nameOf).text, '悬赏没办成:稍后再试', 'reason 不是字符串也不抛');
});

/* ═════════════════ 7 轮询节拍 ═════════════════ */

test('FND269-7 轮询节拍:没连上不轮询;第一次立刻;间隔差 1 毫秒不到;钟回拨视为到点', () => {
  const m = M();
  eq(m.BOUNTY_POLL_MS, 20_000, '设计取值 20 秒(方案 D-12)');
  eq(m.bountyPollDue(null, 1000, false), false);
  eq(m.bountyPollDue(null, 1000, true), true);
  eq(m.bountyPollDue(1000, 1000 + m.BOUNTY_POLL_MS - 1, true), false);
  eq(m.bountyPollDue(1000, 1000 + m.BOUNTY_POLL_MS, true), true, '刚好到点 ⇒ 轮询(边界是 ≥ 不是 >)');
  eq(m.bountyPollDue(1000, 1000 + m.BOUNTY_POLL_MS + 1, true), true);
  eq(m.bountyPollDue(9000, 1000, true), true, '钟回拨(重连 / 换页签)不能让轮询永远停住');
  eq(m.bountyPollDue(1000, 1000, true), false, '同一毫秒不是回拨,不许重复轮询');
  eq(m.bountyPollDue(0, m.BOUNTY_POLL_MS - 1, true), false, 'lastMs 为 0 是真时间点,不是「从未轮询」');
  eq(m.bountyPollDue(0, m.BOUNTY_POLL_MS, true), true);
  eq(m.bountyPollDue(1000, 1000 + m.BOUNTY_POLL_MS, false), false, '没连上时哪怕到点也不轮询');
  eq(m.bountyPollDue(9000, 1000, false), false, '没连上时哪怕钟回拨也不轮询');
});

/* ═════════════════ 8 接线判据(对补丁应用后的文本夹具) ═════════════════ */

/** 去注释后再找:注释里写着旧代码不算数。 */
const strip = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

/** 接线探测:合并后主代理把 bootSrc / mainSrc 换成真文件内容,同一个函数直接复用。 */
function wiringProblems(bootSrc: string, mainSrc: string): string[] {
  const boot = strip(bootSrc);
  const main = strip(mainSrc);
  const bad: string[] = [];
  if (!/foldNpcFacts\(\s*npcFacts\s*,/.test(boot)) bad.push('boot.ts 没有调用 foldNpcFacts(npcFacts, …)');
  if (/npcFacts\.canAccept\s*=\s*n\.quest/.test(boot)) bad.push('boot.ts 还留着孤立的 npcFacts.canAccept = …(其余三个字段不会被复位)');
  if (!/bountyFactsFor\(\s*n\.id\s*\)/.test(boot)) bad.push('boot.ts 没有把 bountyFactsFor(n.id) 喂给 foldNpcFacts');
  if (!/setBountyFactsSource\s*\(/.test(boot)) bad.push('boot.ts 的 handle 没有 setBountyFactsSource');
  if (!/bountyReceiptOf\(/.test(main)) bad.push('main.ts 没有处理 BOUNTY_BOARD 回执');
  if (!/bountyPollDue\(/.test(main)) bad.push('main.ts 没有轮询 LIST');
  if (!/createBountyPanel\(/.test(main)) bad.push('main.ts 没有创建悬赏面板');
  if (!/bountyPanel\.hitAt\(/.test(main)) bad.push('main.ts 的触摸命中汇总里没有悬赏面板(点面板会穿到摇杆 / 攻击层)');
  if (!/setBountyFactsSource\s*\(/.test(main)) bad.push('main.ts 没有把 bountyFactsOf 接到 handle.setBountyFactsSource');
  return bad;
}

/* 补丁应用后的文本夹具:取自方案 T7 的接线片段(3381–3437 行)。 */
const PATCHED_BOOT = `
import { foldNpcFacts, type BountyNpcFacts } from '../stage/bounty_marks.ts';
  const npcFacts: NpcQuestFacts = { canTurnIn: false, canAccept: false, hasBounty: false, hasLockedBounty: false };
  let bountyFactsFor: (npcId: string) => BountyNpcFacts | undefined = () => undefined;
      /* 旧写法 npcFacts.canAccept = n.quest !== undefined; 只留在注释里,不算数 */
      foldNpcFacts(npcFacts, n.quest !== undefined, bountyFactsFor(n.id));
    setBountyFactsSource(fn: (npcId: string) => BountyNpcFacts | undefined): void { bountyFactsFor = fn; },
`;
const PATCHED_MAIN = `
import { bountyFactsOf, bountyPollDue, bountyReceiptOf, type BountyRowView } from './stage/bounty_marks.ts';
          if (r.action === 'BOUNTY_BOARD') {
            const got = bountyReceiptOf(r, (id) => alchemyPanel.nameOf(id));
          }
  const bountyPanel = createBountyPanel({ say: (text) => handle.showTalk(text) });
  handle.setBountyFactsSource((npcId) => bountyFactsOf(bountyRows, npcId, (id) => haveCountOf(id)));
  const hit = alchemyPanel.hitAt(x, y) || bountyPanel.hitAt(x, y);
    if (bountyAvailable && bountyPollDue(lastBountyPollMs, nowMs, connected)) { lastBountyPollMs = nowMs; }
`;
const UNPATCHED_BOOT = `
  const npcFacts: NpcQuestFacts = { canTurnIn: false, canAccept: false, hasBounty: false, hasLockedBounty: false };
      npcFacts.canAccept = n.quest !== undefined;
`;

test('FND269-8 接线判据:补丁应用后的文本通过;改回旧写法 / 漏一处都被点名', () => {
  eq(wiringProblems(PATCHED_BOOT, PATCHED_MAIN), [], '补丁应用后的 boot.ts / main.ts 夹具不该有问题');
  const lone = wiringProblems(UNPATCHED_BOOT, PATCHED_MAIN);
  ok(lone.length === 4 && lone[0].includes('foldNpcFacts') && lone[1].includes('孤立'), `旧写法没被抓住:${lone.join(' | ')}`);
  const cut = (src: string, needle: string): string => {
    ok(src.includes(needle), `夹具里找不到要删的片段:${needle}`);
    return src.replace(needle, '');
  };
  ok(wiringProblems(PATCHED_BOOT.replace('foldNpcFacts(npcFacts, n.quest', 'noop(npcFacts, n.quest'), PATCHED_MAIN)
    .some((p) => p.includes('foldNpcFacts')), 'boot.ts 不再调用 foldNpcFacts 却没被发现');
  ok(wiringProblems(PATCHED_BOOT + '\n      npcFacts.canAccept = n.quest !== undefined;\n', PATCHED_MAIN)
    .some((p) => p.includes('孤立')), 'boot.ts 里加回孤立赋值却没被发现');
  ok(wiringProblems(cut(PATCHED_BOOT, 'bountyFactsFor(n.id)'), PATCHED_MAIN).some((p) => p.includes('bountyFactsFor')), '悬赏事实没喂进 foldNpcFacts 却没被发现');
  ok(wiringProblems(cut(PATCHED_BOOT, 'setBountyFactsSource('), PATCHED_MAIN).some((p) => p.includes('handle')), 'handle 缺方法却没被发现');
  ok(wiringProblems(PATCHED_BOOT, cut(PATCHED_MAIN, 'bountyReceiptOf(r,')).some((p) => p.includes('回执')), 'main.ts 漏回执却没被发现');
  ok(wiringProblems(PATCHED_BOOT, cut(PATCHED_MAIN, 'bountyPollDue(')).some((p) => p.includes('轮询')), 'main.ts 漏轮询却没被发现');
  ok(wiringProblems(PATCHED_BOOT, cut(PATCHED_MAIN, 'createBountyPanel(')).some((p) => p.includes('面板')), 'main.ts 漏面板却没被发现');
  ok(wiringProblems(PATCHED_BOOT, cut(PATCHED_MAIN, ' || bountyPanel.hitAt(x, y)')).some((p) => p.includes('命中汇总')), 'main.ts 触摸命中汇总漏悬赏面板却没被发现');
  ok(wiringProblems(PATCHED_BOOT, cut(PATCHED_MAIN, 'handle.setBountyFactsSource(')).some((p) => p.includes('setBountyFactsSource')), 'main.ts 漏注入悬赏事实源却没被发现');
  /* 只在注释里出现的调用不算数。 */
  const commentOnly = PATCHED_MAIN.replace(' || bountyPanel.hitAt(x, y)', '').replace('const hit = ', '/* bountyPanel.hitAt(x, y) */ const hit = ');
  ok(wiringProblems(PATCHED_BOOT, commentOnly).some((p) => p.includes('命中汇总')), '注释里的 hitAt 被当成了接线');
});

/* ═════════════════ 9 导出清单与 stage 边界 ═════════════════ */

test('FND269-9 导出清单:名字与形状逐个对上方案 T7 接口(268 面板按这些名字消费)', () => {
  const m = M();
  const fns = ['tierLabel', 'parseBountyList', 'bountyFactsOf', 'foldNpcFacts', 'bountyReceiptOf', 'bountyPollDue'] as const;
  for (const name of fns) eq(typeof m[name], 'function', `导出 ${name} 不是函数`);
  eq(typeof m.BOUNTY_POLL_MS, 'number');
  eq(m.BOUNTY_ROWS_CAP, 8);
  eq(typeof m.BOUNTY_REASON_TEXT, 'object');
  eq(m.tierLabel.length, 1);
  eq(m.parseBountyList.length, 1);
  eq(m.bountyFactsOf.length, 3);
  eq(m.foldNpcFacts.length, 3);
  eq(m.bountyReceiptOf.length, 2);
  eq(m.bountyPollDue.length, 3);
  ok(Object.isFrozen(m.BOUNTY_REASON_TEXT), 'BOUNTY_REASON_TEXT 必须冻结(原写法 isFrozen || typeof === object 恒真,没有牙)');
});

test('FND269-10 stage 边界:只 import 同目录的 npc_marks(且是类型)、不碰时钟 / 随机 / DOM / 网络', () => {
  M();
  const raw = readFileSync(MOD_PATH, 'utf8');
  const src = strip(raw);
  const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s+'([^']+)'/gm)].map((x) => x[1]);
  eq(imports, ['./npc_marks.ts'], '只允许 import ./npc_marks.ts(带 .ts 后缀)');
  ok(/import\s+type\s/.test(src), 'npc_marks 只需要类型,必须是 import type');
  for (const banned of [/Date\.now/, /performance\.now/, /Math\.random/, /\bdocument\b/, /\bwindow\b/, /\bfetch\(/, /localStorage/]) {
    ok(!banned.test(src), `纯函数文件里不许出现 ${String(banned)}`);
  }
  ok(!raw.includes('\r'), '文件必须是 LF');
});

/* ═════════════════ 追加判据(改坏验证里存活的缺陷补牙;只追加,不改上面任何断言) ═════════════════ */

test('FND269-11 文案表:冻结;每个码的文案说的就是这个码(不错配),且经回执都能取到并要求刷新', () => {
  const m = M();
  ok(Object.isFrozen(m.BOUNTY_REASON_TEXT), 'BOUNTY_REASON_TEXT 没有冻结:面板或别处可以改写它(FND269-9 里那条 isFrozen || object 是恒真,真判据在这里)');
  /* 每个码一个能区分它的关键词:两句互换(码与文案错配)必红。 */
  const want: Record<string, string> = {
    QUEST_NOT_FOUND: '不在板上', NOT_OPEN: '接走', ALREADY_ACCEPTED: '接走', QUEST_EXPIRED: '过期', LEVEL_TOO_LOW: '等级',
    TOO_MANY_ACTIVE: '先交付', ALREADY_SETTLED: '交付过', NOT_ACCEPTED: '没接', NOT_ACCEPTER: '别人', OBJECTIVES_INCOMPLETE: '目标',
    ESCROW_MISSING: '报酬', MISSING_DELIVERY: '材料', INVENTORY_FULL: '背包', TOO_FAR: '太远', TURN_IN_FAILED: '没成功',
  };
  for (const [code, frag] of Object.entries(want)) {
    const t = m.BOUNTY_REASON_TEXT[code] ?? '';
    ok(t.includes(frag), `拒绝码 ${code} 的文案该点出「${frag}」,实际:${t}`);
    const got = m.bountyReceiptOf(R({ ok: false, kind: 'INVALID', reason: `BOUNTY_${code}`, effect: undefined }), nameOf);
    eq([got.text, got.refreshList, got.rows, got.unavailable], [t, true, null, false], `经回执取到的文案与表一致:${code}`);
  }
  ok(m.BOUNTY_REASON_TEXT.NOT_ACCEPTED !== m.BOUNTY_REASON_TEXT.NOT_ACCEPTER, '「你没接」与「别人接的」是两种处境,文案不许相同');
  ok(m.BOUNTY_REASON_TEXT.LEVEL_TOO_LOW !== m.BOUNTY_REASON_TEXT.QUEST_EXPIRED, '「等级不够」与「过期」文案不许相同');
});

test('FND269-12 reason 不是字符串:数组 / 带 toString 的对象 / 数字 / 布尔 / null 里藏着码也不命中,不抛', () => {
  const m = M();
  const generic = '悬赏没办成:稍后再试';
  const sneaky: unknown[] = [['BOUNTY_TOO_FAR'], { toString: () => 'BOUNTY_TOO_FAR' }, 42, true, null];
  for (const reason of sneaky) {
    const out = m.bountyReceiptOf(R({ ok: false, kind: 'INVALID', reason: reason as string, effect: undefined }), nameOf);
    eq(out.text, generic, `非字符串 reason 不许按码翻译:${JSON.stringify(reason) ?? String(reason)}`);
    eq(out.refreshList, false);
  }
});

test('FND269-13 无权限:有专用一句,不落成通用句,也不被随带的拒绝码改写、不触发刷新', () => {
  const m = M();
  const generic = '悬赏没办成:稍后再试';
  const perm = m.bountyReceiptOf(R({ ok: false, kind: 'PERMISSION', reason: 'x', effect: undefined }), nameOf);
  ok(perm.text !== generic, '无权限被落成了通用句:玩家看不出是身份问题');
  ok(perm.text.includes('身份'), `无权限的话该点出身份:${perm.text}`);
  const withCode = m.bountyReceiptOf(R({ ok: false, kind: 'PERMISSION', reason: 'BOUNTY_TOO_FAR', effect: undefined }), nameOf);
  eq([withCode.text, withCode.refreshList], [perm.text, false], '无权限时不看拒绝码:不改写文案、不刷新');
});

test('FND269-14 非 LIST 的回执即使带着完整板面键也不当板面读(op 必须恰为 LIST)', () => {
  const m = M();
  const good = mirrorFlatten([srow()], NOW);
  for (const op of ['ACCEPT', 'TURN_IN', 'list', ' LIST', '', undefined, 1, null]) {
    eq(m.parseBountyList({ ...good, op }), [], `op=${JSON.stringify(op) ?? String(op)} 不是 LIST`);
  }
  eq(m.parseBountyList({ ...good, op: 'LIST' }).length, 1, '对照:op 恰为 LIST 时读得出');
  eq(m.bountyReceiptOf(R({ effect: { ...good, op: 'ACCEPT' } }), nameOf).rows, null, 'ACCEPT 回执哪怕夹带板面键也不替换板面');
});

test('FND269-15 「没有板」的话开头就点名悬赏(玩家一眼知道是哪个功能不可用)', () => {
  const m = M();
  const none = m.bountyReceiptOf(R({ ok: false, kind: 'NOT_IMPLEMENTED', reason: '这个世界没有悬赏板', effect: undefined }), nameOf);
  ok(none.text.startsWith('悬赏'), `「没有板」的提示该以「悬赏」开头:${none.text}`);
});

report('WS-FND-269');
