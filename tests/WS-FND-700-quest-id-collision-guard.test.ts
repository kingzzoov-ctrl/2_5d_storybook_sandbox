/**
 * WS-FND-700:`nextQuestId` 的撞号闸(D3,用户 2026-12-12 裁决)。
 *
 * 为什么存在:动态任务序号的最大值来自存储层的持久计数(`db/quest_counters.ts`)。计数万一偏低
 * (手改库、迁移回滚后重放……),候选 id 会撞上一条历史任务,而 `upsertQuest` 是整行覆盖 ⇒ 历史任务被静默吃掉。
 * 所以 `nextQuestId` 算出候选后要做一次主键存在性核对,已存在就回到全扫重算(最大序号 + 1)。
 *
 * 判据:
 *  1 正常路径:计数正确 ⇒ 只多一次 `getQuest`,不触发 `listQuests`(读路径不能重新随行数线性)
 *  2 撞号路径:计数偏低(压到 0 / 只低 1)⇒ 回到全扫,返回值不在库里,且恰好一次 `listQuests`
 *  3 全扫口径:数值最大值而非字典序;前缀不符、非纯十进制、超出安全整数的尾巴都不计
 *  4 端到端:计数一直偏低时连发 20 张单,没有任何一条历史行被覆盖
 *  5 计数偏高:只会跳号,不会撞号,也不触发全扫
 *
 * 制造「计数偏低」的办法:用 Proxy 包住内存 store,改写 `dynamicQuestStats` 返回的 `maxSeq`;其余方法原样转发并记次数。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { LivingWorldStore, QuestRow } from '../server/src/npc/livingworld_types.ts';
import { nextQuestId, questIdPrefix } from '../server/src/quests/dynamic_quest.ts';

const ROOM = 'r1';
const OTHER = 'r2';
const PREFIX = questIdPrefix(ROOM);
/* 序号宽度不在本文件写死:从空房间的第一个 id 反推,宽度变了不会在这里误红。 */
const WIDTH = nextQuestId(createMemoryLivingWorldStore(), ROOM).length - PREFIX.length;
const idOf = (n: number): string => `${PREFIX}${String(n).padStart(WIDTH, '0')}`;

function quest(questId: string, roomId: string, marker: number): QuestRow {
  return {
    questId, roomId, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER',
    issuerNpcId: 'npc_a', issuerLevel: 20, minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0,
    maxRewardTier: 1, status: 'POSTED', objectives: [], rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] },
    acceptedBy: null, progress: {}, expiresAt: marker,
  };
}

/** 往内存 store 里放 `seqs` 对应的任务行;`marker` 写进 expiresAt,用来证明「这一行没被覆盖」。 */
function seed(store: LivingWorldStore, roomId: string, ids: string[]): void {
  ids.forEach((qid, i) => store.upsertQuest(quest(qid, roomId, 1000 + i)));
}

interface Spy {
  store: LivingWorldStore;
  calls: string[];
}

/** `fake` 非空时改写 `dynamicQuestStats` 的 `maxSeq`(参数是真值);其余方法照转发并记名字。 */
function spied(inner: LivingWorldStore, fake: ((real: number) => number) | null): Spy {
  const calls: string[] = [];
  const store = new Proxy(inner, {
    get(target, key) {
      const v = Reflect.get(target, key) as unknown;
      if (typeof key !== 'string' || typeof v !== 'function') return v;
      return (...args: unknown[]): unknown => {
        calls.push(key);
        const out = (v as (...a: unknown[]) => unknown).apply(target, args);
        if (key === 'dynamicQuestStats' && fake !== null) {
          const real = (out as { maxSeq: number }).maxSeq;
          return { ...(out as object), maxSeq: fake(real) };
        }
        return out;
      };
    },
  }) as LivingWorldStore;
  return { store, calls };
}

const count = (calls: string[], name: string): number => calls.filter((c) => c === name).length;

