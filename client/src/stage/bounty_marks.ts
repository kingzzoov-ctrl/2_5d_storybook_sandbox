/**
 * 悬赏的客户端折叠与回执人话(WS-FND-269,悬赏板方案 T7)。
 *
 * ## 为什么放在 `stage/`、为什么只做读面
 * 头顶的蓝色卷轴 / 灰金锁 / 黄色问号、点接取 / 交付后的中文提示、20 秒一次的列表轮询,
 * 这三件事的「判断」都只取决于服务端回执与背包件数,不取决于 DOM 或 three。
 * 原完整成功列表可留同数组的私有弱引用读凭据；不改列表、发包、任务状态或游戏账。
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
 *
 * ## 发布者提示(WS-FND-272)
 * 接取与交付都要站在发布者身边(服务端拒码 `BOUNTY_TOO_FAR`,半径 `NPC_TALK_RADIUS = 2.5`,含边界),
 * 所以板面每行要告诉玩家「发布者是谁、在屏幕的哪个方向、还有多远」。`issuerHintOf` 只做判断:
 * 在居民名册里按 id 查名字、算距离、给屏幕方向;读哪份名册 / 哪个玩家位置由 `main.ts` 注入
 * (与按 T 说话的 `nearbyNpc` 同源:`npcList` + 权威位置)。名册里查不到 ⇒ 印一句中文兜底,**不印 id**。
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
  TURN_IN_FAILED: '这次交付结果未确认，不能认定没成功。先核对背包和悬赏状态。',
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

/* 仅记成功原 LIST 实际解析出的同一数组；无标记、复制、改行或旧未知
 * 格式都不参加在手名额的读面判断。名额仍由服务端判，不改变列表内容。
 * 当前联机装配只把同一物理首 WELCOME、本人与本房的完整列表交到头顶读面。 */
const originalOwnBountyListWitness = new WeakMap<
  readonly BountyRowView[], readonly Readonly<{ row: BountyRowView; stamp: readonly (string | number | boolean)[] }>[]
>();
const originalOwnBountyStampFields = ['questId', 'npcId', 'category', 'difficultyTier', 'rewardTier',
  'minLevel', 'leftMs', 'locked', 'why', 'mine', 'itemId', 'need'] as const;

function originalOwnBountyRowStamp(row: BountyRowView): readonly (string | number | boolean)[] | null {
  const stamp: (string | number | boolean)[] = [];
  for (const field of originalOwnBountyStampFields) {
    const d = Object.getOwnPropertyDescriptor(row, field);
    if (d === undefined || !Object.prototype.hasOwnProperty.call(d, 'value')) return null;
    const raw: unknown = d.value;
    if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') return null;
    stamp.push(raw);
  }
  return stamp;
}

function rememberOriginalOwnBountyList(effect: Readonly<Record<string, unknown>>, rows: readonly BountyRowView[]): void {
  const now = effect.now;
  if (typeof now !== 'number' || !Number.isSafeInteger(now) || now < 0 ||
      effect.trunc !== 0 || effect.n !== rows.length || rows.length < 2 || rows.length >= BOUNTY_ROWS_CAP) return;
  const first = rows[0];
  if (first?.mine !== true || first.locked || first.why !== '' || !(first.leftMs > 0)) return;
  const confirmed = rows.every((row, i) => {
    const expiry = effect[`q${i}_exp`];
    if (typeof expiry !== 'number' || !Number.isSafeInteger(expiry) || expiry <= 0 ||
        !Number.isSafeInteger(row.leftMs) || row.leftMs !== expiry - now ||
        effect[`q${i}_mine`] !== (i === 0 ? 1 : 0) || row.mine !== (i === 0) ||
        effect[`q${i}_lock`] !== (row.locked ? 1 : 0) || effect[`q${i}_why`] !== row.why ||
        row.category !== 'GATHER_DELIVER' || row.questId.length === 0 || row.questId.length > 64 ||
        row.npcId.length === 0 || !Number.isSafeInteger(row.itemId) || row.itemId <= 0 ||
        !Number.isSafeInteger(row.need) || row.need <= 0 ||
        !Number.isSafeInteger(row.difficultyTier) || row.difficultyTier < 1 || row.difficultyTier > 5 ||
        !Number.isSafeInteger(row.rewardTier) || row.rewardTier < 1 || row.rewardTier > 5 ||
        !Number.isSafeInteger(row.minLevel) || row.minLevel <= 0) return false;
    if (i === 0) return !row.locked && row.why === '' && row.leftMs > 0;
    // Only the two reasons a genuine POSTED row can have are known here.
    return row.locked
      ? (row.why === 'LEVEL_TOO_LOW' && row.leftMs > 0) || (row.why === 'QUEST_EXPIRED' && row.leftMs <= 0)
      : row.why === '' && row.leftMs > 0;
  });
  if (!confirmed || new Set(rows.map((row) => row.questId)).size !== rows.length ||
      new Set(rows.map((row) => row.npcId)).size !== rows.length) return;
  const witness: { row: BountyRowView; stamp: readonly (string | number | boolean)[] }[] = [];
  for (const row of rows) {
    const stamp = originalOwnBountyRowStamp(row);
    if (stamp === null) return;
    witness.push({ row, stamp });
  }
  originalOwnBountyListWitness.set(rows, witness);
}

