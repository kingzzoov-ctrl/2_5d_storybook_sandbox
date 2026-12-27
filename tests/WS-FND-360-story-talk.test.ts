/**
 * WS-FND-360 · 搭话结算认得新差事 kind 与新居民(L3;承 `WS-FND-350` 的纯函数与 `WS-FND-340` 的新居民)。
 *
 * ## 这条车道改了什么、为什么要钉
 * `npc_talk.ts` 的 6b 分支原先写死「居民 `.quest` 单槽 + `acceptQuest`」:`relay / report` 没有需求物,
 * `show` 不扣料,新居民不在活态内核(`createNpcLive` 只收 19 位)里、`nearbyNpc` 活态分支永远找不到他们。
 * 接线后:差事表与新居民站位经注入口 `npc/story_wiring.ts` 提供(默认空),`knownQuestIds` 并入新差事 id,
 * `nearbyNpc` 对「站位表里且在 `activeNpcs()` 里」的居民做静态兜底,6b 在旧路径之外多一条新 kind 路径,
 * 预检与批内扣料按 `consume` 可空,回执多带可选 `questKind`。
 *
 * ## 判据
 *   0 前置:夹具差事表过 `assertStoryQuests`、容量与站位口径
 *   1 旧 deliver 回执 effect 逐字段 = 改前(默认空接线 / 表已灌但新居民未激活 两种态)
 *   2 show 不扣料:批里只有谢礼一条,出示的东西留在背包;不够不动账
 *   3 旧 deliver 的批内 ops 逐元素 = 改前 `[扣料, 谢礼]`;新 deliver 同形
 *   4 relay:发布者处接下与催办,在 `to` 处结算;收话人自己的差事不抢先;一次搭话只办一件事
 *   5 report:一次搭话直接封账,回执不带需求物三项
 *   6 背包装不下谢礼不封账(预检口径同 `WS-FND-291`):report / show / relay / deliver 各一;deliver 的扣料计入净变化
 *   7 `knownQuestIds` 含新 id 且受 active 约束;存档码导出 / 读回 / 并入 / 房间快照都不丢
 *   8 `nearbyNpc` 静态兜底:只认 active 内居民、近者胜、站位表空则不兜底
 *   9 默认空接线:5 位旧居民全流程摘要逐位 = 钉值(原取自基线树 `746796e`;台词改写后三项重钉,见 BASE_DIGEST 上方)
 *  10 表与站位已灌、新居民未激活:同一份摘要仍 = 改前
 *  11 旧居民旧差事交完之后才出新差事;收话人那一次搭话只办 relay
 *
 * ## 人为条件(逐条写明)
 *   · 差事表是本文件里的夹具(5 条,覆盖四种 kind),不是 L4 的真数据;新居民站位取真 `STORY_NPC_SPOTS`
 *   · 名册用 `setActiveNpcs` 临时并入 16 位新居民、接线用 `setStoryWiring` 临时灌入,每个用例 finally 还原
 *   · 发料 / 扣料走 `grantItemSource` + `applyInventory`(与 291 同写法);「记录批内 ops」包装 `rt.applyInventory`,只记录、原样转发
 *   · 凭证令牌的昵称段与随机尾巴每次都变,记录时归一成 `<token:物品id>`(物品 id 与用途 `quest-reward` 仍逐字比对)
 *   · 判据 9 / 10 的摘要不含 x / y / distance:活居民会走动,这三项只在其它判据里按有无与新居民站位校
 *
 * 没覆盖的:并发搭话、真 WS、真浏览器、AI 对话分支、门 A / B / C 的 `requires`(`WS-FND-350` 钉过纯函数)、
 * 新居民进活态内核后的走动(L5 以后)、客户端头顶标记(第二期)。
 *
 * 运行:`node tests/WS-FND-360-story-talk.test.ts`
 */
import { createHash } from 'node:crypto';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import {
  forgetNpcTalk, knownQuestIds, mergeNpcTalkQuests, npcTalkLedgerOf, npcTalkQuestCodesOf, restoreNpcTalkQuests,
} from '../server/src/net/actions/npc_talk.ts';
/* `storyStep` 用命名空间取:改前的 npc_talk.ts 没有这个导出,命名导入会让整个套件在加载期就挂掉,
   那样红基线树上只剩「缺导出」这一种红;命名空间取值缺席只让 360-12 一条红,其余判据仍能跑出行为红。 */
import * as talkMod from '../server/src/net/actions/npc_talk.ts';
import { NPC_TALK_RADIUS, setActiveNpcs, type NpcDef } from '../server/src/npc/defs.ts';
import type { NpcPlayerState } from '../server/src/npc/dialogue.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { assertStoryQuests, questsOf, type QuestView, type StoryQuest } from '../server/src/npc/story_quests.ts';
import { STORY_NPCS, STORY_NPC_SPOTS } from '../server/src/npc/story_npcs.ts';
import { resetStoryWiring, setStoryWiring } from '../server/src/npc/story_wiring.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Items = Record<number, number>;
type Eff = Record<string, string | number | boolean>;

/* 时钟注入 `fixedClock`:与 291 同(悬赏泵按墙钟出题会改居民库存,这里不依赖它,但保持同一装配口径)。 */
const a = assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null, clock: fixedClock(1_700_000_000_000) });
const sim = a.host as unknown as WorldSim;
const rt = a.runtime;
type Out = ReturnType<typeof rt.dispatchAction>;
const roomId = rt.state.roomId;
rt.step(null);

/* 「旧名册」= 基础 19 位,直接取 `OVERWORLD_NPCS`,不能再从 `activeNpcs()` 取:
   L5 激活之后 `assemble({ overworld: true })` 已把 16 位新居民并进 `activeNpcs()`(35 位)并灌了差事表,
   在装配之后取到的是 35 位,「未激活」对照态与 `FULL = OLD + STORY_NPCS` 都会错(51 位、邮差 / 画师早已在册)。 */
const OLD = OVERWORLD_NPCS;
const FULL = [...OLD, ...STORY_NPCS];
/* 本套件的基线是「基础 19 位名册 + 空接线」(`wired()` 的 finally 也还原到它)。装配已经把进程态改成 35 位 + 全量差事表,
   所以在这里显式还原一次;不还原的话,第一次 `wired()` 之前的用例(360-0 读 `knownQuestIds()`、360-1 的「空接线」态)跑在激活态上。 */
