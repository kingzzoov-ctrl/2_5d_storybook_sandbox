/**
 * WS-FND-214 · 绘本立牌的表现层:脚底接触阴影 / 行走弹性摇摆 / 受击闪白 / NPC 头顶任务标识。
 *
 * 守的是「立牌不是一张贴在地上的纸」:
 *   - 站着不动就一动不动(不抖、不漂),走起来才有节拍,而且节拍跟走过的**距离**、不跟帧率
 *     (60Hz 手机与 30Hz 老手机走同样的路,摆同样的圈数);
 *   - 受击闪白是一段有头有尾的曲线(不是方波、不会卡在亮着);
 *   - 头顶标识的优先级与程序化贴图(黄叹号 / 黄问号 / 蓝卷轴 / 灰金锁)逐字节确定,
 *     带深色描边、四周留一圈透明(线性采样时不渗边)。
 * 渲染效果本身(阴影看得见、夜里变暗)的证据在真浏览器截图的像素统计里,不在这个文件;
 * 这里守的是纯曲线、three 对象的状态(材质 / 绘制次序 / 实例矩阵上传)与 boot.ts 的接线点(源码文本见证 + 注入验证)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-214-visual-sprite-fx.test.ts`
 */
import { eq, inRange, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  BOB_MAX_CELLS, HIT_FLASH_MS, SHADOW_ALPHA, SQUASH_MAX, SWAY_MAX_RAD, WALK_FULL_SPEED,
  SHADOW_TEX_SIZE, WALK_TELEPORT_CELLS,
  advanceWalkPhase, contactShadowRadius, hitFlash, makeWalkTrack, shadowRgba, stepWalkTrack, walkPose,
} from '../client/src/stage/sprite_fx.ts';
import {
  NPC_MARK_TEX_SIZE, NpcMark, markRgba, pickNpcMark, type NpcQuestFacts,
} from '../client/src/stage/npc_marks.ts';
import { readFileSync } from 'node:fs';
// @ts-expect-error three 没有类型声明文件(与 prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
import { SHADOW_CAPACITY, SHADOW_LIFT, createContactShadows } from '../client/src/three/contact_shadows.ts';
import { FLASH_BOOST, createSpriteFx } from '../client/src/three/sprite_fx_layer.ts';
import {
  MARK_BOB_AMPLITUDE, MARK_BOB_PERIOD_MS, MARK_WORLD_SIZE, createNpcMarkLayer,
} from '../client/src/three/npc_mark_layer.ts';

const TAU = Math.PI * 2;

/** 相位在圆周上的距离(2π 与 0 是同一点)。 */
function circDist(a: number, b: number): number {
  const d = Math.abs(a - b) % TAU;
  return Math.min(d, TAU - d);
}

/** 一整圈相位里三种姿态量的峰值,用来量「幅度随速度怎么变」。 */
function peak(speed: number): { sway: number; bob: number; squash: number } {
  let sway = 0;
  let bob = 0;
  let squash = 0;
  for (let i = 0; i < 720; i++) {
    const p = walkPose((i / 720) * TAU, speed);
    sway = Math.max(sway, Math.abs(p.sway));
    bob = Math.max(bob, p.bob);
    squash = Math.max(squash, Math.abs(p.sy - 1));
  }
  return { sway, bob, squash };
}

/* ═════════════════════ 行走姿态 / 受击闪白 / 接触阴影(纯曲线)═════════════════════ */

test('FND214-1 静止的立牌不摆不弹:速度为 0 时姿态恒等,与相位无关', () => {
  for (let i = 0; i < 64; i++) {
    const p = walkPose((i / 64) * TAU, 0);
    ok(p.bob === 0, `相位 ${i}:bob 应为 0,实得 ${p.bob}`);
    ok(p.sway === 0, `相位 ${i}:sway 应为 0,实得 ${p.sway}`);
    ok(p.sx === 1 && p.sy === 1, `相位 ${i}:缩放应为 1×1,实得 ${p.sx}×${p.sy}`);
  }
});

test('FND214-2 姿态有界:弹跳 / 压扁 / 摇摆都不越过上限,压扁拉长时面积守恒', () => {
  for (const speed of [0.25, 1, 2, WALK_FULL_SPEED, WALK_FULL_SPEED * 3]) {
    for (let i = 0; i < 360; i++) {
      const p = walkPose((i / 360) * TAU, speed);
      const tag = `速度 ${speed} 相位 ${i}`;
      inRange(p.bob, 0, BOB_MAX_CELLS, `${tag} bob`);
      ok(Math.abs(p.sway) <= SWAY_MAX_RAD + 1e-12, `${tag} sway ${p.sway} 越过 ${SWAY_MAX_RAD}`);
      inRange(p.sy, 1 - SQUASH_MAX, 1 + SQUASH_MAX, `${tag} sy`);
      inRange(p.sx, 1 / (1 + SQUASH_MAX), 1 / (1 - SQUASH_MAX), `${tag} sx`);
      ok(Math.abs(p.sx * p.sy - 1) < 1e-9, `${tag} 面积应守恒,实得 ${p.sx * p.sy}`);
    }
  }
});

test('FND214-3 幅度随速度单调不减、满速封顶,且满速时真的在动(防"恒为 0"的空实现)', () => {
  let prev = peak(0);
  for (const s of [0.2, 0.5, 1, 2, 3, WALK_FULL_SPEED]) {
    const cur = peak(s);
    ok(cur.sway >= prev.sway - 1e-12, `速度 ${s} 摇摆变小了:${prev.sway} → ${cur.sway}`);
    ok(cur.bob >= prev.bob - 1e-12, `速度 ${s} 弹跳变小了:${prev.bob} → ${cur.bob}`);
    ok(cur.squash >= prev.squash - 1e-12, `速度 ${s} 压扁变小了:${prev.squash} → ${cur.squash}`);
    prev = cur;
  }
  const full = peak(WALK_FULL_SPEED);
  const over = peak(WALK_FULL_SPEED * 4);
  near(over.sway, full.sway, 1e-12, '过了满速摇摆不再变大');
  near(over.bob, full.bob, 1e-12, '过了满速弹跳不再变大');
  ok(full.sway >= SWAY_MAX_RAD * 0.95, `满速摇摆应接近上限 ${SWAY_MAX_RAD},实得 ${full.sway}`);
  ok(full.bob >= BOB_MAX_CELLS * 0.95, `满速弹跳应接近上限 ${BOB_MAX_CELLS},实得 ${full.bob}`);
  ok(full.squash >= SQUASH_MAX * 0.95, `满速压扁应接近上限 ${SQUASH_MAX},实得 ${full.squash}`);
});

