/** Work and persisted evidence contracts for the 29 original campaign beats.
 * This authored sheet never mounts a source or changes a journal. Each row's
 * concrete native producer must verify the cited proof before a real consumer
 * can register its own action. Do not treat a status tag as authority.
 * Speakers and dialogue are authoring roles only; publication requires the
 * exact local native resident and an actual authorized assignment. */
import type { CampaignRegion,CampaignStep } from './r2_campaign_book.ts';

type Production='original-scoped'|'partial-original'|'separate-originals'|'writer-missing'|'transport-gated';
type WorkScene=Readonly<{
  scene:CampaignRegion; sourceStatus:Production; speaker:string;
  perform:string; keepOwnProof:string; outcome:string; onceConfirmed:string; whileMissing:string;
}>;
const work=(scene:CampaignRegion,sourceStatus:Production,speaker:string,perform:string,keepOwnProof:string,
    outcome:string,onceConfirmed:string,whileMissing:string):WorkScene=>
  Object.freeze({scene,sourceStatus,speaker,perform,keepOwnProof,outcome,onceConfirmed,whileMissing});

/**
 * Author contract for the four existing Clockwork fixed orders. No handler,
 * route, grant, reward, store, simulation, or installed history. The pure
 * review projection below consumes only facts already resolved by a future
 * trusted producer; its output is never a permission or a journal entry.
 */

const R2_CLOCKWORK_CENTRAL_AMENDMENT_PROPOSAL = Object.freeze({
  status:'author-proposal-only',
  source:'clockwork-central/dispatch-window-amendment@1',
  volumeEdition:1,
  pageRevision:1,
  title:'节庆总报轮值补令',
  proposedIssuer:'总报调度席',
  proposedRecipient:'中央收令席',
  proposedCustody:'回页档案局中央原令柜',
  proposedWindow:'本届旧节庆·总报前一轮签发，至本届节庆总报收讫止',
  before:'井口、陆岬、甜炉、石桥，原各按本地的回程与接件办法。上一班已经回站、原件已经交妥并有人答复，下一班方接；分别记下实际接收时刻。',
  amendment:'总报期间，四处列入总册的回条统一用中枢清晨格。未入该格的回令暂不接收，另册事后核补；本令取代该时段内各地等实际回条的办法。',
  receipt:'总报调度席发交，中央收令席收讫。此联记令已达中央收件席，不记四地工件、回铃或粮袋已经收到。',
  boundary:'三段同页只是一份拟源；不证两地同届、同日、同一事故或谁导致事故。现任核原席也不是历史署名。',
} as const);

// These are exact author citations from the existing local scenes, not an
// inventory, credential, copied receipt, or an assertion that anyone read them.
const records = Object.freeze({
  'foyer-north-original':Object.freeze({kind:'foyer-edition',source:'old-roster-office/dispatch-stamping-book@1'} as const),
  'foyer-south-original':Object.freeze({kind:'foyer-edition',source:'relief-post/rejected-reply-slip@1'} as const),
  'night-manual':Object.freeze({kind:'night-manual',source:'old-roster-office',version:'coordinated-shift@1'} as const),
  'night-handoff':Object.freeze({kind:'night-handoff',source:'posted-archive-desk',confirms:'coordinated-shift@1'} as const),
  'salt-outbound':Object.freeze({kind:'salt-edition',source:'headland-outbound-register',
    version:'salt-original-outbound@1',dayWithinSalt:'节庆最后一轮'} as const),
  'salt-island':Object.freeze({kind:'salt-edition',source:'old-island-duty-counterfoil',
    version:'salt-island-counterfoil@1',dayWithinSalt:'节庆最后一轮'} as const),
});

type R2ClockworkRecordCitation =
  | Readonly<{kind:'foyer-edition';source:string}>
  | Readonly<{kind:'night-manual';source:string;version:string}>
  | Readonly<{kind:'night-handoff';source:string;confirms:string}>
  | Readonly<{kind:'salt-edition';source:string;version:string;dayWithinSalt:string}>;

