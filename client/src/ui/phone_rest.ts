import type { EntryReceipt } from '../net/action_entry.ts';

export interface PhoneRestTransport {
  readonly session: object;
  readonly epoch: number;
}

function sameTransport(a: PhoneRestTransport | null, b: PhoneRestTransport | null): boolean {
  return a !== null && b !== null && a.session === b.session && a.epoch === b.epoch;
}

/** Present original bed and foot from the same live transport; not a bedroom classification. */
export interface PhoneRestFoot {
  readonly owner: object;
  readonly transport: PhoneRestTransport;
  readonly x: number;
  readonly y: number;
  readonly bedX: number;
  readonly bedY: number;
  readonly footWord: number;
  readonly bedWord: number;
}

export interface PhoneRestPrompt extends PhoneRestFoot {
  readonly revision: number;
  readonly waiting: boolean;
}

export function samePhoneRestPrompt(a: PhoneRestPrompt | null, b: PhoneRestPrompt | null): boolean {
  return a !== null && b !== null && a.owner === b.owner && sameTransport(a.transport, b.transport) && a.revision === b.revision &&
    a.waiting === b.waiting && a.x === b.x && a.y === b.y && a.bedX === b.bedX && a.bedY === b.bedY &&
    a.footWord === b.footWord && a.bedWord === b.bedWord;
}

function restReply(r: EntryReceipt): string | null {
  if (r.action !== 'SLEEP') return null;
  const e = r.effect;
  if (r.ok === true && r.kind === 'OK' && r.reason === undefined && e?.sleeping === true &&
      typeof e.alreadySleeping === 'boolean' && e.clockBase === 'WORLD' &&
      typeof e.sinceMs === 'number' && Number.isSafeInteger(e.sinceMs) && e.sinceMs >= 0 &&
      typeof e.untilMs === 'number' && Number.isSafeInteger(e.untilMs) && e.untilMs > e.sinceMs &&
      typeof e.remainingMs === 'number' && Number.isSafeInteger(e.remainingMs) && e.remainingMs > 0 &&
      e.remainingMs <= e.untilMs - e.sinceMs) {
    return e.alreadySleeping ? '你已在休息，时长不叠加。' : '房间已确认休息。';
  }
  if (r.ok !== false || e !== undefined || typeof r.reason !== 'string') return null;
  if (r.kind === 'INVALID' && (r.reason === '只有站在卧室(COZY_BEDROOM)里才能睡觉' ||
      r.reason === '已离开卧室 ⇒ 睡眠结束(只有站在卧室里才能继续睡)')) {
    return '需要在已围合并识别为森系茶歇卧室的房间里，只有一张床还不够。';
  }
  if (r.kind === 'INVALID' && r.reason === '拿不到房间效果状态(玩家不在世界里或世界源不支持)⇒ 无法确认是否在卧室') {
    return '此处尚未确认卧室，休息没有开始。';
  }
  if (r.kind === 'PERMISSION' || r.kind === 'THROTTLED' || r.kind === 'ROOM_CLOSED') {
    return '休息请求未执行。';
  }
  return null;
}

export function createPhoneRest(ports: {
  owner(): object | null;
  transport(): PhoneRestTransport | null;
  nearby(): PhoneRestFoot | null;
  send(): boolean;
  say(text: string): void;
}) {
  let pending: { owner: object; transport: PhoneRestTransport } | null = null;
  let anotherSleep: PhoneRestTransport | null = null;
  let touchSending = false;
  let revision = 0;
  const read = (): PhoneRestPrompt | null => {
    const foot = ports.nearby();
    if (foot === null || sameTransport(foot.transport, anotherSleep)) return null;
    return { ...foot, revision, waiting: pending !== null && foot.owner === pending.owner &&
      sameTransport(foot.transport, pending.transport) };
  };
  return {
    read,
    /** Both the old K and new touch use the existing ActionEntry. Never change K's send. */
    passSleepSend(send: () => boolean): boolean {
      if (touchSending) return send();
      // K can reach the original send before FULL, inventory or terrain arrive.
      // Stamp its actual Session/OPEN epoch before calling that same raw send.
      // Only its authoritative false says definitely unsent; exceptions stay unknown.
      const transport = ports.transport();
      if (transport === null) return send();
      const prior = anotherSleep;
      anotherSleep = transport;
      const sent = send();
      if (!sent && anotherSleep === transport) anotherSleep = prior;
      return sent;
    },
    activate(painted: PhoneRestPrompt): void {
      const live = read();
      if (live === null || live.waiting || !samePhoneRestPrompt(painted, live)) return;
      pending = { owner: live.owner, transport: live.transport };
      touchSending = true;
      try {
        if (!ports.send()) { pending = null; revision += 1; }
      } catch {
        // Sending threw: keep this physical connection's outcome unknown. Do not resend.
      } finally {
        touchSending = false;
      }
    },
    receive(receipt: EntryReceipt): void {
      const owner = ports.owner(), transport = ports.transport(), attempt = pending;
      if (owner === null || attempt === null || owner !== attempt.owner ||
          !sameTransport(transport, attempt.transport) || sameTransport(transport, anotherSleep)) return;
      const result = restReply(receipt);
      if (result === null) return;
      pending = null;
      revision += 1;
      ports.say(result);
    },
  };
}
