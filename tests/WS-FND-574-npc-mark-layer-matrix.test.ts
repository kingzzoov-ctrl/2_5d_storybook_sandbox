/**
 * WS-FND-574 · NPC 头顶任务标识层(`three/npc_mark_layer.ts`)里 WS-FND-214 没有钉死的部分。
 *
 * 为什么单拎出来测:214 对这一层断言了「4 个对象」「NONE 与坏数不登记」「封顶 + dropped 计数」「轴与相机一致」,
 * 但有三类漏洞会让玩家屏幕上的标识悄悄变样,而 214 抓不到(每一项都有对应变异的实测,见 cg4_findings.md 第 6 节;214 抓得到的另行注明):
 *   · 期望值取自被测模块(`MARK_WORLD_SIZE` / `MARK_BOB_PERIOD_MS`):
 *     把边长 1.0 改成 0.5、周期 1600 改成 800,214 照样全绿 ⇒ 标识缩小一半 / 起伏快一倍
 *     (振幅改 0.3、容量 48 改 4 则被 FND214-13 抓到,变异 L02 / L03 实测,不在此列);
 *   · 相机取等距位姿 (300,300,300),右 / 上 / 后三根轴的三个分量几乎相等,纵轴与后轴的分量互换测不出
 *     (变异 L16 / L22 实测;横轴互换 L17 被 214 抓到,不在此列);
 *   · 没碰的分支:`enabled` 开关、`begin()` 对 total / dropped 的清零(对各类计数的清零 214 有断言)、`end()` 的 nowMs 坏数、
 *     Infinity / 相位坏数、矩阵 w 分量、贴图采样 / 色彩空间 / 上传、`dispose()` 是否真释放网格 / 几何 / 材质 / 贴图
 *     (只数场景子节点 214 抓得到)、建层失败只 warn 一次。
 *
 * 守住的是十二条语义(括号里是玩家屏幕上会错成什么):
 *   1 四个设计常量按字面量钉住:边长 1.0、容量 48、浮动振幅 0.12、周期 1600 ms;建层后四类网格都空且不画(标识大小 / 一屏上限 / 起伏)
 *   2 实例矩阵逐分量 = 相机右 × 边长、上 × 边长、后、位置 + 上 × 浮动;w 分量 0 0 0 1(标识歪了或倒了);用不对称位姿,分量互换会被抓
 *   3 浮动沿相机「上」方向、幅度 0.12、周期 1600 ms、相位错开(多个居民的标识同步上下蹦)
 *   4 坏数(NONE、任一分量 NaN / ±Infinity)不登记也不占槽位;全 0 与负坐标是合法的(标识出现在地图原点或 NaN 位置)
 *   5 四类各归各的网格:数量、可见性、位置互不串(问号画成叹号)
 *   6 容量:默认 48 的最后一个实例位置写对、超出的丢弃并如实计数、计数跨类累加;`begin()` 把 total / dropped / byMark 全部清零(标识凭空消失 / 残影)
 *   7 `enabled = false` 之后 `end()` 一律不显示,但登记照常计数;恢复后再显示(差分截图开关)
 *   8 `end()` 的 nowMs 是坏数(NaN / ±Infinity)时按 0 处理,矩阵里不出现 NaN(一个坏时钟让所有标识消失)
 *   9 贴图:线性采样、sRGB、不生成 mipmap、已上传、行序已按 v 向上翻好(标识锯齿 / 发灰 / 一片黑 / 上下颠倒)
 *  10 `dispose()` 真的释放网格 / 几何 / 材质 / 贴图各一次(漏释放 ⇒ 每次进出场景漏显存)
 *  11 建层失败返回 null、场景里不留残片、整个进程只 warn 一次且带上真实错误
 *  12 几何是宽高各 1、以原点为中心的平面方片(几何自己放大会让标识变大,与矩阵里的边长相乘)
 *
 * 读真实导出:`createNpcMarkLayer` 与 `three` 的真 `InstancedMesh` / `DataTexture` / 正交相机;
 * 期望值一律是字面量或由相机矩阵的字段算出,不从被测模块取。
 *
 * 不钉的东西(没有公开入参能触发 / 钉了等于钉实现):
 *   · 建层中途失败不在场景里留半层(只有 capacity 为负这一种失败,它在第 1 个网格就抛,不会走到 `scene.add`);
 *   · 实例矩阵的 `DynamicDrawUsage`(只是性能提示,不影响画面);
 *   · 第三根轴(后向)不乘边长:边长为 1 时乘不乘等价。
 *
 * 运行:`tsx tests/WS-FND-574-npc-mark-layer-matrix.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
// @ts-expect-error three 没有类型声明文件(与 npc_mark_layer.ts / WS-FND-214 同一处理,不是笔误)
import * as THREE from 'three';
import { NPC_MARK_TEX_SIZE, NpcMark, markRgba } from '../client/src/stage/npc_marks.ts';
import {
  MARK_BOB_AMPLITUDE, MARK_BOB_PERIOD_MS, MARK_CAPACITY, MARK_WORLD_SIZE, createNpcMarkLayer,
} from '../client/src/three/npc_mark_layer.ts';

type Layer = NonNullable<ReturnType<typeof createNpcMarkLayer>>;
const MARKS = [NpcMark.EXCLAIM, NpcMark.QUESTION, NpcMark.SCROLL, NpcMark.LOCK] as const;
type Drawn = (typeof MARKS)[number];

/** 不对称位姿:相机在 (300,120,200) 看向原点,Z 向上 ⇒ 右 / 上 / 后三根轴的分量两两不同 */
function asymmetricCameraElements(): number[] {
  const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, -1024, 4096);
  cam.position.set(300, 120, 200);
  cam.up.set(0, 0, 1);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  return Array.from(cam.matrixWorld.elements as ArrayLike<number>);
}
const CAM = asymmetricCameraElements();
const RIGHT = [CAM[0]!, CAM[1]!, CAM[2]!];
const UP = [CAM[4]!, CAM[5]!, CAM[6]!];
const BACK = [CAM[8]!, CAM[9]!, CAM[10]!];

