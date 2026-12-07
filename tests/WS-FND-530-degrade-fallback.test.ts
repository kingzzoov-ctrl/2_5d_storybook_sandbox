/**
 * WS-FND-530 —— 炼金降级器 `alchemy/degrade.ts` 的行为判据
 *
 * 为什么要有它:LLM 网关 5xx / 超时 / 配额耗尽 / JSON 连续三轮不合格时,玩家看到的物品名、简介、
 * 颜色、剪影全部来自这个文件;炼金台首次合成(`systems/alchemy_lab.ts`)也直接走它。
 * 它的 28 个导出里,此前只有 `degradeGenerate` / `selfCheckDegrade` 被 WS-06 点名,
 * 选剪影的优先级、取色 / 光环 / 副元素的先到先得、名字与简介的拼接、亲和度微调、
 * 契合度夹取都没有任何断言。
 *
 * 钉的是「取舍与顺序」,不是「表里写了什么」:
 *   · 多标签同时命中时按**规则表顺序**选剪影,与材料 / 标签的入参顺序无关;
 *   · `tagsOf` 升序去重,所以「材料换序」不改产物(离线房两台客户端必须看到同一件东西);
 *   · 取色 / 光环 / 副元素按入参顺序先到先得,空标签落兜底;
 *   · 亲和度只倾斜攻击与实用两项,防御与冲量不随亲和度动,且两项各有 0.02 的下限;
 *   · 契合度夹进 [S_LOGIC_FLOOR, S_LOGIC_CEIL],非有限数回落到下限;亲和度非有限数回落到 0.7;
 *   · 对共享层的每个载体 / 机制标签都必须有降级词,新增标签漏配会在这里变红;
 *   · 任何单标签材料的产物都必须通过 `validateAlchemyOutput`(降级产物与 LLM 产物同构,才能共用下游)。
 *
 * 怎么变红:把 `tagsOf` 的 `.sort()` 去掉、把某条规则的触发标签删掉、把亲和度微调系数或下限改掉、
 * 把契合度夹取换成透传、把载体词表的某个词换掉,都会让对应用例红(变异清单见本车道 findings)。
 *
 * `test()` 不等待 async 回调,这里全部写同步。
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { CARRIER_TAGS, MECHANIC_TAGS } from '../shared/types/alchemy.ts';
import {
  CARRIER_WORD,
  DEFAULT_COLOR,
  FALLBACK_RULE,
  LORE_TEMPLATE,
  MECHANIC_AURA,
  MECHANIC_WORD,
  NAME_MAX_LEN,
  NEUTRAL_AFFINITY,
  SILHOUETTE_RULES,
  TAG_COLOR,
  TAG_ELEMENT,
  composeLore,
  composeName,
  degradeGenerate,
  pickAura,
  pickColor,
  pickElement,
  selectSilhouetteRule,
  tagsOf,
} from '../server/src/alchemy/degrade.ts';
import { canonicalArt } from '../server/src/alchemy/pixel_icon.ts';
import { MAX_ITEM_NAME_LEN, validateAlchemyOutput } from '../server/src/alchemy/prompt.ts';
import { S_LOGIC_CEIL, S_LOGIC_FLOOR } from '../server/src/alchemy/attributes.ts';

/** 降级器只读材料的 id / name / tags / value 四个字段 */
const M = (tags: string[], name = '甲乙', id = 1) => ({ id, name, tags, value: 1 });

const ALL_TAGS: string[] = [...CARRIER_TAGS, ...MECHANIC_TAGS];
const AFFINITIES: number[] = [0, 0.7, 1, Number.NaN];

/** 单个标签的单材料降级产物 */
const gen = (tags: string[], affinity = 0.7, suggestedSLogic = 1) =>
  degradeGenerate({ materials: [M(tags)], affinity, suggestedSLogic });

