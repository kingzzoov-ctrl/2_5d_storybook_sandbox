/**
 * WS-FND-647 · 急行清单「全未知」这件事的互锁:线快照没有房间 / 器件字段 ⇔ boot 喂的三项输入全是 null ⇔ 面板挂着缺口说明。
 *
 * 为什么单拎出来测:`ui/rush_readiness.ts:151-153` 与 `three/boot.ts:2319` 的注释都写「哪天字段上线了,这里换成真值 ——
 * 判据会盯着改」,但全仓没有一条判据真的盯着:
 *   · `RoomState` 是否仍只有 `roomId / meta / players / wildlife / bosses`:零判据(grep `rooms|devices` 对 tests 零命中);
 *   · boot.ts 的 `rushAuthorityInput()` 三项是不是 null:零判据(grep `rushAuthorityInput` 对 tests 零命中);
 *   · 三个 `rushReadinessOf(` 调用点是不是都带着缺口说明:WS-FND-151-9 只验「文本里有 `rushReadinessOf(` 与 `RUSH_SNAPSHOT_GAP`」,
 *     第四个调用点漏带说明、或某个调用点换成别的输入,它都看不出来;
 *   · 三条标签里的物品号(506 汤锅 / 508 披萨炉 / 507 切菜台 / 519)与服务端 `stepRushEntry` 的判序、站格口径(八邻)是否仍对得上:
 *     151-5 的断言消息写「判序与 stepRushEntry 一致」,但没有任何一行读过服务端。
 * 后果:服务端把站格口径改成两格、或 wire 上线了房间字段而面板仍报「?」,玩家看到的清单就悄悄说谎了。
 *
 * 守住的是六条语义:
 *   1 `RoomState` 的字段恰五个、`RoomMetaState` 恰六个,全文件没有 rooms / devices(含「改坏要变红」的负对照)
 *   2 boot.ts 的 `rushAuthorityInput()` 恰一处、键恰为三条件的 id 且同序、值全是 null(含负对照)
 *   3 boot.ts 里每一个 `rushReadinessOf(` 调用点都是 `(rushAuthorityInput(), RUSH_SNAPSHOT_GAP)`,且恰三处
 *   4 服务端物品号与食堂配方:`SOUP_POT_ID / KITCHEN_TABLE_ID / PIZZA_OVEN_ID` = 506 / 507 / 508,`COZY_CANTEEN` 必需件 = 506 + 519,
 *     前两条标签里的号由它们拼出来,逐字相同
 *   5 `stepRushEntry` 的判序:食堂 → 汤锅 → 披萨炉 → 切菜台 → 玩家所在格 → 八邻(含负对照)
 *   6 缺口说明的事实声称(RoomState / rooms / devices / 未知)与 1、2 同向:声称「无房间字段」的同时 wire 确实没有
 *
 * 读真实源码文本:`shared/types/wire.ts`、`client/src/three/boot.ts`、`server/src/combat/cooking.ts`、`server/src/sim/world_sim.ts`;
 * 只读文本、不 import 它们(boot.ts 会拉进 three,ui 不许依赖 three;server 不进客户端判据的边表)。
 * 期望值是字面量,或「由另一端的源码文本 / 内容表」独立给出的数,不从被测模块取。
 *
 * 不钉的东西(钉了就是把实现写成期望):
 *   · `rushReadinessOf` 的纯逻辑(WS-FND-151-5 与 WS-FND-646 已钉);
 *   · 世界侧开工后的流程(`startRushRun` 之后)。
 *
 * 运行:`tsx tests/WS-FND-647-rush-snapshot-gap-lock.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ROOM_RECIPES } from '../shared/constants/bosses.ts';
import {
  RUSH_SNAPSHOT_GAP,
  RUSH_START_CONDITIONS,
} from '../client/src/ui/rush_readiness.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** 只留代码行:整行是注释(`*` / `/*` / `//` 开头)的丢掉。boot.ts 有字符串里带 `/*` 的风险,所以不用全文正则去注释。 */
const codeLines = (raw: string): string => raw
  .split('\n')
  .filter((l) => {
    const t = l.trim();
    return !(t.startsWith('*') || t.startsWith('/*') || t.startsWith('//'));
  })
  .join('\n');

