/**
 * 主线进度「回退」判定(WS-FND-500,G36 方案 A 的纯函数半边;`main.ts` 的接线由 WS-FND-501 钉住)。
 *
 * ## 为什么需要它
 * 重连后服务端若恢复了较早的存档(进程被杀丢最近存档窗口 / 整库备份恢复),主线卡片的步数会变小,
 * 而客户端没有任何地方记得「上一次是第几步」,玩家看到步数倒退却没有解释。
 * 服务端判不了回退(账本是内存里的 Map,重启即无;线上帧只有 step / stepId / done / progress 四个字段),
 * 所以只能客户端记、客户端比,线协议一个字不动。
 *
 * ## 判据(同时满足才报)
 * 1. 记忆里有上一份视图,且主人已知、与当前主人一致;
 * 2. 当前视图与记忆里的不是同一个对象(`parseMainlineFrame` 每帧返回新对象,所以「对象换了」即「期间收到过新帧」);
 * 3. 新名次 < 记忆名次。
 * 不依赖「见过一次断线」:后台标签页 rAF 暂停时,断线与重连可以整段发生在没有任何一帧的时间里。
 * 视图为 `null`(WS-FND-315 在会话非 live 时把它清空)⇒ 不读不写记忆,所以断线不会清掉「上一次」。
 *
 * ## 名次
 * `done ? step + 1 : step`。全通时服务端把 `step` 停在末步且 `done:true`,折成「末步 + 1」才分得清
 * 「全通 → 第 6 步」与「第 6 步 → 第 6 步」。不写死 7:服务端步数是 `MAINLINE_STEP_IDS.length`,
 * 客户端校验也不卡上界(`mainline_feedback.ts`),加步之后这个折法仍然单调。
 *
 * ## 没有可信基线(`rank = 0`)
 * 主人换了,或「主人换了但视图还是同一个对象」(旧主人的视图没来得及被清,名次不属于新主人)⇒ 只记不比,
 * 之后新主人的第一份新视图名次 ≥ 1 > 0,不会被当成回退。
 *
 * ## 范围边界(不是缺陷)
 * 记忆活在 `main.ts` 的闭包里:同页断线重连不重建会话,记忆还在 ⇒ 提示;刷新页面整份丢失 ⇒ 首帧只记不报。
 *
 * ## 零 import
 * 与 `mainline_feedback.ts` / `action_entry.ts` 同一手法:放在 `net/`,不新增跨目录依赖边;视图用结构类型。
 * 文件名不含主线英文名:WS-FND-315 按「import 行含该词」数,钉着主线相关 import 恰好三条。
 */

/** 判名次只要这两个字段;`MainlineWire` 结构兼容。 */
export interface ProgressViewLike {
  readonly step: number;
  readonly done: boolean;
}

export interface ProgressMemory {
  /** 记下这份视图时的 `playerId`;`null` = 身份未知(未知不比较)。 */
  readonly owner: string | null;
  /** 上一次比较用的视图对象(同一对象 ⇒ 期间没有新帧)。 */
  readonly view: ProgressViewLike | null;
  /** 该视图的名次;0 = 没有可信基线。 */
  readonly rank: number;
}

export interface ProgressVerdict {
  /** 新记忆;没有任何变化时就是传进来的那个对象(逐帧调用不产生垃圾)。 */
  readonly memory: ProgressMemory;
  /** 要飘的一句话;`null` = 不报。 */
  readonly notice: string | null;
}

/** 全新记忆(页面刚打开 / 刷新之后)。 */
export const PROGRESS_MEMORY_EMPTY: ProgressMemory = Object.freeze({ owner: null, view: null, rank: 0 });

export function progressRankOf(v: ProgressViewLike): number {
  return v.done ? v.step + 1 : v.step;
}

/** 一句话:回到第几步(或已全通)、之前到过哪。全通一侧不硬写「六步」,按 `step` 渲染;长度上界由 WS-FND-500 钉着。 */
export function regressNoticeOf(from: ProgressViewLike, to: ProgressViewLike): string {
  const back = to.done ? '已全部通关' : `第 ${to.step} 步`;
  const was = from.done ? '已全部通关' : `到过第 ${from.step} 步`;
  return `进度回到${back}(之前${was}),服务器可能恢复了较早的存档`;
}

/**
 * 逐帧调用:喂当前视图(可为 `null`)与当前主人,得到新记忆与要不要报。
 * 纯函数:不改入参;同一视图对象、同一主人重复喂返回原记忆对象。
 */
export function judgeProgressRegress(memory: ProgressMemory, view: ProgressViewLike | null, owner: string | null): ProgressVerdict {
  if (view === null) return { memory, notice: null };
  if (view === memory.view && owner === memory.owner) return { memory, notice: null };
  const rank = progressRankOf(view);
  if (memory.view === null || owner === null || owner !== memory.owner) {
    return { memory: { owner, view, rank: view === memory.view ? 0 : rank }, notice: null };
  }
  const regressed = rank < memory.rank;
  return { memory: { owner, view, rank }, notice: regressed ? regressNoticeOf(memory.view, view) : null };
}
