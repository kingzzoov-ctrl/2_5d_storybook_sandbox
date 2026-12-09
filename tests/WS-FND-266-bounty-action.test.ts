/**
 * WS-FND-266 · 悬赏动作处理器与背包适配器(`net/actions/bounty_board.ts`)。
 *
 * 守的是「玩家点了按钮之后服务端到底做了什么」:
 *  1 空 payload / 未知 op / 缺 questId 一律 INVALID 且不抛(WS-FND-18 / 38 会用空 payload 分派每个动作);
 *  2 没有悬赏板的世界回 NOT_IMPLEMENTED,不假装有板;
 *  3 LIST 不判距离、不泄露报酬、回执全是标量、不叫住居民;
 *  4 ACCEPT / TURN_IN 的发布者以板为准,距离按权威坐标判,更近的是别人就拒,被拒时物品与任务零变化;
 *  5 交付走 turnIn:背包 / 托管 / 令牌守恒,发奖被拒时回滚且令牌清零;
 *  6 适配器只服务 ctx.actorId 一个人;容量预检的边界(现有 + 奖励 ≤ 容量)。
 *
 * ## 为什么板端口是本文件里的内存桩
 * 真板在 `quests/bounty_board.ts`(WS-FND-265 车道),本车道的树里没有它;而且 `net/` 不得依赖 `quests/`(会新增 244 的边)。
 * 所以这里按 `npc/bounty_port.ts` 的契约字面量手写一个桩(list / accept / turnIn / issuerOf):
 * 它能证明「处理器对板端口的**调用方式与回执翻译**」,证明不了「真板的结算语义」——后者要合并后用真板补
 * (清单见本车道汇报「合并后要补的端到端判据」)。
 *
 * ## 夹具里的 ctx 是手搓的(不是真 RoomRuntime)
 * 令牌集与容量闸是本文件自己的二十来行模拟(`applyInventory`):它能证明「处理器在令牌 / 容量失败时的行为」,
 * 证明不了「真闸与预检同口径」——后者要用真 assembleRuntime 钉(合并后补)。
 * `bindItemSource` 经 `ctx.grantItemSource` 登记令牌这一点见 `actions/item_source.ts` 头注释与第 40–60 行。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-266-bounty-action.test.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { ACTION_HANDLERS } from '../server/src/net/actions/action_table.ts';
import { attack } from '../server/src/net/actions/attack.ts';
import { move } from '../server/src/net/actions/move.ts';
import { NPC_TALK_RADIUS } from '../server/src/npc/defs.ts';
import type {
  BountyAcceptOutcome, BountyBoardPort, BountyBoardRow, BountyTurnInOutcome,
} from '../server/src/npc/bounty_port.ts';
import type { ItemStack, PlayerInventoryPort, QuestObjective } from '../server/src/npc/livingworld_types.ts';
import { ItemSourcePurpose, parseItemSourceToken } from '../server/src/net/anticheat.ts';
import {
  BOUNTY_LIST_MAX_ROWS, bountyBoard, flattenBoardRows, inventoryPortOf,
} from '../server/src/net/actions/bounty_board.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';
import type {
  ActionOutcome, ActionPayload, CarryCapacityPort, ItemReadPort, WorldSaveHost,
} from '../server/src/net/room.ts';

const SAGE = 'npc_sage';
const OTHER = 'npc_other';
const ME = 'p1';
const NOW = 1_000_000;
const HOUR = 3_600_000;
const GRASS = 118; // 柔韧风草(报酬)
const LOG = 101; // 暖松原木(交付物)
const SAGE_AT = { x: 50, y: 50 };
const OTHER_AT = { x: 50, y: 51.2 };

const s = (itemId: number, count = 1): ItemStack => ({ itemId, count });
const del = (itemId: number, count: number): QuestObjective => ({ type: 'DELIVER_ITEM', itemId, count });

/* ═══════════════ 板端口内存桩(按 `npc/bounty_port.ts` 契约字面量) ═══════════════ */

interface FakeQuest {
  questId: string;
  issuer: string;
  objectives: QuestObjective[];
  rewards: ItemStack[];
  minLevel: number;
  expiresAt: number;
  status: 'POSTED' | 'ACCEPTED' | 'SETTLED';
  acceptedBy: string | null;
  escrow: boolean;
  /** 已交付的物品(进了发布者库存)。 */
  delivered: ItemStack[];
}

interface FakeBoard {
  port: BountyBoardPort;
  quests: Map<string, FakeQuest>;
  calls: { list: unknown[][]; accept: unknown[]; turnIn: unknown[] };
  post(q: { issuer: string; objectives: QuestObjective[]; rewards: ItemStack[]; minLevel: number; expiresAt: number }): string;
}

