/**
 * WS-FND-230 · Boss 的位置下行(G10 第三刀,服务端半边):召唤出来的 Boss 站在哪,客户端要能收到。
 *
 * 此前线上 `BossState` 只有血量 / 阶段 / 地面预警锚点(`telegraphX/Y`,是「朝最近玩家」的落点,不是 Boss 站的位置),
 * `shared/**` 又是冻结层 ⇒ 客户端只有一条血条,屏幕上没有 Boss 本体,也就没有地方可点、没有东西可打
 * (224 / 225 只有服务端判据,玩家屏幕上多不出任何东西)。
 *
 * 位置走 JSON 帧 `{t:'bossAt', items:[[bossId, x, y], …]}`(与地面帧同一手法,不碰冻结层):
 *   1 世界读口 `bossPlaces()`:在场 Boss 的 bossId / 站位;没有 Boss ⇒ 空表
 *   2 房间读口 `bossPlacesOf(userId)`:不是成员 ⇒ `null`;按 bossId 升序(与召唤先后无关);坐标保留两位小数
 *   3 站位不是有限数的 Boss 不下发(客户端画不出「看起来合法的错误位置」);被打死 / 退场 ⇒ 从表里消失
 *   4 真 ws:召唤 ⇒ 收到一帧;没变化不重发;退场 ⇒ 立刻收到一帧空表(客户端据此摘立牌);从没有过 Boss ⇒ 一帧都不发
 *   5 广播循环一直不跑(帧间隔 10 分钟):握手时就带上已经在场的 Boss(晚进来的人看得到)
 *   6 读口一直抛错 ⇒ Boss 位置帧一帧都不发,连接照常(一个读口坏了不能冲垮广播循环)
 *
 * ⚠️ 期望值不从被测实现取:祭坛坐标来自世界设计表,Boss 与祭品的对应来自内容表 `BOSS_LIST`,坐标精度是本文件里的字面量。
 *
 * 运行:`tsx tests/WS-FND-230-boss-onwire.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { BOSS_LIST } from '../shared/constants/bosses.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

/** 世界设计表里某个群系的祭坛(独立于被测实现:直接读设计表)。 */
function altarOfBiome(biome: string): { id: string; x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === biome);
  if (site === undefined) throw new Error(`设计表里没有 ${biome} 群系的祭坛`);
  return { id: site.id, x: site.x, y: site.y };
}

