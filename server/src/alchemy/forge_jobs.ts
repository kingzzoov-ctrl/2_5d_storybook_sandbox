/**
 * 炼金「未知路线」的在炉 job 账本(纯逻辑)。
 *
 * ## 为什么需要它
 *
 * 动作处理器是**同步**的(`net/actions/types.ts` 的 `ActionHandler`),而未知路线要等 LLM。
 * 已定的办法是「不预扣料、结算时原子扣料」:提交只登记 job,后台 promise 完成后把结果
 * 放进**按玩家**的内存邮箱,玩家发 `collect` 时同步取走。本文件只管账本这一层:
 *   · 每人同时最多 1 个在炉 job;
 *   · 全局并发上限;
 *   · 超过 `timeoutMs` 仍未完成按失败处理;
 *   · 邮箱按 `actorId` 记,与会话无关 ⇒ 玩家离线再回来仍能取。
 *
 * ## 不读时钟、不读随机数
 *
 * 所有时间由调用方以毫秒传入(`atMs` / `nowMs`),jobId 由内部计数器派生 ⇒ 判据可确定性驱动。
 * 扣料 / 发货不在这里:那是动作层在 `collect` 时对每条取出的结果做的事。
 *
 * ## 超时是「惰性」判的
 *
 * 账本没有定时器:每次 `submit` / `collect` / `resolve` 进来时,按调用方给的时刻把已满
 * `timeoutMs` 的在炉 job 转成失败结果放进邮箱。因此 `brewingCount()` 在没有任何调用
 * 触碰账本之前,可能仍把「已过期但还没被发现」的 job 计在内;任何提交 / 取回都会先清它们,
 * 所以炉位不会被一个永不返回的后台 promise 永久占住。
 */

import { fnv1a32, type AlchemyService } from './index.ts';
import type { RecipeStore } from './cache.ts';
import { recipeHash } from '../../../shared/types/alchemy.ts';

/** 一个 job 从提交起最长等多久(毫秒);与客户端 80 次 × 1500ms 的轮询窗口对齐。 */
export const FORGE_JOB_TIMEOUT_MS = 120_000;

/** 拿不到合格结果时给玩家的固定话(G73)。候选校验信息可能带上游返回的任意字段名,日志与下行均只用固定文字。 */
export const FORGE_NO_RESULT_MESSAGE = '这次没炼出合格的结果,材料没动,请稍后再试';

/** 全局同时在炉的 job 上限。 */
export const FORGE_MAX_CONCURRENT = 8;

/** 提交一个 job 的入参。 */
export interface ForgeJobRequest {
  actorId: string;
  /** 投入的材料 id(2~4 件,同 id 重复表示多件)。 */
  itemIds: readonly number[];
  /** 提交时刻(毫秒,调用方给)。 */
  atMs: number;
  /** 不透明备注,账本原样带回(动作层用它记订单预占键,失败时据此释放)。 */
  ref?: string | null;
}

export type ForgeJobSubmitResult =
  | { ok: true; jobId: string }
  | { ok: false; reason: string };

/** 后台 promise 的结局。成功带产物 id / 名与是否首发现;失败只带中文原因。 */
export type ForgeJobOutcome =
  | { ok: true; itemId: number; itemName: string; firstDiscovery: boolean }
  | { ok: false; message: string };

/** `collect` 取走的一条结果。`ref` 是提交时留的不透明备注,原样带回。 */
export interface ForgeJobSettled {
  jobId: string;
  itemIds: readonly number[];
  ref: string | null;
  outcome: ForgeJobOutcome;
}

export type ForgePhase = 'idle' | 'brewing' | 'done';

export interface ForgeCollectResult {
  phase: ForgePhase;
  results: ForgeJobSettled[];
}

