/**
 * WS-FND-291 · 差事交差「背包放不下谢礼」先预检:放不下就不进反作弊闸,诚实玩家不被记违规(承 `WS-FND-283` 登记的现状)。
 *
 * ## 修前的缺陷(判据 FND291-2 / 3 / 6 / 7 钉着;修前为红)
 * `WS-FND-283` 把交差的扣料与发谢礼并成同一批 `applyInventory`,`checkInventory` 按净变化 `beforeTotal + net` 整批裁决。
 * 谢礼放不下(总量 + 净变化 > 容量)时整批被拒,而被拒就是一条权重 5 的 INVENTORY 违规(`[ITEM_OVERFLOW] 容量溢出`):
 * 包满了来交差是诚实玩家的正常操作,却每次都被记成作弊证据,连交 3 次累计 ≥ `VIOLATION_SCORE_KICK`(12)⇒ `kickedPlayers()` 置位。
 * 房间层目前没人消费 `kickedPlayers()`,所以暂时没有后果;一旦有人接上踢人逻辑,诚实玩家会被踢。
 *
 * ## 修法(`server/src/net/actions/npc_talk.ts` 交差分支,以读到的为准)
 * ```text
 *   裁决     acceptQuest(纯函数)只看「材料够不够」                                   ⇒ COMPLETED 才往下走
 *   预检     用一份一次性的反作弊状态把「扣料 + 谢礼」同一份 ops 喂给 `checkInventory`(同一个函数、同一条
 *            `after > capacity` 判法,不另写容量算法);拒因码是 OVERFLOW ⇒ 放不下:
 *            **不**铸凭证、**不**调 applyInventory、**不**封账、**不**记违规,只回 note「背包装不下谢礼,先腾点地方再来交」
 *   落账     预检放行才 bindItemSource + 一批 applyInventory(与 283 逐位相同)
 *   回落     预检放行而闸仍拒(预检是保守的:总量读的是按件账之和;读口缺失时不预检)⇒ 撤凭证 + 同一条 note,行为与 283 一致
 * ```
 * 预检的容量读口是 `ctx.carryCapacityOf`(`CarryCapacityPort`,与容量闸同出处);缺口 ⇒ **不预检、直接走原路径**(fail-open,交给真正的闸裁决)。
 *
 * ## 判据
 *   1 前置:夹具的数是对的、新玩家零违规零分
 *   2 差一格放不下,隔帧连交 1~4 次:违规恒 0、累计分恒 0、kickedPlayers 恒空、不进闸(applyInventory / grantItemSource 调用数 0)、回执 note 与修前相同、背包 / 居民库存 / 账本三方原样
 *   3 同帧连交 4 次:同上(同 tick 内不铸凭证,也就没有「同 tick 凭证重放」这类旁支)
 *   4 腾出空位后再交:成功、封账、只发一次奖;封账后再交不再发
 *   5 边界逐格对拍:谢礼 5 / 4 / 3 / 2 件 × 恰好放得下 / 差一格 / 差两格,算术、`checkInventory` 本身、真实交差三方一致
 *   6 净变化 ≤ 0:满包照样放行;容量被调低(持有量 > 容量)后,净变化 > 0 不放,净变化 = 0 仍超容量的也不放,且全程零违规
 *   7 预检放行而闸拒绝(回落分支):材料仍在包里、凭证已撤、账本不动、不发奖,违规照 283 记一条(预检不是闸,闸仍在)
 *   8 容量读口缺失:不预检、走原路径(仍会记违规,钉成已知行为);放得下时不卡住交差
 *   9 预检只认拒因 OVERFLOW:别的拒因(单帧净变化超上限 BURST)预检不拦,原样交给真正的闸去裁决并记违规
 *     (这条修前修后都绿:它守的是「预检不许写宽」,不是「预检要生效」;预检认任何拒因的改坏由它抓)
 *
 * ## 人为条件(逐条写明)
 *   · 谢礼件数用 `setActiveNpcs` 临时改名册(同 283);容量用 `carrySlotsOf` 代理换口调低(同 283 / 273)
 *   · 判据 7:把 `rt.carryCapacityOf` 的第 1 次读数抬到 10000(= 预检读到的),其后恢复真值(= 闸读到的)⇒ 造「预检放行、闸拒绝」。
 *     并断言它被读了恰好 2 次,免得读序变了这条判据悄悄失效
 *   · 判据 8:包装 `rt.actionContextFor`,把返回的 ctx 上的 `carryCapacityOf` 删掉 ⇒ 造「读口缺失」
 *   · `counted()` 包装 `rt.applyInventory` / `rt.grantItemSource` 只计数、原样转发,不替换被测逻辑
 *   · 发料用裸字符串凭证(`grantItemSource`),不是令牌(同 283)
 *
 * 没覆盖的:并发交差(两条连接同时交)、真 WS、真浏览器、AI 对话分支(`WS-FND-196`)、其余 17 位居民逐位走满包分支(只验炼金师一位)、
 * 将来真有人消费 `kickedPlayers()` 时的端到端。
 *
 * 运行:`node tests/WS-FND-291-npc-precheck.test.ts`
 */
