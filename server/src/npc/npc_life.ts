/**
 * 居民生命周期内核(LIFE-B):寿数、暮年标志、席位更替事务、继任者选择与学徒生成。
 *
 * ## 模型:席位 + 在位者
 * 19 位 OVERWORLD 居民是 19 个**席位**:行(npcId、名字、库存、关系、托管、差事进度、`state.brain`)永不归档,
 * 到寿时换的是「在位者」——`state.life.generation + 1`,等级 / 性格 / 双亲 / 基因换成继任者的。
 * 所以没有遗赠、没有托管转移,也没有 `ESCROW_OUTSTANDING` 否决席位;被卡住的只可能是继任的孩子(见下)。
 * 席位 = 「ADULT 且没有 `state.breed.bornAtMs`」的行,与 `retireReasonOf` 的「无出生记录不退隐」同口径;
 * 繁衍出的孩子(带 `bornAtMs`)不在这里,他们仍走 `npc_breed.retireDue`。
 *
 * ## 史册落在哪里(玩家屏幕上看不到,N1 静默)
 *  - `state.life = { generation, bornAtMs, spanMs }`:当前在位者的代数、出生时刻与寿数(席位行里,不升 `$v`、不改 DDL;
 *    旧代码读到不认识的键当缺失,回滚无残留);
 *  - `world_chronicle` 一行:每次更替的一句话(生产里 `appendChronicle` 此前零调用方,这是它的第一个写入者);
 *  - `npc_genealogy`:被继任的孩子的归档行,epitaph 写「接过了 X 的位置」。
 *
 * ## 时间与确定性
 * 年龄只按调用方注入的墙钟 `nowMs` 计(与 `bornAtMs`、`CHILD_GROWTH_MS` 同口径,关服期间也在变老);
 * 本文件不读 `Date.now()`、不用 `Math.random()`,**也不取 `rng`**:寿数、继任者、学徒、史册事件 id 全由 sha256 得出,
 * 所以同输入逐字节同结果,事务失败重试不会挪动调用方那条随机流的位置。
 *
 * ## 边界
 * 只 import `node:crypto` 与 `npc/` 内部(`npc_breed.ts`、类型);**不 import `npc_sim.ts`**(`docs/MODULES.md` 的 `db ↔ npc` 边不变)。
 * 每个周期至多一次席位更替:长时间停服后重启,多位席位同时到寿也会按「到点最早的先换」每周期一位摊开,不会同屏集体换人。
 */

import { createHash } from 'node:crypto';
import {
  BREED_TRAIT_POOL, GAME_DAY_MS, forwardSeatPerson, isBoundOrdinaryFileNpcRoom, readBreedState,
  archiveOrdinaryResidentBirth, confirmsKnownEarlierBornSeatParent, pinOriginalMarkedSeatHandoverPhase,
  pinOriginalMarkedApprenticeSeat, readForwardResidentBirth, recheckColdParentBirthRefsForHandover,
  withBreedState, withForwardSeatOrigin, originalBornExitProgress,
} from './npc_breed.ts';
import type { BreedGenes, OriginalBornExitProjection, OriginalMarkedApprenticeSeatProof } from './npc_breed.ts';
import type { ChronicleRow, ItemStack, LivingWorldStore, NpcRow } from './livingworld_types.ts';

/** 席位寿命基准:960 游戏日(现实约 320 小时);用户 12-07 第六批裁决(没选推荐的 480)。 */
export const LIFE_SPAN_BASE_MS = 960 * GAME_DAY_MS;

/** 个人寿数 = 基准 × (下限系数 + 跨度系数 × u),u ∈ [0,1) 由哈希给出;所以寿数落在基准的 0.7 ~ 1.3 倍。 */
export const LIFE_SPAN_MIN_FACTOR = 0.7;
export const LIFE_SPAN_SPREAD_FACTOR = 0.6;

/** 年龄 / 寿数 ≥ 这个比例算「暮年」。只派生一个标志,不新增阶段值(回滚后旧代码的 `stage === 'ADULT'` 过滤才不会漏人)。 */
export const LIFE_ELDER_RATIO = 0.85;

/**
 * 旧档补初值时把年龄错开:补出来的年龄 = 这个比例 × u2 × 寿数,即 0 ~ 0.6 个寿命,
 * 19 位席位不会在同一天到寿;且恒低于暮年线,升级当天不会有人立刻更替。
 */
