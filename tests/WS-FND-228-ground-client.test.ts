/**
 * WS-FND-228 · 地面掉落物的客户端半边(G13):服务端下发的 `{t:'ground'}` 帧,在手机屏幕上变成地上的立牌,
 * 走到 2 格内还有一句「按 F 拾取 / 点这里拾取」的提示(点提示卡就是拾取)。
 *
 * 服务端半边(WS-FND-227)只保证「客户端收得到」;真浏览器取证证明过:没有这一半,地上 3 件和拾完 0 件在屏幕上
 * 一个像素都没差,玩家既不知道有东西,也不知道要走近去捡。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 帧解析:形状对的才收;一行不对整帧作废(协议漂移要在 `onDrop` 里被看见,而不是悄悄少画几件);最多 64 堆
 *   2 立牌计划:物品号 → 图集格(图集里没有图的 751..753 用储物箱 513 兜底,不是不画);同一点同一物品的两堆键不撞
 *   3 拾取提示:够得着的最近一堆(2 格含边界,与服务端 `PICKUP_RADIUS` 同一个数);提示文案分键盘 / 触屏
 *   4 真会话:地面帧到 ⇒ `onGround` 带着整表;空表帧也递给上层(捡走之后据此摘立牌);坏帧不把连接判死
 *   5 `boot.ts` / `main.ts` 真的消费它们(注入验证):删掉任一接线点,判据必须转红
 *
 * ⚠️ 期望值不从被测实现取:图集格号、半径、上限、文案都是本文件里的字面量(或另一端的源码文本)。
 *
 * 运行:`tsx tests/WS-FND-228-ground-client.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  GROUND_FALLBACK_ITEM_ID,
  GROUND_PICKUP_KEY,
  GROUND_PICKUP_RADIUS_CELLS,
  GROUND_WIRE_MAX,
  groundHintLine,
  nearestGroundItem,
  parseGroundFrame,
  planGroundSprites,
  type GroundItemWire,
} from '../client/src/stage/ground_items.ts';
import { decidePrompt, type PromptInput } from '../client/src/stage/prank_target.ts';
import { ACTION_KEYS } from '../client/src/net/action_target.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const g = (itemId: number, count: number, x: number, y: number): GroundItemWire => ({ itemId, count, x, y });

test('FND228-1 帧解析:形状对才收;一行不对整帧作废;最多 64 堆;不是地面帧 ⇒ null', () => {
  eq(
    parseGroundFrame({ t: 'ground', items: [[119, 2, 10.5, 20.25], [701, 1, 11, 21]] }),
    [g(119, 2, 10.5, 20.25), g(701, 1, 11, 21)],
    '好帧逐字段解出(顺序 = 服务端的 [物品号, 件数, x, y])',
  );
  eq(parseGroundFrame({ t: 'ground', items: [] }), [], '空表是合法帧(捡走之后据此摘立牌)');
  eq(parseGroundFrame({ t: 'inventory', items: [] }), null, '别的帧类型 ⇒ null');
  eq(parseGroundFrame({ t: 'ground' }), null, '没有 items ⇒ null');
  eq(parseGroundFrame({ t: 'ground', items: 'x' }), null, 'items 不是数组 ⇒ null');
  eq(parseGroundFrame(null), null, 'null ⇒ null');
  eq(parseGroundFrame('ground'), null, '字符串 ⇒ null');
  const bad: unknown[] = [
    [119, 2, 10, 20, 99],     /* 多一格 */
    [119, 2, 10],             /* 少一格 */
    [0, 1, 1, 1],             /* 物品号 0 */
    [-1, 1, 1, 1],            /* AI 占位号 */
    [1.5, 1, 1, 1],           /* 物品号不是整数 */
    [119, 0, 1, 1],           /* 件数 0 */
    [119, 1.5, 1, 1],         /* 件数不是整数 */
    [119, 1, Number.NaN, 1],  /* 坐标坏数 */
    [119, 1, 1, Infinity],
    ['119', 1, 1, 1],         /* 字符串物品号 */
    { 0: 119 },               /* 不是数组 */
  ];
  for (const row of bad) {
    eq(parseGroundFrame({ t: 'ground', items: [[119, 1, 1, 1], row] }), null, `一行坏(${JSON.stringify(row)})⇒ 整帧 null,不是「少画一件」`);
  }
  const many = Array.from({ length: 70 }, (_, i) => [119, 1, i, 0]);
  eq(parseGroundFrame({ t: 'ground', items: many })!.length, 64, '超过 64 堆只取前 64(渲染预算)');
  eq(GROUND_WIRE_MAX, 64, '上限是字面量 64');
  const room = src('../server/src/net/room.ts');
  const m = /static readonly GROUND_FRAME_MAX = (\d+);/.exec(room);
  ok(m !== null, '前提:服务端源码里能读到 GROUND_FRAME_MAX');
  eq(Number(m![1]), GROUND_WIRE_MAX, '客户端上限 = 服务端单帧上限(不一致 ⇒ 服务端发的客户端要丢)');
});