function mustCreate(capacity?: number): { layer: Layer; scene: { children: unknown[] } } {
  const scene = new THREE.Scene();
  const layer = capacity === undefined ? createNpcMarkLayer(scene) : createNpcMarkLayer(scene, capacity);
  ok(layer !== null, '前提:标识层建得出来');
  return { layer: layer as Layer, scene };
}

/** 读第 i 个实例的 16 个矩阵元素(列主序:右 / 上 / 后 / 位置) */
function inst(layer: Layer, mark: Drawn, i: number): number[] {
  const a = layer.meshes[mark].instanceMatrix.array as ArrayLike<number>;
  return Array.from({ length: 16 }, (_, k) => a[i * 16 + k]!);
}

const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

test('FND574-1 四个设计常量按字面量钉住;建层后四类网格各一个、都是空的、都不画', () => {
  /* 设计档:改它们是设计决定,改的人必须同时改这里(与 WS-FND-166 的 PANEL_ALPHA_MIN 同一做法)。 */
  eq(MARK_WORLD_SIZE, 1, '标识边长 1.0 世界单位(屏上约 24px × 缩放档)');
  eq(MARK_CAPACITY, 48, '每类标识的实例容量 48');
  eq(MARK_BOB_AMPLITUDE, 0.12, '浮动振幅 0.12 世界单位');
  eq(MARK_BOB_PERIOD_MS, 1600, '浮动周期 1600 毫秒');

  const { layer, scene } = mustCreate();
  eq(scene.children.length, 4, '4 类标识 ⇒ 场景里 4 个对象');
  eq(Object.keys(layer.meshes).sort(), ['EXCLAIM', 'LOCK', 'QUESTION', 'SCROLL'], '网格只有四类,没有 NONE');
  eq(Object.keys(layer.stats.byMark).sort(), ['EXCLAIM', 'LOCK', 'QUESTION', 'SCROLL'], '分类计数也只有四类');
  for (const m of MARKS) {
    eq(layer.meshes[m].count, 0, `${m} 建层后一个实例都不画(没有 end() 之前不该有东西上屏)`);
    eq(layer.meshes[m].visible, false, `${m} 建层后整类不可见`);
    eq(layer.stats.byMark[m], 0, `${m} 建层后计数 0`);
  }
  eq([layer.stats.total, layer.stats.dropped], [0, 0], '建层后 total / dropped 都是 0');
  eq(layer.enabled, true, '默认开启');
  layer.dispose();
});

