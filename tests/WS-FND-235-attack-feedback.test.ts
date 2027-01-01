/**
 * WS-FND-235 · 「没打出去」的人话(G10 剩余项):点「攻」打 Boss 却够不着时,屏幕上要读到「够不着「果冻国王·波波大帝」,再靠近一点」。
 *
 * 此前服务端每次攻击都下发 `{t:'attackResult', report:{ hit, outOfReach, rejected, … }}`,
 * 客户端 `session.ts` 的下行联合里却没有这种帧 ⇒ 落进「未知文本报文」分支,`main.ts` 又没挂 `onDrop` ⇒ 整条被吞。
 * 真浏览器取证(`WS-FND-231`)里站在离 Boss 2.0 格处连点 45 次「攻」,全是 `outOfReach`、伤害 0,屏幕上没有任何提示。
 * 伤害数字仍只认权威快照里血量的下降(一条真值来源);本文件只管快照看不到的那一半:**为什么没打出去**。
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 帧解析:形状对才收;report 可为 null(冷却 / 没目标);一行不对整帧作废;不是攻击回执 ⇒ null
 *   2 文案:够不着 / 被拒的各种原因各一句人话,点名目标(Boss 名取内容表、小怪名取内容表、认不得的如实写号);
 *     打中了 / 没说清原因 / 回执为 null ⇒ 空串(不谎报、不刷屏)
 *   3 真会话(假 socket):回执到了 ⇒ `onAttackResult` 带解析后的值;坏帧 ⇒ `onDrop` 留痕、不把连接判死;好帧不再落进「未知报文」
 *   4 真服务端(真 ws):站在离 Boss 10 格处发 `attack` ⇒ 回执 `outOfReach:true` ⇒ 读到「够不着「果冻国王·波波大帝」,再靠近一点」;
 *     打一个不存在的目标 ⇒ 读不到任何「没打出去」的话(不编原因)
 *   5 `main.ts` / `session.ts` 真的接上了(注入验证):删掉任一接线点,判据必须转红
 *
 * ⚠️ 期望值不从被测实现取:文案、Boss 名、小怪名都是本文件里的字面量(名字另与内容表对账)。
 *
 * 运行:`tsx tests/WS-FND-235-attack-feedback.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, results, test } from '../shared/testing/harness.ts';
import {
  describeAttackFeedback,
  describeAttackMiss,
  parseAttackResultFrame,
  type AttackResultWire,
} from '../client/src/net/attack_feedback.ts';
import { createSession, type WebSocketLike } from '../client/src/net/session.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { PROTOCOL_VERSION } from '../shared/net/delta.ts';
import { BOSS_BY_ID, BOSS_LIST } from '../shared/constants/bosses.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const JELLY = '果冻国王·波波大帝';
const SHEEP = '云朵绵羊';

/** 一帧服务端攻击回执(形状抄自 `ws_server.onAttack` 与 `room.AttackReport`)。 */
const frame = (mobId: string, rep: Partial<{ hit: boolean; outOfReach: boolean; rejected: string | null }> | null) => ({
  t: 'attackResult',
  mobId,
  useSkill: false,
  report: rep === null ? null : {
    tick: 7, playerId: 'p1', mobId, outcome: 'OK', hpLoss: 0, finalDamage: 0,
    hit: true, outOfReach: false, dodged: false, useSkill: false, rejected: null, ...rep,
  },
});
const wire = (mobId: string, rep: Partial<{ hit: boolean; outOfReach: boolean; rejected: string | null }> | null): AttackResultWire => {
  const w = parseAttackResultFrame(frame(mobId, rep));
  if (w === null) throw new Error('前置失败:合法的攻击回执帧被解析成了 null');
  return w;
};