test('FND214-4 姿态以 2π 为周期且连续:相邻相位采样不跳变', () => {
  const N = 256;
  for (let i = 0; i < N; i++) {
    const a = walkPose((i / N) * TAU, WALK_FULL_SPEED);
    const b = walkPose(((i + 1) / N) * TAU, WALK_FULL_SPEED);
    ok(Math.abs(a.bob - b.bob) <= BOB_MAX_CELLS * 0.12, `相位 ${i} bob 跳变 ${a.bob} → ${b.bob}`);
    ok(Math.abs(a.sway - b.sway) <= SWAY_MAX_RAD * 0.12, `相位 ${i} sway 跳变 ${a.sway} → ${b.sway}`);
    ok(Math.abs(a.sy - b.sy) <= SQUASH_MAX * 0.12, `相位 ${i} sy 跳变 ${a.sy} → ${b.sy}`);
  }
  const p0 = walkPose(0, WALK_FULL_SPEED);
  const p5 = walkPose(TAU * 5, WALK_FULL_SPEED);
  near(p0.bob, p5.bob, 1e-9, '周期 bob');
  near(p0.sway, p5.sway, 1e-9, '周期 sway');
  near(p0.sy, p5.sy, 1e-9, '周期 sy');
});

test('FND214-5 相位只跟走过的距离:同一段位移拆成 1 步或 120 步终点一致;回绕在 [0, 2π);坏数不污染', () => {
  const once = advanceWalkPhase(0.3, 7.5);
  let split = 0.3;
  for (let i = 0; i < 120; i++) split = advanceWalkPhase(split, 7.5 / 120);
  ok(circDist(once, split) < 1e-9, `拆步后相位应一致:${once} vs ${split}`);
  ok(once >= 0 && once < TAU, `相位应回绕进 [0, 2π),实得 ${once}`);
  const back = advanceWalkPhase(0.1, -3);
  ok(back >= 0 && back < TAU, `倒着走也不该出负相位,实得 ${back}`);
  ok(advanceWalkPhase(1.234, 0) === 1.234, '没走就不动');
  ok(advanceWalkPhase(1.2, Number.NaN) === 1.2, 'NaN 位移不污染相位');
  ok(advanceWalkPhase(1.2, Number.POSITIVE_INFINITY) === 1.2, 'Infinity 位移不污染相位');
  ok(advanceWalkPhase(0, 1) > 0, '走了一格相位必须前进(防空实现)');
});

test('FND214-6 受击闪白:命中瞬间满亮、HIT_FLASH_MS 后熄灭、中间单调不增;非法输入不闪', () => {
  near(hitFlash(0), 1, 1e-12, '命中瞬间应满亮');
  ok(hitFlash(HIT_FLASH_MS) === 0, 'HIT_FLASH_MS 时应熄灭');
  ok(hitFlash(HIT_FLASH_MS + 5000) === 0, '过期后应为 0');
  let prev = 1;
  for (let t = 0; t <= HIT_FLASH_MS; t += 5) {
    const v = hitFlash(t);
    inRange(v, 0, 1, `t=${t}`);
    ok(v <= prev + 1e-12, `t=${t} 回亮了:${prev} → ${v}`);
    prev = v;
  }
  inRange(hitFlash(HIT_FLASH_MS / 2), 0.05, 0.95, '半程应在 (0,1) 内,不是方波');
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    ok(hitFlash(bad) === 0, `非法输入 ${bad} 不该闪`);
  }
});

test('FND214-7 接触阴影:半径随立牌尺寸单调增长并夹在合理区间;半透明;坏数有兜底', () => {
  let prev = 0;
  for (const size of [0.5, 1, 1.5, 2, 3, 6]) {
    const r = contactShadowRadius(size);
    ok(r > 0 && Number.isFinite(r), `尺寸 ${size} 半径非法 ${r}`);
    ok(r >= prev - 1e-12, `尺寸 ${size} 半径变小了:${prev} → ${r}`);
    inRange(r, 0.15, 0.9, `尺寸 ${size} 半径`);
    prev = r;
  }
  inRange(contactShadowRadius(1.5609756), 0.3, 0.7, '与 NPC 立牌实测尺寸 1.56 相称的阴影半径');
  inRange(SHADOW_ALPHA, 0.15, 0.5, '接触阴影必须半透明');
  for (const bad of [Number.NaN, -1, 0, Number.POSITIVE_INFINITY]) {
    const r = contactShadowRadius(bad);
    ok(r > 0 && Number.isFinite(r), `非法尺寸 ${bad} 应有兜底半径,实得 ${r}`);
  }
});

/* ═════════════════════ NPC 头顶任务标识 ═════════════════════ */

test('FND214-8 头顶标识优先级:可交付(问号) > 可接(感叹号) > 动态悬赏(卷轴) > 高阶锁定(锁) > 无', () => {
  for (let mask = 0; mask < 16; mask++) {
    const f: NpcQuestFacts = {
      canTurnIn: (mask & 1) !== 0,
      canAccept: (mask & 2) !== 0,
      hasBounty: (mask & 4) !== 0,
      hasLockedBounty: (mask & 8) !== 0,
    };
    const want = f.canTurnIn ? NpcMark.QUESTION
      : f.canAccept ? NpcMark.EXCLAIM
        : f.hasBounty ? NpcMark.SCROLL
          : f.hasLockedBounty ? NpcMark.LOCK
            : NpcMark.NONE;
    eq(pickNpcMark(f), want, `组合 ${mask.toString(2).padStart(4, '0')}`);
  }
});

const MARKS = [NpcMark.EXCLAIM, NpcMark.QUESTION, NpcMark.SCROLL, NpcMark.LOCK] as const;

/** 按色类统计不透明像素:描边深色、黄、蓝、灰。 */
function colorStats(rgba: Uint8Array): { opaque: number; yellow: number; blue: number; gray: number; dark: number } {
  const n = NPC_MARK_TEX_SIZE;
  let opaque = 0;
  let yellow = 0;
  let blue = 0;
  let gray = 0;
  let dark = 0;
  for (let i = 0; i < n * n; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const a = rgba[i * 4 + 3];
    if (a < 200) continue;
    opaque++;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (luma <= 80) dark++;
    else if (r >= 200 && g >= 150 && b <= 110) yellow++;
    else if (b >= 150 && b - r >= 60) blue++;
    else if (Math.max(r, g, b) - Math.min(r, g, b) <= 24 && luma >= 100 && luma <= 210) gray++;
  }
  return { opaque, yellow, blue, gray, dark };
}