setActiveNpcs(OLD);
resetStoryWiring();
const CAP = rt.carryCapacityOf('p360_not_in_room'); /* 不在房间里的 id ⇒ 回落到 1 级口径 */
const FILL = 101; /* 与差事无关的填充物,只用来把背包垫到指定件数 */
const MSG_FULL = '背包装不下谢礼,先腾点地方再来交';

const PAINTER = 'npc_painter';
const WATCHMAN = 'npc_watchman';
const POSTMAN = 'npc_postman';
const KEEPER = 'npc_meadow_keeper';
const SLUICE = 'npc_sluice';
const MAYOR = 'npc_mayor';
const ALCH = 'npc_alchemist';

const Q_SHOW = 'quest_town_t360_show';
const Q_RELAY = 'quest_town_t360_relay';
const Q_RELAY2 = 'quest_town_t360_relay2';
const Q_REPORT = 'quest_meadow_t360_report';
const Q_DELIVER = 'quest_valley_t360_deliver';
const Q_AFTER = 'quest_oasis_t360_after';
const LEGACY = 'quest_feed_furnace';

const L = (t: string): readonly [string, string, string] => [`${t}·开价`, `${t}·催办`, `${t}·道谢`];
const TABLE: readonly StoryQuest[] = [
  { id: Q_SHOW, title: '要一点红(夹具)', chapter: 'town', kind: 'show', giver: PAINTER, to: PAINTER,
    need: { itemId: 121, count: 3 }, reward: { itemId: 160, count: 2 }, requires: [], lines: L('show') },
  { id: Q_RELAY, title: '差半个音(夹具)', chapter: 'town', kind: 'relay', giver: WATCHMAN, to: MAYOR,
    reward: { itemId: 151, count: 2 }, requires: [], lines: L('relay') },
  { id: Q_RELAY2, title: '写反的名字(夹具)', chapter: 'town', kind: 'relay', giver: POSTMAN, to: ALCH,
    reward: { itemId: 160, count: 1 }, requires: [], lines: L('relay2') },
  { id: Q_REPORT, title: '章末汇报(夹具)', chapter: 'meadow', kind: 'report', giver: KEEPER, to: KEEPER,
    reward: { itemId: 164, count: 2 }, requires: [], lines: L('report') },
  { id: Q_DELIVER, title: '闸杆(夹具)', chapter: 'valley', kind: 'deliver', giver: SLUICE, to: SLUICE,
    need: { itemId: 106, count: 4 }, reward: { itemId: 152, count: 2 }, requires: [], lines: L('deliver') },
  { id: Q_AFTER, title: '炼金师的后话(夹具)', chapter: 'oasis', kind: 'report', giver: ALCH, to: ALCH,
    reward: { itemId: 160, count: 1 }, requires: [], lines: L('after') },
];
/** 表里不涉及旧居民、且所有居民都不在旧名册里的那部分:灌进去也不该改变任何旧居民的行为。 */
const TABLE_NEW_ONLY: readonly StoryQuest[] = TABLE.filter((q) => q.giver !== ALCH && q.to !== ALCH);
assertStoryQuests(FULL, TABLE);

type Spots = Readonly<Record<string, { readonly x: number; readonly y: number }>>;
/** 临时换名册并灌入差事表 / 站位跑 `fn`,无论成败都还原到「基础 19 位名册 + 空接线」。
 *  还原目标取 `OLD`(= `OVERWORLD_NPCS`),不取 `activeNpcs()`:L5 激活后 `assemble({ overworld: true })` 已并入 35 位与全量差事表,
 *  从 `activeNpcs()` 取到的就不是旧名册了。 */
function wired<T>(table: readonly StoryQuest[], roster: readonly NpcDef[], spots: Spots, fn: () => T): T {
  setActiveNpcs(roster);
  setStoryWiring({ table, spots });
  try { return fn(); } finally { resetStoryWiring(); setActiveNpcs(OLD); }
}
const wiredFull = <T>(fn: () => T): T => wired(TABLE, FULL, STORY_NPC_SPOTS, fn);

function norm(m: Readonly<Record<number, number>>): Items {
  const out: Items = {};
  for (const k of Object.keys(m)) {
    const n = m[Number(k)] ?? 0;
    if (n !== 0) out[Number(k)] = n;
  }
  return out;
}
const snap = (uid: string): Items => norm(rt.inventoryOf(uid)!.items);
const ledgerOf = (uid: string, id: string): string | undefined => npcTalkLedgerOf(roomId, uid).quests[id];
const violationsOf = (uid: string): string[] =>
  rt.ac.violations().filter((v) => v.playerId === uid).map((v) => `${v.weight}|${v.detail}`);

/* 单次 applyInventory 的净变化上限是 `MAX_ITEM_DELTA_PER_TICK`(64)⇒ 发 / 扣料按 60 一批(同 291)。 */
let grantSeq = 0;
function give(uid: string, itemId: number, count: number): void {
  for (let left = count; left > 0; left -= 60) {
    const c = Math.min(60, left);
    grantSeq += 1;
    const src = `t:c${grantSeq}`;
    rt.grantItemSource(uid, src);
    const r = rt.applyInventory(uid, { ops: [{ itemId, delta: c, source: src }] });
    if (!r.allowed) throw new Error(`发料被拒 ${itemId}×${c}:${String(r.rejectCode)}`);
  }
}
function take(uid: string, itemId: number, count: number): void {
  for (let left = count; left > 0; left -= 60) {
    const c = Math.min(60, left);
    const r = rt.applyInventory(uid, { ops: [{ itemId, delta: -c }] });
    if (!r.allowed) throw new Error(`扣料被拒 ${itemId}×${c}:${String(r.rejectCode)}`);
  }
}

/** 记录搭话期间每一批 `applyInventory` 的 ops(凭证令牌归一);只记录、原样转发,不替换被测逻辑。 */
type Op = Record<string, unknown>;
const TOKEN = /^rsi1\.[^.]+\.(\d+)\.quest-reward\..+$/;
function recorded<T>(fn: () => T): { out: T; ops: Op[][] } {
  const r = rt as unknown as Record<'applyInventory', (...x: unknown[]) => unknown>;
  const orig = r.applyInventory;
  const ops: Op[][] = [];
  r.applyInventory = (...x: unknown[]): unknown => {
    const input = x[1] as { ops: readonly Op[] };
    ops.push(input.ops.map((o) => (typeof o.source === 'string' ? { ...o, source: o.source.replace(TOKEN, '<token:$1>') } : { ...o })));
    return orig.apply(rt, x);
  };
  try { return { out: fn(), ops }; } finally { r.applyInventory = orig; }
}