test('FND530-1 选剪影按规则表顺序,与标签入参顺序无关;无规则的标签落兜底', () => {
  /* 金属 在 HAMMER、锋利 在 SWORD:HAMMER 排在前,两种入参顺序都必须是 HAMMER */
  eq(selectSilhouetteRule(['金属', '锋利']).id, 'HAMMER', '金属+锋利');
  eq(selectSilhouetteRule(['锋利', '金属']).id, 'HAMMER', '锋利+金属(换序不改结果)');
  eq(selectSilhouetteRule(['爆炸', '锋利']).id, 'BOMB', '爆炸+锋利');
  eq(selectSilhouetteRule(['锋利', '爆炸']).id, 'BOMB', '锋利+爆炸(换序不改结果)');
  /* 极滑、浮力没有任何剪影规则:单独出现落兜底;与有规则的标签并存时由后者决定 */
  eq(selectSilhouetteRule(['极滑']).id, FALLBACK_RULE.id, '极滑单独');
  eq(selectSilhouetteRule(['极滑', '金属']).id, 'HAMMER', '极滑+金属');
  eq(selectSilhouetteRule([]).id, FALLBACK_RULE.id, '空标签');
  /* 字面钉:这三个标签决定玩家合出的是炸弹、剑还是法杖 */
  eq(selectSilhouetteRule(['爆炸']).id, 'BOMB', '爆炸 → 炸弹');
  eq(selectSilhouetteRule(['暴击']).id, 'SWORD', '暴击 → 剑');
  eq(selectSilhouetteRule(['发光']).id, 'WAND', '发光 → 法杖');
  /* 规则表自洽:每个触发标签单独出现时,命中的是「表里最先写了它」的那条规则 */
  const firstOwner = new Map<string, string>();
  for (const rule of SILHOUETTE_RULES) {
    for (const tag of rule.anyTags) if (!firstOwner.has(tag)) firstOwner.set(tag, rule.id);
  }
  for (const [tag, id] of firstOwner) eq(selectSilhouetteRule([tag]).id, id, `单标签 ${tag}`);
});

test('FND530-2 取色 / 光环 / 副元素按入参顺序先到先得,空标签落兜底', () => {
  eq(pickColor(['冰冻', '爆炸']), { primary: '#6fc3d9', secondary: '#d6f2fa', outline: '#152a30' }, '冰冻在前取冰冻色');
  eq(pickColor(['爆炸', '冰冻']), { primary: '#d96b2b', secondary: '#ffcf8a', outline: '#33190d' }, '爆炸在前取爆炸色');
  eq(pickColor([]), DEFAULT_COLOR, '空标签取默认色');
  eq(pickAura(['火焰']), 'FLAME', '火焰 → FLAME');
  eq(pickAura(['冰冻', '火焰']), 'SNOW', '冰冻在前');
  eq(pickAura(['火焰', '冰冻']), 'FLAME', '火焰在前');
  eq(pickAura([]), 'NONE', '空标签无光环');
  eq(pickElement(['导电', '火焰']), 'LIGHTNING', '导电在前');
  eq(pickElement(['火焰', '导电']), 'FIRE', '火焰在前');
  eq(pickElement(['金属']), 'NONE', '无元素的标签');
});

test('FND530-3 光环与副元素真的进了产物(而不是只在配表里)', () => {
  eq(gen(['火焰']).output.visual_style.particle_aura, 'FLAME', '火焰材料的粒子光环');
  eq(gen(['导电']).output.secondary_element, 'LIGHTNING', '导电材料的副元素');
  eq(gen(['木材']).output.visual_style.particle_aura, 'NONE', '无机制标签 ⇒ 无光环');
  eq(gen(['木材']).output.secondary_element, 'NONE', '无机制标签 ⇒ 无副元素');
});

test('FND530-4 名字:载体词 + 机制词 + 副机制词 + 剪影名词,材料名只取「风味」两字', () => {
  const full = composeName(['水果', '极滑', '摔跤'], 'SWORD', []);
  eq(full.name, '蕉皮溜溜扑通大剑', '三段修饰全带');
  eq(full.parts.carrierWord, '蕉皮', '载体词');
  eq(full.parts.mechanicWord, '溜溜', '首个机制词');
  eq(full.parts.secondaryWord, '扑通', '第二个机制词');
  eq(full.parts.noun, '大剑', '剪影名词');
  eq(composeName([], 'SWORD', []).name, '大剑', '无修饰只剩名词');
  eq(composeName([], 'NOPE', []).name, '小玩意', '未知剪影回落「小玩意」');
  /* 风味:去掉【】、# 与空白后取末两字;不足两字的材料名跳过,取下一件 */
  eq(composeName([], 'SWORD', [M([], '【滑溜】香蕉')]).parts.flavor, '香蕉', '去括号后取末两字');
  eq(composeName([], 'SWORD', [M([], 'a'), M([], '#  #', 2), M([], '大白菜头', 3)]).parts.flavor, '菜头', '跳过过短与纯符号的名字');
  eq(composeName([], 'SWORD', [M([], '#')]).parts.flavor, '', '没有可用名字时风味为空');
});

