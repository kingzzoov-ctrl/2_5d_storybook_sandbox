/**
 * WS-FND-340 · 故事扩编 L1:16 位新居民的名册与站位表(`server/src/npc/story_npcs.ts`)。
 *
 * 守的是「新名册进得来、旧世界一个字节不动」:
 * id 与名字逐字取自 `docs/STORY-BIBLE.md` §8【新设】行;站位是真世界里站得住、走得到、
 * 不抢旧居民话的格子;台词恰三句、人设含名字;自检在装配期抛错(负例直接喂 `buildStoryNpcs`,
 * 因为真数据合格时模块加载不会抛,单靠加载证明不了自检有牙);冻结层 `NPC_SPOTS` 仍是旧 19 个键;
 * 加载新名册不改变 `activeNpcs()`(接线是 L5 的事)。
 *
 * 运行:`node tests/WS-FND-340-story-npcs.test.ts`
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  NPC_SPOTS, REGION_DEFS, REGION_SEA, SPAWN_POINT, overworld, overworldCell, walkableFrom,
} from '../shared/world/overworld.ts';
import { isSolidObj } from '../shared/world/passable.ts';
import { NPCS, activeNpcs, setActiveNpcs } from '../server/src/npc/defs.ts';
import { acceptQuest, emptyNpcState, talk } from '../server/src/npc/dialogue.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import {
  STORY_NPCS, STORY_NPC_SPOTS, STORY_ROWS, buildStoryNpcs, type StoryRow,
} from '../server/src/npc/story_npcs.ts';

type Pt = { x: number; y: number };

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ow = overworld();
const N = ow.size;
const reach = walkableFrom(ow, SPAWN_POINT.x, SPAWN_POINT.y);
const objOf = (x: number, y: number): number => overworldCell(ow, x, y)!.obj;
const regionIdOf = (x: number, y: number): string => {
  const r = ow.region[y * N + x]!;
  return r === REGION_SEA ? 'SEA' : REGION_DEFS[r]!.id;
};
const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/** 旧 19 位的 id:冻结层 `NPC_SPOTS` 的键集合必须恰好是它们(判据 340-6)。 */
const OLD_IDS: readonly string[] = [
  'npc_mayor', 'npc_carpenter', 'npc_smith', 'npc_cook', 'npc_merchant', 'npc_alchemist',
  'npc_farmer', 'npc_fisher', 'npc_hermit', 'npc_innkeeper', 'npc_miko', 'npc_captain',
  'npc_caravan', 'npc_tamer', 'npc_ruins_guard', 'npc_scholar', 'npc_baker', 'npc_miner', 'npc_geologist',
];

/** 每位新居民该站的区域。独立写一份,不读名册自己的 `region`:名册改坏时这里才抓得到。 */
const EXPECT_REGION: Readonly<Record<string, string>> = {
  npc_postman: 'town', npc_painter: 'town', npc_watchman: 'town',
  npc_shepherd: 'meadow', npc_meadow_keeper: 'meadow', npc_sluice: 'valley',
  npc_flutist: 'bamboo', npc_fox_cub: 'sakura', npc_lamplighter: 'cavern', npc_mushroom_girl: 'cavern',
  npc_hourglass: 'oasis', npc_cocoa: 'dessert', npc_gingerling: 'dessert', npc_starpolisher: 'skysea',
  npc_tick: 'ruins', npc_lighthouse: 'islet',
};

/* 圣经 §8 里标【新设】的 16 行(id / 名字 / 候选坐标)。 */
const bible = readFileSync(join(REPO, 'docs/STORY-BIBLE.md'), 'utf8');
const sec8 = bible.slice(bible.indexOf('## 8 居民总表'), bible.indexOf('## 9 '));
const BIBLE_NEW = [...sec8.matchAll(/^\| `(npc_[a-z_]+)` \| ([^|]+?) \| [^|]+? \| \((\d+),(\d+)\) \| 【新设】/gm)]
  .map((m) => ({ id: m[1]!, name: m[2]!, x: Number(m[3]), y: Number(m[4]) }));

const oldPts: Pt[] = Object.values(NPC_SPOTS);
const minOld = (p: Pt): number => Math.min(...oldPts.map((o) => dist(p, o)));
const minNewExcept = (p: Pt, id: string): number =>
  Math.min(...Object.entries(STORY_NPC_SPOTS).filter(([k]) => k !== id).map(([, s]) => dist(p, s)));
const validCell = (x: number, y: number, region: string): boolean =>
  regionIdOf(x, y) === region && objOf(x, y) === 0 && reach[y * N + x] === 1;
