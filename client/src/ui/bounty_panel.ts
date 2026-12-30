/**
 * 触屏悬赏面板(WS-FND-268,方案 T6):右侧圆钮列里的「悬」入口钮 + 一张列出悬赏的卡片。
 *
 * 为什么单独一个面板,而不是塞进炼金面板:悬赏与炼金是两条互不相干的玩法,各有各的回执与刷新节奏;
 * 合在一起,改一边就得动另一边的文件(两个车道各自独占一份),所以各写各的、只在 `main.ts` 里并排挂载。
 *
 * 为什么客户端不判锁:每行的 `locked` / `why` 来自服务端 `LIST` 回执,这里只翻译成人话。
 * 「已接的单够不够交付」用客户端自己的背包读数做预览,真正放不放行仍由服务端判
 * (所以按钮写「交付」、提示写「回到发布者身边点交付」:服务端要求站在发布者身边)。
 *
 * 为什么只给品阶:行视图里**根本没有**报酬物品字段,面板只打印「报酬品阶」;
 * 交付成功之后的回执才带具体报酬,由回执文案(WS-FND-269)显示。
 *
 * 为什么样式常量与炼金面板各一份:炼金面板那份是模块私有的,抽成公共文件要改别的车道的文件;
 * 第三份出现时再抽。下面几条常量刻意与它对齐(圆钮外观、图层 z-index、卡片配色)。
 *
 * 请求能力(发 LIST / ACCEPT / TURN_IN)一律经**注入的端口**,本文件只 import 标识文件:
 * 于是 `ui/` 不会凭空多出指向 `net/` 的依赖边(依赖倒置,与炼金面板同一做法)。
 * 也**不读时钟**:到期时间由回执里服务端算好的 `leftMs` 给出。
 *
 * 版面:入口钮竖屏叠在炼金钮正上方,横屏位置由 `client/index.html` 的媒体规则覆盖;
 * 与其它元素的相交由 WS-FND-226 的判据看守,数字来源由 WS-FND-268 钉住。
 */
import {
  BOUNTY_REASON_TEXT, BOUNTY_ROWS_CAP, issuerLineText, tierLabel, type BountyRowView, type IssuerHint,
} from '../stage/bounty_marks.ts';

/**
 * 面板打开期间「发布者方位」的重画间隔(毫秒)= 最多 1 Hz。
 * 位置提示会过时(玩家在走、居民也在走),但它不值得每帧重画:所以只在「打开时、每次列表回执、打开期间每秒一次」刷新,
 * 关闭 / 卸载时停表。每秒这一下**只改发布者那一行的文字**、不重建行 DOM:整行重建会把正在按下的「接取 / 交付」按钮换成新节点,
 * 手指抬起时 `click` 就落不到按钮上(若每秒重建一次,按下到抬起恰好撞上重建的点击就会丢;丢多少**没有实测**,
 * 此前这里写的「十次点击里丢一两次」只是未经实测的估计,结论只取「撞上重建就会丢」)。
 * 列表回执那条路同理:`render` 自 WS-FND-282 起按行签名对账、不再整表重建(见 `render` 的注释),没变的行原节点原按钮保留。
 */
export const ISSUER_REDRAW_MS = 1000;

