/**
 * WS-FND-257 · 提示卡文案与点击动作必须来自**同一个决策函数**(G10 / V7 / 「欢笑互坑」支柱)。
 *
 * 取证 A(真浏览器 390×844,两个玩家,一方持 222「充气玩具大锤」):站在镇长约 2.5 格内(回执 distance 2.247)时,
 * 提示卡写的是「点这里用「充气玩具大锤」整蛊「旅人」」,点它发出的却是 `NPC_TALK`;站位远离镇长时点同一张卡才发
 * `{"itemId":222,"targetId":"evB","action":"USE_ITEM"}`。
 *
 * 根因(代码层证明,与浏览器读数无关):
 *   - 提示卡与点击的优先级本来就一致(说话 → 拾取 → 献祭 → 整蛊),不是「点击有意先让位」;
 *   - 差在**位置口径**:修前提示卡的 NPC / 地面 / 祭坛三项读 `paintStatus` 的 `pos`(预测器的预测位置),
 *     整蛊与点击四项读 `telegraphCenterOf`(权威位置)。卡片写「整蛊」当且仅当 `nearbyNpc(预测位置)` 为空,
 *     点击发 `NPC_TALK` 当且仅当 `nearbyNpc(权威位置)` 非空 —— 同一张表、同一个函数、同一个半径,
 *     两者同时成立只能是预测位置与权威位置不同。
 *
 * 修后:`stage/prank_target.ts#decidePrompt` 只吃**一个**位置(权威位置 `center`),一次算出 `{ text, action }`;
 * `main.ts` 一处取权威位置、一处调决策,卡片用 `.text`、点击用 `.action`,不再各判一遍。
 *
 * ⚠️ 诚实边界:「预测位置与权威位置分叉」在这里是**夹具**(两个坐标手填),不是真浏览器读数;
 * 仓外模型探针(带往返延迟的 `LocalPredictor`)的读数也只是模型,真浏览器复测不在本套件内。
 * 本套件守的是「无论两个位置怎么分叉,卡片写什么就发什么」这条**行为**。
 *
 * 守的是「玩家屏幕上多了什么」的**判据**,不是「玩家屏幕上已经看到」:
 *   1 文案与动作一一对应:说话 / 拾取 / 献祭 / 整蛊 / 没有,各一条(触屏与键盘文案都对)
 *   2 优先级:四项同时够得着 ⇒ 说话;逐项剥掉 ⇒ 拾取 → 献祭 → 整蛊 → 没有
 *   3 位置口径单一:四项判定读的都是同一个 `center`(探针记录 `npcAt` 的入参;逐项把位置挪开 6 格就判「没有」)
 *   4 「卡片写整蛊而点击发说话」不可能:前提(夹具里旧的「两个位置各判一遍」能复现症状)+ 扫描 1683 个位置的独立裁判
 *   5 `main.ts` 真的接上了(注入验证):权威位置只取一处、卡片读 `.text`、点击读 `.action`,旧的各判一遍已删
 *   6 位置不是有限数(NaN / ±Infinity):一律当作没有权威位置,四项都判「没有」;决策自己挡,不指望注入的判定函数替它挡
 *   7 点击分派的行为:把 `main.ts` 里真的 `performPrompt` / `talkToNearbyNpc` 源码摘出来、去类型、接上桩端口去**执行**,
 *     逐项断言「只触发自己那一个端口」(说话成立时拾取 / 献祭 / 整蛊端口调用次数都是 0,其余三项同理)、一次点击不发两个动作
 *
 * ⚠️ 期望值不从被测实现取:文案、半径、物品名、坐标都是本文件里的字面量(半径与 242 / 228 / 233 已对账过的表一致)。
 *
 * 运行:`tsx tests/WS-FND-257-prompt-card.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nearbyNpc } from '../client/src/three/boot.ts';
import { GROUND_PICKUP_KEY } from '../client/src/stage/ground_items.ts';
import { decidePrompt, type PromptAction, type PromptDecision, type PromptInput } from '../client/src/stage/prank_target.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

type Pt = { x: number; y: number };
type Npc = { id: string; name: string; x: number; y: number };
type P = { id: string; name: string; x: number; y: number };
type G = { itemId: number; count: number; x: number; y: number };

const me: P = { id: 'me', name: '我', x: 0, y: 0 };
const mayor: Npc = { id: 'npc_mayor', name: '镇长', x: 0, y: 0 };

interface World {
  npcs: readonly Npc[];
  ground: readonly G[];
  bag: readonly { id: number; count: number }[];
  held: number;
  players: readonly P[];
  coarse: boolean;
}
const W = (w: Partial<World> = {}): World => ({ npcs: [], ground: [], bag: [], held: 0, players: [me], coarse: true, ...w });

/** 决策入参;`npcAt` 就是生产里 `main.ts` 注入的 `three/boot.ts#nearbyNpc`(它自己的半径判据在 WS-FND-188)。`spy` 记下每次被问的坐标。 */
const inputOf = (center: Pt | null, w: World, spy?: Array<[number, number]>): PromptInput => ({
  center,
  npcAt: (x, y) => {
    spy?.push([x, y]);
    return nearbyNpc(w.npcs, x, y);
  },
  talkKey: 't',
  groundList: w.ground,
  bag: w.bag,
  heldItemId: w.held,
  selfId: 'me',
  players: w.players,
  coarsePointer: w.coarse,
});
const decide = (center: Pt | null, w: World) => decidePrompt(inputOf(center, w));

