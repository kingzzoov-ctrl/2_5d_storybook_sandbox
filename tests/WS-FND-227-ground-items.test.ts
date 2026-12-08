/**
 * WS-FND-227 · 地面掉落物下行(G13 服务端半边):怪被打死后掉在地上的东西,玩家的客户端要能收到。
 *
 * 此前掉落落在 `mobGround`,但下行里没有地面物品:二进制快照只有 ROOM / PLAYER / WILDLIFE / BOSS,
 * JSON 文本帧只有 welcome / actionResult / inventory / reject ⇒ 玩家看不到地上有东西,
 * 也不知道要走近按拾取(真浏览器取证:地上 3 件 vs 拾完 0 件,世界区差分像素 = 0)。
 *
 * 守的是「玩家屏幕上多了什么」的前提 —— 客户端先得知道地上有什么:
 *   1 房间读口 `groundItemsOf(userId)`:只给这个玩家视野半径(24 格)内的掉落物,带物品号 / 件数 / 坐标
 *   2 不是成员 ⇒ `null`(不给外人看);AI 产物的占位项(itemId = -1)不下发
 *   3 单帧最多 64 件,超出时保留离玩家最近的;输出顺序确定(与玩家移动无关)
 *   4 坐标保留两位小数(下行指纹稳定,不因浮点尾数反复重发)
 *   5 真 ws:地上多了东西 ⇒ 收到 `{t:'ground', items:[[物品号,件数,x,y],…]}`;没变化 ⇒ 不重发;
 *     捡走之后 ⇒ 立刻收到一帧空表(客户端据此摘掉立牌);视野外的东西不下发;附近没有东西 ⇒ 一帧都不发
 *   6 广播循环一直不跑(帧间隔 10 分钟,200ms 的兜底门不会开):握手后就带上地上已有的东西;捡走后的空表帧由动作回执推出
 *   7 杀怪链路:真打死一只绵羊,掉落物出现在 `groundItemsOf` 里(与 V5 真浏览器取证的掉落表一致:119×2 + 701×1)
 *   8 输出顺序 = x、y、物品号升序,与「离玩家多远」无关(投放顺序 / 远近 / x 大小故意互相打架)
 *   9 读口一直抛错 ⇒ 地面帧一帧都不发,连接与别的下行(NPC 表)照常(一个玩家的读口坏了不能冲垮广播循环)
 *
 * ⚠️ 期望值不从被测实现取:视野半径 / 上限 / 坐标精度是本文件里的字面量。
 *
 * 运行:`tsx tests/WS-FND-227-ground-items.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { DamageKind } from '../server/src/mobs/behaviors.ts';
import { SPAWN_POINT } from '../shared/world/overworld.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const r2 = (v: number): number => Math.round(v * 100) / 100;

function world() {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const sim = a.host as unknown as WorldSim;
  a.runtime.join({ userId: 'p1' });
  return { rt: a.runtime, sim };
}

test('FND227-1 只给视野半径(24 格)内的掉落物,带物品号 / 件数 / 坐标;视野外的、AI 占位项不下发', () => {
  const { rt, sim } = world();
  try {
    const me = sim.playerPosition('p1')!;
    sim.dropItem(me.x + 3, me.y, 119, 2);
    sim.dropItem(me.x + 40, me.y, 701, 1); // 40 格外
    /* AI 产物的占位项(itemId = -1)只能直接写进地面表:`dropItem` 自己就拒负号,走它根本测不到下行的过滤。 */
    (sim as unknown as { mobGround: { id: number; itemId: number; x: number; y: number; count: number }[] }).mobGround.push({
      id: -1, itemId: -1, x: Math.trunc(me.x) + 1, y: Math.trunc(me.y), count: 1,
    });
    eq(
      rt.groundItemsOf('p1'),
      [{ itemId: 119, count: 2, x: r2(me.x + 3), y: r2(me.y) }],
      '只剩 3 格外的那一件 119×2',
    );
    sim.dropItem(me.x, me.y + 23, 701, 1); // 23 格:在视野内
    sim.dropItem(me.x, me.y + 25, 162, 1); // 25 格:在视野外
    const ids = (rt.groundItemsOf('p1') ?? []).map((g) => g.itemId).sort((a, b) => a - b);
    eq(ids, [119, 701], '23 格的在、25 格的不在(视野半径 24)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND227-2 不是房间成员 ⇒ null(不给外人看别人身边有什么)', () => {
  const { rt, sim } = world();
  try {
    const me = sim.playerPosition('p1')!;
    sim.dropItem(me.x + 1, me.y, 119, 1);
    /* 外人要有刚体才测得出成员门:光是「没进房间」时位置读口自己就回 null,门被拆了也看不出来。 */
    sim.addPlayer('ghost', me.x, me.y);
    eq(rt.groundItemsOf('ghost'), null, '没进房间的人拿不到(哪怕世界里有他的刚体、脚下就有东西)');
    ok(rt.groundItemsOf('p1') !== null, '前提:成员拿得到');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND227-3 单帧最多 64 件:超出时保留离玩家最近的,输出按 x 升序(与玩家移动无关)', () => {
  const { rt, sim } = world();
  try {
    const me = sim.playerPosition('p1')!;
    /* 70 件沿 x 轴每隔 0.3 格一件,最远 21 格(都在视野内);打乱投放顺序,验证输出顺序不取决于投放顺序。 */
    const ks = Array.from({ length: 70 }, (_, i) => i + 1);
    for (const k of [...ks].reverse()) sim.dropItem(me.x + 0.3 * k, me.y, 119, 1);
    const g = rt.groundItemsOf('p1')!;
    eq(g.length, 64, '最多 64 件');
    eq(
      g.map((i) => i.x),
      ks.slice(0, 64).map((k) => r2(me.x + 0.3 * k)),
      '留下的是最近的 64 件(k = 1..64),按 x 升序',
    );
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND227-4 坐标保留两位小数(下行指纹稳定)', () => {
  const { rt, sim } = world();
  try {
    const me = sim.playerPosition('p1')!;
    sim.dropItem(me.x + 1.23456, me.y + 0.98765, 119, 1);
    const g = rt.groundItemsOf('p1')!;
    eq([g[0]!.x, g[0]!.y], [r2(me.x + 1.23456), r2(me.y + 0.98765)], '两位小数');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND227-8 输出顺序 = x、y、物品号升序,与「离玩家多远」无关(下行指纹才不因玩家走动而抖动)', () => {
  const { rt, sim } = world();
  try {
    const me = sim.playerPosition('p1')!;
    /* 投放顺序、离玩家的远近、x 的大小三者故意互相打架:
       119 远但 x 最小;701 近但 x 次小;162 / 121 同 x(me.x+5),121 离玩家更近但 y 更大;
       最后两堆 701 / 119 在同一点(me.x+8, me.y),只能靠物品号定先后(701 先投放)。 */
    sim.dropItem(me.x + 8, me.y, 701, 1);
    sim.dropItem(me.x + 8, me.y, 119, 1);
    sim.dropItem(me.x + 5, me.y + 1, 121, 1);
    sim.dropItem(me.x + 5, me.y - 2, 162, 1);
    sim.dropItem(me.x + 0.5, me.y, 701, 1);
    sim.dropItem(me.x - 3, me.y, 119, 1);
    eq(
      (rt.groundItemsOf('p1') ?? []).map((i) => [i.itemId, i.x, i.y]),
      [
        [119, r2(me.x - 3), r2(me.y)],
        [701, r2(me.x + 0.5), r2(me.y)],
        [162, r2(me.x + 5), r2(me.y - 2)],
        [121, r2(me.x + 5), r2(me.y + 1)],
        [119, r2(me.x + 8), r2(me.y)],
        [701, r2(me.x + 8), r2(me.y)],
      ],
      '先 x 升序,x 相同再 y 升序,位置相同再物品号升序',
    );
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

interface GroundWire { t: string; items: number[][] }

/** 起一个主世界的真 ws 服务(可先在 `before` 里往地上扔东西),连上一个玩家,收集所有地面帧。 */
async function wsRig(
  userId: string,
  before?: (sim: WorldSim, rt: ReturnType<typeof assemble>['runtime']) => void,
  frameMs = 20,
) {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const sim = a.host as unknown as WorldSim;
  before?.(sim, a.runtime);
  const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs, requireToken: false });
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const frames: GroundWire[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    const j = JSON.parse(ev.data) as GroundWire;
    if (j.t === 'ground') frames.push(j);
  }) as never);
  const close = async (): Promise<void> => { ws.close(); await srv.close(); setActiveNpcs(NPCS); };
  return { sim, srv, ws, frames, close };
}

await atest('FND227-5 真 ws:多了东西 ⇒ 收到地面帧;没变化不重发;捡走 ⇒ 空表帧;视野外不下发;附近没有东西 ⇒ 不发', async () => {
  const { sim, srv, ws, frames, close } = await wsRig('g_ws1');
  try {
    ok(await until(() => srv.npcFramesSent() >= 1), '前提:握手完成');
    await sleep(600);
    eq(srv.groundFramesSent(), 0, '附近没有掉落物 ⇒ 一帧都不发(空表不广播)');

    const me = sim.playerPosition('g_ws1')!;
    /* 只扔 1 件:`PICKUP_ITEM` 一次只进包 1 件,扔 2 件的话捡一次后地上还剩 1 件,不会是空表。 */
    sim.dropItem(me.x + 1, me.y, 119, 1);
    ok(await until(() => frames.length >= 1), '地上多了东西 ⇒ 收到地面帧');
    eq(frames[0]!.items, [[119, 1, r2(me.x + 1), r2(me.y)]], '帧内容 = [物品号, 件数, x, y]');
    eq(srv.groundFramesSent(), 1, '计数 = 1(发一帧记一次;计数恒为 0 的话,下面「没变化不重发」的断言会恒真)');

    const sent = srv.groundFramesSent();
    await sleep(900);
    eq(srv.groundFramesSent(), sent, '地上没变化 ⇒ 不重发');

    sendJson(ws, { t: 'action', action: 'PICKUP_ITEM' });
    ok(await until(() => frames.length >= 2), '捡走之后 ⇒ 立刻收到一帧');
    eq(frames[frames.length - 1]!.items, [], '空表帧(客户端据此摘掉立牌)');
    eq(srv.groundFramesSent(), 2, '计数 = 2');

    const sent2 = srv.groundFramesSent();
    sim.dropItem(me.x + 40, me.y, 701, 1);
    await sleep(900);
    eq(srv.groundFramesSent(), sent2, '视野外的东西不下发');
  } finally {
    await close();
  }
});

await atest('FND227-6 广播循环一直不跑:握手后就带上地上已有的东西;捡走后的空表帧由动作回执推出,不靠 200ms 兜底门', async () => {
  /* 广播循环里还有一道 200ms 的兜底推送,「握手漏推」「回执后漏推」都会被它在 200ms 内补上,
     正常帧率下这两处只差一点延迟,判据看不出来。帧间隔拉到 10 分钟 ⇒ 兜底门整个测试期间都不会开,
     握手与动作回执这两个推送点就只能靠自己。 */
  const { frames, srv, ws, close } = await wsRig('g_ws2', (sim) => {
    sim.dropItem(SPAWN_POINT.x + 1.5, SPAWN_POINT.y, 119, 1);
  }, 600000);
  try {
    ok(await until(() => frames.length >= 1, 3000), '握手后收到地面帧(晚进来的人看得到已经在地上的东西)');
    eq(frames[0]!.items.map((i) => i[0]), [119], '帧里有那件 119');
    sendJson(ws, { t: 'action', action: 'PICKUP_ITEM' });
    ok(await until(() => frames.length >= 2, 3000), '捡走之后,动作回执立刻推一帧');
    eq(frames[1]!.items, [], '空表帧');
    eq(srv.groundFramesSent(), 2, '共 2 帧');
  } finally {
    await close();
  }
});

test('FND227-7 杀怪链路:打死一只绵羊,掉落物出现在下行读口里(119×2 + 701×1 + 755×1)', () => {
  const a = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 48 });
  a.runtime.join({ userId: 'p1' });
  const sim = a.host as unknown as WorldSim;
  const me = sim.playerPosition('p1')!;
  sim.addMob('mob_sheep#1', 'MEADOW', me.x + 2, me.y);
  const killed = sim.damageMob('mob_sheep#1', 999_999, DamageKind.PHYSICAL, 0);
  ok(killed !== null, '前置:打到了这只绵羊');
  const g = a.runtime.groundItemsOf('p1') ?? [];
  const tally: Record<number, number> = {};
  for (const i of g) tally[i.itemId] = (tally[i.itemId] ?? 0) + i.count;
  eq(tally, { 119: 2, 701: 1, 755: 1 }, '绵羊掉落表(必掉)119×2 + 701×1 + 755×1(CR-33 金币,L1 ⇒ ceil(1/3) = 1)都在地面读口里');
});

