/**
 * 悬赏的客户端折叠与回执人话(WS-FND-269,悬赏板方案 T7)。
 *
 * ## 为什么放在 `stage/`、为什么全是纯函数
 * 头顶的蓝色卷轴 / 灰金锁 / 黄色问号、点接取 / 交付后的中文提示、20 秒一次的列表轮询,
 * 这三件事的「判断」都只取决于服务端回执与背包件数,不取决于 DOM 或 three。
 * 把判断拆成纯函数,node 下就能直接断言;`three/boot.ts`(逐帧给居民挂标识)与 `main.ts`(收回执、发轮询)
 * 只负责把这些函数接上线。本文件不 import `net/`、`three/`、`ui/`,`stage/` 内部只 import `./npc_marks.ts` 的类型。
 *
 * ## 头顶标识的数据从哪来
 * 来自 `BOUNTY_BOARD` 的 `LIST` 回执,**不新增下行报文**(不碰 `ws_server.ts` / `delta.ts`)。
 * 回执只放标量(`npc_talk` 的 `effect` 是标量表),所以 `LIST` 用定长拍平键:
 * `n`(行数)、`trunc`、`now`(服务端当前毫秒),以及每行 `q{i}_id / _npc / _cat / _dt / _rt / _lv / _exp / _lock / _why / _mine / _item / _n`。
 * 键名由服务端 `net/actions/bounty_board.ts#flattenBoardRows` 写、这里的 `parseBountyList` 读,两边各写一份;
 * 客户端不 import 服务端,漂移靠 `tests/WS-FND-269-bounty-marks.test.ts` 的键名对拍抓。
 * `now` 必须带:客户端没有服务端的钟,只有绝对到期时间算不出「还剩多久」,所以 `leftMs = 到期 − 回执里的 now`。
 *
 * ## 为什么失败回执一律按「码」翻译
 * 失败回执没有 `effect`,客户端分不清是接取还是交付失败,只剩 `reason`。
 * 服务端对已知拒绝码写成 `BOUNTY_<码>`;这里只认**整串**匹配 `BOUNTY_<大写码>` 且码在 `BOUNTY_REASON_TEXT` 里的,
 * 其余(开发者长句、坐标、未知新码)一律回一句通用中文,**不回显原文**:玩家屏幕上不许出现英文码或调试句子。
 * 已知码顺带要求刷新板面(板面本来就可能过期);未知码不刷新,免得一个坏码把 LIST 刷成死循环。
 */
import type { NpcQuestFacts } from './npc_marks.ts';

/** 板上一行的客户端视图。字段与服务端拍平键一一对应,见 `parseBountyList`。 */
export interface BountyRowView {
  questId: string;
  npcId: string;
  category: string;
  difficultyTier: number;
  rewardTier: number;
  minLevel: number;
  /** 收到回执那一刻还剩多少毫秒(= 行的 exp − 回执里的服务端 now;客户端不用自己的钟);≤ 0 = 已到期。 */
  leftMs: number;
  locked: boolean;
  /** 服务端机器码(如 LEVEL_TOO_LOW);无则空串。 */
  why: string;
  mine: boolean;
  /** 第一期每张单恰有一个交付目标。 */
  itemId: number;
  need: number;
}

/** 某位居民头顶标识的三个悬赏事实(第四个 `canAccept` 是静态差事,由 `foldNpcFacts` 另收)。 */
export interface BountyNpcFacts { canTurnIn: boolean; hasBounty: boolean; hasLockedBounty: boolean }

/** `ActionResult` 里本文件关心的那部分;`effect` 刻意宽松(来自 JSON,什么都可能有)。 */
export interface BountyReceiptInput {
  action: string;
  ok: boolean;
  kind?: string;
  reason?: string;
  effect?: Readonly<Record<string, unknown>>;
}

export interface BountyReceiptView {
  /** 非 null = 用它整体替换板面(`LIST` 成功,或「这个世界没有板」时的空表)。 */
  rows: BountyRowView[] | null;
  /** 要给玩家看的一行中文;空串 = 不出字。 */
  text: string;
  /** 为真 = 板面可能过期,应立刻再发一次 `LIST`。 */
  refreshList: boolean;
  /** 为真 = 这个世界没有悬赏板:停掉轮询,只在面板打开时才出字。 */
  unavailable: boolean;
}