import { eq, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import type { WorldSaveHost } from '../server/src/net/room.ts';
import { checkInventory, createAcState, fixedClock, MAX_ITEM_DELTA_PER_TICK, parseItemSourceToken } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk, npcTalkLedgerOf } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs, setActiveNpcs, type NpcQuest } from '../server/src/npc/defs.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Items = Record<number, number>;
interface Stack { itemId: number; count: number }
/** 居民库存的两个口(`WorldSim` 把活居民挂在私有字段 `npcLive` 上,没有公开口):只读库存 + 播种用的调整口。 */
interface ResidentPort {
  inventoryOf(npcId: string): Stack[];
  livingStore(): { adjustNpcItem(npcId: string, itemId: number, delta: number): number };
}

/* 时钟注入 `fixedClock` + 播种前先过一帧:原因同 `WS-FND-283`(悬赏泵按墙钟在首帧提一张悬赏,会拿走居民库存里的东西)。 */
const a = assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null, clock: fixedClock(1_700_000_000_000) });
const sim = a.host as unknown as WorldSim;
const rt = a.runtime;
type Out = ReturnType<typeof rt.dispatchAction>;
const roomId = rt.state.roomId;

const NPC_ID = 'npc_alchemist';
const FILL = 106; /* 云母圆石:与差事无关的填充物,只用来把背包垫到指定件数 */
const REWARD = 5; /* 改过的谢礼件数:净变化 = 5 − 2 = +3 */
const LOW_SLOTS = 7; /* 容量调低后的格数:7 × 20 = 140 件 */
const MSG_FULL = '背包装不下谢礼,先腾点地方再来交';

const roster = activeNpcs();
const base = roster.find((n) => n.id === NPC_ID);
const baseQuest: NpcQuest | undefined = base?.quest;
if (base === undefined || baseQuest === undefined) throw new Error(`主世界名册里没有带差事的 ${NPC_ID}`);
const NEED = baseQuest.needItemId;
const NEEDN = baseQuest.needCount;
const PAY = baseQuest.rewardItemId;
const QUEST_ID = baseQuest.id;

const liveHook = (sim as unknown as { npcLive: ResidentPort | null }).npcLive;
if (liveHook === null) throw new Error('装配后的主世界没挂活居民(npcLive 为空),本套件无法读居民库存');
const resident: ResidentPort = liveHook;
rt.step(null);
resident.livingStore().adjustNpcItem(NPC_ID, NEED, 3);
resident.livingStore().adjustNpcItem(NPC_ID, PAY, 7);
const RESIDENT_SEED: Stack[] = [{ itemId: NEED, count: 3 }, { itemId: PAY, count: 7 }];
const residentNow = (): Stack[] => resident.inventoryOf(NPC_ID);

/** 去掉零项后的背包读数(`inventoryOf` 不留零项,期望值也按同一口径)。 */
function norm(m: Readonly<Record<number, number>>): Items {
  const out: Items = {};
  for (const k of Object.keys(m)) {
    const n = m[Number(k)] ?? 0;
    if (n !== 0) out[Number(k)] = n;
  }
  return out;
}
const snap = (uid: string): Items => norm(rt.inventoryOf(uid)!.items);
const total = (m: Readonly<Record<number, number>>): number => Object.values(m).reduce((s, n) => s + n, 0);

const CAP = rt.carryCapacityOf('p291_not_in_room'); /* 不在房间里的 id ⇒ 回落到 1 级口径 */

/** 把活居民的差事谢礼件数改成 `rewardCount` 跑 `fn`,无论成败都还原名册。 */
function withReward<T>(rewardCount: number, fn: () => T): T {
  setActiveNpcs(roster.map((n) => (n.id === base!.id ? { ...base!, quest: { ...baseQuest!, rewardCount } } : n)));
  try { return fn(); } finally { setActiveNpcs(roster); }
}