test('FND700-1 计数正确 ⇒ 只多一次 getQuest,不触发 listQuests(读路径不随行数线性)', () => {
  const inner = createMemoryLivingWorldStore();
  seed(inner, ROOM, [1, 2, 3, 4, 5].map(idOf));
  seed(inner, OTHER, [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${questIdPrefix(OTHER)}${String(n).padStart(WIDTH, '0')}`));
  const { store, calls } = spied(inner, null);
  eq(nextQuestId(store, ROOM), idOf(6), '别的房间的行不计入本房间序号');
  eq(count(calls, 'dynamicQuestStats'), 1, '聚合读一次');
  eq(count(calls, 'getQuest'), 1, '存在性核对恰好一次');
  eq(count(calls, 'listQuests'), 0, '正常路径不许全扫');
});

test('FND700-1b 空房间 ⇒ 第一个 id,仍是一次聚合读 + 一次核对', () => {
  const { store, calls } = spied(createMemoryLivingWorldStore(), null);
  eq(nextQuestId(store, ROOM), idOf(1), '空房间从 1 开始');
  eq(count(calls, 'getQuest'), 1, '核对一次');
  eq(count(calls, 'listQuests'), 0, '不全扫');
});

test('FND700-2 计数偏低(压到 0 / 只低 1)⇒ 回到全扫,返回的 id 不在库里', () => {
  const fakes: Array<[string, (real: number) => number]> = [
    ['压到 0', () => 0],
    ['只低 1', (real) => real - 1],
  ];
  for (const [label, fake] of fakes) {
    const inner = createMemoryLivingWorldStore();
    seed(inner, ROOM, [1, 2, 3, 4, 5].map(idOf));
    const { store, calls } = spied(inner, fake);
    const got = nextQuestId(store, ROOM);
    eq(got, idOf(6), `${label}:全扫后应是最大序号 + 1`);
    eq(inner.getQuest(got), null, `${label}:返回的 id 不许是库里已有的`);
    eq(count(calls, 'listQuests'), 1, `${label}:撞号只全扫一次`);
    eq(count(calls, 'getQuest'), 1, `${label}:核对只做一次(全扫后的结果不再核对)`);
  }
});

test('FND700-3 全扫口径:数值最大值、前缀 / 纯十进制 / 安全整数', () => {
  const inner = createMemoryLivingWorldStore();
  const dirty = [`${PREFIX}abc`, `${PREFIX}1e3`, `${PREFIX}99999999999999999999`, `${PREFIX}9007199254740992`, `${PREFIX}`];
  /* 同房间、同长度前缀、首字符不同、尾巴是大数字(99):全扫必须靠「前缀开头」把它挡在外面,
     否则序号会被它顶到 99(变异 M5:全扫不要求前缀开头)。 */
  const foreign = `x${PREFIX.slice(1)}${String(99).padStart(WIDTH, '0')}`;
  /* 零填充更长的序号 20(数值 20,是真正的最大值):按字符串序它排在 1、2、9、10 的前面,
     所以「取字符串序 / 插入序最后一行」(变异 M8)得不到它,只有「取数值最大值」才得到 21。
     它放在插入顺序的第一个,两种顺序下最后一行都是别的行。 */
  const longPadded = `${PREFIX}${String(20).padStart(WIDTH + 6, '0')}`;
  /* 聚合被假成 0 ⇒ 候选是序号 1;必须让 1 真的在库里,撞号闸才会触发、才会走到全扫口径。
     (候选落在空洞里不撞号,返回它不覆盖任何历史行,那是 FND700-3b 的事。) */
  seed(inner, ROOM, [longPadded].concat([1, 2, 10, 9].map(idOf), dirty, [foreign]));
  const { store } = spied(inner, () => 0);
  eq(nextQuestId(store, ROOM), idOf(21), '数值最大值 + 1(20 + 1),脏尾巴与别的前缀一概不计');
});

test('FND700-3b 候选落在序号空洞里 ⇒ 不撞号、不全扫,返回它不覆盖任何历史行', () => {
  const inner = createMemoryLivingWorldStore();
  seed(inner, ROOM, [2, 3].map(idOf));
  const { store, calls } = spied(inner, () => 0);
  const got = nextQuestId(store, ROOM);
  eq(got, idOf(1), '聚合假成 0 ⇒ 候选序号 1,正好落在空洞里');
  eq(inner.getQuest(got), null, '空洞里没有历史行,返回它不覆盖任何东西');
  eq(count(calls, 'listQuests'), 0, '没撞号就不全扫');
  eq(inner.listQuests(ROOM).length, 2, '历史行一条没动');
});

test('FND700-4 计数一直偏低时连发 20 张单,没有任何历史行被覆盖', () => {
  const inner = createMemoryLivingWorldStore();
  const history = [1, 2, 3].map(idOf);
  seed(inner, ROOM, history);
  const { store } = spied(inner, () => 0);
  const issued: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    const qid = nextQuestId(store, ROOM);
    ok(inner.getQuest(qid) === null, `第 ${i + 1} 张:id ${qid} 不许已在库里`);
    inner.upsertQuest(quest(qid, ROOM, 5000 + i));
    issued.push(qid);
  }
  eq(new Set(issued).size, 20, '20 个新 id 互不相同');
  eq(inner.listQuests(ROOM).length, 23, '3 条历史 + 20 条新单,一条都没少');
  history.forEach((qid, i) => {
    eq(inner.getQuest(qid)?.expiresAt, 1000 + i, `历史行 ${qid} 的内容没被覆盖`);
  });
});

test('FND700-5 计数偏高:只会跳号,不会撞号,也不触发全扫', () => {
  const inner = createMemoryLivingWorldStore();
  seed(inner, ROOM, [1, 2, 3].map(idOf));
  const { store, calls } = spied(inner, (real) => real + 5);
  const got = nextQuestId(store, ROOM);
  eq(got, idOf(9), '偏高 5 ⇒ 跳到 9');
  eq(inner.getQuest(got), null, '跳号不撞号');
  eq(count(calls, 'listQuests'), 0, '没撞号就不全扫');
});

report('WS-FND-700');
