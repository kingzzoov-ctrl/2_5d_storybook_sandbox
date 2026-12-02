/**
 * WS-FND-233 · 触屏「使用祭品」入口(G10 剩余项):背着祭品走到对应祭坛旁,提示卡写「点这里献上祭品,召唤「Boss 名」」,
 * 点提示卡就发 `USE_ITEM`(与键盘 T 同一个入口 `ActionEntry.useItem`,不新增动作)。
 *
 * 此前召唤只有键盘 T 一条路(`T` 用的是「最近物品」,手机上没有 T 键),玩家在触屏上走到祭坛旁也不知道要做什么。
 * 客户端不知道祭坛在哪(下行里没有祭坛),`shared/**` 又是冻结层、`overworld()` 是整张主世界的生成器(不该进客户端包),
 * 所以客户端带一张 8 行的「祭品 → 祭坛坐标」表,判据把它与世界设计表、内容表逐项对账 ——
 * 表一旦与服务端漂开,这里就红(提示说能献、服务端说不在祭坛旁)。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 表:八件祭品各对一座祭坛、一只 Boss;坐标 = 世界设计表里该群系的祭坛;祭品号 / Boss 号 = 内容表
 *   2 范围:提示半径与服务端 `ALTAR_USE_RADIUS` 同一个数(4 格,含边界,按真实欧氏距离)
 *   3 选择:背包里有这件祭品、且站在它自己的祭坛旁才提示;别的群系的祭品、数量 0、位置坏数都不提示
 *   4 文案:点明是「献上祭品」与要召唤谁;内容表之外的 Boss 如实写号,不编名字
 *   5 `main.ts` 真的消费它(注入验证):提示卡读它、点提示卡先说话 → 拾取 → 献祭;删掉任一接线点,判据必须转红
 *
 * ⚠️ 期望值不从被测实现取:八座祭坛的坐标、半径、文案都是本文件里的字面量(或另一端的源码文本 / 设计表)。
 *
 * 运行:`tsx tests/WS-FND-233-altar-offering-client.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ALTAR_PLACES,
  ALTAR_USE_RANGE,
  nearestAltarOffering,
  offeringHintLine,
  type AltarPlace,
} from '../client/src/stage/altar_offering.ts';
import { decidePrompt, type PromptInput } from '../client/src/stage/prank_target.ts';
import { BOSS_BY_ID, BOSS_LIST } from '../shared/constants/bosses.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

/** 八座祭坛(字面量,抄自 `shared/world/overworld.ts` 的 ALTARS 表):祭品号 → [Boss 号, 祭坛 x, 祭坛 y]。 */
const EXPECT: Record<number, readonly [string, number, number]> = {
  734: ['boss_jelly_king', 212, 312],
  735: ['boss_beaver_mecha', 84, 270],
  736: ['boss_fox_kitsune', 282, 72],
  737: ['boss_crab_kraken', 104, 416],
  738: ['boss_scorpion_pharaoh', 440, 276],
  739: ['boss_ginger_troll', 306, 440],
  740: ['boss_sky_whale', 412, 100],
  741: ['boss_chronos_colossus', 402, 396],
};

const bagOf = (...ids: number[]): { id: number; count: number }[] => ids.map((id) => ({ id, count: 1 }));

test('FND233-1 表:八件祭品各对一座祭坛、一只 Boss;与世界设计表、内容表逐项对账', () => {
  eq(ALTAR_PLACES.length, 8, '八座祭坛');
  eq(
    ALTAR_PLACES.map((p) => [p.offeringId, p.bossId, p.x, p.y]),
    Object.entries(EXPECT).map(([id, [boss, x, y]]) => [Number(id), boss, x, y]),
    '表内容 = 字面量(顺序按祭品号升序)',
  );
  /* 与内容表:祭品号 / Boss 号一一对应(内容表改了祭品而这里没跟着改 ⇒ 红) */
  eq(new Set(ALTAR_PLACES.map((p) => p.offeringId)), new Set(BOSS_LIST.map((b) => b.summonItem)), '祭品号 = 内容表里的 summonItem');
  for (const b of BOSS_LIST) {
    const p = ALTAR_PLACES.find((x) => x.offeringId === b.summonItem);
    eq(p?.bossId, b.id, `${b.summonItem} 对的是 ${b.id}`);
  }
  /* 与世界设计表:每个 Boss 的群系里那座祭坛的坐标(服务端 `useOffering` 认的就是这个) */
  const ow = overworld();
  for (const b of BOSS_LIST) {
    const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === String(b.biome));
    ok(site !== undefined, `前提:设计表里有 ${String(b.biome)} 群系的祭坛`);
    const p = ALTAR_PLACES.find((x) => x.bossId === b.id)!;
    eq([p.x, p.y], [site!.x, site!.y], `${b.id} 的祭坛坐标 = 设计表里 ${site!.id}`);
  }
});

