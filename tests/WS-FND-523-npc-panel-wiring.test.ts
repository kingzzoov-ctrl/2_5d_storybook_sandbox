/**
 * WS-FND-523 · 任务面板在装配根 `client/src/main.ts` 里的接线点(pnl 车道)。
 *
 * 521 守壳的行为,522 守「文件进了生产 import 链」。这两条都挡不住一种悄悄的回退:
 * import 还在(审计仍判可达)、壳也没坏,但 `onTalk` 那一句被摘掉 ⇒ 面板永远不弹;
 * 或 `hitAt` 没并进 `pointerConsumedByUi` ⇒ 手指按在面板上摇杆同时起手(与 166 / 216 / 249 / 269 同一个教训);
 * 或卸载链漏了 `dispose` ⇒ 第二次 `main()` 叠一层监听。装配根没法在 node 里真跑,
 * 所以这里沿用 216 / 311 / 396 的做法读 main.ts 文本(先去掉注释,免得注释里的字面凑数),只钉「谁和谁相连」,不钉具体缩进。
 *
 *  1 恰好一处 import(带 `.ts`)、一处创建;挂载键盘与触屏都要有(不进 `if (coarsePointer)`)
 *  2 搭话成功的回执喂给面板:`onTalk` 恰好一处,且在 `r.action === 'NPC_TALK' && r.ok` 之内(被拒的回执不弹)
 *  3 命中并入 `pointerConsumedByUi`
 *  4 逐帧 `update` 恰好一处,在 HUD 刷新之后、a11y 之前(背包变了面板同帧跟着变)
 *  5 卸载链里有 `dispose`,且在卸载区段内
 *  6 与合成 / 炼金 / 悬赏三张面板同一时刻只展开一张:展开时关三张、三张任一展开时本面板收起;Esc 挂在 window;触屏标志取 `coarsePointer`
 *  7 头顶标识两路事实(固定差事 + 新居民)都并进面板的脚注,任一路能接 / 能交都算
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-523-npc-panel-wiring.test.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const MAIN_PATH = fileURLToPath(new URL('../client/src/main.ts', import.meta.url));
const raw = readFileSync(MAIN_PATH, 'utf8');
/* 去掉块注释与整行注释:判据只认代码,不认注释里写了什么。 */
const main = raw.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

const count = (s: string, sub: string): number => s.split(sub).length - 1;

/** 从 `openIdx`(一个 `{`)起取到与它配对的 `}`(含两端)。 */
function balanced(src: string, openIdx: number): string {
  if (openIdx < 0 || src[openIdx] !== '{') throw new Error('找不到起始大括号');
  let depth = 0;
  for (let i = openIdx; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(openIdx, i + 1);
    }
  }
  throw new Error('大括号不配对');
}

/** 创建面板那一整个入参对象(`createNpcPanel({ … })` 的大括号体)。 */
function panelPorts(): string {
  const at = main.indexOf('createNpcPanel({');
  ok(at >= 0, 'main.ts 里没有 createNpcPanel({');
  return balanced(main, main.indexOf('{', at));
}

test('FND523-1 import / 创建 / 挂载:各恰好一处,挂载不进触屏条件', () => {
  eq(count(raw, "import { createNpcPanel } from './ui/npc_panel_shell.ts';"), 1, '恰好一处 import(带 .ts 后缀)');
  eq(count(main, 'createNpcPanel({'), 1, '恰好创建一次(两次 = 两层面板、两个键盘监听)');
  const mounts = main.split('\n').filter((l) => l.includes('npcPanel.mount('));
  eq(mounts.map((l) => l.trim()), ['npcPanel.mount(root);'],
    '恰好一处挂载,且不带 `if (coarsePointer)`:键盘玩家按 T 搭话也要看得到面板');
});

test('FND523-2 搭话成功的回执喂给面板:onTalk 恰好一处,且在 NPC_TALK && r.ok 之内', () => {
  const head = "if (r.action === 'NPC_TALK' && r.ok) {";
  const at = main.indexOf(head);
  ok(at >= 0, '找不到 NPC_TALK 成功回执分支');
  eq(count(main, head), 1, 'NPC_TALK 成功回执分支恰好一处');
  const block = balanced(main, main.indexOf('{', at));
  ok(block.includes('handle.showTalk(said);'), '前提:取到的就是搭话回执那一块(里面有飘字一句)');
  // #1215 的第二个参数只控制可选的返镇纪要。首参仍必须是同一个成功回执。
  eq(count(block, 'npcPanel.onTalk(r.effect,ownCurrent()?ownCurrent:undefined);'), 1,
    '分支内恰好一次原 effect 与本人纪要守卫');
  eq(count(main, 'npcPanel.onTalk('), 1, '全文只有这一处:被拒的回执不许弹面板(那会留下上一句话的任务)');

  const dispatch = new Function('r', 'session', 'handle', 'playerId', 'npcPromptWelcome',
    'npcPanel', 'firstPick', 'npcTalkTextOf', "let lastNpcTalk = '';\n" + head.slice(0, -1) + block);
  const store = { localPlayerId: 'p', state: { roomId: 'play' } };
  const session = { store, epoch: 2, state: 'live', ordinaryActionViewReady: true };
  let welcome: object | null = {};
  const effect = { npcId: 'npc_painter' };
  const rows: { value: unknown; current?: (() => boolean) | undefined }[] = [];
  const panel = { onTalk(value: unknown, current?: () => boolean) { rows.push({ value, current }); } };
  const send = (ok: boolean, action = 'NPC_TALK') => dispatch(
    { action, ok, kind: ok ? 'OK' : 'INVALID', effect }, session, { store, showTalk() {} }, 'p',
    () => welcome, panel, { observeTurnIn() {} }, () => '收到');
  send(false);
  send(true, 'GATHER');
  eq(rows.length, 0, '拒绝和无关动作均不弹面板');
  send(true);
  eq(rows.length, 1, '成功只分派一次');
  ok(rows[0]?.value === effect && rows[0]?.current?.() === true, '同一回执和本人当前视图');
  welcome = {};
  eq(rows[0]?.current?.(), false, '同人新入席也要撤去旧纪要');
  send(true);
  store.state.roomId = 'other';
  eq(rows[1]?.current?.(), false, '同连接换房后旧纪要失效');
  send(true);
  store.localPlayerId = 'q';
  eq(rows[2]?.current?.(), false, '同房换人也不能沿用旧凭据');
  store.localPlayerId = 'p';
  welcome = null;
  send(true);
  eq(rows.length, 4, '缺纪要凭据不吞掉普通成功面板');
  ok(rows[3]?.value === effect && rows[3]?.current === undefined, '缺当前居民帧不能附带纪要');
});

