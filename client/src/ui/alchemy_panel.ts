/**
 * 触屏炼金面板的**纯逻辑**:选材 reducer / 轮询调度 / 回执转一行话。
 *
 * 报文合约见仓外 `alch_lanes.md` §2(动作仍是 `USE_ALCHEMY_FURNACE`,不新增 `RoomAction`):
 * ```
 *   合成  { itemIds: number[2..4], orderId? }     同 id 重复表示多件
 *   取回  { collect: true }
 *   回执  { phase:'done', route:'template'|'known', itemId, itemName, count, craftCount, note }
 *         { phase:'brewing', route:'discovering', jobId, itemName:null }
 *         { phase:'idle'|'brewing'|'done', results:[{ jobId, ok, route:'discovered', itemId, itemName, firstDiscovery, message }] }
 * ```
 *
 * 只引入共享物品常量;回执形状用下面的结构类型声明,`ui/` 不依赖 `net/`。
 * 不读时钟:定时器由调用方经端口注入,判据用假时钟确定性驱动。
 */

import { DEW_ITEM_ID } from '../../../shared/types/alchemy.ts';

/** 一次合成要几件材料(含重复件):下限。 */
export const ALCHEMY_MIN_PICK = 2;
/** 一次合成要几件材料(含重复件):上限。 */
export const ALCHEMY_MAX_PICK = 4;
/** 收到「炼制中」之后,隔多久发一次 `collect`。 */
export const ALCHEMY_POLL_INTERVAL_MS = 1500;
/** 至多发几次 `collect`(≈2 分钟,与服务端 120 秒超时对齐)。 */
export const ALCHEMY_POLL_MAX = 80;
/** 触控目标的最小边长(px)。 */
export const ALCHEMY_TOUCH_MIN_PX = 44;

// The ordinary itemIds request does not expose the separate dew catalyst route.
const DEW_NOT_ACCEPTED = '当前这个炉子不收露水';

const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 取非空字符串(去首尾空白),否则退回 `fallback`:服务端字段缺了 / 类型不对时,一行话里不漏占位。 */
const textOr = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() !== '' ? v.trim() : fallback);

/* ═══════════════════════════ 1. 选材 reducer ═══════════════════════════ */

/** 已选的材料:`itemIds` 同 id 重复表示多件;`refused` 是最近一次被拒的原因(没被拒为 `null`)。 */
export interface AlchemyPick {
  readonly itemIds: readonly number[];
  readonly refused: string | null;
}

export const EMPTY_PICK: AlchemyPick = { itemIds: [], refused: null };

export type AlchemyPickAction =
  | { readonly kind: 'add'; readonly itemId: number; readonly owned: number }
  | { readonly kind: 'remove'; readonly itemId: number }
  | { readonly kind: 'clear' };

const refuse = (state: AlchemyPick, why: string): AlchemyPick => ({ itemIds: state.itemIds, refused: why });

/**
 * 选材 reducer(纯,不改入参)。
 * `add` 带上背包里的持有数 `owned`:已选的同 id 件数达到持有数就拒(服务端也会拒,但按钮当场说比等一趟往返有用)。
 */
export function pickReduce(state: AlchemyPick, action: AlchemyPickAction): AlchemyPick {
  switch (action.kind) {
    case 'clear':
      return EMPTY_PICK;
    case 'remove': {
      const at = state.itemIds.lastIndexOf(action.itemId);
      if (at < 0) return { itemIds: state.itemIds, refused: null };
      return { itemIds: state.itemIds.filter((_, i) => i !== at), refused: null };
    }
    case 'add': {
      if (!isPosInt(action.itemId)) return refuse(state, '这不是可用的材料');
      if (action.itemId === DEW_ITEM_ID) return refuse(state, DEW_NOT_ACCEPTED);
      if (!isPosInt(action.owned)) return refuse(state, '背包里没有这种材料');
      if (state.itemIds.length >= ALCHEMY_MAX_PICK) return refuse(state, `一炉最多放 ${ALCHEMY_MAX_PICK} 件材料`);
      const picked = state.itemIds.filter((id) => id === action.itemId).length;
      if (picked >= action.owned) return refuse(state, `背包里只有 ${action.owned} 件,已全部选上`);
      return { itemIds: [...state.itemIds, action.itemId], refused: null };
    }
  }
}

/** 已选普通材料在 2~4 件之间,「投炉」才可点。 */
export function pickReady(pick: AlchemyPick): boolean {
  return pick.itemIds.length >= ALCHEMY_MIN_PICK && pick.itemIds.length <= ALCHEMY_MAX_PICK
    && !pick.itemIds.includes(DEW_ITEM_ID);
}

/** 面板里的一行材料。 */
export interface AlchemyRow {
  readonly itemId: number;
  readonly name: string;
  readonly owned: number;
  readonly picked: number;
  readonly canAdd: boolean;
}

/**
 * 背包 → 材料行(纯):行序就是背包顺序,名字查不到 / 为空串 ⇒ 退回「物品 id」(不漏 undefined)。
 * `canAdd` 与 `pickReduce` 的 `add` 同口径(可投普通材料、件数没满 4、已选没到持有数)。
 */
export function materialRows(
  bag: readonly { readonly id: number; readonly count: number }[],
  pick: AlchemyPick,
  nameOf: (id: number) => string | undefined,
): AlchemyRow[] {
  const labels = disambiguateNames(bag.map((b) => ({ id: b.id, name: textOr(nameOf(b.id), `物品 ${b.id}`) })));
  return bag.map((b, i) => {
    const picked = pick.itemIds.filter((id) => id === b.id).length;
    return {
      itemId: b.id,
      name: labels[i]!,
      owned: b.count,
      picked,
      canAdd: b.id !== DEW_ITEM_ID && isPosInt(b.id) && isPosInt(b.count)
        && pick.itemIds.length < ALCHEMY_MAX_PICK && picked < b.count,
    };
  });
}

/**
 * 按当前背包和普通投料资格修剪已选材料:保留先点的、顺序不乱。
 * 没有任何修剪 ⇒ 原样返回(连同上一次的拒绝原因);修剪过 ⇒ 清掉已经过期的拒绝原因。
 */
export function pickPrune(pick: AlchemyPick, bag: readonly { readonly id: number; readonly count: number }[]): AlchemyPick {
  const have = new Map<number, number>(bag.map((b) => [b.id, b.count]));
  const used = new Map<number, number>();
  const kept: number[] = [];
  for (const id of pick.itemIds) {
    if (id === DEW_ITEM_ID) continue;
    const n = used.get(id) ?? 0;
    if (n >= (have.get(id) ?? 0)) continue;
    used.set(id, n + 1);
    kept.push(id);
  }
  return kept.length === pick.itemIds.length ? pick : { itemIds: kept, refused: null };
}

/* ═══════════════════════════ 2. 回执 → 一行话 ═══════════════════════════ */

/** 回执的结构类型(只取本文件要读的字段)。 */
export interface AlchemyReceiptLike {
  readonly ok: boolean;
  readonly kind?: string;
  readonly reason?: string;
  readonly effect?: Readonly<Record<string, unknown>> | null;
}

/** Shape of the original opcode selected by the outgoing action, not a wire request ID. */
export type AlchemySentAction =
  | { readonly kind: 'legacy'; readonly itemId: number }
  | { readonly kind: 'material' }
  | { readonly kind: 'collect' };

const isWireCount = (value: unknown): value is number => isPosInt(value) && Number.isSafeInteger(value);
const isWireText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const isWireJob = (value: unknown): value is string => isWireText(value) && value === value.trim();
const isWireNote = (value: unknown): boolean => value === null || typeof value === 'string';

/** Original mounted native stand refusal, not a request ID or a general INVALID reply. */
export function isOwnAlchemyLabRefusal(receipt: AlchemyReceiptLike, input: 'material' | 'legacy'): boolean {
  const e = receipt.effect;
  return 'action' in receipt && receipt.action === 'USE_ALCHEMY_FURNACE' &&
    receipt.ok === false && receipt.kind === 'INVALID' && isWireText(receipt.reason) &&
    isRecord(e) && Object.keys(e).length === 3 && e.phase === 'not-started' &&
    e.guard === 'native-alchemy-lab-standing@1' && e.input === input;
}

