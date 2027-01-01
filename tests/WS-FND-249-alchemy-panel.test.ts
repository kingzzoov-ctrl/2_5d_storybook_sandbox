/**
 * WS-FND-249 · 触屏炼金入口(G10 剩余项,V2「AI 万物炼金」支柱):
 * 手机上点选 2~4 件背包材料 ⇒ 投炉 ⇒ 按服务端回执一行话告诉玩家;异步炼制(`brewing`)按 1500ms 轮询 `collect`。
 *
 * 修前:`USE_ALCHEMY_FURNACE` 只有键盘热键 3、只能投一件(`{ itemId }`)、回执是一串 `itemId=.. itemName=..` 键值,
 * 触屏玩家没有任何入口,更没有「炼制中 / 取回」的反馈。
 *
 * 报文合约见仓外 `alch_lanes.md` §2(动作仍是 `USE_ALCHEMY_FURNACE`,不新增 `RoomAction`):
 *   合成 `{ itemIds, orderId? }`(2~4 件,同 id 重复 = 多件) / 取回 `{ collect: true }` / 旧形态 `{ itemId, orderId? }` 不变
 *   回执 effect:done(template|known) / brewing(discovering) / 取回 idle|brewing|done + results;失败走 reject
 *
 * 守的是「玩家屏幕上多了什么」:
 *   1 选材:点选累加、同 id 重复 = 多件、超过 4 件 / 超过持有数被拒、入参不被改
 *   2 请求:新形态 / collect / 旧形态,参数不对在入口就拒(不发注定被拒的报文)
 *   3 回执一行话:固定配方 / 已知配方 / 异步交付(+名称、不猜首创)/ 炼制中 / 空炉 / 失败原因
 *   4 轮询:收到 brewing 后每 1500ms 发 collect、至多 80 次、done / idle / 任何 reject 即停、取消即停
 *   5 端到端:假 socket + 脚本回执驱动 §2 的每种 effect 与两种 reject
 *
 * ⚠️ 期望值不从被测实现取:间隔、次数上限、件数上下限、文案关键词都是本文件里的字面量。
 *
 * 运行:`tsx tests/WS-FND-249-alchemy-panel.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ActionEntry, describeEntryReceipt, toastActionOf, useAlchemyFurnaceRequest } from '../client/src/net/action_entry.ts';
import { ITEM_BY_ID } from '../shared/constants/items.ts';
import { cellIndexFromId } from '../client/src/stage/assembly_math.ts';
import { createGameHud, HOTBAR_SLOTS, hotbarCellPx, iconFallback, itemIconStyle, itemLabelOf } from '../client/src/ui/game_hud.ts';
import { layoutTouchBar, TOUCH_BAR_MARGIN_PX, TOUCH_BUTTON_SIZE_PX } from '../client/src/ui/touch_bar.ts';
import {
  ALCHEMY_MAX_PICK,
  ALCHEMY_MIN_PICK,
  ALCHEMY_POLL_INTERVAL_MS,
  ALCHEMY_POLL_MAX,
  ALCHEMY_TOUCH_MIN_PX,
  EMPTY_PICK,
  ODDITY_FALLBACK_NAME,
  ODDITY_ID_MIN,
  alchemyReceiptLine,
  brewStep,
  createAlchemyBrew,
  createAlchemyPanel,
  createItemNames,
  materialRows,
  pickAfterReceipt,
  pickPrune,
  pickReady,
  pickReduce,
  type AlchemyBrewState,
  type AlchemyPick,
} from '../client/src/ui/alchemy_panel.ts';
import { FORGE_NO_RESULT_MESSAGE } from '../server/src/alchemy/forge_jobs.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const ACTION = 'USE_ALCHEMY_FURNACE';
type Receipt = { ok: boolean; action: string; kind?: string; reason?: string; effect?: Record<string, unknown> | null };
type Sent = { action: string; [k: string]: unknown };

/* ── §2 回执夹具:形状逐字取自合约 ── */
const okR = (effect: Record<string, unknown> | null): Receipt => ({ ok: true, action: ACTION, effect });
const synthDone = (route: 'template' | 'known', itemName: string, over: Record<string, unknown> = {}): Receipt =>
  okR({ phase: 'done', route, itemId: 501, itemName, count: 1, craftCount: 1, note: null, ...over });
const synthBrewing = (): Receipt => okR({ phase: 'brewing', route: 'discovering', jobId: 'j1', itemName: null });
const collectR = (phase: 'idle' | 'brewing' | 'done', results: Record<string, unknown>[] = []): Receipt => okR({ phase, results });
const found = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  jobId: 'j1', ok: true, route: 'discovered', itemId: 777, itemName: '月光糖浆', firstDiscovery: true, message: '炉火熄了,炼成了月光糖浆', ...over,
});
const rejectPerm: Receipt = { ok: false, action: ACTION, kind: 'PERMISSION', reason: '没有权限' };
const rejectBusy: Receipt = { ok: false, action: ACTION, kind: 'INVALID', reason: '炉子正忙:你已有一炉在炼,等它出炉再投' };

/** 一行话里不许漏出内部占位。 */
const clean = (line: string | null): boolean => line === null || !/undefined|null|NaN|\[object/.test(line);

/* ── 假时钟:只记录 + 手动推进,本文件的被测代码不读真时钟 ── */
function makeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimer: (fn: () => void, ms: number): unknown => { seq += 1; timers.set(seq, { at: now + ms, fn }); return seq; },
    clearTimer: (h: unknown): void => { timers.delete(h as number); },
    /** 推进 ms 毫秒,按到期先后执行;回调里再排的定时器也照样按时到期。 */
    advance(ms: number): void {
      const end = now + ms;
      for (;;) {
        let nextId = -1;
        let nextAt = Number.POSITIVE_INFINITY;
        for (const [id, t] of timers) if (t.at <= end && t.at < nextAt) { nextAt = t.at; nextId = id; }
        if (nextId < 0) break;
        const t = timers.get(nextId)!;
        timers.delete(nextId);
        now = t.at;
        t.fn();
      }
      now = end;
    },
    get pending(): number { return timers.size; },
  };
}

/** 假 socket 上的轮询装置:`sendCollect` 经真的 `ActionEntry` 发出去,收到的报文进 `sent`。 */
function rig(connected = true) {
  const clock = makeClock();
  const sent: Sent[] = [];
  const lines: string[] = [];
  const entry = new ActionEntry({ sendAction: (intent) => { if (!connected) return false; sent.push(intent as Sent); return true; }, canSend: () => connected });
  const brew = createAlchemyBrew({
    sendCollect: () => entry.useAlchemyFurnace({ collect: true }).sent,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onLine: (l) => lines.push(l),
  });
  const collects = (): number => sent.filter((s) => s.action === ACTION && s.collect === true).length;
  return { clock, sent, lines, entry, brew, collects };
}