/** 恰出现一次才替换;出现次数不对本身就是失败(锚点漂了要立刻知道)。 */
const once = (c: string, from: string, to: string): string => {
  ok(c.split(from).length === 2, `前提:源码里恰有一处 \`${from}\``);
  return c.replace(from, () => to);
};

/** 从 `header` 起到第一个 `endMark` 为止的片段;`header` 必须恰有一处。 */
const slice = (raw: string, header: string, endMark: string): string => {
  ok(raw.split(header).length === 2, `前提:恰有一处 \`${header}\``);
  const i = raw.indexOf(header);
  const j = raw.indexOf(endMark, i);
  ok(j > i, `前提:\`${header}\` 之后有 \`${endMark.trim()}\``);
  return raw.slice(i, j);
};

/** interface 体里的字段名(两格缩进的 `name:` / `name?:`)。 */
const fieldsOf = (raw: string, name: string): string[] => {
  const body = slice(raw, `export interface ${name} {`, '\n}');
  return [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]!);
};

const wire = src('../shared/types/wire.ts');
const boot = src('../client/src/three/boot.ts');
const cooking = src('../server/src/combat/cooking.ts');
const world = src('../server/src/sim/world_sim.ts');

test('FND647-1 `RoomState` 仍只有五个字段、`RoomMetaState` 仍只有六个;wire.ts 全文没有 rooms / devices', () => {
  eq(fieldsOf(wire, 'RoomState'), ['roomId', 'meta', 'players', 'wildlife', 'bosses'], 'RoomState 的字段(今天的线快照)');
  eq(fieldsOf(wire, 'RoomMetaState'), ['tick', 'chunkVersions', 'partyMode', 'partyTimer', 'scoreA', 'scoreB'], 'RoomMetaState 的字段');

  /* 判据本体写成函数,下面再对「注入一个 rooms 字段」的文本跑一遍,证明它真会红 */
  const detector = (w: string): boolean => {
    const f = fieldsOf(w, 'RoomState');
    return f.join(',') === 'roomId,meta,players,wildlife,bosses' && !/\b(rooms|devices)\b/.test(codeLines(w));
  };
  ok(detector(wire), '真 wire.ts 通过检测');
  const withRooms = once(wire, '  bosses: BossState[];\n}', '  bosses: BossState[];\n  rooms: RoomSnapshot[];\n}');
  ok(!detector(withRooms), '注入(RoomState 多一个 rooms 字段)后检测必须转红 ⇒ 提醒同轮换掉 boot 的 null 输入并删缺口说明');
  const withDevices = once(wire, '  bosses: BossState[];\n}', '  bosses: BossState[];\n  devices: DeviceCell[];\n}');
  ok(!detector(withDevices), '注入(多一个 devices 字段)后检测必须转红');
});