test('FND228-2 立牌计划:图集有图的用自己的格,没图的(751..753)用储物箱兜底;同点同物品两堆键不撞', () => {
  const plan = planGroundSprites([g(119, 2, 10.5, 20.25), g(701, 1, 11, 21), g(751, 1, 12, 22)]);
  eq(plan.map((p) => p.atlasCell), [18, 275, 220], '119 → 18、701 → 275、751 没图 → 513 的格 220');
  eq(GROUND_FALLBACK_ITEM_ID, 513, '兜底图标是 513 分类图标储物箱');
  eq(plan.map((p) => [p.itemId, p.count, p.x, p.y]), [[119, 2, 10.5, 20.25], [701, 1, 11, 21], [751, 1, 12, 22]], '计划保留物品号 / 件数 / 线上坐标(摆位时再 +0.5)');
  const dup = planGroundSprites([g(119, 1, 5, 5), g(119, 1, 5, 5), g(119, 1, 5, 5), g(701, 1, 5, 5)]);
  eq(new Set(dup.map((p) => p.key)).size, 4, '同点同物品的三堆 + 一堆别的:四个键互不相同');
  eq(planGroundSprites([g(119, 1, 5, 5), g(119, 1, 5, 5)]).map((p) => p.key), [dup[0]!.key, dup[1]!.key], '键只取决于内容与出现的先后(同样的输入 ⇒ 同样的键,立牌才不会每帧重建)');
  eq(planGroundSprites([]), [], '空表 ⇒ 空计划');
  /* 立牌的材质只在「建」的时候定:键若不含物品号,同一点上先捡走 119 后,留下的 701 会沿用 119 的旧立牌(画成另一件东西)。 */
  const both = planGroundSprites([g(119, 1, 5, 5), g(701, 1, 5, 5)]);
  const alone = planGroundSprites([g(701, 1, 5, 5)]);
  ok(both[0]!.key !== both[1]!.key, '同点两种物品:键不同');
  eq(alone[0]!.key, both[1]!.key, '同点的 119 被捡走后,701 的键不变(键含物品号 ⇒ 不会沿用 119 的立牌)');
  /* 图集第 0 格是真有图的(物品 101):「格号 > 0 才算有图」会把它错当成没图、画成储物箱。 */
  eq(planGroundSprites([g(101, 1, 1, 1)])[0]!.atlasCell, 0, '101 在图集第 0 格 ⇒ 用自己的图(不是兜底的储物箱)');
  /* 同一种东西落在两处:捡走第一堆后,第二堆的立牌不换手(键含坐标;只靠「第 n 堆」会让它变成第 0 堆的键)。 */
  const twoSpots = planGroundSprites([g(119, 1, 5, 5), g(119, 1, 6, 5)]);
  eq(planGroundSprites([g(119, 1, 6, 5)])[0]!.key, twoSpots[1]!.key, '捡走 (5,5) 的 119 后,(6,5) 那堆的键不变');
});

