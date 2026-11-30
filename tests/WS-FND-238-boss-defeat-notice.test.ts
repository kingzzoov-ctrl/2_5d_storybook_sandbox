/**
 * WS-FND-238 · Boss 击败结算的「一句人话」下行(G10 剩余项,V7,服务端半边):打赢 Boss 之后,参战的人读到
 * `击败了「果冻国王·波波大帝」!经验 +792,升到 Lv.3,战利品 3 样落在脚边`,而不是只能从背包、等级数字和地上立牌里自己猜。
 *
 * 237 让经验和战利品真的发出去了,但全程没有一句话:升级通知 `pendingLevelUps` 全仓没有消费者,
 * 玩家不知道自己拿了多少、升没升级、战利品落在哪。沿用 234 的约定 —— 服务端拼好一句话,客户端只负责显示。
 *
 * 守的是「玩家屏幕上多了什么」(服务端这一半:话有没有、对不对、发给谁):
 *   1 单人击败:世界侧给 p1 排一句话,内容 = Boss 名 + 经验 + 升级(升了才写)+ 战利品样数;读走之后队列空
 *   2 只发给拿了东西的人:没出手的、出了手但在半径外的、打盹的 ⇒ 一句都没有;拿到的人各读各的数(升级与否各按各的)
 *   3 两场击败没读走 ⇒ 按先后两句,第二句的升级口径接着第一场的累计经验算
 *   4 玩家离开 / 世界重置 ⇒ 没读走的话一并清掉(不留给下一世代、不让重进的同名玩家读到上一轮的)
 *   5 房间读口:成员读得到、读完即空;不是成员 ⇒ null(不给外人读别人的话)
 *   6 真服务端(真 ws):广播循环把话下发成 `{t:'notice', lines:[…]}`,拿到东西的两人各收一帧各自的数,旁观者一帧都没有;计数读数 = 实际下发的帧数
 *   7 真服务端(真 ws):击败那一刀的回执之后,紧接着的下一帧就是那句话(不等广播循环那道 200ms 的门);
 *     没有这条接线时,中间会先插进 Boss 退场的 `bossAt` 空表与地面物品帧
 *   8 战利品样数按真落地的条数:机甲河狸 3 条里有 1 条手册不算战利品 ⇒ 写 2 样(不是内容表条数、也不是写死的 3)
 *   9 满级玩家:经验按真发出去的数写(+0),不写订单上的数,也不写「升到」
 *  10 宿主没有读口 / 没有宿主 ⇒ 房间读口回 null(如实「读不了」),不冒充「没有话」
 *  11 真服务端:两场击败没读走 ⇒ 一帧带两句(按先后),不是只带第一句
 *  12 真服务端:读口抛错 ⇒ 吞掉本次、不冲垮广播循环(没有未捕获异常),读口恢复后话照常下发
 *
 * ⚠️ 期望值不从被测实现取:Boss 名来自内容表,等级折算用冻结层的 `expToNext`,经验数读权威档案(237 已钉死算法),
 * 战利品样数 = 内容表里果冻国王的战利品条数。
 *
 * 运行:`tsx tests/WS-FND-238-boss-defeat-notice.test.ts`(Node 22 不能直接跑 .ts)
 */
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';
import { BOSS_BY_ID } from '../shared/constants/bosses.ts';
import { MAX_LEVEL, SHARE_EXP_RADIUS, expToNext } from '../shared/types/entities.ts';
import { createProgress, setLevel } from '../server/src/combat/progression.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

const BOSS = 'boss_jelly_king';
const SWORD = 711;
const DEF = BOSS_BY_ID.get(BOSS)!;

