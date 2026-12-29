/**
 * **NPC 任务面板的壳**:把 `npc_panel.ts`(面板写什么)与 `npc_quest_targets.ts`(谁头上有事)接到生产路径上。
 *
 * ## 面板从哪里打开(键盘与触屏各一条,都不新增按键 / 圆钮)
 *
 * ```text
 * 键盘  按 T 与身边的居民说话(`main.ts` 的 `talkToNearbyNpc`,已有)
 * 触屏  点「点这里与某某说话」那张提示卡(`gameHud.onPrompt`,已有)
 * ```
 * 两条入口发出去的是同一条 `NPC_TALK`;**面板是它的回执的消费者**:说话成功,回执里带着任务字段,
 * 壳把它翻成 `NpcPanelInput` 交给 `planNpcPanel`,再画出来。不新增字母键,因为 26 个字母键已被
 * `ACTION_KEYS` / `ENTRY_KEYS` / `PANEL_KEYS` / 移动 / 画架 / 派对占满(`panel_keys.keyGroups`);
 * 不新增圆钮,因为圆钮的横屏位置在 `client/index.html` 的媒体规则里,而那份文件有自己的相交判据(WS-FND-226)。
 *
 * ## 「按 Y」为什么在展示层被换掉
 *
 * `npc_panel.ts` 提议的 `Y` 键在服务端没有对应的第二条动作:`NPC_TALK` 一条动作同时承担
 * 「说话 + 接 + 交」(第一次说话 available → accepted,材料够了再说一次 accepted → completed 并发奖)。
 * 画架重做键也是 `y`。所以纯函数与 WS-FND-192 的字面不动,壳在展示时把「按 Y」换成玩家**真能按**的那一下:
 * 键盘「按 T」、触屏「点提示卡」。
 *
 * ## 奖励从哪来
 *
 * 线上 NPC 表与进度帧都不带奖励(`NpcWireQuest` 只有 `id/title/needItemId/needCount`);奖励只在
 * **交差成功那一次**的回执里出现(`rewardItemId` / `rewardCount`)。壳把它记进 `questId → 奖励` 小表,
 * 之后同一任务再搭话仍能写真奖励;没见过的任务给 `rewardKnown:false`,面板省略奖励而不是写「物品 #0 ×0」。
 * 长期解是 CR 把奖励放上线(`shared/**` 冻结层,本车道只记录不动)。
 *
 * ## 依赖方向
 *
 * 只 import 同目录两个零依赖纯文件。居民表 / 背包读数 / 头顶标识 / 其它面板是否展开,全部经**注入的端口**:
 * `ui/` 不凭空多出指向 `net/` / `stage/` / `three/` 的边(与 `bounty_panel.ts` 同一做法)。
 */
import {
  NPC_PANEL_ACCEPT_KEY,
  NPC_PANEL_IDLE_HINT,
  NPC_PANEL_TALK_KEY,
  fallbackItemName,
  planNpcPanel,
  type NpcPanelInput,
  type NpcPanelView,
} from './npc_panel.ts';
import { questMarkers, type QuestMarkerStatus } from './npc_quest_targets.ts';

/** 脚注最多列几位「有事找你」的居民(再多就是一堵字墙)。 */
export const NPC_PANEL_FOOTNOTE_CAP = 4;

/** 触屏最小热区(与悬赏 / 炼金面板同值)。 */
const TOUCH_MIN_PX = 48;