test('FND574-2 实例矩阵逐分量:右 × 边长、上 × 边长、后、位置 + 上 × 浮动;w 分量 0 0 0 1(不对称相机位姿)', () => {
  /* 前提:三根轴的分量两两相差够大,分量互换的改坏才测得出 */
  for (const [name, axis] of [['右', RIGHT], ['上', UP], ['后', BACK]] as const) {
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) {
      ok(Math.abs(axis[i]! - axis[j]!) > 0.05, `前提:相机${name}轴的分量 ${i} 与 ${j} 要有区别(${axis[i]} vs ${axis[j]})`);
    }
  }
  ok(Math.abs(dot(RIGHT, UP)) < 1e-6 && Math.abs(dot(UP, BACK)) < 1e-6, '前提:三根轴两两正交');

  const { layer } = mustCreate();
  layer.begin();
  layer.add(NpcMark.EXCLAIM, 7, 8, 9, 0);
  layer.end(CAM, 0); /* 相位 0、时间 0 ⇒ 浮动恰为 0,位置就是登记的基准点 */
  const a = inst(layer, NpcMark.EXCLAIM, 0);
  for (let k = 0; k < 3; k += 1) {
    near(a[k]!, RIGHT[k]! * 1, 1e-6, `横轴分量 ${k} = 相机右轴分量 × 边长 1`);
    near(a[4 + k]!, UP[k]! * 1, 1e-6, `纵轴分量 ${k} = 相机上轴分量 × 边长 1`);
    near(a[8 + k]!, BACK[k]!, 1e-6, `第三轴分量 ${k} = 相机后轴分量`);
  }
  eq([a[3], a[7], a[11], a[15]], [0, 0, 0, 1], '每一列的 w:0 0 0 1(放射矩阵,不是投影)');
  eq([a[12], a[13], a[14]], [7, 8, 9], '位置 = 登记的基准点(浮动为 0 时)');
  layer.dispose();
});

test('FND574-3 浮动:沿相机「上」方向、振幅 0.12、周期 1600 ms、按相位错开;偏移与「上」平行', () => {
  const { layer } = mustCreate();
  const A = 0.12;
  const phases = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
  layer.begin();
  for (const ph of phases) layer.add(NpcMark.EXCLAIM, 7, 8, 9, ph);
  /* 相位 φ、时间 t(ms):偏移 = 0.12 × sin(2π × t / 1600 + φ),全部用字面量算好 */
  const table: Array<[number, number[]]> = [
    [0, [0, A, 0, -A]],
    [400, [A, 0, -A, 0]],
    [800, [0, -A, 0, A]],
    [1200, [-A, 0, A, 0]],
    [1600, [0, A, 0, -A]],
  ];
  for (const [t, want] of table) {
    layer.end(CAM, t);
    for (let i = 0; i < phases.length; i += 1) {
      const m = inst(layer, NpcMark.EXCLAIM, i);
      const d = [m[12]! - 7, m[13]! - 8, m[14]! - 9];
      const along = dot(d, UP);
      near(along, want[i]!, 1e-5, `t=${t}ms 相位 ${i}:沿上方向的偏移应为 ${want[i]},实得 ${along}`);
      const perp = Math.hypot(d[0]! - along * UP[0]!, d[1]! - along * UP[1]!, d[2]! - along * UP[2]!);
      ok(perp < 1e-5, `t=${t}ms 相位 ${i}:偏移里不许有垂直于「上」的分量(实得 ${perp})`);
    }
  }
  layer.dispose();
});

