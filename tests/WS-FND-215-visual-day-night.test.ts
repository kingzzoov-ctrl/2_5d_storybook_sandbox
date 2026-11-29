/**
 * WS-FND-215 · 昼夜色温:光照颜色与雾随世界时钟平滑插值(白昼暖金 / 黄昏琥珀 / 黑夜靛蓝)。
 *
 * 守的是三件事:
 *   - 一整天里光、天色、雾色**连续**变化(不许在某个钟点「啪」地跳一下),且 24 点与 0 点首尾相接;
 *   - 色温方向对:白天暖金且最亮,黄昏更暖更暗,夜里偏靛蓝且最暗,夜的界线与服务端同口径;
 *   - 本地占位钟的一天长度与服务端 `WORLD_DAY_SEC` 同值(服务端暂未下行昼夜时钟,见汇报),
 *     并且 `three/boot.ts` 真的在消费这套插值(删掉调用点判据必须转红)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-215-visual-day-night.test.ts`
 */
import { readFileSync } from 'node:fs';
import { eq, inRange, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  LOCAL_CLOCK_START_HOUR, LOCAL_DAY_SEC, dayNightLook, hourFromLocalClock, type DayNightLook,
} from '../client/src/stage/day_night.ts';
import { TERRAIN_VCOLOR_FRAG, TERRAIN_VCOLOR_VERT } from '../client/src/stage/terrain_vcolor.ts';

const luma = (c: readonly number[]): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** 三盏灯合起来的「光能」:强度 × 亮度之和,用来比一天里哪个钟点最亮。 */
function energy(l: DayNightLook): number {
  return l.keyIntensity * luma(l.key) + l.fillIntensity * luma(l.fill) + l.ambientIntensity * luma(l.ambient);
}

/** 把所有会写进场景的数摊平,按字段给出「相邻采样允许的最大跳变」。 */
function flat(l: DayNightLook): number[] {
  return [
    ...l.sky, ...l.key, l.keyIntensity, ...l.fill, l.fillIntensity, ...l.ambient, l.ambientIntensity,
    ...l.spriteTint, l.night, l.fogNear, l.fogFar,
  ];
}
const FIELD_NAMES = [
  'sky.r', 'sky.g', 'sky.b', 'key.r', 'key.g', 'key.b', 'keyI', 'fill.r', 'fill.g', 'fill.b', 'fillI',
  'amb.r', 'amb.g', 'amb.b', 'ambI', 'tint.r', 'tint.g', 'tint.b', 'night', 'fogNear', 'fogFar',
];
/* 雾距的一步上限取该量全幅(白天与深夜之差)的 4%,与颜色(全幅 ≤ 1、上限 0.04)同一比例:
   不把某个具体的雾距数字写死 —— 白天的雾推远一点,判据不该跟着改数。一个真正的跳变
   (一步走完一大段)远超 4%,改坏验证里注入阶跃缺陷确认过它仍会红。 */
const FOG_STEP_FRACTION = 0.04;
const FOG_NEAR_STEP = FOG_STEP_FRACTION * Math.abs(dayNightLook(12).fogNear - dayNightLook(0).fogNear);
const FOG_FAR_STEP = FOG_STEP_FRACTION * Math.abs(dayNightLook(12).fogFar - dayNightLook(0).fogFar);
/** 1/30 小时一步:颜色 ≤ 0.04、强度 ≤ 0.06、雾距 ≤ 各自全幅的 4%。 */
const MAX_STEP = [
  0.04, 0.04, 0.04, 0.04, 0.04, 0.04, 0.06, 0.04, 0.04, 0.04, 0.06,
  0.04, 0.04, 0.04, 0.06, 0.04, 0.04, 0.04, 0.04, FOG_NEAR_STEP, FOG_FAR_STEP,
];

test('FND215-1 周期与归一:look(h) = look(h±24);坏数 / 超大数不抛,坏数落回正午', () => {
  for (const h of [0, 0.5, 5.25, 12, 18.75, 23.99]) {
    const a = flat(dayNightLook(h));
    for (const k of [-48, -24, 24, 48]) {
      const b = flat(dayNightLook(h + k));
      for (let i = 0; i < a.length; i++) near(a[i], b[i], 1e-9, `h=${h} k=${k} ${FIELD_NAMES[i]}`);
    }
  }
  const noon = flat(dayNightLook(12));
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const got = flat(dayNightLook(bad));
    for (let i = 0; i < noon.length; i++) near(got[i], noon[i], 1e-12, `坏数 ${bad} 应落回正午 ${FIELD_NAMES[i]}`);
  }
  ok(Number.isFinite(dayNightLook(1e9).keyIntensity), '超大小时数不该算出坏数');
});

