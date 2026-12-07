/**
 * WS-FND-520 · **音频输出 `three/audio_out.ts` 的行为判据**(阶段 B / b5 车道,画面组)。
 *
 * ## 这套判据在守什么
 *
 * `audio_out.ts` 是手机上「点一下面板有叮一声、踩音高砖有音」的唯一出声口,
 * 此前没有任何套件点名它(67 个画面文件里唯一零覆盖)。出声路径错了不会有任何红:
 * 玩家只会觉得「没声音」「音不对」。本套件用假 `AudioContext` 记录每个节点的连接、
 * 调度时间与参数,守住**排进声卡的东西**:
 *
 * ```text
 * 无 AudioContext / resume 被拒 / resume 后仍 suspended  → 都不抛、awake 说真话
 * noteOn 的振荡器频率 = audio.ts 的权威频率(不许把音色 pitchRatio 乘两次)
 * ADSR 调度:t0 = currentTime + startSec,释放尾巴先于 osc.stop,单音有时长上限
 * 云钟的非谐分音(2.76f / 5.40f)真的被排进去,其余音色不多出分音
 * 每条音符都经 master 增益出声;结束后节点断开不泄漏
 * ```
 *
 * ## 判据
 *
 * | # | 判据 | 改坏了哪条会红 |
 * |---|------|----------------|
 * | FND520-1  | 宿主没有 AudioContext:不抛、contextState 为 none、noteOn / uiClick 仍返回并计数 | 去掉 `played += 1` 或空 ctx 兜底 ⇒ 红 |
 * | FND520-2  | 构造期 master 增益在 (0, 0.5] 且接到 destination | 删 `master.connect(ctx.destination)` ⇒ 整个页面静音 ⇒ 红 |
 * | FND520-3  | suspended 起步 awake 为假;resume 后 awake 为真;再 resume 不重复调 ctx.resume | 去掉幂等判断 ⇒ 调用 2 次 ⇒ 红 |
 * | FND520-4  | ctx.resume 被拒:不抛、awake 仍为假 | 去掉 try/catch ⇒ 打断指针事件回调 ⇒ 红 |
 * | FND520-5  | ctx.resume 成功但状态仍 suspended:awake 为假 | `awake = true` 无条件 ⇒ 红 |
 * | FND520-6  | 四个音色的振荡器频率 = `pitchFrequency(p) × 音色 pitchRatio`,失谐 = 音色表 | 把 pitchRatio 再乘一次 ⇒ 暖松木吉他低两个八度 ⇒ 红 |
 * | FND520-7  | 起音时刻 = currentTime + startSec;起点从近静音起;释放尾巴先于 osc.stop;终点回到近静音 | 去掉 currentTime / 缩短 stop ⇒ 爆音或截尾 ⇒ 红 |
 * | FND520-8  | 超长单音被夹在 4 s 加释放尾巴内,不是被缩短也不是不设限 | 去掉 `Math.min(MAX_NOTE_SEC…)` ⇒ 红 |
 * | FND520-9  | 云钟 = 基频 + BELL_PARTIAL_RATIOS 各一条分音;其余三个音色只有 1 个振荡器 | 分音条件写错 ⇒ 云钟只剩一根正弦 ⇒ 红 |
 * | FND520-10 | 每条音符的包络都接到 master;setMaster 夹在 0..1 | 包络直连 destination 绕过音量 ⇒ 红 |
 * | FND520-11 | 振荡器 onended 后自己与包络都断开 | 去掉 onended 清理 ⇒ 长跑节点泄漏 ⇒ 红 |
 * | FND520-12 | uiClick 默认返回 musicBoxSfx 的 Hz,其他音高与 pitchFrequency 一致;dispose 断开 master 并关 ctx | 公式偏一个半音 / 不关 ctx ⇒ 红 |
 * | FND520-13 | 包络峰值 = 音色峰值 × 力度 × 增益(uiClick 三因子精确);noteOn 下四个音色的峰值比例一致且精确等于力度,轻弹小于重弹 | 忽略力度 / 忽略音色增益表 ⇒ 力度键失效、音量与音色表脱钩 ⇒ 红 |
 * | FND520-14 | 云钟分音与基频同刻起音、不早于音符结束才停、电平为正且明显低于基频峰值 | 分音提前起音 / 一开始就停 / 电平盖过基频 ⇒ 红 |
 *
 * 已知口径:`resolveNote().gain` 已含力度,`play()` 不再另乘 velocity(修前 noteOn 的力度乘了两次,力度 0.9 听感 0.81;
 * 已修,用户授权)。FND520-13 对 noteOn 钉「峰值 ÷ (adsr.peak × 音色 gain) 精确等于力度」,全矩阵由 WS-FND-514 钉。
 *
 * 写法:`test()` 回调一律同步;`resume()` 是 async,先在顶层 await 里收集结果,再同步断言。
 * 假环境只在 `createAudio()` 构造期间挂 `globalThis.window`,构造完立刻撤掉。
 *
 * 没验到:真机浏览器里 `AudioContext` 的自动播放策略、手势解锁、扬声器实际出声,留给阶段 C。
 *
 * 运行:`node tests/WS-FND-520-audio-out.test.ts`(本机需带 tsx 的 NODE_OPTIONS,见任务书 §3)
 */