test('FND214-9 标识贴图:色相各归各、带深色描边、占格合理、四周留透明、逐字节确定', () => {
  const n = NPC_MARK_TEX_SIZE;
  const none = markRgba(NpcMark.NONE);
  eq(none.length, n * n * 4, 'NONE 缓冲长度');
  ok(colorStats(none).opaque === 0 && none.every((v, i) => i % 4 !== 3 || v === 0), 'NONE 必须全透明');

  for (const m of MARKS) {
    const px = markRgba(m);
    eq(px.length, n * n * 4, `${m} 缓冲长度`);
    const again = markRgba(m);
    ok(px.every((v, i) => v === again[i]), `${m} 必须逐字节确定`);
    const s = colorStats(px);
    const share = s.opaque / (n * n);
    inRange(share, 0.12, 0.6, `${m} 占格比例`);
    ok(s.dark / s.opaque >= 0.08, `${m} 需要深色描边,实得 ${(s.dark / s.opaque).toFixed(3)}`);
    for (let i = 0; i < n; i++) {
      for (const [x, y] of [[i, 0], [i, n - 1], [0, i], [n - 1, i]] as const) {
        ok(px[(y * n + x) * 4 + 3] === 0, `${m} 最外一圈必须透明(${x},${y})`);
      }
    }
    if (m === NpcMark.EXCLAIM || m === NpcMark.QUESTION) {
      ok(s.yellow / s.opaque >= 0.45, `${m} 应以黄色为主,实得 ${(s.yellow / s.opaque).toFixed(3)}`);
      ok(s.blue === 0, `${m} 不该有蓝色`);
    } else if (m === NpcMark.SCROLL) {
      ok(s.blue / s.opaque >= 0.35, `卷轴应以蓝色为主,实得 ${(s.blue / s.opaque).toFixed(3)}`);
      ok(s.yellow / s.opaque <= 0.1, `卷轴不该发黄,实得 ${(s.yellow / s.opaque).toFixed(3)}`);
    } else {
      ok(s.gray / s.opaque >= 0.25, `锁身应是灰色,实得 ${(s.gray / s.opaque).toFixed(3)}`);
      ok(s.yellow / s.opaque >= 0.1, `锁梁应是金色,实得 ${(s.yellow / s.opaque).toFixed(3)}`);
      ok(s.blue === 0, '锁不该有蓝色');
    }
  }

  for (let i = 0; i < MARKS.length; i++) {
    for (let j = i + 1; j < MARKS.length; j++) {
      const a = markRgba(MARKS[i]);
      const b = markRgba(MARKS[j]);
      let diff = 0;
      for (let k = 0; k < n * n; k++) {
        if (a[k * 4] !== b[k * 4] || a[k * 4 + 1] !== b[k * 4 + 1] || a[k * 4 + 2] !== b[k * 4 + 2] || a[k * 4 + 3] !== b[k * 4 + 3]) diff++;
      }
      ok(diff / (n * n) >= 0.05, `${MARKS[i]} 与 ${MARKS[j]} 的形状必须看得出区别,差异像素仅 ${diff}`);
    }
  }
});

/* ═════════════════════ three 侧:接触阴影 / 立牌特效层 / 头顶标识层 ═════════════════════ */

type Fx = ReturnType<typeof createSpriteFx>;

/** 带贴图的共享材质:模拟 `propMaterialOf` 按图集格缓存、被许多立牌共用的「皮肤」。 */
function sharedSkin(): THREE.SpriteMaterial {
  return new THREE.SpriteMaterial({ map: new THREE.DataTexture(new Uint8Array(16), 2, 2), transparent: true });
}

function skinnedSprite(mat: THREE.SpriteMaterial, size = 3.75): THREE.Sprite {
  const sp = new THREE.Sprite(mat);
  sp.center.set(0.5, 0.15);
  sp.scale.set(size, size, 1);
  sp.position.set(5, 6, 2);
  return sp;
}

/** 走一帧:调用方先把立牌摆到位(与 boot.ts 每帧重设 position 同口径),再交给特效层。 */
function stepFrame(fx: Fx, key: string, sp: THREE.Sprite, x: number, hp: number, nowMs: number): void {
  sp.position.set(x, 6, 2);
  fx.beginFrame();
  fx.step(key, sp, x, 6, hp, nowMs, 1 / 60);
  fx.endFrame();
}

test('FND214-10 接触阴影层:实体再多也只有一个 InstancedMesh;超容量丢弃并计数;坏数忽略;空帧隐藏', () => {
  const scene = new THREE.Scene();
  const layer = createContactShadows(scene);
  ok(layer !== null, '前置:node 下也能建出阴影层(只用 DataTexture / InstancedMesh,不要 WebGL)');
  if (layer === null) return;
  eq(scene.children.length, 1, '整层只往场景里加一个对象');
  ok(layer.mesh instanceof THREE.InstancedMesh, '是 InstancedMesh');

  layer.begin();
  layer.add(10, 20, 3, 0.5);
  layer.add(11, 21, 4, 0.25);
  layer.end();
  eq(layer.mesh.count, 2, '登记 2 个 ⇒ 画 2 个');
  ok(layer.mesh.visible, '有阴影时可见');
  const a = layer.mesh.instanceMatrix.array;
  near(a[12], 10, 1e-6, '第 1 个 x');
  near(a[13], 20, 1e-6, '第 1 个 y');
  near(a[14], 3 + SHADOW_LIFT, 1e-6, '第 1 个 z = 脚下地面 + 抬离量');
  near(a[0], 1, 1e-6, '半径 0.5 ⇒ 直径 1');
  near(a[16], 0.5, 1e-6, '第 2 个:半径 0.25 ⇒ 直径 0.5');

  layer.begin();
  layer.add(Number.NaN, 0, 0, 1);
  layer.add(0, 0, 0, 0);
  layer.add(0, 0, 0, -1);
  layer.add(0, 0, Number.POSITIVE_INFINITY, 1);
  layer.end();
  eq(layer.stats.count, 0, '坏数与非正半径都不登记');
  eq(layer.mesh.count, 0, '空帧 count 归零');
  ok(!layer.mesh.visible, '一个阴影都没有时整层不画(省掉那一次 draw call)');

  layer.begin();
  for (let i = 0; i < SHADOW_CAPACITY + 7; i++) layer.add(i, i, 0, 0.4);
  layer.end();
  eq(layer.stats.count, SHADOW_CAPACITY, '登记数封顶在容量');
  eq(layer.stats.dropped, 7, '被丢弃的如实计数');
  eq(layer.mesh.count, SHADOW_CAPACITY, '画出来的数量封顶');
  eq(scene.children.length, 1, '实体再多,场景里仍只有这一个阴影对象(draw call 不随人数增长)');

  layer.dispose();
  eq(scene.children.length, 0, 'dispose 之后从场景摘干净');
});

