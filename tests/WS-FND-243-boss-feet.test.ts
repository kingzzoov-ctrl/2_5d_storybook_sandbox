/**
 * WS-FND-243 · Boss 立牌「踩在地上」:脚底阴影 + 步态(G10 收尾)。
 *
 * 修前:Boss 立牌(WS-FND-231)只是 `scene.add` 出来的一张纸 —— 没有脚底阴影、没有步态,
 * 与小怪 / 居民(WS-FND-214 / 223)并排站着时像贴在地上。
 *
 * 守的是:
 *   1 阴影半径随立牌宽度走。小怪那条 `contactShadowRadius` 封顶在 0.9 格:Boss(宽 ≈ 5.5 格)走那条路,
 *     阴影会缩成脚下一个小点,所以 Boss 用自己的取值函数(同一个阴影层、同一次登记,只换半径),
 *     而且 ≤ 小怪量级的立牌取值与小怪**逐点相等**(不改既有观感);
 *   2 弹跳按立牌宽度放大,占宽比例与小怪一致(0.1 格的绝对弹高对 Boss 只有 2px,看不出来);
 *   3 步态走真实的 `spriteFx` 层:Boss 走路有摇摆 / 弹跳、停下回原位、不污染图集共享材质、
 *     与其他立牌的状态互不串用(键自成一族);
 *   4 `boot.ts` 的接线(源码文本见证 + 注入验证):每帧在 `endSpriteFx` 里朝下行目标滑行,
 *     滑过的位置同时喂给立牌、步态与阴影,阴影落在地面高度而不跟着弹起来;
 *     旧注释「刻意不进 spriteFx / contactShadows」已与现实不符,必须改正。
 * 渲染效果本身(阴影看得见、Boss 在蹦)的证据在真浏览器截图的像素统计里,不在这个文件。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-243-boss-feet.test.ts`
 */
import { readFileSync } from 'node:fs';
// @ts-expect-error three 没有类型声明文件(与 WS-FND-214 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, inRange, near, ok, report, test } from '../shared/testing/harness.ts';
import * as SF from '../client/src/stage/sprite_fx.ts';
import { BOB_MAX_CELLS, contactShadowRadius } from '../client/src/stage/sprite_fx.ts';
import { SPRITE_CELL_WORLD } from '../client/src/stage/assembly_math.ts';
import { planBossSprites } from '../client/src/stage/boss_places.ts';
import { createSpriteFx } from '../client/src/three/sprite_fx_layer.ts';

const SRC_BOOT = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
/** 去注释后再把连续空白折成一个空格:判据只认 token 与先后,不认缩进与换行。 */
const bootFlat = strip(SRC_BOOT).replace(/\s+/g, ' ');
const countOf = (code: string, needle: string): number => code.split(needle).length - 1;

/** 从源码里读立牌倍数:Boss / 小怪的宽度不在这里抄一份,改了倍数判据自己跟着走。 */
function multOf(name: string): number {
  const m = new RegExp(`const ${name} = SPRITE_CELL_WORLD \\* ([0-9.]+);`).exec(bootFlat);
  ok(m !== null, `前提:boot.ts 里能读到 ${name}`);
  return m === null ? Number.NaN : Number(m[1]);
}
const BOSS_W = SPRITE_CELL_WORLD * multOf('BOSS_SPRITE_WORLD');
const MOB_W = SPRITE_CELL_WORLD * multOf('MOB_SIZE_WORLD');

/* ═════════════════════ 1 阴影半径 ═════════════════════ */

test('FND243-1 Boss 阴影半径随立牌宽度走:不被小怪那条 0.9 格的封顶压成脚下一个小点', () => {
  const rBoss = SF.bossShadowRadius(BOSS_W);
  const rSmallPath = contactShadowRadius(BOSS_W);
  ok(Number.isFinite(rBoss) && rBoss > 0, `Boss 阴影半径应是正的有限数,实得 ${rBoss}`);
  ok(rBoss > rSmallPath * 1.5, `Boss 的阴影(${rBoss})应明显大于小怪那条路给同宽立牌的值(${rSmallPath},已被封顶)`);
  inRange((2 * rBoss) / BOSS_W, 0.5, 0.8, '阴影直径占立牌宽度 5~8 成(与小怪同一视觉比例)');
  ok(rBoss < SF.BOSS_SHADOW_MAX_RADIUS, `真实 Boss 的半径(${rBoss})应由宽度决定,而不是被上限(${SF.BOSS_SHADOW_MAX_RADIUS})截断`);
});

