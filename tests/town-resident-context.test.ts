import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble } from '../server/src/index.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { npcTalkQuestCodesOf } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import { townVoiceLine } from '../server/src/npc/town_voice.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

test('晨曦镇辨认来客：同房不同人、真实交料、世界钟和故事信件共用正常搭话入口', () => {
  const roomId = 'town-voices';
  const { runtime: rt, host } = assemble({ roomId, overworld: true, mobs: false, memory: true,
    db: null, archiveSink: null, clock: fixedClock(1700000000000) });
  const sim = host as WorldSim;
  const [a,b] = ['a_voice', 'b_voice'] as const;
  assert.ok(rt.join({ userId: a }).ok);
  assert.ok(rt.join({ userId: b }).ok);
  rt.step(null);
  const carpenter = 'npc_carpenter', mayor = 'npc_mayor', cook = 'npc_cook';
  const def = (id: string) => activeNpcs().find(n => n.id === id)!;
  const speak = (actor: string, id: string, clientSpoof = {}) => {
    const p = sim.npcWirePositions()?.find(n => n.id === id) ?? def(id).home;
    sim.setPlayerPos(actor, p.x + .5, p.y + .5);
    const r = rt.dispatchAction(actor, RoomAction.NPC_TALK, { npcId: id, ...clientSpoof });
    assert.ok(r.ok && r.effect, String(r.reason));
    return r.effect;
  };
  const count = (actor: string, id: number) => rt.inventoryOf(actor)!.items[id] ?? 0;
  let seq = 0;
  const stock = (actor: string, id: number, target: number) => {
    const delta = target - count(actor, id);
    if (!delta) return;
    const source = 'voice-fixture-' + (++seq);
    if (delta > 0) rt.grantItemSource(actor, source);
    assert.ok(rt.applyInventory(actor, { ops: [{ itemId:id, delta, ...(delta>0 ? {source} : {}) }] }).allowed);
  };
  const oldHour = sim.hourOfDay;
  try {
    assert.equal(speak(b, mayor).line, def(mayor).lines[0]); // 真世界默认清晨。
    const initial = speak(a, carpenter);
    assert.equal(initial.line, def(carpenter).lines[0]); assert.equal(initial.accepted, true);
    stock(a, 101, 3);
    const short = speak(a, carpenter, { have:6, hour:18 });
    assert.match(String(short.line), /3 根暖松.*还差 3 根/); assert.equal(short.turnedIn, undefined);
    assert.equal(count(a, 101), 3);
    assert.match(String(speak(a, mayor).line), /替阿榫备的暖松/);
    assert.equal(speak(b, mayor, { quests:{quest_first_pick:'completed'} }).line, def(mayor).lines[0]);

    stock(a, 101, 6);
    const picks = count(a, 203);
    const paid = speak(a, carpenter);
    assert.equal(paid.turnedIn, true); assert.equal(paid.line, def(carpenter).lines[2]);
    assert.equal(count(a, 203), picks+1); assert.equal(count(a, 101), 0);
    const history = npcTalkQuestCodesOf(roomId, a);
    assert.match(String(speak(a, mayor).line), /你的暖松交齐/);
    assert.equal(speak(b, mayor).line, def(mayor).lines[0]);
    assert.deepEqual(npcTalkQuestCodesOf(roomId, a), history);
    assert.equal(npcTalkQuestCodesOf(roomId, b).quest_first_pick, undefined);

    // 只固定房间的只读钟点；玩家端 payload 的时间不参与服务端选句。
    sim.hourOfDay = () => 12;
    assert.match(String(speak(b, mayor, {hour:18}).line), /午饭/);
    sim.hourOfDay = () => 18;
    assert.match(String(speak(b, mayor, {hour:12}).line), /晚饭/);
    assert.match(String(speak(a, carpenter).line), /傍晚/);
    assert.equal(count(a, 203), picks+1);

    assert.equal(speak(a, cook).accepted, true);
    stock(a, 121, 4);
    assert.match(String(speak(a, cook).line), /4 颗甜莓.*还差 2 颗/);
    stock(a, 121, 6);
    assert.equal(speak(a, cook).turnedIn, true);
    assert.match(String(speak(a, cook).line), /晚饭/);
    sim.hourOfDay = () => 12;
    assert.match(String(speak(a, cook).line), /午饭/);

    assert.equal(speak(a, 'npc_watchman').questId, 'quest_town_main2');
    const relay = speak(a, mayor);
    assert.equal(relay.questId, 'quest_town_main2'); assert.equal(relay.turnedIn, true);
    assert.match(String(relay.line), /差半个音/);
    assert.equal(npcTalkQuestCodesOf(roomId, b).quest_town_main2, undefined);
  } finally {
    sim.hourOfDay = oldHour; rt.leave(a); rt.leave(b);
  }
});

test('时段只认有效房间钟点：起点包含、终点不含；无钟不冒充午夜', () => {
  const at = (hour?: number) => townVoiceLine('mayor', {inventory:{},quests:{}}, undefined, hour);
  assert.match(String(at(11)), /午饭/); assert.equal(at(14), null);
  assert.match(String(at(17)), /晚饭/); assert.equal(at(20), null);
  for (const t of [undefined,NaN,Infinity,-1,24]) assert.equal(at(t), null);
});