export interface BountyPanelPorts {
  /** 请求最新的悬赏列表;返回「是否真的发出」(断线为 `false`)。 */
  list(): boolean;
  /** 接取一张悬赏;返回「是否真的发出」。 */
  accept(questId: string): boolean;
  /** 交付一张已接的悬赏;返回「是否真的发出」。 */
  turnIn(questId: string): boolean;
  nameOf(itemId: number): string | undefined;
  /** 背包里这种物品现有多少(只用来预览「材料够不够」)。 */
  have(itemId: number): number;
  /**
   * 这一行悬赏的发布者:名字(名册里查不到 ⇒ 兜底句,不印 id)与方位提示(不知道在哪 ⇒ 空串)。
   * 居民表与玩家位置都在调用方手里(`main.ts` 注入,读的是与按 T 说话同一份权威位置),面板只负责画;
   * 每次调用都按**此刻**的位置重算,所以面板不缓存它的返回值。
   */
  issuerOf(npcId: string): IssuerHint;
  /** 写给玩家看的一行提示(飘字条)。 */
  say(text: string): void;
  /**
   * 「发布者方位」1 Hz 重画用的**重复**定时器(缺省 = 真 `setInterval` / `clearInterval`;语义是 interval,
   * 不是炼金面板里 `setTimeout` 语义的 `setTimer`,所以不同名)。
   * 只为让测试接管:面板打开着就有一个活定时器,测试若用真的,没卸载的用例会让 node 进程挂着不退出。
   */
  setTicker?(fn: () => void, ms: number): unknown;
  clearTicker?(handle: unknown): void;
  /**
   * 面板由「收起」变「展开」的那一刻调一次(收起不调):给装配根做「同一时刻只展开一张」的互斥。
   * 本面板的卡片与炼金面板同一个位置(left 8 / top 56 / 宽 min(340, 100vw - 172)),叠着打开时
   * 后挂载的盖在上面、被盖住的那张仍 `pointer-events:auto`(WS-FND-296 修前实测两张同为 display:block、`hitAt` 同真)。
   * 互斥放在 `main.ts` 接线层而不是面板互相 import:`ui/` 的依赖边不变,两个面板也不必互相认识。
   * 缺省 ⇒ 无人通知,行为与加这个端口之前逐位相同。
   */
  onOpened?(): void;
}

interface OwnMaterials {
  listCurrent(): boolean;
  /** Count in this owner's last inventory frame; null is unknown, not zero. */
  count(itemId: number): number | null;
}

export interface BountyPanel {
  mount(root: HTMLElement): void;
  bindOwnMaterials(source: OwnMaterials): void;
  refreshOwnMaterials(): void;
  /** 屏幕点是否落在本组控件上(给「UI 先于摇杆 / 攻击」的互斥判定用)。 */
  hitAt(x: number, y: number): boolean;
  /** 换上最新的悬赏行并重画(回执回来后由调用方调用);只画前 `BOUNTY_ROWS_CAP` 行。 */
  setRows(rows: readonly BountyRowView[]): void;
  isOpen(): boolean;
  close(): void;
  /**
   * 登记「收起 → 展开」通知(只在那一刻同步调,收起 / `close()` 都不调;可登记多个),与 `ports.onOpened` 是同一时刻的同一事件。
   * 给装配根接「悬赏展开 ⇒ 收起触屏合成面板」(WS-FND-307):合成面板与本面板、炼金面板叠在同一块屏幕上。
   * 另开一个登记口而不是再塞进 `onOpened`:`onOpened` 的接线(炼金)被 WS-FND-296 / 305 逐字钉住。
   */
  subscribeOpened(fn: () => void): void;
  dispose(): void;
}

export interface BountyRowText {
  title: string;
  tier: string;
  deadline: string;
  action: 'ACCEPT' | 'TURN_IN' | null;
  actionLabel: string;
  hint: string;
}

/* 热区一律 48px(项目约定不小于 48):炼金面板的按钮取 `ALCHEMY_TOUCH_MIN_PX`(44)、行取 48,
   这里按钮与行统一取 48,所以它不是与炼金面板「同名常量对齐」。下面图层 / 卡片 / 入口钮的样式串才与炼金面板逐字对齐
   (入口钮只有 bottom 不同),见文件头:第三份出现时再抽。 */
const TOUCH_MIN_PX = 48;
const S_LAYER = 'position:fixed;inset:0;pointer-events:none;z-index:22;'
  + "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans SC',sans-serif;color:#fff8ec;";
const S_CARD = 'position:absolute;background:#3e2723;border:2px solid #f6d9a8;'
  + 'border-radius:14px;box-shadow:0 3px 0 rgba(62,39,35,.5);box-sizing:border-box;'; /* 底色不透明(G105),同 alchemy_panel.ts */
/* 竖屏:炼金钮(bottom 308..364)正上方 8px;横屏的位置由 client/index.html 的媒体规则覆盖(见 WS-FND-226 / 268)。 */
const S_ENTRY = 'position:absolute;right:calc(12px + env(safe-area-inset-right,0px));'
  + 'bottom:calc(372px + env(safe-area-inset-bottom,0px));width:56px;height:56px;'
  + 'border-radius:50%;display:flex;align-items:center;justify-content:center;'
  + 'font-size:15px;font-weight:800;background:rgba(255,248,236,.94);color:#3e2723;'
  + 'border:3px solid #3e2723;box-shadow:0 3px 0 rgba(62,39,35,.5);'
  + 'pointer-events:auto;cursor:pointer;-webkit-user-select:none;user-select:none;touch-action:none;';