test('FND523-3 命中并入 pointerConsumedByUi(UI 先于摇杆)', () => {
  const m = /function pointerConsumedByUi\([^)]*\)[^{]*\{([\s\S]*?)\n  \}/.exec(main);
  ok(m !== null, '找不到 pointerConsumedByUi');
  ok(m !== null && m[1]!.includes('npcPanel.hitAt(x, y)'),
    '面板命中要并入:漏了它,手指按在面板上的同时摇杆也起手(角色一边走)');
  eq(count(main, 'npcPanel.hitAt('), 1, '只在 pointerConsumedByUi 里出现一次');
});

test('FND523-4 逐帧 update:恰好一处,在 HUD 刷新之后、a11y 之前', () => {
  eq(count(main, 'npcPanel.update();'), 1, '恰好一处逐帧刷新');
  const hud = main.indexOf('gameHud.update({');
  const upd = main.indexOf('npcPanel.update();');
  const a11y = main.indexOf('a11y.update({');
  ok(hud >= 0 && a11y >= 0, '前提:HUD 刷新与 a11y 刷新都在');
  ok(hud < upd && upd < a11y, '在 HUD 帧里刷新:背包变了件数同帧跟着变,别的面板展开了同帧收起');
});

test('FND523-5 卸载链里有 dispose,且在卸载区段内', () => {
  eq(count(main, 'npcPanel.dispose();'), 1, '恰好一处卸载');
  const d = main.indexOf('npcPanel.dispose();');
  const from = main.indexOf('stickUI.dispose();');
  const to = main.indexOf('a11y.dispose();');
  ok(from >= 0 && to >= 0, '前提:卸载区段的两端都在');
  ok(from < d && d < to, '卸载时摘掉键盘监听、删掉图层(否则第二次 main() 会叠加)');
});

test('FND523-6 与合成 / 炼金 / 悬赏同一时刻只展开一张;Esc 挂 window;触屏标志取 coarsePointer', () => {
  const ports = panelPorts();
  for (const p of ['touchActions', 'alchemyPanel', 'bountyPanel']) {
    ok(ports.includes(`${p}.isOpen()`), `${p} 展开着 ⇒ 本面板收起(othersOpen 要读它)`);
    ok(ports.includes(`${p}.close()`), `本面板展开时要关掉 ${p}(onShow)`);
  }
  ok(/keyTarget:\s*window\b/.test(ports), 'Esc 关面板要挂在 window 上');
  ok(/\btouch:\s*coarsePointer\b/.test(ports), '触屏提示文案要按 coarsePointer 选(「点提示卡」/「按 T」)');
  ok(/itemName:\s*\(id\)\s*=>\s*alchemyPanel\.nameOf\(id\)/.test(ports), '物品名与炼金面板、热键栏同一张名字表(含新奇物名)');
  ok(/have:\s*\(id\)\s*=>\s*haveDetail\[String\(id\)\]\s*\?\?\s*0/.test(ports), '件数读实时背包明细,与头顶问号同源');
  ok(/npcs:\s*\(\)\s*=>\s*npcList\b/.test(ports), '居民表读服务端下发的那张');
});

test('FND523-7 头顶标识两路事实(固定差事 / 新居民)都并进脚注,任一路能接 / 能交都算', () => {
  const ports = panelPorts();
  ok(ports.includes('staticQuestOffer('), '固定差事那一路');
  ok(ports.includes('storyQuestOffer('), '新居民那一路(主线差事头顶的叹号问号)');
  ok(/canAccept:\s*fixed\.canAccept\s*\|\|\s*story\.canAccept/.test(ports), '能接:两路取或');
  ok(/canTurnIn:\s*fixed\.canTurnIn\s*\|\|\s*story\.canTurnIn/.test(ports), '能交:两路取或');
});

report('WS-FND-523');