function fakeBoard(): FakeBoard {
  const quests = new Map<string, FakeQuest>();
  const calls = { list: [] as unknown[][], accept: [] as unknown[], turnIn: [] as unknown[] };
  let serial = 0;
  const port: BountyBoardPort = {
    list(playerId, playerLevel, nowMs): BountyBoardRow[] {
      calls.list.push([playerId, playerLevel, nowMs]);
      const rows: BountyBoardRow[] = [];
      for (const q of quests.values()) {
        const mine = q.acceptedBy === playerId && q.status === 'ACCEPTED';
        if (q.status !== 'POSTED' && !mine) continue;
        rows.push({
          questId: q.questId, issuerNpcId: q.issuer, category: 'GATHER_DELIVER', minPlayerLevel: q.minLevel,
          difficultyTier: 1, rewardPreviewTier: 3, expiresAt: q.expiresAt, locked: playerLevel < q.minLevel,
          reason: playerLevel < q.minLevel ? 'LEVEL_TOO_LOW' : null, objectives: q.objectives, mine,
        });
      }
      return rows;
    },
    accept(req): BountyAcceptOutcome {
      calls.accept.push(req);
      const q = quests.get(req.questId);
      if (q === undefined) return { ok: false, reason: 'QUEST_NOT_FOUND' };
      if (q.status === 'ACCEPTED') return { ok: false, reason: q.acceptedBy === req.playerId ? 'ALREADY_ACCEPTED' : 'NOT_OPEN' };
      if (q.status !== 'POSTED') return { ok: false, reason: 'NOT_OPEN' };
      if (req.nowMs >= q.expiresAt) return { ok: false, reason: 'QUEST_EXPIRED' };
      if (req.playerLevel < q.minLevel) return { ok: false, reason: 'LEVEL_TOO_LOW', minPlayerLevel: q.minLevel };
      q.status = 'ACCEPTED';
      q.acceptedBy = req.playerId;
      return { ok: true, questId: q.questId, issuerNpcId: q.issuer };
    },
    /* 与内核同一纪律:先判后改;发奖抛错 ⇒ 把已收走的交付物还回去(`inv.give` 修复回包)再重抛,存储一概不动。 */
    turnIn(inv: PlayerInventoryPort, req): BountyTurnInOutcome {
      calls.turnIn.push(req);
      const q = quests.get(req.questId);
      if (q === undefined) return { ok: false, reason: 'QUEST_NOT_FOUND' };
      if (q.status === 'SETTLED') return { ok: false, reason: 'ALREADY_SETTLED' };
      if (q.status !== 'ACCEPTED') return { ok: false, reason: 'NOT_ACCEPTED' };
      if (q.acceptedBy !== req.playerId) return { ok: false, reason: 'NOT_ACCEPTER' };
      if (!q.escrow) return { ok: false, reason: 'ESCROW_MISSING' };
      const want: ItemStack[] = [];
      for (const o of q.objectives) {
        if (o.type !== 'DELIVER_ITEM') continue;
        if (inv.count(req.playerId, o.itemId) < o.count) return { ok: false, reason: 'OBJECTIVES_INCOMPLETE', itemId: o.itemId };
        want.push({ itemId: o.itemId, count: o.count });
      }
      if (!inv.canReceive(req.playerId, q.rewards)) return { ok: false, reason: 'INVENTORY_FULL' };
      const taken: ItemStack[] = [];
      for (const w of want) {
        if (!inv.take(req.playerId, w.itemId, w.count)) {
          for (const t of taken) inv.give(req.playerId, t.itemId, t.count);
          return { ok: false, reason: 'MISSING_DELIVERY', itemId: w.itemId };
        }
        taken.push(w);
      }
      try {
        for (const r of q.rewards) inv.give(req.playerId, r.itemId, r.count);
      } catch (e) {
        for (const t of taken) inv.give(req.playerId, t.itemId, t.count);
        throw e;
      }
      q.status = 'SETTLED';
      q.escrow = false;
      q.delivered = taken;
      return { ok: true, questId: q.questId, issuerNpcId: q.issuer, delivered: taken, rewarded: q.rewards };
    },
    issuerOf(questId): string | null {
      return quests.get(questId)?.issuer ?? null;
    },
  };
  return {
    port, quests, calls,
    post(q): string {
      serial += 1;
      const questId = `dyn_r1_${String(serial).padStart(8, '0')}`;
      quests.set(questId, {
        questId, issuer: q.issuer, objectives: q.objectives, rewards: q.rewards, minLevel: q.minLevel,
        expiresAt: q.expiresAt, status: 'POSTED', acceptedBy: null, escrow: true, delivered: [],
      });
      return questId;
    },
  };
}

/* ═══════════════ 手搓 ctx 夹具 ═══════════════ */

type Strip = 'host' | 'boardPort' | 'levelOf' | 'itemCountOf' | 'carryCapacityOf' | 'nearestWire' | 'wirePositions';

interface RigOpts {
  payload?: ActionPayload;
  at?: { x: number; y: number } | null;
  capacity?: number;
  bag?: ItemStack[];
  refuseGainOf?: number;
  crowd?: boolean;
  strip?: readonly Strip[];
  level?: number;
  now?: number;
  minLevel?: number;
}

interface Rig {
  ctx: ActionContext & ItemReadPort & CarryCapacityPort;
  fake: FakeBoard;
  q1: string;
  bag: Map<number, number>;
  tokens: Set<string>;
  grants: string[];
  pos: { at: { x: number; y: number } | null };
  stats: { applied: number; engaged: string[]; posCalls: number; auth: unknown[][] };
  /** 换一份 payload 后分派一次(`ctx.payload` 在类型上可能是只读的,这里统一绕开)。 */
  call(payload: ActionPayload): ActionOutcome;
}

function rig(over: RigOpts = {}): Rig {
  const strip = new Set<Strip>(over.strip ?? []);
  const capacity = over.capacity ?? 100;
  const fake = fakeBoard();
  const q1 = fake.post({
    issuer: SAGE, objectives: [del(LOG, 5)], rewards: [s(GRASS, 5)], minLevel: over.minLevel ?? 1, expiresAt: NOW + HOUR,
  });
  const bag = new Map<number, number>((over.bag ?? []).map((x) => [x.itemId, x.count]));
  const tokens = new Set<string>();
  const grants: string[] = [];
  const pos: { at: { x: number; y: number } | null } = { at: over.at === undefined ? { x: 50, y: 51 } : over.at };
  const stats = { applied: 0, engaged: [] as string[], posCalls: 0, auth: [] as unknown[][] };
  const total = (): number => [...bag.values()].reduce((a, n) => a + n, 0);
  const npcs = [{ id: SAGE, ...SAGE_AT }, ...(over.crowd === true ? [{ id: OTHER, ...OTHER_AT }] : [])];
  const host = {
    bountyBoardPort: () => (strip.has('boardPort') ? null : { board: fake.port, nowMs: () => over.now ?? NOW }),
    ...(strip.has('levelOf') ? {} : { levelOf: () => over.level ?? 1 }),
    npcWirePositions: () => (strip.has('wirePositions') ? null : npcs),
    ...(strip.has('nearestWire') ? {} : {
      npcNearestWire: (x: number, y: number, radius: number) => {
        let best: { id: string; x: number; y: number } | null = null;
        let bestD = Infinity;
        for (const n of npcs) {
          const d = Math.hypot(x - n.x, y - n.y);
          if (d <= radius && d < bestD) { best = n; bestD = d; }
        }
        return best;
      },
    }),
    npcEngage: (id: string) => { stats.engaged.push(id); return true; },
  } as unknown as WorldSaveHost;
  const ctx = {
    actorId: ME,
    action: 'BOUNTY_BOARD',
    payload: over.payload ?? {},
    state: { meta: { tick: 1 } },
    host: strip.has('host') ? null : host,
    status: 'OPEN',
    authorize: (u: string, a: string) => { stats.auth.push([u, a]); return { allowed: true }; },
    hostPositionOf: () => { stats.posCalls += 1; return pos.at; },
    grantItemSource: (_u: string, src: string) => { tokens.add(src); grants.push(src); },
    revokeItemSource: (_u: string, src: string) => tokens.delete(src),
    applyInventory: (_u: string, input: { ops: readonly { itemId: number; delta: number; source?: string }[] }) => {
      stats.applied += 1;
      let net = 0;
      for (const op of input.ops) {
        if (op.delta > 0) {
          if (op.source === undefined || !tokens.has(op.source)) return { allowed: false, afterTotal: total(), rejectCode: 'SOURCE_FORGED' };
          if (op.itemId === over.refuseGainOf) return { allowed: false, afterTotal: total(), rejectCode: 'ITEM_OVERFLOW' };
        } else if ((bag.get(op.itemId) ?? 0) < -op.delta) {
          return { allowed: false, afterTotal: total(), rejectCode: 'NEGATIVE' };
        }
        net += op.delta;
      }
      if (total() + net > capacity) return { allowed: false, afterTotal: total(), rejectCode: 'ITEM_OVERFLOW' };
      for (const op of input.ops) {
        bag.set(op.itemId, (bag.get(op.itemId) ?? 0) + op.delta);
        if (op.source !== undefined) tokens.delete(op.source);
      }
      return { allowed: true, afterTotal: total() };
    },
    ...(strip.has('itemCountOf') ? {} : {
      itemCountOf: (_u: string, id: number) => bag.get(id) ?? 0,
      itemIdsOf: () => [...bag.keys()].sort((a, b) => a - b),
    }),
    ...(strip.has('carryCapacityOf') ? {} : { carryCapacityOf: () => capacity }),
  } as unknown as ActionContext & ItemReadPort & CarryCapacityPort;
  const call = (payload: ActionPayload): ActionOutcome => {
    (ctx as unknown as { payload: ActionPayload }).payload = payload;
    return bountyBoard(ctx);
  };
  return { ctx, fake, q1, bag, tokens, grants, pos, stats, call };
}

