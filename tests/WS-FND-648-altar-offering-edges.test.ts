/**
 * WS-FND-648 · 祭坛提示(`stage/altar_offering.ts`)里 WS-FND-233 只带过或没钉的部分。
 *
 * 为什么单拎出来测:233 把八座祭坛的表与世界设计表对账、把 734 / 735 两座拿来验了范围与最近优先,
 * 但下面这些改坏它抓不到,玩家屏幕上却会变样(提示卡该出不出、出错了地方、点了发错祭品):
 *   · 另外六座祭坛(736 ~ 741)只经「表等于字面量」带过,没有一条按「站上去、背满八件、只提示自己那座」走一遍;
 *   · 提示文案只有 734 与 741 两只 Boss 有字面量,其余六个名字(`offeringHintLine` 的主要产出)只经内容表取值 ⇒
 *     内容表里谁改了名,文案同步变,没有一条判据按字面量守住玩家读到的那句话;
 *   · 自定义半径只用过 1000 与 Infinity:`range = 0`(含边界)、`range = 5` 配 3-4-5 斜边恰在边界上、负半径、
 *     `NaN` / `-Infinity`、`undefined` 走默认 4,都没验;
 *   · 非有限输入只验了 `x = NaN`、`y = +Infinity`、`range = +Infinity` 三个点,`y = NaN`、`x = -Infinity` 与各自带有限半径的组合没验;
 *   · 数量判断只验了 0:同一件祭品拆成多堆([0 堆, 3 堆] 要认)、`-1`、`NaN` 都没验;祭品号相邻的 733 / 742 不是祭品也没验;
 *   · 平局只验了 734 / 735 一对。
 *
 * 守住的是九条语义:
 *   1 八只 Boss 的提示整句按字面量钉住;文案按 `bossId` 查名字,与祭品号、坐标无关;内容表之外的号如实写、空号不抛
 *   2 八座祭坛逐座:背满八件站上去只提示自己那座;轴向 4 格含边界、4.01 格够不着
 *   3 只背一件时站在别的祭坛上 ⇒ 不提示(8 × 7 对);站在自己祭坛上 ⇒ 提示
 *   4 范围放大(1000)时只在背着的祭品里取最近的;背着的祭品离得再远也被认,没背的不认
 *   5 平局取先出现的,与背包顺序无关(两对不同的祭坛)
 *   6 自定义半径:0(含边界)、3-4-5 与 6-8-10 斜边恰在半径上、差一点、负数、很大的有限数、`undefined` 走默认
 *   7 非有限输入矩阵:x / y / range 任一非有限 ⇒ 不提示(带一个全有限的正对照,证明矩阵不是恒空)
 *   8 数量:1 认;同号拆多堆只要有一堆 > 0 就认;全是 0 / 负数 / NaN 不认;733 / 742 不是祭品
 *   9 背包顺序、重复行、夹杂别的东西都不改变结果
 *
 * 读真实导出:全部来自 `stage/altar_offering.ts`;期望值一律是本文件里的字面量,不从被测模块取。
 *
 * 不钉的东西(钉了就是把实现写成期望):
 *   · 与 `prank_target.ts` / `main.ts` 的接线(WS-FND-233-5、WS-FND-257 已钉);
 *   · 八座祭坛坐标与世界设计表 / 内容表的对账(WS-FND-233-1 已钉;这里的坐标字面量只用来摆站位);
 *   · `count` 为小数(`0.5`):背包里不会有小数堆,`> 0` 与 `>= 1` 在整数上等价,不钉。
 *
 * 运行:`tsx tests/WS-FND-648-altar-offering-edges.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ALTAR_PLACES,
  ALTAR_USE_RANGE,
  nearestAltarOffering,
  offeringHintLine,
  type AltarPlace,
} from '../client/src/stage/altar_offering.ts';

/** 八座祭坛的站位与玩家读到的名字(字面量):[祭品号, Boss 号, 提示里的名字, 祭坛 x, 祭坛 y]。 */
const ALTARS: ReadonlyArray<readonly [number, string, string, number, number]> = [
  [734, 'boss_jelly_king', '果冻国王·波波大帝', 212, 312],
  [735, 'boss_beaver_mecha', '机甲河狸·大坝粉碎者', 84, 270],
  [736, 'boss_fox_kitsune', '千年垂枝妖狐·绯月', 282, 72],
  [737, 'boss_crab_kraken', '深渊晶甲巨蟹·克拉肯', 104, 416],
  [738, 'boss_scorpion_pharaoh', '黄金沙暴法老蝎', 440, 276],
  [739, 'boss_ginger_troll', '暴食翻糖姜饼巨魔', 306, 440],
  [740, 'boss_sky_whale', '星穹幻彩云鲸', 412, 100],
  [741, 'boss_chronos_colossus', '远古发条时间巨像·克洛诺斯', 402, 396],
];

