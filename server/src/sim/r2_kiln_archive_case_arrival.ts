import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { ARCHIVE_CONTENT, ARCHIVE_NODES, ARCHIVE_SITES, type ArchiveCell } from '../world/chapters/clockwork_archive_scene.ts';
import {
  ARCHIVE_FIRST_CASE, CASE_NOTICE, CASE_ORIGINALS, CASE_SITES, KILN_ARCHIVE_FOYER_MAP, KILN_ARCHIVE_K9_MAP,
  buildArchiveOpeningScene, type ArchiveLead,
} from '../world/chapters/kiln_archive_case_scene.ts';
import { KILN_ARCHIVE_RECORDS } from '../world/chapters/night_kiln_scene.ts';
import { KILN_SHIFT_STORY_KEY } from '../world/chapters/night_kiln_shift_story_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { createNightKilnK9Story, type NightKilnK9Options, type NightKilnShiftRecord, type NightKilnShiftSeat } from './r2_night_kiln_shift_story.ts';
import {
  bindClockworkCaseRelayDuty, buildClockworkCaseRelayScene, CLOCKWORK_CASE_RELAY_MAP, RELAY_REHEARSAL, RELAY_SOFT_APRONS,
  type RelayGalleryReceipt,
} from './r2_clockwork_archive_relay_gallery.ts';
import { WorldSim } from './world_sim.ts';

type Land = 'kiln' | 'foyer';
type Position = { x: number; y: number; z: number };
type Fixture = Readonly<{ anchor: ArchiveCell; at: ArchiveCell; obj: number }>;
export interface KilnArchiveCaseOptions extends Omit<NightKilnK9Options, 'mode' | 'mapVersion'> {
  readonly mode: 'in-process-kiln-archive-case@1';
  readonly kilnMap: typeof KILN_ARCHIVE_K9_MAP;
  readonly foyerMap: typeof KILN_ARCHIVE_FOYER_MAP;
}
export interface KilnArchiveNightComparisonOptions extends Omit<KilnArchiveCaseOptions, 'mode'> {
  readonly mode: 'in-process-kiln-archive-night-comparison@1';
}
export interface KilnArchiveCaseRelayWorkshopOptions extends Omit<KilnArchiveNightComparisonOptions, 'mode' | 'foyerMap'> {
  readonly mode: 'in-process-kiln-archive-case-relay-workshop@1';
  readonly foyerMap: typeof CLOCKWORK_CASE_RELAY_MAP;
}
export const CLOCKWORK_CONTROL_ADVICE = 'clockwork-archive:local-control-recommendation';
type Priority = 'return-mail' | 'inspection';
const adviceLines = Object.freeze({
  'return-mail':'先留一条回信路。北岸等自己的回铃，南岸也能认出自己那一份；不把钟拨成同一个时刻。',
  inspection:'先留检修窗口。试验廊能把两个记号分别停下，真设备还要等地方验收。',
});
export const ARCHIVE_NIGHT_COMPARISON = 'clockwork-archive:night-handoff-working-note';
const deny = <Reason extends string>(reason: Reason) => ({ status: 'denied' as const, reason });
const slipTag = Symbol('actor-owned first archive inquiry');
type Slip = Readonly<{
  key: typeof ARCHIVE_FIRST_CASE; firstLead: ArchiveLead; source: string; next: string; [slipTag]: true;
}>;
type Manual = Readonly<{
  source: typeof KILN_ARCHIVE_RECORDS.manual.source;
  revision: typeof KILN_ARCHIVE_RECORDS.manual.version;
}>;
type Handoff = Readonly<{
  source: typeof KILN_ARCHIVE_RECORDS.handoff.source;
  confirms: typeof KILN_ARCHIVE_RECORDS.handoff.confirms;
}>;
type FiledNight = Readonly<{ record: NightKilnShiftRecord; manual: Manual; handoff: Handoff }>;
type Reading = 'different-handoff-rules' | 'same-morning-proves-cause';
const clue = '夜窑先等上一班回铃，回页末页却把四处一律填作清晨。只记两份规矩不同，不记谁下令。';
const nextClue = '还要找潮盐自己留下的发、收两联，再实查一项今天可用的修复。';
type NightComparison = Readonly<{
  key: typeof ARCHIVE_NIGHT_COMPARISON;
  manual: Manual;
  handoff: Handoff;
  rosterSource: typeof CASE_ORIGINALS.roster.source;
  firstLead: ArchiveLead;
  line: string;
  next: string;
}>;
type ControlAdvice = Readonly<{
  key: typeof CLOCKWORK_CONTROL_ADVICE;
  priority: Priority;
  reading: typeof ARCHIVE_NIGHT_COMPARISON;
  exercise: typeof RELAY_REHEARSAL;
  line: string;
}>;
type Arrival = Readonly<{ status: 'arrived'; land: Land }>;
type GateRefusal = ReturnType<typeof deny<'stale-visit' | 'no-own-k9' | 'leave-crate-in-kiln' | 'no-own-freight-footing'>>;
type Ticket = Readonly<{
  cross(): Arrival | GateRefusal | ReturnType<typeof deny<'cancelled'>>;
  cancel(): Readonly<{ status: 'cancelled' }> | ReturnType<typeof deny<'already-crossed' | 'stale-visit'>>;
}>;
const keys = ['mode', 'backend', 'contentKey', 'worldSaveId', 'saveEpoch', 'kilnMap', 'foyerMap', 'authorizedActors', 'invitedPair'];
const freight = { anchor: ARCHIVE_NODES.freight, at: ARCHIVE_SITES.freight.pos, obj: ARCHIVE_SITES.freight.obj };