/** 从文案反推它在说哪一件事(独立于实现的裁判:只认文案里的关键词)。 */
const kindOfText = (t: string): string =>
  t === '' ? 'none'
    : t.includes('说话') ? 'talk'
      : t.includes('拾取') ? 'pickup'
        : t.includes('献上祭品') ? 'offer'
          : t.includes('整蛊') ? 'prank'
            : 'unknown';

const TALK_TEXT = '点这里与「镇长」说话';
const PICKUP_TEXT = '点这里拾取「云朵棉花」';
const OFFER_TEXT = '点这里献上祭品,召唤「果冻国王·波波大帝」';
const PRANK_TEXT = '点这里用「充气玩具大锤」整蛊「旅人·evB」';

test('FND257-1 文案与点击动作一一对应:说话 / 拾取 / 献祭 / 整蛊 / 没有,各一条(触屏与键盘文案都对)', () => {
  // 说话:镇长在 (0,0),站在 (1,0)
  let d = decide({ x: 1, y: 0 }, W({ npcs: [mayor] }));
  eq(d.text, TALK_TEXT, '说话:触屏文案');
  eq(d.action, { kind: 'talk', npcId: 'npc_mayor', npcName: '镇长' }, '说话:动作是 talk,带 NPC 的 id 与名字');
  eq(decide({ x: 1, y: 0 }, W({ npcs: [mayor], coarse: false })).text, '按 T 与「镇长」说话', '说话:键盘文案');

  // 拾取:一堆云朵棉花在 (50,50),站在 (50.5,50)
  const cotton: G = { itemId: 119, count: 1, x: 50, y: 50 };
  d = decide({ x: 50.5, y: 50 }, W({ ground: [cotton] }));
  eq(d.text, PICKUP_TEXT, '拾取:触屏文案');
  eq(d.action, { kind: 'pickup', item: cotton }, '拾取:动作是 pickup,带那一堆');
  eq(decide({ x: 50.5, y: 50 }, W({ ground: [cotton], coarse: false })).text, '按 F 拾取「云朵棉花」', '拾取:键盘文案');

  // 献祭:背着 734 站在它自己的祭坛 (212,312) 上
  d = decide({ x: 212, y: 312 }, W({ bag: [{ id: 734, count: 1 }] }));
  eq(d.text, OFFER_TEXT, '献祭:文案');
  eq(d.action, { kind: 'offer', place: { offeringId: 734, bossId: 'boss_jelly_king', x: 212, y: 312 } }, '献祭:动作是 offer,带那座祭坛');

  // 整蛊:手持 222(半径 1.4),evB 在 (301,300),站在 (300,300)
  const evB: P = { id: 'evB', name: '', x: 301, y: 300 };
  d = decide({ x: 300, y: 300 }, W({ held: 222, players: [me, evB] }));
  eq(d.text, PRANK_TEXT, '整蛊:文案(名字为空 ⇒ 旅人)');
  eq(d.action, { kind: 'prank', target: { id: 'evB', name: '旅人·evB', toyId: 222, dist: 1 } }, '整蛊:动作是 prank,带 evB 的 id');

  // 没有:什么都够不着 ⇒ 文案空串(卡片不显示)、动作 none
  eq(decide({ x: 300, y: 300 }, W()), { text: '', action: { kind: 'none' } }, '没有:空串 + none');
  // 不知道权威位置 ⇒ 不猜:即便脚下全是东西也是 none
  const everything = W({ npcs: [{ id: 'n', name: '镇长', x: 212, y: 312 }], ground: [{ itemId: 119, count: 1, x: 212, y: 312 }], bag: [{ id: 734, count: 1 }], held: 222, players: [me, { id: 'evB', name: '', x: 212, y: 312 }] });
  eq(decide(null, everything), { text: '', action: { kind: 'none' } }, '权威位置未知(第一帧还没到)⇒ 不猜');
  eq(decide({ x: Number.NaN, y: 312 }, everything), { text: '', action: { kind: 'none' } }, '位置是 NaN ⇒ 不猜');
  eq(decide({ x: 212, y: Number.POSITIVE_INFINITY }, everything), { text: '', action: { kind: 'none' } }, '位置是 Infinity ⇒ 不猜');
});