/** 把容量口径(`carrySlotsOf`)换成 `slots` 格跑 `fn`,与 `WS-FND-283` / `WS-FND-273` 同写法(代理转给真世界,只换这一个口)。 */
const realHost = rt.worldSaveHost as WorldSaveHost;
function withSlots<T>(slots: number, fn: () => T): T {
  rt.worldSaveHost = new Proxy(realHost, {
    get(target, key): unknown {
      if (key === 'carrySlotsOf') return () => slots;
      const v: unknown = Reflect.get(target, key, target);
      return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v;
    },
  });
  try { return fn(); } finally { rt.worldSaveHost = realHost; }
}

/* 单次 applyInventory 的净变化上限是 `MAX_ITEM_DELTA_PER_TICK`(64)⇒ 发 / 扣料按 60 一批。 */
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

/** 居民此刻的站位:挂了活居民就取线上位置(对话判距读的正是它),否则静态表 `home`。 */
function stand(uid: string): void {
  const at = sim.npcWirePositions()?.find((p) => p.id === NPC_ID) ?? base!.home;
  sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
}
function talk(uid: string): Out {
  stand(uid);
  return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: NPC_ID });
}

/** 回执里与本套件有关的那几项(没有的项显式写 `undefined`,期望值同形)。 */
function receipt(o: Out): Record<string, unknown> {
  const e = o.effect ?? {};
  return {
    ok: o.ok, kind: o.kind, questStatus: e.questStatus, questNow: e.questNow, have: e.have,
    turnedIn: e.turnedIn, rewardItemId: e.rewardItemId, rewardCount: e.rewardCount, note: e.note,
  };
}
const REFUSED = {
  ok: true, kind: 'OK', questStatus: 'accepted', questNow: 'accepted', have: NEEDN,
  turnedIn: undefined, rewardItemId: undefined, rewardCount: undefined, note: MSG_FULL,
};
const okReceipt = (rewardCount: number): Record<string, unknown> => ({
  ok: true, kind: 'OK', questStatus: 'accepted', questNow: 'completed', have: NEEDN,
  turnedIn: true, rewardItemId: PAY, rewardCount, note: undefined,
});

/** 差事账本里这位玩家的这一条差事。 */
const ledgerOf = (uid: string): string | undefined => npcTalkLedgerOf(roomId, uid).quests[QUEST_ID];

/** 房间违规流水里这位玩家的条目(`权重|详情`):每条带 `playerId`,按它过滤。 */
const violationsOf = (uid: string): string[] =>
  rt.ac.violations().filter((v) => v.playerId === uid).map((v) => `${v.weight}|${v.detail}`);
const kicked = (uid: string): boolean => rt.ac.kickedPlayers().includes(uid);
/** 这位玩家的违规累计分(`AntiCheatRoom.states` 是私有的,只有诊断读它;没有这位玩家的状态 ⇒ 0)。 */
const scoreOf = (uid: string): number =>
  (rt.ac as unknown as { states: Map<string, { score: number }> }).states.get(uid)?.score ?? 0;

/** 这位玩家名下当前登记着的绑定凭证(`物品/用途`);发料用的裸字符串凭证不是令牌,解析不出来,自然被滤掉。 */
function tokensOf(uid: string): string[] {
  const reg = (rt as unknown as { grantedSources: Map<string, Set<string>> }).grantedSources;
  const out: string[] = [];
  for (const s of reg.get(uid) ?? []) {
    const g = parseItemSourceToken(s);
    if (g !== null) out.push(`${g.itemId}/${g.purpose}`);
  }
  return out;
}

/** 跑 `fn` 期间数 `applyInventory` / `grantItemSource` 各被调了几次(只计数、原样转发,不替换被测逻辑)。 */
function counted<T>(fn: () => T): { out: T; apply: number; grant: number } {
  const r = rt as unknown as Record<'applyInventory' | 'grantItemSource', (...x: unknown[]) => unknown>;
  const origApply = r.applyInventory;
  const origGrant = r.grantItemSource;
  const n = { apply: 0, grant: 0 };
  r.applyInventory = (...x: unknown[]): unknown => { n.apply += 1; return origApply.apply(rt, x); };
  r.grantItemSource = (...x: unknown[]): unknown => { n.grant += 1; return origGrant.apply(rt, x); };
  try {
    const out = fn();
    return { out, apply: n.apply, grant: n.grant };
  } finally {
    r.applyInventory = origApply;
    r.grantItemSource = origGrant;
  }
}