test('FND214-11 立牌特效层:站着不变形;走起来才摇摆弹跳;改的是自己的材质,不污染共享材质', () => {
  const fx = createSpriteFx();
  const shared = sharedSkin();
  const mate = new THREE.Sprite(shared);   /* 同款的另一个立牌 */
  const sp = skinnedSprite(shared);

  for (let i = 0; i < 60; i++) stepFrame(fx, 'mob:a', sp, 5, 100, i * 16.7);
  eq(sp.position.z, 2, '站着不弹');
  eq(sp.scale.x, 3.75, '站着不压扁(宽)');
  eq(sp.scale.y, 3.75, '站着不压扁(高)');
  eq(sp.material.rotation, 0, '站着不歪');
  ok(sp.material !== shared, '被管的立牌换成了自己的材质');
  ok(sp.material.map === shared.map, '贴图仍是同一份(不多占显存)');
  ok(mate.material === shared, '同款的另一个立牌仍用共享材质');

  let x = 5;
  let maxRot = 0;
  let maxBob = 0;
  let minSy = Number.POSITIVE_INFINITY;
  let maxSy = 0;
  for (let i = 0; i < 90; i++) {
    x += 3 / 60;
    stepFrame(fx, 'mob:a', sp, x, 100, 1000 + i * 16.7);
    maxRot = Math.max(maxRot, Math.abs(sp.material.rotation));
    maxBob = Math.max(maxBob, sp.position.z - 2);
    const sx = sp.scale.x / 3.75;
    const sy = sp.scale.y / 3.75;
    ok(Math.abs(sx * sy - 1) < 1e-9, `第 ${i} 帧压扁拉长时面积应守恒,实得 ${sx * sy}`);
    minSy = Math.min(minSy, sy);
    maxSy = Math.max(maxSy, sy);
  }
  ok(maxRot > SWAY_MAX_RAD * 0.5 && maxRot <= SWAY_MAX_RAD + 1e-9, `走起来应摇摆且不越限,实得 ${maxRot}`);
  ok(maxBob > BOB_MAX_CELLS * 0.5 && maxBob <= BOB_MAX_CELLS + 1e-9, `走起来应弹跳且不越限,实得 ${maxBob}`);
  ok(minSy < 1 - SQUASH_MAX * 0.5 && maxSy > 1 + SQUASH_MAX * 0.5, `应有压扁也有拉长:${minSy} ~ ${maxSy}`);
  eq(shared.rotation, 0, '共享材质的 rotation 没被改');
  near(shared.color.r, 1, 1e-9, '共享材质的颜色没被改');
  eq(mate.material.rotation, 0, '同款立牌不会跟着歪');

  for (let i = 0; i < 120; i++) stepFrame(fx, 'mob:a', sp, x, 100, 3000 + i * 16.7);
  eq(sp.material.rotation, 0, '停下后摆回正');
  eq(sp.position.z, 2, '停下后落回地面');
  eq(sp.scale.x, 3.75, '停下后尺寸回到基准');
});

test('FND214-12 受击闪白只闪自己;昼夜乘色;换皮重新取基准;被摘走的立牌不残留状态', () => {
  const fx = createSpriteFx();
  const shared = sharedSkin();
  const sp = skinnedSprite(shared);
  for (let i = 0; i < 5; i++) stepFrame(fx, 'mob:a', sp, 5, 100, i * 16);
  near(sp.material.color.r, 1, 1e-6, '没挨打时是原色');

  stepFrame(fx, 'mob:a', sp, 5, 60, 1000);   /* 血量 100 → 60 */
  const peakR = sp.material.color.r;
  near(peakR, 1 + FLASH_BOOST, 1e-6, `受击瞬间应被冲到 1 + FLASH_BOOST 倍,实得 ${peakR}`);
  stepFrame(fx, 'mob:a', sp, 5, 60, 1000 + HIT_FLASH_MS / 2);
  const midR = sp.material.color.r;
  ok(midR > 1 && midR < peakR, `半程应介于原色与峰值之间:1 < ${midR} < ${peakR}`);
  stepFrame(fx, 'mob:a', sp, 5, 60, 1000 + HIT_FLASH_MS + 1);
  near(sp.material.color.r, 1, 1e-6, 'HIT_FLASH_MS 之后回到原色');
  stepFrame(fx, 'mob:a', sp, 5, 90, 2000);
  near(sp.material.color.r, 1, 1e-6, '血量上升不闪');
  near(shared.color.r, 1, 1e-9, '共享材质没被闪白污染');

  const sb = skinnedSprite(shared);
  stepFrame(fx, 'mob:b', sb, 5, 10, 2000);
  near(sb.material.color.r, 1, 1e-6, '第一次见到就是低血量,不算受击');

  fx.setTint(0.5, 0.6, 1);
  stepFrame(fx, 'mob:b', sb, 5, 10, 3000);
  ok(sb.material.color.r < 0.5 && sb.material.color.g < 0.5, `乘色应压暗红绿分量,实得 ${sb.material.color.r} / ${sb.material.color.g}`);
  near(sb.material.color.b, 1, 1e-6, '蓝分量乘 1 不变');

  const block = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xff8a5c }));
  block.scale.set(2, 2, 1);
  fx.setTint(1, 1, 1);
  stepFrame(fx, 'mob:c', block, 5, 100, 4000);
  near(block.material.color.g, new THREE.Color(0xff8a5c).g, 1e-6, '无贴图的色块保留自己的颜色');

  const skin2 = sharedSkin();
  const sw = skinnedSprite(shared);
  stepFrame(fx, 'mob:d', sw, 5, 100, 5000);
  sw.material = skin2;                        /* 模拟换皮:换材质 + 改尺寸 */
  sw.scale.set(2, 2, 1);
  stepFrame(fx, 'mob:d', sw, 5, 100, 5016);
  near(sw.scale.x, 2, 1e-9, '换皮改了尺寸 ⇒ 以新尺寸为基准,不是旧基准');
  ok(sw.material !== skin2 && sw.material.map === skin2.map, '换皮后重新换成自己的材质,贴图用新皮肤的');

  fx.beginFrame();
  fx.endFrame();
  eq(fx.stats.tracked, 0, '本帧没出现的键被清掉');
  fx.dispose();
});