test('FND257-2 优先级:四项同时够得着 ⇒ 说话;逐项剥掉 ⇒ 拾取 → 献祭 → 整蛊 → 没有(文案与动作每一步同变)', () => {
  const at: Pt = { x: 212, y: 312 };
  const npc: Npc = { id: 'npc_mayor', name: '镇长', x: 212, y: 313 };
  const cotton: G = { itemId: 119, count: 1, x: 212.5, y: 312 };
  const evB: P = { id: 'evB', name: '', x: 213, y: 312 };
  const bag = [{ id: 734, count: 1 }];
  const full = W({ npcs: [npc], ground: [cotton], bag, held: 222, players: [me, evB] });

  const steps: Array<[string, World, string, string]> = [
    ['四项都在', full, 'talk', TALK_TEXT],
    ['去掉 NPC', { ...full, npcs: [] }, 'pickup', PICKUP_TEXT],
    ['再去掉地面物', { ...full, npcs: [], ground: [] }, 'offer', OFFER_TEXT],
    ['再去掉祭品', { ...full, npcs: [], ground: [], bag: [] }, 'prank', PRANK_TEXT],
    ['再去掉别的玩家', { ...full, npcs: [], ground: [], bag: [], players: [me] }, 'none', ''],
  ];
  for (const [name, w, kind, text] of steps) {
    const d = decide(at, w);
    eq(d.action.kind, kind, `${name}:动作`);
    eq(d.text, text, `${name}:文案`);
    eq(kindOfText(d.text), d.action.kind, `${name}:文案说的事 = 动作做的事`);
  }
});

test('FND257-3 位置口径单一:四项判定读的都是同一个 center(探针记录入参;逐项把位置挪开 6 格就判没有)', () => {
  // 探针:npcAt 每次被问的坐标必须恰好是 center(决策不许拿别的位置去问)
  const spy: Array<[number, number]> = [];
  const w = W({ npcs: [{ id: 'n', name: '镇长', x: 400, y: 400 }], ground: [{ itemId: 119, count: 1, x: 212, y: 312 }], bag: [{ id: 734, count: 1 }], held: 222, players: [me, { id: 'evB', name: '', x: 212, y: 312 }] });
  decidePrompt(inputOf({ x: 212, y: 312 }, w, spy));
  ok(spy.length >= 1, '前提:决策问过 NPC 一次以上');
  eq(spy.every(([x, y]) => x === 212 && y === 312), true, `npcAt 的入参必须全等于 center(212,312),实际 ${JSON.stringify(spy)}`);
  // 位置未知 ⇒ 一次都不许问(问了就是在拿别的位置猜)
  const spy2: Array<[number, number]> = [];
  decidePrompt(inputOf(null, w, spy2));
  eq(spy2.length, 0, 'center 为 null ⇒ 不许去问 NPC');
  // 位置不是有限数 ⇒ 同样一次都不许问(这是决策自己的护栏,不能指望被注入的 npcAt 恰好也会挡:生产里的 nearbyNpc 会挡,别的注入者未必)
  for (const bad of [{ x: Number.NaN, y: 312 }, { x: 212, y: Number.POSITIVE_INFINITY }, { x: Number.NEGATIVE_INFINITY, y: Number.NaN }]) {
    const spy3: Array<[number, number]> = [];
    eq(decidePrompt(inputOf(bad, w, spy3)), { text: '', action: { kind: 'none' } }, `center=(${bad.x},${bad.y}) ⇒ 没有`);
    eq(spy3.length, 0, `center=(${bad.x},${bad.y}) 不是有限数 ⇒ 不许去问 NPC`);
  }

  // 逐项:只有这一项够得着;位置在 P ⇒ 这一项;位置挪开 6 格 ⇒ 没有(半径最大 4,6 格外四项都够不着)
  const cases: Array<[string, Pt, World]> = [
    ['说话', { x: 101, y: 100 }, W({ npcs: [{ id: 'n', name: '镇长', x: 100, y: 100 }] })],
    ['拾取', { x: 50.5, y: 50 }, W({ ground: [{ itemId: 119, count: 1, x: 50, y: 50 }] })],
    ['献祭', { x: 212, y: 312 }, W({ bag: [{ id: 734, count: 1 }] })],
    ['整蛊', { x: 300, y: 300 }, W({ held: 222, players: [me, { id: 'evB', name: '', x: 301, y: 300 }] })],
  ];
  const want = ['talk', 'pickup', 'offer', 'prank'];
  cases.forEach(([name, p, world], i) => {
    eq(decide(p, world).action.kind, want[i], `${name}:在 P 处够得着`);
    eq(decide({ x: p.x + 6, y: p.y }, world), { text: '', action: { kind: 'none' } }, `${name}:位置挪开 6 格 ⇒ 没有`);
    eq(decide({ x: p.x, y: p.y + 6 }, world), { text: '', action: { kind: 'none' } }, `${name}:位置沿 y 挪开 6 格 ⇒ 没有`);
  });
  // 边界两侧、四个方向:某一项若读了偏一两格的位置(偏幅小于半径时「在 P 处」那条抓不到),总有一面会漏出来。
  // 半径是本文件里的字面量(说话 2.5 / 拾取 2 / 献祭 4 / 222 整蛊 1.4),与 188 / 228 / 233 / 242 已对账过的表一致。
  const spots: Array<[string, Pt, number]> = [
    ['说话', { x: 100, y: 100 }, 2.5],
    ['拾取', { x: 50, y: 50 }, 2],
    ['献祭', { x: 212, y: 312 }, 4],
    ['整蛊', { x: 301, y: 300 }, 1.4],
  ];
  spots.forEach(([name, o, r], i) => {
    const world = cases[i][2];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      eq(decide({ x: o.x + dx * r * 0.95, y: o.y + dy * r * 0.95 }, world).action.kind, want[i], `${name}:方向(${dx},${dy})、0.95 倍半径处仍够得着`);
      eq(decide({ x: o.x + dx * r * 1.05, y: o.y + dy * r * 1.05 }, world), { text: '', action: { kind: 'none' } }, `${name}:方向(${dx},${dy})、1.05 倍半径处够不着`);
    }
  });
  // 纯函数:同一份入参判两次结果相同(没有藏着的状态)
  eq(decide({ x: 212, y: 312 }, w), decide({ x: 212, y: 312 }, w), '同入参同结果');
});

