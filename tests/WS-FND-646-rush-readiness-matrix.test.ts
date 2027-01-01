/**
 * WS-FND-646 · 急行开工清单(`ui/rush_readiness.ts`)里 WS-FND-151-5 只带过或没钉的部分。
 *
 * 为什么单拎出来测:151-5 只验了「每项单独喂 true / false」「全未知 / 全满足 / 全不满足」三类输入,文本只用
 * `includes('未知')` / `includes('3/3')`,`note` 只用 `includes('快照')`。下面这些改坏 151 抓不到,玩家面板上却会变样:
 *   · 三项里同时有「满足 + 不满足 + 未知」(27 种输入只有 9 种被 151 碰到)⇒ 计数 / 行首标记在混合状态下串位;
 *   · 一行的整句文本 `<标记> <标签>` 与三条标签的字面量没人钉 ⇒ 标签改字、标记与标签之间少个空格都过得了;
 *   · 汇总句的精确字串(`急行开工 已知 M/3 满足(U 项未知)`)只靠 includes ⇒ 「已知」「(U 项未知)」被改掉也过;
 *   · `note` 的「原样带出 / 有未知才带 / 默认空串」只验了「含快照」与「未知 0 项为空」两点,自定义原因、只剩 1 项未知、
 *     三项全不满足(unknown=0)都没钉;
 *   · `rushConditionStateOf` 只验了 undefined / null / 1 / 'true',没验 0、''、'false'、NaN、`new Boolean(true)`、对象、数组
 *     (「只认字面布尔」是本文件头注释立的唯一要点);
 *   · `RushConditionState` 的三个字符串值只有 'unmet' 经 151 的字面量带到,'met' / 'unknown' 取自被测常量。
 *
 * 守住的是九条语义:
 *   1 状态常量、三条标签、`RUSH_SNAPSHOT_GAP` 按字面量钉住
 *   2 `rushConditionStateOf` 只认字面 true / false,其余一切(含各种「像真值 / 像假值」的东西)都是未知
 *   3 27 格真值表(三项各取 true / false / null):逐行状态、行首标记、三个计数、total、汇总句、note 的有无
 *   4 汇总句与整行文本的精确字串(五个代表输入 + 三行逐字)
 *   5 `note`:有未知才带、原样带出(含首尾空白)、默认空串、只剩 1 项未知也带、已知全部时不带
 *   6 【现行口径】分母恒为 total = 3,未知项也算在分母里(见该条 test 的说明)
 *   7 输入键与行的对应(不串位)、多余键被忽略、`undefined` / 缺省 / `null` 三种写法等价、零实参
 *   8 返回新对象、改返回值不影响下一次、冻结的入参不报错、`RUSH_START_CONDITIONS` 不被污染
 *   9 行里的 id / label 来自 `RUSH_START_CONDITIONS` 同序同值,且是拷贝(改行不改表)
 *
 * 读真实导出:全部来自 `ui/rush_readiness.ts`;期望值一律是字面量或「由输入独立数出来的计数」,不从被测模块取。
 *
 * 不钉的东西(钉了就是把实现写成期望):
 *   · 与 boot.ts 的接线(WS-FND-151-9 已钉);`RoomState` 是否仍无 rooms / devices(见 WS-FND-647);
 *   · 契约外入参(`rushReadinessOf(null)` 之类):boot.ts 的 `rushAuthorityInput()` 恒返回对象。
 *
 * 运行:`tsx tests/WS-FND-646-rush-readiness-matrix.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  RUSH_SNAPSHOT_GAP,
  RUSH_START_CONDITIONS,
  RushConditionState,
  rushConditionStateOf,
  rushReadinessOf,
  type RushReadinessInput,
} from '../client/src/ui/rush_readiness.ts';

/** 三条标签的字面量(与 `server/src/combat/cooking.ts` 的 506 汤锅 / 507 切菜台 / 508 披萨炉、`COZY_CANTEEN` 必需件 506 + 519 对得上)。 */
const LABEL_CANTEEN = '食堂建成(COZY_CANTEEN:506 汤锅 + 519)';
const LABEL_STATIONS = '三工位在场(506 汤锅 / 508 披萨炉 / 507 切菜台)';
const LABEL_ACTOR = '有人站在工位格上';

/** 把「像真值 / 像假值」的东西硬塞进类型(契约外,但 151 头注释明说一律当未知)。 */
const loose = (v: unknown): RushReadinessInput => ({ canteen: v }) as unknown as RushReadinessInput;

type Tri = boolean | null;
const TRIS: readonly Tri[] = [true, false, null];
const STATE_OF = (v: Tri): string => (v === true ? 'met' : v === false ? 'unmet' : 'unknown');
const MARK_OF = (v: Tri): string => (v === true ? '✓' : v === false ? '✗' : '?');