test('FND249-1 选材 reducer:点选累加、同 id 重复 = 多件、超过 4 件 / 超过持有数被拒、入参不被改', () => {
  let s: AlchemyPick = EMPTY_PICK;
  s = pickReduce(s, { kind: 'add', itemId: 101, owned: 3 });
  eq(s.itemIds, [101], '点一件 ⇒ [101]');
  s = pickReduce(s, { kind: 'add', itemId: 102, owned: 1 });
  s = pickReduce(s, { kind: 'add', itemId: 101, owned: 3 });
  eq(s.itemIds, [101, 102, 101], '同 id 再点 = 多件,按点选顺序');
  eq(s.refused, null, '没被拒 ⇒ refused 为 null');

  const over = pickReduce(s, { kind: 'add', itemId: 102, owned: 1 });
  eq(over.itemIds, [101, 102, 101], '102 只有 1 件、已选 1 件 ⇒ 再点被拒,选材不变');
  ok(typeof over.refused === 'string' && over.refused.includes('只有 1 件'), `被拒要说清为什么(背包里只有 1 件),实得 ${String(over.refused)}`);

  s = pickReduce(s, { kind: 'add', itemId: 103, owned: 1 });
  eq(s.itemIds, [101, 102, 101, 103], '第 4 件可以');
  const full = pickReduce(s, { kind: 'add', itemId: 101, owned: 3 });
  eq(full.itemIds, [101, 102, 101, 103], '★ 第 5 件被拒,选材不变');
  ok(typeof full.refused === 'string' && full.refused.includes('4'), `被拒要说清上限 4 件,实得 ${String(full.refused)}`);

  const afterRemove = pickReduce(full, { kind: 'remove', itemId: 103 });
  eq(afterRemove.itemIds, [101, 102, 101], '取消一件 ⇒ 少一件');
  eq(afterRemove.refused, null, '成功的操作清掉上一次的拒绝原因');
  const afterRemoveDup = pickReduce(afterRemove, { kind: 'remove', itemId: 101 });
  eq(afterRemoveDup.itemIds, [101, 102], '重复的 id 一次只取消一件,取消的是最后点的那件(先点的顺序不乱)');
  const noop = pickReduce(afterRemoveDup, { kind: 'remove', itemId: 999 });
  eq(noop.itemIds, afterRemoveDup.itemIds, '取消一个没选过的 id ⇒ 不变');
  eq(noop.refused, null, '取消没选过的 id 不算「被拒」');
  eq(pickReduce(afterRemoveDup, { kind: 'clear' }), EMPTY_PICK, '清空 ⇒ 回到空选材');

  for (const bad of [0, -3, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const r = pickReduce(EMPTY_PICK, { kind: 'add', itemId: bad, owned: 5 });
    eq(r.itemIds, [], `不合法的物品 id(${bad})⇒ 不入选`);
    ok(typeof r.refused === 'string', `不合法的物品 id(${bad})⇒ 给一句原因`);
  }
  for (const bad of [0, -1, 1.5, Number.NaN]) {
    const r = pickReduce(EMPTY_PICK, { kind: 'add', itemId: 101, owned: bad });
    eq(r.itemIds, [], `不合法的持有数(${bad})⇒ 不入选`);
  }

  const frozen: AlchemyPick = Object.freeze({ itemIds: Object.freeze([101, 102]) as readonly number[], refused: null });
  const next = pickReduce(frozen, { kind: 'add', itemId: 103, owned: 1 });
  eq(frozen.itemIds, [101, 102], '入参(冻结)不被改');
  eq(next.itemIds, [101, 102, 103], '返回的是新选材');
});

test('FND249-2 「投炉」可点的件数边界:2~4 件;常量取合约字面量', () => {
  const mk = (n: number): AlchemyPick => ({ itemIds: Array.from({ length: n }, (_, i) => 100 + (i % 2)), refused: null });
  eq([0, 1, 2, 3, 4, 5].map((n) => pickReady(mk(n))), [false, false, true, true, true, false], '0/1/2/3/4/5 件 ⇒ 仅 2~4 可点');
  eq(ALCHEMY_MIN_PICK, 2, '下限 2 件');
  eq(ALCHEMY_MAX_PICK, 4, '上限 4 件');
  eq(ALCHEMY_POLL_INTERVAL_MS, 1500, '轮询间隔 1500ms(合约 §2)');
  eq(ALCHEMY_POLL_MAX, 80, '至多 80 次(合约 §2)');
  ok(ALCHEMY_TOUCH_MIN_PX >= 44, '触控目标最小边长 ≥ 44px');
});

test('FND249-3 请求构建:新形态 itemIds / collect / 旧形态不变;参数不对在入口就拒', () => {
  eq(useAlchemyFurnaceRequest({ itemIds: [101, 102] }), { ok: true, request: { action: ACTION, payload: { itemIds: [101, 102] } } }, '新形态:只有 itemIds');
  eq(
    useAlchemyFurnaceRequest({ itemIds: [101, 102, 101, 103], orderId: 'o-1' }),
    { ok: true, request: { action: ACTION, payload: { itemIds: [101, 102, 101, 103], orderId: 'o-1' } } },
    '新形态 + orderId(4 件、含重复)',
  );
  const ids = [101, 102];
  const built = useAlchemyFurnaceRequest({ itemIds: ids });
  ids.push(103);
  eq(built.ok && built.request.payload.itemIds, [101, 102], '报文里的数组是拷贝:事后改原数组不影响已构建的请求');

  const collect = useAlchemyFurnaceRequest({ collect: true });
  eq(collect, { ok: true, request: { action: ACTION, payload: { collect: true } } }, '取回:载荷恰好是 { collect: true }');
  eq(collect.ok && Object.keys(collect.request.payload), ['collect'], '取回的键集合恰好是 [collect]');

  eq(useAlchemyFurnaceRequest({ itemId: 101 }), { ok: true, request: { action: ACTION, payload: { itemId: 101 } } }, '旧形态 { itemId } 逐位不变');
  eq(
    useAlchemyFurnaceRequest({ itemId: 101, orderId: 'o-2' }),
    { ok: true, request: { action: ACTION, payload: { itemId: 101, orderId: 'o-2' } } },
    '旧形态 + orderId 逐位不变',
  );
  const noArg = useAlchemyFurnaceRequest({});
  ok(!noArg.ok && noArg.reason.includes('USE_ALCHEMY_FURNACE 需要 itemId'), '什么都不给 ⇒ 仍是旧的那句拒绝');

  for (const bad of [[], [101], [1, 2, 3, 4, 5], [101, 0], [101, -1], [101, 1.5], [101, Number.NaN], [101, '102'], '101,102', null, 7]) {
    const r = useAlchemyFurnaceRequest({ itemIds: bad });
    ok(!r.ok, `itemIds=${JSON.stringify(bad)} ⇒ 入口就拒`);
    ok(!r.ok && typeof r.reason === 'string' && r.reason.includes('USE_ALCHEMY_FURNACE'), `itemIds=${JSON.stringify(bad)} ⇒ 理由可读且点名动作`);
  }
  ok(useAlchemyFurnaceRequest({ itemIds: [1, 2] }).ok, '恰好 2 件 ⇒ 可以');
  ok(useAlchemyFurnaceRequest({ itemIds: [1, 2, 3, 4] }).ok, '恰好 4 件 ⇒ 可以');
  ok(!useAlchemyFurnaceRequest({ itemIds: [101, 102], orderId: '' }).ok, 'orderId 空串 ⇒ 拒');
  ok(!useAlchemyFurnaceRequest({ itemIds: [101, 102], orderId: 5 }).ok, 'orderId 非字符串 ⇒ 拒');

  ok(!useAlchemyFurnaceRequest({ itemId: 101, itemIds: [101, 102] }).ok, 'itemId 与 itemIds 同给 ⇒ 不猜,拒');
  ok(!useAlchemyFurnaceRequest({ collect: true, itemIds: [101, 102] }).ok, 'collect 与 itemIds 同给 ⇒ 不猜,拒');
  ok(!useAlchemyFurnaceRequest({ collect: true, itemId: 101 }).ok, 'collect 与 itemId 同给 ⇒ 不猜,拒');
  ok(!useAlchemyFurnaceRequest({ collect: true, orderId: 'o-3' }).ok, 'collect 与 orderId 同给 ⇒ 不猜,拒(取回不带幂等号)');
  ok(!useAlchemyFurnaceRequest({ collect: false }).ok, 'collect:false 不是取回 ⇒ 落到旧形态的「需要 itemId」');
  ok(!useAlchemyFurnaceRequest({ collect: 'true' }).ok, 'collect 必须是布尔 true');
});

test('FND249-4 假 socket:ActionEntry 把新形态 / collect 发出去;参数不对一条也不发;链路没开 ⇒ NOT_CONNECTED', () => {
  const sent: Sent[] = [];
  const entry = new ActionEntry({ sendAction: (i) => { sent.push(i as Sent); return true; }, canSend: () => true });
  const a = entry.useAlchemyFurnace({ itemIds: [101, 102, 101], orderId: 'o1' });
  eq(a.sent, true, '投炉 ⇒ 发出');
  eq(sent[0], { action: ACTION, itemIds: [101, 102, 101], orderId: 'o1' }, '线上报文:action + itemIds + orderId');
  const b = entry.useAlchemyFurnace({ collect: true });
  eq(b.sent, true, '取回 ⇒ 发出');
  eq(sent[1], { action: ACTION, collect: true }, '线上报文:action + collect:true');
  const bad = entry.useAlchemyFurnace({ itemIds: [101] });
  eq(bad.sent, false, '只选 1 件 ⇒ 不发');
  eq(sent.length, 2, '一条也没多发');
  eq(entry.sentCount, 2, '入口自己的计数也是 2');

  const dead = new ActionEntry({ sendAction: () => false, canSend: () => false });
  const c = dead.useAlchemyFurnace({ collect: true });
  eq(c.sent, false, '链路没开 ⇒ 没发出');
  eq(c.code, 'NOT_CONNECTED', 'code 是 NOT_CONNECTED(轮询据此停)');
});

test('FND249-5 回执一行话:固定配方 / 已知配方 / 已交付名称 + 不猜首创 / 炼制中 / 空炉 / 失败原因', () => {
  const tpl = alchemyReceiptLine(synthDone('template', '小回血丹', { count: 3 }));
  ok(tpl !== null && tpl.includes('固定配方') && tpl.includes('小回血丹') && tpl.includes('×3'), `固定配方:带名称与件数,实得 ${String(tpl)}`);
  ok(tpl !== null && !tpl.includes('已知配方') && !tpl.includes('新发现'), '固定配方的话里不混别的路线名');

  const known = alchemyReceiptLine(synthDone('known', '暖手炉', { craftCount: 5 }));
  ok(known !== null && known.includes('已知配方') && known.includes('暖手炉') && known.includes('第 5 次'), `已知配方:带名称与第几次,实得 ${String(known)}`);
  ok(known !== null && !known.includes('固定配方'), '已知配方的话里不混固定配方');

  const noted = alchemyReceiptLine(synthDone('known', '暖手炉', { note: '材料有点潮,成色一般' }));
  ok(noted !== null && noted.includes('材料有点潮,成色一般'), 'note 非空 ⇒ 带上');
  ok(clean(alchemyReceiptLine(synthDone('template', '小回血丹'))), 'note 为 null ⇒ 不漏出 "null"');

  const brewingSynth = alchemyReceiptLine(synthBrewing());
  ok(brewingSynth !== null && brewingSynth.includes('炼制中') && clean(brewingSynth), `合成回 brewing ⇒ 炼制中,实得 ${String(brewingSynth)}`);
  const brewingCollect = alchemyReceiptLine(collectR('brewing'));
  ok(brewingCollect !== null && brewingCollect.includes('炼制中'), '取回回 brewing ⇒ 仍是炼制中');
  const idle = alchemyReceiptLine(collectR('idle'));
  ok(idle !== null && idle.includes('炉子是空的'), `取回回 idle ⇒ 炉子是空的,实得 ${String(idle)}`);

  const paid = '炼成 月光糖浆';
  const misleading = '你是首发现者！模型配方已记下，退款已到账';
  eq(alchemyReceiptLine(collectR('done', [found({ message: misleading })])), paid,
    '旧 firstDiscovery=true 与自由文案都不是首创事实');
  eq(alchemyReceiptLine(collectR('done', [found({ firstDiscovery: false })])), paid);
  const { firstDiscovery: _hint, ...withoutHint } = found();
  eq(alchemyReceiptLine(collectR('done', [withoutHint])), paid, '旧提示缺失仍可显示确切交付');
  for (const flag of [undefined, null, 'yes', 1, 0, 'false']) {
    eq(alchemyReceiptLine(collectR('done', [found({ firstDiscovery: flag })])), paid, '不把旧提示的值解释成来源');
  }

  const failed = (message: string) => alchemyReceiptLine(collectR('done', [found({ ok: false, itemId: null, message })]));
  eq(failed('炼制超时,炉灵没能在时限内给出结果'), '没炼成:炼制超时，稍后可再投炉');
  eq(failed(FORGE_NO_RESULT_MESSAGE), '没炼成:炉灵没给出合格结果，材料没扣，请稍后再试', 'G73:认的是服务端导出的那句固定话');
  eq(failed('材料不够了(木材缺 1 件),这一炉没有发货;「月光糖浆」的配方已记下,备齐材料再投一次即得'),
    '取回时这炉材料不足，没扣这炉的材料，也没发成品。补齐后可重新投炉。', '保留操作方向，不保证新配方已持久化');
  eq(failed('炼成了「月光糖浆」,但产物没能入包(ITEM_OVERFLOW),材料没动;腾出位置再投一次即得'),
    '没炼成:背包空间不足，腾出位置后可再投炉', '没入包不说炼成');
  eq(failed(misleading), '没炼成:炉子没有给出可取的结果', '未知原因不复述旧文案冒充证据');

  eq(alchemyReceiptLine(collectR('done', [found(), found({ jobId: 'j2', itemName: '雾灯笼', itemId: 778 })])),
    `${paid};炼成 雾灯笼`, '邮箱两条确切结果逐条显示');
  eq(alchemyReceiptLine(collectR('done')), '这一炉没有可取的结果');

  const malformed = '未能确认这次炼制的结果';
  for (const row of [
    { ok: true, route: 'discovered', firstDiscovery: true },
    found({ ok: undefined }), found({ ok: 'yes' }), found({ jobId: ' ' }),
    found({ route: 'known' }), found({ itemId: 0 }), found({ itemId: -5 }), found({ itemId: 7.1 }),
    found({ itemId: 9_007_199_254_740_992 }), found({ itemId: '777' }), found({ itemName: '' }), found({ itemName: 5 }),
    found({ ok: false, itemId: 777, message: misleading }),
  ]) eq(alchemyReceiptLine(collectR('done', [row])), malformed, '不完整/冲突票据不等于成功或失败');
  eq(alchemyReceiptLine(okR({ phase: 'done', results: [null, found()] })), `${malformed};${paid}`,
    '坏的邮箱条目不能隐藏另一条真实交付');
  for (const effect of [
    { phase: 'brewing', route: 'discovering', jobId: 'j1', itemName: null },
    { phase: 'idle', results: [] },
    { phase: 'done', results: [found()] },
    { phase: 'done', route: 'known', itemId: 1, itemName: '木板', count: 1, craftCount: 1, note: null },
  ] as Record<string, unknown>[]) {
    const refusedWithEffect: Receipt = { ok: false, action: ACTION, kind: 'INVALID', reason: '炉子正忙:你已有一炉在炼', effect };
    eq(alchemyReceiptLine(refusedWithEffect), null, `★ 被拒回执即使带着 effect(phase=${String(effect.phase)})也不读 ⇒ null(失败只由通用回执文案说)`);
  }

  for (const [why, r] of [
    ['effect 为 null', okR(null)],
    ['effect 为空对象(旧形态回执)', okR({})],
    ['旧形态带 itemId', okR({ itemId: 101, itemName: '木板' })],
    ['phase 不认识', okR({ phase: 'weird' })],
    ['服务端自带 line', okR({ line: '一句别的话' })],
    ['PERMISSION 拒绝', rejectPerm],
    ['INVALID 拒绝', rejectBusy],
  ] as [string, Receipt][]) {
    eq(alchemyReceiptLine(r), null, `${why} ⇒ null(交给通用回执文案)`);
  }
});

test('FND249-6 brewStep(纯):状态转移表 —— brewing 继续、done / idle / reject 停、80 次封顶、未知回执不动', () => {
  const idle: AlchemyBrewState = { active: false, collectsSent: 0 };
  const at = (n: number): AlchemyBrewState => ({ active: true, collectsSent: n });

  const start = brewStep(idle, synthBrewing());
  eq(start.state, { active: true, collectsSent: 1 }, '合成回 brewing ⇒ 进入炼制,已排 1 次 collect');
  eq(start.poll, true, '合成回 brewing ⇒ 要轮询');
  ok(start.line !== null && start.line.includes('炼制中'), '合成回 brewing ⇒ 说「炼制中」');

  const mid = brewStep(at(3), collectR('brewing'));
  eq(mid.state, { active: true, collectsSent: 4 }, '取回回 brewing ⇒ 计数 +1');
  eq(mid.poll, true, '取回回 brewing ⇒ 继续轮询');
  eq(mid.line, null, '取回回 brewing ⇒ 不重复刷「炼制中」(飘字条不被 80 次刷屏)');

  const last = brewStep(at(79), collectR('brewing'));
  eq(last.state, { active: true, collectsSent: 80 }, '第 79 次回 brewing ⇒ 还能排第 80 次');
  eq(last.poll, true, '第 80 次还要发');
  const capped = brewStep(at(80), collectR('brewing'));
  eq(capped.state, { active: false, collectsSent: 80 }, '★ 第 80 次回 brewing ⇒ 封顶,不再排');
  eq(capped.poll, false, '封顶 ⇒ 不轮询');
  ok(capped.line !== null && capped.line.includes('取回'), '封顶 ⇒ 告诉玩家稍后点「取回」');
  const restart = brewStep(capped.state, synthBrewing());
  eq(restart.state, { active: true, collectsSent: 1 }, '★ 封顶之后新开一炉 ⇒ 计数从头数(不带着上一炉的 80 次)');
  eq(restart.poll, true, '封顶之后新开一炉 ⇒ 照样要轮询');
  ok(restart.line !== null && restart.line.includes('炼制中'), '封顶之后新开一炉 ⇒ 说「炼制中」');

  const done = brewStep(at(5), collectR('done', [found()]));
  eq(done.state, { active: false, collectsSent: 0 }, 'done ⇒ 停并清零');
  eq(done.poll, false, 'done ⇒ 不再轮询');
  ok(done.line !== null && done.line.includes('月光糖浆'), 'done ⇒ 一行话带名称');
  const doneEmpty = brewStep(at(5), collectR('done', []));
  eq(doneEmpty.state.active, false, 'done 但 results 为空(服务端不该这样回)⇒ 也要停,不死轮询');
  eq(doneEmpty.poll, false, 'done 空 ⇒ 不轮询');
  ok(clean(doneEmpty.line), 'done 空 ⇒ 不漏占位');

  const idled = brewStep(at(5), collectR('idle'));
  eq(idled.state, { active: false, collectsSent: 0 }, 'idle ⇒ 停并清零');
  eq(idled.poll, false, 'idle ⇒ 不轮询');
  ok(idled.line !== null && idled.line.includes('炉子是空的'), 'idle ⇒ 炉子是空的');

  for (const [why, r] of [['PERMISSION', rejectPerm], ['INVALID 炉子正忙', rejectBusy]] as [string, Receipt][]) {
    const stopped = brewStep(at(5), r);
    eq(stopped.state, { active: false, collectsSent: 0 }, `${why} 拒绝 ⇒ 停并清零`);
    eq(stopped.poll, false, `${why} 拒绝 ⇒ 不轮询`);
    eq(stopped.line, null, `${why} 拒绝 ⇒ 不在这里造第二份文案(通用回执文案会说)`);
    eq(brewStep(idle, r), { state: idle, line: null, poll: false }, `空闲时收到 ${why} 拒绝 ⇒ 状态不变、不轮询`);
  }

  eq(brewStep(idle, synthDone('template', '小回血丹')).state, idle, '同步完成 ⇒ 不进入炼制');
  eq(brewStep(idle, synthDone('template', '小回血丹')).poll, false, '同步完成 ⇒ 不轮询');
  ok((brewStep(idle, synthDone('known', '暖手炉')).line ?? '').includes('已知配方'), '同步完成 ⇒ 一行话');

  for (const r of [okR(null), okR({}), okR({ itemId: 101 }), okR({ phase: 'weird' })]) {
    eq(brewStep(at(5), r), { state: at(5), line: null, poll: false }, '看不懂的回执(含旧形态)⇒ 状态不动、不新排轮询');
  }

  const frozen = Object.freeze({ active: true, collectsSent: 2 });
  brewStep(frozen, collectR('brewing'));
  eq(frozen, { active: true, collectsSent: 2 }, '入参状态不被改');
});

test('FND249-7 轮询调度:brewing 后每 1500ms 一次 collect、done / idle / reject 即停、80 次封顶、取消即停、链路断了即停', () => {
  /* 节奏:收到 brewing ⇒ 1499ms 时还没发,1500ms 时发第 1 次;收到 brewing ⇒ 再 1500ms 发第 2 次 */
  const a = rig();
  a.brew.onResult(synthBrewing());
  eq(a.brew.active, true, '收到 brewing ⇒ 进入炼制');
  a.clock.advance(1499);
  eq(a.collects(), 0, '1499ms:还没发');
  a.clock.advance(1);
  eq(a.collects(), 1, '1500ms:发出第 1 次 collect');
  eq(a.sent[0], { action: ACTION, collect: true }, '发的就是 { collect: true }');
  a.clock.advance(5000);
  eq(a.collects(), 1, '回执没到就不抢发第 2 次(一条在途,不堆请求)');
  a.brew.onResult(collectR('brewing'));
  a.clock.advance(1499);
  eq(a.collects(), 1, '收到 brewing 后 1499ms:还没发');
  a.clock.advance(1);
  eq(a.collects(), 2, '收到 brewing 后 1500ms:发第 2 次');
  a.brew.onResult(collectR('done', [found()]));
  eq(a.brew.active, false, 'done ⇒ 停');
  eq(a.clock.pending, 0, 'done ⇒ 没有残留定时器');
  a.clock.advance(60000);
  eq(a.collects(), 2, '★ done 之后一分钟也不再发');
  ok(a.lines.some((l) => l.includes('炼制中')) && a.lines.includes('炼成 月光糖浆'), '玩家依次读到「炼制中」和交付名称');
  ok(a.lines.every(clean), '所有行都不漏占位');

  /* 80 次封顶:回执永远是 brewing */
  const b = rig();
  b.brew.onResult(synthBrewing());
  for (let i = 0; i < 400 && b.clock.pending > 0; i += 1) {
    const before = b.collects();
    b.clock.advance(1500);
    if (b.collects() > before) b.brew.onResult(collectR('brewing'));
  }
  eq(b.collects(), 80, '★ 一直 brewing ⇒ 恰好发 80 次 collect');
  eq(b.brew.active, false, '封顶后停');
  eq(b.clock.pending, 0, '封顶后没有残留定时器');
  b.clock.advance(600000);
  eq(b.collects(), 80, '封顶后再久也不发');
  ok(b.lines.length > 0 && (b.lines[b.lines.length - 1] ?? '').includes('取回'), '封顶后最后一行告诉玩家点「取回」');
  b.brew.onResult(synthBrewing());
  eq(b.brew.active, true, '封顶后玩家再投一炉 ⇒ 重新进入炼制');
  const capBefore = b.collects();
  b.clock.advance(1500);
  eq(b.collects(), capBefore + 1, '★ 封顶后新开一炉 ⇒ 1500ms 后照样发 collect(计数没带着上一炉)');

  /* idle / reject 即停 */
  for (const [why, stopper] of [['idle', collectR('idle')], ['PERMISSION', rejectPerm], ['INVALID 炉子正忙', rejectBusy]] as [string, Receipt][]) {
    const c = rig();
    c.brew.onResult(synthBrewing());
    c.clock.advance(1500);
    c.brew.onResult(stopper);
    eq(c.brew.active, false, `${why} ⇒ 停`);
    eq(c.clock.pending, 0, `${why} ⇒ 没有残留定时器`);
    c.clock.advance(60000);
    eq(c.collects(), 1, `${why} ⇒ 之后不再发`);
  }

  /* 定时器还没到点,别的回执先到:停下时必须把在排的那个定时器也清掉 */
  for (const [why, stopper] of [['idle', collectR('idle')], ['取回 done', collectR('done', [found()])], ['PERMISSION', rejectPerm], ['INVALID 炉子正忙', rejectBusy]] as [string, Receipt][]) {
    const c = rig();
    c.brew.onResult(synthBrewing());
    eq(c.clock.pending, 1, `前提(${why}):brewing 之后有一个在排的定时器`);
    c.brew.onResult(stopper);
    eq(c.brew.active, false, `${why} 抢在定时器前到 ⇒ 停`);
    eq(c.clock.pending, 0, `★ ${why} 抢在定时器前到 ⇒ 在排的定时器被清掉`);
    c.clock.advance(60000);
    eq(c.collects(), 0, `${why} 抢在定时器前到 ⇒ 一条 collect 也不发`);
  }

  /* 取消 */
  const d = rig();
  d.brew.onResult(synthBrewing());
  d.brew.cancel();
  eq(d.brew.active, false, '取消 ⇒ 不再炼制中');
  eq(d.clock.pending, 0, '取消 ⇒ 清掉定时器');
  d.clock.advance(60000);
  eq(d.collects(), 0, '取消 ⇒ 一条 collect 也没发');
  d.brew.onResult(synthBrewing());
  d.clock.advance(1500);
  eq(d.collects(), 1, '取消后还能重新开始');

  /* 重复的 brewing(同一炉被喂两次)不能让轮询翻倍 */
  const e = rig();
  e.brew.onResult(synthBrewing());
  e.brew.onResult(synthBrewing());
  eq(e.clock.pending, 1, '重复 brewing ⇒ 只有一个在排的定时器');
  e.clock.advance(1500);
  eq(e.collects(), 1, '重复 brewing ⇒ 1500ms 内只发 1 次');

  /* 看不懂的回执(旧形态)不拆掉在排的定时器 */
  const f = rig();
  f.brew.onResult(synthBrewing());
  f.brew.onResult(okR({ itemId: 5 }));
  eq(f.brew.active, true, '旧形态回执夹在中间 ⇒ 仍在炼制');
  f.clock.advance(1500);
  eq(f.collects(), 1, '旧形态回执夹在中间 ⇒ 定时器还在,照发 collect');

  /* 链路断了:sendCollect 返回 false ⇒ 停,并告诉玩家 */
  const g = rig(false);
  g.brew.onResult(synthBrewing());
  g.clock.advance(1500);
  eq(g.brew.active, false, '链路没开 ⇒ 停');
  eq(g.clock.pending, 0, '链路没开 ⇒ 不再排');
  ok(g.lines.some((l) => l.includes('连接')), '链路没开 ⇒ 告诉玩家连接断了');
  ok(g.lines.every(clean), '链路没开 ⇒ 行不漏占位');
});

test('FND249-8 端到端(假 socket + 脚本回执):§2 的每种 effect 与两种 reject 都走通', () => {
  /* 异步交付:brewing → brewing → done/discovered */
  const a = rig();
  a.entry.useAlchemyFurnace({ itemIds: [101, 102] });
  eq(a.sent[0], { action: ACTION, itemIds: [101, 102] }, '先发的是合成');
  a.brew.onResult(synthBrewing());
  a.clock.advance(1500);
  a.brew.onResult(collectR('brewing'));
  a.clock.advance(1500);
  a.brew.onResult(collectR('done', [found()]));
  eq(a.sent.map((s) => (s.collect === true ? 'collect' : 'synth')), ['synth', 'collect', 'collect'], '线上顺序:合成 → collect → collect');
  const lastLine = a.lines[a.lines.length - 1] ?? '';
  eq(lastLine, '炼成 月光糖浆', '假 socket 收到旧缓存提示时，最后一行仍只证实交付');
  eq(a.brew.active, false, '收尾后不再炼制中');

  /* 已知:同步 done/known,不轮询 */
  const b = rig();
  b.entry.useAlchemyFurnace({ itemIds: [101, 102] });
  b.brew.onResult(synthDone('known', '月光糖浆', { itemId: 777, craftCount: 2 }));
  b.clock.advance(60000);
  eq(b.collects(), 0, '已知路线同步出货 ⇒ 一条 collect 都不发');
  ok((b.lines[b.lines.length - 1] ?? '').includes('已知配方'), '已知配方那一行');
  ok((b.lines[b.lines.length - 1] ?? '').includes('第 2 次'), '带上第几次');

  /* 固定配方:同步 done/template */
  const c = rig();
  c.brew.onResult(synthDone('template', '小回血丹'));
  c.clock.advance(60000);
  eq(c.collects(), 0, '固定配方同步出货 ⇒ 不轮询');
  ok((c.lines[c.lines.length - 1] ?? '').includes('固定配方'), '固定配方那一行');

  /* 空炉:点「取回」得到 idle */
  const d = rig();
  d.entry.useAlchemyFurnace({ collect: true });
  d.brew.onResult(collectR('idle'));
  eq(d.clock.pending, 0, '取回得到 idle ⇒ 不排轮询');
  ok((d.lines[d.lines.length - 1] ?? '').includes('炉子是空的'), '空炉那一行');

  /* 离线后取回:没有在途的炼制,玩家点「取回」,得到 done ⇒ 读到结果,不排轮询 */
  const e = rig();
  e.entry.useAlchemyFurnace({ collect: true });
  e.brew.onResult(collectR('done', [found({ firstDiscovery: false })]));
  eq(e.clock.pending, 0, '离线后取回拿到 done ⇒ 不排轮询');
  ok((e.lines[e.lines.length - 1] ?? '').includes('月光糖浆'), '离线后取回 ⇒ 读到名称');

  /* 取回得到 brewing(还没炼好):从这一刻起开始轮询 */
  const f = rig();
  f.entry.useAlchemyFurnace({ collect: true });
  f.brew.onResult(collectR('brewing'));
  eq(f.brew.active, true, '取回得到 brewing ⇒ 接着轮询');
  const manual = f.collects();
  eq(manual, 1, '前提:玩家手点的那一次 collect 已经发出(1 次)');
  f.clock.advance(1499);
  eq(f.collects(), manual, '取回得到 brewing 后 1499ms:轮询还没发');
  f.clock.advance(1);
  eq(f.collects(), manual + 1, '取回得到 brewing ⇒ 1500ms 后轮询恰好再发 1 次 collect');

  /* reject:没有权限 */
  const g = rig();
  g.entry.useAlchemyFurnace({ itemIds: [101, 102] });
  g.brew.onResult(rejectPerm);
  eq(g.clock.pending, 0, 'PERMISSION ⇒ 不轮询');
  eq(g.lines, [], 'PERMISSION ⇒ 面板不另造文案');
  const permLine = describeEntryReceipt({ action: ACTION, ok: false, kind: 'PERMISSION' } as never);
  ok(permLine.includes('炼金台') && permLine.includes('你没有这个权限'), `通用回执文案说「炼金台 ✗ 你没有这个权限」,实得 ${permLine}`);

  /* reject:炉子正忙 */
  const h = rig();
  h.entry.useAlchemyFurnace({ itemIds: [101, 102] });
  h.brew.onResult(rejectBusy);
  eq(h.clock.pending, 0, '炉子正忙 ⇒ 不轮询');
  const busyLine = describeEntryReceipt({ action: ACTION, ok: false, kind: 'INVALID', reason: rejectBusy.reason } as never);
  ok(busyLine.includes('炼金台') && busyLine.includes('炉子正忙'), `通用回执文案带出服务端的「炉子正忙」,实得 ${busyLine}`);
});

test('FND249-9 材料行:按背包顺序,带名称 / 持有 / 已选 / 能不能再点;与选材 reducer 的拒绝口径一致', () => {
  const bag = [{ id: 101, count: 3 }, { id: 102, count: 1 }, { id: 103, count: 2 }];
  const names = new Map<number, string>([[101, '木板'], [102, '铁锭']]);
  const nameOf = (id: number): string | undefined => names.get(id);

  const rows = materialRows(bag, EMPTY_PICK, nameOf);
  eq(rows.map((r) => r.itemId), [101, 102, 103], '行序 = 背包顺序');
  eq(rows.map((r) => r.name), ['木板', '铁锭', '物品 103'], '有名用名;查不到名字 ⇒ 退回「物品 id」,不漏 undefined');
  eq(rows.map((r) => r.owned), [3, 1, 2], '持有数取背包');
  eq(rows.map((r) => r.picked), [0, 0, 0], '没选时已选为 0');
  eq(rows.map((r) => r.canAdd), [true, true, true], '没选时每行都能点');
  eq(materialRows(bag, EMPTY_PICK, () => '').map((r) => r.name), ['物品 101', '物品 102', '物品 103'], '名字是空串 ⇒ 也退回「物品 id」');

  const picked: AlchemyPick = { itemIds: [101, 102, 101], refused: null };
  const r2 = materialRows(bag, picked, nameOf);
  eq(r2.map((r) => r.picked), [2, 1, 0], '已选件数按 id 计(同 id 重复 = 多件)');
  eq(r2.map((r) => r.canAdd), [true, false, true], '102 只有 1 件、已选 1 件 ⇒ 不能再点;另两行还能点');

  const full: AlchemyPick = { itemIds: [101, 102, 101, 103], refused: null };
  eq(materialRows(bag, full, nameOf).map((r) => r.canAdd), [false, false, false], '已选满 4 件 ⇒ 所有行都不能再点');
  eq(materialRows([], EMPTY_PICK, nameOf), [], '空背包 ⇒ 没有行');

  /* 行上的「能不能点」必须与点下去 reducer 给的结果一致:否则按钮亮着、点了却被拒。 */
  for (const pk of [EMPTY_PICK, picked, full]) {
    for (const row of materialRows(bag, pk, nameOf)) {
      const after = pickReduce(pk, { kind: 'add', itemId: row.itemId, owned: row.owned });
      eq(row.canAdd, after.refused === null, `选材 ${JSON.stringify(pk.itemIds)} 下 ${row.itemId} 的 canAdd 与 reducer 同口径`);
    }
  }

  const frozenBag = Object.freeze([Object.freeze({ id: 101, count: 1 })]);
  eq(materialRows(frozenBag, EMPTY_PICK, nameOf).length, 1, '入参(冻结)不被改,也不抛');
});

test('FND249-10 修剪:出炉扣料 / 丢东西后,已选材料收缩到背包放得下;没变化 ⇒ 原样', () => {
  const pick: AlchemyPick = { itemIds: [101, 102, 101], refused: '旧的拒绝' };

  const same = pickPrune(pick, [{ id: 101, count: 2 }, { id: 102, count: 1 }]);
  eq(same.itemIds, [101, 102, 101], '背包放得下 ⇒ 选材不变');
  eq(same.refused, '旧的拒绝', '没修剪 ⇒ 不动上一次的拒绝原因');

  const less = pickPrune(pick, [{ id: 101, count: 1 }, { id: 102, count: 1 }]);
  eq(less.itemIds, [101, 102], '101 只剩 1 件 ⇒ 少选一件(保留先点的、顺序不乱)');
  eq(less.refused, null, '修剪过 ⇒ 清掉过期的拒绝原因');

  eq(pickPrune(pick, [{ id: 101, count: 3 }]).itemIds, [101, 101], '102 没了 ⇒ 去掉 102,101 照旧');
  eq(pickPrune(pick, []).itemIds, [], '背包空了 ⇒ 全清');
  eq(pickPrune(EMPTY_PICK, [{ id: 101, count: 1 }]).itemIds, [], '本来就没选 ⇒ 仍是空');

  const frozen: AlchemyPick = Object.freeze({ itemIds: Object.freeze([101, 101]) as readonly number[], refused: null });
  const pruned = pickPrune(frozen, [{ id: 101, count: 1 }]);
  eq(frozen.itemIds, [101, 101], '入参(冻结)不被改');
  eq(pruned.itemIds, [101], '返回的是修剪后的新选材');
});

test('FND249-11 投炉回执后清选材:只有「合成」回执(同步出货 / 登记炼制)清空;取回 / 被拒 / 看不懂都不动', () => {
  const pick: AlchemyPick = { itemIds: [101, 102, 101], refused: null };

  eq(pickAfterReceipt(pick, synthDone('template', '小回血丹')), EMPTY_PICK, '固定配方同步出货 ⇒ 清空(料已被服务端扣了,不留着让玩家重复点)');
  eq(pickAfterReceipt(pick, synthDone('known', '暖手炉')), EMPTY_PICK, '已知配方同步出货 ⇒ 清空');
  eq(pickAfterReceipt(pick, synthBrewing()), EMPTY_PICK, '登记了炼制(brewing / discovering)⇒ 清空');

  for (const [why, r] of [
    ['取回回 idle', collectR('idle')],
    ['取回回 brewing', collectR('brewing')],
    ['取回回 done', collectR('done', [found()])],
  ] as [string, Receipt][]) {
    eq(pickAfterReceipt(pick, r), pick, `${why} ⇒ 选材不动(取回与正在挑的材料无关)`);
  }
  for (const [why, r] of [['PERMISSION', rejectPerm], ['INVALID 炉子正忙', rejectBusy]] as [string, Receipt][]) {
    eq(pickAfterReceipt(pick, r), pick, `★ ${why} 拒绝 ⇒ 选材保留(没投进去,玩家改一改还能再投)`);
  }
  for (const r of [okR(null), okR({}), okR({ itemId: 101, itemName: '木板' }), okR({ phase: 'weird' })]) {
    eq(pickAfterReceipt(pick, r), pick, '看不懂的回执(含旧形态)⇒ 选材不动');
  }
  eq(pickAfterReceipt(EMPTY_PICK, synthBrewing()), EMPTY_PICK, '本来就空 ⇒ 仍是空');

  const frozen: AlchemyPick = Object.freeze({ itemIds: Object.freeze([101, 102]) as readonly number[], refused: '旧' });
  pickAfterReceipt(frozen, synthBrewing());
  eq(frozen.itemIds, [101, 102], '入参(冻结)不被改');
});

/** 取 `head` 起、到它自己的 `\n  });` 为止的实参字面量(与 216 / 217 取 createTouchActions 的办法一致);找不到 ⇒ 空串。 */
function literalOf(code: string, head: string): string {
  const at = code.indexOf(head);
  if (at < 0) return '';
  const end = code.indexOf('\n  });', at);
  return end < 0 ? '' : code.slice(at, end);
}
/** 取 `head` 起、到下一个两格缩进的 `\n  }` 为止的函数体;找不到 ⇒ 空串。 */
function bodyOf(code: string, head: string): string {
  const at = code.indexOf(head);
  if (at < 0) return '';
  const end = code.indexOf('\n  }', at);
  return end < 0 ? '' : code.slice(at, end);
}
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

test('FND249-12 main.ts 接线(注入验证):面板只在触屏挂、回执(含被拒)递给面板、命中先于摇杆、背包 / 发送走同一个入口、热键 3 不动', () => {
  const code = strip(src('../client/src/main.ts'));

  const wired = (c: string): boolean => {
    const lit = literalOf(c, 'createAlchemyPanel({');
    return /import \{ createAlchemyPanel \} from '\.\/ui\/alchemy_panel\.ts';/.test(c)
      && /import \{ ITEM_BY_ID \} from '\.\.\/\.\.\/shared\/constants\/items\.ts';/.test(c)
      && count(c, 'createAlchemyPanel({') === 1
      && count(c, 'alchemyPanel.mount(') === 1
      && /if \(coarsePointer\) alchemyPanel\.mount\(root\);/.test(c)
      && lit.includes('bag: () => bag')
      && lit.includes('nameOf: (id) => ITEM_BY_ID.get(id)?.name')
      && lit.includes('actionEntry.useAlchemyFurnace({ itemIds })')
      && lit.includes('actionEntry.useAlchemyFurnace({ collect: true })')
      && lit.includes('say: (text) => { lastAction = text; }')
      && /if \(r\.action === 'USE_ALCHEMY_FURNACE'\) alchemyPanel\.onResult\(r\);/.test(c)
      && bodyOf(c, 'function pointerConsumedByUi(').includes('alchemyPanel.hitAt(x, y)')
      && c.includes('alchemyPanel.update();')
      && c.includes('alchemyPanel.dispose();');
  };
  const hotkeyKept = (c: string): boolean => c.includes('useAlchemyFurnace: () => ({ itemId: lastItemId })');

  ok(wired(code), 'main.ts 已接上炼金面板(import / 创建一次 / 触屏才挂 / 回执 / 命中 / 更新 / 卸载 / 端口)');
  ok(hotkeyKept(code), '键盘热键 3 的端口一个字没动:`useAlchemyFurnace: () => ({ itemId: lastItemId })`');

  for (const victim of [
    'alchemyPanel.mount(root)',
    'alchemyPanel.onResult(r)',
    'alchemyPanel.hitAt(x, y)',
    'alchemyPanel.update()',
    'alchemyPanel.dispose()',
    'actionEntry.useAlchemyFurnace({ itemIds })',
    'actionEntry.useAlchemyFurnace({ collect: true })',
    'bag: () => bag',
    'nameOf: (id) => ITEM_BY_ID.get(id)?.name',
    "r.action === 'USE_ALCHEMY_FURNACE'",
    "import { createAlchemyPanel } from './ui/alchemy_panel.ts';",
  ]) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!wired(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!wired(code.replace('if (coarsePointer) alchemyPanel.mount(root);', 'alchemyPanel.mount(root);')), '注入(桌面也挂触屏面板)后判据必须转红');
  ok(!wired(code.replace("if (r.action === 'USE_ALCHEMY_FURNACE') alchemyPanel", "if (r.action === 'USE_ALCHEMY_FURNACE' && r.ok) alchemyPanel")), '注入(被拒回执不递给面板)后判据必须转红:被拒也要让轮询停下');
  ok(!hotkeyKept(code.replace('useAlchemyFurnace: () => ({ itemId: lastItemId })', 'useAlchemyFurnace: () => ({ itemIds: [lastItemId] })')), '注入(改了热键 3 的端口)后热键判据必须转红');
  const alchemyLit = literalOf(code, 'createAlchemyPanel({');
  ok(alchemyLit !== '', '前提:取得 createAlchemyPanel({ ... }) 的实参字面量');
  ok(!wired(code.replace(alchemyLit, () => alchemyLit.replace('say: (text) => { lastAction = text; }', 'say: () => {}'))), '注入(面板的 say 端口不写 main 的 lastAction)后判据必须转红');
});

/* ═════════════ DOM 壳(createAlchemyPanel)═════════════
 * 纯函数的判据管不到「点哪里发什么、炉子在炼时拦不拦第二炉、背包变了才重画、命中区、触控目标、卸载干不干净」这些接线;
 * 它们全在壳里,壳一旦接错,玩家看到的就是「按钮亮着、点了没反应」。
 * 这里用最小假 DOM 驱动**真实壳代码**(不是复制一份逻辑来比对),定时器换成假时钟,时间由本文件推进。 */

interface FakeEv { stopPropagation(): void; preventDefault(): void }

/** 只认本壳用到的样式键:`cssText` 整串写入会被解析,`display` / `opacity` 可单独读写。 */
class FakeStyle {
  private readonly m = new Map<string, string>();
  get cssText(): string { return [...this.m].map(([k, v]) => `${k}:${v}`).join(';'); }
  set cssText(v: string) {
    this.m.clear();
    for (const d of v.split(';')) {
      const i = d.indexOf(':');
      if (i > 0) this.m.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
    }
  }
  get display(): string { return this.m.get('display') ?? ''; }
  set display(v: string) { this.m.set('display', v); }
  get opacity(): string { return this.m.get('opacity') ?? ''; }
  set opacity(v: string) { this.m.set('opacity', v); }
  /** 取样式键的像素值;没写 / 不是数 ⇒ NaN(判据里 `>= 44` 自然为假)。 */
  px(key: string): number { return Number.parseFloat(this.m.get(key) ?? 'NaN'); }
}

class FakeEl {
  readonly style = new FakeStyle();
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private own = '';
  private readonly handlers = new Map<string, ((ev: FakeEv) => void)[]>();
  set textContent(v: string) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.own = v;
  }
  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join(''); }
  /** 只算自己这一层的文字(不含子节点):用来按钮上的字找按钮。 */
  get ownText(): string { return this.own; }
  append(...cs: FakeEl[]): void { for (const c of cs) { c.parent = this; this.children.push(c); } }
  replaceChildren(...cs: FakeEl[]): void {
    for (const c of this.children) c.parent = null;
    this.children = [];
    this.append(...cs);
  }
  remove(): void {
    if (this.parent !== null) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  addEventListener(type: string, fn: (ev: FakeEv) => void): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
  /** 派发一个事件:先在自己身上跑,没人 stopPropagation 就冒泡到祖先(路径在派发前定好,与真 DOM 一致)。 */
  fire(type: string): void {
    const path: FakeEl[] = [];
    for (let e: FakeEl | null = this; e !== null; e = e.parent) path.push(e);
    let stopped = false;
    const ev: FakeEv = { stopPropagation: () => { stopped = true; }, preventDefault: () => {} };
    for (const e of path) {
      for (const h of e.handlers.get(type) ?? []) h(ev);
      if (stopped) break;
    }
  }
  /** 手指按下:按钮用 pointerdown 触发。 */
  tap(): void { this.fire('pointerdown'); }
  /** 手指抬起且没拖动:浏览器才合成 click(拖动滚动不会合成),材料行用它触发。 */
  click(): void { this.fire('click'); }
}

