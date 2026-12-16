import { bindDawnCreekLocalControls, type DawnCreekControlAction, type DawnCreekControlFrame,
  type DawnCreekControlPort } from '../net/r2_dawn_creek_local_controls.ts';
import type { KeyboardEventTarget } from '../net/input.ts';
import { mountDawnCreekTouchPad } from '../ui/r2_dawn_creek_touch_pad.ts';
import { bindR2LayeredActorArt, type R2LayeredArtFiles, type R2LayeredArtView } from './r2_layered_actor_art.ts';
import { mountDawnCreekTerrainStage } from './r2_dawn_creek_terrain_stage.ts';
import type { R2AtlasPngDecoder } from './r2_actor_atlas.ts';

const MODE='in-process-r2-dawn-creek-layered-scene@1';
type Area=DawnCreekControlFrame['area'];
type Body=NonNullable<DawnCreekControlFrame['position']>;
type Direction='N'|'E'|'S'|'W';
type Root=Parameters<typeof mountDawnCreekTerrainStage>[2][Area] & {add(sprite:R2LayeredArtView['sprite']):unknown};
export interface R2DawnCreekLayeredSceneOptions {
  readonly port:DawnCreekControlPort;
  readonly keyboard:KeyboardEventTarget;
  /** Caller-owned placement for the opt-in movement pad. Omit for the existing behavior. */
  readonly touchHost?:HTMLElement;
  /** Optional embedder check run before touching DOM/input, after actual art readback. */
  readonly touchHostStillCurrent?:(host:HTMLElement)=>boolean;
  readonly roots:Readonly<Record<Area,Root>>;
  readonly three:unknown;
  readonly terrain:unknown;
  readonly files:R2LayeredArtFiles;
  readonly decode:R2AtlasPngDecoder;
}
const reserved=new WeakSet<DawnCreekControlPort>();
const bounds={'dawn-town':[32,24],'creek-bay':[96,72]} as const;
const denied=Object.freeze({status:'denied' as const,reason:'closed'});
type Key=Parameters<KeyboardEventTarget['addEventListener']>[0];
type Handler=Parameters<KeyboardEventTarget['addEventListener']>[1];
function ownedKeyboard(host:KeyboardEventTarget) {
  const pending:{type:Key;requested:Handler;owned:Handler;enabled:boolean}[]=[];
  function remove(entry:typeof pending[number]) {
    entry.enabled=false;
    try {
      host.removeEventListener(entry.type,entry.owned);
      const at=pending.indexOf(entry);
      if(at>=0) pending.splice(at,1);
    } catch { /* best effort; never impede closure or keep the callback active */ }
  }
  const target:KeyboardEventTarget={
    addEventListener(type,requested) {
      const entry={type,requested,owned:(event:{key:string})=>{if(entry.enabled)requested(event);},enabled:true};
      pending.push(entry); // record even if a host installs and then throws
      host.addEventListener(type,entry.owned);
    },
    removeEventListener(type,requested) {
      const entry=pending.find(e=>e.type===type&&e.requested===requested);
      if(entry)remove(entry);
    },
  };
  return {target,release:()=>{for(const entry of [...pending])remove(entry);}};
}

type Visible=Readonly<{status:'shown'; area:Area; visit:number; ack:number; foot:Body; direction:Direction}>;
const hidden=Object.freeze({status:'hidden' as const});
function validFrame(f: ReturnType<DawnCreekControlPort['read']>): f is DawnCreekControlFrame & {position:Body} {
  if(f.status!=='live'||!f.position||!Object.hasOwn(bounds,f.area)||!Number.isSafeInteger(f.visit)||
      !Number.isSafeInteger(f.ack)||f.visit<0||f.ack<0) return false;
  const [w,h]=bounds[f.area], {x,y,z}=f.position;
  return Number.isFinite(x)&&Number.isFinite(y)&&z===0&&x>=0&&y>=0&&x<w&&y<h;
}

/** Explicit private host. Composes actual checked idle art and authored static
 * ground into supplied roots. No room opens here, and no camera/GPU/network or
 * hydraulic snapshot is created. Only this mount's resources are released. */
