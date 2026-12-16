/**
 * WS-FND-721 · V1 手机从 HTTPS 进游戏时，默认连接也必须加密。
 * 不导入有 DOM 副作用的整个 main.ts。只取生产入口的地址函数，
 * 去掉签名上的类型标注，在隔离上下文用真实 URL / 身份拼接逻辑执行。
 * 不启动服务，不触碰存档，也不访问测试域名。
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { eq, report, test } from '../shared/testing/harness.ts';
import { withUserId } from '../client/src/net/identity.ts';

const source = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
const entry = source.match(/^function serverUrlFromLocation\(userId: string\): string \| null (\{[\s\S]*?^\})/m);
if (!entry) throw new Error('找不到生产联机地址入口 serverUrlFromLocation');

function connectFrom(page: string): string | null {
  const window = { location: new URL(page) };
  return runInNewContext(`(function (userId) ${entry![1]})('u_mobile')`,
    { URLSearchParams, window, withUserId }) as string | null;
}

test('FND721-1 HTTPS 手机页面默认同源 WSS，不带页面路径或查询串', () => {
  eq(connectFrom('https://island.test/play/?debug=1'), 'wss://island.test/ws?userId=u_mobile', 'HTTPS 默认连接');
});
test('FND721-2 HTTPS 非标端口保留，不能退回后端明文端口', () => {
  eq(connectFrom('https://island.test:9443/?server='), 'wss://island.test:9443/ws?userId=u_mobile', '空参数使用默认连接');
  eq(connectFrom('https://[::1]:7443/'), 'wss://[::1]:7443/ws?userId=u_mobile', 'IPv6 主机含括号');
});
test('FND721-3 HTTP 试玩仍直连同主机 8791', () => {
  eq(connectFrom('http://island.test:5173/'), 'ws://island.test:8791/ws?userId=u_mobile', 'HTTP 本地开发');
});
test('FND721-4 指定服务优先，保留参数与显式身份', () => {
  const url = 'wss://edge.test:8200/game?room=2';
  eq(connectFrom('https://island.test/?server=' + encodeURIComponent(url)), url + '&userId=u_mobile', '显式地址带房间');
  const own = url + '&userId=u_explicit';
  eq(connectFrom('https://island.test/?server=' + encodeURIComponent(own)), own, '不覆盖显式身份');
});
test('FND721-5 离线开关在两种页面下都不建会话', () => {
  eq(connectFrom('https://island.test/?server=off'), null, 'HTTPS 离线');
  eq(connectFrom('http://island.test/?server=off'), null, 'HTTP 离线');
});

report('WS-FND-721');