test('FND235-1 帧解析:形状对才收;report 可为 null;一行不对整帧作废;不是攻击回执 ⇒ null', () => {
  eq(
    parseAttackResultFrame(frame('boss:boss_jelly_king', { hit: true, outOfReach: true })),
    { mobId: 'boss:boss_jelly_king', report: { hit: true, outOfReach: true, rejected: null } },
    '好帧:只留客户端用得到的三项',
  );
  eq(
    parseAttackResultFrame(frame('mob_sheep#1', { hit: false, outOfReach: false, rejected: 'DOWNED' })),
    { mobId: 'mob_sheep#1', report: { hit: false, outOfReach: false, rejected: 'DOWNED' } },
    'rejected 是字符串 ⇒ 原样带出',
  );
  eq(parseAttackResultFrame(frame('mob_sheep#1', null)), { mobId: 'mob_sheep#1', report: null }, 'report:null(冷却 / 没目标)是合法帧');
  eq(parseAttackResultFrame(null), null, 'null ⇒ null');
  eq(parseAttackResultFrame('attackResult'), null, '字符串 ⇒ null');
  eq(parseAttackResultFrame({ t: 'bossAt', mobId: 'x', report: null }), null, '别种帧 ⇒ null');
  eq(parseAttackResultFrame({ mobId: 'x', report: null }), null, '缺判别式 ⇒ null');
  eq(parseAttackResultFrame({ t: 'attackResult', report: null }), null, '缺 mobId ⇒ null');
  eq(parseAttackResultFrame({ t: 'attackResult', mobId: '', report: null }), null, 'mobId 是空串 ⇒ null(服务端不会为空目标回执)');
  eq(parseAttackResultFrame({ t: 'attackResult', mobId: 5, report: null }), null, 'mobId 不是字符串 ⇒ null');
  eq(parseAttackResultFrame({ t: 'attackResult', mobId: 'x' }), null, '缺 report 键 ⇒ null(协议漂移要被看见)');
  eq(parseAttackResultFrame({ t: 'attackResult', mobId: 'x', report: 'ok' }), null, 'report 不是对象 ⇒ null');
  eq(parseAttackResultFrame({ t: 'attackResult', mobId: 'x', report: [] }), null, 'report 是数组 ⇒ null');
  const bad = (rep: Record<string, unknown>) => parseAttackResultFrame({
    t: 'attackResult', mobId: 'x', report: { hit: true, outOfReach: false, rejected: null, ...rep },
  });
  eq(bad({ hit: 'yes' }), null, 'hit 不是布尔 ⇒ null');
  eq(bad({ outOfReach: 1 }), null, 'outOfReach 不是布尔 ⇒ null');
  eq(bad({ rejected: 3 }), null, 'rejected 不是 null / 字符串 ⇒ null');
  eq(bad({ rejected: undefined }), null, 'rejected 缺失 ⇒ null(服务端恒给 null 或字符串)');
});

test('FND235-2 文案:够不着 / 被拒各一句人话,点名目标;打中了 / 没说清 / 回执 null ⇒ 空串', () => {
  eq(BOSS_BY_ID.get('boss_jelly_king')?.name, JELLY, '前提:Boss 名来自内容表');
  eq(MOB_BY_ID.get('mob_sheep')?.name, SHEEP, '前提:小怪名来自内容表');

  eq(describeAttackMiss(wire('boss:boss_jelly_king', { outOfReach: true })), `够不着「${JELLY}」,再靠近一点`, 'Boss:id 带 boss: 前缀');
  eq(describeAttackMiss(wire('boss_jelly_king', { outOfReach: true })), `够不着「${JELLY}」,再靠近一点`, 'Boss:服务端也认不带前缀的 boss_*');
  eq(describeAttackMiss(wire('mob_sheep#1', { outOfReach: true })), `够不着「${SHEEP}」,再靠近一点`, '小怪:实例 id 去掉 #序号 再查表');
  eq(describeAttackMiss(wire('mob_sheep#12', { outOfReach: true })), `够不着「${SHEEP}」,再靠近一点`, '两位数序号同理');
  eq(describeAttackMiss(wire('mob_not_in_table#3', { outOfReach: true })), '够不着「mob_not_in_table#3」,再靠近一点', '内容表里没有 ⇒ 如实写号,不编名字');
  eq(describeAttackMiss(wire('boss:boss_not_in_table', { outOfReach: true })), '够不着「boss:boss_not_in_table」,再靠近一点', 'Boss 表里没有 ⇒ 如实写号');

  const rej = (code: string) => describeAttackMiss(wire('boss:boss_jelly_king', { hit: false, rejected: code }));
  eq(rej('DOWNED'), '你倒下了,打不出去', 'DOWNED');
  eq(rej('STUNNED'), '你被晕住了,打不出去', 'STUNNED');
  eq(rej('TRAPPED'), '你被困住了,打不出去', 'TRAPPED');
  eq(rej('LOS_BLOCKED'), `中间隔着东西,打不到「${JELLY}」`, 'LOS_BLOCKED');
  eq(rej('OUT_OF_AOI'), `「${JELLY}」离得太远了,打不到`, 'OUT_OF_AOI');
  eq(rej('INTERNAL'), '这次攻击没能确认', '受击异常不显示命中');
  eq(rej('NO_SKILL'), '手上的东西没有技能可放', 'NO_SKILL');
  eq(rej('BOSS_NO_SKILL'), `技能还打不了「${JELLY}」,用普通攻击`, 'BOSS_NO_SKILL');
  eq(rej('SOMETHING_NEW'), '攻击没打出去(SOMETHING_NEW)', '词表之外的理由 ⇒ 如实写号,不吞');

  eq(describeAttackMiss(wire('mob_sheep#1', { hit: true })), '', '打中了 ⇒ 空串(伤害数字只认快照)');
  eq(describeAttackMiss(wire('mob_sheep#1', { hit: false })), '', '没打中却没说原因(目标不在册)⇒ 空串,不编原因');
  eq(describeAttackMiss(wire('mob_sheep#1', null)), '', 'report 为 null(冷却 / 没目标)⇒ 空串,不刷屏');
  /* 理由优先于「够不着」:同时给出时说被拒的原因 */
  eq(describeAttackMiss(wire('mob_sheep#1', { outOfReach: true, rejected: 'DOWNED' })), '你倒下了,打不出去', '被拒的理由优先');
});

