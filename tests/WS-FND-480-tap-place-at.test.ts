/**
 * WS-FND-480 · 触屏「点地放置」预检(G10 剩项:原文「只做了『放在面前』,没做点地放置」)。
 *
 * 纯逻辑在 `client/src/ui/place_tap.ts#placeTapAt`:点一格 ⇒ 要么给出可直接 `sendAction` 的请求,要么说清为什么不发。
 * 守三件事:
 *   1 请求与键盘 Q 同形(动作名取自 `ACTION_KEYS.q`),目标格取**点击格**而不是面前格;
 *   2 不发的七种情形各有一句读得懂、互不相同的理由,检查顺序固定
 *     (未联机 > 没有自己 > 手上没东西 > 世界外 > 太远 > 有实体 > 有物件);前三道与 `placeTap` 同一份实现;
 *   3 键盘 / 「放在面前」钮那条链路(`placeTap`)的输出与改前逐字相同。
 * 服务端 `placeBlock` 没有距离闸(`server/src/sim/world_sim.ts` 的 placeBlock:只判世界内 / 该格空 / 无实体),
 * `TAP_PLACE_REACH` 是客户端新定的上限,判据只钉「取值与边界含不含」,不替它找手册依据(见 findings 的裁决项)。
 *
 * 改前(基线):`placeTapAt` / `TAP_PLACE_REACH` 不存在 ⇒ 本套件红(顶层动态 import 收集,红成 ✗ 行而不是崩溃)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-480-tap-place-at.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ACTION_KEYS, cellInFront, type Cell } from '../client/src/net/action_target.ts';
import { placeTap } from '../client/src/ui/place_tap.ts';

interface AtView {
  connected: boolean;
  me: { x: number; y: number } | null;
  heldItemId: number;
  worldCells: number | null;
  entityAt: (cell: Cell) => string | null;
  objAt: (cell: Cell) => number;
}
type AtOutcome =
  | { send: true; cell: Cell; request: { action: string; x: number; y: number; itemId: number } }
  | { send: false; reason: string };
interface Api { placeTapAt?: (view: AtView, cell: Cell) => AtOutcome; TAP_PLACE_REACH?: number }

const api: Api = await import('../client/src/ui/place_tap.ts').then((m) => m as Api);
const at = (view: AtView, cell: Cell): AtOutcome => {
  if (api.placeTapAt === undefined) throw new Error('place_tap.ts 没有导出 placeTapAt(改前代码没有点地放置)');
  return api.placeTapAt(view, cell);
};
const reasonOf = (o: AtOutcome): string => (o.send ? '' : o.reason);

const WORLD = 512;
const base: AtView = {
  connected: true,
  me: { x: 10.5, y: 10.5 },
  heldItemId: 151,
  worldCells: WORLD,
  entityAt: () => null,
  objAt: () => 0,
};
const BAD_TEXT = /undefined|NaN|Infinity|null/;

test('FND480-1 常量:点地放置距离上限 5 格(量到格心,含边界)', () => {
  eq(api.TAP_PLACE_REACH, 5, 'TAP_PLACE_REACH 取 5(与箱子 CHEST_REACH 同量级;改它要同时改本判据与 findings 的裁决项)');
});

test('FND480-2 请求与键盘 Q 同形:动作名取自 ACTION_KEYS.q,x/y 是点击格,itemId 是手持物(5 格 × 3 件手持物)', () => {
  eq(ACTION_KEYS.q.action, 'PLACE_BLOCK', '前提:Q 仍是放块;它变了,点地放置的语义也得跟着改');
  const cells: Cell[] = [{ x: 12, y: 10 }, { x: 10, y: 13 }, { x: 8, y: 8 }, { x: 10, y: 10 }, { x: 14, y: 11 }];
  let checked = 0;
  for (const cell of cells) {
    for (const held of [151, 302, 1]) {
      const o = at({ ...base, heldItemId: held }, cell);
      eq(o.send, true, `点 (${cell.x},${cell.y}) 手持 ${held} 应当能发`);
      if (o.send) {
        eq(o.cell, cell, `回带的格 = 点击格 (${cell.x},${cell.y})`);
        eq(o.request, { action: ACTION_KEYS.q.action, x: cell.x, y: cell.y, itemId: held }, `请求形状 (${cell.x},${cell.y}) × ${held}`);
      }
      checked += 1;
    }
  }
  eq(checked, 15, '防空转:5 格 × 3 件都要走到');
});

test('FND480-3 目标格取点击格、不取面前格:同一份视图下「放在面前」给 (11,10),点 (12,11) 给 (12,11)', () => {
  const me = { x: 10.5, y: 10.5 };
  const front = placeTap({ connected: true, me, facing: { dx: 1, dy: 0 }, heldItemId: 151 });
  eq(front.send ? front.cell : null, cellInFront(me, { dx: 1, dy: 0 }), '对照:放在面前仍是面前格');
  eq(front.send ? front.cell : null, { x: 11, y: 10 }, '对照:面前格是 (11,10)');
  const tapped = at(base, { x: 12, y: 11 });
  eq(tapped.send ? tapped.cell : null, { x: 12, y: 11 }, '点地:取点击格');
  ok(!(front.send && tapped.send && front.cell.x === tapped.cell.x && front.cell.y === tapped.cell.y), '两条入口的格不同(点地不是「放在面前」的别名)');
});

test('FND480-4 不发的七种情形:各自有理由、两两不同,且不漏出 undefined / NaN / null', () => {
  const cell = { x: 12, y: 10 };
  const cases: [string, AtOutcome][] = [
    ['未联机', at({ ...base, connected: false }, cell)],
    ['快照里没有自己', at({ ...base, me: null }, cell)],
    ['手上没东西', at({ ...base, heldItemId: 0 }, cell)],
    ['世界外', at(base, { x: -1, y: 10 })],
    ['太远', at(base, { x: 30, y: 10 })],
    ['有实体', at({ ...base, entityAt: (c) => (c.x === 12 && c.y === 10 ? '云朵绵羊' : null) }, cell)],
    ['有物件', at({ ...base, objAt: (c) => (c.x === 12 && c.y === 10 ? 151 : 0) }, cell)],
  ];
  const seen = new Set<string>();
  for (const [name, o] of cases) {
    eq(o.send, false, `${name} ⇒ 不发`);
    const r = reasonOf(o);
    ok(r.length >= 6, `${name} 的理由读得懂(实得「${r}」)`);
    ok(!BAD_TEXT.test(r), `${name} 的理由不漏出 undefined / NaN / null(实得「${r}」)`);
    seen.add(r);
  }
  eq(seen.size, 7, '七句理由两两不同');
  ok(reasonOf(cases[4]![1]).includes('太远'), '太远那句点名「太远」');
  ok(reasonOf(cases[5]![1]).includes('云朵绵羊'), '有实体那句点名占着格子的是谁');
});

test('FND480-5 前三道与「放在面前」同一份实现:理由逐字相同(只差前缀标签)', () => {
  const view = { connected: true, me: { x: 10.5, y: 10.5 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 };
  const cell = { x: 12, y: 10 };
  const pairs: [string, AtView, Parameters<typeof placeTap>[0]][] = [
    ['未联机', { ...base, connected: false }, { ...view, connected: false }],
    ['没有自己', { ...base, me: null }, { ...view, me: null }],
    ['手上没东西', { ...base, heldItemId: 0 }, { ...view, heldItemId: 0 }],
  ];
  for (const [name, atView, tapView] of pairs) {
    const a = reasonOf(at(atView, cell));
    const k = placeTap(tapView);
    eq(k.send, false, `${name}:对照的「放在面前」也不发`);
    eq(a.replace('点地放置', ACTION_KEYS.q.label), reasonOf(k), `${name}:点地放置与「放在面前」同一句理由`);
  }
  /* 三道同时不满足时,先说「未联机」(与键盘链路 `main.ts` 的 ACTION_KEYS 监听同序)。 */
  const all = at({ ...base, connected: false, me: null, heldItemId: 0 }, cell);
  eq(reasonOf(all), reasonOf(at({ ...base, connected: false }, cell)), '三道全不满足 ⇒ 先说未联机');
  const noMeNoHeld = at({ ...base, me: null, heldItemId: 0 }, cell);
  eq(reasonOf(noMeNoHeld), reasonOf(at({ ...base, me: null }, cell)), '没有自己 + 没东西 ⇒ 先说没有自己');
});

