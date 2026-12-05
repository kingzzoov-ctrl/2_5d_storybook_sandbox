/**
 * WS-FND-222 · 活 NPC 接进游戏:主世界的居民在下行里真的会走,对话判距跟着他们现在站的地方。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 主世界 60 秒后,下行里的居民坐标变了(而不是一排站桩的立牌),且都站在图内、没踩进实心物件
 *   2 对话判距跟活坐标:站在居民现在的位置能搭话,站在他的出生点搭不上
 *     (否则「看得见的人」和「能说话的人」不在一处:提示卡写着能说话、按下去被拒)
 *   3 确定性:同种子同帧数,下行字节逐字一致;换种子不同(读档 / 回放对得上)
 *   4 非主世界不受影响:默认世界里居民仍是静态表(这一刀只接主世界,范围写死在判据里)
 *   5 真 ws 连接:握手那一帧之后还在持续收到 NPC 帧,位置在变;握手帧仍然只有 1 帧
 *   6 玩家走远、居民不再走位后不重发(省带宽:签名没变就不发)
 *   7 世界读口:镇心 / 镇半径 / 地图边长与主世界一致;阻挡在海、陆地深水、实心物件、图外为真,陆地可走格为假
 *     (这五个读口一旦偏了,居民会走进海里 / 墙里、或按错的镇心与半径活动,而 1..6 都看不出来)
 *   8 「借别人 id」被拒时,拒因里的距离按居民现在的位置算(玩家看到的数字要与眼前的人一致)
 *   9 静态名册的世界:握手帧之后一帧都不多发(握手帧必须记进「这个连接上次收到的内容」)
 *
 * 运行:`tsx tests/WS-FND-222-npc-live-wired.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION, decodeNpcFrame, isNpcFrame } from '../shared/net/delta.ts';
import { NPCS, NPC_TALK_RADIUS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_NPC_SPOTS } from '../server/src/npc/story_npcs.ts';
import { isDeepWater, isSolidObj } from '../shared/world/passable.ts';
import { REGION_SEA, WORLD_CENTER, WORLD_SIZE, overworld, overworldCell } from '../shared/world/overworld.ts';
import { townSafeRadiusFor } from '../server/src/mobs/spawner.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

function world(seed?: number) {
  const a = assemble({
    overworld: true, memory: true, db: null, archiveSink: null,
    ...(seed === undefined ? {} : { worldSeed: seed }),
  });
  const sim = a.host as unknown as WorldSim;
  a.runtime.join({ userId: 'p1' });
  return { a, rt: a.runtime, sim };
}

function run(rt: Rt, seconds: number): void {
  let prev: ReturnType<Rt['cloneState']> | null = null;
  for (let i = 0; i < 32 * seconds; i += 1) { rt.step(prev); prev = rt.cloneState(); }
}

const wireOf = (rt: Rt) => decodeNpcFrame(rt.npcFrame()).npcs;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

test('FND222-1 居民在下行里真的会走:出生点 40 格内的居民 60 秒后至少 1/3 离出生点 ≥ 1.5 格;60 格外的不走位;都在图内、没踩进实心物件', () => {
  const { rt, sim } = world();
  try {
    const me = sim.playerPosition('p1')!;
    /* L5 激活后下行是 35 条:基础 19 位(活态内核,会走)在前、16 位故事新居民(静态站桩)在后。
       名册比对与「会走 / 不走」只在基础 19 位里数;新居民另有一条:坐标恒等于 `STORY_NPC_SPOTS`。 */
    const BASE_IDS = new Set(OVERWORLD_NPCS.map((n) => n.id));
    const wholeBefore = wireOf(rt);
    const before = wholeBefore.filter((n) => BASE_IDS.has(n.id));
    eq(before.map((n) => [n.x, n.y]), OVERWORLD_NPCS.map((n) => [n.home.x, n.home.y]), '前提:还没走时,下行 = 名册 home');
    run(rt, 60);
    const wholeAfter = wireOf(rt);
    const after = wholeAfter.filter((n) => BASE_IDS.has(n.id));
    eq(after.map((n) => n.id), OVERWORLD_NPCS.map((n) => n.id), '条数与顺序不变(客户端按名册对号)');
    const storyWire = (w: typeof wholeAfter): [string, number, number][] => w.filter((n) => !BASE_IDS.has(n.id)).map((n) => [n.id, n.x, n.y]);
    const spotRows: [string, number, number][] = Object.entries(STORY_NPC_SPOTS).map(([id, s]) => [id, s.x, s.y]);
    eq(spotRows.length, 16, '前提:站位表 16 位');
    eq(storyWire(wholeBefore), spotRows, '16 位新居民是静态站桩:一开始坐标 = 站位表');
    eq(storyWire(wholeAfter), spotRows, '16 位新居民走了 60 秒仍恒等于站位表(不进活态内核)');
    /* LOD:只有离玩家 48 格内的居民才按 8Hz 走位,所以「会走」只能对身边的居民要求;远处的要求不动。 */
    const idx = before.map((_, i) => i);
    const near = idx.filter((i) => dist(before[i]!, me) <= 40);
    ok(near.length >= 3, `前提:出生点 40 格内至少 3 位居民(实得 ${near.length})`);
    const moved = near.filter((i) => dist(after[i]!, before[i]!) >= 1.5);
    ok(
      moved.length >= Math.ceil(near.length / 3),
      `身边 ${near.length} 位居民里只有 ${moved.length} 位走出了 1.5 格 ⇒ 屏幕上还是一排站桩的立牌`,
    );
    const far = idx.filter((i) => dist(before[i]!, me) > 60);
    ok(far.length >= 3, `前提:60 格外至少 3 位居民(实得 ${far.length})`);
    eq(
      far.map((i) => [after[i]!.x, after[i]!.y]),
      far.map((i) => [before[i]!.x, before[i]!.y]),
      '离玩家 60 格外的居民不走位(没人看得见就不烧 CPU)',
    );
    for (const n of after) {
      ok(n.x >= 0 && n.y >= 0 && n.x < WORLD_SIZE && n.y < WORLD_SIZE, `${n.id} 出图了 (${n.x}, ${n.y})`);
      ok(!isSolidObj(sim.blockAt(n.x + 0.5, n.y + 0.5)), `${n.id} 站进了实心物件 (${n.x}, ${n.y})`);
    }
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND222-2 对话判距跟活坐标:站在居民现在的位置能搭话,站在他的出生点搭不上', () => {
  const { rt, sim } = world();
  try {
    run(rt, 60);
    const live = wireOf(rt);
    /* 挑一个走得够远、且出生点周围 2.5 格里没有别的居民的:站在出生点才不会被别人接走。 */
    const pick = live.find((n, i) => {
      const home = OVERWORLD_NPCS[i]!.home;
      return dist(n, home) > 4 && live.every((o) => o.id === n.id || dist(o, home) > NPC_TALK_RADIUS + 0.5);
    });
    ok(pick !== undefined, '前提:60 秒后至少有一个居民离出生点 > 4 格(否则 FND222-1 先红)');
    const home = OVERWORLD_NPCS.find((n) => n.id === pick!.id)!.home;

    sim.setPlayerPos('p1', pick!.x, pick!.y);
    const at = rt.dispatchAction('p1', RoomAction.NPC_TALK, { npcId: pick!.id });
    eq(at.ok, true, `站在他现在的位置 ⇒ 能搭话(${at.reason ?? ''})`);
    eq([at.effect?.x, at.effect?.y], [pick!.x, pick!.y], '回执里报的 NPC 位置 = 他现在的位置,不是出生点');
    eq(at.effect?.distance, 0, '回执里的距离按他现在的位置算(玩家就站在他脚下 ⇒ 0),不是到出生点的距离');

    sim.setPlayerPos('p1', home.x, home.y);
    const away = rt.dispatchAction('p1', RoomAction.NPC_TALK, { npcId: pick!.id });
    eq(away.ok, false, '站在他的出生点(他已经走开了)⇒ 搭不上话');
    ok((away.reason ?? '').includes('附近'), `拒因要指向「附近没人」(实得:${away.reason ?? ''})⇒ 判距半径没被放大、也没把别的居民当成他`);
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND222-3 确定性:同种子同帧数下行字节逐字一致;换种子不同', () => {
  const frameOf = (seed: number): string => {
    const { rt } = world(seed);
    try {
      run(rt, 30);
      return Buffer.from(rt.npcFrame()).toString('hex');
    } finally {
      setActiveNpcs(NPCS);
    }
  };
  const a = frameOf(7);
  eq(frameOf(7), a, '同种子 ⇒ 下行字节一致');
  ok(frameOf(8) !== a, '换种子 ⇒ 下行应不同(否则种子没进居民的决策)');
});