const requirements = Object.freeze({
  'own-foyer-case':'同档本人从实际许可来向到前庭公示台，显式选北簿或南条，原书写者确证受理并留可查的本人案号。',
  'foyer-north-original':'本人真读北簿 (23,13) 原 #516；末页四格写清晨，不是中央改令或事故签章。',
  'foyer-south-original':'本人真读南条 (23,27) 原 #516；只证此条退信称不在同一个清晨。',
  'night-manual':'本人实读旧夜窑 K6 原手册，保源及原版；地方先等回铃，不要求各地同刻。',
  'night-handoff':'本人实读独立接班签副，签副确证原手册版；同日只指夜窑井口与浅廊，不牵潮盐。',
  'salt-outbound':'本人在 T5 实读陆岬发簿；节庆最后一轮陆端已发圆环，班末没有收回讯。',
  'salt-island':'本人在 T7 实读独立岛塔联；同一潮盐轮次见圆环但未准答，未发三角。',
  'own-modern-beacon-order':'另核本人真实当代合规回哨工单；个人旧档、拨盘和隔离练习都不能当作两站实际发收。',
  'central-amendment':'真实独立柜、原件实例及版次、有效现代核原及本人读据齐备；三段同页不算独立多源。',
  'own-rule-comparison':'本人于原案明确区分等本地实际回条与总报期中枢清晨格。原答不是同事件或归责判断。',
  'own-supply-handoff':'本人河原 J/M/N/K 原磨批经合法保管、实际运送、有效货况及糖汐同一批实收；维护批另有本人资格、首批确证已失败且处置、新批全链。',
  'own-split-shift-reply':'本人真实 W4/W5 两个有效异相窗、W8 实信及云缆同号迎风发、背风实收回答、迎风实收返。两端不必同刻，不许借旧调试。',
  'independent-incident-link':'保留原作者同日要求：夜窑与潮盐不同保管的独立原版须核实同日并明确指向同一可追踪事件。日期同名、中央规则页、北簿南条及当代灯均不能代替，也不据此直接归责。',
  'own-safe-relay-work':'本人安全闸、长亮交班或备用邮之一的原受理、实际前后、同号提交和双端独立处置/退路；本地教学继电不算。被拒或未知不出成功。',
  'local-control-confirmed':'真地方两端可分别接拒/暂停，中央仅中继；原许可公共改动或晚到本人的实际合法维护各自有证，不把公账当个人完成。',
  'own-dawn-bridge-return':'同档本人经实际获准来路与真实切换回晨曦桥栏；回页撤到 P0/P1、旧 V1 返镇笔与队友归镇都不计。',
  'own-dawn-case-filed':'在真实返镇后的本人原案提交个人尾声，复读不发奖励、不替别人结案。',
} as const);
type R2ClockworkEvidenceSlot = keyof typeof requirements;

const R2_CLOCKWORK_TERMINAL_STEPS = Object.freeze([
  'open-a-case','compare-independent-records','coordinate-three-lines','leave-the-clock-to-the-islands',
] as const);
type R2ClockworkTerminalStep = typeof R2_CLOCKWORK_TERMINAL_STEPS[number];

type SceneCopy=readonly [perform:string,keepOwnProof:string,outcome:string,onceConfirmed:string,whileMissing:string];
const order=(sourceStatus:'partial-original'|'writer-missing',speaker:string,needs:readonly R2ClockworkEvidenceSlot[],copy:SceneCopy)=>
  Object.freeze({sourceStatus,speaker,needs:Object.freeze([...needs]),copy:Object.freeze(copy)});

