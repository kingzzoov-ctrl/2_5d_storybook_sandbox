/**
 * 主线 HUD 的那一行字(WS-FND-311,G27 客户端半边):把 `planMainlineHud` 算出的一行话画到屏幕上。
 *
 * 文案是纯函数的事(`mainline_hud.ts`,键盘 / 触屏两张表);本文件只管 DOM:建一张小卡片、改文字、隐藏。
 * 数据从哪来:服务端 `{t:'mainline'}` 下行帧 → `net/session.ts#onMainline` → `main.ts` 逐帧 `update(plan)`。
 * `update(null)` = 还没收到过主线帧(或房间没有读口)⇒ 整张卡片不显示,不画一行「第 1 步」之类的猜测。
 * ★ WS-FND-315(G36):**断线也走 `null`**——`main.ts` 逐帧里会话不是 `live`(closed / failed / connecting / idle / 没有会话)时先把视图清成 `null`,
 * 所以断线那一刻这一行整张隐藏,重连握手后首个主线帧(服务端一定先发,WS-FND-311)到达才再显示;本文件自己不认识会话状态。
 *
 * ## 位置为什么在这里(版面数字都来自已有元素,不是量出来的)
 *
 * - 顶栏(触屏按钮条)在右上 `8..52px`;窄屏(≤640px)的血条卡 / 目标卡在 `top:62px`、实测高 74px ⇒ 底边 136px(`client/index.html`、WS-FND-226);
 *   所以这一行放在 `top:144px`(与窄屏合成面板顶边 144px 同一个数)。宽屏血条卡 `top:10px` 底边约 84px,同一位置更宽松。
 * - `pointer-events:none`:整层与卡片都不吃指针 ⇒ 摇杆起手、按钮条、圆钮列的命中判定一个字节都不受影响,`main.ts#pointerConsumedByUi` 不需要认识它。
 * - `z-index:18`:比 HUD 根(20)和各面板层(22)都低 ⇒ 合成 / 炼金 / 悬赏面板打开时盖住它,而不是它盖住面板。
 *   ★ WS-FND-330(G37):修前是层 19,而 NPC 名牌层是 15,两者相交时本行盖住名牌;现在名牌层抬到 19、本行降到 18(名牌在本行之上),
 *   名牌仍低于 HUD 根 20 与各面板层 22。整数层号下 19 与 20 之间没有空位,所以只能是「本行 18、名牌 19」;层序全表与理由写在 `stage/nameplates.ts` 文件头。
 * - 字号 12px、行高 16px、`max-height:48px` + `overflow:hidden`:**实际只有 2 行完整可见,第 3 行会被腰斩**(不是「三行都看得见」)。
 *   `lane/evid-g27` 任务 G 的几何读数(自报,两遍一致):62 字的自造探针文案折 3 行,`scrollHeight` 56 > `clientHeight` 44,第 3 行只露约半行;
 *   现有 7 句触屏文案(38~53 字,最长 53 字)在 390 宽下都是 2 行、没被裁。窄屏(如 320 宽,每行约 23 字)53 字那句会折 3 行、被腰斩,
 *   这一条是**推算、没测**;改文案或改 `max-height` 之前要先量。
 *
 * ⚠️ 诚实边界:以上版面是读常量推出来的;`lane/evid-g27` 在真浏览器(390×844 触屏、无 GPU,读数是车道自报,协调者只看过一张整帧截图)补了读数:
 * - 本行矩形 [8,144,382,188],文案折两行、没被 `max-height` 裁掉;与触屏按钮条、血条卡、右下圆钮列、快捷栏相交 0 px²。
 * - 合成 / 炼金 / 悬赏三张面板展开时都盖住本行(层 22 > 19):相交 10648 / 9592 / 6540~9592 px²(悬赏面板高度随内容变)。
 * - 炼金面板的飘字条(`top:140px`,3.5 秒一闪)与本行相交**不是几像素,而是 8580 px²**(本行面积的约一半),飘字条在更高的层(22)盖住本行;
 *   这个数是**强制显示**飘字条量的,没有自然触发过(被拒回执与空的取回回执都不出话),所以只能说「出现时的几何」,不能说「多常出现」。
 * - 【修前读数,G37 已改】当时 NPC 名牌层是 15、本行是 19,两者相交时名牌被本行盖住,相交面积随 NPC 游走变化(自报 76~1372.8 px²,不同读数取自不同取样);
 *   现在名牌层是 19、本行是 18,相交处名牌在上(判据 WS-FND-330;真页面 `elementFromPoint` 读数见 `lane/g37visual` 的 findings,不在本注释里重述)。
 * 没验到:真机、非 390×844 视口、横屏、桌面键盘视口。
 */