function originalOwnBountyListOccupied(rows: readonly BountyRowView[]): boolean {
  const witness = originalOwnBountyListWitness.get(rows);
  return witness !== undefined && witness.length === rows.length &&
    witness.every(({ row, stamp }, i) => {
      const d = Object.getOwnPropertyDescriptor(rows, String(i));
      if (d === undefined || !Object.prototype.hasOwnProperty.call(d, 'value') || d.value !== row) return false;
      const current = originalOwnBountyRowStamp(row);
      return current !== null && current.length === stamp.length && current.every((v, j) => Object.is(v, stamp[j]));
    });
}

/**
 * 某位居民头顶该显示什么的事实;没有任何悬赏 ⇒ `undefined`。
 * `hasBounty` = 该居民发布的、此人**能接**的单;`hasLockedBounty` = 只因等级不够而锁着(`why === 'LEVEL_TOO_LOW'`),
 * 到期未清(`QUEST_EXPIRED`)的单不算锁;`canTurnIn` = 我已接、材料够、没到期的单。已到期(`leftMs <= 0`)的一律不算。
 * 原列表本人在手上限为 1；仅完整真原采交回执的首行未到期本人单仍同一时，不把其余公开单画成当前可接。
 * 不改本人交付、等级锁、固定差事、面板按钮及任何服务端操作。
 */
