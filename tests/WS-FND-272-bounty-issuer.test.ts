/**
 * WS-FND-272 · 悬赏板「发布者」提示(G19 ⑩:板面不告诉玩家发布者是谁、往哪走)。
 *
 * 接取与交付都要站在发布者身边(服务端 `BOUNTY_TOO_FAR`,半径 `NPC_TALK_RADIUS = 2.5`),
 * 而板面每行以前只印「交付 物品 ×N / 报酬品阶 / 剩余时间 / 门槛」。守的是玩家屏幕上多出来的那一行:
 *  1 名字命中:`发布者:<居民名> · 往屏幕<方向>走,约 N 格`;
 *  2 名字查不到 ⇒ 一句中文兜底,**整张面板上任何地方都不出现 npc id**;
 *  3 距离边界:恰好 2.5(含)⇒「就在你身边」,2.5000001 ⇒ 不含,且不会出现「约 2 格」这种自相矛盾的读数;
 *  4 三端半径对齐:`stage/bounty_marks.ts` = `three/boot.ts#nearbyNpc` = 服务端 `npc/defs.ts#npcAt`,逐点同判;
 *  5 读数非有限 ⇒ 只印名字、不印方位、屏幕上没有 NaN / undefined;
 *  6 方位词对拍**真 three 正交相机**(玩家看到的那一个,不是 `iso_camera.ts` 注释里的公式 —— 两者横向符号相反);
 *  7 多行各对各自的发布者;发布者那行紧跟标题;
 *  8 定时器:打开才起、间隔 1000ms、关闭 / 卸载必清;默认路径(真 setInterval)同样;
 *  9 重画节流:每秒只改发布者那一行的字,不重建行 DOM、不重算背包、不发 LIST;
 * 10 版面:行 / 按钮 48px 热区不变、卡片宽度不变、信息列 `min-width:0` + 折行,新增一行不挤按钮、不撑卡片;
 * 11 `main.ts` 真接线(源码钉)与「NPC 更新帧也走 `onNpcs` ⇒ `npcList` 是活的」。
 *
 * ⚠️ 期望值不从被测实现取:2.5、1000、方位词、文案都是本文件里的字面量;方位词的期望来自真相机的投影。
 * ⚠️ 诚实边界:(11) 是源码文本钉,不是真浏览器读数;居民走动后位置提示是否及时、长名字在真机上怎么折行,这里量不到。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-272-bounty-issuer.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  BOUNTY_ISSUER_RADIUS, ISSUER_NEAR_TEXT, ISSUER_SCREEN_PITCH_DEG, ISSUER_UNKNOWN_NAME, issuerHintOf, issuerLineText,
  type BountyRowView, type IssuerNpc,
} from '../client/src/stage/bounty_marks.ts';
import { CAM_PITCH_DEG } from '../client/src/stage/assembly_math.ts';
import { createBountyPanel, type BountyPanel, type BountyPanelPorts } from '../client/src/ui/bounty_panel.ts';
import { NPCS, NPC_TALK_RADIUS, npcAt } from '../server/src/npc/defs.ts';
import { NPC_TALK_RADIUS_CELLS, nearbyNpc } from '../client/src/three/boot.ts';
import { buildOrthographicCamera } from '../client/src/three/stage_assembly.ts';
import { PITCH_DEG, createCamera } from '../client/src/stage/iso_camera.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────── 假 DOM:只留面板用得到的部分(与 268 同一写法) ───────────── */
interface Ev { stopPropagation(): void; preventDefault(): void }

