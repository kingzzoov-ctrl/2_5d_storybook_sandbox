/**
 * WS-FND-846:电脑上点果冻国王的献祭卡,要和手机一样能过守卫。
 *
 * `main.ts#jellyOfferWelcome` 曾带着「只认触屏」的条件:电脑上卡片画出来了,点下去却被守卫吞掉,
 * 一条请求都不发。这里把生产里的那一段原文摘出来执行,不抄判断逻辑。
 * 过期的卡(换了连接、换了人、视图没就绪)照旧过不了。
 */
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

import { eq, ok, report, test } from '../shared/testing/harness.ts';

const main = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
const from = main.indexOf('const jellyOfferWelcome = ');
const to = main.indexOf('let jellyOfferPaint', from);

type Patch = (env: {
  session: { epoch: number; ordinaryActionViewReady: boolean };
  handle: { store: { localPlayerId: string } };
  desktopCraftWelcome: object | null;
  craftLabelLink: { firstWelcome: object | null };
}) => void;

/** 搭一份「本次入席有效」的现场,按需改坏一处,返回守卫是否放行。 */
function passes(coarsePointer: boolean, patch: Patch = () => {}): boolean {
  const session = { epoch: 3, ordinaryActionViewReady: true };
  const owner = { session, epoch: 3, actorId: 'me', roomId: 'play' };
  const env = {
    coarsePointer,
    session,
    handle: { store: { localPlayerId: 'me' } },
    desktopCraftWelcome: owner as object | null,
    craftLabelLink: { firstWelcome: owner as object | null },
  };
  patch(env);
  const run = new Function(...Object.keys(env), `${stripTypeScriptTypes(main.slice(from, to))}\nreturn jellyOfferWelcome();`);
  return run(...Object.values(env)) === owner;
}

test('FND846-1 前提:摘得到 main.ts 里的守卫原文', () => {
  ok(from >= 0 && to > from, '起止锚点都在');
});

test('FND846-2 电脑端(鼠标)本次入席有效 ⇒ 放行', () => {
  eq(passes(false), true);
});

test('FND846-3 手机端照旧放行', () => {
  eq(passes(true), true);
});

test('FND846-4 电脑端过期的卡照旧拦下', () => {
  eq(passes(false, (e) => { e.session.epoch = 4; }), false, '换了一轮连接');
  eq(passes(false, (e) => { e.session.ordinaryActionViewReady = false; }), false, '视图没就绪');
  eq(passes(false, (e) => { e.handle.store.localPlayerId = 'other'; }), false, '换了人');
  eq(passes(false, (e) => { e.desktopCraftWelcome = null; }), false, '断线清掉了入席证明');
  eq(passes(false, (e) => { e.craftLabelLink.firstWelcome = {}; }), false, '入席证明不是本连接的');
});

report('WS-FND-846');
