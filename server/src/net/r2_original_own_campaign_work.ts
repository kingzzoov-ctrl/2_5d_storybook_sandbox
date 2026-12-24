/** Describes the next authored card from existing same-person native D0/C1
 * observations. This is a report, never a campaign completion, instruction to
 * run a write, a room/role permit, or a browser message. Only the original
 * connection adapter may put one of these observations on its private port. */
import { R2_CAMPAIGN_NATIVE_WORK } from '../../../shared/content/r2_campaign_native_work.ts';
import type { OriginalCreekView,OriginalDawnView } from '../../../shared/types/r2_original_first_chapter_view.ts';
import type { OriginalOwnFormalLiveStatus,OriginalOwnFormalRegion } from './r2_original_own_native_status.ts';

type DawnStep='empty-bucket'|'first-shift'|'first-return-bookmark';
type CreekStep='read-dry-line'|'prepare-a-route'|'make-flow'|'return-water-witness';
type Step=DawnStep|CreekStep;
type NativeHint='observe-native-bucket'|'confirm-native-bucket'|'choose-native-shift'|'native-post-waiting'|
  'native-post-in-custody'|'native-workshop-waiting'|'native-workshop-review'|'native-shift-confirmed'|
  'native-lamp-seen'|'native-bookmark-recorded'|'journal-sites-both-missing'|'journal-intake-missing'|
  'journal-downstream-missing'|'journal-sites-seen'|'journal-route-chosen'|'journal-courier-review'|
  'journal-preparation-recorded'|'journal-work-recorded'|'journal-witness-recorded';

const dawnCards={
  'inspect-bucket':['empty-bucket','observe-native-bucket'],
  'confirm-bucket-at-desk':['empty-bucket','confirm-native-bucket'],
  'choose-shift':['first-shift','choose-native-shift'],
  'take-original-post':['first-shift','native-post-waiting'],
  'carry-original-post':['first-shift','native-post-in-custody'],
  'workshop-shift':['first-shift','native-workshop-waiting'],
  'review-workshop-order':['first-shift','native-workshop-review'],
  'read-return-lamp':['first-return-bookmark','native-shift-confirmed'],
  'keep-own-bookmark':['first-return-bookmark','native-lamp-seen'],
  'original-bookmark-recorded':['first-return-bookmark','native-bookmark-recorded'],
} as const satisfies Record<OriginalDawnView['stage'],readonly [DawnStep,NativeHint]>;

const creekCards={
  'observe-both-sites':['read-dry-line','journal-sites-both-missing'],
  'observe-intake':['read-dry-line','journal-intake-missing'],
  'observe-downstream':['read-dry-line','journal-downstream-missing'],
  'accept-route':['prepare-a-route','journal-sites-seen'],
  'prepare-own-route':['prepare-a-route','journal-route-chosen'],
  'consult-intake-after-reclaim':['prepare-a-route','journal-courier-review'],
  'do-own-route-work':['make-flow','journal-preparation-recorded'],
  'witness-at-own-meter':['return-water-witness','journal-work-recorded'],
  'original-witness-recorded':['return-water-witness','journal-witness-recorded'],
} as const satisfies Record<OriginalCreekView['stage'],readonly [CreekStep,NativeHint]>;

type WorkCard=Readonly<{
  step:Step;hint:NativeHint;authored:typeof R2_CAMPAIGN_NATIVE_WORK[Step];
  /** Existing journal labels only; neither a current actuator grant nor a new clean report. */
  creekJournal:Readonly<{route:OriginalCreekView['route'];contribution:'own-work'|'separate-team'|null}>|null;
  /** Additional evidence the current native read explicitly does not prove. */
  notProved:readonly ('separate-fountain-water-sample'|'native-west-arrival-from-bookmark'|
    'current-local-water-source'|'own-actuator-work-from-team-record')[];
}>;

export type OriginalOwnFormalCampaignWork=Readonly<{
  status:'own-original-campaign-reading';region:OriginalOwnFormalRegion;visit:number;frame:number;tick:number;
  condition:OriginalOwnFormalLiveStatus['where']['condition'];
  /** Unknown journal = null even when body and room are current; never an empty save. */
  next:WorkCard|null;
}>;

const dawnUnproved=Object.freeze(['separate-fountain-water-sample','native-west-arrival-from-bookmark'] as const);
const creekUnproved=Object.freeze(['current-local-water-source'] as const);
const creekTeamUnproved=Object.freeze(['current-local-water-source','own-actuator-work-from-team-record'] as const);

/** Pure report shaping; it does not authenticate an observation. The only
 * actual caller first reads native ownership through the original #931 port. */
export function describeOriginalOwnFormalCampaignWork(source:OriginalOwnFormalLiveStatus):
    OriginalOwnFormalCampaignWork|null {
  const {region,visit,frame,tick,condition}=source.where,chapter=source.ownChapter;
  if((region==='dawn-town'?visit!==0:visit!==1)||(chapter&&chapter.region!==region))return null;
  let next:WorkCard|null=null;
  if(chapter?.region==='dawn-town'){
    const [step,hint]=dawnCards[chapter.stage];
    next=Object.freeze({step,hint,authored:R2_CAMPAIGN_NATIVE_WORK[step],creekJournal:null,notProved:dawnUnproved});
  }else if(chapter?.region==='creek-bay'){
    const [step,hint]=creekCards[chapter.stage];
    const contribution=chapter.work==='self'?'own-work':chapter.work==='team'?'separate-team':null;
    // The original public supply field is intentionally not projected. It
    // cannot substitute for this person's own proof or the current water.
    const creekJournal=Object.freeze({route:chapter.route,contribution});
    next=Object.freeze({step,hint,authored:R2_CAMPAIGN_NATIVE_WORK[step],creekJournal,
      notProved:contribution==='separate-team'?creekTeamUnproved:creekUnproved});
  }
  return Object.freeze({status:'own-original-campaign-reading',region,visit,frame,tick,condition,next});
}
