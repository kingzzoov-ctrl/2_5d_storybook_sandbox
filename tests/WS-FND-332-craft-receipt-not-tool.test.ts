/**
 * WS-FND-332 · G38:合成回执写明「这件不是工具」(V7)。
 *
 * 修前:合成面板状态行 / 桌面飘字对工具与非工具一视同仁(`合成 ✓ (itemId=151 produced=2)`),
 * 玩家看不出为什么合成了精刨松木板(#151,REFINED)主线仍停在第 2 步(服务端第 2 步只认 `ItemCategory.TOOL`,
 * `server/src/quests/mainline.ts#isTool`)。`lane/evid-g27` 任务 B 两遍自报:151 不推进、随后 201 暖松石刃斧(TOOL)才推进到第 3 步。
 *
 * 修后(只动客户端,不改服务端也不改协议):
 *   - `describeEntryReceipt(r, ctx?)` 多一个**可选**入参 `ctx = { mainlineStep?, isTool? }`:
 *     主线正停在第 2 步、回执是「合成成功」、且产物确知不是工具时,在原文后面接一句人话;其余情形输出与改前逐字相同;
 *   - `ActionEntry` 构造函数多一个可选的「回执语境」读口 `() => ctx`(**每次回执现读**,不在构造时捕获)⇒ 桌面飘字与触屏合成面板状态行
 *     (都读 `ActionEntry.status`)同时得到这句话,`ui/touch_actions.ts` 与 `main.ts` 里 296 / 305 / 307 摘取段一个字不动;
 *   - `net/item_tool_flag.ts#toolFlagOf(itemId)`(单开一个文件:`mainline_feedback.ts` 被 WS-FND-311 钉着零 import,`action_entry.ts` 也零 import)用内容表给出「是不是工具」,**不认识的物品给 `undefined`**(不猜、不说「不是工具」)。
 *
 * 本套件守:措辞 / 触发条件全表 / 不误伤既有回执 / 脏入参不猜 / 类别口径 / ActionEntry 与两条读取路径 / `main.ts` 的最小接线。
 *
 * ⚠️ `harness.test()` 不等待 async 回调(async 的失败会变成未捕获 rejection 并被记成通过),所以本文件的回调全部同步。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ActionEntry, ENTRY_IDLE_STATUS, describeEntryReceipt, panelStatusOf, toastActionOf, type EntryReceipt,
} from '../client/src/net/action_entry.ts';
import { toolFlagOf } from '../client/src/net/item_tool_flag.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { MAINLINE_HUD_ROWS, MAINLINE_HUD_TOUCH_ROWS } from '../client/src/ui/mainline_hud.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/** 期望措辞(字面量,不从实现取):接在原回执后面,中间一个空格。 */
const HINT = '这件不是工具,主线第 2 步要造一件工具(斧 / 镐之类)';

/** 与服务端 `craft.ts` 同形的合成成功回执:`consumed` 是对象,`inlinePayload` 会跳过它。 */
const craft = (itemId: unknown, produced: unknown = 2): EntryReceipt => ({
  action: 'CRAFT', ok: true, kind: 'OK', effect: { itemId: itemId as number, produced: produced as number, consumed: { 101: 1 } },
});
const asTool = (id: number): boolean | undefined => toolFlagOf(id);
const at = (step: number | undefined) => ({ mainlineStep: step, isTool: asTool });

/* ───────────────────────── 纯函数 ───────────────────────── */

test('FND332-1 核心:主线在第 2 步 + 合成了非工具(#151)⇒ 原文后接这一句;合成工具(#201)⇒ 与改前逐字相同', () => {
  eq(describeEntryReceipt(craft(151), at(2)), `合成 ✓ (itemId=151 produced=2) ${HINT}`, '非工具:原文 + 一句');
  eq(describeEntryReceipt(craft(201, 1), at(2)), '合成 ✓ (itemId=201 produced=1)', '工具:一字不加');
  eq(describeEntryReceipt(craft(151)), '合成 ✓ (itemId=151 produced=2)', '不给语境:与改前逐字相同');
});

test('FND332-2 不刷屏:主线不在第 2 步(1 / 3 / 4 / 5 / 6 / 没有主线帧)时,非工具也不加这句', () => {
  const plain = describeEntryReceipt(craft(151));
  for (const step of [1, 3, 4, 5, 6, undefined]) {
    eq(describeEntryReceipt(craft(151), at(step)), plain, `step=${String(step)}:不加`);
  }
});