class FakeEl {
  id = '';
  style: Record<string, string> = {};
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  removed = false;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  private handlers = new Map<string, Array<(ev: Ev) => void>>();
  get textContent(): string { return this.text; }
  set textContent(v: string) { this.text = v; if (v === '') this.children = []; }
  append(...cs: FakeEl[]): void { for (const c of cs) this.appendChild(c); }
  appendChild(c: FakeEl): FakeEl { c.parent = this; this.children.push(c); return c; }
  addEventListener(type: string, fn: (ev: Ev) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
  remove(): void {
    this.removed = true;
    if (this.parent !== null) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  fire(type: string): number {
    const hs = this.handlers.get(type) ?? [];
    for (const h of hs) h({ stopPropagation: () => undefined, preventDefault: () => undefined });
    return hs.length;
  }
  allText(): string { return [this.text, ...this.children.map((c) => c.allText())].join('|'); }
  findAll(pred: (e: FakeEl) => boolean): FakeEl[] {
    const out: FakeEl[] = pred(this) ? [this] : [];
    for (const c of this.children) out.push(...c.findAll(pred));
    return out;
  }
  find(pred: (e: FakeEl) => boolean): FakeEl | null { return this.findAll(pred)[0] ?? null; }
}

function withDoc<T>(fn: () => T): T {
  const g = globalThis as unknown as { document?: unknown };
  const saved = g.document;
  g.document = { createElement: () => new FakeEl() };
  try { return fn(); } finally { g.document = saved; }
}
function must<T>(v: T | null, what: string): T {
  if (v === null) throw new Error(`假 DOM 里找不到 ${what}`);
  return v;
}
const byId = (root: FakeEl, id: string): FakeEl => must(root.find((e) => e.id === id), `#${id}`);
const byText = (root: FakeEl, text: string): FakeEl => must(root.find((e) => e.textContent === text), `文字「${text}」`);
function decl(css: string, name: string): string | null {
  const m = new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(css);
  return m === null ? null : m[1]!.trim();
}
const cssOf = (e: FakeEl): string => e.style.cssText ?? '';

/** 手动走表的重复定时器:`tick()` 只触发还没被清掉的那些。 */
function fakeTicker() {
  let next = 1;
  const live = new Map<number, () => void>();
  const sets: number[] = [];
  const clears: unknown[] = [];
  return {
    sets, clears, live,
    tick(): void { for (const fn of [...live.values()]) fn(); },
    setTicker: (fn: () => void, ms: number): unknown => { const h = next; next += 1; sets.push(ms); live.set(h, fn); return h; },
    clearTicker: (h: unknown): void => { clears.push(h); live.delete(h as number); },
  };
}

const LOG = 101;
const SMITH: IssuerNpc = { id: 'npc_smith', name: '铁匠老周', x: 60, y: 50 };
const BAKER: IssuerNpc = { id: 'npc_baker', name: '面包师小满', x: 50, y: 70 };
const NPC_LIST: readonly IssuerNpc[] = [SMITH, BAKER];

const row = (over: Partial<BountyRowView> = {}): BountyRowView => ({
  questId: 'dyn_r1_00000001', npcId: 'npc_smith', category: 'GATHER_DELIVER', difficultyTier: 1, rewardTier: 2, minLevel: 1,
  leftMs: 600_000, locked: false, why: '', mine: false, itemId: LOG, need: 5, ...over,
});
const nameOf = (id: number): string | undefined => (id === LOG ? '暖松原木' : undefined);
const ports = (over: Partial<BountyPanelPorts> = {}): BountyPanelPorts => ({
  list: () => true, accept: () => true, turnIn: () => true, nameOf, have: () => 0, say: () => undefined,
  issuerOf: (npcId) => issuerHintOf(NPC_LIST, npcId, 50, 50),
  /* 默认注入空转的定时器端口:打开面板会起 1 Hz 定时器,用真 `setInterval` 而用例又没卸载,node 进程会挂住不退出。
     要测定时器的用例自己传 `fakeTicker()` 的端口,或像 FND272-10 那样显式传 `undefined` 走默认路径。 */
  setTicker: () => 0, clearTicker: () => undefined, ...over,
});
function mounted(over: Partial<BountyPanelPorts> = {}): { panel: BountyPanel; root: FakeEl } {
  const root = new FakeEl();
  const panel = createBountyPanel(ports(over));
  panel.mount(root as unknown as HTMLElement);
  return { panel, root };
}
const openPanel = (root: FakeEl): void => { byId(root, 'bounty_entry').fire('pointerdown'); };
const closePanel = (root: FakeEl): void => { byText(root, '关').fire('click'); };
/** 每行的信息列:四个子节点 = 标题 / 发布者 / 品阶·剩余 / 提示。 */
const infoCols = (root: FakeEl): FakeEl[] => root.findAll((e) => e.children.length === 4 && e.children[0]!.textContent.startsWith('交付 '));

/* ── 1 名字命中 ── */

test('FND272-1 名字命中:名字、屏幕方向与取整距离都对,整行是「发布者:名字 · 提示」', () => {
  const s = issuerHintOf(NPC_LIST, 'npc_smith', 50, 50);
  eq(s.name, '铁匠老周', '名字取名册里的');
  eq(s.hint, '往屏幕左下方走,约 10 格', '铁匠在 +x 方向 10 格:真相机里 +x 落在屏幕左下');
  eq(issuerLineText(s), '发布者:铁匠老周 · 往屏幕左下方走,约 10 格');
  const b = issuerHintOf(NPC_LIST, 'npc_baker', 50, 50);
  eq(b.hint, '往屏幕右下方走,约 20 格', '面包师在 +y 方向 20 格:真相机里 +y 落在屏幕右下');
  eq(issuerHintOf(NPC_LIST, 'npc_smith', 50.4, 50).hint, '往屏幕左下方走,约 10 格', '9.6 格取整成 10');
  eq(issuerLineText({ name: '某人', hint: '' }), '发布者:某人', '不知道在哪时整行不带「 · 」');
});

/* ── 2 兜底不泄漏 id ── */

test('FND272-2 名字查不到:印中文兜底,不印 id、不印方位;空 id / 空名册同样', () => {
  const g = issuerHintOf(NPC_LIST, 'npc_ghost_9', 50, 50);
  eq(g.name, '一位还没见过的居民', '兜底句');
  eq(g.hint, '', '不知道人在哪就不印方位');
  ok(!JSON.stringify(g).includes('ghost') && !JSON.stringify(g).includes('npc_'), `兜底结果里不许带 id:${JSON.stringify(g)}`);
  eq(issuerLineText(g), '发布者:一位还没见过的居民');
  eq(issuerHintOf(NPC_LIST, '', 50, 50).name, '一位还没见过的居民', '空 id');
  eq(issuerHintOf([], 'npc_smith', 50, 50).name, '一位还没见过的居民', '空名册(居民表还没到)');
  eq(issuerHintOf(NPC_LIST, 'npc_smi', 50, 50).name, '一位还没见过的居民', 'id 只认整串相等,前缀不算');
  eq(ISSUER_UNKNOWN_NAME, '一位还没见过的居民', '导出常量就是这句');
  /* 名册里恰好有一条空 id 的居民(坏帧 / 老服务端),也不能被「没写发布者的悬赏行」(`parseBountyList` 缺键时给 '')认成发布者:
     空串不是一个真 id,「没写」不能等于「就是这位」。守卫是 `npcId === ''`,没有它这里会印出「无名氏」和方位。 */
  const blank = issuerHintOf([{ id: '', name: '无名氏', x: 50, y: 60 }], '', 50, 50);
  eq(blank.name, '一位还没见过的居民', '空 id 的悬赏行不认名册里空 id 的居民');
  eq(blank.hint, '', '空 id 不印方位');
});

/* ── 3 距离边界 ── */

test('FND272-3 距离恰好 2.5(含)⇒ 就在身边;2.5000001(不含)⇒ 印方向与「约 3 格」,不会出现「约 2 格」', () => {
  eq(Math.hypot(1.5, 2), 2.5, '前提:1.5-2-2.5 直角三角形在浮点里恰好是 2.5');
  eq(issuerHintOf(NPC_LIST, 'npc_smith', 57.5, 50).hint, '就在你身边', '恰好 2.5(含边界)');
  eq(issuerHintOf(NPC_LIST, 'npc_smith', 58.5, 48).hint, '就在你身边', '斜向恰好 2.5');
  eq(issuerHintOf(NPC_LIST, 'npc_smith', 57.5000001, 50).hint, '就在你身边', '2.4999999');
  eq(issuerHintOf(NPC_LIST, 'npc_smith', 57.4999999, 50).hint, '往屏幕左下方走,约 3 格', '2.5000001 不含:取整后是 3 不是 2');
  eq(issuerHintOf(NPC_LIST, 'npc_smith', 60, 50).hint, '就在你身边', '站在它脚下(距离 0)');
  eq(ISSUER_NEAR_TEXT, '就在你身边');
  eq(BOUNTY_ISSUER_RADIUS, 2.5);
});

/* ── 4 三端半径对齐 ── */

test('FND272-4 半径三端对齐:stage 常量 = boot.ts 的 NPC_TALK_RADIUS_CELLS = 服务端 NPC_TALK_RADIUS,边界两侧逐点同判', () => {
  eq(BOUNTY_ISSUER_RADIUS, NPC_TALK_RADIUS, 'stage 常量必须与服务端 NPC_TALK_RADIUS 同值(两端不同 = 板面写「就在身边」、点下去 BOUNTY_TOO_FAR)');
  eq(BOUNTY_ISSUER_RADIUS, NPC_TALK_RADIUS_CELLS, 'stage 常量必须与 three/boot.ts 的 NPC_TALK_RADIUS_CELLS 同值');
  const wire: IssuerNpc[] = NPCS.map((n) => ({ id: n.id, name: n.name, x: n.home.x, y: n.home.y }));
  let checked = 0;
  for (const n of NPCS) {
    for (const off of [0, 1.5, 2.4999999, 2.5, 2.5000001, 2.6, 5]) {
      const px = n.home.x + off;
      const py = n.home.y;
      const mine = issuerHintOf(wire, n.id, px, py).hint === ISSUER_NEAR_TEXT;
      const client = nearbyNpc(wire, px, py)?.id === n.id;
      const server = npcAt(px, py)?.id === n.id;
      eq(mine, client, `${n.id} 偏移 ${off}:板面与客户端 nearbyNpc 判得不一样`);
      eq(mine, server, `${n.id} 偏移 ${off}:板面与服务端 npcAt 判得不一样`);
      checked += 1;
    }
  }
  ok(checked >= 4 * 7, `前提:至少对了 ${4 * 7} 个点(实际 ${checked})`);
  const board = strip(src('server/src/net/actions/bounty_board.ts'));
  ok(/host\.npcWirePositions\??\.\(\)/.test(board) && /Math\.hypot\(at\.x - issuer\.x, at\.y - issuer\.y\) <= NPC_TALK_RADIUS/.test(board),
    '服务端发布者够得着的判定是「发布者本人的线上位置与权威坐标的距离 <= NPC_TALK_RADIUS」(与板面 issuerHintOf 同判)');
});

/* ── 5 非有限读数 ── */

test('FND272-5 读数非有限:只印名字、不印方位,屏幕上没有 NaN / Infinity / undefined', () => {
  const bad: Array<[number, number]> = [[Number.NaN, 50], [50, Number.NaN], [Infinity, 50], [50, -Infinity]];
  for (const [px, py] of bad) {
    const h = issuerHintOf(NPC_LIST, 'npc_smith', px, py);
    eq(h.name, '铁匠老周', `玩家位置 (${px}, ${py}) 名字照印`);
    eq(h.hint, '', `玩家位置 (${px}, ${py}) 不猜方位`);
    ok(!/NaN|Infinity|undefined|null/.test(issuerLineText(h)), `整行里不许有脏值:${issuerLineText(h)}`);
  }
  const nanNpc = issuerHintOf([{ ...SMITH, x: Number.NaN }], 'npc_smith', 50, 50);
  eq(nanNpc.hint, '', '居民坐标是 NaN 同样不猜');
  eq(nanNpc.name, '铁匠老周');
  /* x 与 y 各自要有牙:四个读数(玩家 x / y、居民 x / y)里任何一个不判,都会让 NaN 一路算进方位与距离。 */
  const nanNpcY = issuerHintOf([{ ...SMITH, y: Number.NaN }], 'npc_smith', 50, 50);
  eq(nanNpcY.hint, '', '居民 y 坐标是 NaN 同样不猜');
  eq(nanNpcY.name, '铁匠老周');
  eq(issuerHintOf([{ ...SMITH, x: Infinity }], 'npc_smith', 50, 50).hint, '', '居民 x 是 Infinity 不猜');
  eq(issuerHintOf([{ ...SMITH, y: -Infinity }], 'npc_smith', 50, 50).hint, '', '居民 y 是 -Infinity 不猜');
});

/* ── 6 方位词对拍真相机 ── */

interface Vec3Like { x: number; y: number; set(x: number, y: number, z: number): Vec3Like; project(cam: unknown): Vec3Like }
interface CamLike { position: { clone(): Vec3Like }; updateMatrixWorld(force: boolean): void }

/* 屏幕扇区词表(本文件自己的字面量,不取自被测实现):下标 = round(屏幕角 / 45°) 取模 8,屏幕角 0 = 右、90 = 下(y 向下,与 DOM 一致)。 */
const SECTOR_WORDS: readonly string[] = ['右方', '右下方', '下方', '左下方', '左方', '左上方', '上方', '右上方'];
const VIEW_W = 800;
const VIEW_H = 600;

/**
 * 世界位移 (dx, dy) 在**真相机**里相对焦点的屏幕角(度,[0, 360),0 = 右、90 = 下)。
 * three 的 NDC 是 x 右为正、y 上为正,且横纵各按视口半宽 / 半高归一,所以先乘回半视口像素、y 翻成向下,再取角度。
 */
function screenAngleOf(dx: number, dy: number): number {
  const c = createCamera(VIEW_W, VIEW_H);
  c.focusX = 50; c.focusY = 50; c.focusZ = 0;
  const cam = buildOrthographicCamera(c) as unknown as CamLike;
  cam.updateMatrixWorld(true);
  const p = cam.position.clone().set(50 + dx, 50 + dy, 0).project(cam);
  const deg = (Math.atan2(-p.y * (VIEW_H / 2), p.x * (VIEW_W / 2)) * 180) / Math.PI;
  return (deg + 360) % 360;
}
const sectorOf = (angle: number): number => Math.round(angle / 45) % 8;
/** 真相机说这个世界位移该叫什么屏幕方向。 */
const screenWordOf = (dx: number, dy: number): string => SECTOR_WORDS[sectorOf(screenAngleOf(dx, dy))]!;

test('FND272-6 方位词 = 真 three 正交相机里那个方向落在屏幕的哪一侧(8 个世界方向 + 扇区边界两侧)', () => {
  const dirs: Array<[number, number]> = [[8, 0], [8, 8], [0, 8], [-8, 8], [-8, 0], [-8, -8], [0, -8], [8, -8]];
  const words = new Set<string>();
  for (const [dx, dy] of dirs) {
    const want = screenWordOf(dx, dy);
    words.add(want);
    const got = issuerHintOf([{ id: 'n', name: '某人', x: 50 + dx, y: 50 + dy }], 'n', 50, 50).hint;
    ok(got.startsWith(`往屏幕${want}走,约 `), `世界方向 (${dx},${dy}) 真相机说「${want}」,板面写的是「${got}」`);
  }
  eq(words.size, 8, '前提:8 个方向在真相机里各占一个不同的屏幕方向(否则这组对拍没有分辨力)');
  /* 旧缺陷:按世界角度分扇区时,世界位移 (10, 5)(世界角 26.6°)会被印成「下方」,可真相机里它偏离正下方 30° ⇒ 玩家看到的是「左下方」。
     期望是字面量(不取自被测实现),同时用真相机再确认一次,免得字面量本身写错。 */
  eq(screenWordOf(10, 5), '左下方', '前提:真相机里 (10,5) 落在左下方');
  eq(issuerHintOf([{ id: 'n', name: '某人', x: 60, y: 55 }], 'n', 50, 50).hint.startsWith('往屏幕左下方走'), true, '(10,5) 必须是左下方,不是「下方」(按世界角度分扇区的旧写法会错在这里)');
  /* 全圆扫描:半径 10、每 5° 一个方向(起点偏 1°,避开扇区边界上的浮点平局),板面方向词必须逐个等于真相机的扇区。 */
  let swept = 0;
  const sweptWords = new Set<string>();
  for (let deg = 1; deg < 360; deg += 5) {
    const dx = 10 * Math.cos((deg * Math.PI) / 180);
    const dy = 10 * Math.sin((deg * Math.PI) / 180);
    const want = screenWordOf(dx, dy);
    const got = issuerHintOf([{ id: 'n', name: '某人', x: 50 + dx, y: 50 + dy }], 'n', 50, 50).hint;
    ok(got.startsWith(`往屏幕${want}走,约 10 格`), `世界角 ${deg}°:真相机说「${want}」,板面写的是「${got}」`);
    sweptWords.add(want);
    swept += 1;
  }
  eq(swept, 72, '前提:扫了 72 个方向');
  eq(sweptWords.size, 8, '前提:72 个方向把 8 个屏幕扇区都扫到了(否则扫描没有分辨力)');
  /* 俯仰角常数在 `bounty_marks.ts` 里再写了一份(269 钉着它只 import ./npc_marks.ts),与另两处逐值相等。 */
  eq(ISSUER_SCREEN_PITCH_DEG, PITCH_DEG, '板面俯仰角必须与 iso_camera.PITCH_DEG 同值');
  eq(ISSUER_SCREEN_PITCH_DEG, CAM_PITCH_DEG, '板面俯仰角必须与 assembly_math.CAM_PITCH_DEG 同值');
  eq(issuerHintOf([{ id: 'n', name: '某人', x: 40, y: 50 }], 'n', 50, 50).hint.includes('约 10 格'), true, '负向距离取绝对值');
  const board = strip(src('client/src/stage/bounty_marks.ts'));
  ok(!/[东南北]/.test(board.slice(board.indexOf('SCREEN_DIR'), board.indexOf('SCREEN_DIR') + 200)), '方位词表里不出现东 / 南 / 北:屏幕方向不是罗盘方位,说了就是猜');
});

/* ── 7 多行各对各自 ── */

test('FND272-7 多行各对各自的发布者:发布者那行紧跟各自的标题,且按此刻位置算', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    panel.setRows([
      row({ questId: 'q1', npcId: 'npc_smith', need: 1 }),
      row({ questId: 'q2', npcId: 'npc_baker', need: 2 }),
      row({ questId: 'q3', npcId: 'npc_ghost', need: 3 }),
    ]);
    const cols = infoCols(root);
    eq(cols.length, 3, '三行三个信息列');
    const want = [
      ['交付 暖松原木 ×1', '发布者:铁匠老周 · 往屏幕左下方走,约 10 格'],
      ['交付 暖松原木 ×2', '发布者:面包师小满 · 往屏幕右下方走,约 20 格'],
      ['交付 暖松原木 ×3', '发布者:一位还没见过的居民'],
    ];
    cols.forEach((c, i) => {
      eq(c.children[0]!.textContent, want[i]![0], `第 ${i} 行标题`);
      eq(c.children[1]!.textContent, want[i]![1], `第 ${i} 行发布者(标题正下方一行)`);
    });
  });
});