export const LIFE_BACKFILL_MAX_AGE_RATIO = 0.6;

/** 继任等级 = 前任等级 × 这个系数向下取整,且不低于继任孩子的等级,至少 1(调参项,占位)。 */
export const LIFE_HEIR_LEVEL_KEEP = 0.7;

/** 史册行的 `era`(表里没有别的写入者,没有既有取值可沿用)。 */
export const LIFE_CHRONICLE_ERA = 'LIFE';

/** `state.life`:当前在位者。 */
export interface LifeState {
  /** 第几任在位者;旧档补初值得 0,每次更替 +1。 */
  generation: number;
  /** 在位者的出生(上任)墙钟毫秒。 */
  bornAtMs: number;
  /** 这位在位者的寿数(毫秒),写进库后固定,不随常量调参漂移。 */
  spanMs: number;
}

export interface SuccessionRecord {
  seatId: string;
  /** 更替后的代数。 */
  generation: number;
  /** 继任的孩子;由学徒接任则为 null。 */
  heirId: string | null;
}

/** 原普通文件档同一事务确认的真出生继任，或真旧有标人至原学徒交接；不作为名字、岗位或亲缘权限。 */
export interface CommittedOrdinarySeatXp {
  roomId: string;
  seatId: string;
  previousLife: Readonly<LifeState>;
  /** The exact incoming lifetime written by this same native handover. */
  currentLife?: Readonly<LifeState>;
  level: number;
  xp: 0;
}

/** Only the current original warm predecessor can pin its existing pending XP.
 * A missing warm body is not an unknown loaded person. */
export type OriginalMarkedApprenticeWarmPin = Readonly<{
  current():boolean;
  applied(progress:CommittedOrdinarySeatXp):boolean;
  hold():void;
}>;
export type OriginalMarkedApprenticeProjection=(row:NpcRow,life:Readonly<LifeState>)=>
  OriginalMarkedApprenticeWarmPin|null|undefined;

interface SeatHandover {
  succession: SuccessionRecord;
  committedXp: CommittedOrdinarySeatXp | null;
  apprenticeWarm?:OriginalMarkedApprenticeWarmPin;
  apprenticeNative?:OriginalMarkedApprenticeSeatProof;
}

export interface LifeBeatResult {
  /** 本拍补了初值的席位 id(升序)。 */
  backfilled: string[];
  /** 本拍的席位更替(至多一次)。 */
  succession: SuccessionRecord | null;
}

/* ═════════════════════ 纯函数:哈希、寿数、年龄 ═════════════════════ */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** sha256 的前两个 32 位无符号整数,各映射到 [0,1);两段互不相关。 */
function unitPair(text: string): [number, number] {
  const h = createHash('sha256').update(text).digest();
  return [h.readUInt32BE(0) / 4294967296, h.readUInt32BE(4) / 4294967296];
}

/** 第 `generation` 任在位者的个人寿数(毫秒,整数)。 */
export function lifeSpanMs(roomId: string, npcId: string, generation: number): number {
  const [u] = unitPair(`${roomId}|${npcId}|${generation}|life`);
  return Math.floor(LIFE_SPAN_BASE_MS * (LIFE_SPAN_MIN_FACTOR + LIFE_SPAN_SPREAD_FACTOR * u));
}

/** 旧档补初值:第 0 任,年龄由 u2 错开到 0 ~ 0.6 个寿命。 */
export function initialLife(roomId: string, npcId: string, nowMs: number): LifeState {
  const spanMs = lifeSpanMs(roomId, npcId, 0);
  const [, u2] = unitPair(`${roomId}|${npcId}|0|life`);
  return { generation: 0, bornAtMs: nowMs - Math.floor(LIFE_BACKFILL_MAX_AGE_RATIO * u2 * spanMs), spanMs };
}

/** 到寿:年龄 ≥ 寿数(含恰好相等)。 */
export function isLifeDue(life: LifeState, nowMs: number): boolean {
  return nowMs - life.bornAtMs >= life.spanMs;
}

/** 暮年标志:年龄 / 寿数 ≥ `LIFE_ELDER_RATIO`。 */
export function isElder(life: LifeState, nowMs: number): boolean {
  return nowMs - life.bornAtMs >= life.spanMs * LIFE_ELDER_RATIO;
}

