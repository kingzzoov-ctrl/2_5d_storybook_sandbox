/**
 * ★ **一键开始玩**(2026-11-14)。
 *
 * ```
 * npm run play          # 想换端口:node scripts/play.ts --port 9001
 * npm run play -- --host 0.0.0.0   # 让**别的机器**的浏览器能连(在服务器上玩用这个)
 * npm run play -- --host 0.0.0.0 --dist   # **跨公网玩**:用构建产物(dev 模式首屏 6.7 MiB,会撞 8s 看门狗)
 * ```
 *
 * ## 它做了什么
 *
 * ```
 * 1 装配**真实世界**:`assemble({ sizeCells, mobs: true })` ⇒ RoomRuntime + WorldSim
 * 2 起 WS 服务端:startWsServer({ room }) —— 32Hz。房间的 step() 会推进世界
 *   (`room.ts` 里 task-59 接的 advance(1));世界会跑、怪会动
 * 3 起客户端 dev server(vite)并打印**可直接打开的地址**
 *   **已经有生物**:生物是按配表密度逐只刷的,第一只约 13 秒才来。实测:
 *   预热 1200 帧(37.5 秒)⇒ 3 只;默认取 2400 帧(75 秒)⇒ 更多。
 *   **已经有生物**:生物是按配表密度逐只刷的,第一只约 13 秒才来
 *   └ ★ **D-26(时间口径)**:启动 5 秒后打印**实测节拍**(tick 间隔 / 实际 fps /
 *     世界钟×墙钟倍率)。世界时间 = `帧数 × DT`,**不读挂钟** ⇒
 *     **「1200 游戏秒」不等于「1200 墙钟秒」**(本机实测 62.77ms/帧 ⇒ 倍率 32 / 15.93 = 2.0088)。
 * ```
 *
 * ## 为什么必须用 `assemble()` 而不是 `ws_demo.ts`
 *
 * `server/src/sim/ws_demo.ts --serve` 是**传输演示**:它的 host 是存根,
 * `attackMobAuthorized` 直接返回 `{ ok: false, reason: 'demo 无战斗' }`、世界里没有怪。
 * ⇒ 用它「能连上、能看到别人在动」,但**打不了、盖不了** —— 不是能玩的世界。
 * 本文件用生产装配路径(`createHost` → `WorldSim`),所以：
 * ```
 * 怪真的会被**刷出来**(2026-11-14 修:此前刷怪 tick 只计数不造怪,且
 *   `upsertWildlife()` 全仓无人调用 ⇒ 世界里 0 只、快照里恒 `wildlife: []`)
 * 攻击真的结算(RoomRuntime.applyAttack → host.attackMobAuthorized)
 * 房间真的推世界(step → host.advance(1))
 * ```
 *
 * ## 它**不**做的事(以及为什么)
 *
 * ```
 * 不做构建:开发用 vite dev(秒级热更),发布用 `npm run build:client`(产物在 dist/)
 * 不做鉴权:本地单人/联机试玩,`?server=` 指哪连哪 —— 这不是部署脚本
 * 不做"登录":userId 由 URL/hello 决定(见 ws_server 的契约 §12.2)
 * ```
 *
 * ## 存档(★ 2026-11-20 owner 裁定:像 Minecraft 一样自动保存)
 *
 * ```
 * 默认    ./.data/world.db   ← 文件库;`--db <path>` 换路径
 *         ⇒ 房间自动存档:30 秒周期 + 玩家离场 + 房间销毁 + 世界重置(见 net/room.ts)
 * --memory 显式内存模式      ← 不落盘,退出即丢(「只看一眼」的试玩用)
 * ```
 * **没有**手动 `SAVE` / `LOAD` 动作 —— 存的就是同一个世界:库在,重启接着玩;
 * 关掉进程时库里留的是**最后一次自动存档**(本脚本在 `SIGINT` 时会额外存一次)。
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_DB_PATH, assemble, assemblePrivateSwordSource, errorText, shutdownServer, type AssembleDeps } from '../server/src/index.ts';
import { DESIGN_SIZE } from '../shared/world/design.ts';
import { WORLD_SIZE } from '../shared/world/overworld.ts';
import { startWsServer } from '../server/src/net/ws_server.ts';
import { accountsPathOf, openPlayAccounts } from '../server/src/auth/play_accounts.ts';
import { ORIGINAL_VALLEY_CRAB_PINCH } from '../shared/content/ordinary_valley_crab_pinch.ts';
import { startGmServer, type AiCallLog } from '../server/src/gm/gm_server.ts';
import { askNpcAi, loadGmConfig } from '../server/src/npc/ai.ts';

import { DT } from '../shared/types/physics.ts';

/* ★ 2026-11-25(tick 口径硬化):WS 广播循环的帧间隔**不再写死**(旧值取自旧的
   tick 率)。它就该是**标称帧长**(`1000 / TICK_HZ` = `DT × 1000` = 31.25ms),
   而 `NOMINAL_TICK_MS` 是 `soak.ts` 里唯一的那个派生量(那边已有一份实现,
   这里再写一个数就是"两处各写一份")。 */
