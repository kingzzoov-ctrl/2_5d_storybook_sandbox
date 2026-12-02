/**
 * WS-FND-273 · 悬赏板 TURN_IN 三方守恒(真板 + 真居民库 + 真玩家背包适配器)。
 *
 * 守的是「物品只在 居民库存 ↔ 托管 ↔ 玩家背包 三处之间流动,同一种物品的三处合计在任何一步之后都不变」:
 *  1 完整链路 发布 → 接取 → 交付,逐 itemId 对账三方总量,且玩家得到报酬、居民得到交付物;
 *  2 发布即锁定(居民库存立刻少了、托管里有);
 *  3 交付不足 / 背包放不下 / 发奖被拒 / 替别人交付 ⇒ 被拒或回滚,三方账逐项不动;
 *  4 到期退款(POSTED 与已接未交)总量守恒;
 *  5 重复交付 / 重复接取不会凭空多出物品。
 *
 * ## 为什么要有这份判据(它补的是哪块空白)
 * `WS-FND-266` 的板是判据内桩,只能证明动作处理器「调用板端口的方式与回执翻译」;`WS-FND-271` 只对拍 LIST 拍平键。
 * 2026-12-02 的真浏览器取证手工对过一次守恒(玩家背包差 `{112:+1, 102:-2}`,发布者库存多 `102×2`),但没有写成判据。
 * 这里用**真** `createBountyBoard` + `createMemoryLivingWorldStore` + 真 `RoomRuntime` 背包(走生产同一条
 * `grantItemSource` → `applyInventory` 路径),并且 ACCEPT / TURN_IN 走**真动作处理器**(`rt.dispatchAction`),
 * 这样 `inventoryPortOf` 的令牌铸造 / 撤销、容量预检也被一并覆盖。
 *
 * ## 对账口径
 * `books()` 同时读三处:玩家按件权威账(`authoritativeItemCount`)、全部居民库存、全部未结托管(按任务行取)。
 * 「账不动」= 三处各自逐 itemId 相等,而不只是总量相等(总量相等可能是一处多一处少)。
 *
 * ## 板的接线
 * 与 `WS-FND-266` 的 `realRoom` 同一个做法:宿主用 Proxy 包一层,只补「悬赏板口 / 居民位置口 / 等级口」,
 * 其余(玩家权威位置、容量档案)原样转给真世界;区别只有板口换成了真板。
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import type { ActionOutcome, WorldSaveHost } from '../server/src/net/room.ts';
import { parseItemSourceToken } from '../server/src/net/anticheat.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { BountyBoardPort } from '../server/src/npc/bounty_port.ts';
import type { ItemStack, LivingWorldStore, NpcRow, QuestObjective } from '../server/src/npc/livingworld_types.ts';
import { createBountyBoard } from '../server/src/quests/bounty_board.ts';
import { expireDue, postQuest } from '../server/src/quests/dynamic_quest.ts';
import type { QuestProposal } from '../server/src/quests/dynamic_quest.ts';

const ME = 'p1';
const SAGE = 'npc_sage';
const OTHER = 'npc_other';
const NOW = 1_000_000;
const HOUR = 3_600_000;
/** 交付物:绯樱原木(value 22,采集类);报酬:黄铜矿石(value 25)。与 2026-12-02 取证同一对物品。 */
const WANT = 102;
const PAY = 112;
const LOG = 101; // 与悬赏无关的杂物:证明无关物品也不动
const STONE = 106; // 把背包填到指定件数

const s = (itemId: number, count = 1): ItemStack => ({ itemId, count });
const del = (itemId: number, count: number): QuestObjective => ({ type: 'DELIVER_ITEM', itemId, count });

/* ═══════════════ 三方账 ═══════════════ */

type Ledger = Record<number, number>;
interface Books { player: Ledger; npc: Ledger; escrow: Ledger }

function add(l: Ledger, itemId: number, n: number): void {
  l[itemId] = (l[itemId] ?? 0) + n;
}

/** 规范化成「id:件数」升序串:`eq` 对字符串给出可读的失败信息,且 0 件与缺项视为同一回事。 */
function norm(l: Ledger): string {
  return Object.entries(l)
    .filter(([, n]) => n !== 0)
    .map(([id, n]) => `${id}:${n}`)
    .sort((a, b) => Number(a.split(':')[0]) - Number(b.split(':')[0]))
    .join(' ');
}

