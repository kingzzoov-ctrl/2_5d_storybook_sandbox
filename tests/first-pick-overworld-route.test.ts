/**
 * The normal play.ts first-pick errand, from spawn to a pick-only ore vein.
 * The pathfinder is the test's walker, not a second movement implementation:
 * every fractional step goes through RoomRuntime.applyMove and an ordinary world
 * tick. No teleports, world edits, inventory grants, fake NPCs or preset quests.
 */
import assert from 'node:assert/strict';
import { test, report } from '../shared/testing/harness.ts';
import { BASE_MOVE_SPEED, DT, TICK_MS } from '../shared/types/physics.ts';
import { canEnter } from '../shared/world/passable.ts';
import { overworld, overworldCell, REGION_DEFS, SPAWN_POINT } from '../shared/world/overworld.ts';
import { assemble } from '../server/src/index.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { resetStoryWiring } from '../server/src/npc/story_wiring.ts';

type Point = { x: number; y: number };
const carpenter = 'npc_carpenter';
const pines: Point[] = [{ x: 243, y: 211 }, { x: 239, y: 209 }, { x: 242, y: 207 }, { x: 247, y: 208 }];
const brass = { x: 222, y: 206 };
const deltas = [[1, 0], [0, -1], [-1, 0], [0, 1]] as const;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const center = ({ x, y }: Point) => ({ x: x + 0.5, y: y + 0.5 });