test('FND272-8 整张面板上任何地方都不出现 npc id(名册命中与查不到两种都查)', () => {
  withDoc(() => {
    const { panel, root } = mounted();
    panel.setRows([
      row({ questId: 'q1', npcId: 'npc_smith' }),
      row({ questId: 'q2', npcId: 'npc_secret_id', need: 2, locked: true, why: 'LEVEL_TOO_LOW', minLevel: 9 }),
      row({ questId: 'q3', npcId: '', need: 3, mine: true }),
    ]);
    openPanel(root);
    const all = root.allText();
    ok(!all.includes('npc_secret_id') && !all.includes('npc_smith'), `屏幕文字里有 id:${all}`);
    ok(!/npc_[a-z_]+/.test(all), `屏幕文字里有 npc_ 开头的串:${all}`);
    ok(!/NaN|undefined|null/.test(all), `屏幕文字里有脏值:${all}`);
  });
});

/* ── 8 定时器 ── */

test('FND272-9 定时器:打开才起(间隔 1000ms、只起一个)、收起必清、重开再起、开着卸载也清', () => {
  withDoc(() => {
    const ft = fakeTicker();
    const { panel, root } = mounted({ setTicker: ft.setTicker, clearTicker: ft.clearTicker });
    panel.setRows([row()]);
    eq(ft.sets.length, 0, '挂载与收到行都不起定时器(面板还没打开)');
    openPanel(root);
    eq(ft.sets.length, 1, '打开起一个');
    eq(ft.sets[0], 1000, '间隔 1000ms = 最多 1Hz');
    eq(ft.live.size, 1);
    panel.setRows([row({ questId: 'q9' })]);
    eq(ft.sets.length, 1, '打开期间每次回执刷新不另起定时器');
    closePanel(root);
    eq(ft.clears.length, 1, '收起清一次');
    eq(ft.live.size, 0, '收起后没有活的定时器 ⇒ 关着的面板不重画');
    panel.setRows([row({ questId: 'q8' })]);
    eq(ft.sets.length, 1, '收起后收到行也不起');
    openPanel(root);
    eq(ft.sets.length, 2, '重开再起一个');
    eq(ft.live.size, 1);
    panel.dispose();
    eq(ft.live.size, 0, '开着卸载:定时器必须清掉,否则它会在已卸载的节点上一直跑');
    eq(ft.clears.length, 2, '卸载又清一次(共两次:收起一次、卸载一次)');
    panel.dispose();
    eq(ft.clears.length, 2, '再卸载一次不重复清');
  });
});

