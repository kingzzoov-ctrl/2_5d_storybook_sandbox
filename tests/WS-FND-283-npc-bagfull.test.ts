/**
 * WS-FND-283 · 差事交差时「背包放不下谢礼」这一支的守恒(G4 / V6)。
 *
 * `WS-FND-280` 把 18 位居民的固定差事逐位走通了,但没有一条走到 `npc_talk.ts` 里「谢礼收不下 ⇒ 差事不封账」这一支。
 * 这一支是守恒的关键:放不下谢礼时玩家背包、居民库存、差事账本三方都不能多也不能少,
 * 且不能让玩家靠反复交差刷出谢礼或吞掉材料。
 *
 * ## 这一支的真实顺序(`server/src/net/actions/npc_talk.ts` 的交差分支,以读到的为准)
 * ```text
 *   裁决     acceptQuest(纯函数)只看「材料够不够」,不看背包容量                 ⇒ COMPLETED 才往下走
 *   预检     ★ WS-FND-291:用一次性空状态把同一份 ops 喂给 checkInventory,拒因是 OVERFLOW ⇒ 放不下:
 *            不铸凭证、不进闸、不封账、不记违规,只回 note(下面「拒绝」那一支只剩「预检放行而闸仍拒」才会走到)
 *   发凭证   bindItemSource(QUEST_REWARD):为谢礼铸一张绑定凭证并登记
 *   落账     **一批** applyInventory(ops 两条:−needCount 扣料、+rewardCount 谢礼带凭证)
 *            整批裁决:容量按净变化「持有量 + 谢礼 − 材料 ≤ 容量」判,材料够不够按件判;
 *            放行 = 两条一起落账,拒绝 = 一条都不落
 *   封账     放行才 setNpcTalkLedger(completed) + 回执 turnedIn / rewardItemId / rewardCount
 *   拒绝     整批被拒 ⇒ 背包一件没动:只撤谢礼凭证 + 回执 note,不封账。没有「退料」这一步
 * ```
 * 全程没有读写居民库存:交差是「玩家 ↔ 差事账本」的事,居民那一侧没有账。
 *
 * ## 修前的真缺陷(已修;判据 FND283-9 / FND283-10 钉着)
 * 修前扣料与发谢礼是**两批**:先扣料,谢礼被拒再铸 QUEST_REFUND 凭证退料。退料自己也要过一次容量闸:
 * 持有量已 > 容量时(容量被调低之后),扣料放行、谢礼被拒、退料同样被拒 ⇒ 交上去的材料凭空消失,
 * 回执却照样对玩家说「先腾点地方再来交」。并成一批之后材料根本没动,这条路径不存在了。
 * 触发条件始终只有「持有量 > 容量」(容量被调低),现行流程里没有把容量调低的路径,只用 `carrySlotsOf` 替换复现
 * ⇒ 那是休眠缺陷,不是已在玩家身上发生的事。
 *
 * ## 可达性(决定这套件怎么搭)
 * 主世界 18 位差事谢礼件数全都 ≤ 需求件数(整批净变化最大 = 0,炼金师 116×2 换 130×2),容量只按净变化判,
 * 所以**现行数据在「持有量 ≤ 容量」时走不到这一支**。能走到的只有两种造法,本套件各取一用:
 *   · 把炼金师的谢礼改成 130×5(净 +3)⇒ 交差前 CAP−2 件就放不下;
 *   · 把容量调到低于持有量(`carrySlotsOf` 换成 7 格 = 140 件)⇒ 真实差事也能走到。
 * 容量口径:L1 = 8 格 × 20 件 = 160 件,按**总件数**判,没有「格位」概念(所以不存在「材料原位置被占」)。
 *
 * ## 守的是(每条都走真房间 + 真动作处理器 `RoomAction.NPC_TALK`,不自写桩)
 *   2 恰好放得下:交差前 CAP−3 件 ⇒ 交差后 = CAP,成功、封账、无违规
 *   3 差一格放不下:CAP−2 件 ⇒ 背包原样(材料一件没动)、不封账、回执 note、零违规(★ WS-FND-291:预检在闸前拦下,旧期望是一条 ITEM_OVERFLOW 违规);名下无发奖凭证
 *   4 腾出空间再交差:成功、封账、只发一次;封账后空手 / 带够材料再交都不再扣不再发
 *   5 对账守恒:整段脚本按 itemId 对账(背包 + 报酬发放量 − 交上去的),发放量取自回执而不是常量
 *   6 连续交差:隔帧 / 同帧各 3 次,每次都原样被拒,不重复扣、不凭空多料、不封账;零违规、kicked 恒不置位(★ WS-FND-291:旧期望是违规逐次 +1)
 *   7 居民库存:播下非空库存,四条分支走完逐字不动
 *   8 持有量已超容量、净变化 0:容量调到 140、持有 160 ⇒ 被拦,背包 / 账本不动、不发奖、回执有 note、零违规(★ WS-FND-291:旧期望是一条违规)
 *   9 持有量超容量 1 件(141 > 140)时:材料必须仍在包里、账本不动、不发奖(修前为红 = 材料被吞,见上「修前的真缺陷」)
 *  10 同场景的其余登记:零违规、名下无发奖凭证;再搭话原样再拒,不吞材料、不发奖、违规仍为 0(★ WS-FND-291:旧期望是一条 OVERFLOW 违规、再拒违规逐次 +1)
 *
 * ## 曾经钉住的现状(★ WS-FND-291 已修;保留作历史登记,现行读数见 `tests/WS-FND-291-npc-precheck.test.ts`)
 * 修前每一次「放不下」的被拒都会给玩家记一条权重 5 的 INVENTORY 违规,第 3 次累计 15 ≥ `VIOLATION_SCORE_KICK`(12)⇒ `kicked` 置位。
 * 这是诚实玩家的正常操作(包满了来交差),却被记成作弊证据;房间层目前没人消费 `kickedPlayers()`,所以没有后果。
 * 现状:交差前先预检(复用 `checkInventory`、拒因 OVERFLOW 才拦),放不下不进闸 ⇒ 本套件里所有「放不下」场景违规恒 0、`kicked` 恒不置位;
 * 只有「预检放行而闸仍拒」(容量读口缺失 / 两处读数不同步)才仍会记违规,那一支由 FND291-7 / FND291-8 钉住。
 *
 * 没覆盖的:并发交差(两条连接同时交)、真 WS、真浏览器、AI 对话分支(`WS-FND-196`)、野怪掉落 / 合成这些材料来源;
 * 差事账本是进程内 Map、没有落库路径(`npc_talk.ts` 里没有任何持久化调用),所以「写库失败」这一类不存在,无从测。
 *
 * 运行:`node tests/WS-FND-283-npc-bagfull.test.ts`
 */