import { test, ok, eq, near, report } from '../shared/testing/harness.ts';
import { createAudio, type AudioHandle } from '../client/src/three/audio_out.ts';
import {
  BELL_PARTIAL_RATIOS,
  musicBoxSfx,
  pitchFrequency,
  timbreOf,
  type NoteEvent,
} from '../client/src/audio.ts';

/* ══════════════════ 假 AudioContext:只记录,不出声 ══════════════════ */

interface FakeParam {
  value: number;
  calls: Array<{ op: 'set' | 'lin' | 'exp'; v: number; t: number }>;
  setValueAtTime(v: number, t: number): void;
  linearRampToValueAtTime(v: number, t: number): void;
  exponentialRampToValueAtTime(v: number, t: number): void;
}

function makeParam(v = 0): FakeParam {
  const p: FakeParam = {
    value: v,
    calls: [],
    setValueAtTime(x, t) { p.calls.push({ op: 'set', v: x, t }); },
    linearRampToValueAtTime(x, t) { p.calls.push({ op: 'lin', v: x, t }); },
    exponentialRampToValueAtTime(x, t) { p.calls.push({ op: 'exp', v: x, t }); },
  };
  return p;
}

interface FakeNode {
  kind: 'gain' | 'osc';
  type: string;
  gain: FakeParam;
  frequency: FakeParam;
  detune: FakeParam;
  connected: unknown[];
  disconnected: number;
  started: number[];
  stopped: number[];
  onended: (() => void) | null;
  connect(target: unknown): unknown;
  disconnect(): void;
  start(t: number): void;
  stop(t: number): void;
}

function makeNode(kind: 'gain' | 'osc'): FakeNode {
  const n: FakeNode = {
    kind,
    type: '',
    gain: makeParam(1),
    frequency: makeParam(0),
    detune: makeParam(0),
    connected: [],
    disconnected: 0,
    started: [],
    stopped: [],
    onended: null,
    connect(target) { n.connected.push(target); return target; },
    disconnect() { n.disconnected += 1; },
    start(t) { n.started.push(t); },
    stop(t) { n.stopped.push(t); },
  };
  return n;
}

type ResumeMode = 'ok' | 'reject' | 'stay';

interface FakeCtx {
  state: string;
  currentTime: number;
  destination: object;
  nodes: FakeNode[];
  resumeCalls: number;
  closeCalls: number;
  createGain(): FakeNode;
  createOscillator(): FakeNode;
  resume(): Promise<void>;
  close(): Promise<void>;
}

/** resume 三种结局:ok = 变 running;reject = 抛错(自动播放被拒);stay = 成功返回但仍 suspended */
function makeCtx(mode: ResumeMode = 'ok', state = 'suspended', currentTime = 10): FakeCtx {
  const ctx: FakeCtx = {
    state,
    currentTime,
    destination: { kind: 'destination' },
    nodes: [],
    resumeCalls: 0,
    closeCalls: 0,
    createGain() { const n = makeNode('gain'); ctx.nodes.push(n); return n; },
    createOscillator() { const n = makeNode('osc'); ctx.nodes.push(n); return n; },
    async resume() {
      ctx.resumeCalls += 1;
      if (mode === 'reject') throw new Error('NotAllowedError');
      if (mode === 'ok') ctx.state = 'running';
    },
    async close() { ctx.closeCalls += 1; },
  };
  return ctx;
}