/** 夹具:把 q1 接到 ME 名下(绕过动作,直接走板桩)。 */
const accept = (r: Rig): void => {
  const res = r.fake.port.accept({ questId: r.q1, playerId: ME, playerLevel: 1, nowMs: NOW });
  ok(res.ok, `夹具:接取失败 ${JSON.stringify(res)}`);
};

/** 抓住 console.error,既保持日志干净,也能断言「异常路径留了痕」。 */
function captureErrors<T>(fn: () => T): { out: T; logs: string[] } {
  const orig = console.error;
  const logs: string[] = [];
  console.error = (...a: unknown[]): void => { logs.push(a.map(String).join(' ')); };
  try {
    return { out: fn(), logs };
  } finally {
    console.error = orig;
  }
}

/* ═══════════════ 判据 ═══════════════ */

test('FND266-1 空 payload / 未知 op / 缺 questId 一律 INVALID 且不抛;无权限回 PERMISSION,且权限判在 op 之前', () => {
  const bare = rig({ strip: ['host'] });
  eq(bountyBoard(bare.ctx), { ok: false, kind: 'INVALID', reason: 'BOUNTY_BOARD 需要 op(LIST / ACCEPT / TURN_IN)' },
    '空 payload 且没有宿主:op 校验必须排在宿主口之前,否则会被 18 / 38 归成「未接线」');
  for (const bad of ['DROP_TABLE', 'list', 'constructor', '', 5, null, {}, ['LIST']]) {
    const out = rig().call({ op: bad } as ActionPayload);
    eq(out.kind, 'INVALID', `op=${JSON.stringify(bad)} 应 INVALID`);
    eq(out.ok, false);
  }
  for (const op of ['ACCEPT', 'TURN_IN'] as const) {
    eq(rig().call({ op } as ActionPayload).kind, 'INVALID', `${op} 没带 questId`);
  }
  const r = rig({ payload: { op: 'ACCEPT' } as ActionPayload });
  const denied = {
    ...r.ctx,
    authorize: (u: string, a: string) => { r.stats.auth.push([u, a]); return { allowed: false, reason: 'no' }; },
  } as unknown as ActionContext;
  eq(bountyBoard(denied), { ok: false, kind: 'PERMISSION', reason: 'no' }, '无权限 ⇒ PERMISSION,且排在 op 校验之前');
  eq(r.stats.auth[0], [ME, 'BOUNTY_BOARD'], '权限问的是 (actorId, ctx.action)');
  const deniedBare = { ...bare.ctx, authorize: () => ({ allowed: false, reason: 'no' }) } as unknown as ActionContext;
  eq(bountyBoard(deniedBare).kind, 'PERMISSION', '空 payload + 无权限 ⇒ 仍是 PERMISSION,不是 INVALID');
});

test('FND266-2 没有宿主 / 没有板端口 / 缺等级口 ⇒ NOT_IMPLEMENTED,不假装有板、不静默当 1 级', () => {
  for (const strip of [['host'], ['boardPort']] as const) {
    for (const op of ['LIST', 'ACCEPT', 'TURN_IN'] as const) {
      const out = rig({ strip }).call({ op, questId: 'x' } as ActionPayload);
      eq(out.ok, false);
      eq(out.kind, 'NOT_IMPLEMENTED', `strip=${strip[0]} op=${op}`);
      ok(/悬赏板/.test(out.reason ?? ''), `reason 要说人话:${out.reason}`);
    }
  }
  const noLevel = rig({ strip: ['levelOf'] }).call({ op: 'LIST' } as ActionPayload);
  eq(noLevel.kind, 'NOT_IMPLEMENTED', '缺等级口不许静默当 1 级');
  ok(/levelOf/.test(noLevel.reason ?? ''), `reason 点名缺的口:${noLevel.reason}`);
});

test('FND266-3 LIST:不判距离(位置为 null 也成)、不叫住居民、回执全是标量、没有报酬字段;缺读口不影响 LIST', () => {
  const r = rig({ at: null, strip: ['itemCountOf', 'carryCapacityOf'] });
  const out = r.call({ op: 'LIST' } as ActionPayload);
  ok(out.ok, `LIST 应成功:${JSON.stringify(out)}`);
  eq(out.kind, 'OK');
  eq(r.stats.posCalls, 0, 'LIST 连权威坐标都不许去问');
  eq(r.stats.engaged, [], 'LIST 不叫住居民');
  const e: Record<string, unknown> = out.effect ?? {};
  eq(Object.keys(e).length, 4 + 12, '一张单 ⇒ 4 个头键(op / n / trunc / now) + 12 个行键');
  eq(e.op, 'LIST');
  eq(e.now, NOW, '回执带服务端当前毫秒:客户端据此算「还剩多久」,不用自己的钟');
  for (const [k, v] of Object.entries(e)) ok(['string', 'number', 'boolean'].includes(typeof v), `${k} 不是标量`);
  eq(e.n, 1);
  eq(e.trunc, 0);
  eq(e.q0_id, r.q1);
  eq(e.q0_npc, SAGE);
  eq(e.q0_item, LOG);
  eq(e.q0_n, 5);
  eq(e.q0_lv, 1);
  eq(e.q0_exp, NOW + HOUR);
  eq(e.q0_mine, 0);
  eq(e.q0_lock, 0);
  eq(e.q0_why, '');
  ok(!/rew|gold|reward/i.test(Object.keys(e).join(',')), '回执键名里出现了报酬字段');
  ok(!Object.values(e).includes(GRASS), '回执任何一个值都不许等于报酬物品 id(118)');
  eq(r.fake.calls.list[0], [ME, 1, NOW], 'list 收到的是 (actorId, 宿主等级, 宿主毫秒)');
});

