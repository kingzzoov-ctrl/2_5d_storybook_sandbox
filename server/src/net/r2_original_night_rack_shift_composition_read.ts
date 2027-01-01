/** Passive generic-Room boundary for the explicitly selected Night Kiln application.
 * The only observed capabilities are the real Composer's lexical WeakMaps.
 * No callback can be registered here and no app, motion, or owner is minted. */
import type { OriginalNightOwnRackShiftFile } from '../db/r2_original_night_rack_shift_private_file.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { RoomRuntime } from './room.ts';
import type { OriginalNightOwnRackShiftHandle } from './r2_original_night_rack_shift_private_actor.ts';
import type { OriginalNightOwnRackShiftNativeApplication } from './r2_original_night_rack_shift_private_service.ts';

type Actual = Pick<typeof import('./r2_original_night_rack_shift_private_composer.ts'),
  'ownsOriginalNightOwnRackShiftNativeApplication'|'recheckOriginalNightOwnRackShiftOwnMotion'>;
let actual:Actual|null=null;

/** Only selected phone preparation asks for the real evaluated module.
 * There is no startup import, injected resolver, or public registration. */
export async function prepareOriginalNightOwnRackShiftCompositionRead():Promise<void>{
  if(actual!==null)return;
  const real=await import('./r2_original_night_rack_shift_private_composer.ts');
  actual??=Object.freeze({
    ownsOriginalNightOwnRackShiftNativeApplication:real.ownsOriginalNightOwnRackShiftNativeApplication,
    recheckOriginalNightOwnRackShiftOwnMotion:real.recheckOriginalNightOwnRackShiftOwnMotion,
  });
}

export function ownsOriginalNightOwnRackShiftNativeApplication(app:OriginalNightOwnRackShiftNativeApplication,
    file:OriginalNightOwnRackShiftFile,room:RoomRuntime,world:WorldSim):boolean{
  return actual?.ownsOriginalNightOwnRackShiftNativeApplication(app,file,room,world)===true;
}

export function recheckOriginalNightOwnRackShiftOwnMotion(file:OriginalNightOwnRackShiftFile,
    h:OriginalNightOwnRackShiftHandle,room:RoomRuntime,world:WorldSim):boolean{
  return actual?.recheckOriginalNightOwnRackShiftOwnMotion(file,h,room,world)===true;
}