/** 站到居民旁(活居民取线上位置,新居民取 `home`,与对话判距读的是同一对坐标)再搭话。 */
function stand(uid: string, npcId: string): void {
  const live = sim.npcWirePositions()?.find((p) => p.id === npcId);
  const home = FULL.find((n) => n.id === npcId)!.home;
  const at = live ?? home;
  sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
}
function talk(uid: string, npcId: string): Out {
  stand(uid, npcId);
  return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId });
}
const effOf = (o: Out): Eff => (o.effect ?? {}) as Eff;
const POS_KEYS = new Set(['x', 'y', 'distance']);
/** 去掉活居民会走动的三项(x / y / distance),保留其余键的原顺序。 */
const core = (o: Out): Eff => Object.fromEntries(Object.entries(effOf(o)).filter(([k]) => !POS_KEYS.has(k))) as Eff;
const nameOf = (id: string): string => FULL.find((n) => n.id === id)!.name;
const isOk = (o: Out): boolean => o.ok === true && o.kind === 'OK';

function seat(name: string, held: Items): string {
  const uid = `p360_${name}`;
  if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
  rt.step(null);
  for (const [k, v] of Object.entries(snap(uid))) take(uid, Number(k), v);
  for (const [k, v] of Object.entries(held)) give(uid, Number(k), v);
  return uid;
}
function scenario(name: string, held: Items, fn: (uid: string) => void): void {
  const uid = seat(name, held);
  try { fn(uid); } finally { rt.leave(uid); forgetNpcTalk(roomId, uid); }
}

/* ─────────── 判据 9 / 10 的摘要:5 位旧居民(无差事 1 + 有差事 4)走「接 → 缺料再交 → 备料交 → 再交」 ─────────── */
const FLOW_NPCS = ['npc_mayor', 'npc_alchemist', 'npc_miner', 'npc_carpenter', 'npc_baker'];
function flow(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of FLOW_NPCS) {
    const q = OLD.find((n) => n.id === id)!.quest;
    scenario(`${tag}_${id}`, {}, (uid) => {
      const steps: unknown[] = [];
      const one = (step: string): void => {
        const r = recorded(() => talk(uid, id));
        steps.push({ step, ok: r.out.ok, kind: r.out.kind, effect: core(r.out), ops: r.ops, bag: snap(uid), ledger: { ...npcTalkLedgerOf(roomId, uid).quests } });
      };
      if (q === undefined) {
        one('talk');
      } else {
        one('accept');
        one('early');
        give(uid, q.needItemId, q.needCount);
        one('turnin');
        one('again');
      }
      const body = JSON.stringify({ steps, codes: npcTalkQuestCodesOf(roomId, uid) });
      out[id] = createHash('sha256').update(body).digest('hex').slice(0, 16);
    });
  }
  return out;
}
/* 字面量取自基线树 `/tmp/base_746`(746796e)实跑;改动前后这一份都必须原样相等。
   alchemist / carpenter / baker 三项在 2c1517fa(含主干 7682af72)上重钉:12-17 起台词有意改写过,摘要随台词文字变;
   把 `overworld_npcs.ts` 的台词临时改回旧文字 ⇒ 旧钉值复原、本套件 13/13。断言仍是逐位相等。 */
const BASE_DIGEST: Record<string, string> = {
  npc_mayor: '3aa5c0311a5279cc',
  npc_alchemist: '82abb7b1e3b6f8b2',
  npc_miner: '20aabf3977d040a2',
  npc_carpenter: 'b4f69ada4bb59c65',
  npc_baker: 'b2111369f8fdb11e',
};

test('FND360-0 前置:夹具差事表过自检、新居民 16 位且不撞旧名册、容量 160、新居民站位在站位表里', () => {
  eq(STORY_NPCS.length, 16, '新居民 16 位');
  eq(FULL.length, 35, '并集名册 35 位');
  eq(new Set(FULL.map((n) => n.id)).size, 35, 'id 无重复');
  eq(CAP, 160, '一级容量 = 8 格 × 20 件');
  for (const id of [PAINTER, WATCHMAN, POSTMAN, KEEPER, SLUICE]) {
    ok(STORY_NPC_SPOTS[id] !== undefined, `${id} 在站位表里`);
    ok(OLD.every((n) => n.id !== id), `${id} 不在旧名册里`);
  }
  eq(OLD.find((n) => n.id === ALCH)!.quest?.id, LEGACY, '炼金师的旧差事 id');
  eq(knownQuestIds().size, 18, '默认接线下已知差事 id 恰为旧 18 条');
});

test('FND360-1 旧 deliver 回执 effect 逐字段 = 改前:默认空接线、表已灌但新居民未激活两种态(炼金师 接 → 缺料 → 交 → 再说)', () => {
  const alch = OLD.find((n) => n.id === ALCH)!;
  const base = { npc: alch.name, npcId: ALCH, questId: LEGACY, questTitle: '喂饱炉子', needItemId: 116, needCount: 2 };
  const runIn = (label: string, wrap: <T>(fn: () => T) => T): void => {
    wrap(() => scenario(`legacy_${label}`, {}, (uid) => {
      const t1 = talk(uid, ALCH);
      ok(isOk(t1), `${label} 接取 ok`);
      eq(core(t1), { ...base, accepted: true, have: 0, line: alch.lines[0], questNow: 'accepted', questStatus: 'available' }, `${label} 接取回执`);
      eq(Object.keys(effOf(t1)).sort(), ['accepted', 'distance', 'have', 'line', 'needCount', 'needItemId', 'npc', 'npcId', 'questId', 'questNow', 'questStatus', 'questTitle', 'x', 'y'], `${label} 接取键集(无 questKind)`);
      const t2 = talk(uid, ALCH);
      eq(core(t2), { ...base, have: 0, line: alch.lines[1], questNow: 'accepted', questStatus: 'accepted' }, `${label} 缺料回执`);
      give(uid, 116, 2);
      const t3 = recorded(() => talk(uid, ALCH));
      eq(core(t3.out), { ...base, have: 2, line: alch.lines[2], questNow: 'completed', questStatus: 'accepted', rewardCount: 2, rewardItemId: 130, turnedIn: true }, `${label} 交差回执`);
      eq(Object.keys(effOf(t3.out)).sort(), ['distance', 'have', 'line', 'needCount', 'needItemId', 'npc', 'npcId', 'questId', 'questNow', 'questStatus', 'questTitle', 'rewardCount', 'rewardItemId', 'turnedIn', 'x', 'y'], `${label} 交差键集(无 questKind)`);
      eq(snap(uid), { 130: 2 }, `${label} 背包 = 只剩谢礼`);
      const t4 = talk(uid, ALCH);
      eq(core(t4), { ...base, have: 0, line: alch.lines[2], questNow: 'completed', questStatus: 'completed' }, `${label} 再说回执`);
      eq(ledgerOf(uid, LEGACY), 'completed', `${label} 封账`);
    }));
  };
  runIn('空接线', (fn) => fn());
  runIn('表已灌新居民未激活', (fn) => wired(TABLE_NEW_ONLY, OLD, STORY_NPC_SPOTS, fn));
});