function totals(b: Books): Ledger {
  const t: Ledger = {};
  for (const l of [b.player, b.npc, b.escrow]) for (const [id, n] of Object.entries(l)) add(t, Number(id), n);
  return t;
}

/** 逐项相等:三处各自相等,而不只是合计相等。 */
function eqBooks(actual: Books, expected: Books, msg: string): void {
  eq(norm(actual.player), norm(expected.player), `${msg} —— 玩家背包`);
  eq(norm(actual.npc), norm(expected.npc), `${msg} —— 居民库存`);
  eq(norm(actual.escrow), norm(expected.escrow), `${msg} —— 托管`);
  eq(norm(totals(actual)), norm(totals(expected)), `${msg} —— 三方合计`);
}

/* ═══════════════ 真房间 ═══════════════ */

interface Rig {
  rt: ReturnType<typeof assemble>['runtime'];
  store: LivingWorldStore;
  board: BountyBoardPort;
  roomId: string;
  /** 板的时钟(毫秒);到期判据拨它。 */
  clock: { now: number };
  /** 居民的权威位置;替别人交付的判据移动它们。 */
  npcs: { id: string; x: number; y: number }[];
}

let seq = 0;

function npcRow(npcId: string, roomId: string): NpcRow {
  return {
    npcId, roomId, name: npcId, stage: 'ADULT', level: 20, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

/**
 * 起一个真房间:房主 ME、按 `bag` 往真按件账里塞东西(走生产同一条路:先登记凭证再 applyInventory,与 `WS-FND-266`
 * 的 `realRoom` 同一写法),居民库是真内存库、板是真板;SAGE 站在玩家旁边,OTHER 在 20 格外。
 */
function rig(tag: string, opt: { bag?: readonly ItemStack[]; stock?: Record<string, readonly ItemStack[]> } = {}): Rig {
  seq += 1;
  const roomId = `r_bounty273_${tag}_${seq}`;
  const a = assemble({ roomId, ownerId: ME, clock: { nowMs: () => 0 }, sizeCells: 32, mobs: false, rng: mulberry32(273) });
  const rt = a.runtime;
  rt.join({ userId: ME });
  /* `join` 会发一份起始背包 ⇒ 本判据要的是空手起点(清账走负 delta,不需要凭证)。 */
  const clear = rt.authoritativeItemIds(ME)
    .map((itemId) => ({ itemId, delta: -rt.authoritativeItemCount(ME, itemId) }))
    .filter((op) => op.delta !== 0);
  if (clear.length > 0) ok(rt.applyInventory(ME, { ops: clear }).allowed, '前置:清空起始背包必须放行');
  const sim = a.host as unknown as {
    addPlayer(id: string, x: number, y: number): void;
    playerPosition(id: string): { x: number; y: number } | null;
  };
  sim.addPlayer(ME, 4.5, 4.5);
  const at = sim.playerPosition(ME);
  if (at === null) throw new Error('前置:真世界里要有该玩家的权威位置');
  let n = 0;
  for (const st of opt.bag ?? []) {
    for (let left = st.count; left > 0; left -= 10) {
      const chunk = Math.min(10, left);
      n += 1;
      const src = `seed:${st.itemId}:${chunk}:${seq}:${n}`;
      rt.grantItemSource(ME, src);
      ok(rt.applyInventory(ME, { ops: [{ itemId: st.itemId, delta: chunk, source: src }] }).allowed,
        `前置:应能塞进 ${chunk} 件 ${st.itemId}`);
    }
  }

  const store = createMemoryLivingWorldStore();
  for (const id of [SAGE, OTHER]) {
    store.upsertNpc(npcRow(id, roomId));
    for (const st of opt.stock?.[id] ?? []) store.adjustNpcItem(id, st.itemId, st.count);
  }
  const clock = { now: NOW };
  const board = createBountyBoard(store, roomId);
  const npcs = [{ id: SAGE, x: at.x, y: at.y }, { id: OTHER, x: at.x + 20, y: at.y }];
  const over: Record<string, unknown> = {
    bountyBoardPort: () => ({ board, nowMs: () => clock.now }),
    levelOf: () => 1,
    npcWirePositions: () => npcs,
    npcNearestWire: (x: number, y: number, radius: number) => {
      let best: { id: string; x: number; y: number } | null = null;
      let bestD = Infinity;
      for (const p of npcs) {
        const d = Math.hypot(x - p.x, y - p.y);
        if (d <= radius && d < bestD) { best = p; bestD = d; }
      }
      return best;
    },
    npcEngage: () => true,
  };
  const real = a.host as unknown as WorldSaveHost;
  rt.worldSaveHost = new Proxy(real, {
    get(target, key): unknown {
      if (typeof key === 'string' && key in over) return over[key];
      const v: unknown = Reflect.get(target, key, target);
      return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v;
    },
  });
  return { rt, store, board, roomId, clock, npcs };
}

function books(r: Rig): Books {
  const player: Ledger = {};
  for (const id of r.rt.authoritativeItemIds(ME)) {
    const n = r.rt.authoritativeItemCount(ME, id);
    if (n > 0) add(player, id, n);
  }
  const npc: Ledger = {};
  for (const row of r.store.listNpcs(r.roomId)) for (const st of r.store.npcItems(row.npcId)) add(npc, st.itemId, st.count);
  const escrow: Ledger = {};
  for (const q of r.store.listQuests(r.roomId)) {
    const e = r.store.getEscrowByQuest(q.questId);
    if (e !== null) for (const st of e.items) add(escrow, st.itemId, st.count);
  }
  return { player, npc, escrow };
}

/** 走真 `postQuest` 发布一张单(居民库存 → 托管);默认:SAGE 要 2 件 WANT,报酬 1 件 PAY。 */
function post(r: Rig, over: Partial<QuestProposal> = {}): string {
  const res = postQuest(r.store, {
    issuerNpcId: SAGE,
    category: 'GATHER_DELIVER',
    objectives: [del(WANT, 2)],
    rewards: { gold: 0, items: [s(PAY, 1)], xp: 0, affinity: 0, grants: [] },
    minPlayerLevel: 1,
    expiresAt: r.clock.now + HOUR,
    ...over,
  }, r.clock.now);
  if (!res.ok) throw new Error(`夹具:发布失败 ${JSON.stringify(res)}`);
  return res.quest.questId;
}

/** 走真动作处理器(`dispatchAction` → `actionContextFor` → `bountyBoard`)。 */
function act(r: Rig, op: 'LIST' | 'ACCEPT' | 'TURN_IN', questId?: string): ActionOutcome {
  return r.rt.dispatchAction(ME, RoomAction.BOUNTY_BOARD, questId === undefined ? { op } : { op, questId });
}

const STOCK = { [SAGE]: [s(PAY, 5), s(LOG, 2)], [OTHER]: [s(WANT, 3)] };

/* ═══════════════ 判据 ═══════════════ */

test('FND273-1 完整守恒:发布 → 接取 → 交付(全走真动作处理器),三方每种物品总量前后相等,玩家得到报酬、居民得到交付物', () => {
  const r = rig('full', { bag: [s(WANT, 3), s(LOG, 1)], stock: STOCK });
  const before = books(r);
  eq(norm(before.player), `${LOG}:1 ${WANT}:3`, '前置:玩家起始背包');
  eq(norm(before.npc), `${LOG}:2 ${WANT}:3 ${PAY}:5`, '前置:居民起始库存');
  eq(norm(before.escrow), '', '前置:发布前没有托管');

  const q = post(r);
  const acc = act(r, 'ACCEPT', q);
  eq(acc.ok, true, `接取应成功:${JSON.stringify(acc)}`);
  const out = act(r, 'TURN_IN', q);
  eq(out.ok, true, `交付应成功:${JSON.stringify(out)}`);

  const after = books(r);
  eq(norm(totals(after)), norm(totals(before)), '三方合计:每种物品交付前后总量必须相等(物品不许凭空多出或消失)');
  eq(norm(after.player), `${LOG}:1 ${WANT}:1 ${PAY}:1`, '玩家最终:交出 2 件交付物、得到 1 件报酬、杂物不动');
  eq(norm(after.npc), `${LOG}:2 ${WANT}:5 ${PAY}:4`, '居民最终:多了 2 件交付物,报酬已从库存扣出,别的居民与杂物不动');
  eq(norm(after.escrow), '', '交付后托管必须清空(终态任务没有托管)');
  eq(r.store.getQuest(q)?.status, 'SETTLED', '交付后任务是 SETTLED');
});

test('FND273-2 发布即锁定:发布后居民库存立刻少了报酬物品、托管里有;居民库存 + 托管 = 发布前居民库存;玩家背包分毫不动', () => {
  const r = rig('lock', { bag: [s(LOG, 1)], stock: STOCK });
  const before = books(r);
  const q = post(r);
  const after = books(r);
  eq(norm(after.npc), `${LOG}:2 ${WANT}:3 ${PAY}:4`, '发布后居民库存立刻少了 1 件报酬物品(发布即锁定)');
  eq(norm(after.escrow), `${PAY}:1`, '托管里恰好是那 1 件报酬物品');
  const sum: Ledger = {};
  for (const l of [after.npc, after.escrow]) for (const [id, n] of Object.entries(l)) add(sum, Number(id), n);
  eq(norm(sum), norm(before.npc), '居民库存 + 托管 = 发布前居民库存(逐 itemId)');
  eq(norm(after.player), norm(before.player), '发布不碰玩家背包');
  eq(r.store.getQuest(q)?.status, 'POSTED', '发布后任务是 POSTED');
  eq(r.store.getEscrowByQuest(q)?.npcId, SAGE, '托管记在发布者名下');
});

/** 失败回执的 reason(成功回执没有它 ⇒ 空串)。 */
const reasonOf = (o: ActionOutcome): string => (o.ok ? '' : String(o.reason ?? ''));

test('FND273-3 交付不足被拒:玩家材料不够 ⇒ BOUNTY_MISSING_DELIVERY,三方账逐项不动,任务仍是已接、托管仍在', () => {
  const r = rig('short', { bag: [s(WANT, 1), s(LOG, 1)], stock: STOCK });
  const q = post(r);
  eq(act(r, 'ACCEPT', q).ok, true, '夹具:接取应成功');
  const before = books(r);
  const out = act(r, 'TURN_IN', q);
  eq(out.ok, false, `只有 1 件、要 2 件 ⇒ 必须拒绝:${JSON.stringify(out)}`);
  eq(reasonOf(out), 'BOUNTY_MISSING_DELIVERY', '拒绝码必须是「交付物不够」,而不是别的原因蒙混过去');
  eqBooks(books(r), before, '交付不足被拒后账不动');
  eq(r.store.getQuest(q)?.status, 'ACCEPTED', '被拒 ⇒ 任务仍是已接');
  eq(norm(books(r).escrow), `${PAY}:1`, '被拒 ⇒ 托管仍锁着那 1 件报酬');
});

test('FND273-4 背包放不下:包被真 applyInventory 塞到容量上限 ⇒ BOUNTY_INVENTORY_FULL,交付物仍在包里,三方账逐项不动;差 1 件满时(= 容量)放行', () => {
  const cap = rig('capprobe').rt.carryCapacityOf(ME);
  ok(cap >= 4, `前置:容量口径要能放下 2 件交付物 + 填充(实测 ${cap})`);

  /* 现有 = cap,交付 2 件后报酬 1 件:预检按「现有 + 奖励 ≤ 容量」判,cap + 1 > cap ⇒ 拒。 */
  const full = rig('full', { bag: [s(WANT, 2), s(STONE, cap - 2)], stock: STOCK });
  eq(full.rt.authoritativeItemTotal(ME), cap, '前置:背包已被真 applyInventory 塞到容量上限');
  const q = post(full);
  eq(act(full, 'ACCEPT', q).ok, true, '夹具:接取应成功');
  const before = books(full);
  const out = act(full, 'TURN_IN', q);
  eq(out.ok, false, `包满 ⇒ 必须拒绝:${JSON.stringify(out)}`);
  eq(reasonOf(out), 'BOUNTY_INVENTORY_FULL', '拒绝码必须是「背包放不下」(预检拦下,而不是动手后才炸)');
  eqBooks(books(full), before, '包满被拒后账不动(收走的交付物必须还在包里,报酬仍在托管)');
  eq(full.rt.authoritativeItemCount(ME, WANT), 2, '交付物 2 件仍在玩家包里');
  eq(full.store.getQuest(q)?.status, 'ACCEPTED', '被拒 ⇒ 任务仍是已接');

  /* 边界:现有 = cap − 1,奖励 1 件 ⇒ 恰好 = cap ⇒ 放行(钉住 ≤ 而不是 <)。 */
  const edge = rig('edge', { bag: [s(WANT, 2), s(STONE, cap - 3)], stock: STOCK });
  const q2 = post(edge);
  eq(act(edge, 'ACCEPT', q2).ok, true, '夹具:接取应成功');
  const b2 = books(edge);
  const ok2 = act(edge, 'TURN_IN', q2);
  eq(ok2.ok, true, `刚好放得下应放行:${JSON.stringify(ok2)}`);
  eq(norm(totals(books(edge))), norm(totals(b2)), '放行后三方合计不变');
});

/** 令牌登记簿(`RoomRuntime.grantedSources` 是私有成员,这里按位置读它的真实内容,不另造一份)。 */
function liveTokens(r: Rig): { itemId: number; purpose: string }[] {
  const reg = (r.rt as unknown as { grantedSources: Map<string, Set<string>> }).grantedSources;
  const out: { itemId: number; purpose: string }[] = [];
  for (const src of reg.get(ME) ?? []) {
    const g = parseItemSourceToken(src);
    if (g !== null) out.push({ itemId: g.itemId, purpose: String(g.purpose) });
  }
  return out;
}

/** 让真房间的 `applyInventory` 只拒「报酬物品的正向发放」,其余一律走原实现;返回被拒次数的探针。 */
function refuseRewardGrants(r: Rig): { refused: number } {
  const orig = r.rt.applyInventory.bind(r.rt);
  const probe = { refused: 0 };
  (r.rt as unknown as { applyInventory: typeof orig }).applyInventory = (userId, input) => {
    if (!input.ops.some((op) => op.itemId === PAY && op.delta > 0)) return orig(userId, input);
    probe.refused += 1;
    return { allowed: false, rejectCode: 'OVERFLOW' } as unknown as ReturnType<typeof orig>;
  };
  return probe;
}

/** 动作层在回滚时会 `console.error` 一行;这里接住,既不污染套件输出,也能断言「确实留了日志」。 */
function quiet<T>(fn: () => T): { out: T; logs: string[] } {
  const logs: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]): void => { logs.push(a.map(String).join(' ')); };
  try { return { out: fn(), logs }; } finally { console.error = orig; }
}