test('FND646-1 状态常量 / 三条标签 / 快照缺口说明按字面量钉住(不取自被测实现)', () => {
  eq(RushConditionState.MET, 'met', "MET 的字符串值是 'met'");
  eq(RushConditionState.UNMET, 'unmet', "UNMET 的字符串值是 'unmet'");
  eq(RushConditionState.UNKNOWN, 'unknown', "UNKNOWN 的字符串值是 'unknown'");
  eq(Object.keys(RushConditionState).sort(), ['MET', 'UNKNOWN', 'UNMET'], '恰好三个状态,没有第四态');
  eq(
    RUSH_START_CONDITIONS.map((c) => ({ ...c })),
    [
      { id: 'canteen', label: LABEL_CANTEEN },
      { id: 'stations', label: LABEL_STATIONS },
      { id: 'actorAtStation', label: LABEL_ACTOR },
    ],
    '三条条件:id、标签、顺序(食堂 → 三工位 → 站格)逐字',
  );
  eq(
    RUSH_SNAPSHOT_GAP,
    '快照不含房间/器件数据(wire 的 RoomState 无 rooms/devices)⇒ 三项只能报未知',
    '未知原因的整句(面板里原样显示)',
  );
});

test('FND646-2 rushConditionStateOf 只认字面 true / false;其余一切都是未知', () => {
  eq(rushConditionStateOf(true), 'met', 'true ⇒ met');
  eq(rushConditionStateOf(false), 'unmet', 'false ⇒ unmet');
  /* 151-5 验了 undefined / null / 1 / 'true';这里补「像假值」与「像真值」两侧的其余典型 */
  const notLiteral: ReadonlyArray<readonly [string, unknown]> = [
    ['0', 0],
    ['-0', -0],
    ['NaN', Number.NaN],
    ['空串', ''],
    ["'false'", 'false'],
    ["'true'", 'true'],
    ["'1'", '1'],
    ["'yes'", 'yes'],
    ["'met'", 'met'],
    ['2', 2],
    ['-1', -1],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['空对象', {}],
    ['空数组', []],
    ['[true]', [true]],
    ['new Boolean(true)', new Boolean(true)],
    ['new Boolean(false)', new Boolean(false)],
    ['函数', () => true],
    ['Symbol', Symbol('x')],
    ['0n', 0n],
  ];
  for (const [name, v] of notLiteral) {
    eq(rushConditionStateOf(v), 'unknown', `${name} ⇒ unknown(不把像真值的当满足,也不把像假值的当不满足)`);
  }
  /* 同一条规则经 rushReadinessOf 走一遍:行的状态与行首标记 */
  for (const [name, v] of notLiteral) {
    const r = rushReadinessOf(loose(v)).rows[0]!;
    eq([r.state, r.mark], ['unknown', '?'], `rushReadinessOf 里 canteen=${name} ⇒ 该行 unknown / ?`);
  }
});

test('FND646-3 27 格真值表:三项各取 true / false / null,逐行状态、标记、计数、汇总句、note', () => {
  const NOTE = '原因X';
  let cells = 0;
  for (const a of TRIS) {
    for (const b of TRIS) {
      for (const c of TRIS) {
        const input: RushReadinessInput = { canteen: a, stations: b, actorAtStation: c };
        const v = rushReadinessOf(input, NOTE);
        const tag = `canteen=${String(a)} stations=${String(b)} actorAtStation=${String(c)}`;
        /* 期望的计数由输入独立数出来,不读被测返回值 */
        const vals = [a, b, c];
        const m = vals.filter((x) => x === true).length;
        const u = vals.filter((x) => x === false).length;
        const k = vals.filter((x) => x === null).length;
        eq(v.rows.map((r) => r.id), ['canteen', 'stations', 'actorAtStation'], `${tag} 行序`);
        eq(v.rows.map((r) => r.state), vals.map(STATE_OF), `${tag} 逐行状态`);
        eq(v.rows.map((r) => r.mark), vals.map(MARK_OF), `${tag} 逐行标记`);
        eq([v.met, v.unmet, v.unknown, v.total], [m, u, k, 3], `${tag} 计数与 total`);
        eq(v.met + v.unmet + v.unknown, v.total, `${tag} 三类之和 = total(没有漏数也没有重数)`);
        eq(v.text, `急行开工 已知 ${m}/3 满足${k > 0 ? `(${k} 项未知)` : ''}`, `${tag} 汇总句`);
        eq(v.note, k > 0 ? NOTE : '', `${tag} note:有未知才带`);
        cells += 1;
      }
    }
  }
  eq(cells, 27, '三项 × 三值 = 27 格全部走到');
});

