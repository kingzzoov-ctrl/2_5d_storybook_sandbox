/**
 * A reusable one-lane cue for an already bound private encounter. The caller
 * alone owns native-frame and audience proof. Reading a cue cannot arm it.
 */
import { TICK_HZ } from '../../shared/types/physics.ts';
import { WarnShape, type WarnGeom } from '../../server/src/mobs/geometry.ts';

export type LocalLaneCue = Readonly<{
  sequence: number; issued: number; expires: number; label: string; geometry: Readonly<WarnGeom>;
}>;
const leadFrames = Math.ceil(.8*TICK_HZ);
const frameN = (n:number) => Number.isSafeInteger(n)&&n>=0;

export function createNativeLaneCue(startFrame: number) {
  if (!frameN(startFrame)) throw Error('Lane cue needs the real first frame');
  let frame=startFrame, serial=0;
  let pending:LocalLaneCue|null=null, deliveredAt:number|null=null;
  function cancel(){pending=null;deliveredAt=null;}
  function timeToReact(c:LocalLaneCue):boolean {
    return deliveredAt!==null&&c.expires-deliveredAt>=leadFrames;
  }
  return Object.freeze({
    issue(current:number, label:string, g:WarnGeom, lead:number):LocalLaneCue|null {
      const end=current+lead;
      if (current!==frame||pending!==null||!label||!Number.isSafeInteger(lead)||lead<leadFrames||
          !frameN(end)||!frameN(serial+1)||g.kind!==WarnShape.RECT||g.spinDegPerSec!==0||
          ![g.cx,g.cy,g.halfLen,g.halfWidth,g.centerDeg,g.z,g.zTolerance].every(Number.isFinite)||
          g.halfLen<=0||g.halfWidth<=0||g.zTolerance<0) return null;
      pending=Object.freeze({sequence:++serial,issued:current,expires:end,label,geometry:Object.freeze({...g})});
      deliveredAt=null;
      return pending;
    },
    read(current:number):LocalLaneCue|null {
      return current===frame?pending:null;
    },
    delivered(current:number, cue:LocalLaneCue):boolean {
      if (current!==frame||pending===null||cue!==pending||current<cue.issued||cue.expires-current<leadFrames) return false;
      deliveredAt??=current;
      return true;
    },
    actionable(current:number,cue:LocalLaneCue):boolean {
      return current===frame&&pending!==null&&cue===pending&&current<cue.expires&&timeToReact(cue);
    },
    afterFrame(next:number) {
      if (!frameN(next)||next!==frame+1) { cancel(); return {kind:'gap' as const}; }
      frame=next;
      if (!pending||frame<pending.expires) return {kind:'waiting' as const};
      const cue=pending, ready=timeToReact(cue);
      cancel();
      return Object.freeze({kind:ready?'strike' as const:'not-delivered' as const,cue});
    },
    cancel,
  });
}
