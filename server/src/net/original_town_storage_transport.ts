/** The actual mounted selected room's WELCOME is a read-only capability hint,
 * never a drawer or inventory grant. Positive tails are issued privately by
 * the real Room action; this module can only consume those exact identities. */
import { RoomRuntime,RoomAction,provesOriginalTownStorageInventory,takeOriginalTownStorageInventory } from './room.ts';
import { pinOriginalTownStorage } from './original_town_storage_generation.ts';
export { provesOriginalTownStorageInventory,takeOriginalTownStorageInventory };

/** Current selected exact verified actor, not a credential, drawer or grant. */
export function originalTownStorageVerifiedActorOf(room:unknown,actor:string):boolean{
  try{return room instanceof RoomRuntime&&Object.getPrototypeOf(room)===RoomRuntime.prototype&&
    room.originalTownStorageVerifiedActor===RoomRuntime.prototype.originalTownStorageVerifiedActor&&room.originalTownStorageVerifiedActor(actor);}
  catch{return false;}
}

export function originalTownStorageWelcomeOf(room:unknown,actor:string):boolean{
  try{
    if(!(room instanceof RoomRuntime)||Object.getPrototypeOf(room)!==RoomRuntime.prototype||
       room.originalTownStorageVerifiedActor!==RoomRuntime.prototype.originalTownStorageVerifiedActor||
       !room.originalTownStorageVerifiedActor(actor))return false;
    const pin=pinOriginalTownStorage(room,actor),member=room.members.get(actor),row=room.playerState(actor);
    const body=pin?.host.physics.bodies.get(actor);
    return !!pin&&member?.connected===true&&member.userId===actor&&row?.id===actor&&body?.id===actor&&
      room.state.players.filter(p=>p.id===actor).length===1&&room.authorize(actor,RoomAction.USE_OWN_CHEST).allowed&&pin.current(false)&&
      room.originalTownStorageVerifiedActor(actor)&&room.members.get(actor)===member;
  }catch{return false;}
}