test('FND646-4 汇总句与整行文本的精确字串(五个代表输入 + 三行逐字)', () => {
  const tri = (a: Tri, b: Tri, c: Tri): string =>
    rushReadinessOf({ canteen: a, stations: b, actorAtStation: c }).text;
  eq(rushReadinessOf().text, '急行开工 已知 0/3 满足(3 项未知)', '零实参:今天的生产输入');
  eq(tri(true, true, true), '急行开工 已知 3/3 满足', '全满足:没有「未知」后缀');
  eq(tri(false, false, false), '急行开工 已知 0/3 满足', '全不满足:没有「未知」后缀(unknown=0 不挂后缀)');
  eq(tri(true, false, null), '急行开工 已知 1/3 满足(1 项未知)', '1 满足 + 1 不满足 + 1 未知');
  eq(tri(true, true, null), '急行开工 已知 2/3 满足(1 项未知)', '2 满足 + 1 未知');
  eq(tri(null, false, null), '急行开工 已知 0/3 满足(2 项未知)', '1 不满足 + 2 未知:分子 0、后缀写 2');

  const v = rushReadinessOf({ canteen: true, stations: false, actorAtStation: null });
  eq(
    v.rows.map((r) => r.text),
    [`✓ ${LABEL_CANTEEN}`, `✗ ${LABEL_STATIONS}`, `? ${LABEL_ACTOR}`],
    '每行文本 = 标记 + 一个空格 + 标签',
  );
  eq(v.rows.map((r) => r.label), [LABEL_CANTEEN, LABEL_STATIONS, LABEL_ACTOR], '行里的标签');
});

test('FND646-5 note:有未知才带、原样带出、默认空串、只剩 1 项未知也带、已知全部时不带', () => {
  eq(rushReadinessOf({}, '甲乙丙').note, '甲乙丙', '三项未知 + 自定义原因 ⇒ 原样带出');
  eq(rushReadinessOf({}, '  首尾有空白  ').note, '  首尾有空白  ', '不 trim、不改写');
  eq(rushReadinessOf({}).note, '', '没给 note 的默认实参是空串');
  eq(rushReadinessOf({ canteen: true, stations: true }, '甲').note, '甲', '只剩 1 项未知(另两项为真)也带出原因');
  eq(rushReadinessOf({ canteen: false, stations: false }, '甲').note, '甲', '只剩 1 项未知(另两项为假)也带出原因');
  eq(rushReadinessOf({ canteen: true, stations: true, actorAtStation: true }, '甲').note, '', '全满足 ⇒ 不带(哪怕调用方给了原因)');
  eq(rushReadinessOf({ canteen: false, stations: false, actorAtStation: false }, '甲').note, '', '全不满足(unknown=0)⇒ 不带');
  eq(rushReadinessOf({ canteen: true, stations: false, actorAtStation: true }, '').note, '', '原因本身是空串 ⇒ 空串');
  eq(rushReadinessOf({}, RUSH_SNAPSHOT_GAP).note, RUSH_SNAPSHOT_GAP, '生产口径:全未知 + 缺口说明 ⇒ 原样带出缺口说明');
});

test('FND646-6 【现行口径】分母恒为 total = 3,未知项也算在分母里', () => {
  /* 2027-01-01 订正(G66):`rush_readiness.ts` 两处注释已改成与实现一致;下文引号里是改前原文,留作来历。
     `rush_readiness.ts:28-29` 的头注释写「未知的那些单独报数 —— 不混进分子,也不混进分母」;
     而 `:92` 的字段注释示例是 `急行开工 1/3 满足(<3 项未知>)`(分母 3 与 3 项未知并存),实现是 `已知 ${met}/${total}`,
     `total = rows.length = 3`,即未知项**在**分母里。两处注释互相矛盾,实现与 151-5 钉的 `3/3` 一致、与 `:92` 的分母一致,
     与 `:28-29` 不一致。本判据钉实现的现状;若将来改成「分母只数已知项」,这条会红 ⇒ 改的人要同时改注释与这里。
     (`:92` 示例还少了「已知」二字、且 `<3 项未知>` 与该例的 `1/3` 在数字上对不上,见 cg5_findings「发现但没动」。) */
  const one = rushReadinessOf({ canteen: true });
  eq([one.met, one.unmet, one.unknown, one.total], [1, 0, 2, 3], '1 满足 + 2 未知:total 仍是 3(不是已知数 1)');
  eq(one.text, '急行开工 已知 1/3 满足(2 项未知)', '分母写 3,不写 1;不是改前 `:92` 示例里的 `1/3 满足(<3 项未知>)`');
  const none = rushReadinessOf();
  eq([none.met, none.total], [0, 3], '全未知:分子 0、分母 3(不是 0/0)');
  eq(rushReadinessOf({ canteen: true, stations: false }).total, 3, 'total 与已知项数无关');
});

