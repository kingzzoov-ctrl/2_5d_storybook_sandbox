/**
 * WS-FND-632 · 焦糖布丁法师(`PuddingMageAi`)的真实施法冷却是 4.0 秒,不是 `PUDDING_CARAMEL_SEC = 3.0`。
 *
 * 背景(mobfix 车道逐个核过 cg3 的自报):`PUDDING_CARAMEL_SEC = 3.0` 全仓零读取,
 * 而 `PuddingMageAi.tick` 里的施法冷却是字面量 `castCd = 4.0`。两个数值不同,
 * 所以不能把字面量换成常量(那会让布丁法师每 4 秒一发变成每 3 秒一发,是玩法改动);
 * 常量按设计文本「粘性焦糖球困住玩家」解释为「困住秒数」的预留参数,服务端暂无粘住的生产者。
 *
 * 钉什么:
 *  - 有玩家在场:第 1 帧一发焦糖预警,之后恰好隔 128 帧(= 4.0 秒 × 32Hz)才出下一发,中间一发都没有;
 *    把冷却误接成 3.0 秒(96 帧)会让第二发提前到第 97 帧 ⇒ 本套件变红;
 *  - 冷却与「有没有目标」无关:没人在场的头几帧照样进冷却,玩家后到也要等到第 129 帧才挨第一发;
 *  - 预留常量仍是 3.0,且折成帧数不等于真实冷却(防止有人悄悄把两个数对齐却不更新注释与判据)。
 *
 * 驱动口径:`createMobAi(def)` 取真实 AI,`MobWorld` 用接口桩(与 WS-FND-594 / 595 同一形状)。
 * DT = 1/32 是 2 的幂,逐帧递减在浮点里精确,所以帧号可以按整数断言。
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import {
  createMobAi, PUDDING_CARAMEL_SEC,
  type MobRuntime, type MobWorld, type WorldPlayer,
} from '../server/src/mobs/behaviors.ts';
import { MobFsm } from '../server/src/mobs/fsm.ts';
import { circleWarn } from '../server/src/mobs/geometry.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { BASE_MOVE_SPEED, DT } from '../shared/types/physics.ts';

/** 真实冷却:4.0 秒折成帧数(32Hz ⇒ 128)。 */
const REAL_CD_TICKS = Math.round(4.0 / DT);

function puddingAt(x: number, y: number): MobRuntime {
  const id = 'mob_pudding_mage';
  const def = MOB_BY_ID.get(id);
  if (!def) throw new Error(`未知生物 ${id}`);
  const fsm = new MobFsm(id, {
    homeX: x, homeY: y, speed: BASE_MOVE_SPEED, aggroRadius: 8, attackRadius: 1.5,
    makeTelegraph: (s: { x: number; y: number }) => circleWarn(s.x, s.y, 1.5, 0.8),
  } as never, mulberry32(1));
  return {
    id, def, x, y, z: 0, hp: def.hp, maxHp: def.hp, facingDeg: 0, mem: {}, fsm, alive: true,
    warns: [], anchorX: x, anchorY: y,
  } as unknown as MobRuntime;
}

function worldWith(roster: WorldPlayer[]): MobWorld {
  return {
    probe: () => false,
    players: () => roster,
    groundItems: () => [],
    consumeGroundItem: () => 0,
    setFloor: () => undefined,
    placeObj: () => undefined,
    spawnItem: () => undefined,
    emit: () => undefined,
  } as unknown as MobWorld;
}

const player = (x: number, y: number): WorldPlayer => ({
  id: 'p1', x, y, z: 0, facingDeg: 0, afk: false, heldItem: 0, wearing: [], playingInstrument: false,
}) as unknown as WorldPlayer;

/**
 * 连续跑 n 帧,返回出了焦糖预警的帧号(从 1 数起)。
 * `joinAt` 之前名册为空,第 `joinAt` 帧起玩家上场。
 */
function shotFrames(rt: MobRuntime, n: number, joinAt: number): number[] {
  const roster: WorldPlayer[] = [];
  const w = worldWith(roster);
  const ai = createMobAi(rt.def);
  const frames: number[] = [];
  for (let k = 1; k <= n; k += 1) {
    if (k === joinAt) roster.push(player(5, 0));
    if (ai.tick(rt, w, DT).length > 0) frames.push(k);
  }
  return frames;
}

test('FND632-1 有玩家在场:焦糖预警出在第 1 / 129 / 257 帧,每两发之间恰好隔 128 帧(4.0 秒)', () => {
  eq(1 / DT, 32, '冻结值:32Hz');
  eq(REAL_CD_TICKS, 128, '4.0 秒 = 128 帧');
  const rt = puddingAt(0, 0);
  const frames = shotFrames(rt, 300, 1);
  eq(frames, [1, 1 + REAL_CD_TICKS, 1 + 2 * REAL_CD_TICKS], '★ 300 帧里恰好三发,间隔 128 帧(误接成 3.0 秒会出在 97)');
  eq(rt.mem.caramelShots, 3, '★ 计数与帧数对得上');
});

test('FND632-2 冷却与「有没有目标」无关:没人在场的头 40 帧照样进冷却,玩家后到要等到第 129 帧', () => {
  const rt = puddingAt(0, 0);
  const frames = shotFrames(rt, 300, 41);
  eq(frames, [1 + REAL_CD_TICKS, 1 + 2 * REAL_CD_TICKS], '★ 第 41 帧玩家上场,第一发仍在第 129 帧,而不是第 41 帧');
  eq(rt.mem.caramelShots, 2, '★ 无人时不计发数');
});

test('FND632-3 预留常量 PUDDING_CARAMEL_SEC 仍是 3.0,且折成帧数不等于真实冷却', () => {
  eq(PUDDING_CARAMEL_SEC, 3.0, '★ 设计预留值:焦糖球困住秒数(服务端尚无粘住的生产者)');
  ok(
    Math.round(PUDDING_CARAMEL_SEC / DT) !== REAL_CD_TICKS,
    '★ 预留常量(96 帧)不是施法冷却(128 帧);要对齐就同轮改注释与本判据',
  );
});

report('WS-FND-632');
