/** Narrow native identity/capability port owned by Room. The actual world
 * provider installs the original class methods; this layer neither creates
 * native worlds nor derives authority from a matching object shape.
 */
import type { TerrainDelta, WorldSaveHost } from './room.ts';
import type { DbLike, PlayerSnapshotRow } from '../db/repo.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type { WorldGrid } from '../world/grid.ts';
import type { FluidField } from '../world/fluid.ts';
import type { MobHost } from '../mobs/host.ts';
import type { NativeMeadowWildlifeStamp } from '../sim/world_sim.ts';
export type { OriginalOwn711WorldOffer } from '../sim/world_sim.ts';
import type { DynamicBody } from '../../../shared/types/physics.ts';
import type { TileFields } from '../../../shared/types/tile.ts';
import type { OriginalValleyCrabRing } from '../../../shared/content/ordinary_valley_crab_pinch.ts';

/** A retained fact from the genuine native capture, not a constructor or a
 * new authority. Keep the original producer's private nominal life stamp
 * via a type-only dependency; Room never reconstructs or issues it.
 */
export type NativeBasicWildlifeHit = Readonly<{
  roomId: string; frame: number; actorId: string; mobId: string;
  species: string; hpLost: number; endedLife: boolean;
  meadowContact?: Readonly<{life: NativeMeadowWildlifeStamp; mode: 'melee-weapon' | 'unarmed-formula'}>;
}>;

/** Packed terrain only, not a movement/action permission or a persisted
 * world claim. Chunk identities and live cells never cross the wire. */
export type NativeOrdinaryTerrainChunk = Readonly<{
  cx: number; cy: number; version: number; tiles: Uint32Array; identity: object;
}>;
export type NativeOrdinaryTerrainGeneration = Readonly<{
  kind: 'unavailable'; generation: string | null;
  reason: 'no-source' | 'unknown-scope' | 'changed-root';
  rootCurrent: () => boolean;
  /** Native present-tuple witness only, consumed inside the original Room. */
  pinLegacyPresent?: () => (() => boolean) | null;
  /** Present-only legacy bytes for the genuine observed root, never emptiness. */
  legacyDelta?: (known: Record<string, number>) => TerrainDelta | null;
}> | Readonly<{
  kind: 'ready'; generation: string; revision: number; emptyPacked: number;
  chunks: readonly NativeOrdinaryTerrainChunk[];
  rootCurrent: () => boolean;
  current: () => boolean;
}>;

type NativeMaterial = ReturnType<WorldSaveHost['materials']>;
type RequiredNativeHost = Required<Pick<WorldSaveHost,
  'inventoryDetailOf' | 'carrySlotsOf' | 'saveLedgerTrackToDb' |
  'vitalsOf' | 'playerPosition' | 'useItem' | 'brewAtFurnace' | 'alchemyForgePort' | 'terrainChunks'>>;
type NativeValleyReader = Readonly<{body: DynamicBody; seatUse: symbol}>;

/** Only the public native capability shape actually read by Room. A type
 * match is not native provenance: positive native features separately check
 * the installed provider's real class, method identity and original pins. */
export type NativeWorld = WorldSaveHost & NativeMaterial & RequiredNativeHost & {
  readonly roomId: string;
  readonly worldSeed: number;
  readonly sizeCells: number;
  readonly playerCount: number;
  readonly frame: number;
  readonly grid: WorldGrid;
  readonly fluid: FluidField;
  readonly physics: {readonly bodies: Map<string, DynamicBody>};
  readonly mobHost: Pick<MobHost, 'runtimeOf'>;
  exportPlayerSnapshots(): PlayerSnapshotRow[];
  applyPlayerMove(playerId: string, x: number, y: number, z?: number,
    retainOwnTravel?: (read: () => 4 | null) => void): boolean;
  bodyStateOf(playerId: string): 'NORMAL' | 'STUNNED' | 'BUBBLED' | 'GHOST_BUBBLE';
  setCell(x: number, y: number, fields: Partial<TileFields>): void;
  itemUseKind(itemId: number): 'FEATHER' | 'BUBBLE' | 'DEVICE' | 'FOOD' | 'OFFERING' | null;
  ordinaryAssetCommitUnknownFor(db: DbLike, roomId: string): boolean;
  captureOriginalOrdinaryTerrainGeneration(db: DbLike | null): NativeOrdinaryTerrainGeneration | null;
  confirmOriginalOrdinaryTerrainReset(db: DbLike | null, before: WorldGrid, ready: WorldGrid | null): void;
  isActualOriginalOwn711WorldGround(raw: SqlConnection, actor: string, phase: 'idle' | 'active',
    expected: 'absent' | 'dropped'): boolean;
  roomSystemsReplayBlocked(): {blocked: boolean; reason: string};
  captureOriginalNearNpcPlayerPlacement(actorId: string, x: number, y: number, itemId: number): (() => void) | undefined;
  captureNativeBasicWildlifeHit(actorId: string, mobId: string): Readonly<{
    attack: () => ReturnType<WorldSaveHost['attackMobAuthorized']>;
    observe(hit: Readonly<{hpLoss: number}>): Readonly<{fact: NativeBasicWildlifeHit; current: () => boolean}> | null;
  }> | null;
  hasOnlyOriginalV1ToastOven(roomId: string): boolean;
  readOriginalV1ToastOven(roomId: string, actorId: string):
    Readonly<{kind: 'ready' | 'fire-out' | 'unconfirmed'; x: number; y: number; current: () => boolean}> | null;
  relightStationAt(deviceId: number): boolean;
  readOriginalNativeBoboDuplicateOfferingRefusal(actorId: string): Readonly<{reason: string; current: () => boolean}> | null;
  readOriginalNativeBoboAltarRangeRefusal(actorId: string): Readonly<{reason: string; current: () => boolean}> | null;
  readOriginalNativeFeatherRangeRefusal(actorId: string, targetId: string): string | null;
  hasOriginalValleyCrabForecast(): boolean;
  readOriginalValleyCrabPinch(actorId: string, seatUse: symbol): readonly OriginalValleyCrabRing[];
  advanceOriginalValleyCrabFrame(readers: ReadonlyMap<string, NativeValleyReader>): void;
};