const enc = new TextEncoder();
function asFrame(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.length);
  new Uint8Array(buf).set(bytes);
  return buf;
}

/** 起一个握手完成的会话(假 socket,与 WS-FND-228 / 231 同一手法);返回「往里灌一帧下行文本」的函数。 */
function liveSession(events: { onAttackResult?: (r: AttackResultWire) => void; onDrop?: (r: string) => void }) {
  const handlers = new Map<string, ((ev: unknown) => void)[]>();
  const sock = {
    binaryType: 'blob',
    readyState: 1,
    send(): void { /* 上行这里不测 */ },
    close(): void { sock.readyState = 3; },
    addEventListener(t: string, fn: (ev: never) => void): void {
      if (!handlers.has(t)) handlers.set(t, []);
      handlers.get(t)?.push(fn as (ev: unknown) => void);
    },
  };
  const fire = (t: string, ev: unknown): void => {
    let payload = ev;
    if (t === 'message') {
      const d = (ev as { data?: unknown }).data;
      payload = { data: sock.binaryType === 'arraybuffer' ? d : new Blob([d as ArrayBuffer]) };
    }
    for (const h of handlers.get(t) ?? []) h(payload);
  };
  const s = createSession({
    url: 'ws://fnd235/', makeSocket: () => sock as unknown as WebSocketLike,
    chunks: new ClientChunkStore(),
    connectTimeoutMs: 0, handshakeTimeoutMs: 0,
    events: { onFrame: () => { /* 实体快照不在这里测 */ }, ...events },
  });
  fire('open', {});
  const send = (obj: unknown): void => fire('message', { data: asFrame(enc.encode(JSON.stringify(obj))) });
  send({ t: 'welcome', playerId: 'p1', roomId: 'r235', protocolVersion: PROTOCOL_VERSION, contentClaim: 'v1-fnd235' });
  return { s, send };
}

test('FND235-3 真会话:回执到 ⇒ onAttackResult 带解析后的值、不再落进「未知报文」;坏帧 onDrop 留痕、不把连接判死', () => {
  const seen: AttackResultWire[] = [];
  const drops: string[] = [];
  const { s, send } = liveSession({ onAttackResult: (r) => seen.push(r), onDrop: (r) => drops.push(r) });
  eq(s.state, 'live', '握手完成 ⇒ live');

  send(frame('boss:boss_jelly_king', { hit: true, outOfReach: true }));
  eq(seen, [{ mobId: 'boss:boss_jelly_king', report: { hit: true, outOfReach: true, rejected: null } }], '好帧 ⇒ 回调带解析后的值');
  eq(drops, [], '好帧不再被当成「未知文本报文」丢弃(修前每次攻击都会 onDrop 一条)');

  send(frame('mob_sheep#1', null));
  eq(seen.length, 2, 'report:null 也递给上层(由文案层决定说不说话)');
  eq(seen[1], { mobId: 'mob_sheep#1', report: null }, 'report:null 原样');

  send({ t: 'attackResult', mobId: 'mob_sheep#1', report: { hit: 'yes', outOfReach: false, rejected: null } });
  eq(seen.length, 2, '坏帧不递给上层');
  eq(drops.length, 1, '坏帧走 onDrop 留痕');
  ok(drops[0]!.includes('攻击回执帧解码失败'), `onDrop 的原因点明是攻击回执帧(实得:${drops[0]})`);
  eq(s.state, 'live', '坏帧不把连接判死');

  send(frame('boss:boss_jelly_king', { hit: true, outOfReach: true }));
  eq(seen.length, 3, '坏帧之后好帧照常');
});

