/**
 * WS-FND-231 · Boss 的客户端半边(G10 第三刀):服务端下发的 `{t:'bossAt'}` 帧,在手机屏幕上变成一只站在祭坛上的大立牌,
 * 点「攻」就打它(目标 id = `boss:<bossId>`,走既有的 `session.sendAttack`,不新增动作)。
 *
 * 服务端半边(WS-FND-230)只保证「客户端收得到站位」;224 / 225 只有服务端判据 —— 没有这一半,
 * 召唤成功后玩家屏幕上只多一条血条,没有 Boss 本体,「攻」永远只会去打最近的小怪。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 帧解析:形状对才收;一行不对整帧作废(协议漂移要在 `onDrop` 里被看见,而不是悄悄少画一只);最多 8 只(= 内容表里的 Boss 数)
 *   2 立牌计划:八个 Boss 各借一张小怪的图(图集里没有 Boss 专属图),键 = `boss:<bossId>`;内容表外的 Boss 用兜底物种,不是不画
 *   3 攻击选目标:Boss 比最近的小怪更近才打 Boss;够得着的范围与服务端 AOI 唤醒半径同一个数(32 格,含边界,按真实欧氏距离)
 *   4 真会话:位置帧到 ⇒ `onBossAt` 带着整表;空表也递给上层(Boss 退场之后据此摘立牌);坏帧不把连接判死
 *   5 `boot.ts` / `main.ts` 真的消费它们(注入验证):删掉任一接线点,判据必须转红
 *
 * ⚠️ 期望值不从被测实现取:借图物种、范围、上限、文案都是本文件里的字面量(或另一端的源码文本)。
 *
 * 运行:`tsx tests/WS-FND-231-boss-client.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  BOSS_FALLBACK_MOB,
  BOSS_TARGET_PREFIX,
  BOSS_TARGET_RANGE,
  BOSS_WIRE_MAX,
  parseBossFrame,
  pickAttackTarget,
  planBossSprites,
  type BossPlaceWire,
} from '../client/src/stage/boss_places.ts';
import { entityAtlasId } from '../client/src/stage/entity_sprites.ts';
import { cellIndexFromId } from '../client/src/stage/assembly_math.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { BOSS_LIST } from '../shared/constants/bosses.ts';
import { MOB_LIST } from '../shared/constants/mobs.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const b = (bossId: string, x: number, y: number): BossPlaceWire => ({ bossId, x, y });

test('FND231-1 帧解析:形状对才收;一行不对整帧作废;最多 8 只(= 内容表里的 Boss 数);不是位置帧 ⇒ null', () => {
  eq(
    parseBossFrame({ t: 'bossAt', items: [['boss_jelly_king', 12.5, 20.25], ['boss_sky_whale', 100, 7]] }),
    [b('boss_jelly_king', 12.5, 20.25), b('boss_sky_whale', 100, 7)],
    '好帧逐字段解出(顺序 = 服务端的 [bossId, x, y])',
  );
  eq(parseBossFrame({ t: 'bossAt', items: [] }), [], '空表是合法帧(Boss 退场之后据此摘立牌)');
  eq(parseBossFrame({ t: 'ground', items: [] }), null, '别的帧类型 ⇒ null');
  eq(parseBossFrame({ t: 'bossAt' }), null, '没有 items ⇒ null');
  eq(parseBossFrame({ t: 'bossAt', items: 'x' }), null, 'items 不是数组 ⇒ null');
  eq(parseBossFrame(null), null, 'null ⇒ null');
  eq(parseBossFrame('bossAt'), null, '字符串 ⇒ null');
  const bad: unknown[] = [
    ['boss_jelly_king', 1],              /* 少一格 */
    ['boss_jelly_king', 1, 2, 3],        /* 多一格 */
    ['', 1, 2],                          /* 空 bossId */
    [5, 1, 2],                           /* bossId 不是字符串 */
    ['boss_jelly_king', '1', 2],         /* 坐标是字符串 */
    ['boss_jelly_king', Number.NaN, 2],  /* 坐标坏数 */
    ['boss_jelly_king', 1, Infinity],
    { length: 3, 0: 'boss_jelly_king', 1: 1, 2: 2 }, /* 像数组的对象:长度恰好 3 但不是数组(不查 Array.isArray 会在解构时抛错而不是返回 null) */
    { 0: 'boss_jelly_king' },            /* 不是数组 */
  ];
  for (const row of bad) {
    eq(parseBossFrame({ t: 'bossAt', items: [['boss_sky_whale', 1, 1], row] }), null, `一行坏(${JSON.stringify(row)})⇒ 整帧 null,不是「少画一只」`);
  }
  const many = Array.from({ length: 10 }, (_, i) => [`boss_${i}`, i, 0]);
  eq(parseBossFrame({ t: 'bossAt', items: many })!.length, 8, '超过 8 只只取前 8');
  eq(BOSS_WIRE_MAX, 8, '上限是字面量 8');
  eq(BOSS_WIRE_MAX, BOSS_LIST.length, '上限 = 内容表里的 Boss 数(内容表加了第九只而这里没跟着改 ⇒ 红)');
});

