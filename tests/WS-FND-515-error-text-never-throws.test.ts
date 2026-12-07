/**
 * WS-FND-515 · `errorText`(server/src/index.ts:关服各步 catch 里取错因的口)对任何被抛出的值都不抛,且输出截到 160 字。
 *
 * 为什么要钉:`runShutdown` 的四个 catch(传输层 / 居民终存 / `runtime.close()` / 关库)都调 `errorText(e)`,
 * 而 `shutdownServer` 的契约是「从不 reject、每一步失败都进回执」。修前 `errorText` 写成
 * `(e instanceof Error ? e.message : String(e)).slice(0, 160)`:`String(Object.create(null))` 自己抛 TypeError
 * (没有 toString),于是 catch 里再抛 ⇒ 后面的 `runtime.close()` 不执行(世界不终存)、promise reject。
 * 任何非 Error 的抛出值(空原型对象、toString 抛错的对象、非字符串 message 的 Error、被撤销的 Proxy)都能触发。
 *
 * | 判据 | 守的是 | 改坏会怎样 |
 * | :-- | :-- | :-- |
 * | FND515-1 | `Object.create(null)` 不抛,输出 `[object Object]` | 退回裸 `String(e)` ⇒ 抛 ⇒ 红 |
 * | FND515-2 | Symbol 不抛,输出 `Symbol(描述)`(`String(Symbol)` 合法,别被「修成模板字符串」误伤) | 改成 `` `${e}` `` ⇒ 抛 ⇒ 红 |
 * | FND515-3 | toString 抛错 / 返回对象 / message 的 getter 抛错 / message 非字符串 ⇒ 不抛,走 `Object.prototype.toString` 兜底 | 兜底缺失 ⇒ 红 |
 * | FND515-4 | undefined / null / 数字 / 布尔 / bigint / 普通对象 / 数组的输出口径不变 | 兜底吞掉常规路径 ⇒ 红 |
 * | FND515-5 | 截 160:159 与 160 原样、161 与 1000 截成 160;Error 的 message 与 Symbol 描述同样截 | 去掉 slice / 改成别的长度 ⇒ 红 |
 * | FND515-6 | 常规口径不变:Error 取 message、字符串原样、自定义 toString 生效 | 常规路径被改坏 ⇒ 红 |
 * | FND515-7 | 被撤销的 Proxy(`instanceof` 与 `Object.prototype.toString` 都会抛)也不抛 | 兜底自己没兜底 ⇒ 红 |
 * | FND515-8 | 一批怪值:恒返回 string、长度 ≤ 160、从不抛 | 任一出口漏 ⇒ 红 |
 *
 * 运行:`tsx tests/WS-FND-515-error-text-never-throws.test.ts`(Node 22 不能直接跑 .ts;本机带 tsx 的 NODE_OPTIONS,见任务书 §3)
 * 没验到:真进程里 SIGTERM 触发关服时的实际日志文本(那是 WS-FND-321 的真进程口径,本套件只钉纯函数)。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { errorText } from '../server/src/index.ts';

/** 调一次 `errorText`,把「抛了」也收成数据:判据自己不能被被测物拖垮。 */
function probe(v: unknown): { threw: boolean; value: unknown; why: string } {
  try {
    return { threw: false, value: errorText(v), why: '' };
  } catch (e) {
    return { threw: true, value: undefined, why: e instanceof Error ? e.message : '抛出了非 Error 值' };
  }
}

function expectText(label: string, v: unknown, want: string): void {
  const p = probe(v);
  ok(!p.threw, `★[${label}] errorText 自己不许抛;实际抛了:${p.why}`);
  eq(p.value, want, `★[${label}] 输出`);
}

const nullProto = (): unknown => Object.create(null);

/** message 被改成非字符串的 Error(`.slice` 会在非字符串上抛)。 */
function errorWithMessage(message: unknown): Error {
  const err = new Error('原始');
  Object.defineProperty(err, 'message', { value: message, configurable: true, writable: true });
  return err;
}

/** message 的 getter 自己抛的 Error。 */
function errorWithThrowingGetter(): Error {
  const err = new Error('原始');
  Object.defineProperty(err, 'message', {
    configurable: true,
    get(): string { throw new Error('getter 炸了'); },
  });
  return err;
}

test('FND515-1 ★ Object.create(null):不抛,输出 [object Object](修前:String(e) 抛 TypeError)', () => {
  expectText('空原型对象', nullProto(), '[object Object]');
  const withField = Object.create(null) as Record<string, unknown>;
  withField.k = 1;
  expectText('带字段的空原型对象', withField, '[object Object]');
});

test('FND515-2 Symbol:不抛,输出 Symbol(描述)', () => {
  expectText('Symbol 带描述', Symbol('boom'), 'Symbol(boom)');
  expectText('Symbol 无描述', Symbol(), 'Symbol()');
  expectText('Symbol.for', Symbol.for('shared'), 'Symbol(shared)');
});

