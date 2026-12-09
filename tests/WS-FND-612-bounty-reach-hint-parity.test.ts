/**
 * WS-FND-612 · cr4 车道:悬赏板面「就在你身边」与服务端 `BOUNTY_TOO_FAR` 同判。
 *
 * ## 为什么
 * 客户端 `stage/bounty_marks.ts#issuerHintOf` 只问「发布者本人离玩家 ≤ 2.5 格吗」,不比最近者;
 * 服务端 `issuerOutOfReach` 原先却要求发布者是半径内的**最近者**。别的居民(孩子或大人)站得更近时,
 * 板面写「就在你身边」、按钮点下去回 `BOUNTY_TOO_FAR`,两端都不报错,玩家只看到「点了没反应」
 * (`bounty_marks.ts` 与 WS-FND-272 头注释描述的正是这种症状)。
 * WS-FND-272 的 FND272-4 只在「每位居民单独站、周围没有别人」的点上对拍,没覆盖到这一格。
 *
 * ## 口径
 * ```text
 *   · 同一份居民位置表上,逐点比较:板面 hint === ISSUER_NEAR_TEXT  ⇔  服务端放行(不回 BOUNTY_TOO_FAR)
 *   · 网格覆盖「别人更近而发布者仍在 2.5 内」的点不少于 60 个(前提,否则判据是空的)
 *   · 边界:恰好 2.5 两端都算近,2.5000001 两端都不算近,周围有没有别人都一样
 *   · 发布者不在名册 / 坐标非有限:板面不印「就在你身边」,服务端也拒
 * ```
 * 注意:客户端读的是玩家的预测位置、服务端读的是权威位置,两者的差不在本套件范围内(本套件两端喂同一个点)。
 * 回调一律同步(`harness.test()` 不等待 async)。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-612-bounty-reach-hint-parity.test.ts`
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ISSUER_NEAR_TEXT, issuerHintOf } from '../client/src/stage/bounty_marks.ts';
import type { IssuerNpc } from '../client/src/stage/bounty_marks.ts';
import { bountyBoard } from '../server/src/net/actions/bounty_board.ts';
import type { BountyBoardPort } from '../server/src/npc/bounty_port.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';
import type { ActionOutcome, ActionPayload, WorldSaveHost } from '../server/src/net/room.ts';

const A = 'npc_a';
const B = 'npc_b';
const KID = 'npc_kid_0123456789ab';
const QUEST = 'dyn_r1_00000001';

interface P { id: string; x: number; y: number }

/** 服务端宿主的「最近者」口径(与真 `npc_live.ts#nearestIn` 同一表达式:半径含边界、严格小于才替换)。 */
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

/** 服务端是否放行:真 `bountyBoard` 处理器 + 手搓宿主。 */
function serverAllows(npcs: readonly P[], issuer: string, at: { x: number; y: number }): boolean {
  const port: BountyBoardPort = {
    list: () => [],
    accept: (req) => ({ ok: true, questId: req.questId, issuerNpcId: issuer }),
    turnIn: (_inv, req) => ({ ok: true, questId: req.questId, issuerNpcId: issuer, delivered: [], rewarded: [] }),
    issuerOf: (q) => (q === QUEST ? issuer : null),
  };
  const host = {
    bountyBoardPort: () => ({ board: port, nowMs: () => 1_000 }),
    levelOf: () => 1,
    npcWirePositions: () => npcs,
    npcNearestWire: (x: number, y: number, r: number) => nearestOf(npcs, x, y, r),
    npcEngage: () => true,
  } as unknown as WorldSaveHost;
  const ctx = {
    actorId: 'p1',
    action: 'BOUNTY_BOARD',
    payload: { op: 'ACCEPT', questId: QUEST } as ActionPayload,
    state: { meta: { tick: 1 } },
    host,
    status: 'OPEN',
    authorize: () => ({ allowed: true }),
    hostPositionOf: () => at,
    itemCountOf: () => 0,
    itemIdsOf: () => [],
    carryCapacityOf: () => 100,
  } as unknown as ActionContext;
  const out: ActionOutcome = bountyBoard(ctx);
  return out.ok;
}