test('FND222-4 非主世界不受影响:默认世界 20 秒后居民仍站在名册 home(这一刀只接主世界)', () => {
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 32 });
  a.runtime.join({ userId: 'p1' });
  run(a.runtime, 20);
  eq(wireOf(a.runtime).map((n) => [n.x, n.y]), NPCS.map((n) => [n.home.x, n.home.y]), '默认世界的居民是静态表');
});

/** 主世界里第一个满足条件的格(行优先扫一遍,26 万格,几十毫秒)。取样靠条件而不是写死坐标:世界设计图改了也不会悄悄失效。 */
function firstCell(want: { sea: boolean; deep: boolean; solid: boolean }): { x: number; y: number } {
  const ow = overworld();
  for (let y = 0; y < ow.size; y += 1) {
    for (let x = 0; x < ow.size; x += 1) {
      const c = overworldCell(ow, x, y)!;
      const sea = ow.region[y * ow.size + x] === REGION_SEA;
      if (sea === want.sea && isDeepWater(c) === want.deep && isSolidObj(c.obj) === want.solid) return { x, y };
    }
  }
  throw new Error(`主世界里找不到这类格子 ${JSON.stringify(want)}`);
}

test('FND222-7 世界读口:镇心 / 镇半径 / 地图边长与主世界一致;阻挡在浅海、陆地深水、实心物件、图外为真,陆地可走格为假', () => {
  const { sim } = world();
  try {
    const w = sim.npcLiveWorld();
    eq(w.mapSize(), WORLD_SIZE, '地图边长 = 主世界边长');
    eq([w.townCenter().x, w.townCenter().y], [WORLD_CENTER, WORLD_CENTER], '镇心 = 主世界中心(居民绕着它活动)');
    eq(w.townRadius(), townSafeRadiusFor(sim.roomId), '镇半径 = 该房间的安全区半径');
    ok(w.townRadius() > 0, '镇半径必须为正(为 0 ⇒ 居民没有「镇里」可待)');

    const blockedAt = (c: { x: number; y: number }): boolean => w.blocked(c.x + 0.5, c.y + 0.5);
    /* 每一类只让**一个**条件成立,别的条件顶替不了它:浅海格不深、不实心 ⇒ 只有「不属于任何分区」能挡;
       陆地深水格不在海里、不实心 ⇒ 只有「深水」能挡。 */
    eq(blockedAt(firstCell({ sea: true, deep: false, solid: false })), true, '浅海格(不深、无实心物件)⇒ 挡:居民不下海');
    eq(blockedAt(firstCell({ sea: false, deep: true, solid: false })), true, '陆地深水格(不在海里、无实心物件)⇒ 挡:居民不涉深水');
    eq(blockedAt(firstCell({ sea: false, deep: false, solid: true })), true, '陆地实心物件格 ⇒ 挡:居民不穿墙 / 树');
    eq(blockedAt(firstCell({ sea: false, deep: false, solid: false })), false, '陆地可走格 ⇒ 不挡(否则居民哪儿都去不了)');
    eq(w.blocked(-1, 5), true, '图外(x < 0)⇒ 挡');
    eq(w.blocked(5, WORLD_SIZE + 5), true, '图外(y ≥ 边长)⇒ 挡');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND222-8 「借别人 id」被拒时,拒因里的距离按居民现在的位置算(玩家看到的数字要与眼前的人一致)', () => {
  const { rt, sim } = world();
  try {
    run(rt, 60);
    const live = wireOf(rt);
    /* 玩家站在居民右边 1.2 格:他是最近的(别人离这个点都 > 1.7 格),且离出生点 > 4 格 ⇒
       按出生点算出来的距离与按现在位置算出来的 1.20 差得很远。 */
    const spotOf = (n: { x: number; y: number }): { x: number; y: number } => ({ x: n.x + 1.2, y: n.y });
    const pick = live.find((n, i) => {
      const spot = spotOf(n);
      return dist(n, OVERWORLD_NPCS[i]!.home) > 4 && live.every((o) => o.id === n.id || dist(o, spot) > 1.2 + 0.5);
    });
    ok(pick !== undefined, '前提:60 秒后至少有一个居民离出生点 > 4 格、且身边 1.7 格内没有别人');
    const name = OVERWORLD_NPCS.find((n) => n.id === pick!.id)!.name;
    const other = OVERWORLD_NPCS.find((n) => n.id !== pick!.id)!.id;

    const spot = spotOf(pick!);
    sim.setPlayerPos('p1', spot.x, spot.y);
    const me = sim.playerPosition('p1')!;
    const r = rt.dispatchAction('p1', RoomAction.NPC_TALK, { npcId: other });
    eq(r.ok, false, '站在 A 面前点 B ⇒ 拒(不能隔着人跟远处的人说话)');
    const want = `你离「${name}」更近(${dist(me, pick!).toFixed(2)} 格)`;
    ok((r.reason ?? '').includes(want), `拒因里的距离要按他现在的位置算:期望含「${want}」(实得:${r.reason ?? ''})`);
  } finally {
    setActiveNpcs(NPCS);
  }
});

const enc = new TextEncoder();
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(cond: () => boolean, budgetMs = 8000): Promise<boolean> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 >= budgetMs) return false;
    await sleep(10);
  }
  return true;
}
async function atest(name: string, fn: () => Promise<void>): Promise<void> {
  try { await fn(); results.push({ name, ok: true }); } catch (err) {
    results.push({ name, ok: false, msg: err instanceof Error ? err.message : String(err) });
  }
}
/** 上行文本帧 = 1 字节 tag(0x01)+ JSON。 */
function sendJson(ws: WebSocket, obj: unknown): void {
  const body = enc.encode(JSON.stringify(obj));
  const out = new Uint8Array(body.byteLength + 1);
  out[0] = 0x01;
  out.set(body, 1);
  ws.send(out);
}