/** 构造期间挂假 window,构造完立刻撤掉;`ctx` 为 null = 宿主完全没有 AudioContext */
function build(ctx: FakeCtx | null): AudioHandle {
  const g = globalThis as unknown as { window?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, 'window');
  const prev = g.window;
  g.window = ctx ? { AudioContext: function () { return ctx; } } : {};
  try {
    return createAudio();
  } finally {
    if (had) g.window = prev;
    else delete g.window;
  }
}

function oscsOf(ctx: FakeCtx): FakeNode[] {
  return ctx.nodes.filter((n) => n.kind === 'osc');
}

/** 在已唤醒(running)的假 ctx 上弹一个音符;currentTime 固定 10,startSec 默认 0.25 */
function playNote(timbre: number, extra: Partial<NoteEvent> = {}): { ctx: FakeCtx; h: AudioHandle; oscs: FakeNode[]; master: FakeNode; ret: ReturnType<AudioHandle['noteOn']> } {
  const ctx = makeCtx('ok', 'running', 10);
  const h = build(ctx);
  const ret = h.noteOn({ pitch: 9, timbre, startSec: 0.25, durationSec: 0.5, velocity: 0.8, ...extra });
  return { ctx, h, oscs: oscsOf(ctx), master: ctx.nodes[0], ret };
}

/* ══════════════════ 先在顶层 await 里收集所有 async 结果 ══════════════════ */

const ctxOk = makeCtx('ok');
const hOk = build(ctxOk);
const okBefore = { awake: hOk.awake, state: hOk.contextState, calls: ctxOk.resumeCalls };
await hOk.resume();
const okAfter = { awake: hOk.awake, state: hOk.contextState, calls: ctxOk.resumeCalls };
await hOk.resume();
const okAgain = { awake: hOk.awake, calls: ctxOk.resumeCalls };

const ctxRej = makeCtx('reject');
const hRej = build(ctxRej);
let rejErr: unknown = null;
try {
  await hRej.resume();
} catch (e) {
  rejErr = e;
}
const rejAfter = { awake: hRej.awake, state: hRej.contextState, calls: ctxRej.resumeCalls };

const ctxStay = makeCtx('stay');
const hStay = build(ctxStay);
await hStay.resume();
const stayAfter = { awake: hStay.awake, state: hStay.contextState };

const hNone = build(null);
let noneErr: unknown = null;
try {
  await hNone.resume();
} catch (e) {
  noneErr = e;
}
const noneAfter = { awake: hNone.awake, state: hNone.contextState };

/* ══════════════════ 判据 ══════════════════ */

test('FND520-1 宿主没有 AudioContext:不抛、contextState 为 none、noteOn / uiClick 仍返回并计数', () => {
  eq(noneErr, null, 'resume() 在无 ctx 时不许抛');
  eq(noneAfter.state, 'none', 'contextState 必须诚实地说 none');
  eq(noneAfter.awake, false, '没有 ctx 就不可能醒着');
  const n1 = hNone.noteOn({ pitch: 9, timbre: 0, startSec: 0, durationSec: 0.5, velocity: 0.9 });
  ok(n1 !== null, '无 ctx 也要返回解析结果(接线是否生效要靠它区分)');
  near(n1!.hz, pitchFrequency(9), 1e-9, 'A4 必须是 440 Hz');
  const hz = hNone.uiClick();
  near(hz, musicBoxSfx().hz, 1e-9, 'uiClick 默认音高 = musicBoxSfx 的 Hz');
  eq(hNone.playedCount, 2, 'noteOn 与 uiClick 各计 1 次');
  hNone.setMaster(0.5);
  hNone.dispose();
});

test('FND520-2 构造期 master 增益在 (0, 0.5] 且接到 destination', () => {
  const ctx = makeCtx();
  build(ctx);
  eq(ctx.nodes.length, 1, '构造期只建一个节点:master 增益');
  const master = ctx.nodes[0];
  eq(master.kind, 'gain', '第一个节点是增益');
  ok(master.gain.value > 0 && master.gain.value <= 0.5, `master 增益要有声且留出多音叠加的余量,实际 ${master.gain.value}`);
  ok(master.connected.includes(ctx.destination), 'master 必须接到 destination,否则整页静音');
});