test('FND646-7 输入键与行的对应;多余键被忽略;undefined / 缺省 / null 三种写法等价', () => {
  /* 只喂一个键为 true,其余缺省:只有对应那一行是 met(位置 + id 一起钉) */
  const keys = ['canteen', 'stations', 'actorAtStation'] as const;
  keys.forEach((key, i) => {
    const v = rushReadinessOf({ [key]: true } as RushReadinessInput);
    const states = v.rows.map((r) => r.state);
    eq(states, [0, 1, 2].map((j) => (j === i ? 'met' : 'unknown')), `只有 ${key} 为 true ⇒ 第 ${i} 行 met,其余 unknown`);
    eq(v.rows[i]!.id, key, `第 ${i} 行的 id 就是 ${key}`);
  });
  /* 三项各不相同,位置与键一一对应 */
  const mixed = rushReadinessOf({ canteen: false, stations: null, actorAtStation: true });
  eq(mixed.rows.map((r) => r.mark), ['✗', '?', '✓'], '混合输入的位置对应');
  /* 多余的键被忽略 */
  const extra = rushReadinessOf({ canteen: true, bogus: true, rooms: [1] } as unknown as RushReadinessInput);
  eq(extra, rushReadinessOf({ canteen: true }), '多余键不影响结果');
  /* undefined / 缺省 / null 三种「不知道」的写法结果逐字相同 */
  const viaUndefined = rushReadinessOf({ canteen: undefined, stations: undefined, actorAtStation: undefined }, 'n');
  const viaMissing = rushReadinessOf({}, 'n');
  const viaNull = rushReadinessOf({ canteen: null, stations: null, actorAtStation: null }, 'n');
  eq(viaUndefined, viaMissing, 'undefined 与缺省等价');
  eq(viaNull, viaMissing, 'null 与缺省等价(boot.ts 的生产输入就是三个 null)');
  eq(rushReadinessOf(undefined, 'n'), viaMissing, '入参本身为 undefined ⇒ 走默认 `{}`');
  eq(rushReadinessOf(), rushReadinessOf({}, ''), '零实参 = `{}` + 空串');
});

test('FND646-8 返回新对象;改返回值不影响下一次;冻结的入参不报错;`RUSH_START_CONDITIONS` 不被污染', () => {
  const input = Object.freeze({ canteen: true, stations: false, actorAtStation: null }) as RushReadinessInput;
  const a = rushReadinessOf(input, 'n');
  const b = rushReadinessOf(input, 'n');
  ok(a !== b, '每次调用返回新对象');
  ok(a.rows !== b.rows, 'rows 数组也是新的');
  ok(a.rows[0] !== b.rows[0], '每一行也是新对象');
  eq(a, b, '同一入参 ⇒ 逐字相同的结果(纯函数)');

  /* 把第一次的返回值改得面目全非,第二次调用不受影响 */
  a.rows[0]!.label = 'X';
  a.rows[0]!.state = 'unknown';
  a.rows.pop();
  a.met = 99;
  a.text = 'X';
  const c = rushReadinessOf(input, 'n');
  eq(c, b, '改了上一次的返回值,下一次不变');
  eq(c.rows.length, 3, '行数仍是 3');
  eq(c.met, 1, 'met 仍是 1');

  /* 改行里的 label 也不会反写到条件表(行是拷贝,不是表项本身) */
  const d = rushReadinessOf({});
  d.rows[1]!.label = '被改了';
  d.rows[1]!.id = 'zzz';
  eq(
    RUSH_START_CONDITIONS.map((x) => ({ ...x })),
    [
      { id: 'canteen', label: LABEL_CANTEEN },
      { id: 'stations', label: LABEL_STATIONS },
      { id: 'actorAtStation', label: LABEL_ACTOR },
    ],
    '条件表没被行污染',
  );
  eq(rushReadinessOf({}).rows[1]!.label, LABEL_STATIONS, '下一次的行标签仍是表里的字面量');
});

test('FND646-9 行里的 id / label 与 `RUSH_START_CONDITIONS` 同序同值;每行字段恰为 id / label / state / mark / text', () => {
  const v = rushReadinessOf({ canteen: true, stations: false, actorAtStation: null });
  eq(
    v.rows.map((r) => [r.id, r.label]),
    RUSH_START_CONDITIONS.map((x) => [x.id, x.label]),
    '行与条件表同序同值',
  );
  for (const r of v.rows) {
    eq(Object.keys(r).sort(), ['id', 'label', 'mark', 'state', 'text'], `${r.id} 的字段`);
  }
  eq(Object.keys(v).sort(), ['met', 'note', 'rows', 'text', 'total', 'unknown', 'unmet'], '视图的字段');
});

report('WS-FND-646');