const bagOf = (...ids: number[]): { id: number; count: number }[] => ids.map((id) => ({ id, count: 1 }));
const FULL = bagOf(734, 735, 736, 737, 738, 739, 740, 741);
const idAt = (
  bag: readonly { id: number; count: number }[],
  x: number,
  y: number,
  range?: number,
): number | null => (range === undefined ? nearestAltarOffering(bag, x, y) : nearestAltarOffering(bag, x, y, range))?.offeringId ?? null;

test('FND648-1 八只 Boss 的提示整句按字面量钉住;按 bossId 查名;未知号如实写、空号不抛', () => {
  eq(ALTAR_USE_RANGE, 4, '默认半径是字面量 4(233-2 同钉,这里作为后面各条的前提)');
  for (const [offeringId, bossId, name, x, y] of ALTARS) {
    const place: AltarPlace = { offeringId, bossId, x, y };
    eq(offeringHintLine(place), `点这里献上祭品,召唤「${name}」`, `${offeringId} ⇒ ${name}`);
  }
  /* 文案走真表里的那一行:对表里每一座,取出来的整句与上面字面量一致(表项与字面量一一对得上才算守住玩家读到的话) */
  for (const [offeringId, , name] of ALTARS) {
    const p = ALTAR_PLACES.find((q) => q.offeringId === offeringId);
    ok(p !== undefined, `前提:表里有 ${offeringId}`);
    eq(offeringHintLine(p!), `点这里献上祭品,召唤「${name}」`, `表里的 ${offeringId} 的整句`);
  }
  /* 查名的键是 bossId,不是祭品号:734 的坐标与祭品号配 sky_whale 的 Boss 号 ⇒ 写云鲸 */
  eq(offeringHintLine({ offeringId: 734, bossId: 'boss_sky_whale', x: 212, y: 312 }), '点这里献上祭品,召唤「星穹幻彩云鲸」', '按 bossId 查名,不按祭品号');
  /* 文案与坐标无关 */
  eq(offeringHintLine({ offeringId: 734, bossId: 'boss_jelly_king', x: -1, y: 1e9 }), '点这里献上祭品,召唤「果冻国王·波波大帝」', '坐标不进文案');
  /* 内容表之外的号:如实写号,不编名字;空号写空、不抛 */
  eq(offeringHintLine({ offeringId: 1, bossId: 'boss_nobody', x: 0, y: 0 }), '点这里献上祭品,召唤「boss_nobody」', '未知号如实写');
  eq(offeringHintLine({ offeringId: 1, bossId: '', x: 0, y: 0 }), '点这里献上祭品,召唤「」', '空号写空,不抛');
  eq(offeringHintLine(null), '', 'null ⇒ 空串');
});

test('FND648-2 八座祭坛逐座:背满八件站上去只提示自己那座;轴向 4 格含边界、4.01 格够不着', () => {
  for (const [offeringId, , , x, y] of ALTARS) {
    eq(idAt(FULL, x, y), offeringId, `${offeringId}:站在祭坛上`);
    for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4]] as const) {
      eq(idAt(FULL, x + dx, y + dy), offeringId, `${offeringId}:偏 (${dx},${dy}) 恰 4 格 ⇒ 含边界`);
    }
    for (const [dx, dy] of [[4.01, 0], [-4.01, 0], [0, 4.01], [0, -4.01]] as const) {
      eq(idAt(FULL, x + dx, y + dy), null, `${offeringId}:偏 (${dx},${dy}) 4.01 格 ⇒ 够不着`);
    }
    eq(idAt(FULL, x + 2.8, y + 2.8), offeringId, `${offeringId}:斜 (2.8,2.8) = 3.96 格 ⇒ 够得着`);
    eq(idAt(FULL, x + 3, y + 3), null, `${offeringId}:斜 (3,3) = 4.24 格 ⇒ 够不着`);
  }
});

test('FND648-3 只背一件祭品:站在自己的祭坛上提示;站在别的祭坛上不提示(8 × 7 对)', () => {
  for (const [offeringId] of ALTARS) {
    for (const [otherId, , , x, y] of ALTARS) {
      const got = idAt(bagOf(offeringId), x, y);
      eq(got, offeringId === otherId ? offeringId : null, `背 ${offeringId} 站在 ${otherId} 的祭坛上`);
    }
  }
});

