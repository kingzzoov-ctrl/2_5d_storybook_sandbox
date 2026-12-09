/**
 * WS-FND-601 · kid 车道:孩子的台词与「会走动」不矛盾。
 *
 * ## 为什么
 * 孩子由孩子内核带着走(WS-FND-586),玩家会在镇子各处遇到他。`breedChildDef` 的第 1 句曾写
 * 「今天乖乖待在家里,哪儿也不去」,与眼前走动的孩子自相矛盾。
 * 孩子没有差事,`dialogue.ts#talk` 恒给第 0 句(`lineFor(npc, 'available')`),所以第 0 句必须自成一句;
 * `defs.ts` 又要求台词至少 3 条且互不相同。本套件把这三条契约与「第 1 句不再说待在家里」钉在一起。
 *
 * ## 守的是
 * ```text
 *   1  三句、互不相同、均非空白:换几个名字(含长名)都成立
 *   2  不含「哪儿也不去」「乖乖待在家」「待在家里」「不出门」:与会走动的画面不矛盾
 *   3  第 0 句自成一句:`talk()` 对无差事的孩子恒给第 0 句;句内带名字、以「。」结尾、不以连接词起头
 *   4  第 1 句是绘本式的走动句:带名字、含「走」、以「。」结尾
 * ```
 * 没有差事的孩子,三种差事状态下 `talk()` 都落在第 0 句(判据 3 顺带钉住这一点)。孩子的第 1、2 句目前只有 GM 面板的
 * 「兜底脚本台词」列表会读到(`gm_server.ts` 68、`gm_page.ts` 74);玩家搭话、悬赏、差事路径都不会取到它们。
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-601-kid-lines.test.ts`
 */

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { breedChildDef } from '../server/src/npc/breed_driver.ts';
import { talk } from '../server/src/npc/dialogue.ts';
import { activeNpcs, setActiveNpcs } from '../server/src/npc/defs.ts';
import type { BreedChild } from '../server/src/npc/breed_driver.ts';
import type { QuestStatus } from '../server/src/npc/dialogue.ts';

const NAMES = ['小豆', '阿满', '栗子糖', '糯米团团子'];
const childOf = (name: string): BreedChild => ({ npcId: `npc_kid_${name}`, name, home: { x: 151, y: 261 } });

/** 与走动画面矛盾的字样:孩子既然在镇子里走,就不能再说自己哪儿也不去 / 待在家里。 */
const STAY_HOME = ['哪儿也不去', '乖乖待在家', '待在家里', '不出门'];
/** 句首连接词:第 0 句要能独自念出来,不能是「接着上一句」的半句。 */
const CONNECTIVES = ['而且', '还有', '所以', '但是', '可是', '然后', '接着', '于是', '因此'];

test('FND601-1 三句、互不相同、均非空白(换几个名字都成立)', () => {
  for (const name of NAMES) {
    const lines = breedChildDef(childOf(name)).lines;
    eq(lines.length, 3, `${name}:恰三句`);
    eq(new Set(lines).size, 3, `${name}:三句互不相同`);
    ok(lines.every((l) => l.trim() !== ''), `${name}:没有空白句`);
  }
});

test('FND601-2 台词不再说「哪儿也不去 / 待在家里」(与孩子会走动不矛盾)', () => {
  for (const name of NAMES) {
    for (const [i, line] of breedChildDef(childOf(name)).lines.entries()) {
      for (const bad of STAY_HOME) ok(!line.includes(bad), `${name} 第 ${i} 句不含「${bad}」(实得「${line}」)`);
    }
  }
});

test('FND601-3 第 0 句自成一句:talk() 对无差事的孩子恒给它;带名字、句号收尾、不以连接词起头', () => {
  const saved = activeNpcs();
  try {
    for (const name of NAMES) {
      const def = breedChildDef(childOf(name));
      const first = def.lines[0]!;
      setActiveNpcs([...saved, def]);
      const ledgers: Record<string, QuestStatus>[] = [{}, { q: 'accepted' }, { q: 'completed' }];
      for (const quests of ledgers) {
        eq(talk(def.id, { inventory: {}, quests }).line, first, `${name}:无差事 ⇒ talk() 恒给第 0 句`);
      }
      ok(first.includes(name), `${name}:第 0 句带自己的名字(实得「${first}」)`);
      ok(first.endsWith('。'), `${name}:第 0 句以句号收尾`);
      ok(!CONNECTIVES.some((c) => first.startsWith(c)), `${name}:第 0 句不以连接词起头`);
    }
  } finally {
    setActiveNpcs(saved);
  }
});

test('FND601-4 第 1 句是绘本式的走动句:带名字、含「走」、句号收尾', () => {
  for (const name of NAMES) {
    const second = breedChildDef(childOf(name)).lines[1]!;
    ok(second.includes(name), `${name}:第 1 句带名字(实得「${second}」)`);
    ok(second.includes('走'), `${name}:第 1 句写出会走动的画面(实得「${second}」)`);
    ok(second.endsWith('。'), `${name}:第 1 句以句号收尾`);
  }
});

report('WS-FND-601-kid-lines');
