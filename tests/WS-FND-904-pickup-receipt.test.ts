/**
 * WS-FND-904:采集、拆除的回执说清拿到什么、几件,不把调试字段给玩家看。
 *
 * 无头浏览器触屏走查(2026-12-27)里,状态行原样显示「采集 ✓ (x=243 y=211 objId=101 gained=1 tool=斧)」。
 * 拆除回执的动作名原来不在中文名表里,按代码会显示成英文 `BREAK_BLOCK`(走查里没点过拆除)。
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { describeEntryReceipt, type EntryReceipt } from '../client/src/net/action_entry.ts';

const NAMES: Readonly<Record<number, string>> = { 101: '暖松原木', 112: '黄铜矿石' };
const ctx = { craftProductName: (id: number): string | undefined => NAMES[id] };

const done = (action: EntryReceipt['action'], effect: NonNullable<EntryReceipt['effect']>): EntryReceipt =>
  ({ action, ok: true, kind: 'OK', effect });

test('FND904-1 ★ 采集:写物品名和件数,不带调试字段', () => {
  eq(describeEntryReceipt(done('GATHER', { x: 243, y: 211, objId: 101, gained: 1, tool: '斧' }), ctx),
    '采集 ✓ 暖松原木 ×1', '走查里看到的那一条');
  eq(describeEntryReceipt(done('GATHER', { x: 210, y: 208, objId: 112, gained: 2, tool: '镐' }), ctx),
    '采集 ✓ 黄铜矿石 ×2', '件数照回执');
});

test('FND904-2 ★ 拆除:中文动作名,同样的写法', () => {
  eq(describeEntryReceipt(done('BREAK_BLOCK', { x: 240, y: 250, objId: 101, gained: 1 }), ctx),
    '拆除 ✓ 暖松原木 ×1', '拆下来的进包');
  eq(describeEntryReceipt({ action: 'BREAK_BLOCK', ok: false, kind: 'INVALID', reason: '太远了' }),
    '拆除 ✗ 太远了', '被拒时也不露英文动作名');
});

test('FND904-3 背包收不下:说掉在原地', () => {
  for (const [action, what] of [['GATHER', '采集'], ['BREAK_BLOCK', '拆除']] as const) {
    eq(describeEntryReceipt(done(action, { x: 1, y: 2, objId: 101, gained: 0, dropped: 1 }), ctx),
      `${what} ✓ 背包收不下，暖松原木 ×1 掉在原地`, action);
  }
});

test('FND904-4 查不到物品名:保持原写法', () => {
  eq(describeEntryReceipt(done('GATHER', { objId: 101, gained: 1 })), '采集 ✓ (objId=101 gained=1)', '没给语境');
  eq(describeEntryReceipt(done('GATHER', { objId: 999, gained: 1 }), ctx), '采集 ✓ (objId=999 gained=1)', '名字表里没有');
});

test('FND904-5 接线:主程序把物品名查询交给回执', () => {
  const main = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  ok(/isTool: toolFlagOf, craftProductName \}/.test(main), '回执语境带 craftProductName');
});

report('WS-FND-904');