/** 起一个真 ws 服务(默认主世界;`staticRoster` = 默认小世界,居民是静态表),连上一个玩家,收集所有 NPC 帧。 */
async function wsRig(userId: string, staticRoster = false) {
  const a = staticRoster
    ? assemble({ memory: true, db: null, archiveSink: null, sizeCells: 32 })
    : assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs: 20, requireToken: false });
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const frames: Uint8Array[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data === 'string') return;
    const b = new Uint8Array(ev.data as ArrayBuffer);
    if (isNpcFrame(b)) frames.push(b);
  }) as never);
  const close = async (): Promise<void> => { ws.close(); await srv.close(); setActiveNpcs(NPCS); };
  return { sim, srv, frames, close };
}

await atest('FND222-5 真 ws 连接:握手那一帧之后还在持续收到 NPC 帧,位置在变;握手帧仍只有 1 帧', async () => {
  const { srv, frames, close } = await wsRig('npc_ws1');
  try {
    ok(await until(() => frames.length >= 4), `8 秒里只收到 ${frames.length} 个 NPC 帧(握手 1 帧 + 更新应不止 3 帧)`);
    const first = decodeNpcFrame(frames[0]!).npcs;
    const last = decodeNpcFrame(frames[frames.length - 1]!).npcs;
    eq(last.length, first.length, '每一帧都是整张名册(条数不变)');
    ok(last.some((n, i) => dist(n, first[i]!) > 0.3), '最后一帧的位置与握手帧不同 ⇒ 居民在动');
    eq(srv.npcFramesSent(), 1, '握手帧仍然每连接恰好 1 帧(更新另计)');
    /* 更新帧只在内容变了才发:相邻两帧字节必须不同(居民在动时,重发没变的表 = 白烧带宽)。
       注意这里**抓不到**「握手帧没记进上次收到的内容」:握手帧与第一个更新帧本来就不同(居民已经走了一步)。
       那一条由 FND222-9 守(静态表的世界里居民不动,握手帧之后不该有任何更新帧)。 */
    const dup = frames.findIndex((f, i) => i > 0 && Buffer.compare(Buffer.from(f), Buffer.from(frames[i - 1]!)) === 0);
    eq(dup, -1, `第 ${dup} 帧与上一帧逐字节相同 ⇒ 重复发送了没变的 NPC 表`);
    ok(srv.npcUpdatesSent() >= 3, `更新帧数 ${srv.npcUpdatesSent()}`);
  } finally {
    await close();
  }
});

