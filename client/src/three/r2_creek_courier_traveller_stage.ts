/** Read-only area and foot presentation for one already-issued, captive
 * Dawn–Creek local viewport. No controls, authentication, or actor registry.
 */
import type { DawnCreekControlPort } from '../net/r2_dawn_creek_local_controls.ts';
import type { R2AtlasPngDecoder } from './r2_actor_atlas.ts';
import { buildR2CreekCourierWayfindingStage } from './r2_creek_courier_wayfinding_stage.ts';

const MODE='r2-creek-courier-detached-traveller@1';
const BOUNDS={'dawn-town':[32,24],'creek-bay':[96,72]} as const;
type Area=keyof typeof BOUNDS;
type Foot=Readonly<{x:number;y:number;z:number}>;
type Live=Readonly<{status:'live';area:Area;visit:number;ack:number;pending:boolean;foot:Foot}>;
type View=Readonly<{status:'present'|'pending';area:Area;visit:number;ack:number;foot:Foot}>
  | Readonly<{status:'unavailable'}> | Readonly<{status:'closed'}>;
const unavailable=Object.freeze({status:'unavailable' as const});
const closed=Object.freeze({status:'closed' as const});
type Observed=Live|typeof unavailable|typeof closed;
const nat=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
function own(v:object,k:PropertyKey):unknown {
  const d=Object.getOwnPropertyDescriptor(v,k);
  return d&&Object.hasOwn(d,'value')?d.value:undefined;
}
function object(v:unknown):v is object {
  return typeof v==='object'&&v!==null&&!Array.isArray(v);
}
function sameFoot(a:Foot,b:Foot):boolean {return a.x===b.x&&a.y===b.y&&a.z===b.z;}
function observe(read:()=>unknown):Observed {
  try {
    const f=read();
    if(!object(f))return unavailable;
    const status=own(f,'status');
    if(status==='denied'&&own(f,'reason')==='closed')return closed;
    if(status!=='live')return unavailable;
    const area=own(f,'area'),visit=own(f,'visit'),ack=own(f,'ack'),pending=own(f,'pending'),p=own(f,'position');
    if((area!=='dawn-town'&&area!=='creek-bay')||!nat(visit)||!nat(ack)||typeof pending!=='boolean'||!object(p))
      return unavailable;
    const [w,h]=BOUNDS[area],x=own(p,'x'),y=own(p,'y'),z=own(p,'z');
    if(!finite(x)||!finite(y)||z!==0||x<0||y<0||x>=w||y>=h)return unavailable;
    return {status:'live',area,visit,ack,pending,foot:Object.freeze({x,y,z})};
  } catch {return unavailable;}
}

type Stage=Awaited<ReturnType<typeof buildR2CreekCourierWayfindingStage>>;
type Region=Stage['roots'][Area];
type Group=Region&{position:{set(x:number,y:number,z:number):unknown};add(root:Region):unknown};
type Backend={Group:new()=>Group};
interface TravellerOptions {
  readonly three:unknown;
  readonly terrain:unknown;
  readonly manifest:Uint8Array;
  readonly png:Uint8Array;
  readonly decode:R2AtlasPngDecoder;
  /** The trusted host supplies one already-issued #818 session's read view.
   * No command, role or rights are needed or inferred from it. */
  readonly viewport:Readonly<Pick<DawnCreekControlPort,'read'>>;
}
const safely=(fn:()=>unknown)=>{try{fn();}catch{/* retain cleanup of other own handles */}};
function backend(v:unknown):v is Backend {
  return object(v)&&'Group' in v&&typeof v.Group==='function';
}

/** Owns only new detached Three groups. The neutral foot pivot is a transform
 * for future reviewed appearance, not a new character, collider or camera.
 */
export async function mountR2CreekCourierTravellerStage(mode:typeof MODE,o:TravellerOptions) {
  if(mode!==MODE||!backend(o.three)||!o.viewport||typeof o.viewport.read!=='function')
    throw new Error('Explicit Creek traveller viewport and detached Three backend required');
  const read=o.viewport.read.bind(o.viewport),three=o.three;
  const first=observe(read);
  if(first.status!=='live'||first.pending)return null;
  const art=await buildR2CreekCourierWayfindingStage('r2-creek-courier-detached-wayfinding@1',
    three,o.terrain,o.manifest,o.png,o.decode);
  // Never activate a formerly observed visit after asynchronous art decode.
  const after=observe(read);
  if(after.status!=='live'||after.pending||after.visit!==first.visit||after.area!==first.area||after.ack<first.ack
    ||(after.ack===first.ack&&!sameFoot(after.foot,first.foot))) {
    art.dispose();return null;
  }
  try {
    const group=new three.Group(),anchor=new three.Group();
    group.name='dawn-creek:detached-courier-traveller';
    anchor.name='current-traveller-foot';
    let shown:Area|null=null,highest=after,view:View=unavailable,disposed=false;

    function detach() {
      const area=shown;
      shown=null;
      safely(()=>anchor.removeFromParent());
      if(area!==null)safely(()=>art.roots[area].removeFromParent());
    }
    function hide():View {detach();return view=unavailable;}
    function dispose() {
      if(disposed)return;
      disposed=true;view=closed;
      detach();
      safely(()=>art.dispose());
      safely(()=>group.removeFromParent());
    }
    function present(f:Live) {
      const {area,visit,ack,foot}=f;
      if(view.status==='present'&&view.area===area&&view.visit===visit&&view.ack===ack&&sameFoot(view.foot,foot))return view;
      if(shown!==area) {
        detach();
        const root=art.roots[area];
        anchor.position.set(foot.x,foot.y,foot.z);
        root.add(anchor);
        shown=area;
        group.add(root);
      } else anchor.position.set(foot.x,foot.y,foot.z);
      return view=Object.freeze({status:'present',area,visit,ack,foot});
    }
    function refresh():View {
      if(disposed)return closed;
      const f=observe(read);
      if(f.status==='closed'){dispose();return closed;}
      if(f.status!=='live')return hide();
      if(f.visit<highest.visit||f.ack<highest.ack)return view;
      if((f.visit===highest.visit&&f.area!==highest.area)||(f.visit!==highest.visit&&f.ack===highest.ack)
        ||(f.visit===highest.visit&&f.ack===highest.ack&&(f.pending!==highest.pending||!sameFoot(f.foot,highest.foot))))
        return hide();
      highest=f;
      if(f.pending) {
        // View remains at the already-confirmed origin. If a stable visit
        // was never shown, a pending snapshot cannot attach that area's art.
        if((view.status!=='present'&&view.status!=='pending')||view.area!==f.area||view.visit!==f.visit)return hide();
        if(view.status==='pending'&&view.ack===f.ack)return view;
        return view=Object.freeze({...view,status:'pending',ack:f.ack});
      }
      try{return present(f);}catch(error){dispose();throw error;}
    }
    try {
      present(after);
      return Object.freeze({group,anchor,view:()=>view,refresh,dispose});
    } catch(error) {dispose();throw error;}
  } catch(error) {safely(()=>art.dispose());throw error;}
}