const walk = (n: FakeEl): FakeEl[] => [n, ...n.children.flatMap(walk)];

interface DomRig {
  readonly root: FakeEl;
  readonly panel: ReturnType<typeof createAlchemyPanel>;
  readonly clock: ReturnType<typeof makeClock>;
  readonly state: { bag: { id: number; count: number }[]; brewOk: boolean; collectOk: boolean };
  readonly calls: { brew: number[][]; collect: number; say: string[] };
  /** 控件层的四块(顺序是壳的布局事实:入口钮、面板、飘字条)。 */
  entry(): FakeEl;
  card(): FakeEl;
  notice(): FakeEl;
  header(): FakeEl;
  status(): FakeEl;
  button(text: string): FakeEl;
  rows(): FakeEl[];
  nameAt(i: number): string;
  subAt(i: number): string;
}

const DOM_NAMES = new Map<number, string>([[101, '木板'], [102, '铁锭']]);

function withDom(fn: (r: DomRig) => void): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { document: g.document, setTimeout: g.setTimeout, clearTimeout: g.clearTimeout };
  const clock = makeClock();
  g.document = { createElement: () => new FakeEl() };
  g.setTimeout = clock.setTimer;
  g.clearTimeout = clock.clearTimer;
  try {
    const state = { bag: [{ id: 101, count: 3 }, { id: 102, count: 1 }, { id: 103, count: 2 }], brewOk: true, collectOk: true };
    const calls = { brew: [] as number[][], collect: 0, say: [] as string[] };
    const root = new FakeEl();
    const panel = createAlchemyPanel({
      bag: () => state.bag,
      nameOf: (id) => DOM_NAMES.get(id),
      brew: (ids) => { calls.brew.push([...ids]); return state.brewOk; },
      collect: () => { calls.collect += 1; return state.collectOk; },
      say: (t) => { calls.say.push(t); },
    });
    panel.mount(root as unknown as HTMLElement);
    const layer = (): FakeEl => root.children[0]!;
    const card = (): FakeEl => layer().children[1]!;
    const rig: DomRig = {
      root, panel, clock, state, calls,
      entry: () => walk(root).find((e) => e.ownText === '炼' || e.ownText === '炼中')!,
      card,
      notice: () => layer().children[2]!,
      header: () => card().children[0]!,
      status: () => card().children[2]!,
      button: (text) => walk(root).find((e) => e.ownText === text)!,
      rows: () => card().children[1]!.children,
      nameAt: (i) => card().children[1]!.children[i]!.children[0]!.children[0]!.textContent,
      subAt: (i) => card().children[1]!.children[i]!.children[0]!.children[1]!.textContent,
    };
    fn(rig);
    panel.dispose();
  } finally {
    g.document = saved.document;
    g.setTimeout = saved.setTimeout;
    g.clearTimeout = saved.clearTimeout;
  }
}

