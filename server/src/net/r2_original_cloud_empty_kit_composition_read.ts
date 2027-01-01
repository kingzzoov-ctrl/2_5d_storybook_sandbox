/** Passive generic-Room boundary for the explicitly selected Cloud application.
 * The only observed capabilities are the real Composer's lexical WeakMaps.
 * No callback can be registered here and no app, motion, or owner is minted. */
import type { OriginalCloudOwnEmptyKitFile } from '../db/r2_original_cloud_empty_kit_private_file.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { RoomRuntime } from './room.ts';
import type { OriginalCloudOwnEmptyKitHandle } from './r2_original_cloud_empty_kit_private_actor.ts';
import type { OriginalCloudOwnEmptyKitNativeApplication } from './r2_original_cloud_empty_kit_private_service.ts';

type Actual = Pick<typeof import('./r2_original_cloud_empty_kit_private_composer.ts'),
  'ownsOriginalCloudOwnEmptyKitNativeApplication'|'recheckOriginalCloudOwnEmptyKitOwnMotion'>;
let actual:Actual|null=null;

/** Only selected phone preparation asks for the real evaluated module.
 * There is no startup import, injected resolver, or public registration. */
export async function prepareOriginalCloudOwnEmptyKitCompositionRead():Promise<void>{
  if(actual!==null)return;
  const real=await import('./r2_original_cloud_empty_kit_private_composer.ts');
  actual??=Object.freeze({
    ownsOriginalCloudOwnEmptyKitNativeApplication:real.ownsOriginalCloudOwnEmptyKitNativeApplication,
    recheckOriginalCloudOwnEmptyKitOwnMotion:real.recheckOriginalCloudOwnEmptyKitOwnMotion,
  });
}

export function ownsOriginalCloudOwnEmptyKitNativeApplication(app:OriginalCloudOwnEmptyKitNativeApplication,
    file:OriginalCloudOwnEmptyKitFile,room:RoomRuntime,world:WorldSim):boolean{
  return actual?.ownsOriginalCloudOwnEmptyKitNativeApplication(app,file,room,world)===true;
}

export function recheckOriginalCloudOwnEmptyKitOwnMotion(file:OriginalCloudOwnEmptyKitFile,
    h:OriginalCloudOwnEmptyKitHandle,room:RoomRuntime,world:WorldSim):boolean{
  return actual?.recheckOriginalCloudOwnEmptyKitOwnMotion(file,h,room,world)===true;
}
