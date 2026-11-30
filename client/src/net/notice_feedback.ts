/**
 * 服务端「给玩家读的一句话」(`t:'notice'`)的客户端解析(WS-FND-239,G10 剩余项,WS-FND-238 的客户端半边)。
 *
 * ## 为什么需要它
 * 服务端把 Boss 击败结算拼成一句人话(`击败了「果冻国王·波波大帝」!经验 +800,升到 Lv.3,战利品 3 样落在脚边`),
 * 随 `{ t:'notice', lines:[…] }` 下发。客户端此前不认这种帧,落进「未知文本报文」分支被吞,玩家依旧什么也读不到。
 *
 * ## 与别的下行帧的区别
 * 这是**事件队列**不是整表快照:话只说一次,服务端读走即清、没话时一帧都不发。所以收到空数组不是「没有话」,
 * 而是协议漂移 ⇒ 整帧作废并在 `onDrop` 留痕,而不是悄悄当成无事发生。
 */

/**
 * 校验一帧提示。形状对才收,**一行不对整帧作废**(收一半 = 玩家读到半截话,而且看不出少了什么)。
 * 返回副本:调用方怎么改都碰不到原帧。
 */
export function parseNoticeFrame(raw: unknown): string[] | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const frame = raw as { t?: unknown; lines?: unknown };
  if (frame.t !== 'notice') return null;
  const lines = frame.lines;
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const out: string[] = [];
  for (const line of lines) {
    if (typeof line !== 'string' || line.trim() === '') return null;
    out.push(line);
  }
  return out;
}