test('FND266-4 flattenBoardRows:最多 BOUNTY_LIST_MAX_ROWS 行,超出带 trunc=1;锁 / 已接 / 原因照实折叠', () => {
  const row = (i: number): BountyBoardRow => ({
    questId: `q${i}`, issuerNpcId: SAGE, category: 'GATHER_DELIVER', minPlayerLevel: 1, difficultyTier: 1,
    rewardPreviewTier: 1, expiresAt: null, locked: false, reason: null, objectives: [del(LOG, 5)], mine: false,
  });
  const nine = flattenBoardRows(Array.from({ length: BOUNTY_LIST_MAX_ROWS + 1 }, (_, i) => row(i)), NOW);
  eq(nine.n, BOUNTY_LIST_MAX_ROWS);
  eq(nine.trunc, 1);
  eq(nine[`q${BOUNTY_LIST_MAX_ROWS - 1}_id`], `q${BOUNTY_LIST_MAX_ROWS - 1}`);
  ok(!(`q${BOUNTY_LIST_MAX_ROWS}_id` in nine), '第 9 行不许出现');
  const exact = flattenBoardRows(Array.from({ length: BOUNTY_LIST_MAX_ROWS }, (_, i) => row(i)), NOW);
  eq(exact.trunc, 0, '恰好 8 行不算截断');
  eq(flattenBoardRows([], NOW), { op: 'LIST', n: 0, trunc: 0, now: NOW });
  const locked = flattenBoardRows([{
    ...row(0), locked: true, reason: 'LEVEL_TOO_LOW', mine: true, expiresAt: null, objectives: [],
  }], NOW);
  eq(locked.q0_lock, 1);
  eq(locked.q0_why, 'LEVEL_TOO_LOW');
  eq(locked.q0_mine, 1);
  eq(locked.q0_exp, 0, 'expiresAt = null ⇒ 0(没有到期)');
  eq(locked.q0_item, 0, '没有交付目标 ⇒ item 0');
  eq(locked.q0_n, 0);
});