let seq = 0;
/** 给 `userId` 塞 1 件道具(总量守恒 ⇒ 先登记一次性来源)。 */
function give(rt: Rt, userId: string, itemId: number): void {
  seq += 1;
  const src = `seed:${itemId}:${seq}`;
  rt.grantItemSource(userId, src);
  const r = rt.applyInventory(userId, { ops: [{ itemId, delta: 1, source: src }] });
  if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}(${r.rejectCode ?? '被拒'})`);
}

/** 走真入口召唤:站到祭品对应群系的祭坛旁,对着祭品按「使用」(与 224 同一条链路)。返回祭坛。 */
function summonVia(rt: Rt, sim: WorldSim, userId: string, itemId: number): { id: string; x: number; y: number } {
  const def = BOSS_LIST.find((b) => b.summonItem === itemId);
  if (def === undefined) throw new Error(`内容表里没有 ${itemId} 对应的 Boss`);
  const altar = altarOfBiome(String(def.biome));
  give(rt, userId, itemId);
  sim.setPlayerPos(userId, altar.x + 2, altar.y);
  const r = rt.dispatchAction(userId, RoomAction.USE_ITEM, { itemId });
  if (!r.ok) throw new Error(`前置失败:召唤被拒(${r.reason ?? ''})`);
  return altar;
}

function world() {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  a.runtime.join({ userId: 'p1' });
  return { rt: a.runtime, sim: a.host as unknown as WorldSim };
}

test('FND230-1 世界读口:没有 Boss ⇒ 空表;召唤之后 ⇒ 站在祭坛上', () => {
  const { rt, sim } = world();
  try {
    eq(sim.bossPlaces(), [], '没有 Boss ⇒ 空表(不是 null:世界读得了,只是没有)');
    const altar = summonVia(rt, sim, 'p1', 734);
    eq(sim.bossPlaces(), [{ bossId: 'boss_jelly_king', x: altar.x, y: altar.y }], '果冻国王站在草甸祭坛上(不是 (0,0))');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND230-2 房间读口:不是成员 ⇒ null;输出按 bossId 升序,与召唤先后无关', () => {
  const { rt, sim } = world();
  try {
    /* 外人要有刚体才测得出成员门:光是「没进房间」时别的读口自己就回 null,门被拆了也看不出来。 */
    const me = sim.playerPosition('p1')!;
    sim.addPlayer('ghost', me.x, me.y);
    const first = summonVia(rt, sim, 'p1', 734);
    eq(rt.bossPlacesOf('ghost'), null, '没进房间的人拿不到(哪怕世界里有他的刚体)');
    /* 先召 jelly(字母序靠后),后召 beaver:输出顺序若跟着召唤先后走,beaver 会排在后面。 */
    const second = summonVia(rt, sim, 'p1', 735);
    eq(
      rt.bossPlacesOf('p1'),
      [
        { bossId: 'boss_beaver_mecha', x: second.x, y: second.y },
        { bossId: 'boss_jelly_king', x: first.x, y: first.y },
      ],
      '按 bossId 升序:机甲河狸在前、果冻国王在后',
    );
    /* 世界读口 `aliveIds()` 本来就按字典序给,单靠上面那条看不出「房间读口自己排序」这一步(拆掉它结果一样):
       把世界读口换成倒序(模拟一个顺序不稳的宿主),房间读口的输出仍必须是升序,下行指纹才不随宿主的顺序抖动。 */
    const real = sim.bossPlaces.bind(sim);
    (sim as unknown as { bossPlaces: () => unknown }).bossPlaces = () => real().reverse();
    eq(
      rt.bossPlacesOf('p1')!.map((b) => b.bossId),
      ['boss_beaver_mecha', 'boss_jelly_king'],
      '宿主给倒序,房间读口仍按 bossId 升序',
    );
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND230-3 坐标保留两位小数(下行指纹稳定);站位不是有限数的 Boss 不下发', () => {
  const { rt, sim } = world();
  try {
    summonVia(rt, sim, 'p1', 734);
    const st = sim.bossRaid.stateOf('boss_jelly_king')!;
    st.x = 12.3456;
    st.y = 7.891;
    eq(rt.bossPlacesOf('p1'), [{ bossId: 'boss_jelly_king', x: 12.35, y: 7.89 }], '两位小数');
    st.x = Number.NaN;
    eq(rt.bossPlacesOf('p1'), [], 'x 是 NaN ⇒ 不下发(客户端画不出合法位置)');
    st.x = 5;
    st.y = Infinity;
    eq(rt.bossPlacesOf('p1'), [], 'y 无穷 ⇒ 不下发');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND230-4 Boss 退场(被打死 / 消散)⇒ 从表里消失', () => {
  const { rt, sim } = world();
  try {
    summonVia(rt, sim, 'p1', 734);
    eq(rt.bossPlacesOf('p1')!.length, 1, '前提:在场 1 只');
    sim.bossRaid.despawn('boss_jelly_king');
    eq(rt.bossPlacesOf('p1'), [], '退场后空表');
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

interface BossWire { t: string; items: unknown[][] }

/** 起一个主世界的真 ws 服务(可先在 `before` 里布置),连上一个玩家,收集所有 Boss 位置帧。 */
async function wsRig(
  userId: string,
  before?: (sim: WorldSim, rt: Rt) => void,
  frameMs = 20,
) {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const sim = a.host as unknown as WorldSim;
  before?.(sim, a.runtime);
  const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs, requireToken: false });
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const frames: BossWire[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    const j = JSON.parse(ev.data) as BossWire;
    if (j.t === 'bossAt') frames.push(j);
  }) as never);
  const close = async (): Promise<void> => { ws.close(); await srv.close(); setActiveNpcs(NPCS); };
  return { rt: a.runtime, sim, srv, ws, frames, close };
}

await atest('FND230-5 真 ws:召唤 ⇒ 收到位置帧;没变化不重发;退场 ⇒ 空表帧;从没有过 Boss ⇒ 不发', async () => {
  const { rt, sim, srv, frames, close } = await wsRig('b_ws1');
  try {
    ok(await until(() => srv.npcFramesSent() >= 1), '前提:握手完成');
    await sleep(600);
    eq(srv.bossFramesSent(), 0, '从没有过 Boss ⇒ 一帧都不发(空表不广播)');

    const altar = summonVia(rt, sim, 'b_ws1', 734);
    ok(await until(() => frames.length >= 1), '召唤之后 ⇒ 收到位置帧');
    eq(frames[0]!.items, [['boss_jelly_king', altar.x, altar.y]], '帧内容 = [bossId, x, y]');
    eq(srv.bossFramesSent(), 1, '计数 = 1(发一帧记一次;计数恒为 0 的话,下面「没变化不重发」会恒真)');

    const sent = srv.bossFramesSent();
    await sleep(900);
    eq(srv.bossFramesSent(), sent, 'Boss 没动 ⇒ 不重发');

    sim.bossRaid.despawn('boss_jelly_king');
    ok(await until(() => frames.length >= 2), 'Boss 退场 ⇒ 立刻收到一帧');
    eq(frames[frames.length - 1]!.items, [], '空表帧(客户端据此摘掉立牌)');
    eq(srv.bossFramesSent(), 2, '计数 = 2');
  } finally {
    await close();
  }
});

await atest('FND230-6 广播循环一直不跑:握手时就带上已经在场的 Boss(晚进来的人看得到)', async () => {
  /* 帧间隔拉到 10 分钟 ⇒ 广播循环里 200ms 的兜底推送整个测试期间都不会开,握手这个推送点只能靠自己。 */
  const altar = altarOfBiome('MEADOW');
  const { frames, close } = await wsRig('b_ws2', (sim) => {
    const out = sim.summonBoss({
      bossId: 'boss_jelly_king', itemId: 734, hasAltar: true, altarX: altar.x, altarY: altar.y,
      townCenterX: 256, townCenterY: 256, playerCount: 1, alreadyAlive: false, ownerId: 'someone',
    }, { countOf: () => 1, consume: () => true });
    if (!out.ok || out.state === undefined) throw new Error('前置失败:直接召唤被拒');
    out.state.x = altar.x;
    out.state.y = altar.y;
  }, 600000);
  try {
    ok(await until(() => frames.length >= 1, 3000), '握手后收到位置帧');
    eq(frames[0]!.items, [['boss_jelly_king', altar.x, altar.y]], '帧里有已经在场的果冻国王');
  } finally {
    await close();
  }
});

await atest('FND230-7 读口一直抛错 ⇒ Boss 位置帧一帧都不发,连接与别的下行照常', async () => {
  const { srv, ws, frames, close } = await wsRig('b_ws3', (_sim, rt) => {
    (rt as unknown as { bossPlacesOf: () => never }).bossPlacesOf = () => { throw new Error('boom'); };
  });
  /* 读口的异常若不被下发层兜住,会变成 ws 消息回调里的未捕获异常、直接杀掉进程。
     这里自己接住它并记账:兜得住 ⇒ 0 次;兜不住 ⇒ 判据规规矩矩地变红,而不是整个套件崩溃。 */
  const crashes: Error[] = [];
  const onCrash = (e: Error): void => { crashes.push(e); };
  process.on('uncaughtException', onCrash);
  try {
    ok(await until(() => srv.npcFramesSent() >= 1, 3000), '前提:握手完成(NPC 表照常到)');
    await sleep(700);
    eq(srv.bossFramesSent(), 0, '读口一直在抛错 ⇒ 一帧 Boss 位置都不发');
    eq(frames.length, 0, '客户端没收到 Boss 位置帧');
    eq(ws.readyState, 1, '连接还开着');
    eq(crashes.map((e) => e.message), [], '读口的异常被下发层兜住,没有变成未捕获异常');
  } finally {
    process.off('uncaughtException', onCrash);
    await close();
  }
});

await atest('FND230-8 广播循环一直不跑:召唤的动作回执之后立刻推 Boss 位置(不靠 200ms 兜底门)', async () => {
  /* 召唤走的是 `t:'action'` 的 USE_ITEM:回执之后那一次 `pushBoss` 是 Boss 站位帧在动作之外唯一的「即时」推送点。
     帧间隔 10 分钟 ⇒ 广播循环的兜底门整个测试期间都不会开,这个推送点被拆掉就一帧也收不到。 */
  const { rt, sim, srv, ws, frames, close } = await wsRig('b_ws4', undefined, 600000);
  try {
    ok(await until(() => srv.npcFramesSent() >= 1 && sim.playerPosition('b_ws4') !== null, 3000), '前提:握手完成、玩家进了世界');
    await sleep(300);
    eq(frames.length, 0, '前提:召唤之前没有任何 Boss 位置帧');
    const altar = altarOfBiome('MEADOW');
    give(rt, 'b_ws4', 734);
    sim.setPlayerPos('b_ws4', altar.x + 2, altar.y);
    sendJson(ws, { t: 'action', action: 'USE_ITEM', itemId: 734 });
    ok(await until(() => frames.length >= 1, 3000), '召唤的动作回执之后立刻收到 Boss 位置帧');
    eq(frames[0]!.items, [['boss_jelly_king', altar.x, altar.y]], '帧里是刚召出来的果冻国王,站在祭坛上');
    eq(srv.bossFramesSent(), 1, '共 1 帧');
  } finally {
    await close();
  }
});

report('WS-FND-230');
