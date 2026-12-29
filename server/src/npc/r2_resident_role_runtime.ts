// Trusted R2 room composition over the resident SQLite store and an actual WorldSim.
// Not an NPC spawner, login provider, dialogue wire projection or fixed-quest ledger.
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import { isSqliteLivingWorldStoreOf } from '../db/livingworld_sqlite_store.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import { losBlocked } from '../world/vision.ts';
import type { LivingWorldStore, NpcRow } from './livingworld_types.ts';
import { bindNativeNpcPresence, type NpcLive } from './npc_live.ts';
import { resolveR2FixedRoleService } from './r2_fixed_role_continuity.ts';
import { matchesR2NativeResidentRoom, type R2NativeResidentRoomScope } from './r2_native_resident_room_scope.ts';
import type { R2NpcContactPerson } from './r2_role_contact.ts';
import { isR2ResidentToken as token, type createR2ResidentRoleRegistry, type R2ResidentRegion, type R2ResidentRoleKey } from './r2_resident_role_registry.ts';

export interface R2ResidentScene extends R2NativeResidentRoomScope {
  readonly regionKey: R2ResidentRegion;
  readonly instanceId: string;
}
type SeenScene = Readonly<R2ResidentScene & { frame: number; nowMs: number }>;
type ProofBase = Readonly<{ roleKey: R2ResidentRoleKey; expectedRevision: number; personId: string }>;
export type R2ResidentRoleChange = ProofBase & (
  { readonly kind: 'adopt-existing' | 'appoint' | 'retire' | 'cancel-delegate' } |
  { readonly kind: 'delegate'; readonly untilMs: number }
);
export interface R2ResidentViewer {
  readonly scene: R2ResidentScene;
  readonly actorId: string;
  readonly visit: number;
  /** Read current personal fixed-step routing from the host, not a client payload. */
  readonly roleKey: R2ResidentRoleKey;
  readonly fixedStepKey: string;
}
export interface R2ResidentRoomAuthority<C, S> {
  opened(): Readonly<{ db: SqlConnection; scene: R2ResidentScene; world: WorldSim; nowMs: number }> | null;
  /** The formal server content registry verifies publication, not credentials. */
  publishedMapFor(region: R2ResidentRegion): string | null;
  /** The canonical native SQLite store and (if serving people) the actual
   * createNpcLive hook already attached to this room. No live value means public guidance only. */
  residentStore(): Readonly<{ db: SqlConnection; store: LivingWorldStore; live?: NpcLive }> | null;
  /** Existing role registration from the scene. One exact record or none; duplicate is ambiguous. */
  existingAppointments(now: SeenScene, key: R2ResidentRoleKey): readonly Readonly<{ roleId: string; personId: string }>[];
  /** Current server-approved change (staff or gameplay service, never plain player strings). */
  approvedChange(command: C, current: SeenScene): R2ResidentRoleChange | null;
  /** Synchronous, read-only schedule authority. A schedule alone is not physical presence. */
  onDuty(now: SeenScene, key: R2ResidentRoleKey, personId: string): boolean;
  /** Optional trusted business-root identity. Never decoded from a player request. */
  ownsAttendanceRoot?(root: object): boolean;
  /** Includes real current player visit/revocation and the selected fixed step's route. */
  viewer(session: S): R2ResidentViewer | null;
}
type RoleState = {
  revision: number; issuedAt: number; holder: string | null; delegate: string | null;
  delegateInstance: string | null; untilMs: number | null;
};
type Point = Readonly<{ x: number; y: number; z: number }>;
export const R2_RESIDENT_ROLE_JOURNAL_DDL = `CREATE TABLE IF NOT EXISTS r2_resident_role_journal_v1 (
    world_namespace TEXT NOT NULL, content_revision TEXT NOT NULL, world_save TEXT NOT NULL,
    save_epoch TEXT NOT NULL, region_key TEXT NOT NULL, map_version TEXT NOT NULL, room_id TEXT NOT NULL,
    role_key TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0), issued_at INTEGER NOT NULL CHECK(issued_at>=0),
    kind TEXT NOT NULL CHECK(kind IN ('adopt-existing','appoint','delegate','cancel-delegate','retire')),
    subject TEXT NOT NULL, holder TEXT, delegate TEXT, delegate_instance TEXT, until_ms INTEGER,
    PRIMARY KEY (world_namespace,content_revision,world_save,save_epoch,region_key,map_version,room_id,role_key,revision),
    CHECK ((delegate IS NULL AND delegate_instance IS NULL AND until_ms IS NULL) OR
      (delegate IS NOT NULL AND delegate_instance IS NOT NULL AND until_ms IS NOT NULL AND until_ms>=0
       AND (holder IS NULL OR delegate<>holder)))
  ) STRICT;`;