test('FND273-5 发奖被拒触发回滚:inventoryPortOf.give 抛错 ⇒ 收走的交付物还回包里、托管不动、居民库存不动、报酬令牌被撤销', () => {
  const r = rig('giveboom', { bag: [s(WANT, 3), s(LOG, 1)], stock: STOCK });
  const q = post(r);
  eq(act(r, 'ACCEPT', q).ok, true, '夹具:接取应成功');
  const before = books(r);
  const probe = refuseRewardGrants(r);
  const { out, logs } = quiet(() => act(r, 'TURN_IN', q));
  eq(probe.refused, 1, '夹具:报酬发放恰好被拒 1 次(没走到发奖这一步则本判据什么都没证明)');
  eq(out.ok, false, `发奖被拒 ⇒ 交付整体失败:${JSON.stringify(out)}`);
  eq(reasonOf(out), 'BOUNTY_TURN_IN_FAILED', '内核抛错 ⇒ 动作层回 BOUNTY_TURN_IN_FAILED,异常不许漏出动作层');
  eq(logs.filter((l) => l.includes('TURN_IN 异常')).length, 1, '动作层必须留一条可追查的日志');
  eqBooks(books(r), before, '发奖被拒后三方账逐项不动(交付物已还回包里)');
  eq(r.rt.authoritativeItemCount(ME, WANT), 3, '玩家的交付物一件不少地还在包里');
  eq(r.store.getQuest(q)?.status, 'ACCEPTED', '回滚 ⇒ 任务仍是已接,不是 SETTLED');
  eq(r.store.getEscrowByQuest(q)?.npcId, SAGE, '回滚 ⇒ 托管仍在发布者名下');
  eq(liveTokens(r).filter((t) => t.itemId === PAY).length, 0, '发奖被拒 ⇒ 铸出来的报酬令牌必须撤销,不许留在登记簿里');
});

