/**
 * WS-FND-514 · `noteOn` 的最终增益里力度只乘一次(修前乘了两次:力度 0.9 听感是 0.81)。
 *
 * 为什么会乘两次:`audio.ts` 的 `resolveNote()` 返回的 `gain = 音色 gain × 力度`(已含力度),同时又把 `velocity`
 * 原样放进返回值;`audio_out.ts` 的 `noteOn` 把 `resolved.gain` 与 `resolved.velocity` 一起交给 `play()`,
 * `play()` 里再算 `adsr.peak × velocity × gain` ⇒ 力度成了平方。今天生产里力度固定 0.9 ⇒ 实际 0.81。
 * `uiClick` 不同:它传的 `sfx.gain` 不含力度,0.9 是固定的点击力度,必须仍然恰好乘一次。
 *
 * | 判据 | 守的是 | 改坏会怎样 |
 * | :-- | :-- | :-- |
 * | FND514-1 | noteOn 峰值 = `adsr.peak × resolveNote().gain`(四个音色 × 三档力度,精确) | 力度再乘一次 / 漏乘 / 漏音色增益 ⇒ 红 |
 * | FND514-2 | 力度 0.9 的峰值 = 力度 1 的 0.9 倍(不是 0.81 倍);力度 0.5 是 0.5 倍(不是 0.25 倍) | 力度重复乘 ⇒ 平方关系 ⇒ 红 |
 * | FND514-3 | 力度夹取:> 1 同 1;≤ 0 落到近静音下限 0.0001 | 夹取丢了 / 下限改了 ⇒ 红 |
 * | FND514-4 | uiClick 峰值 = `adsr.peak × 0.9 × sfx.gain`,力度 0.9 恰好一次(不能因修 noteOn 把点击音的 0.9 一并抹掉) | 去掉 0.9 / 乘两次 ⇒ 红 |
 * | FND514-5 | 云钟分音电平 = 基频峰值 × 0.18(分音与基频同源,不另乘力度) | 分音另乘力度 / 比例漂移 ⇒ 红 |
 *
 * 运行:`tsx tests/WS-FND-514-audio-velocity-once.test.ts`(Node 22 不能直接跑 .ts;本机带 tsx 的 NODE_OPTIONS,见任务书 §3)
 * 写法:`test()` 回调一律同步;假环境只在 `createAudio()` 构造期间挂 `globalThis.window`。
 * 没验到:真机 AudioContext 的实际响度(留给阶段 C)。
 */
import { test, ok, eq, near, report } from '../shared/testing/harness.ts';
import { createAudio, type AudioHandle } from '../client/src/three/audio_out.ts';
import { musicBoxSfx, resolveNote, timbreOf, type NoteEvent } from '../client/src/audio.ts';

/* ══════════════════ 假 AudioContext:只记录 gain 调度,不出声 ══════════════════ */

interface Call { op: 'set' | 'lin' | 'exp'; v: number; t: number }
interface FakeParam { value: number; calls: Call[] }
interface FakeNode {
  kind: 'gain' | 'osc';
  gain: FakeParam;
  frequency: FakeParam;
  detune: FakeParam;
  connected: unknown[];
  type: string;
  onended: (() => void) | null;
}

function makeParam(v: number): FakeParam & {
  setValueAtTime(x: number, t: number): void;
  linearRampToValueAtTime(x: number, t: number): void;
  exponentialRampToValueAtTime(x: number, t: number): void;
} {
  const p = {
    value: v,
    calls: [] as Call[],
    setValueAtTime(x: number, t: number) { p.calls.push({ op: 'set', v: x, t }); },
    linearRampToValueAtTime(x: number, t: number) { p.calls.push({ op: 'lin', v: x, t }); },
    exponentialRampToValueAtTime(x: number, t: number) { p.calls.push({ op: 'exp', v: x, t }); },
  };
  return p;
}

function makeNode(kind: 'gain' | 'osc'): FakeNode & {
  connect(t: unknown): unknown; disconnect(): void; start(t: number): void; stop(t: number): void;
} {
  const n = {
    kind,
    type: '',
    gain: makeParam(1),
    frequency: makeParam(0),
    detune: makeParam(0),
    connected: [] as unknown[],
    onended: null as (() => void) | null,
    connect(t: unknown) { n.connected.push(t); return t; },
    disconnect() { /* 假实现:不记 */ },
    start(_t: number) { /* 假实现 */ },
    stop(_t: number) { /* 假实现 */ },
  };
  return n;
}

interface FakeCtx {
  state: string;
  currentTime: number;
  destination: object;
  nodes: FakeNode[];
  createGain(): FakeNode;
  createOscillator(): FakeNode;
  resume(): Promise<void>;
  close(): Promise<void>;
}

function makeCtx(): FakeCtx {
  const ctx: FakeCtx = {
    state: 'running',
    currentTime: 10,
    destination: { kind: 'destination' },
    nodes: [],
    createGain() { const n = makeNode('gain'); ctx.nodes.push(n); return n; },
    createOscillator() { const n = makeNode('osc'); ctx.nodes.push(n); return n; },
    async resume() { /* 已是 running */ },
    async close() { /* 假实现 */ },
  };
  return ctx;
}