test('FND515-3 ★ toString 抛错 / 返回对象 / message getter 抛错 / message 非字符串:都不抛,走 Object.prototype.toString 兜底', () => {
  expectText('toString 抛错', { toString(): string { throw new Error('toString 炸了'); } }, '[object Object]');
  expectText('toString 与 valueOf 都返回对象', { toString: (): unknown => ({}), valueOf: (): unknown => ({}) }, '[object Object]');
  expectText('Error 的 message getter 抛错', errorWithThrowingGetter(), '[object Error]');
  expectText('Error 的 message 是数字', errorWithMessage(42), '[object Error]');
  expectText('Error 的 message 是 undefined', errorWithMessage(undefined), '[object Error]');
  expectText('Error 的 message 是空原型对象', errorWithMessage(nullProto()), '[object Error]');
  expectText('Error 的 message 是 Symbol', errorWithMessage(Symbol('m')), '[object Error]');
});

test('FND515-4 常规原始值与对象的输出口径不变(兜底不许吞掉常规路径)', () => {
  expectText('undefined', undefined, 'undefined');
  expectText('null', null, 'null');
  expectText('数字', 42, '42');
  expectText('布尔', true, 'true');
  expectText('bigint', 10n, '10');
  expectText('普通对象', {}, '[object Object]');
  expectText('数组', [1, 2], '1,2');
  expectText('空字符串', '', '');
});

test('FND515-5 ★ 截 160:159 / 160 原样,161 / 1000 截成 160;Error 的 message 与 Symbol 描述同样截', () => {
  const s = (n: number): string => 'x'.repeat(n);
  expectText('159', s(159), s(159));
  expectText('160', s(160), s(160));
  expectText('161', s(161), s(160));
  expectText('1000', s(1000), s(160));
  /* 三位序号拼接:任意两个长度 160 的窗口内容都不同,`slice(-160)` 与 `slice(0, 160)` 不会碰巧相等(周期串会)。 */
  const head = Array.from({ length: 100 }, (_, i) => String(i).padStart(3, '0')).join('');
  expectText('Error 的长 message 保留前 160', new Error(head), head.slice(0, 160));
  const sym = probe(Symbol('y'.repeat(500)));
  ok(!sym.threw, `长描述 Symbol 不许抛:${sym.why}`);
  eq(typeof sym.value === 'string' ? sym.value.length : -1, 160, '★ 长描述 Symbol 的输出长度恰 160');
  eq(typeof sym.value === 'string' ? sym.value.slice(0, 7) : '', 'Symbol(', 'Symbol 输出以 Symbol( 开头');
  expectText('自定义 toString 返回长串', { toString: (): string => s(400) }, s(160));
});

test('FND515-6 常规口径不变:Error 取 message、子类 Error、字符串原样、自定义 toString 生效、中文原样', () => {
  expectText('Error', new Error('boom'), 'boom');
  expectText('TypeError', new TypeError('类型不对'), '类型不对');
  expectText('字符串', 'plain', 'plain');
  expectText('自定义 toString', { toString: (): string => 'custom' }, 'custom');
  expectText('中文', '居民库炸了', '居民库炸了');
});

test('FND515-7 ★ 被撤销的 Proxy:instanceof 与 Object.prototype.toString 都会抛,errorText 仍不抛、仍返回非空字符串', () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  const p = probe(proxy);
  ok(!p.threw, `★ 撤销的 Proxy 不许让 errorText 抛;实际抛了:${p.why}`);
  ok(typeof p.value === 'string' && p.value.length > 0 && p.value.length <= 160, `输出是长度 1..160 的字符串,实得 ${String(p.value)}`);
});

test('FND515-8 ★ 一批怪值:恒返回 string、长度 ≤ 160、从不抛', () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  const weird: Array<[string, unknown]> = [
    ['空原型对象', nullProto()],
    ['Symbol', Symbol('a')],
    ['toString 抛错', { toString(): string { throw new Error('x'); } }],
    ['getter 抛错的 Error', errorWithThrowingGetter()],
    ['message 非字符串的 Error', errorWithMessage(7)],
    ['撤销的 Proxy', proxy],
    ['undefined', undefined],
    ['null', null],
    ['NaN', Number.NaN],
    ['-0', -0],
    ['函数', (): void => undefined],
    ['超长字符串', 'z'.repeat(5000)],
    ['超长 Error', new Error('q'.repeat(5000))],
    ['Symbol.toStringTag 的 getter 抛错', { get [Symbol.toStringTag](): string { throw new Error('tag 炸了'); } }],
  ];
  let bad = '';
  for (const [label, v] of weird) {
    const p = probe(v);
    if (p.threw) bad ||= `[${label}] 抛了:${p.why}`;
    else if (typeof p.value !== 'string') bad ||= `[${label}] 返回了 ${typeof p.value}`;
    else if (p.value.length > 160) bad ||= `[${label}] 长度 ${p.value.length} > 160`;
  }
  eq(bad, '', `★ 全部不抛、是 string、≤160(首个违例:${bad || '无'})`);
});

report('WS-FND-515');