test('FND273-6 替别人交付:站在 SAGE 旁边接取 / 交付 OTHER 的单 ⇒ BOUNTY_TOO_FAR,三方账逐项不动;位置对调后同一张单放行(证明拒绝的原因是距离)', () => {
  const stock = { [SAGE]: [s(PAY, 5)], [OTHER]: [s(PAY, 5)] };
  const r = rig('far', { bag: [s(WANT, 3), s(LOG, 1)], stock });
  const q = post(r, { issuerNpcId: OTHER });
  const sage = r.npcs[0]!;
  const other = r.npcs[1]!;
  ok(Math.hypot(sage.x - other.x, sage.y - other.y) >= 20, '前置:玩家身边是 SAGE,OTHER 远在天边');

  const acc = act(r, 'ACCEPT', q);
  eq(acc.ok, false, `站在 SAGE 旁边不许接 OTHER 的单:${JSON.stringify(acc)}`);
  eq(reasonOf(acc), 'BOUNTY_TOO_FAR', '接取:最近的居民不是发布者 ⇒ BOUNTY_TOO_FAR');
  eq(r.store.getQuest(q)?.status, 'POSTED', '接取被拒 ⇒ 任务仍是 POSTED、没有接取者');

  /* 绕过动作层、直接用板端口接取,造出「已接但人在别处」的局面,专门验 TURN_IN 的判距。 */
  const direct = r.board.accept({ questId: q, playerId: ME, playerLevel: 1, nowMs: r.clock.now });
  eq(direct.ok, true, `夹具:直接用板端口接取应成功:${JSON.stringify(direct)}`);
  const before = books(r);
  const out = act(r, 'TURN_IN', q);
  eq(out.ok, false, `站在 SAGE 旁边不许替 OTHER 的单交付:${JSON.stringify(out)}`);
  eq(reasonOf(out), 'BOUNTY_TOO_FAR', '交付:最近的居民不是发布者 ⇒ BOUNTY_TOO_FAR');
  eqBooks(books(r), before, '替别人交付被拒后账不动(玩家的交付物没被收走、托管没动、居民没收到货)');
  eq(r.store.getQuest(q)?.status, 'ACCEPTED', '被拒 ⇒ 任务仍是已接');

  /* 对照组:OTHER 走到玩家身边、SAGE 走远,同一张单立刻放行 ⇒ 上面的拒绝确实来自判距。 */
  other.x = sage.x;
  other.y = sage.y;
  sage.x += 20;
  const good = act(r, 'TURN_IN', q);
  eq(good.ok, true, `发布者就在身边时同一张单应放行:${JSON.stringify(good)}`);
  eq(norm(totals(books(r))), norm(totals(before)), '对照放行后三方合计不变');
  eq(norm(books(r).player), `${LOG}:1 ${WANT}:1 ${PAY}:1`, '对照放行后玩家交出 2 件、得到 1 件报酬');
});

