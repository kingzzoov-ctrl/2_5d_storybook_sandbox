/**
 * WS-FND-624 · cr5impl 车道(成年孩子家点拴绳,方案 C):原居民逐位不变 + 成年孩子真被拴住(预置食物、无采集口的整寿命夹具)。
 *
 * ## 口径
 * ```text
 *   夹具同 cr5 探针 p4f:六位原居民(五位在屋里,一位在镇上)、一座 13×13 的屋子、两张床;每位居民预置
 *   `BREED_FOOD_COST * 400` 件莓果(繁衍要食物)、没有采集 / 狩猎口。没有采集口时孩子内核与原居民内核之间没有任何共享状态
 *   (没有预订表),所以「只有孩子内核传 `{ leashAll: true }`」可以被证成原居民逐位不变,而不是「大概差不多」:
 *     · 原居民的逐拍位置序列(`拍|id|x|y;` 喂 sha256,只含名册里的六位)与**改前代码实测的常量**逐位相同(两个种子);
 *     · 孩子的整段寿命里:CHILD 阶段离床格 ≤ NPC_CHILD_HOME_RADIUS(改前就成立,钉住不回退),
 *       成年之后离床格也 ≤ NPC_CHILD_HOME_RADIUS(改前不成立:成年规则的巡逻半径 14,漂到 13.9);
 *     · 对照:同一段里原居民确实走出过 12 格(夹具不是在一个谁都走不远的世界里空转)。
 *   有采集口时孩子与大人共用预订表,孩子走法一变、原居民抢到的格子就可能变,那一支不要求逐位相同,见 CR 草案「影响面」。
 *   初版哈希常量取自基线树 /tmp/cr5impl_base@3ff132c(在其拷贝上重跑确认仍成立),不取自改动后的树。
 *   之后原居民走法被别的改动有意改过,现行常量的取法见 `PIN` 处注释;下一行说的是初版常量。
 *   本文件在基线拷贝上:FND624-2 绿(钉旧行为)、FND624-3 红(钉新行为);在改动树上全绿。
 * ```
 *
 * 运行:`node tests/WS-FND-624-child-tether-resident-invariance.test.ts`(Node 24 直接跑 .ts)
 */
