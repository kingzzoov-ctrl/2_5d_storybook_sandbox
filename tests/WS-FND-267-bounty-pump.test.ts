/**
 * WS-FND-267 · 悬赏板的世界挂钩(`WorldSim.attachBounty` / `bountyBoardPort` / tick 里的一行)。
 *
 * 守的是编排层与玩法层的边界:`world_sim.ts` 只声明结构化的 `BountyHook`(与 `NpcLiveHook` 同构),
 * 不 import `quests/`;实现由装配层(`index.ts`)造出来再挂上。这里只验钩子本身:
 *   1. 没挂钩 ⇒ `bountyBoardPort()` 为 null(动作层据此回 NOT_IMPLEMENTED);挂了 ⇒ 原样返回钩子的 host;摘掉 ⇒ 又是 null;
 *   2. `sim.tick()` 每拍恰好调钩子的 `tick()` 一次;没挂 / 摘掉后一次也不调;
 *   3. 钩子在居民 tick 之后(同一拍里居民先动、悬赏泵后跑),顺序不许反。
 * 泵本体(到期清理、提案节流、故障隔离)与 `index.ts` 的真装配判据在 T1 / T2 的真文件合入后追加到本套件。
 *
 * 编号说明:方案(`plan_bounty_board.md`)里写的是 264,但 264 已被「提案器」占用,悬赏车道统一顺延 +3。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-267-bounty-pump.test.ts
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import type { BountyBoardPort, BountyHostPort } from '../server/src/npc/bounty_port.ts';

/** 一个什么都不做的板端口:本套件只关心挂钩,不关心板的行为。 */
function nullBoard(): BountyBoardPort {
  return {
    list: () => [],
    accept: () => ({ ok: false, reason: 'QUEST_NOT_FOUND' }),
    turnIn: () => ({ ok: false, reason: 'QUEST_NOT_FOUND' }),
    issuerOf: () => null,
  };
}

function hostPort(): BountyHostPort {
  return { board: nullBoard(), nowMs: () => 1_000 };
}

test('FND267-1 bountyBoardPort():没挂 ⇒ null;挂了 ⇒ 原样返回钩子的 host;摘掉 ⇒ 又是 null', () => {
  const sim = new WorldSim({ sizeCells: 32 });
  eq(sim.bountyBoardPort(), null, '没挂悬赏钩子 ⇒ null');
  const host = hostPort();
  sim.attachBounty({ host, tick: () => undefined });
  ok(sim.bountyBoardPort() === host, '挂了 ⇒ 原样返回钩子的 host(同一个对象,不拷贝)');
  sim.attachBounty(null);
  eq(sim.bountyBoardPort(), null, '摘掉之后 ⇒ null');
});

test('FND267-2 sim.tick() 每拍恰好调一次钩子的 tick();没挂 / 摘掉后一次也不调', () => {
  const sim = new WorldSim({ sizeCells: 32 });
  let n = 0;
  const hook = { host: hostPort(), tick: (): void => { n += 1; } };
  sim.tick();
  eq(n, 0, '没挂时 tick 不调');
  sim.attachBounty(hook);
  sim.tick();
  eq(n, 1, '挂上后一拍调 1 次');
  sim.tick();
  sim.tick();
  eq(n, 3, '三拍共 3 次(不是每拍多调,也不是按慢帧才调)');
  sim.attachBounty(null);
  sim.tick();
  eq(n, 3, '摘掉后不再调');
});

test('FND267-3 同一拍里居民 tick 先、悬赏 tick 后(泵可能读居民库存,顺序反了会读到上一拍的库)', () => {
  const sim = new WorldSim({ sizeCells: 32 });
  const order: string[] = [];
  sim.attachNpcLive({
    tick: () => { order.push('npc'); },
    wirePositions: () => [],
    nearestWire: () => null,
    engage: () => false,
  });
  sim.attachBounty({ host: hostPort(), tick: () => { order.push('bounty'); } });
  sim.tick();
  eq(order, ['npc', 'bounty'], '一拍内的调用顺序');
});

report('WS-FND-267');