test('FND480-6 距离按格心的欧氏距离量、含边界:正好 5 格可发,多一点不行(正交与斜向各一对)', () => {
  /* me = (10.5,10.5) 站在格心:(15,10) 的格心 (15.5,10.5) 正好 5.0;(16,10) 是 6.0。 */
  eq(at(base, { x: 15, y: 10 }).send, true, '正交 5.0 格 ⇒ 可发(含边界)');
  eq(at(base, { x: 16, y: 10 }).send, false, '正交 6.0 格 ⇒ 不发');
  /* 斜向 3-4-5:(13,14) 格心 (13.5,14.5) ⇒ hypot(3,4) = 5;(14,14) ⇒ hypot(4,4) ≈ 5.66。 */
  eq(at(base, { x: 13, y: 14 }).send, true, '斜向 hypot(3,4)=5 ⇒ 可发(欧氏,不是 x / y 各自比)');
  eq(at(base, { x: 14, y: 14 }).send, false, '斜向 hypot(4,4)≈5.66 ⇒ 不发');
  /* 站位不在格心:(10.2,10.9) → (15,10) 格心 (15.5,10.5) 距 hypot(5.3,0.4) > 5;(14,10) 距 hypot(4.3,0.4) < 5。 */
  const off = { ...base, me: { x: 10.2, y: 10.9 } };
  eq(at(off, { x: 15, y: 10 }).send, false, '站位偏格边:5.3 格 ⇒ 不发');
  eq(at(off, { x: 14, y: 10 }).send, true, '站位偏格边:4.3 格 ⇒ 可发');
  const far = reasonOf(at(base, { x: 30, y: 10 }));
  ok(far.includes('20.0'), `太远那句带实际距离(格心 30.5 − 10.5 = 20.0;实得「${far}」)`);
  ok(far.includes('5'), `太远那句带上限(实得「${far}」)`);
});