test('FND249-13 DOM 壳:挂载一次、入口开合、命中区只在展开时算、触控目标 ≥44px', () => {
  withDom((r) => {
    eq(r.root.children.length, 1, '挂载后根下恰好一层控件');
    r.panel.mount(r.root as unknown as HTMLElement);
    eq(r.root.children.length, 1, '★ 重复挂载 ⇒ 仍只有一层(不叠第二层)');
    eq(r.card().style.display, 'none', '面板初始收起');
    eq(r.entry().ownText, '炼', '入口钮写「炼」');

    r.entry().rect = { left: 300, top: 500, right: 356, bottom: 556 };
    r.card().rect = { left: 8, top: 56, right: 340, bottom: 400 };
    ok(r.panel.hitAt(310, 510), '入口钮上 ⇒ 命中(不让手指穿到摇杆 / 攻击)');
    ok(!r.panel.hitAt(20, 100), '★ 面板收起时它那块区域不算命中(别吃掉摇杆的手势)');
    r.entry().tap();
    eq(r.card().style.display, 'block', '点入口钮 ⇒ 面板展开');
    ok(r.panel.hitAt(20, 100), '面板展开 ⇒ 面板区域命中');
    ok(r.panel.hitAt(310, 510), '展开时入口钮仍命中');
    ok(!r.panel.hitAt(200, 450), '两块之外不命中');
    r.button('关').tap();
    eq(r.card().style.display, 'none', '点「关」⇒ 收起');
    ok(!r.panel.hitAt(20, 100), '收起后不再命中');
    r.entry().tap();
    eq(r.card().style.display, 'block', '再点入口钮 ⇒ 重新展开');
    r.entry().tap();
    eq(r.card().style.display, 'none', '展开时点入口钮 ⇒ 收起(开合切换)');

    /* 触控目标:入口钮、面板里所有按钮、材料行都不小于 44px */
    r.entry().tap();
    r.rows()[0]!.click();
    eq(r.subAt(0), '持有 3 · 已选 1', '前提:抬手(click)选上一件');
    const minus = r.rows()[0]!.children[1]!;
    eq(minus.ownText.length, 1, '前提:选了一件的行上出现单字的「减」按钮');
    for (const [label, b] of [['投炉', r.button('投炉')], ['取回', r.button('取回')], ['清空', r.button('清空')], ['关', r.button('关')], ['减', minus]] as [string, FakeEl][]) {
      ok(b.style.px('min-height') >= ALCHEMY_TOUCH_MIN_PX, `「${label}」按钮高度 ≥ 44px,实得 ${b.style.px('min-height')}`);
      ok(b.style.px('min-width') >= ALCHEMY_TOUCH_MIN_PX, `「${label}」按钮宽度 ≥ 44px,实得 ${b.style.px('min-width')}`);
    }
    ok(r.entry().style.px('width') >= 44 && r.entry().style.px('height') >= 44, `入口钮 ≥ 44×44,实得 ${r.entry().style.px('width')}×${r.entry().style.px('height')}`);
    for (const [i, row] of r.rows().entries()) ok(row.style.px('min-height') >= 44, `第 ${i} 行材料的点击热区高度 ≥ 44px,实得 ${row.style.px('min-height')}`);
  });
});

