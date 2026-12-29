/**
 * WS-FND-405 · L7「章末 Boss 见证」只记账的接线源码钉(V7 / L7)。
 *
 * 这是源码文本钉,不是运行读数:运行行为由 400 ~ 404 钉。这里钉「新代码放在哪、没放在哪」,
 * 因为本车道的范围裁定是**只记账、不开门**,而「没开门」是一个否定命题,只有文本扫描才能长期守住:
 *   1 订阅:`index.ts` 恰 1 处调用、1 行 import,紧跟在主线订阅之后 / 在 modify_town 的 import 之后;`setStoryWiring` 那行字面不变
 *   2 发射:`world_sim.ts` 恰 1 处,落在 `settleBossDefeat` 里 `crowd` 之后、`rollLoot` 之前,只对 `contributed` 的人发;不借 `mainline_boss_progress`
 *   3 没有任何开门接线:全 `server/src` 里没有门表 / 门谓词的名字;`story_quests.ts`、`story_wiring.ts`、`mainline_wiring.ts` 不提见证;
 *     `storyViewFor` 的签名与函数体不提见证;`MAINLINE_BUS_KIND` 仍是六条
 *   4 房间:非空账判据多一条;组装快照与离场事实读口各读一次、只在读回里写一次
 *   5 库层:`$qp` 字面量只在常量定义处出现一次,`PLAYER_LEDGER_VERSION` 字面仍是 1
 *   6 依赖纪律:`npc_talk.ts` 与 `room.ts` 不 import `events/`(`net` 的允许依赖里没有 `events`),`forgetNpcTalk` 一并清见证账
 *
 * 每条钉的锚点都在实现后用 `grep -cF` 数到恰好 1 次(见 d7impl_findings.md 的变异节)。
 * 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。
 *
 * 运行:`node tests/WS-FND-405-story-witness-wiring-pins.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS,见 lane_verify.sh)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { MAINLINE_BUS_KIND } from '../server/src/quests/mainline_wiring.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/** 读不到就返回空串(让断言变红,而不是让整个套件在加载期抛)。 */
const raw = (rel: string): string => {
  try {
    return readFileSync(`${ROOT}${rel}`, 'utf8');
  } catch {
    return '';
  }
};
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const src = (rel: string): string => strip(raw(rel));
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
/** 从 `head` 起到下一个 `tail`(不含)的片段;锚点不在就返回空串。 */
function between(hay: string, head: string, tail: string): string {
  const i = hay.indexOf(head);
  if (i < 0) return '';
  const j = hay.indexOf(tail, i + head.length);
  return j < 0 ? '' : hay.slice(i, j);
}

const INDEX = src('server/src/index.ts');
const WS = src('server/src/sim/world_sim.ts');
const TALK = src('server/src/net/actions/npc_talk.ts');
const ROOM = src('server/src/net/room.ts');
const REPO = src('server/src/db/repo.ts');
const WITNESS = src('server/src/npc/story_witness.ts');

test('FND405-1 index.ts:订阅恰 1 处、import 恰 1 行;位置不挪动旧行;setStoryWiring 那行字面不变', () => {
  eq(count(INDEX, 'attachStoryWitness(sim.bus, roomId);'), 1, '订阅调用恰 1 处');
  eq(count(INDEX, 'attachStoryWitness'), 2, 'attachStoryWitness 在 index.ts 里只出现 import + 调用两次');
  /* 同一行后来还带上了普通账本作用域等具名导入;这里要求见证订阅排在第一个、整条 import 单行。 */
  ok(/^import \{ attachStoryWitness(?:, \w+)* \} from '\.\/net\/actions\/npc_talk\.ts';$/m.test(INDEX), 'import 是独立一行,带 .ts 后缀');
  ok(/import \{ townSafeRadiusProvider \} from '\.\/net\/actions\/modify_town\.ts';\s*import \{ attachStoryWitness(?:, \w+)* \} from '\.\/net\/actions\/npc_talk\.ts';/.test(INDEX),
    'import 紧跟 modify_town 那行之后(远离 a7impl 在 120 行附近的插入点,合并时不相邻)');
  ok(/sim\.attachMainlineView\(attachMainline\(sim\.bus\)\);\s*attachStoryWitness\(sim\.bus, roomId\);/.test(INDEX),
    '订阅紧跟主线订阅之后(同一条总线、同一次装配、同样跨 rebuildWorld 存活)');
  eq(count(INDEX, 'sim.attachMainlineView(attachMainline(sim.bus));'), 1, '主线订阅行恰 1 处且字面未动');
  eq(count(INDEX, 'setStoryWiring({ table: STORY_QUESTS, spots: STORY_NPC_SPOTS });'), 1, '★ setStoryWiring 仍恰这一行:没有第三个入参(没有门表)');
});