const S_ROW = `min-height:${TOUCH_MIN_PX}px;box-sizing:border-box;padding:6px 10px;display:flex;align-items:center;`
  + 'justify-content:space-between;gap:8px;border-top:1px solid rgba(246,217,168,.25);touch-action:pan-y;';
const S_BTN_IN_LIST = `min-height:${TOUCH_MIN_PX}px;min-width:${TOUCH_MIN_PX}px;box-sizing:border-box;`
  + 'padding:0 10px;display:flex;align-items:center;justify-content:center;border-radius:10px;'
  + 'font-size:15px;font-weight:800;background:#f6d9a8;color:#3e2723;cursor:pointer;'
  + '-webkit-user-select:none;user-select:none;touch-action:pan-y;';
/* 发布者那一行:允许折行(`overflow-wrap:anywhere` 兜长名字 / 长提示),`min-width:0` 让它在 flex 的信息列里能收缩,
   不把右边 48px 的按钮挤出去、也不把卡片撑出屏幕;颜色略亮于其余小字,玩家一眼找到「往哪走」。 */
const S_ISSUER = 'font-size:12px;color:#f6d9a8;min-width:0;overflow-wrap:anywhere;word-break:break-word;';

const BOARD_ROUTE_HINT = '蓝卷轴是悬赏：靠近发布者，在本板接取或交付。黄问号是固定差事：找居民交谈。';
const EMPTY_TEXT = '板上暂时没有悬赏(居民每隔一阵会发布新的)';
const OFFLINE_OPEN = '连接断了:重连后再看悬赏板';
const OFFLINE_ACT = '连接断了:重连后再试';
const UNKNOWN_WHY = '暂时不能接';

function el(css: string, text = ''): HTMLElement {
  const e = document.createElement('div');
  e.style.cssText = css;
  e.textContent = text;
  return e;
}

function onTap(target: HTMLElement, fn: () => void): void {
  target.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    fn();
  });
}

/* 抬手才算点:行在可滚动的列表里,手指竖向拖动不该误触(与炼金面板的材料行同一做法)。 */
function onClick(target: HTMLElement, fn: () => void): void {
  target.addEventListener('click', (ev) => {
    ev.stopPropagation();
    fn();
  });
}

/** 只认 LIST 回执中的本人到期事实，不把本地时间或缺行当成到期。 */
function confirmedExpiredOwn(row: BountyRowView): boolean {
  return row.mine && row.leftMs <= 0;
}

/**
 * 一行悬赏的人话(纯函数):
 * - 本人已接但回执显示到期 ⇒ 不可交付，不再催材料
 * - 已接且材料够 ⇒ 「交付」;已接但不够 ⇒ 灰着的「材料不够」+ 差多少
 * - 没接且服务端说锁着 ⇒ 灰着的「接不了」+ 原因(只认码表里的码,没见过的码不回显)
 * - 其余 ⇒ 「接取」
 * 已接优先于锁定:锁标说的是「能不能接」,接都接了就只剩够不够交。
 */
export function bountyRowText(
  row: BountyRowView, have: number, nameOf: (itemId: number) => string | undefined,
): BountyRowText {
  const name = nameOf(row.itemId) ?? `物品 ${row.itemId}`;
  const base = {
    title: `交付 ${name} ×${row.need}`,
    tier: `报酬品阶:${tierLabel(row.rewardTier)}`,
    deadline: row.leftMs <= 0 ? '已到期' : `约剩 ${Math.ceil(row.leftMs / 60_000)} 分钟`,
  };
  if (confirmedExpiredOwn(row)) {
    return { ...base, title: `原需 ${name} ×${row.need}`, action: null, actionLabel: '不能交付', hint: '无需再为这张悬赏凑材料' };
  }
  if (row.mine) {
    const enough = have >= row.need;
    return {
      ...base,
      action: enough ? 'TURN_IN' : null,
      actionLabel: enough ? '交付' : '材料不够',
      hint: enough ? '回到发布者身边点交付' : `还差 ${row.need - have} 件`,
    };
  }
  if (row.locked) {
    /* 服务端给的码是线上数据:用自有属性判断,免得 `constructor` 之类的串从原型链上取出一个函数来。 */
    const known = Object.prototype.hasOwnProperty.call(BOUNTY_REASON_TEXT, row.why) ? BOUNTY_REASON_TEXT[row.why] : undefined;
    const hint = row.why === 'LEVEL_TOO_LOW' ? `需要 Lv.${row.minLevel}` : (known ?? UNKNOWN_WHY);
    return { ...base, action: null, actionLabel: '接不了', hint };
  }
  return { ...base, action: 'ACCEPT', actionLabel: '接取', hint: `门槛 Lv.${row.minLevel}` };
}