test('FND480-7 检查顺序:世界外 > 太远 > 有实体 > 有物件(每一对各用一个同时满足两者的格)', () => {
  const all: AtView = { ...base, entityAt: () => '云朵绵羊', objAt: () => 151 };
  const outside = reasonOf(at(base, { x: -1, y: 10 }));
  eq(reasonOf(at(all, { x: -1, y: 10 })), outside, '世界外 + 太远 + 有实体 + 有物件 ⇒ 先说世界外');
  const far = reasonOf(at(base, { x: 30, y: 10 }));
  eq(reasonOf(at(all, { x: 30, y: 10 })), far, '太远 + 有实体 + 有物件 ⇒ 先说太远');
  const ent = reasonOf(at({ ...base, entityAt: () => '云朵绵羊' }, { x: 12, y: 10 }));
  eq(reasonOf(at(all, { x: 12, y: 10 })), ent, '有实体 + 有物件 ⇒ 先说有实体');
});

test('FND480-8 世界边界:负数与 ≥ worldCells 是世界外;worldCells 未知(null)时只拦负数,上界留给服务端', () => {
  const nearEdge = { ...base, me: { x: 509.5, y: 10.5 } };
  const outside = reasonOf(at(base, { x: -1, y: 10 }));
  eq(reasonOf(at(nearEdge, { x: WORLD, y: 10 })), outside, 'x = 512 = worldCells ⇒ 世界外');
  eq(reasonOf(at(nearEdge, { x: 10, y: WORLD })), outside, '同一理由(y 上界):站位离 (10,512) 也远,但先说世界外');
  eq(at(nearEdge, { x: WORLD - 1, y: 10 }).send, true, 'x = 511 ⇒ 世界内,可发');
  eq(reasonOf(at({ ...base, me: { x: 0.5, y: 0.5 } }, { x: 0, y: -1 })), outside, 'y = -1 ⇒ 世界外');
  eq(at({ ...base, me: { x: 0.5, y: 0.5 } }, { x: 0, y: 0 }).send, true, '(0,0) 是世界内第一格');
  const unknown = { ...nearEdge, worldCells: null };
  eq(at(unknown, { x: WORLD, y: 10 }).send, true, 'worldCells 未知 ⇒ 不替服务端猜上界');
  eq(reasonOf(at(unknown, { x: -1, y: 10 })), outside, 'worldCells 未知时负数仍是世界外');
});

