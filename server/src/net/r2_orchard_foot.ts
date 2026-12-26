/** Pin the actual visitor through one original Orchard interaction. An
 * accepted jump changes vertical velocity before height. A position at z=0
 * alone must never pay a load or sign a new observation. */
import { BodyState, RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import type { WorldSim } from '../sim/world_sim.ts';
import type { OrchardCell } from '../world/chapters/orchard_valley_scene.ts';

export function pinOrchardFoot(world:WorldSim,actor:string,[fx,fy]:OrchardCell){
  const {physics,frame}=world,body=physics.bodies.get(actor);
  if(!body||body.id!==actor)return null;
  const {x,y}=body;
  if(!Number.isFinite(x)||!Number.isFinite(y)||Math.floor(x)!==fx||Math.floor(y)!==fy)return null;
  const current=()=>{
    const p=world.playerPosition(actor),v=world.vitalsOf(actor);
    return !!p&&p.x===x&&p.y===y&&p.z===0&&!!v&&!v.downed&&Number.isFinite(v.hp)&&v.hp>0&&
      world.frame===frame&&world.physics===physics&&physics.bodies.get(actor)===body&&
      body.id===actor&&body.x===x&&body.y===y&&body.z===0&&body.vz===0&&body.radius===RADIUS_PLAYER&&
      body.state===BodyState.NORMAL&&world.bodyStateOf(actor)===BodyState.NORMAL&&
      body.carriedBy===null&&body.carrying===null&&physics.groundZAt(x,y)===0&&
      !physics.isBlockedAt(x,y,body.radius);
  };
  return current()?current:null;
}