const R2_CLOCKWORK_TERMINAL_WORK = Object.freeze({
  'open-a-case':order('partial-original','砚书',['own-foyer-case'],[
    '从实际许可的原前庭来向到公示台，选先查北簿的清晨格，或南条的退件理由。亲手报一个疑问；不用先完成前八章。',
    '真前庭本人身体、实际原来向及同档原案号。旧隔离案卷、公开样页、附近或配对经过都不是这份正式案。',
    '只受理本人的调查和首选；暂未决定谁改令。保留本人实际可退的原岸，不开内室。',
    '砚书：『一处你亲眼看见的空格，就够开一页。别往那格里填别人。』',
    '原受理结果不明，只核本人同号；无已选真来向或可核原台时，不探封门，止于当前合法干路。',
  ]),
  'compare-independent-records':order('writer-missing','砚书',[
    'foyer-north-original','foyer-south-original','night-manual','night-handoff','salt-outbound','salt-island',
    'own-modern-beacon-order','central-amendment','own-rule-comparison',
  ],[
    '在原案分四栏摆北簿与南退信、夜窑手册及独立签副、潮盐原出/收联、本人当代实作。中央柜另经合法核原后，本人对照原条与改条：是等实际回条，还是总报期只收中枢清晨格？',
    '每个旧源保自己的出处/版次、本人实读和当前原案。北簿末页、南条、夜窑地方交班、潮盐两联只各记所载。中央拟页《'+R2_CLOCKWORK_CENTRAL_AMENDMENT_PROPOSAL.title+'》不是已装原件，其前条、改条和收令联合计一源。',
    '本人的两地原文和当代作业分开记；已知夜窑原守则与清晨格不同、本地潮盐有发无准回。不由这几栏签完本固定步或填同一事件、同日与责任。',
    '砚书：『这里改的是收件办法。那一格没同号，就留空。』',
    '两原联只能互证潮盐本轮。中央实际原柜、原版本、核原人与查阅缺一就保留已知栏；结果不明同号回查，不借抄页或现任身份。',
  ]),
  'coordinate-three-lines':order('writer-missing','嘀嗒',[
    'own-supply-handoff','own-split-shift-reply','independent-incident-link','own-safe-relay-work',
  ],[
    '先逐条核本人真运抵供给、风廊到云缆的异相真回信、两地独立同事件档。再选确有受理的安全闸校验、长亮岗交班、备用邮寄回之一，亲自复核两端实况。',
    '供给认同一原批实收，维护批须首批确败且已处置并有新批全链；异相认 W4/W5 各自有效班签、W8 和同号 A/B/A 各实发接；事故认两独立原版的真实关系，不以中央规则页或同名日期补齐。一次真工况、同号回执、当前资格与安全退路另核。',
    '每端能自己接、拒或等待。只有实际局部操作一致才进入本人的下步；公钟不由私人练习或此案自动改。',
    '嘀嗒：『我们不把针拨到一起。让另一端自己答，晚一点也行。』',
    '未答、明确拒收和不明分开留原号。可以停下或走真退路；不改签、不补发、不学样页开设备。',
  ]),
  'leave-the-clock-to-the-islands':order('partial-original','阿绘',[
    'local-control-confirmed','own-dawn-bridge-return','own-dawn-case-filed',
  ],[
    '先确证地方仍能分别接拒，中央只中继。再由本人沿实际已准的真返镇路到晨曦桥栏，自己登记原案尾声。',
    '把原权限下地方真实控制/本人维护、待归镇、真实同档返镇、本人已在镇上归档分开。旧 V1 #785/#1215 纪要和原回页来向都不代替正式返桥。',
    '完成只认这个人这份原案；未到桥只保留待归镇，不给别人结案、开放地图或发奖。',
    '阿绘：『回来的这段路是你自己走的。今天的水线，也自己添。』',
    '没核到原路或提交不明就只保已知阶段，查原号，不补写到达或推断还有别的出口。',
  ]),
} satisfies Record<R2ClockworkTerminalStep,ReturnType<typeof order>>);

type R2ClockworkCaseReviewScope=Readonly<{
  worldSaveId:string;
  saveEpoch:string;
  actorId:string;
  caseId:string;
}>;

// The ref is a trusted producer's opaquely resolved original request/receipt
// key, not the player's request text. Reusing any one proof for two slots is
// forbidden. Separate original visits are allowed; their actual checks and
// same-case attachment belong to their own native producers.
type ReviewRowBase=Readonly<{slot:R2ClockworkEvidenceSlot;scope:R2ClockworkCaseReviewScope}>;
type R2ClockworkReviewRow=ReviewRowBase & (
  | Readonly<{status:'resolved-native';ref:string;record?:R2ClockworkRecordCitation}>
  | Readonly<{status:'pending-readback'|'rejected';ref:string}>
  | Readonly<{status:'not-read'}>
);
const validToken=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,159}$/.test(v);
const validScope=(s:R2ClockworkCaseReviewScope)=>!!s&&
  validToken(s.worldSaveId)&&validToken(s.saveEpoch)&&validToken(s.actorId)&&validToken(s.caseId);
const sameScope=(a:R2ClockworkCaseReviewScope,b:R2ClockworkCaseReviewScope)=>
  validScope(b)&&a.worldSaveId===b.worldSaveId&&a.saveEpoch===b.saveEpoch&&a.actorId===b.actorId&&a.caseId===b.caseId;
function isSlot(slot:unknown):slot is R2ClockworkEvidenceSlot {
  return typeof slot==='string'&&Object.hasOwn(requirements,slot);
}
function recordFor(slot:R2ClockworkEvidenceSlot) {
  return Object.hasOwn(records,slot)?records[slot as keyof typeof records]:null;
}
function matchesRecord(actual:R2ClockworkRecordCitation|undefined,expected:R2ClockworkRecordCitation):boolean {
  if(!actual||actual.source!==expected.source)return false;
  switch(expected.kind){
    case 'foyer-edition':return actual.kind==='foyer-edition';
    case 'night-manual':return actual.kind==='night-manual'&&actual.version===expected.version;
    case 'night-handoff':return actual.kind==='night-handoff'&&actual.confirms===expected.confirms;
    case 'salt-edition':return actual.kind==='salt-edition'&&actual.version===expected.version&&
      actual.dayWithinSalt===expected.dayWithinSalt;
  }
}
const uninstalled=(slot:R2ClockworkEvidenceSlot)=>slot==='central-amendment'||slot==='independent-incident-link';
type BlockReason='required-source-not-selected'|'unresolved-original'|'known-rejected'|'not-read'|'confirmed-absent';
type Block=Readonly<{slot:R2ClockworkEvidenceSlot;reason:BlockReason}>;

