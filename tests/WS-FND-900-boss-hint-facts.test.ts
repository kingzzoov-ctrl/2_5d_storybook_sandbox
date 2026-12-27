/**
 * WS-FND-900:主线第 6 步提示里写的备料数量和方位,要和游戏数据对得上。
 *
 * 提示原来只说「合成甜莓布丁」,玩家不知道要采什么、去哪采。现在写了数量和屏幕方位,
 * 这两样都来自别处(配方表、主世界地图、摇杆换算),改了那边、忘了这句就会指错路。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { SPAWN_POINT, overworld, overworldCell, walkableFrom } from '../shared/world/overworld.ts';
import { mapToStick } from '../client/src/stage/assembly_math.ts';
import { planMainlineHud } from '../client/src/ui/mainline_hud.ts';
import { assemble } from '../server/src/index.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { gatherToolFor, gatherableOf } from '../server/src/net/actions/gather.ts';

const PUDDING = 734;
const FLOUR = 163;
const BERRY = 121;
const HONEY = 128;
const WHEAT = 123;
const ALTAR_OBJ = 760;

const boss = { step: 6, stepId: 'boss', done: false, progress: 5 / 6 };
const texts = [false, true].map((touch) => planMainlineHud(boss, { touch }).text);
const written = (text: string, word: string): number =>
  Number(new RegExp(`${word}(\\d+)`).exec(text)?.[1] ?? Number.NaN);
const need = (itemId: number, part: number): number => ITEM_BY_ID.get(itemId)?.recipe?.[part] ?? 0;

test('FND900-1 ★ 两版提示写的数量 = 做一个布丁实际要的数量', () => {
  for (const text of texts) {
    eq(written(text, '甜莓'), need(PUDDING, BERRY), '甜莓');
    eq(written(text, '蜂蜜'), need(PUDDING, HONEY), '蜂蜜');
    eq(written(text, '小麦'), need(PUDDING, FLOUR) * need(FLOUR, WHEAT), '小麦(先磨成面粉)');
  }
});

test('FND900-2 ★ 只按提示的数量备料,真能做出一个布丁,原料用尽', () => {
  const rt = assemble({
    memory: true, db: null, archiveSink: null, mobs: false,
    clock: fixedClock(1_700_000_000_000).clock,
  }).runtime;
  rt.join({ userId: 'p1', asGuest: false });
  for (const id of rt.authoritativeItemIds('p1')) {
    rt.applyInventory('p1', { ops: [{ itemId: id, delta: -rt.authoritativeItemCount('p1', id) }] });
  }
  for (const [itemId, word] of [[BERRY, '甜莓'], [HONEY, '蜂蜜'], [WHEAT, '小麦']] as const) {
    const source = `seed:${itemId}`;
    rt.grantItemSource('p1', source);
    ok(rt.applyInventory('p1', { ops: [{ itemId, delta: written(texts[0]!, word), source }] }).allowed, `塞${word}`);
  }
  const craft = (itemId: number): boolean => rt.dispatchAction('p1', RoomAction.CRAFT, { itemId }).ok;
  for (let i = 0; i < need(PUDDING, FLOUR); i += 1) ok(craft(FLOUR), `第 ${i + 1} 份面粉`);
  ok(craft(PUDDING), '布丁');
  eq(rt.authoritativeItemCount('p1', PUDDING), 1, '做出一个');
  for (const id of [BERRY, HONEY, WHEAT, FLOUR]) eq(rt.authoritativeItemCount('p1', id), 0, `#${id} 用尽`);
});

test('FND900-3 三样原料都能直接采,不要工具', () => {
  for (const id of [BERRY, HONEY, WHEAT]) {
    ok(gatherableOf(id).ok, `#${id} 可采`);
    eq(gatherToolFor(id), null, `#${id} 不要工具`);
  }
});

const ow = overworld();
const seen = walkableFrom(ow, Math.floor(SPAWN_POINT.x), Math.floor(SPAWN_POINT.y));
/* 物件本身可能挡路:本格或四邻走得到就算够得着。 */
const reached = (x: number, y: number): boolean =>
  [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => seen[(y + dy!) * ow.size + x + dx!] === 1);
/** 离出生点最近的那一处,在屏幕上的角度:0 度正右,90 度正下。 */
const nearestAngle = (objId: number): number => {
  let best = Number.POSITIVE_INFINITY;
  let angle = Number.NaN;
  for (let y = 0; y < ow.size; y += 1) {
    for (let x = 0; x < ow.size; x += 1) {
      if (overworldCell(ow, x, y)?.obj !== objId || !reached(x, y)) continue;
      const dx = x + 0.5 - SPAWN_POINT.x;
      const dy = y + 0.5 - SPAWN_POINT.y;
      const distance = Math.hypot(dx, dy);
      if (distance >= best) continue;
      best = distance;
      const screen = mapToStick(dx, dy);
      angle = (Math.atan2(screen.y, screen.x) * 180) / Math.PI;
    }
  }
  return angle;
};

test('FND900-4 ★ 从镇子看,三样原料最近处都在右下,祭坛最近处在右', () => {
  for (const text of texts) {
    ok(text.includes('镇右下采'), '原料方位写在提示里');
    ok(text.includes('镇右祭坛'), '祭坛方位写在提示里');
  }
  for (const id of [BERRY, HONEY, WHEAT]) {
    const angle = nearestAngle(id);
    ok(angle > 0 && angle < 90, `#${id} 最近处角度 ${angle}`);
  }
  const altar = nearestAngle(ALTAR_OBJ);
  ok(Math.abs(altar) <= 22.5, `祭坛最近处角度 ${altar}`);
});

report('WS-FND-900');