export function bountyFactsOf(
  rows: readonly BountyRowView[], npcId: string, have: (itemId: number) => number,
): BountyNpcFacts | undefined {
  const occupied = originalOwnBountyListOccupied(rows);
  let canTurnIn = false;
  let hasBounty = false;
  let hasLockedBounty = false;
  for (const r of rows) {
    if (r.npcId !== npcId || r.leftMs <= 0) continue;
    if (r.mine) {
      if (have(r.itemId) >= r.need) canTurnIn = true;
    } else if (r.locked) {
      if (r.why === 'LEVEL_TOO_LOW') hasLockedBounty = true;
    } else if (!occupied) {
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
    if (op === 'LIST') {
      const rows = parseBountyList(r.effect);
      if (r.ok === true && r.kind === 'OK' && r.reason === undefined && r.effect !== undefined)
        rememberOriginalOwnBountyList(r.effect, rows);
      return view({ rows });
    }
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
  if (r.kind === 'INVALID' && r.reason === '本人悬赏付款结果待核，不要重做')
    return view({ text: '本人悬赏付款结果待核，不要重做。' });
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

/**
 * 发布者的「够得着」半径(格,含边界)。与 `three/boot.ts#NPC_TALK_RADIUS_CELLS`、服务端 `npc/defs.ts#NPC_TALK_RADIUS` **同值**。
 * 为什么这里再写一个数:`stage/` 不能 import `three/`(客户端包也不能 import 服务端),所以三处各写一份是已知代价;
 * 漂移由 `tests/WS-FND-272-bounty-issuer.test.ts` 的逐值相等判据当场抓(同时 import 三边)。
 * 「身边」的判定与 `nearbyNpc` 同一个表达式(`Math.hypot(...) <= 半径`):板面写「就在你身边」而按钮点下去被拒(`BOUNTY_TOO_FAR`),两端都不报错。
 */
export const BOUNTY_ISSUER_RADIUS = 2.5;

/** 名册里查不到这位发布者时印的话:**不印 id**(玩家屏幕上不该出现 npc id),也不假装知道在哪。 */
export const ISSUER_UNKNOWN_NAME = '一位还没见过的居民';
export const ISSUER_NEAR_TEXT = '就在你身边';

/** 居民名册里本函数用到的字段(`NpcWireDef` 的子集;`stage/` 不 import `shared/net`,结构类型即可)。 */
export interface IssuerNpc {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** 板面每行「发布者」那一行的两段话:`name` 永远是人话(查不到 ⇒ 兜底句),`hint` 为空 = 不知道在哪、不猜。 */
export interface IssuerHint {
  name: string;
  hint: string;
}

/**
 * 屏幕方向词:下标 k = round(屏幕角 / 45°) 取模 8,屏幕角 = atan2(sy, sx),sx 向右为正、sy 向下为正(与 DOM 一致)。
 * 0 右 · 1 右下 · 2 下 · 3 左下 · 4 左 · 5 左上 · 6 上 · 7 右上。
 *
 * ## 依据(读的是真正画出来的相机,不是猜的东西南北)
 * `three/stage_assembly.ts#buildOrthographicCamera` 把相机放在焦点的 (+x, +y, +z) 一侧、up = +z、看向焦点,
 * 右手系推出:屏幕右 = (−x, +y),屏幕下 = (+x, +y)。仓外探针 `/root/review/.tools/probe_bounty_camdir.mts` 用真 three 相机量过:
 * +x ⇒ 屏幕左下、+y ⇒ 右下、−x ⇒ 右上、−y ⇒ 左上、+x+y ⇒ 正下、+x−y ⇒ 正左。
 * 一个世界位移 (dx, dy)(居民 − 玩家,格坐标 y 向下:`net/input.ts` 里 S = moveY +1)落在屏幕上的位置,约掉公共因子 cos45° 后是
 *   sx = dy − dx                      (横向)
 *   sy = (dx + dy) · sin(俯仰角)       (纵向,被俯仰角压扁)
 * ⚠️ 必须先落到屏幕上再分扇区,不能按世界角度分:世界位移 (10, 5) 在世界里更靠「+x+y」那一格(会说「下方」),
 * 可它在屏幕上偏离正下方 30° ⇒ 玩家看到的是「左下方」。
 *
 * 与 `stage/iso_camera.ts` 的投影公式(ux = (dy − dx)·cos45°,+x 在屏幕**左**下)现在是同一口径:
 * ★ WS-FND-288 之前 iso_camera 的横向符号是反的(+x 在屏幕右下),本文件当时因此特意取真相机、不取它的公式;
 * 现在 iso_camera 已改正并由 `tests/WS-FND-288-iso-camera-truth.test.ts` 对拍真相机,两处读数一致。
 * 这里仍取真相机(玩家看到的那一个)。因此**只说屏幕方向,不说东西南北**:世界 y 向下而 z 向上,
 * 这套轴在屏幕上并不对应罗盘方位,说「东」「北」就是在猜。
 * 俯仰角与 `iso_camera.PITCH_DEG` / `assembly_math.CAM_PITCH_DEG` 同值;本文件按 269 的边界只 import `./npc_marks.ts`,
 * 所以这里再写一份,漂移与方位词本身都由 `tests/WS-FND-272-bounty-issuer.test.ts` 对拍真相机。
 */
export const ISSUER_SCREEN_PITCH_DEG = 35;
const SCREEN_DIR: readonly string[] = ['右方', '右下方', '下方', '左下方', '左方', '左上方', '上方', '右上方'];

/**
 * 发布者提示(纯函数)。`(px, py)` 是本地玩家的权威位置(与按 T 说话的判定同源),`npcs` 是客户端手上的居民表。
 * - 名册里没有这个 id(含空串)⇒ 兜底句,`hint` 为空;
 * - 任一读数非有限(玩家位置还没到 / 坏帧)⇒ 只有名字、不印方位,不猜;
 * - 距离 ≤ 半径(含边界)⇒「就在你身边」;
 * - 否则印屏幕方向与取整距离(格)。
 */
export function issuerHintOf(npcs: readonly IssuerNpc[], npcId: string, px: number, py: number): IssuerHint {
  const npc = npcId === '' ? undefined : npcs.find((n) => n.id === npcId);
  if (npc === undefined) return { name: ISSUER_UNKNOWN_NAME, hint: '' };
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(npc.x) || !Number.isFinite(npc.y)) {
    return { name: npc.name, hint: '' };
  }
  const dx = npc.x - px;
  const dy = npc.y - py;
  const d = Math.hypot(dx, dy);
  if (d <= BOUNTY_ISSUER_RADIUS) return { name: npc.name, hint: ISSUER_NEAR_TEXT };
  /* 先落到真相机的屏幕上再分扇区(推导见 `SCREEN_DIR` 上方):横向 sx 向右为正,纵向 sy 向下为正、被俯仰角压扁。 */
  const sx = dy - dx;
  const sy = (dx + dy) * Math.sin((ISSUER_SCREEN_PITCH_DEG * Math.PI) / 180);
  const k = ((Math.round(Math.atan2(sy, sx) / (Math.PI / 4)) % 8) + 8) % 8;
  return { name: npc.name, hint: `往屏幕${SCREEN_DIR[k]}走,约 ${Math.round(d)} 格` };
}

/** 板面上那一整行字:「发布者:<名字>」,有方位时后接「 · <提示>」。 */
export function issuerLineText(h: IssuerHint): string {
  return h.hint === '' ? `发布者:${h.name}` : `发布者:${h.name} · ${h.hint}`;
}