test('FND231-2 立牌计划:八个 Boss 各借一张小怪的图;键 = boss:<bossId>;内容表外的 Boss 用兜底物种', () => {
  const borrow: readonly (readonly [string, string])[] = [
    ['boss_jelly_king', 'mob_slime_green'],
    ['boss_beaver_mecha', 'mob_beaver'],
    ['boss_fox_kitsune', 'mob_tanuki'],
    ['boss_crab_kraken', 'mob_crab_river'],
    ['boss_scorpion_pharaoh', 'mob_scorpion'],
    ['boss_ginger_troll', 'mob_ginger_imp'],
    ['boss_sky_whale', 'mob_sky_manta'],
    ['boss_chronos_colossus', 'mob_clock_knight'],
  ];
  eq(new Set(borrow.map(([id]) => id)), new Set(BOSS_LIST.map((x) => x.id)), '八个 Boss 一个不少一个不多(前提:这张表就是内容表里的那八只)');
  const mobIds = new Set(MOB_LIST.map((m) => m.id));
  for (const [, mob] of borrow) ok(mobIds.has(mob), `前提:借图物种 ${mob} 在小怪内容表里`);

  const plan = planBossSprites(borrow.map(([id], i) => b(id, 100 + i, 200)));
  eq(plan.map((p) => p.key), borrow.map(([id]) => `boss:${id}`), '键 = boss:<bossId>,顺序与输入一致');
  eq(plan.map((p) => p.atlasCell), borrow.map(([, mob]) => cellIndexFromId(entityAtlasId('mob', mob, ''))), '每个 Boss 用自己借的那只小怪的图集格');
  for (const p of plan) ok(p.atlasCell >= 0, `${p.key} 的图集格有效(实得 ${p.atlasCell})`);
  eq(plan.map((p) => [p.x, p.y]), borrow.map((_, i) => [100 + i, 200]), '计划保留线上坐标(摆位时再 +0.5)');

  eq(BOSS_FALLBACK_MOB, 'mob_slime_green', '兜底物种是绿史莱姆');
  const unknown = planBossSprites([b('boss_not_in_table', 5, 6)])[0]!;
  eq(unknown.atlasCell, cellIndexFromId(entityAtlasId('mob', 'mob_slime_green', '')), '内容表外的 Boss ⇒ 用兜底物种的图(画一只史莱姆,而不是不画)');
  eq(unknown.key, 'boss:boss_not_in_table', '兜底的也有自己的键');
  eq(planBossSprites([]), [], '空表 ⇒ 空计划');
  eq(
    planBossSprites([b('boss_sky_whale', 1, 1)])[0]!.key,
    planBossSprites([b('boss_jelly_king', 9, 9), b('boss_sky_whale', 1, 1)])[1]!.key,
    '键只取决于 bossId:另一只 Boss 退场不会让这一只的立牌换手',
  );
  eq(
    planBossSprites([b('boss_sky_whale', 1, 1)])[0]!.key,
    planBossSprites([b('boss_sky_whale', 50, 60)])[0]!.key,
    '同一只 Boss 走动不改键(立牌原地移动,不是销毁重建)',
  );
});

