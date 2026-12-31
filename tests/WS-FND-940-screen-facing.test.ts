/** WS-FND-940(G80):单按一个方向键、两键、摇杆,挖和放的那一格要和画面上推的方向对得上。 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { InputSource } from '../client/src/net/input.ts';
import { screenToMap } from '../client/src/stage/assembly_math.ts';
import { cellInFront, facingLabel, nextFacing } from '../client/src/ui/screen_facing.ts';
import { placeTap } from '../client/src/ui/place_tap.ts';
import { createFirstPickTrail, type TrailInput } from '../client/src/ui/first_pick_trail.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { overworld } from '../shared/world/overworld.ts';
import { CHUNK_SIZE as S } from '../shared/types/tile.ts';
import { stripCommentsForAudit } from '../server/src/combat/wiring_ledger.ts';

const me = { x: 10.5, y: 20.5 };
const facingOfKeys = (...keys: string[]) => {
  const input = new InputSource();
  input.screenRelative = true;
  for (const k of keys) input.press(k);
  return nextFacing({ prev: { dx: 0, dy: 1 }, input: input.nextCmd() });
};

test('FND940-1 单键四向:面前格是画面正上下左右的那一格(地图斜向)', () => {
  const want: [string, number, number][] = [['w', 9, 19], ['s', 11, 21], ['a', 11, 19], ['d', 9, 21]];
  for (const [key, x, y] of want) eq(cellInFront(me, facingOfKeys(key)), { x, y }, key);
});

test('FND940-2 两键斜向仍是地图四向', () => {
  eq(cellInFront(me, facingOfKeys('w', 'd')), { x: 9, y: 20 }, '右上');
  eq(cellInFront(me, facingOfKeys('w', 'a')), { x: 10, y: 19 }, '左上');
  eq(cellInFront(me, facingOfKeys('s', 'd')), { x: 10, y: 21 }, '右下');
  eq(cellInFront(me, facingOfKeys('s', 'a')), { x: 11, y: 20 }, '左下');
});

test('FND940-3 摇杆正推抖动 ±15° 不换格;轻推即转向;松手保持', () => {
  for (const deg of [-15, -5, 0, 5, 15]) {
    const a = (deg - 90) * Math.PI / 180;
    const m = screenToMap(Math.cos(a) * 0.3, Math.sin(a) * 0.3);
    const f = nextFacing({ prev: { dx: 1, dy: 0 }, input: { moveX: m.x, moveY: m.y } });
    eq(f, { dx: -1, dy: -1 }, `上推偏 ${deg}°`);
    eq(nextFacing({ prev: f, input: { moveX: 0, moveY: 0 } }), f, '松手保持');
  }
});

test('FND940-4 触屏放置用同一格;斜向有自己的方向名', () => {
  const out = placeTap({ me, facing: { dx: -1, dy: -1 }, heldItemId: 151, connected: true });
  eq(out.send ? out.cell : null, { x: 9, y: 19 }, '手机放置');
  eq(facingLabel({ dx: -1, dy: -1 }), '西北(-x,-y)', '斜向名');
  eq(facingLabel({ dx: 1, dy: 0 }), '东(+x)', '直向名沿用原文');
});

const bagOf=(wood:number,pick=false,ore=0,ingot=0)=>[{id:201,count:1},{id:101,count:wood},...(pick?[{id:203,count:1}]:[]),
  ...(ore?[{id:112,count:ore}]:[]),...(ingot?[{id:155,count:ingot}]:[])];
test('FND940-6 首镐放墙指引认斜向面前格,给的是画面方向', () => {
  const ow = overworld(), store = new ClientChunkStore();
  for (let cy = 10; cy <= 18; cy++) for (let cx = 11; cx <= 18; cx++) {
    const tiles = new Uint32Array(S * S);
    for (let y = 0; y < S; y++) tiles.set(ow.tiles.subarray((cy * S + y) * ow.size + cx * S, (cy * S + y) * ow.size + cx * S + S), y * S);
    store.applyFrame({ wireVersion: 1, bytesConsumed: 0, chunks: [{ cx, cy, version: 1, tiles }] });
  }
  const npc = { id: 'npc_carpenter', name: '木匠·阿榫', x: 243, y: 252,
    quest: { id: 'quest_first_pick', title: '第一把镐', needItemId: 101, needCount: 6 } };
  const v: TrailInput = { live: true, playerId: 'one', me: { x: 243.5, y: 212.5 }, npcs: [npc], ledger: new Map([[npc.id, 1]]),
    bag: bagOf(2), chunks: store, talkTarget: null, ownNpcWelcome: {} };
  const route = createFirstPickTrail();
  route.read(v);
  v.ledger = new Map([[npc.id, 2]]); v.bag = bagOf(2, true, 0, 1); v.craftTool = true;
  route.read(v);
  v.craftTool = false; v.bag = [...bagOf(0, true), { id: 205, count: 1 }, { id: 351, count: 1 }];
  for (const [x, y, word] of [[242, 211, '上↑'], [244, 213, '下↓'], [244, 211, '左←'], [242, 213, '右→']] as const) {
    const text = route.read({ ...v, buildWall: { held: 351, front: { x, y } } })?.hud.text ?? '';
    ok(text.includes(word), `${word}:${text}`);
  }
});

test('FND940-5 主入口的朝向、目标格取自八向模块', () => {
  const main = stripCommentsForAudit(readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8'));
  ok(/import \{ cellInFront, facingLabel, nextFacing \} from '\.\/ui\/screen_facing\.ts'/.test(main), 'main.ts 要接八向');
});

report('WS-FND-940-screen-facing');