test('FND574-4 坏数不登记也不占槽位:NONE、任一分量 NaN / ±Infinity;全 0 与负坐标是合法的', () => {
  const { layer } = mustCreate();
  layer.begin();
  const nan = Number.NaN;
  const inf = Number.POSITIVE_INFINITY;
  layer.add(NpcMark.NONE, 1, 2, 3, 0);
  layer.add(NpcMark.EXCLAIM, nan, 2, 3, 0);
  layer.add(NpcMark.EXCLAIM, 1, nan, 3, 0);
  layer.add(NpcMark.EXCLAIM, 1, 2, nan, 0);
  layer.add(NpcMark.EXCLAIM, 1, 2, 3, nan);
  layer.add(NpcMark.EXCLAIM, inf, 2, 3, 0);
  layer.add(NpcMark.EXCLAIM, 1, -inf, 3, 0);
  layer.add(NpcMark.EXCLAIM, 1, 2, inf, 0);
  layer.add(NpcMark.EXCLAIM, 1, 2, 3, inf);
  layer.add(NpcMark.EXCLAIM, inf, -inf, 0, 0); /* 两个无穷相消成 NaN,也必须拒绝 */
  eq([layer.stats.total, layer.stats.dropped, layer.stats.byMark.EXCLAIM], [0, 0, 0], '坏数一个都不登记、也不算丢弃');

  layer.add(NpcMark.EXCLAIM, 7, 8, 9, 0);
  layer.end(CAM, 0);
  eq(layer.meshes.EXCLAIM.count, 1, '坏数之后的第一个合法登记是唯一的实例');
  eq(inst(layer, NpcMark.EXCLAIM, 0).slice(12, 15), [7, 8, 9], '它落在第 0 个槽位:坏数没有占位');

  layer.begin();
  layer.add(NpcMark.QUESTION, 0, 0, 0, 0);
  layer.add(NpcMark.QUESTION, -3, -4, -5, -1);
  eq(layer.stats.byMark.QUESTION, 2, '全 0 与负坐标 / 负相位都是合法登记(不能用 !x 之类的真假判断)');
  layer.end(CAM, 0);
  const q1 = inst(layer, NpcMark.QUESTION, 1);
  near(q1[12]! - (-3), -0.12 * Math.sin(1) * UP[0]!, 1e-5, '负相位 −1 弧度的浮动按 sin(−1) 算(x 分量)');
  layer.dispose();
});

test('FND574-5 四类各归各的网格:数量 / 可见性 / 位置互不串;同类按登记顺序排', () => {
  const { layer } = mustCreate();
  layer.begin();
  layer.add(NpcMark.EXCLAIM, 1, 1, 1, 0);
  layer.add(NpcMark.QUESTION, 2, 2, 2, 0);
  layer.add(NpcMark.EXCLAIM, 3, 3, 3, 0);
  layer.add(NpcMark.SCROLL, 4, 4, 4, 0);
  layer.add(NpcMark.QUESTION, 5, 5, 5, 0);
  layer.add(NpcMark.QUESTION, 6, 6, 6, 0);
  layer.end(CAM, 0);
  eq(MARKS.map((m) => layer.meshes[m].count), [2, 3, 1, 0], '数量:叹号 2、问号 3、卷轴 1、锁 0');
  eq(MARKS.map((m) => layer.meshes[m].visible), [true, true, true, false], '没有登记的那一类整类不画');
  eq(MARKS.map((m) => layer.stats.byMark[m]), [2, 3, 1, 0], 'stats.byMark 与网格数量一致');
  eq([layer.stats.total, layer.stats.dropped], [6, 0], 'total = 各类之和');
  const xs = (m: Drawn, n: number): number[] => Array.from({ length: n }, (_, i) => inst(layer, m, i)[12]!);
  eq(xs(NpcMark.EXCLAIM, 2), [1, 3], '叹号网格里只有叹号的位置,且按登记顺序');
  eq(xs(NpcMark.QUESTION, 3), [2, 5, 6], '问号网格里只有问号的位置,且按登记顺序');
  eq(xs(NpcMark.SCROLL, 1), [4], '卷轴网格里只有卷轴的位置');
  layer.dispose();
});