test('FND231-3 攻击选目标:Boss 比最近的小怪更近才打 Boss;32 格含边界、按真实欧氏距离;与服务端 AOI 半径互锁', () => {
  const aoi = /export const AOI_WAKE_DISTANCE = (\d+);/.exec(src('../server/src/mobs/aoi.ts'));
  ok(aoi !== null, '前提:服务端源码里能读到 AOI_WAKE_DISTANCE');
  eq(Number(aoi![1]), BOSS_TARGET_RANGE, '客户端的 Boss 选取范围 = 服务端 AOI 唤醒半径(不一致 ⇒ 选了服务端必拒的 Boss,或漏掉能打的)');
  eq(BOSS_TARGET_RANGE, 32, '范围是字面量 32');
  const ws = src('../server/src/sim/world_sim.ts');
  ok(ws.includes("targetId.startsWith('boss:')"), '前提:服务端 `bossTargetOf` 认 boss: 前缀');
  eq(BOSS_TARGET_PREFIX, 'boss:', '目标 id 前缀与服务端同一个字面量');

  const from = { x: 10, y: 10 };
  const jelly = (x: number, y: number): BossPlaceWire => b('boss_jelly_king', x, y);
  const sheep = (d: number) => ({ id: 'mob_sheep#1', d });
  eq(pickAttackTarget(sheep(3), [jelly(20, 10)], from), { id: 'mob_sheep#1', d: 3, boss: false }, '小怪 3 格、Boss 10 格 ⇒ 打小怪');
  eq(pickAttackTarget(sheep(12), [jelly(20, 10)], from), { id: 'boss:boss_jelly_king', d: 10, boss: true }, '小怪 12 格、Boss 10 格 ⇒ 打 Boss,目标 id = boss:<bossId>');
  eq(pickAttackTarget(sheep(10), [jelly(20, 10)], from)?.id, 'mob_sheep#1', '一样近 ⇒ 打小怪(平局不抢)');
  eq(pickAttackTarget(null, [jelly(20, 10)], from)?.id, 'boss:boss_jelly_king', '附近没有小怪 ⇒ 打 Boss');
  eq(pickAttackTarget(null, [], from), null, '什么都没有 ⇒ null');
  eq(pickAttackTarget(sheep(3), [], from), { id: 'mob_sheep#1', d: 3, boss: false }, '有小怪、没有 Boss ⇒ 打小怪');
  eq(pickAttackTarget(sheep(3), [jelly(42.01, 10)], from), { id: 'mob_sheep#1', d: 3, boss: false }, 'Boss 在 32.01 格外(够不着)⇒ 照旧打小怪,不是什么都不打');
  eq(pickAttackTarget(null, [jelly(42, 10)], from)?.id, 'boss:boss_jelly_king', '恰好 32 格 ⇒ 够得着(含边界)');
  eq(pickAttackTarget(null, [jelly(42.01, 10)], from), null, '32.01 格 ⇒ 够不着(不选服务端必拒的目标)');
  eq(pickAttackTarget(null, [jelly(10, 42)], from)?.id, 'boss:boss_jelly_king', '正南 32 格 ⇒ 够得着(只比 x 会判错)');
  eq(pickAttackTarget(null, [jelly(32, 32)], from)?.id, 'boss:boss_jelly_king', '斜着 (22,22) = 31.1 格 ⇒ 够得着(按曼哈顿距离 44 会误拒)');
  eq(pickAttackTarget(null, [jelly(34, 34)], from), null, '斜着 (24,24) = 33.9 格 ⇒ 够不着(按棋盘距离 24 会误放行)');
  eq(
    pickAttackTarget(null, [b('boss_sky_whale', 30, 10), b('boss_jelly_king', 15, 10)], from)?.id,
    'boss:boss_jelly_king',
    '两只 Boss:取近的,与列表顺序无关',
  );
  eq(
    pickAttackTarget(null, [b('boss_sky_whale', 15, 10), b('boss_jelly_king', 5, 10)], from)?.id,
    'boss:boss_sky_whale',
    '两只一样近 ⇒ 取先出现的',
  );
  eq(pickAttackTarget(sheep(3), [jelly(11, 10)], { x: Number.NaN, y: 10 }), { id: 'mob_sheep#1', d: 3, boss: false }, '玩家位置是坏数 ⇒ 不猜 Boss,照旧打小怪');
  eq(pickAttackTarget(null, [jelly(11, 10)], { x: 10, y: Infinity }), null, '玩家位置无穷且没有小怪 ⇒ null');
  eq(pickAttackTarget(sheep(3), [jelly(11, 10)], from, Infinity)?.id, 'mob_sheep#1', '范围不是有限数 ⇒ 不猜 Boss');
});