/** 坐下一位新玩家:清掉起始背包 → 站到居民旁接下差事 → 按 `held` 发料。 */
function seat(name: string, held: Items): string {
  const uid = `p291_${name}`;
  if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
  rt.step(null);
  for (const [k, v] of Object.entries(snap(uid))) take(uid, Number(k), v);
  const first = talk(uid);
  if (first.effect?.questNow !== 'accepted') throw new Error(`${uid} 接取失败:${JSON.stringify(first)}`);
  for (const [k, v] of Object.entries(held)) give(uid, Number(k), v);
  if (JSON.stringify(snap(uid)) !== JSON.stringify(norm(held))) throw new Error(`${uid} 备料与预期不符:${JSON.stringify(snap(uid))}`);
  return uid;
}
function scenario(name: string, held: Items, fn: (uid: string) => void): void {
  const uid = seat(name, held);
  try { fn(uid); } finally { rt.leave(uid); forgetNpcTalk(roomId, uid); }
}

/** 交差前 `CAP − 2` 件(净 +3 ⇒ 交差后 CAP + 1,差一格放不下)/ `CAP − 3` 件(恰好放得下)。 */
const heldOver: Items = { [FILL]: CAP - 2 - NEEDN, [NEED]: NEEDN };
const heldFit: Items = { [FILL]: CAP - 3 - NEEDN, [NEED]: NEEDN };
const OVERFLOW_AT_161 = `5|[ITEM_OVERFLOW] 容量溢出 — 总量 ${CAP + 1} 超容量 ${CAP}`;

test('FND291-1 前置:炼金师差事 116×2 换 130×2、一级容量 160、调低到 7 格 = 140、居民库存非空、新玩家零违规零分(夹具的数是对的)', () => {
  eq([QUEST_ID, NEED, NEEDN, PAY, baseQuest.rewardCount], ['quest_feed_furnace', 116, 2, 130, 2], '差事数据口径');
  eq(CAP, 160, '一级容量 = 8 格 × 20 件');
  scenario('pre', { [FILL]: 10 }, (uid) => {
    eq(rt.carryCapacityOf(uid), 160, '在房间里的 1 级玩家容量');
    eq(withSlots(LOW_SLOTS, () => rt.carryCapacityOf(uid)), 140, '换口后容量 = 7 × 20');
    eq(rt.carryCapacityOf(uid), 160, '换口还原');
    eq([violationsOf(uid), scoreOf(uid), kicked(uid)], [[], 0, false], '新玩家:无违规、零分、没被标记');
  });
  eq(residentNow(), RESIDENT_SEED, '居民库存播种读回');
  eq(REWARD - NEEDN, 3, '谢礼 5 − 材料 2 = 净 +3');
});

test('FND291-2 差一格放不下,隔帧连交 1~4 次:违规恒 0、累计分恒 0、kickedPlayers 恒空、不进闸不铸凭证、回执 note 与修前相同、背包 / 居民库存 / 账本原样(修前:违规 1/2/3/4 条、第 3 次起 kicked)', () => {
  withReward(REWARD, () => scenario('gap', heldOver, (uid) => {
    const before = snap(uid);
    eq(total(before), CAP - 2, '前置:交差前 CAP−2 件(净 +3 ⇒ 交差后 CAP+1)');
    for (let i = 1; i <= 4; i++) {
      rt.step(null);
      const t = counted(() => talk(uid));
      eq(receipt(t.out), REFUSED, `隔帧第 ${i} 次回执:没交成,note 说「先腾点地方」`);
      eq([t.apply, t.grant], [0, 0], `隔帧第 ${i} 次:没调 applyInventory、没铸凭证`);
      eq(snap(uid), before, `隔帧第 ${i} 次背包原样`);
      eq(ledgerOf(uid), 'accepted', `隔帧第 ${i} 次不封账`);
      eq(violationsOf(uid), [], `隔帧第 ${i} 次违规 0 条`);
      eq(scoreOf(uid), 0, `隔帧第 ${i} 次累计分 0`);
      eq(kicked(uid), false, `隔帧第 ${i} 次后 kicked 位未置`);
      eq(rt.ac.kickedPlayers(), [], `隔帧第 ${i} 次后 kickedPlayers 为空`);
      eq(tokensOf(uid), [], `隔帧第 ${i} 次名下无凭证`);
      eq(residentNow(), RESIDENT_SEED, `隔帧第 ${i} 次居民库存不动`);
    }
  }));
});