/** Only the ordinary phone connection gate uses this strict check. Old display helpers stay tolerant. */
export function isOwnAlchemySuccess(
  sent: AlchemySentAction,
  effect: unknown,
  legacyNameOf: (itemId: number) => string | undefined,
): boolean {
  if (!isRecord(effect)) return false;
  const e = effect;
  if (sent.kind === 'legacy') {
    // Only the old hotkey receipt can carry the server's paid-output line.
    const name = e.line === undefined ? undefined : legacyNameOf(sent.itemId);
    return e.phase === undefined && e.route === undefined && e.results === undefined && e.jobId === undefined &&
      e.itemName === undefined && e.count === undefined && e.craftCount === undefined && e.note === undefined &&
      e.itemId === sent.itemId && isWireCount(e.itemId) && isWireCount(e.produced) &&
      e.roomKey === 'ALCHEMY_LAB' && e.freeForge === false && isRecord(e.consumed) &&
      Object.entries(e.consumed).every(([id, n]) => isWireCount(Number(id)) && String(Number(id)) === id &&
        (n === 0 || isWireCount(n))) &&
      (e.certificate === null || isRecord(e.certificate)) && Array.isArray(e.gallery) && isWireNote(e.galleryNote) &&
      (e.line === undefined || (isWireText(name) && e.line === `已放入背包：${name} ×${e.produced}`));
  }
  if (e.line !== undefined || e.roomKey !== undefined || e.freeForge !== undefined || e.produced !== undefined || e.consumed !== undefined ||
      e.certificate !== undefined || e.gallery !== undefined || e.galleryNote !== undefined) return false;
  if (sent.kind === 'material') {
    if (e.results !== undefined) return false;
    if (e.phase === 'brewing') {
      return e.route === 'discovering' && isWireJob(e.jobId) && e.itemName === null &&
        e.itemId === undefined && e.count === undefined && e.craftCount === undefined && e.note === undefined;
    }
    // A valid old recipe row promises a string, not a nonblank name.
    if (e.phase !== 'done' || e.jobId !== undefined || !isWireCount(e.itemId) || typeof e.itemName !== 'string' ||
        !isWireCount(e.count) || !isWireNote(e.note)) return false;
    return e.route === 'template'
      ? e.itemId < ODDITY_ID_MIN && isWireText(e.itemName) && (e.craftCount === 0 || isWireCount(e.craftCount))
      : e.route === 'known' && e.itemId >= ODDITY_ID_MIN && e.count === 1 &&
        (e.craftCount === null || isWireCount(e.craftCount));
  }
  if (e.route !== undefined || e.jobId !== undefined || e.itemId !== undefined || e.itemName !== undefined ||
      e.count !== undefined || e.craftCount !== undefined || e.note !== undefined || !Array.isArray(e.results)) return false;
  if (e.phase === 'idle' || e.phase === 'brewing') return e.results.length === 0;
  if (e.phase !== 'done' || e.results.length === 0) return false;
  const seen = new Set<string>();
  for (const row of e.results) {
    if (!isRecord(row) || !isWireJob(row.jobId) || seen.has(row.jobId) || row.route !== 'discovered' ||
        typeof row.firstDiscovery !== 'boolean' || typeof row.itemName !== 'string' || typeof row.message !== 'string') return false;
    if (row.ok === true) {
      if (!isWireCount(row.itemId) || row.itemId < ODDITY_ID_MIN) return false;
    } else if (row.ok !== false || row.itemId !== null) return false;
    seen.add(row.jobId);
  }
  return true;
}

function synthLine(e: Readonly<Record<string, unknown>>): string {
  const name = textOr(e.itemName, '物品');
  const count = isPosInt(e.count) ? ` ×${e.count}` : '';
  const note = textOr(e.note, '');
  const tail = note === '' ? '' : `(${note})`;
  if (e.route === 'known') {
    const nth = isPosInt(e.craftCount) ? `(第 ${e.craftCount} 次)` : '';
    return `已知配方:炼成 ${name}${count}${nth}${tail}`;
  }
  return `固定配方:炼成 ${name}${count}${tail}`;
}

const UNCONFIRMED_RESULT = '未能确认这次炼制的结果';

/** 明确失败时保留可操作的提示；旧 message 里的入库、首创或退款说法不是新的凭证。 */
function failedResultLine(message: unknown): string {
  const detail = textOr(message, '');
  if (detail === '炼制超时,炉灵没能在时限内给出结果') return '没炼成:炼制超时，稍后可再投炉';
  if (detail === '这次没炼出合格的结果,材料没动,请稍后再试') return '没炼成:炉灵没给出合格结果，材料没扣，请稍后再试';
  if (detail.startsWith('材料不够了(') && detail.includes('),这一炉没有发货;')) {
    return '取回时这炉材料不足，没扣这炉的材料，也没发成品。补齐后可重新投炉。';
  }
  if (detail.startsWith('炼成了「') && detail.includes('」,但产物没能入包(')
    && detail.endsWith('),材料没动;腾出位置再投一次即得')) {
    return detail.endsWith('(ITEM_OVERFLOW),材料没动;腾出位置再投一次即得')
      ? '没炼成:背包空间不足，腾出位置后可再投炉'
      : '没炼成:产物未能入包，请检查背包后重试';
  }
  return '没炼成:炉子没有给出可取的结果';
}

function resultLine(r: unknown, confirmedCollection = false): string {
  if (!isRecord(r) || r.route !== 'discovered' || textOr(r.jobId, '') === '') return UNCONFIRMED_RESULT;
  if (r.ok === false && r.itemId === null) return failedResultLine(r.message);
  // Only the gated phone receipt can display paid output with an unnamed old recipe.
  const name = textOr(r.itemName, confirmedCollection && typeof r.itemName === 'string' ? ODDITY_FALLBACK_NAME : '');
  if (r.ok !== true || !isPosInt(r.itemId) || !Number.isSafeInteger(r.itemId) || name === '') return UNCONFIRMED_RESULT;
  // 已交付的这一件可以显示。旧 firstDiscovery 只是缓存未命中，不是正式的首发现凭证。
  return `炼成 ${name}`;
}

function resultsLine(results: readonly unknown[], confirmedCollection = false): string {
  return results.length === 0 ? '这一炉没有可取的结果'
    : Array.from(results, (row) => resultLine(row, confirmedCollection)).join(';');
}

/** 回执转一行话(纯);不是炼金回执 / 失败回执 / 看不懂 ⇒ `null`(失败交给通用回执文案,不造第二份)。 */
export function alchemyReceiptLine(receipt: AlchemyReceiptLike): string | null {
  const e = receipt.effect;
  if (receipt.ok !== true || !isRecord(e)) return null;
  switch (e.phase) {
    case 'brewing':
      return '炼制中…出炉后会自动取回,也可以点「取回」看看';
    case 'idle':
      return '炉子是空的:先选 2~4 件材料再投炉';
    case 'done':
      if (Array.isArray(e.results)) return resultsLine(e.results);
      if (e.route === 'template' || e.route === 'known') return synthLine(e);
      return null;
    default:
      return null;
  }
}

/**
 * 投炉回执到了之后,已选材料要不要清掉。
 * 只有「合成」回执清空:同步出货(route 为 template / known)或登记了炼制(route 为 discovering)。
 * 取回回执(带 results)、被拒、看不懂的回执都不动 —— 没投进去时,玩家改一改还能再投。
 * 判别看 `route` 而不是 `results` 有无:取回回 brewing 时同样带 `results`。
 */
export function pickAfterReceipt(pick: AlchemyPick, receipt: AlchemyReceiptLike): AlchemyPick {
  const e = receipt.effect;
  if (!receipt.ok || !isRecord(e)) return pick;
  const synth = (e.phase === 'done' && (e.route === 'template' || e.route === 'known'))
    || (e.phase === 'brewing' && e.route === 'discovering');
  return synth ? EMPTY_PICK : pick;
}

/* ═══════════════════════════ 2b. 奇物取名 ═══════════════════════════ */

/** 奇物(玩家炼出来的、不在内容表里的物品)的 id 下限。实测奇物 id 形如 151212035。 */
export const ODDITY_ID_MIN = 10_000_000;
/** 内容表与回执都查不到名字的奇物显示成这个。 */
export const ODDITY_FALLBACK_NAME = '未命名奇物';

/** 同名奇物的区分后缀从 id 十进制的尾几位取起;尾数撞了才加长(见 `disambiguateNames`)。 */
export const ODDITY_SUFFIX_DIGITS = 4;

const isOddityId = (id: number): boolean => isPosInt(id) && id >= ODDITY_ID_MIN;
const idTail = (id: number, width: number): string => String(id).slice(-width);

