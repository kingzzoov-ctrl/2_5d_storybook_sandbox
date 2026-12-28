/**
 * WS-FND-915:广播定时器迟到后补帧,反作弊不能因此把正常走路判成超速。
 *
 * 补跑的那一帧紧跟上一帧,量到的间隔只有约 1 毫秒;这个值若原样当成整个速度窗口里每一帧的长度,
 * 步行就会读成上百格/秒(2026-12-28 四客户端 90 秒:37 条拒收里 36 条是速度超限)。
 */
import { mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { BASE_MOVE_SPEED } from '../shared/types/physics.ts';
import { TICK_HZ } from '../shared/types/physics.ts';
import { SPEED_WINDOW_TICKS } from '../server/src/net/anticheat.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';

const FRAME_MS = 1000 / TICK_HZ;

/** 真房 `step()`:`beats` 是每帧之前墙钟走过的毫秒数,玩家每帧走 `speedMul` 倍的标准一步。 */
function violationsOf(tag: string, beats: readonly number[], speedMul: number) {
  let wall = 1_700_000_000_000;
  const rt = assemble({
    roomId: `r_fnd915_${tag}`, ownerId: 'u_o', clock: { nowMs: () => wall },
    sizeCells: 24, mobs: false, rng: mulberry32(915),
  }).runtime;
  /* 直接驱动房间时没有广播循环,帧长在这里代填;接线本身见 FND915-8。 */
  rt.broadcastFrameMs = FRAME_MS;
  rt.ac.join('p', 0, 0, 0, 0);
  let x = 0;
  for (let f = 0; f < 3 * SPEED_WINDOW_TICKS; f += 1) {
    wall += beats[f % beats.length]!;
    rt.step();
    x += (BASE_MOVE_SPEED / TICK_HZ) * speedMul;
    rt.ac.move({ playerId: 'p', tick: rt.state.meta.tick, x, y: 0, z: 0, speedMul: 1 });
  }
  return rt.ac.violations();
}

const clean = (tag: string, beats: readonly number[]): void => {
  const v = violationsOf(tag, beats, 1);
  ok(v.length === 0, `应无违规,实际 ${v.length} 条,首条:${v[0]?.detail}`);
};

test('FND915-1 前提:节拍均匀时正常走路无违规', () => clean('steady', [FRAME_MS]));

test('FND915-2 ★ 迟到一帧再补跑(间隔约 1 毫秒),平均节拍不变:正常走路无违规', () => {
  clean('catchup1', [2 * FRAME_MS - 1, 1]);
});

test('FND915-3 ★ 补跑帧量到 0 毫秒:正常走路无违规', () => clean('catchup0', [2 * FRAME_MS, 0]));

test('FND915-4 补帧节拍下两倍速照样被拦', () => {
  ok(violationsOf('cheat', [2 * FRAME_MS - 1, 1], 2).length > 0, '两倍速必须留下违规记录');
});

test('FND915-5 ★ 补跑帧量到 0 毫秒时两倍速照样被拦', () => {
  ok(violationsOf('cheat0', [2 * FRAME_MS, 0], 2).length > 0, '两倍速必须留下违规记录');
});

/** 中途停 500 毫秒(超过上限,这一段本身丢弃),随后广播定时器连补 8 帧(欠账上限),每帧约隔 1 毫秒。 */
const STALL_AT = SPEED_WINDOW_TICKS + 8;
const STALL_THEN_CATCHUP = Array.from({ length: 3 * SPEED_WINDOW_TICKS }, (_, f) => {
  if (f === STALL_AT) return 500;
  return f > STALL_AT && f <= STALL_AT + 8 ? 1 : FRAME_MS;
});

test('FND915-6 ★ 停顿超过 250 毫秒再连补 8 帧:正常走路无违规', () => clean('stall', STALL_THEN_CATCHUP));

/** 停顿没超过上限、补了 7 帧:长差值滑出速度窗口时,补跑帧的短差值不能单独留在分母里。 */
const UNDER_CAP_STALL = Array.from({ length: 3 * SPEED_WINDOW_TICKS }, (_, f) => {
  if (f === STALL_AT) return 240;
  return f > STALL_AT && f <= STALL_AT + 7 ? 1 : FRAME_MS;
});

test('FND915-7 ★ 停顿 240 毫秒再连补 7 帧:正常走路无违规', () => clean('stall240', UNDER_CAP_STALL));

/**
 * 服务器整体偏慢:长间隔后跟一帧补跑,平均每帧 1.5 个帧长。客户端按墙钟走,每个服务端帧就走 1.5 步。
 * 只拿帧长当分母下限时,补跑帧会把分母压回帧长,正常走路读成 1.5 倍速;取窗口平均才不会。
 */
const SLOW_WITH_CATCHUP = [3 * FRAME_MS - 1, 1];

test('FND915-9 ★ 服务器偏慢还夹着补跑帧:按墙钟正常走路无违规', () => {
  const v = violationsOf('slow', SLOW_WITH_CATCHUP, 1.5);
  ok(v.length === 0, `应无违规,实际 ${v.length} 条,首条:${v[0]?.detail}`);
});

test('FND915-10 同一节拍下按墙钟两倍速照样被拦', () => {
  ok(violationsOf('slowcheat', SLOW_WITH_CATCHUP, 3).length > 0, '两倍速必须留下违规记录');
});

const wired = assemble({ roomId: 'r_fnd915_wire', ownerId: 'u_o', sizeCells: 24, mobs: false }).runtime;
const srv = await startWsServer({ port: 0, loopbackOnly: true, room: wired as never, frameMs: 20 });
const wiredMs = wired.broadcastFrameMs;
await srv.close();

test('FND915-8 ★ 广播服务启动时把实际帧长交给房间', () => {
  ok(wiredMs === 20, `房间拿到的帧长是 ${wiredMs}`);
});

report('WS-FND-915');