test('FND214-13 头顶标识层:四种标识各一个 InstancedMesh;人再多也只有 4 个对象;朝向跟随相机;NONE 与坏数不登记', () => {
  const scene = new THREE.Scene();
  const layer = createNpcMarkLayer(scene);
  ok(layer !== null, '前置:node 下也能建出标识层');
  if (layer === null) return;
  eq(scene.children.length, 4, '4 种标识 ⇒ 场景里 4 个对象');

  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, -1024, 4096);
  cam.position.set(300, 300, 300);
  cam.up.set(0, 0, 1);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;

  layer.begin();
  for (let i = 0; i < 60; i++) layer.add(i % 2 === 0 ? NpcMark.EXCLAIM : NpcMark.QUESTION, i, 2 * i, 3, i * 0.1);
  layer.add(NpcMark.NONE, 1, 1, 1, 0);
  layer.add(NpcMark.LOCK, Number.NaN, 0, 0, 0);
  layer.add(NpcMark.SCROLL, 7, 8, 9, 0);
  layer.end(e, 1234);
  eq(layer.stats.byMark.EXCLAIM, 30, '感叹号 30 个');
  eq(layer.stats.byMark.QUESTION, 30, '问号 30 个');
  eq(layer.stats.byMark.SCROLL, 1, '卷轴 1 个');
  eq(layer.stats.byMark.LOCK, 0, '坏数的锁不登记');
  eq(layer.stats.total, 61, 'NONE 与坏数都不计入');
  eq(scene.children.length, 4, '60 多个标识,场景里仍只有 4 个对象(最多 4 次 draw call)');

  const a = layer.meshes[NpcMark.SCROLL].instanceMatrix.array;
  const len = (i: number): number => Math.hypot(a[i], a[i + 1], a[i + 2]);
  near(len(0), MARK_WORLD_SIZE, 1e-5, '实例的横轴长度 = 标识边长');
  near(len(4), MARK_WORLD_SIZE, 1e-5, '实例的纵轴长度 = 标识边长');
  const dotRight = (a[0] * e[0] + a[1] * e[1] + a[2] * e[2]) / MARK_WORLD_SIZE;
  const dotUp = (a[4] * e[4] + a[5] * e[5] + a[6] * e[6]) / MARK_WORLD_SIZE;
  ok(dotRight > 0.9999, `横轴应与相机的右方向一致,点积 ${dotRight}`);
  ok(dotUp > 0.9999, `纵轴应与相机的上方向一致,点积 ${dotUp}`);
  const off = Math.hypot(a[12] - 7, a[13] - 8, a[14] - 9);
  ok(off <= 0.12 + 1e-5, `上下浮动不超过振幅,实得偏移 ${off}`);

  layer.begin();
  const cap = layer.meshes[NpcMark.EXCLAIM].instanceMatrix.count;
  for (let i = 0; i < cap + 5; i++) layer.add(NpcMark.EXCLAIM, i, 0, 0, 0);
  layer.end(e, 0);
  eq(layer.meshes[NpcMark.EXCLAIM].count, cap, '封顶在容量');
  eq(layer.stats.dropped, 5, '被丢弃的如实计数');
  eq(scene.children.length, 4, '再多也还是 4 个对象');

  layer.begin();
  layer.end(e, 0);
  ok(Object.values(layer.meshes).every((m) => !m.visible), '一个标识都没有时整层不画');
  layer.dispose();
  eq(scene.children.length, 0, 'dispose 之后摘干净');
});