test('FND520-3 suspended 起步 awake 为假;resume 后为真;再 resume 不重复调 ctx.resume', () => {
  eq(okBefore.awake, false, '没有手势时不能自称醒着');
  eq(okBefore.state, 'suspended', 'contextState 透传引擎事实');
  eq(okBefore.calls, 0, '构造期不许偷偷 resume');
  eq(okAfter.awake, true, 'resume 成功后 awake 为真');
  eq(okAfter.state, 'running', 'contextState 变 running');
  eq(okAfter.calls, 1, '第一次 resume 调一次 ctx.resume');
  eq(okAgain.calls, 1, '已经 running 时幂等,不再调 ctx.resume');
  eq(okAgain.awake, true, '幂等调用后仍醒着');
});

test('FND520-4 ctx.resume 被拒:不抛、awake 仍为假', () => {
  eq(rejErr, null, 'resume 被拒不许抛出(会打断调用它的指针事件回调)');
  eq(rejAfter.calls, 1, '确实尝试过 resume');
  eq(rejAfter.awake, false, '被拒就是没醒');
  eq(rejAfter.state, 'suspended', 'contextState 照实');
});

test('FND520-5 ctx.resume 成功返回但状态仍 suspended:awake 为假', () => {
  eq(stayAfter.state, 'suspended', '前提:假 ctx 没有变 running');
  eq(stayAfter.awake, false, 'awake 以引擎状态为准,不能因为 resume 没抛就自称醒着');
});

test('FND520-6 四个音色的振荡器频率 = pitchFrequency × 音色 pitchRatio,失谐 = 音色表', () => {
  for (const timbre of [0, 1, 2, 3]) {
    const { oscs, ret } = playNote(timbre);
    const spec = timbreOf(timbre);
    const expected = pitchFrequency(9) * spec.pitchRatio;
    ok(ret !== null, `音色 ${timbre} 必须返回解析结果`);
    near(ret!.hz, expected, 1e-9, `音色 ${timbre} 的解析频率`);
    ok(oscs.length >= 1, `音色 ${timbre} 至少一个振荡器`);
    near(oscs[0].frequency.value, expected, 1e-9, `音色 ${timbre}(${spec.name})基频振荡器 = ${expected} Hz,pitchRatio 只能乘一次,实际 ${oscs[0].frequency.value}`);
    eq(oscs[0].detune.value, spec.detuneCents, `音色 ${timbre} 失谐来自音色表`);
    eq(oscs[0].type, 'sine', '基频振荡器是正弦');
  }
});

test('FND520-7 起音时刻 = currentTime + startSec;起点近静音;释放尾巴先于 osc.stop;终点回到近静音', () => {
  const { oscs } = playNote(0);
  const o = oscs[0];
  const t0 = 10 + 0.25;
  eq(o.started.length, 1, '基频振荡器只 start 一次');
  near(o.started[0], t0, 1e-9, 'start 时刻 = currentTime + startSec');
  const env = o.connected[0] as FakeNode;
  eq(env.kind, 'gain', '振荡器后面接包络增益');
  const calls = env.gain.calls;
  ok(calls.length >= 4, `包络至少 4 段调度(起点 / 起音 / 衰减 / 保持释放),实际 ${calls.length}`);
  eq(calls[0].op, 'set', '包络从 setValueAtTime 起步');
  near(calls[0].t, t0, 1e-9, '包络起点与 start 同刻');
  ok(calls[0].v < 0.001, `起点必须近静音,否则起音处爆音,实际 ${calls[0].v}`);
  const last = calls[calls.length - 1];
  ok(last.v < 0.001, `终点必须回到近静音,实际 ${last.v}`);
  const release = timbreOf(0).adsr.release;
  ok(last.t >= t0 + 0.5 + release - 1e-9, `释放斜坡要走完音符时长 + release,实际结束 ${last.t}`);
  eq(o.stopped.length, 1, '基频振荡器只 stop 一次');
  ok(o.stopped[0] >= last.t, `osc.stop(${o.stopped[0]}) 不得早于释放斜坡结束(${last.t}),否则截尾发出咔哒声`);
});