test('FND233-2 范围:提示半径 = 服务端 ALTAR_USE_RADIUS(4 格,含边界,按真实欧氏距离)', () => {
  const m = /static readonly ALTAR_USE_RADIUS = (\d+);/.exec(src('../server/src/sim/world_sim.ts'));
  ok(m !== null, '前提:服务端源码里能读到 ALTAR_USE_RADIUS');
  eq(Number(m![1]), ALTAR_USE_RANGE, '客户端范围 = 服务端半径(不一致 ⇒ 提示说能献、服务端说不在祭坛旁)');
  eq(ALTAR_USE_RANGE, 4, '范围是字面量 4');
});

test('FND233-3 选择:有这件祭品 + 站在它自己的祭坛旁才提示;其余都不提示', () => {
  const at = (bag: { id: number; count: number }[], x: number, y: number) => nearestAltarOffering(bag, x, y)?.offeringId ?? null;
  eq(at(bagOf(734), 212, 312), 734, '就站在祭坛上');
  eq(at(bagOf(734), 216, 312), 734, '正东 4 格 ⇒ 含边界');
  eq(at(bagOf(734), 216.01, 312), null, '4.01 格 ⇒ 够不着');
  eq(at(bagOf(734), 212, 316), 734, '正南 4 格 ⇒ 含边界(只比 x 会判错)');
  eq(at(bagOf(734), 214.8, 314.8), 734, '斜着 (2.8,2.8) = 3.96 格 ⇒ 够得着(按曼哈顿距离 5.6 会误拒)');
  eq(at(bagOf(734), 215, 315), null, '斜着 (3,3) = 4.24 格 ⇒ 够不着(按棋盘距离 3 会误放行)');
  eq(at([], 212, 312), null, '背包里没有祭品 ⇒ 不提示');
  eq(at([{ id: 734, count: 0 }], 212, 312), null, '数量 0 ⇒ 不提示');
  eq(at(bagOf(101, 119), 212, 312), null, '只有别的东西 ⇒ 不提示');
  eq(at(bagOf(735), 212, 312), null, '站在草甸祭坛旁却只有河谷的祭品 ⇒ 不提示(祭品只认自己群系的祭坛)');
  eq(at(bagOf(735), 84, 270), 735, '河谷祭品在河谷祭坛旁 ⇒ 提示');
  eq(at(bagOf(734), Number.NaN, 312), null, '玩家位置是坏数 ⇒ 不猜');
  eq(at(bagOf(734), 212, Infinity), null, '玩家位置无穷 ⇒ 不猜');
  eq(nearestAltarOffering(bagOf(734), 212, 312, Infinity), null, '范围不是有限数 ⇒ 不猜');
  /* 范围放得很大:两件祭品都背着,取离得近的那座祭坛的 */
  eq(nearestAltarOffering(bagOf(734, 735), 100, 280, 1000)?.offeringId, 735, '站在河谷祭坛附近:取河谷那座,不是列表里先出现的草甸');
  eq(nearestAltarOffering(bagOf(735, 734), 100, 280, 1000)?.offeringId, 735, '与背包顺序无关');
  /* 站在先出现的那座(草甸 734)上、两件都背着、范围放得很大:取最近的 734;「范围内最后一座赢」会取到后出现的 735。 */
  eq(nearestAltarOffering(bagOf(734, 735), 212, 312, 1000)?.offeringId, 734, '站在草甸祭坛上:取草甸,不是范围内最后出现的河谷');
  /* 恰好等距:草甸 (212,312) 与河谷 (84,270) 的中点 (148,291) 到两座都是 hypot(64,21) ⇒ 平局取先出现的。 */
  eq(nearestAltarOffering(bagOf(734, 735), 148, 291, 1000)?.offeringId, 734, '两座祭坛恰好一样远 ⇒ 取先出现的(提示与点击才不会来回跳)');
});

test('FND233-4 文案:点明是「献上祭品」与要召唤谁;内容表之外的 Boss 如实写号', () => {
  const jelly = ALTAR_PLACES.find((p) => p.offeringId === 734)!;
  eq(offeringHintLine(jelly), '点这里献上祭品,召唤「果冻国王·波波大帝」', '草甸:果冻国王');
  eq(offeringHintLine(null), '', '附近没有可献的祭坛 ⇒ 空串(提示卡不显示;main.ts 每帧都会对「没有祭坛」调它,不能抛)');
  eq(BOSS_BY_ID.get('boss_jelly_king')?.name, '果冻国王·波波大帝', '前提:名字来自内容表(改名后文案自动跟着变)');
  const chronos = ALTAR_PLACES.find((p) => p.offeringId === 741)!;
  eq(offeringHintLine(chronos), '点这里献上祭品,召唤「远古发条时间巨像·克洛诺斯」', '遗迹:最长的 Boss 名');
  const ghost: AltarPlace = { offeringId: 999, bossId: 'boss_not_in_table', x: 0, y: 0 };
  eq(offeringHintLine(ghost), '点这里献上祭品,召唤「boss_not_in_table」', '内容表里没有的 Boss ⇒ 如实写号,不编名字');
});

