import { BaseFluid, Elevation, type TileFields } from '../../../shared/types/tile.ts';
import { buildOrchardValleyScene, ORCHARD_CONTENT, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_SITES } from '../world/chapters/orchard_valley_scene.ts';
import { buildSugarTideShoalScene, SHOAL_NODES, SHOAL_SITES, SHOAL_WET_CELLS, SUGAR_TIDE_CONTENT, SUGAR_TIDE_MAP } from '../world/chapters/sugar_tide_shoal_scene.ts';
import type { OrchardBatch } from './r2_orchard_valley_preview.ts';
import type { SugarTideBatch } from './r2_sugar_tide_shoal_preview.ts';
import { createOrchardSugarTransfer, type OrchardSugarReceipt } from './r2_orchard_sugar_transfer.ts';

export interface R2OrchardSugarPassageOptions {
  readonly mode: 'in-process-orchard-sugar-passage@1';
  readonly backend: 'memory';
  readonly contentKey: typeof ORCHARD_CONTENT;
  readonly orchardMap: typeof ORCHARD_MAP;
  readonly sugarMap: typeof SUGAR_TIDE_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
export interface R2SugarFirstCarryOptions extends Omit<R2OrchardSugarPassageOptions, 'mode'> {
  readonly mode: 'in-process-r2-sugar-first-carry@1';
}
export const SUGAR_FIRST_RETURN_NOTE = 'sugar-tide-shoal:first-carry-working-note';
type CarryRoute = 'shade' | 'backup';
const kitchenNote = '糖霜的公房板：先去看低沟水尺。北阴棚盖方格签，南干岸盖双环签；选一条干路，让下一班有一炉可接。';
const routeNotes = Object.freeze({
  shade: Object.freeze({ label:'北阴棚·方格封签', line:'把回供页夹在方格签下：阴棚是安全的一站，不是把热货说成已经冷透。' }),
  backup: Object.freeze({ label:'南干岸·双环封签', line:'在双环签旁留一行：绕远的干路也能把这一炉交给下一班。' }),
});
type OwnSeal = Readonly<{ lot:SugarTideBatch; route:CarryRoute; marker:string }>;
type SignedCarry = Readonly<{ receipt:OrchardSugarReceipt; route:CarryRoute; marker:string; standingWater:number }>;
type CarryNote = Readonly<{
  key:typeof SUGAR_FIRST_RETURN_NOTE; route:CarryRoute; marker:string; standingWater:number;
  source:'two-own-milled-escrow-lots'; acceptedLocalToast:1; line:string;
}>;
type Area = 'orchard-valley' | 'sugar-tide-shoal';
type Body = Readonly<{ x: number; y: number; z: number }>;
type Cell = readonly [number, number];
type Mill = 'west' | 'east';
const OPTS = ['mode','backend','contentKey','orchardMap','sugarMap','worldSaveId','saveEpoch','authorizedActors'];
const deny = <R extends string>(reason: R) => Object.freeze({ status: 'denied' as const, reason });
const onPad = (p: Body | null, [x, y]: Cell) => p !== null && p.z === 0 &&
  Math.abs(p.x - x - .5) <= .25 && Math.abs(p.y - y - .5) <= .25;
const dryFloor = (tile: Readonly<TileFields> | undefined, base: BaseFluid) =>
  tile?.elev === Elevation.GROUND && tile.base === base && tile.floor === 2 && tile.obj === 0;
type Crossing = Readonly<{
  status: 'ready'; destination: Area;
  cross(): Readonly<{ status: 'crossed'; destination: Area }> | ReturnType<typeof deny<'cancelled' | 'gate-unavailable' | 'local-custody-active'>>;
  cancel(): Readonly<{ status: 'cancelled' }> | ReturnType<typeof deny<'already-crossed'>>;
}>;

/** Explicit, captive #761 transfer with a real approach and return at the two
 * authored landings. Existing frozen maps have no tide simulation, boat body,
 * or shared departure clock. Two private scope-matched bodies remain at their
 * own last pad; only one is accessible via the actor's current local port.
 * No remote travel, shared world state, formal cargo/quest proof, or award. */
export function createR2OrchardSugarPassage(options: R2OrchardSugarPassageOptions) {
  return installOrchardSugar(options,false);
}

/** Story choices, rather than another set of bodies or a way to mint stock. */
export function createR2SugarFirstCarryChapter(options: R2SugarFirstCarryOptions) {
  return installOrchardSugar(options,true);
}
function storyOnly<B extends boolean, O extends object>(enabled:B, extra:O) {
  return (enabled ? extra : {}) as B extends true ? O : Record<never,never>;
}

function installOrchardSugar<Chapter extends boolean>(
  options:R2OrchardSugarPassageOptions | R2SugarFirstCarryOptions, chapter:Chapter,
) {
  if (options === null || typeof options !== 'object' || Reflect.ownKeys(options).length !== OPTS.length ||
      !OPTS.every(k => Object.hasOwn(options, k)) || options.mode !== (chapter ? 'in-process-r2-sugar-first-carry@1' : 'in-process-orchard-sugar-passage@1') ||
      options.backend !== 'memory' || options.contentKey !== ORCHARD_CONTENT || options.contentKey !== SUGAR_TIDE_CONTENT ||
      options.orchardMap !== ORCHARD_MAP || options.sugarMap !== SUGAR_TIDE_MAP || !Array.isArray(options.authorizedActors)) {
    throw new Error('Explicit isolated Orchard–Sugar passage required');
  }
  const opad = ORCHARD_NODES.ferry, spad = SHOAL_NODES.orchardQuay;
  const orchardMap = buildOrchardValleyScene(), sugarMap = buildSugarTideShoalScene();
  // These are the same static authored cell sources the captive #761 maps
  // install. Check the dry harbour surfaces, not just symbolic node labels.
  const orchardAt = ([x,y]: Cell) => orchardMap.tiles[y * orchardMap.engineSize + x];
  const sugarAt = ([x,y]: Cell) => sugarMap.tiles[y * sugarMap.engineSize + x];
  if (!dryFloor(orchardAt(opad), BaseFluid.GRASS) || !dryFloor(sugarAt(spad), BaseFluid.GOLD_SAND) ||
      orchardAt(ORCHARD_SITES.ferryLedger.at)?.obj !== ORCHARD_SITES.ferryLedger.obj ||
      SHOAL_WET_CELLS.some(([x,y]) => x === spad[0] && y === spad[1])) throw new Error('Orchard–Sugar dry mooring drift');

  // The receiver is the same captive static scene as above. Its only
  // fluid is the authored demo tray, not the dry posted kitchen desk.
  const desk = SHOAL_NODES.desk, book = SHOAL_SITES.dispatch;
  if (chapter && (!dryFloor(sugarAt(desk), BaseFluid.GOLD_SAND) || sugarAt(book.at)?.obj !== book.obj ||
      SHOAL_WET_CELLS.some(([x,y]) => x === desk[0] && y === desk[1]))) throw Error('Missing dry Sugar posting desk');

  const { worldSaveId, saveEpoch } = options;
  const roster: string[] = Array.from(options.authorizedActors);
  const paired = createOrchardSugarTransfer({
    mode: 'in-process-orchard-sugar-transfer', backend: 'memory', worldSaveId, saveEpoch, authorizedActors: roster,
  });
  const orch = paired.orchard, sugar = paired.sugar;
  function bind(actorId: string) {
    const home = orch.seats.find(m => m.actor === actorId), away = sugar.seats.find(m => m.actor === actorId);
    if (!home || !away) throw new Error('Missing own Orchard or Sugar mooring body');
    const o = home.seat, s = away.seat;
    const moored = sugar.view(s);
    if (moored.status !== 'view' || !onPad(moored.position, spad)) throw new Error('Missing own initial Sugar landing');
    // Opaque lots and receipts never leave the matching owner port.
    let farmHold: OrchardBatch | null = null, sugarHold: SugarTideBatch | null = null;
    let dryReceipt: OrchardSugarReceipt | null = null, pending: Crossing | null = null;
    let visit = 0;
    let standingWater:number|null=null, choice:CarryRoute|null=null, ownSeal:OwnSeal|null=null;
    let signed:SignedCarry|null=null, homeLetter:SignedCarry|null=null, note:CarryNote|null=null;
    function gates() {
      const a = orch.view(o), b = sugar.view(s);
      if (a.status !== 'view' || b.status !== 'view' || !onPad(a.position, opad) || !onPad(b.position, spad)) {
        return deny('gate-unavailable');
      }
      const custody = paired.viewCustody(s);
      if (custody.status !== 'custody') return deny('gate-unavailable');
      // An unfinished local batch is left in its own district, where its
      // actual mill or dispatch desk can finish or take it back. Nothing
      // is moved, deleted, or returned by the ferry itself.
      if (a.batch !== null || custody.disposition === 'held') return deny('local-custody-active');
      return null;
    }
    function prepare(rev: number, destination: Area) {
      if (rev !== visit) return deny('stale-visit');
      if (pending !== null) return pending;
      const blocked = gates();
      if (blocked) return blocked;
      let state: 'ready' | 'cancelled' | 'crossed' = 'ready';
      const receipt = Object.freeze({ status: 'crossed' as const, destination });
      const ticket: Crossing = Object.freeze({
        status: 'ready', destination,
        cross() {
          if (state === 'crossed') return receipt;
          if (state === 'cancelled') return deny('cancelled');
          const blocked = gates();
          if (blocked) return blocked;
          const next = destination === 'orchard-valley' ? orchardVisit(visit + 1) : sugarVisit(visit + 1);
          if (chapter && destination === 'orchard-valley' && signed) homeLetter = signed;
          state = 'crossed';
          visit++;
          pending = null;
          current = next;
          return receipt;
        },
        cancel() {
          if (state === 'crossed') return deny('already-crossed');
          if (state === 'ready') { state = 'cancelled'; pending = null; }
          return Object.freeze({ status: 'cancelled' as const });
        },
      });
      pending = ticket;
      return ticket;
    }
    function guard<T>(rev: number, action: () => T) {
      if (rev !== visit) return deny('stale-visit');
      if (pending !== null) return deny('passage-pending');
      return action();
    }
    function move<T>(dx: number, dy: number, step: () => T) {
      return !Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > .25 ? deny('invalid-probe') : step();
    }
    const ownCustody = () => paired.viewCustody(s);
    function orchardVisit(rev: number) {
      function fileSugarReturn() {
        return guard(rev, () => {
          const body = orch.view(o);
          if (body.status !== 'view' || !onPad(body.position, opad)) return deny('out-of-reach');
          if (!homeLetter) return deny('missing-own-return-letter');
          const got = paired.readReceipt(s,homeLetter.receipt);
          if (got.status !== 'private-transfer-rehearsal') return deny('stale-own-transfer');
          return {
            status:'own-sugar-carry-note' as const,
            note:note ??= Object.freeze({
              key:SUGAR_FIRST_RETURN_NOTE, route:homeLetter.route, marker:homeLetter.marker,
              standingWater:homeLetter.standingWater, source:'two-own-milled-escrow-lots',
              acceptedLocalToast:1, line:routeNotes[homeLetter.route].line,
            } satisfies CarryNote),
          };
        });
      }
      return Object.freeze({
        area: 'orchard-valley' as const,
        view: () => guard(rev, () => orch.view(o)),
        move: (dx: number, dy: number) => guard(rev, () => move(dx, dy, () => orch.move(o, dx, dy))),
        custody: () => guard(rev, ownCustody),
        observeTerrace: (kind: 'dry-deck' | 'closed-low-terrace') => guard(rev, () => orch.observeTerrace(o, kind)),
        takeBatch: (mill: Mill) => guard(rev, () => {
          const picked = orch.takeFarmTrial(o, mill);
          if (picked.status === 'denied') return picked;
          farmHold = picked.hold;
          return { status: picked.status, trial: picked.trial };
        }),
        mill: (mill: Mill, action: 'load' | 'turn' | 'weigh') => guard(rev, () =>
          farmHold === null ? deny('no-own-lot') : orch.workMill(o, farmHold, mill, action)),
        returnBatch: () => guard(rev, () => {
          if (farmHold === null) return deny('no-own-lot');
          const r = orch.returnSealedTrial(o, farmHold);
          if (r.status === 'returned-sealed') farmHold = null;
          return r;
        }),
        deposit: () => guard(rev, () => {
          if (farmHold === null) return deny('no-own-lot');
          const r = orch.receiveAtFerry(o, farmHold);
          if (r.status === 'transfer-lot-deposited') {
            farmHold = null;
            return r;
          }
          return r.status === 'denied' ? r : deny('unpaired-lot');
        }),
        prepare: () => prepare(rev, 'sugar-tide-shoal'),
        ...storyOnly(chapter, {fileSugarReturn}),
      });
    }
    function sugarVisit(rev: number) {
      const atDesk = () => {
        const body = sugar.view(s);
        return body.status === 'view' && onPad(body.position, desk);
      };
      function carryNotice() {
        return guard(rev, () => !atDesk() ? deny('out-of-reach') : {
          status:'posted-carry-case' as const, line:kitchenNote,
          routes:{shade:routeNotes.shade.label, backup:routeNotes.backup.label},
        });
      }
      function chooseCarryRoute(route:CarryRoute) {
        return guard(rev, () => {
          if (route !== 'shade' && route !== 'backup') return deny('unknown-carry-route');
          if (!atDesk()) return deny('out-of-reach');
          if (standingWater === null) return deny('read-own-shore-first');
          if ((ownSeal || signed) && choice !== route) return deny('own-seal-already-checked');
          choice = route;
          return {status:'own-carry-route-chosen' as const, route, line:routeNotes[route].label};
        });
      }
      return Object.freeze({
        area: 'sugar-tide-shoal' as const,
        view: () => guard(rev, () => sugar.view(s)),
        move: (dx: number, dy: number) => guard(rev, () => move(dx, dy, () => sugar.move(s, dx, dy))),
        custody: () => guard(rev, ownCustody),
        readShore: () => guard(rev, () => {
          const r = sugar.readTrainingGauge(s);
          if (chapter && r.status === 'checked-training-gauge') standingWater = r.standingWater;
          return r;
        }),
        takeBatch: () => guard(rev, () => {
          if (chapter && choice === null) return deny('choose-own-carry-route');
          const r = sugar.borrowBatch(s);
          if (r.status === 'denied') return r;
          if (chapter && sugarHold !== r.hold) ownSeal = null;
          sugarHold = r.hold;
          return { status: r.status, batch: r.batch };
        }),
        bake: () => guard(rev, () => sugarHold === null ? deny('no-own-lot') : sugar.workOven(s, sugarHold)),
        checkSeal: (point: 'shade' | 'backup') => guard(rev, () => {
          if (sugarHold === null) return deny('no-own-lot');
          if (chapter && point !== choice) return deny('wrong-own-carry-route');
          const r = sugar.checkDrySeal(s, sugarHold, point);
          if (chapter && r.status === 'checked-dry-seal') ownSeal = Object.freeze({
            lot:sugarHold, route:r.checkpoint, marker:r.marker,
          });
          return r;
        }),
        receive: () => guard(rev, () => {
          if (sugarHold === null) return deny('no-own-lot');
          // The real receiver is still the authority: a wet, unreached,
          // unbaked or unsealed owned lot never yields a working letter.
          const r = paired.receive(s, sugarHold);
          if (r.status === 'denied') return r;
          dryReceipt = r.receipt;
          if (chapter && standingWater !== null && choice !== null && ownSeal?.lot === sugarHold && ownSeal.route === choice) {
            const body = sugar.view(s), custody = ownCustody();
            if (body.status === 'view' && body.batch?.stage === 'received' && body.batch.checkpoint === choice &&
                body.batch.flour === 0 && body.batch.toast === 1 && !body.batch.wet &&
                custody.status === 'custody' && custody.disposition === 'received' && custody.depositedLots === 2) {
              signed ??= Object.freeze({receipt:r.receipt, route:choice, marker:ownSeal.marker, standingWater});
            }
          }
          return { status: r.status, key: r.key };
        }),
        returnBatch: () => guard(rev, () => {
          if (sugarHold === null) return deny('no-own-lot');
          const r = sugar.returnBatch(s, sugarHold);
          if (r.status === 'returned-practice-lot') {
            sugarHold = null;
            if (chapter) ownSeal = null;
          }
          return r;
        }),
        readTransfer: () => guard(rev, () => {
          if (dryReceipt === null) return deny('no-own-transfer');
          const r = paired.readReceipt(s, dryReceipt);
          return r.status === 'denied' ? r : { status: r.status, key: r.key };
        }),
        prepare: () => prepare(rev, 'orchard-valley'),
        ...storyOnly(chapter, {carryNotice,chooseCarryRoute}),
      });
    }
    let current: ReturnType<typeof orchardVisit> | ReturnType<typeof sugarVisit> = orchardVisit(visit);
    return Object.freeze({ actorId, current: () => current });
  }
  // Private installer registry: hand only the matching actor their current
  // closure. This registry is not a session credential or client payload.
  return Object.freeze(roster.map(bind));
}
