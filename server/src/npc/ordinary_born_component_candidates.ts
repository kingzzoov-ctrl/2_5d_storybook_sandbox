/** Private ordinary-world birth recipe basis. Candidate indices are not
 * asset IDs, a wardrobe, or an identity or rendering permission. */
import { createHash } from 'node:crypto';

const RULE = 'ordinary-native-born-component-index@1';
const SLOTS = ['body', 'skin', 'head', 'hair', 'eyes', 'brows', 'nose', 'mouth'] as const;
type Slot = typeof SLOTS[number];
type BirthKey = Readonly<{ roomId: string; birthNpcId: string; bornAtMs: number }>;
export type OrdinaryBornComponentCandidates = Readonly<{
  rule: typeof RULE;
  assetBinding: 'unbound';
  indices: Readonly<Record<Slot, number>>;
}>;

export function makeOrdinaryBornComponentCandidates(birth: BirthKey): OrdinaryBornComponentCandidates | undefined {
  const { roomId, birthNpcId, bornAtMs } = birth;
  if (typeof roomId !== 'string' || roomId.length === 0 || typeof birthNpcId !== 'string' ||
      !/^npc_kid_[0-9a-f]{12}$/.test(birthNpcId) ||
      !Number.isSafeInteger(bornAtMs) || bornAtMs < 0) return undefined;
  try {
    // The private birth key, not seat, palette, stage or RNG state, fixes the slots.
    const bytes = createHash('sha256').update(JSON.stringify([RULE, roomId, birthNpcId, bornAtMs])).digest();
    const indices = Object.freeze({
      body: bytes.readUInt16BE(0),
      skin: bytes.readUInt16BE(2),
      head: bytes.readUInt16BE(4),
      hair: bytes.readUInt16BE(6),
      eyes: bytes.readUInt16BE(8),
      brows: bytes.readUInt16BE(10),
      nose: bytes.readUInt16BE(12),
      mouth: bytes.readUInt16BE(14),
    });
    return Object.freeze({ rule: RULE, assetBinding: 'unbound', indices });
  } catch {
    // An unavailable cosmetic basis cannot veto the original birth.
    return undefined;
  }
}

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Verify an existing candidate set only. Missing/unknown rows never gain one. */
export function readOrdinaryBornComponentCandidates(
  birth: BirthKey, raw: unknown,
): OrdinaryBornComponentCandidates | undefined {
  if (!record(raw) || raw.rule !== RULE || raw.assetBinding !== 'unbound' || Object.keys(raw).length !== 3) {
    return undefined;
  }
  const indices = raw.indices;
  if (!record(indices) || Object.keys(indices).length !== SLOTS.length) return undefined;
  const expected = makeOrdinaryBornComponentCandidates(birth);
  return expected !== undefined && SLOTS.every(slot => indices[slot] === expected.indices[slot])
    ? expected : undefined;
}