test('FND291-3 差一格放不下,同帧连交 4 次:同上(违规 0、累计分 0、kickedPlayers 空、不进闸、原样)', () => {
  withReward(REWARD, () => scenario('same', heldOver, (uid) => {
    const before = snap(uid);
    rt.step(null);
    for (let i = 1; i <= 4; i++) {
      const t = counted(() => talk(uid));
      eq(receipt(t.out), REFUSED, `同帧第 ${i} 次回执`);
      eq([t.apply, t.grant], [0, 0], `同帧第 ${i} 次:没调 applyInventory、没铸凭证`);
      eq(snap(uid), before, `同帧第 ${i} 次背包原样`);
      eq(ledgerOf(uid), 'accepted', `同帧第 ${i} 次不封账`);
      eq(violationsOf(uid), [], `同帧第 ${i} 次违规 0 条`);
      eq(scoreOf(uid), 0, `同帧第 ${i} 次累计分 0`);
      eq(kicked(uid), false, `同帧第 ${i} 次后 kicked 位未置`);
      eq(rt.ac.kickedPlayers(), [], `同帧第 ${i} 次后 kickedPlayers 为空`);
      eq(tokensOf(uid), [], `同帧第 ${i} 次名下无凭证`);
      eq(residentNow(), RESIDENT_SEED, `同帧第 ${i} 次居民库存不动`);
    }
  }));
});

test('FND291-4 被拦 4 次之后腾出一件空位再交:成功、封账、背包逐 itemId 精确、只发一次奖;封账后再交不再发', () => {
  withReward(REWARD, () => scenario('freed', heldOver, (uid) => {
    for (let i = 1; i <= 4; i++) { rt.step(null); talk(uid); }
    eq([violationsOf(uid), scoreOf(uid)], [[], 0], '前置:被拦 4 次,零违规零分');
    take(uid, FILL, 1);
    eq(total(snap(uid)), CAP - 3, '腾出 1 件 ⇒ CAP−3 件,净 +3 恰好放得下');
    rt.step(null);
    const t = counted(() => talk(uid));
    eq(receipt(t.out), okReceipt(REWARD), '回执:交差成功,发奖字段齐');
    eq([t.apply, t.grant], [1, 1], '成功这一次:恰一批 applyInventory、恰铸一张凭证');
    eq(snap(uid), { [FILL]: CAP - 3 - NEEDN, [PAY]: REWARD }, '背包:材料扣净、谢礼进包、填充物只少腾出的那 1 件');
    eq(total(snap(uid)), CAP, '交差后恰好 = 容量');
    eq(ledgerOf(uid), 'completed', '账本封账');
    eq(violationsOf(uid), [], '全程零违规');
    eq(scoreOf(uid), 0, '全程零分');
    eq(tokensOf(uid), ['130/quest-reward'], '发奖凭证留在名下(已用掉),用途是 quest-reward');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
    const afterOk = snap(uid);
    rt.step(null);
    const again = counted(() => talk(uid));
    eq(receipt(again.out), {
      ok: true, kind: 'OK', questStatus: 'completed', questNow: 'completed', have: 0,
      turnedIn: undefined, rewardItemId: undefined, rewardCount: undefined, note: undefined,
    }, '封账后再交:回执里没有发奖字段(材料已交上去,have = 0)');
    eq(again.apply, 0, '封账后再交不进闸');
    eq(snap(uid), afterOk, '封账后再交背包不动 ⇒ 谢礼只发过一次');
    eq(snap(uid)[PAY], REWARD, '谢礼件数恰为一次的量');
  }));
});

/* 边界逐格对拍:恰好放得下的持有总量 edge = CAP + 材料 − 谢礼(交差后总量 = 容量);取 edge−1(宽一格)/ edge(恰好)/ edge+1(差一格),
   持有量上限是 CAP(发不进去更多),所以谢礼 2 件时 edge+1 = CAP+1 不可备料,跳过。 */
const EDGE_CASES: Array<{ reward: number; held: number }> = [];
for (const reward of [5, 4, 3, 2]) {
  const edge = CAP + NEEDN - reward;
  for (const held of [edge - 1, edge, edge + 1]) if (held <= CAP && held >= NEEDN) EDGE_CASES.push({ reward, held });
}