test('FND214-14 boot.ts 真的消费这些层(注入验证):删掉任一接线点,判据必须转红', () => {
  const raw = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  /* 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  const needles = [
    'createContactShadows(scene)', 'createSpriteFx()', 'createNpcMarkLayer(scene)',
    'contactShadows?.add(', 'spriteFx.step(', 'markLayer?.add(', 'pickNpcMark(', 'contactShadowRadius(',
    'contactShadows?.dispose()', 'markLayer?.dispose()', 'spriteFx.dispose()',
  ];
  const detector = (code: string): boolean => needles.every((n) => code.includes(n));
  ok(detector(src), 'boot.ts 应当创建三个层、每帧喂数、dispose 时释放');
  for (const victim of needles) {
    ok(!detector(src.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
});


/* ═════════════════════ 补判据:改坏验证 r1 里存活的缺陷 ═════════════════════
 *
 * 第一轮改坏验证(104 个注入缺陷)有 45 个存活:纯曲线的相位 / 缓动、阴影贴图与半径下限、
 * 三个 three 层的材质与实例矩阵上传、boot.ts 里的登记点与每帧次序,原先的判据都没钉住。
 * 下面逐条补上。boot.ts 的部分只能读源码文本(node 下没有 WebGL),与 WS-FND-126 / 137 同一手法,
 * 且每一处都做了「只删一处」的注入验证;行为层面的证据在真浏览器截图的像素统计里。
 */

/** boot.ts 去注释后的代码:说明文字里会引用这些名字,拿原文去 includes 会让判据恒真。 */
function bootCode(): string {
  const raw = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  return raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

function countOf(code: string, needle: string): number {
  return code.split(needle).length - 1;
}

test('FND214-15 步态跟踪:相位只跟走过的距离、传送不甩相位、起步收步有缓动、坏位置整帧忽略', () => {
  /* 原地不动:再多帧相位也不动(按帧推进的实现在这里会漂) */
  const idle = makeWalkTrack();
  for (let i = 0; i < 30; i++) stepWalkTrack(idle, 5, 6, 1 / 60);
  eq(idle.phase, 0, '站着不动相位不该走');
  eq(idle.speed, 0, '站着不动步速为 0');

  /* 同一段 3.5 格(小于传送阈值)一步走完或拆成 70 步,终点相位一致,且等于 advanceWalkPhase 给的值 */
  const once = makeWalkTrack();
  stepWalkTrack(once, 0, 0, 1 / 60);
  stepWalkTrack(once, 3.5, 0, 1 / 60);
  const split = makeWalkTrack();
  stepWalkTrack(split, 0, 0, 1 / 60);
  for (let i = 1; i <= 70; i++) stepWalkTrack(split, i * 0.05, 0, 1 / 60);
  ok(once.phase > 0, '走了 3.5 格相位必须前进(防空实现)');
  ok(circDist(once.phase, advanceWalkPhase(0, 3.5)) < 1e-9, `一步走完的相位应等于 advanceWalkPhase(0, 3.5),实得 ${once.phase}`);
  ok(circDist(once.phase, split.phase) < 1e-9, `拆步后相位应一致:${once.phase} vs ${split.phase}`);

  /* 传送(一帧挪超过 WALK_TELEPORT_CELLS):不算走过,相位与步速都不被甩,但位置要跟上 */
  const tp = makeWalkTrack();
  stepWalkTrack(tp, 0, 0, 1 / 60);
  stepWalkTrack(tp, WALK_TELEPORT_CELLS * 25, 0, 1 / 60);
  eq(tp.phase, 0, '传送不该甩相位');
  eq(tp.speed, 0, '传送不该甩出一个巨大的步速');
  eq(tp.x, WALK_TELEPORT_CELLS * 25, '位置要跟上,否则下一帧又被当成传送');

  /* 步速低通:起步第一帧不是方波,匀速一秒后收敛,收步第一帧不是瞬停 */
  const sm = makeWalkTrack();
  stepWalkTrack(sm, 0, 0, 1 / 60);
  stepWalkTrack(sm, 0.05, 0, 1 / 60);   /* 瞬时速度 3 格/秒 */
  ok(sm.speed > 0 && sm.speed < 1.5, `起步第一帧步速应缓动(0 < v < 1.5),实得 ${sm.speed}`);
  for (let i = 2; i <= 60; i++) stepWalkTrack(sm, i * 0.05, 0, 1 / 60);
  near(sm.speed, 3, 0.01, '匀速走一秒后步速应收敛到 3 格/秒');
  const steady = sm.speed;
  stepWalkTrack(sm, 60 * 0.05, 0, 1 / 60);
  ok(sm.speed > steady * 0.5 && sm.speed < steady, `收步第一帧步速应缓降而不是瞬停,实得 ${sm.speed}(稳态 ${steady})`);

  /* 坏位置整帧忽略:不写进跟踪,也不毒化相位与步速 */
  const bad = makeWalkTrack();
  stepWalkTrack(bad, 1, 1, 1 / 60);
  stepWalkTrack(bad, Number.NaN, 1, 1 / 60);
  eq(bad.x, 1, 'NaN 位置不该写进跟踪');
  ok(Number.isFinite(bad.phase) && Number.isFinite(bad.speed), 'NaN 位置不该毒化相位与步速');
});

test('FND214-16 倒着走也是在迈步:同样的距离,正走与倒走的相位一样', () => {
  for (const d of [0.3, 1, 2.4, 5]) {
    ok(circDist(advanceWalkPhase(0.3, -d), advanceWalkPhase(0.3, d)) < 1e-9, `距离 ${d}:倒走与正走的相位应一致`);
  }
});

test('FND214-17 姿态的关键帧:落脚压扁、腾空到顶拉长;摇摆在两个顶点各向一侧摆到最大(左右各一次)', () => {
  const pose = (turn: number): ReturnType<typeof walkPose> => walkPose(turn * TAU, WALK_FULL_SPEED);
  for (const turn of [0, 0.5]) {
    const s = pose(turn);
    near(s.bob, 0, 1e-9, `相位 ${turn} 圈:落脚瞬间 bob 为 0`);
    near(s.sway, 0, 1e-9, `相位 ${turn} 圈:落脚瞬间摇摆过中线`);
    near(s.sy, 1 - SQUASH_MAX, 1e-9, `相位 ${turn} 圈:落脚瞬间压扁到最扁`);
  }
  for (const turn of [0.25, 0.75]) {
    const a = pose(turn);
    near(a.bob, BOB_MAX_CELLS, 1e-9, `相位 ${turn} 圈:腾空到顶时 bob 最大`);
    near(a.sy, 1 + SQUASH_MAX, 1e-9, `相位 ${turn} 圈:腾空到顶时拉到最长`);
  }
  near(pose(0.25).sway, SWAY_MAX_RAD, 1e-9, '第一个顶点向一侧摆到最大');
  near(pose(0.75).sway, -SWAY_MAX_RAD, 1e-9, '第二个顶点向另一侧摆到最大');
});

test('FND214-18 阴影贴图是软边圆盘(圆心实、四周透、中间渐变、颜色深);极小的立牌也有半径下限', () => {
  const n = SHADOW_TEX_SIZE;
  const px = shadowRgba();
  eq(px.length, n * n * 4, '缓冲长度');
  const alpha = (x: number, y: number): number => px[(y * n + x) * 4 + 3];
  ok(alpha(n / 2, n / 2) >= 240, `圆心应近乎不透明,实得 ${alpha(n / 2, n / 2)}`);
  for (const [x, y] of [[0, 0], [n - 1, 0], [0, n - 1], [n - 1, n - 1]] as const) {
    eq(alpha(x, y), 0, `四角应全透明(${x},${y})`);
  }
  for (const [x, y] of [[0, n / 2], [n - 1, n / 2], [n / 2, 0], [n / 2, n - 1]] as const) {
    ok(alpha(x, y) <= 16, `圆周应近乎透明(${x},${y}),实得 ${alpha(x, y)}`);
  }
  let soft = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = alpha(x, y);
      if (a > 16 && a < 240) soft++;
    }
  }
  ok(soft / (n * n) >= 0.4, `软边:半透明的过渡像素应占四成以上,实得 ${(soft / (n * n)).toFixed(3)}`);
  let prev = 256;
  for (let x = n / 2; x < n; x++) {
    const a = alpha(x, n / 2);
    ok(a <= prev, `自圆心向外 alpha 不该回升(x=${x}):${prev} → ${a}`);
    prev = a;
  }
  const c = ((n / 2) * n + n / 2) * 4;
  ok(0.2126 * px[c] + 0.7152 * px[c + 1] + 0.0722 * px[c + 2] <= 80, '阴影应是深色');
  for (const size of [0.01, 0.1, 0.3]) {
    const r = contactShadowRadius(size);
    ok(r >= 0.15 && r <= 0.9, `极小的立牌 ${size} 也该有看得见的阴影半径(有下限),实得 ${r}`);
  }
});

test('FND214-19 阴影层与标识层的材质与绘制次序:阴影半透明、不写深度、先于立牌画;标识不测深度、不吃雾、最后画', () => {
  const scene = new THREE.Scene();
  const shadows = createContactShadows(scene);
  const marks = createNpcMarkLayer(scene);
  ok(shadows !== null && marks !== null, '前置:两层都建得出来');
  if (shadows === null || marks === null) return;
  const sm = shadows.mesh.material;
  eq(sm.transparent, true, '阴影要走半透明通道');
  near(sm.opacity, SHADOW_ALPHA, 1e-9, '阴影的不透明度 = SHADOW_ALPHA');
  eq(sm.depthWrite, false, '阴影不写深度:否则会挡住后画的立牌下半身');
  eq(sm.depthTest, true, '阴影要测深度:被地形、墙体挡住的脚不该透出阴影');
  ok(shadows.mesh.renderOrder < 0, `阴影先于所有立牌绘制(renderOrder < 0),实得 ${shadows.mesh.renderOrder}`);
  eq(shadows.mesh.frustumCulled, false, '实例逐帧搬动,开着视锥剔除会让阴影凭空消失');
  const want = shadowRgba();
  const data = sm.map.image.data;
  ok(data.length === want.length && data.every((v: number, i: number) => v === want[i]), '阴影贴图就是程序化的软边圆盘');
  for (const m of MARKS) {
    const mesh = marks.meshes[m];
    const mat = mesh.material;
    eq(mat.transparent, true, `${m} 走半透明通道`);
    eq(mat.depthTest, false, `${m} 不测深度:信息层不该被相邻立牌 / 墙体遮住`);
    eq(mat.depthWrite, false, `${m} 不写深度`);
    eq(mat.fog, false, `${m} 不吃雾:夜里任务提示更需要被看见`);
    eq(mesh.frustumCulled, false, `${m} 关视锥剔除`);
    ok(mesh.renderOrder > 0, `${m} 最后画(renderOrder > 0),实得 ${mesh.renderOrder}`);
    ok(mesh.renderOrder > shadows.mesh.renderOrder, `${m} 晚于阴影画`);
  }
  shadows.dispose();
  marks.dispose();
});

test('FND214-20 实例矩阵每次提交都上传;标识的上下浮动按相位错开、幅度有界、随时间推进;贴图按 v 向上翻好', () => {
  const scene = new THREE.Scene();
  const shadows = createContactShadows(scene);
  const layer = createNpcMarkLayer(scene);
  ok(shadows !== null && layer !== null, '前置:两层都建得出来');
  if (shadows === null || layer === null) return;

  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, -1024, 4096);
  cam.position.set(300, 300, 300);
  cam.up.set(0, 0, 1);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;

  /* 提交一次 ⇒ 版本号涨一次(three 靠它决定要不要把实例矩阵重新传给显卡;不涨 ⇒ 阴影 / 标识冻在首帧) */
  const v0 = shadows.mesh.instanceMatrix.version;
  shadows.begin();
  shadows.add(1, 2, 3, 0.5);
  shadows.end();
  ok(shadows.mesh.instanceMatrix.version > v0, '阴影层提交后实例矩阵版本号要涨');
  const w0 = layer.meshes.EXCLAIM.instanceMatrix.version;
  layer.begin();
  layer.add(NpcMark.EXCLAIM, 7, 8, 9, 0);
  layer.add(NpcMark.EXCLAIM, 7, 8, 9, Math.PI / 2);
  layer.end(e, 0);
  ok(layer.meshes.EXCLAIM.instanceMatrix.version > w0, '标识层提交后实例矩阵版本号要涨');

  /* 浮动:相位 0 的在 t=0 处于中线,相位 π/2 的已在顶点;偏移沿相机「上」方向,幅度 = MARK_BOB_AMPLITUDE */
  const a = layer.meshes.EXCLAIM.instanceMatrix.array;
  const up = [e[4], e[5], e[6]];
  const off = (i: number): number[] => [a[i * 16 + 12] - 7, a[i * 16 + 13] - 8, a[i * 16 + 14] - 9];
  const len = (v: number[]): number => Math.hypot(v[0], v[1], v[2]);
  const alongUp = (v: number[]): number => v[0] * up[0] + v[1] * up[1] + v[2] * up[2];
  ok(len(off(0)) < 1e-5, `相位 0、t=0 时应在基准点,实得偏移 ${len(off(0))}`);
  near(len(off(1)), MARK_BOB_AMPLITUDE, 1e-5, '相位 π/2 时应在顶点;相位被忽略则两个标识会同步');
  near(alongUp(off(1)), MARK_BOB_AMPLITUDE, 1e-5, '浮动沿相机「上」方向');
  /* 时间推进:相位 0 的标识过 1/4 周期到顶点、1/2 周期回中线、3/4 周期到另一侧最低点 */
  layer.end(e, MARK_BOB_PERIOD_MS / 4);
  near(alongUp(off(0)), MARK_BOB_AMPLITUDE, 1e-5, '过 1/4 周期应到顶点(不浮动 / 时间没推进都会红)');
  layer.end(e, MARK_BOB_PERIOD_MS / 2);
  ok(len(off(0)) < 1e-5, '过 1/2 周期应回到中线');
  layer.end(e, (3 * MARK_BOB_PERIOD_MS) / 4);
  near(alongUp(off(0)), -MARK_BOB_AMPLITUDE, 1e-5, '过 3/4 周期到另一侧的最低点');

  /* 贴图朝向:markRgba 是图像顺序(第 0 行在上),DataTexture 的第 0 行是 v=0、即四边形下沿 ⇒ 上传前必须上下翻一遍 */
  const n = NPC_MARK_TEX_SIZE;
  const row = n * 4;
  const ex = markRgba(NpcMark.EXCLAIM);
  let asym = 0;
  for (let y = 0; y < n / 2; y++) {
    for (let k = 0; k < row; k++) if (ex[y * row + k] !== ex[(n - 1 - y) * row + k]) asym++;
  }
  ok(asym > 100, `前置:叹号上下不对称,翻没翻才看得出来(不对称字节 ${asym})`);
  for (const m of MARKS) {
    const data = layer.meshes[m].material.map.image.data;
    const src = markRgba(m);
    let wrong = 0;
    for (let y = 0; y < n; y++) {
      for (let k = 0; k < row; k++) if (data[(n - 1 - y) * row + k] !== src[y * row + k]) wrong++;
    }
    eq(wrong, 0, `${m} 的贴图应把第 y 行放到第 ${n - 1} - y 行(上下翻好)`);
  }
  shadows.dispose();
  layer.dispose();
});

