/** Passive generic-Room boundary for the explicitly selected Salt application.
 * The only observed capabilities are the real Composer's lexical WeakMaps.
 * No callback can be registered here and no app, motion, or owner is minted. */
import type { OriginalSaltOwnBeaconFile } from '../db/r2_original_salt_beacon_private_file.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { RoomRuntime } from './room.ts';
import type { OriginalSaltOwnBeaconHandle } from './r2_original_salt_beacon_private_actor.ts';
import type { OriginalSaltOwnBeaconNativeApplication } from './r2_original_salt_beacon_private_service.ts';

type Actual = Pick<typeof import('./r2_original_salt_beacon_private_composer.ts'),
  'ownsOriginalSaltOwnBeaconNativeApplication'|'recheckOriginalSaltOwnBeaconOwnMotion'>;
let actual:Actual|null=null;

/** Only selected phone preparation asks for the real evaluated module.
 * There is no startup import, injected resolver, or public registration. */
export async function prepareOriginalSaltOwnBeaconCompositionRead():Promise<void>{
  if(actual!==null)return;
  const real=await import('./r2_original_salt_beacon_private_composer.ts');
  actual??=Object.freeze({
    ownsOriginalSaltOwnBeaconNativeApplication:real.ownsOriginalSaltOwnBeaconNativeApplication,
    recheckOriginalSaltOwnBeaconOwnMotion:real.recheckOriginalSaltOwnBeaconOwnMotion,
  });
}

export function ownsOriginalSaltOwnBeaconNativeApplication(app:OriginalSaltOwnBeaconNativeApplication,
    file:OriginalSaltOwnBeaconFile,room:RoomRuntime,world:WorldSim):boolean{
  return actual?.ownsOriginalSaltOwnBeaconNativeApplication(app,file,room,world)===true;
}

export function recheckOriginalSaltOwnBeaconOwnMotion(file:OriginalSaltOwnBeaconFile,
    h:OriginalSaltOwnBeaconHandle,room:RoomRuntime,world:WorldSim):boolean{
  return actual?.recheckOriginalSaltOwnBeaconOwnMotion(file,h,room,world)===true;
}