test('FND291-5 边界逐格对拍:谢礼 5 / 4 / 3 / 2 件 × 宽一格 / 恰好 / 差一格,「交差后总量 ≤ 容量」的算术、`checkInventory` 本身、真实交差三方一致;放不下的零违规、不进闸', () => {
  const fits = (c: { reward: number; held: number }): boolean => c.held - NEEDN + c.reward <= CAP;
  eq([EDGE_CASES.length, EDGE_CASES.filter(fits).length, EDGE_CASES.filter((c) => !fits(c)).length], [11, 8, 3], '覆盖面:11 格,放得下 8、放不下 3(两侧都有)');
  for (const c of EDGE_CASES) {
    const tag = `谢礼 ${c.reward} 件 / 持有 ${c.held} 件(交差后 ${c.held - NEEDN + c.reward} / ${CAP})`;
    withReward(c.reward, () => scenario(`edge_${c.reward}_${c.held}`, { [FILL]: c.held - NEEDN, [NEED]: NEEDN }, (uid) => {
      const before = snap(uid);
      const gate = checkInventory(createAcState('oracle'), {
        tick: 0,
        ops: [{ itemId: NEED, delta: -NEEDN }, { itemId: PAY, delta: c.reward, source: 'oracle' }],
        allowedSources: new Set(['oracle']),
        beforeTotal: c.held,
        capacity: CAP,
      });
      eq(gate.allowed, fits(c), `${tag}:checkInventory 的裁决 = 算术`);
      rt.step(null);
      const t = counted(() => talk(uid));
      eq(t.out.effect?.turnedIn === true, fits(c), `${tag}:真实交差的放行与否 = 裁决`);
      eq(t.apply, fits(c) ? 1 : 0, `${tag}:放得下才进闸`);
      eq(violationsOf(uid), [], `${tag}:零违规`);
      eq(scoreOf(uid), 0, `${tag}:零分`);
      eq(ledgerOf(uid), fits(c) ? 'completed' : 'accepted', `${tag}:账本`);
      if (fits(c)) eq(snap(uid), { [FILL]: c.held - NEEDN, [PAY]: c.reward }, `${tag}:背包 = 扣净材料 + 谢礼`);
      else eq(snap(uid), before, `${tag}:背包原样`);
      eq(total(snap(uid)) <= CAP, true, `${tag}:交差后总量不超容量`);
    }));
  }
});

test('FND291-6 净变化 ≤ 0:满包照样放行;容量被调低(持有量 > 容量)后,净变化 > 0 不放、净变化 = 0 仍超容量也不放,全程零违规零分、不进闸、不吞材料', () => {
  withReward(2, () => scenario('net0_full', { [FILL]: CAP - NEEDN, [NEED]: NEEDN }, (uid) => {
    rt.step(null);
    const t = counted(() => talk(uid));
    eq(receipt(t.out), okReceipt(2), '净 0 满包:放行');
    eq(t.apply, 1, '净 0 满包:进闸一次');
    eq(snap(uid), { [FILL]: CAP - NEEDN, [PAY]: 2 }, '净 0 满包:背包 = 材料换谢礼');
    eq([violationsOf(uid), scoreOf(uid), ledgerOf(uid)], [[], 0, 'completed'], '净 0 满包:零违规零分、封账');
  }));
  withReward(1, () => scenario('net_neg_full', { [FILL]: CAP - NEEDN, [NEED]: NEEDN }, (uid) => {
    rt.step(null);
    const t = counted(() => talk(uid));
    eq(receipt(t.out), okReceipt(1), '净 −1 满包:放行');
    eq(snap(uid), { [FILL]: CAP - NEEDN, [PAY]: 1 }, '净 −1 满包:背包 = 159');
    eq([violationsOf(uid), scoreOf(uid), ledgerOf(uid)], [[], 0, 'completed'], '净 −1 满包:零违规零分、封账');
  }));
  withReward(1, () => scenario('net_neg_low', { [FILL]: 139, [NEED]: NEEDN }, (uid) => {
    eq(total(snap(uid)), 141, '前置:持有 141 > 容量 140');
    const t = counted(() => withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); }));
    eq(receipt(t.out), okReceipt(1), '容量 140、持有 141、净 −1 ⇒ 交差后 140 恰好放得下:放行');
    eq(snap(uid), { [FILL]: 139, [PAY]: 1 }, '交差后恰好 = 容量 140');
    eq([violationsOf(uid), scoreOf(uid), ledgerOf(uid)], [[], 0, 'completed'], '零违规零分、封账');
  }));
  /* 容量调低后:持有 141 / 谢礼 2(净 0)⇒ 交差后仍 141 > 140 ⇒ 预检拦下。FND283-9 的语义(材料不吞)在这里仍成立。 */
  withReward(2, () => scenario('low_141', { [FILL]: 139, [NEED]: NEEDN }, (uid) => {
    const held = { [FILL]: 139, [NEED]: NEEDN };
    for (let i = 1; i <= 3; i++) {
      const t = counted(() => withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); }));
      eq(receipt(t.out), REFUSED, `持有 141 / 容量 140 / 净 0 第 ${i} 次:被拦,note 说「先腾点地方」`);
      eq([t.apply, t.grant], [0, 0], `第 ${i} 次不进闸、不铸凭证`);
      eq(snap(uid), held, `第 ${i} 次材料仍在包里(不吞材料)`);
      eq([violationsOf(uid), scoreOf(uid), ledgerOf(uid), kicked(uid)], [[], 0, 'accepted', false], `第 ${i} 次零违规零分、账本不动、未被标记`);
      eq(tokensOf(uid), [], `第 ${i} 次名下无凭证`);
      eq(residentNow(), RESIDENT_SEED, `第 ${i} 次居民库存不动`);
    }
  }));
  /* 持有 160 / 容量 140 / 净 0:FND283-8 的场景。 */
  withReward(2, () => scenario('low_160', { [FILL]: CAP - NEEDN, [NEED]: NEEDN }, (uid) => {
    const before = snap(uid);
    const t = counted(() => withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); }));
    eq(receipt(t.out), REFUSED, '持有 160 / 容量 140 / 净 0:被拦');
    eq(t.apply, 0, '不进闸');
    eq(snap(uid), before, '背包原样');
    eq([violationsOf(uid), scoreOf(uid), ledgerOf(uid)], [[], 0, 'accepted'], '零违规零分、账本不动');
  }));
});

