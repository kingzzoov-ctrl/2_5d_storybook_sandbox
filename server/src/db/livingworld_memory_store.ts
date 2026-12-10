/**
 * 活态世界存储的内存参考实现。
 *
 * 为什么有它:估值与托管(`quests/`)、活态 NPC(`npc/`)两条车道的单测需要一个真存储,
 * 而 SQLite 实现在第三条车道(`db/`)里并行开发。这一份定义的是**语义**:
 * SQLite 实现必须与它逐行为一致(`tests/WS-FND-211` 的一致性套件对两者跑同一组断言),
 * 谁和它不一致,谁就是错的。
 *
 * 约束(与接口注释一致):
 *  - 全部同步;`atomic` 回调里不许 await,不许嵌套(嵌套抛 `NESTED_ATOMIC`)。
 *  - `atomic` 的回滚靠入口处的整体快照:测试用的数据量小,换来的是回滚语义一眼可证。
 *  - 一切读出的行都是副本,调用方改它不会改到存储里的数据。
 *  - 库存行不要求 NPC 行存在:开局物资分配可能先于 NPC 落库;归档时才要求库存为空。
 *  - 一切列表按主键字典序(或接口注明的时间序)返回,不依赖插入顺序。
 */

import type {
  ChronicleRow,
  DynamicQuestStats,
  LivingWorldStore,
  NpcGenealogyRow,
  NpcRelationRow,
  NpcRow,
  NpcStage,
  QuestEscrowRow,
  QuestRow,
  QuestStatus,
} from '../npc/livingworld_types.ts';

interface State {
  npcs: Map<string, NpcRow>;
  /** npcId → (itemId → 件数);只存件数 > 0 的叠,空了就删。 */
  stock: Map<string, Map<number, number>>;
  relations: Map<string, NpcRelationRow>;
  quests: Map<string, QuestRow>;
  escrows: Map<string, QuestEscrowRow>;
  chronicle: Map<string, ChronicleRow>;
  genealogy: Map<string, NpcGenealogyRow>;
}

function emptyState(): State {
  return {
    npcs: new Map(),
    stock: new Map(),
    relations: new Map(),
    quests: new Map(),
    escrows: new Map(),
    chronicle: new Map(),
    genealogy: new Map(),
  };
}

/** 字符串字典序比较。不用 `localeCompare`:它随运行环境的区域设置变,会破坏确定性。 */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function copy<T>(v: T): T {
  return structuredClone(v);
}

function relKey(npcId: string, targetId: string): string {
  return JSON.stringify([npcId, targetId]);
}

