/**
 * 繁衍调度者:把繁衍内核(`npc_breed.ts`)接到「会过日子的世界」上,定时推一轮。
 *
 * ## 一个周期做什么(顺序固定)
 * ```text
 *   advanceStages(孩子成年)→ 生命周期一拍(席位补初值、至多更替一位到寿的席位;`npc_life.ts`)
 *   → retireDue(满龄的孩子退隐)→ 同住累积亲密度(α)
 *   → 至多一次出生(候补孩子池已满则不生)→ 刷新孩子名册(变了才回调)
 * ```
 *
 * ## 候补孩子池
 * 在世的繁衍孩子(CHILD + ADULT)达到 `LIVING_HEIR_POOL_TARGET` 就不再出生:稳态人口 = 席位数 + 池目标,
 * 恒低于人口硬帽,`POPULATION_FULL`(闸 1)只当最后一道保险丝。判定放在驱动层,不在 `tryBreed` 里加第 8 道闸
 * (`BREED_GATE_OF` 的闸序号被 WS-FND-212 钉着)。
 *
 * ## 亲密度只来自「同住」
 * 成年居民的家点离某间**含床**的闭合房间不超过 `HOUSING_RADIUS_CELLS` 格,就算住在那一间(取最近的一间);
 * 同一间里的居民两两每周期互加 `AFFINITY_PER_CYCLE`(双向,封顶 `AFFINITY_CAP`)。
 * 闸 3(`BREED_MIN_AFFINITY`)一个字不改:到闸要 `ceil(闸 / 增量)` 个周期,不许一步写到阈值。
 *
 * ## 边界
 *  - 世界数据(房间格集、格内物品、居民视图、墙钟)全部经形参进来;本文件只依赖 `npc/` 内部,不碰 `sim/`(模块边界 244)。
 *  - 孩子**会走动,但不进原居民的那个内核**(用户裁决「要让孩子走动」):原居民的内核只载原居民,孩子由 `npc_live.ts` 里
 *    **另一个**内核实例带着走,名册回调(`onRoster`)到点时先让孩子入册,再转给装配层的静态名册。不并进同一个内核的原因:
 *    内核增减居民只有 `load` 一条路,重载会让每位居民丢掉当前目标;孩子一入册还会挪动原居民共用的那条随机流;
 *    并进去之后成年孩子会进同住分组、累积亲密度、当双亲,那是新玩法(未裁)。
 *    所以 `residents()`(= 原居民那个内核的视图)里仍只有原居民:同住分组、亲密度、双亲候选与孩子走动之前同一口径。
 *  - `tick()` 永不外抛:调度者出错只进 `stats().lastError`,不许拖垮快脑那一帧。
 *
 * ## 调参常量(下面六个数没有出处,是本层的取值,改它们不动内核契约)
 * 间隔 60 s、同住半径 16 格、每周期 +2、封顶 100、健康线 hp ≥ 0.5 且饥饿 ≤ 0.8。
 */

import { parseBedKey, scanHouseBeds } from './bed_scan.ts';
import type { BedCell, BedSpot } from './bed_scan.ts';
import { createBedPort } from './bed_port.ts';
import type { BedPortHooks } from './bed_port.ts';
import type { NpcDef } from './defs.ts';
import { LIVING_HEIR_POOL_TARGET } from './livingworld_limits.ts';
import type { LivingWorldStore } from './livingworld_types.ts';
import { advanceStages, confirmsOrdinaryBornRosterRetiredConflict, isBoundOrdinaryFileNpcRoom, readBreedState, retireDue, tryBreed, type OriginalBornExitProjection } from './npc_breed.ts';
import { heirPoolSize, lifeBeat, type CommittedOrdinarySeatXp, type OriginalMarkedApprenticeProjection } from './npc_life.ts';
import type { NpcAgentView } from './npc_sim.ts';

/** 调度间隔(墙钟毫秒)。定时钟的测试永不到点。 */
export const BREED_DRIVER_INTERVAL_MS = 60_000;
/** 同住半径(格):家点到房间任一格的欧氏距离 ≤ 它。 */
export const HOUSING_RADIUS_CELLS = 16;
/** 同住的每对居民、每周期、每个方向加的亲密度;必须远小于闸 3,到闸要攒日子。 */
export const AFFINITY_PER_CYCLE = 2;
/** 同住累积的封顶;别处写出来更高的值不被拉低。 */
export const AFFINITY_CAP = 100;
/** 健康线:血量比不低于它。 */
export const HEALTHY_MIN_HP_RATIO = 0.5;
/** 健康线:饥饿不高于它。 */
export const HEALTHY_MAX_HUNGER = 0.8;