import { NOMINAL_TICK_MS, formatTickRateLine, tickRateOf, type TickRate } from './soak.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
const numArg = (name: string, fallback: number): number => {
  const i = argv.indexOf(`--${name}`);
  const v = i >= 0 ? Number(argv[i + 1]) : Number.NaN;
  return Number.isFinite(v) ? v : fallback;
};
const strArg = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  const v = i >= 0 ? argv[i + 1] : undefined;
  return v === undefined || v === '' ? fallback : v;
};

const WS_PORT = numArg('port', 8791);
/** GM 端端口(只绑 127.0.0.1;`--gm-port 0` 关闭) */
const GM_PORT = numArg('gm-port', 8792);
/** GM 配置文件(NPC 的 AI 端点与人设 prompt) */
const GM_CONFIG_PATH = '.data/gm-config.json';
const WEB_PORT = numArg('web-port', 5173);
/**
 * ★ 2026-11-22(w79):**监听地址**。缺省 `127.0.0.1`(只本机玩,与改前**逐字不变**)。
 *
 * `--host 0.0.0.0` = 让**别的机器**上的浏览器能连(在服务器上玩必须用这个)。
 * ⚠️ 真正需要放开的其实**只有 vite**:WS 服务端本来就是 `server.listen(port)`
 * (不传 host ⇒ 绑全部网卡),此前的 "127.0.0.1" 只是**打印文案**。
 * ⚠️ 浏览器**不需要** `?server=`:客户端默认连 `ws://<当前主机名>:8791/ws`
 * (见 `client/src/main.ts` 的默认值)⇒ 从 `http://<IP>:5173/` 打开就连到同一台机器。
 */
const HOST = strArg('host', '127.0.0.1');
/** `0.0.0.0` / `::` 不是可点开的地址 ⇒ 打印时用占位符代替。 */
const BIND_ALL = HOST === '0.0.0.0' || HOST === '::';
const URL_HOST = BIND_ALL ? '<本机IP/公网IP>' : HOST;
/**
 * ★ 2026-11-26(w85):**世界来源**。
 *
 *   `--world plain`(缺省)= 与改前逐字不变:一格都不铺,世界是空的。
 *   `--world design`     = 盖上 `server/src/world/design.ts` 的设计图
 *                          (11 个区 / 环形主干道 + 四条主路 / 跨海栈桥 / 地标)。
 *
 * ⚠️ `design` 模式边长缺省变成 `DESIGN_SIZE`(192):设计图的区是按 192 的尺度
 * **手放坐标**的,拿 96 去盖会把区挤在一起、甚至叠到海里 —— 那种图看着就是坏的,
 * 但它不会报错。显式传 `--size` 可以覆盖(那就是「换边框」)。
 */
const WORLD_KEY = strArg('world', 'overworld');
/** 世界边长(格)。96 只够「走两步」;**设计图需要 192**。 */
const WORLD_CELLS = numArg('size', WORLD_KEY === 'overworld' ? WORLD_SIZE : WORLD_KEY === 'design' ? DESIGN_SIZE : 96);

/* ── 存档目标(★ 2026-11-20 owner 裁定:自动保存)──
   `--memory` = 显式内存模式:`--db` 与默认路径都不生效,进程退出即丢。
   为什么用**显式开关**而不是「路径为空就不存」:后者会让「忘了配」与
   「我不要存」在行为上完全一样,而这正是 owner 要消灭的那种静默。 */