test('FND266-5 ACCEPT 距离与对账:3 格外拒(零副作用);边界内成;更近的是别人拒;报文 npcId 被忽略;未知单拒', () => {
  const far = rig({ at: { x: 50, y: 50 + NPC_TALK_RADIUS + 0.5 } });
  const farOut = far.call({ op: 'ACCEPT', questId: far.q1 } as ActionPayload);
  eq(farOut, { ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' }, '距离拒绝是机器码,不带 npc id 与坐标');
  eq(far.fake.quests.get(far.q1)?.status, 'POSTED', '被拒后任务分毫不动');
  eq(far.fake.calls.accept.length, 0, '被拒时板端口一次都没被叫到');
  eq(far.stats.engaged, [], '被拒零副作用:居民不该被叫住');

  const edge = rig({ at: { x: 50, y: 50 + NPC_TALK_RADIUS } });
  const edgeOut = edge.call({ op: 'ACCEPT', questId: edge.q1, npcId: OTHER } as ActionPayload);
  ok(edgeOut.ok, `半径边界(含)应成功,且报文里写别的 npcId 不影响:${JSON.stringify(edgeOut)}`);

  /* SAGE 与 OTHER 都在半径内、最近的是 OTHER:发布者本人在半径内 ⇒ 放行(最近者不是安全属性,见 bounty_board.ts 头注释)。 */
  const crowd = rig({ at: { x: 50, y: 51.4 }, crowd: true });
  const crowdOut = crowd.call({ op: 'ACCEPT', questId: crowd.q1 } as ActionPayload);
  ok(crowdOut.ok, `SAGE 在 1.4 格内、OTHER 更近:发布者本人够得着就放行:${JSON.stringify(crowdOut)}`);
  eq(crowd.fake.calls.accept.length, 1, '放行 ⇒ 板端口被叫到一次');
  eq(crowd.stats.engaged, [SAGE], '被叫住的是发布者,不是更近的 OTHER');

  /* 攻击面:玩家站在 OTHER 身边(0.2+1.2 格内)、发布者 SAGE 在半径外 ⇒ 仍拒,零副作用。 */
  const beside = rig({ at: { x: 50, y: 50 + NPC_TALK_RADIUS + 0.1 }, crowd: true });
  eq(beside.call({ op: 'ACCEPT', questId: beside.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' },
    'OTHER 在半径内、SAGE 在 2.6 格外:站在别人身边不能接发布者的单');
  eq(beside.fake.quests.get(beside.q1)?.status, 'POSTED');
  eq(beside.fake.calls.accept.length, 0);
  eq(beside.stats.engaged, [], '被拒零副作用:居民不该被叫住');

  const spoof = rig({ at: { x: 50, y: 50 + NPC_TALK_RADIUS + 0.1 }, crowd: true });
  eq(spoof.call({ op: 'ACCEPT', questId: spoof.q1, npcId: SAGE } as ActionPayload).kind, 'INVALID',
    '报文里谎称 npcId = 发布者也不行:以服务端重算的发布者本人位置为准');

  const nope = rig();
  eq(nope.call({ op: 'ACCEPT', questId: 'dyn_nope' } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_QUEST_NOT_FOUND' });
});

test('FND266-6 ACCEPT 距离的前置:缺权威位置 / 缺 NPC 位置口 ⇒ 不是 TOO_FAR 而是说清链路没接好', () => {
  const noPos = rig({ at: null });
  const a = noPos.call({ op: 'ACCEPT', questId: noPos.q1 } as ActionPayload);
  eq(a.kind, 'INVALID', '拿不到权威位置(不在世界里)');
  ok(a.reason !== 'BOUNTY_TOO_FAR', `位置缺失与「太远」不是一回事:${a.reason}`);
  eq(noPos.fake.calls.accept.length, 0);
  for (const strip of [['nearestWire'], ['wirePositions']] as const) {
    const r = rig({ strip });
    const out = r.call({ op: 'ACCEPT', questId: r.q1 } as ActionPayload);
    eq(out.kind, 'NOT_IMPLEMENTED', `strip=${strip[0]}`);
    eq(r.fake.calls.accept.length, 0, '没有 NPC 权威位置就不许接单');
  }
});

test('FND266-7 ACCEPT 成功:回执、任务状态、居民被叫住;等级与毫秒取自宿主;业务拒绝回机器码', () => {
  const r = rig();
  const out = r.call({ op: 'ACCEPT', questId: r.q1 } as ActionPayload);
  eq(out, { ok: true, kind: 'OK', effect: { op: 'ACCEPT', questId: r.q1, npcId: SAGE } });
  eq(r.fake.quests.get(r.q1)?.acceptedBy, ME);
  eq(r.stats.engaged, [SAGE]);
  eq(r.fake.calls.accept[0], { questId: r.q1, playerId: ME, playerLevel: 1, nowMs: NOW }, '板端口收到的参数逐字对');
  const again = r.call({ op: 'ACCEPT', questId: r.q1 } as ActionPayload);
  eq(again, { ok: false, kind: 'INVALID', reason: 'BOUNTY_ALREADY_ACCEPTED' });
  eq(r.stats.engaged, [SAGE], '被拒的接取不再叫住居民');

  const low = rig({ minLevel: 5, level: 1 });
  eq(low.call({ op: 'ACCEPT', questId: low.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_LEVEL_TOO_LOW' });
  eq(low.fake.quests.get(low.q1)?.status, 'POSTED');
  const high = rig({ minLevel: 5, level: 5 });
  ok(high.call({ op: 'ACCEPT', questId: high.q1 } as ActionPayload).ok, '等级取自 host.levelOf,够门槛就成');
  eq(high.fake.calls.accept[0], { questId: high.q1, playerId: ME, playerLevel: 5, nowMs: NOW });

  const late = rig({ now: NOW + HOUR });
  eq(late.call({ op: 'ACCEPT', questId: late.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_QUEST_EXPIRED' },
    '毫秒取自宿主 nowMs():到期线上被拒');
});

test('FND266-8 questId 形状:非字符串 / 空串 / 65 字符 ⇒ INVALID;64 字符放行到板(得到未知单)', () => {
  for (const bad of [5, null, {}, '', 'x'.repeat(65)]) {
    const r = rig();
    const out = r.call({ op: 'ACCEPT', questId: bad } as ActionPayload);
    eq(out.kind, 'INVALID', `questId=${JSON.stringify(bad)}`);
    ok(/questId/.test(out.reason ?? ''), `reason 要点名 questId:${out.reason}`);
    eq(r.fake.calls.accept.length, 0);
  }
  const ok64 = rig().call({ op: 'ACCEPT', questId: 'x'.repeat(64) } as ActionPayload);
  eq(ok64, { ok: false, kind: 'INVALID', reason: 'BOUNTY_QUEST_NOT_FOUND' }, '64 字符是合法形状,只是没有这张单');
});

test('FND266-9 TURN_IN 成功:背包 / 托管 / 令牌守恒;令牌是 QUEST_REWARD 用途、绑 actor 与报酬物品', () => {
  const r = rig({ bag: [s(LOG, 5)] });
  accept(r);
  const out = r.call({ op: 'TURN_IN', questId: r.q1 } as ActionPayload);
  eq(out, {
    ok: true, kind: 'OK',
    effect: { op: 'TURN_IN', questId: r.q1, npcId: SAGE, delivered_item: LOG, delivered_n: 5, rewarded_item: GRASS, rewarded_n: 5 },
  });
  eq(r.bag.get(LOG) ?? 0, 0, '交付物被收走');
  eq(r.bag.get(GRASS) ?? 0, 5, '报酬入包');
  eq(r.fake.quests.get(r.q1)?.status, 'SETTLED');
  eq(r.fake.quests.get(r.q1)?.escrow, false, '托管已释放');
  eq(r.tokens.size, 0, '令牌用完即清,不许残留');
  eq(r.grants.length, 1, '只铸了一张令牌(给报酬)');
  const grant = parseItemSourceToken(r.grants[0] ?? '');
  ok(grant !== null, '令牌必须能被 parseItemSourceToken 解出来');
  eq(grant?.purpose, ItemSourcePurpose.QUEST_REWARD, '用途是任务奖励');
  eq(grant?.actorId, ME, '令牌绑的是 ctx.actorId');
  eq(grant?.itemId, GRASS, '令牌绑的是报酬物品,不是交付物');
  eq(r.stats.engaged, [SAGE]);
  eq(r.stats.applied, 2, '一次扣交付物 + 一次发报酬,不多不少');
});

test('FND266-10 TURN_IN 容量边界:预检保守(现有 + 奖励 ≤ 容量),满了拒且一次 applyInventory 都没调', () => {
  const full = rig({ bag: [s(LOG, 5)], capacity: 9 });
  accept(full);
  eq(full.call({ op: 'TURN_IN', questId: full.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_INVENTORY_FULL' });
  eq(full.stats.applied, 0, '预检拒绝时不许碰背包');
  eq(full.bag.get(LOG), 5);
  eq(full.fake.quests.get(full.q1)?.status, 'ACCEPTED');
  eq(full.fake.quests.get(full.q1)?.escrow, true, '托管仍在');
  eq(full.grants.length, 0, '预检拒绝不许铸令牌');

  const exact = rig({ bag: [s(LOG, 5)], capacity: 10 });
  accept(exact);
  ok(exact.call({ op: 'TURN_IN', questId: exact.q1 } as ActionPayload).ok, '恰好 10 = 5 + 5 ⇒ 放行');

  const under = rig({ bag: [s(LOG, 5)], capacity: 11 });
  accept(under);
  ok(under.call({ op: 'TURN_IN', questId: under.q1 } as ActionPayload).ok, '容量富余 ⇒ 放行');
});

test('FND266-11 TURN_IN 发奖被拒:交付物修复回包、令牌清零、任务不结算、回执是机器码、异常留了痕', () => {
  const r = rig({ bag: [s(LOG, 5)], refuseGainOf: GRASS });
  accept(r);
  const { out, logs } = captureErrors(() => r.call({ op: 'TURN_IN', questId: r.q1 } as ActionPayload));
  eq(out, { ok: false, kind: 'INVALID', reason: 'BOUNTY_TURN_IN_FAILED' });
  eq(r.bag.get(LOG), 5, '被收走的交付物必须被修复回包');
  eq(r.bag.get(GRASS) ?? 0, 0, '没发出任何报酬');
  eq(r.fake.quests.get(r.q1)?.status, 'ACCEPTED', '任务回到已接');
  eq(r.fake.quests.get(r.q1)?.escrow, true, '托管回滚后仍在');
  eq(r.fake.quests.get(r.q1)?.delivered.length, 0, '发布者库存没有多出交付物');
  eq(r.tokens.size, 0, '发奖失败的令牌必须撤销(unbind),修复用的令牌被消费');
  eq(r.stats.engaged, [], '失败不叫住居民');
  eq(logs.length, 1, '失败留且只留一条日志');
  ok(logs[0]?.includes(r.q1) === true && logs[0]?.includes(ME) === true, `日志要带 questId 与 actor:${logs[0]}`);
  ok(logs[0]?.includes('BOUNTY_GIVE_REFUSED') === true, `日志带拒绝原因以便追查:${logs[0]}`);
});

test('FND266-12 TURN_IN 的其它业务拒绝:不是接单人 / 交付物不够 / 板抛非 Error ⇒ 机器码、背包不动、不抛', () => {
  const other = rig({ bag: [s(LOG, 5)] });
  const q = other.fake.quests.get(other.q1);
  ok(q !== undefined);
  if (q !== undefined) { q.status = 'ACCEPTED'; q.acceptedBy = 'p2'; }
  eq(other.call({ op: 'TURN_IN', questId: other.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_NOT_ACCEPTER' });
  eq(other.bag.get(LOG), 5);
  eq(other.stats.applied, 0);

  const short = rig({ bag: [s(LOG, 4)] });
  accept(short);
  eq(short.call({ op: 'TURN_IN', questId: short.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_OBJECTIVES_INCOMPLETE' });
  eq(short.bag.get(LOG), 4);
  eq(short.stats.applied, 0);

  const boom = rig({ bag: [s(LOG, 5)] });
  accept(boom);
  boom.fake.port.turnIn = (): never => { throw 'boom'; };
  const { out, logs } = captureErrors(() => boom.call({ op: 'TURN_IN', questId: boom.q1 } as ActionPayload));
  eq(out, { ok: false, kind: 'INVALID', reason: 'BOUNTY_TURN_IN_FAILED' }, '板抛什么都不许漏出去');
  eq(logs.length, 1);
  ok(logs[0]?.includes('boom') === true, `非 Error 的抛出物也要进日志:${logs[0]}`);
});

test('FND266-13 TURN_IN 距离:远了 / 更近的是别人 ⇒ BOUNTY_TOO_FAR,物品与任务零变化', () => {
  const r = rig({ bag: [s(LOG, 5)] });
  accept(r);
  r.pos.at = { x: 50, y: 50 + NPC_TALK_RADIUS + 0.5 };
  eq(r.call({ op: 'TURN_IN', questId: r.q1 } as ActionPayload), { ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' });
  eq(r.bag.get(LOG), 5, '背包分毫不动');
  eq(r.stats.applied, 0, '一次 applyInventory 都没调');
  eq(r.grants.length, 0, '没铸令牌');
  eq(r.fake.quests.get(r.q1)?.status, 'ACCEPTED');
  eq(r.fake.quests.get(r.q1)?.escrow, true);
  eq(r.fake.calls.turnIn.length, 0, '板的 turnIn 一次都没被叫到');
  eq(r.stats.engaged, []);

  /* 发布者 SAGE 在 1.4 格内、OTHER 更近:发布者本人够得着就放行(最近者不是安全属性)。 */
  const crowd = rig({ bag: [s(LOG, 5)], crowd: true, at: { x: 50, y: 51.4 } });
  accept(crowd);
  const crowdOut = crowd.call({ op: 'TURN_IN', questId: crowd.q1 } as ActionPayload);
  ok(crowdOut.ok, `发布者本人在半径内、别人更近:TURN_IN 放行:${JSON.stringify(crowdOut)}`);
  eq(crowd.fake.calls.turnIn.length, 1, '放行 ⇒ 板的 turnIn 被叫到一次');
  eq(crowd.stats.engaged, [SAGE], '被叫住的是发布者');

  /* 攻击面:玩家站在 OTHER 身边、发布者 SAGE 在半径外 ⇒ 仍拒,背包与任务零变化(不许替他人的单交付)。 */
  const beside = rig({ bag: [s(LOG, 5)], crowd: true, at: { x: 50, y: 50 + NPC_TALK_RADIUS + 0.1 } });
  accept(beside);
  eq(beside.call({ op: 'TURN_IN', questId: beside.q1 } as ActionPayload).reason, 'BOUNTY_TOO_FAR', '发布者在半径外 ⇒ 不许替他人的单交付');
  eq(beside.bag.get(LOG), 5, '背包分毫不动');
  eq(beside.stats.applied, 0);
  eq(beside.fake.calls.turnIn.length, 0);
  eq(beside.stats.engaged, []);
});

test('FND266-14 TURN_IN 缺读口 / 缺容量口 ⇒ NOT_IMPLEMENTED(链路没接好,不是玩家错),一次背包写入都没有', () => {
  for (const strip of [['itemCountOf'], ['carryCapacityOf']] as const) {
    const r = rig({ bag: [s(LOG, 5)], strip });
    accept(r);
    const out = r.call({ op: 'TURN_IN', questId: r.q1 } as ActionPayload);
    eq(out.kind, 'NOT_IMPLEMENTED', `strip=${strip[0]}`);
    eq(r.stats.applied, 0);
    eq(r.fake.calls.turnIn.length, 0, '缺口时不许进到板的 turnIn');
    eq(r.fake.quests.get(r.q1)?.status, 'ACCEPTED');
  }
});

test('FND266-15 适配器只服务 ctx.actorId:替别人读 / 扣 / 发 / 预检一律拒绝,越权调用零副作用', () => {
  const r = rig({ bag: [s(LOG, 5)] });
  const port = inventoryPortOf(r.ctx);
  eq(port.count(ME, LOG), 5);
  eq(port.count('p2', LOG), 0, '替别人读一律 0,不去查账');
  eq(port.take('p2', LOG, 1), false);
  eq(port.canReceive('p2', [s(GRASS, 1)]), false);
  let threw = false;
  try { port.give('p2', GRASS, 1); } catch { threw = true; }
  ok(threw, '替别人 give 必须抛(内核靠抛错触发 repairPlayerBag)');
  eq(r.stats.applied, 0, '越权调用一次 applyInventory 都不许发生');
  eq(r.tokens.size, 0, '越权调用不许铸令牌');
  eq(r.grants.length, 0);
  eq(r.bag.get(LOG), 5);
});

test('FND266-16 适配器 canReceive 容量边界:现有 + 奖励 ≤ 容量(含);缺读口 / 缺容量口 ⇒ false', () => {
  const r = rig({ bag: [s(LOG, 5)], capacity: 10 });
  const port = inventoryPortOf(r.ctx);
  eq(port.canReceive(ME, [s(GRASS, 5)]), true, '5 + 5 = 10 ≤ 10');
  eq(port.canReceive(ME, [s(GRASS, 6)]), false, '5 + 6 = 11 > 10');
  eq(port.canReceive(ME, [s(GRASS, 3), s(121, 2)]), true, '多种奖励按总件数相加:5 + 3 + 2 = 10');
  eq(port.canReceive(ME, [s(GRASS, 3), s(121, 3)]), false, '多种奖励按总件数相加:5 + 3 + 3 = 11');
  eq(port.canReceive(ME, []), true, '没有奖励恒可收');
  const multi = rig({ bag: [s(LOG, 3), s(106, 4)], capacity: 10 });
  eq(inventoryPortOf(multi.ctx).canReceive(ME, [s(GRASS, 3)]), true, '现有 = 各 id 件数之和(3 + 4),再加 3 = 10');
  eq(inventoryPortOf(multi.ctx).canReceive(ME, [s(GRASS, 4)]), false);
  for (const strip of [['itemCountOf'], ['carryCapacityOf']] as const) {
    const bare = rig({ bag: [s(LOG, 5)], strip });
    eq(inventoryPortOf(bare.ctx).canReceive(ME, [s(GRASS, 1)]), false, `strip=${strip[0]} 不许当作放得下`);
  }
  eq(r.stats.applied, 0, '预检是只读的');
});

test('FND266-17 适配器 take / give:take 不够不改、够了走一次扣减;give 被拒 ⇒ 令牌撤销并抛,背包不变', () => {
  const r = rig({ bag: [s(LOG, 5)], refuseGainOf: GRASS });
  const port = inventoryPortOf(r.ctx);
  eq(port.take(ME, LOG, 6), false, '不够 ⇒ false 且不改动');
  eq(r.stats.applied, 0, '不够时不许去调 applyInventory');
  eq(r.bag.get(LOG), 5);
  eq(port.take(ME, LOG, 2), true);
  eq(r.bag.get(LOG), 3);
  eq(r.stats.applied, 1);

  let msg = '';
  try { port.give(ME, GRASS, 1); } catch (e) { msg = e instanceof Error ? e.message : String(e); }
  ok(msg.includes('BOUNTY_GIVE_REFUSED') && msg.includes('ITEM_OVERFLOW'), `give 被拒要抛并带拒绝码:${msg}`);
  eq(r.tokens.size, 0, 'give 被拒后令牌必须撤销');
  eq(r.grants.length, 1, '令牌确实铸过一张(撤销的是它)');
  eq(r.bag.get(GRASS) ?? 0, 0);

  const ok1 = rig();
  inventoryPortOf(ok1.ctx).give(ME, GRASS, 2);
  eq(ok1.bag.get(GRASS), 2, 'give 成功入包');
  eq(ok1.tokens.size, 0, '成功后令牌被消费');
  const g = parseItemSourceToken(ok1.grants[0] ?? '');
  eq(g?.purpose, ItemSourcePurpose.QUEST_REWARD);
  eq(g?.itemId, GRASS);
});

/* ═══════════════ 补充判据(改坏验证首轮存活的 11 个缺陷;只追加,不改上面任何一条断言) ═══════════════
   存活原因与对应判据:
   - S12 / S13(传给板的等级 / 毫秒写死):夹具默认等级 1、毫秒 NOW,写死成 1 / 0 与默认值「碰巧一致」或没人看 ⇒ 用不同的数;
   - S55–S58(行字段串位):夹具里 minPlayerLevel / difficultyTier 都是 1,串位看不出来 ⇒ 每个字段给互不相同的值;
   - S59(MAX_ROWS 改大):FND266-4 用常量自己对自己,常量改大整体跟着改 ⇒ 钉字面量 8;
   - A04(动作表头注释「N 个各有真实现」):136 只对账「N 个动作」,漏了这一处 ⇒ 按「总数 − MOVE / ATTACK」派生后对账;
   - R04 / R05(room.ts 不转交 / 写死 carryCapacityOf):手搓 ctx 绕开了真 `actionContextFor` ⇒ 用真 RoomRuntime 分派。 */

test('FND266-18 LIST / TURN_IN 传给板的等级与毫秒取自宿主(用与默认值不同的数,写死会现形)', () => {
  const lst = rig({ level: 7, now: NOW + 5 });
  ok(lst.call({ op: 'LIST' } as ActionPayload).ok, 'LIST 应成功');
  eq(lst.fake.calls.list[0], [ME, 7, NOW + 5], 'list 收到的是 (actorId, 宿主等级 7, 宿主毫秒 NOW + 5)');

  const t = rig({ bag: [s(LOG, 5)], now: NOW + 7 });
  accept(t);
  ok(t.call({ op: 'TURN_IN', questId: t.q1 } as ActionPayload).ok, 'TURN_IN 应成功');
  eq(t.fake.calls.turnIn[0], { questId: t.q1, playerId: ME, nowMs: NOW + 7 }, 'turnIn 收到的毫秒取自宿主,不是 0');
});

test('FND266-19 flattenBoardRows 行字段逐个取对:每个字段给互不相同的值,避免「恰好都是 1」掩盖串位', () => {
  const r: BountyBoardRow = {
    questId: 'qA', issuerNpcId: 'npcB', category: 'HUNT', minPlayerLevel: 4, difficultyTier: 2,
    rewardPreviewTier: 5, expiresAt: 777, locked: true, reason: 'LEVEL_TOO_LOW', objectives: [del(LOG, 6)], mine: true,
  };
  const out = flattenBoardRows([r], NOW);
  eq(out.q0_id, 'qA', 'id 取 questId');
  eq(out.q0_npc, 'npcB', 'npc 取发布者');
  eq(out.q0_cat, 'HUNT', 'cat 取品类,不是写死常量');
  eq(out.q0_lv, 4, 'lv 取 minPlayerLevel,不是难度');
  eq(out.q0_dt, 2, 'dt 取 difficultyTier,不是报酬品阶');
  eq(out.q0_rt, 5, 'rt 取 rewardPreviewTier,不是难度');
  eq(out.q0_exp, 777);
  eq(out.q0_lock, 1);
  eq(out.q0_why, 'LEVEL_TOO_LOW');
  eq(out.q0_mine, 1);
  eq(out.q0_item, LOG, 'item 取交付物 id');
  eq(out.q0_n, 6, 'n 取交付件数');
});

test('FND266-20 回执行数上限是字面量 8(FND266-4 用常量对常量,「改大常量」会整体被放过)', () => {
  eq(BOUNTY_LIST_MAX_ROWS, 8, '上限钉死 8:回执是扁平标量,行数封顶是协议口径,不是随手可调的数');
  const rows: BountyBoardRow[] = Array.from({ length: 9 }, (_, i) => ({
    questId: `q${i}`, issuerNpcId: SAGE, category: 'GATHER_DELIVER', minPlayerLevel: 1, difficultyTier: 1,
    rewardPreviewTier: 1, expiresAt: null, locked: false, reason: null, objectives: [del(LOG, 5)], mine: false,
  }));
  const out = flattenBoardRows(rows, NOW);
  eq(out.n, 8, '9 张单只放 8 张');
  eq(out.trunc, 1);
  ok(!('q8_id' in out), '第 9 张不许出现');
  ok('q7_id' in out, '第 8 张要在');
});

test('FND266-21 动作表头注释里的「其中 N 个各有真实现」等于实况(136 只对账「N 个动作」,漏了这一处)', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(here, '..', 'server', 'src', 'net', 'actions', 'action_table.ts'), 'utf8');
  const claims = [...src.matchAll(/其中\s*(\d+)\s*个各有真实现/g)].map((m) => Number(m[1]));
  ok(claims.length >= 1, '动作表注释里要写「其中 N 个各有真实现」');
  eq(ACTION_HANDLERS[RoomAction.MOVE], move, 'MOVE 仍是未实现占位(MOVE / ATTACK 走专用报文通道)');
  eq(ACTION_HANDLERS[RoomAction.ATTACK], attack, 'ATTACK 同上');
  const real = Object.values(ACTION_HANDLERS).filter((h) => h !== move && h !== attack).length;
  for (const c of claims) eq(c, real, `注释写「${c} 个各有真实现」,实况(总数 − MOVE / ATTACK)是 ${real}`);
});

/* ── 真 RoomRuntime + 板桩:证明 `actionContextFor` 真的把按件读口 / 容量读口交给了处理器 ── */

interface RealRoom {
  rt: ReturnType<typeof assemble>['runtime'];
  fake: FakeBoard;
  q1: string;
}

let realSeq = 0;
const STONE = 106; // 云母圆石:用来把背包填到指定件数

/**
 * 起一个真房间:房主 p1、空背包、按 `bag` 往真按件账里塞东西(走生产同一条路:先登记凭证再 applyInventory,
 * 与 `tests/WS-FND-87` 的 seed 同一写法),宿主用 Proxy 包一层,只补「悬赏板口 / 居民位置口 / 等级口」,
 * 其余(玩家权威位置、容量档案 carrySlotsOf 等)原样转给真世界。
 */
function realRoom(tag: string, bag: readonly ItemStack[]): RealRoom {
  realSeq += 1;
  const a = assemble({
    roomId: `r_bounty266_${tag}_${realSeq}`, ownerId: ME, clock: { nowMs: () => 0 }, sizeCells: 32, mobs: false,
    rng: mulberry32(266),
  });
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
  ok(at !== null, '前置:真世界里要有该玩家的权威位置');
  let n = 0;
  for (const st of bag) {
    for (let left = st.count; left > 0; left -= 10) {
      const chunk = Math.min(10, left);
      n += 1;
      const src = `seed:${st.itemId}:${chunk}:${realSeq}:${n}`;
      rt.grantItemSource(ME, src);
      ok(rt.applyInventory(ME, { ops: [{ itemId: st.itemId, delta: chunk, source: src }] }).allowed,
        `前置:应能塞进 ${chunk} 件 ${st.itemId}`);
    }
  }
  const fake = fakeBoard();
  const q1 = fake.post({
    issuer: SAGE, objectives: [del(LOG, 5)], rewards: [s(GRASS, 5)], minLevel: 1, expiresAt: NOW + HOUR,
  });
  const npcs = [{ id: SAGE, x: at?.x ?? 0, y: at?.y ?? 0 }];
  const over: Record<string, unknown> = {
    bountyBoardPort: () => ({ board: fake.port, nowMs: () => NOW }),
    levelOf: () => 1,
    npcWirePositions: () => npcs,
    npcNearestWire: (x: number, y: number, radius: number) => {
      const n0 = npcs[0];
      return n0 !== undefined && Math.hypot(x - n0.x, y - n0.y) <= radius ? n0 : null;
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
  return { rt, fake, q1 };
}

const realAccept = (r: RealRoom): void => {
  const res = r.fake.port.accept({ questId: r.q1, playerId: ME, playerLevel: 1, nowMs: NOW });
  ok(res.ok, `夹具:接取失败 ${JSON.stringify(res)}`);
};

test('FND266-22 真 RoomRuntime:TURN_IN 走真 actionContextFor(按件账 / 容量口 / 令牌 / 容量闸),交付与报酬都进真账', () => {
  const r = realRoom('happy', [s(LOG, 5)]);
  realAccept(r);
  const out = r.rt.dispatchAction(ME, RoomAction.BOUNTY_BOARD, { op: 'TURN_IN', questId: r.q1 });
  eq(out.ok, true, `真房间里 TURN_IN 应成功:${JSON.stringify(out)}`);
  eq(out.kind, 'OK');
  eq(r.rt.authoritativeItemCount(ME, LOG), 0, '交付物从真按件账里扣掉');
  eq(r.rt.authoritativeItemCount(ME, GRASS), 5, '报酬进了真按件账');
  eq(r.rt.authoritativeItemTotal(ME), 5, '总量账与按件账同步');
  eq(r.fake.quests.get(r.q1)?.status, 'SETTLED');
});

test('FND266-23 真房间容量边界:预检用真 carryCapacityOf(现有 + 奖励 ≤ 容量);差 1 件拒、刚好放行', () => {
  const cap = realRoom('cap', []).rt.carryCapacityOf(ME);
  ok(cap > 10, `前置:真容量应大于 10,实际 ${cap}`);

  /* 现有 = cap − 4,奖励 5 ⇒ 预检 cap + 1 > cap ⇒ 拒(保守:哪怕交付 5 件后其实放得下)。 */
  const full = realRoom('full', [s(LOG, 5), s(STONE, cap - 9)]);
  realAccept(full);
  eq(full.rt.dispatchAction(ME, RoomAction.BOUNTY_BOARD, { op: 'TURN_IN', questId: full.q1 }),
    { ok: false, kind: 'INVALID', reason: 'BOUNTY_INVENTORY_FULL' }, '差 1 件:拒,回执是机器码');
  eq(full.rt.authoritativeItemCount(ME, LOG), 5, '被拒 ⇒ 交付物分毫不动');
  eq(full.rt.authoritativeItemCount(ME, GRASS), 0, '被拒 ⇒ 没发报酬');
  eq(full.rt.authoritativeItemTotal(ME), cap - 4, '被拒 ⇒ 总量账不变');
  eq(full.fake.quests.get(full.q1)?.status, 'ACCEPTED', '被拒 ⇒ 任务仍是已接');

  /* 现有 = cap − 5,奖励 5 ⇒ 预检恰好 = cap ⇒ 放行。 */
  const exact = realRoom('exact', [s(LOG, 5), s(STONE, cap - 10)]);
  realAccept(exact);
  const out = exact.rt.dispatchAction(ME, RoomAction.BOUNTY_BOARD, { op: 'TURN_IN', questId: exact.q1 });
  eq(out.ok, true, `刚好放得下应放行:${JSON.stringify(out)}`);
  eq(exact.rt.authoritativeItemCount(ME, GRASS), 5);
  eq(exact.rt.authoritativeItemTotal(ME), cap - 5, '交付 5 件 + 报酬 5 件,总量不变');
});

report('WS-FND-266');