test('FND360-2 show 不扣料:批里只有谢礼一条,出示的东西留在背包;不够不动账、不进闸', () => {
  wiredFull(() => scenario('show', {}, (uid) => {
    const t1 = recorded(() => talk(uid, PAINTER));
    ok(isOk(t1.out), '接取 ok');
    eq(core(t1.out), {
      npc: nameOf(PAINTER), npcId: PAINTER, line: L('show')[0], questId: Q_SHOW, questTitle: '要一点红(夹具)',
      questStatus: 'available', needItemId: 121, needCount: 3, have: 0, questNow: 'accepted', questKind: 'show', accepted: true,
    }, '接取回执:带 questKind 与需求物三项');
    eq(t1.ops, [], '接取不碰背包');
    eq(ledgerOf(uid, Q_SHOW), 'accepted', '接取后账本 accepted');

    give(uid, 121, 2);
    const t2 = recorded(() => talk(uid, PAINTER));
    eq(core(t2.out), {
      npc: nameOf(PAINTER), npcId: PAINTER, line: L('show')[1], questId: Q_SHOW, questTitle: '要一点红(夹具)',
      questStatus: 'accepted', needItemId: 121, needCount: 3, have: 2, questNow: 'accepted', questKind: 'show',
    }, '差一件:催办句,没交成');
    eq([t2.ops, snap(uid), ledgerOf(uid, Q_SHOW)], [[], { 121: 2 }, 'accepted'], '差一件:不进闸、背包原样、不封账');

    give(uid, 121, 1);
    const t3 = recorded(() => talk(uid, PAINTER));
    eq(core(t3.out), {
      npc: nameOf(PAINTER), npcId: PAINTER, line: L('show')[2], questId: Q_SHOW, questTitle: '要一点红(夹具)',
      questStatus: 'accepted', needItemId: 121, needCount: 3, have: 3, questNow: 'completed', questKind: 'show',
      turnedIn: true, rewardItemId: 160, rewardCount: 2,
    }, '够了:道谢句 + 谢礼');
    eq(t3.ops, [[{ itemId: 160, delta: 2, source: '<token:160>' }]], '批内只有谢礼一条,没有扣料项');
    eq(snap(uid), { 121: 3, 160: 2 }, '出示的 121×3 仍在包里,谢礼 160×2 入包');
    eq(ledgerOf(uid, Q_SHOW), 'completed', '封账');

    const t4 = recorded(() => talk(uid, PAINTER));
    eq([t4.ops, snap(uid)], [[], { 121: 3, 160: 2 }], '再说一次:不再发奖、背包不动');
    eq(effOf(t4.out).questId, undefined, '画师名下没有别的差事了 ⇒ 只剩闲话');
  }));
});

test('FND360-3 旧 deliver 的批内 ops 逐元素 = 改前 [扣料, 谢礼];新 deliver 同形;缺料不进闸', () => {
  const runLegacy = (label: string, wrap: <T>(fn: () => T) => T): void => {
    wrap(() => scenario(`ops_${label}`, {}, (uid) => {
      talk(uid, ALCH);
      give(uid, 116, 2);
      const r = recorded(() => talk(uid, ALCH));
      eq(r.ops, [[{ itemId: 116, delta: -2 }, { itemId: 130, delta: 2, source: '<token:130>' }]], `${label}:ops 恰为一批 [扣料 116×2, 谢礼 130×2]`);
    }));
  };
  runLegacy('空接线', (fn) => fn());
  runLegacy('表已灌新居民未激活', (fn) => wired(TABLE_NEW_ONLY, OLD, STORY_NPC_SPOTS, fn));

  wiredFull(() => scenario('newdeliver', {}, (uid) => {
    const t1 = recorded(() => talk(uid, SLUICE));
    eq(core(t1.out), {
      npc: nameOf(SLUICE), npcId: SLUICE, line: L('deliver')[0], questId: Q_DELIVER, questTitle: '闸杆(夹具)',
      questStatus: 'available', needItemId: 106, needCount: 4, have: 0, questNow: 'accepted', questKind: 'deliver', accepted: true,
    }, '新 deliver 接取回执');
    give(uid, 106, 3);
    const t2 = recorded(() => talk(uid, SLUICE));
    eq([t2.ops, snap(uid), ledgerOf(uid, Q_DELIVER), effOf(t2.out).have, effOf(t2.out).turnedIn], [[], { 106: 3 }, 'accepted', 3, undefined], '差一件:不进闸、背包原样');
    give(uid, 106, 1);
    const t3 = recorded(() => talk(uid, SLUICE));
    eq(t3.ops, [[{ itemId: 106, delta: -4 }, { itemId: 152, delta: 2, source: '<token:152>' }]], '新 deliver:ops 恰为一批 [扣料 106×4, 谢礼 152×2]');
    eq(core(t3.out), {
      npc: nameOf(SLUICE), npcId: SLUICE, line: L('deliver')[2], questId: Q_DELIVER, questTitle: '闸杆(夹具)',
      questStatus: 'accepted', needItemId: 106, needCount: 4, have: 4, questNow: 'completed', questKind: 'deliver',
      turnedIn: true, rewardItemId: 152, rewardCount: 2,
    }, '新 deliver 交差回执');
    eq([snap(uid), ledgerOf(uid, Q_DELIVER)], [{ 152: 2 }, 'completed'], '扣料 + 发谢礼 + 封账');
  }));
});

