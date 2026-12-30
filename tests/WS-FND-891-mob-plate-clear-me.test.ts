/**
 * WS-FND-891:怪物名牌不压主角的脸和身体。
 *
 * 实测(2026-12-27,390×844):野猪贴身时,它的名牌正压在主角脸上。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
import { clearHudY, clearMainlineY, stackPlateY, type PlateBox } from '../client/src/stage/nameplates.ts';

/* 主角身体框与一块 60×26 的怪牌。 */
const body: PlateBox = { l: 170, r: 220, t: 380, b: 440 };
const W = 60;
const H = 26;
const overlaps = (cx: number, y: number): boolean =>
  cx - W / 2 < body.r && cx + W / 2 > body.l && y - H < body.b && y > body.t;

test('FND891-1 ★ 压在主角身上的怪牌往上让到头顶之上', () => {
  const y = stackPlateY(195, 420, W, H, [body]);
  ok(!overlaps(195, y), `仍压着主角: y=${y}`);
  ok(y <= body.t, '让到了头顶之上');
  eq((420 - y) % (H + 2), 0, '按一格牌高往上错');
});

test('FND891-2 不相交的牌一点不动', () => {
  eq(stackPlateY(300, 420, W, H, [body]), 420, '在旁边');
  eq(stackPlateY(195, 370, W, H, [body]), 370, '本来就在头顶上方');
  eq(stackPlateY(195, 480, W, H, [body]), 480, '在脚下');
});

test('FND891-3 最多错八次,不会无限往上顶', () => {
  const wall: PlateBox = { l: 0, r: 1000, t: -10000, b: 10000 };
  eq(stackPlateY(195, 420, W, H, [wall]), 420 - 8 * (H + 2));
});

test('FND891-4 接线:主角身体只在摆第一块怪牌前算作已占,别的牌子不受影响', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  ok(boot.includes("me: kind === 'me', mob: isMob });"), '入队时标出怪牌');
  const loop = boot.indexOf('for (const q of nameplateQueue)');
  const push = boot.indexOf('if (q.mob && meBody !== null) { placed.push(meBody); meBody = null; }');
  const stack = boot.indexOf('stackPlateY(cx, q.y, w, h, placed)');
  ok(loop > 0 && push > loop && stack > push, '循环内先占位再排布');
});

test('FND891-5 居民牌优先绕到头顶，绕开已排的人名和屏幕卡片', () => {
  const me = { l: 160, r: 230, t: 348, b: 378 };
  const before = [me];
  const top = clearHudY(195, 420, W, H, [], before, 800, body);
  ok(top !== null && top < me.t && !overlaps(195, top), '不压身体或「你」');
  eq(before, [me], '不把身体写入其他玩家的队列');
  const busy = [0, 95, 190, 285].map(top => ({ left: 90, right: 290, top, bottom: top + 95 }));
  eq(clearHudY(195, 420, W, H, busy, [], 500, body), 470, '上方没空，移到脚下');
  eq(clearHudY(195, 420, W, H, busy, [], 460, body), null, '放不下一整行就隐藏');
  eq(clearHudY(300, 420, W, H, [], [], 800, body), 420, '不相交不移动');
  eq(clearHudY(195, 420, W, H, [], [], 800), 420, '不影响其它类型的名牌');
});

test('FND891-6 实际排布循环单独保护居民牌，主角隐去或空间释放后重新计算', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  const start = boot.indexOf('for (const q of nameplateQueue)');
  const end = boot.indexOf('\n    }', start);
  ok(start >= 0 && end > start && boot.includes("npc: kind === 'npc'"), '真实队列区分居民');
  const render = new Function('nameplateQueue', 'meBody', 'hudCards', 'nameplateBottomLimit', 'mainlineRect',
    'stackPlateY', 'clearMainlineY', 'clearHudY', 'window',
    'const placed = [];\n' + boot.slice(start, end + 6));
  const el = { offsetWidth: W, offsetHeight: H, style: { transform: '' } };
  const q = { el, x: 195, y: 420, me: false, npc: true, mob: false };
  const busy = [0, 95, 190, 285].map(top => ({ left: 90, right: 290, top, bottom: top + 95 }));
  const frame = (box: PlateBox | null, height: number, cards: typeof busy) => {
    render([q], box, cards, Infinity, undefined, stackPlateY, clearMainlineY, clearHudY, { innerWidth: 390, innerHeight: height });
    return el.style.transform;
  };
  eq(frame(body, 460, busy), 'translate(-110%,-110%)', '没快捷栏也不能摆到视口外');
  ok(frame(body, 500, busy).includes('195px,470px'), '复用同一节点恢复');
  ok(frame(body, 500, []).includes('195px,376px'), '优先放头顶');
  ok(frame(null, 500, []).includes('195px,420px'), '不借上一帧身体');
  q.y = 10;
  eq(frame(body, 500, []), 'translate(-110%,-110%)', '上缘只有部分文字');
  q.y = 510;
  eq(frame(body, 500, []), 'translate(-110%,-110%)', '无快捷栏时也检查下缘');
  q.y = 420;
  q.npc = false;
  ok(frame(body, 500, []).includes('195px,420px'), '其他玩家仍按原队列');

  // 390×500 贴身交谈。「你」先绕开主线，再轮到居民越过人名、主线、血条和按钮。
  const mainline = { left: 8, right: 382, top: 144, bottom: 188 };
  const cards = [mainline, { left: 10, right: 189, top: 62, bottom: 136 },
    { left: 242, right: 286, top: 8, bottom: 52 }];
  const label = () => ({ offsetWidth: 68, offsetHeight: 20, style: { transform: '' } });
  const me = { el: label(), x: 195, y: 206, me: true, npc: false, mob: false };
  const npc = { el: label(), x: 214, y: 244, me: false, npc: true, mob: false };
  const close = (limit: number) => render([me, npc], { l: 170, r: 220, t: 206, b: 266 }, cards,
    limit, mainline, stackPlateY, clearMainlineY, clearHudY, { innerWidth: 390, innerHeight: 500 });
  close(500);
  ok(me.el.style.transform.includes('195px,212px'), '保留「你」先避让主线的结果');
  ok(npc.el.style.transform.includes('214px,290px'), '上方被占，脚下仍能显示整行');
  close(280);
  eq(npc.el.style.transform, 'translate(-110%,-110%)', '脚下空间被快捷栏占用');
});

report('WS-FND-891');
