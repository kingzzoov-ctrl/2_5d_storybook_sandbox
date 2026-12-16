/**
 * R2 溪湾三个纯合同的内存装配夹具。只放 tests：不启动房间，
 * 不产生真实证明、公共格、库存或奖品。权威输入由用例独立注入。
 */
import {
  createR2Ch01State, decideR2Ch01, r2Ch01PersonalOf, type R2Ch01Authority, type R2Ch01Intent,
  type R2Ch01Request, type R2Ch01RequestScope, type R2Ch01Result, type R2Ch01Save,
  type R2Ch01State,
} from '../../server/src/quests/r2_ch01_progress.ts';
import {
  CREEK_BAY_GRAYBOX, creekBayDistances, validateCreekBayGraybox,
} from '../../server/src/world/chapters/creek_bay_graybox.ts';
import {
  resolveR2NpcContact, type R2NpcContactSnapshot, type R2NpcContactTarget,
} from '../../server/src/npc/r2_role_contact.ts';

export type FixtureAttestation = Omit<R2Ch01Authority, 'compatibleMapVersions'>;

export interface FixtureNpcSnapshot {
  readonly scope: R2Ch01RequestScope;
  readonly tick: number;
  readonly publicRev: number;
  readonly roster: R2NpcContactSnapshot;
  /** 岗位公告 ID 不等于地点 ID；不搬运未公开的家庭/人物状态。 */
  readonly boardAnchors: Readonly<Record<string, string>>;
}

interface FixtureImage {
  readonly state: R2Ch01State;
  readonly observedIntents: ReadonlyMap<string, R2Ch01Intent>;
}

/** 仅内存对象镜像。不是序列化格式、SQLite 或 crash journal。 */
interface FixtureCheckpoint {
  readonly scope: R2Ch01RequestScope;
  readonly tick: number;
  readonly image: FixtureImage;
}

type WithoutState<T> = T extends { readonly state: R2Ch01State } ? Omit<T, 'state'> : never;
type FixtureSubmitResult = WithoutState<R2Ch01Result>
  | { readonly status: 'fixture-aborted'; readonly currentPublicRev: number; readonly intents: readonly [] };
const sameSave = (a: R2Ch01Save, b: R2Ch01Save): boolean =>
  a.worldSaveId === b.worldSaveId && a.saveEpoch === b.saveEpoch;

export function createR2Ch01DesignHarness(
  scope: R2Ch01RequestScope,
  options: { readonly compatibleMaps?: readonly string[]; readonly checkpoint?: FixtureCheckpoint } = {},
) {
  const geometryIssues = validateCreekBayGraybox(CREEK_BAY_GRAYBOX);
  if (geometryIssues.length) throw new Error('Invalid graybox: ' + geometryIssues.join(', '));
  const bound = { ...scope };
  const compatibleMaps = [...(options.compatibleMaps ?? [bound.mapVersion])];
  if (!compatibleMaps.includes(bound.mapVersion)) throw new Error('Invalid fixture map');
  const checkpoint = options.checkpoint;
  if (checkpoint && (!sameSave(checkpoint.scope, bound) || !sameSave(checkpoint.image.state.save, bound)
    || !compatibleMaps.includes(checkpoint.scope.mapVersion))) {
    throw new Error('Foreign fixture checkpoint');
  }
  let tick = checkpoint?.tick ?? 0;
  let image: FixtureImage = checkpoint ? structuredClone(checkpoint.image)
    : { state: createR2Ch01State(bound), observedIntents: new Map() };
  const accessible = creekBayDistances(CREEK_BAY_GRAYBOX, CREEK_BAY_GRAYBOX.entry);

  const blocked = (reason: string) => ({ status: 'unavailable' as const, reason });

  return {
    /** 手推快照时点，不用墙钟，也不驱动日程或家庭。 */
    advanceTo(next: number): void {
      if (!Number.isSafeInteger(next) || next < tick) throw new Error('Non-monotonic fixture tick');
      tick = next;
    },

    /** 人与公告只提供当前位置线索，绝不补授权或流水事实。 */
    contact(target: R2NpcContactTarget, snapshot: FixtureNpcSnapshot) {
      if (!sameSave(snapshot.scope, bound) || snapshot.scope.mapVersion !== bound.mapVersion) {
        return blocked('foreign-snapshot');
      }
      if (snapshot.tick !== tick || snapshot.publicRev !== image.state.public.publicRev) {
        return blocked('stale-snapshot');
      }
      const contact = resolveR2NpcContact(snapshot.roster, target);
      if (contact.kind === 'unavailable') return blocked(contact.reason);
      const anchor = contact.kind === 'public-board'
        ? (Object.hasOwn(snapshot.boardAnchors, contact.boardId) ? snapshot.boardAnchors[contact.boardId] : undefined)
        : contact.anchorId;
      if (anchor === undefined || !accessible.has(anchor)) return blocked('anchor-unavailable');
      return { status: 'located' as const, anchor, contact };
    },

    submit(request: R2Ch01Request, attestation: FixtureAttestation, abortBeforeCommit = false): FixtureSubmitResult {
      const decision = decideR2Ch01(image.state, request, { ...attestation, compatibleMapVersions: compatibleMaps });
      if (decision.status === 'committed') {
        if (abortBeforeCommit) return {
          status: 'fixture-aborted', currentPublicRev: image.state.public.publicRev, intents: [],
        };
        const observedIntents = new Map(image.observedIntents);
        for (const intent of decision.intents) {
          if (observedIntents.has(intent.key)) throw new Error('Duplicate fixture intent: ' + intent.key);
          observedIntents.set(intent.key, intent);
        }
        image = { state: decision.state, observedIntents };
      }
      const { state: _internal, ...result } = decision;
      return structuredClone(result);
    },

    publicView() { return structuredClone(image.state.public); },
    personalView(actorId: string) { return structuredClone(r2Ch01PersonalOf(image.state, actorId)); },
    observedIntents() { return structuredClone([...image.observedIntents.values()]); },
    checkpoint(): FixtureCheckpoint { return structuredClone({ scope: bound, tick, image }); },
  };
}