test('FND273-7 到期退款:POSTED 与已接未交的单到期后 expireDue 把托管退回居民库存,三方账回到发布前;边界是 nowMs >= expiresAt;重复扫不会二次退', () => {
  /* ── 7a:没人接的单 ── */
  const a = rig('expire_posted', { bag: [s(WANT, 3), s(LOG, 1)], stock: STOCK });
  const beforeA = books(a);
  const qa = post(a);
  eq(norm(books(a).escrow), `${PAY}:1`, '前置:发布后托管里有 1 件报酬');
  const early = expireDue(a.store, a.roomId, a.clock.now + HOUR - 1);
  eq(early.refunded.length + early.orphaned.length, 0, '差 1 毫秒到期:不许提前退款');
  eq(norm(books(a).escrow), `${PAY}:1`, '未到期 ⇒ 托管不动');
  const doneA = expireDue(a.store, a.roomId, a.clock.now + HOUR);
  eq(doneA.refunded.join(','), qa, '恰好到期(nowMs = expiresAt)就要退款,且只退这一张');
  eq(doneA.orphaned.length, 0, '托管存在 ⇒ 不是孤儿');
  eqBooks(books(a), beforeA, 'POSTED 单到期:托管全额退回居民库存,三方账回到发布前');
  eq(a.store.getQuest(qa)?.status, 'EXPIRED', '到期后任务是 EXPIRED');
  eq(a.store.getEscrowByQuest(qa), null, '到期后托管已删除(终态任务没有托管)');

  /* ── 7b:已接未交的单:玩家在交付之前没有损失任何东西 ── */
  const b = rig('expire_accepted', { bag: [s(WANT, 3), s(LOG, 1)], stock: STOCK });
  const beforeB = books(b);
  const qb = post(b);
  eq(act(b, 'ACCEPT', qb).ok, true, '夹具:接取应成功');
  b.clock.now += HOUR;
  const late = act(b, 'TURN_IN', qb);
  eq(late.ok, false, `到期后(尚未被 expireDue 扫到)不许交付:${JSON.stringify(late)}`);
  eq(reasonOf(late), 'BOUNTY_QUEST_EXPIRED', '到期后交付 ⇒ BOUNTY_QUEST_EXPIRED');
  eq(norm(books(b).escrow), `${PAY}:1`, '被拒 ⇒ 托管仍在,等 expireDue 来退');
  const doneB = expireDue(b.store, b.roomId, b.clock.now);
  eq(doneB.refunded.join(','), qb, '已接未交的单到期同样要退款');
  eqBooks(books(b), beforeB, '已接未交到期:托管退回居民库存,玩家交付物一件没少,三方账回到发布前');
  eq(b.store.getQuest(qb)?.status, 'EXPIRED', '到期后任务是 EXPIRED');

  /* ── 7c:幂等 + 到期后交付仍被拒 ── */
  const again = expireDue(b.store, b.roomId, b.clock.now + HOUR);
  eq(again.refunded.length + again.orphaned.length, 0, '已关闭的单不会再被扫到');
  eqBooks(books(b), beforeB, '重复 expireDue 不可能二次退还');
  const post2 = act(b, 'TURN_IN', qb);
  eq(post2.ok, false, `EXPIRED 的单不许交付:${JSON.stringify(post2)}`);
  eqBooks(books(b), beforeB, 'EXPIRED 后交付被拒,账不动');
});