test('FND215-2 连续:全天每 1/30 小时采样,相邻样本不跳变,24 点与 0 点首尾相接', () => {
  const STEP = 1 / 30;
  let prev = flat(dayNightLook(0));
  for (let h = STEP; h <= 24 + 1e-9; h += STEP) {
    const cur = flat(dayNightLook(h));
    for (let i = 0; i < cur.length; i++) {
      ok(Math.abs(cur[i] - prev[i]) <= MAX_STEP[i],
        `h=${h.toFixed(3)} ${FIELD_NAMES[i]} 跳变 ${prev[i].toFixed(4)} → ${cur[i].toFixed(4)}(上限 ${MAX_STEP[i]})`);
    }
    prev = cur;
  }
  const wrapA = flat(dayNightLook(23.999));
  const wrapB = flat(dayNightLook(0));
  for (let i = 0; i < wrapA.length; i++) {
    ok(Math.abs(wrapA[i] - wrapB[i]) <= MAX_STEP[i] * 0.1, `24→0 首尾不相接:${FIELD_NAMES[i]}`);
  }
});

test('FND215-3 值域:颜色 ∈ [0,1]、强度 ≥ 0、night ∈ [0,1]、雾距 0 ≤ near < far', () => {
  for (let h = 0; h < 24; h += 0.05) {
    const l = dayNightLook(h);
    const tag = `h=${h.toFixed(2)}`;
    for (const c of [l.sky, l.key, l.fill, l.ambient, l.spriteTint]) {
      for (const v of c) ok(v >= 0 && v <= 1 && Number.isFinite(v), `${tag} 颜色分量越界 ${v}`);
    }
    for (const v of [l.keyIntensity, l.fillIntensity, l.ambientIntensity]) ok(v >= 0 && Number.isFinite(v), `${tag} 强度非法 ${v}`);
    inRange(l.night, 0, 1, `${tag} night`);
    ok(l.fogNear >= 0 && l.fogNear < l.fogFar && Number.isFinite(l.fogFar), `${tag} 雾距非法 ${l.fogNear}/${l.fogFar}`);
  }
});

test('FND215-4 亮度:正午最亮;天黑前单调变暗、天亮前单调变亮;夜里不足白天的 40%', () => {
  const noon = energy(dayNightLook(12));
  for (let h = 0; h < 24; h += 0.1) {
    ok(energy(dayNightLook(h)) <= noon + 1e-9, `h=${h.toFixed(1)} 比正午还亮:${energy(dayNightLook(h))} > ${noon}`);
  }
  let prev = energy(dayNightLook(4.5));
  for (let h = 4.6; h <= 8.001; h += 0.1) {
    const e = energy(dayNightLook(h));
    ok(e >= prev - 1e-9, `h=${h.toFixed(1)} 天亮过程里变暗了:${prev} → ${e}`);
    prev = e;
  }
  prev = energy(dayNightLook(16));
  for (let h = 16.1; h <= 21.001; h += 0.1) {
    const e = energy(dayNightLook(h));
    ok(e <= prev + 1e-9, `h=${h.toFixed(1)} 天黑过程里变亮了:${prev} → ${e}`);
    prev = e;
  }
  const dusk = energy(dayNightLook(18));
  const night = energy(dayNightLook(0));
  ok(dusk < noon && dusk > night, `黄昏应介于正午与深夜之间:${night} < ${dusk} < ${noon}`);
  ok(night <= noon * 0.4, `深夜光能应不足白天的 40%:${night} vs ${noon}`);
});

test('FND215-5 色温:白天暖金、黄昏更暖、夜里偏靛蓝;天色夜暗昼亮;白天立牌不被染暗', () => {
  const day = dayNightLook(12);
  const dusk = dayNightLook(18);
  const night = dayNightLook(0);
  ok(day.key[0] - day.key[2] >= 0.1, `白天主光应偏暖(r-b ≥ 0.1),实得 ${day.key[0] - day.key[2]}`);
  ok(dusk.key[0] - dusk.key[2] > day.key[0] - day.key[2] + 0.2, '黄昏主光应比白天更暖');
  ok(night.key[2] - night.key[0] >= 0.2, `夜里主光应偏蓝(b-r ≥ 0.2),实得 ${night.key[2] - night.key[0]}`);
  ok(night.ambient[2] > night.ambient[0], '夜里环境光应偏蓝');
  ok(night.sky[2] > night.sky[0] && luma(night.sky) < 0.25, `夜空应暗且偏蓝,亮度 ${luma(night.sky)}`);
  ok(luma(day.sky) > 0.6, `白天天色应明亮,亮度 ${luma(day.sky)}`);
  ok(dusk.sky[0] - dusk.sky[2] >= 0.15, `黄昏天色应偏琥珀(r-b ≥ 0.15),实得 ${dusk.sky[0] - dusk.sky[2]}`);
  for (const v of day.spriteTint) ok(v >= 0.95, `白天立牌色调不该压暗,实得 ${v}`);
  ok(dusk.spriteTint[0] - dusk.spriteTint[2] >= 0.25, '黄昏立牌应染琥珀');
  ok(night.spriteTint[2] - night.spriteTint[0] >= 0.25, '夜里立牌应染靛蓝');
  ok(luma(night.spriteTint) < luma(day.spriteTint) - 0.3, '夜里立牌应明显变暗');
  ok(night.fogFar < day.fogFar, '夜里雾更浓(远界更近)');
});

