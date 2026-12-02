/**
 * WS-FND-270 · 悬赏板的客户端请求构造器(`client/src/net/action_entry.ts#bountyBoardRequest`)与登记链。
 *
 * 守的是「按钮点下去发出去的那一条报文」:
 *  1 动作名与服务端 `RoomAction.BOUNTY_BOARD` 逐字一致(138 的见证片段也盯着这个字面量);
 *  2 LIST 不带 questId(服务端 LIST 不看它,带了只会让回执对账变难);
 *  3 ACCEPT / TURN_IN 必须带非空 questId,缺了在客户端就拒,不发出一条注定 INVALID 的报文;
 *  4 op 只有三种,别的一律拒;
 *  5 类方法 `ActionEntry.bountyBoard` 走同一条三支分流(参数不对 / 未连接 / 恰好发一次),线上是扁平一层;
 *  6 动作标签表有「悬赏板」一行(否则被拒时状态行显示原始动作名);
 *  7 台账行与见证片段落在真源码里(138 的逐键对账之外,这里再钉一次这条动作自己的两个键)。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-270-bounty-entry.test.ts
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  ActionEntry,
  bountyBoardRequest,
  describeEntryReceipt,
} from '../client/src/net/action_entry.ts';
import {
  CLIENT_ENTRY_LEDGER,
  CLIENT_ENTRY_WITNESS,
  ClientEntryStatus,
  clientEntryWitnessOf,
} from '../client/src/wiring_ledger.ts';
import { RoomAction } from '../server/src/net/room.ts';

/** 记录器端口:每次 sendAction 记一条;`connected = false` 模拟未连接。 */
function recorder(connected = true): {
  entry: ActionEntry; sent: Record<string, unknown>[]; open(v: boolean): void;
} {
  const sent: Record<string, unknown>[] = [];
  let up = connected;
  const entry = new ActionEntry({
    sendAction: (intent) => { if (!up) return false; sent.push(intent); return true; },
    canSend: () => up,
  });
  return { entry, sent, open: (v) => { up = v; } };
}

test('FND270-1 LIST:只带 op,多余的 questId 被丢掉', () => {
  eq(bountyBoardRequest({ op: 'LIST' }), { ok: true, request: { action: 'BOUNTY_BOARD', payload: { op: 'LIST' } } });
  eq(
    bountyBoardRequest({ op: 'LIST', questId: 'x' }),
    { ok: true, request: { action: 'BOUNTY_BOARD', payload: { op: 'LIST' } } },
    'LIST 带了 questId 也只发 op',
  );
  eq(RoomAction.BOUNTY_BOARD, 'BOUNTY_BOARD', '客户端发的动作名必须与服务端 RoomAction 逐字一致');
});

test('FND270-2 ACCEPT / TURN_IN:带 questId 才发,缺 / 空串 / 非字符串都在客户端被拒', () => {
  for (const op of ['ACCEPT', 'TURN_IN'] as const) {
    eq(
      bountyBoardRequest({ op, questId: 'dyn_r1_00000001' }),
      { ok: true, request: { action: 'BOUNTY_BOARD', payload: { op, questId: 'dyn_r1_00000001' } } },
    );
    for (const bad of [undefined, '', 5 as unknown as string, null as unknown as string]) {
      const out = bountyBoardRequest({ op, questId: bad });
      eq(out.ok, false, `${op} 缺 questId(${String(bad)})应被拒`);
      ok(!out.ok && out.reason.includes(op), `reason 要说清是哪个 op:${JSON.stringify(out)}`);
    }
  }
});

test('FND270-3 op 缺失或不认识 ⇒ 被拒,不发报文', () => {
  eq(bountyBoardRequest().ok, false);
  eq(bountyBoardRequest({}).ok, false);
  eq(bountyBoardRequest({ op: 'DROP_TABLE' as unknown as 'LIST' }).ok, false);
  eq(bountyBoardRequest({ op: 'list' as unknown as 'LIST' }).ok, false, '大小写敏感:小写 list 不是 LIST');
  const out = bountyBoardRequest({});
  ok(!out.ok && /LIST/.test(out.reason) && /ACCEPT/.test(out.reason) && /TURN_IN/.test(out.reason), `拒绝语要列出三种 op:${JSON.stringify(out)}`);
});

