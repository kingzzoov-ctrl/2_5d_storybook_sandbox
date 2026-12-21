import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import {
  KILN_ARCHIVE_RECORDS, KILN_EMPTY_SOCKET, KILN_PROBE_MARKS, KILN_SITES, NIGHT_KILN_CHAPTER, NIGHT_KILN_CONTENT,
  nightKilnEngineCellReader, type KilnCell,
} from '../world/chapters/night_kiln_scene.ts';
import {
  buildNightKilnShiftStoryScene, KILN_SHIFT_CRATE, KILN_SHIFT_CRATES, KILN_SHIFT_RELAY,
  KILN_SHIFT_STORY_KEY, KILN_SHIFT_STORY_MAP, KILN_SHIFT_TEXT,
} from '../world/chapters/night_kiln_shift_story_scene.ts';
import {
  buildKilnArchiveWalkScene, KILN_ARCHIVE_EXIT, KILN_ARCHIVE_K9_MAP,
} from '../world/chapters/kiln_archive_case_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

export interface NightKilnShiftStoryOptions {
  readonly mode: 'in-process-night-kiln-shift-story';
  readonly backend: 'memory';
  readonly contentKey: typeof NIGHT_KILN_CONTENT;
  readonly mapVersion: typeof KILN_SHIFT_STORY_MAP;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
  /** Installed invitation pairing. The named actors must still choose to work together on site. */
  readonly invitedPair: readonly [string, string] | null;
}
export interface NightKilnK9Options extends Omit<NightKilnShiftStoryOptions, 'mode' | 'mapVersion'> {
  readonly mode: 'in-process-night-kiln-k9@1';
  readonly mapVersion: typeof KILN_ARCHIVE_K9_MAP;
}
const seatTag: unique symbol = Symbol('night-kiln shift story seat');
const proofTag: unique symbol = Symbol('night-kiln shift story record');
export interface NightKilnShiftSeat { readonly [seatTag]: true }
export interface NightKilnShiftRecord { readonly [proofTag]: true }
type Route = 'rack' | 'east';
type Position = { x: number; y: number; z: number };
type Site = keyof typeof KILN_SITES;
type Assignment = {
  readonly owner: string; helper: string | null; readonly route: Route; readonly slot: number;
  holder: string | null; checked: boolean; passed: boolean; putAt: KilnCell | null;
};
type Member = {
  readonly actor: string; readonly slot: number;
  route: Route | null; dark: boolean; retreat: boolean; consent: boolean;
  job: Assignment | null; ready: Assignment | null; worked: boolean; safeReturn: boolean;
  original: string | null; readOther: boolean; record: NightKilnShiftRecord | null;
};
const FIELDS = ['mode','backend','contentKey','mapVersion','worldSaveId','saveEpoch','authorizedActors','invitedPair'];
const id = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s);
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const onPad = (p: Position | null, [x,y]: KilnCell) => p !== null && p.z === 0 &&
  Math.abs(p.x - x - .5) <= .25 && Math.abs(p.y - y - .5) <= .25;

/** One authored story scene and unshared installer scope. Empty prop
 * custody is physical in this scene, never player stock. Verified steps
 * stay with each actor here, not across processes. No live NPC, weather,
 * power, rail service, reward, or public story transition. */
export function createNightKilnShiftStory(o: NightKilnShiftStoryOptions) {
  return installNightKiln(o, false).story;
}

/** The only opt-in that lays a K9 footpath. Its installer may verify a
 * body's departure; it cannot assign record/prop custody or trust coordinates. */
export function createNightKilnK9Story(o: NightKilnK9Options) {
  return Object.freeze(installNightKiln(o, true));
}