test('FND249-14 DOM 壳:点选 / 减一件 / 持有数与上限被拒 / 投炉发出点选顺序 / 回执后清选材', () => {
  withDom((r) => {
    r.entry().tap();
    eq(r.rows().length, 3, '背包 3 种 ⇒ 3 行');
    eq(r.rows().map((_, i) => r.nameAt(i)), ['木板', '铁锭', '物品 103'], '行名:有名用名,查不到 ⇒「物品 id」');
    eq(r.rows().map((_, i) => r.subAt(i)), ['持有 3', '持有 1', '持有 2'], '副标题:持有数');
    eq(r.button('投炉').style.opacity, '.45', '没选 ⇒「投炉」是暗的');

    r.button('投炉').tap();
    eq(r.calls.brew.length, 0, '★ 没选够 ⇒ 点「投炉」一条也不发');
    ok(r.status().textContent.includes('先选 2~4 件'), `没选够 ⇒ 状态行说「先选 2~4 件」,实得 ${r.status().textContent}`);

    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.rows()[1]!.click();
    eq(r.rows().map((_, i) => r.subAt(i)), ['持有 3 · 已选 2', '持有 1 · 已选 1', '持有 2'], '点 101 两次、102 一次 ⇒ 已选 2 / 1 / 0');
    eq(r.header().textContent, '已选 3 件(点一行加一件)', '头部:已选 3 件');
    eq(r.button('投炉').style.opacity, '1', '选够 ⇒「投炉」亮起');

    r.rows()[1]!.click();
    ok(r.status().textContent.includes('只有 1 件'), `102 只有 1 件 ⇒ 再点被拒并说清,实得 ${r.status().textContent}`);
    eq(r.header().textContent, '已选 3 件(点一行加一件)', '被拒 ⇒ 选材不变');

    r.rows()[0]!.children[1]!.click();
    eq(r.subAt(0), '持有 3 · 已选 1', '★ 点 101 的「减」⇒ 少一件(而不是连带整行再加一件)');
    r.rows()[0]!.click();
    eq(r.subAt(0), '持有 3 · 已选 2', '再点行 ⇒ 回到 2 件(此时点选顺序是 101、102、101)');

    r.rows()[2]!.click();
    eq(r.header().textContent, '已选 4 件(点一行加一件)', '第 4 件可以');
    r.rows()[0]!.click();
    ok(r.status().textContent.includes('最多放 4'), `第 5 件被拒并说清上限,实得 ${r.status().textContent}`);
    eq(r.subAt(0), '持有 3 · 已选 2', '第 5 件被拒 ⇒ 选材不变');
    r.rows()[2]!.children[1]!.click();
    eq(r.header().textContent, '已选 3 件(点一行加一件)', '减掉 103 ⇒ 回到 3 件');

    r.button('投炉').tap();
    eq(r.calls.brew, [[101, 102, 101]], '投炉发出的就是点选顺序的 itemIds');
    eq(r.subAt(0), '持有 3 · 已选 2', '投出去了还没回执 ⇒ 选材仍在(没回执不清)');
    r.panel.onResult(synthDone('template', '小回血丹', { count: 2 }));
    eq(r.header().textContent, '选 2~4 件材料', '★ 合成回执到了 ⇒ 选材清空');
    eq(r.rows().map((_, i) => r.subAt(i)), ['持有 3', '持有 1', '持有 2'], '清空后各行不再有「已选」');
    ok(r.notice().textContent.includes('固定配方') && r.notice().textContent.includes('小回血丹'), `飘字条读到固定配方一行,实得 ${r.notice().textContent}`);
  });
});

test('FND249-15 DOM 壳:「清空」/ 背包变了才重画并修剪选材 / 没变不重画', () => {
  withDom((r) => {
    r.entry().tap();
    r.rows()[0]!.click();
    r.rows()[1]!.click();
    r.button('清空').tap();
    eq(r.header().textContent, '选 2~4 件材料', '点「清空」⇒ 回到空选材');
    eq(r.rows().map((_, i) => r.subAt(i)), ['持有 3', '持有 1', '持有 2'], '清空后各行不再有「已选」');

    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.rows()[1]!.click();
    const before = r.rows()[0];
    r.panel.update();
    ok(r.rows()[0] === before, '背包没变 ⇒ update 不重画(行节点还是原来的那个)');

    r.state.bag = [{ id: 101, count: 1 }];
    r.panel.update();
    eq(r.rows().length, 1, '★ 背包变了 ⇒ update 重画:只剩 1 行');
    eq(r.subAt(0), '持有 1 · 已选 1', '★ 背包变了 ⇒ 已选材料按新背包修剪(101 只剩 1 件 ⇒ 只留 1 件,102 没了 ⇒ 去掉)');
    eq(r.header().textContent, '已选 1 件(点一行加一件)', '头部跟着修剪');
  });
});

test('FND249-16 DOM 壳:brewing 后 1500ms 轮询并读到结果 / 炉子在炼不发第二炉 / 拒绝即停 / 断线说话 / 卸载干净', () => {
  withDom((r) => {
    r.entry().tap();
    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    eq(r.calls.brew, [[101, 101]], '投炉发出两件 101');
    r.panel.onResult(synthBrewing());
    eq(r.entry().ownText, '炼中', '收到 brewing ⇒ 入口钮写「炼中」');
    eq(r.notice().style.display, 'none', '★ 面板展开时收到 brewing ⇒ 飘字条不显示(面板里的状态行已是同一句话,浮着只会压进材料行)');
    ok(r.status().textContent.includes('炼制中'), `面板里的状态行说「炼制中」,实得 ${r.status().textContent}`);
    ok(r.calls.say.some((l) => l.includes('炼制中')), '同一行也写进 main 的 lastAction(经 say 端口)');
    eq(r.header().textContent, '选 2~4 件材料', '登记炼制 ⇒ 选材清空');

    r.clock.advance(1499);
    eq(r.calls.collect, 0, '1499ms:还没取');
    r.clock.advance(1);
    eq(r.calls.collect, 1, '★ 1500ms:发出第 1 次取回');

    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    eq(r.calls.brew.length, 1, '★ 炉子在炼 ⇒ 点「投炉」不再发第二炉(否则服务端回「炉子正忙」,会让轮询停掉在炼的这一炉)');
    ok(r.status().textContent.includes('还在炼'), `炉子在炼 ⇒ 状态行说还在炼,实得 ${r.status().textContent}`);

    r.panel.onResult(collectR('brewing'));
    r.clock.advance(1499);
    eq(r.calls.collect, 1, '再收到 brewing 后 1499ms:还没取');
    r.clock.advance(1);
    eq(r.calls.collect, 2, '再 1500ms:发第 2 次取回');

    r.panel.onResult(collectR('done', [found({ itemName: '<i>月光糖浆</i>', message: '你是首发现者' })]));
    eq(r.entry().ownText, '炼', 'done ⇒ 入口钮恢复「炼」');
    const line = r.status().textContent;
    eq(line, '炼成 <i>月光糖浆</i>', '面板按纯文本显示物品名，不渲染标记或引用旧首创字段');
    ok((r.calls.say[r.calls.say.length - 1] ?? '') === line, 'lastAction 收到的就是同一行');
    eq(r.notice().style.display, 'none', '★ 面板展开时收到 done ⇒ 飘字条不显示(上半:展开时不浮)');

    /* 下半:用入口钮收起面板后,同一类回执再来,飘字条浮出来并按 3500ms 收回 */
    r.entry().tap();
    eq(r.notice().style.display, 'none', '收起面板这一下本身不浮飘字条(没有新回执)');
    r.panel.onResult(synthDone('known', '小回血丹'));
    eq(r.notice().style.display, 'block', '★ 面板收起后收到回执 ⇒ 飘字条浮出来(下半:收起时才浮)');
    const floated = r.notice().textContent;
    ok(floated.includes('已知配方') && floated.includes('小回血丹'), `飘字条读到回执一行话,实得 ${floated}`);
    r.clock.advance(3499);
    eq(r.notice().style.display, 'block', '飘字条 3499ms 时还在');
    r.clock.advance(1);
    eq(r.notice().style.display, 'none', '飘字条 3500ms 时收起');
    r.clock.advance(60000);
    eq(r.calls.collect, 2, 'done 之后一分钟也不再取');
  });

  withDom((r) => {
    r.panel.onResult(synthBrewing());
    r.clock.advance(1500);
    eq(r.calls.collect, 1, '前提:已取过 1 次');
    r.panel.onResult(rejectBusy);
    eq(r.entry().ownText, '炼', '★ 被拒(炉子正忙)⇒ 入口钮不再「炼中」');
    r.clock.advance(60000);
    eq(r.calls.collect, 1, '被拒 ⇒ 轮询停下,之后不再取');
  });

  withDom((r) => {
    r.state.collectOk = false;
    r.entry().tap();
    r.button('取回').tap();
    eq(r.calls.collect, 1, '点「取回」⇒ 发了一次');
    ok(r.status().textContent.includes('连接断了'), `取回没发出去 ⇒ 说连接断了,实得 ${r.status().textContent}`);
    r.state.brewOk = false;
    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    ok(r.status().textContent.includes('连接断了:重连后再投炉'), `投炉没发出去 ⇒ 说连接断了,实得 ${r.status().textContent}`);
    eq(r.header().textContent, '已选 2 件(点一行加一件)', '没发出去 ⇒ 选材保留(重连后还能再投)');
  });

  withDom((r) => {
    r.panel.onResult(synthBrewing());
    r.panel.dispose();
    r.clock.advance(60000);
    eq(r.calls.collect, 0, '★ 卸载 ⇒ 轮询定时器被取消,一条取回也没发');
    eq(r.root.children.length, 0, '★ 卸载 ⇒ 控件层从根上摘掉');
    ok(!r.panel.hitAt(310, 510), '卸载后不再命中');
  });
});