test('FND270-4 ActionEntry.bountyBoard:线上是扁平一层、恰好发一次;参数不对 / 未连接都零字节', () => {
  const r = recorder();
  const list = r.entry.bountyBoard({ op: 'LIST' });
  eq(list.sent, true);
  eq(list.code, 'OK');
  eq(r.sent, [{ op: 'LIST', action: 'BOUNTY_BOARD' }], '线上报文是扁平的 { op, action },不嵌 payload');
  const acc = r.entry.bountyBoard({ op: 'ACCEPT', questId: 'q9' });
  eq(acc.sent, true);
  eq(r.sent[1], { op: 'ACCEPT', questId: 'q9', action: 'BOUNTY_BOARD' });
  eq(r.sent.length, 2);

  const bad = r.entry.bountyBoard({ op: 'TURN_IN' });
  eq(bad.sent, false);
  eq(bad.code, 'INVALID_INPUT');
  eq(r.sent.length, 2, '参数不对不许发');
  const none = r.entry.bountyBoard();
  eq(none.code, 'INVALID_INPUT', '不带入参等同缺 op');

  r.open(false);
  const off = r.entry.bountyBoard({ op: 'LIST' });
  eq(off.sent, false);
  eq(off.code, 'NOT_CONNECTED');
  eq(r.sent.length, 2, '未连接一个字节都不发');
  ok(off.status.startsWith('悬赏板'), `未连接的状态行要说「悬赏板」而不是原始动作名:${off.status}`);
});

test('FND270-5 动作标签表有一行:成功 / 被拒的状态行说「悬赏板」,不显示原始动作名', () => {
  const okLine = describeEntryReceipt({ action: 'BOUNTY_BOARD', ok: true, kind: 'OK', effect: { op: 'LIST', n: 0 } });
  ok(okLine.startsWith('悬赏板 ✓'), `成功行:${okLine}`);
  const bad = describeEntryReceipt({ action: 'BOUNTY_BOARD', ok: false, kind: 'INVALID', reason: 'BOUNTY_TOO_FAR' });
  ok(bad.startsWith('悬赏板 ✗'), `被拒行:${bad}`);
  ok(!bad.includes('BOUNTY_BOARD'), `被拒行不许显示原始动作名:${bad}`);
});

test('FND270-6 登记链:台账有这一行且 wired,见证片段落在 action_entry 真源码里,台账行名与 RoomAction 同名', () => {
  const rows = CLIENT_ENTRY_LEDGER.filter((x) => x.action === 'BOUNTY_BOARD');
  eq(rows.length, 1, '台账里 BOUNTY_BOARD 恰好一行');
  eq(rows[0]?.status, ClientEntryStatus.WIRED);
  ok((rows[0]?.reason ?? '').length > 0, 'wired 行必须写接入点');
  eq(CLIENT_ENTRY_WITNESS.BOUNTY_BOARD, "action: 'BOUNTY_BOARD'");
  eq(clientEntryWitnessOf('BOUNTY_BOARD'), "action: 'BOUNTY_BOARD'");
  /* 见证片段是「构建器里真有一条报文叫这个名字」:构建器吐出来的动作名就是它引号里那个。 */
  const built = bountyBoardRequest({ op: 'LIST' });
  eq(built.ok && built.request.action, 'BOUNTY_BOARD');
});

/* ═══════════════ 补充判据(改坏验证首轮存活的 C10;只追加,不改上面任何一条断言) ═══════════════
   存活原因:FND270-3 的「不认识的 op」用例都没带 questId,被「缺 questId」那道校验顺手拦下了,
   于是把 op 校验放宽成「只拒 undefined」也看不出来。⇒ 这里让 questId 给全,只剩 op 校验这一道防线。 */

test('FND270-7 不认识的 op 即使 questId 给全也被拒:构造器不出请求、ActionEntry 一个字节都不发', () => {
  for (const bad of ['DROP_TABLE', 'list', 'accept', 'turn_in', 'LIST ', '', 'constructor']) {
    const out = bountyBoardRequest({ op: bad as unknown as 'LIST', questId: 'dyn_r1_00000001' });
    eq(out.ok, false, `op=${JSON.stringify(bad)} + 完整 questId 仍应被拒`);
    ok(!out.ok && /LIST/.test(out.reason) && /ACCEPT/.test(out.reason) && /TURN_IN/.test(out.reason),
      `拒绝语要列出三种 op:${JSON.stringify(out)}`);
  }
  for (const bad of [5, null, {}, ['LIST']]) {
    eq(bountyBoardRequest({ op: bad as unknown as 'LIST', questId: 'dyn_r1_00000001' }).ok, false,
      `op=${JSON.stringify(bad)}(非字符串)+ 完整 questId 仍应被拒`);
  }
  const r = recorder();
  const out = r.entry.bountyBoard({ op: 'DROP_TABLE' as unknown as 'LIST', questId: 'dyn_r1_00000001' });
  eq(out.sent, false, '不认识的 op 不许发');
  eq(out.code, 'INVALID_INPUT');
  eq(r.sent, [], '一个字节都不下行');
});

report('WS-FND-270');
