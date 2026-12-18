import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import {
  CLOUD_DOCK_CONTENT, CLOUD_DOCK_MAP, CLOUD_DOCK_MARKS, CLOUD_DOCK_NODES, CLOUD_DOCK_SITES,
  buildCloudCableIslesScene,
} from '../world/chapters/cloud_cable_isles_scene.ts';
import { WINDPASS_NODES } from '../world/chapters/crimson_windpass_scene.ts';
import {
  WIND_CLOUD_GRATE, WIND_CLOUD_GRATE_TILES, WIND_CLOUD_PASSAGE_MAP, WIND_CLOUD_SITES, WIND_CLOUD_W8,
  buildWindCloudPassageScene,
} from '../world/chapters/wind_cloud_passage_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

export const WIND_CLOUD_SURVEY = 'cloud-cable-isles:access-survey';
const notice = '给去云缆岛的人：听不见栈上的竹哨，就从背风回廊绕。到岛上认齐两座码头和系绳台，给下一趟船留条回路。';
const reply = '夹页记齐了。扇旗迎风，石锚背风；不认得风向时，认系绳台。';
type Land = 'wind' | 'cloud';
type Course = 'shelter' | 'short';
type Anchor = 'west' | 'east';
type CloudMark = keyof typeof CLOUD_DOCK_SITES;
type Cell = readonly [number, number];
type Position = { x: number; y: number; z: number };
type Scene = ReturnType<typeof buildWindCloudPassageScene> | ReturnType<typeof buildCloudCableIslesScene>;
type Site = Readonly<{ at: Cell; anchor: Cell; obj: number }>;

export interface WindCloudPassageOptions {
  readonly mode: 'in-process-wind-cloud-passage@1';
  readonly backend: 'memory';
  readonly contentKey: typeof CLOUD_DOCK_CONTENT;
  readonly worldSaveId: string;
  readonly saveEpoch: number;
  readonly windMap: typeof WIND_CLOUD_PASSAGE_MAP;
  readonly cloudMap: typeof CLOUD_DOCK_MAP;
  readonly authorizedActors: readonly string[];
  readonly grateOperators: readonly string[];
}
const denied = <Reason extends string>(reason: Reason) => ({ status: 'denied' as const, reason });
const validId = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
function validRoster(v: unknown): v is readonly string[] {
  return Array.isArray(v) && v.length <= 4 && Array.from(v).every(validId) && new Set(v).size === v.length;
}

type Arrival = Readonly<{ status: 'arrived'; land: Land }>;
type Ticket = Readonly<{
  cross(): Arrival | ReturnType<typeof denied<'cancelled' | 'lost-footing' | 'retired-visit'>>;
  cancel(): { status: 'cancelled' } | ReturnType<typeof denied<'already-crossed' | 'retired-visit'>>;
}>;
const symbol = Symbol('wind-cloud-access-survey');
function cloudSite(key: CloudMark): Site {
  const site = CLOUD_DOCK_SITES[key];
  return { ...site, anchor: CLOUD_DOCK_NODES[site.anchor] };
}
const cloudSigns = Object.freeze({
  windDock: CLOUD_DOCK_MARKS.windDock.label,
  leeDock: CLOUD_DOCK_MARKS.leeDock.label,
  returnBay: '绕行系绳台 · 把返回风廊的夹页夹在这儿',
});

/** Explicit content inspection room. The trusted installer chooses one member
 * capability for its consumer; this is not a transport, player IO, clock, DB,
 * route dispatcher, aircraft, or authentication service. */
