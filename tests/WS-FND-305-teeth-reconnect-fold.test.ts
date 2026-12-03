/**
 * WS-FND-305(b) · `main.ts#onWelcome` 的「先折叠、再记新 playerId」行为判据(给 WS-FND-294 的 FND294-6 补牙)
 *
 * ## 为什么要补
 * FND294-6 对 `main.ts` 的接线只有文本钉:`fold < record` 是两个字符串偏移的比较,`count('npcQuestProgress = ') == 2` 是计数。
 * 把 `npcQuestProgress = foldProgressOnWelcome(npcQuestProgress, playerId, w.playerId);` 挪到 `onWelcome` 之外
 * (例如一个永不被调用的属性里,文本位置仍在 `playerId = w.playerId;` 之前),两条钉都仍绿,而「换人不清空」已经回来了
 * (code-review `/root/review/.tools/codereview298_findings.md`「判据缺牙清单」· FND294-6)。
 *
 * ## 做法(与 WS-FND-299 / 301 / 305(a) 同一写法:摘真源码 + `typescript.transpileModule` 去类型 + `new Function` 执行)
 * `main.ts` 在 Node 下 import 不了(拖 DOM / three / 全套装配),所以摘**文本**:
 *   - `onWelcome: (w) => { … },`            整个处理体(含两句赋值与 console.info);
 *   - `onNpcQuests: (progress) => { … },`   握手帧的整表替换那一行(拿它做「真的把进度写进去」,不让夹具自己赋值);
 * 放进一个对象字面量(与 main.ts 里传给 `connectSession` 的事件表同形),闭包里声明与 main.ts 同名同义的
 * `let playerId = null; let npcQuestProgress = null;`。`foldProgressOnWelcome` 用**真**函数,外面包一层只记调用序列;
 * `console` 换成记录桩。
 *
 * ★ 「折叠先于记新 playerId」靠**调用序列**证明,不靠偏移:折叠被调用的那一刻,桩里读到的闭包变量 `playerId` 必须还是**旧值**;
 *   `console.info`(onWelcome 的最后一句)被调用时它必须已经是**新值**。折叠调用被挪出 onWelcome ⇒ 序列里根本没有 fold 记录 ⇒ 红;
 *   顺序反了 ⇒ 折叠时读到新值、且换人没清空 ⇒ 红。
 *
 * ## 判据
 *  FND305-6  夹具自检:两段真源码都摘得到(锚点各恰好 1 处);onNpcQuests 真的把进度整表写进闭包;
 *  FND305-7  首次进房(从没握过手):prev 为 null → null;「进度先到、welcome 后到」(prevPlayerId 为 null)也清空;playerId 被记下;
 *  FND305-8  同一人重连:进度原引用保留(不拷贝、不清空),握手帧再整表替换;
 *  FND305-9  换人:进度清空、playerId 换成新值;折叠先于记新 playerId(调用序列:折叠时 playerId 仍是旧值,console.info 时已是新值),
 *            折叠每次 welcome 恰好调一次。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  foldProgressOnWelcome, NPC_QUEST_ACCEPTED, NPC_QUEST_COMPLETED, type NpcQuestProgress,
} from '../client/src/stage/npc_quest_progress.ts';

const MAIN = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 摘 main.ts 真源码(惰性:锚点失效时在判据里变红,不让整套件加载崩) ───────────────────── */

/** 摘 [start, end] 的原文(含终点);起点锚点必须恰好 1 处,终点锚点必须在起点之后 */
function cut(label: string, start: string, end: string): string {
  eq(count(MAIN, start), 1, `main.ts 里「${label}」起点锚点必须恰好 1 处:${JSON.stringify(start)}`);
  const a = MAIN.indexOf(start);
  const b = MAIN.indexOf(end, a + start.length);
  ok(b > a, `main.ts 里「${label}」终点锚点必须在起点之后:${JSON.stringify(end)}`);
  return MAIN.slice(a, b + end.length);
}

let segCache: { onWelcome: string; onNpcQuests: string } | null = null;
function segs(): { onWelcome: string; onNpcQuests: string } {
  if (segCache !== null) return segCache;
  /* onWelcome 体:从 8 空格缩进的 `onWelcome: (w) => {` 到第一个 8 空格缩进的 `},`(体内的行都是 10 空格缩进,不会提前命中) */
  const onWelcome = cut('onWelcome', '        onWelcome: (w) => {\n', '\n        },').trimStart();
  const onNpcQuests = cut('onNpcQuests', '        onNpcQuests: (progress) => {', '},\n').trimStart().trimEnd();
  segCache = { onWelcome, onNpcQuests };
  return segCache;
}