test('FND360-4 relay:发布者处接下与催办、在 to 处结算;结算后两头都回闲话;一次搭话只办一件事', () => {
  wiredFull(() => scenario('relay', {}, (uid) => {
    const t1 = recorded(() => talk(uid, WATCHMAN));
    eq(core(t1.out), {
      npc: nameOf(WATCHMAN), npcId: WATCHMAN, line: L('relay')[0], questId: Q_RELAY, questTitle: '差半个音(夹具)',
      questStatus: 'available', questNow: 'accepted', questKind: 'relay', accepted: true,
    }, '发布者处接下:没有需求物三项');
    eq([t1.ops, ledgerOf(uid, Q_RELAY)], [[], 'accepted'], '接下不碰背包');
    const t2 = recorded(() => talk(uid, WATCHMAN));
    eq(core(t2.out), {
      npc: nameOf(WATCHMAN), npcId: WATCHMAN, line: L('relay')[1], questId: Q_RELAY, questTitle: '差半个音(夹具)',
      questStatus: 'accepted', questNow: 'accepted', questKind: 'relay',
    }, '回发布者那里只听催办,不结算');
    eq([t2.ops, snap(uid), ledgerOf(uid, Q_RELAY)], [[], {}, 'accepted'], '催办不碰背包与账本');
    const t3 = recorded(() => talk(uid, MAYOR));
    eq(core(t3.out), {
      npc: nameOf(MAYOR), npcId: MAYOR, line: L('relay')[2], questId: Q_RELAY, questTitle: '差半个音(夹具)',
      questStatus: 'accepted', questNow: 'completed', questKind: 'relay', turnedIn: true, rewardItemId: 151, rewardCount: 2,
    }, '到收话人处结算:道谢句 + 谢礼');
    eq(t3.ops, [[{ itemId: 151, delta: 2, source: '<token:151>' }]], '批内只有谢礼一条');
    eq([snap(uid), ledgerOf(uid, Q_RELAY)], [{ 151: 2 }, 'completed'], '谢礼入包、封账');
    const t4 = talk(uid, MAYOR);
    eq([effOf(t4).questId, snap(uid)], [undefined, { 151: 2 }], '收话人再说一次:闲话,不再发奖');
    const t5 = talk(uid, WATCHMAN);
    eq([effOf(t5).questId, snap(uid)], [undefined, { 151: 2 }], '发布者名下没有别的差事了:闲话');
  }));

  /* 收话人自己有差事(炼金师:旧差事可接):搭话先办 relay,下一次才轮到他自己的差事。 */
  wiredFull(() => scenario('relay2', {}, (uid) => {
    talk(uid, POSTMAN);
    eq(ledgerOf(uid, Q_RELAY2), 'accepted', '邮差处接下');
    const t1 = talk(uid, ALCH);
    eq([effOf(t1).questId, effOf(t1).questKind, effOf(t1).turnedIn, effOf(t1).accepted], [Q_RELAY2, 'relay', true, undefined], '收话人处先办 relay,不顺带接旧差事');
    eq(ledgerOf(uid, LEGACY), undefined, '旧差事这一次没动');
    const t2 = talk(uid, ALCH);
    eq([effOf(t2).questId, effOf(t2).questKind, effOf(t2).accepted], [LEGACY, undefined, true], '再搭一次才轮到他自己的旧差事(旧回执不带 questKind)');
  }));
});

test('FND360-5 report:一次搭话直接封账,谢礼同次发放;回执不带需求物三项、不带 accepted;再说不重发', () => {
  wiredFull(() => scenario('report', {}, (uid) => {
    const t1 = recorded(() => talk(uid, KEEPER));
    ok(isOk(t1.out), 'ok');
    eq(core(t1.out), {
      npc: nameOf(KEEPER), npcId: KEEPER, line: L('report')[2], questId: Q_REPORT, questTitle: '章末汇报(夹具)',
      questStatus: 'available', questNow: 'completed', questKind: 'report', turnedIn: true, rewardItemId: 164, rewardCount: 2,
    }, '一次搭话:道谢句 + 谢礼,questStatus 报的是搭话之前');
    eq(t1.ops, [[{ itemId: 164, delta: 2, source: '<token:164>' }]], '批内只有谢礼一条');
    eq([snap(uid), ledgerOf(uid, Q_REPORT)], [{ 164: 2 }, 'completed'], '谢礼入包、直接封账');
    const t2 = recorded(() => talk(uid, KEEPER));
    eq([t2.ops, snap(uid), effOf(t2.out).questId], [[], { 164: 2 }, undefined], '再说:不再发奖,只剩闲话');
  }));
});

test('FND360-6 背包装不下谢礼不封账(预检口径同 291):report / show / relay / deliver 各一;deliver 的扣料计入净变化', () => {
  const REFUSED = (id: string, kind: string, pre: string): Eff => ({ questId: id, questKind: kind, questStatus: pre, questNow: pre, note: MSG_FULL });
  const pick = (o: Out, keys: readonly string[]): Eff => Object.fromEntries(keys.map((k) => [k, effOf(o)[k]]).filter(([, v]) => v !== undefined)) as Eff;
  const KEYS = ['questId', 'questKind', 'questStatus', 'questNow', 'note', 'turnedIn', 'rewardItemId'];

  wiredFull(() => scenario('full_report', { [FILL]: CAP - 1 }, (uid) => {
    const r = recorded(() => talk(uid, KEEPER));
    eq(pick(r.out, KEYS), REFUSED(Q_REPORT, 'report', 'available'), 'report 放不下:note,没交成');
    eq([r.ops, snap(uid), ledgerOf(uid, Q_REPORT), violationsOf(uid)], [[], { [FILL]: CAP - 1 }, undefined, []], 'report:不进闸、背包原样、不封账、零违规');
    take(uid, FILL, 2);
    const ok1 = talk(uid, KEEPER);
    eq([effOf(ok1).turnedIn, ledgerOf(uid, Q_REPORT), snap(uid)], [true, 'completed', { [FILL]: CAP - 3, 164: 2 }], '腾出地方再来:交成、封账');
  }));

  wiredFull(() => scenario('full_show', { 121: 3, [FILL]: CAP - 4 }, (uid) => {
    talk(uid, PAINTER);
    const r = recorded(() => talk(uid, PAINTER));
    eq(pick(r.out, KEYS), REFUSED(Q_SHOW, 'show', 'accepted'), 'show 放不下:note(show 不扣料,净 +2 ⇒ CAP+1)');
    eq([r.ops, snap(uid), ledgerOf(uid, Q_SHOW), violationsOf(uid)], [[], { 121: 3, [FILL]: CAP - 4 }, 'accepted', []], 'show:不进闸、背包原样、不封账、零违规');
    take(uid, FILL, 2);
    eq([effOf(talk(uid, PAINTER)).turnedIn, ledgerOf(uid, Q_SHOW)], [true, 'completed'], 'show 腾出地方再来:交成');
  }));

  wiredFull(() => scenario('full_relay', { [FILL]: CAP - 1 }, (uid) => {
    talk(uid, WATCHMAN);
    const r = recorded(() => talk(uid, MAYOR));
    eq(pick(r.out, KEYS), REFUSED(Q_RELAY, 'relay', 'accepted'), 'relay 放不下:note');
    eq([r.ops, snap(uid), ledgerOf(uid, Q_RELAY), violationsOf(uid)], [[], { [FILL]: CAP - 1 }, 'accepted', []], 'relay:不进闸、背包原样、仍 accepted、零违规');
    take(uid, FILL, 2);
    eq([effOf(talk(uid, MAYOR)).turnedIn, ledgerOf(uid, Q_RELAY)], [true, 'completed'], 'relay 腾出地方再来:在收话人处交成');
  }));

  /* 满包(恰好 CAP 件)交 deliver:扣料 −4 + 谢礼 +2 = 净 −2 ⇒ 放得下。预检若漏算扣料(只看谢礼 +2)会误判放不下。 */
  wiredFull(() => scenario('full_deliver', { 106: 4, [FILL]: CAP - 4 }, (uid) => {
    talk(uid, SLUICE);
    const r = recorded(() => talk(uid, SLUICE));
    eq([effOf(r.out).turnedIn, effOf(r.out).note, ledgerOf(uid, Q_DELIVER)], [true, undefined, 'completed'], '满包交 deliver:净变化 −2,放得下');
    eq(snap(uid), { [FILL]: CAP - 4, 152: 2 }, '扣料 + 发谢礼');
    eq(violationsOf(uid), [], '零违规');
  }));
});

