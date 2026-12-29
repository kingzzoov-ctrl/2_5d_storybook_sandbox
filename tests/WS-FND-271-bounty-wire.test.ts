/**
 * WS-FND-271 · 悬赏板的客户端接线与服务端 / 客户端真对拍(合并 264..270 各车道之后的收口判据)。
 *
 * 各车道各自只能对着字面量夹具开发(269 的键名夹具、268 的桩),这里换成**真文件**对拍:
 *   1 服务端真 `flattenBoardRows` / 真 `bountyBoard` 处理器 ⇒ 客户端真 `parseBountyList` / `bountyReceiptOf`,
 *     键名漂移(一边改名)会在这里红;行数上限两边相等;截断标志不丢;
 *   2 服务端能吐出的**全部**拒绝码(契约联合类型 + 动作层自己的两个)客户端都有中文,玩家屏幕上不会出现 `BOUNTY_` 英文码;
 *   3 成功回执(ACCEPT / TURN_IN)的 effect 键名服务端写、客户端读,两边源码里必须是同一批;
 *   4 悬赏板的「已发 / ✓ / ✗」状态串不进 HUD 飘字(20 秒一次的轮询在桌面也会跑,不让位就每 20 秒闪一行英文码);
 *   5 `boot.ts` / `main.ts` 的接线源码钉:面板、回执、轮询、命中汇总、卸载、头顶标识事实源,缺一处面板就是「做了但玩家看不到」。
 *
 * ⚠️ 诚实边界:接线(5)是源码文本钉,不是真浏览器读数;ACCEPT / TURN_IN 的 effect 只钉键名(3),
 *    没有用真房间走一遍(那是 266 的 realRoom 夹具,这里不重复)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-271-bounty-wire.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BOUNTY_LIST_MAX_ROWS, bountyBoard, flattenBoardRows } from '../server/src/net/actions/bounty_board.ts';
import type { ActionContext } from '../server/src/net/actions/types.ts';
import type { BountyBoardPort, BountyBoardRow } from '../server/src/npc/bounty_port.ts';
import { ActionEntry, toastActionOf } from '../client/src/net/action_entry.ts';
import {
  BOUNTY_REASON_TEXT, BOUNTY_ROWS_CAP, bountyReceiptOf, parseBountyList,
} from '../client/src/stage/bounty_marks.ts';

const src = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

const NOW = 5_000_000;

function row(i: number, over: Partial<BountyBoardRow> = {}): BountyBoardRow {
  return {
    questId: `q_${i}`, issuerNpcId: `npc_${i}`, category: 'GATHER_DELIVER', minPlayerLevel: 3 + i,
    difficultyTier: 2, rewardPreviewTier: 3, expiresAt: NOW + 60_000 + i, locked: false, reason: null,
    objectives: [{ type: 'DELIVER_ITEM', itemId: 101 + i, count: 2 + i }], mine: false, ...over,
  };
}

/* ── 1 真对拍:服务端拍平 ⇒ 客户端解析 ── */

test('FND271-1 行数上限两边相等(服务端 BOUNTY_LIST_MAX_ROWS = 客户端 BOUNTY_ROWS_CAP)', () => {
  eq(BOUNTY_ROWS_CAP, BOUNTY_LIST_MAX_ROWS, '两边各写一份的上限必须相等,否则一边截断、另一边多读或少读');
});