test('FND243-2 ≤ 小怪量级的立牌:Boss 取值函数与 contactShadowRadius 逐点相等(不改既有观感)', () => {
  for (let w = 0.1; w <= 2.8; w += 0.1) {
    near(SF.bossShadowRadius(w), contactShadowRadius(w), 1e-12, `宽 ${w.toFixed(2)} 的立牌两条路应一致`);
  }
});

test('FND243-3 阴影半径随宽度单调:宽的不比窄的小;3~7 格宽之间严格增长;封顶且封顶高于小怪那条', () => {
  let prev = 0;
  for (let w = 0.1; w <= 12; w += 0.1) {
    const r = SF.bossShadowRadius(w);
    ok(r >= prev - 1e-12, `宽 ${w.toFixed(2)} 的半径 ${r} 不应小于更窄立牌的 ${prev}`);
    ok(r >= contactShadowRadius(w) - 1e-12, `宽 ${w.toFixed(2)} 的 Boss 半径不应小于小怪那条路的值`);
    prev = r;
  }
  for (let w = 3; w < 7; w += 0.25) {
    ok(SF.bossShadowRadius(w + 0.25) > SF.bossShadowRadius(w), `宽 ${w} → ${w + 0.25} 之间半径应严格增长`);
  }
  near(SF.bossShadowRadius(1000), SF.BOSS_SHADOW_MAX_RADIUS, 1e-12, '超宽立牌封顶在 BOSS_SHADOW_MAX_RADIUS');
  ok(SF.BOSS_SHADOW_MAX_RADIUS > contactShadowRadius(1000), 'Boss 的封顶必须高于小怪的封顶,否则等于没改');
  ok(SF.BOSS_SHADOW_MAX_RADIUS <= 3, `封顶不超过 3 格(影子别盖住半个屏幕),实得 ${SF.BOSS_SHADOW_MAX_RADIUS}`);
});