test('FND272-10 不注入定时器端口时走真 setInterval / clearInterval:打开起、收起清、开着卸载清', () => {
  const g = globalThis as unknown as { setInterval: unknown; clearInterval: unknown };
  const saved = { si: g.setInterval, ci: g.clearInterval };
  const sets: number[] = [];
  const clears: unknown[] = [];
  let n = 100;
  g.setInterval = (_fn: () => void, ms: number): unknown => { sets.push(ms); n += 1; return n; };
  g.clearInterval = (h: unknown): void => { clears.push(h); };
  try {
    withDoc(() => {
      const { panel, root } = mounted({ setTicker: undefined, clearTicker: undefined });
      openPanel(root);
      eq(sets, [1000], '默认路径:打开起一个 1000ms 的 setInterval');
      closePanel(root);
      eq(clears, [101], '收起清掉刚才那个句柄');
      openPanel(root);
      eq(sets, [1000, 1000]);
      panel.dispose();
      eq(clears, [101, 102], '开着卸载清掉第二个句柄(不清 = 进程挂住)');
    });
  } finally {
    g.setInterval = saved.si;
    g.clearInterval = saved.ci;
  }
});

/* ── 9 重画节流 ── */

test('FND272-11 重画节流:打开时按此刻位置画一次;之后每秒只改发布者那行字,不重建行、不重算背包、不发 LIST', () => {
  withDoc(() => {
    const ft = fakeTicker();
    let tag = 'A';
    let issuerCalls = 0;
    let haveCalls = 0;
    let listCalls = 0;
    const { panel, root } = mounted({
      setTicker: ft.setTicker, clearTicker: ft.clearTicker,
      /* 名字随 id 变:定时重画若让多行共用同一位发布者(不按各自 id 重算),两行会印成同一个名字,下面的逐行断言就红。 */
      issuerOf: (npcId) => { issuerCalls += 1; return { name: npcId === 'npc_baker' ? '面包师小满' : '铁匠老周', hint: `提示${tag}` }; },
      have: () => { haveCalls += 1; return 0; },
      list: () => { listCalls += 1; return true; },
    });
    panel.setRows([row({ questId: 'q1' }), row({ questId: 'q2', npcId: 'npc_baker', need: 2 })]);
    tag = 'B';
    openPanel(root);
    ok(root.allText().includes('提示B') && !root.allText().includes('提示A'), '打开时重画:读的是此刻的位置,不是上次回执时的');
    eq(listCalls, 1, '打开发一次 LIST');
    const btns = root.findAll((e) => e.textContent === '接取');
    const colsBefore = infoCols(root);
    const issuerBefore = issuerCalls;
    const haveBefore = haveCalls;
    tag = 'C';
    ft.tick();
    eq(issuerCalls - issuerBefore, 2, '一次定时只按行数(2 行)重算发布者');
    eq(haveCalls, haveBefore, '定时重画不重算背包');
    eq(listCalls, 1, '定时重画不发 LIST(网络轮询仍是 20 秒一次,与本面板无关)');
    ok(root.allText().includes('提示C') && !root.allText().includes('提示B'), '发布者那行字换成了新的');
    const linesC = infoCols(root).map((c) => c.children[1]!.textContent);
    eq(linesC, ['发布者:铁匠老周 · 提示C', '发布者:面包师小满 · 提示C'], '定时重画后每行仍对着各自的发布者(按各自 id 重算,不是两行共用一份)');
    const btnsAfter = root.findAll((e) => e.textContent === '接取');
    eq(btnsAfter.length, 2);
    ok(btnsAfter[0] === btns[0] && btnsAfter[1] === btns[1], '「接取」按钮还是同一个节点:定时重画不换按钮,手指按着时不会丢点击');
    const colsAfter = infoCols(root);
    ok(colsAfter[0] === colsBefore[0] && colsAfter[1] === colsBefore[1], '信息列也是同一个节点');
    tag = 'D';
    panel.setRows([row({ questId: 'q1' })]);
    ok(root.allText().includes('提示D'), '回执刷新(setRows)按此刻位置重画');
    closePanel(root);
    const callsClosed = issuerCalls;
    ft.tick();
    tag = 'E';
    ft.tick();
    eq(issuerCalls, callsClosed, '收起后定时器已清,没有任何重画');
  });
});