/** 整图按行扫描,返回第一个满足条件的格(负例格一律动态找,不写死坐标)。 */
function findCell(want: (x: number, y: number) => boolean): Pt {
  for (let y = 0; y < N; y += 1) for (let x = 0; x < N; x += 1) if (want(x, y)) return { x, y };
  throw new Error('世界里找不到满足条件的格');
}
function throwsWith(fn: () => unknown, token: string, msg: string): void {
  let err: unknown = null;
  try { fn(); } catch (e) { err = e; }
  ok(err instanceof Error && err.message.includes(token),
    `${msg}(期望抛错含「${token}」,实得 ${err instanceof Error ? err.message : String(err)})`);
}

test('FND340-1 16 位的 id 与名字逐字取自圣经 §8【新设】行,且不撞旧 19 位', () => {
  eq(BIBLE_NEW.length, 16, '圣经 §8 里【新设】恰 16 行');
  eq(STORY_NPCS.length, 16, '名册 16 位');
  eq(STORY_NPCS.map((n) => [n.id, n.name]), BIBLE_NEW.map((b) => [b.id, b.name]), '★ id 与名字逐字、逐序一致');
  eq(new Set(STORY_NPCS.map((n) => n.id)).size, 16, 'id 唯一');
  eq(new Set(STORY_NPCS.map((n) => n.name)).size, 16, '名字唯一');
  eq(OVERWORLD_NPCS.length, 19, '旧名册仍是 19 位');
  const oldIds = new Set(OVERWORLD_NPCS.map((n) => n.id));
  for (const n of STORY_NPCS) {
    ok(!oldIds.has(n.id), `★ ${n.id} 不撞旧居民 id`);
    ok(/^npc_[a-z_]+$/.test(n.id), `${n.id} 沿用 npc_ 小写下划线的 id 写法`);
    ok(n.name.includes('·'), `${n.name} 沿用「职业·名」的格式`);
  }
});

test('FND340-2 台词与人设口径:无差事、恰三句互异、人设含名且 > 60 字、基调不含「杀死血」', () => {
  for (const n of STORY_NPCS) {
    ok(!('quest' in n), `★ ${n.name} 不带 quest 字段`);
    eq(n.lines.length, 3, `${n.name} 有三句台词`);
    eq(new Set(n.lines).size, 3, `${n.name} 三句互不相同`);
    ok(n.lines.every((l) => l.trim() !== '' && l.length >= 14 && l.length <= 80), `${n.name} 每句 14~80 字、非空`);
    ok(!/差事|任务/.test(n.lines.join('')), `${n.name} 的台词不指代差事(L1 阶段没有差事,第 0 句必须自成一句)`);
    const persona = n.persona ?? '';
    ok(persona.includes(n.name) && persona.length > 60, `${n.name} 有人设 prompt(含名字、${persona.length} 字)`);
    ok(!/[杀死血]/.test(n.lines.join('') + persona), `${n.name} 的台词与人设不写「杀 / 死 / 血」(逗,不杀)`);
  }
});

test('FND340-3 ★ 站位格 obj 空、从出生点走得到、落在所属区域,且名册 home 与站位表一致', () => {
  for (const n of STORY_NPCS) {
    const s = STORY_NPC_SPOTS[n.id]!;
    ok(Number.isInteger(s.x) && Number.isInteger(s.y), `${n.name} 站位是整数格`);
    eq(objOf(s.x, s.y), 0, `${n.name} 站的格子是空的`);
    eq(reach[s.y * N + s.x], 1, `★ ${n.name} 站的格子走得到`);
    eq(regionIdOf(s.x, s.y), EXPECT_REGION[n.id], `★ ${n.name} 站在 ${EXPECT_REGION[n.id]} 区`);
    eq(n.home, s, `${n.name} 的 home 就是站位表里的格`);
  }
});

test('FND340-4 ★ 站位间距:新旧、新新两两最小间距量出来,全部 ≥ 5.0(模块硬线是 4)', () => {
  let worst = Infinity;
  for (const n of STORY_NPCS) {
    let near = Infinity;
    let who = '';
    for (const [id, p] of Object.entries(NPC_SPOTS)) {
      const d = dist(n.home, p);
      if (d < near) { near = d; who = id; }
    }
    for (const m of STORY_NPCS) {
      if (m.id === n.id) continue;
      const d = dist(n.home, m.home);
      if (d < near) { near = d; who = m.id; }
    }
    ok(near >= 5, `★ ${n.name} 离最近的 ${who} 有 ${near.toFixed(2)} 格(≥ 5.0)`);
    worst = Math.min(worst, near);
  }
  ok(worst >= 5, `全体最小间距 ${worst.toFixed(2)} 格`);
});

