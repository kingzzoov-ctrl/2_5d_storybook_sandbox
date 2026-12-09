/**
 * WS-FND-611 · cr4 车道:真居民内核 + 真孩子名册上的悬赏「够得着发布者」。
 *
 * ## 为什么
 * 610 用手搓宿主证明了处理器的判距口径;这里把宿主换成真的:真 `createNpcLive`(原居民内核 + 孩子内核),
 * 真的繁衍出生一个孩子,真的 `wirePositions()` / `nearestWire()` 接给真的 `bountyBoard` 处理器。
 * 孩子出生在床格、紧贴屋里的大人,是「孩子比发布者更近」最自然的现场(kid 车道实测约 2.1% 的交付尝试被它挡住)。
 *
 * ## 口径
 * ```text
 *   · 前提(必须先成立,否则判据是空的):玩家站在孩子身边偏向某位大人一侧,真 nearestWire 的最近者是孩子
 *   · 该大人是发布者且在 NPC_TALK_RADIUS 内 ⇒ ACCEPT 放行(旧口径回 BOUNTY_TOO_FAR)
 *   · 走动 80 拍、逐拍采样:对七位居民(六位原居民 + 孩子)×玩家的一圈位置,
 *     处理器放行 ⇔ 发布者本人的真实线上位置离玩家 ≤ NPC_TALK_RADIUS(与谁更近无关)
 *   · 孩子站在玩家身边、发布者远在镇上 ⇒ BOUNTY_TOO_FAR,零副作用
 *   · 孩子自己当发布者(新玩法,目前悬赏泵不会选他)同一道门放行
 * ```
 * 夹具同 WS-FND-586:真装配的世界只有越界阻挡、一位玩家站在居民堆里;「居民被叫住」用假的 `npcEngage` 计数,
 * 不真去 `live.engage`(那会让居民站住、改变后续采样的位置)。回调一律同步。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-611-bounty-reach-live-kid.test.ts`
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLive, NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import { NPC_TALK_RADIUS } from '../server/src/npc/defs.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { BREED_DRIVER_INTERVAL_MS, listBredChildren } from '../server/src/npc/breed_driver.ts';
import { BREED_FOOD_COST, GAME_DAY_MS } from '../server/src/npc/npc_breed.ts';
import type { LivingWorldStore } from '../server/src/npc/livingworld_types.ts';
import type { BountyBoardPort } from '../server/src/npc/bounty_port.ts';
import { bountyBoard } from '../server/src/net/actions/bounty_board.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';
import type { ActionOutcome, ActionPayload, WorldSaveHost } from '../server/src/net/room.ts';

const ROOM = 'r_reach_611';
const SEED = 611;
const T0 = 100 * GAME_DAY_MS;
const WSIZE = 200;
const BERRY = 121;
const BED1 = 517;
const BED2 = 518;
const QUEST = 'dyn_r1_00000001';

type Pt = { x: number; y: number };

/** 六位居民,家点同 WS-FND-586(五位在屋子 16 格以内,npc_w_p 在镇上)。 */
const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));
const IN_HOUSE = ['npc_w_a', 'npc_w_b', 'npc_w_c', 'npc_w_d', 'npc_w_e'];

function mkWorld(): NpcLiveWorld {
  return {
    mapSize: () => WSIZE,
    townCenter: () => ({ x: 20, y: 20 }),
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 108, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE;
    },
  };
}

function rect(x0: number, y0: number, x1: number, y1: number): Pt[] {
  const out: Pt[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x, y });
  return out;
}
const HOUSE = rect(100, 100, 112, 112);
const BEDS = new Map<string, number>([['104,104', BED1], ['108,104', BED2]]);

interface Rig {
  live: NpcLive;
  store: LivingWorldStore;
  walk(n: number): void;
  cycle(): void;
}

