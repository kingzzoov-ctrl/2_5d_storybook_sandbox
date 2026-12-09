/**
 * WS-FND-610 · cr4 车道:悬赏交付「够得着发布者」的口径(行为矩阵)。
 *
 * ## 为什么
 * `server/src/net/actions/bounty_board.ts#issuerOutOfReach` 原先要求 `npcNearestWire(权威坐标, NPC_TALK_RADIUS)` 的**最近者**
 * 必须就是发布者。孩子(繁衍出的居民)或别的大人站得比发布者更近时,发布者明明在 2.5 格内也回 `BOUNTY_TOO_FAR`
 * (kid 车道实测:孩子遮挡约 2.1%、大人互挡 3.0%~3.5% 的交付尝试)。
 * 这道门真正要拦的是「站在 A 旁边替 B 的单交付」:只要**发布者本人**在半径内,玩家就确实站在发布者身边,
 * 「最近者」不增加任何防护,只制造「板面写就在你身边、点下去被拒」。
 *
 * ## 口径(本套件钉的行为)
 * ```text
 *   · 发布者本人在 NPC_TALK_RADIUS(含边界)内 ⇒ 放行,不论更近的是孩子、大人还是同点并列
 *   · 发布者在半径外 ⇒ BOUNTY_TOO_FAR,不论半径内有没有别人;零副作用(板端口不叫、居民不被叫住)
 *   · 发布者不在位置表 / 玩家或发布者坐标非有限 ⇒ BOUNTY_TOO_FAR;位置表为 null ⇒ 仍是 NOT_IMPLEMENTED(没接线)
 *   · 报文里的 npcId 不参与(以板的发布者为准)
 *   · ACCEPT 与 TURN_IN 同一道门
 * ```
 * 夹具:真 `bountyBoard` 处理器 + 手搓宿主;宿主同时给 `npcWirePositions` 与「最近者」版 `npcNearestWire`,
 * 所以旧实现(最近者)与新实现(发布者本人)在同一份夹具上都能跑,差异只来自处理器。
 * 回调一律同步(`harness.test()` 不等待 async)。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-610-bounty-reach-matrix.test.ts`
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { bountyBoard } from '../server/src/net/actions/bounty_board.ts';
import type { BountyBoardPort } from '../server/src/npc/bounty_port.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';
import type { ActionOutcome, ActionPayload, WorldSaveHost } from '../server/src/net/room.ts';

const RADIUS = 2.5;
const A = 'npc_a';
const B = 'npc_b';
const C = 'npc_c';
const KID = 'npc_kid_0123456789ab';
const QUEST = 'dyn_r1_00000001';

interface P { id: string; x: number; y: number }
interface World { npcs: P[] | null; at: { x: number; y: number } | null }

/** 旧口径的「最近者」:半径含边界、取最小距离、严格小于才替换(并列保留列表靠前者)。 */
function nearestOf(list: readonly P[], x: number, y: number, radius: number): P | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let best: P | null = null;
  let bestD = Infinity;
  for (const p of list) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d <= radius && d < bestD) { best = p; bestD = d; }
  }
  return best;
}

function rig(world: World): { call(op: 'ACCEPT' | 'TURN_IN', extra?: Record<string, unknown>): ActionOutcome; stats: { accepts: number; turnIns: number; engaged: string[] } } {
  const stats = { accepts: 0, turnIns: 0, engaged: [] as string[] };
  const port: BountyBoardPort = {
    list: () => [],
    accept: (req) => { stats.accepts += 1; return { ok: true, questId: req.questId, issuerNpcId: A }; },
    turnIn: (_inv, req) => { stats.turnIns += 1; return { ok: true, questId: req.questId, issuerNpcId: A, delivered: [], rewarded: [] }; },
    issuerOf: (q) => (q === QUEST ? A : null),
  };
  const host = {
    bountyBoardPort: () => ({ board: port, nowMs: () => 1_000 }),
    levelOf: () => 1,
    npcWirePositions: () => world.npcs,
    npcNearestWire: (x: number, y: number, r: number) => (world.npcs === null ? null : nearestOf(world.npcs, x, y, r)),
    npcEngage: (id: string) => { stats.engaged.push(id); return true; },
  } as unknown as WorldSaveHost;
  const ctx = {
    actorId: 'p1',
    action: 'BOUNTY_BOARD',
    payload: {},
    state: { meta: { tick: 1 } },
    host,
    status: 'OPEN',
    authorize: () => ({ allowed: true }),
    hostPositionOf: () => world.at,
    itemCountOf: () => 0,
    itemIdsOf: () => [],
    carryCapacityOf: () => 100,
  } as unknown as ActionContext;
  return {
    stats,
    call(op, extra = {}): ActionOutcome {
      (ctx as unknown as { payload: ActionPayload }).payload = { op, questId: QUEST, ...extra } as ActionPayload;
      return bountyBoard(ctx);
    },
  };
}