export interface ForgeJobBook {
  /** 登记一个 job;已有在炉 job 或全局满 ⇒ `ok:false` 且 reason 含「炉子正忙」。 */
  submit(req: ForgeJobRequest): ForgeJobSubmitResult;
  /** 后台完成后交结果;未知 / 已超时 / 已结算的 jobId 一律忽略。 */
  resolve(jobId: string, outcome: ForgeJobOutcome, atMs: number): void;
  /** 取走该玩家邮箱里的全部结果;顺带把超时的在炉 job 转成失败结果。 */
  collect(actorId: string, nowMs: number): ForgeCollectResult;
  /** 当前全局在炉数(判据与监控用)。 */
  brewingCount(): number;
}

export interface ForgeJobBookOptions {
  maxConcurrent?: number;
  timeoutMs?: number;
}

/** 超时失败的玩家可见原因。 */
const TIMEOUT_MESSAGE = '炼制超时,炉灵没能在时限内给出结果';

interface BrewingJob {
  jobId: string;
  actorId: string;
  itemIds: readonly number[];
  atMs: number;
  ref: string | null;
}

export function createForgeJobBook(opts: ForgeJobBookOptions = {}): ForgeJobBook {
  const maxConcurrent = opts.maxConcurrent ?? FORGE_MAX_CONCURRENT;
  const timeoutMs = opts.timeoutMs ?? FORGE_JOB_TIMEOUT_MS;

  /** 在炉中的 job(按提交先后插入,Map 保序)。 */
  const brewing = new Map<string, BrewingJob>();
  /** 每人至多一个在炉 job:actorId → jobId。 */
  const brewingOf = new Map<string, string>();
  /** 待取邮箱:actorId → 已完成结果(完成先后)。 */
  const mailbox = new Map<string, ForgeJobSettled[]>();
  let seq = 0;

  const isExpired = (job: BrewingJob, nowMs: number): boolean => nowMs - job.atMs >= timeoutMs;

  const deliver = (job: BrewingJob, outcome: ForgeJobOutcome): void => {
    brewing.delete(job.jobId);
    if (brewingOf.get(job.actorId) === job.jobId) brewingOf.delete(job.actorId);
    let box = mailbox.get(job.actorId);
    if (box === undefined) {
      box = [];
      mailbox.set(job.actorId, box);
    }
    box.push({ jobId: job.jobId, itemIds: job.itemIds, ref: job.ref, outcome });
  };

  /** 把所有已满期限的在炉 job 转成超时失败(按提交先后)。 */
  const expireDue = (nowMs: number): void => {
    for (const job of [...brewing.values()]) {
      if (isExpired(job, nowMs)) deliver(job, { ok: false, message: TIMEOUT_MESSAGE });
    }
  };

  return {
    submit(req) {
      expireDue(req.atMs);
      if (brewingOf.has(req.actorId)) {
        return { ok: false, reason: '炉子正忙:你上一炉还在炼,先等它出炉(取回后再投)' };
      }
      if (brewing.size >= maxConcurrent) {
        return { ok: false, reason: '炉子正忙:全服的炼金炉位都占满了,稍后再试' };
      }
      seq += 1;
      const jobId = `forge-${seq}`;
      brewing.set(jobId, {
        jobId,
        actorId: req.actorId,
        itemIds: req.itemIds.slice(),
        atMs: req.atMs,
        ref: req.ref ?? null,
      });
      brewingOf.set(req.actorId, jobId);
      return { ok: true, jobId };
    },

    resolve(jobId, outcome, atMs) {
      expireDue(atMs);
      const job = brewing.get(jobId);
      /* 未知 / 已超时转走 / 已结算 ⇒ 不在在炉表里 ⇒ 忽略(第一次为准)。 */
      if (job === undefined) return;
      deliver(job, outcome);
    },

    collect(actorId, nowMs) {
      expireDue(nowMs);
      const results = mailbox.get(actorId) ?? [];
      mailbox.delete(actorId);
      if (results.length > 0) return { phase: 'done', results };
      return { phase: brewingOf.has(actorId) ? 'brewing' : 'idle', results: [] };
    },

    brewingCount() {
      return brewing.size;
    },
  };
}

/* ══════════════════════════════════════════════════════════════
 * 路线端口:已知 / 未知两条路线的世界侧装配
 * ══════════════════════════════════════════════════════════════ */