let seq = 0;
function give(rt: Rt, who: string, itemId: number): void {
  seq += 1;
  const src = `seed:${itemId}:${seq}`;
  rt.grantItemSource(who, src);
  const r = rt.applyInventory(who, { ops: [{ itemId, delta: 1, source: src }] });
  if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}(${r.rejectCode ?? '被拒'})`);
}

function altar(): { x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === 'MEADOW');
  if (site === undefined) throw new Error('设计表里没有草甸祭坛');
  return { x: site.x, y: site.y };
}

/** 召出果冻国王(`who` 站在祭坛旁献祭)。 */
function summonFor(rt: Rt, sim: WorldSim, who: string): void {
  const at = altar();
  give(rt, who, 734);
  sim.setPlayerPos(who, at.x + 1, at.y);
  const s = rt.dispatchAction(who, RoomAction.USE_ITEM, { itemId: 734 });
  if (!s.ok) throw new Error(`前置失败:召不出 Boss(${s.reason ?? ''})`);
}

/** 召出 Boss;p1 拿木剑站在 Boss 东侧 2 格。 */
function arena() {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  rt.join({ userId: 'p1' });
  sim.setProfile('p1', { wearing: [SWORD] });
  summonFor(rt, sim, 'p1');
  const st = sim.bossRaid.stateOf(BOSS)!;
  sim.setPlayerPos('p1', st.x + 2, st.y);
  return { rt, sim, at: altar() };
}

/** 再加一位玩家,站在 Boss 身边 `(dx, dy)` 处,拿木剑。 */
function addPlayer(rt: Rt, sim: WorldSim, id: string, dx: number, dy: number): void {
  rt.join({ userId: id });
  sim.setProfile(id, { wearing: [SWORD] });
  const st = sim.bossRaid.stateOf(BOSS)!;
  sim.setPlayerPos(id, st.x + dx, st.y + dy);
}

/** 让 `who` 补最后一刀(血量压到 1,真走 `attackMobAuthorized`)。 */
function finish(sim: WorldSim, who: string): void {
  const st = sim.bossRaid.stateOf(BOSS)!;
  st.hp = 1;
  const out = sim.attackMobAuthorized(who, BOSS);
  ok(out.hit !== null && out.hit.events.includes(`boss:defeated:${BOSS}`), `前提:最后一刀击败了 Boss(实得 ${out.hit?.events.join('|') ?? 'null'})`);
}

/** 用冻结层的升级曲线把累计经验折成等级(期望值不从被测实现取)。 */
function levelAt(total: number): number {
  let level = 1;
  let exp = total;
  while (exp >= expToNext(level)) {
    exp -= expToNext(level);
    level += 1;
  }
  return level;
}

/** 期望的那一句话:`gain` 是这一场拿的经验,`before` 是此前的累计经验;升了级才写「升到」。 */
function expectedLine(gain: number, before = 0): string {
  const lv = levelAt(before + gain);
  const up = lv > levelAt(before) ? `,升到 Lv.${lv}` : '';
  return `击败了「${DEF.name}」!经验 +${gain}${up},战利品 ${DEF.loot?.length ?? 0} 样落在脚边`;
}

const totalExpOf = (sim: WorldSim, id: string): number => sim.progressSnapshotOf(id)?.totalExp ?? 0;

test('FND238-1 单人击败:给 p1 排一句话(Boss 名 + 经验 + 升级 + 战利品样数);读走之后队列空', () => {
  const { sim } = arena();
  try {
    eq(DEF.loot?.length, 3, '前提:果冻国王的战利品是内容表里的三样');
    eq(sim.drainNotices('p1'), [], '前提:击败之前没有话');
    finish(sim, 'p1');
    eq(sim.drainNotices('p1'), [expectedLine(800)], '一句话:经验 800、从 1 级升到 3 级、战利品 3 样');
    eq(sim.drainNotices('p1'), [], '读走之后队列空(不会反复读到同一句)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND238-2 只发给拿了东西的人;拿到的人各读各的数(升级与否各按各的)', () => {
  const { rt, sim } = arena();
  try {
    eq(SHARE_EXP_RADIUS, 24, '前提:参战半径 24 格(冻结层)');
    addPlayer(rt, sim, 'p2', 23.5, 0); /* 半径内,出了手 */
    addPlayer(rt, sim, 'p3', 24.5, 0); /* 半径外,出了手 */
    addPlayer(rt, sim, 'p4', 3, 0); /* 半径内,没出手 */
    addPlayer(rt, sim, 'p5', 3, 1); /* 半径内,出了手,但在打盹 */
    ok(sim.setPlayerAfk('p5', true), '前提:p5 进入打盹');
    sim.damageBoss(BOSS, 100, 'p2');
    sim.damageBoss(BOSS, 100, 'p3');
    sim.damageBoss(BOSS, 100, 'p5');
    finish(sim, 'p1');
    const e1 = totalExpOf(sim, 'p1');
    const e2 = totalExpOf(sim, 'p2');
    ok(e1 > 0 && e2 > 0 && levelAt(e1) !== levelAt(e2), `前提:两人拿的经验不同、等级也不同(p1 ${e1} → Lv.${levelAt(e1)},p2 ${e2} → Lv.${levelAt(e2)})`);
    eq(sim.drainNotices('p1'), [expectedLine(e1)], 'p1 读自己的数(没升级 ⇒ 句子里没有「升到」)');
    eq(sim.drainNotices('p2'), [expectedLine(e2)], 'p2 读自己的数(升级了 ⇒ 写「升到」)');
    eq(sim.drainNotices('p3'), [], 'p3 出了手但在半径外 ⇒ 没有话');
    eq(sim.drainNotices('p4'), [], 'p4 没出手 ⇒ 没有话');
    eq(sim.drainNotices('p5'), [], 'p5 出了手但在打盹 ⇒ 没有话');
    eq(sim.drainNotices('nobody'), [], '不认识的人 ⇒ 空数组(不抛)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND238-3 两场击败没读走 ⇒ 按先后两句,第二句的升级口径接着第一场的累计经验算', () => {
  const { rt, sim, at } = arena();
  try {
    finish(sim, 'p1');
    summonFor(rt, sim, 'p1');
    const st = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('p1', st.x + 2, st.y);
    finish(sim, 'p1');
    eq(totalExpOf(sim, 'p1'), 1600, '前提:两场共 1600 经验');
    const lines = sim.drainNotices('p1');
    eq(lines, [expectedLine(800, 0), expectedLine(800, 800)], '先后两句:第一场 1→3 级,第二场 3→4 级');
    ok(at.x > 0, '祭坛在世界里');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND238-4 玩家离开 / 世界重置 ⇒ 没读走的话一并清掉', () => {
  const { rt, sim } = arena();
  try {
    addPlayer(rt, sim, 'p2', 2, 1);
    addPlayer(rt, sim, 'p3', -2, 0);
    sim.damageBoss(BOSS, 100, 'p2');
    sim.damageBoss(BOSS, 100, 'p3');
    finish(sim, 'p1');
    const e3 = totalExpOf(sim, 'p3');
    ok(e3 > 0, `前提:p3 也拿到了经验(${e3})`);
    ok(sim.removePlayer('p2'), '前提:p2 离开(此时他名下有一句没读走的话)');
    eq(sim.drainNotices('p2'), [], 'p2 离开后话一并清掉(重进的同名玩家读不到上一轮的)');
    eq(sim.drainNotices('p3'), [expectedLine(e3)], 'p2 离开不碰别人的话:p3 那句还在');
    sim.resetWorld({ seed: 7 });
    eq(sim.drainNotices('p1'), [], '世界重置后 p1 没读走的话也清掉(不留给下一世代)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND238-5 房间读口:成员读得到、读完即空;不是成员 ⇒ null', () => {
  const { rt, sim } = arena();
  try {
    finish(sim, 'p1');
    eq(rt.takeNoticesOf('p1'), [expectedLine(800)], '成员读到那一句');
    eq(rt.takeNoticesOf('p1'), [], '读完即空');
    eq(rt.takeNoticesOf('stranger'), null, '不是成员 ⇒ null(不给外人读别人的话)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

/* ───────── 真服务端(真 ws)───────── */

const enc = new TextEncoder();
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
async function until(cond: () => boolean, budgetMs = 8000): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < budgetMs) {
    if (cond()) return true;
    await sleep(15);
  }
  return cond();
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

type TextFrame = { t?: string; [k: string]: unknown };
function connect(port: number, userId: string): { ws: WebSocket; texts: TextFrame[] } {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const texts: TextFrame[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    texts.push(JSON.parse(ev.data) as TextFrame);
  }) as never);
  return { ws, texts };
}

await atest('FND238-6 真服务端:击败后拿到东西的两人各收一帧各自的话,旁观者一帧都没有', async () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const c1 = connect(srv.port, 'a_n1');
  const c2 = connect(srv.port, 'a_n2');
  const c3 = connect(srv.port, 'a_n3');
  const noticesOf = (c: { texts: TextFrame[] }): TextFrame[] => c.texts.filter((f) => f.t === 'notice');
  try {
    ok(await until(() => [c1, c2, c3].every((c) => c.texts.some((f) => f.t === 'welcome'))), '前提:三人握手完成');
    for (const id of ['a_n1', 'a_n2', 'a_n3']) sim.setProfile(id, { wearing: [SWORD] });
    summonFor(rt, sim, 'a_n1');
    const st = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('a_n1', st.x + 2, st.y);
    sim.setPlayerPos('a_n2', st.x + 2, st.y + 1);
    sim.setPlayerPos('a_n3', st.x + 3, st.y); /* 旁观者:站在半径内,没出手 */
    sim.damageBoss(BOSS, 100, 'a_n2');
    finish(sim, 'a_n1');
    const e1 = totalExpOf(sim, 'a_n1');
    const e2 = totalExpOf(sim, 'a_n2');
    ok(e1 > 0 && e2 > 0, `前提:两人都拿到了经验(a_n1 ${e1},a_n2 ${e2})`);

    ok(await until(() => noticesOf(c1).length >= 1 && noticesOf(c2).length >= 1), '广播循环把话下发给了两位参战者');
    eq(noticesOf(c1)[0], { t: 'notice', lines: [expectedLine(e1)] }, 'a_n1 收到的帧:t=notice,lines 是他自己的那一句');
    eq(noticesOf(c2)[0], { t: 'notice', lines: [expectedLine(e2)] }, 'a_n2 收到的帧:是他自己的那一句(不是 a_n1 的)');

    await sleep(700); /* 留足几轮广播:重复下发、发错人都会在这段时间里露出来 */
    eq(noticesOf(c1).length, 1, 'a_n1 只收到一帧(读走之后不重复下发)');
    eq(noticesOf(c2).length, 1, 'a_n2 只收到一帧');
    eq(noticesOf(c3).length, 0, '旁观者一帧都没有');
    eq(srv.noticeFramesSent(), 2, '服务端的下发计数 = 两位参战者各一帧(计数读数不说谎)');
  } finally {
    for (const c of [c1, c2, c3]) c.ws.close();
    await srv.close();
    setActiveNpcs(NPCS);
  }
});

await atest('FND238-7 真服务端:击败那一刀的回执之后,紧接着的下一帧文本就是那句话(不等广播循环那道 200ms 的门)', async () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const c = connect(srv.port, 'a_n7');
  try {
    ok(await until(() => c.texts.some((f) => f.t === 'welcome')), '前提:握手完成');
    sim.setProfile('a_n7', { wearing: [SWORD] });
    summonFor(rt, sim, 'a_n7');
    const st = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('a_n7', st.x + 2, st.y);
    st.hp = 1;
    /* 真服务端的快帧在跑:等待期间 Boss 会对站在身边的玩家放招把人定身,最后一刀就会被 `STUNNED` 拒掉(探针实测)。
       让 Boss 处在破防眩晕里 —— 眩晕时它不放招(`skillWarnGeoms` 在 `stunnedSec > 0` 时返回空),这一刀才打得出去;
       眩晕不影响伤害结算,击败判定与话的下发都照常。 */
    st.stunnedSec = 1_000_000;
    /* 先等召唤带来的 bossAt 等帧落定,免得它们混进「紧接着」的判断 */
    await sleep(500);
    const before = c.texts.length;
    sendJson(c.ws, { t: 'attack', mobId: `boss:${BOSS}` });
    ok(await until(() => c.texts.slice(before).some((f) => f.t === 'notice')), '最后一刀之后收到了话');
    const after = c.texts.slice(before);
    const iResult = after.findIndex((f) => f.t === 'attackResult');
    ok(iResult >= 0, '前提:收到了这一刀的攻击回执');
    eq(after[iResult + 1], { t: 'notice', lines: [expectedLine(totalExpOf(sim, 'a_n7'))] }, '回执的下一帧就是话本身(中间没插进 bossAt / ground 帧)');
    eq(sim.bossRaid.size, 0, '前提:这一刀真的击败了 Boss');
  } finally {
    c.ws.close();
    await srv.close();
    setActiveNpcs(NPCS);
  }
});

/* ───────── 第一轮改坏验证存活的 5 个缺陷(N03 / N06 / N15 / N17 / N23)对应的判据 ───────── */

/** 按群系找祭坛(与 `altar()` 同一份查法,只是群系可选)。 */
function altarOfBiome(biome: string): { x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === biome);
  if (site === undefined) throw new Error(`设计表里没有 ${biome} 群系的祭坛`);
  return { x: site.x, y: site.y };
}

/** 召出指定 Boss(`who` 站在它自己群系的祭坛旁献祭它的祭品),返回运行时状态。 */
function summonBossFor(rt: Rt, sim: WorldSim, who: string, bossId: string): { x: number; y: number } {
  const def = BOSS_BY_ID.get(bossId);
  if (def === undefined) throw new Error(`内容表里没有 ${bossId}`);
  const at = altarOfBiome(String(def.biome));
  give(rt, who, def.summonItem);
  sim.setPlayerPos(who, at.x + 1, at.y);
  const s = rt.dispatchAction(who, RoomAction.USE_ITEM, { itemId: def.summonItem });
  if (!s.ok) throw new Error(`前置失败:召不出 ${bossId}(${s.reason ?? ''})`);
  const st = sim.bossRaid.stateOf(bossId);
  if (st === undefined) throw new Error(`前置失败:召唤成功但 ${bossId} 不在场`);
  return { x: st.x, y: st.y };
}

/** 让 `who` 补最后一刀:血量压到 1,真走 `attackMobAuthorized`;被闪避就再来一刀(最多 6 刀),仍没击败 ⇒ 前提失败。 */
function finishBoss(sim: WorldSim, who: string, bossId: string): void {
  for (let i = 0; i < 6; i += 1) {
    const st = sim.bossRaid.stateOf(bossId);
    if (st === undefined) break;
    st.hp = 1;
    const out = sim.attackMobAuthorized(who, bossId);
    if (out.hit?.events.includes(`boss:defeated:${bossId}`) === true) return;
  }
  throw new Error(`前置失败:连打 6 刀没有击败 ${bossId}`);
}

/** 期望的那一句话(任意 Boss):名字、经验、升级、战利品样数都由调用方按内容表与升级曲线给。 */
function lineFor(name: string, gain: number, before: number, lootKinds: number): string {
  const lv = levelAt(before + gain);
  const up = lv > levelAt(before) ? `,升到 Lv.${lv}` : '';
  return `击败了「${name}」!经验 +${gain}${up},战利品 ${lootKinds} 样落在脚边`;
}

test('FND238-8 战利品样数按真落地的条数:机甲河狸内容表 3 条里有 1 条手册不算战利品 ⇒ 写 2 样(不是内容表条数、也不是写死的 3)', () => {
  const BEAVER = 'boss_beaver_mecha';
  const def = BOSS_BY_ID.get(BEAVER)!;
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  try {
    eq(def.loot?.length, 3, '前提:内容表里机甲河狸有 3 条战利品');
    eq((def.lootDeviations ?? []).map((d) => d.itemId), [437], '前提:437 是手册里的可造载具、不算战利品');
    rt.join({ userId: 'p1' });
    sim.setProfile('p1', { wearing: [SWORD] });
    const at = summonBossFor(rt, sim, 'p1', BEAVER);
    sim.setPlayerPos('p1', at.x + 2, at.y);
    finishBoss(sim, 'p1', BEAVER);
    eq(totalExpOf(sim, 'p1'), def.exp, '前提:独自击败拿满 Boss 经验');
    eq(sim.drainNotices('p1'), [lineFor(def.name, def.exp, 0, 2)], '一句话写「战利品 2 样」');
    const kinds = new Set(sim.groundItemsNear(at.x, at.y, 40).map((g) => g.itemId));
    ok(kinds.has(703) && kinds.has(748), '地上真有 703 与 748 两样');
    ok(!kinds.has(437), '手册不算战利品的 437 不落地');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND238-9 满级玩家:经验按真发出去的数写(+0),不写订单上的数,也不写「升到」', () => {
  const { sim } = arena();
  try {
    const progresses = (sim as unknown as { progresses: Map<string, ReturnType<typeof createProgress>> }).progresses;
    progresses.set('p1', setLevel(createProgress('p1'), MAX_LEVEL));
    eq(sim.progressSnapshotOf('p1')?.level, MAX_LEVEL, '前提:p1 已满级');
    finish(sim, 'p1');
    eq(sim.drainNotices('p1'), [`击败了「${DEF.name}」!经验 +0,战利品 3 样落在脚边`], '满级拿不到经验 ⇒ 写 +0(订单上的 800 没发出去)');
  } finally {
    setActiveNpcs(NPCS);
  }
});

test('FND238-10 宿主没有读口 / 没有宿主 ⇒ 房间读口回 null(如实「读不了」),不冒充「没有话」', () => {
  const { rt } = arena();
  const prev = rt.worldSaveHost;
  try {
    eq(rt.takeNoticesOf('p1'), [], '前提:接了宿主、没有话 ⇒ 成员读到空数组');
    rt.worldSaveHost = null;
    eq(rt.takeNoticesOf('p1'), null, '没有宿主 ⇒ null');
    rt.worldSaveHost = {} as never;
    eq(rt.takeNoticesOf('p1'), null, '宿主没有读口 ⇒ null');
  } finally {
    rt.worldSaveHost = prev;
    setActiveNpcs(NPCS);
  }
});

await atest('FND238-11 真服务端:两场击败没读走 ⇒ 一帧带两句(按先后),不是只带第一句', async () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const c = connect(srv.port, 'a_n11');
  try {
    ok(await until(() => c.texts.some((f) => f.t === 'welcome')), '前提:握手完成');
    sim.setProfile('a_n11', { wearing: [SWORD] });
    /* 下面两场击败之间没有任何 await:广播循环插不进来 ⇒ 两句话必然同时躺在队列里 */
    for (let round = 0; round < 2; round += 1) {
      summonFor(rt, sim, 'a_n11');
      const st = sim.bossRaid.stateOf(BOSS)!;
      sim.setPlayerPos('a_n11', st.x + 2, st.y);
      finish(sim, 'a_n11');
    }
    eq(totalExpOf(sim, 'a_n11'), 1600, '前提:两场共 1600 经验');
    ok(await until(() => c.texts.some((f) => f.t === 'notice')), '话下发了');
    await sleep(500);
    const frames = c.texts.filter((f) => f.t === 'notice');
    eq(frames.length, 1, '两句话装在同一帧里(不是两帧)');
    eq(frames[0], { t: 'notice', lines: [expectedLine(800, 0), expectedLine(800, 800)] }, '一帧两句,按先后:第一场 1→3 级,第二场 3→4 级');
  } finally {
    c.ws.close();
    await srv.close();
    setActiveNpcs(NPCS);
  }
});

await atest('FND238-12 真服务端:某位玩家的读口抛错 ⇒ 吞掉本次、不冲垮广播循环(别的连接照常收到话,没有未捕获异常),读口恢复后话照常下发', async () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const srv = await startWsServer({ port: 0, room: rt as never, frameMs: 20, requireToken: false });
  const uncaught: unknown[] = [];
  const onUncaught = (e: unknown): void => { uncaught.push(e); };
  process.on('uncaughtException', onUncaught);
  let throwing = true;
  let thrown = 0;
  const orig = rt.takeNoticesOf.bind(rt);
  (rt as unknown as { takeNoticesOf: (u: string) => string[] | null }).takeNoticesOf = (u) => {
    if (throwing && u === 'a_n12a') {
      thrown += 1;
      throw new Error('读口坏了(测试注入)');
    }
    return orig(u);
  };
  const noticesOf = (c: { texts: TextFrame[] }): TextFrame[] => c.texts.filter((f) => f.t === 'notice');
  /* 先后握手:a 在连接表里排在 b 前面,广播循环先碰到的就是会抛错的那个 */
  const c1 = connect(srv.port, 'a_n12a');
  ok(await until(() => c1.texts.some((f) => f.t === 'welcome')), '前提:a_n12a 握手完成');
  const c2 = connect(srv.port, 'a_n12b');
  try {
    ok(await until(() => c2.texts.some((f) => f.t === 'welcome')), '前提:a_n12b 握手完成');
    sim.setProfile('a_n12b', { wearing: [SWORD] });
    summonFor(rt, sim, 'a_n12b');
    const st = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('a_n12b', st.x + 2, st.y);
    finish(sim, 'a_n12b');
    ok(await until(() => noticesOf(c2).length >= 1), 'a_n12a 的读口一直在抛错,a_n12b 仍然收到了话(循环没被冲垮)');
    eq(noticesOf(c2)[0], { t: 'notice', lines: [expectedLine(totalExpOf(sim, 'a_n12b'))] }, 'a_n12b 收到的是自己的那一句');
    ok(thrown > 0, '前提:抛错的读口确实被广播循环碰到过');
    eq(uncaught.length, 0, '没有未捕获异常逃出广播循环');
    eq(c1.ws.readyState, WebSocket.OPEN, '读口抛错不关连接');

    throwing = false;
    summonFor(rt, sim, 'a_n12a');
    const st2 = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('a_n12a', st2.x + 2, st2.y);
    sim.setProfile('a_n12a', { wearing: [SWORD] });
    finish(sim, 'a_n12a');
    ok(await until(() => noticesOf(c1).length >= 1), '读口恢复后 a_n12a 的话照常下发');
    eq(noticesOf(c1)[0], { t: 'notice', lines: [expectedLine(totalExpOf(sim, 'a_n12a'))] }, 'a_n12a 收到的是自己的那一句');
  } finally {
    throwing = false;
    process.off('uncaughtException', onUncaught);
    for (const c of [c1, c2]) c.ws.close();
    await srv.close();
    setActiveNpcs(NPCS);
  }
});

report('WS-FND-238');