test('FND647-2 boot.ts 的 `rushAuthorityInput()` 恰一处;键 = 三条件 id(同序),值全是 null', () => {
  const block = codeLines(slice(boot, 'const rushAuthorityInput = (): RushReadinessInput => ({', '});'));
  /* 键提取同时收 `k: v` 与简写 `k,`(简写没有值,用 `<简写>` 占位)⇒ 往 `rushAuthorityInput()` 里
     塞一个简写键会让下面逐字的 eq 变红,而不是被「只认 k:」的正则悄悄漏掉。 */
  const entries = [
    ...[...block.matchAll(/^\s*(\w+):\s*([^,\n]+),?\s*$/gm)].map((m) => [m[1]!, m[2]!.trim()] as const),
    ...[...block.matchAll(/^\s*(\w+)\s*,\s*$/gm)].map((m) => [m[1]!, '<简写>'] as const),
  ];
  eq(entries, [['canteen', 'null'], ['stations', 'null'], ['actorAtStation', 'null']], '三项键值逐字:全部是 null(= 未知)');
  eq(entries.map((e) => e[0]), RUSH_START_CONDITIONS.map((c) => c.id), '键与条件表的 id 同序同名(不会喂错位)');

  /* 负对照:有一项换成真值 / 假值,检测必须红 */
  const detector = (b: string): boolean => {
    const blk = codeLines(slice(b, 'const rushAuthorityInput = (): RushReadinessInput => ({', '});'));
    return /canteen:\s*null,/.test(blk) && /stations:\s*null,/.test(blk) && /actorAtStation:\s*null,/.test(blk);
  };
  ok(detector(boot), '真 boot.ts 通过检测');
  ok(!detector(once(boot, '    canteen: null,', '    canteen: true,')), '注入(canteen 假装知道)后检测必须转红');
  ok(!detector(once(boot, '    stations: null,', '    stations: false,')), '注入(stations 假装 0)后检测必须转红 ⇒ 玩家会反复去拆重建一个可能早已满足的条件');
});

test('FND647-3 boot.ts 里每个 `rushReadinessOf(` 调用点都是 `(rushAuthorityInput(), RUSH_SNAPSHOT_GAP)`,恰三处', () => {
  const code = codeLines(boot);
  const all = code.split('rushReadinessOf(').length - 1;
  const full = code.split('rushReadinessOf(rushAuthorityInput(), RUSH_SNAPSHOT_GAP)').length - 1;
  eq(all, 3, '调用点恰三处(汇总行 / 面板 / 点击提示);新增一处要同轮更新这里');
  eq(full, 3, '三处都喂 rushAuthorityInput() 且都带缺口说明(漏带说明 ⇒ 玩家只见「?」不见原因)');
  ok(code.includes('RUSH_SNAPSHOT_GAP,'), 'import 里有 RUSH_SNAPSHOT_GAP');

  /* 负对照:把一处调用的说明去掉,计数必须对不上 */
  const dropped = once(boot, 'rush: rushReadinessOf(rushAuthorityInput(), RUSH_SNAPSHOT_GAP),', 'rush: rushReadinessOf(rushAuthorityInput()),');
  const droppedFull = codeLines(dropped).split('rushReadinessOf(rushAuthorityInput(), RUSH_SNAPSHOT_GAP)').length - 1;
  eq(droppedFull, 2, '注入(面板那处漏带说明)后完整调用只剩 2 处 ⇒ 判据转红');
});

test('FND647-4 服务端物品号与食堂配方:标签里的 506 / 507 / 508 / 519 逐字对得上', () => {
  const pot = /export const SOUP_POT_ID = (\d+);/.exec(cooking)?.[1];
  const table = /export const KITCHEN_TABLE_ID = (\d+);/.exec(cooking)?.[1];
  const oven = /export const PIZZA_OVEN_ID = (\d+);/.exec(cooking)?.[1];
  eq([pot, table, oven], ['506', '507', '508'], '汤锅 / 切菜台 / 披萨炉 的物品号(服务端 cooking.ts)');

  const canteen = ROOM_RECIPES.find((r) => r.key === 'COZY_CANTEEN');
  ok(canteen !== undefined, '内容表里有 COZY_CANTEEN');
  eq([...canteen!.required], [506, 519], 'COZY_CANTEEN 必需件 = 汤锅 506 + 长餐桌 519');

  /* 标签由服务端 / 内容表的号拼出来,逐字相同 */
  const [lblCanteen, lblStations] = RUSH_START_CONDITIONS.map((c) => c.label);
  eq(lblCanteen, `食堂建成(COZY_CANTEEN:${canteen!.required[0]} 汤锅 + ${canteen!.required[1]})`, '第一条标签的号来自食堂配方');
  eq(lblStations, `三工位在场(${pot} 汤锅 / ${oven} 披萨炉 / ${table} 切菜台)`, '第二条标签的号与顺序来自 cooking.ts(汤锅 / 披萨炉 / 切菜台)');
});