test('FND249-17 DOM 壳:投炉「在途」标志 —— 回执前连点只发 1 条;任何炼金回执(含被拒)清零;断线不置位;卸载清零', () => {
  /* 回执到之前连点:第二条会被服务端拒「炉子正忙」,而任何拒绝都会让轮询停下 ⇒ 丢了在炼的那一炉 */
  withDom((r) => {
    r.entry().tap();
    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    eq(r.calls.brew, [[101, 101]], '第一下:发出 1 条');
    eq(r.button('投炉').style.opacity, '.45', '★ 发出的当下「投炉」立刻变暗(不靠下一次点击顺带触发的重画)');
    r.button('投炉').tap();
    r.button('投炉').tap();
    eq(r.calls.brew, [[101, 101]], '★ 回执没到时连点三下「投炉」⇒ 总共只发 1 条');
    ok(r.status().textContent.includes('炉子还在炼'), `在途时再点 ⇒ 说「炉子还在炼」,实得 ${r.status().textContent}`);
    eq(r.button('投炉').style.opacity, '.45', '已发出、回执没到 ⇒「投炉」变暗');
  });

  /* 任何炼金回执(成功 / 被拒 / 看不懂)到了 ⇒ 在途清零,再点能发;否则永远点不动 */
  for (const [why, receipt] of [
    ['同步完成(固定配方)', synthDone('template', '小回血丹')],
    ['同步完成(已知配方)', synthDone('known', '暖手炉')],
    ['取回回 idle', collectR('idle')],
    ['取回回 done', collectR('done', [found()])],
    ['PERMISSION 被拒', rejectPerm],
    ['INVALID 炉子正忙被拒', rejectBusy],
    ['看不懂的回执(旧形态)', okR({ itemId: 5 })],
  ] as [string, Receipt][]) {
    withDom((r) => {
      r.entry().tap();
      r.rows()[0]!.click();
      r.rows()[0]!.click();
      r.button('投炉').tap();
      r.panel.onResult(receipt);
      r.button('清空').tap();
      r.rows()[0]!.click();
      r.rows()[0]!.click();
      r.button('投炉').tap();
      eq(r.calls.brew, [[101, 101], [101, 101]], `★ ${why} 到了 ⇒ 在途清零,再点「投炉」能发第 2 条`);
    });
  }

  /* brewing 回执清在途,但炉子还在炼由 brew.active 拦;出炉(done)之后两者都清,再点能发 */
  withDom((r) => {
    r.entry().tap();
    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    r.panel.onResult(synthBrewing());
    r.button('清空').tap();
    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    eq(r.calls.brew.length, 1, '炼制中 ⇒ 仍不发第二炉');
    r.panel.onResult(collectR('done', [found()]));
    r.button('投炉').tap();
    eq(r.calls.brew, [[101, 101], [101, 101]], '出炉(done)之后 ⇒ 能再投');
  });

  /* 断线:brew 返回 false ⇒ 没发出去,不置位;重连后点一下就能发 */
  withDom((r) => {
    r.state.brewOk = false;
    r.entry().tap();
    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    eq(r.calls.brew.length, 1, '断线时点「投炉」⇒ 尝试发了 1 次');
    ok(r.status().textContent.includes('连接断了:重连后再投炉'), `断线 ⇒ 说连接断了,实得 ${r.status().textContent}`);
    eq(r.button('投炉').style.opacity, '1', '断线没发出去 ⇒「投炉」仍亮(不是在途)');
    r.state.brewOk = true;
    r.button('投炉').tap();
    eq(r.calls.brew, [[101, 101], [101, 101]], '★ 断线不置在途:重连后点一下就发出去了');
    ok(!r.status().textContent.includes('还在炼') || r.calls.brew.length === 2, '没被「还在炼」拦住');
  });

  /* 卸载:在途清零,重新挂载后不会永远点不动 */
  withDom((r) => {
    r.entry().tap();
    r.rows()[0]!.click();
    r.rows()[0]!.click();
    r.button('投炉').tap();
    eq(r.calls.brew.length, 1, '前提:已发出 1 条');
    r.panel.dispose();
    r.panel.mount(r.root as unknown as HTMLElement);
    r.entry().tap();
    r.button('投炉').tap();
    eq(r.calls.brew.length, 2, '★ 卸载后重新挂载 ⇒ 在途已清零,能再发');
  });
});

test('FND249-18 DOM 壳:材料行与「减」抬手(click)才算点、按下不算;面板竖向可滚;按在面板上不穿到摇杆', () => {
  withDom((r) => {
    let leaked = 0;
    r.root.addEventListener('pointerdown', () => { leaked += 1; });
    r.entry().tap();
    eq(leaked, 0, '入口钮按下 ⇒ 不穿到根(摇杆 / 攻击)');

    /* 手指按在材料行上开始滚动:只有 pointerdown,没有抬手合成的 click */
    r.rows()[0]!.tap();
    r.rows()[1]!.tap();
    eq(r.rows().map((_, i) => r.subAt(i)), ['持有 3', '持有 1', '持有 2'], '★ 只按下、没抬手(拖动滚动)⇒ 不选');
    eq(r.header().textContent, '选 2~4 件材料', '拖动滚动 ⇒ 选材仍空');
    eq(leaked, 0, '按在材料行上 ⇒ 不穿到根');

    r.rows()[0]!.click();
    eq(r.subAt(0), '持有 3 · 已选 1', '抬手 ⇒ 选一件');
    r.rows()[0]!.children[1]!.tap();
    eq(r.subAt(0), '持有 3 · 已选 1', '按下「减」不算,抬手才算');
    eq(leaked, 0, '按在「减」上 ⇒ 不穿到根');
    r.rows()[0]!.children[1]!.click();
    eq(r.subAt(0), '持有 3', '抬手「减」⇒ 少一件,且不连带整行再加一件');

    r.button('投炉').tap();
    r.button('取回').tap();
    r.button('清空').tap();
    eq(leaked, 0, '面板里的按钮按下 ⇒ 不穿到根');

    /* 样式:面板是滚动容器、只允许竖向平移;行与「减」不能是 touch-action:none(否则手指落在上面就滚不动) */
    ok(r.card().style.cssText.includes('touch-action:pan-y'), `面板样式要带 touch-action:pan-y(与 216 的列表同一做法),实得 ${r.card().style.cssText}`);
    r.rows()[0]!.click();
    const minus = r.rows()[0]!.children[1]!;
    for (const [what, e] of [['材料行', r.rows()[0]!], ['「减」', minus]] as [string, FakeEl][]) {
      ok(!e.style.cssText.includes('touch-action:none'), `${what}不能是 touch-action:none,实得 ${e.style.cssText}`);
    }
    ok(minus.style.px('min-height') >= ALCHEMY_TOUCH_MIN_PX && minus.style.px('min-width') >= ALCHEMY_TOUCH_MIN_PX, '「减」改成 click 触发后仍 ≥ 44×44');
  });
});

/* ═════════════ 奇物取名 / 热键栏兜底 / 飘字条位置 / HUD 飘字让位(真浏览器取证暴露的四处)═════════════ */

const ODD = 151212035;

test('FND249-19 奇物取名(纯):内容表优先 → 回执记下的 → 奇物兜底 → 其余 undefined;只记 ok + 正整数 id + 非空名', () => {
  const builtin = (id: number): string | undefined => (id === 151 ? '木板' : undefined);
  eq(ODDITY_ID_MIN, 10_000_000, '奇物 id 下限:10_000_000');
  eq(ODDITY_FALLBACK_NAME, '未命名奇物', '兜底名');

  const n = createItemNames(builtin);
  eq(n.nameOf(151), '木板', '内容表里有 ⇒ 用内容表');
  eq(n.nameOf(777), undefined, '小 id、内容表没有、回执也没记 ⇒ undefined(调用方自己退回「物品 id」/「#id」,现状不变)');
  eq(n.nameOf(9_999_999), undefined, '★ 9_999_999 还不是奇物 ⇒ 不兜底');
  eq(n.nameOf(10_000_000), '未命名奇物', '★ 10_000_000 是奇物下限 ⇒ 兜底');
  eq(n.nameOf(ODD), '未命名奇物', '实测的奇物 id 151212035 没记过名字 ⇒ 兜底');

  const sync = createItemNames(builtin);
  sync.remember(synthDone('known', '月光糖浆', { itemId: ODD }));
  eq(sync.nameOf(ODD), '月光糖浆', '同步完成(已知配方)的 effect.itemName 被记住');
  sync.remember(synthDone('template', '小回血丹', { itemId: 501 }));
  eq(sync.nameOf(501), '小回血丹', '同步完成(固定配方)也记(小 id、内容表没有时才用得上)');

  const col = createItemNames(builtin);
  col.remember(collectR('done', [found({ itemId: ODD, itemName: '月光糖浆' }), found({ jobId: 'j2', itemId: ODD + 1, itemName: '雾灯笼' })]));
  eq([col.nameOf(ODD), col.nameOf(ODD + 1)], ['月光糖浆', '雾灯笼'], '取回 results[] 里每一条成功的都记');

  const trimmed = createItemNames(builtin);
  trimmed.remember(synthDone('known', '  月光糖浆 ', { itemId: ODD }));
  eq(trimmed.nameOf(ODD), '月光糖浆', '名字去首尾空白');

  const shadow = createItemNames(builtin);
  shadow.remember(synthDone('known', '假木板', { itemId: 151 }));
  eq(shadow.nameOf(151), '木板', '★ 内容表优先:回执里同 id 的别名盖不掉内容表');

  const refusedWithEffect: Receipt = {
    ok: false, action: ACTION, kind: 'INVALID', reason: '炉子正忙',
    effect: { phase: 'done', route: 'known', itemId: ODD, itemName: '冒牌' },
  };
  const cases: [string, Receipt, number][] = [
    ['itemName 空串', synthDone('known', '', { itemId: ODD }), ODD],
    ['itemName 全空白', synthDone('known', '   ', { itemId: ODD }), ODD],
    ['itemName 不是字符串', okR({ phase: 'done', route: 'known', itemId: ODD, itemName: 5 }), ODD],
    ['itemName 为 null', okR({ phase: 'done', route: 'known', itemId: ODD, itemName: null }), ODD],
    ['itemId 为 0', synthDone('known', '甲', { itemId: 0 }), 0],
    ['itemId 为负', synthDone('known', '甲', { itemId: -5 }), -5],
    ['itemId 非整数', synthDone('known', '甲', { itemId: 1.5 }), 1.5],
    ['itemId 是字符串', synthDone('known', '甲', { itemId: String(ODD) }), ODD],
    ['itemId 为 null', synthDone('known', '甲', { itemId: null }), ODD],
    ['合成回 brewing(itemName:null)', synthBrewing(), ODD],
    ['旧形态回执(没有 phase)', okR({ itemId: ODD, itemName: '旧形态' }), ODD],
    ['effect 为 null', okR(null), ODD],
    ['被拒回执即使带着 effect', refusedWithEffect, ODD],
    ['取回结果 ok:false', collectR('done', [found({ ok: false, itemId: ODD, itemName: '半成品' })]), ODD],
    ['取回结果没带 ok', collectR('done', [{ jobId: 'j', route: 'discovered', itemId: ODD, itemName: '半成品', firstDiscovery: true, message: '' }]), ODD],
    ['取回结果 ok 不是布尔 true', collectR('done', [found({ ok: 'yes', itemId: ODD, itemName: '半成品' })]), ODD],
  ];
  for (const [why, receipt, probe] of cases) {
    const x = createItemNames(builtin);
    x.remember(receipt as never);
    eq(x.nameOf(probe), probe >= 10_000_000 ? '未命名奇物' : undefined, `★ 不记:${why}`);
  }

  const mixed = createItemNames(builtin);
  mixed.remember(collectR('done', [null as never, 7 as never, found({ itemId: ODD, itemName: '甲' })]));
  eq(mixed.nameOf(ODD), '甲', 'results 里夹着非对象 ⇒ 跳过它们,后面的照记,也不抛');
  const partial = createItemNames(builtin);
  partial.remember(collectR('done', [found({ itemId: ODD, itemName: '好' }), found({ jobId: 'j2', ok: false, itemId: ODD + 1, itemName: '坏' })]));
  eq([partial.nameOf(ODD), partial.nameOf(ODD + 1)], ['好', '未命名奇物'], '同一次取回里成功的记、失败的不记');

  const frozen = Object.freeze({ ok: true, action: ACTION, effect: Object.freeze({ phase: 'done', results: Object.freeze([Object.freeze(found({ itemId: ODD }))]) }) });
  createItemNames(builtin).remember(frozen as never);
  ok(true, '入参(冻结)不被改,也不抛');
});

test('FND249-20 面板的材料行与对外查名函数共用一张名字表:奇物先显示「未命名奇物」,回执带名字后变真名;被拒回执不记', () => {
  withDom((r) => {
    r.state.bag = [{ id: 101, count: 1 }, { id: ODD, count: 1 }];
    r.entry().tap();
    eq(r.nameAt(0), '木板', '内容表里的照旧');
    eq(r.nameAt(1), '未命名奇物', '★ 奇物 id 不在内容表、回执也没带过名字 ⇒「未命名奇物」(不是「物品 151212035」)');
    eq(r.panel.nameOf(ODD), '未命名奇物', '面板对外交出的查名函数口径相同(给热键栏用)');
    const refusedWithName: Receipt = { ok: false, action: ACTION, kind: 'INVALID', reason: '炉子正忙', effect: { phase: 'done', route: 'known', itemId: ODD, itemName: '冒牌' } };
    r.panel.onResult(refusedWithName);
    eq(r.nameAt(1), '未命名奇物', '被拒回执带的名字不记');
    r.panel.onResult(collectR('done', [found({ itemId: ODD, itemName: '月光糖浆' })]));
    eq(r.nameAt(1), '月光糖浆', '★ 取回回执带名字 ⇒ 材料行立刻换成真名');
    eq(r.panel.nameOf(ODD), '月光糖浆', '对外查名函数同步更新');
    eq(r.nameAt(0), '木板', '内容表的名字不受影响');
  });
  withDom((r) => {
    r.state.bag = [{ id: ODD, count: 2 }];
    r.entry().tap();
    r.panel.onResult(synthDone('known', '暖手炉', { itemId: ODD }));
    eq(r.nameAt(0), '暖手炉', '同步完成(已知配方)的回执也让材料行换成真名');
  });
  withDom((r) => {
    eq(r.panel.nameOf(101), '木板', '内容表口径');
    eq(r.panel.nameOf(777), undefined, '小 id 查不到 ⇒ undefined(现状不变)');
  });
});

