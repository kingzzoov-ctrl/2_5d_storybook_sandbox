/**
 * WS-FND-206 · 物品估值 / 任务难度估值 / 双向阶位封顶 / 议价三重硬校验(活态世界 Q 车道阶段一)。
 *
 * 守的是「报酬必须锚定任务本身的劳动价值,且被 NPC 等级与玩家等级双向封顶」:
 * 没有这几道确定性闸门,90 级大号 NPC 就能用「拔 5 棵草换传奇法杖」带飞 1 级新手
 * (设计文档 §4.2)。每道校验都配一个「差一点就合规」的边界反例:差 1 点价值、差 1 级、差 1 件库存。
 *
 * 夹具全部是 `items.ts` 里真实存在的物品,FND206-0 逐个核对它们的 value 与品阶:
 * 物品表改价时红在那一条,而不是让后面十几条莫名其妙地红。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-206-quest-valuation.test.ts`
 */
import { ROOM_RECIPES } from '../shared/constants/bosses.ts';
import { ITEM_LIST, itemValue } from '../shared/constants/items.ts';
import { MOB_LIST } from '../shared/constants/mobs.ts';
import { MAX_LEVEL, MobBehavior } from '../shared/types/entities.ts';
import { REGIONS } from '../shared/world/design.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import type { ItemStack, ItemTier, QuestObjective, QuestRewards } from '../server/src/npc/livingworld_types.ts';
import {
  KILL_VALUE_PER_MOB_LEVEL, NPC_TIER_BANDS, PLAYER_LEVEL_BANDS, REACH_REGION_VALUE, REWARD_EQUIVALENCE_MUL, RewardReject,
  TIER_MIN_VALUE, ValuationReject, estimateDifficulty, evaluateItemValue, isPricedItem, maxFairRewardValue,
  minPlayerLevelForDifficulty, normalizeStacks, npcTierCap, playerRewardCap, playerTierCap,
  rewardEquivalenceCeiling, tierOfValue, validateReward, type RewardCheck, type RewardContext,
} from '../server/src/quests/valuation.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const GRASS = 118; // 柔韧风草:拔草杂活
const LOG = 101; // 暖松原木
const PLANK = 151; // 精刨松木板:有配方,可 CRAFT
const SHOVEL = 212; // 欢宴翻炒大铁铲
const SNOWBALL = 233; // 极寒冰霜雪球:T2 里最贵的一件
const FLUTE = 211; // 波波森灵指挥笛:T3 里最便宜的一批
const BADGE = 731; // 同伴共鸣友爱徽章:T3 里最贵的一件
const KEYBOARD = 254; // 魔能电音键盘:T4 下界
const ARMOR = 727; // 果冻王Q弹软糖甲:T4 里最贵的一件
const FOUNTAIN = 528; // 三层许愿音乐喷泉:T5 下界
const STAFF = 718; // 极光星辰魔导师杖:「传奇法杖」
const KEY = 741; // 古老黄金上弦发条钥:T5 里最贵的一件
const UNPRICED = 746; // 毛团:value = 0,图纸 / 剧情类物品没有标价
const FLOORBOARD = 303; // 暖松人字木地板:value 10(T1),itemId 比 FLUTE 大 ⇒ 规范化后排在高阶物品后面
const NO_SUCH_ITEM = 999999;

const FIXTURES: readonly [number, number, ItemTier][] = [
  [GRASS, 8, 1], [LOG, 10, 1], [FLOORBOARD, 10, 1], [PLANK, 16, 1], [SHOVEL, 140, 2], [SNOWBALL, 145, 2], [FLUTE, 150, 3],
  [BADGE, 290, 3], [KEYBOARD, 300, 4], [ARMOR, 480, 4], [FOUNTAIN, 500, 5], [STAFF, 520, 5], [KEY, 720, 5],
];

const s = (itemId: number, count = 1): ItemStack => ({ itemId, count });

/** 取第一件(按表顺序)恰好值 v 点的物品;没有就是测试自己写错了。 */
function itemWithValue(v: number): number {
  const it = ITEM_LIST.find((i) => itemValue(i.id) === v);
  if (it === undefined) throw new Error(`物品表里没有恰好 ${v} 点价值的物品`);
  return it.id;
}

/**
 * 凑出总价值恰为 target、品阶不超过 maxTier 的 1~2 种物品(扩展搜索时每种 1~4 件);凑不出返回 null。
 * 用来构造「差 1 点」的边界:只用「各一件」的组合凑不出 291 这类数,所以最后一轮允许每种带几件。
 * 按物品表顺序遍历,结果确定。
 */
function findCombo(target: number, maxTier: ItemTier): ItemStack[] | null {
  const priced = ITEM_LIST.filter((i) => isPricedItem(i.id) && evaluateItemValue(i.id).tier <= maxTier);
  for (const a of priced) if (itemValue(a.id) === target) return [s(a.id)];
  for (let i = 0; i < priced.length; i++) {
    for (let j = i + 1; j < priced.length; j++) {
      if (itemValue(priced[i].id) + itemValue(priced[j].id) === target) return [s(priced[i].id), s(priced[j].id)];
    }
  }
  for (let i = 0; i < priced.length; i++) {
    const va = itemValue(priced[i].id);
    for (let ca = 1; ca <= 4; ca++) {
      if (va * ca === target) return [s(priced[i].id, ca)];
      for (let j = i + 1; j < priced.length; j++) {
        for (let cb = 1; cb <= 4; cb++) {
          if (va * ca + itemValue(priced[j].id) * cb === target) return [s(priced[i].id, ca), s(priced[j].id, cb)];
        }
      }
    }
  }
  return null;
}