/** 名册里的一个孩子:`home` 是床格(出生点与活动圈的圆心;名额内的孩子由 `npc_live.ts` 的孩子内核带着走,名额外的站在床格)。 */
export interface BreedChild {
  npcId: string;
  name: string;
  home: { x: number; y: number };
}

/** 生产入口单独选入的台词投影。不改变走动名册，也不决定岗位或行为。 */
export interface BreedChildDialogue extends BreedChild {
  stage: 'CHILD' | 'ADULT';
}

/**
 * 子代的名册项沿用原 ID、名字、床格，不带差事。只有明确的台词投影会按已确认阶段选句。
 * 没有差事时 `talk()` 只读第 0 句；两套台词各三句互异。
 */
export function breedChildDef(child: BreedChild | BreedChildDialogue): NpcDef {
  const grown = 'stage' in child && child.stage === 'ADULT';
  return {
    id: child.npcId,
    name: child.name,
    home: { x: child.home.x, y: child.home.y },
    lines: grown
      ? [
        `我是${child.name}。我已经长大了，还是我呀。`,
        `${child.name}还认得小时候走过的路。`,
        '改天再来聊聊吧。',
      ]
      : [
        `我是${child.name}。我还小,你可以常来看看我。`,
        `${child.name}在镇子里走走看看,天黑前要回家。`,
        '大人们说,等我长大了,也要帮镇子做点事。',
      ],
  };
}

export interface BreedDriverOptions {
  /** 世界里每间闭合房间的内部格集;顺序不限。 */
  houses(): BedCell[][];
  /** 该格的物品 id(0 = 空)。 */
  objAt(x: number, y: number): number;
  /** 墙钟毫秒;`tick` 的节拍、出生与退隐的年龄都按它算。 */
  nowMs(): number;
  /** 名册成员、名字或床格变了才回调；只有年龄阶段改变不触发它。 */
  onRoster(children: BreedChild[]): void;
  /** 只供实际搭话的装配层选入。台词名单或阶段变了才回调；不进孩子内核。 */
  onDialogueRoster?(children: readonly BreedChildDialogue[]): void;
}

/** Two existing successful writers from one slow cycle, used only by the native roster. */
export type NativeMixedBreedRoster = Readonly<{ retiredId: string; newbornId: string; wallMs: number }>;

export interface BreedDriverDeps {
  /** 未过滤的居民库(能看到孩子)。 */
  store: LivingWorldStore;
  roomId: string;
  /** 调度者自己的一条随机流,不与内核共用。 */
  rng: () => number;
  options: BreedDriverOptions;
  /** 内核里的成年居民视图(健康 / 战斗 / 家点从这里读)。 */
  residents(): readonly NpcAgentView[];
  /** Private original native adult #802 ambiguity only, never an age rule. */
  holdsOriginalAdultFinalBite?(npcId: string): boolean;
  /** Only the exact original named marked predecessor of the old apprentice path. */
  originalApprenticeProjection?:OriginalMarkedApprenticeProjection;
  holdsOriginalMarkedApprenticeProgress?(npcId:string):boolean;
  holdsOriginalMarkedJam?(npcId:string):boolean;
  /** 仅本房真出生继任提交成功后通知原成年快脑；回调不得读写库或重入。 */
  onCommittedOrdinarySeatXp?(progress: CommittedOrdinarySeatXp): void;
  /** Only the actual original native child core can read its earned, still
   * pending checkpoint in an already selected exit root; no eager flush. */
  originalExitProjection?: OriginalBornExitProjection;
  /** Optional live-only projection of this original committed growth batch. */
  onCommittedOrdinaryGrowth?(ids: readonly string[], growthAtMs: number): void;
  /** 普通文件档的同世界只读脚位。只判尚未分配的新生床格，不改住房分组或在世床位。 */
  newbornBedBlocked?(x: number, y: number): boolean;
  /** Optional original native projection. Existing options.onRoster still receives only the roster. */
  onNativeMixedRoster?(children: BreedChild[], proof: NativeMixedBreedRoster): void;
}

export interface BreedDriverStats {
  cycles: number;
  births: number;
  grown: number;
  retired: number;
  /** 席位更替次数(`npc_life.ts`:到寿的席位换在位者)。 */
  successions: number;
  errors: number;
  lastError: string | null;
}