test('FND273-8 重复接取 / 重复交付:同人再接 ⇒ TOO_MANY_ACTIVE、别人抢接 ⇒ ALREADY_ACCEPTED、已结算再交付 ⇒ ALREADY_SETTLED、已结算再接 ⇒ NOT_OPEN,每一步账不动,总量不变', () => {
  /* 包里放 5 件交付物:第一次交 2 件后还剩 3 件,材料足够再交一次 ⇒ 第二次被拒只可能是「单已结算」,不是「材料不够」。 */
  const r = rig('dup', { bag: [s(WANT, 5), s(LOG, 1)], stock: STOCK });
  const start = books(r);
  const q = post(r);
  eq(act(r, 'ACCEPT', q).ok, true, '夹具:第一次接取应成功');

  /* ── 重复接取 ── */
  const afterAccept = books(r);
  const again = act(r, 'ACCEPT', q);
  eq(again.ok, false, `同一个人重复接取同一张单必须拒绝:${JSON.stringify(again)}`);
  eq(reasonOf(again), 'BOUNTY_TOO_MANY_ACTIVE', '在手上限在内核之前判 ⇒ 重复接取回 TOO_MANY_ACTIVE');
  const steal = r.board.accept({ questId: q, playerId: 'p2', playerLevel: 1, nowMs: r.clock.now });
  eq(steal.ok ? 'OK' : steal.reason, 'ALREADY_ACCEPTED', '别人想抢接一张已被接取的单 ⇒ ALREADY_ACCEPTED');
  eq(r.store.getQuest(q)?.acceptedBy, ME, '被拒的接取不许改写接取者');
  eqBooks(books(r), afterAccept, '重复接取被拒后三方账逐项不动');

  /* ── 重复交付 ── */
  eq(act(r, 'TURN_IN', q).ok, true, '夹具:第一次交付应成功');
  const settled = books(r);
  eq(norm(totals(settled)), norm(totals(start)), '第一次交付后三方合计 = 发布前');
  eq(r.rt.authoritativeItemCount(ME, WANT), 3, '前置:交付物还剩 3 件,材料足够再交一次(排除「材料不够」这个干扰解释)');
  const second = act(r, 'TURN_IN', q);
  eq(second.ok, false, `同一张单交付两次,第二次必须拒绝:${JSON.stringify(second)}`);
  eq(reasonOf(second), 'BOUNTY_ALREADY_SETTLED', '第二次交付 ⇒ ALREADY_SETTLED');
  eqBooks(books(r), settled, '第二次交付被拒后三方账逐项不动(报酬不许发第二遍)');
  eq(r.rt.authoritativeItemCount(ME, PAY), 1, '报酬物品全程只发过 1 件');

  /* ── 已结算再接取 ── */
  const reAccept = act(r, 'ACCEPT', q);
  eq(reAccept.ok, false, `已结算的单不许再接:${JSON.stringify(reAccept)}`);
  eq(reasonOf(reAccept), 'BOUNTY_NOT_OPEN', '已结算再接取 ⇒ NOT_OPEN');
  eqBooks(books(r), settled, '已结算再接取被拒后账不动');
  eq(norm(totals(books(r))), norm(totals(start)), '整个重复序列走完,三方每种物品总量仍 = 发布前');
});