test('FND257-4 「卡片写整蛊而点击发说话」不可能:前提(旧的两个位置各判一遍能复现症状)+ 扫描 1683 个位置的独立裁判', () => {
  // ── 前提:取证 A 的形状。镇长在 (0,0);权威位置 2.247(在 2.5 内);预测位置 2.7(在 2.5 外);evB 在 (3.5,0)。
  const auth: Pt = { x: 2.247, y: 0 };
  const pred: Pt = { x: 2.7, y: 0 };
  const w = W({ npcs: [mayor], held: 222, players: [me, { id: 'evB', name: '', x: 3.5, y: 0 }] });
  // 旧形状(只在夹具里重现):卡片按预测位置判、点击按权威位置判
  const oldCard = decide(pred, w).text;
  const oldClick = decide(auth, w).action.kind;
  eq(oldCard, PRANK_TEXT, '前提:旧形状下卡片写的是整蛊(与取证 A 的文案一致)');
  eq(oldClick, 'talk', '前提:旧形状下点击发的是说话(与取证 A 的上行一致)');
  // 新形状:无论拿哪个位置,一次判出 { text, action },两者说的是同一件事
  const atAuth = decide(auth, w);
  eq(atAuth.text, TALK_TEXT, '权威位置在镇长身边 ⇒ 卡片写说话');
  eq(atAuth.action, { kind: 'talk', npcId: 'npc_mayor', npcName: '镇长' }, '权威位置在镇长身边 ⇒ 点击发说话');
  const atPred = decide(pred, w);
  eq(atPred.text, PRANK_TEXT, '换成预测位置:卡片写整蛊');
  eq(atPred.action.kind, 'prank', '换成预测位置:点击也是整蛊(同源,不会一个写整蛊一个发说话)');

  // ── 扫描:祭坛旁一条线,独立裁判按半径字面量(NPC 2.5 / 地面 2 / 祭坛 4 / 222 为 1.4)算出每个位置该是什么
  const sweep = W({
    npcs: [{ id: 'npc_sweep', name: '镇长', x: 210, y: 312 }],
    ground: [{ itemId: 119, count: 1, x: 205, y: 312 }],
    bag: [{ id: 734, count: 1 }],
    held: 222,
    players: [me, { id: 'evB', name: '', x: 219, y: 312 }],
  });
  const margin = 1e-6;
  const oracle = (x: number, y: number): string | null => {
    const dn = Math.hypot(x - 210, y - 312);
    const dg = Math.hypot(x - 205, y - 312);
    const da = Math.hypot(x - 212, y - 312);
    const dp = Math.hypot(x - 219, y - 312);
    // 恰在半径上的点浮点可能差一个 ulp:不裁判(返回 null),不拿它当证据
    if ([[dn, 2.5], [dg, 2], [da, 4], [dp, 1.4]].some(([d, r]) => Math.abs(d - r) < margin)) return null;
    return dn <= 2.5 ? 'talk' : dg <= 2 ? 'pickup' : da <= 4 ? 'offer' : dp <= 1.4 ? 'prank' : 'none';
  };
  const seen = new Set<string>();
  let judged = 0;
  let bad = 0;
  let talkWithPrankText = 0;
  const firstBad: string[] = [];
  for (const y of [312, 312.5, 313]) {
    for (let i = 0; i <= 560; i += 1) {
      const x = 198 + i * 0.05;
      const d = decide({ x, y }, sweep);
      if (d.text.includes('整蛊') && d.action.kind === 'talk') talkWithPrankText += 1;
      const want = oracle(x, y);
      if (want === null) continue;
      judged += 1;
      seen.add(d.action.kind);
      const coherent = kindOfText(d.text) === d.action.kind;
      if (!coherent || d.action.kind !== want) {
        bad += 1;
        if (firstBad.length < 3) firstBad.push(`(${x.toFixed(2)},${y}) 文案=${JSON.stringify(d.text)} 动作=${d.action.kind} 裁判=${want}`);
      }
    }
  }
  ok(judged >= 1600, `前提:扫描里有足够多的位置被裁判(实际 ${judged})`);
  eq([...seen].sort(), ['none', 'offer', 'pickup', 'prank', 'talk'], '前提:五种结局在扫描里都出现过(扫描不是恒真)');
  eq(talkWithPrankText, 0, '「文案写整蛊、动作是说话」的组合出现 0 次');
  eq(bad, 0, `文案与动作不同源、或动作与独立裁判不符的位置数必须为 0(前几个:${firstBad.join(' | ')})`);
});