/* ───────── 真服务端(真 ws)───────── */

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

type Rt = ReturnType<typeof assemble>['runtime'];

function altarOfBiome(biome: string): { id: string; x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === biome);
  if (site === undefined) throw new Error(`设计表里没有 ${biome} 群系的祭坛`);
  return { id: site.id, x: site.x, y: site.y };
}

let seq = 0;
/** 给玩家发一件祭品、站到祭坛旁、走真实的 USE_ITEM 召唤;返回祭坛。 */
function summon(rt: Rt, sim: WorldSim, userId: string, itemId: number): { id: string; x: number; y: number } {
  const def = BOSS_LIST.find((b) => b.summonItem === itemId);
  if (def === undefined) throw new Error(`没有 ${itemId} 对应的 Boss`);
  const altar = altarOfBiome(String(def.biome));
  seq += 1;
  const source = `seed:${itemId}:${seq}`;
  rt.grantItemSource(userId, source);
  const g = rt.applyInventory(userId, { ops: [{ itemId, delta: 1, source }] });
  if (!g.allowed) throw new Error(`前置失败:塞不进 ${itemId}`);
  sim.setPlayerPos(userId, altar.x + 1, altar.y + 1);
  const r = rt.dispatchAction(userId, RoomAction.USE_ITEM, { itemId });
  if (!r.ok) throw new Error(`前置失败:召唤被拒(${r.reason ?? ''})`);
  return altar;
}