export function createKilnArchiveCaseArrival(o: KilnArchiveCaseOptions) {
  return installKilnArchiveCase(o, false, false);
}

/** Opt-in evidentiary scene. A personal working note, not the independent
 * Salt Tide source, a contemporary repair proof, or a world conclusion. */
export function createKilnArchiveNightComparison(o: KilnArchiveNightComparisonOptions) {
  return installKilnArchiveCase(o, true, false);
}
/** One captively walked Foyer, with the original optional relay exercise
 * attached to its actual inhabitants. Private advice changes no world device. */
export function createKilnArchiveCaseRelayWorkshop(o: KilnArchiveCaseRelayWorkshopOptions) {
  return installKilnArchiveCase(o, true, true);
}
function option<B extends boolean, F extends object>(on: B, actions: F) {
  return (on ? actions : {}) as B extends true ? F : Record<never,never>;
}

function installKilnArchiveCase<Comparison extends boolean, Relay extends boolean>(
  o: KilnArchiveCaseOptions | KilnArchiveNightComparisonOptions | KilnArchiveCaseRelayWorkshopOptions,
  compare: Comparison, relayWorkshop: Relay,
) {
  if (!o || typeof o !== 'object' || Reflect.ownKeys(o).length !== keys.length || !keys.every(k => Object.hasOwn(o, k)) ||
    o.mode !== (relayWorkshop ? 'in-process-kiln-archive-case-relay-workshop@1' :
      compare ? 'in-process-kiln-archive-night-comparison@1' : 'in-process-kiln-archive-case@1') || o.backend !== 'memory' || o.contentKey !== ARCHIVE_CONTENT ||
    o.kilnMap !== KILN_ARCHIVE_K9_MAP || o.foyerMap !== (relayWorkshop ? CLOCKWORK_CASE_RELAY_MAP : KILN_ARCHIVE_FOYER_MAP)) {
    throw new Error('Explicit private K9–Archive installation required');
  }
  // This is the real #779 scene and actor capability, not a second model of its
  // record, inventory, or job. Do not export its seats or unbounded controller.
  const kiln = createNightKilnK9Story({
    mode: 'in-process-night-kiln-k9@1', backend: o.backend, contentKey: o.contentKey, mapVersion: o.kilnMap,
    worldSaveId: o.worldSaveId, saveEpoch: o.saveEpoch, authorizedActors: o.authorizedActors, invitedPair: o.invitedPair,
  });
  const terrain = relayWorkshop ? buildClockworkCaseRelayScene() : buildArchiveOpeningScene();
  const foyer = new WorldSim({
    sizeCells: terrain.engineSize, roomId: JSON.stringify([o.mode, kiln.story.scope.worldSaveId, kiln.story.scope.saveEpoch]),
    seed: 798, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: () => 'clockwork-archive', biomeAt: () => null,
  });
  for (let y = 0; y < terrain.engineSize; y++) for (let x = 0; x < terrain.engineSize; x++)
    foyer.setCell(x, y, terrain.tiles[y * terrain.engineSize + x]!);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < terrain.width && y < terrain.height;
  const dryApron = (x: number, y: number, obj: number) => {
    if (!inside(x, y)) return false;
    const f = foyer.grid.fieldsAt(x, y);
    return f.elev === Elevation.GROUND && f.base === BaseFluid.GRASS && f.floor === 2 && f.obj === obj &&
      foyer.fluid.amountAt(x, y) === 0;
  };
  function dryBody(p: Position | null, movement = false): p is Position {
    if (p === null || p.z !== 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (dryApron(x, y, 0)) return true;
    // Movement may step off the known passable lamps; reading, switching
    // and crossing still require their own empty dry contact apron.
    const lamp = ARCHIVE_SITES.relief;
    const soft = x === lamp.pos[0] && y === lamp.pos[1] && dryApron(x, y, lamp.obj) ||
      relayWorkshop && RELAY_SOFT_APRONS.some(f => x === f.at[0] && y === f.at[1] && dryApron(x, y, f.obj));
    return movement && soft && canEnter(null, foyer.grid.fieldsAt(x, y), p.z);
  }
  const near = (p: Position | null, f: Fixture) => {
    if (!dryBody(p)) return false;
    const [x, y] = f.at, [ax, ay] = f.anchor;
    return dryApron(x, y, f.obj) && Math.hypot(p.x - ax - .5, p.y - ay - .5) <= 1.25 &&
      Math.hypot(p.x - x - .5, p.y - y - .5) <= 2.35 &&
      !losBlocked(p.x, p.y, x + .5, y + .5, (i, j) =>
        !inside(i, j) || ((i !== x || j !== y) && foyer.grid.isSolidAt(i, j)));
  };

  function register(actor: string, seat: NightKilnShiftSeat) {
    const [fx, fy] = freight.anchor;
    foyer.addPlayer(actor, fx + .5, fy + .5);
    const relay = relayWorkshop ? bindClockworkCaseRelayDuty(foyer,actor) : null;
    const body = () => foyer.playerPosition(actor);
    let active: Land = 'kiln', serial = 0, pending: Ticket | null = null;
    let lead: ArchiveLead | null = null, filed: Slip | null = null;
    const read = new Set<ArchiveLead>();
    let manual: Manual | null = null, handoff: Handoff | null = null;
    let earnedNight: FiledNight | null = null, carriedNight: FiledNight | null = null;
    let rosterSource: typeof CASE_ORIGINALS.roster.source | null = null;
    let comparisonNote: NightComparison | null = null;
    let relayReceipt:RelayGalleryReceipt|null=null, advice:ControlAdvice|null=null;
    const caseBook = () => ({ lead, read: (['roster', 'returns'] as const).filter(key => read.has(key)), filed });
    const stale = (land: Land, rev: number) => land !== active || rev !== serial;
    function blocked(land: Land, rev: number) {
      return stale(land, rev) ? deny('stale-visit') : pending ? deny('crossing-pending') : null;
    }
    function gates(): GateRefusal | null {
      const exit = kiln.verifyK9(seat), b = body();
      if (exit.status !== 'own-dry-k9-footing')
        return deny(exit.reason === 'leave-crate-in-kiln' ? 'leave-crate-in-kiln' : 'no-own-k9');
      if (!dryBody(b) || Math.hypot(b.x - fx - .5, b.y - fy - .5) > .2 || !near(b, freight))
        return deny('no-own-freight-footing');
      return null;
    }
    function prepare(land: Land, rev: number) {
      const stopped = blocked(land, rev) ?? gates();
      if (stopped) return stopped;
      let end: Arrival | 'cancelled' | null = null;
      const ticket: Ticket = Object.freeze({
        cross() {
          if (end === 'cancelled') return deny('cancelled');
          if (end) return end;
          if (stale(land, rev) || pending !== ticket) return deny('stale-visit');
          const gate = gates();
          if (gate) return gate;
          if (compare && land === 'kiln' && earnedNight) carriedNight = earnedNight;
          active = land === 'kiln' ? 'foyer' : 'kiln';
          serial++; pending = null; current = makeVisit(active, serial);
          end = Object.freeze({ status: 'arrived', land: active });
          return end;
        },
        cancel() {
          if (end === 'cancelled') return { status: 'cancelled' as const };
          if (end) return deny('already-crossed');
          if (stale(land, rev) || pending !== ticket) return deny('stale-visit');
          end = 'cancelled'; pending = null;
          return { status: 'cancelled' as const };
        },
      });
      pending = ticket;
      return { status: 'crossing-prepared' as const, ticket };
    }
    function makeVisit(land: Land, rev: number) {
      if (land === 'kiln') {
        const s = kiln.story;
        const bind = <Args extends unknown[], Result>(fn: (own: NightKilnShiftSeat, ...args: Args) => Result) =>
          (...args: Args) => blocked('kiln', rev) ?? fn(seat, ...args);
        const readNight = bind(s.readArchive), fileNight = bind(s.fileStory);
        function rememberNightSource(row: 'manual' | 'handoff') {
          const res = readNight(row);
          if (res.status !== 'read-physical-original') return res;
          const record = res.record;
          const originals = KILN_ARCHIVE_RECORDS;
          // #779 returns a display copy. Retain checked scalars before the
          // caller can edit that copy; it is never our source of authority.
          if (row === 'manual' && record.kind === 'original-manual' &&
            record.source === originals.manual.source && record.version === originals.manual.version)
            manual = Object.freeze({source:record.source, revision:record.version});
          if (row === 'handoff' && record.kind === 'signed-handoff' && manual &&
            record.source === originals.handoff.source && record.confirms === manual.revision)
            handoff = Object.freeze({source:record.source, confirms:record.confirms});
          return res;
        }
        function rememberSignedNight(conclusion: 'confirm-return-first' | 'ring-together') {
          const res = fileNight(conclusion);
          if (res.status === 'filed-own-shift-story' && res.key === KILN_SHIFT_STORY_KEY &&
              manual && handoff && manual.revision === handoff.confirms) {
            earnedNight ??= Object.freeze({record:res.record, manual, handoff});
          }
          return res;
        }
        return Object.freeze({
          land, prepareCrossing: () => prepare(land, rev),
          view: () => stale(land, rev) ? deny('stale-visit') : s.view(seat),
          move: bind(s.move), notice: bind(s.notice), accept: bind(s.accept), inspect: bind(s.inspect),
          optRelay: bind(s.optRelay), leaveRelay: bind(s.leaveRelay), takeCrate: bind(s.takeCrate),
          markCrate: bind(s.markCrate), readyRelay: bind(s.readyRelay), passCrate: bind(s.passCrate),
          deliver: bind(s.deliver), returnToStock: bind(s.returnToStock), confirmSafeReturn: bind(s.confirmSafeReturn),
          readArchive: compare ? rememberNightSource : readNight,
          fileStory: compare ? rememberSignedNight : fileNight, readOwnStory: bind(s.readOwnStory),
        });
      }
      function compareNightShift(reading: Reading) {
        const stopped = blocked(land, rev); if (stopped) return stopped;
        if (!near(body(), CASE_SITES.petition)) return deny('out-of-reach');
        if (!filed || !rosterSource) return deny('need-own-case-and-roster');
        if (!carriedNight) return deny('need-own-carried-night-copy');
        if (reading !== 'different-handoff-rules') return deny('records-do-not-prove-cause');
        const original = kiln.story.readOwnStory(seat, carriedNight.record);
        if (original.status !== 'filed-own-shift-story' || original.key !== KILN_SHIFT_STORY_KEY ||
            original.record !== carriedNight.record) return deny('stale-own-night-copy');
        comparisonNote ??= Object.freeze({
          key: ARCHIVE_NIGHT_COMPARISON, manual: carriedNight.manual, handoff: carriedNight.handoff,
          rosterSource, firstLead: filed.firstLead, line: clue, next: nextClue,
        } satisfies NightComparison);
        return {status:'own-night-handoff-comparison' as const, note:comparisonNote};
      }
      const invokeRelay = <Result>(fn:(duty:NonNullable<typeof relay>)=>Result) => {
        const stopped = blocked(land,rev); if(stopped)return stopped;
        return relay ? fn(relay) : deny('relay-not-installed');
      };
      const relayActions = {
        relayState:() => invokeRelay(duty => duty.status()),
        startRelay:() => invokeRelay(duty => duty.start()),
        readRelay:(terminal:'north'|'south') => invokeRelay(duty => duty.readTerminal(terminal)),
        isolateRelay:() => invokeRelay(duty => duty.isolate()),
        selectOtherRelay:() => invokeRelay(duty => duty.selectSouth()),
        endRelay:() => invokeRelay(duty => duty.end()),
        abortRelay:() => invokeRelay(duty => duty.abort()),
        fileRelayStudy:() => invokeRelay(duty => {
          const res = duty.sign();
          if(res.status !== 'private-relay-rehearsal')return res;
          relayReceipt = res.receipt;
          return {status:res.status,key:res.key}; // original receipt stays with this actor
        }),
        fileControlAdvice:(priority:Priority) => invokeRelay(duty => {
          if(priority !== 'return-mail' && priority !== 'inspection')return deny('unknown-control-priority');
          if(!near(body(),CASE_SITES.petition))return deny('out-of-reach');
          if(!comparisonNote)return deny('need-own-case-comparison');
          if(!relayReceipt||duty.read(relayReceipt).status !== 'private-relay-rehearsal')return deny('need-own-relay-study');
          if(advice && advice.priority !== priority)return deny('control-priority-filed');
          return {status:'own-control-recommendation' as const, note:advice ??= Object.freeze({
            key:CLOCKWORK_CONTROL_ADVICE, priority, reading:comparisonNote.key,
            exercise:RELAY_REHEARSAL, line:adviceLines[priority],
          } satisfies ControlAdvice)};
        }),
      };
      return Object.freeze({
        land, prepareCrossing: () => prepare(land, rev),
        ...option(compare, {compareNightShift}),
        ...option(relayWorkshop, relayActions),
        view: () => stale(land, rev) ? deny('stale-visit') : { status: 'view' as const, position: body() },
        move(dx: number, dy: number) {
          const stopped = blocked(land, rev); if (stopped) return stopped;
          if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > .25) return deny('invalid-step');
          const b = body();
          if (!dryBody(b, true)) return deny('no-own-dry-footing');
          const x = b.x + dx, y = b.y + dy;
          if (!inside(Math.floor(x), Math.floor(y))) return deny('outside-authoring');
          const moved = foyer.applyPlayerMove(actor, x, y), after = body();
          return { status: moved ? 'moved' as const : 'blocked' as const, position: after };
        },
        notice() {
          const stopped = blocked(land, rev); if (stopped) return stopped;
          if (!near(body(), CASE_SITES.petition)) return deny('out-of-reach');
          return { status: 'posted-inquiry' as const, notice: CASE_NOTICE,
            choices: { roster: CASE_ORIGINALS.roster.label, returns: CASE_ORIGINALS.returns.label } };
        },
        openCase(first: ArchiveLead) {
          const stopped = blocked(land, rev); if (stopped) return stopped;
          if (first !== 'roster' && first !== 'returns') return deny('unknown-lead');
          if (!near(body(), CASE_SITES.petition)) return deny('out-of-reach');
          if (filed && filed.firstLead !== first) return deny('first-lead-filed');
          lead = first;
          return { status: 'own-case-open' as const, lead, destination: CASE_ORIGINALS[lead].label };
        },
        readOriginal(place: ArchiveLead) {
          const stopped = blocked(land, rev); if (stopped) return stopped;
          if (place !== 'roster' && place !== 'returns') return deny('unknown-original');
          if (lead === null) return deny('open-own-case-first');
          if (!near(body(), CASE_SITES[place])) return deny('out-of-reach');
          read.add(place);
          if (compare && place === 'roster') rosterSource = CASE_ORIGINALS.roster.source;
          return { status: 'read-own-local-original' as const, original: CASE_ORIGINALS[place] };
        },
        fileLead() {
          const stopped = blocked(land, rev); if (stopped) return stopped;
          if (!near(body(), CASE_SITES.petition)) return deny('out-of-reach');
          if (lead === null || !read.has(lead)) return deny('need-own-leading-original');
          const { source, next } = CASE_ORIGINALS[lead];
          filed ??= Object.freeze({ key: ARCHIVE_FIRST_CASE, firstLead: lead, source, next, [slipTag]: true as const });
          return { status: 'own-inquiry-slip' as const, slip: filed };
        },
      });
    }
    let current = makeVisit(active, serial);
    return Object.freeze({ current: () => current, caseBook });
  }
  // Iterate actual actor/seat identities from #779, rather than using a parallel
  // positional roster or assuming a paper belongs to a team with the same name.
  const members = Object.freeze(kiln.story.seats.map(({ actor, seat }) =>
    Object.freeze({ actor, local: register(actor, seat) })));
  return Object.freeze({ members });
}
