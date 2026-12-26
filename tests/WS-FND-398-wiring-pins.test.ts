/**
 * WS-FND-398 · 新帧 `{t:'npcStory'}` 的接线源码钉(L6 / G48)。**只增补**:不改 284 / 294 / 311 / 235 的任何断言,
 * 它们钉的旧字面量在新增代码之后必须仍在、仍相邻、仍是原来的次数;本套件另钉「新代码放在哪」。
 *
 * 为什么要把位置也钉住(而不是只钉「有这句话」):
 *   - 新连接字段插进 `npcSeen: null,` 之前 ⇒ 284:581 / 311:666 的连续字面失配;
 *   - `pushNpcStory(c);` 插在 `pushNpcQuests(c);` 与 `pushMainline(c);` 之间 ⇒ 311:665 的相邻关系破;
 *   - 注入句插在 902 行与 `const mainlineLine` 之间 ⇒ 311:648 破;落进 296 / 305 / 307 摘段或 `onWelcome` / `inputStep` / `onReject` 体
 *     ⇒ 那些套件把真源码摘出来在假环境里执行,段里多出自由标识符就是 `is not defined`;
 *   - `DownlinkText` 中间夹分号 ⇒ 235:284 的正则失配。
 *   这些「不红」的判断来自第 26 节的推演,本套件把它变成每次都会跑的判据:位置错放一格就红。
 *
 * ⚠️ 诚实边界:这是源码文本钉,不是真浏览器读数;头顶标识的实际变化由真浏览器取证车道量。
 * 守的事:
 *   1  ws_server:新推送函数、指纹进整个 s、调用恰三处且各自紧跟 pushMainline、连接字段只追加在 npcSeen 之后、不新增 import
 *   2  room / npc_talk:房间读口的成员门 + 读失败守卫 + 表空守卫;读口体里不读背包、不写账本
 *   3  session:帧声明 / DownlinkText 追加 / 分发位置在 clock 之后 reject 之前 / 独立回调与读数
 *   4  main:收帧、注入句的位置与全文、不进任何摘段 / 注入清单体
 *   5  boot:默认值、BootHandle 声明与实现、合并三句紧跟旧三句
 *   6  依赖纪律:npc_quest_progress / action_entry 仍零 import;main 不 import 服务端;ws_server 不 import npc/
 *   7  note 显示:两条路径各自的限定与前缀在源码里
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-398-wiring-pins.test.ts
 */

import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文判会让判据恒真。 */
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
/** 从 `head` 起到下一个 `tail`(不含)的片段;锚点不在就返回空串,让后面的断言变红而不是抛。 */
function between(hay: string, head: string, tail: string): string {
  const i = hay.indexOf(head);
  if (i < 0) return '';
  const j = hay.indexOf(tail, i + head.length);
  return j < 0 ? '' : hay.slice(i, j);
}

const WS = strip(src('server/src/net/ws_server.ts'));
const ROOM = strip(src('server/src/net/room.ts'));
const TALK = strip(src('server/src/net/actions/npc_talk.ts'));
const SESSION = strip(src('client/src/net/session.ts'));
const MAIN_RAW = src('client/src/main.ts');
const MAIN = strip(MAIN_RAW);
const BOOT = strip(src('client/src/three/boot.ts'));
const PROGRESS = strip(src('client/src/stage/npc_quest_progress.ts'));
const ENTRY = strip(src('client/src/net/action_entry.ts'));