test('FND228-3 拾取提示:够得着的最近一堆(2 格含边界);文案分键盘 / 触屏', () => {
  eq(GROUND_PICKUP_RADIUS_CELLS, 2, '拾取半径是字面量 2');
  const mat = src('../server/src/net/actions/material.ts');
  const m = /const PICKUP_RADIUS = (\d+);/.exec(mat);
  ok(m !== null, '前提:服务端源码里能读到 PICKUP_RADIUS');
  eq(Number(m![1]), GROUND_PICKUP_RADIUS_CELLS, '客户端提示半径 = 服务端拾取半径(不一致 ⇒ 提示说能捡、按下去被拒)');

  const list = [g(119, 1, 12, 10), g(701, 1, 11, 10), g(162, 1, 10, 12.01)];
  eq(nearestGroundItem(list, 10, 10)?.itemId, 701, '最近的是 701(1 格),不是列表里的第一个');
  eq(nearestGroundItem([g(119, 1, 12, 10)], 10, 10)?.itemId, 119, '恰好 2 格 ⇒ 够得着(含边界)');
  eq(nearestGroundItem([g(119, 1, 12.01, 10)], 10, 10), null, '2.01 格 ⇒ 够不着');
  eq(nearestGroundItem([g(119, 1, 10, 12)], 10, 10)?.itemId, 119, '正南 2 格 ⇒ 够得着(只比 x 会判错)');
  eq(nearestGroundItem([g(119, 1, 11.5, 11.5)], 10, 10), null, '斜着 (1.5,1.5) = 2.12 格 ⇒ 够不着(按棋盘距离 1.5 判会误放行)');
  eq(nearestGroundItem([g(119, 1, 11.4, 11.4)], 10, 10)?.itemId, 119, '斜着 (1.4,1.4) = 1.98 格 ⇒ 够得着(按曼哈顿距离 2.8 会判错)');
  eq(nearestGroundItem([], 10, 10), null, '空表 ⇒ null');
  eq(nearestGroundItem([g(119, 1, 11, 10), g(701, 1, 9, 10)], 10, 10)?.itemId, 119, '两堆一样近 ⇒ 取先出现的(提示与拾取才不会来回跳)');
  eq(nearestGroundItem(list, Number.NaN, 10), null, '玩家位置是坏数 ⇒ null(不猜)');
  eq(nearestGroundItem(list, 10, Infinity), null, '玩家位置无穷 ⇒ null');
  eq(nearestGroundItem(list, 10, 10, Infinity), null, '半径不是有限数 ⇒ null');

  eq(groundHintLine(null, false), '', '附近没有东西 ⇒ 空串(提示卡不显示)');
  eq(groundHintLine(g(119, 1, 0, 0), false), '按 F 拾取「云朵棉花」', '键盘:按 F');
  eq(groundHintLine(g(119, 1, 0, 0), true), '点这里拾取「云朵棉花」', '触屏:点提示卡');
  eq(groundHintLine(g(701, 3, 0, 0), false), '按 F 拾取「鲜嫩野味肉块」×3', '一堆多件时带件数');
  eq(groundHintLine(g(999999, 1, 0, 0), false), '按 F 拾取「物品 999999」', '内容表里没有的物品号 ⇒ 如实写号,不编名字');
  eq(GROUND_PICKUP_KEY, 'f', '提示的键是 f');
  eq(ACTION_KEYS[GROUND_PICKUP_KEY]?.action, 'PICKUP_ITEM', '键位表里 f 真的是拾取(不一致 ⇒ 提示说按 F、按下去是别的)');
});

const enc = new TextEncoder();
function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}