/** 把 `carryCapacityOf` 的第 1 次读数抬到 10000(预检读到的),其后恢复真值(闸读到的);记下读了几次。 */
function blindFirstRead<T>(fn: () => T): { out: T; reads: number } {
  const r = rt as unknown as { carryCapacityOf: (u: string) => number };
  const orig = r.carryCapacityOf;
  let reads = 0;
  r.carryCapacityOf = (u: string): number => { reads += 1; return reads === 1 ? 10000 : orig.call(rt, u); };
  try {
    const out = fn();
    return { out, reads };
  } finally {
    r.carryCapacityOf = orig;
  }
}

test('FND291-7 预检放行而闸拒绝(回落分支):整批被拒 ⇒ 材料仍在包里、凭证已撤、账本不动、不发奖,违规照 283 记一条(预检不是闸,闸仍在)', () => {
  withReward(REWARD, () => scenario('blind_over', heldOver, (uid) => {
    const before = snap(uid);
    rt.step(null);
    const t = counted(() => blindFirstRead(() => talk(uid)));
    eq(t.out.reads, 2, '夹具自检:容量读口被读了恰 2 次(预检 1 次 + 闸 1 次),读序变了本判据就失效');
    eq(receipt(t.out.out), REFUSED, '回执:没交成,note 与预检拦下时同一句');
    eq([t.apply, t.grant], [1, 1], '预检放行 ⇒ 铸了凭证、进了闸');
    eq(snap(uid), before, '背包原样');
    eq(ledgerOf(uid), 'accepted', '账本不动');
    eq(tokensOf(uid), [], '凭证已撤,名下不留未用的令牌');
    eq(violationsOf(uid), [OVERFLOW_AT_161], '闸照旧拒并记一条(与 283 一致)');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  }));
  /* FND283-9 的语义:持有 141 > 容量 140、净 0 ⇒ 闸拒;材料不许被吞。 */
  withReward(2, () => scenario('blind_141', { [FILL]: 139, [NEED]: NEEDN }, (uid) => {
    const held = { [FILL]: 139, [NEED]: NEEDN };
    const OVER_141 = `5|[ITEM_OVERFLOW] 容量溢出 — 总量 ${139 + NEEDN} 超容量 140`;
    const t = counted(() => withSlots(LOW_SLOTS, () => blindFirstRead(() => { rt.step(null); return talk(uid); })));
    eq(t.out.reads, 2, '夹具自检:容量读口被读了恰 2 次');
    eq(receipt(t.out.out), REFUSED, '回执:没交成');
    eq(snap(uid), held, '材料仍在包里(不吞材料)');
    eq(ledgerOf(uid), 'accepted', '账本不动');
    eq(tokensOf(uid), [], '凭证已撤');
    eq(violationsOf(uid), [OVER_141], '闸拒并记一条');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  }));
});