await atest('FND235-4 真服务端:站在离 Boss 10 格处发 attack ⇒ 回执 outOfReach ⇒ 读到「够不着「果冻国王·波波大帝」,再靠近一点」;打不存在的目标 ⇒ 不编原因', async () => {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null });
  const sim = a.host as unknown as WorldSim;
  const userId = 'a_ws235';
  const srv = await startWsServer({ port: 0, room: a.runtime as never, frameMs: 20, requireToken: false });
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?userId=${userId}`);
  ws.binaryType = 'arraybuffer';
  const texts: { t?: string; [k: string]: unknown }[] = [];
  ws.addEventListener('open', () => { sendJson(ws, { t: 'hello', protocolVersion: PROTOCOL_VERSION, contentClaim: null }); });
  ws.addEventListener('message', ((ev: { data: unknown }) => {
    if (typeof ev.data !== 'string') return;
    texts.push(JSON.parse(ev.data) as { t?: string });
  }) as never);
  try {
    ok(await until(() => texts.some((f) => f.t === 'welcome')), '前提:握手完成');
    const altar = summon(a.runtime, sim, userId, 734);
    sim.setPlayerPos(userId, altar.x + 10, altar.y);

    const before = texts.length;
    sendJson(ws, { t: 'attack', mobId: 'boss:boss_jelly_king' });
    ok(await until(() => texts.slice(before).some((f) => f.t === 'attackResult')), '攻击之后收到攻击回执帧');
    const raw = texts.slice(before).find((f) => f.t === 'attackResult')!;
    const parsed = parseAttackResultFrame(raw);
    ok(parsed !== null, `服务端真发出的帧能被客户端解析(实得:${JSON.stringify(raw)})`);
    eq(parsed!.report?.outOfReach, true, '前提:服务端真的报了落空(10 格外,徒手 / 木剑都够不着)');
    eq(describeAttackMiss(parsed!), `够不着「${JELLY}」,再靠近一点`, '端到端:玩家读到的那一句');

    /* 冷却 8 帧 × 20ms;留足余量再打一个不存在的目标 */
    await sleep(500);
    const before2 = texts.length;
    sendJson(ws, { t: 'attack', mobId: 'mob_ghost_not_here#9' });
    ok(await until(() => texts.slice(before2).some((f) => f.t === 'attackResult')), '打不存在的目标也有回执帧');
    const parsed2 = parseAttackResultFrame(texts.slice(before2).find((f) => f.t === 'attackResult'));
    ok(parsed2 !== null, '不存在目标的回执同样能解析');
    eq(describeAttackMiss(parsed2!), '', '目标不在册 ⇒ 不编「够不着」之类的原因');
  } finally {
    ws.close();
    await srv.close();
    setActiveNpcs(NPCS);
  }
});

test('FND235-5 session.ts / main.ts 真的接上了(注入验证):删掉任一接线点,判据必须转红', () => {
  const session = strip(src('../client/src/net/session.ts'));
  const main = strip(src('../client/src/main.ts'));
  const sessionMust: readonly RegExp[] = [
    /type DownlinkText = [^;]*AttackResultFrame[^;]*;/,
    /\} else if \(w\.t === 'attackResult'\) \{\s*applyAttackResultFrame\(sock, w\);/,
    /onAttackResult\?: \(r: AttackResultWire\) => void;/,
    /opts\.events\.onAttackResult\?\.\(/,
    /攻击回执帧解码失败/,
  ];
  const mainMust: readonly RegExp[] = [
    /import \{[^}]*\bdescribeAttackFeedback\b[^}]*\} from '\.\/net\/attack_feedback\.ts'/,
    /onAttackResult: \(r\) => \{\s*const line = describeAttackFeedback\(r\);\s*if \(line !== ''\) \{\s*lastHit = line;\s*pendingHit = line;\s*\}\s*\}/,
  ];
  const sDet = (c: string): boolean => sessionMust.every((r) => r.test(c));
  const mDet = (c: string): boolean => mainMust.every((r) => r.test(c));
  /* main.ts 现在只调 describeAttackFeedback:脱靶那句话靠它先交给 describeAttackMiss,这里按行为钉住。 */
  eq(describeAttackFeedback(wire('mob_sheep#1', { outOfReach: true })), `够不着「${SHEEP}」,再靠近一点`, '回执文案函数保留脱靶提示');
  /* 只验脱靶时,倒地 / 眩晕 / 受困 / 视线遮挡等拒绝原因全丢了也不会红,这里逐个钉住。 */
  for (const rejected of ['DOWNED', 'STUNNED', 'TRAPPED', 'LOS_BLOCKED', 'OUT_OF_AOI', 'NO_SKILL', 'BOSS_NO_SKILL', 'OTHER_REASON']) {
    const r = wire('mob_sheep#1', { rejected });
    ok(describeAttackMiss(r) !== '', `前提:拒绝原因 ${rejected} 有文案`);
    eq(describeAttackFeedback(r), describeAttackMiss(r), `回执文案函数保留拒绝原因 ${rejected}`);
  }
  ok(sDet(session), 'session.ts 应当:联合里有攻击回执帧、有 attackResult 分支、有事件声明与回调、坏帧留痕');
  ok(mDet(main), 'main.ts 应当:导入文案函数、挂 onAttackResult、有话才写进 lastHit');
  for (const victim of ['applyAttackResultFrame(sock, w);', 'opts.events.onAttackResult?.(', 'AttackResultFrame', '攻击回执帧解码失败']) {
    ok(session.includes(victim), `前提:session.ts 里有 \`${victim}\``);
    ok(!sDet(session.split(victim).join('XX_removed_XX')), `注入(session.ts 删掉 \`${victim}\`)后判据必须转红`);
  }
  for (const victim of ["if (line !== '') {", 'lastHit = line;', 'pendingHit = line;', 'describeAttackFeedback(r)', 'onAttackResult:']) {
    ok(main.includes(victim), `前提:main.ts 里有 \`${victim}\``);
    ok(!mDet(main.split(victim).join('XX_removed_XX')), `注入(main.ts 删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!mDet(main.replace("if (line !== '') {", '{')), '注入(空话也写进 lastHit ⇒ 冷却期的 null 回执会把上一句冲掉)后判据必须转红');
});

report('WS-FND-235');