/** 起一个握手完成的会话(假 socket,与 WS-FND-188 同一手法);返回「往里灌一帧下行文本」的函数。 */
function liveSession(events: { onGround?: (items: GroundItemWire[]) => void; onDrop?: (r: string) => void }) {
  const handlers = new Map<string, ((ev: unknown) => void)[]>();
  const sock = {
    binaryType: 'blob',
    readyState: 1,
    send(): void { /* 上行这里不测 */ },
    close(): void { sock.readyState = 3; },
    addEventListener(t: string, fn: (ev: never) => void): void {
      if (!handlers.has(t)) handlers.set(t, []);
      handlers.get(t)?.push(fn as (ev: unknown) => void);
    },
  };
  const fire = (t: string, ev: unknown): void => {
    let payload = ev;
    if (t === 'message') {
      const d = (ev as { data?: unknown }).data;
      payload = { data: sock.binaryType === 'arraybuffer' ? d : new Blob([d as ArrayBuffer]) };
    }
    for (const h of handlers.get(t) ?? []) h(payload);
  };
  const s = createSession({
    url: 'ws://fnd228/', makeSocket: () => sock as unknown as WebSocketLike,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: { onFrame: () => { /* 实体快照不在这里测 */ }, ...events },
  });
  fire('open', {});
  const send = (obj: unknown): void => fire('message', { data: asFrame(enc.encode(JSON.stringify(obj))) });
  send({ t: 'welcome', playerId: 'p1', roomId: 'r228', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd228' });
  return { s, send };
}

test('FND228-4 真会话:地面帧到 ⇒ onGround 带整表;空表也递给上层;坏帧留痕但不把连接判死', () => {
  const seen: GroundItemWire[][] = [];
  const drops: string[] = [];
  const { s, send } = liveSession({ onGround: (items) => seen.push(items), onDrop: (r) => drops.push(r) });
  eq(s.state, 'live', '握手完成 ⇒ live');
  eq(s.groundFrames, 0, '前提:还没收到过地面帧');

  send({ t: 'ground', items: [[119, 2, 10.5, 20.25]] });
  eq(seen, [[g(119, 2, 10.5, 20.25)]], '好帧 ⇒ onGround 带着整表');
  eq(s.groundFrames, 1, '计数 +1(可拉的读数)');
  eq(s.lastGroundError, null, '好帧不写错误');

  send({ t: 'ground', items: [] });
  eq(seen.length, 2, '空表帧也递给上层');
  eq(seen[1], [], '空表 = 地上没东西了(上层据此摘立牌)');
  eq(s.groundFrames, 2, '计数 = 2');

  send({ t: 'ground', items: [[119, 0, 1, 1]] });
  eq(seen.length, 2, '坏帧不进 onGround(旧表保持原样,而不是画出一半)');
  eq(s.groundFrames, 2, '坏帧不计入已落地帧数');
  ok(s.lastGroundError !== null, 'lastGroundError 记下原因(可拉的证据)');
  eq(drops.length, 1, '坏帧走 onDrop 留痕');
  ok(drops[0]!.includes('地面'), `onDrop 的原因点明是地面帧(实得:${drops[0]})`);
  eq(s.state, 'live', '坏帧不许把连接判死');

  send({ t: 'ground', items: [[701, 1, 3, 4]] });
  eq(seen.length, 3, '坏帧之后好帧照常');
  eq(s.lastGroundError, null, '好帧清掉上一次的错误');
});

test('FND228-5 boot.ts 真的消费它(注入验证):删掉任一接线点,判据必须转红', () => {
  const code = strip(src('../client/src/three/boot.ts'));
  const must: readonly RegExp[] = [
    /import \{[^}]*planGroundSprites[^}]*\} from '\.\.\/stage\/ground_items\.ts'/,
    /planGroundSprites\(\s*groundList\s*\)/,
    /groundList = \[\.\.\.list\]/,
    /sp\.position\.set\(\s*g\.x \+ 0\.5,\s*g\.y \+ 0\.5,\s*gz\s*\)/,
    /groundSprites\.delete\(/,
    /groundSprites\.clear\(\)/,
    /setGroundItems:\s*\(items\)\s*=>\s*\{\s*setGroundItems\(items\);\s*\}/,
    /refreshNpcSprites\(\);\s*refreshGroundSprites\(\);\s*\}\);/,
    /function refreshGroundSprites\(\): void \{\s*if \(!propAtlasReady \|\| propAtlasImg === null\) return;/,
    /seen\.add\(g\.key\);/,
    /propMaterialOf\(propAtlasImg, g\.atlasCell\)/,
    /sp\.center\.set\(SPRITE_CENTER_X, SPRITE_CENTER_Y\);\s*sp\.name = `ground_\$\{g\.key\}`;/,
    /sp\.scale\.set\(GROUND_SPRITE_WORLD, GROUND_SPRITE_WORLD, 1\)/,
    /scene\.add\(sp\);\s*groundSprites\.set\(g\.key, sp\);/,
    /const gz = zAt\.get\(`\$\{Math\.floor\(g\.x\)\},\$\{Math\.floor\(g\.y\)\}`\) \?\? 0;/,
    /if \(seen\.has\(key\)\) continue;\s*scene\.remove\(sp\);\s*groundSprites\.delete\(key\);/,
    /groundList = \[\.\.\.list\];\s*refreshGroundSprites\(\);/,
    /for \(const sp of groundSprites\.values\(\)\) scene\.remove\(sp\);\s*groundSprites\.clear\(\);/,
    /groundCount: groundList\.length,\s*groundSpriteAt:/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'boot.ts 应当:算计划、记目标表、摆位 +0.5、删立牌时清记录、销毁时清空、暴露句柄、图集就绪后补立牌');
  for (const victim of ['planGroundSprites(groundList)', 'groundList = [...list]', 'sp.position.set(g.x + 0.5, g.y + 0.5, gz)', 'groundSprites.delete(', 'groundSprites.clear()', 'setGroundItems(items);']) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!detector(code.replace(/(refreshNpcSprites\(\);)\s*refreshGroundSprites\(\);/, '$1')), '注入(图集就绪后不补地面立牌)后判据必须转红');
  ok(!detector(code.replace('g.y + 0.5, gz', 'g.x + 0.5, gz')), '注入(立牌的 y 写成 x)后判据必须转红');
  ok(!detector(code.replace('g.x + 0.5, g.y', 'g.x, g.y')), '注入(立牌漏加格心偏移)后判据必须转红');
  const mult = /const GROUND_SPRITE_WORLD = SPRITE_CELL_WORLD \* ([0-9.]+);/.exec(code);
  ok(mult !== null, '前提:源码里能读到 GROUND_SPRITE_WORLD');
  ok(Number(mult![1]) >= 0.3 && Number(mult![1]) <= 1.2, `地上的东西比角色小(倍数 0.3..1.2 个格宽,实得 ${mult![1]};角色立牌是 2.0)`);
});