/** 把 `rt.actionContextFor` 返回的 ctx 上的容量读口删掉跑 `fn`(造「读口缺失」)。 */
function withoutCapacityPort<T>(fn: () => T): T {
  const r = rt as unknown as { actionContextFor: (...x: unknown[]) => Record<string, unknown> };
  const orig = r.actionContextFor;
  r.actionContextFor = (...x: unknown[]): Record<string, unknown> => {
    const c = orig.apply(rt, x);
    delete c.carryCapacityOf;
    return c;
  };
  try { return fn(); } finally { r.actionContextFor = orig; }
}

test('FND291-8 容量读口缺失:不预检、走原路径(放不下仍进闸、仍记违规 = 已知行为,fail-open 交给真正的闸);放得下时不卡住交差', () => {
  withReward(REWARD, () => scenario('noport_over', heldOver, (uid) => {
    const before = snap(uid);
    for (let i = 1; i <= 3; i++) {
      const t = counted(() => withoutCapacityPort(() => { rt.step(null); return talk(uid); }));
      eq(receipt(t.out), REFUSED, `缺口第 ${i} 次回执:note 不变`);
      eq([t.apply, t.grant], [1, 1], `缺口第 ${i} 次:没预检 ⇒ 进了闸`);
      eq(snap(uid), before, `缺口第 ${i} 次背包原样`);
      eq(ledgerOf(uid), 'accepted', `缺口第 ${i} 次不封账`);
      eq(tokensOf(uid), [], `缺口第 ${i} 次凭证已撤`);
      eq(violationsOf(uid), Array<string>(i).fill(OVERFLOW_AT_161), `缺口第 ${i} 次违规累计 ${i} 条(与 283 同)`);
      eq(kicked(uid), i >= 3, `缺口第 ${i} 次后 kicked 位(与 283 同:第 3 次越线)`);
    }
  }));
  withReward(REWARD, () => scenario('noport_fit', heldFit, (uid) => {
    const t = counted(() => withoutCapacityPort(() => { rt.step(null); return talk(uid); }));
    eq(receipt(t.out), okReceipt(REWARD), '缺口 + 放得下:交差照样成功,不被预检卡住');
    eq(t.apply, 1, '进闸一次');
    eq(snap(uid), { [FILL]: CAP - 3 - NEEDN, [PAY]: REWARD }, '背包 = 扣净材料 + 谢礼');
    eq([violationsOf(uid), ledgerOf(uid)], [[], 'completed'], '零违规、封账');
  }));
});

test('FND291-9 预检只认拒因 OVERFLOW:单帧净变化超上限(BURST,背包远没满)预检不拦,照常铸凭证进闸,由真正的闸拒绝并记违规、再撤凭证(预检不许写宽成「任何拒因都拦」)', () => {
  /* 谢礼 = 上限 + 材料 + 1 ⇒ 净变化 = 上限 + 1;持有 12 件,交差后 77 件,离容量 160 还远 ⇒ 唯一的拒因是 BURST,不是 OVERFLOW。 */
  const reward = MAX_ITEM_DELTA_PER_TICK + NEEDN + 1;
  const BURST_DETAIL = `5|[ITEM_BURST] 单帧脉冲 — 单帧净变化 ${MAX_ITEM_DELTA_PER_TICK + 1} 超上限 ${MAX_ITEM_DELTA_PER_TICK}`;
  withReward(reward, () => scenario('burst', { [FILL]: 10, [NEED]: NEEDN }, (uid) => {
    const before = snap(uid);
    eq(total(before), 12, '前置:持有 12 件,远没满包');
    rt.step(null);
    const t = counted(() => talk(uid));
    eq(receipt(t.out), REFUSED, '回执:没交成,note 仍是那一句(闸拒绝一律落回同一条 note,行为同 283)');
    eq([t.apply, t.grant], [1, 1], '预检不拦 BURST ⇒ 铸了凭证、进了闸(由闸裁决)');
    eq(violationsOf(uid), [BURST_DETAIL], '闸拒绝并记一条 BURST 违规(预检不是闸,别的拒因照旧归闸管)');
    eq(snap(uid), before, '背包原样(整批被拒,材料没动)');
    eq(ledgerOf(uid), 'accepted', '账本不动');
    eq(tokensOf(uid), [], '凭证已撤');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  }));
});

report('WS-FND-291');