test('FND520-8 超长单音被夹在 4 s 加释放尾巴内,不是被缩短也不是不设限', () => {
  const { oscs } = playNote(0, { startSec: 0, durationSec: 100 });
  const o = oscs[0];
  const span = o.stopped[0] - o.started[0];
  const release = timbreOf(0).adsr.release;
  ok(span <= 4 + release + 0.05, `单音总跨度 ${span} 必须被夹住,坏事件不许挂住振荡器`);
  ok(span > 4, `夹的是上限不是缩短:跨度 ${span} 应大于 4 s`);
  const short = playNote(0, { startSec: 0, durationSec: 0.5 }).oscs[0];
  ok(short.stopped[0] - short.started[0] < span, '短音的跨度小于被夹住的长音');
});

test('FND520-9 云钟 = 基频 + BELL_PARTIAL_RATIOS 各一条分音;其余三个音色只有 1 个振荡器', () => {
  const { oscs, ctx } = playNote(3);
  eq(oscs.length, 1 + BELL_PARTIAL_RATIOS.length, `云钟应有基频 + ${BELL_PARTIAL_RATIOS.length} 条非谐分音,实际 ${oscs.length} 个振荡器`);
  const base = pitchFrequency(9) * timbreOf(3).pitchRatio;
  BELL_PARTIAL_RATIOS.forEach((ratio, i) => {
    const p = oscs[1 + i];
    ok(p !== undefined, `缺第 ${i + 1} 条分音`);
    if (p) near(p.frequency.value, base * ratio, 1e-6, `分音 ${ratio}× 基频`);
  });
  for (const o of oscs) ok(o.started.length === 1 && o.stopped.length === 1, '每个振荡器都要 start 且 stop 各一次,否则永远挂着');
  ok(ctx.nodes.length > oscs.length, '分音各自有包络增益');
  for (const timbre of [0, 1, 2]) {
    eq(playNote(timbre).oscs.length, 1, `音色 ${timbre} 不许多出分音`);
  }
});

test('FND520-10 每条音符的包络都接到 master;setMaster 夹在 0..1', () => {
  for (const timbre of [0, 3]) {
    const { oscs, master } = playNote(timbre);
    for (const o of oscs) {
      const env = o.connected[0] as FakeNode;
      ok(env && env.kind === 'gain', '振荡器必须经包络增益');
      ok(env.connected.includes(master), '包络必须接到 master,绕过 master 则 setMaster 失效');
    }
  }
  const { h, master } = playNote(0);
  h.setMaster(5);
  eq(master.gain.value, 1, 'setMaster 上夹 1');
  h.setMaster(-3);
  eq(master.gain.value, 0, 'setMaster 下夹 0');
  h.setMaster(0.4);
  near(master.gain.value, 0.4, 1e-12, 'setMaster 区间内原样');
});

test('FND520-11 振荡器 onended 后自己与包络都断开', () => {
  for (const timbre of [0, 3]) {
    const { oscs } = playNote(timbre);
    for (const o of oscs) {
      ok(typeof o.onended === 'function', `音色 ${timbre} 的振荡器必须登记 onended 清理`);
      const env = o.connected[0] as FakeNode;
      eq([o.disconnected, env.disconnected], [0, 0], '结束前不许提前断开');
      o.onended?.();
      eq([o.disconnected, env.disconnected], [1, 1], '结束后振荡器与包络都要断开,否则长跑泄漏节点');
    }
  }
});

test('FND520-12 uiClick 默认返回 musicBoxSfx 的 Hz,其他音高与 pitchFrequency 一致;dispose 断开 master 并关 ctx', () => {
  const ctx = makeCtx('ok', 'running', 10);
  const h = build(ctx);
  const sfx = musicBoxSfx();
  near(h.uiClick(), sfx.hz, 1e-9, '默认音高 24 → musicBoxSfx 的 Hz');
  for (const p of [0, 9, 12, 31]) {
    near(h.uiClick(p), pitchFrequency(p), 1e-6, `uiClick(${p}) 与 audio.ts 的十二平均律一致`);
  }
  eq(h.playedCount, 5, 'uiClick 每次计 1 次');
  const o = oscsOf(ctx)[0];
  near(o.frequency.value, sfx.hz, 1e-9, '第一次 uiClick 的振荡器频率');
  ok(o.stopped[0] - o.started[0] >= sfx.decaySec, '点击音至少持续 decaySec');
  const master = ctx.nodes[0];
  eq([master.disconnected, ctx.closeCalls], [0, 0], 'dispose 前不许断开');
  h.dispose();
  eq(master.disconnected, 1, 'dispose 断开 master');
  eq(ctx.closeCalls, 1, 'dispose 关闭 AudioContext');
});