/* ── 10 版面 ── */

test('FND272-12 新增一行不挤出 48px 热区、不撑出卡片:数字不变 + 信息列可收缩 + 发布者行折行', () => {
  withDoc(() => {
    const longName = '一个名字特别特别特别特别特别特别长的居民';
    const { panel, root } = mounted({ issuerOf: () => ({ name: longName, hint: '往屏幕右下方走,约 123 格' }) });
    panel.setRows([row()]);
    const panelEl = byId(root, 'bounty_panel');
    eq(decl(cssOf(panelEl), 'width'), 'min(340px,calc(100vw - 172px))', '卡片宽度不改');
    eq(decl(cssOf(panelEl), 'max-height'), 'calc(100vh - 140px)', '卡片最大高度不改:行变高只会让列表滚动');
    eq(decl(cssOf(panelEl), 'overflow-y'), 'auto');
    const col = must(infoCols(root)[0] ?? null, '信息列');
    eq(decl(cssOf(col), 'min-width'), '0', '信息列 min-width:0:flex 子项才能收缩、长名字才会折行而不是撑宽');
    eq(decl(cssOf(col), 'flex'), '1');
    const issuer = col.children[1]!;
    eq(decl(cssOf(issuer), 'min-width'), '0');
    eq(decl(cssOf(issuer), 'overflow-wrap'), 'anywhere', '无空格的长串也能折');
    ok(issuer.textContent.includes(longName), '前提:长名字确实进了这一行');
    const btn = byText(root, '接取');
    eq(decl(cssOf(btn), 'min-height'), '48px', '按钮高度热区');
    eq(decl(cssOf(btn), 'min-width'), '48px', '按钮宽度热区:flex 里它被压缩时也不会小于 48px');
    const box = must(col.parent, '行');
    eq(decl(cssOf(box), 'min-height'), '48px', '行热区');
    eq(decl(cssOf(box), 'display'), 'flex');
    eq(decl(cssOf(box), 'align-items'), 'center', '行变高时按钮垂直居中,不被顶出行外');
    eq(decl(cssOf(box), 'flex-wrap'), null, '行不换行:按钮留在右边而不是掉到下一行');
  });
});