test('FND480-9 坏数不漏字:点击格非整数 / NaN / 无穷、站位含 NaN、手持物非正整数 ⇒ 不发且理由干净', () => {
  const outside = reasonOf(at(base, { x: -1, y: 10 }));
  for (const bad of [{ x: Number.NaN, y: 10 }, { x: 10, y: Number.NaN }, { x: 12.5, y: 10 }, { x: 10, y: 3.2 },
    { x: Number.POSITIVE_INFINITY, y: 10 }, { x: 10, y: Number.NEGATIVE_INFINITY }]) {
    const o = at(base, bad);
    eq(o.send, false, `点击格 (${bad.x},${bad.y}) 不是有效格子 ⇒ 不发`);
    eq(reasonOf(o), outside, `点击格 (${bad.x},${bad.y}) 归「世界外」那一句,不漏 NaN`);
  }
  const noMe = reasonOf(at({ ...base, me: null }, { x: 12, y: 10 }));
  for (const me of [{ x: Number.NaN, y: 10.5 }, { x: 10.5, y: Number.POSITIVE_INFINITY }]) {
    eq(reasonOf(at({ ...base, me }, { x: 12, y: 10 })), noMe, `站位 (${me.x},${me.y}) 不是有效读数 ⇒ 按「快照里没有自己」说`);
  }
  const noHeld = reasonOf(at({ ...base, heldItemId: 0 }, { x: 12, y: 10 }));
  for (const held of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    eq(reasonOf(at({ ...base, heldItemId: held }, { x: 12, y: 10 })), noHeld, `手持 ${held} ⇒ 按「手上没东西」说`);
  }
});

test('FND480-10 惰性取数:实体 / 物件读口只在前面的闸都过了才问,且只问点击格;预检不改入参', () => {
  const asked: string[] = [];
  const view: AtView = {
    ...base,
    entityAt: (c) => { asked.push(`e${c.x},${c.y}`); return null; },
    objAt: (c) => { asked.push(`o${c.x},${c.y}`); return 0; },
  };
  at(view, { x: 30, y: 10 });
  at(view, { x: -1, y: 10 });
  at({ ...view, connected: false }, { x: 12, y: 10 });
  eq(asked, [], '太远 / 世界外 / 未联机 ⇒ 一次都不问(读口要扫怪表,不白扫)');
  at(view, { x: 12, y: 10 });
  eq(asked, ['e12,10', 'o12,10'], '全部放行 ⇒ 各问一次,且只问点击格');
  const frozen = Object.freeze({ ...base, me: Object.freeze({ x: 10.5, y: 10.5 }) }) as AtView;
  const cell = Object.freeze({ x: 12, y: 10 });
  eq(at(frozen, cell).send, true, '入参被冻结也照常工作(预检不就地修改入参)');
});

test('FND480-11 键盘 / 「放在面前」链路不退化:placeTap 的请求与四句理由与改前逐字相同', () => {
  const v = { connected: true, me: { x: 12.7, y: 8.3 }, facing: { dx: 1, dy: 0 }, heldItemId: 151 };
  const ok1 = placeTap(v);
  eq(ok1.send ? ok1.request : null, { action: 'PLACE_BLOCK', x: 13, y: 8, itemId: 151 }, '请求形状(与 217-3 同)');
  eq(reasonOf(placeTap({ ...v, connected: false }) as AtOutcome), `${ACTION_KEYS.q.label} ✗ 未联机`, '未联机');
  eq(reasonOf(placeTap({ ...v, me: null }) as AtOutcome), `${ACTION_KEYS.q.label} ✗ 快照里还没有自己`, '没有自己');
  eq(reasonOf(placeTap({ ...v, heldItemId: 0 }) as AtOutcome), '手上没有东西可放:先在快捷栏点一件物品拿在手上', '手上没东西');
  eq(ACTION_KEYS.q.label, '放置(面前那格)', '键位表标签仍是「放置(面前那格)」');
});

report('WS-FND-480');