/**
 * 同名奇物的区分(纯,不改入参):返回与入参等长等序的显示名。
 *
 * 为什么需要:奇物 id 是 `forgedItemIdOf(配方哈希)`,不同配方的 id 不同;可名字由 LLM 起(降级取名器也是确定性的),
 * 不同配方完全可能同名。面板按 id 列行、行上只写名字 ⇒ 玩家分不出哪行是哪个,点错一行就把另一件奇物投进炉子。
 *
 * 规则:
 * - 只给**奇物**加后缀:同名组里(按 id 去重后)有 2 件以上、且其中有奇物时,每件奇物写成「名字·id 尾 4 位」。
 *   内容表物品永远原名(内容表名字全表唯一,实测 329 件 0 个重名组),所以奇物撞了内容表物品的名字时,是奇物让步。
 * - 后缀只由 **id 本身**决定,与行序、背包里还有谁无关 ⇒ 同一个 id 刷新 / 重排后仍是同一后缀。
 *   唯一会变的是同名的另一件用完了(不再同名 ⇒ 回到原名),或另一件的尾 4 位恰与自己相同(这一组一起加长到分得开为止,
 *   保留前导 0;长度只与这一组的 id 有关,不与行序有关)。
 * - 不同名不加后缀;只有一件也不加。
 */
export function disambiguateNames(entries: readonly { readonly id: number; readonly name: string }[]): string[] {
  const idsByName = new Map<string, number[]>();
  for (const e of entries) {
    const ids = idsByName.get(e.name);
    if (ids === undefined) idsByName.set(e.name, [e.id]);
    else ids.push(e.id);
  }
  const widthByName = new Map<string, number>();
  for (const [name, ids] of idsByName) {
    const distinct = [...new Set(ids)];
    const oddities = distinct.filter(isOddityId);
    if (distinct.length < 2 || oddities.length === 0) continue;
    const longest = Math.max(...oddities.map((id) => String(id).length));
    let width = ODDITY_SUFFIX_DIGITS;
    /* `width < longest` 兜住终止:取满整串 id 时必然互不相同。 */
    while (width < longest && new Set(oddities.map((id) => idTail(id, width))).size < oddities.length) width += 1;
    widthByName.set(name, width);
  }
  return entries.map((e) => {
    const width = widthByName.get(e.name);
    return width !== undefined && isOddityId(e.id) ? `${e.name}·${idTail(e.id, width)}` : e.name;
  });
}

/** 存储里至多留多少条奇物名字:超出挤掉最早学到的,免得无限增长撑爆浏览器配额。 */
export const ODDITY_NAMES_MAX = 500;
/** 一个奇物名字至多多少字:服务端 `MAX_ITEM_NAME_LEN` 是 16,这里留一倍余量;更长的一律当脏数据丢掉,不往屏上画。 */
export const ODDITY_NAME_MAX_LEN = 32;
const ODDITY_NAMES_KEY_PREFIX = 'alchemy-oddity-names:v1:';

/** `window.localStorage` 的最小子集:本文件不碰任何全局,由装配根把存储对象递进来。 */
export interface OddityStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 奇物名字表的持久化口:名字存哪、按谁存。 */
export interface OddityStoreOpts {
  /** 存储对象;取不到(手机私密模式会抛)/ 没有 ⇒ 名字只活在本场内存里。 */
  readonly storage: OddityStorage | null;
  /** 联机的服务端地址(带不带 `?userId=` 都行,查询串不进键);单机为 `null` ⇒ 不存。 */
  readonly serverUrl: string | null;
  /** 身份模块给的 userId;不写玩家姓名之类的个人信息进键。 */
  readonly userId: string;
}

/**
 * 奇物名字表在存储里的键(纯):只由「服务端地址(去掉查询串与片段)+ userId」决定;缺任何一个 ⇒ `null`(不存)。
 * 奇物 id 是各服务端自己按配方哈希派生的,所以换服务端必须换键;两个号的背包不同,所以换 userId 也换键。
 */
