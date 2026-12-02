/**
 * WS-FND-267 · 悬赏泵:把「提案器 + 板端口 + 到期清理」装成一个挂在世界 tick 上的服务。
 *
 * ## 为什么泵自己用墙钟节流
 * `WorldSim.tick()` 每个快帧调一次 `tick()`,但到期清理(30 秒)与提案(120 秒)都远慢于快帧。
 * 泵每次只做一次 `nowMs()` 与两次比较,挂在每帧里没有成本,也不依赖「慢帧」这个概念;
 * 到期语义靠持久化的绝对毫秒 `expiresAt` 加墙钟,不靠任何内存计时器,所以进程重启不丢。
 *
 * ## 为什么到期扫描首拍必跑
 * `lastExpireMs` / `lastProposeMs` 初值是 `-Infinity`:新实例(重启后)的第一次 `tick()` 立即扫一遍到期、
 * 并允许发布一张。若初值取「现在」,重启后要空等一个周期,期间已过期的单还挂在板上、托管还锁着。
 *
 * ## 为什么失败不冒泡
 * 泵跑在世界 tick 里,库故障(磁盘满 / 只读 / 锁)若冒泡会拖垮整个世界帧。每一步各自 try/catch,
 * 失败只记 `stats.errors` 与 `lastError`,并且**照常推进** `lastXxxMs`:故障期间是「每个周期试一次」的自然退避,
 * 不会每帧砸库。`console.warn` 只在第 1 次与每 20 次打一条,免得刷屏。居民 tick 另有自己的兜底,两边互不牵连。
 *
 * ## 时钟口径
 * 时钟只能从 `nowMs` 参数来(装配处注入墙钟口径),代码里不许出现 `Date.now()` / `Math.random()`:
 * 居民内核自己数的 `clockMs` 重启归零,拿它当悬赏时钟会让已发布悬赏的 `expiresAt` 变成「遥远的未来」永不过期。
 *
 * ## 不嵌套 atomic
 * 泵放在居民 `tick` 的后面一行调用:居民 `tick` 是同步函数,返回后才轮到泵,不会落进居民的 `store.atomic`,
 * 不会触发 `NESTED_ATOMIC`;泵自己的两次写入(到期退款、发布)也各自只开一层。
 *
 * ## `orphaned`
 * `ExpireResult.orphaned` 非空是数据异常(托管不见了,只能关单、没有东西可退),泵 `console.warn` 一次并累计,不静默。
 */
import type { BountyHostPort } from '../npc/bounty_port.ts';
import type { LivingWorldStore } from '../npc/livingworld_types.ts';
import { createBountyBoard } from './bounty_board.ts';
import { MIN_POST_GAP_MS, proposeOne } from './bounty_proposer.ts';
import { expireDue } from './dynamic_quest.ts';

/** 到期清理的最短间隔(毫秒,墙钟口径)。 */
export const EXPIRE_EVERY_MS = 30_000;
/** 故障告警的节流:第 1 次与之后每 20 次打一条 `console.warn`。 */
const PUMP_WARN_EVERY = 20;

export interface BountyPumpStats {
  /** 累计成功发布的悬赏数。 */
  posted: number;
  /** 累计到期并已退款的悬赏数。 */
  expired: number;
  /** 累计「托管丢失、只能关单」的悬赏数(数据异常)。 */
  orphaned: number;
  /** 累计被隔离的异常次数。 */
  errors: number;
  lastError: string | null;
  /** 提案器没发出单的原因计数(`ROOM_FULL` / `GAP` / `NO_ISSUER` / `NO_CANDIDATE` / `ALL_REJECTED`)。 */
  skipped: Record<string, number>;
}

/** `WorldSim.attachBounty` 吃的就是它(结构上满足 `world_sim.ts` 里的 `BountyHook`)。 */
export interface BountyService {
  readonly host: BountyHostPort;
  tick(): void;
  stats(): BountyPumpStats;
}

export function createBountyService(
  store: LivingWorldStore, roomId: string, seed: number, nowMs: () => number,
): BountyService {
  const clock = (): number => Math.trunc(nowMs());
  const stats: BountyPumpStats = { posted: 0, expired: 0, orphaned: 0, errors: 0, lastError: null, skipped: {} };
  let lastExpireMs = Number.NEGATIVE_INFINITY;
  let lastProposeMs = Number.NEGATIVE_INFINITY;

  const fail = (where: string, e: unknown): void => {
    stats.errors += 1;
    stats.lastError = `${where}:${e instanceof Error ? e.message : String(e)}`;
    if (stats.errors === 1 || stats.errors % PUMP_WARN_EVERY === 0) {
      console.warn(`[bounty] ${stats.lastError}(累计 ${stats.errors} 次;悬赏泵下个周期再试,不影响居民 tick)`);
    }
  };

  return {
    host: { board: createBountyBoard(store, roomId), nowMs: clock },
    tick(): void {
      const now = clock();
      if (now - lastExpireMs >= EXPIRE_EVERY_MS) {
        lastExpireMs = now;
        try {
          const r = expireDue(store, roomId, now);
          stats.expired += r.refunded.length;
          if (r.orphaned.length > 0) {
            stats.orphaned += r.orphaned.length;
            console.warn(`[bounty] 托管丢失、只能关单的任务:${r.orphaned.join(',')}(数据异常,需人工对账)`);
          }
        } catch (e) {
          fail('expireDue', e);
        }
      }
      if (now - lastProposeMs >= MIN_POST_GAP_MS) {
        lastProposeMs = now;
        try {
          const out = proposeOne(store, roomId, seed, now);
          if (out.posted) stats.posted += 1;
          else stats.skipped[out.skipped] = (stats.skipped[out.skipped] ?? 0) + 1;
        } catch (e) {
          fail('proposeOne', e);
        }
      }
    },
    stats: () => ({ ...stats, skipped: { ...stats.skipped } }),
  };
}