const MEMORY_MODE = argv.includes('--memory');
const DB_FLAG_AT = argv.indexOf('--db');
const DB_PATH = DB_FLAG_AT >= 0 ? (argv[DB_FLAG_AT + 1] ?? '') : '';
/** 落盘目标(内存模式下为 `null`,永不打开)。 */
const DB_TARGET: string | null = MEMORY_MODE ? null : (DB_PATH !== '' ? DB_PATH : DEFAULT_DB_PATH);
const SWORD_SOURCE_AT = argv.indexOf('--private-sword-source');
const SWORD_SOURCE = SWORD_SOURCE_AT < 0 ? undefined : argv[SWORD_SOURCE_AT+1];

const log = (m: string): void => { console.log(`  [play] ${m}`); };

/**
 * 实测节拍探针(★ D-26):**只读** `step` 的调用间隔 —— 不改参数、不改返回值、
 * 不吞异常。返回的 `rate()` 与 `formatTickRateLine()` 一起给出
 * 「实测 tick 间隔 / 实际 fps / 世界钟×墙钟倍率」。
 *
 * 导出是为了**可判**(`tests/WS-FND-175-clock-convention.test.ts` 拿一个假 `step`
 * 直接验它);同款包法见 `scripts/soak.ts#createSoakFixture`。
 */
export type TickProbe = {
  /** 已采到的间隔(ms);第一个调用没有前驱 ⇒ 不计。 */
  intervals: number[];
  /** 现算的节拍读数(均值 / 极值 / fps)。 */
  rate: () => TickRate;
  /** 还原原方法(测试用)。 */
  restore: () => void;
};

/** 装探针(幂等性不管:同一对象只许装一次,与 `soak.ts` 同款)。 */
export function installTickProbe(room: object): TickProbe {
  const target = room as unknown as Record<string, unknown>;
  const base = (target['step'] as (...args: unknown[]) => unknown).bind(room);
  const intervals: number[] = [];
  let lastAtMs = 0;
  target['step'] = (...args: unknown[]): unknown => {
    const now = Date.now();
    if (lastAtMs !== 0) intervals.push(now - lastAtMs);
    lastAtMs = now;
    return base(...args);
  };
  return {
    intervals,
    rate: () => tickRateOf(intervals),
    restore: (): void => { target['step'] = base; },
  };
}