test('FND271-2 服务端真 flattenBoardRows ⇒ 客户端真 parseBountyList:每个字段逐个对上', () => {
  const rows = [
    row(0),
    row(1, { locked: true, reason: 'LEVEL_TOO_LOW' }),
    row(2, { mine: true, difficultyTier: 4, rewardPreviewTier: 5 }),
  ];
  const got = parseBountyList(flattenBoardRows(rows, NOW));
  eq(got.length, rows.length, '行数');
  rows.forEach((r, i) => {
    const g = got[i]!;
    const want = r.objectives[0]!;
    eq(g.questId, r.questId, `第 ${i} 行 questId`);
    eq(g.npcId, r.issuerNpcId, `第 ${i} 行 npcId`);
    eq(g.category, r.category, `第 ${i} 行 category`);
    eq(g.difficultyTier, r.difficultyTier, `第 ${i} 行 难度品阶`);
    eq(g.rewardTier, r.rewardPreviewTier, `第 ${i} 行 报酬品阶`);
    eq(g.minLevel, r.minPlayerLevel, `第 ${i} 行 门槛`);
    eq(g.leftMs, (r.expiresAt ?? 0) - NOW, `第 ${i} 行 剩余毫秒 = 到期 − 服务端 now`);
    eq(g.locked, r.locked, `第 ${i} 行 锁`);
    eq(g.why, r.reason ?? '', `第 ${i} 行 拒绝码`);
    eq(g.mine, r.mine, `第 ${i} 行 自己的单`);
    eq(g.itemId, want.type === 'DELIVER_ITEM' ? want.itemId : -1, `第 ${i} 行 交付物品`);
    eq(g.need, want.type === 'DELIVER_ITEM' ? want.count : -1, `第 ${i} 行 交付数量`);
  });
});

test('FND271-3 超过上限:服务端截到 8 行并带 trunc=1,客户端读回恰好 8 行(多出的不会被读成脏行)', () => {
  const rows = Array.from({ length: BOUNTY_LIST_MAX_ROWS + 3 }, (_, i) => row(i));
  const flat = flattenBoardRows(rows, NOW);
  eq(flat.n, BOUNTY_LIST_MAX_ROWS, '服务端行数封顶');
  eq(flat.trunc, 1, '截断标志');
  eq(parseBountyList(flat).length, BOUNTY_LIST_MAX_ROWS, '客户端读回的行数');
  eq(flattenBoardRows(rows.slice(0, 2), NOW).trunc, 0, '没截断时 trunc = 0');
});

test('FND271-4 回执里不含任何报酬字段(只给品阶,具体报酬物品不下发)', () => {
  const flat = flattenBoardRows([row(0)], NOW);
  const bad = Object.keys(flat).filter((k) => /reward(ed)?_?(item|n|count|items)/i.test(k) || /^q\d+_(ri|rn|reward)/.test(k));
  eq(bad, [], '拍平键里出现了报酬物品字段');
});

test('FND271-5 真处理器 LIST:经 bountyBoard 走一遍,回执交给客户端 bountyReceiptOf 读出同样的行', () => {
  const rows = [row(0), row(1, { mine: true })];
  const board: BountyBoardPort = {
    list: () => rows,
    accept: () => ({ ok: false, reason: 'QUEST_NOT_FOUND' }),
    turnIn: () => ({ ok: false, reason: 'QUEST_NOT_FOUND' }),
    issuerOf: () => null,
  };
  const ctx = {
    actorId: 'p1', action: 'BOUNTY_BOARD', payload: { op: 'LIST' },
    authorize: () => ({ allowed: true }),
    host: { bountyBoardPort: () => ({ board, nowMs: () => NOW }), levelOf: () => 10 },
  } as unknown as ActionContext;
  const out = bountyBoard(ctx);
  ok(out.ok === true, `LIST 应成功:${JSON.stringify(out)}`);
  if (!out.ok || out.effect === undefined) return;
  const view = bountyReceiptOf({ action: 'BOUNTY_BOARD', ok: true, effect: out.effect }, () => undefined);
  eq(view.rows?.length, 2, '客户端从真回执读出 2 行');
  eq(view.rows?.[1]?.mine, true, '第二行是自己的单');
  /* 剩余毫秒 = 行的到期时间 − 回执里的服务端 now:处理器把 now 写错(例如 0)时,这里会变成 5_060_000 / 5_060_001。 */
  eq(view.rows?.map((r) => r.leftMs), [60_000, 60_001], '剩余毫秒必须等于「到期 − 服务端 now」(处理器回执里的 now 不能错)');
  eq(view.unavailable, false, '有板 ⇒ 不是「这个世界没有板」');
});