test('FND405-2 world_sim.ts:发射恰 1 处,在 crowd 之后、rollLoot 之前,只对 contributed 的人发,不借主线 Boss 事件', () => {
  eq(count(WS, 'this.emitStoryWitness('), 1, '调用恰 1 处');
  eq(count(WS, 'this.bus.emit(STORY_BOSS_WITNESS_KIND'), 1, '总线发射口恰 1 处(私有发射口内)');
  ok(/private emitStoryWitness\(userId: string, bossId: string\): void \{\s*if \(typeof userId !== 'string' \|\| userId\.length === 0\) return;\s*this\.bus\.emit\(STORY_BOSS_WITNESS_KIND, storyBossWitnessPayload\(userId, bossId\), userId\);\s*\}/.test(WS),
    '发射口与 emitMainline 同形:空 userId 不发,source = userId,负载走构造器');
  const settle = between(WS, 'private settleBossDefeat(', '\n  }\n');
  ok(settle.length > 400, '前提:能取到 settleBossDefeat 函数体');
  const iCrowd = settle.indexOf('const crowd = ');
  const iEmit = settle.indexOf('this.emitStoryWitness(');
  const iLoot = settle.indexOf('this.bossRaid.rollLoot(');
  ok(iCrowd >= 0 && iEmit > iCrowd && iLoot > iEmit, `顺序 crowd(${iCrowd}) < 见证(${iEmit}) < rollLoot(${iLoot}):与经验 / 战利品同一份参战者名单`);
  ok(/for \(const p of participants\) \{\s*if \(p\.contributed\) this\.emitStoryWitness\(p\.id, bossId\);\s*\}/.test(settle),
    '★ 只对 p.contributed 的人发(在半径内、不在打盹名单、在房内),不对整本账发');
  ok(/const body = this\.physics\.bodies\.get\(id\);\s*if \(body === undefined\) continue;/.test(settle), '已离房的人在上游被 continue 跳过,不会进 participants');
  eq(count(WS, 'MAINLINE_BUS_KIND.bossProgress'), 1, '★ 主线 Boss 事件仍恰 1 处(见证没有借它:它只认最后一击者)');
  ok(WS.includes("from '../npc/story_witness.ts'"), 'world_sim 从 npc/story_witness.ts import(sim → npc 边表已允许)');
});

test('FND405-3 ★ 没有开门接线:无门表 / 门谓词的名字,守者与主线状态机不提见证', () => {
  const GATE = /witnessGate|WITNESS_GATE|witness_gate|storyWitnessGate|WitnessGates/i;
  const dir = `${ROOT}server/src`;
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
  ok(files.length > 100, `前提:扫到足够多的 server 源文件(实得 ${files.length})`);
  const hits: string[] = [];
  for (const f of files) {
    const text = strip(raw(`server/src/${f}`));
    if (GATE.test(text)) hits.push(f);
    if (/process\.env\.[A-Z_]*WITNESS/.test(text)) hits.push(`${f}(环境变量开关)`);
  }
  eq(hits, [], '全 server/src 里没有门表 / 门谓词 / 环境变量开关');

  for (const f of ['server/src/npc/story_quests.ts', 'server/src/npc/story_wiring.ts', 'server/src/quests/mainline_wiring.ts', 'server/src/npc/story_quest_data.ts']) {
    const text = src(f);
    ok(text.length > 200, `前提:读到了 ${f}`);
    ok(!/witness/i.test(text), `${f} 不提见证(没开门、没动状态机)`);
  }
  eq(Object.keys(MAINLINE_BUS_KIND).length, 6, 'MAINLINE_BUS_KIND 仍是六条(见证事件不挤进主线事件表)');

  const view = between(TALK, 'function storyViewFor(', '\n}\n');
  ok(view.length > 100, '前提:能取到 storyViewFor 函数体');
  ok(!/witness/i.test(view), '★ storyViewFor 不读见证(门默认关 = 出牌、头顶标记、回执与改前逐位相同的依据)');
  ok(TALK.includes('storyViewFor(npc, quests)'), '398:91 钉的字面仍在');
  ok(/function storyViewFor\(near: NpcDef, quests: [^)]*\)/.test(TALK), 'storyViewFor 仍是两个入参(没有第三参)');
  const marks = between(TALK, 'export function npcStoryMarksOf(', '\n}\n');
  ok(!/witness/i.test(marks), '头顶标记读口不读见证');
});