/* ───────────────────── 夹具:真源码 + 真 foldProgressOnWelcome(包记录)+ 记录桩 console ───────────────────── */

interface Rig {
  onWelcome(playerId: string): void;
  onNpcQuests(progress: NpcQuestProgress): void;
  readonly playerId: string | null;
  readonly progress: NpcQuestProgress | null;
  /** 调用序列:`fold(prev=旧 playerId,new=新 playerId,闭包 playerId=折叠那一刻读到的值)` / `info(闭包 playerId=…)` */
  readonly events: string[];
  /** 每次折叠的原始参数 */
  readonly foldArgs: { prev: NpcQuestProgress | null; prevPlayerId: string | null; playerId: string }[];
}

function makeRig(): Rig {
  const s = segs();
  const wrapped = [
    'function __rig(foldProgressOnWelcome, console) {',
    'let playerId = null; let npcQuestProgress = null;',
    'const handlers = {',
    s.onWelcome,
    s.onNpcQuests,
    '};',
    'return { onWelcome: handlers.onWelcome, onNpcQuests: handlers.onNpcQuests,'
      + ' get playerId() { return playerId; }, get npcQuestProgress() { return npcQuestProgress; } };',
    '}',
  ].join('\n');
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as (...a: unknown[]) => {
    onWelcome: (w: { playerId: string; roomId: string }) => void;
    onNpcQuests: (p: NpcQuestProgress) => void;
    readonly playerId: string | null;
    readonly npcQuestProgress: NpcQuestProgress | null;
  };

  const events: string[] = [];
  const foldArgs: Rig['foldArgs'] = [];
  let ref: { readonly playerId: string | null } | null = null;
  const seen = (): string => String(ref === null ? 'unset' : ref.playerId);
  const fold = (prev: NpcQuestProgress | null, prevPlayerId: string | null, playerId: string): NpcQuestProgress | null => {
    events.push(`fold(prev=${String(prevPlayerId)},new=${playerId},闭包 playerId=${seen()})`);
    foldArgs.push({ prev, prevPlayerId, playerId });
    return foldProgressOnWelcome(prev, prevPlayerId, playerId);
  };
  const consoleStub = {
    info: (): void => { events.push(`info(闭包 playerId=${seen()})`); },
    warn: (): void => {}, error: (): void => {},
  };
  const raw = factory(fold, consoleStub);
  ref = raw;
  return {
    onWelcome: (playerId) => raw.onWelcome({ playerId, roomId: 'r305' }),
    onNpcQuests: (p) => raw.onNpcQuests(p),
    get playerId() { return raw.playerId; },
    get progress() { return raw.npcQuestProgress; },
    events,
    foldArgs,
  };
}

const progressOf = (...pairs: [string, 1 | 2][]): NpcQuestProgress => new Map(pairs);

/* ───────────────────── 判据 ───────────────────── */

test('FND305-6 夹具自检:onWelcome / onNpcQuests 两段真源码都摘得到(锚点各恰好 1 处);onNpcQuests 真的把进度整表写进闭包', () => {
  const s = segs();
  ok(s.onWelcome.startsWith('onWelcome: (w) => {') && s.onWelcome.endsWith('},'), '摘出的 onWelcome 是完整的一条属性');
  ok(s.onWelcome.includes('foldProgressOnWelcome(') && s.onWelcome.includes('playerId = w.playerId;'),
    '摘出的 onWelcome 体里有折叠调用与记 playerId(它们必须在 onWelcome 体内,而不是文件里任意位置)');
  ok(s.onNpcQuests.startsWith('onNpcQuests: (progress) => {') && s.onNpcQuests.endsWith('},'), '摘出的 onNpcQuests 是完整的一条属性');
  const r = makeRig();
  eq(r.progress, null, '夹具起手进度为 null(与 main.ts 的起手声明同值)');
  eq(r.playerId, null, '夹具起手 playerId 为 null');
  const p1 = progressOf(['npc1', NPC_QUEST_ACCEPTED]);
  r.onNpcQuests(p1);
  ok(r.progress === p1, 'onNpcQuests 原样把握手帧的进度写进闭包(整表替换,同一引用)');
  const p2 = progressOf(['npc2', NPC_QUEST_COMPLETED]);
  r.onNpcQuests(p2);
  ok(r.progress === p2, '再来一帧 ⇒ 整表替换,不合并');
});

