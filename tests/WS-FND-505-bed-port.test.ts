/**
 * WS-FND-505 · a7impl 步 2:床位端口 —— 把一间民居的床位表接成繁衍内核要的 `BreedWorldPort`。
 *
 * ## 契约来源(npc_breed.ts 的 BreedWorldPort 注释)
 * ```text
 *   · findFreeBed 纯查询,不得产生占位副作用;同一世界状态下必须返回同一张床(bedKey 字典序第一张空床)。
 *   · reserveBed:床已被占 ⇒ false 且不改动;releaseBed 幂等、永不抛错。
 *   · 全部同步;端口不回调 store(内核正处在 store 的调用链上)——所以「已被子代占用的床」由调用方
 *     每次从库里现算好,以 occupied 集合交进来;端口自己只持内存里的 reserved 集合。
 *   · tryBreed 传给 findFreeBed 的是「居住房间 id」(NpcRow.roomId),不是民居 id;
 *     端口按构造时的 roomId 比对,不同 ⇒ null。BedRef.homeRoomId 才是民居 id(床位自带)。
 * ```
 *
 * ## 守的是
 *   1  findFreeBed:取 bedKey 升序第一张空床;BedRef 带床位自己的 homeRoomId 与 bedKey
 *   2  findFreeBed 纯:连查两次相同,不占位
 *   3  居住房间 id 不符 ⇒ null;没有床位 ⇒ null
 *   4  occupied(库里已被子代占的床)被跳过;全占满 ⇒ null
 *   5  reserveBed:成功一次,第二次 false;预订后 findFreeBed 换下一张
 *   6  reserveBed 对不在床位表里的床回 false,且不污染 reserved
 *   7  reserveBed 对 occupied 的床回 false
 *   8  releaseBed:放回后同一张床再次可订;幂等;对没订过 / 未知的床不抛
 *   9  isHealthy / isInCombat / lastPlayerInteractionMs 原样转发 hooks;lastPlayerInteractionMs 的 null 原样透出
 *   10 端口之间互不串:两个端口各自的 reserved 独立(生命期 = 一次调用)
 *
 * 运行:`tsx tests/WS-FND-505-bed-port.test.ts`
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const portMod = await import('../server/src/npc/bed_port.ts').then((m) => m, () => null);
function need<T>(m: T | null, what: string): T {
  if (m === null) throw new Error(`${what} 不存在(改前代码没有这个文件)`);
  return m;
}

const ROOM = 'r_a7impl_505';
const HOUSE = 'room@4,4';

/** 一张床位(bedKey 即坐标 + 槽号,与 bed_scan 同格式;这里直接手写,端口不解析它)。 */
const spot = (x: number, y: number, i: number) => ({ homeRoomId: HOUSE, bedKey: `bed@${x},${y}#${i}`, x, y });

/** 乱序给:端口必须自己按 bedKey 升序选,不能依赖传入顺序。 */
const SPOTS = [spot(8, 6, 1), spot(6, 6, 0), spot(8, 6, 0)];

const hooks = (over: Partial<{
  healthy: (id: string) => boolean;
  combat: (id: string) => boolean;
  last: (id: string) => number | null;
}> = {}) => ({
  isHealthy: over.healthy ?? ((): boolean => true),
  isInCombat: over.combat ?? ((): boolean => false),
  lastPlayerInteractionMs: over.last ?? ((): number | null => null),
});

function mk(occupied: string[] = [], h = hooks(), spots = SPOTS) {
  const { createBedPort } = need(portMod, 'bed_port.ts');
  return createBedPort(ROOM, spots, new Set(occupied), h);
}

test('FND505-1 findFreeBed:bedKey 升序第一张空床,BedRef 带床位自己的民居 id', () => {
  const port = mk();
  const bed = port.findFreeBed(ROOM);
  eq(bed, { homeRoomId: HOUSE, bedKey: 'bed@6,6#0' }, '乱序传入也取字典序第一张');
});

test('FND505-2 findFreeBed 纯查询:连查不占位', () => {
  const port = mk();
  const a = port.findFreeBed(ROOM);
  const b = port.findFreeBed(ROOM);
  eq(b, a, '同一状态同一张床');
  ok(port.reserveBed(a!), '查过之后这张床仍然能订(没被查询占掉)');
});

test('FND505-3 居住房间 id 不符 ⇒ null;没有床位 ⇒ null', () => {
  const port = mk();
  eq(port.findFreeBed('r_other'), null, '别的居住房间');
  eq(port.findFreeBed(HOUSE), null, '传民居 id 也不对(tryBreed 传的是居住房间 id)');
  eq(mk([], hooks(), []).findFreeBed(ROOM), null, '空床位表');
});