test('FND273-9 不是接取者不许交付:p2 接了单,ME 站在发布者身边来交 ⇒ BOUNTY_NOT_ACCEPTER,三方账逐项不动(报酬不许发给没接单的人)', () => {
  const r = rig('notaccepter', { bag: [s(WANT, 3), s(LOG, 1)], stock: STOCK });
  const q = post(r);
  const theirs = r.board.accept({ questId: q, playerId: 'p2', playerLevel: 1, nowMs: r.clock.now });
  eq(theirs.ok, true, `夹具:p2 直接用板端口接取应成功:${JSON.stringify(theirs)}`);
  const before = books(r);

  const take = act(r, 'ACCEPT', q);
  eq(take.ok, false, `已被 p2 接走的单,ME 不许再接:${JSON.stringify(take)}`);
  eq(reasonOf(take), 'BOUNTY_ALREADY_ACCEPTED', 'ME 接别人已接的单 ⇒ ALREADY_ACCEPTED');
  const out = act(r, 'TURN_IN', q);
  eq(out.ok, false, `ME 不是接取者,交付必须拒绝:${JSON.stringify(out)}`);
  eq(reasonOf(out), 'BOUNTY_NOT_ACCEPTER', '拒绝码必须是「不是接取者」,而不是别的原因蒙混过去');
  eqBooks(books(r), before, '非接取者交付被拒后账不动(ME 的交付物没被收走、报酬没发给 ME)');
  eq(r.store.getQuest(q)?.acceptedBy, 'p2', '被拒 ⇒ 接取者仍是 p2');
  eq(r.store.getQuest(q)?.status, 'ACCEPTED', '被拒 ⇒ 任务仍是已接');
});

