/** Fixed original V1 worksite and its distinct workbench command. Neither
 * the client hint nor the opcode grants authority over a stove or actor. */
export const ORIGINAL_TOAST_OVEN = Object.freeze({ id: 508, x: 281, y: 387, roomId: 'play' } as const);
export const ORIGINAL_TOAST_RELIGHT = 'RELIGHT_ORIGINAL_TOAST_OVEN' as const;

/** A response label and a bounded correlation only, never an authority or
 * durable order. A late acknowledgment may not settle a different tap. */
export function originalToastRelightRef(payload:object):string|null {
  const raw=Object.getOwnPropertyDescriptor(payload,'ovenRelightRef')?.value;
  return typeof raw==='string'&&/^[1-9][0-9]{0,8}$/.exec(raw)?.[0]===raw?raw:null;
}

export function originalToastRelightTagged(payload:object):boolean {
  return Object.getOwnPropertyDescriptor(payload,'craftOp')?.value===ORIGINAL_TOAST_RELIGHT;
}

export function originalToastRelightAck(payload:object):Readonly<{
  worksiteOp:typeof ORIGINAL_TOAST_RELIGHT;ovenRelightRef?:string
}> {
  const ref=originalToastRelightRef(payload);
  return ref===null?{worksiteOp:ORIGINAL_TOAST_RELIGHT}:{worksiteOp:ORIGINAL_TOAST_RELIGHT,ovenRelightRef:ref};
}