test('FND243-4 坏数(NaN / 非正 / 无穷):给与小怪同一个兜底半径,不出 NaN、不出 0', () => {
  for (const v of [Number.NaN, -1, 0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const r = SF.bossShadowRadius(v);
    eq(r, contactShadowRadius(v), `坏宽度 ${v} 应走小怪同一个兜底`);
    ok(Number.isFinite(r) && r > 0, `坏宽度 ${v} 的半径应是正的有限数,实得 ${r}`);
  }
});

/* ═════════════════════ 2 弹跳放大 ═════════════════════ */

test('FND243-5 Boss 弹跳放大:按立牌宽度放大、封顶、坏数归零;占宽比例与小怪一致', () => {
  const k = SF.BOSS_BOB_SCALE;
  ok(k > 1 && k <= 3, `放大倍数应在 (1, 3],实得 ${k}`);
  eq(SF.bossLiftOf(0), 0, '没起跳就是 0');
  eq(SF.bossLiftOf(Number.NaN), 0, 'NaN ⇒ 0');
  eq(SF.bossLiftOf(Number.POSITIVE_INFINITY), 0, '无穷 ⇒ 0(不是封顶值:坏数不该让 Boss 飞起来)');
  eq(SF.bossLiftOf(-0.05), 0, '负数 ⇒ 0');
  near(SF.bossLiftOf(0.05), 0.05 * k, 1e-12, '正常弹高按倍数放大');
  near(SF.bossLiftOf(BOB_MAX_CELLS), BOB_MAX_CELLS * k, 1e-12, '层给出的最大弹高放大后就是 Boss 的最大弹高');
  near(SF.bossLiftOf(10), BOB_MAX_CELLS * k, 1e-12, '超过 BOB_MAX_CELLS 的输入封顶,不会一路飘高');
  /* 取舍:弹高占立牌宽度的比例与小怪一致 —— 倍数 = Boss 宽 / 小怪宽(3.5 / 2.0)。 */
  near((BOB_MAX_CELLS * k) / BOSS_W, BOB_MAX_CELLS / MOB_W, 1e-9, 'Boss 弹跳占宽比例应与小怪一致');
});

/* ═════════════════════ 3 真实 spriteFx 层上的 Boss 步态 ═════════════════════ */

test('FND243-6 Boss 键自成一族:不与小怪 / 居民 / 玩家 / 地面物品的状态键相撞', () => {
  const plan = planBossSprites([
    { bossId: 'boss_jelly_king', x: 1, y: 1 }, { bossId: 'boss_sky_whale', x: 2, y: 2 }, { bossId: 'boss_not_in_table', x: 3, y: 3 },
  ]);
  const keys = plan.map((p) => p.key);
  eq(new Set(keys).size, keys.length, '不同 Boss 的键互不相同(步态相位各走各的)');
  for (const k of keys) {
    ok(k.startsWith('boss:'), `Boss 的键应以 boss: 开头,实得 ${k}`);
    for (const other of ['mob:', 'npc:', 'player:', 'ground:']) ok(!k.startsWith(other), `Boss 的键 ${k} 不应落进 ${other} 命名空间`);
  }
});

test('FND243-7 Boss 走路有摇摆与弹跳、停下回原位;不污染图集共享材质,也不带动旁边的立牌', () => {
  const GZ = 2;
  const fx = createSpriteFx();
  const shared = new THREE.SpriteMaterial({ color: 0xffffff });
  const mk = (size: number, x: number): THREE.Sprite => {
    const sp = new THREE.Sprite(shared);
    sp.center.set(0.5, 0.15);
    sp.scale.set(size, size, 1);
    sp.position.set(x, 6, GZ);
    return sp;
  };
  const bossKey = 'boss:boss_jelly_king';
  const boss = mk(BOSS_W, 5);
  const bossB = mk(BOSS_W, 20);
  const mob = mk(MOB_W, 30);
  let maxLift = 0;
  let maxSway = 0;
  let neighbourDirty = 0;
  const frame = (i: number, bossX: number): number => {
    boss.position.set(bossX, 6, GZ);
    bossB.position.set(20, 6, GZ);
    mob.position.set(30, 6, GZ);
    fx.beginFrame();
    const baseW = fx.step(bossKey, boss, bossX, 6, Number.NaN, 1000 + i * 16.7, 1 / 60);
    boss.position.z = GZ + SF.bossLiftOf(boss.position.z - GZ);
    fx.step('boss:boss_sky_whale', bossB, 20, 6, Number.NaN, 1000 + i * 16.7, 1 / 60);
    fx.step('mob:m1', mob, 30, 6, Number.NaN, 1000 + i * 16.7, 1 / 60);
    fx.endFrame();
    maxLift = Math.max(maxLift, boss.position.z - GZ);
    maxSway = Math.max(maxSway, Math.abs(boss.material.rotation));
    if (bossB.material.rotation !== 0 || mob.material.rotation !== 0 || bossB.position.z !== GZ || mob.position.z !== GZ) neighbourDirty += 1;
    return baseW;
  };
  let baseW = 0;
  for (let i = 0; i < 180; i++) baseW = frame(i, 5 + i * (3 / 60));
  near(baseW, BOSS_W, 1e-9, 'step 返回的是立牌基准宽度(阴影半径吃的就是它),而不是压扁后的当前宽度');
  ok(maxLift > BOB_MAX_CELLS * 0.5, `Boss 走起来应当在蹦,最大抬升 ${maxLift}`);
  ok(maxLift <= BOB_MAX_CELLS * SF.BOSS_BOB_SCALE + 1e-9, `抬升不超过放大后的封顶,实得 ${maxLift}`);
  ok(maxSway > 0.02, `Boss 走起来应当在摇摆,最大摇摆角 ${maxSway}`);
  ok(boss.material !== shared, 'Boss 立牌应拿到自己的材质克隆(共享的图集材质被许多立牌共用)');
  eq(shared.rotation, 0, '共享材质不被 Boss 的摇摆带歪(否则所有借同一张图的小怪一起歪)');
  eq(neighbourDirty, 0, '站着不动的另一只 Boss 与小怪不应被带动(摇摆 / 抬升 / 缩放都不动)');
  eq(mob.scale.x, MOB_W, '小怪立牌的尺寸不被 Boss 的压扁带动');
  const endX = 5 + 179 * (3 / 60);
  for (let i = 180; i < 300; i++) frame(i, endX);
  near(boss.position.z, GZ, 1e-9, 'Boss 停下后应回到摆好的高度');
  near(boss.material.rotation, 0, 1e-6, 'Boss 停下后不再摇摆');
  fx.dispose();
});

/* ═════════════════════ 4 boot.ts 的接线(源码文本见证 + 注入验证)═════════════════════ */

/** 接线里不在逐帧循环内的几处:导入、记录表、新建 / 更新 / 摘除 / 销毁。 */
const WIRING_TOKENS: readonly string[] = [
  'interface BossShown extends NpcShown { tx: number; ty: number; }',
  'const bossShown = new Map<string, BossShown>();',
  'const shown = bossShown.get(b.key);',
  'if (shown === undefined) bossShown.set(b.key, { x: b.x, y: b.y, tx: b.x, ty: b.y });',
  'else { shown.tx = b.x; shown.ty = b.y; }',
  'bossSprites.delete(key); bossShown.delete(key);',
  'bossSprites.clear(); bossShown.clear();',
];
/** `endSpriteFx` 里 Boss 循环的每一步,按先后。 */
const LOOP_TOKENS: readonly string[] = [
  'for (const [key, sp] of bossSprites) {',
  'const shown = bossShown.get(key);',
  'if (shown === undefined || !sp.visible) continue;',
  'glideNpcInto(shown, shown.tx, shown.ty, frameDtSec);',
  'const gz = zAt.get(`${Math.floor(shown.x)},${Math.floor(shown.y)}`) ?? 0;',
  'sp.position.set(shown.x + 0.5, shown.y + 0.5, gz);',
  'const baseW = spriteFx.step(key, sp, shown.x, shown.y, Number.NaN, frameNowMs, frameDtSec);',
  'sp.position.z = gz + bossLiftOf(sp.position.z - gz);',
  'contactShadows?.add(sp.position.x, sp.position.y, gz, bossShadowRadius(baseW));',
];

function wired(c: string): boolean {
  if (!/import \{[^}]*\bbossLiftOf\b[^}]*\} from '\.\.\/stage\/sprite_fx\.ts'/.test(c)) return false;
  if (!/import \{[^}]*\bbossShadowRadius\b[^}]*\} from '\.\.\/stage\/sprite_fx\.ts'/.test(c)) return false;
  if (!WIRING_TOKENS.every((t) => c.includes(t))) return false;
  const iFn = c.indexOf('const endSpriteFx = (): void => {');
  if (iFn < 0) return false;
  const iNpc = c.indexOf('spriteFx.step(`npc:${n.id}`', iFn);
  const iClose = c.indexOf('contactShadows?.end();', iFn);
  const iFrame = c.indexOf('spriteFx.endFrame();', iFn);
  /* Boss 循环必须夹在 NPC 登记之后、阴影层收尾(.end)之前;晚了 ⇒ 阴影层已提交,这帧的 Boss 阴影丢到下一帧 */
  if (iNpc < 0 || iClose < iNpc || iFrame < iClose) return false;
  let at = iNpc;
  for (const t of LOOP_TOKENS) {
    const i = c.indexOf(t, at);
    if (i < 0 || i >= iClose) return false;
    at = i + t.length;
  }
  /* 个数与位置一起钉死:本地玩家 / 远端实体与野怪 / NPC / Boss 四处,各一次步态与一次阴影 */
  return countOf(c, 'spriteFx.step(') === 4 && countOf(c, 'contactShadows?.add(') === 4 && countOf(c, 'glideNpcInto(') === 2;
}