/* ── game_hud 的假 DOM(与 WS-FND-226 同一手法,只留挂载 / 更新用得到的部分)── */
interface HudDoc { createElement(tag: string): HudEl; defaultView: { innerWidth: number } }

class HudEl {
  id = '';
  title = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  children: HudEl[] = [];
  parent: HudEl | null = null;
  rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private text = '';
  readonly ownerDocument: HudDoc;
  constructor(doc: HudDoc) { this.ownerDocument = doc; }
  get textContent(): string { return this.text; }
  set textContent(v: string) {
    this.text = v;
    if (v === '') this.children = [];
  }
  appendChild(c: HudEl): HudEl { c.parent = this; this.children.push(c); return c; }
  append(...cs: HudEl[]): void { for (const c of cs) this.appendChild(c); }
  setAttribute(): void { /* 判据不看 aria */ }
  addEventListener(): void { /* 判据不派发事件 */ }
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } { return this.rect; }
}

function hudRig(itemName?: (id: number) => string | undefined) {
  const doc: HudDoc = { createElement: () => new HudEl(doc), defaultView: { innerWidth: 390 } };
  const root = new HudEl(doc);
  const hud = createGameHud();
  hud.mount(root as unknown as HTMLElement, { onAction: () => undefined, ...(itemName === undefined ? {} : { itemName }) });
  type HudView = Parameters<typeof hud.update>[0];
  const byId = (id: string): HudEl => {
    const hit: HudEl[] = [];
    const go = (e: HudEl): void => { if (e.id === id) hit.push(e); e.children.forEach(go); };
    go(root);
    if (hit[0] === undefined) throw new Error(`假 DOM 里没有 #${id}`);
    return hit[0];
  };
  return {
    update: (bag: { id: number; count: number }[], held: number): void => hud.update(
      { me: null, target: null, prompt: '', toast: '', bag, bagCapacity: 24, heldItemId: held, online: true, offlineText: '' } as HudView,
      0,
    ),
    cells: (): HudEl[] => byId('gh_hotbar').children[1]!.children,
    held: (): string => byId('gh_hotbar').children[0]!.textContent,
    cellPx: hotbarCellPx(390),
  };
}

test('FND249-21 HUD 取名与图集外兜底(纯):端口优先 → 内容表 → #id;图集内不画兜底、图集外画「奇」/ 名字首字', () => {
  const port = (id: number): string | undefined => (id === ODD ? '月光糖浆' : undefined);
  const wood = ITEM_BY_ID.get(151)?.name;
  ok(typeof wood === 'string' && wood !== '', '前提:内容表里有 151');
  eq(itemLabelOf(ODD, port), '月光糖浆', '★ 端口认得 ⇒ 用端口给的名字');
  eq(itemLabelOf(ODD), `#${ODD}`, '没端口 ⇒ 老行为「#id」');
  eq(itemLabelOf(ODD, () => undefined), `#${ODD}`, '端口不认得 ⇒ 退回「#id」');
  eq(itemLabelOf(ODD, () => ''), `#${ODD}`, '端口回空串 ⇒ 当没有');
  eq(itemLabelOf(151), wood, '没端口:内容表里的名字照旧');
  eq(itemLabelOf(151, port), wood, '端口没认出 151 ⇒ 内容表');

  ok(cellIndexFromId(151) >= 0, '前提:151 在图集里');
  ok(cellIndexFromId(ODD) < 0, '前提:奇物 id 不在图集里');
  ok(cellIndexFromId(99999) < 0, '前提:99999 不在图集里');
  eq(iconFallback(151, wood ?? '', 40), null, '★ 图集内 ⇒ 不画兜底(老图标一点不变)');

  const fb = iconFallback(ODD, '月光糖浆', 40);
  ok(fb !== null, '★ 图集外的奇物 ⇒ 要有兜底');
  eq(fb?.text, '奇', '奇物兜底是一个「奇」字');
  const css = fb?.style ?? '';
  ok(css.includes('display:flex') && css.includes('align-items:center') && css.includes('justify-content:center'), `字要在格子正中,实得 ${css}`);
  ok(/(?:^|;)background:[^;]+/.test(css), `要有底色块,实得 ${css}`);
  ok(!css.includes('background-image'), '兜底不是图集贴图');
  const fontPx = Number(/font-size:(\d+(?:\.\d+)?)px/.exec(css)?.[1]);
  ok(Number.isFinite(fontPx) && fontPx >= 14 && fontPx <= 40, `字号要看得清又放得进格子(14~40px),实得 ${css}`);

  eq(iconFallback(99999, '月光糖浆', 40)?.text, '月', '图集外的非奇物:取名字首字');
  eq(iconFallback(99999, '', 40)?.text, '?', '图集外的非奇物、没名字:问号');
  eq(iconFallback(99999, '#99999', 40)?.text, '?', '图集外、名字是「#id」(没查到名字)⇒ 问号,不拿「#」当字');
});

test('FND249-22 热键栏 DOM:奇物格有可见兜底;title / 「手持:」走同一个取名端口;名字变了热键栏重建;没给端口 ⇒ 老行为', () => {
  const names = new Map<number, string>();
  const portLike = (id: number): string | undefined => names.get(id) ?? (id >= 10_000_000 ? '未命名奇物' : undefined);
  const rig = hudRig(portLike);
  const bag = [{ id: ODD, count: 1 }, { id: 151, count: 2 }];
  rig.update(bag, ODD);
  const cells = rig.cells();
  eq(cells.length, 8, '快捷栏 8 格');
  eq(cells[0]!.title, '未命名奇物', '★ 奇物格的 title 走端口(不是「#151212035」)');
  eq(rig.held(), '手持:未命名奇物', '★「手持:」与 title 走同一个端口');
  const odd = cells[0]!.children[0]!;
  eq(odd.textContent, '奇', '★ 奇物格里有一个可见的「奇」字(不再是空白格)');
  ok(odd.style.cssText?.startsWith('position:absolute;inset:0;'), '兜底仍铺满格子');
  ok(odd.style.cssText?.includes('display:flex') && !odd.style.cssText.includes('background-image'), '兜底是居中的字 + 色块,不是图集贴图');
  const atlas = cells[1]!.children[0]!;
  eq(atlas.textContent, '', '图集内的格子不画字');
  eq(atlas.style.cssText, `position:absolute;inset:0;${itemIconStyle(151, rig.cellPx - 4)}`, '图集内的图标样式串一字不变');
  eq(cells.slice(2).map((c) => c.children.length), [0, 0, 0, 0, 0, 0], '空格仍是空格');

  names.set(ODD, '月光糖浆');
  rig.update(bag, ODD);
  eq(rig.cells()[0]!.title, '月光糖浆', '★ 名字表变了(回执晚于背包帧到)⇒ 热键栏重建,title 换成真名');
  eq(rig.held(), '手持:月光糖浆', '「手持:」同步换成真名');

  /* ★ 手持的不是奇物时:奇物格的名字变了热键栏也要重建 —— 签名不能只看手持物的名字
     (上面那段手持的恰好是奇物,手持物的名字一变签名就变,盖住了「只看手持物」这类缺陷)。 */
  const names2 = new Map<number, string>();
  const rig2 = hudRig((id) => names2.get(id) ?? (id >= 10_000_000 ? '未命名奇物' : undefined));
  rig2.update(bag, 151);
  eq(rig2.cells()[0]!.title, '未命名奇物', '前提:手持 151 时,奇物格先显示「未命名奇物」');
  names2.set(ODD, '月光糖浆');
  rig2.update(bag, 151);
  eq(rig2.cells()[0]!.title, '月光糖浆', '★ 手持的是别的物品时,奇物格的名字变了热键栏也要重建(签名不能只看手持物)');

  const bare = hudRig();
  bare.update(bag, ODD);
  eq(bare.cells()[0]!.title, `#${ODD}`, '没给端口 ⇒ title 还是老行为「#id」');
  eq(bare.held(), `手持:#${ODD}`, '没给端口 ⇒ 「手持:」还是老行为');
  eq(bare.cells()[0]!.children[0]!.textContent, '奇', '兜底「奇」与有没有端口无关');
});