/** 画在屏幕上的一行:签名 + 它的几个节点(`render` 按签名认领旧行,认到就原样保留,见 WS-FND-282)。 */
interface DrawnRow {
  sig: string;
  npcId: string;
  box: HTMLElement;
  /** 「发布者」那一行(1 Hz 定时器与每次 `render` 只改它的文字)。 */
  issuer: HTMLElement;
  /** 「报酬品阶 · 剩余时间」那一行(每次 `render` 只改文字)。 */
  meta: HTMLElement;
}

/**
 * 行签名:凡是会改变这一行「长相」或「点了发什么」的字段都在里面 ——
 * questId 与动作类型(按钮的点击闭包捕获的就是这两个,变了必须重建按钮,不能留着旧闭包)、发布者 id、
 * 标题 / 品阶 / 提示 / 按钮文字(接取 · 交付 · 材料不够 · 接不了,以及门槛、锁的原因、还差几件都落在提示与按钮文字里)。
 * **不含**剩余时间与发布者方位:两者每次回执都可能变,放进签名等于每次回执都重建行(= 回到整表重建);
 * 它们是纯展示文字,按原节点改字就行(与 272 的 1 Hz 定时器同一思路)。
 * 用 JSON 拼接:字段里即便出现分隔符,两行不同的内容也不会撞出同一个签名。
 */
function rowSig(row: BountyRowView, t: BountyRowText): string {
  return JSON.stringify([row.questId, row.npcId, row.itemId, row.need, t.title, t.tier, t.hint, t.action, t.actionLabel]);
}