test('FND332-3 只对「合成成功」说:失败 / 别的动作(哪怕 effect 里有 itemId)/ 带 effect.line 的回执都不加', () => {
  const fail: EntryReceipt = { action: 'CRAFT', ok: false, kind: 'INVALID', reason: '材料不足:101×2' };
  eq(describeEntryReceipt(fail, at(2)), describeEntryReceipt(fail), '合成失败只说失败原因');
  const other: EntryReceipt = { action: 'SLEEP', ok: true, kind: 'OK', effect: { itemId: 151 } };
  eq(describeEntryReceipt(other, at(2)), describeEntryReceipt(other), '别的动作不说');
  const withLine: EntryReceipt = { action: 'CRAFT', ok: true, kind: 'OK', effect: { itemId: 151, line: '做好了' } };
  eq(describeEntryReceipt(withLine, at(2)), '合成 ✓ 做好了', '带 effect.line 的回执只显示那句话(WS-FND-234 的既有口径),不接这一句');
});

test('FND332-4 脏入参不猜:itemId 缺 / 字符串 / NaN / 小数 / 内容表里没有,isTool 缺失,mainlineStep 不是整数 2 ⇒ 都不加', () => {
  const plain = (id: unknown): string => describeEntryReceipt(craft(id));
  for (const id of [undefined, '151', Number.NaN, 151.5, 99999999]) {
    eq(describeEntryReceipt(craft(id), at(2)), plain(id), `itemId=${String(id)}:不加(不知道是不是工具就不说「不是工具」)`);
  }
  eq(describeEntryReceipt(craft(151), { mainlineStep: 2 }), plain(151), 'ctx 没给 isTool:不加');
  eq(describeEntryReceipt(craft(151), { isTool: asTool }), plain(151), 'ctx 没给 mainlineStep:不加');
  for (const step of ['2', 2.5, Number.NaN, 0, -2] as unknown[]) {
    eq(describeEntryReceipt(craft(151), { mainlineStep: step as number, isTool: asTool }), plain(151), `mainlineStep=${String(step)}:不加`);
  }
});

test('FND332-5 既有回执一字不变:各分类失败 / 成功 / effect.line,带语境与不带语境逐字相同;几句字面量钉死', () => {
  const rows: EntryReceipt[] = [
    { action: 'CRAFT', ok: false, kind: 'PERMISSION' },
    { action: 'CRAFT', ok: false, kind: 'NOT_IMPLEMENTED' },
    { action: 'CRAFT', ok: false, kind: 'ROOM_CLOSED' },
    { action: 'CRAFT', ok: false, kind: 'INTERNAL', reason: 'boom' },
    { action: 'CRAFT', ok: false, kind: 'INVALID', reason: '材料不足' },
    { action: 'CRAFT', ok: false, kind: 'WHAT' },
    { action: 'USE_ALCHEMY_FURNACE', ok: true, kind: 'OK', effect: { itemId: 151, phase: 'brewing' } },
    { action: 'USE_ITEM', ok: true, kind: 'OK', effect: { itemId: 151 } },
    { action: 'GATHER', ok: true, kind: 'OK', effect: { itemId: 101, count: 1 } },
  ];
  for (const r of rows) eq(describeEntryReceipt(r, at(2)), describeEntryReceipt(r), `${r.action}/${r.kind}`);
  eq(describeEntryReceipt(rows[0]!), '合成 ✗ 你没有这个权限', 'PERMISSION 字面量');
  eq(describeEntryReceipt(rows[4]!), '合成 ✗ 材料不足', 'INVALID 字面量');
  eq(describeEntryReceipt(rows[8]!), '采集 ✓ (itemId=101 count=1)', 'GATHER 字面量');
});