test('FND271-6 没有板:真处理器回 NOT_IMPLEMENTED,客户端据此停轮询并给一句中文(不是英文原文)', () => {
  const ctx = {
    actorId: 'p1', action: 'BOUNTY_BOARD', payload: { op: 'LIST' },
    authorize: () => ({ allowed: true }),
    host: { bountyBoardPort: () => null, levelOf: () => 10 },
  } as unknown as ActionContext;
  const out = bountyBoard(ctx);
  eq(out.ok, false, '没有板 ⇒ 失败');
  if (out.ok) return;
  eq(out.kind, 'NOT_IMPLEMENTED', '失败类别');
  const view = bountyReceiptOf({ action: 'BOUNTY_BOARD', ok: false, kind: out.kind, reason: out.reason }, () => undefined);
  eq(view.unavailable, true, '客户端据 NOT_IMPLEMENTED 停轮询');
  ok(/[一-鿿]/.test(view.text), `提示必须是中文:${view.text}`);
  ok(!/BOUNTY_|NOT_IMPLEMENTED/.test(view.text), `提示里不许有英文码:${view.text}`);
});

/* ── 2 拒绝码全集 ── */

test('FND271-7 服务端能吐出的全部拒绝码,客户端都有中文;玩家屏幕上不会出现 BOUNTY_ 英文码', () => {
  const port = src('server/src/npc/bounty_port.ts');
  const unions = [...port.matchAll(/export type (BountyAcceptReason|BountyTurnInReason)\s*=([^;]+);/g)];
  eq(unions.length, 2, '契约里应有两个拒绝码联合类型');
  const fromPort = unions.flatMap((m) => [...(m[2] ?? '').matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]!));
  /* 动作层自己写的字面量拒绝码(`invalid('BOUNTY_XXX')`),模板串 `BOUNTY_${res.reason}` 由上面的联合类型覆盖。
     ⚠️ 只认 `invalid('BOUNTY_…')`:适配器里 `throw new Error('BOUNTY_GIVE_FOREIGN')` 是内部断言,
     处理器的 try/catch 会把它改成 `BOUNTY_TURN_IN_FAILED` 再下发,玩家永远看不到它(先前把它也算进来是提取规则写宽了)。 */
  const action = strip(src('server/src/net/actions/bounty_board.ts'));
  const fromAction = [...action.matchAll(/invalid\('BOUNTY_([A-Z_]+)'/g)].map((x) => x[1]!);
  const all = [...new Set([...fromPort, ...fromAction])].sort();
  ok(all.length >= 13, `读到的拒绝码太少(${all.length}),提取规则可能失效:${all.join(',')}`);
  const missing = all.filter((c) => !Object.prototype.hasOwnProperty.call(BOUNTY_REASON_TEXT, c));
  eq(missing, [], '这些服务端拒绝码客户端没有中文');
  for (const code of all) {
    const view = bountyReceiptOf(
      { action: 'BOUNTY_BOARD', ok: false, kind: 'INVALID', reason: `BOUNTY_${code}` }, () => undefined,
    );
    ok(/[一-鿿]/.test(view.text), `${code} 的提示必须是中文:${view.text}`);
    ok(!/BOUNTY_/.test(view.text), `${code} 的提示里不许有英文码:${view.text}`);
  }
  const extra = Object.keys(BOUNTY_REASON_TEXT).filter((c) => !all.includes(c));
  eq(extra, [], '客户端文案表里有服务端不会吐的码(服务端删码后这里该同步删,免得文案表越攒越脏)');
});

/* ── 3 成功回执的键名 ── */

test('FND271-8 ACCEPT / TURN_IN 成功回执的 effect 键名:服务端写的与客户端读的是同一批', () => {
  const server = strip(src('server/src/net/actions/bounty_board.ts'));
  for (const key of ['op', 'questId', 'npcId', 'delivered_item', 'delivered_n', 'rewarded_item', 'rewarded_n']) {
    ok(new RegExp(`\\b${key}\\b`).test(server), `服务端动作文件里找不到回执键 ${key}`);
  }
  ok(/op:\s*'ACCEPT'/.test(server) && /op:\s*'TURN_IN'/.test(server), '服务端 ACCEPT / TURN_IN 的 op 字面量');
  const client = strip(src('client/src/stage/bounty_marks.ts'));
  ok(/effect\?\.rewarded_item/.test(client) && /effect\?\.rewarded_n/.test(client), '客户端读 rewarded_item / rewarded_n');
  /* 行为:按服务端的键名拼一份 TURN_IN 回执,客户端要读出物品名与数量。 */
  const view = bountyReceiptOf(
    { action: 'BOUNTY_BOARD', ok: true, effect: { op: 'TURN_IN', questId: 'q', npcId: 'n', delivered_item: 1, delivered_n: 2, rewarded_item: 7, rewarded_n: 3 } },
    (id) => (id === 7 ? '松木板' : undefined),
  );
  eq(view.text, '交付完成:获得 松木板 ×3', 'TURN_IN 回执人话');
  eq(view.refreshList, true, '交付成功后要立刻再要一次板面');
  eq(bountyReceiptOf({ action: 'BOUNTY_BOARD', ok: true, effect: { op: 'ACCEPT', questId: 'q', npcId: 'n' } }, () => undefined).refreshList,
    true, '接取成功后要立刻再要一次板面');
});

