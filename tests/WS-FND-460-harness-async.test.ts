/** CR-35。每例单独开一个进程,同时检验报告、结果对象和进程退出码。 */
import { spawnSync } from 'node:child_process';
import { eq, ok, report, test, type TestResult } from '../shared/testing/harness.ts';

const source = JSON.stringify(new URL('../shared/testing/harness.ts', import.meta.url).href);
function run(body: string, sync = false) {
  const code = `
    import * as harness from ${source};
    const { test, ok, results, report, reportAsync } = harness;
    const delay = () => new Promise(resolve => setTimeout(resolve, 5));
    ${body}
    const failed = ${sync ? "report('probe')" : "await reportAsync('probe')"};
    console.log(JSON.stringify({ failed, results }));
  `;
  const child = spawnSync(process.execPath,
    ['--disable-warning=ExperimentalWarning', '--unhandled-rejections=strict', '--input-type=module', '--eval', code],
    { encoding: 'utf8', timeout: 10000 });
  if (child.error) throw child.error;
  eq(child.signal, null, '子进程被中断');
  return child;
}

const pass = (name: string) => ({ name, ok: true });
const fail = (name: string, msg: string) => ({ name, ok: false, msg });

function verify(body: string, expected: TestResult[], sync = false): void {
  const child = run(body, sync);
  const bad = expected.filter(row => !row.ok);
  eq(child.status, bad.length ? 1 : 0, '退出码 ' + child.stderr);
  eq(child.stderr, bad.map(row => `  ✗ [probe] ${row.name} — ${row.msg}\n`).join(''), '逐条失败信息');
  const [summary, data, ...tail] = child.stdout.split('\n');
  eq(summary, `[probe] ${expected.length - bad.length}/${expected.length} 通过`, '分子分母');
  eq(tail, [''], '只汇总一次');
  eq(JSON.parse(data!), { failed: bad.length, results: expected }, '返回值及原序结果');
}

test('FND460-1 同步成功立即可见,原报告返回数字', () => {
  verify("test('one', () => {}); ok(results[0].ok);", [pass('one')], true);
});
test('FND460-2 同步断言抛错进入报告,后续照常登记', () => {
  verify("test('one', () => ok(false, 'broken')); test('two', () => {});",
    [fail('one', 'broken'), pass('two')], true);
});
test('FND460-3 抛出非 Error 仍能报告全部失败', () => {
  verify("test('one', () => { throw 42; }); test('two', () => { throw 'bad'; });",
    [fail('one', '42'), fail('two', 'bad')], true);
});
test('FND460-4 立即拒绝不漏接,即使延后汇总', () => {
  verify("test('reject', () => Promise.reject(new Error('early'))); await delay();",
    [fail('reject', 'early')]);
});
test('FND460-5 延迟断言失败不能提前通过', () => {
  verify("test('late', async () => { await delay(); ok(false, 'late error'); });",
    [fail('late', 'late error')]);
});
test('FND460-6 异步成功和同步成功共用汇总', () => {
  verify("test('a', async () => { await delay(); }); test('b', () => {});", [pass('a'), pass('b')]);
});
test('FND460-7 乱序结束按声明顺序输出', () => {
  verify(`
    test('slow', async () => { await delay(); throw 'last'; });
    test('ok', () => {});
    test('fast', async () => { throw 'first'; });
  `, [fail('slow', 'last'), pass('ok'), fail('fast', 'first')]);
});
test('FND460-8 等待期间登记的子用例不能漏掉', () => {
  verify(`
    test('parent', async () => {
      test('before', () => { throw 'before await'; });
      await delay();
      test('child', async () => { await delay(); throw 'child failed'; });
      throw 'parent failed';
    });
  `, [fail('parent', 'parent failed'), fail('before', 'before await'), fail('child', 'child failed')]);
});
test('FND460-9 同步报告遇到待定项明确提示改用异步汇总', () => {
  verify("test('ok', () => {}); test('pending', delay);",
    [pass('ok'), fail('pending', '异步用例尚未落定，请用 await reportAsync(...) 汇总')], true);
});
test('FND460-10 thenable 只读一次 then,首次落定为准', () => {
  verify(`
    let reads = 0;
    test('once', () => ({
      get then() {
        if (++reads > 1) throw '重复读取';
        return (resolve, reject) => delay().then(() => { reject('first'); resolve(); });
      }
    }));
    test('again', () => ({ then(resolve) { resolve(); throw 'too late'; } }));
    const then = Object.assign(function(resolve, reject) { reject(this.reason); },
      { call: (_, resolve) => resolve() });
    test('shadow', () => ({ then, reason: 'real' }));
  `, [fail('once', 'first'), pass('again'), fail('shadow', 'real')]);
});
test('FND460-11 悬空的顶层等待不会打印成功或正常退出', () => {
  const child = run("test('stuck', () => new Promise(() => {}));");
  eq(child.status, 13, 'Node 24 未落定的顶层 await');
  eq(child.stdout, '', '不得提前汇总');
});
test('FND460-12 成功槽位移除占位消息的键', () => {
  verify(`
    test('ready', async () => {});
    await delay();
    ok(!Object.hasOwn(results[0], 'msg'), '残留占位键');
  `, [pass('ready')]);
});
test('FND460-13 then 访问器和执行体抛错均进入原序报告', () => {
  verify(`
    test('getter', () => ({ get then() { throw 'read'; } }));
    test('call', () => ({ then() { throw 'call'; } }));
  `, [fail('getter', 'read'), fail('call', 'call')]);
});

report('WS-FND-460');