import { eq, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import type { WorldSaveHost } from '../server/src/net/room.ts';
import { fixedClock, parseItemSourceToken } from '../server/src/net/anticheat.ts';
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

/* 时钟注入 `fixedClock`:悬赏泵(`bounty_pump.ts`)按墙钟在第一个世界帧提一张悬赏,并从居民库存里托管报酬;
   提案的随机流里掺了 `floor(nowMs / 120s)`,墙钟不同抽到的居民 / 物品就不同 ⇒ 播下的居民库存会在不同的运行里被拿走 0~2 件
   (首跑读到 130×5、加压下读到 130×6、安静时 130×7,实测)。时钟钉死 + 播种前先过一帧 = 泵的首拍在空库上跑完,之后再也不到点。 */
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
/* 给居民播一份非空库存:空库存「不动」是恒真,非空的逐字相等才有牙。
   播种前先过一帧:悬赏泵的首拍(`lastProposeMs` 初值 −∞ ⇒ 首帧必提一张)在空库上跑完,之后 120 秒内不再到点。 */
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

const CAP = rt.carryCapacityOf('p283_not_in_room'); /* 不在房间里的 id ⇒ 回落到 1 级口径 */

/** 把活居民的差事谢礼件数改成 `rewardCount` 跑 `fn`,无论成败都还原名册。 */
function withReward<T>(rewardCount: number, fn: () => T): T {
  setActiveNpcs(roster.map((n) => (n.id === base!.id ? { ...base!, quest: { ...baseQuest!, rewardCount } } : n)));
  try { return fn(); } finally { setActiveNpcs(roster); }
}

/** 把容量口径(`carrySlotsOf`)换成 `slots` 格跑 `fn`,与 `WS-FND-273` 同写法(代理转给真世界,只换这一个口)。 */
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
    const src = `t:b${grantSeq}`;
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

/** 差事账本里这位玩家的这一条差事。 */
const ledgerOf = (uid: string): string | undefined => npcTalkLedgerOf(roomId, uid).quests[QUEST_ID];

/** 房间违规流水里这位玩家的条目(`权重|详情`):每条带 `playerId`,按它过滤。 */
const violationsOf = (uid: string): string[] =>
  rt.ac.violations().filter((v) => v.playerId === uid).map((v) => `${v.weight}|${v.detail}`);
const kicked = (uid: string): boolean => rt.ac.kickedPlayers().includes(uid);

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

/** 坐下一位新玩家:清掉起始背包 → 站到居民旁接下差事 → 按 `held` 发料。 */
function seat(name: string, held: Items): string {
  const uid = `p283_${name}`;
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

test('FND283-1 前置:炼金师差事 116×2 换 130×2、一级容量 160、调低到 7 格 = 140、居民库存已播种且非空(夹具的数是对的)', () => {
  eq([QUEST_ID, NEED, NEEDN, PAY, baseQuest.rewardCount], ['quest_feed_furnace', 116, 2, 130, 2], '差事数据口径');
  eq(CAP, 160, '一级容量 = 8 格 × 20 件');
  scenario('pre', { [FILL]: 10 }, (uid) => {
    eq(rt.carryCapacityOf(uid), 160, '在房间里的 1 级玩家容量');
    eq(withSlots(LOW_SLOTS, () => rt.carryCapacityOf(uid)), 140, '换口后容量 = 7 × 20');
    eq(rt.carryCapacityOf(uid), 160, '换口还原');
  });
  eq(residentNow(), [{ itemId: 116, count: 3 }, { itemId: 130, count: 7 }], '居民库存播种读回');
});

test('FND283-2 恰好放得下:交差前 CAP−3 件、净 +3 ⇒ 交差后恰好 = 容量,成功、封账、背包逐 itemId 精确、无违规', () => {
  withReward(REWARD, () => scenario('fits', heldFit, (uid) => {
    eq(total(snap(uid)), CAP - 3, '前置:交差前 CAP−3 件');
    rt.step(null);
    const out = talk(uid);
    eq(receipt(out), {
      ok: true, kind: 'OK', questStatus: 'accepted', questNow: 'completed', have: NEEDN,
      turnedIn: true, rewardItemId: PAY, rewardCount: REWARD, note: undefined,
    }, '回执:交差成功');
    eq(snap(uid), { [FILL]: CAP - 3 - NEEDN, [PAY]: REWARD }, '背包:材料扣净、谢礼进包,填充物一件不动');
    eq(total(snap(uid)), CAP, '交差后恰好 = 容量');
    eq(ledgerOf(uid), 'completed', '账本封账');
    eq(violationsOf(uid), [], '放得下 ⇒ 没有任何违规');
    eq(tokensOf(uid), ['130/quest-reward'], '发奖凭证留在名下(已用掉),用途是 quest-reward');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  }));
});

test('FND283-3 差一格放不下:交差前 CAP−2 件 ⇒ 整批被拒、材料逐 itemId 原样在包里、不封账、不发奖、回执 note、一条 OVERFLOW 违规、发奖凭证被撤(名下不留任何令牌)', () => {
  withReward(REWARD, () => scenario('over', heldOver, (uid) => {
    const before = snap(uid);
    eq(total(before), CAP - 2, '前置:交差前 CAP−2 件');
    rt.step(null);
    const out = talk(uid);
    eq(receipt(out), REFUSED, '回执:ok 仍是 true,但没交成(turnedIn / 发奖字段都缺席),note 是「先腾点地方」');
    eq(snap(uid), before, '背包逐 itemId 逐数量与交差前相等(整批没落账,材料根本没动)');
    eq(ledgerOf(uid), 'accepted', '差事不封账');
    eq(violationsOf(uid), [], '整批净变化 −2 + 5 = +3 ⇒ 持有 CAP−2 件时总量 CAP+1 超容量:WS-FND-291 起交差前先预检,放不下不进反作弊闸 ⇒ 零违规(旧期望:恰一条 5 分违规 = 整批被闸拒绝的记账;闸仍在,「预检放行而闸拒」的回落分支由 FND291-7 钉)');
    eq(tokensOf(uid), [], '发奖凭证已撤,名下不留未用的令牌(修前还留着一张已用掉的退料凭证,现在没有退料这一步)');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  }));
});

test('FND283-4 腾出空间再交差:成功、封账、谢礼只发一次;封账后空手 / 带够材料再交都不再扣不再发', () => {
  withReward(REWARD, () => scenario('free', heldOver, (uid) => {
    rt.step(null);
    eq(receipt(talk(uid)), REFUSED, '第 1 次:满包被拒');
    eq(snap(uid), { [FILL]: CAP - 2 - NEEDN, [NEED]: NEEDN }, '第 1 次之后背包原样');

    take(uid, FILL, 1);
    eq(total(snap(uid)), CAP - 3, '腾出 1 件:总量回到恰好放得下的那档');
    rt.step(null);
    const done = talk(uid);
    eq(receipt(done), {
      ok: true, kind: 'OK', questStatus: 'accepted', questNow: 'completed', have: NEEDN,
      turnedIn: true, rewardItemId: PAY, rewardCount: REWARD, note: undefined,
    }, '第 2 次:腾出后交差成功');
    eq(snap(uid), { [FILL]: CAP - 3 - NEEDN, [PAY]: REWARD }, '第 2 次之后:材料扣净、谢礼一份');
    eq(ledgerOf(uid), 'completed', '封账');

    rt.step(null);
    const sealedEmpty = talk(uid);
    eq(receipt(sealedEmpty), {
      ok: true, kind: 'OK', questStatus: 'completed', questNow: 'completed', have: 0,
      turnedIn: undefined, rewardItemId: undefined, rewardCount: undefined, note: undefined,
    }, '第 3 次:封账后空手再交,什么也不发');
    eq(snap(uid), { [FILL]: CAP - 3 - NEEDN, [PAY]: REWARD }, '第 3 次背包不动');

    take(uid, FILL, NEEDN);
    give(uid, NEED, NEEDN);
    const beforeAgain = snap(uid);
    eq(beforeAgain, { [FILL]: CAP - 3 - 2 * NEEDN, [PAY]: REWARD, [NEED]: NEEDN }, '带够材料重来的前置');
    rt.step(null);
    const sealedFull = talk(uid);
    eq(receipt(sealedFull), {
      ok: true, kind: 'OK', questStatus: 'completed', questNow: 'completed', have: NEEDN,
      turnedIn: undefined, rewardItemId: undefined, rewardCount: undefined, note: undefined,
    }, '第 4 次:曾被拒过的差事,封账后带够材料再交也不再领');
    eq(snap(uid), beforeAgain, '第 4 次背包不动(不扣料、不发奖)');
    eq(violationsOf(uid), [], '全程零违规(旧期望:只有第 1 次那一条 = 整批被闸拒绝的记账;WS-FND-291 起放不下在预检处就被拦下,不进闸)');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  }));
});

test('FND283-5 对账守恒:整段脚本里「背包末态 = 初态 − 取走 + 补发 − 交上去的 + 报酬发放量」逐 itemId 成立,发放量取自回执、只发一次', () => {
  withReward(REWARD, () => scenario('ledger', heldOver, (uid) => {
    const initial = snap(uid);
    const taken: Items = {};
    const given: Items = {};
    const takeT = (id: number, n: number): void => { take(uid, id, n); taken[id] = (taken[id] ?? 0) + n; };
    const giveT = (id: number, n: number): void => { give(uid, id, n); given[id] = (given[id] ?? 0) + n; };
    const receipts: Out[] = [];
    const go = (step: boolean): void => { if (step) rt.step(null); receipts.push(talk(uid)); };

    go(true); go(false); go(true); /* 满包 3 次(第 2 次与第 1 次同帧) */
    takeT(FILL, 1);
    go(true);                      /* 腾出后成功 */
    go(true);                      /* 封账后空手 */
    takeT(FILL, NEEDN); giveT(NEED, NEEDN);
    go(true);                      /* 封账后带够材料 */

    const turnIns = receipts.filter((o) => o.effect?.turnedIn === true).length;
    const paid = receipts.reduce((s, o) => s + (o.effect?.rewardItemId === PAY ? Number(o.effect.rewardCount) : 0), 0);
    eq(turnIns, 1, '6 次搭话里只有 1 次真交了差');
    eq(paid, REWARD, '报酬发放总量 = 1 份谢礼');

    const expected: Items = { ...initial };
    for (const [k, v] of Object.entries(taken)) expected[Number(k)] = (expected[Number(k)] ?? 0) - v;
    for (const [k, v] of Object.entries(given)) expected[Number(k)] = (expected[Number(k)] ?? 0) + v;
    expected[NEED] = (expected[NEED] ?? 0) - turnIns * NEEDN;
    expected[PAY] = (expected[PAY] ?? 0) + paid;
    eq(snap(uid), norm(expected), '背包末态按 itemId 对账');
    eq(snap(uid), { [FILL]: CAP - 2 - NEEDN - 1 - NEEDN, [PAY]: REWARD, [NEED]: NEEDN }, '同一份末态写成精确数');
    eq(total(snap(uid)), total(initial) - 1 - NEEDN + NEEDN + (REWARD - NEEDN), '总量对账:初态 − 取走 + 补发 + 谢礼净增');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  }));
});

test('FND283-6 连续交差:隔帧 3 次 / 同帧 3 次,每次都原样被拒,不重复扣、不凭空多料、不封账;WS-FND-291 起零违规、kicked 恒不置位(旧期望:违规逐次 +1,第 3 次累计 15 分越过踢线 = 登记的现状)', () => {
  withReward(REWARD, () => {
    scenario('seq', heldOver, (uid) => {
      const before = snap(uid);
      for (let i = 1; i <= 3; i++) {
        rt.step(null);
        eq(receipt(talk(uid)), REFUSED, `隔帧第 ${i} 次回执`);
        eq(snap(uid), before, `隔帧第 ${i} 次背包原样`);
        eq(ledgerOf(uid), 'accepted', `隔帧第 ${i} 次不封账`);
        eq(violationsOf(uid), [], `隔帧第 ${i} 次违规 0 条(旧期望:累计 ${i} 条;WS-FND-291 起放不下在预检处被拦,不进闸)`);
        eq(kicked(uid), false, `隔帧第 ${i} 次后 kicked 位恒未置(旧期望:i >= 3 即第 3 次 5 × 3 = 15 ≥ 12 越线)`);
      }
    });
    scenario('same', heldOver, (uid) => {
      const before = snap(uid);
      rt.step(null);
      for (let i = 1; i <= 3; i++) {
        eq(receipt(talk(uid)), REFUSED, `同帧第 ${i} 次回执`);
        eq(snap(uid), before, `同帧第 ${i} 次背包原样`);
        eq(ledgerOf(uid), 'accepted', `同帧第 ${i} 次不封账`);
        eq(violationsOf(uid), [], `同帧第 ${i} 次违规 0 条(旧期望:累计 ${i} 条;WS-FND-291 起放不下在预检处被拦,不进闸)`);
        eq(kicked(uid), false, `同帧第 ${i} 次后 kicked 位恒未置(旧期望:i >= 3 越线)`);
      }
    });
  });
});

test('FND283-7 居民库存:交差路径的分支(放不下 / 腾出后成功 / 封账后 / 持有量已超容量被拒 ×2)走完,居民库存逐字等于播下的那份', () => {
  withReward(REWARD, () => scenario('res', heldOver, (uid) => {
    eq(residentNow(), RESIDENT_SEED, '前置');
    rt.step(null); talk(uid);
    eq(residentNow(), RESIDENT_SEED, '放不下被拒之后');
    take(uid, FILL, 1);
    rt.step(null); talk(uid);
    eq(residentNow(), RESIDENT_SEED, '成功交差之后');
    rt.step(null); talk(uid);
    eq(residentNow(), RESIDENT_SEED, '封账后再交之后');
  }));
  scenario('res_spend', { [FILL]: CAP - NEEDN, [NEED]: NEEDN }, (uid) => {
    withSlots(LOW_SLOTS, () => { rt.step(null); talk(uid); });
    eq(residentNow(), RESIDENT_SEED, '持有 160、容量 140 被拒之后');
  });
  scenario('res_refund', { [FILL]: 139, [NEED]: NEEDN }, (uid) => {
    withSlots(LOW_SLOTS, () => { rt.step(null); talk(uid); });
    eq(residentNow(), RESIDENT_SEED, '持有 141、容量 140 被拒之后');
  });
});

test('FND283-8 持有量已超容量(净变化 0):持有 160 件、容量调到 140 ⇒ 整批被拒,背包 / 账本不动、不发奖、回执有 note、一条违规', () => {
  scenario('spend', { [FILL]: CAP - NEEDN, [NEED]: NEEDN }, (uid) => {
    const before = snap(uid);
    eq(total(before), CAP, '前置:恰好满包');
    const out = withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); });
    const r = receipt(out);
    eq([r.ok, r.questStatus, r.questNow, r.turnedIn, r.rewardItemId, r.rewardCount, r.note], [true, 'accepted', 'accepted', undefined, undefined, undefined, MSG_FULL], '回执:没交成、没发奖、note 说「先腾点地方」(修前这一档没有 note:扣料就被拒时静默)');
    eq(snap(uid), before, '背包原样(整批被拒,材料没动)');
    eq(ledgerOf(uid), 'accepted', '账本不动');
    eq(violationsOf(uid), [], '整批净变化 −2 + 2 = 0 ⇒ 总量仍 160 > 140:WS-FND-291 起预检在闸前拦下,零违规(旧期望:一条 `5|[ITEM_OVERFLOW] 容量溢出 — 总量 160 超容量 140` = 整批被闸拒绝的记账)');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  });
});