/**
 * Boss 逐帧循环在 `endSpriteFx` 里的起点(NPC 登记之后的第一个 `for … of bossSprites`)。
 * 注入缺陷必须落在这里之后:`refreshBossSprites` 里有一个长得一样的 `for … of bossSprites`,
 * 居民循环里也有同样写法的 `Math.floor(shown.x)` / `glideNpcInto(shown, …)`,
 * 拿「第一处出现」去改会改到别人身上,判据红不红都与 Boss 接线无关(这条注入当初就是这样没牙的)。
 */
function bossLoopStart(c: string): number {
  const iFn = c.indexOf('const endSpriteFx = (): void => {');
  const iNpc = c.indexOf('spriteFx.step(`npc:${n.id}`', iFn);
  return c.indexOf(LOOP_TOKENS[0]!, iNpc);
}
/** 只改 Boss 循环里的第一处 `from`;找不到就原样返回(调用方用前提断言保证找得到)。 */
function injectInBossLoop(c: string, from: string, to: string): string {
  const i = c.indexOf(from, bossLoopStart(c));
  return i < 0 ? c : c.slice(0, i) + to + c.slice(i + from.length);
}

test('FND243-8 boot.ts 真的把 Boss 接进步态与阴影(注入验证):少任何一处接线,判据必须转红', () => {
  ok(wired(bootFlat), 'boot.ts 应当:Boss 逐帧滑行 → 摆位 → 步态 → 弹跳放大 → 阴影,新建 / 更新 / 摘除 / 销毁都同步记录表');
  ok(bossLoopStart(bootFlat) > 0, '前提:能定位 endSpriteFx 里的 Boss 循环');
  for (const t of WIRING_TOKENS) {
    eq(countOf(bootFlat, t), 1, `前提:接线片段 \`${t}\` 在源码里恰好出现一次(否则「替换第一处」会改到别处)`);
    ok(!wired(bootFlat.replace(t, 'XX_removed_XX')), `注入(删掉 \`${t}\`)后判据必须转红`);
  }
  for (const t of LOOP_TOKENS) {
    ok(bootFlat.indexOf(t, bossLoopStart(bootFlat)) >= 0, `前提:Boss 循环里有 \`${t}\``);
    ok(!wired(injectInBossLoop(bootFlat, t, 'XX_removed_XX')), `注入(删掉 Boss 循环里的 \`${t}\`)后判据必须转红`);
  }
  ok(!wired(bootFlat.replace(/import \{ ([^}]*)\bbossLiftOf, ([^}]*)\} from '\.\.\/stage\/sprite_fx\.ts'/, 'import { $1$2} from \'../stage/sprite_fx.ts\'')), '注入(导入里去掉 bossLiftOf)后判据必须转红');
  ok(!wired(bootFlat.replace(/import \{ ([^}]*)\bbossShadowRadius, ([^}]*)\} from '\.\.\/stage\/sprite_fx\.ts'/, 'import { $1$2} from \'../stage/sprite_fx.ts\'')), '注入(导入里去掉 bossShadowRadius)后判据必须转红');
});