/** 与服务端 `net/actions/bounty_board.ts#BOUNTY_LIST_MAX_ROWS` 各写一份(客户端不 import 服务端),合并后由对拍判据钉两者相等。 */
export const BOUNTY_ROWS_CAP = 8;
/** 轮询间隔(设计取值,方案 D-12):全房最多 3 张单、居民 2 分钟才发一张,20 秒的陈旧度玩家感觉不到。 */
export const BOUNTY_POLL_MS = 20_000;

const TIER_TEXT: readonly string[] = ['', '一阶', '二阶', '三阶', '四阶', '五阶'];

export function tierLabel(tier: number): string {
  return Number.isInteger(tier) && tier >= 1 && tier <= 5 ? TIER_TEXT[tier] : '未知阶';
}

/**
 * 键是服务端 `BountyAcceptReason` / `BountyTurnInReason`(`npc/bounty_port.ts`)的字面量(不带 BOUNTY_ 前缀)
 * 外加动作层自己的两个码(TOO_FAR / TURN_IN_FAILED);判据从 `bounty_port.ts` 源码解析联合类型逐个对拍,
 * 服务端加新码而这里漏写就红。每条都是纯中文。
 */
export const BOUNTY_REASON_TEXT: Readonly<Record<string, string>> = Object.freeze({
  QUEST_NOT_FOUND: '这张悬赏已经不在板上了',
  NOT_OPEN: '这张悬赏已经有人接走了',
  ALREADY_ACCEPTED: '这张悬赏已经有人接走了',
  QUEST_EXPIRED: '这张悬赏过期了',
  LEVEL_TOO_LOW: '等级还不够接这张悬赏',
  TOO_MANY_ACTIVE: '手上已经有一张悬赏了,先交付它',
  ALREADY_SETTLED: '这张悬赏已经交付过了',
  NOT_ACCEPTED: '这张悬赏你还没接',
  NOT_ACCEPTER: '这张悬赏是别人接的',
  OBJECTIVES_INCOMPLETE: '悬赏的目标还没完成',
  ESCROW_MISSING: '报酬出了问题,请稍后再试',
  MISSING_DELIVERY: '要交付的材料不够',
  INVENTORY_FULL: '背包放不下报酬,先腾点位置',
  TOO_FAR: '离发布者太远,走近一点再来',
  TURN_IN_FAILED: '交付没成功,物品没有动,稍后再试',
});

const GENERIC_FAIL = '悬赏没办成:稍后再试';
const UNAVAILABLE_TEXT = '悬赏暂时不可用(这个世界没有悬赏板,或服务端还没接好)';
const CODE = /^BOUNTY_([A-Z_]+)$/;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * 把服务端 `LIST` 回执(定长拍平键,见 `net/actions/bounty_board.ts#flattenBoardRows`)读回行;坏行跳过,不抛。
 * 头键(`op` / `n` / `now`)坏 ⇒ 整份不要;`n` 夸大只认到 `BOUNTY_ROWS_CAP`;
 * 到期 / 物品 / 数量必须是正数(没有到期时间的不是合法动态悬赏);锁 / 自己的单只认数值 1(服务端只发 0 / 1)。
 */
export function parseBountyList(effect: Readonly<Record<string, unknown>> | undefined): BountyRowView[] {
  if (!isRecord(effect) || effect.op !== 'LIST') return [];
  const n = num(effect.n);
  const now = num(effect.now);
  if (n === null || now === null) return [];
  const out: BountyRowView[] = [];
  const count = Math.min(Math.max(Math.trunc(n), 0), BOUNTY_ROWS_CAP);
  for (let i = 0; i < count; i += 1) {
    const id = str(effect[`q${i}_id`]);
    const exp = num(effect[`q${i}_exp`]);
    const item = num(effect[`q${i}_item`]);
    const need = num(effect[`q${i}_n`]);
    const dt = num(effect[`q${i}_dt`]);
    const rt = num(effect[`q${i}_rt`]);
    const lv = num(effect[`q${i}_lv`]);
    if (id === '' || exp === null || exp <= 0 || item === null || item <= 0 || need === null || need <= 0
      || dt === null || rt === null || lv === null) continue;
    out.push({
      questId: id,
      npcId: str(effect[`q${i}_npc`]),
      category: str(effect[`q${i}_cat`]),
      difficultyTier: dt,
      rewardTier: rt,
      minLevel: lv,
      leftMs: exp - now,
      locked: effect[`q${i}_lock`] === 1,
      why: str(effect[`q${i}_why`]),
      mine: effect[`q${i}_mine`] === 1,
      itemId: item,
      need,
    });
  }
  return out;
}