await atest('FND227-9 读口一直抛错 ⇒ 地面帧一帧都不发,连接与别的下行照常', async () => {
  const { srv, ws, frames, close } = await wsRig('g_ws3', (_sim, rt) => {
    (rt as unknown as { groundItemsOf: () => never }).groundItemsOf = () => { throw new Error('boom'); };
  });
  /* 读口的异常若不被下发层兜住,会变成 ws 消息回调里的未捕获异常、直接杀掉整个进程(测试进程也会跟着退出,连汇总行都没有)。
     这里自己接住它并记账:兜得住 ⇒ 0 次;兜不住 ⇒ 判据规规矩矩地变红,而不是整个套件崩溃。 */
  const crashes: Error[] = [];
  const onCrash = (e: Error): void => { crashes.push(e); };
  process.on('uncaughtException', onCrash);
  try {
    ok(await until(() => srv.npcFramesSent() >= 1, 3000), '前提:握手完成(NPC 表照常到)');
    await sleep(700);
    eq(srv.groundFramesSent(), 0, '读口一直在抛错 ⇒ 一帧地面物品都不发');
    eq(frames.length, 0, '客户端没收到地面帧');
    eq(ws.readyState, 1, '连接还开着(没被一个坏读口带走)');
    eq(crashes.map((e) => e.message), [], '读口的异常被下发层兜住,没有变成未捕获异常');
  } finally {
    process.off('uncaughtException', onCrash);
    await close();
  }
});

report('WS-FND-227');