test('FND243-9 改写式缺陷(注入验证):键串用 / 步态读下行跳变 / 错的 dt / 常数半径 / 阴影随弹跳 / 收尾挪后,判据必须转红', () => {
  const mutants: ReadonlyArray<readonly [string, string, string]> = [
    ['Boss 的步态键写成小怪命名空间(状态串用)', 'spriteFx.step(key, sp, shown.x', 'spriteFx.step(`mob:${key}`, sp, shown.x'],
    ['Boss 的步态键写成居民命名空间(状态串用)', 'spriteFx.step(key, sp, shown.x', 'spriteFx.step(`npc:${key}`, sp, shown.x'],
    ['步态读下行目标(5Hz 跳变)而不是滑过的位置', 'spriteFx.step(key, sp, shown.x, shown.y,', 'spriteFx.step(key, sp, shown.tx, shown.ty,'],
    ['步态用了写死的 dt', 'spriteFx.step(key, sp, shown.x, shown.y, Number.NaN, frameNowMs, frameDtSec)', 'spriteFx.step(key, sp, shown.x, shown.y, Number.NaN, frameNowMs, 1 / 60)'],
    ['步态用了错的时钟', 'spriteFx.step(key, sp, shown.x, shown.y, Number.NaN, frameNowMs, frameDtSec)', 'spriteFx.step(key, sp, shown.x, shown.y, Number.NaN, 0, frameDtSec)'],
    ['滑行用了写死的 dt', 'glideNpcInto(shown, shown.tx, shown.ty, frameDtSec)', 'glideNpcInto(shown, shown.tx, shown.ty, 1 / 60)'],
    ['滑行目标写成滑行位置自己(永远不动)', 'glideNpcInto(shown, shown.tx, shown.ty, frameDtSec)', 'glideNpcInto(shown, shown.x, shown.y, frameDtSec)'],
    ['阴影半径写成常数', 'bossShadowRadius(baseW)', '0.9'],
    ['阴影半径用了小怪那条被封顶的函数', 'bossShadowRadius(baseW)', 'contactShadowRadius(baseW)'],
    ['阴影落在立牌当前的 z(随弹跳飘起来)', 'sp.position.y, gz, bossShadowRadius', 'sp.position.y, sp.position.z, bossShadowRadius'],
    ['阴影圆心写成滑行前的目标位置', 'contactShadows?.add(sp.position.x, sp.position.y, gz, bossShadowRadius', 'contactShadows?.add(shown.tx + 0.5, shown.ty + 0.5, gz, bossShadowRadius'],
    ['弹跳不放大', 'bossLiftOf(sp.position.z - gz)', '(sp.position.z - gz)'],
    ['地面高度按目标那一格取(不跟着滑行走)', '${Math.floor(shown.x)},${Math.floor(shown.y)}', '${Math.floor(shown.tx)},${Math.floor(shown.ty)}'],
    ['立牌摆位漏了格心偏移', 'sp.position.set(shown.x + 0.5, shown.y + 0.5, gz)', 'sp.position.set(shown.x, shown.y, gz)'],
  ];
  for (const [name, from, to] of mutants) {
    ok(bootFlat.indexOf(from, bossLoopStart(bootFlat)) >= 0, `前提:Boss 循环里有 \`${from}\`(${name})`);
    ok(!wired(injectInBossLoop(bootFlat, from, to)), `注入(${name})后判据必须转红`);
  }
  /* 顺序类:Boss 循环挪到阴影层收尾之后 / 挪到 NPC 之前 */
  const loopText = LOOP_TOKENS.join(' ');
  const iLoop = bootFlat.indexOf(LOOP_TOKENS[0]!);
  ok(iLoop >= 0, '前提:能定位 Boss 循环');
  const loopEnd = bootFlat.indexOf('}', bootFlat.indexOf(LOOP_TOKENS[LOOP_TOKENS.length - 1]!)) + 1;
  const loopSrc = bootFlat.slice(iLoop, loopEnd);
  const withoutLoop = bootFlat.slice(0, iLoop) + bootFlat.slice(loopEnd);
  ok(wired(withoutLoop.slice(0, iLoop) + loopSrc + withoutLoop.slice(iLoop)), '前提:原样放回判据仍绿');
  const late = withoutLoop.replace('spriteFx.endFrame();', `${loopSrc} spriteFx.endFrame();`);
  ok(!wired(late), '注入(Boss 循环挪到 contactShadows?.end() 之后)后判据必须转红');
  const early = withoutLoop.replace('const endSpriteFx = (): void => {', `const endSpriteFx = (): void => { ${loopSrc}`);
  ok(!wired(early), '注入(Boss 循环挪到 NPC 登记之前)后判据必须转红');
  ok(loopText.length > 0, '前提:循环 token 非空');
});

test('FND243-10 旧注释与现实相符:「刻意不进 spriteFx / contactShadows」已改正,新注释写明走同一条表现层', () => {
  ok(!SRC_BOOT.includes('刻意不进'), '「刻意不进 spriteFx / contactShadows」与现实不符(Boss 现在就进了),必须改正');
  ok(/WS-FND-243/.test(SRC_BOOT.slice(SRC_BOOT.indexOf('Boss 立牌 ══════════'), SRC_BOOT.indexOf('const setBossPlaces'))), 'Boss 立牌那段的说明里应记录 WS-FND-243 与现状');
});

report('WS-FND-243');