test('FND520-13 包络峰值 = 音色峰值 × 力度 × 增益:uiClick 三个因子都在;noteOn 下各音色的峰值与音色 gain 成比例', () => {
  /* uiClick 把 gain(musicBoxSfx.gain)与 velocity(0.9)作为两个独立参数交给 play,
     所以峰值能精确写成三个因子之积;任一因子被忽略都会偏离。 */
  const ctx = makeCtx('ok', 'running', 10);
  const h = build(ctx);
  h.uiClick();
  const env = oscsOf(ctx)[0].connected[0] as FakeNode;
  const peakCall = env.gain.calls[1];
  eq(peakCall.op, 'lin', '第二段调度是升到峰值的线性斜坡');
  const sfx = musicBoxSfx();
  near(peakCall.v, timbreOf(0).adsr.peak * 0.9 * sfx.gain, 1e-9, '点击音峰值 = adsr.peak × 力度 0.9 × sfx.gain;忽略力度或增益任一项都会红');

  /* noteOn 路径:`resolveNote().gain` 已含力度,`play()` 不再另乘 velocity(WS-FND-514 钉全矩阵),
     所以「峰值 ÷ (adsr.peak × 音色 gain)」在四个音色之间是同一个数,且精确等于力度本身(0.8)。
     音色增益表被忽略时这个比值会随音色漂移;力度被重复乘时它变成 0.64。 */
  const ks = [0, 1, 2, 3].map((timbre) => {
    const { oscs } = playNote(timbre, { velocity: 0.8 });
    const e = oscs[0].connected[0] as FakeNode;
    const spec = timbreOf(timbre);
    return e.gain.calls[1].v / (spec.adsr.peak * spec.gain);
  });
  for (const k of ks) near(k, ks[0], 1e-9, `四个音色的峰值比例必须一致,实际 ${ks.join(' / ')}`);
  ok(ks[0] > 0 && ks[0] <= 1, `比例落在 (0, 1],实际 ${ks[0]}`);
  near(ks[0], 0.8, 1e-12, `★ 比例必须精确等于力度 0.8(力度只乘一次);实得 ${ks[0]}(0.64 = 力度被乘了两次)`);

  /* 力度越大峰值越大(只守方向,不守指数) */
  const soft = (playNote(0, { velocity: 0.3 }).oscs[0].connected[0] as FakeNode).gain.calls[1].v;
  const loud = (playNote(0, { velocity: 0.9 }).oscs[0].connected[0] as FakeNode).gain.calls[1].v;
  ok(soft < loud, `轻弹(${soft})必须比重弹(${loud})小`);
});

test('FND520-14 云钟分音:与基频同刻起音、不早于音符结束才停、电平低于基频峰值', () => {
  const { oscs } = playNote(3);
  const t0 = 10 + 0.25;
  const baseEnv = oscs[0].connected[0] as FakeNode;
  const basePeak = baseEnv.gain.calls[1].v;
  for (let i = 1; i < oscs.length; i += 1) {
    const p = oscs[i];
    near(p.started[0], t0, 1e-9, `分音 ${i} 必须与基频同刻起音(提前起音会在起拍前先响)`);
    ok(p.stopped[0] >= t0 + 0.5, `分音 ${i} 的 stop(${p.stopped[0]}) 不得早于音符结束 ${t0 + 0.5},否则钟声刚响分音就没了`);
    const pe = p.connected[0] as FakeNode;
    const level = pe.gain.calls[0].v;
    ok(level > 0 && level < basePeak * 0.5, `分音电平 ${level} 必须为正且明显低于基频峰值 ${basePeak},否则钟声被分音盖过`);
  }
});

report('WS-FND-520');