function rewardsOf(items: ItemStack[], over: Partial<QuestRewards> = {}): QuestRewards {
  return { gold: 0, items, xp: 0, affinity: 0, grants: [], ...over };
}

/**
 * 默认语境:难度高到不触发等价、NPC 与玩家等级拉满、NPC 库存宽裕。
 * 这样每条用例只让「它要测的那一道闸」起作用,别的闸都开着。
 */
function ctxOf(items: ItemStack[], over: Partial<RewardContext> = {}): RewardContext {
  return {
    difficultyValue: 5000,
    issuerLevel: 90,
    playerLevel: MAX_LEVEL,
    npcStock: items.map((i) => s(i.itemId, i.count + 100)),
    ...over,
  };
}

function check(items: ItemStack[], over: Partial<RewardContext> = {}, rw: Partial<QuestRewards> = {}): RewardCheck {
  return validateReward(rewardsOf(items, rw), ctxOf(items, over));
}

const reasonOf = (r: RewardCheck): string => (r.ok ? 'OK' : r.reason);

function difficultyOf(objectives: QuestObjective[]) {
  const r = estimateDifficulty(objectives);
  if (!r.ok) throw new Error(`估值被拒:${r.reason}`);
  return r;
}

function difficultyReject(objectives: QuestObjective[]): { reason: ValuationReject; index: number } {
  const r = estimateDifficulty(objectives);
  if (r.ok) throw new Error(`期望被拒,实际估值 ${r.difficultyValue}`);
  return { reason: r.reason, index: r.index };
}

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === 'object') {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

/* ═════════════════════ 1. 物品估值与品阶 ═════════════════════ */

test('FND206-0 夹具核对:测试依赖的物品 value 与品阶与 items.ts 一致', () => {
  for (const [id, value, tier] of FIXTURES) {
    const e = evaluateItemValue(id);
    eq(e.valuePoints, value, `物品 ${id} 的 value`);
    eq(e.tier, tier, `物品 ${id} 的品阶`);
  }
  eq(itemValue(UNPRICED), 0, '未标价夹具必须 value = 0');
});

test('FND206-1 物品估值单调:价值越高,品阶不降;valuePoints 取自 items.ts', () => {
  const byValue = [...ITEM_LIST].sort((a, b) => itemValue(a.id) - itemValue(b.id));
  let prevTier = 1;
  for (const it of byValue) {
    const e = evaluateItemValue(it.id);
    eq(e.valuePoints, itemValue(it.id), `物品 ${it.id} 的 valuePoints 必须等于 items.ts 的 value`);
    ok(e.tier >= prevTier, `物品 ${it.id}(value ${e.valuePoints})品阶 T${e.tier} 低于更便宜物品的 T${prevTier}`);
    prevTier = e.tier;
  }
});

test('FND206-2 品阶阈值:四条边界两侧各落一档,每档非空,T5 最稀有', () => {
  const bounds: [ItemTier, number][] = [[2, 60], [3, 150], [4, 300], [5, 500]];
  eq(TIER_MIN_VALUE[1], 0, 'T1 从 0 起');
  for (const [tier, minValue] of bounds) {
    eq(TIER_MIN_VALUE[tier], minValue, `T${tier} 下界常量`);
    eq(tierOfValue(minValue - 1), (tier - 1) as ItemTier, `value ${minValue - 1} 差 1 点,必须落在下一档`);
    eq(tierOfValue(minValue), tier, `value ${minValue} 恰在边界,属于高一档`);
  }
  const priced = ITEM_LIST.filter((i) => isPricedItem(i.id));
  const count = new Map<ItemTier, number>();
  for (const it of priced) {
    const t = evaluateItemValue(it.id).tier;
    count.set(t, (count.get(t) ?? 0) + 1);
  }
  for (const t of [1, 2, 3, 4, 5] as ItemTier[]) ok((count.get(t) ?? 0) > 0, `T${t} 不能是空档`);
  for (const t of [1, 2, 3, 4] as ItemTier[]) {
    ok((count.get(5) ?? 0) < (count.get(t) ?? 0), `T5(${count.get(5)})应比 T${t}(${count.get(t)})更稀有`);
  }
  for (const [tier, minValue] of bounds) {
    const values = priced.map((i) => itemValue(i.id));
    eq(tierOfValue(Math.max(...values.filter((v) => v < minValue))), (tier - 1) as ItemTier, `T${tier} 边界下方最贵的物品`);
    eq(tierOfValue(Math.min(...values.filter((v) => v >= minValue))), tier, `T${tier} 边界及以上最便宜的物品`);
  }
});

test('FND206-3 未标价与未知物品:value=0 / 不在表里都不算「可估值」', () => {
  eq(evaluateItemValue(UNPRICED), { valuePoints: 0, tier: 1 }, 'value=0 物品估为 0 点 / T1');
  eq(isPricedItem(UNPRICED), false, 'value=0 的物品不能当目标或报酬');
  eq(isPricedItem(NO_SUCH_ITEM), false, '不在物品表里');
  eq(isPricedItem(GRASS), true, '正常物品');
  eq(isPricedItem(1.5), false, '非整数 id');
});

/* ═════════════════════ 2. 任务难度估值 ═════════════════════ */

test('FND206-4 难度估值:交付 5 件 > 交付 1 件,品阶不降;多目标求和', () => {
  const one = difficultyOf([{ type: 'DELIVER_ITEM', itemId: LOG, count: 1 }]);
  const five = difficultyOf([{ type: 'DELIVER_ITEM', itemId: LOG, count: 5 }]);
  ok(five.difficultyValue > one.difficultyValue, `5 件(${five.difficultyValue})必须大于 1 件(${one.difficultyValue})`);
  ok(five.tier >= one.tier, `5 件品阶 T${five.tier} 不得低于 1 件的 T${one.tier}`);
  eq(five.difficultyValue, 50, '5 × 暖松原木(10)');
  const mixed = difficultyOf([
    { type: 'DELIVER_ITEM', itemId: GRASS, count: 5 },
    { type: 'REACH_REGION', regionId: 'meadow' },
  ]);
  eq(mixed.difficultyValue, 5 * 8 + REACH_REGION_VALUE, '多目标 = 各目标之和');
  eq(mixed.tier, 2, '80 点落在 T2');
  eq(difficultyOf([{ type: 'DELIVER_ITEM', itemId: GRASS, count: 7 }]).tier, 1, '56 点仍是 T1(差 4 点跨档)');
  eq(difficultyOf([{ type: 'DELIVER_ITEM', itemId: GRASS, count: 8 }]).tier, 2, '64 点是 T2');
});

test('FND206-5 难度估值:各目标类型与源表逐项对账(怪物 / 房间 / 区域 / 合成)', () => {
  for (const m of MOB_LIST) {
    if (m.behavior === MobBehavior.PASSIVE_UNKILLABLE) continue;
    const r = difficultyOf([{ type: 'KILL_MOB', mobId: m.id, count: 2 }]);
    eq(r.difficultyValue, m.level * KILL_VALUE_PER_MOB_LEVEL * 2, `${m.id} 击杀 2 只`);
  }
  const knight = difficultyOf([{ type: 'KILL_MOB', mobId: 'mob_clock_knight', count: 1 }]);
  eq(knight.tier, 4, '全表最高等级的怪(Lv.25)单只也只到 T4,T5 要多只');
  eq(difficultyOf([{ type: 'KILL_MOB', mobId: 'mob_clock_knight', count: 2 }]).tier, 5, '两只发条骑士 = T5');

  for (const r of ROOM_RECIPES) {
    const expected = r.required.reduce((t: number, id: number) => t + itemValue(id), 0);
    eq(difficultyOf([{ type: 'BUILD_ROOM', roomKind: r.key }]).difficultyValue, expected, `房间 ${r.key}`);
  }
  eq(difficultyOf([{ type: 'BUILD_ROOM', roomKind: 'ALCHEMY_LAB' }]).tier, 5, '万物奇想炼金炉工坊 = T5');
  eq(difficultyOf([{ type: 'BUILD_ROOM', roomKind: 'AUTO_GREENHOUSE' }]).tier, 2, '温室 = T2');

  for (const reg of REGIONS) {
    eq(difficultyOf([{ type: 'REACH_REGION', regionId: reg.id }]).difficultyValue, REACH_REGION_VALUE, `区域 ${reg.id}`);
  }

  eq(difficultyOf([{ type: 'CRAFT_ITEM', itemId: PLANK, count: 3 }]).difficultyValue, 3 * 16, '合成按成品价值计');
});

test('FND206-6 难度估值拒绝:结构化原因 + 出问题的目标下标', () => {
  const del = (itemId: number, count: number): QuestObjective => ({ type: 'DELIVER_ITEM', itemId, count });
  eq(difficultyReject([]), { reason: ValuationReject.EMPTY_OBJECTIVES, index: -1 }, '空目标');
  for (const bad of [0, -1, 1.5, NaN, Infinity]) {
    eq(difficultyReject([del(LOG, bad)]).reason, ValuationReject.BAD_COUNT, `count=${bad}`);
  }
  eq(difficultyReject([del(NO_SUCH_ITEM, 1)]).reason, ValuationReject.UNKNOWN_ITEM, '未知物品');
  eq(difficultyReject([del(UNPRICED, 1)]).reason, ValuationReject.UNPRICED_ITEM, '未标价物品');
  eq(difficultyReject([{ type: 'CRAFT_ITEM', itemId: LOG, count: 1 }]).reason, ValuationReject.NOT_CRAFTABLE,
    '原木没有配方,合不出来,这种 CRAFT 单永远做不完');
  eq(difficultyReject([{ type: 'KILL_MOB', mobId: 'mob_nope', count: 1 }]).reason, ValuationReject.UNKNOWN_MOB, '未知怪');
  eq(difficultyReject([{ type: 'KILL_MOB', mobId: 'mob_capybara', count: 1 }]).reason, ValuationReject.UNKILLABLE_MOB,
    '水豚不可击杀');
  eq(difficultyReject([{ type: 'KILL_MOB', mobId: 'mob_sheep', count: 0 }]).reason, ValuationReject.BAD_COUNT, '击杀 0 只');
  eq(difficultyReject([{ type: 'REACH_REGION', regionId: 'atlantis' }]).reason, ValuationReject.UNKNOWN_REGION, '未知区域');
  eq(difficultyReject([{ type: 'BUILD_ROOM', roomKind: 'DUNGEON' }]).reason, ValuationReject.UNKNOWN_ROOM_KIND, '未知房间');
  eq(difficultyReject([del(LOG, 1), { type: 'KILL_MOB', mobId: 'mob_nope', count: 1 }]).index, 1, '下标指向第二个目标');
  eq(difficultyReject([del(KEY, Number.MAX_SAFE_INTEGER)]).reason, ValuationReject.VALUE_OVERFLOW, '总价值溢出安全整数');
});

/* ═════════════════════ 3. 阶位表 ═════════════════════ */

test('FND206-7 玩家阶位表:四个等级段的两侧边界(设计文档 §4.2),非法等级按最严的 Lv.1', () => {
  eq(playerTierCap(1), 2, 'Lv1');
  eq(playerTierCap(30), 5, 'Lv30');
  const cases: [number, ItemTier][] = [
    [5, 2], [6, 3], [12, 3], [13, 4], [22, 4], [23, 5], [MAX_LEVEL, 5], [99, 5],
    [0, 2], [-3, 2], [NaN, 2], [Infinity, 2], [5.9, 2], [6.1, 3],
  ];
  for (const [lv, tier] of cases) eq(playerTierCap(lv), tier, `Lv${lv}`);
  eq(PLAYER_LEVEL_BANDS.map((b) => b.fromLevel), [1, 6, 13, 23], '段起点就是设计文档的 Lv1 / 6 / 13 / 23');
  eq(PLAYER_LEVEL_BANDS.map((b) => b.maxAcceptDifficultyTier), [1, 2, 4, 5], '允许接取的难度上沿 T1 / T2 / T4 / T5');
});

test('FND206-8 玩家单次报酬上限:每段等于该段最高品阶里最贵的一件(对 ITEM_LIST 重算)', () => {
  const maxValueOfTier = (t: ItemTier): number => {
    let m = 0;
    for (const it of ITEM_LIST) {
      const e = evaluateItemValue(it.id);
      if (e.tier === t && e.valuePoints > m) m = e.valuePoints;
    }
    return m;
  };
  for (const b of PLAYER_LEVEL_BANDS) {
    eq(b.rewardValueCap, maxValueOfTier(b.maxRewardTier), `Lv${b.fromLevel} 段:T${b.maxRewardTier} 最贵的一件`);
    eq(playerRewardCap(b.fromLevel), b.rewardValueCap, `playerRewardCap(${b.fromLevel}) 读表`);
  }
  eq(playerRewardCap(5), 145, 'Lv5 仍在新手段');
  eq(playerRewardCap(6), 290, 'Lv6 进入历练段');
  const caps = PLAYER_LEVEL_BANDS.map((b) => b.rewardValueCap);
  for (let i = 1; i < caps.length; i++) ok(caps[i] > caps[i - 1], '报酬上限必须随等级段严格上升');
});

test('FND206-9 NPC 阶位表:学徒 T2 / 常规 T3 / 大师 T4 / 传奇 T5,无上限,非法等级按最严', () => {
  const cases: [number, ItemTier][] = [
    [1, 2], [3, 2], [5, 2], [6, 3], [30, 3], [31, 4], [60, 4], [61, 5], [90, 5], [100000, 5],
    [0, 2], [-1, 2], [NaN, 2], [Infinity, 2],
  ];
  for (const [lv, tier] of cases) eq(npcTierCap(lv), tier, `NPC Lv${lv}`);
  eq(NPC_TIER_BANDS.map((b) => b.fromLevel), [1, 6, 31, 61], '段起点');
});

test('FND206-10 难度 → 最低接取等级:T1→1 / T2→6 / T3→13 / T4→13 / T5→23', () => {
  const cases: [ItemTier, number][] = [[1, 1], [2, 6], [3, 13], [4, 13], [5, 23]];
  for (const [tier, lv] of cases) eq(minPlayerLevelForDifficulty(tier), lv, `T${tier}`);
  for (const [tier, lv] of cases) {
    ok(PLAYER_LEVEL_BANDS.some((b) => lv >= b.fromLevel && b.maxAcceptDifficultyTier >= tier), `T${tier} 的最低等级必须真能接`);
    if (lv > 1) {
      const lower = PLAYER_LEVEL_BANDS.filter((b) => b.fromLevel < lv).pop();
      ok(lower !== undefined && lower.maxAcceptDifficultyTier < tier, `Lv${lv - 1} 必须接不了 T${tier}`);
    }
  }
});

test('FND206-11 公平报酬上限:难度 × 紧急度 × 好感度,乘数夹进区间,边界不被浮点吃掉', () => {
  eq(maxFairRewardValue(100), 100, '不加成');
  eq(maxFairRewardValue(100, 1.25, 1), 125, '紧急度满');
  eq(maxFairRewardValue(100, 1, 1.2), 120, '好感度满');
  eq(maxFairRewardValue(100, 1.25, 1.2), 150, '两个乘数同时取满 = 难度 × 1.5');
  eq(maxFairRewardValue(100, 9, 9), 150, '乘数超区间被夹到上沿');
  eq(maxFairRewardValue(100, 0.2, -3), 100, '乘数低于区间被夹到下沿');
  eq(maxFairRewardValue(100, NaN, NaN), 100, 'NaN 乘数按 1.0');
  eq(maxFairRewardValue(7, 1.25, 1.2), 10, '10.5 向下取整');
  eq(rewardEquivalenceCeiling(10), 15, '等价天花板 10 → 15');
  eq(rewardEquivalenceCeiling(7), 10, '7 → 10(10.5 向下取整)');
  eq(rewardEquivalenceCeiling(100), maxFairRewardValue(100, 1.25, 1.2), '两个乘数取满恰为 1.5 倍');
});

/* ═════════════════════ 4. 议价三重硬校验 ═════════════════════ */

test('FND206-12 第一波不支持的通道:金币 / 经验 / 技能凭证一律拒,差 1 也拒', () => {
  eq(reasonOf(check([s(GRASS)])), 'OK', '基线:合规');
  eq(reasonOf(check([s(GRASS)], {}, { gold: 1 })), RewardReject.GOLD_NOT_SUPPORTED, 'gold=1(差 1)');
  eq(reasonOf(check([s(GRASS)], {}, { gold: -1 })), RewardReject.GOLD_NOT_SUPPORTED, 'gold=-1');
  eq(reasonOf(check([s(GRASS)], {}, { gold: NaN })), RewardReject.GOLD_NOT_SUPPORTED, 'gold=NaN');
  eq(reasonOf(check([s(GRASS)], {}, { xp: 1 })), RewardReject.XP_NOT_SUPPORTED, 'xp=1(差 1)');
  eq(reasonOf(check([s(GRASS)], {}, { grants: [{ kind: 'SKILL', id: 'sword_basic', tier: 1 }] })),
    RewardReject.GRANTS_NOT_SUPPORTED, '技能凭证');
  eq(reasonOf(check([s(GRASS)], {}, { affinity: 5 })), 'OK', '好感度加成合法');
  for (const bad of [-1, 1.5, NaN, Infinity]) {
    eq(reasonOf(check([s(GRASS)], {}, { affinity: bad })), RewardReject.BAD_AFFINITY, `affinity=${bad}`);
  }
});

test('FND206-13 叠结构与标价:坏叠 / 未知物品 / 未标价物品 / 空报酬', () => {
  for (const bad of [0, -1, 1.5, NaN]) {
    eq(reasonOf(check([s(GRASS, bad)])), RewardReject.BAD_STACK, `count=${bad}`);
  }
  eq(reasonOf(check([{ itemId: 1.5, count: 1 }])), RewardReject.BAD_STACK, '非整数 itemId');
  const unknown = check([s(NO_SUCH_ITEM)]);
  eq(reasonOf(unknown), RewardReject.UNKNOWN_ITEM, '未知物品');
  eq(!unknown.ok && unknown.itemId, NO_SUCH_ITEM, '拒绝原因带上出问题的 itemId');
  eq(reasonOf(check([s(UNPRICED)])), RewardReject.UNPRICED_ITEM, '未标价物品(估值 0 会让一切封顶形同虚设)');
  eq(reasonOf(check([])), RewardReject.EMPTY_REWARD, '一无所有的报酬');
  eq(reasonOf(check([], {}, { affinity: 1 })), 'OK', '只有好感度、没有实物是合法的');
  eq(reasonOf(check([s(GRASS), s(LOG)])), 'OK', '多件');
});

test('FND206-14 所有权:报酬必须全部来自 NPC 真实库存,差 1 件也拒,拆叠绕不过', () => {
  const have5 = { npcStock: [s(GRASS, 5)] };
  eq(reasonOf(check([s(GRASS, 5)], have5)), 'OK', '要 5 件、库存 5 件');
  const r6 = check([s(GRASS, 6)], have5);
  eq(reasonOf(r6), RewardReject.NOT_OWNED, '要 6 件、库存 5 件(差 1 件)');
  eq(!r6.ok && r6.itemId, GRASS, '带上缺货的 itemId');
  eq(reasonOf(check([s(GRASS, 3), s(GRASS, 3)], have5)), RewardReject.NOT_OWNED, '拆成 3 + 3 两叠,合并后 6 件仍超');
  eq(reasonOf(check([s(GRASS, 6)], { npcStock: [s(GRASS, 3), s(GRASS, 3)] })), 'OK', '库存分两行、合计 6 件');
  eq(reasonOf(check([s(GRASS)], { npcStock: [] })), RewardReject.NOT_OWNED, '库存为空');
  eq(reasonOf(check([s(GRASS)], { npcStock: [s(LOG, 99)] })), RewardReject.NOT_OWNED, '库存里有别的东西');
});

test('FND206-15 等价:报酬估值 ≤ 难度 × 1.5,差 1 点价值 / 差 1 点难度都在边界上', () => {
  const v15 = itemWithValue(15);
  const v16 = itemWithValue(16);
  const one = (id: number, difficultyValue: number) => reasonOf(check([s(id)], { difficultyValue }));
  eq(one(v15, 10), 'OK', '难度 10 → 天花板 15:报酬 15 点(恰在边界)');
  eq(one(v16, 10), RewardReject.EXCEEDS_EQUIVALENCE, '报酬 16 点(差 1 点价值)');
  eq(one(LOG, 7), 'OK', '难度 7 → 天花板 10.5:报酬 10 点');
  eq(one(LOG, 6), RewardReject.EXCEEDS_EQUIVALENCE, '难度 6 → 天花板 9:报酬 10 点(差 1 点难度)');
  eq(one(GRASS, 0), RewardReject.EXCEEDS_EQUIVALENCE, '难度 0 的任务拿不到任何实物');
  eq(one(GRASS, NaN), RewardReject.EXCEEDS_EQUIVALENCE, '难度是 NaN:失败即关闭');
  eq(one(GRASS, -5), RewardReject.EXCEEDS_EQUIVALENCE, '难度为负');
  eq(reasonOf(check([], { difficultyValue: 0 }, { affinity: 1 })), 'OK', '只有好感度的报酬估值 0,不受天花板拦');
  eq(REWARD_EQUIVALENCE_MUL, 1.5, '等价倍数就是设计文档的 1.5');
});

test('FND206-16 NPC 阶位:最高品阶 ≤ NPC 发奖能力,差 1 级的两侧', () => {
  const at = (items: ItemStack[], issuerLevel: number) => reasonOf(check(items, { issuerLevel }));
  eq(at([s(FLUTE)], 5), RewardReject.TIER_EXCEEDS_NPC_CAP, 'Lv5 学徒给 T3');
  eq(at([s(FLUTE)], 6), 'OK', 'Lv6 给 T3');
  eq(at([s(KEYBOARD)], 30), RewardReject.TIER_EXCEEDS_NPC_CAP, 'Lv30 常规冒险者给 T4');
  eq(at([s(KEYBOARD)], 31), 'OK', 'Lv31 大师给 T4');
  eq(at([s(FOUNTAIN)], 60), RewardReject.TIER_EXCEEDS_NPC_CAP, 'Lv60 大师给 T5');
  eq(at([s(FOUNTAIN)], 61), 'OK', 'Lv61 传奇给 T5');
  eq(at([s(SNOWBALL)], 1), 'OK', 'Lv1 NPC 给 T2');
  eq(at([s(GRASS), s(FLUTE)], 5), RewardReject.TIER_EXCEEDS_NPC_CAP, '混搭:只要有一件超阶就拒');
  /* 规范化后的叠按 itemId 升序:笛子(211,T3)排在木地板(303,T1)前面,「最高品阶」必须取最大值而不是最后一叠。 */
  eq(at([s(FLUTE), s(FLOORBOARD)], 5), RewardReject.TIER_EXCEEDS_NPC_CAP, '混搭(高阶件 itemId 更小):取最大品阶');
  const mixedOk = check([s(FLUTE), s(FLOORBOARD)], { issuerLevel: 6 });
  eq(mixedOk.ok && mixedOk.maxTier, 3, '放行时回的 maxTier 是最大品阶 T3,不是最后一叠的 T1');
});

test('FND206-17 玩家阶位:最高品阶 ≤ 玩家等级允许领取的品阶,差 1 级的两侧', () => {
  const at = (items: ItemStack[], playerLevel: number) => reasonOf(check(items, { playerLevel }));
  eq(at([s(FLUTE)], 5), RewardReject.TIER_EXCEEDS_PLAYER_CAP, 'Lv5 拿 T3');
  eq(at([s(FLUTE)], 6), 'OK', 'Lv6 拿 T3');
  eq(at([s(KEYBOARD)], 12), RewardReject.TIER_EXCEEDS_PLAYER_CAP, 'Lv12 拿 T4');
  eq(at([s(KEYBOARD)], 13), 'OK', 'Lv13 拿 T4');
  eq(at([s(FOUNTAIN)], 22), RewardReject.TIER_EXCEEDS_PLAYER_CAP, 'Lv22 拿 T5');
  eq(at([s(FOUNTAIN)], 23), 'OK', 'Lv23 拿 T5');
  eq(at([s(SNOWBALL)], 1), 'OK', 'Lv1 拿 T2');
  eq(at([s(FLUTE), s(FLOORBOARD)], 5), RewardReject.TIER_EXCEEDS_PLAYER_CAP, '混搭(高阶件 itemId 更小):取最大品阶');
});

test('FND206-18 玩家单次报酬上限:每段恰在上限内通过、多 1 点就拒(品阶都合规,专测价值上限)', () => {
  for (const b of PLAYER_LEVEL_BANDS) {
    const atCap = findCombo(b.rewardValueCap, b.maxRewardTier);
    const overCap = findCombo(b.rewardValueCap + 1, b.maxRewardTier);
    ok(atCap !== null, `Lv${b.fromLevel} 段:凑不出恰为 ${b.rewardValueCap} 点的报酬`);
    ok(overCap !== null, `Lv${b.fromLevel} 段:凑不出恰为 ${b.rewardValueCap + 1} 点的报酬`);
    if (atCap === null || overCap === null) continue;
    eq(reasonOf(check(atCap, { playerLevel: b.fromLevel })), 'OK', `Lv${b.fromLevel} 段:恰为上限 ${b.rewardValueCap}`);
    eq(reasonOf(check(overCap, { playerLevel: b.fromLevel })), RewardReject.VALUE_EXCEEDS_PLAYER_CAP,
      `Lv${b.fromLevel} 段:上限 + 1 点`);
  }
});

test('FND206-19 校验顺序固定:同时违反多条时,拒绝原因永远是排在最前的那一条', () => {
  /* 第一波通道 → 叠结构 → 所有权 → 等价 → NPC 阶位 → 玩家阶位 → 玩家单次上限 */
  eq(reasonOf(check([s(STAFF)], { npcStock: [] }, { gold: 1 })), RewardReject.GOLD_NOT_SUPPORTED, '金币先于一切');
  eq(reasonOf(check([s(STAFF)], { npcStock: [], difficultyValue: 1, issuerLevel: 1, playerLevel: 1 })),
    RewardReject.NOT_OWNED, '所有权先于等价与阶位');
  eq(reasonOf(check([s(STAFF)], { difficultyValue: 1, issuerLevel: 1, playerLevel: 1 })),
    RewardReject.EXCEEDS_EQUIVALENCE, '等价先于阶位');
  eq(reasonOf(check([s(STAFF)], { issuerLevel: 1, playerLevel: 1 })), RewardReject.TIER_EXCEEDS_NPC_CAP, 'NPC 阶位先于玩家阶位');
  eq(reasonOf(check([s(STAFF)], { playerLevel: 1 })), RewardReject.TIER_EXCEEDS_PLAYER_CAP, '玩家阶位先于玩家单次上限');
});

test('FND206-20 场景判据:Lv.90 NPC 不能带飞 Lv.1;Lv.3 学徒只给得出 T1–T2;拔草换不到传奇法杖', () => {
  /* 场景一:Lv.90 传奇 NPC 持有 T3 笛子,任务本身难度足够(不被等价拦),只有玩家等级在把关。 */
  const legend = [s(FLUTE), s(STAFF), s(GRASS, 20)];
  eq(reasonOf(check([s(FLUTE)], { issuerLevel: 90, playerLevel: 1, npcStock: legend })),
    RewardReject.TIER_EXCEEDS_PLAYER_CAP, 'Lv.90 NPC → Lv.1 玩家:T3 被拒');
  eq(reasonOf(check([s(STAFF)], { issuerLevel: 90, playerLevel: 1, npcStock: legend })),
    RewardReject.TIER_EXCEEDS_PLAYER_CAP, 'Lv.90 NPC → Lv.1 玩家:T5 被拒');
  eq(reasonOf(check([s(FLUTE)], { issuerLevel: 90, playerLevel: 6, npcStock: legend })), 'OK', '同一份报酬给 Lv.6 玩家:放行(差 5 级)');
  /* 18 棵风草 = 144 点,恰在 Lv.1 的单次上限 145 之内;19 棵 = 152 点,多 1 棵就超限。 */
  eq(reasonOf(check([s(GRASS, 18)], { issuerLevel: 90, playerLevel: 1, npcStock: legend })), 'OK', 'Lv.1 玩家拿跑腿材料没问题(144 点)');
  eq(reasonOf(check([s(GRASS, 19)], { issuerLevel: 90, playerLevel: 1, npcStock: legend })),
    RewardReject.VALUE_EXCEEDS_PLAYER_CAP, '再多 1 棵(152 点)超出 Lv.1 单次上限 145');

  /* 场景二:Lv.3 学徒 NPC 面对 Lv.30 满级玩家,只能拿自己真实持有的 T1–T2。 */
  const apprentice = { issuerLevel: 3, playerLevel: 30, npcStock: [s(GRASS, 9), s(SNOWBALL), s(FLUTE)] };
  eq(reasonOf(check([s(SNOWBALL)], apprentice)), 'OK', 'T2 持有物放行');
  eq(reasonOf(check([s(GRASS, 9)], apprentice)), 'OK', 'T1 持有物放行');
  eq(reasonOf(check([s(FLUTE)], apprentice)), RewardReject.TIER_EXCEEDS_NPC_CAP, '就算真持有 T3,学徒也发不出');
  eq(reasonOf(check([s(STAFF)], apprentice)), RewardReject.NOT_OWNED, '没持有的传奇法杖:先是所有权不过');
  eq(reasonOf(check([s(GRASS, 10)], apprentice)), RewardReject.NOT_OWNED, '差 1 件库存');

  /* 场景三:「拔 5 棵草换传奇法杖」—— 大号 NPC、满级玩家、NPC 真持有法杖,依然被等价拦下。 */
  const pull = difficultyOf([{ type: 'DELIVER_ITEM', itemId: GRASS, count: 5 }]);
  eq(pull.difficultyValue, 40, '5 棵草 = 40 点');
  eq(reasonOf(check([s(STAFF)], { difficultyValue: pull.difficultyValue, npcStock: [s(STAFF)] })),
    RewardReject.EXCEEDS_EQUIVALENCE, '拔 5 棵草换传奇法杖被拒');
  const hunt = difficultyOf([{ type: 'KILL_MOB', mobId: 'mob_clock_knight', count: 2 }]);
  eq(hunt.tier, 5, '真高难度任务');
  eq(reasonOf(check([s(STAFF)], { difficultyValue: hunt.difficultyValue, playerLevel: 23, npcStock: [s(STAFF)] })), 'OK',
    '讨伐两只发条骑士换传奇法杖:Lv.23 玩家放行');
  eq(reasonOf(check([s(STAFF)], { difficultyValue: hunt.difficultyValue, playerLevel: 22, npcStock: [s(STAFF)] })),
    RewardReject.TIER_EXCEEDS_PLAYER_CAP, '同一单 Lv.22 玩家(差 1 级)被拒');

  const ok2 = check([s(STAFF)], { difficultyValue: hunt.difficultyValue, npcStock: [s(STAFF)] });
  eq(ok2.ok && ok2.rewardValue, 520, '放行时回报酬估值');
  eq(ok2.ok && ok2.maxTier, 5, '放行时回最高品阶');
});

/* ═════════════════════ 5. 纯度与归一 ═════════════════════ */

test('FND206-21 纯函数:冻结的输入不会被改动,同一输入永远同一输出', () => {
  const objectives = deepFreeze<QuestObjective[]>([
    { type: 'DELIVER_ITEM', itemId: GRASS, count: 5 },
    { type: 'KILL_MOB', mobId: 'mob_boar', count: 2 },
  ]);
  eq(estimateDifficulty(objectives), estimateDifficulty(objectives), '难度估值幂等');
  const rewards = deepFreeze(rewardsOf([s(GRASS, 3), s(LOG, 2)], { affinity: 2 }));
  const ctx = deepFreeze(ctxOf([s(GRASS, 3), s(LOG, 2)]));
  const a = validateReward(rewards, ctx);
  const b = validateReward(rewards, ctx);
  eq(a, b, '校验幂等');
  eq(a.ok && a.rewardValue, 3 * 8 + 2 * 10, '估值 = 44');
  eq(a.ok && a.stacks, [s(LOG, 2), s(GRASS, 3)], '放行时回规范化叠:合并同 id、按 itemId 升序(原木 101 在风草 118 之前)');
  const split = check([s(GRASS, 1), s(LOG, 1), s(GRASS, 2)]);
  eq(split.ok && split.stacks, [s(LOG, 1), s(GRASS, 3)], '拆成两叠写的同一件物品,规范化后合并成一叠');
  const frozenStock = deepFreeze([s(GRASS, 4), s(GRASS, 4)]);
  eq(normalizeStacks(frozenStock), [s(GRASS, 8)], '归一不改输入');
});

test('FND206-22 叠归一:合并同 id、按 itemId 升序,坏叠返回 null', () => {
  eq(normalizeStacks([s(GRASS, 1), s(LOG, 2), s(LOG, 3)]), [s(LOG, 5), s(GRASS, 1)], '合并 + 按 itemId 升序(原木 101 在风草 118 之前)');
  eq(normalizeStacks([]), [], '空');
  for (const bad of [0, -1, 1.5, NaN, Infinity]) eq(normalizeStacks([s(LOG, bad)]), null, `count=${bad}`);
  eq(normalizeStacks([{ itemId: 2.5, count: 1 }]), null, '非整数 itemId');
  eq(normalizeStacks([s(LOG, Number.MAX_SAFE_INTEGER), s(LOG, 1)]), null, '合并后超出安全整数');
});

test('FND206-23 估值常量对账:击杀系数与到达区域价值从源表重算,源表改了就红(提醒回来重估)', () => {
  const killable = MOB_LIST.filter((m) => m.behavior !== MobBehavior.PASSIVE_UNKILLABLE);
  let dropTotal = 0;
  let levelTotal = 0;
  for (const m of killable) {
    for (const [id, n] of Object.entries(m.drops)) dropTotal += itemValue(Number(id)) * n;
    levelTotal += m.level;
  }
  eq(KILL_VALUE_PER_MOB_LEVEL, Math.round(dropTotal / levelTotal),
    `击杀系数 = 可击杀怪的 Σ掉落价值(${dropTotal}) ÷ Σ等级(${levelTotal})`);
  const sorted = ITEM_LIST.map((i) => itemValue(i.id)).sort((a, b) => a - b);
  eq(REACH_REGION_VALUE, sorted[Math.min(sorted.length - 1, Math.floor(0.25 * sorted.length))],
    '到达区域 = 全部物品 value 的 25 分位');
});

test('FND206-24 最低接取等级对越界品阶失败即关闭:非 T1..T5 的难度按最严的一段(Lv.23)', () => {
  for (const bad of [6, 99, NaN]) eq(minPlayerLevelForDifficulty(bad as ItemTier), 23, `品阶 ${bad}`);
});

report('WS-FND-206');