test('FND249-23 面板飘字条不压顶栏(几何):390×844 / 360×640 / 844×390 下与触摸条按钮、血条卡都不相交', () => {
  const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
  const meTopNarrow = Number(/@media \(max-width: 640px\)\s*\{\s*#gh_me\s*\{\s*top:\s*(\d+)px/.exec(html)?.[1]);
  ok(Number.isFinite(meTopNarrow), '前提:index.html 的窄屏规则里读得到血条卡 top(读不到 ⇒ 尺子是瞎的)');
  const ME_CARD_H = 74; /* 数的来源:WS-FND-226 真浏览器实测血条卡高 74px;目标卡更矮(226:50px),只量血条卡 */
  const box = (x: number, y: number, w: number, h: number) => ({ l: x, t: y, r: x + w, b: y + h });
  const overlap = (a: ReturnType<typeof box>, b: ReturnType<typeof box>): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  withDom((r) => {
    const css = r.notice().style.cssText;
    const top = Number(/(?:^|;)top:(?:calc\()?(\d+(?:\.\d+)?)px/.exec(css)?.[1]);
    ok(Number.isFinite(top), `飘字条的 top 能读出来,实得 ${css}`);
    ok(css.includes('env(safe-area-inset-top'), `飘字条的 top 要带刘海安全区,实得 ${css}`);
    ok(css.includes('left:50%') && css.includes('max-width:calc(100vw - 24px)'), `最宽矩形的前提:居中 + 左右各留 12px,实得 ${css}`);
    const capH = r.notice().style.px('max-height');
    for (const [vw, vh] of [[390, 844], [360, 640], [844, 390]] as [number, number][]) {
      const note = box(12, top, vw - 24, Number.isFinite(capH) ? capH : 56);
      const bar = layoutTouchBar(vw, vh);
      for (const b of bar.buttons) {
        ok(!overlap(note, box(b.rect.x, b.rect.y, b.rect.w, b.rect.h)), `${vw}×${vh}:飘字条(top=${top})压到了触摸条按钮 ${b.id}`);
      }
      const cardsBottom = (vw <= 640 ? meTopNarrow : 10) + ME_CARD_H;
      ok(top >= cardsBottom, `${vw}×${vh}:飘字条 top=${top} 要在血条卡底边(${cardsBottom})下面`);
    }
    ok(Number.isFinite(capH) && capH <= 56, `飘字条要两行封顶(max-height ≤ 56px),否则它的矩形没有上界,实得 ${css}`);
    ok(css.includes('overflow:hidden'), '封顶之外的字要裁掉');
  });
});

test('FND249-24 触屏 HUD 飘字不再读炼金的键值串(纯):已发 / ✓ 交回空串;被拒、没发出去、别的动作、桌面一字不变;让位后同一句被拒的话还能再飘', () => {
  const entry = new ActionEntry({ sendAction: () => true, canSend: () => true });
  const statusOf = (r: Receipt): string => entry.onActionResult(r as never);
  const quiet = [
    entry.useAlchemyFurnace({ itemIds: [101, 102] }).status,
    entry.useAlchemyFurnace({ collect: true }).status,
    statusOf(synthDone('template', '小回血丹')),
    statusOf(synthDone('known', '暖手炉')),
    statusOf(synthBrewing()),
    statusOf(collectR('brewing')),
    statusOf(collectR('done', [found()])),
    statusOf(collectR('idle')),
  ];
  ok(quiet.every((s) => s.startsWith('炼金台')), `前提:这些都是炼金的状态串,实得 ${JSON.stringify(quiet)}`);
  for (const s of quiet) {
    eq(toastActionOf(s, true), '', `触屏:「${s}」不进飘字(交回空串)`);
    eq(toastActionOf(s, false), s, `桌面:「${s}」照旧进飘字`);
  }
  const dead = new ActionEntry({ sendAction: () => false, canSend: () => false });
  const perm = statusOf(rejectPerm);
  const loud = [
    perm,
    statusOf(rejectBusy),
    dead.useAlchemyFurnace({ collect: true }).status,
    entry.useAlchemyFurnace({ itemIds: [101] }).status,
    '合成 ✓ (itemId=5)',
    '动作入口:待命',
    '使用道具 → 已发 (itemId=3)',
    '炼金台为什么没写成状态串',
  ];
  for (const s of loud) {
    eq(toastActionOf(s, true), s, `★ 触屏:「${s}」仍进飘字(被拒 / 没发出去 / 别的动作,面板不会说这些话)`);
    eq(toastActionOf(s, false), s, `桌面:「${s}」照旧`);
  }

  /* 为什么让位交回空串、不是「原样交回上一句」:下面这段模拟 main.ts 里挑飘字的 action 分支(`cur.action !== toastSeen.action ⇒ toast = cur.action`,
     main 那一行由 FND249-25 钉死)。被拒 → 已发 → 同一句被拒:中间那次让位成空串,第二次被拒才与「上一次」不同、才会再飘出来。 */
  let seen = '';
  const shown: string[] = [];
  const frame = (status: string): void => {
    const act = toastActionOf(status, true);
    if (act !== seen) shown.push(act);
    seen = act;
  };
  const sent = quiet[0] ?? '';
  frame(perm);
  frame(sent);
  frame(perm);
  eq(shown, [perm, '', perm], '★ 被拒 → 已发 → 同一句被拒:两次被拒都飘出来,「已发」那次只是把飘字收起');
});

test('FND249-25 main.ts 接线(注入验证):热键栏取名走面板的查名函数;触屏时炼金状态串不进 HUD 飘字;239 钉着的 cur 行一个字没动', () => {
  const code = strip(src('../client/src/main.ts'));
  const IMPORT = "import { ActionEntry, toastActionOf } from './net/action_entry.ts';";
  const CUR = 'const cur = { talk: lastNpcTalk, action: actionEntry.status, hit: lastHit, notice: noticeSeq };';
  const FIX = 'cur.action = toastActionOf(cur.action, coarsePointer);';
  const PICK = 'else if (cur.action !== toastSeen.action) toastText = cur.action;';
  const NAME = 'itemName: (id) => alchemyPanel.nameOf(id)';
  const wired = (c: string): boolean => {
    const curAt = c.indexOf(CUR);
    const fixAt = c.indexOf(FIX);
    const pickAt = c.indexOf(PICK);
    return literalOf(c, 'gameHud.mount(root, {').includes(NAME)
      && c.includes(IMPORT)
      && curAt >= 0 && fixAt > curAt && pickAt > fixAt
      && count(c, 'toastActionOf(') === 1;
  };
  ok(wired(code), 'main.ts 已接上:热键栏取名端口 + 飘字让位(在 cur 之后、挑飘字之前)');
  for (const victim of [NAME, FIX, IMPORT]) {
    ok(code.includes(victim), `前提:源码里有 \`${victim}\``);
    ok(!wired(code.split(victim).join('XX_removed_XX')), `注入(删掉 \`${victim}\`)后判据必须转红`);
  }
  ok(!wired(code.replace(FIX, () => 'cur.action = toastActionOf(cur.action, true);')), '注入(桌面也让位)后判据必须转红');
  ok(!wired(code.replace(FIX, () => 'cur.action = toastActionOf(cur.action, false);')), '注入(触屏也不让位)后判据必须转红');
  ok(!wired(code.replace(FIX, () => '').replace(PICK, () => `${PICK}\n${FIX}`)), '注入(让位放到挑飘字之后)后判据必须转红');
  ok(!wired(code.replace(CUR, () => 'const cur = { talk: lastNpcTalk, action: toastActionOf(actionEntry.status, coarsePointer), hit: lastHit, notice: noticeSeq };')), '注入(改了 239 钉着的 cur 行)后判据必须转红');
  ok(!wired(code.replace(NAME, () => 'itemName: (id) => ITEM_BY_ID.get(id)?.name')), '注入(热键栏另查一份内容表,不走面板的名字表)后判据必须转红');
});

test('FND249-26 飘字条与面板互不压(几何):面板展开 ⇒ 飘字条不显示(状态行已是同一句话);收起 ⇒ 390×844 / 360×640 下与入口钮、顶栏按钮、热键栏都不相交', () => {
  type Box = { l: number; t: number; r: number; b: number };
  const box = (x: number, y: number, w: number, h: number): Box => ({ l: x, t: y, r: x + w, b: y + h });
  const hit = (a: Box, b: Box): boolean => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const fmt = (b: Box): string => `[${b.l},${b.t},${b.r},${b.b}]`;
  const num = (css: string, re: RegExp, what: string): number => {
    const v = Number(re.exec(css)?.[1]);
    ok(Number.isFinite(v), `读得到${what}(读不到 ⇒ 尺子是瞎的),样式串:${css}`);
    return v;
  };
  const VIEWPORTS: [number, number][] = [[390, 844], [360, 640]];
  const hudSrc = strip(src('../client/src/ui/game_hud.ts'));
  ok(hudSrc.includes('bottom:8px;left:50%;transform:translateX(-50%)'), '前提:game_hud.ts 里热键栏贴底 8px、水平居中(判据按这两个数量热键栏;读不到 ⇒ 尺子是瞎的)');

  /* 几何全部从壳的真实样式串里取数,不手抄:
     - 飘字条:top / max-height / left:50% 居中 + 左右各留 12px ⇒ 最宽矩形 [12, vw-12](保守上界);
     - 入口钮:right / bottom / width / height;
     - 面板:left / top / width:min(上限, 100vw - 侧边) / max-height:calc(100vh - 竖边)(矩形取高度上界,实际按内容更矮)。 */
  const geometry = (r: DomRig, vw: number, vh: number) => {
    const noteCss = r.notice().style.cssText;
    const noteTop = num(noteCss, /(?:^|;)top:(?:calc\()?(\d+(?:\.\d+)?)px/, '飘字条 top');
    const noteH = r.notice().style.px('max-height');
    ok(Number.isFinite(noteH), `飘字条要有 max-height,否则矩形没有上界,样式串:${noteCss}`);
    ok(noteCss.includes('left:50%') && noteCss.includes('max-width:calc(100vw - 24px)'), `最宽矩形的前提:居中 + 左右各留 12px,样式串:${noteCss}`);
    const entryCss = r.entry().style.cssText;
    const eR = num(entryCss, /(?:^|;)right:calc\((\d+(?:\.\d+)?)px/, '入口钮 right');
    const eB = num(entryCss, /(?:^|;)bottom:calc\((\d+(?:\.\d+)?)px/, '入口钮 bottom');
    const eW = r.entry().style.px('width');
    const eH = r.entry().style.px('height');
    const cardCss = r.card().style.cssText;
    const cL = num(cardCss, /(?:^|;)left:(\d+(?:\.\d+)?)px/, '面板 left');
    const cT = num(cardCss, /(?:^|;)top:(\d+(?:\.\d+)?)px/, '面板 top');
    const cMax = num(cardCss, /(?:^|;)width:min\((\d+(?:\.\d+)?)px,/, '面板宽度上限');
    const cSide = num(cardCss, /width:min\([^,]+,calc\(100vw - (\d+(?:\.\d+)?)px\)/, '面板侧边留白');
    const cV = num(cardCss, /max-height:calc\(100vh - (\d+(?:\.\d+)?)px\)/, '面板竖边留白');
    return {
      note: box(12, noteTop, vw - 24, noteH),
      entry: box(vw - eR - eW, vh - eB - eH, eW, eH),
      panel: box(cL, cT, Math.min(cMax, vw - cSide), vh - cV),
    };
  };

  /* 面板展开时,飘字条要么不显示,要么与面板矩形不相交(最小改法是不显示:面板里的状态行已经是同一句话) */
  const expandedOk = (r: DomRig, label: string): void => {
    for (const [vw, vh] of VIEWPORTS) {
      const g = geometry(r, vw, vh);
      const shown = r.notice().style.display === 'block';
      ok(!shown || !hit(g.note, g.panel), `${vw}×${vh} ${label}:★ 面板展开时飘字条仍显示,矩形 ${fmt(g.note)} 与面板矩形 ${fmt(g.panel)} 相交`);
    }
  };

  /* 面板收起时:飘字条显示出来,且与入口钮、顶栏按钮、热键栏都不相交 */
  withDom((r) => {
    r.panel.onResult(synthDone('known', '小回血丹'));
    eq(r.notice().style.display, 'block', '前提:面板收起时收到回执 ⇒ 飘字条浮出来');
    ok(r.notice().textContent.includes('已知配方'), `飘字条读到回执一行话,实得 ${r.notice().textContent}`);
    for (const [vw, vh] of VIEWPORTS) {
      const g = geometry(r, vw, vh);
      ok(!hit(g.note, g.entry), `${vw}×${vh}:收起时飘字条 ${fmt(g.note)} 压到入口钮 ${fmt(g.entry)}`);
      const bar = layoutTouchBar(vw, vh);
      eq(bar.buttons.length, 7, `${vw}×${vh}:顶栏按钮 7 个(背/配/画/音/模/关…)`);
      for (const b of bar.buttons) {
        eq([b.rect.y, b.rect.h], [TOUCH_BAR_MARGIN_PX, TOUCH_BUTTON_SIZE_PX], `${vw}×${vh}:按钮 ${b.id} 的 y / 高取自 touch_bar.ts 的 TOUCH_BAR_MARGIN_PX / TOUCH_BUTTON_SIZE_PX`);
        ok(!hit(g.note, box(b.rect.x, b.rect.y, b.rect.w, b.rect.h)), `${vw}×${vh}:收起时飘字条 ${fmt(g.note)} 压到顶栏按钮 ${b.id}`);
      }
      /* 热键栏:贴底 8px(上面已核 game_hud.ts 源码);最高估 = 格子边长 + 外框 14 + 上下两行字各 ≤20 + 两道 3px 间距;横向取整屏宽(保守) */
      const hotbarH = hotbarCellPx(vw) + 14 + 20 + 20 + 6;
      const hotbar = box(0, vh - 8 - hotbarH, vw, hotbarH);
      ok(!hit(g.note, hotbar), `${vw}×${vh}:收起时飘字条 ${fmt(g.note)} 压到热键栏 ${fmt(hotbar)}`);
    }
    const w390 = layoutTouchBar(390, 844).buttons;
    eq([Math.min(...w390.map((b) => b.rect.x)), Math.max(...w390.map((b) => b.rect.x + b.rect.w))], [50, 382],
      '对拍真浏览器取证:390 宽下 7 个按钮横向 x 50..382、纵向 y 8..52');
  });

  /* 展开时:任何一句话(回执 / 点「投炉」的提示)都不浮出来 */
  withDom((r) => {
    r.entry().tap();
    r.panel.onResult(synthDone('known', '小回血丹'));
    expandedOk(r, '展开后收到回执');
    r.button('投炉').tap();
    ok(r.status().textContent.includes('先选'), `前提:没选材料点「投炉」,状态行(面板内)说「先选…」,实得 ${r.status().textContent}`);
    expandedOk(r, '展开后点「投炉」没选材料');
    r.panel.onResult(synthBrewing());
    expandedOk(r, '展开后收到 brewing');
    ok(r.status().textContent.includes('炼制中'), `面板里的状态行读得到同一句话,实得 ${r.status().textContent}`);
  });

  /* 收起时已经浮出来的飘字条,一展开就得收掉 */
  withDom((r) => {
    r.panel.onResult(synthDone('known', '小回血丹'));
    eq(r.notice().style.display, 'block', '前提:收起时飘字条在');
    r.entry().tap();
    expandedOk(r, '飘字条已浮出时展开面板');
  });

  /* 收起后又能浮出来(「只在收起时才浮」不能写成「永远不浮」) */
  withDom((r) => {
    r.entry().tap();
    r.panel.onResult(synthDone('known', '小回血丹'));
    r.button('关').tap();
    r.panel.onResult(synthBrewing());
    eq(r.notice().style.display, 'block', '★ 面板用「关」收起后,新回执又能浮出来');
    eq(r.notice().style.display, 'block', '前提:面板收起时 brewing 的飘字条在');
    r.entry().tap();
    eq(r.notice().style.display, 'none', '★ 用入口钮展开 ⇒ 已浮出的飘字条立刻收掉');
    r.entry().tap();
    eq(r.notice().style.display, 'none', '用入口钮再点一下收起 ⇒ 收起这一下本身不把旧飘字条放回来');
    r.panel.onResult(synthDone('known', '小回血丹'));
    eq(r.notice().style.display, 'block', '★ 面板用入口钮再点一下收起后,新回执(一定出一行话的那种)又能浮出来');
    ok(r.notice().textContent.includes('已知配方'), `收起后浮出来的是新回执这一句,实得 ${r.notice().textContent}`);
  });
});

test('FND249-27 飘字条计时:连来两句话,旧定时器不能提前收掉新的那句;展开收掉的旧定时器也不能', () => {
  /* 收起时连来两句话:第二句要重新计 3500ms,第一句留下的 3500ms 定时器必须被清掉 */
  withDom((r) => {
    r.panel.onResult(synthDone('known', '小回血丹'));
    eq(r.notice().style.display, 'block', '前提:收起时第一句浮出来(t=0,定时器到 3500)');
    r.clock.advance(2000);
    eq(r.notice().style.display, 'block', '前提:t=2000 第一句还在');
    r.panel.onResult(synthDone('known', '铁锭'));
    ok(r.notice().textContent.includes('铁锭'), `前提:第二句换上去了,实得 ${r.notice().textContent}`);
    r.clock.advance(1499);
    eq(r.notice().style.display, 'block', 't=3499:第二句在');
    r.clock.advance(1);
    eq(r.notice().style.display, 'block', '★ t=3500:第一句的旧定时器本该到点,但第二句重新计时了 ⇒ 第二句不能被提前收掉');
    r.clock.advance(1999);
    eq(r.notice().style.display, 'block', 't=5499:第二句满 3500ms 前还在');
    r.clock.advance(1);
    eq(r.notice().style.display, 'none', 't=5500:第二句满 3500ms 收起');
  });

  /* 飘字条浮着时展开面板(收掉),再收起并来第二句话:展开时收掉的那个旧定时器不能还活着 */
  withDom((r) => {
    r.panel.onResult(synthDone('known', '小回血丹'));
    r.clock.advance(1000);
    r.entry().tap();
    eq(r.notice().style.display, 'none', '前提:展开 ⇒ 飘字条收掉(t=1000)');
    r.entry().tap();
    r.panel.onResult(synthDone('known', '铁锭'));
    eq(r.notice().style.display, 'block', '前提:收起后第二句浮出来(t=1000,定时器到 4500)');
    r.clock.advance(2500);
    eq(r.notice().style.display, 'block', '★ t=3500:展开收掉的旧定时器(原定 3500)必须已被清掉 ⇒ 第二句不能被它提前收掉');
    r.clock.advance(999);
    eq(r.notice().style.display, 'block', 't=4499:第二句还在');
    r.clock.advance(1);
    eq(r.notice().style.display, 'none', 't=4500:第二句满 3500ms 收起');
  });
});

/* G105:底色带透明度时,血量卡和主线行的字会从面板底下透上来,和材料名混在一起(2026-12-29 无头浏览器 568×320 实拍)。 */
test('FND249-28 面板底色不透明,底下的卡片和主线字不透上来', () => {
  withDom((r) => {
    const bg = /(?:^|;)background:([^;]+)/.exec(r.card().style.cssText)?.[1] ?? '';
    ok(/^#[0-9a-f]{6}$/i.test(bg), `面板底色应是不带透明度的 #rrggbb,实得「${bg}」`);
  });
});

report('WS-FND-249');
