/**
 * WS-FND-613 · cr4 车道:悬赏「够得着发布者」的性质判据(随机布局,确定性种子)。
 *
 * ## 为什么
 * 610 是人工挑的点,611 是真内核上的采样;这里换一个角度:把「最近者」换成「发布者本人在半径内」之后,
 * 防线有没有被削弱?`bounty_board.ts` 头注释写的攻击面是「站在 A 旁边替 B 的单交付」。
 * 这条攻击成立的前提是:玩家离发布者 B 超过 NPC_TALK_RADIUS,却能让服务端放行。
 * 所以防线的**本质**是「放行 ⇒ 发布者本人在半径内」(永不假放行),「最近者」只是实现它的一种(过严的)办法。
 * 随机布局下逐个验这条性质,并反向验「发布者在半径内 ⇒ 一定放行」(不再被别人遮挡)。
 *
 * ## 口径
 * ```text
 *   · 400 个随机布局(2~8 位居民含孩子 id 形态,6×6 格内,发布者与玩家位置都随机),ACCEPT 与 TURN_IN 各问一次:
 *       放行  ⇔  玩家到发布者的距离 ≤ NPC_TALK_RADIUS(含边界);拒绝一律是 BOUNTY_TOO_FAR,零副作用
 *   · 攻击面:发布者在半径外时,玩家贴在任何一位别的居民身上(距离 0)也拒
 *   · 居民在位置表里的顺序不影响结果(旧口径并列时取名册靠前者,是顺序副作用)
 *   · 前提(否则判据是空的):放行、拒绝、「旧口径会误拒」、「拒绝时半径内有别人」各不少于下限
 * ```
 * 回调一律同步(`harness.test()` 不等待 async)。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-613-bounty-reach-property.test.ts`
 */

import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { bountyBoard } from '../server/src/net/actions/bounty_board.ts';
import { NPC_TALK_RADIUS } from '../server/src/npc/defs.ts';
import type { BountyBoardPort } from '../server/src/npc/bounty_port.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';
import type { ActionOutcome, ActionPayload, WorldSaveHost } from '../server/src/net/room.ts';

const QUEST = 'dyn_r1_00000001';
const LAYOUTS = 400;

interface P { id: string; x: number; y: number }
interface Pt { x: number; y: number }
interface Attempt { out: ActionOutcome; effects: number }
interface Layout { npcs: P[]; issuer: string; at: Pt }

/** 旧口径的「最近者」(半径含边界、严格小于才替换):只用来数「旧口径会误拒」的点,不参与被测处理器。 */
function nearestOf(list: readonly P[], at: Pt): P | null {
  let best: P | null = null;
  let bestD = Infinity;
  for (const p of list) {
    const d = Math.hypot(at.x - p.x, at.y - p.y);
    if (d <= NPC_TALK_RADIUS && d < bestD) { best = p; bestD = d; }
  }
  return best;
}

function attempt(npcs: readonly P[], issuer: string, at: Pt, op: 'ACCEPT' | 'TURN_IN'): Attempt {
  let effects = 0;
  const port: BountyBoardPort = {
    list: () => [],
    accept: (req) => { effects += 1; return { ok: true, questId: req.questId, issuerNpcId: issuer }; },
    turnIn: (_inv, req) => { effects += 1; return { ok: true, questId: req.questId, issuerNpcId: issuer, delivered: [], rewarded: [] }; },
    issuerOf: (q) => (q === QUEST ? issuer : null),
  };
  const host = {
    bountyBoardPort: () => ({ board: port, nowMs: () => 1_000 }),
    levelOf: () => 1,
    npcWirePositions: () => npcs,
    npcNearestWire: (x: number, y: number) => nearestOf(npcs, { x, y }),
    npcEngage: () => { effects += 1; return true; },
  } as unknown as WorldSaveHost;
  const ctx = {
    actorId: 'p1',
    action: 'BOUNTY_BOARD',
    payload: { op, questId: QUEST } as ActionPayload,
    state: { meta: { tick: 1 } },
    host,
    status: 'OPEN',
    authorize: () => ({ allowed: true }),
    hostPositionOf: () => at,
    itemCountOf: () => 0,
    itemIdsOf: () => [],
    carryCapacityOf: () => 100,
  } as unknown as ActionContext;
  return { out: bountyBoard(ctx), effects };
}

const isTooFar = (o: ActionOutcome): boolean => !o.ok && o.kind === 'INVALID' && o.reason === 'BOUNTY_TOO_FAR';