function mk(): Rig {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const live = createNpcLive(mkWorld(), DEFS, ROOM, SEED, store, {
    houses: () => [HOUSE],
    objAt: (x, y) => BEDS.get(`${x},${y}`) ?? 0,
    nowMs: () => clock.t,
    onRoster: () => { /* 名册变化只需要内核自己吸收 */ },
  });
  let frame = 0;
  const walk = (n: number): void => {
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); }
  };
  return { live, store, walk, cycle(): void { clock.t += BREED_DRIVER_INTERVAL_MS; walk(1); } };
}

/** 出生现场:预热一拍让调度者起算,喂够育儿食物与亲密度,再走一个周期 ⇒ 恰好出生一个孩子。 */
function birth(): { r: Rig; kidId: string } {
  const r = mk();
  r.walk(1);
  for (const a of IN_HOUSE) {
    r.store.adjustNpcItem(a, BERRY, BREED_FOOD_COST);
    for (const b of IN_HOUSE) {
      if (a !== b) r.store.upsertRelation({ npcId: a, targetId: b, targetType: 'NPC', affinity: 80, trust: 0, memorySummary: '' });
    }
  }
  eq(listBredChildren(r.store, ROOM).length, 0, '前提:出生之前库里没有孩子');
  r.cycle();
  const kids = listBredChildren(r.store, ROOM);
  eq(kids.length, 1, '前提:这一个周期恰好出生一个孩子');
  return { r, kidId: kids[0]!.npcId };
}

/** 真内核当宿主、手搓板端口当板:发布者由调用方指定;`effects` 数板端口与 `npcEngage` 被叫到的次数。 */
function call(live: NpcLive, issuer: string, at: Pt | null, op: 'ACCEPT' | 'TURN_IN' = 'ACCEPT'): { out: ActionOutcome; effects: number } {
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
    npcWirePositions: () => live.wirePositions(),
    npcNearestWire: (x: number, y: number, r: number) => live.nearestWire(x, y, r),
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

const tooFar = (o: ActionOutcome): boolean => !o.ok && o.kind === 'INVALID' && o.reason === 'BOUNTY_TOO_FAR';

test('FND611-1 出生当拍:玩家站在孩子身边偏向大人一侧(真最近者是孩子)⇒ 发布者在半径内就放行', () => {
  const { r, kidId } = birth();
  const wire = r.live.wirePositions();
  const kid = wire.find((p) => p.id === kidId)!;
  let tested = 0;
  for (const a of wire) {
    if (!IN_HOUSE.includes(a.id)) continue;
    const d = Math.hypot(a.x - kid.x, a.y - kid.y);
    if (!(d > 0.6 && d <= 2.8)) continue;
    const at = { x: kid.x + (0.3 * (a.x - kid.x)) / d, y: kid.y + (0.3 * (a.y - kid.y)) / d };
    eq(r.live.nearestWire(at.x, at.y, NPC_TALK_RADIUS)?.id, kidId, `前提:真内核在 ${a.id} 一侧的最近者是孩子(旧口径会在这里拒)`);
    const acc = call(r.live, a.id, at, 'ACCEPT');
    eq(acc.out.ok, true, `发布者 ${a.id} 离玩家 ${(d - 0.3).toFixed(2)} 格,孩子 0.3 格:${JSON.stringify(acc.out)}`);
    eq(acc.effects, 2, '板端口 accept 一次 + 叫住发布者一次');
    const turn = call(r.live, a.id, at, 'TURN_IN');
    eq(turn.out.ok, true, `TURN_IN 同一道门:${JSON.stringify(turn.out)}`);
    tested += 1;
  }
  ok(tested >= 1, `前提:出生当拍至少有一位大人贴着孩子(0.6 < 距离 ≤ 2.8),实际 ${tested}`);
});

test('FND611-2 走动 80 拍逐拍采样:放行 ⇔ 发布者本人的真实线上位置 ≤ 半径(与谁更近无关);旧口径会误拒的点不少于 20 个', () => {
  const { r, kidId } = birth();
  const OFFS: Array<[number, number]> = [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5], [2.6, 0], [0, 2.6], [-2.6, 0]];
  let queries = 0;
  let inReach = 0;
  let oldWouldBlock = 0;
  for (let beat = 0; beat < 80; beat += 1) {
    r.walk(1);
    if (beat % 4 !== 0) continue;
    const wire = r.live.wirePositions();
    ok(wire.some((p) => p.id === kidId), '前提:孩子在位置表里');
    for (const anchor of wire) {
      for (const [ox, oy] of OFFS) {
        const at = { x: anchor.x + ox, y: anchor.y + oy };
        for (const issuer of wire) {
          const want = Math.hypot(at.x - issuer.x, at.y - issuer.y) <= NPC_TALK_RADIUS;
          const got = call(r.live, issuer.id, at, 'ACCEPT');
          eq(got.out.ok, want, `beat ${beat} 玩家 (${at.x.toFixed(2)}, ${at.y.toFixed(2)}) 发布者 ${issuer.id} (${issuer.x.toFixed(2)}, ${issuer.y.toFixed(2)})`);
          if (!got.out.ok) eq(tooFar(got.out), true, '拒绝一律是机器码 BOUNTY_TOO_FAR');
          eq(got.effects, want ? 2 : 0, '放行 ⇒ 板口 + 叫住;拒绝 ⇒ 零副作用');
          queries += 1;
          if (want) {
            inReach += 1;
            if (r.live.nearestWire(at.x, at.y, NPC_TALK_RADIUS)?.id !== issuer.id) oldWouldBlock += 1;
          }
        }
      }
    }
  }
  ok(queries >= 2000, `前提:采样量够大(${queries})`);
  ok(inReach >= 200, `前提:放行的点不少(${inReach})`);
  ok(oldWouldBlock >= 20, `前提:真内核上「发布者在半径内、最近者却是别人」的点至少 20 个(旧口径会误拒),实际 ${oldWouldBlock}`);
});