export interface BreedDriver {
  /** 每个快帧调一次;只有到点(满一个间隔)才真的推一轮,首拍只起算。永不外抛。 */
  tick(): void;
  /** 立刻推一轮(判据与 `tick` 用);出错会外抛,由 `tick` 兜底。 */
  runCycle(nowMs: number): void;
  /** 当前已交付的孩子名册(副本)。 */
  children(): BreedChild[];
  stats(): BreedDriverStats;
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

type BredChildRowView = { child: BreedChild; stage: BreedChildDialogue['stage'] };

/** 同房在世的原生子代必须同时有出生记录和可解的床格。
 * 冷开/新入册时，只有已证原本人的双冷退休冲突才不接入；旧热体不由此读口驱逐。 */
function readBredRoster(store: LivingWorldStore, roomId: string, originalWall?: 'initial' | number,
  delivered?: readonly BreedChild[], admissionCertain = true): BredChildRowView[] {
  const out: BredChildRowView[] = [];
  for (const r of store.listNpcs(roomId)) {
    if (r.roomId !== roomId || (r.stage !== 'CHILD' && r.stage !== 'ADULT')) continue;
    const s = readBreedState(r.state);
    if (s.bornAtMs === undefined || s.bed === undefined) continue;
    const at = parseBedKey(s.bed.bedKey);
    if (at === null) continue;
    if (originalWall !== undefined && admissionCertain && delivered?.some(child => child.npcId === r.npcId) !== true &&
        confirmsOrdinaryBornRosterRetiredConflict(store, roomId, r, originalWall)) continue;
    out.push({ child: { npcId: r.npcId, name: r.name, home: { x: at.x, y: at.y } }, stage: r.stage });
  }
  return out.sort((a, b) => byString(a.child.npcId, b.child.npcId));
}

function dialogueRoster(rows: readonly BredChildRowView[]): BreedChildDialogue[] {
  return rows.map(({ child, stage }) => ({ ...child, home: { ...child.home }, stage }));
}

/** 原有走动名册，只带 ID、名字和床格。 */
export function listBredChildren(store: LivingWorldStore, roomId: string): BreedChild[] {
  return readBredRoster(store, roomId).map(({ child }) => child);
}

/** 冷开时给生产台词表读取原生已存的阶段，不向原名册加字段。 */
export function listBredChildDialogue(store: LivingWorldStore, roomId: string): BreedChildDialogue[] {
  return dialogueRoster(readBredRoster(store, roomId, 'initial'));
}

/** 库里被在世孩子占着的床(成年了的孩子仍占着,直到退隐)。 */
function occupiedBeds(store: LivingWorldStore, roomId: string): Set<string> {
  const out = new Set<string>();
  for (const r of store.listNpcs(roomId)) {
    if (r.stage !== 'CHILD' && r.stage !== 'ADULT') continue;
    const bed = readBreedState(r.state).bed;
    if (bed !== undefined) out.add(bed.bedKey);
  }
  return out;
}

interface House {
  id: string;
  cells: BedCell[];
  spots: BedSpot[];
}

/** 含床的房间,按民居 id 升序(最近房间并列时取 id 小的,与房间在 `rooms()` 里的下标无关)。 */
function bedHouses(options: BreedDriverOptions): House[] {
  const out: House[] = [];
  for (const cells of options.houses()) {
    const spots = scanHouseBeds(cells, options.objAt);
    if (spots.length === 0) continue;
    out.push({ id: spots[0]!.homeRoomId, cells, spots });
  }
  return out.sort((a, b) => byString(a.id, b.id));
}

interface Housing {
  house: House;
  /** 住在这间的成年居民,npcId 升序。 */
  ids: string[];
}

/** 每位成年居民住进最近的一间含床房间(距离 ≤ 半径才算);返回有人住的房间,按民居 id 升序。 */
function housingGroups(houses: readonly House[], views: readonly NpcAgentView[]): Housing[] {
  const limit = HOUSING_RADIUS_CELLS * HOUSING_RADIUS_CELLS;
  const members = new Map<string, string[]>();
  for (const v of views) {
    if (v.stage !== 'ADULT' || !Number.isFinite(v.homeX) || !Number.isFinite(v.homeY)) continue;
    /* 内核坐标里 `floor` 即所在格,与房间格集同一口径。 */
    const hx = Math.floor(v.homeX);
    const hy = Math.floor(v.homeY);
    let best: House | null = null;
    let bestD = Infinity;
    for (const h of houses) {
      let d = Infinity;
      for (const c of h.cells) d = Math.min(d, (c.x - hx) ** 2 + (c.y - hy) ** 2);
      if (d < bestD) { best = h; bestD = d; }
    }
    if (best === null || bestD > limit) continue;
    const ids = members.get(best.id) ?? [];
    ids.push(v.npcId);
    members.set(best.id, ids);
  }
  const out: Housing[] = [];
  for (const h of houses) {
    const ids = members.get(h.id);
    if (ids !== undefined) out.push({ house: h, ids: ids.sort(byString) });
  }
  return out;
}

/** 单向加亲密度;保留已有关系行的 trust 与记忆摘要;已达 / 高于封顶不写。 */
function bumpAffinity(store: LivingWorldStore, from: string, to: string): void {
  const row = store.getRelation(from, to);
  const cur = row?.affinity ?? 0;
  if (cur >= AFFINITY_CAP) return;
  const affinity = Math.min(AFFINITY_CAP, cur + AFFINITY_PER_CYCLE);
  store.upsertRelation(
    row === null
      ? { npcId: from, targetId: to, targetType: 'NPC', affinity, trust: 0, memorySummary: '' }
      : { ...row, affinity },
  );
}

export function createBreedDriver(deps: BreedDriverDeps): BreedDriver {
  const { store, roomId, rng, options, residents, onCommittedOrdinarySeatXp, onCommittedOrdinaryGrowth, newbornBedBlocked, originalExitProjection } = deps;
  const publishDialogue = options.onDialogueRoster;
  const publishNativeMixed = deps.onNativeMixedRoster;
  const initial = readBredRoster(store, roomId, 'initial');
  let delivered = initial.map(({ child }) => child);
  // A previous callback may have attached a body before throwing. In that
  // uncertainty the old roster path, not this cold admission filter, owns it.
  let rosterOutcomeUncertain = false;
  let dialogueKey = publishDialogue === undefined ? null : JSON.stringify(dialogueRoster(initial));
  let nextAt: number | null = null;
  const st: BreedDriverStats = { cycles: 0, births: 0, grown: 0, retired: 0, successions: 0, errors: 0, lastError: null };

  function syncRoster(mixed: NativeMixedBreedRoster | undefined, nowMs: number): void {
    /* 两个出口共用拍末一次读数。先交原名册，原生入册失败时不抢先更新台词。
       既已交付的旧身体保留原热移除路径，避免双冷活冲突触发重载写回。 */
    const rows = readBredRoster(store, roomId, nowMs, delivered, !rosterOutcomeUncertain);
    const next = rows.map(({ child }) => child);
    const dialogue = publishDialogue === undefined ? null : dialogueRoster(rows);
    if (JSON.stringify(next) !== JSON.stringify(delivered)) {
      rosterOutcomeUncertain = true;
      if (mixed !== undefined && publishNativeMixed !== undefined) publishNativeMixed.call(deps, next, mixed);
      else options.onRoster(next);
      delivered = next;
      rosterOutcomeUncertain = false;
    }
    if (publishDialogue !== undefined && dialogue !== null) {
      const key = JSON.stringify(dialogue);
      if (key !== dialogueKey) {
        publishDialogue.call(options, dialogue);
        dialogueKey = key;
      }
    }
  }

  /** 至多一次出生:按(民居 id、npcId)字典序逐对试,被闸挡下的试探无副作用;人口满直接收手;候补孩子池已满则不试。 */
  function tryOneBirth(nowMs: number, groups: readonly Housing[], hooks: BedPortHooks, newIncumbentSeat?: string): string | null {
    if (heirPoolSize(store, roomId) >= LIVING_HEIR_POOL_TARGET) return null;
    const occupied = occupiedBeds(store, roomId);
    const checked = new Map<string, boolean>();
    for (const g of groups) {
      const ids = newIncumbentSeat === undefined ? g.ids : g.ids.filter((id) => id !== newIncumbentSeat);
      if (ids.length < 2) continue;
      const spots = newbornBedBlocked === undefined ? g.house.spots : g.house.spots.filter(({ x, y }) => {
        const key = `${x},${y}`;
        let blocked = checked.get(key);
        if (blocked === undefined) {
          /* 双层床两槽用同一个物理脚位；同一慢拍只读一次。 */
          blocked = newbornBedBlocked(x, y) === true;
          checked.set(key, blocked);
        }
        return !blocked;
      });
      const port = createBedPort(roomId, spots, occupied, hooks);
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const res = tryBreed(store, port, { roomId, aId: ids[i]!, bId: ids[j]!, nowMs, rng });
          if (res.ok) { st.births += 1; return res.child.npcId; }
          if (res.reason === 'POPULATION_FULL') return null;
        }
      }
    }
    return null;
  }

  function runCycle(nowMs: number): void {
    st.cycles += 1;
    const original=roomId==='play'&&isBoundOrdinaryFileNpcRoom(store,roomId);
    const mealHeld=original?deps.holdsOriginalAdultFinalBite:undefined,
      progressHeld=original?deps.holdsOriginalMarkedApprenticeProgress:undefined;
    const jamHeld=original?deps.holdsOriginalMarkedJam:undefined;
    const olderHeld=mealHeld===undefined?progressHeld:progressHeld===undefined?mealHeld:
      (id:string)=>mealHeld(id)===true||progressHeld(id)===true;
    const held=olderHeld===undefined?jamHeld:jamHeld===undefined?olderHeld:
      (id:string)=>olderHeld(id)===true||jamHeld(id)===true;
    // Keep every healthy original resident, order and slow writer; only
    // this unresolved original body is not a warm health/pairing witness.
    const availableResidents = () => {
      const views = residents();
      return held === undefined ? views : views.filter(v => held(v.npcId) !== true);
    };
    const byId = new Map(availableResidents().map((v) => [v.npcId, v]));
    const hooks: BedPortHooks = {
      isHealthy: (id) => {
        const v = byId.get(id);
        return v !== undefined && v.needs.hpRatio >= HEALTHY_MIN_HP_RATIO && v.needs.hunger <= HEALTHY_MAX_HUNGER;
      },
      isInCombat: (id) => {
        const v = byId.get(id);
        return v !== undefined && (v.behavior === 'FLEE' || v.behavior === 'HUNT');
      },
      /* 内核已不读互动墙钟(「无人搭话即退隐」规则已删);`BedPortHooks` 仍要求这个口子,见 `BreedWorldPort` 的注释。 */
      lastPlayerInteractionMs: () => null,
    };

    const grown = advanceStages(store, roomId, nowMs);
    st.grown += grown.length;
    try {
      const { succession } = lifeBeat(store,roomId,nowMs,onCommittedOrdinarySeatXp,originalExitProjection,held,
        original?deps.originalApprenticeProjection:undefined);
      if (succession !== null) st.successions += 1;
      const retired = retireDue(store, createBedPort(roomId, [], new Set(), hooks), roomId, nowMs, rng, originalExitProjection).retired;
      st.retired += retired.length;

      const groups = housingGroups(bedHouses(options), availableResidents());
      store.atomic(() => {
        for (const g of groups) {
          for (const a of g.ids) for (const b of g.ids) if (a !== b) bumpAffinity(store, a, b);
        }
      });
      /* 真文件档的新任不能使用交接前读到的健康和避险状态。只跳过这次新生配对，下个慢拍照常取数。 */
      const newIncumbentSeat = succession !== null && isBoundOrdinaryFileNpcRoom(store, roomId) ? succession.seatId : undefined;
      const newbornId = tryOneBirth(nowMs, groups, hooks, newIncumbentSeat);
      const departed = retired.length === 1 ? retired[0] : undefined;
      const mixed = publishNativeMixed !== undefined && isBoundOrdinaryFileNpcRoom(store, roomId) && succession === null &&
        departed !== undefined && newbornId !== null && departed.npcId !== newbornId && Number.isSafeInteger(nowMs)
        ? Object.freeze({ retiredId: departed.npcId, newbornId, wallMs: nowMs }) : undefined;
      syncRoster(mixed, nowMs);
    } finally {
      // Growth committed on its own original root. Later independent lifecycle,
      // family, or view work must not keep that same still-live person a child.
      if (grown.length > 0 && onCommittedOrdinaryGrowth !== undefined) {
        try { onCommittedOrdinaryGrowth(grown, nowMs); }
        catch { /* Live-only projection must not change the original cycle result. */ }
      }
    }
  }

  return {
    tick(): void {
      try {
        const now = options.nowMs();
        if (nextAt === null) { nextAt = now + BREED_DRIVER_INTERVAL_MS; return; }
        if (now < nextAt) return;
        nextAt = now + BREED_DRIVER_INTERVAL_MS;
        runCycle(now);
      } catch (e) {
        st.errors += 1;
        st.lastError = e instanceof Error ? e.message : String(e);
      }
    },
    runCycle,
    children: () => delivered.map((c) => ({ npcId: c.npcId, name: c.name, home: { ...c.home } })),
    stats: () => ({ ...st }),
  };
}