type R2ClockworkTerminalReview =
  | Readonly<{status:'unavailable-case-read'|'invalid-case-evidence'; next:null}>
  | Readonly<{
      status:'author-review-only';
      // Not "completed": even a fully evidenced prefix here would not settle
      // a chapter, return, public state, or reward.
      resolvedPrefix:readonly R2ClockworkTerminalStep[];
      next:R2ClockworkTerminalStep|null;
      blocks:readonly Block[];
    }>;

/**
 * Pure ordered planning state. Pass null when the true case snapshot couldn't
 * be read. An omitted slot in a known snapshot means confirmed absent, not
 * unqueried; use not-read when no original result was read, and keep unknown
 * original requests explicit. A trusted reader
 * must check real authorization, witness, exact causal chains and receipts
 * before translating any slot to resolved-native. This module proves none of
 * those facts by itself. Today both central source-selection gates are hard
 * holds even if a caller passes a plausible record key.
 */
function reviewR2ClockworkTerminal(
  scope:R2ClockworkCaseReviewScope,
  resolved:readonly R2ClockworkReviewRow[]|null,
):R2ClockworkTerminalReview {
  if(!validScope(scope))return Object.freeze({status:'invalid-case-evidence' as const,next:null});
  if(resolved===null)return Object.freeze({status:'unavailable-case-read' as const,next:null});
  const bySlot=new Map<R2ClockworkEvidenceSlot,R2ClockworkReviewRow['status']>(),refs=new Set<string>();
  const invalid=()=>Object.freeze({status:'invalid-case-evidence' as const,next:null});
  if(!Array.isArray(resolved)||resolved.length>Object.keys(requirements).length)return invalid();
  for(const row of resolved){
    if(!row||!isSlot(row.slot)||!sameScope(scope,row.scope)||bySlot.has(row.slot))return invalid();
    if(row.status==='not-read'){
      bySlot.set(row.slot,row.status);
      continue;
    }
    if(!validToken(row.ref)||refs.has(row.ref))return invalid();
    if(row.status==='resolved-native'){
      const expected=recordFor(row.slot);
      if(expected&&!matchesRecord(row.record,expected))return invalid();
      if(!expected&&row.record!==undefined)return invalid();
    }else if(row.status!=='pending-readback'&&row.status!=='rejected')return invalid();
    bySlot.set(row.slot,row.status);
    refs.add(row.ref);
  }
  const prefix:R2ClockworkTerminalStep[]=[];
  for(const step of R2_CLOCKWORK_TERMINAL_STEPS){
    const blocks:Block[]=[];
    for(const slot of R2_CLOCKWORK_TERMINAL_WORK[step].needs){
      const s=bySlot.get(slot);
      const reason=uninstalled(slot)?'required-source-not-selected':
        s==='pending-readback'?'unresolved-original':s==='rejected'?'known-rejected':
        s==='not-read'?'not-read':s!=='resolved-native'?'confirmed-absent':null;
      if(reason)blocks.push(Object.freeze({slot,reason}));
    }
    if(blocks.length)return Object.freeze({status:'author-review-only' as const,resolvedPrefix:Object.freeze(prefix),
      next:step,blocks:Object.freeze(blocks)});
    prefix.push(step);
  }
  return Object.freeze({status:'author-review-only' as const,resolvedPrefix:Object.freeze(prefix),next:null,blocks:Object.freeze([])});
}

/** Unmounted author-review API for the existing Clockwork branch. The
 * production card table consumes the same authored work rows below; this
 * separate read-only review has no current native adopter or settlement path.
 * A future trusted source reader must establish every actual fact boundary
 * before any stage is even reviewable, and the two source gates remain held.
 */
export const R2_CLOCKWORK_TERMINAL_AUTHOR_REVIEW = Object.freeze({
  status:'author-only' as const,
  centralProposal:R2_CLOCKWORK_CENTRAL_AMENDMENT_PROPOSAL,
  requirements,
  steps:R2_CLOCKWORK_TERMINAL_STEPS,
  review:reviewR2ClockworkTerminal,
});