test('FND233-5 main.ts 真的消费它(注入验证):提示卡读 .text → 点提示卡发 .action 献祭;删掉任一接线点,判据必须转红;先让位顺序改钉行为', () => {
  const code = strip(src('../client/src/main.ts'));
  const must: readonly RegExp[] = [
    /import \{[^}]*\bdecidePrompt\b[^}]*\} from '\.\/stage\/prank_target\.ts'/,
    /prompt: promptNow\(\)\.text,/,
    /case 'offer': \{\s*const out = actionEntry\.useItem\(\{ itemId: a\.place\.offeringId \}\);\s*lastAction = `献上祭品\(\$\{a\.place\.bossId\}\) \$\{out\.sent \? '→ 已发' : `✗ \$\{out\.status\}`\}`;\s*return true;\s*\}/,
    /onPrompt:\s*\(\)\s*=>\s*\{\s*performPrompt\(promptNow\(\)\.action\);\s*\}/,
    /groundList,\s*bag,\s*heldItemId: lastItemId,\s*selfId:/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'main.ts 应当:提示卡读 .text、点提示卡发 .action、献祭走 ActionEntry.useItem 且各支自己 return、背包交给决策');
  for (const victim of [
    'actionEntry.useItem({ itemId: a.place.offeringId })',
    "case 'offer':",
    'lastAction = `献上祭品(${a.place.bossId})',
    'performPrompt(promptNow().action)',
    'prompt: promptNow().text,',
  ]) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  const once = (c: string, from: string, to: string): string => {
    ok(c.split(from).length === 2, `前提:源码里恰有一处 \`${from}\``);
    return c.replace(from, () => to);
  };
  ok(!detector(once(code, 'a.place.offeringId }', '0 }')), '注入(献祭发出去的不是这件祭品)后判据必须转红');
  const noBag = code.replace(/(groundList,\s*)bag,/, '$1bag: [],');
  ok(noBag !== code && !detector(noBag), '注入(背包不交给决策 ⇒ 永远没有祭坛提示)后判据必须转红');
  const noReturn = code.replace(/(献上祭品\(\$\{a\.place\.bossId\}\)[^\n]*\n\s*)return true;/, '$1');
  ok(noReturn !== code && !detector(noReturn), '注入(献祭之后不 return、落到整蛊 ⇒ 一次点击两条 USE_ITEM)后判据必须转红');

  // 顺序原先钉在 main.ts 的 `!talk && !pickup && !summon` 链与提示卡三元式上;现在住在 decidePrompt 里 ⇒ 改钉行为(同一个站位,逐项加码)
  const at: PromptInput = {
    center: { x: 212, y: 312 }, npcAt: () => null, talkKey: 't', groundList: [], bag: [{ id: 734, count: 1 }],
    heldItemId: 0, selfId: 'me', players: [], coarsePointer: true,
  };
  eq(decidePrompt(at).text, '点这里献上祭品,召唤「果冻国王·波波大帝」', '背着 734 站在它的祭坛上 ⇒ 献祭文案');
  eq(decidePrompt(at).action, { kind: 'offer', place: { offeringId: 734, bossId: 'boss_jelly_king', x: 212, y: 312 } }, '献祭动作带的就是那座祭坛(发的是这件祭品)');
  eq(decidePrompt({ ...at, groundList: [{ itemId: 119, count: 1, x: 212, y: 312 }] }).action.kind, 'pickup', '脚下再有地面物 ⇒ 先拾取(点提示卡不先让位给拾取就红)');
  eq(decidePrompt({ ...at, npcAt: () => ({ id: 'npc_mayor', name: '镇长' }) }).action.kind, 'talk', '身边再有 NPC ⇒ 先说话');
  eq(decidePrompt({ ...at, center: { x: 216, y: 312 } }).action.kind, 'offer', '恰在 4 格(含边界)⇒ 献祭');
  eq(decidePrompt({ ...at, center: { x: 216.001, y: 312 } }).action.kind, 'none', '刚过 4 格 ⇒ 没有');
  eq(decidePrompt({ ...at, bag: [] }).action.kind, 'none', '背包里没有祭品 ⇒ 没有');
  eq(decidePrompt({ ...at, bag: [{ id: 735, count: 1 }] }).action.kind, 'none', '背着别的群系的祭品站在 734 的祭坛上 ⇒ 没有(只认自己群系的祭坛)');
});

report('WS-FND-233');
