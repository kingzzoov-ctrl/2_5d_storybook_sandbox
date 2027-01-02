/** Display captions only: native lane, action and exact server arguments
 * remain the authoritative choice and are not reconstructed from UI text. */
import type {NineArgs,NineLane} from '../db/r2_nine_region_contract.ts';
import {nineNsaOfferLabel} from './r2_nine_night_salt_archive_work.ts';
const supply:Readonly<Record<string,string>>=Object.freeze({
 'read-a':'看水线 A','read-b':'看水线 B','report-at-office':'向阿岭报水线','choose-postal':'看原邮班','take-postal':'本人取件',
 'deliver-postal':'原外圈站交付','return-postal':'归还原件','read-lamp':'读归灯','keep-bookmark':'记西门书签',
 'observe-downstream':'观察下游','observe-intake':'观察引水口','choose-repair':'选择工料','choose-courier':'选择邮路',
 'choose-ecology':'选择海狸支线','borrow-workshop-axe':'借原斧','return-workshop-axe':'归还原斧','gather-pine':'取松木',
 'gather-stones':'取石料','gather-grass-west':'西边收草','gather-grass-east':'东边收草','craft-boards':'制板',
 'craft-rope':'制绳','fit-rope':'装绳','fit-stone':'装石','release-fit':'撤下未交工料','repair-water':'工料首水',
 'take-post':'取邮签','stamp-post':'邮签盖章','receive-post':'现场交签','return-post':'归还邮件','courier-water':'邮路首水',
 'survey-beaver':'观察海狸','offer-rack':'摆置原料架','release-rack':'撤原料架','observe-beaver-relocated':'确认亲眼见证',
 'ecology-water':'生态首水','witness-nursery':'在原育水点作证',
 'file-g':'本人记河原 G','observe-h':'观察 H 原址','observe-f':'观察 F 原址','brake-m':'查西磨制动','brake-n':'查东磨制动',
 'file-survey':'本人存勘察','take-first-wheat':'取唯一原首麦','sow':'播种原田','harvest':'收割原株','pickup':'拾取原收成',
 'reserve-j':'原 J 预约','file-j':'原 J 分签','cancel-j':'撤原 J 预约','mill-m':'原西磨','mill-n':'原东磨',
 'file-paid-pair':'记录本人双磨原付','handoff-k':'把两份原粉交 K','dry-seal-k':'在 K 实际干封原批',
 'load':'在原 K 给渡船装本批','cancel-load':'撤回尚未出发的原批','unload':'在糖汐北岸卸同一批',
 'read-low':'亲读低沟水尺','read-north':'亲读北岸水尺','dispatch':'原席接本批炉单','bake':'原炉用同份河原粉制点心',
 'choose-north':'选北阴棚路线','choose-south':'选南干岸路线','place-north':'北阴棚原槽留托／封存','place-south':'南干岸原槽留托／封存',
 'take-north':'取北阴棚同件','take-south':'取南干岸同件',
 'sign-dry':'核实干封','receive':'原当值席实收','read-k-receipt':'返回 K 查本批已实收原条',
 'depart-west':'走原西门去溪湾','depart-north':'走溪湾北口去河原','board-k':'从原 K 实际登船',
 'land-north':'从船舱到糖汐北岸','board-north':'从北岸实际登返程船','land-k':'从船舱返回 K',
 'return-north':'从河原原口返回溪湾','return-west':'沿原路回晨曦',
});

const world:Readonly<Record<string,string>>=Object.freeze({
  'west-out':'从西门走到双叉溪湾','west-back':'沿原西门回晨曦',
  'orchard-out':'从北堤去河原','orchard-back':'从原北口回溪湾',
  'wind-out':'从实际安全路去绯樱','wind-back':'沿安全路回溪湾',
  'kiln-out':'沿南侧干岸去夜窑','kiln-back':'沿南侧干岸回溪湾',
  'archive-out':'从 K9 去回页前庭','archive-back':'从 P0 原路回夜窑',
  'board-k':'从原 K 实际登船','land-north':'下船到糖汐北岸',
  'board-north':'从糖汐北岸登返程船','land-k':'下船回河原 K',
  'wind-bridge-from-w8':'从 W8 上绯樱安全桥','wind-bridge-to-cloud':'从桥脚实到云缆迎风岸',
  'wind-bridge-from-cloud':'从迎风岸上返程桥','wind-bridge-to-w8':'下桥回绯樱 W8',
  'salt-bridge-from-k8':'从 K8 上陆岬安全桥','salt-bridge-to-t1':'从桥脚实到潮盐 T1',
  'salt-bridge-from-t1':'从潮盐 T1 上返程桥','salt-bridge-to-k8':'下桥回夜窑 K8',
});
const wind:Readonly<Record<string,string>>=Object.freeze({
  'wind-accept-order':'在竹棚领两栏班单','wind-read-lower':'读下钟现场','wind-read-upper':'读上钟现场',
  'wind-submit-lower':'下钟实签','wind-submit-upper':'上钟实签','wind-verify-at-shelf':'竹棚核原班单',
  'wind-record-lower-phase':'记晨班实相','wind-record-upper-phase':'记暮班实相',
  'wind-file-at-w8':'W8 同号封信','wind-take-letter':'本人领取封信','wind-file-returned-letter':'竹棚实收同号回信',
  'cloud-read-windward':'迎风站读扇旗','cloud-read-lee':'背风站读石锚','cloud-read-bay':'南避风道核回灯',
  'cloud-receive-origin':'迎风站实收封信','cloud-dispatch-letter':'迎风站交本人运送',
  'cloud-receive-lee':'背风站实收同一信','cloud-make-reply':'背风原信盖回签','cloud-release-reply':'背风站交还同一回信',
  'cloud-receive-reply':'迎风站实收回签','cloud-release-return':'迎风站交原信返 W8',
});
const own=(map:Readonly<Record<string,string>>,op:string)=>Object.hasOwn(map,op)?map[op]:null;
export function nineOfferLabel(v:Readonly<{lane:NineLane|'world';op:string;args:NineArgs}>):Readonly<{caption:string;detail:string}>{
  const {lane,op,args}=v;
  const base=lane==='world'?own(world,op):lane==='supply'?own(supply,op):
    lane==='wind-cloud'?own(wind,op):nineNsaOfferLabel(op);
  let detail='';
  if(lane==='supply'){
    if(typeof args.plot==='number'&&Number.isInteger(args.plot)&&args.plot>=1&&args.plot<=5)detail='第 '+args.plot+' 田';
    if(op==='report-at-office'&&typeof args.aWet==='boolean'&&typeof args.bWet==='boolean')
      detail='A '+(args.aWet?'达线':'未达线')+'，B '+(args.bWet?'达线':'未达线');
  }
  return Object.freeze({caption:base??op.slice(0,98),detail});
}