import { createHash } from 'node:crypto';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createNpcLive } from '../server/src/npc/npc_live.ts';
import type { NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { NPC_CHILD_HOME_RADIUS } from '../server/src/npc/npc_sim.ts';
import { BREED_FOOD_COST, CHILD_GROWTH_MS, GAME_DAY_MS } from '../server/src/npc/npc_breed.ts';
import { RESIDENT_RECIPES, residentFoodValue } from '../server/src/npc/resident_economy.ts';

const ROOM = 'r_tether_624';
const T0 = 100 * GAME_DAY_MS;
const WSIZE = 200;
const BERRY = 121;
const EPS = 1e-6;
/** 内核拍 = 125 ms;6 个游戏日足够出生、成年(3 日)并在成年后走很多圈。 */
const BEAT_MS = 125;
const BEATS = Math.round((6 * GAME_DAY_MS) / BEAT_MS);

const DEFS: readonly NpcDef[] = [
  ['npc_w_c', 107, 113], ['npc_w_a', 105, 105], ['npc_w_e', 109, 109],
  ['npc_w_b', 111, 107], ['npc_w_d', 115, 111], ['npc_w_p', 28, 24],
].map(([id, x, y]) => ({
  id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'],
}));
const IN_HOUSE = ['npc_w_a', 'npc_w_b', 'npc_w_c', 'npc_w_d', 'npc_w_e'];
const SEATS = new Set(DEFS.map((d) => d.id));
const HOMES = new Map(DEFS.map((d) => [d.id, { x: d.home.x + 0.5, y: d.home.y + 0.5 }]));

type Cell = { x: number; y: number };
const HOUSE: Cell[] = [];
for (let y = 100; y <= 112; y += 1) for (let x = 100; x <= 112; x += 1) HOUSE.push({ x, y });
const BEDS = new Map<string, number>([['104,104', 517], ['108,104', 518]]);

/** 极简世界:只有越界即阻挡;玩家站在居民堆里;没有采集 / 狩猎口(两个内核之间无共享状态)。 */
const WORLD: NpcLiveWorld = {
  mapSize: () => WSIZE,
  townCenter: () => ({ x: 20, y: 20 }),
  townRadius: () => 20,
  players: () => [{ id: 'p1', x: 108, y: 108 }],
  blocked: (x, y) => {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    return cx < 0 || cy < 0 || cx >= WSIZE || cy >= WSIZE;
  },
  recipes: () => RESIDENT_RECIPES,
  foodValue: (id) => residentFoodValue(id),
};

interface LifeRun {
  residentHash: string;
  births: number;
  grown: number;
  errors: number;
  childSamples: number;
  adultSamples: number;
  childMax: number;
  adultMax: number;
  adultBeyond: number;
  residentMax: number;
  residentBeyond: number;
}

function runLife(seed: number): LifeRun {
  const store = createMemoryLivingWorldStore();
  const clock = { t: T0 };
  const kidHome = new Map<string, Cell>();
  const live = createNpcLive(WORLD, DEFS, ROOM, seed, store, {
    houses: () => [HOUSE],
    objAt: (x, y) => BEDS.get(`${x},${y}`) ?? 0,
    nowMs: () => clock.t,
    onRoster: (kids) => { for (const k of kids) kidHome.set(k.npcId, { x: k.home.x + 0.5, y: k.home.y + 0.5 }); },
  });
  let frame = 0;
  const step = (): void => { clock.t += BEAT_MS; for (let k = 0; k < 4; k += 1) { frame += 1; live.tick(frame); } };
  step();
  for (const a of IN_HOUSE) {
    store.adjustNpcItem(a, BERRY, BREED_FOOD_COST);
    for (const b of IN_HOUSE) {
      if (a !== b) store.upsertRelation({ npcId: a, targetId: b, targetType: 'NPC', affinity: 80, trust: 0, memorySummary: '' });
    }
  }
  for (const d of DEFS) store.adjustNpcItem(d.id, BERRY, BREED_FOOD_COST * 400);

  const h = createHash('sha256');
  const r: LifeRun = {
    residentHash: '', births: 0, grown: 0, errors: 0, childSamples: 0, adultSamples: 0, childMax: 0, adultMax: 0,
    adultBeyond: 0, residentMax: 0, residentBeyond: 0,
  };
  for (let beat = 1; beat <= BEATS; beat += 1) {
    step();
    for (const p of live.positions()) {
      if (SEATS.has(p.id)) {
        h.update(`${beat}|${p.id}|${p.x}|${p.y};`);
        const d = Math.hypot(p.x - HOMES.get(p.id)!.x, p.y - HOMES.get(p.id)!.y);
        r.residentMax = Math.max(r.residentMax, d);
        if (d > NPC_CHILD_HOME_RADIUS) r.residentBeyond += 1;
        continue;
      }
      const home = kidHome.get(p.id);
      if (home === undefined) continue;
      const stage = store.getNpc(p.id)?.stage;
      const d = Math.hypot(p.x - home.x, p.y - home.y);
      if (stage === 'CHILD') {
        r.childSamples += 1;
        r.childMax = Math.max(r.childMax, d);
      } else if (stage === 'ADULT') {
        r.adultSamples += 1;
        r.adultMax = Math.max(r.adultMax, d);
        if (d > NPC_CHILD_HOME_RADIUS) r.adultBeyond += 1;
      }
    }
  }
  const s = live.breedStats()!;
  r.residentHash = h.digest('hex');
  r.births = s.births;
  r.grown = s.grown;
  r.errors = s.errors;
  return r;
}

/** 改前代码(基线副本 /tmp/cr5_red)实测:两个种子下六位原居民的逐拍位置序列 sha256。
 *  2026-12-25 重取(origin/main@2ecb763):#215(e00995b)有意让已到家开工的成年居民续完原计时,原居民走法随之改变。
 *  在 3ece303 上临时删掉那段判断,本套件即回到 4/4(旧值 624 `d0c5af2b…`、6240 `2e06b362…`)。
 *  新值在内核带与不带 `leashAll` 时逐位相同,本条要守的不变性没有变。 */
const PIN: Readonly<Record<number, string>> = {
  624: '8b4a90d8363615d7a24736700881b0350139ae999866f91eee8c3aa4652ea140',
  6240: '6113ede601e681eaa656a07e5c390376c1c5b1873db4a0c5e1f95086cff7a790',
};
const SEEDS = [624, 6240];
const runs = new Map(SEEDS.map((s) => [s, runLife(s)]));

test('FND624-1 前置:孩子出生并长成大人、没有调度者错误;成年样本拍足够多(判据不是在一个没有孩子的世界里空转)', () => {
  ok(CHILD_GROWTH_MS === 3 * GAME_DAY_MS, `前置:成年要 3 个游戏日(${CHILD_GROWTH_MS / GAME_DAY_MS})`);
  for (const s of SEEDS) {
    const r = runs.get(s)!;
    ok(r.births >= 1, `种子 ${s}:出生 ${r.births} ≥ 1`);
    ok(r.grown >= 1, `种子 ${s}:长成大人 ${r.grown} ≥ 1`);
    eq(r.errors, 0, `种子 ${s}:调度者没有出错`);
    ok(r.childSamples > 1000, `种子 ${s}:CHILD 样本拍 ${r.childSamples} > 1000`);
    ok(r.adultSamples > 10000, `种子 ${s}:成年孩子样本拍 ${r.adultSamples} > 10000`);
  }
});

test('FND624-2 ★ 原居民的逐拍位置序列与改前逐位相同(两个种子;补丁只动孩子内核)', () => {
  for (const s of SEEDS) eq(runs.get(s)!.residentHash, PIN[s], `种子 ${s}:原居民位置序列 sha256 与改前相同`);
});

test('FND624-3 ★ 成年的孩子也被拴在床格 12 格内(CHILD 阶段改前就成立,成年阶段改前不成立)', () => {
  for (const s of SEEDS) {
    const r = runs.get(s)!;
    ok(r.childMax <= NPC_CHILD_HOME_RADIUS + EPS, `种子 ${s}:CHILD 离床格最远 ${r.childMax.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
    eq(r.adultBeyond, 0, `★ 种子 ${s}:成年孩子超 12 格的拍数(样本 ${r.adultSamples} 拍,最远 ${r.adultMax.toFixed(2)})`);
    ok(r.adultMax <= NPC_CHILD_HOME_RADIUS + EPS, `★ 种子 ${s}:成年孩子离床格最远 ${r.adultMax.toFixed(2)} ≤ ${NPC_CHILD_HOME_RADIUS}`);
    ok(r.adultMax > 2, `种子 ${s}:成年孩子确实在走(最远 ${r.adultMax.toFixed(2)} > 2)`);
  }
});

test('FND624-4 对照:同一段里原居民不被拴 —— 超 12 格的拍数 > 0(夹具不是在一个谁都走不远的世界里空转)', () => {
  for (const s of SEEDS) {
    const r = runs.get(s)!;
    ok(r.residentBeyond > 0, `种子 ${s}:原居民超 12 格 ${r.residentBeyond} 拍,最远 ${r.residentMax.toFixed(2)}`);
  }
});

report('WS-FND-624-child-tether-resident-invariance');
