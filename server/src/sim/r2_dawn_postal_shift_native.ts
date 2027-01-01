/** Current native station witnesses for the approved selected Dawn postal
 * shift. No install, station mutation, custody mutation, NPC or entry opens
 * here. Installed station identity and original physical authority are
 * different facts; neither independently creates an intake receipt.
 */
import type { SqlConnection } from '../db/driver.sqlite.ts';
import {
  readDawnTwoWaterlinesRoot, type DawnTwoWaterlinesRoot, type DawnTwoWaterlinesPhase,
} from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {
  pinCurrentDawnPostalPhysicalSites, type DawnPostalPhysicalSite,
} from './r2_dawn_two_waterlines_native.ts';
import type { WorldSim } from './world_sim.ts';

export type DawnPostalStation = DawnPostalPhysicalSite;
export type DawnPostalStationRefs = Readonly<{ office: string; dispatch: string; relay: string }>;
type Scope=NonNullable<ReturnType<typeof readDawnTwoWaterlinesRoot>>;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const scopePattern=/^[0-9a-f]{64}$/;
const uuid=(v:unknown):v is string=>typeof v==='string'&&uuidPattern.exec(v)?.[0]===v;
const terrain=(v:unknown):v is string=>typeof v==='string'&&scopePattern.exec(v)?.[0]===v;
const stationName=(v:unknown):v is DawnPostalStation=>v==='office'||v==='dispatch'||v==='relay';
const sameRefs=(a:DawnPostalStationRefs|null,b:DawnPostalStationRefs)=>
  a!==null&&a.office===b.office&&a.dispatch===b.dispatch&&a.relay===b.relay;

function registry(r:Scope):DawnPostalStationRefs|null {
  // This lexical file read is available only on the explicitly extended
  // selected file. Neither a naked World nor #516 alone can supply it.
  const installed=r.readPostalStations();
  if(!installed||!terrain(r.terrainEpochRef)||!uuid(installed.dispatch)||!uuid(installed.relay)||
      installed.dispatch===installed.relay)return null;
  // Office is a location, not a third postal role or an Aling signature.
  // The journal separately checks the original committed officeReceiptRef.
  return Object.freeze({office:'dawn-postal-office:'+r.terrainEpochRef,
    dispatch:installed.dispatch,relay:installed.relay});
}
function selected(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection,phase:DawnTwoWaterlinesPhase) {
  try{
    if(phase!=='idle'&&phase!=='active')return null;
    const r=readDawnTwoWaterlinesRoot(root,'turn',world,raw,phase),
      physical=pinCurrentDawnPostalPhysicalSites(root,world,raw,phase);
    if(!r||!physical||physical.frame!==r.frame)return null;
    const refs=registry(r);
    if(!refs||!physical.current())return null;
    const current=()=>{
      try{
        return sameRefs(registry(r),refs)&&physical.current();
      }catch{return false;}
    };
    return Object.freeze({refs,physical,current});
  }catch{return null;}
}

/** Compare exact installed roles in a true current turn without implying the
 * player currently stands at any of them. Historical origin/cold proof still
 * requires the file's own sealed registry and actual committed journal. */
export function readDawnPostalStationRefs(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection,
    phase:DawnTwoWaterlinesPhase):DawnPostalStationRefs|null {
  const p=selected(root,world,raw,phase);
  return p?.refs??null;
}

const stationBrand:unique symbol=Symbol('actual selected Dawn postal station and own native foot');
export type DawnPostalStationObservation=Readonly<{
  [stationBrand]:true;station:DawnPostalStation;stationRef:string;frame:number;bodyRef:string;
  current():boolean;
}>;

/** Instantaneous proof for the original dispatch/relay or office choice.
 * Only the exact actual scoped actor/member can stand at the exact authored
 * dry foot. The proof expires when the native turn ends or any proof changes. */
export function observeDawnPostalStation(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection,
    station:DawnPostalStation,phase:DawnTwoWaterlinesPhase):DawnPostalStationObservation|null {
  try{
    if(!stationName(station))return null;
    const p=selected(root,world,raw,phase),member=p?.physical.pinOwner(station);
    if(!p||!member||typeof member.bodyRef!=='string'||member.bodyRef.length===0)return null;
    const current=()=>{
      try{return p.current()&&member.current();}
      catch{return false;}
    };
    return Object.freeze({[stationBrand]:true as const,station,stationRef:p.refs[station],
      frame:member.frame,bodyRef:member.bodyRef,current});
  }catch{return null;}
}