/* ── 11 main.ts 接线 ── */

test('FND272-13 main.ts 接线:import / 注入 issuerOf(居民表 + 权威位置,位置未到 ⇒ NaN)/ onNpcs 换 npcList / 旧注释已改正', () => {
  const raw = src('client/src/main.ts');
  const main = strip(raw);
  ok(/import \{[^}]*\bissuerHintOf\b[^}]*\} from '\.\/stage\/bounty_marks\.ts';/.test(main), '从 stage/bounty_marks.ts 引入 issuerHintOf');
  ok(/createBountyPanel\(\{[\s\S]*?issuerOf: \(npcId\) => \{\s*const c = authoritativeCenter\(\);\s*return issuerHintOf\(npcList, npcId, c === null \? Number\.NaN : c\.x, c === null \? Number\.NaN : c\.y\);\s*\},[\s\S]*?\}\);\s*if \(coarsePointer\) bountyPanel\.mount\(root\);/.test(main),
    'createBountyPanel 的字面量里要有 issuerOf:读 npcList 与 authoritativeCenter()(与按 T 说话同源),位置未到传 NaN');
  ok(/onNpcs: \(npcs\) => \{\s*npcList = npcs;/.test(main), 'onNpcs 每次整表替换 npcList(居民更新帧到了,板面方位才跟着变)');
  eq(count(main, 'issuerHintOf('), 1, 'main.ts 里只在面板端口那一处算发布者提示(不再有第二套口径)');
  ok(!raw.includes('静态表是**一次性**的'), 'main.ts 里「静态表是一次性的」旧注释已改正(居民会走,更新帧也走 onNpcs)');
  const session = strip(src('client/src/net/session.ts'));
  ok(/if \(isNpcFrame\(cls\.payload\)\) \{\s*applyNpcFrame\(cls\.payload\);/.test(session), 'session:NPC 帧(握手帧与更新帧同一个标签)都进 applyNpcFrame');
  /* 接收函数现在按连接生成(`npcFrameReceiverFor(sock)`):先钉住绑定,再到函数体里查交表。 */
  ok(/const applyNpcFrame = npcFrameReceiverFor\(sock\);/.test(session), 'applyNpcFrame 由本条连接的接收函数生成');
  const receiver = /const npcFrameReceiverFor = [\s\S]*?\n {2}\};/.exec(session)?.[0] ?? '';
  ok(/opts\.events\.onNpcs\?\.\(d\.npcs\);/.test(receiver), 'applyNpcFrame 把整表交给 onNpcs');
});

report('WS-FND-272');