test('FND332-6 toolFlagOf:内容表里的工具 ⇒ true,非工具 ⇒ false,不认识 / 非整数 ⇒ undefined(口径 = 服务端 isTool)', () => {
  eq([asTool(151), asTool(201)], [false, true], '#151 精刨松木板 false / #201 暖松石刃斧 true');
  let tools = 0;
  for (const [id, def] of ITEM_BY_ID) {
    const want = def.category === 'TOOL';
    if (want) tools += 1;
    eq(asTool(id), want, `#${id}(${def.name},${def.category})`);
  }
  ok(tools >= 10, `前提:内容表里确有一批工具(${tools} 件)`);
  for (const bad of [99999999, Number.NaN, 1.5, -1, 0]) eq(asTool(bad), ITEM_BY_ID.has(bad) ? asTool(bad) : undefined, `${bad}:不认识 ⇒ undefined`);
  eq(asTool(99999999), undefined, '不在内容表 ⇒ undefined(不是 false)');
  eq(asTool(Number.NaN), undefined, 'NaN ⇒ undefined');
});

test('FND332-7 措辞:含「这件不是工具」与「工具」;举例的「斧 / 镐」在内容表工具名里真实存在;与两张主线 HUD 第 2 步文案不矛盾', () => {
  ok(HINT.includes('这件不是工具') && HINT.includes('主线'), '前提:措辞含这件不是工具 / 主线');
  const toolNames = [...ITEM_BY_ID.values()].filter((d) => d.category === 'TOOL').map((d) => d.name);
  ok(toolNames.some((n) => n.endsWith('斧')), '内容表里确有以「斧」结尾的工具');
  ok(toolNames.some((n) => n.endsWith('镐')), '内容表里确有以「镐」结尾的工具');
  for (const rows of [MAINLINE_HUD_ROWS, MAINLINE_HUD_TOUCH_ROWS]) {
    const hint = rows.find((r) => r.stepId === 'craft')!.hint;
    ok(hint.includes('工具'), `HUD 第 2 步文案也说「工具」:${hint}`);
    ok(!/不是工具|不用造工具|任意物品/.test(hint), 'HUD 文案没有与这句相反的说法');
  }
  const real = describeEntryReceipt(craft(151), at(2));
  ok(real.endsWith(HINT), '真输出以这句结尾');
  ok(real.length <= 70, `整行不超过 70 字(两行封顶的飘字条 / 触屏状态行放得下):${real.length}`);
});

/* ───────────────────────── ActionEntry 与两条读取路径 ───────────────────────── */

const ports = { sendAction: (): boolean => true, canSend: (): boolean => true };

test('FND332-8 ActionEntry:第二参每次回执现读(主线从第 2 步走到第 3 步后不再加);不给第二参 ⇒ 与改前相同', () => {
  let step: number | undefined = 2;
  const entry = new ActionEntry(ports, () => ({ mainlineStep: step, isTool: asTool }));
  eq(entry.onActionResult(craft(151)), `合成 ✓ (itemId=151 produced=2) ${HINT}`, '第 2 步 + 非工具:返回值带这句');
  eq(entry.status, `合成 ✓ (itemId=151 produced=2) ${HINT}`, 'status 同步');
  step = 3;
  eq(entry.onActionResult(craft(151)), '合成 ✓ (itemId=151 produced=2)', '主线走到第 3 步后现读:不再加(不是构造时捕获)');
  step = undefined;
  eq(entry.onActionResult(craft(151)), '合成 ✓ (itemId=151 produced=2)', '没有主线帧:不加');
  const bare = new ActionEntry(ports);
  eq(bare.onActionResult(craft(151)), '合成 ✓ (itemId=151 produced=2)', '不给第二参:与改前一字不差');
  eq(bare.status, '合成 ✓ (itemId=151 produced=2)', '不给第二参 status 同');
});

test('FND332-9 两条读取路径都带这句:触屏合成面板的 panelStatusOf、桌面飘字的 toastActionOf(触屏 / 桌面两档)', () => {
  const entry = new ActionEntry(ports, () => at(2));
  const line = entry.onActionResult(craft(151));
  eq(panelStatusOf(line, ENTRY_IDLE_STATUS), line, '触屏合成面板状态行原样带出');
  eq(toastActionOf(line, true), line, '桌面飘字(触屏档)不吞');
  eq(toastActionOf(line, false), line, '桌面飘字(桌面档)不吞');
  ok(line.includes('这件不是工具'), '前提:这一行确实带了那句');
});

/* ───────────────────────── main.ts 的最小接线(源码文本,先去注释再判) ───────────────────────── */