/** 居民(`NpcWireDef` 的结构子集;壳不 import `shared/`)。 */
export interface NpcPanelNpc {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

/** 头顶标识的两项事实(与 `stage/npc_quest_progress.ts#StaticQuestOffer` 同形,结构对接)。 */
export interface NpcOfferFacts {
  readonly canAccept: boolean;
  readonly canTurnIn: boolean;
}

/** 一条真奖励(只在交差成功的回执里出现)。 */
export interface NpcPanelReward {
  readonly itemId: number;
  readonly count: number;
}

type QuestStatusWord = 'available' | 'accepted' | 'completed';

/** 回执里与面板有关的那几项(解析后;缺的键就是 `null`,不猜)。 */
export interface ReceiptFacts {
  readonly npcId: string;
  readonly npcName: string;
  /** `null` = 回执里没有差事(没有任务的居民,如镇长)。 */
  readonly quest: null | {
    readonly id: string;
    readonly title: string;
    /** `null` = 这条差事没有需求物(relay / report)。 */
    readonly needItemId: number | null;
    readonly needCount: number;
    /** 动作**后**的状态(`questNow`),没有就退动作前的(`questStatus`);都不认识 ⇒ `'unknown'`。 */
    readonly status: QuestStatusWord | 'unknown';
    readonly reward: NpcPanelReward | null;
    readonly turnInNote?: string;
    readonly townReportRefused?: true;
    readonly regionalReportRefused?: true;
    readonly showOnly?: true;
    /** 仅本次回执确证原无需求物差事已交并发了这一项奖励。 */
    readonly noItemTurnIn?: true;
    /** Only from the confirmed finale relay receipt; not a new acceptance. */
    readonly nextReport?: Readonly<{ id: 'quest_finale_finale3'; title: string; status: 'available' }>;
  };
}

function finiteNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function statusWord(v: unknown): QuestStatusWord | null {
  return v === 'available' || v === 'accepted' || v === 'completed' ? v : null;
}

type OwnFinaleDiary = 'recorded' | 'seen-only';
/** A simultaneous optional original painting errand does not replace the
 * already confirmed own finale diary result. This reads only the original
 * reply fields; it is neither a quest transition nor a saved-state query. */
function ownFinaleDiaryOf(effect: unknown): OwnFinaleDiary | null {
  if(effect===null||typeof effect!=='object'||Array.isArray(effect))return null;
  const e=effect as Record<string,unknown>;
  if(e.npcId!=='npc_painter'||e.x!==265||e.y!==243||
      typeof e.npc!=='string'||e.npc.trim()===''||typeof e.line!=='string'||e.line.trim()===''||
      e.questKind!=='show'||e.needCount!==2||
      !((e.questId==='quest_link_paint1'&&e.needItemId===123)||
        (e.questId==='quest_link_paint2'&&e.needItemId===102)||
        (e.questId==='quest_link_paint3'&&e.needItemId===119))||
      !Object.hasOwn(e,'ownFinaleTownRecord'))return null;
  const saw=Object.hasOwn(e,'ownFinaleTownReturn');
  if(saw&&e.ownFinaleTownReturn!==true)return null;
  // Old native saved readback may omit the fresh-meeting flag. An
  // unconfirmed save, however, must be the original actually seen meeting.
  if(e.ownFinaleTownRecord==='recorded')return 'recorded';
  return e.ownFinaleTownRecord==='seen-only'&&saw?'seen-only':null;
}

/**
 * `NPC_TALK` 回执的 `effect` → 面板要用的事实。
 *
 * 没有 `npcId` / `npc` ⇒ `null`(不是一条能画出面板的搭话回执:不弹一块空面板)。
 * 奖励两项**同时**是正有限数才算数,缺一不算(半条奖励写出来就是假数)。
 */
export function receiptFactsOf(effect: unknown): ReceiptFacts | null {
  if (effect === null || typeof effect !== 'object') return null;
  const e = effect as Record<string, unknown>;
  const npcId = typeof e.npcId === 'string' ? e.npcId : '';
  const npcName = typeof e.npc === 'string' ? e.npc.trim() : '';
  if (npcId === '' || npcName === '') return null;
  const questId = typeof e.questId === 'string' ? e.questId : '';
  if (questId === '') return { npcId, npcName, quest: null };
  const needItem = finiteNum(e.needItemId);
  const needCount = finiteNum(e.needCount);
  const rewardItem = finiteNum(e.rewardItemId);
  const rewardCount = finiteNum(e.rewardCount);
  const reward = rewardItem !== null && rewardCount !== null && rewardCount > 0
    ? { itemId: rewardItem, count: rewardCount }
    : null;
  const previous = statusWord(e.questStatus);
  const current = statusWord(e.questNow);
  // 口信需已接，回报可直接交。只认本次真实关闭，不靠上一次奖励或背包数量猜。
  const noItemTurnIn = current === 'completed' && e.turnedIn === true
    && ((e.questKind === 'relay' && previous === 'accepted') || (e.questKind === 'report' && previous === 'available'))
    && e.needItemId === undefined && e.needCount === undefined && e.have === undefined
    && e.accepted === undefined && e.note === undefined && reward !== null
    && Number.isSafeInteger(reward.itemId) && reward.itemId > 0 && Number.isSafeInteger(reward.count);
  const nextReportTitle = typeof e.nextStoryQuestTitle === 'string' ? e.nextStoryQuestTitle.trim() : '';
  const nextReport = npcId === 'npc_tick' && questId === 'quest_finale_finale2' && e.questKind === 'relay' &&
    noItemTurnIn && reward !== null && reward.itemId === 151 && reward.count === 2 && e.ai === undefined &&
    e.nextStoryQuestId === 'quest_finale_finale3' && e.nextStoryQuestStatus === 'available' && nextReportTitle !== ''
    ? { id: 'quest_finale_finale3' as const, title: nextReportTitle, status: 'available' as const } : null;
  const note = typeof e.note === 'string' ? e.note.trim() : '';
  // 回执可带本次交差说明。只显示步骤没变、也没有本次接取或发奖证据的说明；
  // report 可直接交付，没交成时仍是 available。不能从说明本身判定差事状态。
  const showTurnInNote = note !== '' && current === previous
    && (current === 'accepted' || (current === 'available' && e.questKind === 'report'))
    && e.accepted === undefined && e.turnedIn === undefined
    && e.rewardItemId === undefined && e.rewardCount === undefined;
  // 阿绘这份回报可以直接汇报；原交付被拒，不表示还缺一次接取。
  const townReportRefused = npcId === 'npc_painter' && questId === 'quest_town_main3' &&
    e.questKind === 'report' && showTurnInNote && current === 'available' &&
    note === '背包装不下谢礼,先腾点地方再来交' && e.needItemId === undefined &&
    e.needCount === undefined && e.have === undefined && e.ai === undefined;
  // 七处原章末 report 也是一次直接汇报，不是未接差事。仅认本次原拒付回执；溶洞是 relay，不在其中。
  const regionalReportRefused = e.questKind === 'report' && showTurnInNote && current === 'available' &&
    e.note === '背包装不下谢礼,先腾点地方再来交' && e.needItemId === undefined &&
    e.needCount === undefined && e.have === undefined && e.ai === undefined &&
    [
      ['quest_meadow_main3', 'npc_meadow_keeper'],
      ['quest_valley_main3', 'npc_sluice'],
      ['quest_sakura_main3', 'npc_fox_cub'],
      ['quest_oasis_main3', 'npc_hourglass'],
      ['quest_dessert_main3', 'npc_gingerling'],
      ['quest_skysea_main3', 'npc_starpolisher'],
      ['quest_ruins_main3', 'npc_tick'],
    ].some(([id, npc]) => questId === id && npcId === npc);
  // 只认原出示差事的有效已接回执；不从类型猜交差或发奖。
  const showOnly = e.questKind === 'show' && current === 'accepted'
    && (previous === 'available' ? e.accepted === true : previous === 'accepted' && e.accepted === undefined)
    && needItem !== null && Number.isSafeInteger(needItem) && needItem > 0
    && needCount !== null && Number.isSafeInteger(needCount) && needCount > 0
    && e.note === undefined && e.turnedIn === undefined
    && e.rewardItemId === undefined && e.rewardCount === undefined;
  return {
    npcId,
    npcName,
    quest: {
      id: questId,
      title: typeof e.questTitle === 'string' ? e.questTitle : '',
      needItemId: needItem,
      needCount: needCount === null ? 0 : needCount,
      status: current ?? previous ?? 'unknown',
      reward,
      ...(showTurnInNote ? { turnInNote: note } : {}),
      ...(townReportRefused ? { townReportRefused: true as const } : {}),
      ...(regionalReportRefused ? { regionalReportRefused: true as const } : {}),
      ...(showOnly ? { showOnly: true as const } : {}),
      ...(noItemTurnIn ? { noItemTurnIn: true as const } : {}),
      ...(nextReport === null ? {} : { nextReport }),
    },
  };
}

/**
 * 把纯函数文案里的键位换成玩家真能按的那一下(见文件头「按 Y 为什么在展示层被换掉」)。
 * 键盘 ⇒ 「按 T」;触屏 ⇒ 「点提示卡」(手机上没有 T 键,提示卡就是说话入口)。
 */
export function realKeyHint(hint: string, touch: boolean): string {
  /* 纯函数文案里键位后面都跟一个空格(「按 Y 接下…」「按 T 再跟他聊一句」):触屏连空格一起吞,免得写出「点提示卡 接下」。 */
  const press = touch ? '点提示卡' : `按 ${NPC_PANEL_TALK_KEY} `;
  return hint.split(`按 ${NPC_PANEL_ACCEPT_KEY} `).join(press).split(`按 ${NPC_PANEL_TALK_KEY} `).join(press);
}

/** 没有需求物的差事(relay / report)正文里各状态的一句话。 */
const STORY_STATUS_TEXT: Readonly<Record<QuestStatusWord | 'unknown', string>> = {
  available: '这件差事还没接下。',
  accepted: '差事已接下,照他说的去办。',
  completed: '这件差事已经办完了。',
  unknown: '(这个差事的状态看不懂,先按没接处理。)',
};

/** 画面板用的环境(都是只读读数)。 */
export interface PanelViewContext {
  readonly rewards: ReadonlyMap<string, NpcPanelReward>;
  readonly itemName: (id: number) => string | undefined;
  readonly have: (itemId: number) => number;
  readonly touch: boolean;
}

function noItemRewardRow(reward: NpcPanelReward, itemName: PanelViewContext['itemName']): string {
  let name = fallbackItemName(reward.itemId);
  try {
    const label = itemName(reward.itemId);
    if (typeof label === 'string' && label.trim() !== '') name = label.trim();
  } catch {
    /* 名称查不到不丢本次已确认的编号和数量。 */
  }
  return `奖励已发:${name} ×${reward.count}`;
}

/** 回执事实 → 面板三段(标题 / 正文 / 键位提示),键位已换成玩家真能按的。 */
export function panelViewOf(facts: ReceiptFacts, ctx: PanelViewContext): NpcPanelView {
  const npc = { id: facts.npcId, name: facts.npcName };
  const itemName = (id: number): string => ctx.itemName(id) ?? '';
  const q = facts.quest;
  let view: NpcPanelView;
  if (q === null) {
    view = planNpcPanel({ npc, quest: null, status: 'available', have: 0, itemName });
  } else if (q.needItemId === null) {
    const title = q.title.trim() === '' ? '未命名差事' : q.title.trim();
    const rows = [q.townReportRefused === true || q.regionalReportRefused === true
      ? '这次汇报没交成，谢礼未发。' : STORY_STATUS_TEXT[q.status]];
    if (q.status === 'completed' && q.noItemTurnIn === true && q.reward !== null) {
      rows.push(noItemRewardRow(q.reward, ctx.itemName));
      if (q.nextReport !== undefined) rows.push(`下一步：《${q.nextReport.title}》`);
    }
    view = {
      title: `${facts.npcName} · ${title}`,
      rows,
      hint: q.nextReport !== undefined && ctx.touch ? '点「关」后，再点搭话提示继续。' : NPC_PANEL_IDLE_HINT,
    };
  } else {
    const reward = q.reward ?? ctx.rewards.get(q.id) ?? null;
    const input: NpcPanelInput = {
      npc,
      quest: {
        id: q.id,
        title: q.title,
        needItemId: q.needItemId,
        needCount: q.needCount,
        rewardItemId: reward === null ? 0 : reward.itemId,
        rewardCount: reward === null ? 0 : reward.count,
      },
      status: q.status as NpcPanelInput['status'],
      have: ctx.have(q.needItemId),
      itemName,
      rewardKnown: reward !== null,
      ...(q.status === 'accepted' && q.turnInNote !== undefined ? { turnInRefused: true as const } : {}),
      ...(q.showOnly === true ? { showOnly: true as const } : {}),
    };
    view = planNpcPanel(input);
    // This errand starts immediately on the first talk. Its panel covers the
    // route HUD on phones, so tell the player how to leave and what to do next.
    if (ctx.touch && facts.npcId === 'npc_carpenter' && q.id === 'quest_first_pick'
      && q.needItemId === 101 && q.needCount === 6) {
      if (q.status === 'accepted' && input.turnInRefused !== true && input.have < q.needCount) {
        return { ...view, hint: '点「关」去西北松林。包里有斧，靠近暖松点「采集」。阿榫收六根暖松原木，木板不算。' };
      }
      if (q.status === 'completed') {
        return { ...view, hint: '点「关」去西北高坡。靠近黄铜矿点「采集」试用石镐。' };
      }
    }
  }
  return { title: view.title, rows: view.rows, hint: realKeyHint(view.hint, ctx.touch) };
}

/**
 * 脚注「谁有事找你」:头顶有 `!` / `?` 的居民,按 `questMarkers` 的确定次序,最多 `cap` 位。
 *
 * ⚠️ `QuestMarkerStatus` 的 `'completed'` 在这里的意思是「**可以去交**」(`?`),不是服务端的「已封账」:
 * 世界里头顶的叹号 / 问号由 `boot.ts` 的两路 offer 画,这里用同一份 offer 折状态,于是脚注与头顶永远同源。
 * `offerOf` 抛错 ⇒ 当没事(不让一个坏读数把整块面板带倒)。`exceptId` 是正在看的那位(他的事上面已经写了)。
 */
export function markerFootnote(
  npcs: readonly NpcPanelNpc[],
  offerOf: (npc: NpcPanelNpc) => NpcOfferFacts,
  exceptId: string,
  cap: number = NPC_PANEL_FOOTNOTE_CAP,
): string {
  const list = Array.isArray(npcs) ? npcs.filter((n) => n !== null && typeof n === 'object' && n.id !== exceptId) : [];
  const byId = new Map<string, NpcPanelNpc>(list.map((n) => [n.id, n]));
  const statusOf = (id: string): QuestMarkerStatus => {
    const n = byId.get(id);
    if (n === undefined) return 'none';
    try {
      const o = offerOf(n);
      if (o.canTurnIn) return 'completed';
      if (o.canAccept) return 'available';
    } catch {
      /* 读口坏了 ⇒ 当没事。 */
    }
    return 'none';
  };
  const hot = questMarkers(list, statusOf).filter((p) => p.marker !== '·');
  if (hot.length === 0) return '';
  const shown = hot.slice(0, cap).map((p) => `${p.marker}${byId.get(p.id)?.name ?? p.id}`);
  return `有事找你:${shown.join('、')}${hot.length > cap ? `…等 ${hot.length} 位` : ''}`;
}

/** 键盘监听的目标(`window` 满足;判据喂一个假的)。 */
export interface NpcPanelKeyTarget {
  addEventListener(type: 'keydown', fn: (ev: { key: string }) => void): void;
  removeEventListener(type: 'keydown', fn: (ev: { key: string }) => void): void;
}

export interface NpcPanelPorts {
  /** 物品名(查不到返回 `undefined`;壳兜底成 `物品 #id`)。 */
  itemName: (id: number) => string | undefined;
  /** 背包里某物品现有几件(实时读,不取回执里动作**前**的 `have`)。 */
  have: (itemId: number) => number;
  /** 居民表(服务端下发的整表)。 */
  npcs: () => readonly NpcPanelNpc[];
  /** 头顶标识的事实(与世界里的叹号 / 问号同源)。 */
  offerOf: (npc: NpcPanelNpc) => NpcOfferFacts;
  /** 主输入是触屏 ⇒ 提示写「点提示卡」。 */
  touch: boolean;
  /** 别的面板(合成 / 炼金 / 悬赏)是否正展开着:是 ⇒ 本面板收起(同一时刻只展开一张)。 */
  othersOpen: () => boolean;
  /** 本面板由收起变展开的那一刻调一次:装配根在这里收起别的面板。 */
  onShow: () => void;
  /** 有就挂 `Escape` 关面板;`dispose` 时摘掉。 */
  keyTarget?: NpcPanelKeyTarget;
  /** 玩家到这位居民的距离(格,实时读);`null` = 读不到(没有权威位置 / 居民表里没有他)⇒ 不据此收面板。 */
  distanceTo?: (npcId: string) => number | null;
  /** 玩家自己的权威位置。给了它,只有玩家从展开面板的地方挪开过才按距离收起:
   * 居民会自己走动,站着看面板的人不该因为对方走开就丢了面板(WS-FND-903)。 */
  playerAt?: () => { x: number; y: number } | null;
}

/**
 * 走开多远收面板(格)。比说话半径 2.5(`npc/defs.ts#NPC_TALK_RADIUS`)宽出一截:居民自己会走动,
 * 下发的位置也比回执晚一点,贴着 2.5 收会让刚弹出的面板一闪就没。走开后面板上的「点提示卡」已无卡可点,
 * 面板还盖着带方向的指路行。
 */
export const NPC_PANEL_LEAVE_CELLS = 4;
/** 玩家离展开处超过这么多格才算「自己走开」:说话半径 2.5,居民不动时,走到收起距离之外至少要走这么远。 */
export const NPC_PANEL_OWN_STEP_CELLS = 1.5;

export interface NpcPanel {
  mount(root: HTMLElement): void;
  /** 指针是否落在面板上(收起时恒假):并入装配根的 `pointerConsumedByUi`,免得手指按在面板上摇杆同时起手。 */
  hitAt(x: number, y: number): boolean;
  isOpen(): boolean;
  close(): void;
  /** 喂一条 `NPC_TALK` 成功回执的 `effect`;画出面板返回 `true`,不是搭话回执返回 `false`(面板原样不动)。 */
  onTalk(effect: unknown, ownFinaleCurrent?:()=>boolean): boolean;
  /** Retire only the optional own final diary receipt on any welcome/link change. */
  clearOwnFinaleDiary():void;
  /** 逐帧:别的面板展开、或玩家走开 ⇒ 收起;展开着 ⇒ 按最新背包读数重画(文字没变就不碰 DOM)。 */
  update(): void;
  dispose(): void;
}

/* 默认版式沿用合成面板(`index.html` 的 `#touch_craft_panel`)。641px 起原 HUD 已把提示卡移到右列；
   窄横屏则在差事卡打开时使用下方的两列布局，保留原「再说一次」触点。 */
const S_LAYER = 'position:fixed;inset:0;pointer-events:none;z-index:22;'
  + "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans SC',sans-serif;color:#fff8ec;";
const S_CARD = 'position:absolute;background:rgba(62,39,35,.92);border:2px solid #f6d9a8;'
  + 'border-radius:14px;box-shadow:0 3px 0 rgba(62,39,35,.5);box-sizing:border-box;'
  + 'left:calc(8px + env(safe-area-inset-left,0px));top:calc(144px + env(safe-area-inset-top,0px));'
  + 'width:min(320px,calc(100vw - 156px));max-height:max(120px,calc(100vh - 452px));overflow-y:auto;'
  + 'padding:8px 10px;pointer-events:auto;display:none;';
/* 同一条提示仍贴左，只在面板打开时限宽。8px 左边 + 8px 列间 + 140px 右边（两列圆钮及留白）。
   卡片自然增高，最多到快捷栏上方：46px 格 + 14px 外框 + 24px 翻页 + 3px 间距 + 8px 底边，再留 8px。
   顶边仍在 HUD 玩家卡下；长字可在卡内滚动，不改变原提示卡的事件或可见条件。 */
const S_SHORT_TOUCH_LAYOUT = `
@media (pointer: coarse) and (orientation: landscape) and (min-width: 560px) and (max-width: 640px)
    and (min-height: 320px) and (max-height: 440px) {
  #app:has(> #npc_panel.npc-touch-open) {
    --npc-short-space: calc(100vw - 156px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px));
    --npc-short-talk-width: min(184px, calc(var(--npc-short-space) * 0.4));
    --npc-short-top: max(144px, calc(8px + env(safe-area-inset-top, 0px)));
  }
  #app:has(> #npc_panel.npc-touch-open) > #gamehud > #gh_prompt {
    max-width: var(--npc-short-talk-width) !important;
    overflow-wrap: anywhere;
  }
  #app:has(> #npc_panel.npc-touch-open) > #npc_panel > #npc_panel_card {
    left: calc(16px + env(safe-area-inset-left, 0px) + var(--npc-short-talk-width)) !important;
    top: var(--npc-short-top) !important;
    width: min(320px, calc(var(--npc-short-space) - var(--npc-short-talk-width))) !important;
    max-height: min(120px, calc(100vh - var(--npc-short-top) - 103px)) !important;
    overflow-wrap: anywhere;
    touch-action: pan-y;
    overscroll-behavior-y: contain;
  }
}
`;
const S_TITLE = 'font-size:15px;font-weight:800;color:#f6d9a8;';
const S_ROW = 'font-size:14px;line-height:20px;margin-top:4px;';
const S_FOOT = 'font-size:12px;opacity:.85;margin-top:6px;';
const S_HINT = 'font-size:13px;margin-top:6px;color:#f6d9a8;';
const S_CLOSE = `min-height:${TOUCH_MIN_PX}px;min-width:${TOUCH_MIN_PX}px;box-sizing:border-box;margin-top:8px;`
  + 'padding:0 10px;display:flex;align-items:center;justify-content:center;border-radius:10px;'
  + 'font-size:15px;font-weight:800;background:#f6d9a8;color:#3e2723;cursor:pointer;'
  + '-webkit-user-select:none;user-select:none;touch-action:none;';

function el(css: string, text = ''): HTMLElement {
  const e = document.createElement('div');
  if (css !== '') e.style.cssText = css;
  if (text !== '') e.textContent = text;
  return e;
}

export function createNpcPanel(ports: NpcPanelPorts): NpcPanel {
  interface Els { layer: HTMLElement; card: HTMLElement; title: HTMLElement; diary: HTMLElement; rows: HTMLElement; foot: HTMLElement; hint: HTMLElement }
  let els: Els | null = null;
  let open = false;
  /* 本次展开时玩家站在哪;读不到 ⇒ `null`,照旧只看距离。 */
  let openedAt: { x: number; y: number } | null = null;
  type LastTalk=ReceiptFacts & { readonly plainTalk?: string; readonly halfBeatOpeningLine?: string; readonly townReportLine?: string; readonly lighthouseRelayLine?: string; readonly deliveringHalfBeat?: true };
  let last:LastTalk|null=null;
  let ownFinale:Readonly<{talk:LastTalk;state:OwnFinaleDiary;current:()=>boolean}>|null=null;
  let drawnSig = '';
  const rewards = new Map<string, NpcPanelReward>();

  const onKey = (ev: { key: string }): void => {
    if (open && ev.key === 'Escape') setOpen(false);
  };

  function clearOwnFinaleDiary():void{
    ownFinale=null;
    if(els!==null){els.diary.textContent='';els.diary.style.display='none';}
  }
  function renderOwnFinaleDiary():void{
    const shown=ownFinale;
    if(shown===null)return;
    if(shown.talk!==last||els===null){clearOwnFinaleDiary();return;}
    let current=false;
    try{current=shown.current()===true;}catch{/* Retire the old display only. */}
    if(!current){clearOwnFinaleDiary();return;}
    const line=shown.state==='recorded'?'你的返镇纪要已经存好。':'见面已记下，纪要还没有确认存好。';
    if(els.diary.textContent!==line)els.diary.textContent=line;
    if(els.diary.style.display!=='block')els.diary.style.display='block';
  }
  function render(): void {
    if (els === null || last === null) return;
    renderOwnFinaleDiary();
    const view = panelViewOf(last, { rewards, itemName: ports.itemName, have: ports.have, touch: ports.touch });
    const foot = markerFootnote(ports.npcs(), ports.offerOf, last.npcId);
    const note = last.quest?.turnInNote;
    const statusRows = last.plainTalk !== undefined ? [last.plainTalk]
      : note === undefined ? view.rows : [`上次交谈提示：${note}`, ...view.rows];
    const guide = last.townReportLine ?? last.halfBeatOpeningLine ?? last.lighthouseRelayLine;
    const rows = guide === undefined ? statusRows : [...statusRows, guide];
    const hint = last.deliveringHalfBeat ? '点「关」去送口信。' :
      (last.townReportLine === undefined ? view.hint : '点「关」继续。');
    const sig = [view.title, ...rows, hint, foot].join('\u0001');
    if (sig === drawnSig) return;
    drawnSig = sig;
    els.title.textContent = view.title;
    els.rows.textContent = '';
    for (const r of rows) els.rows.appendChild(el(S_ROW, r));
    els.foot.textContent = foot;
    els.foot.style.display = foot === '' ? 'none' : 'block';
    els.hint.textContent = hint;
  }

  function setOpen(v: boolean): void {
    const was = open;
    open = v;
    if(!v)clearOwnFinaleDiary();
    if (els !== null) {
      els.card.style.display = v ? 'block' : 'none';
      if (ports.touch) els.layer.className = v ? 'npc-touch-open' : '';
    }
    if (v && !was) ports.onShow();
  }

  return {
    mount(root) {
      if (els !== null) return;
      const layer = el(S_LAYER);
      layer.id = 'npc_panel';
      const card = el(S_CARD);
      card.id = 'npc_panel_card';
      const title = el(S_TITLE);
      const diary=el(S_ROW);diary.style.display='none';diary.setAttribute('role','status');
      const rows = el('');
      const foot = el(S_FOOT);
      const hint = el(S_HINT);
      const close = el(S_CLOSE, '关');
      /* 按下即关并挡住冒泡:否则同一次按下还会落到 window 上的摇杆监听。 */
      close.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ev.stopPropagation(); setOpen(false); });
      card.append(title,diary,rows,foot,hint,close);
      layer.append(card);
      if (ports.touch) {
        const layout = document.createElement('style');
        layout.textContent = S_SHORT_TOUCH_LAYOUT;
        layer.append(layout);
      }
      root.append(layer);
      els = { layer,card,title,diary,rows,foot,hint };
      ports.keyTarget?.addEventListener('keydown', onKey);
    },
    hitAt(x, y) {
      if (els === null || !open) return false;
      const r = els.card.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    },
    isOpen: () => open,
    close: () => { setOpen(false); },
    clearOwnFinaleDiary,
    onTalk(effect,ownFinaleCurrent) {
      clearOwnFinaleDiary();
      const facts = receiptFactsOf(effect);
      if (facts === null) return false;
      if (facts.quest !== null && facts.quest.reward !== null) rewards.set(facts.quest.id, facts.quest.reward);
      // 只用这张触屏闲聊卡本次成功回执的原文；下一张卡不继承上一句。
      const said = effect as Record<string, unknown>;
      last = ports.touch && facts.quest === null && said.questId === undefined
        && typeof said.line === 'string' && said.line.trim() !== ''
        ? { ...facts, plainTalk: said.line } : facts;
      // 「差半个音」首次接下时，原话末尾有收话人；只留在这一次手机卡。
      if (ports.touch && facts.npcId === 'npc_watchman' && facts.quest?.id === 'quest_town_main2' &&
          said.questKind === 'relay' && said.questStatus === 'available' && said.questNow === 'accepted' &&
          said.accepted === true && said.turnedIn === undefined && said.rewardItemId === undefined &&
          said.rewardCount === undefined && said.note === undefined && said.needItemId === undefined &&
          said.needCount === undefined && typeof said.line === 'string' && said.line.trim() !== '') {
        last = { ...facts, halfBeatOpeningLine: said.line };
      }
      // 梆子本次只提醒转交原口信，不把再聊误作接取或交差。
      if (ports.touch && facts.npcId === 'npc_watchman' && facts.quest?.id === 'quest_town_main2' &&
          said.questKind === 'relay' && said.questStatus === 'accepted' && said.questNow === 'accepted' &&
          said.accepted === undefined && said.turnedIn === undefined && said.rewardItemId === undefined &&
          said.rewardCount === undefined && said.note === undefined && said.needItemId === undefined &&
          said.needCount === undefined && said.have === undefined &&
          typeof said.line === 'string' && said.line.trim() !== '') {
        last = { ...facts, halfBeatOpeningLine: said.line, deliveringHalfBeat: true };
      }
      // 阿绘这一次确实交成的回报：保留原话，不借上次台词或其它差事。
      if (ports.touch && facts.npcId === 'npc_painter' && facts.quest?.id === 'quest_town_main3' &&
          said.questKind === 'report' && facts.quest.noItemTurnIn === true &&
          typeof said.line === 'string' && said.line.trim() !== '') {
        last = { ...facts, townReportLine: said.line };
      }
      // 海叔只保留本人这一次送达口信后的原话。
      if (ports.touch && facts.npcId === 'npc_lighthouse' && facts.quest?.id === 'quest_oasis_beacon' &&
          said.questKind === 'relay' && facts.quest.noItemTurnIn === true &&
          typeof said.line === 'string' && said.line.trim() !== '') {
        last = { ...facts, lighthouseRelayLine: said.line };
      }
      const diary=ownFinaleDiaryOf(effect);
      // Only this exact server reply, on the still accepted own link.
      // No previous receipt or missing field may create a diary row.
      if(diary!==null&&ownFinaleCurrent!==undefined&&last!==null)
        ownFinale=Object.freeze({talk:last,state:diary,current:ownFinaleCurrent});
      drawnSig = '';
      /* 先摆内容再宣布展开:`onShow` 里装配根收起别的面板,不该看到一块半成品。 */
      render();
      const here = ports.playerAt?.() ?? null;
      /* 存一份拷贝:读口若交出原地改写的对象,拿它自己比自己永远是「没挪」。 */
      openedAt = here === null ? null : { x: here.x, y: here.y };
      setOpen(true);
      return true;
    },
    update() {
      if (!open) return;
      if (ports.othersOpen()) { setOpen(false); return; }
      const away = last === null ? null : ports.distanceTo?.(last.npcId) ?? null;
      const me = openedAt === null ? null : ports.playerAt?.() ?? null;
      const stayed = openedAt !== null && me !== null &&
        Math.hypot(me.x - openedAt.x, me.y - openedAt.y) <= NPC_PANEL_OWN_STEP_CELLS;
      if (!stayed && away !== null && away > NPC_PANEL_LEAVE_CELLS) { setOpen(false); return; }
      render();
    },
    dispose() {
      ports.keyTarget?.removeEventListener('keydown', onKey);
      clearOwnFinaleDiary();
      els?.layer.remove();
      els = null;
      open = false;
      last = null;
      drawnSig = '';
      rewards.clear();
    },
  };
}