/**
 * 炼出来的奇物在内容表里没有 id。按配方哈希派生一个稳定的数字 id,落在内容表之外的高段,
 * 于是「同一材料组合永远同一件」在库存账上也成立(`forgeAlchemy` 的 -1 占位让所有奇物同 id,
 * 库存里分不出谁是谁)。
 *
 * ⚠️ 取值空间 31 位(留在 int32 内,免得过线后被定宽字段截断)。不同配方撞同一 id 的概率随
 * 配方数按生日问题增长;要彻底避免就得把 id 分配落进 `alchemy_recipe` 表(那是配方库一侧的事)。
 */
export const FORGED_ITEM_ID_BASE = 10_000_000;
const FORGED_ITEM_ID_SPAN = 1_000_000_000;

export function forgedItemIdOf(hash: string): number {
  return FORGED_ITEM_ID_BASE + (fnv1a32(hash) % FORGED_ITEM_ID_SPAN);
}

/**
 * 路线端口的形状。它在结构上就是 `net/actions/types.ts` 的 `AlchemyForgePort`:
 * 动作层靠结构类型接它,不 import 本目录(免得凭空多一条 net → alchemy 依赖边)。
 */
export interface ForgeRoute {
  /** 已知路线:配方库里这组材料已有配方 ⇒ 稳定的产物 id / 名 / 累计合成数;否则 `null`。只读,不计数。 */
  lookupKnown(itemIds: readonly number[]): { itemId: number; itemName: string; craftCount: number } | null;
  /** 已知路线发货成功后记一次合成,返回累加后的 `craft_count`。 */
  recordKnownCraft(itemIds: readonly number[]): number;
  /** 未知路线:先同步过门禁,再登记在炉 job 并在后台调 LLM。 */
  submitDiscovery(req: {
    actorId: string;
    playerName: string;
    itemIds: readonly number[];
    ref: string | null;
  }): { ok: true; jobId: string } | { ok: false; reason: string };
  /** 同步取走该玩家的已完结 job(取走即清);顺带把超时的在炉 job 转成失败。 */
  collect(actorId: string): ForgeCollectResult;
  /**
   * 材料的显示名(WS-FND-253,可选):内容表物品给原名,炼出来的奇物给真名;认不出 ⇒ `undefined`。
   * 动作层的缺料提示靠它说出奇物名字;服务没有 `materialInfo`(手搓桩)时恒 `undefined`,不抛。
   */
  itemNameOf?(itemId: number): string | undefined;
  /**
   * `itemNameOf` 的批量版(WS-FND-275,可选):一批 id 一次取名,返回「认得的 id → 名字」,认不出的不在结果里;重复 id 只出现一次,空批 ⇒ 空表。
   * 与「对批里每个 id 各调一次 `itemNameOf`」逐项相等,但奇物那一半整批只扫一次配方库(逐件是 N 次)。
   * 背包下行补发奇物名字走它(`net/room.ts` 的 `inventoryOf`);服务既没有 `materialInfos` 也没有 `materialInfo`(手搓桩)时恒空表,不抛。
   */
  itemNamesOf?(itemIds: readonly number[]): Map<number, string>;
}

/** sealed 已无后台配方写者；cutoff 仍有在途结果未知，不再发布到邮箱。 */
export type ForgeDiscoveryState = 'open' | 'draining' | 'sealed' | 'cutoff';

export interface ForgeRouteDeps {
  /**
   * 当前炼金服务。每次调用现取:世界换装(测试 / 生产注入)后立即生效。
   * `materialInfo` 缺省 ⇒ 路由的 `itemNameOf` 恒 `undefined`;`materialInfos` 缺省 ⇒ 路由的 `itemNamesOf` 退回逐件问 `materialInfo`(手搓桩只带单件口时与修前一致)。
   */
  service(): Pick<AlchemyService, 'forge' | 'preview'> & Partial<Pick<AlchemyService, 'materialInfo' | 'materialInfos'>> & {
    discoveryState?(): ForgeDiscoveryState;
  };
  /** 配方库读口;`null` = 世界没拿到配方库 ⇒ 没有「已知路线」,一律走异步。 */
  store(): RecipeStore | null;
  book: ForgeJobBook;
  /** 当前时刻(毫秒)。由世界用自己的帧计数换算,本文件不读系统时钟。 */
  nowMs(): number;
}