test('FND405-4 room.ts:非空账判据多一条;读见证在组装快照与离场事实读口各一次,写见证只在读回里一次', () => {
  /* 空账分支后来多了 `!visit` 和「真零账」出口,不再是一句 `continue`;要钉的仍是:见证为空才进这个分支。 */
  ok(/if \(!visit && sum === 0 && total === 0 && Object\.keys\(quests\)\.length === 0 && mainline === 0 && witness\.length === 0\) \{/.test(ROOM),
    '★ 只剩见证的人也要导出(否则只见证过 Boss、背包为空的人落不了账)');
  /* 分支里「跳过导出」的内层判断也要钉住:少了它,差事账没读回来的人会被当成真零账导出,可能盖掉库里已存的账。 */
  ok(/witness\.length === 0\) \{\s*if \(source !== ASSET_LEDGER_EXPORT \|\| this\.questUnread\.has\(userId\) \|\|\s*this\.ordinaryExactEmptyBag\(userId\) === undefined\) continue;/.test(ROOM),
    '★ 空账分支:非资产导出、差事账没读回、背包没证实扣空,任一成立都跳过导出');
  /* 读取有两处,各有归属:组装落盘快照一处,离场事实读口一处(#1054,离场玩家的重试落盘用)。多一处、或任一处挪走,都要红。 */
  eq(count(ROOM, 'storyWitnessOf('), 2, '读见证账全文件只此两处');
  eq(count(between(ROOM, 'private ordinaryPersonalDepartureFacts(', '\n  }\n'), 'storyWitnessOf('), 1, '离场事实读口里恰一处');
  eq(count(ROOM, 'restoreStoryWitness('), 1, '写见证账只在读回里一处');
  ok(/import \{[^}]*\brestoreStoryWitness\b[^}]*\bstoryWitnessOf\b[^}]*\} from '\.\/actions\/npc_talk\.ts';|import \{[^}]*\bstoryWitnessOf\b[^}]*\brestoreStoryWitness\b[^}]*\} from '\.\/actions\/npc_talk\.ts';/.test(ROOM),
    '从已有的 ./actions/npc_talk.ts import(同目录,无新边)');
  ok(ROOM.includes('lastWitnessRestore'), '有读回读数 lastWitnessRestore');
  ok(!/from '\.\.\/events\//.test(ROOM), 'room.ts 不 import events/(net 的允许依赖里没有 events)');
  /* `exportPlayerLedgers` 现在只是转调,组装快照的是 `collectPlayerLedgers`:先钉住转调,再到方法体里查。 */
  ok(/\n  exportPlayerLedgers\(\): Map<string, PlayerLedgerSnapshot> \{\s*return this\.collectPlayerLedgers\(\);\s*\}/.test(ROOM),
    '导出口仍走同一个组装方法');
  const exp = between(ROOM, 'private collectPlayerLedgers(', '\n  }\n');
  ok(exp.includes('storyWitnessOf('), '读见证账就在这个组装方法里');
  ok(exp.includes('mergeStoredWitness'), '带「差事账未读回」标记的人,导出时多带 mergeStoredWitness(读失败取并集)');
});

test('FND405-5 repo.ts:$qp 字面量只在常量定义处出现一次;$v 仍是 1', () => {
  eq(count(REPO, "'$qp'"), 1, "'$qp' 字面量恰 1 处(只在常量定义)");
  eq(count(REPO, "export const PLAYER_LEDGER_WITNESS_KEY = '$qp';"), 1, '常量定义恰 1 处');
  eq(count(REPO, 'export const PLAYER_LEDGER_VERSION = 1;'), 1, '★ PLAYER_LEDGER_VERSION 字面仍是 1(不升版本)');
  ok(REPO.includes('mergeStoredWitnessInto('), '并入逻辑是独立函数 mergeStoredWitnessInto');
  eq(count(REPO, 'function mergeStoredQuestsInto('), 1, '既有 mergeStoredQuestsInto 仍恰 1 处');
});

test('FND405-6 依赖纪律:新模块与 npc_talk 不引入 events 边;forgetNpcTalk 一并清见证账;订阅只订一个种类', () => {
  ok(WITNESS.length > 200, '前提:story_witness.ts 存在');
  ok(!/from '[^']*events\//.test(TALK), 'npc_talk.ts 不 import events/(订阅函数用结构类型)');
  ok(!/from '[^']*events\//.test(WITNESS), 'story_witness.ts 不 import events/');
  ok(TALK.includes("from '../../npc/story_witness.ts'"), 'npc_talk 从 npc/story_witness.ts 取种类与解析器(net → npc 边表已允许)');
  const forget = between(TALK, 'export function forgetNpcTalk(', '\n}\n');
  ok(forget.includes('witnessFor(owner).delete('), '★ forgetNpcTalk 一并清见证账(318 的 processDies 靠它模拟进程被杀)');
  ok(/function witnessFor\(owner\?: RoomState\): Map<string, Set<string>> \{\s*return ordinaryNpcLedgerFor\(owner\)\?\.witness \?\? WITNESS_LEDGER;\s*\}/.test(TALK),
    '★ 不带房间状态时清的就是进程内那本 WITNESS_LEDGER');
  const attach = between(TALK, 'export function attachStoryWitness(', '\n}\n');
  ok(attach.length > 60, '前提:能取到 attachStoryWitness 函数体');
  eq(count(attach, '.on('), 1, '订阅函数里恰 1 次 .on(');
  ok(attach.includes('STORY_BOSS_WITNESS_KIND'), '订的是见证事件的种类,不是通配');
  ok(!/\.on\('\*'|\.on\("\*"|\.on\('mainline/.test(attach), '不订通配、不订主线种类');
});

report('WS-FND-405');