test('FND647-5 服务端 `stepRushEntry` 的判序与站格口径:食堂 → 汤锅 → 披萨炉 → 切菜台 → 玩家所在格 → 八邻', () => {
  const header = 'private stepRushEntry(): void {';
  const detector = (w: string): boolean => {
    const body = codeLines(slice(w, header, '\n  }\n'));
    const marks = [
      "r.key === 'COZY_CANTEEN'",
      'deviceTileOf(SOUP_POT_ID)',
      'deviceTileOf(PIZZA_OVEN_ID)',
      'deviceTileOf(KITCHEN_TABLE_ID)',
      'playerCellOf(pid)',
      'Math.abs(c.x - cell.x) <= 1 && Math.abs(c.y - cell.y) <= 1',
    ];
    const at = marks.map((m) => body.indexOf(m));
    return at.every((v, i) => v >= 0 && (i === 0 || at[i - 1]! < v))
      && body.includes('pot !== null && furnace !== null && cutter !== null');
  };
  ok(detector(world), '真 world_sim.ts 的 stepRushEntry 通过检测(判序与八邻口径)');

  /* 负对照:改食堂配方键 / 站格口径 / 少一个工位,检测必须红 */
  ok(!detector(once(world, "r.key === 'COZY_CANTEEN')) return;\n    const pot", "r.key === 'FORGE_MASTER')) return;\n    const pot")),
    '注入(开工前置不再认食堂)后检测必须转红 ⇒ 第一条标签作废');
  ok(!detector(once(world, '<= 1 && Math.abs(c.y - cell.y) <= 1)) { actorAtStation = true; break; }', '<= 2 && Math.abs(c.y - cell.y) <= 1)) { actorAtStation = true; break; }')),
    '注入(站格口径放宽到两格)后检测必须转红 ⇒ 第三条标签的「站在工位格上」不再成立');
  ok(!detector(once(world, 'const stationsReady = pot !== null && furnace !== null && cutter !== null;', 'const stationsReady = pot !== null && furnace !== null;')),
    '注入(三工位只要两个)后检测必须转红 ⇒ 第二条标签的「三工位」不再成立');
});

test('FND647-6 缺口说明的事实声称与 wire / boot 同向:声称 RoomState 无 rooms / devices 的同时,wire 确实没有、boot 确实报未知', () => {
  ok(RUSH_SNAPSHOT_GAP.includes('RoomState'), '说明点名 RoomState');
  ok(RUSH_SNAPSHOT_GAP.includes('rooms') && RUSH_SNAPSHOT_GAP.includes('devices'), '说明点名 rooms 与 devices');
  ok(RUSH_SNAPSHOT_GAP.includes('未知'), '说明写明后果是「未知」');

  /* 三方一致:说明说「没有」⇔ wire 全文没有 ⇔ boot 三项全 null。任一方先变,前面的 test 红,这里给出同向的总判断。 */
  const claimsAbsent = /无 rooms\/devices/.test(RUSH_SNAPSHOT_GAP);
  const wireAbsent = !/\b(rooms|devices)\b/.test(codeLines(wire));
  const bootAllNull = ['canteen', 'stations', 'actorAtStation']
    .every((k) => new RegExp(`${k}:\\s*null,`).test(codeLines(slice(boot, 'const rushAuthorityInput = (): RushReadinessInput => ({', '});'))));
  eq([claimsAbsent, wireAbsent, bootAllNull], [true, true, true], '说明 / wire / boot 三方同向:今天都是「没有 ⇒ 未知」');
});

report('WS-FND-647');