test('FND273-10 发奖已生效后写库失败:收走交付物、报酬已进包之后 upsertQuest(SETTLED) 抛错 ⇒ repairPlayerBag 把多出的报酬收回、少掉的交付物补回,存储事务回滚,三方账逐项不动', () => {
  const r = rig('dbboom', { bag: [s(WANT, 3), s(LOG, 1)], stock: STOCK });
  const q = post(r);
  eq(act(r, 'ACCEPT', q).ok, true, '夹具:接取应成功');
  const before = books(r);

  /* 在最后一步(写 SETTLED)炸:此刻玩家那一侧的 take / give 都已生效,正是 repairPlayerBag 要收拾的局面。 */
  const origUpsert = r.store.upsertQuest;
  let boomed = 0;
  r.store.upsertQuest = (row): void => {
    if (row.status === 'SETTLED') { boomed += 1; throw new Error('DISK_FULL'); }
    origUpsert(row);
  };
  const { out, logs } = quiet(() => act(r, 'TURN_IN', q));
  r.store.upsertQuest = origUpsert;

  eq(boomed, 1, '夹具:写 SETTLED 恰好炸了 1 次(没走到这一步则本判据什么都没证明)');
  eq(out.ok, false, `写库失败 ⇒ 交付整体失败:${JSON.stringify(out)}`);
  eq(reasonOf(out), 'BOUNTY_TURN_IN_FAILED', '内核抛错 ⇒ 动作层回 BOUNTY_TURN_IN_FAILED');
  eq(logs.filter((l) => l.includes('TURN_IN 异常') && l.includes('DISK_FULL')).length, 1, '动作层要留一条带原始错误的日志');
  eq(r.rt.authoritativeItemCount(ME, PAY), 0, '已发进包的报酬必须被收回(不收回 = 玩家白拿报酬、居民库存与托管却已回滚,物品凭空多出)');
  eq(r.rt.authoritativeItemCount(ME, WANT), 3, '已被收走的交付物必须补回包里');
  eqBooks(books(r), before, '写库失败后三方账逐项不动');
  eq(r.store.getQuest(q)?.status, 'ACCEPTED', '存储事务回滚 ⇒ 任务仍是已接');
  eq(r.store.getEscrowByQuest(q)?.npcId, SAGE, '存储事务回滚 ⇒ 托管仍在发布者名下');

  /* 故障清掉以后同一张单能正常交付:证明回滚没有把单留在半截状态。 */
  const retry = act(r, 'TURN_IN', q);
  eq(retry.ok, true, `故障排除后同一张单应能交付:${JSON.stringify(retry)}`);
  eq(norm(totals(books(r))), norm(totals(before)), '重试成功后三方合计仍 = 发布前');
});

report('WS-FND-273');