test('FND648-4 范围放大到 1000:只在背着的祭品里取最近的;背着的离得再远也认,没背的不认', () => {
  /* 站在每座祭坛旁偏 (1,1)(1.41 格),满背包 ⇒ 取这一座:「范围内最后一座赢」「取最远」都会选到别座 */
  for (const [offeringId, , , x, y] of ALTARS) {
    eq(idAt(FULL, x + 1, y + 1, 1000), offeringId, `${offeringId}:满背包站在旁边,放大范围仍取最近`);
    eq(idAt([...FULL].reverse(), x + 1, y + 1, 1000), offeringId, `${offeringId}:背包倒序结果相同`);
  }
  /* 只背两件:站在其中一座上,取它;站在没背的那座上,取离得近的那件 */
  eq(idAt(bagOf(734, 741), 212, 312, 1000), 734, '背 734 + 741,站在 734 上 ⇒ 734');
  eq(idAt(bagOf(734, 741), 402, 396, 1000), 741, '背 734 + 741,站在 741 上 ⇒ 741');
  /* 站在 738(440,276)上只背 734(212,312)与 735(84,270):hypot(228,36) < hypot(356,6) ⇒ 取 734 */
  eq(idAt(bagOf(735, 734), 440, 276, 1000), 734, '站在没背的 738 上,两件里取近的 734(228.3 格 < 356.1 格)');
  /* 背着的离得再远也认,只要在半径内 */
  /* 推导:741 在 (402,396);从原点量 hypot(402,396) = sqrt(161604 + 156816) = sqrt(318420) ≈ 564.3 < 1000 ⇒ 认。 */
  eq(idAt(bagOf(741), 0, 0, 1000), 741, '741 离原点 hypot(402,396) ≈ 564.3 格 < 1000 ⇒ 认(背着的离得远也认)');
  /* 半径外的反例:站在 (-700,396),与 741 同一行,dx = 402 - (-700) = 1102 > 1000 ⇒ 不认。 */
  eq(idAt(bagOf(741), -700, 396, 1000), null, '741 离 (-700,396) 恰 1102 格 > 1000 ⇒ 不认(半径放大也有上限)');
  /* 半径边界:dx = 1000 恰在半径上(站在 (-598,396),402 - (-598) = 1000,dy = 0,hypot 无浮点误差)⇒ 认 */
  eq(idAt(bagOf(741), -598, 396, 1000), 741, '741 离 (-598,396) 恰 1000 格 = 半径 ⇒ 含边界,认');
});

test('FND648-5 平局取先出现的,与背包顺序无关(两对不同的祭坛)', () => {
  /* 734 (212,312) 与 735 (84,270) 的中点 (148,291):到两座都是 hypot(64,21) */
  eq(idAt(bagOf(734, 735), 148, 291, 1000), 734, '734 / 735 平局 ⇒ 先出现的 734');
  eq(idAt(bagOf(735, 734), 148, 291, 1000), 734, '背包倒序 ⇒ 仍是 734(先出现的指表里的先后,不是背包里的)');
  /* 736 (282,72) 与 740 (412,100) 的中点 (347,86):到两座都是 hypot(65,14) */
  eq(idAt(bagOf(736, 740), 347, 86, 1000), 736, '736 / 740 平局 ⇒ 先出现的 736');
  eq(idAt(bagOf(740, 736), 347, 86, 1000), 736, '背包倒序 ⇒ 仍是 736');
  /* 平局的一边挪开 0.01 格就不再平局 */
  eq(idAt(bagOf(734, 735), 148 - 0.01, 291, 1000), 735, '向 735 挪 0.01 格 ⇒ 735 更近');
  eq(idAt(bagOf(734, 735), 148 + 0.01, 291, 1000), 734, '向 734 挪 0.01 格 ⇒ 734 更近');
});

test('FND648-6 自定义半径:0 含边界、3-4-5 与 6-8-10 恰在半径上、差一点、负数、很大的有限数、undefined 走默认', () => {
  eq(idAt(bagOf(734), 212, 312, 0), 734, '半径 0:站在祭坛正上 ⇒ 认(含边界)');
  eq(idAt(bagOf(734), 212.001, 312, 0), null, '半径 0:偏 0.001 格 ⇒ 不认');
  eq(idAt(bagOf(734), 215, 316, 5), 734, '半径 5:(3,4) 斜边恰 5 格 ⇒ 含边界');
  eq(idAt(bagOf(734), 215, 316, 4.999), null, '半径 4.999:差一点 ⇒ 不认');
  eq(idAt(bagOf(734), 218, 320, 10), 734, '半径 10:(6,8) 斜边恰 10 格 ⇒ 含边界');
  eq(idAt(bagOf(734), 218, 320, 9.999), null, '半径 9.999:差一点 ⇒ 不认');
  eq(idAt(bagOf(734), 212, 312, -1), null, '半径 -1:站在祭坛上也不认(d = 0,0 <= -1 为假)');
  eq(idAt(bagOf(734), 212, 312, -0.001), null, '半径 -0.001 ⇒ 不认');
  eq(idAt(bagOf(734), 0, 0, 1e9), 734, '半径 1e9(很大的有限数)、原点 ⇒ 认');
  eq(idAt(bagOf(734), 1e7, 0, 1e9), 734, '半径 1e9、玩家在 1e7 格外 ⇒ 认(最近距离的初值不会把远处挡掉)');
  /* undefined 走默认 4:与不传同值 */
  eq(idAt(bagOf(734), 216, 312, undefined), 734, 'range = undefined,恰 4 格 ⇒ 认');
  eq(nearestAltarOffering(bagOf(734), 216.01, 312, undefined), null, 'range = undefined,4.01 格 ⇒ 不认');
});

