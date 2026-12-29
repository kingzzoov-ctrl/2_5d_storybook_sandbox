/**
 * WS-FND-485 · main.ts 接线钉子(G10 / V5 剩项:触屏「点地放置」与「攻」指定目标的装配根那一半)。
 *
 * 480 ~ 484 只证明**纯规则**对(换算 / 分派 / 预检 / 选中裁决 / 选中态反馈);
 * 这一份证明 `client/src/main.ts` **真的**把它们接上了,而且没动被别的套件钉住的几段。
 * 「纯规则对、但没人调用」正是本项目此前反复踩的坑(AGENTS.md §5:接线完成 ≠ 体验验收),所以这里钉的是调用关系本身。
 *
 * 做法与 WS-FND-231 / 236 / 336 同一写法:读 main.ts 的真源码,**先去注释再判**
 * (说明文字会引用这些标识符,拿原文判会让判据恒真);每条接线各只一处;
 * 每条接线都用「删掉命中的那一段 ⇒ 判据必须转红」证明有牙。
 *
 * 判据:
 *   1 每条接线都在,且各只一处
 *   2 注入:删掉任何一条接线,总判据转红
 *   3 attackNearest 里的先后:轻点分派 → 选中 → 最近(顺序反了就会绕过选中,或吞掉轻点)
 *   4 钉住段不许新增东西:336 摘的摇杆三处理器 / 307 摘的触屏动作装配 / 261 摘的输入步进
 *   5 其余套件钉着的计数不动:`toastActionOf(` / `new ActionEntry(` / `status: () => actionEntry.status` 各 1 处
 *   6 新增 import 一律带 `.ts` 后缀
 *
 * 不测的:点中之后屏幕上真的出现什么(要真浏览器,本车道不做,见 findings「没验到」)。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const MAIN_PATH = '../client/src/main.ts';
const raw = readFileSync(new URL(MAIN_PATH, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const code = strip(raw);

const countOf = (c: string, r: RegExp): number => (c.match(new RegExp(r.source, 'g')) ?? []).length;
const countStr = (c: string, needle: string): number => c.split(needle).length - 1;

/** 每条接线:(说明, 在去注释后的源码里必须**恰好命中一次**的正则)。 */
const MUST: ReadonlyArray<readonly [string, RegExp]> = [
  /* ── 轻点分派 ── */
  ['attackNearest 里轻点先过分派,命中就 return', /if \(source === 'tap' && dispatchTap\(\)\) return;/],
  ['抬手记点:捕获相 pointerup 注册', /window\.addEventListener\('pointerup', recordTapPoint, true\);/],
  ['抬手记点:dispose 里同批摘掉', /window\.removeEventListener\('pointerup', recordTapPoint, true\);/],
  ['抬手记点:记的是 clientX / clientY', /lastTapPoint = \{ x: ev\.clientX, y: ev\.clientY \};/],
  ['分派一次只用一次落点(读完清空)', /const pt = lastTapPoint;\s*lastTapPoint = null;/],
  ['分派:相机走 handle.summary() 的还原', /cam: cameraFromSummary\(handle\.summary\(\)\),/],
  ['分派:候选目标取自权威快照(怪)+ Boss 表', /targets: pickableTargets\(handle\.store\.state\.wildlife, bossList\),/],
  ['分派:点放开关取 placeModeOn(模式, 手持)', /placeMode: placeModeOn\(tapPlaceMode, lastItemId\),\s*\}\);/],
  ['分派:地面高度取区块库的海拔层(与 boot 的 zAt 同一份 ELEV_TO_Z)', /ELEV_TO_Z\[c\.elev & 0x3\] \?\? 0/],
  /* ── 选中 ── */
  ['选中分支:写选中 id', /decision\.kind === 'select'\) \{\s*setSelectedMob\(decision\.id\);/],
  /* ── 点地放置 ── */
  ['放置分支:走 placeTapAt 预检', /const out = placeTapAt\(\{/],
  ['放置分支:预检不过只说原因、不发', /if \(!out\.send\) \{ lastAction = out\.reason; return true; \}/],
  ['放置分支:预检过了才发,发的是预检给出的请求', /session\.sendAction\(out\.request\)/],
  ['放置分支:占格取权威快照 · 玩家', /for \(const p of handle\.store\.state\.players\) out\.push\(/],
  ['放置分支:占格取权威快照 · 怪', /for \(const w of handle\.store\.state\.wildlife\) out\.push\(/],
  ['放置分支:占格取权威快照 · 居民', /for \(const n of npcList\) out\.push\(/],
  ['放置分支:占格取权威快照 · Boss', /for \(const b of bossList\) out\.push\(/],
  /* ── 点放开关与 HUD ── */
  ['快捷栏再点同一件 ⇒ 切点放开关,再写手持', /onSelectItem: \(id\) => \{ tapPlaceMode = nextPlaceMode\(tapPlaceMode, lastItemId, id\); lastItemId = id; \},/],
  ['HUD 手持行带点放开关', /heldItemId: lastItemId,\s*placeMode: placeModeOn\(tapPlaceMode, lastItemId\),\s*footTerrainUnconfirmed: footTerrainUnconfirmedNow\(\),\s*online:/],
  ['HUD 目标卡走 targetCardView', /target: targetCardView\(near\),/],
  ['目标卡保留基线条件(没选 / 选中失效 ⇒ 最近的怪,且超 TARGET_SHOW_RANGE 不画)', /near === null \|\| near\.d > TARGET_SHOW_RANGE \? null : \{/],
  /* ── 「攻」指定目标 ── */
  ['目标卡的裁决', /const v = resolveSelection\(sel, handle\.store\.state\.wildlife, bossList, predictor\.pos\);/],
  ['挥刀的裁决(与目标卡同一个 resolveSelection)', /const v = resolveSelection\(selectedMob\(\), handle\.store\.state\.wildlife, bossList, predictor\.pos\);/],
  ['选中失效:清选中并把原因写进 lastAction', /if \(v\.kind === 'drop'\) \{ setSelectedMob\(null\); lastAction = v\.reason; return null; \}/],
  ['选中有效:挥刀发的是选中那只(实例 id)', /session\.sendAttack\(\{ mobId: chosen\.id \}\);/],
  ['选中有效:那句话点名选中那只', /describeAttackSent\(source, chosen\.id, chosen\.d\)/],
  /* ── 基线链路保留(没选中 ⇒ 与基线逐项相同) ── */
  ['基线保留:最近怪', /const w = nearestWildlife\(predictor\.pos\);/],
  ['基线保留:Boss 严格比最近小怪更近才打 Boss', /pickAttackTarget\(w, bossList, predictor\.pos\)/],
  ['基线保留:发送最近目标的实例 id', /session\.sendAttack\(\{ mobId: target\.id \}\);/],
  ['基线保留:那句话', /describeAttackSent\(source, target\.id, target\.d\)/],
  /* ── 四个入口 ── */
  ['入口:鼠标左键', /if \(ev\.pointerType === 'mouse'\) attackNearest\('mouse'\);/],
  ['入口:触屏「攻」按钮', /attackNearest\('button'\)/],
  ['入口:触屏轻点', /attackNearest\('tap'\)/],
  ['入口:空格', /ev\.preventDefault\(\); attackNearest\(\); \}/],
];

const detector = (c: string): boolean => MUST.every(([, r]) => r.test(c));

test('FND485-1 每条接线都在,且各只一处(轻点分派 / 抬手记点 / 点放 / HUD / 选中裁决 / 基线回落 / 四个入口)', () => {
  ok(MUST.length >= 30, `前提:接线清单不是空的(现有 ${MUST.length} 条)`);
  for (const [label, r] of MUST) {
    eq(countOf(code, r), 1, `接线 · ${label} 在去注释后的 main.ts 里恰好 1 处`);
  }
  ok(detector(code), '总判据:全部接线齐');
});

test('FND485-2 注入:删掉任何一条接线,总判据转红(每条都有牙)', () => {
  for (const [label, r] of MUST) {
    const hit = new RegExp(r.source).exec(code);
    ok(hit !== null, `前提:接线「${label}」在源码里能命中`);
    if (hit === null) continue;
    const mutated = code.slice(0, hit.index) + ' XX_removed_XX ' + code.slice(hit.index + hit[0].length);
    ok(!detector(mutated), `注入(删掉「${label}」)后判据必须转红`);
  }
});

/** attackNearest 函数体(从函数头到下一条 `pointerdown` 监听之前)。 */
const attackNearestBody = (c: string): string => {
  const i = c.indexOf('function attackNearest(');
  if (i < 0) return '';
  const j = c.indexOf("window.addEventListener('pointerdown'", i);
  return j < 0 ? '' : c.slice(i, j);
};
const orderOk = (c: string): boolean => {
  const b = attackNearestBody(c);
  const a = b.indexOf('dispatchTap()');
  const s = b.indexOf('selectedAttackTarget()');
  const n = b.indexOf('nearestWildlife(predictor.pos)');
  return a >= 0 && s > a && n > s;
};

test('FND485-3 attackNearest 里的先后:轻点分派 → 选中 → 最近;顺序反了判据转红', () => {
  ok(attackNearestBody(code).length > 200, '前提:取到了 attackNearest 的函数体');
  ok(orderOk(code), '现状:分派在选中之前,选中在最近之前');
  const line = "if (source === 'tap' && dispatchTap()) return;";
  ok(code.includes(line), '前提:分派那一行就是这个字面');
  const moved = code.replace(line, ' ').replace('const w = nearestWildlife(predictor.pos);', `${line} const w = nearestWildlife(predictor.pos);`);
  ok(!orderOk(moved), '注入(把分派搬到选中之后)后判据必须转红');
  const noDispatch = code.replace(line, ' ');
  ok(!orderOk(noDispatch), '注入(删掉分派)后判据必须转红');
});

/** 本车道新增的标识符:被别的套件摘成源码钉住的段里,一个都不许出现。 */
const NEW_IDS = [
  'dispatchTap', 'recordTapPoint', 'lastTapPoint', 'tapPlaceMode', 'selectedAttackTarget', 'targetCardView',
  'setSelectedMob', 'selectedMob', 'placeModeOn', 'nextPlaceMode', 'decideTap', 'placeTapAt', 'resolveSelection',
] as const;
const segment = (c: string, head: string, tail: string): string => {
  const i = c.indexOf(head);
  if (i < 0) return '';
  const j = c.indexOf(tail, i + head.length);
  return j < 0 ? '' : c.slice(i, j);
};
const SEGMENTS: ReadonlyArray<readonly [string, string, string]> = [
  ['WS-FND-336 摘的摇杆三处理器(onStickDown → 第一条 addEventListener)', 'const onStickDown = ', 'addEventListener('],
  ['WS-FND-307 摘的触屏动作装配(createTouchActions → setBountyFactsSource)', 'const touchActions = createTouchActions({', 'handle.setBountyFactsSource('],
  ['WS-FND-261 摘的输入步进(inputStep → const near = nearestWildlife(p);)', 'const inputStep = ', 'const near = nearestWildlife(p);'],
];
const segmentsClean = (c: string): boolean =>
  SEGMENTS.every(([, head, tail]) => {
    const seg = segment(c, head, tail);
    return seg.length > 100 && NEW_IDS.every((id) => !new RegExp(`\\b${id}\\b`).test(seg));
  });

test('FND485-4 钉住段不许新增东西(336 / 307 / 261 摘的源码段里没有本车道的任何新标识符)', () => {
  for (const [label, head, tail] of SEGMENTS) {
    const seg = segment(code, head, tail);
    ok(seg.length > 100, `前提:取到了「${label}」这一段(${seg.length} 字符)`);
    for (const id of NEW_IDS) {
      ok(!new RegExp(`\\b${id}\\b`).test(seg), `「${label}」里没有 ${id}`);
    }
  }
  ok(segmentsClean(code), '总判据:三段都干净');
  /* 注入:往每一段里塞一个新标识符,判据必须转红。 */
  for (const [label, head] of SEGMENTS) {
    const at = code.indexOf(head);
    ok(at >= 0, `前提:能找到「${label}」的头`);
    const mutated = code.slice(0, at + head.length) + ' dispatchTap(); ' + code.slice(at + head.length);
    ok(!segmentsClean(mutated), `注入(往「${label}」里塞 dispatchTap())后判据必须转红`);
  }
});

test('FND485-5 其余套件钉着的计数不动:toastActionOf( / new ActionEntry( / status: () => actionEntry.status 各 1 处', () => {
  eq(countStr(code, 'toastActionOf('), 1, '`toastActionOf(` 恰好 1 处(WS-FND-249 / 271 / 312)');
  eq(countStr(code, 'new ActionEntry('), 1, '`new ActionEntry(` 恰好 1 处(WS-FND-216)');
  eq(countStr(code, 'status: () => actionEntry.status'), 1, '`status: () => actionEntry.status` 恰好 1 处(WS-FND-216)');
});

test('FND485-6 新增 import 一律带 .ts 后缀(AGENTS.md §2),且只来自 ./ui/ ./stage/ ./net/ 三个既有目录', () => {
  const specs = [...raw.matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
  ok(specs.length > 20, `前提:读到了 main.ts 的 import(${specs.length} 条)`);
  for (const s of specs) {
    if (/tap_pick|place_tap|nameplates|boss_places|terrain_cells|tile_mesh/.test(s)) {
      ok(s.endsWith('.ts'), `import '${s}' 带 .ts 后缀`);
      ok(/^\.\/(ui|stage|net)\//.test(s), `import '${s}' 落在 ./ui/ ./stage/ ./net/ 之内(不新增目录、不新增跨目录边)`);
    }
  }
  for (const id of ['tap_pick', 'place_tap', 'nameplates', 'boss_places']) {
    ok(specs.some((s) => s.includes(id)), `main.ts 真的 import 了 ${id}`);
  }
});

report('WS-FND-485');
