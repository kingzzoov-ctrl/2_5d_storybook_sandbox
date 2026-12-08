/**
 * WS-FND-381 · relay 收话人处「背包装不下谢礼」时,他念谁的话(L3 / L4 交界;L5 激活后用真数据实测属实,修在 `npc_talk.ts` 一处)。
 *
 * ## 修前的真缺陷(L5 用真差事表实测,`l5_findings.md` 第 3 节)
 * relay 的三句台词是**发布者**写的:开价 / 催办 / 道谢。玩家在收话人处搭话时,账本里这条 relay 已是 accepted,
 * `npc_talk.ts` 先按「accepted ⇒ 第 1 句(催办)」取 `line`,只有谢礼真发出去才换成第 2 句(道谢)。
 * 背包装不下谢礼(预检放不下,或预检放行而闸仍拒)时 `line` 不换 ⇒ 收话人(厨娘·桂姨)在自己的对话框里念邮差的催办句,
 * 而且那句话在谈论她自己。账本 / 背包没有问题(零副作用),错的只是玩家屏幕上的那一句。
 *
 * ## 修后的口径
 * ```text
 *   relay 在收话人处:谢礼发出去 ⇒ 第 2 句(道谢);没发出去(放不下 / 闸拒)⇒ 收话人自己的第 0 句(`talk(npc, 空账本).line` = `lineFor(npc, 'available')`,
 *       与他自己旧差事的状态无关),并带 note 提示腾地方
 *   relay 在发布者处、以及 deliver / show / report:催办句仍是第 1 句,与修前逐字相同
 * ```
 * 「谢礼没发就念道谢句」也不对(道谢先于谢礼,没发礼就说谢是撒谎),所以不取第 2 句;收话人自己的话是他本来就会说的那句,不借别人的嘴。
 * 也不取「收话人旧差事当前状态」那句(`talk(npc, 真账本).line`):收话人自带旧差事时,旧差事 completed 那一档念的是旧差事的收尾 / 道谢
 * (「果茶省着点喝」「竿子拿好」「瓶子收好」「拿去吧」……),玩家手里有信、背包满、屏幕上没有任何进账,会把它读成「信收下了、礼给了」;
 * 而客户端不显示搭话回执里的 note(`l5_findings.md` 第 16.4 节),玩家没有第二条线索知道要腾地方。三态统一念第 0 句才不会随旧差事状态漂移。
 *
 * ## 守的是
 *   1   厨娘·桂姨(有自己的旧差事)作收话人、背包恰好装满:念她自己的第 0 句,不是邮差的催办句也不是道谢句;note 在;账本 / 背包 / 违规原样;
 *       连搭两遍同样;腾出地方后念道谢句并发谢礼 160 ×3
 *   2   邮差·鸽哨(发布者)处的催办句仍是第 1 句,没被一刀切改掉
 *   3   镇长·阿岭(没有 quest 字段、只当收话人)作收话人、背包装满:念他自己的第 0 句;腾出地方后道谢并发 755 ×15
 *   4   预检放行而闸仍拒(注入:谢礼那一批 `applyInventory` 被拒):同样念收话人自己的话,不封账;撤掉注入后能正常交
 *   5   非 relay 的差事(画师·阿绘 show)发布者即收话人,缺料时催办句仍是第 1 句 —— 修法只动 relay 的收话人
 *   6   ★ 全矩阵 45 格(12 条「收话人自带旧差事」的 relay × 旧差事三态 + 9 条「收话人没有旧差事」的 relay):背包装满时 `line` 都等于收话人自己的第 0 句,
 *       questNow 仍 accepted、有 note、背包与账本逐字不变、不记违规;腾出地方后一遍 `line` 是发布者的道谢句、questNow completed、turnedIn、谢礼件数对
 *
 * ## 人为条件(逐条写明)
 *   · 背包用 `grantItemSource` + `applyInventory` 发 101 填到容量上限(`give` 同 380 / 430 写法);腾地方用无凭证的负 delta 扣回
 *   · 判据 4 临时遮住 `rt.applyInventory`(实例属性遮住原型方法,只拒「含正 delta 的批」,其余原样转发),finally 还原
 *   · 台词字面量全部从数据文件取(`STORY_QUESTS` / `OVERWORLD_NPCS` / `STORY_NPCS`),不在这里手敲:断言要说的是「不是哪一句 / 是哪一句」,不是台词内容
 *   · 判据 6 的期望值(收话人的第 0 句、发布者的道谢句、谢礼物品与件数)全部取自数据文件,不从实现里算;格数 21 / 12 / 9 / 45 写成字面量
 *   · 判据 6 用 `setNpcTalkLedger` 直接把玩家账本置成「该 relay 已接 + 收话人旧差事处于某一态」(省掉为每一格真去做一遍旧差事),其余全走真处理器
 *
 * 写法约束:`test()` 回调全同步;临时库只放 `/tmp/l5_381_<pid>`。
 */