/** 读 `state.life`;缺失或脏值(非对象、非有限数、代数非自然数、寿数非正)一律当「没有这条记录」,绝不抛错。 */
export function readLifeState(state: Record<string, unknown>): LifeState | undefined {
  const raw = state.life;
  if (!isRecord(raw)) return undefined;
  const { generation, bornAtMs, spanMs } = raw;
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0) return undefined;
  if (typeof bornAtMs !== 'number' || !Number.isFinite(bornAtMs)) return undefined;
  if (typeof spanMs !== 'number' || !Number.isFinite(spanMs) || spanMs <= 0) return undefined;
  return { generation, bornAtMs, spanMs };
}

/** 返回新的 `state`:展开旧 state(`brain`、`breed` 等别人的键原样保留),只覆盖 `life`。 */
export function withLifeState(state: Record<string, unknown>, life: LifeState): Record<string, unknown> {
  return { ...state, life: { generation: life.generation, bornAtMs: life.bornAtMs, spanMs: life.spanMs } };
}

/* ═════════════════════ 席位与候补池 ═════════════════════ */

/** 席位:ADULT 且没有出生记录的行(初始名册里有行的居民),npcId 升序。 */
export function seatRows(store: LivingWorldStore, roomId: string): NpcRow[] {
  return store.listNpcs(roomId, 'ADULT').filter((r) => readBreedState(r.state).bornAtMs === undefined);
}