test('FND283-9 持有量超容量 1 件(修前为红 = 材料被吞):持有 141 件、容量调到 140 ⇒ 应有行为是材料仍在包里、账本不动、不发奖', () => {
  scenario('refund', { [FILL]: 139, [NEED]: NEEDN }, (uid) => {
    const before = snap(uid);
    eq(total(before), 141, '前置:持有量 141 > 容量 140(容量被调低之后才会有)');
    const out = withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); });
    const r = receipt(out);
    const bad: string[] = [];
    if (r.turnedIn !== undefined || r.rewardItemId !== undefined) bad.push('放不下谢礼却报了发奖');
    if (ledgerOf(uid) !== 'accepted') bad.push(`账本=${String(ledgerOf(uid))},应仍是 accepted`);
    if (JSON.stringify(snap(uid)) !== JSON.stringify(before)) {
      bad.push(`材料没有退回:${JSON.stringify(before)} → ${JSON.stringify(snap(uid))}(回执 note=${String(r.note)})`);
    }
    eq(bad, [], '退料被容量闸拒时,不得把交上去的材料吞掉');
  });
});

test('FND283-10 持有量超容量 1 件的其余登记(与 FND283-9 同场景):整批被拒 ⇒ 材料仍在包里、一条 OVERFLOW 违规、凭证已撤、账本不动;再搭话原样再拒(违规逐次 +1)、不吞材料、不发奖', () => {
  scenario('over_by_one', { [FILL]: 139, [NEED]: NEEDN }, (uid) => {
    const held = { [FILL]: 139, [NEED]: NEEDN };
    const out = withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); });
    eq(receipt(out), REFUSED, '回执:没交成,note 说「先腾点地方」');
    eq(snap(uid), held, '背包:116 仍在,谢礼没进');
    eq(ledgerOf(uid), 'accepted', '账本不动');
    eq(tokensOf(uid), [], '谢礼凭证已撤,名下不留未用的令牌');
    eq(violationsOf(uid), [], '整批净变化 −2 + 2 = 0 ⇒ 总量仍 141 > 140:WS-FND-291 起预检在闸前拦下,零违规(旧期望:恰一条 `5|[ITEM_OVERFLOW] 容量溢出 — 总量 141 超容量 140` = 整批被闸拒绝的记账;再旧的是发奖、退料各被拒一次 = 两条)');
    const again = withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); });
    eq(receipt(again), REFUSED, '再搭话:材料还在,照样是「放不下」');
    eq(snap(uid), held, '再搭话背包不动(修前材料已被吞,这一次回执是 have=0 的「不够」)');
    eq(violationsOf(uid), [], '再拒一次 ⇒ 仍零违规(旧期望:[OVER_141, OVER_141] = 违规逐次 +1;WS-FND-291 起放不下在预检处被拦,不进闸)');
    eq(residentNow(), RESIDENT_SEED, '居民库存不动');
  });
});