test('FND530-5 简介:载体 / 机制各有缺省说法,长度不超过 120', () => {
  const both = composeLore({ carrierWord: '蕉皮', mechanicWord: '溜溜', secondaryWord: '', noun: '大剑', flavor: '' }, []);
  eq(both, LORE_TEMPLATE.replace('{carrier}', '蕉皮的味道').replace('{mechanic}', '溜溜的脾气'), '两词都有');
  const none = composeLore({ carrierWord: '', mechanicWord: '', secondaryWord: '', noun: '', flavor: '' }, []);
  ok(none.includes('一堆说不清的料'), '没有载体词的缺省说法');
  ok(none.includes('谁也不服谁的倔脾气'), '没有机制词的缺省说法');
  ok(both.length >= 8 && both.length <= 120, `简介长度应在 [8,120],实际 ${both.length}`);
  ok(none.length >= 8 && none.length <= 120, `缺省简介长度应在 [8,120],实际 ${none.length}`);
});

test('FND530-6 契合度夹进 [S_LOGIC_FLOOR, S_LOGIC_CEIL],非有限数回落到下限', () => {
  eq(gen(['木材'], 0.7, 9).output.logic_synergy_score, S_LOGIC_CEIL, '过大夹到上限');
  eq(gen(['木材'], 0.7, 0.1).output.logic_synergy_score, S_LOGIC_FLOOR, '过小夹到下限');
  eq(gen(['木材'], 0.7, Number.NaN).output.logic_synergy_score, S_LOGIC_FLOOR, 'NaN 回落下限');
  eq(gen(['木材'], 0.7, Number.POSITIVE_INFINITY).output.logic_synergy_score, S_LOGIC_FLOOR, 'Infinity 回落下限(不当成「很大」夹到上限)');
  eq(gen(['木材'], 0.7, 1.2).output.logic_synergy_score, 1.2, '区间内原样透传');
});

test('FND530-7 亲和度只倾斜攻击与实用,各有 0.02 下限;非有限数按中性 0.7 处理', () => {
  eq(NEUTRAL_AFFINITY, 0.7, '中性亲和度');
  /* 石材 → HAMMER:基础权重 0.45 / 0.22 / 0.28 / 0.05 */
  const mid = gen(['石材'], 0.7).output.stat_weights;
  near(mid.atk_weight, 0.45, 1e-9, '亲和 0.7 不倾斜:攻击');
  near(mid.def_weight, 0.22, 1e-9, '亲和 0.7:防御');
  near(mid.impulse_weight, 0.28, 1e-9, '亲和 0.7:冲量');
  near(mid.utility_weight, 0.05, 1e-9, '亲和 0.7:实用');
  const hi = gen(['石材'], 1).output.stat_weights;
  near(hi.atk_weight, 0.51, 1e-9, '亲和 1 攻击 +0.06');
  near(hi.def_weight, 0.22, 1e-9, '亲和 1 防御不动');
  near(hi.impulse_weight, 0.28, 1e-9, '亲和 1 冲量不动');
  near(hi.utility_weight, 0.02, 1e-9, '亲和 1 实用被压到下限 0.02,不许为负');
  /* 药水瓶 → POTION:基础 0.05 / 0.15 / 0.05 / 0.75 */
  const lo = gen(['药水瓶'], 0).output.stat_weights;
  near(lo.atk_weight, 0.02, 1e-9, '亲和 0 攻击被压到下限 0.02,不许为负');
  near(lo.def_weight, 0.15, 1e-9, '亲和 0 防御不动');
  near(lo.impulse_weight, 0.05, 1e-9, '亲和 0 冲量不动');
  near(lo.utility_weight, 0.89, 1e-9, '亲和 0 实用 +0.14');
  eq(gen(['石材'], Number.NaN).output.stat_weights, mid, 'NaN 亲和度 ⇒ 与 0.7 同');
});

test('FND530-8 材料换序、重复调用产物不变(tagsOf 升序去重)', () => {
  eq(tagsOf([M(['爆炸', 'b']), M(['b', '冰冻'], '丙丁', 2)]), ['b', '冰冻', '爆炸'], '升序去重');
  eq(tagsOf([]), [], '空材料');
  const a = M(['爆炸'], '甲乙', 1);
  const b = M(['冰冻'], '丙丁', 2);
  const ab = JSON.stringify(degradeGenerate({ materials: [a, b], affinity: 0.7, suggestedSLogic: 1 }).output);
  const ba = JSON.stringify(degradeGenerate({ materials: [b, a], affinity: 0.7, suggestedSLogic: 1 }).output);
  eq(ab, ba, '材料换序后产物逐字节相同');
  eq(JSON.stringify(degradeGenerate({ materials: [a, b], affinity: 0.7, suggestedSLogic: 1 }).output), ab, '重复调用相同');
});