function clockwork(step:R2ClockworkTerminalStep):WorkScene {
  const row=R2_CLOCKWORK_TERMINAL_WORK[step];
  return work('clockwork-archive',row.sourceStatus,row.speaker,...row.copy);
}

/** Precisely the existing fixed keys, no extra task IDs or direct proof API. */
export const R2_CAMPAIGN_NATIVE_WORK=Object.freeze({
  "empty-bucket":work("dawn-town","partial-original","阿岭",
    "分别站在喷泉现有干脚、桶旁干脚，各取一次真正硬度/水线；到原公所本人选“桶漏／铃早”，没有实际水线则只能承认未看清。",
    "门内同一真实人的原现象两条独立记录＋原公所收到的本人答案；D0 已有桶观察与确认，不把它冒充第二个有效水面样本。",
    "喷泉取样与桶取样各自保留，只有本人公所实收才解锁可接的班次剧情；既不授任务物品也不修喷泉。",
    "阿岭：『你带回来的，是两条线。只带一条，我们还不能怪那只桶。』",
    "缺哪条回哪处；原场没有装真水尺时不能报这条已成。"),
  "first-shift":work("dawn-town","original-scoped","阿榫／鸽哨",
    "在原公所亲自选工坊或邮班；工坊在真 #502 按原材料与原订单实作，邮班在原邮站领同一封件并实际交桥头原收件席，未交可按原路退。",
    "原 D0 选班与原 #502 木工实作回读，或原封件托管、同真收件席提交/回读；本论文不把只站墙外当交邮。",
    "只关闭这一位的班次单，保留他已作工或已交件结果；两路线的后续关注点不同，旧托管不重发。",
    "鸽哨：『我收的是这同一封。还握在你手里时，别先画个勾。』",
    "工坊原材料不足去原台核料；邮包未签可退，已签或不明只查原订单。"),
  "first-return-bookmark":work("dawn-town","partial-original","灯穗／阿绘",
    "真走外圈原归灯，回指定原桥栏留本人折页；认清离镇路，到了溪湾后才写‘本人实到’。",
    "原 D0 灯观察、原栏折页持久；老正式跨 WEST 需真正本人旧 H/新 H 和真实到达，仅源候审，不能以有折页替代。",
    "先显示‘已收折页、尚未离镇’，真正达原溪湾才显示本人过界，不开别人的门。",
    "阿绘：『这一页替你认回家的方向，不替你迈过门。』",
    "找不了新脚，留在原镇；不消耗书签、不重写旧跨门。"),
  "read-dry-line":work("creek-bay","original-scoped","闸伯",
    "从原桥侧读干痕，再从另一处湿沟、断杆或枝流取真实第二样；沿干岸返回，在自己的记录中比对。",
    "原 C1 同访本人两地点不同原因的 native observe，实际当前水/硬物/真站位；公共已修的状态独立。",
    "写清原堵点症状，允许本人继续原路线选择，别人的工作不改变自己的两份样。",
    "闸伯：『桥背湿，是另一回事。你先认这两处，不用替全湾下结论。』",
    "一处没看到仅留缺这份；不换同地点或公共水位补。"),
  "prepare-a-route":work("creek-bay","original-scoped","青梗／鸽哨／闸伯",
    "选一项实际干活：原松石/纤取料并备导板；真邮收原 U 封件；或真看 H 原成人河狸、做本人两板一绳并在已有授权时原岸保留。",
    "原 C1 同人同访已接受路线＋真实备工（配方原采的材料 lot、原 J/U 托管或原 H 唯一用料）；未授权公共闸不允许替作者启动挂料。",
    "把唯一原请求与待用库存/托管标在自己的任务内；明确可退的仍可退，不代替真安装工作。",
    "青梗：『给你记这趟的板，不给你先算开过闸。』",
    "无授权可做合法备料，未用原单可按原口退，无法确证时不重扣。"),
  "make-flow":work("creek-bay","original-scoped","闸伯",
    "只有实际有权者分别实装 D1 板、在真实 U 实开 D2 原请求或原 H 确证 D3 本人第一次真水；在合法干脚检对下游与巢侧。",
    "各原真实 SQL 根、原用料/托管或当前保护的河狸、同本人的已有真 FLV/outbox 和来源；公共最低水只作事实，未授权手机不能直接开。",
    "个人页只看见本人做的那一件；宅/邮服务是否真正恢复另用公开当前事实，不由个人勾选写回公共表。",
    "闸伯：『听到水声先别回去。确认下游实际接到了，巢边也平安。』",
    "原工作已成但章读未知，核对同号；无权者只看或沿干路退，不空写“已开”。"),
  "return-water-witness":work("creek-bay","original-scoped","鸽哨",
    "去原真实下游水尺及对应服务席，结合本人真实原工作再确认；自愿选择后续目标，不替他人领见证。",
    "原 C1 已发布本人 route/work ＋下游原候、独立真实 current water/source 与个人持久 witness；团队有单独方式但旁人公闸不是本人完成。",
    "本人的后续章可以引用真实已见证来源；原河原、风廊、夜窑各物理门仍独立核原权限和回撤。",
    "鸽哨：『把谁做了什么写清，就不必猜谁先到。』",
    "水况变就核原号与现工况；不因别人完成而删除该人的待做。"),
  "read-the-terraces":work("orchard-valley","original-scoped","禾子",
    "真实从 G 到 H/F 拿干/淹两张自己的原票，再分别到原 M/N 启动两次真实制动看独立负载，不读一个总转速。",
    "原 #845 G + H/F 样本与 M/N 同访同日各一真实试转，#940 可针对 G 前同值旧票每处真读一次；原 event 保存样本与双负载。",
    "写本人对两个磨轮不同状况的判断，后续只挑有合规原批的窗口；两侧真实试转不等于磨粉。",
    "禾子：『西轮那一声空，东轮那一声沉。是两种事。』",
    "先读后补 G 则回旧牌真重看；若本日已用旧票试过，按原规则下一日，不抹旧单。"),
  "stage-two-loads":work("orchard-valley","original-scoped","禾子／老浆",
    "在 J 本人拿自己确有的原五粒，通过原在岗分签分西两、东两、留种一，走两处原高岸送位，核哪包还没进磨。",
    "原 #775 同真本人当前五粒真实 lot、在岗与真原 J，独立 #845 只可写确认本访分签；#941 可保正常在岗路；已合 #943 禾子旁白只消费同本人当次真实新票。",
    "两袋保管位置与留种状态可续，已经真实用的一袋不能从重新入区补领，留种不进入两个原扣料分支。",
    "禾子：『这是你的分签；留种那格不算任何一台的进料。』",
    "原包证据不够回原台核各批；不把背包总数、对白或队友五粒当自己的原批。"),
  "first-mill-load":work("orchard-valley","separate-originals","老浆／渡工",
    "在原 M/N 亲手各交自己分好的两份，确认各真出一粉；如实际有另行批准的原 K 作业，走真高岸把本人的同批双秤交托。",
    "原 #786 真同访 M/N 两张扣二出一且连续 bag hash；#845 只登记两真磨，#807 真原K、#844 本地干封为不同选择，不能自动合成全章货谱。",
    "本人两磨实作只能按同访原单核查；只有现实选中、已确证 K 的原本地托管另记自己的货，不给船票、出渡或糖汐到货。",
    "渡工：『两张秤单是你的，账上仅记本地托管；船没在这栏。』",
    "有压坏/不明批查原 M/N 和 K，不再扣料；未设原K停在两磨，不假结章。"),
  "hear-two-sides":work("crimson-windpass","partial-original","竹哨",
    "竹棚实读后，亲自跑低台桥工、高台汤屋两处，改变站位核两种旗形及各自时点；可用凸纹或文字，不能靠有声。",
    "已独立窄批的原 W0/W1 原16干步与一原#516读回只算开头；两实台独立相位真读的持久 producer 未正式接，Atlas练习暂停而不做正式凭据。",
    "只有两份真相位经本人核收，个人记事才能分别说发生什么；仍不进隔离汤屋。",
    "竹哨：『两面旗留原形，听不清就摸记号。别让一面替另一面说话。』",
    "只到竹棚可退回原 W0，不贴另一个值台的章；真二台未开放时停这段。"),
  "return-the-echo":work("crimson-windpass","writer-missing","绯衣",
    "两选一：亲自在原两侧实校风标后分别 recheck；或拿两张合法当班纸，逐台由原当值者签自己这批，允许原外梯撤回。",
    "需本人授权时本次真实双操作/双签的独立交接行与各自不同席；旧狐狸挑战与只听信号无此作者凭据、不得假验。",
    "保留已经确证的一侧，另半留缺；两条原证都到后才可在自己的班单上写‘已回送’，未改公钟。",
    "绯衣：『桥上的我收到了。汤屋那张还要汤屋自己答。』",
    "岗位不真或落点异常按原外梯撤，不从低台替高台签。"),
  "split-shift":work("crimson-windpass","writer-missing","绯衣",
    "持本人两个不同班次的当代原单去 W8，将两台真实有效异相窗口分别送存；班时错过就用原规定的分时手续。",
    "需要当班窗口各自原写者和实际 W8 收件，两席来源异相，未持久；仅听两声旧铃、坐标或统一热补丁不够。",
    "本人得到可核的异相班次册，供后续云缆自己再实发/实收引用，不开缆线。",
    "绯衣：『给两边各留一格，别赶着把时间对成一样。』",
    "两张只认同号实际版本，变化则复核未完的时段，不重做已经确证的签。"),
  "mark-the-lit-ring":work("night-kiln","partial-original","萤叔",
    "在浅台核本人的灯具托管，沿安全环亲测 K3 实际断灯和 K4 真风片方向；可用原空手合法读的变体。",
    "#831实际是另选热源/活塞/怪物专库，不是本人的借灯与巡环账；原灰盒真实位置与单点可参，但需同人两个独立原读和实拿/实退。",
    "自己的巡灯记录区分断灯、通风与保管，知道哪些浅井路能正常退，不开深层。",
    "萤叔：『有风的地方，灯未必亮。各写各的，灯也要按自己的条还。』",
    "不明照明时沿真实浅井梯退出，旧K9或 Atlas练杆不充这本巡环。"),
  "run-a-safe-shift":work("night-kiln","separate-originals","铁生",
    "按真实授权挑原活塞校风、原灯带维护或原合规空车试行；手做一项并回真实验收席读实际通风/照明/车次并签自己。",
    "已批准 #831 只确实有独立专库 native 热源与活塞，无通用交通/章账；接正式写者须明确选域、同原本次真实 actuator + 后效，空车单独许可。",
    "写自己修过哪一项并把可交班条件交给下一岗；不许用击倒守卫代实际通风或开真实运输。",
    "铁生：『空车也能工作，但真走完、真回过才写这一班。』",
    "选择的设施不明就待核或安全撤，设备失败用原只读状态不重复投入。"),
  "shift-manual":work("night-kiln","writer-missing","铁生",
    "回 K6/K7 原册台亲拆手册与签联两份，先核协商条目再从另一保管点找实际接班签，最后说明所见，不把事故归罪写死。",
    "需同人原原册版本与独立工程签收两份真物理来源及当访核场。旧作者页/预览只供文字和位置，不是本人的已提交原证。",
    "两份原出处成为自己将来回页对照材料；曾见档案不等于公共原令或想象证词。",
    "铁生：『‘请商量’写在这页，‘已接到’在另一联。都不能替后来人猜。』",
    "缺独立签副只存已看的原册，留另一栏空；不能靠缺岗旁白开档。"),
  "read-high-bank":work("salt-tide-strait","separate-originals","沙沙",
    "独立真读低槽水况和高岸撤退标，实沿干安全高岸回原公示；不要求涉水、不能靠漂浮涂色判断。",
    "#856 实际 T3/T4 新专库可现场调流/中断器及守卫，不能借这许可当正式港。固定章还须本人同访两种样本及高岸实际返脚的一笔来源。",
    "记住本人的低槽高岸观察，选择下次回高岸；当前潮汐未授权时不打开放低滩的开关。",
    "沙沙：『慢两步没关系，哪边能回头就先认哪边。』",
    "海况变时在高岸重读，不画开泊位，别人的水尺读数仍只是公示。"),
  "answer-the-beacon":work("salt-tide-strait","writer-missing","驼铃",
    "按本人授权原工单实际点动灯器或在原两站送已保管部件，陆端发试信，在岛端真收再回核。两站不同来源，实发和实收可分时。",
    "需同原本人当代 testOrder、真实 T5 发/T7 收两条不同 origin 与原站是否接受；已合 T3/T4 照旧，不将当前反光/单灯代当代回声。",
    "保存尚未回信的待收阶段，真实对岸承认以后才标自己的现场联调有回声；不产航务票。",
    "驼铃：『刚那下是我发。去找对岸那下，别把自己的旗当收到。』",
    "超时沿原高岸返回并核同试号，已托管件不复制，缺许可不能制造信。"),
  "beacon-record":work("salt-tide-strait","writer-missing","海叔",
    "同试发实际完成后，身到两套原档，分别查陆岬发出簿和岛塔巡哨联。回 T2 原牌，书写‘看见／未准回’的区分。",
    "需同本人真试号、独立陆簿 (63,20) 与岛联 (87,37) 原出处及同轮、本人归 T2 核存；旧隔离案页仅预览，原样留空才严格。",
    "给自己的回页案提供不同来源的待验证事实；不改旧档，不补中央命令，不推断未回应者。",
    "海叔：『写看见，便写看见；没有准许答的那页，不替他们答。』",
    "缺哪联就在本人档保留那一栏空；当前章不因邻人已归档而跳过。"),
  "compare-cold-routes":work("sugar-tide-shoal","writer-missing","可可",
    "亲自从派工台走到低沟看真实水线，再到另一个干线退流口对照同工况；踏自己有实地可退的冷巷。",
    "原低沟隔离只给一尺；正式独立退流口真实量和安全陆退的同本人证尚待写者。两次复述同一尺或仅看#516都不计。",
    "给本人明确哪条试走会沾湿、哪条可以撤，不代替货验，未得合规批也可先做地方段。",
    "可可：『箱底那圈水印，比盖上写的“干”管用。』",
    "水变先停独立读数上报，只沿已核能回头的一段。"),
  "secure-a-load":work("sugar-tide-shoal","writer-missing","糖霜",
    "合法原批已实际到指定工位才可在原炉 #508 两份原粉实烤，或在指定地方试箱做真实同号护送/原秤复称；在实际阴棚或南干岸验签。",
    "需糖汐真炉/试箱本人 current dry station、同批保管/温湿、确切 template 投入产出、实际干签和检查；已合普通姜饼#923是另一炉，不能覆盖。",
    "自己的本地批可按实况标干/待隔离，乡里供饭环节尚待真实收件；不把演练、背包或炉旁图当正式入袋。",
    "糖霜：『先把封口护住。湿了就回检查处，不用给箱换个名字。』",
    "原批无根或真异常时停炉留档，从实际可走路退出，不用另一个同数量批填账。"),
  "preserved-delivery":work("sugar-tide-shoal","transport-gated","可可",
    "本人按持有的同一河原实磨批在真获准运送后达到原(73,33)干脚，由授权当班席实收复秤，确认温湿和本地仓入。",
    "必须河原原 J/M/N/K 托管、实际批准装卸和同一原批到岸、干签温湿与唯一同原仓提交成功；K局部交托/糖游客不能当到货。",
    "本人保留原真正收条，只是这批确实到了晚班；双岸实际运输另由授许可的原机制，不因游戏页放行。",
    "可可：『袋号、秤记、封口都对。这张才叫收到。』",
    "未获运输或装卸时听原台退回提示，不借自助投影。结果未知只查秤单。"),
  "find-two-docks":work("cloud-cable-isles","partial-original","云帆／岚维",
    "到迎风、背风原#516 两套原真实旗形，亲自走避风干线到#522回撤标，分别写两处读数与实走。",
    "原地理与真退脚已可核，当前公开入场/真实同人持久受理未接；暂停 Atlas 的视线练习是本地替代而非双码头＋实撤正式章。",
    "本人原手记知道两个站和安全退标，不宣称实际停过靠、载过物或到了岛外。",
    "云帆：『旗尖对风，方锚背风。回头的路也不一样。』",
    "漏哪牌就补哪处，原路已湿就止，不许跳云。"),
  "pass-a-real-load":work("cloud-cable-isles","transport-gated","云帆",
    "拿合法托管的唯一真工作信，沿真实已许可缆或保底桥，到对方原席真实停靠/靠足，交出本人原件并收对端的实签。",
    "需正主保管、原站出库、同件实际承载/步行交到原合法席、独立真实接票；预览路单、训练空箱和未批跨岛不计。",
    "个人单显示谁实际保管及是否真正签收，允许续做而不复制这封信。",
    "云帆：『我只等那封有出处、有人收的信，不等一个写出去的数字。』",
    "没合适窗口就在有合法安全回路的站内核旧件，别制造第二封。"),
  "two-station-relay":work("cloud-cable-isles","writer-missing","云帆",
    "在两个不同原本地时窗分别实际试发、等待、回签，两岸可分时完成；核候收落点和风廊自己确有的异相班单。",
    "需要同当代请求独立发与接两站真实时窗、实际 relay 后效；风廊分相册同人指向，不能只用真路线或单台一闪。",
    "个人得到能追溯的异相回信事实供回页联调，不把两台钟设置成相同时刻也不开放公共工程。",
    "云帆：『这边先下班没关系，对岸还是真的收到了。』",
    "风/工况不合走已许可保底线，未见真回执先恢复待收状态。"),
  "open-a-case":clockwork("open-a-case"),
  "compare-independent-records":clockwork("compare-independent-records"),
  "coordinate-three-lines":clockwork("coordinate-three-lines"),
  "leave-the-clock-to-the-islands":clockwork("leave-the-clock-to-the-islands"),
} satisfies Record<CampaignStep,WorkScene>);