const roster = (npcs: readonly P[]): IssuerNpc[] => npcs.map((n) => ({ id: n.id, name: `名${n.id}`, x: n.x, y: n.y }));
const hintSaysNear = (npcs: readonly P[], issuer: string, x: number, y: number): boolean =>
  issuerHintOf(roster(npcs), issuer, x, y).hint === ISSUER_NEAR_TEXT;

test('FND612-1 网格逐点对拍:板面说「就在你身边」⇔ 服务端放行;「别人更近」的点不少于 60 个', () => {
  const layouts: P[][] = [
    [{ id: A, x: 50, y: 50 }, { id: B, x: 50.8, y: 50.3 }],
    [{ id: A, x: 50, y: 50 }, { id: KID, x: 49.4, y: 51.1 }],
    [{ id: B, x: 50, y: 50.2 }, { id: A, x: 50, y: 50 }, { id: KID, x: 51.3, y: 49.1 }],
  ];
  let points = 0;
  let someoneCloser = 0;
  for (const npcs of layouts) {
    for (let i = 0; i <= 28; i += 1) {
      for (let j = 0; j <= 28; j += 1) {
        const x = 46.5 + i * 0.25;
        const y = 46.5 + j * 0.25;
        const near = hintSaysNear(npcs, A, x, y);
        const allowed = serverAllows(npcs, A, { x, y });
        eq(allowed, near, `布局 ${layouts.indexOf(npcs)} 玩家 (${x}, ${y}):板面${near ? '说近' : '不说近'},服务端${allowed ? '放行' : '拒'}`);
        points += 1;
        if (near && nearestOf(npcs, x, y, 2.5)?.id !== A) someoneCloser += 1;
      }
    }
  }
  ok(points >= 2000, `前提:网格点数够多(${points})`);
  ok(someoneCloser >= 60, `前提:「发布者在 2.5 内、最近者却是别人」的点至少 60 个(旧口径会在这些点上与板面分叉),实际 ${someoneCloser}`);
});

test('FND612-2 边界:恰好 2.5 两端都近,2.5000001 两端都不近;周围有没有别人结果相同', () => {
  for (const crowd of [false, true]) {
    const npcs: P[] = [{ id: A, x: 50, y: 50 }, ...(crowd ? [{ id: B, x: 50, y: 52.4 }, { id: KID, x: 50, y: 52.5 }] : [])];
    eq(hintSaysNear(npcs, A, 50, 52.5), true, `板面:恰好 2.5(crowd=${crowd})`);
    eq(serverAllows(npcs, A, { x: 50, y: 52.5 }), true, `服务端:恰好 2.5(crowd=${crowd})`);
    eq(hintSaysNear(npcs, A, 50, 52.5000001), false, `板面:2.5+1e-7(crowd=${crowd})`);
    eq(serverAllows(npcs, A, { x: 50, y: 52.5000001 }), false, `服务端:2.5+1e-7(crowd=${crowd})`);
  }
});

test('FND612-3 发布者不在名册 / 坐标非有限:板面不印「就在你身边」,服务端也拒', () => {
  const npcs: P[] = [{ id: B, x: 50, y: 50 }, { id: KID, x: 50, y: 50.5 }];
  eq(hintSaysNear(npcs, A, 50, 50), false, '板面:发布者不在名册');
  eq(serverAllows(npcs, A, { x: 50, y: 50 }), false, '服务端:发布者不在位置表');
  const here: P[] = [{ id: A, x: 50, y: 50 }, { id: B, x: 50, y: 50.5 }];
  for (const at of [{ x: Number.NaN, y: 50 }, { x: 50, y: Infinity }, { x: -Infinity, y: Number.NaN }]) {
    eq(hintSaysNear(here, A, at.x, at.y), false, `板面:玩家坐标 ${JSON.stringify(at)}`);
    eq(serverAllows(here, A, at), false, `服务端:玩家坐标 ${JSON.stringify(at)}`);
  }
  const nanIssuer: P[] = [{ id: A, x: Number.NaN, y: 50 }];
  eq(hintSaysNear(nanIssuer, A, 50, 50), false, '板面:发布者坐标 NaN');
  eq(serverAllows(nanIssuer, A, { x: 50, y: 50 }), false, '服务端:发布者坐标 NaN');
});

report('WS-FND-612');