test('FND611-3 孩子站在玩家身边、发布者远在镇上 ⇒ BOUNTY_TOO_FAR,零副作用(站在孩子身边不能替镇上居民的单交付)', () => {
  const { r, kidId } = birth();
  const kid = r.live.wirePositions().find((p) => p.id === kidId)!;
  const far = r.live.wirePositions().find((p) => p.id === 'npc_w_p')!;
  ok(Math.hypot(far.x - kid.x, far.y - kid.y) > 50, '前提:npc_w_p 在镇上,离孩子很远');
  for (const op of ['ACCEPT', 'TURN_IN'] as const) {
    const res = call(r.live, 'npc_w_p', { x: kid.x, y: kid.y }, op);
    eq(tooFar(res.out), true, `${op}:${JSON.stringify(res.out)}`);
    eq(res.effects, 0, `${op}:被拒零副作用`);
  }
});

test('FND611-4 孩子自己当发布者(新玩法,目前悬赏泵不选他)也过同一道门:站在他身边放行,站远了拒', () => {
  const { r, kidId } = birth();
  const kid = r.live.wirePositions().find((p) => p.id === kidId)!;
  eq(call(r.live, kidId, { x: kid.x + 0.4, y: kid.y }, 'ACCEPT').out.ok, true, '站在孩子身边接孩子的单');
  eq(tooFar(call(r.live, kidId, { x: kid.x + 2.6, y: kid.y }, 'ACCEPT').out), true, '离孩子 2.6 格拒');
});

test('FND611-5 位置缺失:玩家权威位置为 null ⇒ 不是 TOO_FAR(说清链路问题);发布者不在位置表 ⇒ TOO_FAR', () => {
  const { r } = birth();
  const noPos = call(r.live, 'npc_w_a', null, 'ACCEPT');
  eq(noPos.out.kind, 'INVALID');
  ok(!tooFar(noPos.out), `位置缺失与「太远」不是一回事:${JSON.stringify(noPos.out)}`);
  const ghost = call(r.live, 'npc_not_in_wire', { x: 105, y: 105 }, 'ACCEPT');
  eq(tooFar(ghost.out), true, '发布者不在位置表里 ⇒ 太远');
  eq(ghost.effects, 0);
});

report('WS-FND-611');