export function oddityNamesKey(serverUrl: string | null, userId: string): string | null {
  const base = (serverUrl ?? '').split(/[?#]/, 1)[0]!.trim();
  if (base === '' || userId === '') return null;
  return `${ODDITY_NAMES_KEY_PREFIX}${base}|${userId}`;
}

/** 存储 / 服务端补发表里的键:纯十进制正整数(不认 "1e9" / "-5" / "1.5" / "0x10"),且落在奇物段内;否则 `null`。 */
const oddityIdOfKey = (k: string): number | null => {
  if (!/^[1-9]\d*$/.test(k)) return null;
  const id = Number(k);
  return Number.isSafeInteger(id) && id >= ODDITY_ID_MIN ? id : null;
};

export interface ItemNames {
  /** 从炼金回执里记名字(只认 §2 的两种形状;被拒 / 失败 / 缺字段的不记)。 */
  remember(receipt: AlchemyReceiptLike): void;
  /** 一次学一批「奇物 id(十进制串)→ 名字」(服务端补发的名字表):只认合格条目,垃圾入参不崩。 */
  learnTable(table: unknown): void;
  /** 物品 id → 显示名:内容表优先,再查回执记下的,再给奇物兜底;都没有 ⇒ `undefined`。 */
  nameOf(id: number): string | undefined;
}

/**
 * 物品名字表:内容表优先 ⇒ 回执里记下的 ⇒ 奇物兜底 ⇒ 其余 `undefined`(调用方自己退回「物品 id」/「#id」,现状不变)。
 * 奇物的名字只存在于回执里(同步完成的 `effect.itemName`、取回的 `results[].itemName`),内容表里没有;
 * 只记成功的:被拒 / 结果 `ok` 不是布尔 true / `itemId` 不是正整数 / 名字不是非空串(或超 `ODDITY_NAME_MAX_LEN` 字)的一概不记。
 *
 * 刷新页面后背包帧只有 id、没有名字(`{t:'inventory'}` 只带 id → 件数)。给了 `store` 就把奇物名字按 id 存进存储
 * (键 = 服务端地址 + userId,见 `oddityNamesKey`),下次建表时读回;没给 / 存储坏 / 读到脏数据 ⇒ 空表,奇物回到「未命名奇物」
 * 直到下一条带名字的回执。存储里至多留最近学到的 `ODDITY_NAMES_MAX` 条(同场内按学到的先后挤;
 * ⚠️ JSON 对象的整数键读回来是按 id 升序的,所以跨刷新后「谁更早」退化成「谁的 id 更小」—— 只在超过上限时才有影响,id 是哈希,等同随机挤)。
 *
 * ⚠️ 这条兜底只覆盖**自己炼出来的**奇物:`DROP_ITEM` / `PICKUP_ITEM` 只验背包账面、不验内容表,奇物能流进别人的背包,
 * 别人的客户端永远收不到那条回执。要补齐得服务端在背包下行里带名字表,客户端那头的落点就是 `learnTable`(WS-FND-260 汇报里有补丁文本)。
 */
export function createItemNames(builtin: (id: number) => string | undefined, store?: OddityStoreOpts): ItemNames {
  const learned = new Map<number, string>();
  const storage = store?.storage ?? null;
  const key = store === undefined ? null : oddityNamesKey(store.serverUrl, store.userId);
  /** 合格的名字:非空串(去首尾空白)且不超长;否则 `''`。 */
  const cleanName = (name: unknown): string => {
    const n = textOr(name, '');
    return n.length <= ODDITY_NAME_MAX_LEN ? n : '';
  };
  /** 学一条;返回「奇物段的表是不是真的变了」(决定要不要写存储)。同 id 同名 ⇒ 没变,也不挪位置;换名 ⇒ 挪到最新。 */
  const learn = (id: unknown, name: unknown): boolean => {
    const n = cleanName(name);
    if (!isPosInt(id) || n === '' || learned.get(id) === n) return false;
    learned.delete(id);
    learned.set(id, n);
    return isOddityId(id);
  };
  /** 把奇物段的表写回存储(最近学到的至多 `ODDITY_NAMES_MAX` 条)。没有存储 / 没有键 ⇒ 不写;写抛(满了 / 被禁)⇒ 名字只活在本场内存里。 */
  const persist = (): void => {
    if (storage === null || key === null) return;
    const table: Record<string, string> = {};
    for (const [id, n] of [...learned].filter(([i]) => isOddityId(i)).slice(-ODDITY_NAMES_MAX)) table[String(id)] = n;
    try {
      storage.setItem(key, JSON.stringify(table));
    } catch {
      /* 写满 / 被禁:不影响本场显示 */
    }
  };
  if (storage !== null && key !== null) {
    try {
      const parsed: unknown = JSON.parse(storage.getItem(key) ?? 'null');
      if (isRecord(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          const id = oddityIdOfKey(k);
          if (id !== null) learn(id, v);
        }
      }
    } catch {
      /* 读抛(私密模式)/ 不是 JSON ⇒ 空表 */
    }
  }
  return {
    remember(receipt) {
      const e = receipt.effect;
      if (!receipt.ok || !isRecord(e)) return;
      let changed = false;
      if (Array.isArray(e.results)) {
        for (const r of e.results) if (isRecord(r) && r.ok === true && learn(r.itemId, r.itemName)) changed = true;
      } else if (e.phase === 'done' && (e.route === 'template' || e.route === 'known')) {
        changed = learn(e.itemId, e.itemName);
      }
      if (changed) persist();
    },
    learnTable(table) {
      if (!isRecord(table)) return;
      let changed = false;
      for (const [k, v] of Object.entries(table)) {
        const id = oddityIdOfKey(k);
        if (id !== null && learn(id, v)) changed = true;
      }
      if (changed) persist();
    },
    nameOf(id) {
      const b = builtin(id);
      if (typeof b === 'string' && b.trim() !== '') return b;
      const l = learned.get(id);
      if (l !== undefined) return l;
      return isPosInt(id) && id >= ODDITY_ID_MIN ? ODDITY_FALLBACK_NAME : undefined;
    },
  };
}

/* ═══════════════════════════ 3. 轮询调度 ═══════════════════════════ */

/** 轮询状态:`active` 表示有一炉在等取回;`collectsSent` 是本轮已安排发出的 `collect` 次数。 */
export interface AlchemyBrewState {
  readonly active: boolean;
  readonly collectsSent: number;
}

export const IDLE_BREW: AlchemyBrewState = { active: false, collectsSent: 0 };

export interface AlchemyBrewStep {
  readonly state: AlchemyBrewState;
  /** 给玩家读的一行话;没有新话说为 `null`。 */
  readonly line: string | null;
  /** `true` ⇒ 调用方应在 `ALCHEMY_POLL_INTERVAL_MS` 之后发一次 `collect`。 */
  readonly poll: boolean;
}

const POLL_CAPPED_LINE = '炼制还没出炉:过一会儿点「取回」再看';

/**
 * 轮询调度(纯):收一条炼金回执,给出新状态、一行话、要不要再取一次。
 *
 * - `brewing` ⇒ 继续轮询(已在轮询时不重复刷「炼制中」,免得 80 次把飘字条刷满);发满 80 次就封顶并让玩家手点「取回」
 * - `idle` / `done`(取回的结果)⇒ 停并清零
 * - 任何拒绝 ⇒ 停并清零(话由通用回执文案说)
 * - 看不懂的回执(含旧形态)⇒ 状态不动、不新排轮询
 */
export function brewStep(state: AlchemyBrewState, receipt: AlchemyReceiptLike): AlchemyBrewStep {
  const unchanged: AlchemyBrewStep = { state, line: null, poll: false };
  if (!receipt.ok) return state.active ? { state: IDLE_BREW, line: null, poll: false } : unchanged;
  const e = receipt.effect;
  if (!isRecord(e)) return unchanged;
  const line = alchemyReceiptLine(receipt);
  switch (e.phase) {
    case 'brewing': {
      const sent = state.active ? state.collectsSent : 0;
      if (sent >= ALCHEMY_POLL_MAX) return { state: { active: false, collectsSent: sent }, line: POLL_CAPPED_LINE, poll: false };
      return { state: { active: true, collectsSent: sent + 1 }, line: state.active ? null : line, poll: true };
    }
    case 'idle':
      return { state: IDLE_BREW, line, poll: false };
    case 'done':
      /* 带 results 的是「取回」的结果 ⇒ 这一炉了结;同步出货(template / known)不碰在途的炼制。 */
      return Array.isArray(e.results) ? { state: IDLE_BREW, line, poll: false } : { state, line, poll: false };
    default:
      return unchanged;
  }
}

/** 轮询驱动的注入端口:时间与发送都由调用方给,本文件不读时钟。 */
export interface AlchemyBrewPorts {
  /** 发一次 `collect`;返回 `false` ⇒ 链路没开,轮询据此停。 */
  readonly sendCollect: () => boolean;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly onLine: (line: string) => void;
}

export interface AlchemyBrew {
  /** 喂一条炼金回执(`ok` 与否都喂)。 */
  onResult(receipt: AlchemyReceiptLike): void;
  /** 断线 / 关面板:停掉定时器。 */
  cancel(): void;
  readonly active: boolean;
  readonly collectsSent: number;
}

/** 把 `brewStep` 接上定时器与发送端口。任一时刻至多一个在排的定时器,回执没到不抢发下一次。 */
export function createAlchemyBrew(ports: AlchemyBrewPorts): AlchemyBrew {
  let state: AlchemyBrewState = IDLE_BREW;
  let timer: unknown = null;

  const stopTimer = (): void => {
    if (timer === null) return;
    ports.clearTimer(timer);
    timer = null;
  };
  const fire = (): void => {
    timer = null;
    if (!state.active) return;
    if (!ports.sendCollect()) {
      state = IDLE_BREW;
      ports.onLine('连接断了:重连后点「取回」看炼制结果');
    }
  };

  return {
    onResult(receipt) {
      const step = brewStep(state, receipt);
      state = step.state;
      if (step.line !== null) ports.onLine(step.line);
      if (step.poll) {
        stopTimer();
        timer = ports.setTimer(fire, ALCHEMY_POLL_INTERVAL_MS);
      } else if (!state.active) {
        stopTimer();
      }
    },
    cancel() {
      stopTimer();
      state = IDLE_BREW;
    },
    get active() { return state.active; },
    get collectsSent() { return state.collectsSent; },
  };
}

/* ═══════════════════════════ 4. DOM 薄壳 ═══════════════════════════ */

/**
 * 装配根(main.ts)递进来的端口:本文件不读任何全局会话。
 * ⚠️ 「能不能点 / 点了拒不拒 / 回执怎么读」全在上面的纯函数里,这里不许再判一遍,
 * 否则面板亮着、点下去被拒(与 `touch_actions.ts` 同一条纪律)。
 */
export interface AlchemyPanelPorts {
  /** 背包(按物品 id 升序),与键盘链路是同一份。 */
  readonly bag: () => readonly { readonly id: number; readonly count: number }[];
  /** 物品 id → 显示名;查不到返回 `undefined`。 */
  readonly nameOf: (id: number) => string | undefined;
  /** 投炉:与键盘 `3` 是同一个 `ActionEntry.useAlchemyFurnace`;返回「是否真的发出」。 */
  readonly brew: (itemIds: readonly number[]) => boolean;
  /** 取回:`{ collect: true }`;返回「是否真的发出」。 */
  readonly collect: () => boolean;
  /** 写进 main 的 `lastAction`(调试 HUD / 自检读它)。 */
  readonly say: (text: string) => void;
  /**
   * 奇物名字的持久化口(可选,缺省 ⇒ 名字只活在本场内存里,与 WS-FND-249 / 253 的行为逐位相同)。
   * 给了它,回执里学到的奇物名字会按「服务端地址 + userId」存进 `storage`,刷新页面后读回。
   */
  readonly oddityStore?: OddityStoreOpts;
  /**
   * 面板由「收起」变「展开」的那一刻调一次(收起不调):给装配根做「同一时刻只展开一张」的互斥。
   * 触屏悬赏面板的卡片与本面板同一个位置(left 8 / top 56 / 宽 min(340, 100vw - 172)),叠着打开时
   * 后挂载的盖在上面、被盖住的那张仍 `pointer-events:auto`(WS-FND-296 修前实测两张同为 display:block、`hitAt` 同真)。
   * 缺省 ⇒ 无人通知,行为与加这个端口之前逐位相同。
   */
  readonly onOpened?: () => void;
}

/** The normal session has matched a FULL and own inventory to this welcome. */
interface AlchemyOwner {
  readonly session: object;
  readonly epoch: number;
  readonly roomId: string;
  readonly actorId: string;
}

type RetiredAlchemySend = AlchemySentAction & Readonly<{ owner: AlchemyOwner }>;

export interface AlchemyPanel {
  /** Optional normal-room integration; stand-alone callers keep the original behavior. */
  bindConnection(read: () => AlchemyOwner | null, wait?: () => string | null): void;
  /** Accepted welcome; a repeated physical socket cannot label its old replies. */
  welcomeChanged(repeated: boolean, sent?: RetiredAlchemySend): void;
  /** A genuine transport/welcome loss, not a transient stale world snapshot. */
  connectionLost(sent?: RetiredAlchemySend): void;
  /** Only while reconciling an old attempt, before a deliberate fresh start. */
  blocksLegacyBrew(): boolean;
  mount(root: HTMLElement): void;
  /** 屏幕点是否落在本组控件上(给「UI 先于摇杆 / 攻击」的互斥判定用)。 */
  hitAt(x: number, y: number): boolean;
  /** 每个 HUD 帧调一次:背包换了才重画,没换几乎零开销。 */
  update(): void;
  /** 面板此刻是否展开(与悬赏面板同形;给装配根做互斥判断)。 */
  isOpen(): boolean;
  /**
   * 收起面板(幂等;关着时无副作用、不触发 `onOpened`)。只改显示,**不清**未提交的选材:
   * 被悬赏面板互斥收起后再打开,「已选几件」还在(WS-FND-296)。
   */
  close(): void;
  /**
   * 登记「收起 → 展开」通知(只在那一刻同步调,收起 / `close()` 都不调;可登记多个),与 `ports.onOpened` 是同一时刻的同一事件。
   * 给装配根接「炼金展开 ⇒ 收起触屏合成面板」(WS-FND-307):合成面板与本面板、悬赏面板叠在同一块屏幕上。
   * 另开一个登记口而不是再塞进 `onOpened`:`onOpened` 的接线(悬赏)被 WS-FND-296 / 305 逐字钉住。
   */
  subscribeOpened(fn: () => void): void;
  /** 当前已发送的本地票无法结清，不当作炉子回执。 */
  markResultUnconfirmed(): void;
  /** 喂一条 `USE_ALCHEMY_FURNACE` 回执(成功 / 被拒都喂)。 */
  onResult(receipt: AlchemyReceiptLike): void;
  /** 物品 id → 显示名(内容表优先,再查回执记下的;给热键栏共用)。空桩:只查内容表。 */
  nameOf(id: number): string | undefined;
  /**
   * 一次学一批「奇物 id(十进制串)→ 名字」(服务端在背包下行里补发的名字表,见 WS-FND-260 汇报的补丁文本):
   * 只认合格条目,垃圾入参不崩;面板开着就立刻重画。
   */
  learnNames(table: unknown): void;
  dispose(): void;
}

const RECOVERY_LINE = '上次投炉结果未确认。可点「取回」，或核对背包后点「另开」。';
const COLLECT_RECOVERY_LINE = '上次取回结果未确认。请核对背包，再手动点「取回」或「另开」。';
const MANUAL_COLLECT_REFUSAL_LINE = '这次取回未执行。';
const MANUAL_COLLECT_WAIT_LINE = '这次取回待确认。';
const RECOVERY_WAIT_LINE = '这次取回还没确认。点「停止」只停止等待，不会撤销或重发。';
const RECOVERY_STOPPED_LINE = '这次取回结果仍未知。请核对背包，重新进入后再试。';
const REPEATED_WELCOME_LINE = '连接收到重复入场信息。上次炼制可能仍在途，请刷新重连，核对背包后手动点「取回」。';

function recoveryCollectLine(receipt: AlchemyReceiptLike, onlyDelivered = false): string | null {
  if (receipt.ok === false) return '这次取回未确认。';
  const e = receipt.effect;
  if (receipt.ok !== true || !isRecord(e) || !Array.isArray(e.results)) return null;
  if (e.phase === 'done' && e.results.length > 0) {
    const shown = onlyDelivered ? e.results.filter((row) => isRecord(row) && row.ok === true) : e.results;
    if (shown.length === 0) return null;
    const other = shown.length === e.results.length ? '' : '；其余未确认入包。';
    return `这次取回：${resultsLine(shown, true)}${other}`;
  }
  if (e.results.length !== 0) return null;
  if (e.phase === 'brewing') return '炉里还有在炼的成品，可稍后手动取回。';
  return e.phase === 'idle' ? '这次没有可取的成品。' : null;
}

const NOTICE_MS = 3500;
const S_LAYER = 'position:fixed;inset:0;pointer-events:none;z-index:22;'
  + "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans SC',sans-serif;color:#fff8ec;";
const S_CARD = 'position:absolute;background:#3e2723;border:2px solid #f6d9a8;'
  + 'border-radius:14px;box-shadow:0 3px 0 rgba(62,39,35,.5);box-sizing:border-box;'; /* 底色不透明(G105):带透明度时血量卡和主线字会透上来,和面板里的字混在一起 */
/*
 * ★ 入口钮的位置(WS-FND-249 起,版面由 WS-FND-226 的相交判据看守):
 *   此前挂在 right:148 / bottom:150,正好落进「提示卡(bottom 124..180)与合成飘字(186..242)」靠左的那条带的右端,
 *   带与圆钮列只隔 8px,所以同高就必相交 —— 真浏览器 390×844 / 360×640 量到压住整蛊提示卡 56×30px,点被遮处打开了炼金面板。
 *   现在放在圆钮列正上方、飘字条(bottom 244..300)再往上 8px(bottom 308),右锚与圆钮列对齐。
 */
const S_ENTRY = 'position:absolute;right:calc(12px + env(safe-area-inset-right,0px));'
  + 'bottom:calc(308px + env(safe-area-inset-bottom,0px));width:56px;height:56px;'
  + 'border-radius:50%;display:flex;align-items:center;justify-content:center;'
  + 'font-size:15px;font-weight:800;background:rgba(255,248,236,.94);color:#3e2723;'
  + 'border:3px solid #3e2723;box-shadow:0 3px 0 rgba(62,39,35,.5);'
  + 'pointer-events:auto;cursor:pointer;-webkit-user-select:none;user-select:none;touch-action:none;';
/**
 * 一行材料:≥48px 高,整行都是点击热区。
 * `touch-action:pan-y`:手指落在行上竖向拖动时列表要能滚(与 `touch_actions.ts` 的合成列表同一做法);
 * 行用 `click` 触发(见 `onClick`),拖动滚动不会误选。
 */
const S_ROW = 'min-height:48px;box-sizing:border-box;padding:6px 10px;display:flex;align-items:center;'
  + 'justify-content:space-between;gap:8px;border-top:1px solid rgba(246,217,168,.25);cursor:pointer;'
  + 'touch-action:pan-y;';
/** 按钮的共同样式:高度取 `ALCHEMY_TOUCH_MIN_PX`,宽度不小于它。 */
const S_BTN_BASE = `min-height:${ALCHEMY_TOUCH_MIN_PX}px;min-width:${ALCHEMY_TOUCH_MIN_PX}px;box-sizing:border-box;`
  + 'padding:0 10px;display:flex;align-items:center;justify-content:center;border-radius:10px;'
  + 'font-size:15px;font-weight:800;background:#f6d9a8;color:#3e2723;cursor:pointer;'
  + '-webkit-user-select:none;user-select:none;';
/** 面板底部的按钮:`pointerdown` 即触发,用不着滚动手势。 */
const S_BTN = S_BTN_BASE + 'touch-action:none;';
/** 列表行里的「−」:抬手(click)才算点,所以手指落在它上面时列表仍要能竖向滚。 */
const S_BTN_IN_LIST = S_BTN_BASE + 'touch-action:pan-y;';

function el(css: string, text = ''): HTMLElement {
  const e = document.createElement('div');
  e.style.cssText = css;
  e.textContent = text;
  return e;
}

/** 按下即触发(按钮用):吃掉事件,别让它穿到摇杆 / 攻击那一层。 */
function onTap(target: HTMLElement, fn: () => void): void {
  target.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    fn();
  });
}