await atest('FND222-6 玩家走远、居民不再走位之后,不再重发 NPC 帧(签名没变就不发)', async () => {
  const { sim, srv, frames, close } = await wsRig('npc_ws2');
  try {
    ok(await until(() => frames.length >= 2), '前提:先收到过更新帧');
    sim.setPlayerPos('npc_ws2', 3, 3);
    await sleep(2500);
    const settled = srv.npcUpdatesSent();
    await sleep(1200);
    eq(srv.npcUpdatesSent(), settled, '玩家离所有居民都超过 48 格 ⇒ 居民不走位 ⇒ 1.2 秒里一帧都不该再发');
  } finally {
    await close();
  }
});

await atest('FND222-9 静态名册的世界(默认小世界):握手帧之后一帧都不多发(握手帧要记进「这个连接上次收到的内容」)', async () => {
  const { srv, frames, close } = await wsRig('npc_ws3', true);
  try {
    ok(await until(() => frames.length >= 1), '前提:握手后收到了 NPC 表');
    /* 广播循环的 200ms 门至少过 6 次:静态表每次编出来的字节都与握手帧相同 ⇒ 一帧都不该再发。
       握手帧没记进 npcSeen ⇒ 第一次比对时「上次收到的」是空 ⇒ 会把同样的表再发一遍,这里抓得到。 */
    await sleep(1300);
    eq(srv.npcFramesSent(), 1, '握手帧恰好 1 帧');
    eq(srv.npcUpdatesSent(), 0, '居民是静态表 ⇒ 更新帧 0 帧(多发 = 白烧带宽,还让客户端以为居民在动)');
    eq(frames.length, 1, '客户端一共只收到握手那 1 个 NPC 帧');
  } finally {
    await close();
  }
});

report('WS-FND-222');