test('FND574-6 容量:默认 48 的最后一个实例写对、超出的丢弃并计数、计数跨类累加;begin() 全部清零且槽位从头复用', () => {
  const { layer } = mustCreate();
  layer.begin();
  for (let i = 0; i < 49; i += 1) layer.add(NpcMark.EXCLAIM, i + 1, 0, 0, 0);
  layer.add(NpcMark.QUESTION, 100, 0, 0, 0);
  layer.end(CAM, 0);
  eq(layer.meshes.EXCLAIM.count, 48, '第 49 个被丢弃,画出来的恰为 48(容量字面量)');
  eq([layer.stats.dropped, layer.stats.byMark.EXCLAIM, layer.stats.total], [1, 48, 49], '丢弃 1、叹号 48、总数 48 + 1 个问号');
  eq(layer.meshes.QUESTION.count, 1, '叹号满了不影响问号(各类独立计数)');
  near(inst(layer, NpcMark.EXCLAIM, 0)[12]!, 1, 1e-6, '第 0 个实例是第 1 个登记的');
  near(inst(layer, NpcMark.EXCLAIM, 47)[12]!, 48, 1e-6, '第 47 个(最后一格)是第 48 个登记的:缓冲区大小与容量一致');

  layer.begin();
  eq([layer.stats.total, layer.stats.dropped], [0, 0], 'begin() 清零 total 与 dropped');
  eq(MARKS.map((m) => layer.stats.byMark[m]), [0, 0, 0, 0], 'begin() 清零各类计数');
  layer.add(NpcMark.LOCK, 9, 9, 9, 0);
  layer.end(CAM, 0);
  eq(MARKS.map((m) => layer.meshes[m].count), [0, 0, 0, 1], '新一帧只有这一个标识,上一帧的不残留');
  eq(MARKS.map((m) => layer.meshes[m].visible), [false, false, false, true], '没有登记的类整类不画');
  eq(inst(layer, NpcMark.LOCK, 0).slice(12, 15), [9, 9, 9], '新一帧从第 0 个槽位写起');
  layer.dispose();

  /* 自定义容量:丢弃计数跨类累加,被丢弃的不覆盖已登记的 */
  const small = mustCreate(3).layer;
  small.begin();
  for (let i = 1; i <= 5; i += 1) small.add(NpcMark.EXCLAIM, i, 0, 0, 0);
  small.end(CAM, 0);
  eq([small.meshes.EXCLAIM.count, small.stats.dropped, small.stats.total], [3, 2, 3], '容量 3:画 3 个、丢 2 个');
  eq([0, 1, 2].map((i) => inst(small, NpcMark.EXCLAIM, i)[12]), [1, 2, 3], '保留的是先登记的三个,后来的不覆盖它们');
  small.begin();
  small.add(NpcMark.EXCLAIM, 1, 0, 0, 0);
  small.add(NpcMark.EXCLAIM, 2, 0, 0, 0);
  small.add(NpcMark.EXCLAIM, 3, 0, 0, 0);
  small.add(NpcMark.EXCLAIM, 4, 0, 0, 0);
  small.add(NpcMark.QUESTION, 1, 0, 0, 0);
  small.add(NpcMark.QUESTION, 2, 0, 0, 0);
  small.add(NpcMark.QUESTION, 3, 0, 0, 0);
  small.add(NpcMark.QUESTION, 4, 0, 0, 0);
  small.add(NpcMark.QUESTION, 5, 0, 0, 0);
  eq(small.stats.dropped, 1 + 2, 'dropped 跨类累加:叹号 1 + 问号 2');
  small.dispose();
});