test('FND215-6 夜的界线与服务端同口径:读 NIGHT_WINDOW,19 点起 / 6 点止都处在黄昏、黎明的过渡里', () => {
  const src = readFileSync(new URL('../server/src/wiring/components.ts', import.meta.url), 'utf8');
  const m = /NIGHT_WINDOW[^=]*=\s*Object\.freeze\(\{\s*startHour:\s*(\d+),\s*endHour:\s*(\d+)\s*\}\)/.exec(src);
  ok(m !== null, '前置:读得到服务端 NIGHT_WINDOW');
  const startHour = Number(m?.[1]);
  const endHour = Number(m?.[2]);
  inRange(dayNightLook(startHour).night, 0.3, 0.9, `夜起点 ${startHour}:00 应在黄昏过渡里`);
  inRange(dayNightLook(endHour).night, 0.2, 0.8, `夜止点 ${endHour}:00 应在黎明过渡里`);
  for (const h of [21, 22, 23.5, 0, 2, 4]) ok(dayNightLook(h).night >= 0.95, `${h} 点应是深夜,night=${dayNightLook(h).night}`);
  for (let h = 8; h <= 16; h += 0.5) ok(dayNightLook(h).night <= 0.02, `${h} 点应是白天,night=${dayNightLook(h).night}`);
});

test('FND215-7 本地占位钟:起点、半天、整天回到起点;结果落在 [0,24);坏数回到起点', () => {
  near(hourFromLocalClock(0), LOCAL_CLOCK_START_HOUR, 1e-9, '0 毫秒 = 起点钟点');
  near(hourFromLocalClock(LOCAL_DAY_SEC * 500), (LOCAL_CLOCK_START_HOUR + 12) % 24, 1e-9, '半天 = +12 点');
  near(hourFromLocalClock(LOCAL_DAY_SEC * 1000), LOCAL_CLOCK_START_HOUR, 1e-6, '整天回到起点');
  near(hourFromLocalClock(LOCAL_DAY_SEC * 1000 * 7 + 1234), hourFromLocalClock(1234), 1e-6, '多天后与同相位一致');
  ok(hourFromLocalClock(1000) > hourFromLocalClock(0) || LOCAL_CLOCK_START_HOUR > 23.9, '钟要往前走(防空实现)');
  for (const t of [0, 1, 12345, 9e9, -5000]) {
    const h = hourFromLocalClock(t);
    ok(h >= 0 && h < 24, `t=${t} 钟点 ${h} 越界`);
  }
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
    eq(hourFromLocalClock(bad), LOCAL_CLOCK_START_HOUR, `坏数 ${bad} 应回到起点`);
  }
});

test('FND215-8 占位钟的一天长度与服务端 WORLD_DAY_SEC 同值(服务端改了这里必须跟着改)', () => {
  const src = readFileSync(new URL('../server/src/sim/world_sim.ts', import.meta.url), 'utf8');
  const m = /static readonly WORLD_DAY_SEC\s*=\s*(\d+)\s*;/.exec(src);
  ok(m !== null, '前置:读得到服务端 WORLD_DAY_SEC');
  eq(LOCAL_DAY_SEC, Number(m?.[1]), '客户端占位钟一天长度 = 服务端世界日长度(秒)');
});