test('FND332-10 main.ts 最小接线:仍只有 1 个 ActionEntry;构造时带语境读口(读 mainlineView.step + toolFlagOf);toastActionOf( 与 status 端口不变', () => {
  const code = strip(src('client/src/main.ts'));
  eq(count(code, 'new ActionEntry('), 1, '只有一个 ActionEntry(216 钉着)');
  const i = code.indexOf('new ActionEntry(');
  /* 按括号配对取整条构造语句:端口对象里有带分号的函数体,按第一个分号截会把末尾的语境读口截掉。 */
  let end = i + 'new ActionEntry('.length;
  for (let depth = 1; depth > 0 && end < code.length; end += 1) depth += code[end] === '(' ? 1 : code[end] === ')' ? -1 : 0;
  const stmt = code.slice(i, end);
  /* 端口对象现在先存成 nativeActionPorts 再展开(睡觉动作要在手机端绕一道),来源仍须是 sessionPorts。 */
  ok(/const nativeActionPorts = sessionPorts\(\(\) => session\);/.test(code) && stmt.includes('...nativeActionPorts,'), `构造仍用 sessionPorts(() => session):${stmt}`);
  ok(/mainlineView\??\.step/.test(stmt), `语境读口读 mainlineView 的 step:${stmt}`);
  ok(stmt.includes('toolFlagOf'), `语境读口给 toolFlagOf:${stmt}`);
  ok(/import \{[^}]*\btoolFlagOf\b[^}]*\} from '\.\/net\/item_tool_flag\.ts'/.test(code), 'main.ts 从 ./net/item_tool_flag.ts 引入 toolFlagOf');
  eq(count(code, 'toastActionOf('), 1, 'toastActionOf( 恰好 1 处(249 / 271 / 312 钉着)');
  eq(count(code, 'status: () => actionEntry.status'), 1, 'status 端口仍是 actionEntry.status(216 钉着)');
});

test('FND332-11 不碰摘取段:296 / 305 / 307 摘的两段里没有语境接线;action_entry.ts 仍零 import', () => {
  const code = strip(src('client/src/main.ts'));
  const seg = (from: string, to: string): string => {
    const a = code.indexOf(from);
    ok(a >= 0, `main.ts 里找不到起点 ${from}`);
    const b = code.indexOf(to, a);
    ok(b > a, `main.ts 里找不到终点 ${to}`);
    return code.slice(a, b);
  };
  for (const [from, to] of [
    ['const alchemyPanel = createAlchemyPanel({', 'if (coarsePointer) bountyPanel.mount(root);'],
    ['const touchActions = createTouchActions({', 'handle.setBountyFactsSource('],
  ] as const) {
    const s = seg(from, to);
    ok(!/toolFlagOf|mainlineView|ReceiptContext|mainlineStep/.test(s), `${from} … 段里不许出现回执语境接线`);
  }
  ok(!/^\s*import\s/m.test(strip(src('client/src/net/action_entry.ts'))), 'action_entry.ts 仍零 import(类别信息靠入参递进来,不在本文件里查内容表)');
});

test('FND332-12 import 纪律:item_tool_flag.ts 只引 shared 的内容表与类别(net → shared 是已有方向);mainline_feedback.ts 仍零 import(311 钉着,不放宽)', () => {
  const imports = (rel: string): string[] => [...strip(src(rel)).matchAll(/^\s*import\s[^;]*;/gm)].map((m) => m[0].trim());
  eq(imports('client/src/net/item_tool_flag.ts'), [
    "import { ITEM_BY_ID } from '../../../shared/constants/items.ts';",
    "import { ItemCategory } from '../../../shared/types/entities.ts';",
  ], 'item_tool_flag.ts 只有这两条 import,都指向 shared');
  eq(imports('client/src/net/mainline_feedback.ts'), [], 'mainline_feedback.ts 零 import');
});

test('FND332-13 黄铜金属锭(#155,新手指引带着玩家做的那件):第 2 步只说主线还要另造工具,不说「这件不是工具」', () => {
  const ingot = '主线第 2 步还要另造一件工具(斧 / 镐之类)';
  eq(asTool(155), false, '前提:#155 在内容表里、且不是工具');
  eq(describeEntryReceipt(craft(155, 1), at(2)), `合成 ✓ (itemId=155 produced=1) ${ingot}`, '首锭:只说主线还差什么');
  eq(describeEntryReceipt(craft(155, 1), at(3)), '合成 ✓ (itemId=155 produced=1)', '主线不在第 2 步:不加');
});

report('WS-FND-332');