test('FND340-5 ★ 装配期自检:坏名册 / 坏站位表一律在装配时抛错,真数据与边界值放行', () => {
  const rows = STORY_ROWS;
  const spots = STORY_NPC_SPOTS;
  const withRow = (i: number, patch: Partial<StoryRow>): StoryRow[] => rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
  const withSpot = (id: string, p: Pt): Record<string, Pt> => ({ ...spots, [id]: p });
  const row = (id: string): number => rows.findIndex((r) => r.id === id);
  const iShep = row('npc_shepherd');
  const iFlute = row('npc_flutist');
  const iPost = row('npc_postman');
  const iLamp = row('npc_lamplighter');
  const mush = spots.npc_mushroom_girl!;

  eq(buildStoryNpcs(rows, spots).map((n) => n.id), STORY_NPCS.map((n) => n.id), '真数据过自检、出同一份名册');

  const tree = findCell((x, y) => regionIdOf(x, y) === 'meadow' && objOf(x, y) !== 0 && isSolidObj(objOf(x, y)));
  const sea = findCell((x, y) => regionIdOf(x, y) === 'SEA');
  const walled = findCell((x, y) => regionIdOf(x, y) === 'bamboo' && objOf(x, y) === 0 && reach[y * N + x] === 0);
  const at2 = findCell((x, y) => validCell(x, y, 'town') && minOld({ x, y }) === 2);
  const at3 = findCell((x, y) => validCell(x, y, 'town') && minOld({ x, y }) === 3);
  const clash = findCell((x, y) => validCell(x, y, 'cavern') && dist({ x, y }, mush) === 1 && minOld({ x, y }) >= 4);
  const edge = findCell((x, y) => validCell(x, y, 'town') && minOld({ x, y }) === 4 && minNewExcept({ x, y }, 'npc_postman') >= 4);
  const noTick = Object.fromEntries(Object.entries(spots).filter(([k]) => k !== 'npc_tick'));

  const NEG: ReadonlyArray<readonly [string, string, () => unknown]> = [
    ['id 重复', '重复 id', () => buildStoryNpcs(withRow(1, { id: rows[0]!.id }), spots)],
    ['id 撞旧居民', 'id npc_mayor 与旧居民', () => buildStoryNpcs(withRow(0, { id: 'npc_mayor' }), spots)],
    ['名字重复', '重复名字', () => buildStoryNpcs(withRow(1, { name: rows[0]!.name }), spots)],
    ['名字撞旧居民', `名字 ${OVERWORLD_NPCS[0]!.name} 与旧居民`, () => buildStoryNpcs(withRow(0, { name: OVERWORLD_NPCS[0]!.name }), spots)],
    ['台词只有两句', '恰三句', () => buildStoryNpcs(withRow(2, { lines: rows[2]!.lines.slice(0, 2) }), spots)],
    ['台词有四句', '恰三句', () => buildStoryNpcs(withRow(2, { lines: [...rows[2]!.lines, '多出来的一句话,凑数用的。'] }), spots)],
    ['台词重复', '互不相同', () => buildStoryNpcs(withRow(2, { lines: [rows[2]!.lines[0]!, rows[2]!.lines[0]!, rows[2]!.lines[2]!] }), spots)],
    ['台词有空句', '空句', () => buildStoryNpcs(withRow(2, { lines: [rows[2]!.lines[0]!, '   ', rows[2]!.lines[2]!] }), spots)],
    ['persona 去掉自己名字', '含自己的名字', () => buildStoryNpcs(withRow(iShep, { persona: rows[iShep]!.persona.split(rows[iShep]!.name).join('某人') }), spots)],
    ['persona 缩到 30 字', '长于 60 字', () => buildStoryNpcs(withRow(iShep, { persona: rows[iShep]!.persona.slice(0, 30) }), spots)],
    ['缺站位', '没有站位', () => buildStoryNpcs(rows, noTick)],
    ['站位表多出名册里没有的人', '没有这个人', () => buildStoryNpcs(rows, { ...spots, npc_ghost: { x: 1, y: 1 } })],
    ['站位在世界外', '世界外', () => buildStoryNpcs(rows, withSpot('npc_shepherd', { x: -1, y: 5 }))],
    ['站位 x 不是整数格', '整数格', () => buildStoryNpcs(rows, withSpot('npc_shepherd', { x: spots.npc_shepherd!.x + 0.5, y: spots.npc_shepherd!.y }))],
    ['站位 y 不是整数格', '整数格', () => buildStoryNpcs(rows, withSpot('npc_shepherd', { x: spots.npc_shepherd!.x, y: spots.npc_shepherd!.y + 0.5 }))],
    ['站位在海里', '不在所属区域', () => buildStoryNpcs(rows, withSpot('npc_shepherd', sea))],
    ['声明的区域不对', '不在所属区域', () => buildStoryNpcs(withRow(iShep, { region: 'town' }), spots)],
    ['站位在树上', '有物件', () => buildStoryNpcs(rows, withSpot('npc_shepherd', tree))],
    ['站位走不到', '走不到', () => buildStoryNpcs(rows, withSpot('npc_flutist', walled))],
    ['贴旧居民 2 格', '离旧居民', () => buildStoryNpcs(rows, withSpot('npc_postman', at2))],
    ['贴旧居民 3 格(低于硬线 4)', '离旧居民', () => buildStoryNpcs(rows, withSpot('npc_postman', at3))],
    ['两位新居民贴脸', '站位相距', () => buildStoryNpcs(rows, withSpot('npc_lamplighter', clash))],
  ];
  for (const [label, token, fn] of NEG) throwsWith(fn, token, `★ ${label} ⇒ 装配期抛错`);
  ok(iFlute >= 0 && iPost >= 0 && iLamp >= 0, '负例用到的几行都在名册里');

  /* 硬线是「≥ 4 放行、< 4 抛」:恰好 4.0 格必须放行,否则有人把硬线抬高了也没人发现。 */
  const built = buildStoryNpcs(rows, withSpot('npc_postman', edge));
  eq(built[iPost]!.home, edge, '★ 离旧居民恰 4.0 格的站位放行');
});