/* ── 4 飘字让位 ── */

test('FND271-9 悬赏板的「已发 / ✓ / ✗」状态串不进 HUD 飘字(触屏与桌面都一样);别的动作的话一字不变', () => {
  const entry = new ActionEntry({ sendAction: () => true, canSend: () => true });
  const sent = entry.bountyBoard({ op: 'LIST' }).status;
  const okLine = entry.onActionResult({ action: 'BOUNTY_BOARD', ok: true, kind: 'OK', effect: { op: 'LIST', n: 0 } } as never);
  const rejLine = entry.onActionResult({ action: 'BOUNTY_BOARD', ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' } as never);
  const permLine = entry.onActionResult({ action: 'BOUNTY_BOARD', ok: false, kind: 'PERMISSION', reason: 'x' } as never);
  const niLine = entry.onActionResult({ action: 'BOUNTY_BOARD', ok: false, kind: 'NOT_IMPLEMENTED', reason: 'x' } as never);
  for (const s of [sent, okLine, rejLine, permLine, niLine]) {
    ok(s.startsWith('悬赏板'), `前提:状态串以「悬赏板」起头:${s}`);
    for (const coarse of [true, false]) {
      eq(toastActionOf(s, coarse), '', `「${s}」(coarse=${coarse})不该进飘字:悬赏的话由面板 / 回执人话走飘字序号说`);
    }
  }
  /* 别的动作:原样。 */
  const gather = entry.onActionResult({ action: 'GATHER', ok: true, kind: 'OK', effect: {} } as never);
  const talkRej = entry.onActionResult({ action: 'NPC_TALK', ok: false, kind: 'INVALID', reason: '太远了' } as never);
  for (const s of [gather, talkRej]) {
    eq(toastActionOf(s, true), s, `触屏:「${s}」一字不变`);
    eq(toastActionOf(s, false), s, `桌面:「${s}」一字不变`);
  }
  /* 炼金台的既有让位不被破坏(249-24 的另一面):触屏 ✓ 让位、桌面不让位。 */
  const alch = entry.useAlchemyFurnace({ collect: true }).status;
  eq(toastActionOf(alch, true), '', '炼金台「已发」触屏仍让位');
  eq(toastActionOf(alch, false), alch, '炼金台「已发」桌面仍照旧');
});

/* ── 5 接线源码钉 ── */

test('FND271-10 boot.ts 接线:头顶标识走 foldNpcFacts(四个字段每位居民都写一遍),事实源经 handle 注入', () => {
  const boot = strip(src('client/src/three/boot.ts'));
  /* ★ WS-FND-284(有意改期望):第二参从 `n.quest !== undefined`(有静态差事就当可接,叹号恒亮)换成逐玩家进度折出来的 `questOffer.canAccept`。
     仍是同一个正则形状的精确钉(foldNpcFacts 四个字段每位居民都写一遍这一条没动),只是换了第二参的字面量。 */
  ok(/foldNpcFacts\(\s*npcFacts\s*,\s*questOffer\.canAccept\s*,\s*bountyFactsFor\(\s*n\.id\s*\)\s*\)/.test(boot),
    'boot.ts 必须 foldNpcFacts(npcFacts, questOffer.canAccept, bountyFactsFor(n.id))');
  ok(!/npcFacts\.canAccept\s*=\s*n\.quest/.test(boot),
    'boot.ts 还留着孤立的 npcFacts.canAccept = …:其余三个字段不会被复位,上一位居民的标识会留到下一位头上');
  ok(/setBountyFactsSource\s*:\s*\(fn\s*:[^;]*=>\s*void/.test(boot) && /setBountyFactsSource\s*:\s*\(fn\)\s*=>\s*\{\s*bountyFactsFor\s*=\s*fn/.test(boot),
    'BootHandle 要有 setBountyFactsSource 且实现里真的赋值给 bountyFactsFor');
});

test('FND271-11 main.ts 接线:面板创建 / 挂载 / 命中 / 卸载 / 回执 / 轮询 / 事实源,缺一处就是「做了但玩家看不到」', () => {
  const main = strip(src('client/src/main.ts'));
  ok(count(main, 'createBountyPanel(') === 1, '悬赏面板恰好创建一次');
  ok(/if \(coarsePointer\) bountyPanel\.mount\(root\);/.test(main), '触屏才挂入口钮(与炼金面板同一条规矩)');
  ok(/alchemyPanel\.hitAt\(x, y\) \|\| bountyPanel\.hitAt\(x, y\)/.test(main), '触摸命中汇总里有悬赏面板(否则点面板穿到摇杆 / 攻击层)');
  /* 两个 dispose 之间现在还有把手机端回调置空的清理;只放行这一种语句,仍要求悬赏面板在同一段卸载链里。 */
  ok(/alchemyPanel\.dispose\(\);\s*(?:\w+ = undefined;\s*)*bountyPanel\.dispose\(\);/.test(main), '卸载链里有 bountyPanel.dispose()');
  ok(/r\.action === 'BOUNTY_BOARD'/.test(main) && /bountyReceiptOf\(r,/.test(main), 'BOUNTY_BOARD 回执交给 bountyReceiptOf');
  /* 清单现在分两路:没有手机端接管时直接进面板;有接管时经 `listed` 进面板(清单不完整就给空表)。两路都要在。 */
  /* 只认变量名 `rows` 不够:它的来源或往下传的实参被换掉,面板会一直是空的。 */
  ok(/if \(got\.rows !== null\) \{\s*const rows = got\.rows;/.test(main), 'LIST 回执的行原样取自 got.rows');
  ok(/if \(touchBountyFrames === undefined \|\| !coarsePointer\) bountyPanel\.setRows\(rows\);/.test(main), 'LIST 回执的行进面板');
  ok(/touchBountyFrames\.listed\(rows, got\.unavailable \|\| known\);/.test(main), 'LIST 回执的行交给手机端接管,完整性按本次回执判定');
  ok(/listed\(rows, knownList\) \{[\s\S]{0,200}?ownList = owner === null \? null : \{ owner, rows \};\s*if\(ownTurnIn!==null&&\(ownList===null\|\|ownList\.owner!==ownTurnIn\.owner\|\|\s*!sameDelivery\(ownRow\(ownList,ownTurnIn\.questId\),ownTurnIn\)\)\)ownTurnIn=null;\s*if \(coarsePointer\) bountyPanel\.setRows\(ownList\?\.rows \?\? \[\]\);/.test(main), '手机端接管后仍把收到的行进面板');
  ok(/got\.refreshList\)\s*actionEntry\.bountyBoard\(\{ op: 'LIST' \}\)/.test(main), '成功的接取 / 交付后立刻再要一次板面');
  ok(/bountyPollDue\(lastBountyPollMs, nowMs\(\), st === 'live'\)/.test(main), '逐帧按 bountyPollDue 轮询,且只在连上时问');
  ok(/handle\.setBountyFactsSource\(/.test(main), '头顶标识的事实源注入 boot');
  /* 249 钉着:飘字让位的调用恰好一处、在 cur 之后。悬赏的让位必须改在 toastActionOf 函数体里,不许在 main.ts 再加第二处。 */
  ok(count(main, 'toastActionOf(') === 1, 'main.ts 里 toastActionOf( 必须恰好 1 处(249 钉着)');
  /* 悬赏面板的状态要走飘字序号(lastNotice + noticeSeq),连续两句相同文案也不被吞。 */
  ok(/say:\s*\(text\)\s*=>\s*\{\s*lastNotice = text;\s*noticeSeq \+= 1;\s*\}/.test(main), '面板的 say 走 lastNotice + noticeSeq');
});

report('WS-FND-271');