test('FND214-21 立牌特效层的收尾:摘走 / 整体释放时克隆的材质 dispose;追踪数如实;返回基准宽度;坏乘色不毒化', () => {
  const shared = sharedSkin();

  /* 摘走:本帧没出现的键,它克隆的材质必须 dispose(漏了 ⇒ 每死一只怪漏一份材质) */
  const fx = createSpriteFx();
  const a = skinnedSprite(shared);
  stepFrame(fx, 'mob:a', a, 5, 100, 0);
  eq(fx.stats.tracked, 1, '见到 1 个立牌 ⇒ 追踪 1 个');
  let disposed = 0;
  a.material.addEventListener('dispose', () => { disposed += 1; });
  fx.beginFrame();
  fx.endFrame();
  eq(disposed, 1, '被摘走的立牌,它克隆的材质应被 dispose 一次');
  eq(fx.stats.tracked, 0, '摘走后追踪数归零');

  /* 同一帧两个立牌 ⇒ 追踪 2 个;整体 dispose 释放全部 */
  const b = skinnedSprite(shared);
  const c = skinnedSprite(shared);
  fx.beginFrame();
  fx.step('mob:b', b, 5, 6, 100, 0, 1 / 60);
  fx.step('mob:c', c, 5, 6, 100, 0, 1 / 60);
  fx.endFrame();
  eq(fx.stats.tracked, 2, '同一帧两个立牌 ⇒ 追踪 2 个');
  let disposedAll = 0;
  b.material.addEventListener('dispose', () => { disposedAll += 1; });
  c.material.addEventListener('dispose', () => { disposedAll += 1; });
  fx.dispose();
  eq(disposedAll, 2, 'fx.dispose 应释放所有克隆的材质');
  eq(fx.stats.tracked, 0, 'fx.dispose 后追踪数归零');

  /* step 返回的是基准宽度:走起来被压扁 / 拉长时它不跟着变(阴影不该一步一抖) */
  const fx2 = createSpriteFx();
  const w = skinnedSprite(shared);
  let x = 5;
  let maxDev = 0;
  for (let i = 0; i < 90; i++) {
    x += 3 / 60;
    w.position.set(x, 6, 2);
    fx2.beginFrame();
    const base = fx2.step('mob:w', w, x, 6, 100, i * 16.7, 1 / 60);
    fx2.endFrame();
    near(base, 3.75, 1e-9, `第 ${i} 帧返回的应是基准宽度`);
    maxDev = Math.max(maxDev, Math.abs(w.scale.y - 3.75));
  }
  ok(maxDev > 0.05, `前置:走路时立牌确实被压扁 / 拉长了(否则上面的断言没有意义),最大偏差 ${maxDev}`);

  /* 坏乘色(NaN / Infinity)被丢弃,不毒化颜色 */
  const fx3 = createSpriteFx();
  const t = skinnedSprite(shared);
  fx3.setTint(0.5, 0.6, 1);
  stepFrame(fx3, 'mob:t', t, 5, 100, 0);
  const r0 = t.material.color.r;
  fx3.setTint(Number.NaN, 0.2, 0.2);
  fx3.setTint(0.2, Number.POSITIVE_INFINITY, 0.2);
  stepFrame(fx3, 'mob:t', t, 5, 100, 16);
  ok(Number.isFinite(t.material.color.r) && Number.isFinite(t.material.color.g) && Number.isFinite(t.material.color.b),
    '坏乘色不该把颜色毒成 NaN');
  near(t.material.color.r, r0, 1e-9, '坏乘色被丢弃,颜色保持上一个好值');
  fx3.dispose();
  fx2.dispose();
});