test('FND340-6 ★ NPC_SPOTS 键集合仍恰为旧 19 位(冻结层一个键没加)', () => {
  eq(Object.keys(NPC_SPOTS).length, 19, '19 个键');
  eq(Object.keys(NPC_SPOTS).sort(), [...OLD_IDS].sort(), '键集合与旧 19 位逐个相等');
  eq(Object.keys(NPC_SPOTS).sort(), OVERWORLD_NPCS.map((n) => n.id).sort(), '仍与旧名册一一对应');
});

test('FND340-7 新名册与旧名册 id / name 两两不撞;STORY_NPC_SPOTS 与 NPC_SPOTS 键不相交', () => {
  for (const s of STORY_NPCS) {
    for (const o of OVERWORLD_NPCS) {
      ok(s.id !== o.id, `id 不撞:${s.id} / ${o.id}`);
      ok(s.name !== o.name, `名字不撞:${s.name} / ${o.name}`);
    }
  }
  const keys = Object.keys(STORY_NPC_SPOTS);
  eq(keys.length, 16, '站位表 16 个键');
  eq([...keys].sort(), STORY_NPCS.map((n) => n.id).sort(), '站位表与新名册一一对应');
  for (const k of keys) ok(!(k in NPC_SPOTS), `★ ${k} 不在冻结层 NPC_SPOTS 里`);
});

test('FND340-8 站位与圣经候选的偏移 ≤ 2 格(只许为拉开间距微调,不许换营地)', () => {
  for (const b of BIBLE_NEW) {
    const s = STORY_NPC_SPOTS[b.id]!;
    const d = dist(s, b);
    ok(d <= 2, `${b.name} 实际站位 (${s.x},${s.y}) 离圣经候选 (${b.x},${b.y}) ${d.toFixed(2)} 格`);
  }
});

test('FND340-9 惰性:加载新名册不改变 activeNpcs()(接线是 L5 的事)', () => {
  ok(activeNpcs() === NPCS, '活动名册仍是默认的那一份');
  const ids = new Set(STORY_NPCS.map((n) => n.id));
  eq(activeNpcs().some((n) => ids.has(n.id)), false, '活动名册里没有任何新居民');
});

test('FND340-10 没差事时玩家听到的:talk() 恒给第 0 句、无报价,领任务报 NO_QUEST', () => {
  setActiveNpcs(STORY_NPCS);
  try {
    for (const n of STORY_NPCS) {
      const t = talk(n.id, emptyNpcState());
      eq(t.line, n.lines[0], `${n.name} 搭话听到第 0 句`);
      eq(t.offer, undefined, `${n.name} 没有报价`);
      eq(acceptQuest(n.id, emptyNpcState()).outcome, 'NO_QUEST', `${n.name} 没有差事可接`);
    }
  } finally {
    setActiveNpcs(NPCS);
  }
  ok(activeNpcs() === NPCS, '活动名册已还原');
});

report('WS-FND-340');