export function createWindCloudPassage(o: WindCloudPassageOptions) {
  const keys = ['mode', 'backend', 'contentKey', 'worldSaveId', 'saveEpoch', 'windMap', 'cloudMap', 'authorizedActors', 'grateOperators'];
  if (!o || typeof o !== 'object' || Reflect.ownKeys(o).length !== keys.length || !keys.every(k => Object.hasOwn(o, k)) ||
      o.mode !== 'in-process-wind-cloud-passage@1' || o.backend !== 'memory' || o.contentKey !== CLOUD_DOCK_CONTENT ||
      o.windMap !== WIND_CLOUD_PASSAGE_MAP || o.cloudMap !== CLOUD_DOCK_MAP || !validId(o.worldSaveId) ||
      !Number.isSafeInteger(o.saveEpoch) || o.saveEpoch < 1 || !validRoster(o.authorizedActors) ||
      !o.authorizedActors.length || !validRoster(o.grateOperators) ||
      !o.grateOperators.every(id => o.authorizedActors.includes(id))) throw new Error('Explicit private Wind–Cloud installation required');

  const scenes = { wind: buildWindCloudPassageScene(), cloud: buildCloudCableIslesScene() };
  const operators = new Set(o.grateOperators);
  function install(land: Land, scene: Scene) {
    const world = new WorldSim({
      sizeCells: scene.engineSize, roomId: JSON.stringify([o.mode, o.worldSaveId, o.saveEpoch, land]), seed: 792,
      collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
      regionAt: () => land === 'wind' ? 'crimson-windpass' : 'cloud-cable-isles', biomeAt: () => null,
    });
    for (let y = 0; y < scene.engineSize; y++) for (let x = 0; x < scene.engineSize; x++)
      world.setCell(x, y, scene.tiles[y * scene.engineSize + x]!);
    return world;
  }
  const worlds = { wind: install('wind', scenes.wind), cloud: install('cloud', scenes.cloud) };
  const checked = { west: new Set<string>(), east: new Set<string>() };
  let grateOpen = false;
  const inside = (land: Land, x: number, y: number) =>
    x >= 0 && y >= 0 && x < scenes[land].width && y < scenes[land].height;

  const movementFixtures = {
    wind: [WIND_CLOUD_SITES.west, WIND_CLOUD_SITES.east],
    cloud: [CLOUD_DOCK_SITES.returnBay],
  } as const;
  function dry(land: Land, b: Position | null, movement = false): b is Position {
    if (!b || b.z !== 0 || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return false;
    const x = Math.floor(b.x), y = Math.floor(b.y);
    if (!inside(land, x, y)) return false;
    const world = worlds[land], t = world.grid.fieldsAt(x, y);
    if (t.elev !== Elevation.GROUND || t.base !== BaseFluid.GRASS || t.floor !== 2 ||
      world.fluid.amountAt(x, y) !== 0) return false;
    // The engine permits feet on these exact dry fixtures. Let a player step
    // off without turning furniture into a contact, crossing or proof apron.
    return t.obj === 0 || (movement &&
      movementFixtures[land].some(f => f.at[0] === x && f.at[1] === y && f.obj === t.obj) &&
      canEnter(null, t, b.z));
  }
  const at = (land: Land, b: Position | null, [x, y]: Cell) =>
    dry(land, b) && Math.hypot(b.x - x - .5, b.y - y - .5) <= .2;
  function near(land: Land, b: Position | null, { at: [x, y], anchor: [ax, ay], obj }: Site) {
    if (!dry(land, b) || !inside(land, x, y) || Math.hypot(b.x - ax - .5, b.y - ay - .5) > 1.25 ||
        Math.hypot(b.x - x - .5, b.y - y - .5) > 2.4 || worlds[land].blockAt(x, y) !== obj) return false;
    // The sight helper is fail-open if its endpoint is solid. Verify and
    // exempt only this known marker, leaving every intermediate solid intact.
    return !losBlocked(b.x, b.y, x + .5, y + .5, (xx, yy) =>
      !inside(land, xx, yy) || ((xx !== x || yy !== y) && worlds[land].grid.isSolidAt(xx, yy)));
  }
  const cuts = { wind: WIND_CLOUD_W8, cloud: CLOUD_DOCK_NODES.windEntry };

  function member(actor: string) {
    worlds.wind.addPlayer(actor, WINDPASS_NODES.creek[0] + .5, WINDPASS_NODES.creek[1] + .5);
    worlds.cloud.addPlayer(actor, cuts.cloud[0] + .5, cuts.cloud[1] + .5);
    const body = (land: Land) => worlds[land].playerPosition(actor);
    let active: Land = 'wind', visit = 0, pending: Ticket | null = null;
    let course: Course | null = null, walkedCourse = false, carriedOwnRoute = false, volunteered = false;
    let enteredGrateFromWest = false;
    const sightings = new Set<CloudMark>();
    let page: Readonly<{ key: typeof WIND_CLOUD_SURVEY; line: string; [symbol]: true }> | null = null;
    function journal() {
      return { course, walkedCourse, carriedOwnRoute, page,
        sightings: (['windDock', 'returnBay', 'leeDock'] as const).filter(site => sightings.has(site)) };
    }
    function canCross() {
      const w = body('wind'), c = body('cloud');
      return at('wind', w, cuts.wind) && at('cloud', c, cuts.cloud) && near('wind', w, WIND_CLOUD_SITES.landing);
    }
    function createVisit(land: Land, revision: number) {
      const retired = () => land !== active || revision !== visit;
      const unavailable = () => retired() ? denied('retired-visit') : pending ? denied('crossing-pending') : null;
      const on = (wanted: Land) => unavailable() ?? (land !== wanted ? denied('different-land') : null);
      function operation(site: Anchor) {
        const locked = on('wind');
        if (locked) return locked;
        if (site !== 'west' && site !== 'east') return denied('unknown-anchor');
        if (!operators.has(actor) || !volunteered) return denied('no-grate-duty');
        if (!near('wind', body('wind'), WIND_CLOUD_SITES[site])) return denied('out-of-reach');
        return null;
      }
      return Object.freeze({
        land,
        view() {
          return retired() ? denied('retired-visit') : { status: 'present' as const, land, position: body(land),
            grateOpen: land === 'wind' ? grateOpen : null };
        },
        move(dx: number, dy: number) {
          const locked = unavailable(); if (locked) return locked;
          if (!Number.isFinite(dx) || !Number.isFinite(dy)) return denied('invalid-step');
          const step = Math.hypot(dx, dy);
          if (step <= 0 || step > .25) return denied('invalid-step');
          const b = body(land);
          if (!dry(land, b, true)) return denied('no-dry-footing');
          const tx = b.x + dx, ty = b.y + dy;
          if (!inside(land, Math.floor(tx), Math.floor(ty))) return denied('outside-authoring');
          const moved = worlds[land].applyPlayerMove(actor, tx, ty);
          const now = body(land);
          if (!now || (now.x === b.x && now.y === b.y)) return denied('blocked');
          // A blocked full step can still slide across the grate. Observe the actual feet.
          if (land === 'wind' && course === 'short' && !walkedCourse && grateOpen) {
            const x0 = Math.floor(b.x), x1 = Math.floor(now.x), gx = WIND_CLOUD_GRATE.x;
            const row = (p: Position) => WIND_CLOUD_GRATE.rows.some(y => y === Math.floor(p.y));
            if (dry('wind', now) && row(b) && row(now)) {
              if (x0 === gx - 1 && x1 === gx) enteredGrateFromWest = true;
              else if (x0 === gx && x1 === gx + 1 && enteredGrateFromWest) walkedCourse = true;
              if (x1 !== gx) enteredGrateFromWest = false;
            } else enteredGrateFromWest = false;
          }
          return moved ? { status: 'moved' as const, position: now } : denied('blocked');
        },
        chooseCourse(choice: Course) {
          const locked = on('wind'); if (locked) return locked;
          if (choice !== 'shelter' && choice !== 'short') return denied('unknown-course');
          const here = body('wind');
          if (!near('wind', here, WIND_CLOUD_SITES.upper) &&
              !(choice === 'shelter' && near('wind', here, WIND_CLOUD_SITES.shelter))) return denied('out-of-reach');
          if (walkedCourse && course !== choice) return denied('course-recorded');
          course = choice;
          if (!walkedCourse) enteredGrateFromWest = false;
          return { status: 'course-chosen' as const, course, line: notice };
        },
        traceShelter() {
          const locked = on('wind'); if (locked) return locked;
          if (course !== 'shelter') return denied('choose-shelter');
          if (!near('wind', body('wind'), WIND_CLOUD_SITES.shelter)) return denied('out-of-reach');
          walkedCourse = true;
          return { status: 'shelter-marked' as const, line: '背风回廊刻纹：折一弯，留一条回路。' };
        },
        volunteerAtUpper() {
          const locked = on('wind'); if (locked) return locked;
          if (!operators.has(actor)) return denied('no-grate-duty');
          if (!near('wind', body('wind'), WIND_CLOUD_SITES.upper)) return denied('out-of-reach');
          volunteered = true;
          return { status: 'on-grate-duty' as const, line: '两头都验过绳钮才抬栅。不要在栅栏下等人。' };
        },
        checkAnchor(site: Anchor) {
          const locked = operation(site); if (locked) return locked;
          if (grateOpen) return { status: 'grate-already-open' as const };
          checked[site].add(actor);
          return { status: 'anchor-checked' as const, site };
        },
        liftGrate(site: Anchor) {
          const locked = operation(site); if (locked) return locked;
          if (grateOpen) return { status: 'grate-already-open' as const };
          if (!checked[site].has(actor) || !checked.west.size || !checked.east.size) return denied('missing-local-checks');
          const want = WIND_CLOUD_GRATE_TILES.closed;
          if (!WIND_CLOUD_GRATE.cells.every(([x, y]) => {
            const current = worlds.wind.grid.fieldsAt(x, y);
            return worlds.wind.grid.isSolidAt(x, y) && current.elev === want.elev && current.base === want.base &&
              current.floor === want.floor && current.obj === want.obj && current.wire === want.wire && current.meta === want.meta;
          })) return denied('grate-changed');
          // No live callback or scheduling surface is installed in this room.
          for (const [x, y] of WIND_CLOUD_GRATE.cells) worlds.wind.setCell(x, y, WIND_CLOUD_GRATE_TILES.open);
          grateOpen = true;
          return { status: 'local-grate-opened' as const };
        },
        readCloudMark(site: CloudMark) {
          const locked = on('cloud'); if (locked) return locked;
          if (site !== 'windDock' && site !== 'leeDock' && site !== 'returnBay') return denied('unknown-marker');
          if (!near('cloud', body('cloud'), cloudSite(site))) return denied('out-of-reach');
          sightings.add(site);
          return { status: 'mark-read' as const, site, line: cloudSigns[site] };
        },
        fileSurvey() {
          const locked = on('cloud'); if (locked) return locked;
          if (!near('cloud', body('cloud'), cloudSite('returnBay'))) return denied('out-of-reach');
          if (!carriedOwnRoute || sightings.size !== 3) return denied('missing-own-observations');
          page ??= Object.freeze({ key: WIND_CLOUD_SURVEY, line: reply, [symbol]: true as const });
          return { status: 'private-access-survey' as const, page };
        },
        prepareCrossing() {
          const locked = unavailable(); if (locked) return locked;
          if (!canCross()) return denied('out-of-reach');
          let final: Arrival | 'cancelled' | null = null;
          const ticket: Ticket = Object.freeze({
            cross() {
              if (final === 'cancelled') return denied('cancelled');
              if (final) return final;
              if (retired() || pending !== ticket) return denied('retired-visit');
              if (!canCross()) return denied('lost-footing');
              if (land === 'wind' && walkedCourse) carriedOwnRoute = true;
              active = land === 'wind' ? 'cloud' : 'wind';
              visit++; current = createVisit(active, visit); pending = null;
              final = Object.freeze({ status: 'arrived', land: active });
              return final;
            },
            cancel() {
              if (final === 'cancelled') return { status: 'cancelled' as const };
              if (final) return denied('already-crossed');
              if (retired() || pending !== ticket) return denied('retired-visit');
              final = 'cancelled'; pending = null;
              return { status: 'cancelled' as const };
            },
          });
          pending = ticket;
          return { status: 'crossing-prepared' as const, ticket };
        },
      });
    }
    let current = createVisit(active, visit);
    return Object.freeze({ current: () => current, journal });
  }
  const members = Object.freeze(o.authorizedActors.map(actor => Object.freeze({ actor, local: member(actor) })));
  return Object.freeze({ members });
}