test('FND214-22 boot.ts 接线细节(注入验证):每个登记点与每帧的先后次序都在,少一处判据必须转红', () => {
  const code = bootCode();
  /** [片段, 至少出现几次]:同一个调用在四处登记(本地玩家 / 远端实体与野怪 / NPC / Boss,Boss 是 WS-FND-243 加的)时,少一处就该红。 */
  const need: ReadonlyArray<readonly [string, number]> = [
    ['frameNowMs = now', 1],
    ['frameDtSec = dt / 1000', 1],
    ['beginSpriteFx();', 1],
    ['stepLocalPlayerFx(baseShown.gz);', 1],
    ['endSpriteFx();', 1],
    ['contactShadows?.begin()', 1],
    ['contactShadows?.add(', 4],
    /* 阴影贴地:起跳时立牌升空、影子必须留在地面,所以高度取地面(调用方传入的 groundZ / base.gz),不取立牌当前的 z */
    ['contactShadows?.add(playerMarker.position.x, playerMarker.position.y, groundZ,', 1],
    ['contactShadows?.add(sp.position.x, sp.position.y, base.gz,', 1],
    ['contactShadows?.end()', 1],
    ['spriteFx.beginFrame()', 1],
    ['spriteFx.step(', 4],
    ['spriteFx.endFrame()', 1],
    ['markLayer?.begin()', 1],
    ['markLayer?.add(', 1],
    ['markLayer?.end(cam, frameNowMs)', 1],
    /* ★ WS-FND-284(有意改期望):第二参从「有静态差事就是可接」(`n.quest !== undefined`,叹号恒亮)换成逐玩家进度折出来的 `questOffer.canAccept`;
       取数 `npcQuestOfferFor(n)` 一并钉住,少了它第二参就没有来源。两条仍是「恰好 1 处」的精确字面量,不是放宽。 */
    ['const questOffer = npcQuestOfferFor(n);', 1],
    ['foldNpcFacts(npcFacts, questOffer.canAccept, bountyFactsFor(n.id))', 1],
    ['n.quest !== undefined && markLayer === null', 1],
  ];
  /** 每帧的先后:开张(含本地玩家)在远端实体登记之前;收尾在渲染之前(放到渲染之后 ⇒ 阴影 / 标识晚一帧)。 */
  const order: readonly RegExp[] = [
    /beginSpriteFx\(\);\s*stepLocalPlayerFx\(baseShown\.gz\);\s*reconcileEntitySprites\(\);/,
    /endSpriteFx\(\);\s*syncTerrainCamera\(mat, camera\);\s*updateNameplates\(\);\s*renderer\.render\(scene, camera\);/,
  ];
  const detector = (c: string): boolean => (
    need.every(([s, min]) => countOf(c, s) >= min) && order.every((r) => r.test(c))
  );
  ok(detector(code), 'boot.ts 的登记点与每帧次序应齐全');
  for (const [s, min] of need) {
    /* String.replace 只换第一处:多处登记的片段「只少一处」也必须红 */
    ok(!detector(code.replace(s, 'XX_removed_XX')), `注入(只删掉一处 \`${s}\`,共需 ${min} 处)后判据必须转红`);
  }
  const late = code.replace(order[1], (m: string) => `${m.replace('endSpriteFx();', '')} endSpriteFx();`);
  ok(!detector(late), '注入(收尾挪到渲染之后)后判据必须转红');
  const noBegin = code.replace(order[0], (m: string) => m.replace('beginSpriteFx();', ''));
  ok(!detector(noBegin), '注入(去掉每帧开张)后判据必须转红');
});

test('FND214-23 弹跳叠在摆好的高度上、不累加:位置只摆一次(NPC 路径)时走起来不飘高、停下回到原高度', () => {
  const shared = sharedSkin();
  const fx = createSpriteFx();
  const sp = skinnedSprite(shared);   /* 位置只在这里摆一次(z = 2),之后每帧只交给特效层,与 boot.ts 里 NPC 立牌的用法一致 */
  let x = 5;
  let maxLift = 0;
  for (let i = 0; i < 120; i++) {
    x += 3 / 60;
    fx.beginFrame();
    fx.step('npc:a', sp, x, 6, Number.NaN, i * 16.7, 1 / 60);
    fx.endFrame();
    const lift = sp.position.z - 2;
    ok(lift >= -1e-9 && lift <= BOB_MAX_CELLS + 1e-9,
      `第 ${i} 帧抬升 ${lift} 应落在 [0, ${BOB_MAX_CELLS}] 内(逐帧累加会一路飘高)`);
    maxLift = Math.max(maxLift, lift);
  }
  ok(maxLift > BOB_MAX_CELLS * 0.5, `前置:走起来确实在弹(否则上面的断言没有意义),最大抬升 ${maxLift}`);
  for (let i = 0; i < 120; i++) {
    fx.beginFrame();
    fx.step('npc:a', sp, x, 6, Number.NaN, 4000 + i * 16.7, 1 / 60);
    fx.endFrame();
  }
  near(sp.position.z, 2, 1e-9, '停下后应回到摆好的高度');
  fx.dispose();
});

report('WS-FND-214');