test('FND215-9 boot.ts 真的消费昼夜插值:写灯光 / 雾 / 天色,并挂调试钩子(注入验证)', () => {
  const raw = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  /* 先去注释再判:说明文字里会引用这些名字,拿原文去 includes 会让判据恒真。 */
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  const needles = [
    'dayNightLookInto(', 'hourFromLocalClock(', 'scene.fog = ', 'scene.background',
    'key.color.setRGB(', 'ambient.intensity = ', 'skyColor.setRGB(', 'sceneFog.near = ',
    'u.uDayOn.value = 1', 'spriteFx.setTint(', '__dayNightDebug',
  ];
  const detector = (code: string): boolean => needles.every((n) => code.includes(n));
  ok(detector(src), 'boot.ts 应当调用插值并写进场景(灯光 / 天色 / 雾 / 地形 uniform / 立牌乘色)');
  /* 用 split/join 整体替换:同一个名字在文件里出现不止一次(比如类型声明与赋值各一处)时,
     只换第一处会让「删掉它」的注入没删干净,判据假绿。 */
  for (const victim of needles) {
    ok(!detector(src.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
});

test('FND215-10 地形着色器:昼夜色调与雾被 uDayOn 门控;顶点 / 片元的 varying 一一对应;材质带中性默认值', () => {
  const varyings = (src: string): string[] => {
    const out: string[] = [];
    const re = /varying\s+(\w+)\s+(\w+)\s*;/g;
    let m: RegExpExecArray | null = re.exec(src);
    while (m !== null) {
      out.push(`${m[1]} ${m[2]}`);
      m = re.exec(src);
    }
    return out.sort();
  };
  eq(varyings(TERRAIN_VCOLOR_VERT), varyings(TERRAIN_VCOLOR_FRAG),
    '顶点与片元的 varying 必须一一对应(缺一个 ⇒ GLSL 链接失败 ⇒ 地形整块不画,且不抛异常)');
  ok(varyings(TERRAIN_VCOLOR_FRAG).includes('float vViewDepth'), '片元要读视空间深度(雾按它算)');

  const gated = (src: string): boolean => (
    src.includes('mix(vec3(1.0), uDayTint, uDayOn)')
    && src.includes('uDayOn * fogT * fogT * (3.0 - 2.0 * fogT)')
  );
  ok(gated(TERRAIN_VCOLOR_FRAG), '色调与雾都乘了 uDayOn(uDayOn = 0 ⇒ 旁路,输出与接线前相同)');
  ok(!gated(TERRAIN_VCOLOR_FRAG.split('uDayTint, uDayOn)').join('uDayTint, 1.0)')), '负对照:色调不再被门控 ⇒ 转红');
  ok(!gated(TERRAIN_VCOLOR_FRAG.split('uDayOn * fogT').join('fogT')), '负对照:雾不再被门控 ⇒ 转红');

  const asm = readFileSync(new URL('../client/src/three/stage_assembly.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  for (const name of ['uDayOn', 'uDayTint', 'uFogColor', 'uFogNear', 'uFogFar']) {
    ok(new RegExp(`uniform\\s+(float|vec3)\\s+${name}\\s*;`).test(TERRAIN_VCOLOR_FRAG), `片元声明了 ${name}`);
    ok(asm.includes(`mat.uniforms.${name} = {`), `材质给 ${name} 放了默认值(缺它 ⇒ 这个 uniform 未上传)`);
  }
  ok(asm.includes('mat.uniforms.uDayOn = { value: 0 }'), 'uDayOn 默认 0:boot 第一次写入前走中性路径');
});


/* ═════════════════════ 补判据:改坏验证 r1 里存活的缺陷 ═════════════════════ */

/** boot.ts 去注释后的代码:说明文字里会引用这些名字,拿原文去 includes 会让判据恒真。 */
function bootCode(): string {
  const raw = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  return raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

test('FND215-11 每盏灯各自随夜降光、各自平滑;夜里与黄昏的雾起点都比白天近(只比总光能会漏掉单盏灯不降)', () => {
  const day = dayNightLook(12);
  const dusk = dayNightLook(18.5);
  const night = dayNightLook(0);
  ok(night.keyIntensity < day.keyIntensity * 0.5, `夜里主光应不足白天的一半:${night.keyIntensity} vs ${day.keyIntensity}`);
  ok(night.fillIntensity < day.fillIntensity * 0.6, `夜里补光应明显变暗:${night.fillIntensity} vs ${day.fillIntensity}`);
  ok(night.ambientIntensity < day.ambientIntensity, `夜里环境光应更暗:${night.ambientIntensity} vs ${day.ambientIntensity}`);
  for (const k of ['keyIntensity', 'fillIntensity', 'ambientIntensity'] as const) {
    ok(dusk[k] < day[k] && dusk[k] > night[k], `黄昏的 ${k} 应介于夜与昼之间:${night[k]} < ${dusk[k]} < ${day[k]}`);
    let prev = dayNightLook(16)[k];
    for (let h = 16.1; h <= 21.001; h += 0.1) {
      const v = dayNightLook(h)[k];
      ok(v <= prev + 1e-9, `${k} 在天黑过程里变亮了(h=${h.toFixed(1)}):${prev} → ${v}`);
      prev = v;
    }
    prev = dayNightLook(4.5)[k];
    for (let h = 4.6; h <= 8.001; h += 0.1) {
      const v = dayNightLook(h)[k];
      ok(v >= prev - 1e-9, `${k} 在天亮过程里变暗了(h=${h.toFixed(1)}):${prev} → ${v}`);
      prev = v;
    }
  }
  ok(night.fogNear < day.fogNear, `夜里雾起点应比白天近:${night.fogNear} vs ${day.fogNear}`);
  ok(dusk.fogNear < day.fogNear && dusk.fogFar < day.fogFar,
    `黄昏的雾应比白天近:${dusk.fogNear}/${dusk.fogFar} vs ${day.fogNear}/${day.fogFar}`);
});

test('FND215-12 地形着色器的写法(注入验证):视深度取正、雾色用雾 uniform、先乘色调再算雾', () => {
  const vertNeed = [
    'vec4 viewPos = uView * uModel * vec4(position, 1.0);',
    'vViewDepth = -viewPos.z;',
    'gl_Position = uProjection * viewPos;',
  ];
  const fragNeed = [
    'float fogT = clamp((vViewDepth - uFogNear) / max(uFogFar - uFogNear, 0.0001), 0.0, 1.0);',
    'lit = mix(lit, uFogColor, uDayOn * fogT * fogT * (3.0 - 2.0 * fogT));',
  ];
  /* 相机看向 -z:镜头前方的点视空间 z 为负,所以深度 = -z;写反了雾永远不生效,且不报错。
     先乘色调、再算雾:雾色是「远处融进天色」,不该再被色调染一遍。 */
  const seq = ['vec3 lit = albedo', 'lit *= mix(vec3(1.0), uDayTint, uDayOn);', 'float fogT = clamp(', 'lit = mix(lit, uFogColor,', 'gl_FragColor ='];
  const vertOk = (v: string): boolean => vertNeed.every((s) => v.includes(s));
  const fragOk = (f: string): boolean => (
    fragNeed.every((s) => f.includes(s))
    && seq.every((s, i) => f.includes(s) && (i === 0 || f.indexOf(seq[i - 1]) < f.indexOf(s)))
  );
  ok(vertOk(TERRAIN_VCOLOR_VERT), '顶点着色器应算出视深度');
  ok(fragOk(TERRAIN_VCOLOR_FRAG), '片元着色器应按「乘色调 → 算雾 → 输出」的次序写');
  ok(!vertOk(TERRAIN_VCOLOR_VERT.replace('vViewDepth = -viewPos.z;', 'vViewDepth = viewPos.z;')),
    '注入(视深度符号反了)后判据必须转红');
  ok(!fragOk(TERRAIN_VCOLOR_FRAG.replace('lit = mix(lit, uFogColor,', 'lit = mix(lit, uDayTint,')),
    '注入(拿色调当雾色)后判据必须转红');
  ok(!fragOk(TERRAIN_VCOLOR_FRAG.replace('lit *= mix(vec3(1.0), uDayTint, uDayOn);', '')),
    '注入(没乘色调)后判据必须转红');
});

test('FND215-13 boot.ts 昼夜接线细节(注入验证):雾距带上相机距离、地形 uniform 逐个写入、图集立牌吃乘色', () => {
  const code = bootCode();
  const need = [
    'sceneFog.color.copy(skyColor)',
    'sceneFog.near = ORTHO_DISTANCE + l.fogNear',
    'sceneFog.far = ORTHO_DISTANCE + l.fogFar',
    'u.uFogColor.value.setRGB(',
    'u.uFogNear.value = ORTHO_DISTANCE + l.fogNear',
    'u.uFogFar.value = ORTHO_DISTANCE + l.fogFar',
    'u.uDayTint.value.setRGB(',
    'key.intensity = l.keyIntensity',
    'fill.color.setRGB(',
    'fill.intensity = l.fillIntensity',
    'ambient.color.setRGB(',
    'ambient.intensity = l.ambientIntensity',
    'm.color.copy(propTint)',
    'frameNowMs = now',
  ];
  const detector = (c: string): boolean => need.every((s) => c.includes(s));
  ok(detector(code), 'boot.ts 应把昼夜读数逐项写进灯光 / 雾 / 地形 uniform / 图集立牌材质');
  for (const s of need) {
    ok(!detector(code.replace(s, 'XX_removed_XX')), `注入(删掉 \`${s}\`)后判据必须转红`);
  }
});

report('WS-FND-215');