test('FND228-6 main.ts 真的消费它(注入验证):收帧 → 交给 boot → 提示卡读 .text → 点提示卡发 .action 拾取;删掉任一接线点,判据必须转红;先说话再拾取改钉行为', () => {
  const code = strip(src('../client/src/main.ts'));
  const must: readonly RegExp[] = [
    /import \{[^}]*\bGROUND_PICKUP_KEY\b[^}]*\} from '\.\/stage\/ground_items\.ts'/,
    /onGround:\s*\(items\)\s*=>\s*\{\s*groundList = items;\s*handle\.setGroundItems\(items\);\s*\}/,
    /npcAt: \(x, y\) => nearbyNpc\(npcList, x, y\),\s*talkKey: NPC_TALK_KEY,\s*groundList,\s*bag,/,
    /prompt: promptNow\(\)\.text,/,
    /onPrompt:\s*\(\)\s*=>\s*\{\s*performPrompt\(promptNow\(\)\.action\);\s*\}/,
    /case 'pickup':\s*window\.dispatchEvent\(new KeyboardEvent\('keydown',\s*\{\s*key:\s*GROUND_PICKUP_KEY,[^}]*\}\)\);\s*return true;/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'main.ts 应当:收帧记表并交给 boot、把表交给决策、HUD 提示读 .text、点提示卡发 .action 并派发拾取键');
  for (const victim of ['groundList = items;', 'handle.setGroundItems(items);', 'prompt: promptNow().text,', "case 'pickup':", 'performPrompt(promptNow().action)', 'key: GROUND_PICKUP_KEY']) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  const noList = code.replace(/(talkKey: NPC_TALK_KEY,\s*)groundList,/, '$1groundList: [],');
  ok(noList !== code && !detector(noList), '注入(地面表不交给决策 ⇒ 永远没有拾取提示)后判据必须转红');

  // 顺序原先钉在 main.ts 的 `!talkToNearbyNpc() && !pickUpNearbyGround()` 链与提示卡的 `||` 链上;现在住在 decidePrompt 里 ⇒ 改钉行为
  const heap = { itemId: 119, count: 1, x: 50, y: 50 };
  const at: PromptInput = {
    center: { x: 50.5, y: 50 }, npcAt: () => null, talkKey: 't', groundList: [heap], bag: [],
    heldItemId: 0, selfId: 'me', players: [], coarsePointer: true,
  };
  eq(decidePrompt(at).text, '点这里拾取「云朵棉花」', '脚下有一堆 ⇒ 拾取文案');
  eq(decidePrompt(at).action, { kind: 'pickup', item: heap }, '拾取动作带的就是那一堆');
  eq(decidePrompt({ ...at, npcAt: () => ({ id: 'npc_mayor', name: '镇长' }) }).action.kind, 'talk', '身边再有 NPC ⇒ 先说话(点提示卡不先让位给说话就红)');
  eq(decidePrompt({ ...at, center: { x: 52, y: 50 } }).action.kind, 'pickup', '恰在 2 格(含边界)⇒ 拾取');
  eq(decidePrompt({ ...at, center: { x: 52.001, y: 50 } }).action.kind, 'none', '刚过 2 格 ⇒ 没有');
  eq(decidePrompt({ ...at, coarsePointer: false }).text, '按 F 拾取「云朵棉花」', '键盘文案');
});

report('WS-FND-228');