test('FND305-7 首次进房:prev 为 null → null;「进度先到、welcome 后到」(从没握过手)也清空;playerId 被记下', () => {
  const a = makeRig();
  a.onWelcome('A');
  eq(a.progress, null, '首次进房、进度帧还没到:prev=null → null(回落成「有差事就亮叹号」)');
  eq(a.playerId, 'A', 'welcome 把 playerId 记成新值');
  eq(a.foldArgs.length, 1, '折叠恰好调一次');
  eq(a.foldArgs[0]!.prevPlayerId, null, '首次进房折叠时的「旧 playerId」是 null(从没握过手)');
  eq(a.foldArgs[0]!.playerId, 'A', '折叠的第三个参数是 w.playerId');

  const b = makeRig();
  b.onNpcQuests(progressOf(['npc1', NPC_QUEST_ACCEPTED]));
  b.onWelcome('A');
  eq(b.progress, null, 'prevPlayerId 为 null(从没握过手)时与任何字符串都不相等 ⇒ 即使进度先到也清空(不替没见过的身份说话)');
  eq(b.playerId, 'A', '同时记下 playerId');
});

test('FND305-8 同一人重连:进度原引用保留(不清空、不拷贝),随后的握手帧再整表替换', () => {
  const r = makeRig();
  r.onWelcome('A');
  const p1 = progressOf(['npc1', NPC_QUEST_ACCEPTED], ['npc2', NPC_QUEST_COMPLETED]);
  r.onNpcQuests(p1);
  r.onWelcome('A');
  ok(r.progress === p1, '同一 playerId 重连 welcome:进度必须是同一个引用(断线窗口里叹号不退回「全亮」)');
  eq(r.playerId, 'A', 'playerId 不变');
  r.onWelcome('A');
  ok(r.progress === p1, '连断连重连几次都保留');
  const p2 = progressOf(['npc1', NPC_QUEST_COMPLETED]);
  r.onNpcQuests(p2);
  ok(r.progress === p2, '握手帧到 ⇒ 整表替换旧进度');
  eq(r.foldArgs.length, 3, '三次 welcome ⇒ 折叠恰好调三次');
  eq(r.foldArgs.map((x) => `${String(x.prevPlayerId)}>${x.playerId}`).join(','), 'null>A,A>A,A>A',
    '折叠收到的(旧 playerId > 新 playerId)序列:首次 null>A,之后同人 A>A');
});

test('FND305-9 换人:进度清空、playerId 换成新值;折叠先于记新 playerId(调用序列:折叠时闭包 playerId 仍是旧值,console.info 时已是新值)', () => {
  const r = makeRig();
  r.onWelcome('A');
  r.onNpcQuests(progressOf(['npc1', NPC_QUEST_ACCEPTED]));
  r.events.length = 0;
  r.onWelcome('B');
  eq(r.progress, null, '换了人(A → B):上个人的进度必须清空,不替新玩家说话');
  eq(r.playerId, 'B', 'playerId 换成新值');
  eq(r.events.join(' | '), 'fold(prev=A,new=B,闭包 playerId=A) | info(闭包 playerId=B)',
    '调用序列:折叠被调用时闭包 playerId 还是旧值 A(顺序反了 ⇒ 这里是 B,且永远拿新 id 比新 id);console.info 时已是 B;折叠没被调用(被挪出 onWelcome)⇒ 序列里没有 fold');
  eq(r.events.filter((e) => e.startsWith('fold(')).length, 1, '一次 welcome 折叠恰好一次');

  /* 清空之后:新身份的握手帧到了就正常生效,下一次同人重连又保留 */
  const p3 = progressOf(['npc3', NPC_QUEST_ACCEPTED]);
  r.onNpcQuests(p3);
  r.onWelcome('B');
  ok(r.progress === p3, '换人清空之后,新身份自己的进度可以被正常保留');
  r.onWelcome('A');
  eq(r.progress, null, '再换回 A:又是「换人」⇒ 清空(不留给任何别人)');
  eq(r.playerId, 'A', 'playerId 跟着换');
});

report('WS-FND-305-reconnect-fold');
