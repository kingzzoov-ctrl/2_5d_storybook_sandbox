/**
 * WS-FND-905:打有方向减伤的怪时,来袭方向按双方站位算,不读玩家朝向。
 *
 * 房间层出手不传方向,而玩家刚体的朝向没找到写入处(静态搜索),缺省值恒为 0 = 「从 +x 一侧打来」。
 * 结果是挡不挡得住只看怪朝哪边,和玩家站在哪一侧无关(2026-12-27 实测:发条骑士、武士
 * 正面与背后掉血相同)。主要判据走游戏实际用的出手入口 `attackMobAuthorized`。
 */
import { mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

const MOB = { x: 25, y: 24 };
/* 四个正方向:怪朝哪边,正面就在那一侧。 */
const SIDES = [
  { name: '+x', facing: 0, dx: 1, dy: 0 },
  { name: '+y', facing: 90, dx: 0, dy: 1 },
  { name: '-x', facing: 180, dx: -1, dy: 0 },
  { name: '-y', facing: 270, dx: 0, dy: -1 },
];
const MOBS = ['mob_clock_knight', 'mob_samurai_bamboo'];
const WAYS = [
  { name: '普攻 #711', weapon: 711, useSkill: false },
  { name: '带技能 #711', weapon: 711, useSkill: true },
  { name: '普攻 #717', weapon: 717, useSkill: false },
];

/** 摆一只朝 `facing` 的怪,玩家站在偏移 `(dx, dy)` 处打一下,返回怪掉的血。 */
function strike(
  mobId: string, facing: number, dx: number, dy: number,
  how: { weapon: number; useSkill: boolean; fromDeg?: number },
): number {
  const s = new WorldSim({ sizeCells: 48, rng: mulberry32(7) });
  const x = MOB.x + dx;
  const y = MOB.y + dy;
  s.addPlayer('p1', x, y);
  s.setMobPlayers([{
    id: 'p1', x, y, z: 0, facingDeg: 0, afk: false,
    heldItem: 0, wearing: [how.weapon], playingInstrument: false,
  }]);
  s.addMob(mobId, 'MEADOW', MOB.x, MOB.y);
  const rt = s.mobHost.runtimeOf(mobId)!;
  rt.facingDeg = facing;
  const before = rt.hp;
  if (how.fromDeg === undefined) {
    s.attackMobAuthorized('p1', mobId, how.useSkill ? { useSkill: true } : {});
  } else {
    s.attackMob('p1', mobId, { fromDeg: how.fromDeg });
  }
  return before - rt.hp;
}

test('FND905-1 ★ 四个方向:正面减伤、背后全额,跟着站位走', () => {
  for (const mob of MOBS) {
    for (const way of WAYS) {
      for (const side of SIDES) {
        const front = strike(mob, side.facing, side.dx, side.dy, way);
        const back = strike(mob, side.facing, -side.dx, -side.dy, way);
        ok(back > 0, `${mob} ${way.name} ${side.name}:背后打得动`);
        ok(front < back / 2, `${mob} ${way.name} ${side.name}:正面 ${front} 应远少于背后 ${back}`);
      }
    }
  }
});

test('FND905-2 调用方自己给了方向时照用', () => {
  const basic = { weapon: 711, useSkill: false };
  for (const mob of MOBS) {
    const byPosition = strike(mob, 180, 1, 0, basic);
    const told = strike(mob, 180, 1, 0, { ...basic, fromDeg: 180 });
    ok(told < byPosition / 2, `${mob}:站在背后但传了正面方向,掉 ${told},不传掉 ${byPosition}`);
  }
});

report('WS-FND-905');