test('普通出生→木匠→草甸松林→交镐→真矿；并行访客不共享进度或工具', () => {
  const map = overworld(), width = map.size;
  const clock = fixedClock(Date.UTC(2026, 0, 1));
  const { runtime: room, host } = assemble({
    roomId: 'default-first-pick-walk', ownerId: 'house', overworld: true,
    sizeCells: width, mobs: true, memory: true, alchemyEnv: {}, clock,
  });
  const frame = () => { clock.advance(TICK_MS); room.step(null); };
  const pose = (id: string) => {
    const player = room.state.players.find(p => p.id === id);
    assert.ok(player, `没有玩家投影: ${id}`);
    return player;
  };
  const stepCount = new Map<string, number>();
  function stepTo(id: string, destination: Point): void {
    const maxStep = BASE_MOVE_SPEED * DT;
    // About eight ordinary movement packets to traverse one cell. Refuse to
    // let the test get stuck forever on a collision or an actor impulse.
    for (let i = 0; i < 32; i++) {
      const before = pose(id);
      if (distance(before, destination) < 0.005) return;
      frame();
      const p = pose(id), d = distance(p, destination);
      if (d < 0.005) return;
      const scale = Math.min(1, maxStep / d);
      const move = room.applyMove(id, { tick: room.state.meta.tick,
        x: p.x + (destination.x - p.x) * scale,
        y: p.y + (destination.y - p.y) * scale, z: p.z });
      assert.ok(move.allowed, `正常走路遭拒 ${id} 到 ${JSON.stringify(destination)}: ${JSON.stringify(move)}`);
      stepCount.set(id, 1 + (stepCount.get(id) ?? 0));
    }
    throw new Error(`${id} 在 ${JSON.stringify(destination)} 前无法通过`);
  }
  // Search the authored terrain without using jumps or one-way drops.
  // Prefer paths that remain usable on the return from the forest.
  function walkTo(id: string, goal: (p: Point) => boolean): void {
    const pos = pose(id), start = Math.floor(pos.y) * width + Math.floor(pos.x);
    const frontier = [start], parent = new Map<number, number>([[start, -1]]);
    const xy = (i: number): Point => ({ x: i % width, y: Math.floor(i / width) });
    for (let i = 0; i < frontier.length; i++) {
      const at = frontier[i]!, p = xy(at);
      if (goal(p)) {
        const route: number[] = [];
        for (let h = at; h !== start; h = parent.get(h)!) route.push(h);
        for (const h of route.reverse()) stepTo(id, center(xy(h)));
        return;
      }
      const tile = overworldCell(map, p.x, p.y)!;
      for (const [dx, dy] of deltas) {
        const x = p.x + dx, y = p.y + dy, h = y * width + x;
        const nb = overworldCell(map, x, y);
        if (!nb || parent.has(h) || !canEnter(tile, nb, 0) || !canEnter(nb, tile, 0)) continue;
        parent.set(h, at); frontier.push(h);
      }
    }
    throw new Error(`${id} 没有双向步行路`);
  }
  const stock = (id: string, item: number) => room.inventoryOf(id)!.items[item] ?? 0;
  function talk(id: string) {
    for (let tries = 0; tries < 4; tries++) {
      const npc = host.npcWirePositions!()!.find(n => n.id === carpenter)!;
      walkTo(id, p => distance(center(p), npc) <= 1.25);
      const out = room.dispatchAction(id, RoomAction.NPC_TALK, { npcId: carpenter });
      if (out.ok) return out.effect!;
    }
    throw new Error(`${id} 未能与实际在场的木匠交谈`);
  }
  const gather = (id: string, p: Point) => room.dispatchAction(id, RoomAction.GATHER, { x: p.x, y: p.y });
  const beside = (id: string, item: Point) =>
    walkTo(id, p => Math.abs(p.x - item.x) + Math.abs(p.y - item.y) === 1);
  const marker = (id: string) => room.npcQuestsOf(id)?.[carpenter];
  const a = 'first-traveller', b = 'later-traveller';

  try {
    // Same default 512² overworld, NPCs, monster simulation and opening warmup
    // as play.ts. The test does not open any socket or production database.
    for (let i = 0; i < 1200; i++) frame();
    assert.ok(room.join({ userId: a }).ok);
    assert.deepEqual([Math.floor(pose(a).x), Math.floor(pose(a).y)], [SPAWN_POINT.x, SPAWN_POINT.y]);
    assert.deepEqual([stock(a, 101), stock(a, 201), stock(a, 203), marker(a)], [2, 1, 0, 'available']);
    const accept = talk(a);
    assert.equal(accept.questNow, 'accepted');
    assert.match(String(accept.line), /西北.*暖松/);
    const reminder = talk(a);
    assert.equal(reminder.turnedIn, undefined);
    assert.match(String(reminder.line), /采集/);

    for (const p of pines) {
      const tile = overworldCell(map, p.x, p.y)!;
      assert.equal(REGION_DEFS[map.region[p.y * width + p.x]!]!.id, 'meadow');
      assert.equal(tile.obj, 101);
      beside(a, p);
      const out = gather(a, p);
      assert.equal(out.ok, true, String(out.reason));
      assert.deepEqual([out.effect!.objId, out.effect!.gained, out.effect!.tool], [101, 1, '斧']);
    }
    assert.equal(stock(a, 101), 6);
    const reward = talk(a);
    assert.deepEqual([reward.questId, reward.turnedIn, reward.rewardItemId, marker(a)],
      ['quest_first_pick', true, 203, 'completed']);
    assert.deepEqual([stock(a, 101), stock(a, 203)], [0, 1]);
    assert.match(String(reward.line), /黄铜矿/);
    assert.equal(talk(a).turnedIn, undefined);
    assert.equal(stock(a, 203), 1);

    // A late visitor retains their own quest. At this exact vein, lack of a
    // pick prevents gathering; a free pebble (#106) would not prove any of this.
    assert.ok(room.join({ userId: b }).ok);
    assert.deepEqual([stock(b, 101), stock(b, 203), marker(b)], [2, 0, 'available']);
    assert.equal(talk(b).questNow, 'accepted');
    assert.equal(overworldCell(map, brass.x, brass.y)!.obj, 112);
    beside(b, brass);
    const denied = gather(b, brass);
    assert.equal(denied.ok, false);
    assert.match(denied.reason ?? '', /镐/);
    assert.equal(stock(b, 112), 0);
    walkTo(b, p => p.x === 222 && p.y === 211);
    beside(a, brass);
    const mined = gather(a, brass);
    assert.equal(mined.ok, true, String(mined.reason));
    assert.deepEqual([mined.effect!.objId, mined.effect!.gained, mined.effect!.tool], [112, 1, '镐']);
    assert.deepEqual([stock(a, 112), stock(a, 203), stock(b, 112), stock(b, 203), marker(b)],
      [1, 1, 0, 0, 'accepted']);
    assert.ok(stepCount.get(a)! > 500 && stepCount.get(b)! > 250, '两人实际经过权威移动入口');
    console.log(`  ${stepCount.get(a)} + ${stepCount.get(b)} 移动包；真采 4 根暖松、交 6 根、获镐后采黄铜矿。`);
  } finally {
    setActiveNpcs(NPCS);
    resetStoryWiring();
  }
});
report('first-pick-overworld-route');