import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk, npcTalkLedgerOf, npcTalkQuestCodesOf, setNpcTalkLedger } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import type { QuestStatus } from '../server/src/npc/dialogue.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_NPCS } from '../server/src/npc/story_npcs.ts';
import { STORY_QUESTS } from '../server/src/npc/story_quest_data.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;

const TMP_ROOT = ((): string => {
  const dir = `/tmp/l5_381_${process.pid}`;
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

const linesOfQuest = (id: string): readonly string[] => {
  const q = STORY_QUESTS.find((x) => x.id === id);
  if (q === undefined) throw new Error(`差事表里没有 ${id}`);
  return q.lines;
};
const ownLinesOf = (id: string): readonly string[] => {
  const n = OVERWORLD_NPCS.find((x) => x.id === id);
  if (n === undefined) throw new Error(`基础名册里没有 ${id}`);
  return n.lines;
};
const POST1 = linesOfQuest('quest_town_post1'); /* 邮差·鸽哨 → 厨娘·桂姨,谢 160 ×3 */
const MAIN2 = linesOfQuest('quest_town_main2'); /* 更夫·梆子 → 镇长·阿岭,谢 755 ×15 */
const MAIN1 = linesOfQuest('quest_town_main1'); /* 画师·阿绘 show,需 121 ×3,谢 755 ×15 */
const COOK_OWN = ownLinesOf('npc_cook')[0]!;
const MAYOR_OWN = ownLinesOf('npc_mayor')[0]!;
const BAG_FULL_KEYWORD = '背包装不下谢礼';

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type Items = Record<string, number>;
const eff = (o: Out): Record<string, unknown> => (o.effect ?? {}) as Record<string, unknown>;

let grantSeq = 0;
function boot(): {
  rt: Rt; roomId: string; join(u: string): void; talk(u: string, npcId: string): Out;
  fill(u: string): void; take(u: string, itemId: number, count: number): void; give(u: string, itemId: number, count: number): void;
  bag(u: string): Items; shutdown(leavers: readonly string[]): void;
} {
  const db = openNodeSqlite(freshDbPath());
  repo.migrate(db, T0);
  repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  const a = assemble({ overworld: true, mobs: false, db, clock: fixedClock(T0) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const roomId = rt.state.roomId;
  const stand = (u: string, npcId: string): void => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(u, at.x + 0.5, at.y + 1.0);
  };
  const give = (u: string, itemId: number, count: number): void => {
    for (let left = count; left > 0; left -= 60) {
      const c = Math.min(60, left);
      grantSeq += 1;
      const src = `t:q381_${grantSeq}`;
      rt.grantItemSource(u, src);
      const r = rt.applyInventory(u, { ops: [{ itemId, delta: c, source: src }] });
      if (!r.allowed) throw new Error(`发料被拒 ${itemId}×${c}:${String(r.rejectCode)}`);
    }
  };
  const take = (u: string, itemId: number, count: number): void => {
    const r = rt.applyInventory(u, { ops: [{ itemId, delta: -count }] });
    if (!r.allowed) throw new Error(`扣料被拒 ${itemId}×${count}:${String(r.rejectCode)}`);
  };
  const bag = (u: string): Items => {
    const items = rt.inventoryOf(u)?.items ?? {};
    const out: Items = {};
    for (const k of Object.keys(items).sort((x, y) => Number(x) - Number(y))) {
      const n = (items as Record<string, number>)[k] ?? 0;
      if (n !== 0) out[k] = n;
    }
    return out;
  };
  /** 用 101 把背包填到恰好等于容量(再放任何谢礼都会溢出)。 */
  const fill = (u: string): void => {
    const inv = rt.inventoryOf(u);
    if (inv === null) throw new Error(`${u} 不在房间里`);
    const total = Object.values(inv.items).reduce((s: number, n) => s + n, 0);
    give(u, 101, inv.capacity - total);
  };
  return {
    rt, roomId, give, take, bag, fill,
    join(u): void {
      repo.createUser(db, { id: u, displayName: u, nowMs: T0 });
      if (!rt.join({ userId: u }).ok) throw new Error(`${u} join 失败`);
    },
    talk(u, npcId): Out {
      stand(u, npcId);
      return rt.dispatchAction(u, RoomAction.NPC_TALK, { npcId });
    },
    shutdown(leavers): void {
      for (const u of leavers) rt.leave(u);
      rt.close();
      db.close();
      for (const u of leavers) forgetNpcTalk(roomId, u);
    },
  };
}

test('FND381-0 前置:要比对的几句台词互不相同(否则「不是哪一句」的断言没有分辨力)', () => {
  eq(POST1.length, 3, 'post1 三句');
  eq(MAIN2.length, 3, 'main2 三句');
  ok(new Set([POST1[1], POST1[2], COOK_OWN]).size === 3, '厨娘自己的第 0 句 ≠ 邮差的催办句 ≠ 邮差的道谢句');
  ok(new Set([MAIN2[1], MAIN2[2], MAYOR_OWN]).size === 3, '镇长自己的第 0 句 ≠ 更夫的催办句 ≠ 更夫的道谢句');
});

test('FND381-1 ★ relay 收话人(厨娘·桂姨)处背包恰好装满:念她自己的话,不是邮差的催办句;零副作用;腾地方后道谢并发 160 ×3', () => {
  const r = boot();
  const u = 'q381_1';
  try {
    r.join(u);
    r.rt.step(null);
    const accept = r.talk(u, 'npc_postman');
    eq([eff(accept).questId, eff(accept).questNow], ['quest_town_post1', 'accepted'], '前置:在邮差处接下 relay');
    r.fill(u);
    const before = r.bag(u);
    r.rt.drainViolations();
    for (let i = 0; i < 2; i += 1) {
      const o = r.talk(u, 'npc_cook');
      const e = eff(o);
      eq([o.ok, e.questId, e.questStatus, e.questNow, e.turnedIn], [true, 'quest_town_post1', 'accepted', 'accepted', undefined], `第 ${String(i + 1)} 遍:没送达,账本仍 accepted`);
      ok(String(e.note).includes(BAG_FULL_KEYWORD), `第 ${String(i + 1)} 遍:note 提示腾地方(实际 ${String(e.note)})`);
      ok(e.line !== POST1[1], `第 ${String(i + 1)} 遍:★ 不是发布者的催办句`);
      ok(e.line !== POST1[2], `第 ${String(i + 1)} 遍:谢礼没发之前不念道谢句`);
      eq(e.line, COOK_OWN, `第 ${String(i + 1)} 遍:念厨娘自己的话`);
      eq(r.bag(u), before, `第 ${String(i + 1)} 遍:背包逐字不变`);
      eq(npcTalkQuestCodesOf(r.roomId, u).quest_town_post1, 1, `第 ${String(i + 1)} 遍:账本里仍是码 1(已接)`);
    }
    eq(r.rt.drainViolations().length, 0, '预检把「放不下」挡在闸外:不记违规');
    r.take(u, 101, 5);
    const done = r.talk(u, 'npc_cook');
    const d = eff(done);
    eq([d.questNow, d.turnedIn, d.rewardItemId, d.rewardCount, d.line], ['completed', true, 160, 3, POST1[2]], '腾出地方后:送达、发 160 ×3、念道谢句');
    eq(r.bag(u)['160'], 3, '谢礼落进背包');
    eq(npcTalkQuestCodesOf(r.roomId, u).quest_town_post1, 2, '账本封成码 2');
  } finally { r.shutdown([u]); }
});

test('FND381-2 relay 发布者(邮差·鸽哨)处的催办句仍是第 1 句:修法没有一刀切地改掉发布者', () => {
  const r = boot();
  const u = 'q381_2';
  try {
    r.join(u);
    r.rt.step(null);
    const first = r.talk(u, 'npc_postman');
    eq(eff(first).line, POST1[0], '第 1 次搭话 = 开价句');
    const again = r.talk(u, 'npc_postman');
    const e = eff(again);
    eq([e.questNow, e.accepted, e.turnedIn, e.note], ['accepted', undefined, undefined, undefined], '再搭发布者:只听催办,不接不交');
    eq(e.line, POST1[1], '★ 发布者处念自己的催办句(第 1 句)');
  } finally { r.shutdown([u]); }
});

test('FND381-3 relay 收话人是没有 quest 字段的镇长·阿岭:背包装满时念他自己的话;腾地方后道谢并发 755 ×15', () => {
  const r = boot();
  const u = 'q381_3';
  try {
    r.join(u);
    r.rt.step(null);
    const accept = r.talk(u, 'npc_watchman');
    eq([eff(accept).questId, eff(accept).questNow], ['quest_town_main2', 'accepted'], '前置:在更夫处接下 relay');
    r.fill(u);
    const before = r.bag(u);
    const o = r.talk(u, 'npc_mayor');
    const e = eff(o);
    eq([o.ok, e.questId, e.questNow, e.turnedIn], [true, 'quest_town_main2', 'accepted', undefined], '没送达');
    ok(String(e.note).includes(BAG_FULL_KEYWORD), 'note 提示腾地方');
    ok(e.line !== MAIN2[1], '★ 不是更夫的催办句');
    eq(e.line, MAYOR_OWN, '念镇长自己的第 0 句');
    eq(r.bag(u), before, '背包逐字不变');
    /* CR-33:main2 的谢礼是 755 ×15,背包要腾出 15 格才放得下(预检按件数判)。 */
    r.take(u, 101, 15);
    const done = eff(r.talk(u, 'npc_mayor'));
    eq([done.questNow, done.turnedIn, done.rewardItemId, done.rewardCount, done.line], ['completed', true, 755, 15, MAIN2[2]], '腾出地方后:送达、发 755 ×15、念道谢句');
    eq(r.bag(u)['755'], 15, '谢礼落进背包');
  } finally { r.shutdown([u]); }
});

test('FND381-4 预检放行而闸仍拒(注入:谢礼那一批被拒):同样念收话人自己的话,不封账;撤掉注入后能正常交', () => {
  const r = boot();
  const u = 'q381_4';
  const raw = r.rt as unknown as Record<'applyInventory', (...x: unknown[]) => unknown>;
  const orig = raw.applyInventory;
  try {
    r.join(u);
    r.rt.step(null);
    r.talk(u, 'npc_postman');
    const before = r.bag(u);
    raw.applyInventory = (...x: unknown[]): unknown => {
      const input = x[1] as { ops: readonly { delta: number }[] };
      if (input.ops.some((o) => o.delta > 0)) return { allowed: false, rejectCode: 'OVERFLOW' };
      return orig.apply(r.rt, x);
    };
    const o = r.talk(u, 'npc_cook');
    const e = eff(o);
    eq([o.ok, e.questNow, e.turnedIn], [true, 'accepted', undefined], '闸拒:没送达');
    ok(String(e.note).includes(BAG_FULL_KEYWORD), 'note 提示腾地方');
    ok(e.line !== POST1[1], '★ 闸拒分支也不念发布者的催办句');
    eq(e.line, COOK_OWN, '念厨娘自己的话');
    eq(r.bag(u), before, '背包原样');
    eq(npcTalkQuestCodesOf(r.roomId, u).quest_town_post1, 1, '差事不封账(仍码 1)');
    raw.applyInventory = orig;
    const ok2 = eff(r.talk(u, 'npc_cook'));
    eq([ok2.questNow, ok2.turnedIn, ok2.line], ['completed', true, POST1[2]], '撤掉注入后正常交:送达、念道谢句');
  } finally { raw.applyInventory = orig; r.shutdown([u]); }
});

test('FND381-5 非 relay 的差事(画师·阿绘 show,发布者即收话人):缺料时催办句仍是第 1 句 —— 修法只动 relay 的收话人', () => {
  const r = boot();
  const u = 'q381_5';
  try {
    r.join(u);
    r.rt.step(null);
    const first = r.talk(u, 'npc_painter');
    eq([eff(first).questId, eff(first).line], ['quest_town_main1', MAIN1[0]], '接下:开价句');
    const short = r.talk(u, 'npc_painter');
    const e = eff(short);
    eq([e.questNow, e.turnedIn], ['accepted', undefined], '缺料:不交');
    eq(e.line, MAIN1[1], '★ 发布者即收话人的 show:缺料时念催办句(第 1 句)');
  } finally { r.shutdown([u]); }
});

/* ───────── 381-6:全矩阵 ─────────
   45 格 = 12 条「收话人自带旧差事」的 relay × 旧差事三态(available / accepted / completed) + 9 条「收话人没有旧差事」的 relay。
   为什么要整张矩阵:收话人自带旧差事时,`talk()` 走旧差事分支,`lineFor(npc, 旧差事状态)` 会随旧差事状态给出开价句 / 催办句 / 收尾句;
   只钉一两格(381-1 / 3 / 4)钉不住「completed 那一列念成了收货道谢」。
   写法:先在顶层把 45 格全部跑完、收成纯数据,再在 `test()` 回调里同步断言(`test()` 不等 async,回调里也不起房间)。 */
type LegacyState = 'available' | 'accepted' | 'completed';
interface Cell {
  readonly relay: string;
  readonly recv: string;
  readonly legacy: LegacyState | null;
  readonly full: {
    readonly ok: boolean; readonly questId: unknown; readonly questNow: unknown; readonly turnedIn: unknown;
    readonly line: unknown; readonly note: unknown;
    readonly bagSame: boolean; readonly ledgerSame: boolean; readonly violations: number;
  };
  readonly freed: {
    readonly line: unknown; readonly questNow: unknown; readonly turnedIn: unknown;
    readonly rewardItemId: unknown; readonly rewardCount: unknown;
  };
}
const ROSTER_ALL = [...OVERWORLD_NPCS, ...STORY_NPCS];
const RELAYS = STORY_QUESTS.filter((q) => q.kind === 'relay');
const legacyIdOf = (npcId: string): string | null => OVERWORLD_NPCS.find((n) => n.id === npcId)?.quest?.id ?? null;
const CELLS: readonly Cell[] = (() => {
  const r = boot();
  const out: Cell[] = [];
  const uids: string[] = [];
  const states: readonly LegacyState[] = ['available', 'accepted', 'completed'];
  try {
    for (const q of RELAYS) {
      const legacyId = legacyIdOf(q.to);
      const sts: readonly (LegacyState | null)[] = legacyId === null ? [null] : states;
      for (const st of sts) {
        const u = `q381_6_${String(uids.length)}`;
        uids.push(u);
        r.join(u);
        r.rt.step(null);
        const quests: Record<string, QuestStatus> = { [q.id]: 'accepted' };
        if (legacyId !== null && st !== null && st !== 'available') quests[legacyId] = st;
        setNpcTalkLedger(r.roomId, u, { inventory: {}, quests });
        r.fill(u);
        const bag0 = JSON.stringify(r.bag(u));
        const ledger0 = JSON.stringify(npcTalkLedgerOf(r.roomId, u).quests);
        r.rt.drainViolations();
        const f = eff(r.talk(u, q.to));
        const violations = r.rt.drainViolations().length;
        const bagSame = JSON.stringify(r.bag(u)) === bag0;
        const ledgerSame = JSON.stringify(npcTalkLedgerOf(r.roomId, u).quests) === ledger0;
        /* CR-33:relay 里 main2 的谢礼是 755 ×15,统一腾出 15 格。 */
        r.take(u, 101, 15);
        const g = eff(r.talk(u, q.to));
        out.push({
          relay: q.id, recv: q.to, legacy: st,
          full: {
            ok: f.npcId === q.to, questId: f.questId, questNow: f.questNow, turnedIn: f.turnedIn,
            line: f.line, note: f.note, bagSame, ledgerSame, violations,
          },
          freed: {
            line: g.line, questNow: g.questNow, turnedIn: g.turnedIn, rewardItemId: g.rewardItemId, rewardCount: g.rewardCount,
          },
        });
        /* 每格结束就离场并清掉他的进程内账:房间有人数上限(45 格同时在场会在第 17 个 join 失败),
           而且离场自带一次存档,不清的话每格的账本都会留到收尾。 */
        r.rt.leave(u);
        forgetNpcTalk(r.roomId, u);
      }
    }
  } finally { r.shutdown(uids); }
  return out;
})();

test('FND381-6 ★ 全矩阵 45 格:背包装满时收话人都念自己的第 0 句(与他旧差事的状态无关),账本 / 背包不动、有 note;腾地方后念发布者的道谢句并发礼', () => {
  eq(RELAYS.length, 21, '前置:relay 共 21 条');
  eq(RELAYS.filter((q) => legacyIdOf(q.to) !== null).length, 12, '前置:收话人自带旧差事的 relay 12 条');
  eq(RELAYS.filter((q) => legacyIdOf(q.to) === null).length, 9, '前置:收话人没有旧差事的 relay 9 条');
  eq(CELLS.length, 45, '前置:12 × 3 + 9 = 45 格');
  eq(CELLS.filter((c) => c.legacy === 'completed').length, 12, '前置:旧差事 completed 的格 12 个(最容易被读成收货道谢的那一列)');
  eq(CELLS.filter((c) => c.legacy === null).length, 9, '前置:收话人没有旧差事的格 9 个');
  const bad: string[] = [];
  for (const c of CELLS) {
    const q = RELAYS.find((x) => x.id === c.relay)!;
    const recv = ROSTER_ALL.find((n) => n.id === c.recv)!;
    const tag = `${c.relay} → ${c.recv} [旧差事 ${c.legacy ?? '无'}]`;
    if (new Set([recv.lines[0], recv.lines[1], recv.lines[2], q.lines[1], q.lines[2]]).size !== 5) {
      bad.push(`${tag}:前置不成立 —— 收话人三句与发布者催办 / 道谢句有重复,断言没有分辨力`);
      continue;
    }
    const got = {
      ok: c.full.ok, questId: c.full.questId, questNow: c.full.questNow, turnedIn: c.full.turnedIn, line: c.full.line,
      noted: String(c.full.note).includes(BAG_FULL_KEYWORD), bagSame: c.full.bagSame, ledgerSame: c.full.ledgerSame, violations: c.full.violations,
    };
    const want = {
      ok: true, questId: q.id, questNow: 'accepted', turnedIn: undefined, line: recv.lines[0],
      noted: true, bagSame: true, ledgerSame: true, violations: 0,
    };
    if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${tag} 装满那遍:期望 ${JSON.stringify(want)} 实际 ${JSON.stringify(got)}`);
    const gotF = {
      line: c.freed.line, questNow: c.freed.questNow, turnedIn: c.freed.turnedIn,
      rewardItemId: c.freed.rewardItemId, rewardCount: c.freed.rewardCount,
    };
    const wantF = {
      line: q.lines[2], questNow: 'completed', turnedIn: true, rewardItemId: q.reward.itemId, rewardCount: q.reward.count,
    };
    if (JSON.stringify(gotF) !== JSON.stringify(wantF)) bad.push(`${tag} 腾空后那遍:期望 ${JSON.stringify(wantF)} 实际 ${JSON.stringify(gotF)}`);
  }
  eq(bad, [], '45 格全部满足(逐格列出不满足的)');
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-381');