test('FND360-7 knownQuestIds 并入新差事 id(受 active 约束)、存档码导出 / 读回 / 并入 / 房间快照都不丢', () => {
  eq(knownQuestIds().size, 18, '默认空接线:恰为旧 18 条');
  wiredFull(() => {
    const known = knownQuestIds();
    eq(known.size, 18 + TABLE.length, '激活后:旧 18 条 + 夹具 6 条');
    for (const q of TABLE) ok(known.has(q.id), `含 ${q.id}`);
    ok(known.has(LEGACY), '旧差事仍在');
  });
  wired(TABLE, OLD, STORY_NPC_SPOTS, () => {
    const known = knownQuestIds();
    ok(known.has(Q_AFTER), '发布者与收话人都在旧名册里的差事(炼金师的后话)并入');
    ok(known.has(Q_RELAY2) === false, 'giver 是未激活的邮差 ⇒ 不并入(受 active 约束)');
    ok(known.has(Q_SHOW) === false && known.has(Q_REPORT) === false, '新居民不在名册里 ⇒ 他们名下的差事 id 不并入');
    eq(known.size, 19, '旧 18 条 + 炼金师的后话 1 条');
  });
  wired(TABLE_NEW_ONLY, OLD, STORY_NPC_SPOTS, () => eq(knownQuestIds().size, 18, '表已灌但新居民未激活:仍是旧 18 条'));

  wiredFull(() => scenario('persist', {}, (uid) => {
    talk(uid, KEEPER);
    eq(npcTalkQuestCodesOf(roomId, uid), { [Q_REPORT]: 2 }, '导出落库形状带新 id 的码');
    eq(rt.exportPlayerLedgers().get(uid)?.quests, { [Q_REPORT]: 2 }, '房间存档快照带新 id');
    forgetNpcTalk(roomId, uid);
    eq(restoreNpcTalkQuests(roomId, uid, { [Q_REPORT]: 2, [Q_SHOW]: 1, quest_ghost: 1, [Q_RELAY]: 9 }), 2, '读回:认得的新 id 还原,未知 id 与坏码丢弃');
    eq(npcTalkLedgerOf(roomId, uid).quests, { [Q_REPORT]: 'completed', [Q_SHOW]: 'accepted' }, '读回后的账');
    eq(mergeNpcTalkQuests(roomId, uid, { [Q_SHOW]: 2, [Q_DELIVER]: 1, quest_ghost: 2 }), 2, '并入:逐键取大,认得的新 id 被抬高 / 补入,未知 id 丢弃');
    eq(npcTalkLedgerOf(roomId, uid).quests, { [Q_REPORT]: 'completed', [Q_SHOW]: 'completed', [Q_DELIVER]: 'accepted' }, '并入后的账');
  }));
  scenario('persist_inactive', {}, (uid) => {
    wiredFull(() => talk(uid, KEEPER));
    eq(npcTalkQuestCodesOf(roomId, uid), {}, '接线还原后新 id 不再被认得 ⇒ 导出里不带(与旧行为同:名册外 id 不落库)');
  });
});

