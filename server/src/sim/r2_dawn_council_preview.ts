import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { createDawnCouncilSchedule, DAWN_COUNCIL_PERSON } from '../npc/r2_dawn_council_schedule.ts';
import { resolveR2NpcContact } from '../npc/r2_role_contact.ts';
import { buildDawnTownScene, DAWN_TOWN_CONTENT, DAWN_TOWN_NODES, DAWN_TOWN_ROADS, DAWN_TOWN_SITES, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

const MODE = 'in-process-r2-dawn-council@1';
const ROLE = 'dawn-council-guide';
const BOARD = 'dawn-return-board';
const ticket = Symbol('r2-dawn-council-contact');
type ContactTicket = Readonly<{ [ticket]: true }>;
type Target = 'role' | 'person';
type Channel = 'npc' | 'public-board';
type Next = 'inspect-bucket' | 'read-return-board' | 'ready-to-plan';
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
const line: Readonly<Record<Channel, Readonly<Record<Next, string>>>> = Object.freeze({
  npc: Object.freeze({
    'inspect-bucket': '铃没坏。你先看看喷泉边那个桶，再来告诉我水到哪一线。',
    'read-return-board': '你自己看过空桶了。回林缘门读回程牌，这次别把路留在别人手里。',
    'ready-to-plan': '水线和回程牌你都自己看过了。往外走前，记住林缘门的木牌。',
  }),
  'public-board': Object.freeze({
    'inspect-bucket': '议事席离岗。喷泉边可查看水桶；请勿将公告当作人员接单。',
    'read-return-board': '你已查看空桶。此处回程牌记林缘门方向，供本人核对。',
    'ready-to-plan': '你已核对水桶与回程牌。公共导向：林缘门原路返回。',
  }),
});

export interface DawnCouncilPreviewOptions {
  readonly mode: typeof MODE;
  readonly contentKey: typeof DAWN_TOWN_CONTENT;
  readonly mapVersion: typeof DAWN_TOWN_VERSION;
  readonly scenario: 'authored-corridor' | 'rehearsal-roadblock';
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
}
const keys = ['mode', 'contentKey', 'mapVersion', 'scenario', 'worldSaveId', 'saveEpoch', 'authorizedActors'] as const;
type Point = { x: number; y: number; z: number };

/** Captive authored public service, one named resident and actual players.
 * The host may advance its own clock; player ports have no time, location,
 * ID, proof or model-prompt controls. Nothing is persisted or granted. */
export function installDawnCouncilPreview(o: DawnCouncilPreviewOptions) {
  if (!o || typeof o !== 'object' || Reflect.ownKeys(o).length !== keys.length || keys.some(k => !Object.hasOwn(o, k)) ||
      o.mode !== MODE || o.contentKey !== DAWN_TOWN_CONTENT || o.mapVersion !== DAWN_TOWN_VERSION ||
      (o.scenario !== 'authored-corridor' && o.scenario !== 'rehearsal-roadblock') ||
      !id(o.worldSaveId) || !id(o.saveEpoch) || !Array.isArray(o.authorizedActors) ||
      o.authorizedActors.length === 0 || o.authorizedActors.length > 2 || !Array.from(o.authorizedActors).every(id) ||
      new Set(o.authorizedActors).size !== o.authorizedActors.length) throw new Error('Explicit Dawn council scope required');
  const scene = buildDawnTownScene();
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < scene.width && y < scene.height;
  const world = new WorldSim({
    sizeCells: scene.engineSize, roomId: JSON.stringify([MODE, o.worldSaveId, o.saveEpoch, o.scenario]),
    seed: 782, collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => inside(x, y) ? 'dawn-town' : null,
    biomeAt: (x, y) => inside(x, y) ? 'MEADOW' : null,
  });
  for (let y = 0; y < scene.engineSize; y++) for (let x = 0; x < scene.engineSize; x++) {
    const cell = scene.tiles[y * scene.engineSize + x]!;
    // In this explicitly isolated variant, put a real obstacle on the
    // resident's centerline; never inject a mock "unreachable" result.
    world.setCell(x, y, o.scenario === 'rehearsal-roadblock' && x === 7 && y === 12
      ? { ...cell, obj: 351 } : cell);
  }
  const tile = (x: number, y: number) => inside(x, y) ? world.grid.fieldsAt(x, y) : null;
  const onward = DAWN_TOWN_ROADS.outer.slice(1, 3);
  const schedule = createDawnCouncilSchedule([...DAWN_TOWN_ROADS.gate, ...onward], DAWN_TOWN_NODES.fountain, tile);
  world.attachNpcLive(schedule);
  const bucket = DAWN_TOWN_SITES.bucket, plaque = DAWN_TOWN_SITES.returnBoard;

  function dry(x: number, y: number) {
    const t = tile(Math.floor(x), Math.floor(y));
    return t !== null && t.elev === Elevation.GROUND && t.base === BaseFluid.GRASS && t.floor === 2 &&
      world.fluid.amountAt(Math.floor(x), Math.floor(y)) === 0;
  }
  function reaches(start: Point | null, x: number, y: number, marker: boolean) {
    if (!start || start.z !== 0 || !dry(start.x, start.y) || !dry(x, y) || Math.hypot(start.x - x, start.y - y) > 2.35) return false;
    return !losBlocked(start.x, start.y, x, y, (gx, gy) => {
      if (marker && gx === Math.floor(x) && gy === Math.floor(y)) return false;
      return !inside(gx, gy) || isSolidObj(world.blockAt(gx, gy));
    });
  }
  function reachesMarker(start: Point | null, marker: typeof bucket | typeof plaque) {
    const [x, y] = marker.at;
    return world.blockAt(x, y) === marker.obj && reaches(start, x + .5, y + .5, true);
  }
  function civicFrame() {
    const s = schedule.snapshot(), actual = world.npcWirePositions()?.find(p => p.id === DAWN_COUNCIL_PERSON);
    const atPost = s.onDuty && actual !== undefined && actual.x + .5 === s.position.x &&
      actual.y + .5 === s.position.y && dry(s.position.x, s.position.y);
    const posted = world.blockAt(...plaque.at) === plaque.obj && dry(plaque.at[0], plaque.at[1]);
    return { s, atPost, roster: {
      people: [{ personId: DAWN_COUNCIL_PERSON, displayName: '阿岭', stage: 'ADULT' as const,
        publicAnchorId: atPost ? 'fountain' : null }],
      seats: [{ roleId: ROLE, actingPersonId: DAWN_COUNCIL_PERSON, publishedBoardId: posted ? BOARD : null }],
    } };
  }
  function contactFor(actor: string, target: Target) {
    const { s, roster } = civicFrame();
    const picked = resolveR2NpcContact(roster, target === 'person' ? { kind: target, id: DAWN_COUNCIL_PERSON } : { kind: target, id: ROLE });
    const start = world.playerPosition(actor);
    if (picked.kind === 'role-holder' || picked.kind === 'person-contact') {
      return reaches(start, s.position.x, s.position.y, false)
        ? { status: 'reachable' as const, channel: 'npc' as const, frame: s.frame }
        : deny('out-of-reach');
    }
    if (picked.kind === 'public-board') return reachesMarker(start, plaque)
      ? { status: 'reachable' as const, channel: 'public-board' as const, frame: s.frame } : deny('out-of-reach');
    return deny('person-unavailable');
  }

  const seats = Object.freeze(o.authorizedActors.map((actorId, i) => {
    world.addPlayer(actorId, scene.entry[0] + .5 + i * .25, scene.entry[1] + .5);
    let sawBucket = false, readBoard = false;
    let offered: { token: ContactTicket; target: Target; channel: Channel; frame: number } | null = null;
    return Object.freeze({ actorId, port: Object.freeze({
      view() {
        const { s, atPost } = civicFrame();
        return { position: world.playerPosition(actorId), civic: { ...s, onDuty: atPost },
          private: { sawBucket, readBoard } };
      },
      move(dx: number, dy: number) {
        const p = world.playerPosition(actorId);
        if (!p || !Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) > .25) return deny('invalid-probe');
        return { status: world.applyPlayerMove(actorId, p.x + dx, p.y + dy) ? 'moved' as const : 'blocked' as const,
          position: world.playerPosition(actorId) };
      },
      inspectBucket() {
        if (!reachesMarker(world.playerPosition(actorId), bucket) || world.fluid.amountAt(...bucket.at) !== 0)
          return deny('out-of-reach');
        sawBucket = true;
        return { status: 'seen-own-empty-bucket' as const };
      },
      inspectReturnBoard() {
        if (!reachesMarker(world.playerPosition(actorId), plaque)) return deny('out-of-reach');
        readBoard = true;
        return { status: 'read-own-return-board' as const };
      },
      contact(target: Target) {
        if (target !== 'person' && target !== 'role') return deny('invalid-contact');
        const c = contactFor(actorId, target);
        offered = null;
        if (c.status !== 'reachable') return c;
        const token = Object.freeze({ [ticket]: true as const });
        offered = { token, target, channel: c.channel, frame: c.frame };
        return { status: 'contact-ready' as const, token, channel: c.channel };
      },
      talk(token: unknown) {
        if (!offered || offered.token !== token) return deny('stale-contact');
        const own = offered;
        offered = null;
        const c = contactFor(actorId, own.target);
        if (c.status !== 'reachable' || c.frame !== own.frame || c.channel !== own.channel) return deny('stale-contact');
        const next: Next = !sawBucket ? 'inspect-bucket' : !readBoard ? 'read-return-board' : 'ready-to-plan';
        if (c.channel === 'npc') world.npcEngage(DAWN_COUNCIL_PERSON);
        return { status: 'guidance' as const, source: c.channel, line: line[c.channel][next], next };
      },
    }) });
  }));
  return Object.freeze({
    seats,
    /** Trusted engineering clock, not granted to a player's port. */
    advance(frames: number) {
      if (!Number.isSafeInteger(frames) || frames < 1 || frames > 256) throw new Error('Bounded offline council advance required');
      return world.advance(frames);
    },
  });
}