test('FND257-5 main.ts 真的接上了(注入验证):权威位置只取一处、卡片读 .text、点击读 .action,旧的各判一遍已删', () => {
  const code = strip(src('../client/src/main.ts'));
  const must: readonly RegExp[] = [
    /import \{[^}]*\bdecidePrompt\b[^}]*\} from '\.\/stage\/prank_target\.ts'/,
    /const authoritativeCenter = \(\): \{ x: number; y: number \} \| null => \{\s*const c = telegraphCenterOf\(handle\.store\.state,\s*handle\.store\.localPlayerId\);\s*return c === null \? null : \{ x: c\.cx, y: c\.cy \};\s*\};/,
    /const promptNow = \(\): PromptDecision => decidePrompt\(\{\s*center: authoritativeCenter\(\),\s*npcAt: \(x, y\) => nearbyNpc\(npcList, x, y\),\s*talkKey: NPC_TALK_KEY,\s*groundList,\s*bag,\s*heldItemId: lastItemId,\s*selfId: handle\.store\.localPlayerId,\s*players: handle\.store\.state\.players,\s*coarsePointer,\s*\}\);/,
    /prompt: promptNow\(\)\.text,/,
    /onPrompt: \(\) => \{ performPrompt\(promptNow\(\)\.action\); \},/,
    /const talkToNearbyNpc = \(\): boolean => \{\s*const a = promptNow\(\)\.action;\s*return a\.kind === 'talk' && performPrompt\(a\);\s*\};/,
    /const prankNow = \(\) => \{\s*const center = authoritativeCenter\(\);\s*return center === null \? null : nearestPrankTarget\(lastItemId,\s*handle\.store\.localPlayerId,\s*center\.x,\s*center\.y,\s*handle\.store\.state\.players\);\s*\};/,
    /* 说话支、整蛊支各自 `return true`:漏掉的话会落到下一支(说话落到拾取 ⇒ 一次点击发两个动作;整蛊落到 none ⇒ 返回 false,
       键盘 T 的 NPC 分支据此判「没处理」,同一次按键又被当成使用道具)。拾取 / 献祭两支的 return 由 228 / 233 / 242 钉着。 */
    /case 'talk': \{\s*const out = actionEntry\.npcTalk\(\{ npcId: a\.npcId \}\);\s*lastAction = `与「\$\{a\.npcName\}」说话[^\n]*\n\s*return true;\s*\}\s*case 'pickup':/,
    /case 'prank': \{\s*const out = actionEntry\.useItem\(\{ itemId: lastItemId,\s*targetId: a\.target\.id \}\);\s*lastAction = `整蛊「\$\{a\.target\.name\}」[^\n]*\n\s*return true;\s*\}\s*case 'none':/,
  ];
  /** 旧的「各判一遍」不许回来:卡片不许再读预测位置 `pos` 去判 NPC / 地面 / 祭坛,也不许自己拼整蛊文案。 */
  const forbidden: readonly RegExp[] = [
    /nearbyNpc\(npcList,\s*pos\b/,
    /nearestGroundItem\(groundList,\s*pos\b/,
    /nearestAltarOffering\(bag,\s*pos\b/,
    /prankHintLine\(/,
    /groundHintLine\(/,
    /offeringHintLine\(/,
    /\bnpcNear\b/,
    /onPrompt:[^\n]*talkToNearbyNpc/,
  ];
  const centerCalls = (c: string): number => (c.match(/telegraphCenterOf\(handle\.store\.state,\s*handle\.store\.localPlayerId\)/g) ?? []).length;
  const decideCalls = (c: string): number => (c.match(/\bdecidePrompt\(/g) ?? []).length;
  const detector = (c: string): boolean =>
    must.every((r) => r.test(c)) && forbidden.every((r) => !r.test(c)) && centerCalls(c) === 1 && decideCalls(c) === 1;

  ok(detector(code), 'main.ts 应当:权威位置只取一处、决策只调一处、卡片读 .text、点击读 .action、旧的各判一遍已删');
  eq(centerCalls(code), 1, '`telegraphCenterOf(handle.store.state, handle.store.localPlayerId)` 在 main.ts 里只出现一次');
  eq(decideCalls(code), 1, '`decidePrompt(` 在 main.ts 里只被调用一次');
  for (const victim of [
    'center: authoritativeCenter(),',
    'prompt: promptNow().text,',
    'performPrompt(promptNow().action)',
    'const a = promptNow().action;',
    'npcAt: (x, y) => nearbyNpc(npcList, x, y),',
    'const center = authoritativeCenter();',
  ]) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  // 注入:有人又加了一处自己取权威位置(两处各判一遍的前兆)
  ok(!detector(`${code}\nconst again = telegraphCenterOf(handle.store.state, handle.store.localPlayerId);`), '注入(第二处取权威位置)后判据必须转红');
  // 注入:卡片又自己拼了(读预测位置判说话)
  ok(!detector(code.replace('prompt: promptNow().text,', "prompt: nearbyNpc(npcList, pos.x, pos.y) === null ? promptNow().text : '',")), '注入(卡片又读预测位置 pos)后判据必须转红');
  // 注入:点击不读决策、自己先说话再拾取
  ok(!detector(code.replace('onPrompt: () => { performPrompt(promptNow().action); },', 'onPrompt: () => { if (!talkToNearbyNpc()) performPrompt(promptNow().action); },')), '注入(点击又走旧的 talkToNearbyNpc 链)后判据必须转红');
});

test('FND257-6 位置不是有限数(NaN / ±Infinity):一律当作没有权威位置,四项都判「没有」;决策自己挡,不指望判定函数替它挡', () => {
  const NONE: PromptDecision = { text: '', action: { kind: 'none' } };
  const badCenters: Pt[] = [
    { x: Number.NaN, y: 312 }, { x: 212, y: Number.NaN }, { x: Number.NaN, y: Number.NaN },
    { x: Number.POSITIVE_INFINITY, y: 312 }, { x: 212, y: Number.NEGATIVE_INFINITY },
    { x: Number.POSITIVE_INFINITY, y: Number.NEGATIVE_INFINITY },
  ];
  // 一项一个世界(其余三项都没有)。先证明世界不是空的:真位置 (212,312) 上这一项确实够得着。
  const oneEach: Array<[string, World, string]> = [
    ['说话', W({ npcs: [{ id: 'n', name: '镇长', x: 212, y: 312 }] }), 'talk'],
    ['拾取', W({ ground: [{ itemId: 119, count: 1, x: 212, y: 312 }] }), 'pickup'],
    ['献祭', W({ bag: [{ id: 734, count: 1 }] }), 'offer'],
    ['整蛊', W({ held: 222, players: [me, { id: 'evB', name: '', x: 212, y: 312 }] }), 'prank'],
  ];
  for (const [name, world, kind] of oneEach) {
    eq(decide({ x: 212, y: 312 }, world).action.kind, kind, `前提:${name}世界在真位置上确实够得着`);
    for (const bad of badCenters) eq(decide(bad, world), NONE, `${name}:center=(${bad.x},${bad.y}) ⇒ 没有`);
  }
  // 说话这一项的判定函数是注入的:一个「见谁都说有 NPC」的轻信判定,只有决策自己的护栏能挡住它(其余三项的判定函数各自带有限数护栏,
  // 它们的输出层面分不出「谁挡的」,只能靠上面的口径与 FND257-3 的「不许去问」钉着)。
  const credulous: PromptInput = { ...inputOf(null, W()), npcAt: () => ({ id: 'n', name: '镇长' }) };
  eq(decidePrompt({ ...credulous, center: { x: 212, y: 312 } }).action.kind, 'talk', '前提:同一个轻信判定在有限位置上会说话(下面的「没有」不是它本来就恒空)');
  for (const bad of badCenters) eq(decidePrompt({ ...credulous, center: bad }), NONE, `轻信的 npcAt + center=(${bad.x},${bad.y}) ⇒ 决策自己挡成「没有」`);
});

test('FND257-7 点击分派的行为:执行 main.ts 里真的 performPrompt / talkToNearbyNpc,逐项只触发自己那一个端口,一次点击不发两个动作', () => {
  const code = strip(src('../client/src/main.ts'));
  /** 摘出 `head` 起、到 2 空格缩进的 `};` 止的那一整段源码(判据执行的是 main.ts 真的文本,不是另抄一份)。 */
  const grab = (head: string): string => {
    const i = code.indexOf(head);
    ok(i >= 0 && code.indexOf(head, i + 1) < 0, `前提:main.ts 里恰有一处 ${head}`);
    const j = code.indexOf('\n  };', i);
    ok(j > i, `前提:${head} 以 2 空格缩进的 };收尾`);
    return code.slice(i, j + '\n  };'.length);
  };
  /* 去类型用仓库已有的 devDependency `typescript`(`transpileModule` 只剥类型、不做类型检查;Node 22 没有内置去类型,不新增依赖)。 */
  const js = ts.transpileModule(`${grab('const performPrompt = ')}\n${grab('const talkToNearbyNpc = ')}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  ok(js.includes('performPrompt') && !js.includes(': PromptAction'), '前提:去类型之后只剩可执行的 JS');

  type Calls = Array<[string, unknown]>;
  interface Api { performPrompt: (a: PromptAction) => boolean; talkToNearbyNpc: () => boolean; last: () => string }
  /** 桩端口:记下被调用的端口与入参。`sent=false` 时回执是「没发出去」。 */
  const make = (held: number, decision: PromptDecision, sent = true): { api: Api; calls: Calls } => {
    const calls: Calls = [];
    const status = sent ? 'ok' : 'NOT_CONNECTED';
    const actionEntry = {
      npcTalk: (i: unknown) => { calls.push(['npcTalk', i]); return { sent, status }; },
      useItem: (i: unknown) => { calls.push(['useItem', i]); return { sent, status }; },
    };
    const win = { dispatchEvent: (e: { key: string }) => { calls.push(['dispatch', e.key]); return true; } };
    class FakeKeyboardEvent {
      key: string;
      constructor(_type: string, init: { key: string }) { this.key = init.key; }
    }
    const factory = new Function('actionEntry', 'window', 'KeyboardEvent', 'GROUND_PICKUP_KEY', 'lastItemId', 'promptNow',
      `let lastAction = '';\n${js}\nreturn { performPrompt, talkToNearbyNpc, last: () => lastAction };`);
    const api = factory(actionEntry, win, FakeKeyboardEvent, GROUND_PICKUP_KEY, held, () => decision) as Api;
    return { api, calls };
  };
  const fire = (action: PromptAction, sent = true): { ret: unknown; calls: Calls; threw: string; last: string } => {
    const { api, calls } = make(222, { text: 'x', action }, sent);
    let ret: unknown;
    let threw = '';
    try { ret = api.performPrompt(action); } catch (e) { threw = (e as Error).message; }
    return { ret, calls, threw, last: api.last() };
  };

  const heap = { itemId: 119, count: 1, x: 50, y: 50 };
  const place = { offeringId: 734, bossId: 'boss_jelly_king', x: 212, y: 312 };
  const target = { id: 'evB', name: '旅人', toyId: 222, dist: 1 };
  // [名字, 动作, 唯一应触发的端口调用, 发出去之后的一行回执(null = 这一支不写回执)]
  const table: Array<[string, PromptAction, Calls, string | null]> = [
    ['说话', { kind: 'talk', npcId: 'npc_mayor', npcName: '镇长' }, [['npcTalk', { npcId: 'npc_mayor' }]], '与「镇长」说话 → 已发'],
    ['拾取', { kind: 'pickup', item: heap }, [['dispatch', GROUND_PICKUP_KEY]], null],
    ['献祭', { kind: 'offer', place }, [['useItem', { itemId: 734 }]], '献上祭品(boss_jelly_king) → 已发'],
    ['整蛊', { kind: 'prank', target }, [['useItem', { itemId: 222, targetId: 'evB' }]], '整蛊「旅人」→ 已发'],
  ];
  for (const [name, action, want, line] of table) {
    const r = fire(action);
    eq(r.threw, '', `${name}:不许抛(漏了 return 落到下一支会读到不存在的字段)`);
    eq(r.calls, want, `${name}:只触发自己那一个端口、各一次(别的支的端口调用次数都是 0)`);
    eq(r.calls.length, 1, `${name}:一次点击恰好一个动作`);
    eq(r.ret, true, `${name}:做了事 ⇒ 返回 true`);
    if (line !== null) eq(r.last, line, `${name}:发出去之后的回执行`);
  }
  eq(fire({ kind: 'none' }), { ret: false, calls: [], threw: '', last: '' }, '没有:不碰任何端口、返回 false');
  // 没发出去(未连接):回执行如实写原因,不装成「已发」
  eq(fire(table[0][1], false).last, '与「镇长」说话 ✗ NOT_CONNECTED', '说话没发出去:写明原因');
  eq(fire(table[2][1], false).last, '献上祭品(boss_jelly_king) ✗ NOT_CONNECTED', '献祭没发出去:写明原因');
  eq(fire(table[3][1], false).last, '整蛊「旅人」✗ NOT_CONNECTED', '整蛊没发出去:写明原因');

  // 键盘 T 的 NPC 分支:决策说「说话」才做;其余四种一律不碰任何端口、返回 false(让 T 回到「使用道具」)
  for (const [name, action, want] of table) {
    const { api, calls } = make(222, { text: 'x', action });
    const ret = api.talkToNearbyNpc();
    if (action.kind === 'talk') {
      eq([ret, calls], [true, want], 'T:决策是说话 ⇒ 说话、返回 true');
    } else {
      eq([ret, calls], [false, [] as Calls], `T:决策是${name} ⇒ 不碰任何端口、返回 false`);
    }
  }
  { const { api, calls } = make(222, { text: '', action: { kind: 'none' } }); eq([api.talkToNearbyNpc(), calls], [false, [] as Calls], 'T:决策是没有 ⇒ 不碰任何端口、返回 false'); }

  // 端到端:真的 decidePrompt 判出来的 { text, action } → 真的 performPrompt 触发的端口,与卡片文案说的是同一件事。
  const portOf = (calls: Calls): string => {
    if (calls.length === 0) return 'none';
    if (calls.length > 1) return 'multiple';
    const [port, arg] = calls[0];
    return port === 'npcTalk' ? 'talk' : port === 'dispatch' ? 'pickup' : (arg as { targetId?: string }).targetId !== undefined ? 'prank' : 'offer';
  };
  const mayorAndEvB = W({ npcs: [mayor], held: 222, players: [me, { id: 'evB', name: '', x: 3.5, y: 0 }] });
  const e2e: Array<[string, Pt, World]> = [
    ['说话', { x: 100, y: 101 }, W({ npcs: [{ id: 'npc_mayor', name: '镇长', x: 100, y: 100 }] })],
    ['拾取', { x: 50.5, y: 50 }, W({ ground: [heap] })],
    ['献祭', { x: 212, y: 312 }, W({ bag: [{ id: 734, count: 1 }] })],
    ['整蛊', { x: 300, y: 300 }, W({ held: 222, players: [me, { id: 'evB', name: '', x: 301, y: 300 }] })],
    ['没有', { x: 300, y: 300 }, W()],
    ['取证 A 形状·权威位置在镇长身边', { x: 2.247, y: 0 }, mayorAndEvB],
    ['取证 A 形状·换成预测位置', { x: 2.7, y: 0 }, mayorAndEvB],
  ];
  for (const [name, p, world] of e2e) {
    const d = decide(p, world);
    const r = fire(d.action);
    eq(r.threw, '', `${name}:点击不抛`);
    eq(portOf(r.calls), kindOfText(d.text), `${name}:点击触发的端口 = 卡片文案说的那件事(文案 ${JSON.stringify(d.text)})`);
    eq(portOf(r.calls), d.action.kind, `${name}:点击触发的端口 = 决策的动作`);
  }
});

test('FND257-8 谈话卡只派给原居民一次，目标变化和身份失效都有原因', () => {
  const code = src('../client/src/main.ts');
  const start = code.indexOf('const guardTouchedNpc = ');
  const stop = code.indexOf('const phoneTeaId', start);
  const port = code.indexOf('onGuardedPrompt: (offer, talk, prank)');
  const end = code.indexOf('onSelectItem:', port);
  ok(start >= 0 && stop > start && port > stop && end > port, '摘取实际使用的点击入口及守卫');
  const js = ts.transpileModule(code.slice(start, stop) + '\nconst ports = {' + code.slice(port, end) + '};',
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const make = new Function('npcPromptWelcome','performPrompt','promptNow','guardPaintedPrank','guardJellyOfferTap',
    'session','coarsePointer',js + '\nreturn ports.onGuardedPrompt;');
  const original = {}, card = { text: '和木匠说话', npcId: 'npc_carpenter', welcome: original };
  const talk = { text: card.text, action: { kind: 'talk', npcId: card.npcId, npcName: '阿榫' } };
  for (const touch of [true, false]) {
    const sent: unknown[] = [];
    let welcome: object | null = original, next: unknown = talk;
    const wrong = () => { throw Error('谈话卡不能转发给其他守卫'); };
    const guard = make(() => welcome, (a: unknown) => sent.push(a), () => next, wrong, wrong, {}, touch);
    eq(guard(null, card), true, '原身份、目标、文字相符');
    eq(sent, [talk.action], '只发给阿榫');
    next = { ...talk, action: { ...talk.action, npcId: 'npc_mayor' } };
    eq(guard(null, card), 'talk-changed', '同文换人也拦');
    next = { ...talk, text: '另一句话' };
    eq(guard(null, card), 'talk-changed', '同人改文案也拦');
    for (const kind of ['none', 'offer', 'prank', 'pickup']) {
      next = { text: '', action: { kind } };
      eq(guard(null, card), 'talk-changed', '居民走远后不改发 ' + kind);
    }
    next = talk;
    welcome = null;
    eq(guard(null, card), 'talk-sync', '暂缺居民帧');
    welcome = {};
    eq(guard(null, card), 'talk-sync', '同名换线也要等新卡');
    eq(sent.length, 1, '拒绝不发包');
  }
});

report('WS-FND-257');