test('FND360-8 nearbyNpc 静态兜底:只认 active 内居民、近者胜、站位表空则不兜底、站位表里的未知 id 被跳过', () => {
  const P = STORY_NPC_SPOTS[PAINTER]!;
  scenario('fallback', {}, (uid) => {
    const reasonOf = (o: Out): string => (o.ok === true ? '' : o.reason ?? '');
    /* a 站位表空:新居民在名册里也不兜底(活态分支找不到他,静态分支不在这条路上) */
    const a1 = wired([], FULL, {}, () => talk(uid, PAINTER));
    ok(a1.ok === false && reasonOf(a1).includes('没有人'), `站位表空 ⇒ 不兜底(实际 ${JSON.stringify(a1)})`);
    /* b 站位表灌入 + 名册并入:认得,回执坐标 = 站位 */
    const b = wired([], FULL, STORY_NPC_SPOTS, () => talk(uid, PAINTER));
    ok(isOk(b), `兜底认得新居民(实际 ${JSON.stringify(b)})`);
    eq([effOf(b).npcId, effOf(b).x, effOf(b).y, effOf(b).distance], [PAINTER, P.x, P.y, 1.118], '回执报的是站位坐标与判距');
    /* c 站位表灌入但新居民不在名册里:既不能被叫到,也不能顶掉身边别人 */
    const c1 = wired([], OLD, STORY_NPC_SPOTS, () => talk(uid, PAINTER));
    ok(c1.ok === false && reasonOf(c1).includes('没有这个 NPC'), `未激活的新居民叫不到(实际 ${JSON.stringify(c1)})`);
    const c2 = wired([], OLD, STORY_NPC_SPOTS, () => { stand(uid, PAINTER); return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: MAYOR }); });
    ok(c2.ok === false && reasonOf(c2).includes('没有人'), `站在未激活新居民的站位上叫旧居民:附近没人(实际 ${JSON.stringify(c2)})`);
    /* d 激活后同一位置叫别人:对账提示「你离 X 更近」 */
    const d = wired([], FULL, STORY_NPC_SPOTS, () => { stand(uid, PAINTER); return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: MAYOR }); });
    ok(d.ok === false && reasonOf(d).includes(`你离「${nameOf(PAINTER)}」更近`), `激活后:最近的是画师(实际 ${JSON.stringify(d)})`);
    /* e 站位表里混入名册外的 id(同坐标):被跳过,不抛、不抢人 */
    const e = wired([], FULL, { npc_ghost: { x: P.x, y: P.y }, ...STORY_NPC_SPOTS }, () => talk(uid, PAINTER));
    ok(isOk(e) && effOf(e).npcId === PAINTER, `名册外 id 的站位被跳过(实际 ${JSON.stringify(e)})`);
    /* f 两个新居民站位相近:近者胜,与站位表的键序无关 */
    const near = { x: P.x + 1.5, y: P.y };
    const order1 = { [PAINTER]: P, [WATCHMAN]: near };
    const order2 = { [WATCHMAN]: near, [PAINTER]: P };
    for (const spots of [order1, order2]) {
      const f1 = wired([], FULL, spots, () => talk(uid, PAINTER));
      ok(isOk(f1) && effOf(f1).npcId === PAINTER, `近者胜:站在画师身边叫画师(实际 ${JSON.stringify(f1)})`);
      const f2 = wired([], FULL, spots, () => { stand(uid, PAINTER); return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: WATCHMAN }); });
      ok(f2.ok === false && reasonOf(f2).includes(`你离「${nameOf(PAINTER)}」更近`), `近者胜:叫更远的更夫被对账拒(实际 ${JSON.stringify(f2)})`);
    }
    /* g 活态居民照旧:站在矿工身边,站位表灌入后仍是活态命中 */
    const g = wired([], FULL, STORY_NPC_SPOTS, () => talk(uid, 'npc_miner'));
    ok(isOk(g) && effOf(g).npcId === 'npc_miner', `活态居民不受兜底影响(实际 ${JSON.stringify(g)})`);
    /* h 半径含边界(与 `npcAt` 的 `<=` 同口径):恰 2.5 格认得、回执判距恰为 2.5;再远一点点就不认 */
    const atEdge = (dx: number): Out => wired([], FULL, STORY_NPC_SPOTS, () => {
      sim.setPlayerPos(uid, P.x + dx, P.y);
      return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: PAINTER });
    });
    const edge = atEdge(NPC_TALK_RADIUS);
    ok(isOk(edge) && effOf(edge).npcId === PAINTER && effOf(edge).distance === NPC_TALK_RADIUS, `恰在半径上也认得(实际 ${JSON.stringify(edge)})`);
    const past = atEdge(NPC_TALK_RADIUS + 0.01);
    ok(past.ok === false && reasonOf(past).includes('没有人'), `超出半径一点点就不认(实际 ${JSON.stringify(past)})`);
    /* i 与活态居民恰好并列(兜底站位 = 矿工此刻的线上位置,两边用同一对坐标算距离):平局保留活态命中 */
    const miner = sim.npcWirePositions()?.find((p) => p.id === 'npc_miner');
    ok(miner !== undefined, '前置:矿工是活居民、有线上位置');
    const tieSpots = { [PAINTER]: { x: miner!.x, y: miner!.y } };
    const tie1 = wired([], FULL, tieSpots, () => talk(uid, 'npc_miner'));
    ok(isOk(tie1) && effOf(tie1).npcId === 'npc_miner', `平局:活态命中胜(实际 ${JSON.stringify(tie1)})`);
    const tie2 = wired([], FULL, tieSpots, () => { stand(uid, 'npc_miner'); return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: PAINTER }); });
    ok(tie2.ok === false && reasonOf(tie2).includes(`你离「${nameOf('npc_miner')}」更近`), `平局:叫画师被对账拒、提示更近的是矿工(实际 ${JSON.stringify(tie2)})`);
  });
});

test('FND360-9 默认空接线:5 位旧居民全流程摘要逐位 = 钉值(原取自基线树 746796e;台词改写后三项重钉)', () => {
  const now = flow('d9');
  ok(JSON.stringify(now) === JSON.stringify(BASE_DIGEST), `摘要与基线不同:${JSON.stringify(now)}`);
});

test('FND360-10 表与站位已灌、新居民未激活:5 位旧居民全流程摘要仍 = 改前', () => {
  const now = wired(TABLE_NEW_ONLY, OLD, STORY_NPC_SPOTS, () => flow('d10'));
  ok(JSON.stringify(now) === JSON.stringify(BASE_DIGEST), `摘要与基线不同:${JSON.stringify(now)}`);
});

test('FND360-11 旧居民旧差事交完之后才出新差事(接线后的炼金师:旧差事先、后话在后,一次一件)', () => {
  wiredFull(() => scenario('after', {}, (uid) => {
    const t1 = talk(uid, ALCH);
    eq([effOf(t1).questId, effOf(t1).questKind, effOf(t1).accepted], [LEGACY, undefined, true], '先出旧差事(旧回执不带 questKind)');
    const t2 = talk(uid, ALCH);
    eq([effOf(t2).questId, effOf(t2).questStatus], [LEGACY, 'accepted'], '旧差事没交完:仍停在旧差事上(催办)');
    ok(ledgerOf(uid, Q_AFTER) === undefined, '后话此时没出牌');
    give(uid, 116, 2);
    const t3 = talk(uid, ALCH);
    eq([effOf(t3).questId, effOf(t3).turnedIn], [LEGACY, true], '交完旧差事');
    const t4 = recorded(() => talk(uid, ALCH));
    eq(core(t4.out), {
      npc: nameOf(ALCH), npcId: ALCH, line: L('after')[2], questId: Q_AFTER, questTitle: '炼金师的后话(夹具)',
      questStatus: 'available', questNow: 'completed', questKind: 'report', turnedIn: true, rewardItemId: 160, rewardCount: 1,
    }, '旧差事封账之后才轮到后话(report 一次搭话封账)');
    eq(t4.ops, [[{ itemId: 160, delta: 1, source: '<token:160>' }]], '后话的批内只有谢礼一条');
    eq(snap(uid), { 130: 2, 160: 1 }, '旧谢礼 + 后话谢礼');
    const t5 = talk(uid, ALCH);
    eq(effOf(t5).questId, LEGACY, '全办完之后回到旧差事的已完成态(与改前同:不是闲话)');
    eq(effOf(t5).questStatus, 'completed', '旧差事已完成');
  }));
});