test('FND283-11 净变化 ≤ 0 的交差照样放行(整批按净变化判,不要求谢礼单独有空位):谢礼 = 材料 = 2 且满包 ⇒ 成功;谢礼 1 < 材料 2 且满包 ⇒ 成功;容量调到 140、持有 141、谢礼 1(净 −1 落回 140 以内)⇒ 成功', () => {
  const okReceipt = (rewardCount: number): Record<string, unknown> => ({
    ok: true, kind: 'OK', questStatus: 'accepted', questNow: 'completed', have: NEEDN,
    turnedIn: true, rewardItemId: PAY, rewardCount, note: undefined,
  });
  withReward(2, () => scenario('net0', { [FILL]: CAP - NEEDN, [NEED]: NEEDN }, (uid) => {
    eq(total(snap(uid)), CAP, '前置:恰好满包');
    rt.step(null);
    eq(receipt(talk(uid)), okReceipt(2), '净 0:回执成功');
    eq(snap(uid), { [FILL]: CAP - NEEDN, [PAY]: 2 }, '净 0:材料换谢礼,总量仍 = 容量');
    eq(ledgerOf(uid), 'completed', '净 0:封账');
    eq(violationsOf(uid), [], '净 0:无违规');
    eq(tokensOf(uid), ['130/quest-reward'], '净 0:谢礼凭证留在名下(已用掉)');
    eq(residentNow(), RESIDENT_SEED, '净 0:居民库存不动');
  }));
  withReward(1, () => scenario('net_neg', { [FILL]: CAP - NEEDN, [NEED]: NEEDN }, (uid) => {
    rt.step(null);
    eq(receipt(talk(uid)), okReceipt(1), '净 −1:回执成功');
    eq(snap(uid), { [FILL]: CAP - NEEDN, [PAY]: 1 }, '净 −1:总量比容量少 1');
    eq(ledgerOf(uid), 'completed', '净 −1:封账');
    eq(violationsOf(uid), [], '净 −1:无违规');
  }));
  withReward(1, () => scenario('net_neg_low', { [FILL]: 139, [NEED]: NEEDN }, (uid) => {
    eq(total(snap(uid)), 141, '前置:持有 141 > 容量 140');
    const out = withSlots(LOW_SLOTS, () => { rt.step(null); return talk(uid); });
    eq(receipt(out), okReceipt(1), '容量 140、持有 141、净 −1 ⇒ 交差后 140 恰好放得下:成功');
    eq(snap(uid), { [FILL]: 139, [PAY]: 1 }, '交差后恰好 = 容量 140');
    eq(ledgerOf(uid), 'completed', '封账');
    eq(violationsOf(uid), [], '无违规(整批只看净变化,不看交差前已超出的那 1 件)');
  }));
});

report('WS-FND-283');