function makeLayouts(seed: number): Layout[] {
  const rng = mulberry32(seed);
  const out: Layout[] = [];
  for (let k = 0; k < LAYOUTS; k += 1) {
    const n = 2 + Math.floor(rng() * 7);
    const npcs: P[] = [];
    for (let i = 0; i < n; i += 1) {
      npcs.push({ id: i % 3 === 2 ? `npc_kid_${k}_${i}` : `npc_${k}_${i}`, x: 50 + rng() * 6, y: 50 + rng() * 6 });
    }
    const issuer = npcs[Math.floor(rng() * n)]!.id;
    out.push({ npcs, issuer, at: { x: 50 + rng() * 6, y: 50 + rng() * 6 } });
  }
  return out;
}

const issuerOf = (l: Layout): P => l.npcs.find((p) => p.id === l.issuer)!;

test('FND613-1 随机布局:放行 ⇔ 发布者本人离玩家 ≤ 半径;拒绝一律 BOUNTY_TOO_FAR 且零副作用;前提计数够', () => {
  let allowed = 0;
  let denied = 0;
  let oldWouldBlock = 0;
  let deniedWithOthersNear = 0;
  for (const l of makeLayouts(613)) {
    const me = issuerOf(l);
    const want = Math.hypot(l.at.x - me.x, l.at.y - me.y) <= NPC_TALK_RADIUS;
    for (const op of ['ACCEPT', 'TURN_IN'] as const) {
      const got = attempt(l.npcs, l.issuer, l.at, op);
      eq(got.out.ok, want, `${op} 玩家 (${l.at.x.toFixed(3)}, ${l.at.y.toFixed(3)}) 发布者 ${l.issuer} (${me.x.toFixed(3)}, ${me.y.toFixed(3)})`);
      if (!got.out.ok) eq(isTooFar(got.out), true, `${op} 拒绝必须是机器码 BOUNTY_TOO_FAR:${JSON.stringify(got.out)}`);
      eq(got.effects, want ? 2 : 0, `${op} 放行 ⇒ 板口 + 叫住发布者各一次;拒绝 ⇒ 零副作用`);
    }
    if (want) {
      allowed += 1;
      if (nearestOf(l.npcs, l.at)?.id !== l.issuer) oldWouldBlock += 1;
    } else {
      denied += 1;
      if (nearestOf(l.npcs, l.at) !== null) deniedWithOthersNear += 1;
    }
  }
  ok(allowed >= 100, `前提:放行的布局不少于 100(${allowed})`);
  ok(denied >= 100, `前提:拒绝的布局不少于 100(${denied})`);
  ok(oldWouldBlock >= 30, `前提:「发布者在半径内、旧口径的最近者却是别人」的布局不少于 30(${oldWouldBlock})`);
  ok(deniedWithOthersNear >= 30, `前提:「发布者在半径外、半径内却有别人」的布局不少于 30(${deniedWithOthersNear})`);
});

test('FND613-2 攻击面:发布者在半径外时,玩家贴在任何一位别的居民身上(距离 0)也拒;被拒零副作用', () => {
  let tried = 0;
  for (const l of makeLayouts(6130)) {
    const me = issuerOf(l);
    for (const p of l.npcs) {
      if (p.id === l.issuer) continue;
      if (Math.hypot(p.x - me.x, p.y - me.y) <= NPC_TALK_RADIUS) continue;
      for (const op of ['ACCEPT', 'TURN_IN'] as const) {
        const got = attempt(l.npcs, l.issuer, { x: p.x, y: p.y }, op);
        eq(isTooFar(got.out), true, `${op} 站在 ${p.id} 身上替 ${l.issuer} 的单:${JSON.stringify(got.out)}`);
        eq(got.effects, 0, `${op} 被拒零副作用`);
      }
      tried += 1;
    }
  }
  ok(tried >= 300, `前提:「站在别人身上替远处发布者的单」的尝试不少于 300(${tried})`);
});

test('FND613-3 居民在位置表里的顺序不影响结果:反序与旋转后放行 / 拒绝逐位相同', () => {
  let compared = 0;
  for (const l of makeLayouts(61300)) {
    const base = attempt(l.npcs, l.issuer, l.at, 'ACCEPT');
    const reversed = attempt([...l.npcs].reverse(), l.issuer, l.at, 'ACCEPT');
    const rotated = attempt([...l.npcs.slice(1), l.npcs[0]!], l.issuer, l.at, 'ACCEPT');
    eq(reversed.out, base.out, '反序');
    eq(rotated.out, base.out, '旋转');
    compared += 1;
  }
  ok(compared === LAYOUTS, `前提:逐个布局都比过(${compared})`);
});

report('WS-FND-613');