test('FND398-1 ws_server:新推送函数独立于旧函数;指纹覆盖整个 s;调用恰三处且各自紧跟 pushMainline;连接字段只追加在 npcSeen 之后', () => {
  const body = between(WS, 'const pushNpcStory = (c: WsConn): boolean => {', '\n  };');
  ok(body.length > 200, '前提:能取到 pushNpcStory 的函数体');
  ok(body.includes('const read = opts.room.npcStoryOf;'), '读口取自房间的可选方法 npcStoryOf');
  ok(/typeof read !== 'function' \|\| c\.userId === null\) return false;/.test(body), '读口缺席 / 没有 userId ⇒ 一帧不发');
  ok(/catch \(e\) \{\s*log\('action', `npcStoryOf 抛错/.test(body) && /return false;\s*\}\s*if \(marks === null\) return false;/.test(body), '抛错只记日志返回 false;null ⇒ 不发');
  eq(count(body, 'const sig = JSON.stringify(s);'), 1, '★ 指纹 = 整个 s 的 JSON(a / d / n 全进指纹;只对其中一组取串,另两组变了就永远不重发)');
  ok(/if \(sig === c\.npcStorySig\) return false;\s*c\.npcStorySig = sig;\s*sendJson\(c, \{ t: 'npcStory', s \}\);/.test(body), '指纹比对 → 记指纹 → 发帧,顺序固定');
  ok(/if \(marks\.a\.length > 0\) s\.a = marks\.a;\s*if \(marks\.d\.length > 0\) s\.d = marks\.d;\s*if \(Object\.keys\(marks\.n\)\.length > 0\) s\.n = marks\.n;/.test(body), '稀疏规则:三组空则缺席,键序 a → d → n');
  eq(count(WS, "t: 'npcStory'"), 1, '只在一处写 t:\'npcStory\'');
  eq(count(WS, "t: 'npcQuests'"), 1, '旧帧的 t:\'npcQuests\' 仍恰 1 处(284:375)');
  ok(WS.includes("sendJson(c, { t: 'npcQuests', s });"), '旧帧的 sendJson 字面仍在(284:376)');

  eq(count(WS, 'pushNpcStory(c);'), 3, '推送恰好三处调用(握手 / 动作回执后 / 200ms 门)');
  eq([...WS.matchAll(/pushMainline\(c\);\s*pushNpcStory\(c\);/g)].length, 3, '三处都紧跟在 pushMainline(c); 之后(新调用不插进旧顺序中间)');
  eq(count(WS, 'pushNpcQuests(c);'), 3, '旧推送仍恰三处(284:580)');
  eq([...WS.matchAll(/pushNpcQuests\(c\);\s*pushMainline\(c\);/g)].length, 3, '旧两个推送仍相邻(311:665)');
  eq(count(WS, 'pushMainline(c);'), 3, 'pushMainline(c); 仍恰三处(311:664)');
  ok(!/pushNpcQuests\(c\);\s*pushNpcStory\(c\);/.test(WS), '新调用不紧贴在 pushNpcQuests(c); 之后');

  ok(WS.includes("npcQuestsSig: '', npcSeen: null, npcStorySig: '',"), '★ 新连接字段追加在 npcSeen: null, 之后,初值空串(握手首帧必发)');
  ok(WS.includes("mainlineSig: '', npcQuestsSig: '', npcSeen: null,"), '旧连续字面未破(284:581 / 311:666)');
  eq(count(WS, 'npcStorySig: string;'), 1, 'WsConn 声明了 npcStorySig');
  ok(/npcStoryOf\?\(userId: string\):/.test(WS), 'WsRoomLike 里新读口是可选的(测试桩 / 旧房间实现不必有)');
  ok(/npcQuestsOf\?\(userId: string\)/.test(WS), '旧读口声明仍在(284:582)');
  ok(!/from '[^']*\/npc\//.test(WS) && !/from '[^']*quests\//.test(WS), 'ws_server 不 import npc/ 与 quests/(结构类型内联,不新增边)');
});

test('FND398-2 room / npc_talk:房间读口 = 成员门 + 读失败守卫 + 同一个纯读口;纯读口的表空守卫;读口体里不读背包、不写账本', () => {
  ok(/npcStoryOf\(userId: string\): NpcStoryMarks \| null \{\s*if \(!this\.members\.has\(userId\)\) return null;\s*if \(this\.questUnread\.has\(userId\)\) return null;\s*return npcStoryMarksOf\(this\.id, userId, activeNpcs\(\), this\.state\);\s*\}/.test(ROOM),
    '★ 房间读口:成员门 → questUnread 守卫(读失败局返回 null)→ 同一个纯读口,名册取 activeNpcs()');
  ok(/npcQuestsOf\(userId: string\): Record<string, QuestStatus> \| null \{\s*if \(!this\.members\.has\(userId\)\) return null;\s*return npcQuestStatesOf\(this\.id, userId, activeNpcs\(\), this\.state\);/.test(ROOM),
    '旧读口体只多传房间状态(与 284 同一钉法;读失败局仍报 available,309 / 430 钉着)');
  ok(/import \{[^}]*\bnpcStoryMarksOf\b[^}]*\} from '\.\/actions\/npc_talk\.ts';/.test(src('server/src/net/room.ts')), 'room 从已有的 ./actions/npc_talk.ts import 新读口(同目录,无新边)');

  eq(count(TALK, 'export function npcStoryMarksOf('), 1, '纯读口只导出一处');
  const body = between(TALK, 'export function npcStoryMarksOf(', '\n}\n');
  ok(body.length > 200, '前提:能取到纯读口的函数体');
  ok(body.includes('if (storyTable().length === 0) return null;'), '★ 表空(默认 / 设计图世界)⇒ null:一帧不发、字节与改前相同的依据');
  ok(body.includes('storyViewFor(npc, quests)'), '★ 分类复用搭话同一个 storyViewFor(relayDueAt + currentQuestOf),不另写一套判定');
  ok(!/authoritativeStock|itemCountOf|applyInventory|setNpcTalkLedger|restoreNpcTalkQuests|mergeNpcTalkQuests|forgetNpcTalk/.test(body), '★ 只读:不读背包、不写账本');
  ok(/view\.kind === 'relay' && view\.to === npc\.id\) \{\s*d\.push\(npc\.id\);/.test(body), 'relay 收话人 ⇒ d(只在收话人处;发布者不进)');
  ok(/if \(st === 'available'\) a\.push\(npc\.id\);/.test(body), '可接 ⇒ a');
  ok(/else if \(st === 'accepted' && view\.need !== null\) n\[npc\.id\] = \[view\.need\.itemId, view\.need\.count\];/.test(body), '已接的 deliver / show ⇒ n = [物品id, 件数];report / relay 发布者没有需求物 ⇒ 不进');
});

test('FND398-3 session:帧声明、DownlinkText 追加(不夹分号)、分发在 clock 之后 reject 之前、独立回调与读数;旧回调签名不变', () => {
  ok(/interface NpcStoryFrame \{\s*t: 'npcStory';\s*s: unknown;\s*\}/.test(SESSION), '帧判别式声明');
  eq(count(SESSION, "t: 'npcStory'"), 1, '客户端只在一处声明这条帧的判别式');
  eq(count(SESSION, "t: 'npcQuests'"), 1, '旧帧判别式仍恰 1 处(284:381)');
  const dl = /type DownlinkText = [^;]*;/.exec(SESSION)?.[0] ?? '';
  ok(dl.includes('NpcStoryFrame') && dl.includes('AttackResultFrame') && dl.includes('NpcQuestsFrame'), `DownlinkText 在同一条语句里同时含新旧成员(实得:${dl.slice(0, 160)})`);
  ok(dl.endsWith('ClockFrame | NpcStoryFrame;'), '新成员追加在末尾(ClockFrame 之后、分号之前),235:284 的 [^;]* 正则不被夹断');
  const iClock = SESSION.indexOf("w.t === 'clock'");
  const iStory = SESSION.indexOf("w.t === 'npcStory'");
  const iReject = SESSION.indexOf("w.t === 'reject'");
  ok(iClock >= 0 && iStory > iClock && iReject > iStory, `★ 分发顺序 clock(${iClock}) < npcStory(${iStory}) < reject(${iReject}):新分支在链尾 else 之前,否则新帧会落进 onDrop「未知文本报文」`);
  ok(/w\.t === 'npcStory'\)\s*\{\s*applyNpcStoryFrame\(w\);/.test(SESSION), '分发分支把帧交给 applyNpcStoryFrame');
  ok(/w\.t === 'npcQuests'\)\s*\{\s*applyNpcQuestsFrame\(w\);/.test(SESSION), '旧分发分支不动(284:575)');
  ok(/opts\.events\.onNpcStory\?\.\(progress\);/.test(SESSION), '好帧 ⇒ onNpcStory(progress)');
  ok(/opts\.events\.onNpcQuests\?\.\(progress\);/.test(SESSION), '旧回调调用不动(284:576)');
  ok(SESSION.includes('onNpcStory?: (progress: NpcStoryProgress) => void;'), '事件表声明了独立回调 onNpcStory');
  ok(SESSION.includes('onNpcQuests?: (progress: NpcQuestProgress) => void;'), '★ 旧回调签名一字不动、不加第二参(284:577)');
  ok(/get npcStoryFrames\(\) \{ return npcStoryFrames; \}/.test(SESSION) && /get lastNpcStoryError\(\) \{ return lastNpcStoryError; \}/.test(SESSION), '两个读数的 getter 在');
  ok(/get npcQuestsFrames\(\) \{ return npcQuestsFrames; \}/.test(SESSION), '旧读数 getter 不动(284:578)');
  ok(src('client/src/net/session.ts').includes("import { parseNpcStoryFrame, type NpcStoryProgress } from '../stage/npc_quest_progress.ts';"), '新 import 另起一条(不塞进旧 import 的花括号)');
});

test('FND398-4 main:收帧一行、注入一句(全文)、位置在 mainlineLine.mount(root); 之后;不进 296 / 305 / 307 摘段与 onWelcome / inputStep / onReject 体', () => {
  eq(count(MAIN, 'let npcStoryProgress: NpcStoryProgress | null = null;'), 1, '进度状态起手 null(帧未到 ⇒ 不亮)');
  eq(count(MAIN, 'let npcStoryOwner: string | null = null;'), 1, '帧的主人起手 null');
  ok(/onNpcQuests: \(progress\) => \{ npcQuestProgress = progress; \},\s*onNpcStory: \(p\) => \{ npcStoryProgress = p; npcStoryOwner = playerId; \},/.test(MAIN), '收帧:旧回调一行不动,新回调紧随其后,把帧存下并记主人');
  const inject = 'handle.setNpcStoryOfferSource((n) => storyQuestOffer(storyProgressFor(npcStoryProgress, npcStoryOwner, playerId), n.id, (id) => haveDetail[String(id)] ?? 0));';
  eq(count(MAIN, inject), 1, '★ 注入句全文恰 1 处:背包件数读 haveDetail(与悬赏、旧差事同一份,背包变了问号同帧跟着变);换人由 storyProgressFor 裁决');
  eq(count(MAIN, 'setNpcStoryOfferSource('), 1, '只注入一次');
  eq(count(MAIN, 'setNpcQuestOfferSource('), 1, '旧注入仍恰 1 次(284:570)');
  ok(/handle\.setNpcQuestOfferSource\(\(n\) => staticQuestOffer\(npcQuestProgress, n, \(id\) => haveDetail\[String\(id\)\] \?\? 0\)\);\s*const mainlineLine = createMainlineLine\(\);\s*mainlineLine\.mount\(root\);/.test(MAIN),
    '★ 902 行整句与 mainlineLine 创建 / 挂载之间仍只有空白(311:648)');
  const iMount = MAIN.indexOf('mainlineLine.mount(root);');
  const iInject = MAIN.indexOf(inject);
  ok(iMount >= 0 && iInject > iMount, `★ 新注入在 mainlineLine.mount(root);(${iMount})之后(${iInject})`);
  ok(MAIN.indexOf('function pointerConsumedByUi(') > iInject || MAIN.indexOf('function pointerConsumedByUi(') < 0, '新注入没有跑到后面的函数体里');

  const seg296 = MAIN_RAW.slice(MAIN_RAW.indexOf('const alchemyPanel = createAlchemyPanel({'), MAIN_RAW.indexOf('if (coarsePointer) bountyPanel.mount(root);'));
  const seg307 = MAIN_RAW.slice(MAIN_RAW.indexOf('const touchActions = createTouchActions({'), MAIN_RAW.indexOf('handle.setBountyFactsSource('));
  ok(seg296.length > 500 && !/[Ss]tory/.test(seg296), `296 / 305 摘段(${seg296.length} 字符)里没有故事接线`);
  ok(seg307.length > 500 && !/[Ss]tory/.test(seg307), `307 摘段(${seg307.length} 字符)里没有故事接线`);
  const welcome = between(MAIN_RAW, 'onWelcome: (w) => {', 'onTerrainCollision');
  ok(welcome.length > 100 && !/[Ss]tory/.test(welcome), `onWelcome 体(${welcome.length} 字符;294 / 305 摘进 new Function)里没有故事接线(重连裁决靠 playerId 比较,不在这里)`);
  const inputStep = between(MAIN_RAW, 'const inputStep = ', 'const near = nearestWildlife(p);');
  ok(inputStep.length > 500 && !/[Ss]tory/.test(inputStep), `inputStep 段(${inputStep.length} 字符;261 / 295 / 300 摘进 new Function)里没有故事接线`);
  const onReject = between(MAIN_RAW, 'onReject: (r) => {', '/* ★ WS-FND-113 第 4 处:`epoch');
  ok(onReject.length > 100 && !/[Ss]tory/.test(onReject), `onReject 体(${onReject.length} 字符)里没有故事接线`);
  const onNpcQuestsCut = between(MAIN_RAW, 'onNpcQuests: (progress) => {', '},\n');
  ok(onNpcQuestsCut.length > 0 && !/[Ss]tory/.test(onNpcQuestsCut), 'onNpcQuests 摘段(305-reconnect-fold 起点后第一个 },\\n 收尾)不含新回调');
  eq(count(MAIN, 'toastActionOf('), 1, 'toastActionOf( 仍恰 1 次(249 / 271 / 312)');
  eq(count(MAIN, 'npcTalkTextOf('), 1, 'npcTalkTextOf( 仍恰 1 次(note 显示不新增调用点)');
  ok(!/from '\.\.\/server|from '\.\/server|server\/src/.test(MAIN), 'main.ts 不 import 服务端(311:659)');
  ok(MAIN_RAW.includes("import { storyProgressFor, storyQuestOffer, type NpcStoryProgress } from './stage/npc_quest_progress.ts';"), '新 import 另起一条,指向 ./stage/(244 边表 main → stage 本就存在)');
});

test('FND398-5 boot:默认 = 帧未到 = 不亮;BootHandle 声明与实现;合并三句紧跟旧三句且只置 true', () => {
  ok(BOOT.includes('let npcStoryOfferFor: (n: NpcWireDef) => StaticQuestOffer = (n) => storyQuestOffer(null, n.id, () => 0);'), '★ 未注入时的默认 = 帧未到口径(与旧默认故意相反:新居民没有 quest 字段,没有依据就不亮)');
  ok(BOOT.includes('setNpcStoryOfferSource: (fn: (n: NpcWireDef) => StaticQuestOffer) => void;'), 'BootHandle 声明了 setNpcStoryOfferSource');
  ok(/setNpcStoryOfferSource\s*:\s*\(fn\)\s*=>\s*\{\s*npcStoryOfferFor\s*=\s*fn;\s*\}/.test(BOOT), '实现里真的赋值给 npcStoryOfferFor');
  ok(/if \(questOffer\.canTurnIn\) npcFacts\.canTurnIn = true;\s*const storyOffer = npcStoryOfferFor\(n\);\s*if \(storyOffer\.canAccept\) npcFacts\.canAccept = true;\s*if \(storyOffer\.canTurnIn\) npcFacts\.canTurnIn = true;/.test(BOOT),
    '★ 合并三句紧跟旧三句之后:只置 true(foldNpcFacts 每位居民四字段全写一遍的纪律不破,不会把上一位的标记带到下一位头上)');
  eq(count(BOOT, 'npcStoryOfferFor(n)'), 1, '取数恰 1 处');
  eq(count(BOOT, 'const questOffer = npcQuestOfferFor(n);'), 1, '旧取数仍恰 1 处(214:786)');
  ok(/foldNpcFacts\(npcFacts, questOffer\.canAccept, bountyFactsFor\(n\.id\)\);/.test(BOOT), '旧 foldNpcFacts 句不动(271:210)');
  ok(!/npcFacts\.canAccept\s*=\s*n\.quest/.test(BOOT), '没有孤立的 npcFacts.canAccept = n.quest…(269 / 271)');
  ok(src('client/src/three/boot.ts').includes("import { storyQuestOffer } from '../stage/npc_quest_progress.ts';"), '新 import 另起一条');
  ok(/import \{ staticQuestOffer, type StaticQuestOffer \} from '\.\.\/stage\/npc_quest_progress\.ts';/.test(BOOT), '旧 import 整条不动(284:559)');
});

test('FND398-6 依赖纪律:npc_quest_progress / action_entry 仍零 import;新 / 旧导出齐全', () => {
  eq([...PROGRESS.matchAll(/^\s*import\s/gm)].length, 0, 'npc_quest_progress.ts 仍零 import(它自己的文件头写着这条)');
  eq([...ENTRY.matchAll(/^\s*import\s/gm)].length, 0, 'action_entry.ts 仍零 import(两条路径各写一遍格式,漂移靠 396 兜)');
  for (const name of ['parseNpcStoryFrame', 'storyQuestOffer', 'storyProgressFor']) {
    eq(count(PROGRESS, `export function ${name}(`), 1, `导出 ${name}`);
  }
  ok(PROGRESS.includes('export interface NpcStoryProgress {'), '导出 NpcStoryProgress');
  for (const name of ['parseNpcQuestsFrame', 'foldProgressOnWelcome', 'staticQuestOffer']) {
    eq(count(PROGRESS, `export function ${name}(`), 1, `旧导出 ${name} 仍在`);
  }
  ok(PROGRESS.includes("f.t !== 'npcQuests'") && PROGRESS.includes("f.t !== 'npcStory'"), '两个解帧器各认各的 t');
});

test('FND398-7 note 显示:两条路径各自的限定与前缀在源码里;不新增 import', () => {
  const talkText = between(BOOT, 'export function npcTalkTextOf(', '\n}\n');
  ok(talkText.length > 100, '前提:能取到 npcTalkTextOf 的函数体');
  ok(/const note = effect\.note;/.test(talkText) && /typeof note === 'string' && note\.trim\(\) !== ''/.test(talkText), '路径②:note 必须是非空白字符串才拼');
  ok(talkText.indexOf("typeof line !== 'string' || line.length === 0") < talkText.indexOf('const note = effect.note;'), '路径②:line 校验在前,line 为空时先返回空串,note 不能让它变成非空');
  ok(talkText.includes('【${note.trim()}】'), '路径②:前缀格式 【note】');
  const entry = between(ENTRY, 'export function describeEntryReceipt(', '\n}\n');
  ok(entry.length > 200, '前提:能取到 describeEntryReceipt 的函数体');
  ok(/r\.action === 'NPC_TALK' \? r\.effect\?\.note : undefined/.test(entry), '★ 路径①:只对 NPC_TALK 取 note(别的动作的 effect.note 不拼)');
  ok(entry.includes('【${note.trim()}】'), '路径①:前缀格式 【note】(与路径②逐字相同,396-1 对拍)');
  ok(entry.indexOf("typeof line === 'string' && line.trim() !== ''") < entry.indexOf('r.effect?.note'), '路径①:note 只在 line 非空的分支里读');
  ok(/return `\$\{what\} ✓ \$\{lead\}\$\{line\}`;/.test(entry), '路径①:状态串形如「与 NPC 说话 ✓ 【note】line」');
});

report('WS-FND-398');