test('FND505-4 occupied 被跳过;全占满 ⇒ null', () => {
  const port = mk(['bed@6,6#0']);
  eq(port.findFreeBed(ROOM)?.bedKey, 'bed@8,6#0', '第一张被子代占了 ⇒ 下一张');
  const full = mk(['bed@6,6#0', 'bed@8,6#0', 'bed@8,6#1']);
  eq(full.findFreeBed(ROOM), null, '全占满');
});

test('FND505-5 reserveBed:成功一次,第二次 false;预订后换下一张', () => {
  const port = mk();
  const first = port.findFreeBed(ROOM)!;
  eq(port.reserveBed(first), true, '第一次订成');
  eq(port.reserveBed(first), false, '同一张床不能第二次订成');
  eq(port.findFreeBed(ROOM)?.bedKey, 'bed@8,6#0', '订走之后换下一张');
  const second = port.findFreeBed(ROOM)!;
  eq(port.reserveBed(second), true, '下一张也能订');
  eq(port.findFreeBed(ROOM)?.bedKey, 'bed@8,6#1', '再下一张');
});

test('FND505-6 reserveBed 对未知床回 false,且不污染 reserved', () => {
  const port = mk();
  eq(port.reserveBed({ homeRoomId: HOUSE, bedKey: 'bed@1,1#0' }), false, '不在床位表里');
  eq(port.reserveBed({ homeRoomId: 'room@9,9', bedKey: 'bed@6,6#0' }), false, '民居 id 对不上');
  eq(port.findFreeBed(ROOM)?.bedKey, 'bed@6,6#0', '失败的预订不改变可用床位');
});

test('FND505-7 reserveBed 对 occupied 的床回 false', () => {
  const port = mk(['bed@6,6#0']);
  eq(port.reserveBed({ homeRoomId: HOUSE, bedKey: 'bed@6,6#0' }), false, '库里已被子代占的床不可再订');
});

test('FND505-8 releaseBed:放回后可再订;幂等;对没订过 / 未知的床不抛', () => {
  const port = mk();
  const bed = port.findFreeBed(ROOM)!;
  ok(port.reserveBed(bed), '先订上');
  port.releaseBed(bed);
  eq(port.findFreeBed(ROOM)?.bedKey, bed.bedKey, '放回后又是第一张空床');
  port.releaseBed(bed);
  port.releaseBed(bed);
  port.releaseBed({ homeRoomId: HOUSE, bedKey: 'bed@1,1#0' });
  port.releaseBed({ homeRoomId: 'room@9,9', bedKey: '' });
  eq(port.reserveBed(bed), true, '重复释放之后仍能正常再订一次');
  eq(port.reserveBed(bed), false, '且只订得上一次(重复释放没放出第二份)');
});

test('FND505-9 健康 / 战斗 / 互动墙钟原样转发 hooks', () => {
  const seen: string[] = [];
  const port = mk([], hooks({
    healthy: (id) => { seen.push(`h:${id}`); return id === 'npc_ok'; },
    combat: (id) => { seen.push(`c:${id}`); return id === 'npc_fight'; },
    last: (id) => { seen.push(`l:${id}`); return id === 'npc_seen' ? 1234 : null; },
  }));
  eq(port.isHealthy('npc_ok'), true, '健康');
  eq(port.isHealthy('npc_sick'), false, '不健康');
  eq(port.isInCombat('npc_fight'), true, '战斗中');
  eq(port.isInCombat('npc_calm'), false, '不在战斗');
  eq(port.lastPlayerInteractionMs('npc_seen'), 1234, '互动过 ⇒ 墙钟原样');
  eq(port.lastPlayerInteractionMs('npc_old'), null, '没互动过 ⇒ null 原样透出(退隐的空闲判定据此豁免)');
  eq(seen, ['h:npc_ok', 'h:npc_sick', 'c:npc_fight', 'c:npc_calm', 'l:npc_seen', 'l:npc_old'], '每次调用各转发一次');
});

test('FND505-10 两个端口各管各的 reserved', () => {
  const a = mk();
  const b = mk();
  const bed = a.findFreeBed(ROOM)!;
  ok(a.reserveBed(bed), 'a 订上');
  eq(b.findFreeBed(ROOM)?.bedKey, bed.bedKey, 'b 看不到 a 的预订(端口生命期 = 一次调用)');
  eq(b.reserveBed(bed), true, 'b 照样订得上');
});

report('WS-FND-505-bed-port');