test('FND648-7 非有限输入矩阵:x / y / range 任一非有限 ⇒ 不提示(带全有限的正对照)', () => {
  const xs = [212, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const ys = [312, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const rs = [4, 1000, 1e9, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  let finiteCells = 0;
  let badCells = 0;
  for (const x of xs) {
    for (const y of ys) {
      for (const r of rs) {
        const allFinite = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(r);
        const got = idAt(FULL, x, y, r);
        if (allFinite) {
          eq(got, 734, `全有限正对照 x=${x} y=${y} range=${r} ⇒ 734`);
          finiteCells += 1;
        } else {
          eq(got, null, `x=${String(x)} y=${String(y)} range=${String(r)} ⇒ 不提示`);
          badCells += 1;
        }
      }
    }
  }
  eq([finiteCells, badCells], [3, 93], '4 × 4 × 6 = 96 格:全有限 3 格(range 取 4 / 1000 / 1e9)+ 其余 93 格');
});

test('FND648-8 数量:1 认;同号拆多堆有一堆 > 0 就认;全是 0 / 负数 / NaN 不认;733 / 742 不是祭品', () => {
  eq(idAt([{ id: 734, count: 1 }], 212, 312), 734, 'count = 1(最小合法堆)⇒ 认');
  eq(idAt([{ id: 734, count: 99 }], 212, 312), 734, 'count = 99 ⇒ 认');
  eq(idAt([{ id: 734, count: 0 }, { id: 734, count: 3 }], 212, 312), 734, '拆成两堆:[0, 3] ⇒ 认(第一堆为空不挡第二堆)');
  eq(idAt([{ id: 734, count: 3 }, { id: 734, count: 0 }], 212, 312), 734, '拆成两堆:[3, 0] ⇒ 认');
  eq(idAt([{ id: 734, count: 0 }, { id: 734, count: 0 }], 212, 312), null, '拆成两堆:[0, 0] ⇒ 不认');
  eq(idAt([{ id: 734, count: -1 }], 212, 312), null, 'count = -1 ⇒ 不认');
  eq(idAt([{ id: 734, count: Number.NaN }], 212, 312), null, 'count = NaN ⇒ 不认');
  eq(idAt([{ id: 733, count: 5 }], 212, 312), null, '733(734 的前一号)不是祭品');
  eq(idAt([{ id: 742, count: 5 }], 402, 396), null, '742(741 的后一号)不是祭品');
  eq(idAt([{ id: 0, count: 5 }, { id: 101, count: 5 }], 212, 312), null, '别的东西 ⇒ 不认');
  eq(idAt([{ id: 101, count: 5 }, { id: 734, count: 1 }, { id: 119, count: 2 }], 212, 312), 734, '夹在别的东西中间 ⇒ 仍认');
  /* 一件祭品数量为 0、另一件为 1,站在有数量的那座上 ⇒ 取有数量的;站在数量为 0 的那座上 ⇒ 范围内没有可献的 */
  const mixed = [{ id: 734, count: 0 }, { id: 735, count: 1 }];
  eq(idAt(mixed, 84, 270), 735, '735 有数量,站在 735 上 ⇒ 735');
  eq(idAt(mixed, 212, 312), null, '734 数量 0,站在 734 上 ⇒ 不认(735 在 4 格之外)');
  eq(idAt(mixed, 212, 312, 1000), 735, '放大范围:734 数量 0 不参与,取 735');
});

test('FND648-9 空背包、背包顺序、重复行都不改变结果', () => {
  for (const [offeringId, , , x, y] of ALTARS) {
    eq(idAt([], x, y), null, `${offeringId}:空背包 ⇒ 不提示`);
    eq(idAt([], x, y, 1000), null, `${offeringId}:空背包放大范围 ⇒ 不提示`);
    /* 背包的八种旋转顺序 + 倒序:结果都是站着的那座 */
    for (let k = 0; k < FULL.length; k += 1) {
      const rot = [...FULL.slice(k), ...FULL.slice(0, k)];
      eq(idAt(rot, x, y), offeringId, `${offeringId}:背包旋转 ${k}`);
    }
    eq(idAt([...FULL, ...FULL], x, y), offeringId, `${offeringId}:每件重复一行`);
  }
});

report('WS-FND-648');