test('FND574-7 enabled 开关:关掉后 end() 一律不显示但登记照常计数;在 end() 时刻读取;恢复后再显示', () => {
  const { layer } = mustCreate();
  layer.begin();
  layer.add(NpcMark.EXCLAIM, 1, 1, 1, 0);
  layer.add(NpcMark.SCROLL, 2, 2, 2, 0);
  layer.enabled = false;
  eq(layer.enabled, false, '开关读回 false');
  layer.end(CAM, 0);
  eq(MARKS.map((m) => layer.meshes[m].visible), [false, false, false, false], '关闭后所有类都不可见(差分截图靠它)');
  eq(layer.stats.total, 2, '关闭不影响登记计数(boot 的自检仍读得到)');
  layer.enabled = true;
  eq(layer.enabled, true, '开关读回 true');
  layer.end(CAM, 0);
  eq(MARKS.map((m) => layer.meshes[m].visible), [true, false, true, false], '恢复后有登记的类重新可见');
  layer.dispose();
});

test('FND574-8 end() 的 nowMs 是坏数(NaN / ±Infinity)时按 0 处理:矩阵里没有 NaN,且与 nowMs=0 完全一致', () => {
  const { layer } = mustCreate();
  layer.begin();
  layer.add(NpcMark.EXCLAIM, 7, 8, 9, Math.PI / 2);
  layer.add(NpcMark.LOCK, -1, 2, -3, 1);
  layer.end(CAM, 0);
  const want = [inst(layer, NpcMark.EXCLAIM, 0), inst(layer, NpcMark.LOCK, 0)];
  near(dot(want[0]!.slice(12, 15).map((v, k) => v - [7, 8, 9][k]!), UP), 0.12, 1e-5, '前提:相位 π/2、时间 0 时偏移恰为 +振幅');
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    layer.end(CAM, bad);
    const got = [inst(layer, NpcMark.EXCLAIM, 0), inst(layer, NpcMark.LOCK, 0)];
    ok(got.every((m) => m.every((v) => Number.isFinite(v))), `nowMs=${bad}:矩阵里不许出现 NaN / Infinity`);
    eq(got, want, `nowMs=${bad} 按 0 处理,结果与 nowMs=0 逐元素相同`);
  }
  layer.dispose();
});

test('FND574-9 贴图:线性放大 / 缩小、sRGB、不生成 mipmap、已上传;四类各用自己的贴图与材质', () => {
  const { layer } = mustCreate();
  const maps = new Set<unknown>();
  const mats = new Set<unknown>();
  for (const m of MARKS) {
    const mat = layer.meshes[m].material;
    const tex = mat.map;
    eq(tex.magFilter, THREE.LinearFilter, `${m} 放大用线性采样(最近邻会出锯齿方块)`);
    eq(tex.minFilter, THREE.LinearFilter, `${m} 缩小用线性采样(默认的 mipmap 过滤在没有 mipmap 时会变黑)`);
    eq(tex.generateMipmaps, false, `${m} 不生成 mipmap`);
    eq(tex.colorSpace, THREE.SRGBColorSpace, `${m} 贴图按 sRGB 解释(否则整体发灰发白)`);
    ok(tex.version >= 1, `${m} 贴图已标记上传(version=${tex.version};没上传 ⇒ 标识是一片黑)`);
    maps.add(tex);
    mats.add(mat);
  }
  eq(maps.size, 4, '四类四张贴图,互不共用');
  eq(mats.size, 4, '四类四份材质,互不共用');

  /* 行序:`markRgba` 是图像顺序(第 0 行在上),DataTexture 的第 0 行是四边形下沿 ⇒ 上传的贴图第 y 行 = 源图第 n-1-y 行。
     不翻 ⇒ 叹号倒着挂在居民头顶,不报错、只有眼睛看得出。214 在「贴图按 v 向上翻好」里也钉了这一点,这里重复一条是为了本套件
     自己的变异证明不依赖别的套件(取真实的 `markRgba` 当源,不造夹具)。 */
  const n = NPC_MARK_TEX_SIZE;
  const row = n * 4;
  const exclaim = markRgba(NpcMark.EXCLAIM);
  let asym = 0;
  for (let y = 0; y < n / 2; y += 1) {
    for (let k = 0; k < row; k += 1) if (exclaim[y * row + k] !== exclaim[(n - 1 - y) * row + k]) asym += 1;
  }
  ok(asym > 100, `前提:叹号上下不对称,翻没翻才看得出来(不对称字节 ${asym})`);
  for (const m of MARKS) {
    const data = layer.meshes[m].material.map.image.data as ArrayLike<number>;
    const src = markRgba(m);
    eq(data.length, src.length, `${m} 贴图字节数 = 源图字节数`);
    let wrong = 0;
    for (let y = 0; y < n; y += 1) {
      for (let k = 0; k < row; k += 1) if (data[(n - 1 - y) * row + k] !== src[y * row + k]) wrong += 1;
    }
    eq(wrong, 0, `${m} 贴图第 y 行 = 源图第 ${n - 1} - y 行(上传前已翻行)`);
  }
  layer.dispose();
});