/* 直接钉裁决函数 `storyStep`:搭话入口(`storyViewFor`)只递 accepted / available 的差事与 accepted 的 relay,
   所以下面两条纵深防线从入口走不到;函数自己必须守住,免得将来出牌口放宽时凭空多发一次奖。 */
type StepResult = {
  outcome: string;
  quests: Readonly<Record<string, string>>;
  awarded: { itemId: number; count: number } | null;
  consume: { itemId: number; count: number } | null;
};
type StepFn = (v: QuestView, n: NpcDef, s: NpcPlayerState) => StepResult;

test('FND360-12 storyStep 纵深防线(直接钉裁决函数):已交绝不再发奖;relay 在收话人处只认 accepted、发布者处只接不结;show 不扣料、deliver 扣料;不够不动账', () => {
  const found = (talkMod as unknown as { storyStep?: StepFn }).storyStep;
  ok(typeof found === 'function', 'npc_talk.ts 导出了 storyStep');
  const step = found as StepFn;
  const def = (id: string): NpcDef => FULL.find((n) => n.id === id)!;
  const view = (giver: string, qid: string): QuestView => questsOf(def(giver), TABLE).find((v) => v.id === qid)!;
  const vShow = view(PAINTER, Q_SHOW);
  const vRelay = view(WATCHMAN, Q_RELAY);
  const vReport = view(KEEPER, Q_REPORT);
  const vDel = view(SLUICE, Q_DELIVER);
  const st = (quests: Record<string, string>, inventory: Record<number, number> = {}): NpcPlayerState => ({
    inventory, quests: quests as NpcPlayerState['quests'],
  });

  /* 已交:五种站位一律 ALREADY_COMPLETED、不发奖、账本原样(够料也不例外) */
  const doneCases: readonly [string, QuestView, NpcDef, Record<number, number>][] = [
    ['show', vShow, def(PAINTER), { 121: 3 }],
    ['report', vReport, def(KEEPER), {}],
    ['relay@收话人', vRelay, def(MAYOR), {}],
    ['relay@发布者', vRelay, def(WATCHMAN), {}],
    ['deliver', vDel, def(SLUICE), { 106: 4 }],
  ];
  for (const [label, v, near, inv] of doneCases) {
    const r = step(v, near, st({ [v.id]: 'completed' }, inv));
    eq([r.outcome, r.awarded, r.quests], ['ALREADY_COMPLETED', null, { [v.id]: 'completed' }], `${label}:已交绝不再发奖`);
  }

  /* relay:收话人处 available ⇒ PENDING(没接过就不能在这里结);accepted ⇒ COMPLETED + 谢礼、不扣料 */
  const r1 = step(vRelay, def(MAYOR), st({}));
  eq([r1.outcome, r1.awarded, r1.quests], ['PENDING', null, {}], 'relay@收话人 未接:不结算、账本不动');
  const r2 = step(vRelay, def(MAYOR), st({ [Q_RELAY]: 'accepted' }));
  eq([r2.outcome, r2.awarded, r2.consume, r2.quests], ['COMPLETED', { itemId: 151, count: 2 }, null, { [Q_RELAY]: 'completed' }], 'relay@收话人 已接:结算、不扣料');
  /* relay:发布者处 available ⇒ ACCEPTED;accepted ⇒ PENDING(只听催办,不能在发布者自己这里结) */
  const r3 = step(vRelay, def(WATCHMAN), st({}));
  eq([r3.outcome, r3.awarded, r3.quests], ['ACCEPTED', null, { [Q_RELAY]: 'accepted' }], 'relay@发布者 未接:接下');
  const r4 = step(vRelay, def(WATCHMAN), st({ [Q_RELAY]: 'accepted' }));
  eq([r4.outcome, r4.awarded, r4.quests], ['PENDING', null, { [Q_RELAY]: 'accepted' }], 'relay@发布者 已接:只催办');

  /* report:一次直接封账、不扣料 */
  const r5 = step(vReport, def(KEEPER), st({}));
  eq([r5.outcome, r5.awarded, r5.consume, r5.quests], ['COMPLETED', { itemId: 164, count: 2 }, null, { [Q_REPORT]: 'completed' }], 'report:一次封账');

  /* show / deliver:available ⇒ ACCEPTED;accepted 且差一件 ⇒ NOT_ENOUGH_ITEMS(账本不动);够了 ⇒ COMPLETED,show 不扣料、deliver 扣 need */
  const r6 = step(vShow, def(PAINTER), st({}));
  eq([r6.outcome, r6.awarded, r6.quests], ['ACCEPTED', null, { [Q_SHOW]: 'accepted' }], 'show 未接:接下');
  const r7 = step(vShow, def(PAINTER), st({ [Q_SHOW]: 'accepted' }, { 121: 2 }));
  eq([r7.outcome, r7.awarded, r7.quests], ['NOT_ENOUGH_ITEMS', null, { [Q_SHOW]: 'accepted' }], 'show 差一件:不动账');
  const r8 = step(vShow, def(PAINTER), st({ [Q_SHOW]: 'accepted' }, { 121: 3 }));
  eq([r8.outcome, r8.awarded, r8.consume, r8.quests], ['COMPLETED', { itemId: 160, count: 2 }, null, { [Q_SHOW]: 'completed' }], 'show 够了:不扣料');
  const r9 = step(vDel, def(SLUICE), st({ [Q_DELIVER]: 'accepted' }, { 106: 3 }));
  eq([r9.outcome, r9.awarded, r9.quests], ['NOT_ENOUGH_ITEMS', null, { [Q_DELIVER]: 'accepted' }], 'deliver 差一件:不动账');
  const r10 = step(vDel, def(SLUICE), st({ [Q_DELIVER]: 'accepted' }, { 106: 4 }));
  eq([r10.outcome, r10.awarded, r10.consume, r10.quests], ['COMPLETED', { itemId: 152, count: 2 }, { itemId: 106, count: 4 }, { [Q_DELIVER]: 'completed' }], 'deliver 够了:扣 need');
});

report('WS-FND-360');