const TOO_FAR: unknown = { ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' };

test('FND610-1 发布者在半径内、孩子站得更近 ⇒ ACCEPT 放行,居民被叫住', () => {
  const r = rig({ npcs: [{ id: A, x: 50, y: 50 }, { id: KID, x: 50, y: 51.9 }], at: { x: 50, y: 51.8 } });
  const out = r.call('ACCEPT');
  eq(out.ok, true, `发布者就在 1.8 格外,孩子只是更近:${JSON.stringify(out)}`);
  eq(r.stats.accepts, 1, '板端口被叫到一次');
  eq(r.stats.engaged, [A], '被叫住的是发布者,不是孩子');
});

test('FND610-2 发布者在半径内、别的大人站得更近 ⇒ 放行;并列同点且对方排在名册前面也放行', () => {
  const near = rig({ npcs: [{ id: B, x: 50, y: 50.4 }, { id: A, x: 50, y: 52 }], at: { x: 50, y: 50.5 } });
  const out = near.call('ACCEPT');
  eq(out.ok, true, `大人互挡不再成立:${JSON.stringify(out)}`);
  eq(near.stats.engaged, [A]);

  /* 两位居民站在同一点:旧口径取名册靠前者(B),发布者 A 排在后面就被挡 —— 与「谁更近」无关的纯排序副作用。 */
  const tie = rig({ npcs: [{ id: B, x: 50, y: 50 }, { id: A, x: 50, y: 50 }], at: { x: 50, y: 51 } });
  eq(tie.call('ACCEPT').ok, true, '同点并列不看名册顺序');
});

test('FND610-3 发布者在半径外、别人在半径内 ⇒ BOUNTY_TOO_FAR,零副作用(替别人的单交付仍被拒)', () => {
  const world: World = { npcs: [{ id: A, x: 50, y: 50 }, { id: B, x: 50, y: 53.3 }, { id: KID, x: 50, y: 53.9 }], at: { x: 50, y: 52.6 + 0.0 } };
  const r = rig(world);
  /* 玩家在 (50, 52.6):A 距 2.6(外),B 距 0.7、KID 距 1.3(都在内)—— 站在别人身边接 A 的单。 */
  eq(r.call('ACCEPT') as unknown, TOO_FAR, '站在 B / 孩子身边不许接 A 的单');
  eq(r.call('TURN_IN') as unknown, TOO_FAR, '同一道门拦 TURN_IN');
  eq(r.stats.accepts, 0, '被拒时板端口一次都没叫到');
  eq(r.stats.turnIns, 0);
  eq(r.stats.engaged, [], '被拒零副作用:居民不该被叫住');
});

test('FND610-4 半径含边界:恰好 2.5 放行,2.5000001 拒;周围有没有别人都一样', () => {
  for (const crowd of [false, true]) {
    const others: P[] = crowd ? [{ id: B, x: 50, y: 52.4 }, { id: KID, x: 50, y: 52.5 }] : [];
    const edge = rig({ npcs: [{ id: A, x: 50, y: 50 }, ...others], at: { x: 50, y: 52.5 } });
    eq(edge.call('ACCEPT').ok, true, `恰好 ${RADIUS} 格应放行(crowd=${crowd})`);
    const past = rig({ npcs: [{ id: A, x: 50, y: 50 }, ...others], at: { x: 50, y: 52.5000001 } });
    eq(past.call('ACCEPT') as unknown, TOO_FAR, `${RADIUS}+1e-7 格应拒(crowd=${crowd})`);
  }
});

test('FND610-5 位置缺失与非有限读数:发布者不在表里 / 坐标非有限 ⇒ TOO_FAR;表是 null ⇒ NOT_IMPLEMENTED;玩家位置缺失 ⇒ 不是 TOO_FAR', () => {
  eq(rig({ npcs: [{ id: B, x: 50, y: 50 }], at: { x: 50, y: 50 } }).call('ACCEPT') as unknown, TOO_FAR, '发布者不在位置表');
  eq(rig({ npcs: [], at: { x: 50, y: 50 } }).call('ACCEPT') as unknown, TOO_FAR, '空表同理');
  for (const at of [{ x: Number.NaN, y: 50 }, { x: 50, y: Infinity }, { x: -Infinity, y: Number.NaN }]) {
    eq(rig({ npcs: [{ id: A, x: 50, y: 50 }], at }).call('ACCEPT') as unknown, TOO_FAR, `玩家坐标 ${JSON.stringify(at)}`);
  }
  eq(rig({ npcs: [{ id: A, x: Number.NaN, y: 50 }], at: { x: 50, y: 50 } }).call('ACCEPT') as unknown, TOO_FAR, '发布者坐标 NaN');
  const nul = rig({ npcs: null, at: { x: 50, y: 50 } }).call('ACCEPT');
  eq(nul.kind, 'NOT_IMPLEMENTED', '位置表是 null = 这个世界的居民是静态表,悬赏没接线');
  const noPos = rig({ npcs: [{ id: A, x: 50, y: 50 }], at: null }).call('ACCEPT');
  eq(noPos.kind, 'INVALID');
  ok(noPos.reason !== 'BOUNTY_TOO_FAR', `位置缺失与「太远」不是一回事:${noPos.reason}`);
});

test('FND610-6 报文里的 npcId 不参与:谎称发布者没用,写别人也不挡', () => {
  const far = rig({ npcs: [{ id: A, x: 50, y: 50 }, { id: B, x: 50, y: 53 }], at: { x: 50, y: 53 } });
  eq(far.call('ACCEPT', { npcId: A }) as unknown, TOO_FAR, '站在 B 旁边谎称 npcId = A 也不行');
  const near = rig({ npcs: [{ id: A, x: 50, y: 50 }, { id: B, x: 50, y: 60 }], at: { x: 50, y: 51 } });
  eq(near.call('ACCEPT', { npcId: B }).ok, true, '发布者就在身边,报文写别人不影响');
});

test('FND610-7 TURN_IN 与 ACCEPT 同一道门:发布者在内(孩子更近)放行并叫住发布者;发布者在外拒且板端口零调用', () => {
  const inside = rig({ npcs: [{ id: A, x: 50, y: 50 }, { id: KID, x: 50, y: 51.5 }], at: { x: 50, y: 51.4 } });
  const out = inside.call('TURN_IN');
  eq(out.ok, true, `${JSON.stringify(out)}`);
  eq(inside.stats.turnIns, 1);
  eq(inside.stats.engaged, [A]);
  const outside = rig({ npcs: [{ id: A, x: 50, y: 50 }, { id: KID, x: 50, y: 53.5 }], at: { x: 50, y: 53.4 } });
  eq(outside.call('TURN_IN') as unknown, TOO_FAR);
  eq(outside.stats.turnIns, 0, '板的 turnIn 一次都没被叫到');
});

test('FND610-8 被围住:三位居民贴身、发布者最远但仍在半径内 ⇒ 放行;挪到半径外 ⇒ 拒', () => {
  const ring = (ay: number): World => ({
    npcs: [{ id: B, x: 50.3, y: 50 }, { id: C, x: 49.7, y: 50 }, { id: KID, x: 50, y: 50.3 }, { id: A, x: 50, y: ay }],
    at: { x: 50, y: 50 },
  });
  eq(rig(ring(52.4)).call('ACCEPT').ok, true, '发布者 2.4 格外、三人贴身');
  eq(rig(ring(52.6)).call('ACCEPT') as unknown, TOO_FAR, '发布者 2.6 格外');
});

report('WS-FND-610');