export async function mountDawnCreekLayeredScene(mode:typeof MODE,o:R2DawnCreekLayeredSceneOptions) {
  if(mode!==MODE) throw new Error('Explicit detached Dawn–Creek layered scene required');
  const {port,keyboard,roots,three,terrain,files,decode,touchHost,touchHostStillCurrent}=o;
  const canMountTouch=()=>touchHost===undefined||touchHostStillCurrent===undefined||touchHostStillCurrent(touchHost);
  const town=roots?.['dawn-town'],creek=roots?.['creek-bay'];
  if(!port||typeof port.read!=='function'||typeof port.send!=='function'||typeof port.close!=='function'||
      typeof keyboard?.addEventListener!=='function'||typeof keyboard.removeEventListener!=='function'||
      !town?.isGroup||!creek?.isGroup||town===creek) throw new Error('A trusted local port and distinct roots are required');
  const initial=port.read();
  if(reserved.has(port)||!validFrame(initial)) return null;
  // Capture the observed scope before any asynchronous decode; do not mount a
  // superseded visit when the genuine host has since advanced or closed.
  const startingVisit=initial.visit,startingArea=initial.area;
  reserved.add(port);
  const input=ownedKeyboard(keyboard);
  let art:Awaited<ReturnType<typeof bindR2LayeredActorArt>>=null;
  let ground:ReturnType<typeof mountDawnCreekTerrainStage>|null=null;
  let controls:ReturnType<typeof bindDawnCreekLocalControls>|null=null;
  let touch:ReturnType<typeof mountDawnCreekTouchPad>|null=null;
  let sprite:R2LayeredArtView|null=null;
  let stopped=false;
  let visible:Visible|typeof hidden=hidden;
  function dispose() {
    if(stopped) return;
    stopped=true;
    try { touch?.dispose(); } finally {
      try { controls?.dispose(); } finally {
        input.release();
        try { art?.dispose(); } finally {
          try { ground?.dispose(); } finally {
            visible=hidden; sprite=null; touch=null; reserved.delete(port);
          }
        }
      }
    }
  }
  function show(f:DawnCreekControlFrame & {position:Body}) {
    if (touch && visible.status==='shown' && (visible.visit!==f.visit || visible.area!==f.area)) touch.cancel();
    touch?.setEnabled(!f.pending);
    let direction:Direction=visible.status==='shown' ? visible.direction : 'S';
    if(visible.status==='shown' && visible.visit===f.visit && visible.area===f.area) {
      const dx=f.position.x-visible.foot.x,dy=f.position.y-visible.foot.y;
      if(dx||dy) direction=Math.abs(dx)>=Math.abs(dy) ? dx<0?'W':'E' : dy<0?'N':'S';
    }
    const foot=Object.freeze({...f.position});
    if(!sprite||visible.status==='hidden'||visible.direction!==direction||visible.area!==f.area||visible.visit!==f.visit) {
      const next=art?.createView({source:'r2-reviewed-layered-art@1',stage:'ADULT',pose:'idle',
        direction,mouth:direction==='N'?null:'rest-01'},foot,1);
      if(!next) return false;
      sprite?.detach();
      sprite=next; // tracked even if host root disallows attachment
      (f.area==='dawn-town'?town:creek).add(next.sprite);
    } else sprite.sprite.position.set(foot.x,foot.y,foot.z);
    visible=Object.freeze({status:'shown',area:f.area,visit:f.visit,ack:f.ack,foot,direction});
    return true;
  }
  function reconcile() {
    if(stopped) return hidden;
    const frame=port.read();
    if(!validFrame(frame)||(visible.status==='shown' && (frame.visit<visible.visit||frame.ack<visible.ack||
        (frame.visit===visible.visit&&frame.area!==visible.area)))) {
      dispose();
      return hidden;
    }
    try {if(!show(frame)) dispose();}
    catch(error) {dispose();throw error;}
    return visible;
  }
  try {
    art=await bindR2LayeredActorArt(three,files,decode);
    const f=port.read();
    if(!art||!validFrame(f)||f.visit!==startingVisit||f.area!==startingArea||!canMountTouch()) {dispose();return null;}
    ground=mountDawnCreekTerrainStage(three,terrain,{'dawn-town':town,'creek-bay':creek});
    if(!show(f)) {dispose();return null;}
    if (touchHost !== undefined) {
      if (!canMountTouch()) {dispose();return null;}
      // Stage the optional UI before attaching input ownership. If its
      // host cannot mount, the still-unbound port remains usable for a retry.
      touch=mountDawnCreekTouchPad(touchHost,{
        startStick:(x,y)=>controls?.startStick(x,y),
        moveStick:(x,y)=>controls?.moveStick(x,y),
        endStick:()=>controls?.endStick(),
      });
      touch.setEnabled(!f.pending);
    }
    controls=bindDawnCreekLocalControls(port,input.target);
    return Object.freeze({
      reconcile,
      sample(){const result=stopped?denied:controls!.sample();reconcile();return result;},
      action(op:DawnCreekControlAction){const result=stopped?denied:controls!.action(op);reconcile();return result;},
      startStick:controls.startStick,moveStick:controls.moveStick,endStick:controls.endStick,dispose,
    });
  } catch(error) {dispose();throw error;}
}