test('FND574-10 dispose():网格、几何、材质、贴图各释放恰好一次;场景摘干净', () => {
  const { layer, scene } = mustCreate();
  const counts = new Map<unknown, { kind: string; n: number }>();
  const watch = (obj: { addEventListener(t: string, f: () => void): void }, kind: string): void => {
    if (counts.has(obj)) return;
    const rec = { kind, n: 0 };
    counts.set(obj, rec);
    obj.addEventListener('dispose', () => { rec.n += 1; });
  };
  for (const m of MARKS) {
    const mesh = layer.meshes[m];
    watch(mesh, `${m} 网格`);
    watch(mesh.geometry, '几何');
    watch(mesh.material, `${m} 材质`);
    watch(mesh.material.map, `${m} 贴图`);
  }
  ok(counts.size >= 13, `前提:至少 4 网格 + 1 几何 + 4 材质 + 4 贴图(实得 ${counts.size})`);
  layer.dispose();
  for (const rec of counts.values()) eq(rec.n, 1, `${rec.kind} 释放恰好一次`);
  eq(scene.children.length, 0, '场景里一个标识对象都不剩');
});

test('FND574-11 建层失败:返回 null、场景不留残片、整个进程只 warn 一次且带上真实错误', () => {
  const warns: unknown[][] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]): void => { warns.push(a); };
  let r1: unknown;
  let r2: unknown;
  let leftover = -1;
  try {
    const scene = new THREE.Scene();
    r1 = createNpcMarkLayer(scene, -1); /* 负容量 ⇒ Float32Array 抛 RangeError */
    r2 = createNpcMarkLayer(scene, -1);
    leftover = scene.children.length;
  } finally {
    console.warn = orig;
  }
  eq(r1, null, '第一次失败返回 null(调用方按「没有头顶标识」继续)');
  eq(r2, null, '第二次失败也返回 null');
  eq(leftover, 0, '失败后场景里没有残片');
  eq(warns.length, 1, '连续两次失败只 warn 一次(每帧 warn 会把控制台刷满)');
  ok(String(warns[0]![0]).includes('[npc_mark_layer]'), 'warn 带模块名,控制台里找得到来源');
  ok(warns[0]![1] instanceof Error, 'warn 的第二个参数是真实的错误对象(不是只剩一句话)');
});

test('FND574-12 几何:宽高各 1、厚 0、以原点为中心的方片 ⇒ 屏上边长 = 几何边长 × 矩阵轴长 = 1.0;不偏心', () => {
  const { layer } = mustCreate();
  for (const m of MARKS) {
    const g = layer.meshes[m].geometry;
    g.computeBoundingBox();
    const b = g.boundingBox;
    near(b.max.x - b.min.x, 1, 1e-9, `${m} 几何宽 1(几何自己放大会让标识比设计档大)`);
    near(b.max.y - b.min.y, 1, 1e-9, `${m} 几何高 1`);
    near(b.max.z - b.min.z, 0, 1e-9, `${m} 几何是平面(厚 0)`);
    near(b.max.x + b.min.x, 0, 1e-9, `${m} 水平居中(标识挂在头顶正中,不偏向一侧)`);
    near(b.max.y + b.min.y, 0, 1e-9, `${m} 垂直居中`);
  }
  layer.dispose();
});

report('WS-FND-574');
