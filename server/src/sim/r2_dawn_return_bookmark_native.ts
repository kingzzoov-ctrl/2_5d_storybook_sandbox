/** True current original return landmarks of the explicitly selected
 * new Dawn format. This read-only proof never grants a journal write. */
import { dawnBookmarkSiteRef } from '../db/r2_dawn_return_bookmark_journal.ts';
import type { SqlConnection } from '../db/driver.sqlite.ts';
import type {
  DawnTwoWaterlinesPhase, DawnTwoWaterlinesRoot,
} from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import {
  pinCurrentDawnBookmarkPhysicalSites, type DawnBookmarkPhysicalSite,
} from './r2_dawn_two_waterlines_native.ts';
import type { WorldSim } from './world_sim.ts';

export type DawnBookmarkSite = DawnBookmarkPhysicalSite;
export type DawnBookmarkSiteRefs = Readonly<{lamp:string;west:string}>;
const siteName=(value:unknown):value is DawnBookmarkSite=>value==='lamp'||value==='west';

function currentSites(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection,phase:DawnTwoWaterlinesPhase) {
  try {
    const physical=pinCurrentDawnBookmarkPhysicalSites(root,world,raw,phase);
    if(!physical)return null;
    const lamp=dawnBookmarkSiteRef(physical.terrainEpochRef,'lamp');
    const west=dawnBookmarkSiteRef(physical.terrainEpochRef,'west');
    if(!lamp||!west||lamp===west)return null;
    return Object.freeze({physical,refs:Object.freeze({lamp,west})});
  }catch{return null;}
}

/** Both original site identities on this exact current physical cut, without
 * implying the owner is at a site, has completed mail, or can keep a page. */
export function readDawnBookmarkSiteRefs(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection,
    phase:DawnTwoWaterlinesPhase):DawnBookmarkSiteRefs|null {
  return currentSites(root,world,raw,phase)?.refs??null;
}

const observationBrand:unique symbol=Symbol('actual selected Dawn original bookmark site and own native foot');
export type DawnBookmarkSiteObservation=Readonly<{
  [observationBrand]:true;site:DawnBookmarkSite;siteRef:string;frame:number;bodyRef:string;
  current():boolean;
}>;

/** Instantaneous physical proof only. Unlike a generic #516 role or a
 * persistent receipt, this expires with the actual root, frame or body. */
export function observeDawnBookmarkSite(root:DawnTwoWaterlinesRoot,world:WorldSim,raw:SqlConnection,
    site:DawnBookmarkSite,phase:DawnTwoWaterlinesPhase):DawnBookmarkSiteObservation|null {
  try {
    if(!siteName(site))return null;
    const selected=currentSites(root,world,raw,phase),member=selected?.physical.pinOwner(site);
    if(!selected||!member||member.frame!==selected.physical.frame||
      typeof member.bodyRef!=='string'||member.bodyRef.length===0)return null;
    return Object.freeze({[observationBrand]:true as const,site,siteRef:selected.refs[site],
      frame:member.frame,bodyRef:member.bodyRef,current:member.current});
  }catch{return null;}
}