/**
 * 某位居民头顶该显示什么的事实;没有任何悬赏 ⇒ `undefined`。
 * `hasBounty` = 该居民发布的、此人**能接**的单;`hasLockedBounty` = 只因等级不够而锁着(`why === 'LEVEL_TOO_LOW'`),
 * 到期未清(`QUEST_EXPIRED`)的单不算锁;`canTurnIn` = 我已接、材料够、没到期的单。已到期(`leftMs <= 0`)的一律不算。
 */
export function bountyFactsOf(
  rows: readonly BountyRowView[], npcId: string, have: (itemId: number) => number,
): BountyNpcFacts | undefined {
  let canTurnIn = false;
  let hasBounty = false;
  let hasLockedBounty = false;
  for (const r of rows) {
    if (r.npcId !== npcId || r.leftMs <= 0) continue;
    if (r.mine) {
      if (have(r.itemId) >= r.need) canTurnIn = true;
    } else if (r.locked) {
      if (r.why === 'LEVEL_TOO_LOW') hasLockedBounty = true;
    } else {
      hasBounty = true;
    }
  }
  return canTurnIn || hasBounty || hasLockedBounty ? { canTurnIn, hasBounty, hasLockedBounty } : undefined;
}

/**
 * 把一位居民的事实写进 `boot.ts` 那个**循环外共用**的 `npcFacts`。四个字段每次都写:
 * 只写有悬赏的居民会让上一位的标识留到下一位头上。
 */
export function foldNpcFacts(target: NpcQuestFacts, hasStaticQuest: boolean, bounty: BountyNpcFacts | undefined): void {
  target.canAccept = hasStaticQuest;
  target.canTurnIn = bounty?.canTurnIn ?? false;
  target.hasBounty = bounty?.hasBounty ?? false;
  target.hasLockedBounty = bounty?.hasLockedBounty ?? false;
}

/**
 * `BOUNTY_BOARD` 回执 ⇒ 板面 / 提示 / 是否刷新。别的动作的回执一律不理。
 * 成功与否只看 `ok`,不看 `effect`:失败回执哪怕带着成功形状的 effect,也按失败处理。
 */
export function bountyReceiptOf(
  r: BountyReceiptInput, nameOf: (itemId: number) => string | undefined,
): BountyReceiptView {
  const view = (over: Partial<BountyReceiptView>): BountyReceiptView =>
    ({ rows: null, text: '', refreshList: false, unavailable: false, ...over });
  if (r.action !== 'BOUNTY_BOARD') return view({});
  if (r.ok) {
    const op = r.effect?.op;
    if (op === 'LIST') return view({ rows: parseBountyList(r.effect) });
    if (op === 'ACCEPT') return view({ text: '悬赏接下了:凑齐材料,回到发布者身边点「交付」', refreshList: true });
    if (op === 'TURN_IN') {
      const id = num(r.effect?.rewarded_item);
      const n = num(r.effect?.rewarded_n);
      const name = id === null || id <= 0 ? '' : (nameOf(id) ?? `物品 ${id}`);
      return view({ text: name === '' || n === null ? '交付完成' : `交付完成:获得 ${name} ×${n}`, refreshList: true });
    }
    return view({});
  }
  if (r.kind === 'NOT_IMPLEMENTED') return view({ rows: [], text: UNAVAILABLE_TEXT, unavailable: true });
  if (r.kind === 'PERMISSION') return view({ text: '这个身份不能使用悬赏板' });
  const code = CODE.exec(typeof r.reason === 'string' ? r.reason : '')?.[1];
  const text = code === undefined ? undefined : BOUNTY_REASON_TEXT[code];
  return text === undefined ? view({ text: GENERIC_FAIL }) : view({ text, refreshList: true });
}

/**
 * 这一帧该不该发一次 `LIST`。没连上 ⇒ 不发;从没发过 ⇒ 立刻;之后每满 `BOUNTY_POLL_MS` 一次(刚好到点就发);
 * 钟回拨(`nowMs < lastMs`,重连 / 换页签)视为到点,免得轮询永远停住。`lastMs` 为 0 是真时间点,不是「从未」。
 */
export function bountyPollDue(lastMs: number | null, nowMs: number, connected: boolean): boolean {
  if (!connected) return false;
  if (lastMs === null || nowMs < lastMs) return true;
  return nowMs - lastMs >= BOUNTY_POLL_MS;
}