/**
 * 抬手才算点(列表行用):浏览器只在「按下、抬起且没被当成拖动」时才合成 `click`,
 * 手指在长列表上竖向拖动滚动就不会误选(与 `touch_actions.ts` 的合成列表同一做法,不另造位移阈值)。
 * 要 `stopPropagation`:行里的「−」抬手时 `click` 会冒泡到整行,否则减一件的同时又加一件。
 */
function onClick(target: HTMLElement, fn: () => void): void {
  target.addEventListener('click', (ev) => {
    ev.stopPropagation();
    fn();
  });
}

export function createAlchemyPanel(ports: AlchemyPanelPorts): AlchemyPanel {
  let els: {
    layer: HTMLElement; entry: HTMLElement; panel: HTMLElement; picked: HTMLElement; list: HTMLElement;
    status: HTMLElement; brewBtn: HTMLElement; collectBtn: HTMLElement; clearBtn: HTMLElement; notice: HTMLElement;
  } | null = null;
  let open = false;
  /** 「收起 → 展开」通知的订阅者(装配根登记,用来收起触屏合成面板;WS-FND-307)。 */
  const openedSubs: Array<() => void> = [];
  /**
   * 投炉已发出、炼金回执还没到。`brew.active` 要等 brewing 回执才为真,回执前的连点会发出第二条,
   * 它会被服务端拒「炉子正忙」,而任何拒绝都会让轮询停下 —— 等于丢了在炼的那一炉。
   * 收到任何炼金回执(成功 / 被拒都算)或卸载时清零;没发出去(断线)不置位。
   */
  let inflight = false;
  let readOwner: (() => AlchemyOwner | null) | null = null;
  let readWait: (() => string | null) | undefined;
  let owner: AlchemyOwner | null = null;
  let paintedFor: AlchemyOwner | null = null;
  let paintedBrew: { entry: HTMLElement; owner: AlchemyOwner; itemIds: readonly number[] } | null = null;
  let paintedStopWaiting = false;
  let ready = true;
  let receivesForOwner = false;
  let repeatedWelcome = false;
  let recovery = false;
  let recoveryWasCollect = false;
  let recoveryCollectPending = false;
  let stoppedWaiting = false;
  let pollStoppedOnSend = false;
  let pick: AlchemyPick = EMPTY_PICK;
  let line = '';
  let lineIsCollectReceipt = false;
  let latestOwnCollect: string | null = null;
  let manualCollect: { owner: AlchemyOwner; entry: HTMLElement; replacesRefusal: boolean } | null = null;
  let unconfirmedLine: string | null = null;
  let bagSig = '';
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  /** 材料行与(经 `nameOf` 对外交给)热键栏共用的名字表。 */
  const names = createItemNames(ports.nameOf, ports.oddityStore);

  /** 收掉飘字条并停掉它的计时。 */
  const hideNotice = (): void => {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = null;
    if (els !== null) els.notice.style.display = 'none';
  };

  /**
   * 展开 / 收起面板。展开时飘字条立刻收掉:面板里的状态行已经是同一句话,
   * 而飘字条水平居中(宽 ~195px 起),在窄屏上会压进面板(left 8..226)的材料行。
   * 展开时再通知装配根(`ports.onOpened`,只在展开路径上调一次,收起不调),由它收起占同一位置的悬赏面板(WS-FND-296)。
   * 同一时刻还会通知 `subscribeOpened` 登记的订阅者(装配根用它收起触屏合成面板,WS-FND-307;同样只在展开路径上调)。
   * 收起只改显示,不清 `pick`:被互斥收起后重开,未提交的选材还在。
   */
  const setOpen = (next: boolean): void => {
    open = next;
    if (els !== null) els.panel.style.display = open ? 'block' : 'none';
    if (open) { hideNotice(); ports.onOpened?.(); }
    if (open) { for (const fn of openedSubs) fn(); }
    render();
  };

  const say = (text: string): void => {
    line = text;
    lineIsCollectReceipt = false;
    ports.say(text);
    if (els !== null) {
      els.notice.textContent = text;
      if (open) {
        hideNotice();
      } else {
        els.notice.style.display = 'block';
        if (noticeTimer !== null) clearTimeout(noticeTimer);
        const notice = els.notice;
        noticeTimer = setTimeout(() => { if (els?.notice === notice) notice.style.display = 'none'; }, NOTICE_MS);
      }
    }
    render();
  };

  const brew = createAlchemyBrew({
    sendCollect: () => {
      const sent = ports.collect();
      // The browser can refuse a send before the close event arrives.
      if (!sent && readOwner !== null) pollStoppedOnSend = true;
      return sent;
    },
    setTimer: (fn, ms) => {
      const bound = readOwner !== null;
      const scheduledOwner = owner, controls = els?.entry;
      return setTimeout(() => {
        if (bound) {
          if (readOwner === null || scheduledOwner === null || owner !== scheduledOwner ||
              els?.entry !== controls || repeatedWelcome || !receivesForOwner) return;
          const wait = readWait?.();
          if (wait != null || readOwner() !== scheduledOwner) {
            // This poll is dropped, never queued behind a click or handshake.
            line = wait ?? '人物和背包暂未同步，请同步后手动点「取回」。';
            lineIsCollectReceipt = false;
            render();
            return;
          }
        }
        fn();
      }, ms);
    },
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    onLine: say,
  });

  function stopOldLink(sent?: RetiredAlchemySend): void {
    manualCollect = null;
    if (sent !== undefined) owner = sent.owner;
    if (owner !== null && (sent !== undefined || inflight || brew.active || pollStoppedOnSend)) {
      recovery = true;
      recoveryWasCollect = sent?.kind === 'collect';
      pick = EMPTY_PICK;
    }
    brew.cancel();
    inflight = false;
    recoveryCollectPending = false;
    stoppedWaiting = false;
    pollStoppedOnSend = false;
    ready = false;
    receivesForOwner = false;
    paintedFor = null;
    paintedBrew = null;
    paintedStopWaiting = false;
    line = '';
    lineIsCollectReceipt = false;
    latestOwnCollect = null;
    unconfirmedLine = null;
    hideNotice();
  }

  function syncConnection(): boolean {
    if (readOwner === null) return false;
    const next = repeatedWelcome ? null : readOwner();
    const wasReady = ready;
    const sameSocket = next !== null && owner !== null
      && next.session === owner.session && next.epoch === owner.epoch;
    // A lost admitted socket cannot become the new proof for its own old untagged replies.
    if (next === null || (sameSocket && !receivesForOwner)) {
      ready = false;
      return wasReady;
    }
    const sameSeat = owner !== null && next.session === owner.session
      && next.actorId === owner.actorId && next.roomId === owner.roomId;
    if (owner !== null && (!sameSocket || !sameSeat)) {
      stopOldLink();
      if (!sameSeat) {
        recovery = false;
        recoveryWasCollect = false;
        pick = EMPTY_PICK;
      }
    }
    if (!sameSocket || !sameSeat) owner = next;
    receivesForOwner = true;
    ready = true;
    return !wasReady || !sameSocket || !sameSeat;
  }

  function ordinaryCollectLine(receipt: AlchemyReceiptLike): string | null {
    // The live admitted socket proves whose mailbox replied, not which click prompted it.
    if (els === null || owner === null || !ready || !receivesForOwner) return null;
    const e = receipt.effect;
    if (receipt.ok !== true || !isRecord(e) || e.route !== undefined || !Array.isArray(e.results)) return null;
    if (e.phase === 'idle' && e.results.length === 0) {
      return latestOwnCollect === null ? null : `当前没有新可取。\n${latestOwnCollect}`;
    }
    if (e.phase !== 'done' || e.results.length === 0) return null;

    const seen = new Set<string>();
    const lines: string[] = [];
    for (const row of e.results) {
      if (!isRecord(row) || typeof row.jobId !== 'string' || row.jobId === ''
        || row.jobId.trim() !== row.jobId || seen.has(row.jobId)) return null;
      const text = resultLine(row, true);
      if (text === UNCONFIRMED_RESULT) return null;
      seen.add(row.jobId);
      lines.push(text);
    }
    // Job IDs belong to the room's current forge book, not to a durable request ledger.
    latestOwnCollect = `最近一次取回：${lines.join(';')}`;
    return latestOwnCollect;
  }

  function rowEl(r: AlchemyRow): HTMLElement {
    const rowOwner = owner, controls = els?.entry;
    const canChoose = (): boolean => {
      syncConnection();
      return ready && !recovery && owner === rowOwner && els?.entry === controls;
    };
    const isDew = r.itemId === DEW_ITEM_ID;
    const row = el(S_ROW + (isDew ? 'cursor:default;' : r.canAdd && !recovery ? '' : 'opacity:.5;'));
    const text = el('flex:1;min-width:0;');
    const countLine = r.picked > 0 ? `持有 ${r.owned} · 已选 ${r.picked}` : `持有 ${r.owned}`;
    text.append(
      el('font-size:15px;font-weight:700;', r.name),
      el('font-size:12px;opacity:.8;', isDew ? `${countLine} · ${DEW_NOT_ACCEPTED}` : countLine),
    );
    row.append(text);
    if (isDew) return row;
    if (r.picked > 0) {
      const minus = el(S_BTN_IN_LIST, '−');
      onClick(minus, () => {
        if (canChoose()) pick = pickReduce(pick, { kind: 'remove', itemId: r.itemId });
        render();
      });
      row.append(minus);
    }
    onClick(row, () => {
      if (canChoose()) pick = pickReduce(pick, { kind: 'add', itemId: r.itemId, owned: r.owned });
      render();
    });
    return row;
  }

  const hasUnansweredCollect = (): boolean =>
    recovery && recoveryCollectPending && receivesForOwner;

  function render(): void {
    paintedBrew = null;
    syncConnection();
    if (els === null) return;
    els.entry.textContent = repeatedWelcome ? '暂停' : ready && recovery ? '核对' : brew.active ? '炼中' : '炼';
    if (!open) return;
    const unanswered = hasUnansweredCollect();
    paintedStopWaiting = unanswered && !stoppedWaiting;
    paintedFor = ready || paintedStopWaiting ? owner : null;
    const bag = ready ? ports.bag() : [];
    const availablePick = ready ? pickPrune(pick, bag) : pick;
    // On the admitted link a newer bag must not turn the draft into a different recipe.
    const missingSelected = readOwner !== null && !recovery && availablePick !== pick;
    if (!missingSelected) pick = availablePick;
    bagSig = bag.map((b) => `${b.id}:${b.count}`).join(',');
    els.list.replaceChildren(...materialRows(bag, pick, names.nameOf).map(rowEl));
    els.picked.textContent = repeatedWelcome ? '炼金已暂停' : !ready ? '正在同步背包…' : recovery ? '请核对本次背包'
      : missingSelected && !inflight && !brew.active ? '原选材料不齐，补齐后再投，或清空重选。'
      : pick.itemIds.length === 0 ? `选 ${ALCHEMY_MIN_PICK}~${ALCHEMY_MAX_PICK} 件材料`
        : `已选 ${pick.itemIds.length} 件(点一行加一件)`;
    const manualWaiting = line === '' && manualCollect?.replacesRefusal === true && ready && receivesForOwner &&
      !recovery && owner === manualCollect.owner && els.entry === manualCollect.entry && readWait?.() != null;
    const statusLine = manualWaiting ? MANUAL_COLLECT_WAIT_LINE : line;
    const normalLine = pick.refused === null ? statusLine : lineIsCollectReceipt || manualWaiting
      ? `${pick.refused}\n${statusLine}` : pick.refused;
    const recoveryPrompt = recoveryWasCollect ? COLLECT_RECOVERY_LINE : RECOVERY_LINE;
    els.status.textContent = repeatedWelcome ? REPEATED_WELCOME_LINE
      : unanswered && stoppedWaiting ? RECOVERY_STOPPED_LINE
      : unconfirmedLine ?? (unanswered ? RECOVERY_WAIT_LINE
        : !ready ? '' : recovery ? `${recoveryPrompt} ${line}`.trim() : normalLine);
    els.brewBtn.textContent = ready && recovery ? '另开' : '投炉';
    els.clearBtn.textContent = paintedStopWaiting ? '停止' : '清空';
    els.clearBtn.style.opacity = repeatedWelcome || (unanswered && !paintedStopWaiting) ? '.45' : '1';
    const brewReady = !missingSelected && pickReady(pick) && !brew.active && !inflight;
    if (ready && receivesForOwner && readOwner !== null && owner !== null && !recovery && brewReady) {
      paintedBrew = { entry: els.entry, owner, itemIds: pick.itemIds };
    }
    els.brewBtn.style.opacity = ready && (recovery ? !recoveryCollectPending : brewReady) ? '1' : '.45';
    els.collectBtn.style.opacity = ready && !recoveryCollectPending ? '1' : '.45';
  }

  function canUseButtons(): boolean {
    syncConnection();
    if (ready && !recoveryCollectPending && (readOwner === null || owner === paintedFor)) return true;
    render();
    return false;
  }

  function tellLocalWait(): boolean {
    const wait = readWait?.();
    if (wait == null) return false;
    say(wait);
    return true;
  }

  /** 投炉:炉子在炼时不再发第二炉 —— 否则服务端回「炉子正忙」,而任何拒绝都会让轮询停下,等于丢了在炼的那一炉。 */
  function brewTap(): void {
    // Only the material draft already shown as ready can own this press.
    const clicked = paintedBrew;
    if (!canUseButtons() || tellLocalWait()) return;
    if (recovery) {
      // This tap only acknowledges that the player has checked. It never sends the old selection.
      recovery = false;
      recoveryWasCollect = false;
      pick = EMPTY_PICK;
      line = '请重新选材料，再投一炉。';
      render();
      return;
    }
    if (brew.active || inflight) { say('炉子还在炼,等它出炉'); return; }
    if (!pickReady(pick)) { say(`先选 ${ALCHEMY_MIN_PICK}~${ALCHEMY_MAX_PICK} 件材料`); return; }
    if (readOwner !== null && (clicked === null || clicked.entry !== els?.entry || clicked.owner !== owner ||
        clicked.itemIds !== pick.itemIds || pickPrune(pick, ports.bag()) !== pick)) {
      render();
      return;
    }
    if (!ports.brew(pick.itemIds)) {
      if (!tellLocalWait()) say('连接断了:重连后再投炉');
      return;
    }
    inflight = true;
    render();
  }

  function collectTap(): void {
    if (!canUseButtons() || tellLocalWait()) return;
    if (recovery) {
      recoveryCollectPending = ports.collect();
      line = recoveryCollectPending ? '' : readWait?.() ?? '这次取回没有发出。';
      render();
      return;
    }
    const clickedOwner = owner, entry = els?.entry, read = readOwner, wait = readWait;
    const refusalToReplace = open && lineIsCollectReceipt && line === MANUAL_COLLECT_REFUSAL_LINE &&
      clickedOwner !== null && read?.() === clickedOwner && wait?.() === null;
    if (!ports.collect()) {
      if (!tellLocalWait()) say('连接断了:重连后再取回');
      return;
    }
    // Only this manual tap owns the native gate's sole actual alchemy send.
    if (clickedOwner !== null && entry !== undefined && owner === clickedOwner && els?.entry === entry &&
        ready && receivesForOwner && readOwner?.() === clickedOwner && readWait?.() != null) {
      const replacesRefusal = refusalToReplace && readOwner === read && readWait === wait &&
        lineIsCollectReceipt && line === MANUAL_COLLECT_REFUSAL_LINE;
      manualCollect = { owner: clickedOwner, entry, replacesRefusal };
      if (replacesRefusal) {
        // The old refusal must not reappear after this flight settles or loses view proof.
        line = '';
        lineIsCollectReceipt = false;
        render();
      }
    }
  }

  function build(layer = el(S_LAYER)): NonNullable<typeof els> {
    const entry = el(S_ENTRY, '炼');
    /* id 给 `client/index.html` 的横屏位置覆盖用(竖屏 bottom 308 会顶进横屏右上触摸条,见 S_ENTRY 的注释)。 */
    entry.id = 'alchemy_entry';
    const panel = el(
      S_CARD + 'display:none;pointer-events:auto;left:8px;top:56px;width:min(340px,calc(100vw - 172px));'
      + 'max-height:calc(100vh - 140px);overflow-y:auto;touch-action:pan-y;',
    );
    /* 按在面板任何地方都不穿到摇杆 / 攻击那一层(材料行改成 click 触发后,行自己不再吃 pointerdown;与 `touch_actions.ts` 的面板同一做法)。 */
    panel.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });
    const picked = el('padding:8px 10px;font-size:14px;font-weight:700;');
    const list = el('');
    const status = el('padding:6px 10px;font-size:13px;min-height:20px;opacity:.9;white-space:pre-line;');
    const buttons = el('display:flex;gap:6px;padding:8px;');
    const brewBtn = el(S_BTN + 'flex:2;', '投炉');
    const collectBtn = el(S_BTN + 'flex:1;', '取回');
    const clearBtn = el(S_BTN + 'flex:1;', '清空');
    const closeBtn = el(S_BTN + 'flex:1;', '关');
    /* 飘字条 top:140 —— 要在顶栏(触摸条 8+44=52px)与窄屏血条卡(index.html 里 top:62px + `WS-FND-226` 实测卡高 74px = 136px)之下,
       修前 top:12 压在顶栏按钮上。数的来源与对拍见 `WS-FND-249` 的 FND249-23(读 index.html 的 62、`layoutTouchBar` 的按钮矩形)。
       两行封顶并裁掉多余(与 `game_hud.ts` 的 S_TEXT_CAP 同一做法),矩形才有上界。 */
    const notice = el(
      S_CARD + 'display:none;left:50%;transform:translateX(-50%);top:calc(140px + env(safe-area-inset-top,0px));'
      + 'max-width:calc(100vw - 24px);max-height:56px;overflow:hidden;line-height:18px;'
      + 'padding:8px 12px;font-size:14px;font-weight:700;',
    );
    buttons.append(brewBtn, collectBtn, clearBtn, closeBtn);
    panel.append(picked, list, status, buttons);
    layer.replaceChildren(entry, panel, notice);

    const current = (fn: () => void): (() => void) => () => {
      if (els?.entry === entry) fn();
    };
    onTap(entry, current(() => { setOpen(!open); }));
    onTap(brewBtn, current(brewTap));
    onTap(collectBtn, current(collectTap));
    onTap(clearBtn, current(() => {
      if (paintedStopWaiting) {
        syncConnection();
        // The player can stop waiting, but this untagged request still fences this socket.
        if (owner === paintedFor && hasUnansweredCollect()) stoppedWaiting = true;
      } else if (canUseButtons() && !recovery) {
        pick = pickReduce(pick, { kind: 'clear' });
      }
      render();
    }));
    onTap(closeBtn, current(() => { setOpen(false); }));
    return { layer, entry, panel, picked, list, status, brewBtn, collectBtn, clearBtn, notice };
  }

  const inside = (e: HTMLElement, x: number, y: number): boolean => {
    if (e.style.display === 'none') return false;
    const r = e.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };

  return {
    bindConnection(read, wait) {
      manualCollect = null;
      readOwner = read;
      readWait = wait;
      render();
    },
    welcomeChanged(repeated, sent) {
      if (readOwner === null || (repeated && repeatedWelcome)) return;
      repeatedWelcome = repeated;
      stopOldLink(sent);
      if (repeated) pick = EMPTY_PICK;
      // Keep the layer order but retire every old control and its closures.
      if (els !== null) {
        els = build(els.layer);
        if (open) els.panel.style.display = 'block';
      }
      render();
    },
    connectionLost(sent) {
      if (readOwner === null) return;
      stopOldLink(sent);
      render();
    },
    blocksLegacyBrew() {
      if (syncConnection()) render();
      return repeatedWelcome || recovery;
    },
    mount(root) {
      if (els !== null) return;
      els = build();
      root.append(els.layer);
      render();
    },
    hitAt(x, y) {
      return els !== null && (inside(els.entry, x, y) || inside(els.panel, x, y));
    },
    update() {
      if (els === null) return;
      if (syncConnection()) { render(); return; }
      if (!open || !ready) return;
      const sig = ports.bag().map((b) => `${b.id}:${b.count}`).join(',');
      if (sig !== bagSig) render();
    },
    nameOf(id) { return names.nameOf(id); },
    isOpen: () => open,
    close: () => { setOpen(false); },
    subscribeOpened(fn) { openedSubs.push(fn); },
    learnNames(table) {
      names.learnTable(table);
      render();
    },
    markResultUnconfirmed() {
      manualCollect = null;
      brew.cancel();
      unconfirmedLine = readWait?.() ?? null;
      if (unconfirmedLine !== null) say(unconfirmedLine);
    },
    onResult(receipt) {
      if (repeatedWelcome) return;
      if (syncConnection()) render();
      // Session delivers only this admitted socket's receipts. During recovery its
      // only possible alchemy send is the explicit collect (no old timer or hotkey).
      if (readOwner !== null && !receivesForOwner) return;
      if (recovery) {
        if (!recoveryCollectPending) return;
        const wasStopped = stoppedWaiting;
        if (wasStopped) {
          // Stop did not cancel the one actual manual collect.
          if (readOwner === null || owner === null || !ready || readOwner() !== owner ||
              readWait?.() !== null || unconfirmedLine !== null) return;
          const e = receipt.effect;
          if (receipt.ok === false && receipt.kind === 'THROTTLED' && e === undefined && isWireText(receipt.reason)) {
            // Room budget refusal precedes mailbox work. Release only this wait, not the old unknown.
            recoveryCollectPending = false;
            stoppedWaiting = false;
            line = MANUAL_COLLECT_REFUSAL_LINE;
            render();
            return;
          }
          if (receipt.ok !== true || receipt.kind !== 'OK' || receipt.reason !== undefined ||
              e?.phase !== 'done' || !Array.isArray(e.results) ||
              !isOwnAlchemySuccess({ kind: 'collect' }, e, ports.nameOf)) return;
          const single = e.results.length === 1 ? e.results[0] : undefined;
          if (isRecord(single) && single.ok === false && single.itemId === null &&
              single.paymentStatus === 'not-applied-missing-materials') {
            // This sole, current collect finished without payment. Do not
            // resolve the previous link's unknown operation or retry it.
            recoveryCollectPending = false;
            stoppedWaiting = false;
            line = '这次取回未扣材料，也没有发放成品。';
            render();
            return;
          }
          if (!e.results.some((row) => isRecord(row) && row.ok === true)) return;
        }
        // A mixed, fully validated receipt can settle this wait without speaking for the other jobs.
        const reply = recoveryCollectLine(receipt, wasStopped);
        if (reply === null) return;
        recoveryCollectPending = false;
        stoppedWaiting = false;
        line = reply;
        if (!wasStopped) names.remember(receipt);
        render();
        return; // Even a legitimate current 'idle' is not a verdict on the old operation.
      }
      pollStoppedOnSend = false;
      /* 任何炼金回执(成功 / 被拒 / 看不懂)都算「投炉有了下文」:不清的话被拒之后「投炉」永远点不动。 */
      const sentMaterialBrew = inflight;
      inflight = false;
      const collectOwner = owner;
      const collectLine = ordinaryCollectLine(receipt);
      const manual = manualCollect;
      manualCollect = null;
      brew.onResult(receipt);
      if (collectLine !== null && owner === collectOwner && ready && receivesForOwner && !recovery) {
        line = collectLine;
        lineIsCollectReceipt = true;
        if (els !== null) els.notice.textContent = collectLine;
        const rows = receipt.effect?.results;
        // Keep the status row in agreement when the generic renderer lacks the owned blank-name proof.
        if (Array.isArray(rows) && rows.some((row) => isRecord(row) && row.ok === true &&
            typeof row.itemName === 'string' && row.itemName.trim() === '')) ports.say(collectLine);
      } else if (sentMaterialBrew && manual === null && collectOwner !== null &&
                 owner === collectOwner && ready && receivesForOwner && !recovery &&
                 unconfirmedLine === null && readOwner?.() === collectOwner && readWait?.() === null &&
                 (isOwnAlchemyLabRefusal(receipt, 'material') ||
                  ('action' in receipt && receipt.action === 'USE_ALCHEMY_FURNACE' &&
                   receipt.ok === false && receipt.effect === undefined && isWireText(receipt.reason) &&
                   (receipt.kind === 'THROTTLED' || receipt.kind === 'PERMISSION')))) {
        // The current material submission was refused before any furnace work.
        line = isOwnAlchemyLabRefusal(receipt, 'material')
          ? '这次没开始炼金，也没扣材料。炼金室确认后可以再投。'
          : '这次投炉未执行，未扣材料，也没发成品。';
        lineIsCollectReceipt = false;
      } else if (manual !== null && owner === manual.owner && els?.entry === manual.entry &&
                 ready && receivesForOwner && !recovery && unconfirmedLine === null &&
                 readOwner?.() === manual.owner && readWait?.() === null &&
                 receipt.ok === false && receipt.effect === undefined && isWireText(receipt.reason) &&
                 (receipt.kind === 'THROTTLED' || receipt.kind === 'PERMISSION' || receipt.kind === 'NOT_IMPLEMENTED')) {
        // The current gate cleared its flight for a rejection before mailbox work.
        line = MANUAL_COLLECT_REFUSAL_LINE;
        lineIsCollectReceipt = true;
      }
      pick = pickAfterReceipt(pick, receipt);
      names.remember(receipt);
      render();
    },
    dispose() {
      inflight = false;
      manualCollect = null;
      readOwner = null;
      readWait = undefined;
      owner = null;
      paintedFor = null;
      paintedBrew = null;
      paintedStopWaiting = false;
      receivesForOwner = false;
      ready = true;
      repeatedWelcome = false;
      recovery = false;
      recoveryWasCollect = false;
      recoveryCollectPending = false;
      stoppedWaiting = false;
      pollStoppedOnSend = false;
      line = '';
      lineIsCollectReceipt = false;
      latestOwnCollect = null;
      brew.cancel();
      if (noticeTimer !== null) clearTimeout(noticeTimer);
      noticeTimer = null;
      els?.layer.remove();
      els = null;
      open = false;
    },
  };
}
