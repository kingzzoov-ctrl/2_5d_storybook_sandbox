/**
 * 床位端口:把一间民居的床位表接成繁衍内核要的 `BreedWorldPort`(契约见 npc_breed.ts)。
 *
 * 端口的生命期 = 一次 `tryBreed` / `retireDue` 调用,所以它不跨调用维护占用表:
 *  - 「已被子代占用的床」由调用方每次从库里现算(在世行的 `state.breed.bed.bedKey`),以 `occupied` 交进来;
 *  - 端口自己只持内存里的 `reserved`,用来保证「同一张床在 `releaseBed` 之前不得被第二次订成」。
 * 端口不回调 store(内核正处在 store 的调用链上),也不读世界;世界事实全部经形参进来。
 *
 * `tryBreed` 传给 `findFreeBed` 的是**居住房间 id**(`NpcRow.roomId`),不是民居 id;
 * 端口按构造时的 `roomId` 比对,不同 ⇒ null。`BedRef.homeRoomId` 才是民居 id,由床位自己带。
 */

import type { BedSpot } from './bed_scan.ts';
import type { BedRef, BreedWorldPort } from './npc_breed.ts';

/** 端口转发给世界侧的三个状态读口;都必须是世界状态的纯函数(不读墙钟、不掷骰)。 */
export interface BedPortHooks {
  isHealthy(npcId: string): boolean;
  isInCombat(npcId: string): boolean;
  lastPlayerInteractionMs(npcId: string): number | null;
}

const slotKey = (bed: BedRef): string => `${bed.homeRoomId}|${bed.bedKey}`;

/**
 * @param roomId   居住房间 id(`NpcRow.roomId`),`findFreeBed` 只认这一个
 * @param spots    这间民居的床位,顺序不限;端口自己按 `bedKey` 字符串升序取第一张空床
 * @param occupied 库里已被子代占用的 `bedKey`
 */
export function createBedPort(
  roomId: string,
  spots: readonly BedSpot[],
  occupied: ReadonlySet<string>,
  hooks: BedPortHooks,
): BreedWorldPort {
  const ordered = [...spots].sort((a, b) => (a.bedKey < b.bedKey ? -1 : a.bedKey > b.bedKey ? 1 : 0));
  const known = new Set(ordered.map(slotKey));
  const reserved = new Set<string>();

  const isFree = (s: BedRef): boolean => {
    if (occupied.has(s.bedKey) || reserved.has(slotKey(s))) return false;
    if (!s.bedKey.endsWith('#0')) return true;
    /* 同格上铺还有在世占用时，改成单床不能腾出一个新名额。 */
    const upperBedKey = s.bedKey.slice(0, -1) + '1';
    return !occupied.has(upperBedKey) || known.has(slotKey({ homeRoomId: s.homeRoomId, bedKey: upperBedKey }));
  };

  return {
    findFreeBed(rid: string): BedRef | null {
      if (rid !== roomId) return null;
      for (const s of ordered) {
        if (isFree(s)) return { homeRoomId: s.homeRoomId, bedKey: s.bedKey };
      }
      return null;
    },
    reserveBed(bed: BedRef): boolean {
      if (!known.has(slotKey(bed)) || !isFree(bed)) return false;
      reserved.add(slotKey(bed));
      return true;
    },
    releaseBed(bed: BedRef): void {
      reserved.delete(slotKey(bed));
    },
    isHealthy: (npcId: string): boolean => hooks.isHealthy(npcId),
    isInCombat: (npcId: string): boolean => hooks.isInCombat(npcId),
    lastPlayerInteractionMs: (npcId: string): number | null => hooks.lastPlayerInteractionMs(npcId),
  };
}
