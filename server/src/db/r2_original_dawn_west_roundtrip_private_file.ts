/** Selected original first Dawn / Creek WEST circuit. No loader, room or
 * authorization can be constructed from these value parsers. The actual
 * paired file and its ephemeral roots live in the original native File's
 * lexical closure, only in explicit WEST format. */
import { DAWN_WEST_ROUNDTRIP_FORMAT } from './r2_dawn_west_roundtrip_journal.ts';
import { DAWN_TWO_WATERLINES_EDITION,originalDawnTwoWaterlinesRoomId } from '../auth/r2_original_dawn_two_waterlines_owner.ts';
export { readDawnWestRoundtripRoomRoot,readDawnWestRoundtripRoot,readOriginalDawnWestRoundtripFile,
  type DawnWestRoundtripRoot,type DawnWestRoundtripFileAccess,type DawnWestRoundtripRoomRootView,type DawnWestRoundtripRoomOperation }
  from './r2_original_dawn_two_waterlines_private_file.ts';

export const DAWN_WEST_CREEK_SEED=0x7258;
export const DAWN_WEST_CREEK_MAP='creek-bay-graybox@2';
export const DAWN_WEST_CREEK_ROOM_PREFIX='r2:creek-own-west-roundtrip:';
export const isDawnWestCreekRoomId=(x:unknown):x is string=>
  typeof x==='string'&&x.startsWith(DAWN_WEST_CREEK_ROOM_PREFIX)&&
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(x.slice(DAWN_WEST_CREEK_ROOM_PREFIX.length))?.[0]
    ===x.slice(DAWN_WEST_CREEK_ROOM_PREFIX.length);
export type DawnWestRoundtripTerminalReceipt=Readonly<{
  format:typeof DAWN_WEST_ROUNDTRIP_FORMAT;edition:typeof DAWN_TWO_WATERLINES_EDITION;
  dawnRoomId:string;creekRoomId:string;worldSaveId:string;saveEpoch:string;
  installation:string;physicalDigest:string;terminalChecksum:string;
  frame:number;tick:number;creekFrame:number;creekTick:number;visit:0|1|2;
}>;
const names=['format','edition','dawnRoomId','creekRoomId','worldSaveId','saveEpoch','installation',
  'physicalDigest','terminalChecksum','frame','tick','creekFrame','creekTick','visit'] as const;
const scalar=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,87}$/.exec(v)?.[0]===v;
const uuid=(v:unknown):v is string=>typeof v==='string'&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.exec(v)?.[0]===v;
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.exec(v)?.[0]===v;
const tick=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=0xffffffff&&!Object.is(v,-0);
export function parseDawnWestRoundtripTerminalReceipt(v:unknown):DawnWestRoundtripTerminalReceipt|null {
  try{
    if(!v||typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v))||
       Reflect.ownKeys(v).length!==names.length||
       names.some(k=>!Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value')))return null;
    const {format,edition,dawnRoomId,creekRoomId,worldSaveId,saveEpoch,installation,physicalDigest,
      terminalChecksum,frame,tick:totalTick,creekFrame,creekTick,visit}=v as Record<string,unknown>;
    if(format!==DAWN_WEST_ROUNDTRIP_FORMAT||edition!==DAWN_TWO_WATERLINES_EDITION||
       !originalDawnTwoWaterlinesRoomId(dawnRoomId)||!isDawnWestCreekRoomId(creekRoomId)||dawnRoomId===creekRoomId||
       !scalar(worldSaveId)||!scalar(saveEpoch)||!uuid(installation)||!hex(physicalDigest)||!hex(terminalChecksum)||
       !tick(frame)||totalTick!==frame||!tick(creekFrame)||creekTick!==creekFrame||visit!==0&&visit!==1&&visit!==2)return null;
    return Object.freeze({format,edition,dawnRoomId,creekRoomId,worldSaveId,saveEpoch,installation,physicalDigest,
      terminalChecksum,frame,tick:frame,creekFrame,creekTick:creekFrame,visit} as const);
  }catch{return null;}
}
export type DawnWestCut=Readonly<{creekFrame:number;creekTick:number;route:string;terrain:string}>;
/** Canonical outer cut only. Its real journal and native terrain are
 * independently read back by the selected File and terrain helper. */
export function parseDawnWestCut(raw:unknown):DawnWestCut|null{
  try{
    if(typeof raw!=='string'||raw.length===0||raw.length>384*1024)return null;
    const v:unknown=JSON.parse(raw);
    if(!Array.isArray(v)||v.length!==4||!tick(v[0])||v[1]!==v[0]||typeof v[2]!=='string'||
       v[2].length===0||v[2].length>8192||typeof v[3]!=='string'||v[3].length===0||
       JSON.stringify(v)!==raw)return null;
    return Object.freeze({creekFrame:v[0],creekTick:v[0],route:v[2],terrain:v[3]});
  }catch{return null;}
}
export function encodeDawnWestCut(cut:DawnWestCut):string|null{
  const raw=JSON.stringify([cut.creekFrame,cut.creekTick,cut.route,cut.terrain]);
  return parseDawnWestCut(raw)?raw:null;
}