const enc = new TextEncoder();
function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}

/** 起一个握手完成的会话(假 socket,与 WS-FND-228 同一手法);返回「往里灌一帧下行文本」的函数。 */
function liveSession(events: { onBossAt?: (items: BossPlaceWire[]) => void; onDrop?: (r: string) => void }) {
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
    url: 'ws://fnd231/', makeSocket: () => sock as unknown as WebSocketLike,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: { onFrame: () => { /* 实体快照不在这里测 */ }, ...events },
  });
  fire('open', {});
  const send = (obj: unknown): void => fire('message', { data: asFrame(enc.encode(JSON.stringify(obj))) });
  send({ t: 'welcome', playerId: 'p1', roomId: 'r231', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd231' });
  return { s, send };
}

test('FND231-4 真会话:位置帧到 ⇒ onBossAt 带整表;空表也递给上层;坏帧留痕但不把连接判死', () => {
  const seen: BossPlaceWire[][] = [];
  const drops: string[] = [];
  const { s, send } = liveSession({ onBossAt: (items) => seen.push(items), onDrop: (r) => drops.push(r) });
  eq(s.state, 'live', '握手完成 ⇒ live');
  eq(s.bossFrames, 0, '前提:还没收到过位置帧');

  send({ t: 'bossAt', items: [['boss_jelly_king', 12.5, 20.25]] });
  eq(seen, [[b('boss_jelly_king', 12.5, 20.25)]], '好帧 ⇒ onBossAt 带着整表');
  eq(s.bossFrames, 1, '计数 +1(可拉的读数)');
  eq(s.lastBossError, null, '好帧不写错误');

  send({ t: 'bossAt', items: [] });
  eq(seen.length, 2, '空表帧也递给上层');
  eq(seen[1], [], '空表 = 场上没有 Boss 了(上层据此摘立牌)');
  eq(s.bossFrames, 2, '计数 = 2');

  send({ t: 'bossAt', items: [['', 1, 1]] });
  eq(seen.length, 2, '坏帧不进 onBossAt(旧表保持原样,而不是画出一半)');
  eq(s.bossFrames, 2, '坏帧不计入已落地帧数');
  ok(s.lastBossError !== null, 'lastBossError 记下原因(可拉的证据)');
  eq(drops.length, 1, '坏帧走 onDrop 留痕');
  ok(drops[0]!.includes('Boss 位置帧解码失败'), `onDrop 的原因点明是 Boss 位置帧(实得:${drops[0]})`);
  eq(s.state, 'live', '坏帧不许把连接判死');

  send({ t: 'bossAt', items: [['boss_sky_whale', 3, 4]] });
  eq(seen.length, 3, '坏帧之后好帧照常');
  eq(s.lastBossError, null, '好帧清掉上一次的错误');
});

test('FND231-5 boot.ts 真的消费它(注入验证):删掉任一接线点,判据必须转红', () => {
  const code = strip(src('../client/src/three/boot.ts'));
  const must: readonly RegExp[] = [
    /import \{[^}]*planBossSprites[^}]*\} from '\.\.\/stage\/boss_places\.ts'/,
    /planBossSprites\(\s*bossList\s*\)/,
    /bossList = \[\.\.\.list\]/,
    /sp\.position\.set\(\s*b\.x \+ 0\.5,\s*b\.y \+ 0\.5,\s*bz\s*\)/,
    /bossSprites\.delete\(/,
    /bossSprites\.clear\(\)/,
    /setBossPlaces:\s*\(items\)\s*=>\s*\{\s*setBossPlaces\(items\);\s*\}/,
    /refreshBossSprites\(\);\s*refreshNpcSprites\(\);\s*refreshGroundSprites\(\);\s*\}\);/,
    /function refreshBossSprites\(\): void \{\s*if \(!propAtlasReady \|\| propAtlasImg === null\) return;/,
    /seen\.add\(b\.key\);/,
    /propMaterialOf\(propAtlasImg, b\.atlasCell\)/,
    /sp\.center\.set\(SPRITE_CENTER_X, SPRITE_CENTER_Y\);\s*sp\.name = b\.key;/,
    /sp\.scale\.set\(BOSS_SPRITE_WORLD, BOSS_SPRITE_WORLD, 1\)/,
    /scene\.add\(sp\);\s*bossSprites\.set\(b\.key, sp\);/,
    /const bz = zAt\.get\(`\$\{Math\.floor\(b\.x\)\},\$\{Math\.floor\(b\.y\)\}`\) \?\? 0;/,
    /if \(seen\.has\(key\)\) continue;\s*scene\.remove\(sp\);\s*bossSprites\.delete\(key\);/,
    /bossList = \[\.\.\.list\];\s*refreshBossSprites\(\);/,
    /for \(const sp of bossSprites\.values\(\)\) scene\.remove\(sp\);\s*bossSprites\.clear\(\);/,
    /bossCount: bossList\.length,\s*bossSpriteAt:/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'boot.ts 应当:算计划、记目标表、摆位 +0.5、删立牌时清记录、销毁时清空、暴露句柄、图集就绪后补立牌');
  for (const victim of ['planBossSprites(bossList)', 'bossList = [...list]', 'sp.position.set(b.x + 0.5, b.y + 0.5, bz)', 'bossSprites.delete(', 'bossSprites.clear()', 'setBossPlaces(items);']) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!detector(code.replace(/refreshBossSprites\(\);(\s*refreshNpcSprites\(\);)/, '$1')), '注入(图集就绪后不补 Boss 立牌)后判据必须转红');
  ok(!detector(code.replace('b.y + 0.5, bz', 'b.x + 0.5, bz')), '注入(立牌的 y 写成 x)后判据必须转红');
  ok(!detector(code.replace('b.x + 0.5, b.y', 'b.x, b.y')), '注入(立牌漏加格心偏移)后判据必须转红');
  const mult = /const BOSS_SPRITE_WORLD = SPRITE_CELL_WORLD \* ([0-9.]+);/.exec(code);
  ok(mult !== null, '前提:源码里能读到 BOSS_SPRITE_WORLD');
  ok(Number(mult![1]) > 2.0 && Number(mult![1]) <= 6, `Boss 比小怪大(倍数 > 2.0 且 ≤ 6 个格宽,实得 ${mult![1]};小怪立牌是 2.0)`);
});