function installNightKiln<O extends NightKilnShiftStoryOptions | NightKilnK9Options>(o: O, k9: boolean) {
  if (!o || typeof o !== 'object' || Reflect.ownKeys(o).length !== FIELDS.length || FIELDS.some(k => !Object.hasOwn(o,k)) ||
      o.mode !== (k9 ? 'in-process-night-kiln-k9@1' : 'in-process-night-kiln-shift-story') || o.backend !== 'memory' ||
      o.contentKey !== NIGHT_KILN_CONTENT || o.mapVersion !== (k9 ? KILN_ARCHIVE_K9_MAP : KILN_SHIFT_STORY_MAP) || !id(o.worldSaveId) || !id(o.saveEpoch) ||
      !Array.isArray(o.authorizedActors) || o.authorizedActors.length < 1 || o.authorizedActors.length > 3 ||
      !Array.from(o.authorizedActors).every(id) || new Set(o.authorizedActors).size !== o.authorizedActors.length) {
    throw new Error('Explicit isolated Night Kiln story required');
  }
  const actors = Array.from(o.authorizedActors);
  const pair = o.invitedPair === null ? null : Array.isArray(o.invitedPair) ? [...o.invitedPair] : [];
  if (pair !== null && (pair.length !== 2 || pair[0] === pair[1] || !pair.every(a => actors.includes(a)))) {
    throw new Error('Wrong local Night Kiln invitation');
  }
  const scope = Object.freeze({ contentKey: o.contentKey, mapVersion: o.mapVersion as O['mapVersion'],
    worldSaveId: o.worldSaveId, saveEpoch: o.saveEpoch, chapter: NIGHT_KILN_CHAPTER });
  const map = k9 ? buildKilnArchiveWalkScene() : buildNightKilnShiftStoryScene();
  const engineCell = nightKilnEngineCellReader(map);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < map.width && y < map.height;
  const world = new WorldSim({
    sizeCells: map.engineSize, roomId: JSON.stringify([o.mode, scope.worldSaveId, scope.saveEpoch]),
    seed: 779, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x,y) => inside(x,y) ? NIGHT_KILN_CHAPTER : null,
    biomeAt: (x,y) => inside(x,y) ? 'CAVERN' : null,
  });
  for (let y = 0; y < map.engineSize; y++) for (let x = 0; x < map.engineSize; x++) {
    world.setCell(x,y,engineCell(x,y));
  }
  const bySeat = new Map<NightKilnShiftSeat, Member>(), byActor = new Map<string, Member>();
  const seats = Object.freeze(actors.map((actor, slot) => {
    const seat = Object.freeze({ [seatTag]: true as const });
    const member: Member = { actor, slot, route: null, dark: false, retreat: false, consent: false, job: null, ready: null,
      worked: false, safeReturn: false, original: null, readOther: false, record: null };
    world.addPlayer(actor, map.entry[0]+.5+(slot%2)*.25, map.entry[1]+.5+Math.floor(slot/2)*.25);
    bySeat.set(seat,member); byActor.set(actor,member);
    return Object.freeze({ actor, seat });
  }));
  const position = (m: Member) => world.playerPosition(m.actor);
  function dry(x: number, y: number) {
    if (!inside(x,y)) return false;
    const t = world.grid.fieldsAt(x,y);
    return t.elev === Elevation.GROUND && t.base === BaseFluid.ROCK && t.floor === 2 && world.fluid.amountAt(x,y) === 0;
  }
  function near(m: Member, [x,y]: KilnCell, expected: number, reach = 2.4) {
    const p = position(m);
    if (!p || p.z !== 0) return false;
    const px = Math.floor(p.x), py = Math.floor(p.y);
    return dry(px,py) && world.blockAt(px,py) === 0 && dry(x,y) && world.blockAt(x,y) === expected &&
      Math.hypot(p.x - x - .5,p.y - y - .5) <= reach &&
      !losBlocked(p.x,p.y,x+.5,y+.5,(cx,cy) => (cx !== x || cy !== y) &&
        (!inside(cx,cy) || isSolidObj(world.blockAt(cx,cy))));
  }
  const site = (m: Member, key: Site, reach?: number) => near(m,KILN_SITES[key].at,KILN_SITES[key].obj,reach);
  const backAtWell = (m: Member) => site(m,'retreatLamp') && site(m,'retreatSign');
  function rackNotchClear() {
    const [x,y] = KILN_SITES.testLever.at, [tx,ty] = KILN_PROBE_MARKS.clear;
    return dry(x,y) && dry(tx,ty) && !isSolidObj(world.blockAt(x,y)) && world.blockAt(tx,ty) === 516 &&
      !losBlocked(x+.5,y+.5,tx+.5,ty+.5,(cx,cy) => (cx !== tx || cy !== ty) &&
        (!inside(cx,cy) || isSolidObj(world.blockAt(cx,cy))));
  }
  function invite(m: Member) {
    if (pair === null || !pair.includes(m.actor)) return null;
    return byActor.get(pair.find(a => a !== m.actor)!) ?? null;
  }
  const carried = (m: Member) => m.job?.holder === m.actor && m.job.putAt === null ? m.job : null;
  function installed(j: Assignment | null) {
    const point = j?.putAt;
    return !!point && dry(...point) && world.blockAt(...point) === KILN_SHIFT_CRATE;
  }
  function changeCrate(point: KilnCell, before: number, after: number) {
    if (!dry(...point) || world.blockAt(...point) !== before) return false;
    if (after !== 0) for (const person of byActor.values()) {
      const p = position(person);
      // A new solid prop cannot appear under a player's actual body.
      if (p && Math.hypot(p.x-point[0]-.5,p.y-point[1]-.5) < .85) return false;
    }
    const t = world.grid.fieldsAt(...point);
    world.setCell(...point,{ ...t, obj: after });
    return world.blockAt(...point) === after;
  }
  function stage(m: Member) {
    return m.record ? 'filed' : m.route === null ? 'notice' : !m.dark || !m.retreat ? 'trace' :
      m.job === null ? 'pick-up' : !installed(m.job) ? 'safe-shift' : !m.safeReturn ? 'return-to-well' :
      !m.readOther ? 'compare-records' : 'file-own-copy';
  }
  const story = Object.freeze({
    scope, seats,
    view(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      const job = m.job;
      return { status: 'view' as const, position: position(m), title: KILN_SHIFT_TEXT.title,
        story: { stage: stage(m), route: m.route, dark: m.dark, retreat: m.retreat, consent: m.consent,
          carries: carried(m) !== null, job: job ? job.helper === null ? 'solo' as const : 'pair' as const : null,
          stockPresent: world.blockAt(...KILN_SHIFT_CRATES.stock[m.slot]!) === KILN_SHIFT_CRATE,
          cratePlaced: installed(job), participated: m.worked, returnSeen: m.safeReturn, originalRead: m.original !== null, handoffRead: m.readOther },
      };
    },
    move(seat: NightKilnShiftSeat, dx: number, dy: number) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx,dy) > .25) return deny('invalid-probe');
      const before = position(m)!;
      const ok = world.applyPlayerMove(m.actor,before.x+dx,before.y+dy), after = position(m)!;
      if (m.ready && !onPad(after,KILN_SHIFT_RELAY.to)) m.ready = null;
      return { status: ok ? 'moved' as const : 'blocked' as const, position: after };
    },
    notice(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      return site(m,'loanDesk') ? { status: 'posted-story' as const, title: KILN_SHIFT_TEXT.title,
        by: KILN_SHIFT_TEXT.bulletin.by, line: KILN_SHIFT_TEXT.bulletin.line, routes: KILN_SHIFT_TEXT.routes } : deny('out-of-reach');
    },
    accept(seat: NightKilnShiftSeat, route: Route) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (route !== 'rack' && route !== 'east') return deny('wrong-route');
      if (!site(m,'loanDesk')) return deny('out-of-reach');
      if (m.route !== null) return m.route === route ? { status: 'already-accepted' as const } : deny('route-already-chosen');
      m.route = route;
      return { status: 'accepted' as const, notice: KILN_SHIFT_TEXT.discover, next: KILN_SHIFT_TEXT.routes[route].line };
    },
    inspect(seat: NightKilnShiftSeat, mark: 'dark-socket' | 'well-signs') {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (m.route === null) return deny('accept-first');
      if (mark === 'dark-socket') {
        if (!site(m,'darkMarker') || !near(m,KILN_EMPTY_SOCKET,0)) return deny('out-of-reach');
        m.dark = true;
        return { status: 'saw-empty-socket' as const, marker: '无灯·横槽' as const };
      }
      if (mark !== 'well-signs') return deny('wrong-mark');
      if (!backAtWell(m)) return deny('out-of-reach');
      m.retreat = true;
      return { status: 'saw-return-markers' as const, marker: '回井灯·双风片' as const };
    },
    optRelay(seat: NightKilnShiftSeat, willing: boolean) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (typeof willing !== 'boolean' || m.route !== 'east' || invite(m) === null || m.job !== null) return deny('no-fresh-invitation');
      if (!site(m,'loanDesk')) return deny('out-of-reach');
      m.consent = willing;
      return { status: willing ? 'relay-opted-in' as const : 'relay-declined' as const };
    },
    leaveRelay(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      const j = m.job;
      if (j === null || j.helper !== m.actor || j.passed || j.holder !== j.owner) return deny('no-withdrawable-relay');
      if (!site(m,'loanDesk') && !backAtWell(m)) return deny('out-of-reach');
      j.helper = null; // The carrier retains the real box and can finish alone.
      m.job = null; m.ready = null; m.consent = false;
      return { status: 'relay-left-safely' as const };
    },
    takeCrate(seat: NightKilnShiftSeat, style: 'solo' | 'pair') {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (style !== 'solo' && style !== 'pair') return deny('wrong-style');
      if (m.route === null || !m.dark || !m.retreat || m.job !== null) return deny('not-prepared');
      const stock = KILN_SHIFT_CRATES.stock[m.slot]!;
      if (!site(m,'loanDesk') || !near(m,stock,KILN_SHIFT_CRATE)) return deny('out-of-reach');
      const helper = style === 'pair' ? invite(m) : null;
      if (style === 'pair' && (m.route !== 'east' || !m.consent || helper === null || !helper.consent ||
          helper.route !== 'east' || helper.job !== null || !helper.dark || !helper.retreat || !site(helper,'loanDesk'))) return deny('relay-not-ready');
      const job: Assignment = { owner: m.actor, helper: helper?.actor ?? null, route: m.route, slot: m.slot,
        holder: m.actor, checked: false, passed: false, putAt: null };
      if (!changeCrate(stock,KILN_SHIFT_CRATE,0)) return deny('box-unavailable');
      m.job = job;
      if (helper !== null) helper.job = job;
      return { status: 'carrying-empty-crate' as const, route: m.route };
    },
    markCrate(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      const j = carried(m);
      if (j === null || j.owner !== m.actor) return deny('not-carrier');
      if (!site(m,j.route === 'rack' ? 'testLever' : 'westCheck')) return deny('out-of-reach');
      if (j.route === 'rack' && !rackNotchClear()) return deny('blocked-rack-notch');
      j.checked = true;
      return { status: 'checked-empty-crate' as const, mark: j.route === 'rack' ? '右缺口' : '西站过箱' };
    },
    readyRelay(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      const j = m.job;
      if (j === null || j.helper !== m.actor || !m.consent || !j.checked || j.passed || j.holder !== j.owner) return deny('relay-not-ready');
      if (!onPad(position(m),KILN_SHIFT_RELAY.to)) return deny('out-of-reach');
      m.ready = j;
      return { status: 'ready-to-take-box' as const };
    },
    passCrate(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      const j = carried(m);
      if (j === null || j.owner !== m.actor || !j.checked || j.helper === null || j.passed || !m.consent) return deny('relay-not-ready');
      const h = byActor.get(j.helper);
      if (!h || h.job !== j || h.ready !== j || !h.consent) return deny('relay-not-ready');
      if (!onPad(position(m),KILN_SHIFT_RELAY.from) || !onPad(position(h),KILN_SHIFT_RELAY.to)) return deny('out-of-reach');
      j.holder = h.actor; j.passed = true; h.ready = null; m.worked = true;
      return { status: 'box-handed-to-relay' as const };
    },
    deliver(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      const j = carried(m);
      if (j === null) return deny('not-carrier');
      if (!j.checked || (j.helper !== null && (!j.passed || j.helper !== m.actor))) return deny('need-checked-route');
      const destination = KILN_SHIFT_CRATES[j.route][j.slot]!;
      if (!(j.route === 'rack' ? backAtWell(m) : site(m,'eastCheck')) || !near(m,destination,0,2.5)) return deny('out-of-reach');
      if (!changeCrate(destination,0,KILN_SHIFT_CRATE)) return deny('box-unavailable');
      j.holder = null; j.putAt = destination; m.worked = true;
      return { status: 'placed-real-crate' as const, route: j.route };
    },
    returnToStock(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      const j = carried(m);
      if (j === null) return deny('not-carrier');
      const point = KILN_SHIFT_CRATES.stock[j.slot]!;
      if (!site(m,'loanDesk') || !near(m,point,0)) return deny('out-of-reach');
      if (!changeCrate(point,0,KILN_SHIFT_CRATE)) return deny('box-unavailable');
      j.holder = null;
      for (const p of [byActor.get(j.owner), j.helper === null ? undefined : byActor.get(j.helper)]) {
        if (p?.job === j) { p.job = null; p.ready = null; p.worked = false; }
      }
      return { status: 'returned-to-real-stock' as const };
    },
    confirmSafeReturn(seat: NightKilnShiftSeat) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.worked || !installed(m.job)) return deny('need-own-safe-work');
      if (!backAtWell(m)) return deny('out-of-reach');
      m.safeReturn = true;
      return { status: 'confirmed-own-return' as const };
    },
    readArchive(seat: NightKilnShiftSeat, row: 'manual' | 'handoff') {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.safeReturn || !installed(m.job)) return deny('need-own-safe-return');
      if (row !== 'manual' && row !== 'handoff') return deny('wrong-record');
      if (!site(m,row,1.7)) return deny('out-of-reach');
      if (row === 'manual') m.original = KILN_ARCHIVE_RECORDS.manual.version;
      else if (m.original === KILN_ARCHIVE_RECORDS.handoff.confirms) m.readOther = true;
      else return deny('need-original');
      return { status: 'read-physical-original' as const, record: { ...KILN_ARCHIVE_RECORDS[row] },
        notice: KILN_SHIFT_TEXT.origin };
    },
    fileStory(seat: NightKilnShiftSeat, conclusion: 'confirm-return-first' | 'ring-together') {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      if (!m.safeReturn || !m.readOther || !installed(m.job)) return deny('need-own-archive-pair');
      if (!site(m,'handoff',1.7)) return deny('out-of-reach');
      if (conclusion !== 'confirm-return-first') return deny('read-the-previous-shift');
      m.record ??= Object.freeze({ [proofTag]: true as const });
      return { status: 'filed-own-shift-story' as const, key: KILN_SHIFT_STORY_KEY, record: m.record, note: KILN_SHIFT_TEXT.conclusion };
    },
    readOwnStory(seat: NightKilnShiftSeat, record: NightKilnShiftRecord) {
      const m = bySeat.get(seat);
      if (!m) return deny('foreign-seat');
      return m.record !== null && m.record === record
        ? { status: 'filed-own-shift-story' as const, key: KILN_SHIFT_STORY_KEY, record: m.record, note: KILN_SHIFT_TEXT.conclusion }
        : deny('stale-story-record');
    },
  });
  function verifyK9(seat: NightKilnShiftSeat) {
    const m = bySeat.get(seat);
    if (!k9 || !m) return deny('foreign-seat');
    const exit = KILN_ARCHIVE_EXIT;
    if (!onPad(position(m), exit.anchor) || !near(m, exit.at, exit.obj)) return deny('out-of-reach');
    if (carried(m) !== null) return deny('leave-crate-in-kiln');
    return { status: 'own-dry-k9-footing' as const };
  }
  return { story, verifyK9 };
}