function build(ctx: FakeCtx): AudioHandle {
  const g = globalThis as unknown as { window?: unknown };
  const had = Object.prototype.hasOwnProperty.call(g, 'window');
  const prev = g.window;
  g.window = { AudioContext: function () { return ctx; } };
  try {
    return createAudio();
  } finally {
    if (had) g.window = prev;
    else delete g.window;
  }
}

/** 弹一个音符,返回基频包络的峰值(第二段调度 = 线性升到峰值)与该 ctx 上全部振荡器。 */
function notePeak(timbre: number, velocity: number): { peak: number; ctx: FakeCtx } {
  const ctx = makeCtx();
  const h = build(ctx);
  const ev: NoteEvent = { pitch: 9, timbre, startSec: 0.25, durationSec: 0.5, velocity };
  h.noteOn(ev);
  const osc = ctx.nodes.find((n) => n.kind === 'osc');
  if (!osc) throw new Error('前置:noteOn 必须创建振荡器');
  const env = osc.connected[0] as FakeNode;
  return { peak: env.gain.calls[1].v, ctx };
}

/* ══════════════════ 判据 ══════════════════ */

test('FND514-1 ★ noteOn 峰值 = adsr.peak × resolveNote().gain:四个音色 × 三档力度,力度只乘一次(修前:再乘一次力度)', () => {
  for (const timbre of [0, 1, 2, 3]) {
    for (const velocity of [0.9, 0.5, 1]) {
      const spec = timbreOf(timbre);
      const resolved = resolveNote({ pitch: 9, timbre, startSec: 0.25, durationSec: 0.5, velocity });
      const expected = spec.adsr.peak * resolved.gain;
      const { peak } = notePeak(timbre, velocity);
      near(peak, expected, 1e-12, `★ 音色 ${timbre} 力度 ${velocity}:峰值应为 adsr.peak × 音色 gain × 力度 = ${expected},实得 ${peak}`);
    }
  }
});

test('FND514-2 ★ 力度与峰值成一次方关系:0.9 是 1 的 0.9 倍(不是 0.81 倍),0.5 是 1 的 0.5 倍(不是 0.25 倍)', () => {
  for (const timbre of [0, 1, 2, 3]) {
    const full = notePeak(timbre, 1).peak;
    near(notePeak(timbre, 0.9).peak / full, 0.9, 1e-12, `★ 音色 ${timbre}:力度 0.9 的峰值比应为 0.9(修前 0.81)`);
    near(notePeak(timbre, 0.5).peak / full, 0.5, 1e-12, `★ 音色 ${timbre}:力度 0.5 的峰值比应为 0.5(修前 0.25)`);
  }
});

test('FND514-3 力度夹取:> 1 与 1 相同;≤ 0 落到近静音下限 0.0001(不是 0、不是负数)', () => {
  for (const timbre of [0, 3]) {
    eq(notePeak(timbre, 2).peak, notePeak(timbre, 1).peak, `音色 ${timbre}:力度 2 夹成 1`);
    eq(notePeak(timbre, 0).peak, 0.0001, `音色 ${timbre}:力度 0 ⇒ 近静音下限 0.0001`);
    eq(notePeak(timbre, -3).peak, 0.0001, `音色 ${timbre}:负力度 ⇒ 近静音下限 0.0001`);
  }
});

test('FND514-4 uiClick 的固定点击力度 0.9 恰好乘一次:峰值 = adsr.peak × 0.9 × sfx.gain(不能因修 noteOn 把它抹掉或乘两次)', () => {
  const ctx = makeCtx();
  const h = build(ctx);
  h.uiClick();
  const osc = ctx.nodes.find((n) => n.kind === 'osc');
  if (!osc) throw new Error('前置:uiClick 必须创建振荡器');
  const peak = (osc.connected[0] as FakeNode).gain.calls[1].v;
  const sfx = musicBoxSfx();
  near(peak, timbreOf(0).adsr.peak * 0.9 * sfx.gain, 1e-12, `★ 点击音峰值应为 adsr.peak × 0.9 × sfx.gain,实得 ${peak}`);
  ok(Math.abs(peak - timbreOf(0).adsr.peak * sfx.gain) > 1e-9, '点击音不是「没乘力度」的值');
  ok(Math.abs(peak - timbreOf(0).adsr.peak * 0.81 * sfx.gain) > 1e-9, '点击音不是「乘了两次 0.9」的值');
});

test('FND514-5 云钟分音电平 = 基频峰值 × 0.18:分音与基频同源,不另乘力度', () => {
  for (const velocity of [0.9, 0.4]) {
    const { peak, ctx } = notePeak(3, velocity);
    const oscs = ctx.nodes.filter((n) => n.kind === 'osc');
    ok(oscs.length > 1, `前置:云钟有分音,实际振荡器 ${oscs.length} 个`);
    for (let i = 1; i < oscs.length; i += 1) {
      const level = (oscs[i].connected[0] as FakeNode).gain.calls[0].v;
      near(level, peak * 0.18, 1e-12, `★ 力度 ${velocity} 分音 ${i}:电平应为基频峰值 ${peak} × 0.18,实得 ${level}`);
    }
  }
});

report('WS-FND-514');