/** Deliberately limited to the exact methods whose identity Room compares
 * or directly invokes on the provider prototype. Read dynamically, not as a
 * copied/bound method table: later checks must reject substituted methods. */
export type NativeWorldMethodKey =
  'advanceOriginalValleyCrabFrame' | 'alchemyForgePort' | 'applyPlayerMove' |
  'brewAtFurnace' | 'captureNativeBasicWildlifeHit' | 'captureOriginalNearNpcPlayerPlacement' |
  'captureOriginalOrdinaryTerrainGeneration' | 'confirmOriginalOrdinaryTerrainReset' |
  'carrySlotsOf' | 'exportPlayerSnapshots' | 'groundItemsNear' |
  'hasOnlyOriginalV1ToastOven' | 'inventoryDetailOf' | 'isActualOriginalOwn711WorldGround' |
  'itemUseKind' | 'materials' |
  'ordinaryAssetCommitUnknownFor' | 'placeBlock' | 'playerPosition' |
  'readOriginalNativeBoboAltarRangeRefusal' | 'readOriginalNativeBoboDuplicateOfferingRefusal' |
  'readOriginalNativeFeatherRangeRefusal' | 'readOriginalV1ToastOven' |
  'readOriginalValleyCrabPinch' | 'relightStationAt' | 'roomSystemsReplayBlocked' |
  'saveLedgerTrackToDb' | 'saveToDb' | 'setCell' | 'takeGroundItemNear' | 'terrainChunks' | 'useItem';

export interface NativeWorldPort {
  isInstance(value: unknown): boolean;
  hasExactPrototype(value: unknown): boolean;
  originalMethods(): Pick<NativeWorld, NativeWorldMethodKey>;
  bindLongPlayerSnapshotOmission(host: object, db: DbLike, roomId: string): (report: object) => boolean;
}

let installed: Readonly<NativeWorldPort> | null = null;

/** Trusted assembly: the one original provider registers a stable port. Do
 * not register a second provider or give ordinary input a selection path. */
export function installNativeWorldPort(port: NativeWorldPort): void {
  if (installed !== null) {
    if (installed !== port) throw Error('Native world provider already installed');
    return;
  }
  if (port === null || typeof port !== 'object' ||
      typeof port.isInstance !== 'function' || typeof port.hasExactPrototype !== 'function' ||
      typeof port.originalMethods !== 'function' || typeof port.bindLongPlayerSnapshotOmission !== 'function')
    throw Error('Invalid native world provider');
  installed = Object.freeze(port);
}

export function isNativeWorld(value: unknown): value is NativeWorld {
  return installed !== null && installed.isInstance(value);
}

export function hasExactNativeWorldPrototype(value: unknown): boolean {
  return installed !== null && installed.hasExactPrototype(value);
}

export function sameNativeWorldMethod(value: object, key: NativeWorldMethodKey): boolean {
  if (installed === null) return false;
  // Preserve old evaluation order: read the instance method, then the
  // genuine current prototype member. An absent capability is never proof.
  const actual = (value as Partial<NativeWorld>)[key];
  const original = installed.originalMethods()[key];
  return typeof original === 'function' && actual === original;
}

/** The few direct original-method invocations are after native identity
 * checks; if the provider is missing, never substitute an instance method. */
export function nativeWorldOriginalMethod<K extends NativeWorldMethodKey>(key: K): Pick<NativeWorld, NativeWorldMethodKey>[K] {
  if (installed === null) throw Error('Native world provider unavailable');
  const original = installed.originalMethods()[key];
  if (typeof original !== 'function') throw Error('Native world method unavailable');
  return original;
}

export function bindNativeLongPlayerSnapshotOmission(host: object, db: DbLike, roomId: string): ((report: object) => boolean) | null {
  return installed === null ? null : installed.bindLongPlayerSnapshotOmission(host, db, roomId);
}

/** One trusted assembly registration from the actual Room module after its
 * class is defined. Like the native World provider, no external structural
 * callback on a WsRoomLike is a source. The original Room's mounted WeakMap
 * and nominal reader checks live in that module; no eager runtime Room import. */
type NativeOrdinaryTerrainRoomReader = (room: object, userId: string) => NativeOrdinaryTerrainGeneration | null;
let installedRoomTerrainReader: NativeOrdinaryTerrainRoomReader | null = null;

export function installNativeOrdinaryTerrainRoomReader(reader: NativeOrdinaryTerrainRoomReader): void {
  if (installedRoomTerrainReader !== null) {
    if (installedRoomTerrainReader !== reader) throw Error('Native ordinary terrain Room reader already installed');
    return;
  }
  if (typeof reader !== 'function') throw Error('Invalid native ordinary terrain Room reader');
  installedRoomTerrainReader = reader;
}

export function readNativeOrdinaryTerrainGeneration(room: object, userId: string): NativeOrdinaryTerrainGeneration | null {
  if (installedRoomTerrainReader === null || room === null || typeof room !== 'object') return null;
  return installedRoomTerrainReader(room, userId);
}