const int = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const nullableId = (v: unknown): v is string | null => v === null || token(v);
const domainKeys = ['worldNamespace', 'contentRevision', 'worldSaveId', 'saveEpoch', 'regionKey', 'mapVersion', 'roomId', 'instanceId'] as const;
const same = (a: R2ResidentScene, b: R2ResidentScene) => domainKeys.every(k => a[k] === b[k]);
const denied = (reason: string) => Object.freeze({ status: 'denied' as const, reason });
const waiting = (roleKey: R2ResidentRoleKey) =>
  Object.freeze({ status: 'waiting' as const, roleKey, reason: 'no-authorized-fixed-step-service' as const });

/** Admin and read ports stay in trusted server assembly. No default mounting or DDL on import. */
export function mountR2ResidentRoles<C, S>(
  db: SqlConnection, scene: R2ResidentScene, world: WorldSim,
  registry: ReturnType<typeof createR2ResidentRoleRegistry>, authority: R2ResidentRoomAuthority<C, S>,
  existingOwnOrchardJournal?: () => boolean,
) {
  if (scene.worldNamespace !== 'storybook-r2' || !domainKeys.every(k => token(scene[k])) ||
    authority.publishedMapFor(scene.regionKey) !== scene.mapVersion || world.roomId !== scene.roomId ||
    db.isTransactionActive?.() !== false)
    throw Error('Requires a published R2 room and a committed native save pin');
  const scope = Object.freeze({ ...scene });
  const native = authority.residentStore();
  if (!native || native.db !== db || !isSqliteLivingWorldStoreOf(native.store, db))
    throw Error('Requires opened native NPC SQLite store');
  const { store, live } = native;
  const grid = world.grid;
  const presence = live ? bindNativeNpcPresence(live, world, store) : null;
  if (live && !presence) throw Error('Requires the native NPC hook attached to this world and store');
  let retired = false, nativeProofRevoked = false, lastFrame = -1, lastMs = -1;

  function current(): SeenScene | null {
    if (retired) return null;
    try {
      const open = authority.opened(), npc = authority.residentStore();
      const published = authority.publishedMapFor(scope.regionKey);
      if (!open || open.db !== db || open.world !== world || world.roomId !== scope.roomId || world.grid !== grid ||
        !same(scope, open.scene) || !npc || npc.db !== db || npc.store !== store ||
        published !== scope.mapVersion ||
        !int(world.frame) || !int(open.nowMs) || world.frame < lastFrame || open.nowMs < lastMs ||
        !matchesR2NativeResidentRoom(db, scope)) {
        retired = true;
        return null;
      }
      // A changed advertised hook cannot revive this mount's native authority.
      // The underlying room journal and public guidance are independent.
      if (npc.live !== live) nativeProofRevoked = true;
      lastFrame = world.frame;
      lastMs = open.nowMs;
      return Object.freeze({ ...scope, frame: lastFrame, nowMs: lastMs });
    } catch {
      retired = true;
      return null;
    }
  }
  if (!current()) throw Error('Missing current authoritative resident room or native save pin');

  // One row per approved revision doubles as the private appointment record; latest reading
  // uses the PK index. The portable save scope omits process/visit identities deliberately.
  if (existingOwnOrchardJournal === undefined) db.exec(R2_RESIDENT_ROLE_JOURNAL_DDL);
  else if (scope.regionKey !== 'orchard-valley' || scope.mapVersion !== 'orchard-valley-first-mill@1' ||
      !existingOwnOrchardJournal() || db.isTransactionActive?.() !== false || !current())
    throw Error('Unconfirmed committed Orchard role journal');
  const where = 'world_namespace=? AND content_revision=? AND world_save=? AND save_epoch=? AND region_key=? AND map_version=? AND room_id=? AND role_key=?';
  const key = (r: R2ResidentRoleKey) =>
    [scope.worldNamespace, scope.contentRevision, scope.worldSaveId, scope.saveEpoch, scope.regionKey, scope.mapVersion, scope.roomId, r];
  function read(role: R2ResidentRoleKey): RoleState {
    const r = db.get('SELECT revision,issued_at,holder,delegate,delegate_instance,until_ms FROM r2_resident_role_journal_v1 WHERE ' +
      where + ' ORDER BY revision DESC LIMIT 1', key(role));
    if (!r) return { revision: 0, issuedAt: 0, holder: null, delegate: null, delegateInstance: null, untilMs: null };
    if (!int(r.revision) || r.revision === 0 || !int(r.issued_at) || !nullableId(r.holder) || !nullableId(r.delegate) ||
      !nullableId(r.delegate_instance) || !(r.until_ms === null || int(r.until_ms)) ||
      (r.delegate === null ? r.until_ms !== null || r.delegate_instance !== null :
        r.delegate === r.holder || r.until_ms === null || r.delegate_instance === null))
      throw Error('Unreadable R2 resident role');
    return { revision: r.revision, issuedAt: r.issued_at, holder: r.holder,
      delegate: r.delegate, delegateInstance: r.delegate_instance, untilMs: r.until_ms };
  }
  function plan(k: R2ResidentRoleKey) {
    const book = registry.role(k);
    return book && book.regionKey === scope.regionKey && book.mapVersion === scope.mapVersion ? book : null;
  }
  function resident(personId: string | null): NpcRow | null {
    if (!personId) return null;
    const r = store.getNpc(personId);
    return r && r.npcId === personId && r.roomId === scope.roomId ? r : null;
  }
  function isRetired(personId: string): boolean {
    const r = store.getNpc(personId);
    if (r) return r.npcId === personId && r.roomId === scope.roomId && r.stage === 'RETIRED';
    const a = store.getGenealogy(personId);
    return !!a && a.npcId === personId && a.roomId === scope.roomId;
  }
  function sameFrame(was: SeenScene): boolean {
    const next = current();
    return !!next && next.frame === was.frame && next.nowMs === was.nowMs;
  }
  function record(credential: C) {
    if (existingOwnOrchardJournal !== undefined) return denied('existing-private-role-journal-is-read-only');
    try {
      return db.transaction(() => {
        const now = current(), c = now && authority.approvedChange(credential, now);
        if (!now || !c || !token(c.roleKey) || !token(c.personId) || !int(c.expectedRevision))
          return denied('no-current-role-change');
        const p = plan(c.roleKey);
        if (!p) return denied('unregistered-role');
        const old = read(c.roleKey);
        if (old.revision !== c.expectedRevision || old.revision === Number.MAX_SAFE_INTEGER || now.nowMs < old.issuedAt)
          return denied('stale-role-revision-or-clock');
        let next: RoleState = { ...old, revision: old.revision + 1, issuedAt: now.nowMs };
        if (c.kind === 'adopt-existing') {
          const matches = authority.existingAppointments(now, c.roleKey).filter(a => a.roleId === p.roleId);
          if (old.revision !== 0 || matches.length !== 1 || matches[0]?.personId !== c.personId ||
            resident(c.personId)?.stage !== 'ADULT') return denied('no-existing-adult-appointment');
          next.holder = c.personId;
        } else if (c.kind === 'appoint') {
          if (old.holder !== null || resident(c.personId)?.stage !== 'ADULT') return denied('role-not-vacant-or-not-adult');
          // A current pre-ledger appointment cannot be silently overwritten.
          if (old.revision === 0 && authority.existingAppointments(now, c.roleKey).some(a => a.roleId === p.roleId))
            return denied('adopt-existing-first');
          next = { ...next, holder: c.personId, delegate: null, delegateInstance: null, untilMs: null };
        } else if (c.kind === 'delegate') {
          if (old.holder === c.personId || resident(c.personId)?.stage !== 'ADULT' ||
            !int(c.untilMs) || c.untilMs <= now.nowMs ||
            (old.revision === 0 && authority.existingAppointments(now, c.roleKey).some(a => a.roleId === p.roleId)))
            return denied('no-approved-adult-cover');
          next.delegate = c.personId;
          next.delegateInstance = now.instanceId;
          next.untilMs = c.untilMs;
        } else if (c.kind === 'cancel-delegate') {
          if (old.delegate !== c.personId) return denied('no-such-delegate');
          next.delegate = null;
          next.delegateInstance = null;
          next.untilMs = null;
        } else if (c.kind === 'retire') {
          if (old.holder !== c.personId || !isRetired(c.personId)) return denied('retirement-not-recorded-by-resident-store');
          next.holder = null; // Keep an already-signed, unexpired cover; never appoint a child/relative here.
        } else return denied('unknown-role-change');

        if (!sameFrame(now)) return denied('world-frame-changed');
        const changed = db.run(`INSERT INTO r2_resident_role_journal_v1
          (world_namespace,content_revision,world_save,save_epoch,region_key,map_version,room_id,role_key,
           revision,issued_at,kind,subject,holder,delegate,delegate_instance,until_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [...key(c.roleKey), next.revision, next.issuedAt, c.kind, c.personId, next.holder,
          next.delegate, next.delegateInstance, next.untilMs]);
        if (changed.changes !== 1) throw Error('Role journal did not record revision');
        return Object.freeze({ status: 'role-change-recorded' as const, roleKey: c.roleKey, revision: next.revision });
      });
    } catch { return denied('role-store-unavailable'); }
  }

  const inWorld = (x: number, y: number) => Number.isInteger(x) && Number.isInteger(y) &&
    x >= 0 && y >= 0 && x < world.sizeCells && y < world.sizeCells;
  function dry(x: number, y: number, boardObject?: number): boolean {
    const fx = Math.floor(x), fy = Math.floor(y);
    if (!inWorld(fx, fy) || world.fluid.amountAt(fx, fy) !== 0) return false;
    const t = world.grid.fieldsAt(fx, fy);
    return t.elev === Elevation.GROUND && t.base === BaseFluid.GRASS && t.floor === 2 &&
      (boardObject !== undefined ? t.obj === boardObject : t.obj === 0 && !world.grid.isSolidAt(fx, fy));
  }
  function reach(start: Point, x: number, y: number, board = false) {
    if (start.z !== 0 || !dry(start.x, start.y) || Math.hypot(start.x - x, start.y - y) > 2.35) return false;
    return !losBlocked(start.x, start.y, x, y, (gx, gy) =>
      !(board && gx === Math.floor(x) && gy === Math.floor(y)) && (!inWorld(gx, gy) || world.grid.isSolidAt(gx, gy)));
  }
  function resolveForFixedStep(session: S) {
    try {
      const now = current(), first = now && authority.viewer(session);
      if (!now || !first || !same(scope, first.scene) || !int(first.visit) || !token(first.actorId))
        return denied('no-current-fixed-step-viewer');
      const { actorId, roleKey, fixedStepKey, visit } = first;
      const p = plan(roleKey), step = p?.fixed.find(s => s.stepKey === fixedStepKey);
      if (!p || !step) return denied('wrong-registered-fixed-step');
      if (!world.playerPosition(actorId)) return denied('no-current-player-body');
      const state = read(roleKey);
      if (now.nowMs < state.issuedAt) return denied('role-clock-before-last-change');
      // Cover remains in the audit record but cannot wake back up in a new room process.
      const activeDelegate = state.delegateInstance === now.instanceId && state.untilMs !== null &&
        now.nowMs < state.untilMs ? state.delegate : null;
      const scheduled = new Set<string>();
      if (presence && !nativeProofRevoked) {
        for (const id of [state.holder, activeDelegate]) {
          if (id && presence.bodyOf(id, now.frame)?.stage === 'ADULT' && resident(id)?.stage === 'ADULT' &&
            authority.onDuty(now, roleKey, id) === true) scheduled.add(id);
        }
      }
      const second = authority.viewer(session);
      if (!second || !same(scope, second.scene) || second.actorId !== actorId || second.visit !== visit ||
        second.fixedStepKey !== fixedStepKey || second.roleKey !== roleKey || !sameFrame(now) ||
        read(roleKey).revision !== state.revision)
        return denied('fixed-step-view-changed');
      // Read the published native feet only after the last viewer callback; a
      // detach, failed tick, roster cap or stale adult stage cannot serve a step.
      const actor = world.playerPosition(actorId);
      if (!actor) return denied('no-current-player-body');
      const contact = (id: string | null): R2NpcContactPerson | null => {
        if (!id || nativeProofRevoked || !scheduled.has(id)) return null;
        const r = resident(id), b = presence?.bodyOf(id, now.frame);
        if (r?.stage !== 'ADULT' || b?.stage !== 'ADULT') return null;
        const { x, y } = b;
        if (!dry(x, y) || Math.hypot(x - p.at[0] - .5, y - p.at[1] - .5) > 2.0 ||
          !reach(actor, x, y)) return null;
        return { personId: r.npcId, displayName: r.name, stage: 'ADULT', publicAnchorId: p.anchorId };
      };
      const holder = contact(state.holder), delegate = contact(activeDelegate);
      const marker = step.boardGuidance ? p.board : null;
      const boardId = marker && dry(...marker.at, marker.obj) &&
        reach(actor, marker.at[0] + .5, marker.at[1] + .5, true) ? marker.id : null;
      const frame = { ...scope, frame: now.frame, chapterKey: scope.regionKey, stepKey: fixedStepKey };
      const result = resolveR2FixedRoleService(frame, { roleId: p.roleId, publicGuideBoardId: boardId },
        { people: [holder, delegate].filter((r): r is R2NpcContactPerson => r !== null),
          seats: [{ roleId: p.roleId, actingPersonId: state.holder, publishedBoardId: boardId }] },
        delegate ? { current: frame, personId: delegate.personId, roleId: p.roleId, authorized: true } : null);
      if (result.status === 'waiting') return waiting(roleKey);
      if (result.status === 'public-guidance')
        return Object.freeze({ ...result, roleKey, workStatus: 'waiting' as const });
      return Object.freeze({ ...result, roleKey });
    } catch { return denied('role-store-unavailable'); }
  }

  /** Internal attendance only. No chapter routing, viewer disclosure or
   * permission to transact. Require the caller's expected incumbent and
   * an exact native body at the current scheduled post. */
  function readAttendingHolder(key: R2ResidentRoleKey, personId: string, permittedRead: () => boolean) {
    try {
      if (!permittedRead() || !presence || nativeProofRevoked) return null;
      const first = current(), service = plan(key);
      if (!first || !service || nativeProofRevoked) return null;
      const role = read(key);
      if (role.holder !== personId || role.issuedAt > first.nowMs || resident(personId)?.stage !== 'ADULT' ||
          !authority.onDuty(first, key, personId) || !sameFrame(first) || nativeProofRevoked) return null;
      const again = read(key), body = presence.bodyOf(personId, first.frame);
      if (again.revision !== role.revision || again.holder !== personId || body?.stage !== 'ADULT' ||
          !dry(body.x, body.y) || Math.floor(body.x) !== service.at[0] || Math.floor(body.y) !== service.at[1] ||
          !permittedRead()) return null;
      return Object.freeze({ revision: role.revision, frame: first.frame, personId, x: body.x, y: body.y });
    } catch { return null; }
  }
  const attendingHolder = (key: R2ResidentRoleKey, personId: string) =>
    readAttendingHolder(key, personId, () => db.isTransactionActive?.() === false);
  const attendingHolderInOwnedRoot = (key: R2ResidentRoleKey, personId: string, root: object) =>
    readAttendingHolder(key, personId, () => db.isTransactionActive?.() === true && authority.ownsAttendanceRoot?.(root) === true);
  return Object.freeze({ record, attendingHolder, attendingHolderInOwnedRoot, resolveForFixedStep, retireInstance() { retired = true; } });
}