test('FND530-9 剪影、类别、机制、像素图标随命中的规则走', () => {
  for (const rule of SILHOUETTE_RULES) {
    for (const tag of rule.anyTags) {
      const r = gen([tag]);
      /* 同一个标签可能被表里更靠前的规则抢走,以「最先写了它」的那条为准 */
      const owner = SILHOUETTE_RULES.find((x) => x.anyTags.includes(tag));
      if (owner === undefined) continue;
      eq(r.ruleId, owner.id, `标签 ${tag} 的 ruleId`);
      eq(r.output.visual_style.base_silhouette, owner.silhouette, `标签 ${tag} 的剪影`);
      eq(r.output.item_category, owner.category, `标签 ${tag} 的类别`);
      eq(r.output.primary_mechanic, owner.mechanic, `标签 ${tag} 的主机制`);
      eq(r.output.visual_style.pixel_icon_16x16, canonicalArt(owner.silhouette), `标签 ${tag} 的像素图标必须是该剪影的规范美术`);
    }
  }
  /* 字面钉:炸弹、剑、兜底各自的类别与主机制 */
  const bomb = gen(['爆炸']).output;
  eq([bomb.item_category, bomb.primary_mechanic], ['TRAP_GADGET', 'ROCKET_FART'], '炸弹');
  const sword = gen(['暴击']).output;
  eq([sword.item_category, sword.primary_mechanic], ['WEAPON_MELEE', 'SLASH_WAVE'], '剑');
  const fb = degradeGenerate({ materials: [], affinity: 0.7, suggestedSLogic: 1 });
  eq([fb.ruleId, fb.output.item_category, fb.output.primary_mechanic], ['FALLBACK', 'PRANK_TOY', 'SLIP_HAZARD'], '空材料落兜底');
  eq(fb.output.item_name, '小机关', '空材料的名字');
});

test('FND530-10 共享层每个载体 / 机制标签都有降级词,配表键不得脱离共享标签', () => {
  const missingCarrier = CARRIER_TAGS.filter((t) => !CARRIER_WORD[t]);
  const missingMechanic = MECHANIC_TAGS.filter((t) => !MECHANIC_WORD[t]);
  eq(missingCarrier, [], '缺前缀词的载体标签');
  eq(missingMechanic, [], '缺前缀词的机制标签');
  const shared = new Set<string>(ALL_TAGS);
  const stray = [...Object.keys(MECHANIC_AURA), ...Object.keys(TAG_ELEMENT), ...Object.keys(TAG_COLOR)].filter((t) => !shared.has(t));
  eq(stray, [], '光环 / 副元素 / 颜色表里不在共享标签中的键');
  /* 降级器的名字上限必须与校验器的名字上限同源,否则会产出校验器不认的长名字 */
  eq(NAME_MAX_LEN, MAX_ITEM_NAME_LEN, '降级器名字上限 == 校验器名字上限');
});

test('FND530-11 每个共享标签 × 四种亲和度的降级产物都通过校验器,名字与简介长度合法', () => {
  const bad: string[] = [];
  for (const tag of ALL_TAGS) {
    for (const aff of AFFINITIES) {
      const o = gen([tag], aff).output;
      const v = validateAlchemyOutput(o);
      if (!v.ok) bad.push(`${tag}/${aff}: ${JSON.stringify(v.issues).slice(0, 120)}`);
      if (o.item_name.length < 2 || o.item_name.length > MAX_ITEM_NAME_LEN) bad.push(`${tag}/${aff}: 名字长度 ${o.item_name.length}`);
      if (o.lore_description.length < 8 || o.lore_description.length > 120) bad.push(`${tag}/${aff}: 简介长度 ${o.lore_description.length}`);
    }
  }
  eq(bad, [], '不合格的降级产物');
});

test('FND530-12 降级原因:缺省写明「已启用本地回退」,传入则原样带出', () => {
  const dflt = degradeGenerate({ materials: [], affinity: 0.7, suggestedSLogic: 1 });
  ok(dflt.reason.includes('本地确定性回退'), `缺省原因应说明已回退,实际「${dflt.reason}」`);
  eq(degradeGenerate({ materials: [], affinity: 0.7, suggestedSLogic: 1, reason: '配额耗尽' }).reason, '配额耗尽', '传入原因原样带出');
});

report('WS-FND-530');