/** 候补孩子数:在世(CHILD + ADULT)且带出生记录的行;席位不算。驱动用它限制出生。 */
export function heirPoolSize(store: LivingWorldStore, roomId: string): number {
  let n = 0;
  for (const r of store.listNpcs(roomId)) {
    if ((r.stage === 'CHILD' || r.stage === 'ADULT') && readBreedState(r.state).bornAtMs !== undefined) n += 1;
  }
  return n;
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 继任候选,先当前亲子，再任一成年孩子。只有完整前向证才替换旧席位判据，
 * 已证不是当前亲生的人仍可作为后备。同档按出生、npcId 破平。
 * 普通文件档在同一写锁下先剔除冷活 ID 冲突；它既不是未知关系，也不是空池。
 */
function heirCandidates(
  store: LivingWorldStore, seat: NpcRow, forward = false, proof?: { verifyExit?: () => void },
): { rows: NpcRow[]; hasColdConflict: boolean } {
  let hasColdConflict = false;
  const kids = store.listNpcs(seat.roomId, 'ADULT').filter((r) => {
    if (readBreedState(r.state).bornAtMs === undefined) return false;
    if (!forward) return true;
    if (r.roomId !== seat.roomId || r.stage !== 'ADULT') return false;
    /* 归档按全库原 ID 拒重；只读存在性，不把另一房或旧冷档解释为亲缘。 */
    if (store.getGenealogy(r.npcId) === null) return true;
    hasColdConflict = true;
    return false;
  });
  const current = forward ? forwardSeatPerson(store, seat) : undefined;
  const tier = (r: NpcRow): number => {
    const birth = current !== undefined ? readForwardResidentBirth(r) : undefined;
    if (current !== undefined && birth !== undefined && birth.roomId === seat.roomId) {
      if (birth.parents.some((p) => p.personId === current.personId)) return 0;
      const predecessor = current.predecessorPersonId;
      if (predecessor !== undefined && birth.parents.some((p) => p.seatId === seat.npcId && p.personId === predecessor)) return 1;
      if (r.parents.includes(seat.npcId) && proof !== undefined && confirmsKnownEarlierBornSeatParent(store, seat, r, proof)) return 1;
    }
    // Without original person evidence for that older occupation, the old
    // seat-key comparison remains unchanged.
    return r.parents.includes(seat.npcId) ? 0 : 1;
  };
  const born = (r: NpcRow): number => readBreedState(r.state).bornAtMs ?? 0;
  if (current === undefined) {
    return { rows: kids.sort((a, b) => (tier(a) - tier(b)) || (born(a) - born(b)) || byString(a.npcId, b.npcId)), hasColdConflict };
  }
  const ranked = kids.map((row) => ({ row, tier: tier(row), born: born(row) }));
  ranked.sort((a, b) => (a.tier - b.tier) || (a.born - b.born) || byString(a.row.npcId, b.row.npcId));
  return { rows: ranked.map(({ row }) => row), hasColdConflict };
}

/** 学徒:由 (房间, 席位, 新代数) 哈希出 1~2 个性格词条与一组基因,没有双亲。 */
function apprenticeOf(roomId: string, seatId: string, generation: number): { traits: string[]; genes: BreedGenes } {
  const h = createHash('sha256').update(`${roomId}|${seatId}|${generation}|apprentice`).digest();
  const pool = BREED_TRAIT_POOL;
  const first = h[3] % pool.length;
  const traits = [pool[first]];
  if (h[4] % 2 === 1) traits.push(pool[(first + 1 + (h[5] % (pool.length - 1))) % pool.length]);
  return { traits, genes: { skin: h[0], hair: h[1], outfit: h[2] } };
}

/* ═════════════════════ 补初值 ═════════════════════ */

/**
 * 缺 `state.life`(或脏值)的席位补初值并写回,一个事务;返回补了谁(升序)。补后固定,重启不改任何人的年龄与寿数。
 * 展开旧 `state` 只覆盖 `life`,不冲掉 `brain`(快脑)与 `breed`(繁衍)。
 */
export function backfillLives(store: LivingWorldStore, roomId: string, nowMs: number,
  holdsOriginalAdultWrite?: (npcId: string) => boolean): string[] {
  const held = roomId === 'play' && isBoundOrdinaryFileNpcRoom(store,roomId)
    ? holdsOriginalAdultWrite : undefined;
  const missing = seatRows(store, roomId).filter((r) => held?.(r.npcId) !== true && readLifeState(r.state) === undefined);
  if (missing.length === 0) return [];
  store.atomic(() => {
    for (const r of missing) store.upsertNpc({ ...r, state: withLifeState(r.state, initialLife(roomId, r.npcId, nowMs)) });
  });
  return missing.map((r) => r.npcId);
}

/* ═════════════════════ 席位更替 ═════════════════════ */

/**
 * 一次交接(调用方包在 `store.atomic` 里;`atomic` 不可嵌套,所以这里不开事务)。
 * `seat` 与 `heir` 是调用方在同一次同步调用里刚列出的行:快脑落库与本函数同线程串行,中间插不进别的写者,所以就是最新行。
 *
 * 继任的孩子:库存全部转给席位 → 归档(epitaph「接过了 X 的位置」)。归档遇未结托管会抛 `ESCROW_OUTSTANDING`,
 * 整个事务随之回滚,由调用方换下一位候选。学徒不占行,没有这一步。
 *
 * 席位行:id、名字、阶段、`homeRoomId`、`classes`(传艺)、`state.brain`、`state.breed` 里自己的键都原样;
 * 只换 `level`(前任 × 0.7 与孩子等级取大)、`xp`(归零)、`traits`、`parents`(继任者的双亲去掉本席位 id)、
 * `state.life`,并且**只从孩子身上取 `genes` 写进 `state.breed`**。绝不拷 `bornAtMs`、`bed`、`lastBredAtMs`:
 * `listBredChildren` 以「同时有 `bornAtMs` 与 `bed`」认孩子,席位行一旦带上就会被塞进孩子名册、被 `retireDue` 当孩子退隐。
 * 完整的前向本人出生证只进新 `life` 的私有字段，不改这套阶段与床位口径。
 */
function handOver(
  store: LivingWorldStore, seat: NpcRow, life: LifeState, heir: NpcRow | null, nowMs: number, forward = false,
  requireNativeActive?: () => void, originalExitProjection?: OriginalBornExitProjection,
  apprenticeProof?:OriginalMarkedApprenticeSeatProof,
): SeatHandover {
  requireNativeActive?.();
  const generation = life.generation + 1;
  const roomId = seat.roomId;
  const heirState = heir === null ? null : readBreedState(heir.state);
  const origin = forward && heir !== null && heir.roomId === roomId && heir.stage === 'ADULT'
    ? readForwardResidentBirth(heir) : undefined;
  const predecessor = origin === undefined ? undefined : forwardSeatPerson(store, seat)?.personId;
  requireNativeActive?.();
  const apprentice = heir === null ? apprenticeOf(roomId, seat.npcId, generation) : null;
  // The already-selected original incoming person's pending progress belongs
  // to that person's cold history, not the outgoing seat or a replacement.
  const progress = heir === null ? null : forward && requireNativeActive !== undefined
    ? originalBornExitProgress(store, heir, originalExitProjection) : heir;
  requireNativeActive?.();

  if (heir !== null) {
    const bequest: ItemStack[] = store.npcItems(heir.npcId);
    requireNativeActive?.();
    for (const s of bequest) {
      requireNativeActive?.();
      store.adjustNpcItem(heir.npcId, s.itemId, -s.count);
      requireNativeActive?.();
      store.adjustNpcItem(seat.npcId, s.itemId, s.count);
      requireNativeActive?.();
    }
    const cold = {
      npcId: heir.npcId,
      roomId,
      name: heir.name,
      level: progress!.level,
      classes: { ...progress!.classes },
      parents: [...heir.parents],
      children: [...(heirState?.children ?? [])],
      bequest,
      archivedAt: nowMs,
      epitaph: `接过了${seat.name}的位置`,
    };
    requireNativeActive?.();
    if (origin === undefined) store.archiveNpc(cold);
    else archiveOrdinaryResidentBirth(store, heir, cold, 'seat-transfer');
    requireNativeActive?.();
  }

  const seatedOrigin = origin === undefined ? undefined : recheckColdParentBirthRefsForHandover(store, origin, nowMs);
  // An unavailable optional earlier-parent reference in a live root is
  // still optional; a true automatic rollback cannot seat a second person.
  requireNativeActive?.();
  const genes = heirState === null ? apprentice?.genes : heirState.genes;
  const state = genes === undefined ? seat.state : withBreedState(seat.state, { genes });
  const currentLife: LifeState = { generation, bornAtMs: nowMs, spanMs: lifeSpanMs(roomId, seat.npcId, generation) };
  const next = withLifeState(state, currentLife);
  const level = Math.max(1, progress?.level ?? 1, Math.floor(seat.level * LIFE_HEIR_LEVEL_KEEP));
  const xp = 0;
  requireNativeActive?.();
  const nextSeat:NpcRow={
    ...seat,
    level,
    xp,
    traits: heir === null ? [...(apprentice?.traits ?? [])] : [...heir.traits],
    parents: heir === null ? [] : heir.parents.filter((p) => p !== seat.npcId),
    state: seatedOrigin === undefined ? next : withForwardSeatOrigin(seat, next, seatedOrigin, predecessor),
  };
  store.upsertNpc(nextSeat);
  requireNativeActive?.();

  /* 原事件 id 含上一任出生时刻；唯一旧写口不变。 */
  const event=seatHandoverChronicle(seat,life,heir,nowMs);
  requireNativeActive?.();
  store.appendChronicle(event);
  requireNativeActive?.();
  apprenticeProof?.captureAfter(nextSeat);
  return {
    succession: { seatId: seat.npcId, generation, heirId: heir === null ? null : heir.npcId },
    committedXp: origin === undefined && apprenticeProof === undefined ? null :
      { roomId, seatId: seat.npcId, previousLife: life, currentLife, level, xp },
  };
}

/** Pure original chronicle preimage for the existing old handover writer.
 * The event ID still includes the outgoing lifetime's original birth. */
function seatHandoverChronicle(seat:NpcRow,life:LifeState,heir:NpcRow|null,nowMs:number):ChronicleRow{
  const generation=life.generation+1,roomId=seat.roomId;
  const eventId=`life_${createHash('sha256').update(`${roomId}|${seat.npcId}|${generation}|${life.bornAtMs}|chronicle`).digest('hex').slice(0,16)}`;
  return {
    eventId,
    roomId,
    era:LIFE_CHRONICLE_ERA,
    summary:heir===null
      ? `${seat.name}的在位者到寿,一位学徒接过了位置(第${generation}任)`
      : `${seat.name}的在位者到寿,${heir.name}接过了位置(第${generation}任)`,
    actors:heir===null?[seat.npcId]:[seat.npcId,heir.npcId],
    createdAt:nowMs,
  };
}

/* 私有结果只表示已在本次写锁里确认当前席本身既活又冷。 */
const CONFIRMED_COLD_SEAT = Symbol('confirmed-cold-seat');
const UNCONFIRMED_MARKED_APPRENTICE_SEAT = Symbol('unconfirmed-marked-apprentice-seat');
type BoundSeatSuccession = SeatHandover | null | typeof CONFIRMED_COLD_SEAT | typeof UNCONFIRMED_MARKED_APPRENTICE_SEAT;

/** 原普通文件档仍逐候选开原事务；在锁内重读当任、候选及其亲缘证。 */
function succeedBoundOrdinarySeat(
  store: LivingWorldStore, queued: NpcRow, expected: LifeState, nowMs: number,
  originalExitProjection?: OriginalBornExitProjection,
  originalApprenticeProjection?: OriginalMarkedApprenticeProjection,
): BoundSeatSuccession {
  const skipped = new Set<string>();
  let initialIds: ReadonlySet<string> | undefined;
  for (;;) {
    const attempt: { heirId?: string } = {};
    const proof: { verifyExit?: () => void } = {};
    type ApprenticeAttempt={native:OriginalMarkedApprenticeSeatProof;warm:OriginalMarkedApprenticeWarmPin};
    const markedAttempt:{apprentice?:ApprenticeAttempt}={};
    let result:BoundSeatSuccession;
    try {
      try {
        result=store.atomic<BoundSeatSuccession>(() => {
          const seat = store.getNpc(queued.npcId);
          if (seat === null || seat.roomId !== queued.roomId || seat.stage !== 'ADULT' ||
              readBreedState(seat.state).bornAtMs !== undefined) return null;
          const life = readLifeState(seat.state);
          if (life === undefined || life.generation !== expected.generation || life.bornAtMs !== expected.bornAtMs ||
              life.spanMs !== expected.spanMs) return null;
          /* 当前席本身冲突时也不能更替或借机签上新的本人身份。 */
          if (store.getGenealogy(seat.npcId) !== null) return CONFIRMED_COLD_SEAT;
          const { rows, hasColdConflict } = heirCandidates(store, seat, true, proof);
          const eligible = initialIds ??= new Set(rows.map((r) => r.npcId));
          const heir = rows.find((r) => eligible.has(r.npcId) && !skipped.has(r.npcId)) ?? null;
          /* 已证冲突却无其他候补能交接时留原席；健康空池/纯托管阻塞仍走旧学徒兜底。 */
          if (heir === null && hasColdConflict) return null;
          if (heir !== null) attempt.heirId = heir.npcId;
          if(heir===null&&originalApprenticeProjection!==undefined&&
             isRecord(seat.state.life)&&Object.hasOwn(seat.state.life,'nativePersonV1')){
            const warm=originalApprenticeProjection(seat,life);
            if(warm!==undefined){
              const native=pinOriginalMarkedApprenticeSeat(store,seat,seatHandoverChronicle(seat,life,null,nowMs),proof);
              if(warm===null||native===null||!warm.current())return UNCONFIRMED_MARKED_APPRENTICE_SEAT;
              // The old actual apprentice handover is about to run. A
              // failed exit now cannot be mistaken for a new warm person.
              markedAttempt.apprentice={native,warm};
              return handOver(store,seat,life,null,nowMs,true,native.requireActive,originalExitProjection,native);
            }
          }
          const active = heir === null ? undefined : pinOriginalMarkedSeatHandoverPhase(store, seat.roomId, heir, proof);
          return handOver(store, seat, life, heir, nowMs, true, active, originalExitProjection);
        });
      } finally {
        proof.verifyExit?.();
      }
      const apprentice=markedAttempt.apprentice;
      if(apprentice!==undefined){
        if(result===null||result===CONFIRMED_COLD_SEAT||result===UNCONFIRMED_MARKED_APPRENTICE_SEAT||
           result.committedXp===null||!apprentice.native.exactIdle('after')||!apprentice.warm.current())
          throw Error('Original marked apprentice committed image unconfirmed');
        return {...result,apprenticeWarm:apprentice.warm,apprenticeNative:apprentice.native};
      }
      return result;
    } catch (e) {
      // No earlier actual attempt means the original named predecessor
      // and its legal pending progress are untouched. After an attempt,
      // an exact rolled-back old image is harmless, any other unknown holds
      // just this warm body (and only unknown raw phase uses the old fence).
      const apprentice=markedAttempt.apprentice;
      if(apprentice!==undefined&&!apprentice.native.exactIdle('before'))apprentice.warm.hold();
      if (attempt.heirId === undefined || !(e instanceof Error) || e.message !== 'ESCROW_OUTSTANDING') throw e;
      skipped.add(attempt.heirId);
    }
  }
}

/**
 * 至多更替一位到寿的席位:到点最早的先(再按 npcId),积压的下个周期接着换,不丢。
 * 候选按 `heirCandidates` 的顺序逐个试,每个候选一个事务;被未结托管卡住(`archiveNpc` 抛 `ESCROW_OUTSTANDING`)
 * 的候选整体回滚、换下一位。正常空池或只有托管挡住时由学徒接位；
 * 普通文件档只越过确证自身冷活冲突的到寿席；普通空结果（含没有其他可用候补的冲突池）
 * 不放宽到下一席。其它错误依原样外抛。
 */
export function succeedOneSeat(
  store: LivingWorldStore, roomId: string, nowMs: number,
  onCommittedOrdinarySeatXp?: (progress: CommittedOrdinarySeatXp) => void,
  originalExitProjection?: OriginalBornExitProjection,
  holdsOriginalAdultWrite?: (npcId: string) => boolean,
  originalApprenticeProjection?:OriginalMarkedApprenticeProjection,
): SuccessionRecord | null {
  const held = roomId === 'play' && isBoundOrdinaryFileNpcRoom(store,roomId)
    ? holdsOriginalAdultWrite : undefined;
  const due: Array<{ row: NpcRow; life: LifeState }> = [];
  for (const row of seatRows(store, roomId)) {
    // Same original named seat only. Another due seat retains its old
    // ordering, heir, costs, original root and update.
    if (held?.(row.npcId) === true) continue;
    const life = readLifeState(row.state);
    if (life !== undefined && isLifeDue(life, nowMs)) due.push({ row, life });
  }
  if (due.length === 0) return null;
  due.sort((a, b) => ((a.life.bornAtMs + a.life.spanMs) - (b.life.bornAtMs + b.life.spanMs)) || byString(a.row.npcId, b.row.npcId));
  if (isBoundOrdinaryFileNpcRoom(store, roomId)) {
    for (const { row, life } of due) {
      const result = succeedBoundOrdinarySeat(store,row,life,nowMs,originalExitProjection,originalApprenticeProjection);
      if (result === CONFIRMED_COLD_SEAT || result === UNCONFIRMED_MARKED_APPRENTICE_SEAT) continue;
      if (result === null) return null;
      // 只在原外层 atomic 正常返回后同步交件；归档 SAVEPOINT 本身不证明交接已提交。
      if (result.committedXp !== null) {
        if(result.apprenticeWarm!==undefined){
          try{
            const native=result.apprenticeNative;
            if(native===undefined||!native.exactIdle('after')||!result.apprenticeWarm.current())
              throw Error('Original marked apprentice current image unavailable');
            let applied=false,stillCommitted=false;
            try{
              onCommittedOrdinarySeatXp?.(result.committedXp);
              applied=result.apprenticeWarm.applied(result.committedXp);
            }finally{
              // The original callback may fail or see an unreadable row.
              // Always recheck actual raw and exact own cold after-image.
              stillCommitted=native.exactIdle('after');
            }
            if(!applied||!stillCommitted)
              throw Error('Original marked apprentice warm projection unconfirmed');
          }catch(e){result.apprenticeWarm.hold();throw e;}
        }else onCommittedOrdinarySeatXp?.(result.committedXp);
      }
      return result.succession;
    }
    return null;
  }
  const { row, life } = due[0];
  for (const heir of heirCandidates(store, row).rows) {
    try {
      return store.atomic(() => handOver(store, row, life, heir, nowMs)).succession;
    } catch (e) {
      if (e instanceof Error && e.message === 'ESCROW_OUTSTANDING') continue;
      throw e;
    }
  }
  return store.atomic(() => handOver(store, row, life, null, nowMs)).succession;
}

/** 驱动每个周期调一次的生命周期一拍:先给缺初值的席位补初值,再至多更替一位。 */
export function lifeBeat(
  store: LivingWorldStore, roomId: string, nowMs: number,
  onCommittedOrdinarySeatXp?: (progress: CommittedOrdinarySeatXp) => void,
  originalExitProjection?: OriginalBornExitProjection,
  holdsOriginalAdultWrite?: (npcId: string) => boolean,
  originalApprenticeProjection?:OriginalMarkedApprenticeProjection,
): LifeBeatResult {
  const backfilled = backfillLives(store, roomId, nowMs, holdsOriginalAdultWrite);
  return { backfilled, succession: succeedOneSeat(store, roomId, nowMs, onCommittedOrdinarySeatXp,
    originalExitProjection, holdsOriginalAdultWrite, originalApprenticeProjection) };
}