export function createMemoryLivingWorldStore(): LivingWorldStore {
  let st = emptyState();
  let inAtomic = false;

  return {
    atomic<T>(fn: () => T): T {
      if (inAtomic) throw new Error('NESTED_ATOMIC');
      inAtomic = true;
      const snapshot = structuredClone(st);
      try {
        return fn();
      } catch (e) {
        st = snapshot;
        throw e;
      } finally {
        inAtomic = false;
      }
    },

    /* ── NPC ── */
    upsertNpc(row: NpcRow): void {
      st.npcs.set(row.npcId, copy(row));
    },
    getNpc(npcId: string): NpcRow | null {
      const r = st.npcs.get(npcId);
      return r === undefined ? null : copy(r);
    },
    listNpcs(roomId: string, stage?: NpcStage): NpcRow[] {
      return [...st.npcs.values()]
        .filter((r) => r.roomId === roomId && (stage === undefined || r.stage === stage))
        .sort((a, b) => cmpStr(a.npcId, b.npcId))
        .map((r) => copy(r));
    },

    /* ── NPC 库存 ── */
    npcItems(npcId: string) {
      const m = st.stock.get(npcId);
      if (m === undefined) return [];
      return [...m.entries()]
        .filter(([, count]) => count > 0)
        .sort((a, b) => a[0] - b[0])
        .map(([itemId, count]) => ({ itemId, count }));
    },
    adjustNpcItem(npcId: string, itemId: number, delta: number): number {
      if (!Number.isInteger(delta) || delta === 0) throw new Error('BAD_DELTA');
      const m = st.stock.get(npcId) ?? new Map<number, number>();
      const next = (m.get(itemId) ?? 0) + delta;
      if (next < 0) throw new Error('INSUFFICIENT_STOCK');
      if (next === 0) m.delete(itemId);
      else m.set(itemId, next);
      if (m.size === 0) st.stock.delete(npcId);
      else st.stock.set(npcId, m);
      return next;
    },

    /* ── 关系 ── */
    upsertRelation(row: NpcRelationRow): void {
      st.relations.set(relKey(row.npcId, row.targetId), copy(row));
    },
    getRelation(npcId: string, targetId: string): NpcRelationRow | null {
      const r = st.relations.get(relKey(npcId, targetId));
      return r === undefined ? null : copy(r);
    },

    /* ── 任务 ── */
    upsertQuest(row: QuestRow): void {
      st.quests.set(row.questId, copy(row));
    },
    getQuest(questId: string): QuestRow | null {
      const r = st.quests.get(questId);
      return r === undefined ? null : copy(r);
    },
    listQuests(roomId: string, status?: QuestStatus): QuestRow[] {
      return [...st.quests.values()]
        .filter((r) => r.roomId === roomId && (status === undefined || r.status === status))
        .sort((a, b) => cmpStr(a.questId, b.questId))
        .map((r) => copy(r));
    },
    /* 口径与 `listQuests(roomId)` 全读后现算逐位相同(见类型文件里的注释);这里直接遍历 Map,不拷贝行。 */
    dynamicQuestStats(roomId: string, idPrefix: string): DynamicQuestStats {
      let dynamicCount = 0;
      let dynamicLastExpiresAt: number | null = null;
      let maxSeq = 0;
      for (const r of st.quests.values()) {
        if (r.roomId !== roomId) continue;
        if (r.sourceType === 'NPC_DYNAMIC') {
          dynamicCount += 1;
          if (r.expiresAt !== null && (dynamicLastExpiresAt === null || r.expiresAt > dynamicLastExpiresAt)) {
            dynamicLastExpiresAt = r.expiresAt;
          }
        }
        if (!r.questId.startsWith(idPrefix)) continue;
        const tail = r.questId.slice(idPrefix.length);
        if (!/^\d+$/.test(tail)) continue;
        const n = Number(tail);
        if (Number.isSafeInteger(n) && n > maxSeq) maxSeq = n;
      }
      return { dynamicCount, dynamicLastExpiresAt, maxSeq };
    },

    /* ── 托管 ── */
    putEscrow(row: QuestEscrowRow): void {
      for (const e of st.escrows.values()) {
        if (e.escrowId === row.escrowId || e.questId === row.questId) throw new Error('ESCROW_EXISTS');
      }
      st.escrows.set(row.escrowId, copy(row));
    },
    getEscrowByQuest(questId: string): QuestEscrowRow | null {
      for (const e of st.escrows.values()) {
        if (e.questId === questId) return copy(e);
      }
      return null;
    },
    deleteEscrow(escrowId: string): void {
      if (!st.escrows.delete(escrowId)) throw new Error('ESCROW_NOT_FOUND');
    },

    /* ── 史册 ── */
    appendChronicle(row: ChronicleRow): void {
      if (st.chronicle.has(row.eventId)) throw new Error('CHRONICLE_EXISTS');
      st.chronicle.set(row.eventId, copy(row));
    },
    listChronicle(roomId: string, limit: number): ChronicleRow[] {
      return [...st.chronicle.values()]
        .filter((r) => r.roomId === roomId)
        .sort((a, b) => (b.createdAt - a.createdAt) || cmpStr(b.eventId, a.eventId))
        .slice(0, Math.max(0, Math.trunc(limit)))
        .map((r) => copy(r));
    },

    /* ── 冷归档:先把四个拒绝条件全查完再动手,所以单独调用也不会留下半截状态 ── */
    archiveNpc(row: NpcGenealogyRow): void {
      if (st.genealogy.has(row.npcId)) throw new Error('ALREADY_ARCHIVED');
      if (!st.npcs.has(row.npcId)) throw new Error('NPC_NOT_FOUND');
      if ((st.stock.get(row.npcId)?.size ?? 0) > 0) throw new Error('INVENTORY_NOT_EMPTY');
      for (const e of st.escrows.values()) {
        if (e.npcId === row.npcId) throw new Error('ESCROW_OUTSTANDING');
      }
      st.genealogy.set(row.npcId, copy(row));
      st.npcs.delete(row.npcId);
    },
    getGenealogy(npcId: string): NpcGenealogyRow | null {
      const r = st.genealogy.get(npcId);
      return r === undefined ? null : copy(r);
    },
    listGenealogy(roomId: string, limit: number): NpcGenealogyRow[] {
      return [...st.genealogy.values()]
        .filter((r) => r.roomId === roomId)
        .sort((a, b) => (b.archivedAt - a.archivedAt) || cmpStr(b.npcId, a.npcId))
        .slice(0, Math.max(0, Math.trunc(limit)))
        .map((r) => copy(r));
    },
  };
}