export function createBountyPanel(ports: BountyPanelPorts): BountyPanel {
  let open = false;
  /** 「收起 → 展开」通知的订阅者(装配根登记,用来收起触屏合成面板;WS-FND-307)。 */
  const openedSubs: Array<() => void> = [];
  let rows: readonly BountyRowView[] = [];
  let ownMaterials: OwnMaterials | null = null;
  let els: { layer: HTMLElement; entry: HTMLElement; panel: HTMLElement; list: HTMLElement; status: HTMLElement } | null = null;
  /* 当前画在列表里的每一行(与屏幕上的节点一一对应,顺序 = 屏幕顺序;`render` 对账后立刻与之同步)。
     1 Hz 定时器只改其中「发布者」节点的文字,不碰按钮所在的行;行被移除时必须同时出表,否则定时器会去刷一个已摘下的节点。 */
  let drawn: DrawnRow[] = [];
  /* 1 Hz 重画的定时器句柄;`null` = 没在跑。只在「打开着且已挂载」时跑,收起 / 卸载必须清掉。 */
  let ticker: unknown = null;

  /* 发布者那一行按**此刻**的名册与玩家位置重算(`ports.issuerOf` 不缓存),只改文字。 */
  function refreshIssuers(): void {
    for (const d of drawn) d.issuer.textContent = issuerLineText(ports.issuerOf(d.npcId));
  }

  function startTicker(): void {
    if (ticker !== null) return;
    const set = ports.setTicker ?? ((fn: () => void, ms: number): unknown => setInterval(fn, ms));
    ticker = set(refreshIssuers, ISSUER_REDRAW_MS);
  }

  function stopTicker(): void {
    if (ticker === null) return;
    const clear = ports.clearTicker ?? ((h: unknown): void => { clearInterval(h as ReturnType<typeof setInterval>); });
    clear(ticker);
    ticker = null;
  }

  function sameOwnDelivery(row: BountyRowView, source: OwnMaterials): boolean {
    const candidates = rows.filter((latest) => latest.questId === row.questId);
    const latest = candidates.length === 1 ? candidates[0] : undefined;
    if (latest === undefined || !latest.mine || confirmedExpiredOwn(latest) ||
        latest.npcId !== row.npcId || !Number.isSafeInteger(latest.itemId) || latest.itemId !== row.itemId ||
        !Number.isSafeInteger(latest.need) || latest.need !== row.need) return false;
    const n = source.count(latest.itemId);
    return n !== null && n >= latest.need;
  }

  /* 新建一行。按钮的点击闭包捕获的是 `row.questId` 与 `t.action`,它们都在行签名里(见 `rowSig`):
     所以「复用旧行」永远不会留着过期闭包 —— 动作类型或 questId 变了,签名就变,这一行(连按钮)整行重建。 */
  function buildRow(row: BountyRowView, t: BountyRowText, sig: string): DrawnRow {
    const info = el('flex:1;min-width:0;');
    const issuer = el(S_ISSUER, issuerLineText(ports.issuerOf(row.npcId)));
    const meta = el('font-size:12px;opacity:.85;', `${t.tier} · ${t.deadline}`);
    info.append(
      el('font-size:14px;font-weight:700;', t.title),
      issuer,
      meta,
      el('font-size:12px;opacity:.85;', t.hint),
    );
    const btn = el(t.action === null ? `${S_BTN_IN_LIST}opacity:.5;` : S_BTN_IN_LIST, t.actionLabel);
    const action = t.action;
    const box = el(S_ROW);
    /* 灰着的行不挂点击处理:点了没有任何动作(也不会发一条注定被服务端拒掉的请求)。 */
    if (action !== null) {
      onClick(btn, () => {
        // 新表已确认本人这张到期时，旧行的迟到点击也不发。
        if (action === 'TURN_IN' && rows.some((latest) => latest.questId === row.questId && confirmedExpiredOwn(latest))) return;
        if (ownMaterials !== null) {
          if (!open || !ownMaterials.listCurrent() || !drawn.some((d) => d.box === box)) return;
          if (action === 'TURN_IN' && !sameOwnDelivery(row, ownMaterials)) return;
        }
        const sent = action === 'ACCEPT' ? ports.accept(row.questId) : ports.turnIn(row.questId);
        if (!sent) ports.say(OFFLINE_ACT);
      });
    }
    box.append(info, btn);
    return { sig, npcId: row.npcId, box, issuer, meta };
  }

  /**
   * 按行对账,不整表重建(WS-FND-282):签名没变的行原样保留(含「接取 / 交付」按钮节点),
   * 只改它的「剩余时间」与「发布者」两处文字;签名变了的行重建那一行;多出的行摘掉,新增的行插到该在的位置。
   * 为什么:列表回执约每 20 秒一次,以前每次都清空整列再重建,手指按下到抬起之间恰好遇到回执,
   * 按下的按钮节点已被摘掉,抬起落在新节点上 ⇒ 这次点击丢了。
   */
  function render(): void {
    if (els === null) return;
    const list = els.list;
    const listCurrent = ownMaterials?.listCurrent() ?? true;
    const shown = listCurrent ? rows.slice(0, BOUNTY_ROWS_CAP) : [];
    els.status.textContent = !listCurrent ? `${BOARD_ROUTE_HINT} 悬赏尚未同步。` :
      shown.length === 0 ? `${BOARD_ROUTE_HINT} ${EMPTY_TEXT}` : BOARD_ROUTE_HINT;
    /* 旧行按签名排队认领:同签名出现多行(服务端重复发同一张)时按先后顺序一对一认领,
       一个旧节点只会被认领一次(不会一行对两处),认不到的新行才重建。 */
    const pool = new Map<string, DrawnRow[]>();
    for (const d of drawn) pool.set(d.sig, [...(pool.get(d.sig) ?? []), d]);
    const kept = new Set<DrawnRow>();
    const next: DrawnRow[] = [];
    for (const row of shown) {
      const mine = row.mine && !confirmedExpiredOwn(row);
      const count = ownMaterials !== null && mine ? ownMaterials.count(row.itemId) : ports.have(row.itemId);
      const base = bountyRowText(row, count ?? 0, (id) => ports.nameOf(id));
      const t: BountyRowText = count === null
        ? { ...base, action: null, actionLabel: '等待同步', hint: '等待本次背包同步后再交付' } : base;
      const sig = rowSig(row, t);
      const hit = pool.get(sig)?.shift();
      if (hit === undefined) {
        next.push(buildRow(row, t, sig));
        continue;
      }
      kept.add(hit);
      /* 剩余时间不进签名(每次回执都可能变,进了就等于每次都重建):只改文字节点。发布者方位同理,按此刻位置重算。 */
      hit.meta.textContent = `${t.tier} · ${t.deadline}`;
      hit.issuer.textContent = issuerLineText(ports.issuerOf(row.npcId));
      next.push(hit);
    }
    for (const d of drawn) if (!kept.has(d)) d.box.remove();
    /* 摘完多余行后,列表里只剩复用的旧行(保持旧的相对顺序);逐位核对,位置对的不动,不对的才移动 / 插入。 */
    next.forEach((d, i) => {
      const at = list.children[i];
      if (at === d.box) return;
      if (at === undefined) list.append(d.box);
      else list.insertBefore(d.box, at);
    });
    drawn = next;
  }

  function setOpen(v: boolean): void {
    open = v;
    if (els === null) return;
    els.panel.style.display = v ? 'block' : 'none';
    if (!v) {
      /* 收起后不再有人看方位:停表,关着的面板不做任何重画。 */
      stopTicker();
      return;
    }
    /* 展开的这一刻通知装配根(收起支路已在上面 return,所以收起不通知),由它收起占同一位置的炼金面板(WS-FND-296)。 */
    ports.onOpened?.();
    /* 另一个登记口(WS-FND-307):装配根用它收起触屏合成面板;同样只在展开路径上调。 */
    for (const fn of openedSubs) fn();
    /* 重开先按最新背包数画一遍旧行:材料刚凑够时不用等列表回执,「交付」就能点。
       同一次 `render` 也按此刻的位置重算发布者方位;之后每秒只刷新那一行字(见 `ISSUER_REDRAW_MS`)。 */
    render();
    startTicker();
    if (!ports.list()) ports.say(OFFLINE_OPEN);
  }

  function build(): NonNullable<typeof els> {
    const layer = el(S_LAYER);
    const entry = el(S_ENTRY, '悬');
    /* id 给 `client/index.html` 的横屏位置覆盖用,也是 WS-FND-226 量它的依据。 */
    entry.id = 'bounty_entry';
    const panel = el(
      `${S_CARD}pointer-events:auto;left:8px;top:56px;width:min(340px,calc(100vw - 172px));`
      + 'max-height:calc(100vh - 140px);overflow-y:auto;touch-action:pan-y;',
    );
    panel.id = 'bounty_panel';
    /* 显式写 display 而不靠样式串:收起 / 展开都改同一个属性,读写一致。 */
    panel.style.display = 'none';
    panel.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });
    const status = el('padding:6px 10px;font-size:13px;min-height:20px;opacity:.9;');
    const list = el('');
    const closeBtn = el(`${S_BTN_IN_LIST}margin:8px;`, '关');
    onClick(closeBtn, () => { setOpen(false); });
    panel.append(status, list, closeBtn);
    layer.append(entry, panel);
    onTap(entry, () => { setOpen(!open); });
    return { layer, entry, panel, list, status };
  }

  const inside = (e: HTMLElement, x: number, y: number): boolean => {
    const r = e.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };

  return {
    mount(root) {
      if (els !== null) return;
      els = build();
      root.append(els.layer);
      render();
    },
    hitAt(x, y) {
      /* 面板只在打开着时认:收起后它的矩形不该再吃掉左上一大块的点击。 */
      return els !== null && (inside(els.entry, x, y) || (open && inside(els.panel, x, y)));
    },
    setRows(next) {
      rows = next;
      render();
    },
    bindOwnMaterials(source) {
      ownMaterials = source;
      if (open) render();
    },
    refreshOwnMaterials() {
      if (open) render();
    },
    isOpen: () => open,
    close: () => { setOpen(false); },
    subscribeOpened(fn) { openedSubs.push(fn); },
    dispose() {
      /* 先停表再摘 DOM:面板开着时卸载,定时器若不清,会在已卸载的节点上一直跑下去(并让 node 测试进程挂着不退出)。 */
      stopTicker();
      drawn = [];
      els?.layer.remove();
      els = null;
      open = false;
    },
  };
}