export function createForgeRoute(deps: ForgeRouteDeps): ForgeRoute {
  /**
   * 这组材料在配方库里的键。与 `forge()` 内部同一口径:先过门禁、取 `gate.materialIds`
   * (露水已剥离)再哈希 ⇒ 查库用的键与 `forge()` 入库用的键是同一个,不会各算各的。
   */
  const hashOf = (itemIds: readonly number[]): string | null => {
    const gate = deps.service().preview(itemIds);
    return gate.pass ? recipeHash(gate.materialIds) : null;
  };

  return {
    lookupKnown(itemIds) {
      const store = deps.store();
      if (store === null) return null;
      const hash = hashOf(itemIds);
      if (hash === null) return null;
      const row = store.get(hash);
      if (row === undefined) return null;
      return { itemId: forgedItemIdOf(hash), itemName: row.item_name, craftCount: row.craft_count };
    },

    recordKnownCraft(itemIds) {
      const store = deps.store();
      const hash = hashOf(itemIds);
      if (store === null || hash === null) return 0;
      store.bumpCount(hash);
      return store.get(hash)?.craft_count ?? 0;
    },

    submitDiscovery(req) {
      const service = deps.service();
      const state = service.discoveryState?.();
      if (state !== undefined && state !== 'open') return { ok: false, reason: '服务器正在停机，暂不登记新的炼金' };
      const gate = service.preview(req.itemIds);
      if (!gate.pass) return { ok: false, reason: gate.message };
      const sub = deps.book.submit({
        actorId: req.actorId,
        itemIds: req.itemIds,
        atMs: deps.nowMs(),
        ref: req.ref,
      });
      if (!sub.ok) return sub;
      const jobId = sub.jobId;
      /* 后台:LLM → 校验重试 → 仍失败才降级 → 入库,全在 `forge()` 里。这里只把结局交回账本。
         首发现 = 这次不是缓存命中(同一配方并发时,单飞的后到者是 `fromCache`,不算首发现)。 */
      void service.forge({ itemIds: req.itemIds, playerName: req.playerName }).then(
        (res) => {
          if (service.discoveryState?.() === 'cutoff') return;
          if (!res.ok && res.stage === 'LLM') console.warn('[alchemy] LLM 未返回合格产物');
          deps.book.resolve(
            jobId,
            res.ok
              ? {
                ok: true,
                itemId: forgedItemIdOf(res.recipeHash),
                itemName: res.row.item_name,
                firstDiscovery: !res.fromCache,
              }
              : { ok: false, message: res.stage === 'LLM' ? FORGE_NO_RESULT_MESSAGE : res.message },
            deps.nowMs(),
          );
        },
        (err: unknown) => {
          if (service.discoveryState?.() === 'cutoff') return;
          const why = err instanceof Error ? err.message : String(err);
          deps.book.resolve(jobId, { ok: false, message: `炼金服务出错:${why}` }, deps.nowMs());
        },
      );
      return { ok: true, jobId };
    },

    collect(actorId) {
      return deps.book.collect(actorId, deps.nowMs());
    },

    itemNameOf(itemId) {
      return deps.service().materialInfo?.(itemId)?.name;
    },

    itemNamesOf(itemIds) {
      const svc = deps.service();
      const out = new Map<number, string>();
      const infos = svc.materialInfos?.(itemIds);
      if (infos !== undefined) {
        for (const [id, info] of infos) out.set(id, info.name);
        return out;
      }
      /* 服务只带单件口(手搓桩)⇒ 逐件问,与修前 `inventoryOf` 的做法逐项相等。 */
      for (const id of new Set(itemIds)) {
        const name = svc.materialInfo?.(id)?.name;
        if (name !== undefined) out.set(id, name);
      }
      return out;
    },
  };
}