test('FND231-6 main.ts 真的消费它(注入验证):收帧 → 交给 boot → 点「攻」选到 Boss;删掉任一接线点,判据必须转红', () => {
  const code = strip(src('../client/src/main.ts'));
  const must: readonly RegExp[] = [
    /import \{[^}]*pickAttackTarget[^}]*\} from '\.\/stage\/boss_places\.ts'/,
    /onBossAt:\s*\(items\)\s*=>\s*\{\s*bossList = items;\s*handle\.setBossPlaces\(items\);\s*if \(bossHudPick !== null\) readPreferredBossHud\(\);\s*\}/,
    /const target = pickAttackTarget\(w,\s*bossList,\s*predictor\.pos\);\s*if \(target === null\) \{ lastHit = '附近没有怪'; return; \}/,
    /session\.sendAttack\(\{ mobId: target\.id \}\);/,
    /lastHit = describeAttackSent\(source,\s*target\.id,\s*target\.d\);/,
  ];
  const detector = (c: string): boolean => must.every((r) => r.test(c));
  ok(detector(code), 'main.ts 应当:收帧记表并交给 boot、攻击先在小怪与 Boss 里选目标、发出的是选中的目标 id');
  for (const victim of ['bossList = items;', 'handle.setBossPlaces(items);', 'pickAttackTarget(w, bossList, predictor.pos)', 'session.sendAttack({ mobId: target.id });']) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!detector(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!detector(code.replace('session.sendAttack({ mobId: target.id });', 'session.sendAttack({ mobId: w.id });')), '注入(发出去的还是最近小怪的 id)后判据必须转红');
});

report('WS-FND-231');
