/**
 * WS-FND-623 · cr5impl 车道(成年孩子家点拴绳,方案 C):真接线 —— 孩子内核把成年的孩子拴在床格 12 格内,同一个 live 里的原居民照常走远。
 *
 * ## 口径
 * ```text
 *   `createNpcLive` + 持久库(内存库)+ 繁衍选项 = 有第二个内核实例(孩子内核)。直接往库里种一个**成年**的孩子
 *   (同 WS-FND-589-3 的做法:阶段 ADULT、`state.breed` 带床格),入册后由孩子内核带着走:
 *     · 孩子内核建在 `createNpcSim(kidStore, port, { leashAll: true })` 上(名册视图里全是孩子),成年的孩子仍被拴在床格 12 格内;
 *     · 原居民内核不传第三参 ⇒ 同一个 live 里的原居民巡逻半径仍是 `NPC_PATROL_RADIUS`(14),会走出 12 格。
 *   没有采集 / 狩猎口、玩家站得远(不进社交距离)⇒ 两边之间没有共享状态,只剩巡逻;
 *   所以这里量的是「接线有没有把口接对」,不是行为面(行为面见 622)。
 * ```
 *
 * 运行:`node tests/WS-FND-623-child-tether-live.test.ts`(Node 24 直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { NPC_CHILD_HOME_RADIUS } from '../server/src/npc/npc_sim.ts';
import { GAME_DAY_MS, withBreedState } from '../server/src/npc/npc_breed.ts';

const ROOM = 'r_tether_623';
const SEED = 623;
const T0 = 100 * GAME_DAY_MS;
const WSIZE = 200;
const BED1 = 517;
const BED2 = 518;
const KID = 'npc_kid_adult';
/** 内核坐标 = 床格 + 0.5。 */
const KID_HOME = { x: 104.5, y: 104.5 };
const EPS = 1e-6;
/** 9000 拍 = 1125 秒:每位居民几十个巡逻目标,足够看出「走得出 12 格」。 */
const BEATS = 9000;

type Cell = { x: number; y: number };

const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));
const HOMES = new Map(DEFS.map((d) => [d.id, { x: d.home.x + 0.5, y: d.home.y + 0.5 }]));

/** 极简世界:只有越界即阻挡;玩家站在 (140,108),离床格与居民都 > 社交距离 24、< 近处距离 48;没有采集 / 狩猎口。 */
function mkWorld(): NpcLiveWorld {
  return {
    mapSize: () => WSIZE,
    townCenter: () => ({ x: 20, y: 20 }),
    townRadius: () => 20,
    players: () => [{ id: 'p1', x: 140, y: 108 }],
    blocked: (x, y) => {
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE;
    },
  };
}

function rect(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x, y });
  return out;
}
/** 内部 13×13、左上内角 (100,100) ⇒ 民居 `room@100,100`;床位 `bed@104,104#0`。 */
const HOUSE = rect(100, 100, 112, 112);
const BEDS = new Map<string, number>([['104,104', BED1], ['108,104', BED2]]);

function runLive() {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  store.upsertNpc({
    npcId: KID, roomId: ROOM, name: '成年孩子', stage: 'ADULT', level: 1, xp: 0,
    classes: {}, traits: [], parents: [], homeRoomId: null,
    state: withBreedState({}, { bornAtMs: T0 - 5 * GAME_DAY_MS, bed: { homeRoomId: 'room@100,100', bedKey: 'bed@104,104#0' } }),
  });
  const live = createNpcLive(mkWorld(), DEFS, ROOM, SEED, store, {
    houses: () => [HOUSE],
    objAt: (x, y) => BEDS.get(`${x},${y}`) ?? 0,
    nowMs: () => clock.t,
    onRoster: () => { /* 判据只看位置表 */ },
  });
  const ids = live.positions().map((p) => p.id);
  const first = live.positions().find((p) => p.id === KID);
  const maxFromHome = new Map<string, number>();
  let frame = 0;
  for (let beat = 0; beat < BEATS; beat += 1) {
    for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); }
    for (const p of live.positions()) {
      const h = p.id === KID ? KID_HOME : HOMES.get(p.id)!;
      maxFromHome.set(p.id, Math.max(maxFromHome.get(p.id) ?? 0, Math.hypot(p.x - h.x, p.y - h.y)));
    }
  }
  return { ids, first, maxFromHome, stats: live.breedStats() };
}

const r = runLive();

test('FND623-1 前置:成年的孩子在位置表里、站在床格中心;没有出生、没有错误(这是一个只剩巡逻的世界)', () => {
  eq(r.ids, [...DEFS.map((d) => d.id), KID], '位置表 = 6 位原居民 + 成年的孩子');
  eq(r.first, { id: KID, x: KID_HOME.x, y: KID_HOME.y }, '起点 = 床格中心');
  eq([r.stats!.births, r.stats!.errors], [0, 0], '没有出生、没有错误');
});

test('FND623-2 成年的孩子被孩子内核拴在床格 12 格内,而且确实在走', () => {
  const m = r.maxFromHome.get(KID)!;
  ok(m <= NPC_CHILD_HOME_RADIUS + EPS, `★ 成年的孩子离床格最远 ${m.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
  ok(m > 2, `成年的孩子确实在走(离床格最远 ${m.toFixed(2)} > 2)`);
});

test('FND623-3 同一个 live 里的原居民不被拴:至少有一位走出了家点 12 格(原居民内核没传口)', () => {
  const beyond = DEFS.map((d) => d.id).filter((id) => r.maxFromHome.get(id)! > NPC_CHILD_HOME_RADIUS + 0.5);
  ok(beyond.length >= 1, `★ 走出 12 格的原居民:${beyond.join(',') || '无'};各自最远 ${DEFS.map((d) => `${d.id}=${r.maxFromHome.get(d.id)!.toFixed(2)}`).join(' ')}`);
});

report('WS-FND-623-child-tether-live');