async function main(): Promise<void> {
  if (SWORD_SOURCE_AT>=0 &&
      ((SWORD_SOURCE!=='create' && SWORD_SOURCE!=='resume') ||
        WORLD_KEY!=='overworld' || HOST!=='127.0.0.1' || MEMORY_MODE || !DB_PATH || DB_PATH.startsWith('--'))) {
    throw Error('Private V1 sword source needs create/resume, ordinary overworld, loopback and a separate author file');
  }
  const swordMode=SWORD_SOURCE==='create' || SWORD_SOURCE==='resume' ? SWORD_SOURCE : undefined;
  /* ── 1 真实世界 + 房间 ── */
  log(`装配世界(${WORLD_CELLS}×${WORLD_CELLS},带怪)…`);
  const playDeps: AssembleDeps = {
    roomId: 'play',
    ownerId: 'u_host',
    sizeCells: WORLD_CELLS,
    mobs: true,
    design: WORLD_KEY === 'design',
    overworld: WORLD_KEY === 'overworld',
    /* ★ 两种模式**互斥且显式**:内存模式给 `memory: true`,否则给文件路径。
       不给路径又不给 `--memory` ⇒ 走 `DEFAULT_DB_PATH`(而不是悄悄不落盘)。 */
    ...(DB_TARGET === null ? { memory: true } : { dbPath: DB_TARGET }),
  };
  const assembled = swordMode === undefined ? assemble(playDeps) : assemblePrivateSwordSource(DB_PATH,swordMode);
  log(DB_TARGET === null
    ? '存档:内存模式(--memory)⇒ 不落盘,退出即丢'
    + `;房间仍会按 AUTOSAVE_INTERVAL_MS 调 saveWorldNow(只是没有库可写)`
    : `存档:${DB_TARGET}(文件库)⇒ 30 秒周期 + 离场 + 销毁 + 重置 自动保存`);
  if (assembled.runtime.db === null && DB_TARGET !== null) {
    log(`⚠️ 期望文件库(${DB_TARGET})但 db 仍是 null —— 落盘不会发生`);
  }

  /* ── 1b 预热世界(★ 2026-11-14)──
     生物是按**配表速率**逐只刷出来的(慢帧 2Hz × `BIOME_SPAWN.perChunk`),
     第一只约 13 秒世界时间 ⇒ 不预热的话你打开浏览器看到的是**空世界**,
     很容易误判成"怪又没生效"。
     ⇒ 让世界在你连上之前先跑一会儿 —— 真实的服务器本来就是这样(开机起就在跑)。
     ⚠️ 预热推进的是**同一条刷怪路径**(同样的安全区/上限/群系规则),
        不是在开局"摆"几只:去掉预热,世界只是空一会儿,规则不变。
     ★ WS-FND-201:主世界(`--world overworld`)的怪改由**营地**常驻 —— 玩家走近营地(`CAMP_WAKE_DIST`)才开张。
        预热时没有玩家在场,营地一个都不会醒 ⇒ 预热后 0 只是**常态**,不是故障;怪要等玩家走近营地才刷出来。
        所以预热只对仍走全图撒点的世界(`--world design` / `plain`)有意义。 */
  const warmup = numArg('warmup', 1200);
  const warmT0 = Date.now();
  for (let i = 0; i < warmup; i += 1) assembled.runtime.step(null);
  const mobs = assembled.host.listWildlife();
  /* ★ D-26:世界时间是 `帧数 × DT`(**不读挂钟**)⇒ 这里的「秒」是**世界秒**;
     而那个 `耗时 Xms` 是**同步跑帧的 CPU 成本**,不是节拍 ——
     真实节拍(墙钟)见下面「实测节拍」那一行。 */
  log(`预热 ${warmup} 帧(${(warmup * DT).toFixed(0)} 秒世界时间 = ${warmup} 帧 × DT;`
    + `同步跑帧的 CPU 耗时 ${Date.now() - warmT0}ms,不是节拍)`
    + ` ⇒ 世界里有 ${mobs.length} 只生物`
    + (mobs.length > 0 ? ''
      : WORLD_KEY === 'overworld'
        ? '  (营地制:玩家走近营地才开张,预热时没有玩家在场,启动时 0 只是常态)'
        : '  ⚠️ 一只都没有(若 --size 小到整图都在安全区里,就会是 0)'));
  if (mobs.length > 0) {
    log('  ' + mobs.slice(0, 8).map((m) => `${m.mobId}(${m.hp}/${m.maxHp})`).join(' · ')
      + (mobs.length > 8 ? ` … 共 ${mobs.length} 只` : ''));
  }
  log(`世界来源:${WORLD_KEY === 'overworld' ? `主世界 晨曦群岛(${WORLD_SIZE}×${WORLD_SIZE})` : WORLD_KEY === 'design' ? `设计图(${DESIGN_SIZE}×${DESIGN_SIZE} 手放区域)` : '空世界(--world plain)'}`);
  log(`房间 ${assembled.runtime.id} 就绪;host=${assembled.host === null ? 'null(异常)' : '已装配'}`);

  /* ── 1c 实测节拍探针(★ D-26:帧数即时间)──
     世界时间 = `frameCount × DT`(不读挂钟)⇒「32Hz / 31.25ms」是**物量纲的标称**,
     不是墙钟承诺:宿主定时器粒度 > 31.25ms 的机器上,同一段世界时间要更长的墙钟。
     探针只**读** `step` 的调用间隔(不改参数 / 不改返回值),由下面的启动打印给出
     「实测 tick 间隔 / 实际 fps / 世界钟×墙钟倍率」。
     ⚠️ 必须在 `startWsServer` **之前**装:那个 32Hz 循环每次现取 `room.step`。
     ⚠️ 本脚本的循环 `frameMs = NOMINAL_TICK_MS`(= `DT × 1000` = 31.25ms)
     ⇒ 每次广播推**一**世界帧(31.25ms 世界时间)⇒ **标称**下「1 世界帧 = 1 墙钟帧」。
     实测节拍偏慢时倍率 > 1(本机约 2.0 倍),启动打印如实算出来 ——
     别按「1 世界帧 = 1 墙钟帧」**读实测那行**。
     ★ 2026-11-25(口径硬化):这里原来是写死的 `20`。那是**旧口径的帧长**:留着它,
     世界钟在标称下会比墙钟**快** `NOMINAL_TICK_MS ÷ 20` = 1.5625 倍 —— 与「帧数即时间」
     的口径直接打架,而这种矛盾**不报错**,只会让读日志的人算错时长。 */
  const tickProbe = installTickProbe(assembled.runtime);

  /* GM 配置:文件不存在 ⇒ 默认(AI 关 = 兜底模式)。GM 端保存时就地替换这个引用。 */
  let gmConfig = loadGmConfig(GM_CONFIG_PATH);
  const aiLog: Record<string, AiCallLog> = {};

  /* ── 2 WS 服务端(32Hz;room.step 推进世界) ── */
  /* G106:进游戏必须登录,不留游客开关(用户 2026-12-29 定)。账号库跟着世界存档走;
     `--memory` 时账号也只在内存里,另一个进程发不进邀请码,所以开服时直接打一个出来。 */
  const accounts = await openPlayAccounts(DB_TARGET === null ? ':memory:' : accountsPathOf(DB_TARGET));
  process.on('exit', () => accounts.close());
  log(DB_TARGET === null
    ? `账号:进游戏要登录;本次内存模式的邀请码(可用 8 次):${accounts.createInvite(8)}`
    : `账号:进游戏要登录;发邀请码:node scripts/play-accounts.ts --db ${DB_TARGET} invite [可用次数]`);
  const srv = await startWsServer({
    port: WS_PORT,
    ...(swordMode === undefined ? {} : { loopbackOnly: true as const }),
    ...(swordMode===undefined&&WORLD_KEY==='overworld'&&DB_TARGET!==null&&HOST==='127.0.0.1'&&
      WEB_PORT===ORIGINAL_VALLEY_CRAB_PINCH.displayPort&&WS_PORT===ORIGINAL_VALLEY_CRAB_PINCH.socketPort
      ? {originalValleyCrabPageOrigin:new URL(`http://127.0.0.1:${WEB_PORT}/`).origin} : {}),
    room: assembled.runtime as never,
    frameMs: NOMINAL_TICK_MS,
    /* ★★ 2026-11-22(w82):**play 模式不强制加入凭证**。
       `WsServerOptions.requireToken` 的注释写明:`true` 是「这条路径来自网络」的表态,
       而 `play.ts` 是**本地/局域网玩**的入口 —— 它的房间是 `assemble()` 现造的一次性世界,
       没有房主侧发放凭证的渠道(`ws_server.ts:913` 明说**没有**给浏览器用的 token 接口)
       ⇒ 若保持 `true`,**任何浏览器都进不去**(现象:NO_IDENTITY + 画面有、逻辑没有)。
       ⚠️ 这条**只**影响 play:生产网络路径走的是 `server/src/net/ws_demo.ts` 与
       `scripts/soak.ts` 各自的调用,它们**不传**这个选项 ⇒ 仍是默认 `true`,一字未动。
       身份仍要**声明**(url 的 `?userId=`)。G106 起声明不再单独算数:下面的 `accounts` 要求握手带账号会话,
       会话里的 userId 和声明的对不上就不进房。`requireToken: false` 现在只表示不要房间的加入凭证。 */
    requireToken: false,
    accounts,
    /* NPC 对话的 AI 后续:脚本台词已经随回执发出(兜底),这里只在 AI 答上来时追加一帧
       同形回执(`effect.line` 换成 AI 那句)⇒ 客户端不需要认识新报文。 */
    onActionDone: ({ action, outcome, reply }) => {
      const e = outcome['effect'] as Record<string, unknown> | undefined;
      if (action !== 'NPC_TALK' || outcome['ok'] !== true || e === undefined) return;
      // 固定差事已有即时权威回执，不把同一份进度和领奖字段作为迟到的 AI 回执重发。
      if (typeof e['questId'] === 'string' && e['questId'] !== '') return;
      const npcId = String(e['npcId']);
      const scripted = String(e['line']);
      void askNpcAi(gmConfig, npcId, {
        scriptedLine: scripted,
        ...(typeof e['questTitle'] === 'string' ? {
          questTitle: e['questTitle'], questStatus: String(e['questStatus']),
          needCount: Number(e['needCount']), have: Number(e['have']),
        } : {}),
      }).then((r) => {
        aiLog[npcId] = { at: Date.now(), ok: r.ok, ms: r.ms, text: r.ok ? r.line : r.reason };
        if (r.ok) reply({ t: 'actionResult', action, ok: true, kind: 'OK', effect: { ...e, line: r.line, ai: true } });
      });
    },
    onLog: (m) => { if (process.env['PLAY_VERBOSE'] === '1') log(`[ws] ${m}`); },
  });
  log(`WS 服务端:ws://${URL_HOST}:${srv.port}/ws`
    + (BIND_ALL ? '(监听 0.0.0.0 = 全部网卡;浏览器请用 <本机IP>)' : ''));
  log('加入凭证:房间凭证**不强制**;身份以账号会话为准(G106),客户端声明的 ?userId= 要和会话对得上');
  if (GM_PORT > 0) {
    await startGmServer({
      port: GM_PORT,
      configPath: GM_CONFIG_PATH,
      getConfig: () => gmConfig,
      setConfig: (c) => { gmConfig = c; },
      aiLog: () => aiLog,
      worldStatus: () => {
        const st = (assembled.runtime as unknown as { state: {
          meta: { tick: number };
          players: { id: string; name: string; level: number; hp: number; maxHp: number; x: number; y: number }[];
          wildlife: { mobId: string }[];
        } }).state;
        const wildlife: Record<string, number> = {};
        for (const w of st.wildlife) wildlife[w.mobId] = (wildlife[w.mobId] ?? 0) + 1;
        return {
          tick: st.meta.tick, wildlife,
          players: st.players.map((p) => ({ id: p.id, name: p.name, level: p.level, hp: p.hp, maxHp: p.maxHp, x: p.x, y: p.y })),
        };
      },
    });
    log(`GM 端:http://127.0.0.1:${GM_PORT}/(只绑本机;NPC 的 AI ${gmConfig.ai.enabled ? '已启用' : '未启用 ⇒ 兜底模式'})`);
  }

  /* ── 2a 实测节拍(★ D-26)──
     5 秒后打一行:此时循环已跑过几十帧,读数才有意义。**只打印**,不改世界一步。
     `unref`:它不该让进程活着(退出由 ws / 浏览器那侧决定)。 */
  const tickWatch = setTimeout(() => {
    log(formatTickRateLine('实测节拍(WS 循环 step:每次广播 = 1 世界帧)', tickProbe.rate()));
  }, 5_000);
  if (typeof tickWatch.unref === 'function') tickWatch.unref();

  /* ── 2b 自动存档的**日志观测点**(owner 裁定要求「失败不能静默」)──
     每 10 秒对比一次房间的存档计数:变了就报「存了几次 / 最近何时」,
     失败就报错因(并把 `lastSaveError` 打全)。
     ⚠️ 这里**只读**房间的存档观测量和本次回执,
     不触发存档、不碰库 —— 触发点全在 `room.ts` 里(周期/离场/销毁/重置)。 */
  let seenLedgerTrackCount = assembled.runtime.ledgerTrackCount;
  let seenSaveCount = 0;
  let seenSaveError: string | null = null;
  const saveWatch = setInterval(() => {
    const rt = assembled.runtime;
    if (rt.saveCount !== seenSaveCount) {
      seenSaveCount = rt.saveCount;
      const when = rt.lastSaveAt === null ? '?' : new Date(rt.lastSaveAt).toLocaleTimeString();
      log(`自动存档 #${rt.saveCount}(原因 ${rt.lastSaveReason ?? '?'} · ${when})`);
      const report = rt.lastSaveReport;
      if (report !== null) {
        const omitted: string[] = [];
        if (report.hpSkipped > 0) omitted.push(`玩家血量 ${report.hpSkipped} 份`);
        if (report.ledgerDropped > 0) omitted.push(`筛掉的背包明细 ${report.ledgerDropped} 条`);
        if (report.systemsDropped > 0) omitted.push(`整理时省略的结算去重标记 ${report.systemsDropped} 条`);
        if (omitted.length > 0) log(`⚠️ 自动存档 #${seenSaveCount} 本次未写入：${omitted.join(' · ')}`);
      }
    }
    if (rt.lastSaveError !== null && rt.lastSaveError !== seenSaveError) {
      seenSaveError = rt.lastSaveError;
      log(`⚠️ ${rt.lastSaveError}(累计失败 ${rt.saveFailCount} 次)`);
    }
    const ledgerTrackCount = rt.ledgerTrackCount;
    if (ledgerTrackCount > seenLedgerTrackCount) {
      seenLedgerTrackCount = ledgerTrackCount;
      const ledgerSkipped = rt.lastLedgerTrackReport?.ledgerSkipped;
      if (typeof ledgerSkipped === 'number' && Number.isSafeInteger(ledgerSkipped) && ledgerSkipped > 0) {
        log(`⚠️ 短周期库存账跳过 ${ledgerSkipped} 条`);
      }
    }
  }, 10_000);
  /* `unref`:本定时器不该让进程活着(退出由 ws/浏览器那侧决定)。 */
  if (typeof saveWatch.unref === 'function') saveWatch.unref();
  if (DB_TARGET !== null) {
    log(`存档观测:` + `saveCount=${assembled.runtime.saveCount}`
      + ` · lastSaveAt=${String(assembled.runtime.lastSaveAt)}`
      + ` · lastSaveError=${String(assembled.runtime.lastSaveError)}`);
  }

  /* ── 3 客户端 ── */
  /* ★ `--host` 决定**打印**的地址(vite 也绑同一个地址):缺省 `127.0.0.1` 与改前逐字一致;
     `0.0.0.0` 时用 `<本机IP/公网IP>` 占位 —— 因为 `0.0.0.0` 不是可点开的地址。 */
  const webUrl = `http://${URL_HOST}:${WEB_PORT}/`;
  const playUrl = `${webUrl}?server=${encodeURIComponent(`ws://${URL_HOST}:${srv.port}/ws`)}`;
  let web: ReturnType<typeof spawn> | null = null;
  /* ★ 2026-11-22(w80):`--dist` = 用**构建产物**,而不是 vite dev。
     跨公网玩**必须**用它 —— dev 模式的模块图实测 = **60 个请求 / 6.67 MiB / 109 s**
     (vite 逐个模块现编译,`three` 预打包 3.93 MiB),必然撞穿 `client/index.html` 的
     **8 s 启动看门狗** ⇒ 白屏,报「src/main.ts 没有跑起来」(而它其实 200)。
     构建产物 = **3 个请求 / 262 KB(gzip) / 0.86 s**。 */
  const distMode = argv.includes('--dist');
  if (distMode) {
    const distIndex = join(ROOT, 'dist', 'client', 'index.html');
    if (!existsSync(distIndex)) {
      /* fail-closed:宁可把原因说清楚,也不要起一个必然白屏的客户端 */
      log(`⚠️ --dist 找不到构建产物:${distIndex}`);
      log('   ⇒ 先跑 `npm run build:client`(本机实测约 1 秒);WS 与存档照常,只是没有可开玩的页面。');
    } else {
      web = spawn('npm', ['run', 'preview:client', '--', '--port', String(WEB_PORT), '--host', HOST], {
        cwd: ROOT, shell: true, stdio: 'inherit',
      });
      log(`客户端(构建产物 dist/client,经 vite preview):${webUrl}`);
    }
  } else if (existsSync(join(ROOT, 'node_modules', 'vite'))) {
    web = spawn('npm', ['run', 'dev:client', '--', '--port', String(WEB_PORT), '--host', HOST], {
      cwd: ROOT, shell: true, stdio: 'inherit',
    });
  } else {
    log('⚠️ 未装 vite(devDependencies)⇒ 只起了服务端。装好后重跑,或用 `npm run build:client` 的产物。');
  }

  console.log('');
  console.log('  ══════════════════════════════════════════════');
  console.log('   开始玩 —— 浏览器打开:');
  console.log(`     ${playUrl}`);
  console.log('');
  console.log(`   (客户端已默认连 ws://<当前主机>:${srv.port}/ws;直接开 ${webUrl} 也行)`);
  console.log(`   操作:WASD/方向键 移动 · 鼠标左键 或 空格 攻击最近的怪`);
  console.log('  ══════════════════════════════════════════════');
  console.log('');

  /* ★ WS-FND-322(G35):停机走 `shutdownServer` —— 先停传输层并**等它收完**,再 `runtime.close()` 终存,最后关库。
     「最后存一次」(owner 裁定:关闭不该丢最后一段进度)由 `close()` 负责:它同时是「房间销毁」的语义
     (colyseus 的 `onDispose` 也是这条),存档 + 状态置 CLOSED 一起完成,不会留下「进程要没了而库里房间还标着 OPEN」。
     修前这里是「终存 → `void srv.close()` → 50ms 后 exit」:位置落库靠一个没人等的赛跑,库也没关。
     `shuttingDown` 只管收尾日志不打两遍;终存 / 关库的幂等由 `shutdownServer` 自己保证。 */
  /* ★ WS-FND-911:网页服是经 shell 和 npm 拉起来的,`web.kill()` 只到最外层,里层的 vite 会一直占着端口。
     这里按父子关系把子孙全找出来一起结束。起服时不给它单开进程组:那样关终端的 SIGHUP 到不了它,照样残留。
     列不出进程表(如 Windows 没有 ps)时,只结束最外层。 */
  const stopWeb = (): void => {
    /* 最外层已经退出就不动:它的进程号可能已经分给了别的进程。 */
    if (web?.pid === undefined || web.exitCode !== null || web.signalCode !== null) return;
    const listed = spawnSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 5000 });
    const rows = String(listed.stdout ?? '').split('\n').map((line) => line.trim().split(/\s+/).map(Number));
    const tree = [web.pid];
    for (let i = 0; i < tree.length; i += 1) {
      for (const [pid, ppid] of rows) if (pid !== undefined && ppid === tree[i]) tree.push(pid);
    }
    for (const pid of tree) { try { process.kill(pid, 'SIGTERM'); } catch { /* 已退出 */ } }
  };
  let shuttingDown = false;
  const shutdown = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    log('正在关闭...');
    clearInterval(saveWatch);
    clearTimeout(tickWatch);
    try { stopWeb(); } catch { /* 已退出 */ }
    void shutdownServer(assembled.runtime, () => srv.close(), undefined, assembled.npcFlush).then((r) => {
      if (!r.transportClosed) log(`⚠️ 传输层没有按时收完(终存照做):${r.transportError ?? '未知'}`);
      const alchemy = r.alchemyDrain;
      if (alchemy?.status === 'drained') log('后台炼金已收尾，无在途作业。');
      else if (alchemy !== null) {
        const why = alchemy.status === 'timed-out' ? '等待超时' : '等待中断';
        log(`⚠️ 后台炼金${why}，仍有 ${alchemy.outstanding} 个作业在途，结果未确认。`);
      }
      if (r.npcFlushError !== null) log(`⚠️ 居民终存失败(世界终存照做):${r.npcFlushError}`);
      if (r.closeError !== null) log(`⚠️ 关房提示　${r.closeError}`);
      if (r.dbError !== null) log(`⚠️ 关库失败:${r.dbError}`);
      const rt = assembled.runtime;
      log(`存档统计:成功 ${rt.saveCount} 次 · 失败 ${rt.saveFailCount} 次`
        + ` · 最近 ${rt.lastSaveAt === null ? '从未' : new Date(rt.lastSaveAt).toLocaleTimeString()}`
        + (rt.lastSaveError === null ? '' : ` · 最近错因:${rt.lastSaveError}`)
        + (r.dbClosed ? ' · 库已关闭' : ''));
      if (r.closeError !== null) process.exit(1);
      process.exit(0);
    }).catch((e: unknown) => {
      /* `shutdownServer` 自己承诺从不 reject,但 `.then` 体里的日志 / 统计读取也可能抛;
         没有这一层,失败会变成未处理拒绝:进程不是被 `process.exit` 收掉的,原因也没进日志。
         取因走 `errorText`(对任何值都不抛):这里不能再用会抛的 `String(e)`。 */
      log(`⚠️ 关服失败:${errorText(e)}`);
      process.exit(1);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/* ★ 入口守卫(与 `scripts/soak.ts` 同款):被 import 时**不**启动服务 ——
   判据(`tests/WS-FND-175-clock-convention.test.ts`)要直接验本文件的探针与打印。 */
const entry = process.argv[1]?.replace(/\\/g, '/');
if (entry !== undefined && entry.endsWith('play.ts')) {
  main().catch((e: unknown) => {
    console.error(`  [play] 启动失败:${(e as Error).stack ?? String(e)}`);
    process.exit(1);
  });
}