import type { MainlineHudPlan } from './mainline_hud.ts';

const S_LAYER = 'position:fixed;inset:0;pointer-events:none;z-index:18;'
  + "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans SC',sans-serif;color:#fff8ec;";
const S_CARD = 'position:absolute;left:calc(8px + env(safe-area-inset-left,0px));'
  + 'top:calc(144px + env(safe-area-inset-top,0px));'
  + 'max-width:calc(100vw - 16px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px));'
  + 'max-height:48px;overflow:hidden;line-height:16px;font-size:12px;font-weight:700;'
  + 'padding:4px 10px;border-radius:12px;background:rgba(62,39,35,.82);border:2px solid #f6d9a8;'
  + 'box-shadow:0 2px 0 rgba(62,39,35,.5);display:none;pointer-events:none;';
/** 六步全通后的边框色(与待办的米黄区分开;文字里还有 `✓` 兜底,不只靠颜色)。 */
const C_DONE = '#a8e6a1';
const C_TODO = '#f6d9a8';

export interface MainlineLine {
  /** 把卡片挂到容器里。幂等(重复调用不重复建 DOM)。 */
  mount: (root: HTMLElement) => void;
  /** Temporary, local objective for the same non-interactive HUD slot; null restores the six-step hint. */
  setLocalObjective: (source: () => MainlineHudPlan | null) => void;
  /** 画一行;`null` ⇒ 隐藏。文字与完成态都没变时不碰 DOM。 */
  update: (plan: MainlineHudPlan | null) => void;
  /** 卸掉 DOM(`main()` 卸载链调用;之后可再 `mount`)。 */
  dispose: () => void;
}

/** 构造**不碰 document**(node 里 import 必须不抛);DOM 只在 `mount` 里建。 */
export function createMainlineLine(): MainlineLine {
  let layer: HTMLElement | null = null;
  let card: HTMLElement | null = null;
  /** 上一次画下去的内容:`null` = 隐藏。 */
  let localObjective: (() => MainlineHudPlan | null) | null = null;
  let shown: { text: string; done: boolean } | null = null;

  return {
    mount(root): void {
      if (layer !== null) return;
      const l = document.createElement('div');
      l.style.cssText = S_LAYER;
      l.id = 'mainline_layer';
      const c = document.createElement('div');
      c.style.cssText = S_CARD;
      c.id = 'mainline_line';
      c.setAttribute('role', 'status');
      c.setAttribute('aria-label', '主线指引');
      l.appendChild(c);
      root.appendChild(l);
      layer = l;
      card = c;
      shown = null;
    },

    setLocalObjective(source): void { localObjective = source; },

    update(plan): void {
      if (card === null) return;
      if (plan === null) {
        if (shown !== null) { card.style.display = 'none'; shown = null; }
        return;
      }
      plan = localObjective?.() ?? plan;
      if (shown !== null && shown.text === plan.text && shown.done === plan.done) return;
      card.textContent = plan.text;
      card.style.borderColor = plan.done ? C_DONE : C_TODO;
      card.style.display = 'block';
      shown = { text: plan.text, done: plan.done };
    },

    dispose(): void {
      localObjective = null;
      if (layer !== null && layer.parentNode !== null) layer.parentNode.removeChild(layer);
      layer = null;
      card = null;
      shown = null;
    },
  };
}
