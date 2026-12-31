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

// Separate new author choice. The supplied fictional documents expressly
// name a common administrative event; neither the old local sheets nor the
// central proposal make that historical fact true in the shipped game.
// No installed archive identity, date, body, role, source read or permission.
const R2_CLOCKWORK_INCIDENT_RELATION_PROPOSAL=Object.freeze({
  status:'author-proposal-only',
  selection:'unselected',
  title:'同一总报回件格的两份地方拒收原页',
  selectionBoundary:'拟保留原同日、同事件要求；先由作者明确选定这组新史料。原既有页及中央规则拟页没有给出本案关系，不以旧日名推出本拟案。另需中央原件实际选定。',
  proposedCommonHeader:Object.freeze({
    causalCaseId:'FEST-01-FINAL-REPLY-WINDOW-01',
    originalArchiveDayId:'FEST-01-FINAL-DAY-01',
    dayLabel:'同一旧届节庆末轮、总报册所记同一日号（不是各地同一个时刻）',
    receivingWindowId:'FEST-01-FINAL-MORNING-01',
    rejectionRule:'CENTRAL-MORNING-SLOT-CLOSED',
    amendmentSource:'clockwork-central/dispatch-window-amendment@1',
    amendmentVolumeEdition:1,
    amendmentPageRevision:1,
  }),
  // The two entries are separately written local originals. The common
  // header above is only the author relation index, not a third evidence page
  // or a holder from which the two local receipts can be manufactured.
  night:Object.freeze({
    status:'new-author-text-not-installed',
    source:'night-kiln-east-register/local-handoff-return-denial@1',
    volumeEdition:1,pageRevision:1,
    title:'东站交班回条退件登记原簿',
    historicalWriter:'夜窑东站当班回条登记席（拟历史职责，不是新 NPC）',
    custody:'夜窑东站旧回条簿保管处（拟独立留原，不是旧手册或原接班签的复印件）',
    oldLocalReference:Object.freeze({
      manualSource:'old-roster-office',
      manualVersion:'coordinated-shift@1',
      handoffSource:'posted-archive-desk',
      handoffConfirmsManualVersion:'coordinated-shift@1',
      handoffExcerpt:'同日井口与浅廊先后接班。复核章：先有人返回，再交下一班。',
    }),
    header:Object.freeze({
      caseId:'FEST-01-FINAL-REPLY-WINDOW-01',originalArchiveDayId:'FEST-01-FINAL-DAY-01',
      windowId:'FEST-01-FINAL-MORNING-01',appliedAmendment:'clockwork-central/dispatch-window-amendment@1',
      appliedVolumeEdition:1,appliedPageRevision:1,
    }),
    localRequestId:'K7-LOCAL-HANDOFF-REPORT-01',
    localRejectionId:'K7-LOCAL-RETURN-REJECTION-01',
    localRejectionRule:'CENTRAL-MORNING-SLOT-CLOSED',
    text:[
      '总报回件格案 FEST-01-FINAL-REPLY-WINDOW-01，总报册日号 FEST-01-FINAL-DAY-01。',
      '井口上一班回铃，浅廊下一班随后接班，地方签联已确认；核原接班签副 posted-archive-desk 所确认的手册版本 coordinated-shift@1。',
      '东站在地方交班完成后才送自己的回条，原单 K7-LOCAL-HANDOFF-REPORT-01；原退件登记 K7-LOCAL-RETURN-REJECTION-01，中央该轮只收中枢清晨格 FEST-01-FINAL-MORNING-01。',
      '回示依据总报轮值补令 clockwork-central/dispatch-window-amendment@1 原令卷一版、本页修订一，晨格已闭（CENTRAL-MORNING-SLOT-CLOSED），未收入总册，待另册核补。',
      '本地回站和接班仍照原签为真；退的是准时格之外的总报回条，不是说上一班无人返回。未见岛塔回窗簿，不能代岛塔登记。',
    ].join('\n'),
    evidenceLimit:'拟证本地已有正常先归后交班，完成后原回条被中央同一事件的晨格限制拒收；不写井下伤亡、灯损成因、签发者身份或谁故意隐瞒。',
    placementProposal:Object.freeze({
      status:'candidate-empty-author-foot-only',
      checkedAgainst:'night-kiln-shift-story@1',
      candidateCabinetCell:Object.freeze([74,39] as const),
      candidateReadCell:Object.freeze([75,39] as const),
      dryReturn:'作者图 K7 东站北廊 (75,39)→(75,23)→K6 档案心 (69,23)，22 格边，原路退；与现有选定夜窑 K6 冷档权限分开。',
      geometryBoundary:'K7 原 5×5 干台及东回道：拟柜离开 x75 中线，不覆盖 (76,42) 原牌或三处东箱位。旧页仍在 K6；不安装柜、授权岗位、运输、旧案借物、热风或出门。真实独立柜、来向、身体、可退干脚和当前站务仍另核。',
    }),
  }),
  salt:Object.freeze({
    status:'new-author-text-not-installed',
    source:'salt-island-window-register/local-reply-permit-denial@1',
    volumeEdition:1,pageRevision:1,
    title:'岛塔回窗准答拒签原记',
    historicalWriter:'岛塔当班回窗申请登记席（拟历史职责，不是新 NPC）',
    custody:'港湾独立寄存的岛塔回窗原簿（拟原件，不是港湾箱件交接牌、T7 巡哨抄联或 T5 发簿）',
    oldLocalReference:Object.freeze({
      islandSource:'old-island-duty-counterfoil',
      islandVersion:'salt-island-counterfoil@1',
      dayWithinSalt:'节庆最后一轮',
      islandExcerpt:'岛塔巡哨抄联：已看见圆环哨，旧回窗牌未允许应答。三角回令没有发送。',
    }),
    header:Object.freeze({
      caseId:'FEST-01-FINAL-REPLY-WINDOW-01',originalArchiveDayId:'FEST-01-FINAL-DAY-01',
      windowId:'FEST-01-FINAL-MORNING-01',appliedAmendment:'clockwork-central/dispatch-window-amendment@1',
      appliedVolumeEdition:1,appliedPageRevision:1,
    }),
    localRequestId:'T7-LOCAL-REPLY-PERMIT-01',
    localRejectionId:'T7-LOCAL-WINDOW-REFUSAL-01',
    localRejectionRule:'CENTRAL-MORNING-SLOT-CLOSED',
    text:[
      '岛塔回窗席当班申请原页。总报回件格案 FEST-01-FINAL-REPLY-WINDOW-01，总报册日号 FEST-01-FINAL-DAY-01。',
      '本台已见陆端圆环哨，照本台巡哨原联 old-island-duty-counterfoil／salt-island-counterfoil@1 的所见登记；本地题记仍是「节庆最后一轮」。',
      '本台另申请自己的准答窗，原单 T7-LOCAL-REPLY-PERMIT-01；拒签原记 T7-LOCAL-WINDOW-REFUSAL-01，按总报轮值补令 clockwork-central/dispatch-window-amendment@1 原令卷一版、本页修订一，窗口 FEST-01-FINAL-MORNING-01 晨格已闭（CENTRAL-MORNING-SLOT-CLOSED），本轮不准回哨。',
      '本台确实见哨但没获准答，三角回令未发送。此页是本台的申请与拒签，不替陆端记“确收回哨”，也不替井口记人是否已归。',
    ].join('\n'),
    evidenceLimit:'拟证岛塔的独立准答拒签属于同一总报回件格案和同一晨格限制；不把夜窑交班回条记作岛塔申请，或声称任何现代灯塔信号已经工作。',
    placementProposal:Object.freeze({
      status:'candidate-empty-author-foot-only',
      checkedAgainst:'salt-tide-strait-beacon-story@1',
      candidateCabinetCell:Object.freeze([71,33] as const),
      candidateReadCell:Object.freeze([72,33] as const),
      dryReturn:'原 T7 (88,38) 走石检道 (88,42)→(73,42)→T6 (73,35)→(73,33)→(72,33)，29 格边；沿同一当前确认干脚退回，再按原许可高岸回 T2。',
      geometryBoundary:'T6 港湾原 5×5 干台，拟柜 (71,33) 不在 x73 中线，不占 (72,36) 原封签牌，亦不占 T5/T7 原页、拨盘和水槽；不等潮、不增渡运或 T10 通行。实际寄存身份、真原柜、受理脚及权限待选。',
    }),
  }),
  proposedRelation:'若两部不同来源、保管、原单和拒件的实际原簿均按本拟文选择并真实读回，且确核同一登记日号、具体回件格案、晨格号、已选中央原令版与实际回示限制，方能说明：这个行政回件格事件使夜窑的地方已完成回条未入中央总册，也使岛塔不能发出这次回应。它们仍是两种本地结果，不等于同一物理事故、同一时刻、灯损成因或某人过失。',
  choiceBoundary:'两份新文是建议的独立原页对，不是两条既有回执、历史罪名或允许扩建的物件。可以保留原硬要求另选新关系原源；若要改成只比较地方独立事实和现代工作，须另作明确作者裁决，不由本提案改原章。',
});

const R2_CLOCKWORK_INCIDENT_MODERN_READ_PLAN=Object.freeze({
  status:'author-plan-only',
  title:'本人在同一案内取得并对读两份独立原页',
  sharedCase:Object.freeze({
    scope:'同一真实 worldSaveId/saveEpoch/actorId/caseId；案号、当前连接、实房实例、源图版、实际访次与实际刚体由真正受信读者核定，非字段自报。现有分立私档不凭同人或同名合成正式案；跨区同根实际来访与读取权限仍须另选。',
    readProof:'每份原页是一个实际原件实例和独立源/保管链、原册版、本人合法查看的原请求号与确认读据；当前访次/页面授权、原柜实例、站脚、干地、碰撞与 LOS、核原现岗和独立历史签发分别验。两次读取不得共用一张原回执。',
    chronology:'先有本人的确证开案，可跨各自真正批准访次读件，先后可分，不强制同时。以先前真正完成的本人原读事实核附同一当前案；不能靠他人读据、教学页、坐标、旧回忆或他房在场拼出新记录。',
  }),
  sequence:Object.freeze([
    Object.freeze({
      action:'open-and-select-own-case',
      site:'回页原前庭公示 (17,19) 与公厅 (16,20)；只有真正许可的前庭来路。',
      verify:'自己实际开案，先选北簿或南退信；不要求已结全部地方章。原台角色、本人案号与合法去回仍须真实 native 接线。',
    }),
    Object.freeze({
      action:'hold-existing-independent-originals',
      site:'本人原夜窑 K6 手册/签副、潮盐 T5/T7 两原联、回页原北簿和南条，按各自真实现版和原站核。',
      verify:'各分栏保原本人已做事实；夜窑本地规则、潮盐同地方轮次、两个回页旧页各有其来源。地方原工作与历史事实分开，这些本身不能证明新案同日同因。',
    }),
    Object.freeze({
      action:'read-actually-selected-central-rule',
      site:'回页另拟北廊中央柜，候选格 (31,9)／读脚 (31,10) 当前未装，另选实际布置和现代核原席。',
      verify:'中央页获批且真正实例、实际原柜/册版与合法本人原读俱齐才对照实际前条与改条；同页签联不算第三原来源，中央规则不代两地方同事件。',
    }),
    Object.freeze({
      action:'read-new-night-local-original',
      site:'前述夜窑新拟东站原簿及候选脚；房、柜、合法当值和本人独立权限各须另选。',
      verify:'本人读实际原页和实际独立保管证、版本、事件/日号/原单/原退件及旧本地签副关联，提交本人同案一条真正读据；原 K6 签副不是这份新页。可沿当前真退路先回。',
    }),
    Object.freeze({
      action:'read-new-salt-local-original',
      site:'前述潮盐新拟港湾寄存原簿及候选脚；不以 T6 原交接牌或 T7 巡哨联冒充，不开潮窗。',
      verify:'本人读实际独立岛塔申请/拒签原件、相同事件及日号证、原版/申请/拒件并核自己原 T7 巡哨原联；另一真正独立读据归同案，不改原拨盘、货运或两沿回哨。',
    }),
    Object.freeze({
      action:'compare-originals-at-own-case',
      site:'真正经原许可返回本人同案受理席，亲自核对两新实际原件、已核中央原页及本人的独立旧案源。',
      verify:'核两部原件分别来源、保管和读据、原单/拒件均不同，共同具体回件格案与登记日号、窗口、改令版及两独立原回示均确证；不是只对照日期字面，不用作者拟文直接产出读回签或案证。',
    }),
  ] as const),
  proposedComparison:Object.freeze({
    prompt:'这两份原报告各做了什么，怎样才认得出是同一回件格案？',
    choices:Object.freeze([
      Object.freeze({id:'same-dated-window-case-by-independent-originals',label:'两部原页各自真实拒件、同总报案号/登记日号与窗口版；后果仍分开。'}),
      Object.freeze({id:'same-festival-words-alone',label:'两份记着节庆最后一轮，所以一定是同一事件。'}),
      Object.freeze({id:'same-physical-accident-or-person-to-blame',label:'夜窑与岛塔必同时坏了，肯定是同一个人做的。'}),
    ] as const),
    proposedAccept:'same-dated-window-case-by-independent-originals',
    authorityBoundary:'这是候选本人作答案式，不是目前真实任务或选择 API。即使手选正确标签，仍须真实同案全部来源和权威核案独立收据；两处源选择尚未完成不能签第三关系。',
  }),
  whileMissing:'缺源、版次不合、同日或具体关系不明、拒绝查阅或提交未知，只保已确证本人原案和前条原证，不补签；查实际原请求，沿当前真可撤干脚退出。不因另一人的案源、公用设施或当前灯亮而改历史；不开门、造柜、补工、发奖或代别人写。',
  afterRelation:'即使将来本关系真实得到确认，也仅给三因果线的历史 leg；必须另外核本人实际同原批供给与异相真实回信、真实合法现代联调/地方控制及本人真归镇。用拟原页不代任何实际作业或首奖。',
});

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
    '供给认同一原批实收，维护批须首批确败且已处置并有新批全链；异相认 W4/W5 各自有效班签、W8 和同号 A/B/A 各实发接；事故须两独立原版实际同日、同具体回件格案及规则限定；《'+R2_CLOCKWORK_INCIDENT_RELATION_PROPOSAL.night.title+'》和《'+R2_CLOCKWORK_INCIDENT_RELATION_PROPOSAL.salt.title+'》仍是独立新拟原页，须作者明确选定后真装、本人亲读并核案。不以中央规则页、同名日期或本拟文补齐。一次真工况、同号回执、当前资格与安全退路另核。',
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
  incidentProposal:R2_CLOCKWORK_INCIDENT_RELATION_PROPOSAL,
  incidentReadPlan:R2_CLOCKWORK_INCIDENT_MODERN_READ_PLAN,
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
    "本人原受理、有当前真实准通的去返外路后，从 W1 竹棚原牌脚亲到 W4 下钟原脚 (52,42) 和 W5 上钟原脚 (58,20)，在各自原台分别认旗形、字与独立当站实况；先后可换，不用听铃或进入 W2 室内。",
    "同档同代同选版、本人原受理下，分别记录本人两处实地原读、读取时实际在岗的独立真实岗位和各自真实站况，至少一项须本人现场实作。W4 原 #516 (53,41) 双尖与 W5 原 #516 (59,19) 三圆是教学牌字；不能拿旧 W0/W1 仅原16干步、一块原牌与热态返脚、W3 返路牌、同伴或重复教学读对成两站。真实双站及生产持久写者仍未接，不从牌形得当前班窗。",
    "待两处本人实据俱证，个人记事才分清两站；此双读不是下一步实际班单的核验，也不称已另核有效异相签时、入汤屋或得新权限。",
    "竹哨：『两面旗留原形，听不清就摸记号。别让一面替另一面说话。』",
    "保留已证的一处，变化时核当前，缺哪站就依法补哪站；未接真实岗位仅可认路撤回。W4 可沿 W2 外台退 W1，W5 可沿 W3 原外梯、W2 外台退 W1，均按当前实况核路；原 W0/W1 私批另按原干脚撤，不由此开放 W2、W4、W5 或班单。"),
  "return-the-echo":work("crimson-windpass","writer-missing","绯衣",
    "W1 实际受理本人本趟有权办的同一份两栏原班单后，亲自到 W4 与 W5 的实际当班席分别送收对应真签，或在另获准且已有真实原写者时，分别实校两台原风标并读真实前后反馈。先后可换；两端做完还须本人沿原安全外路真返 W1，由实际有权受理席核同一原单。",
    "同档同代同获准版、同一本人原受理：分别核独立真实席和已提交的对应两栏真签；校旗分支则须两处本人实际操作、各自原标真实前后及独立已提交本人回执。二者均须本人真返 W1 后实际有权者核同一原单的已提交证据；缺席、缺写者或同号出处不明就待核，不把看牌、旧借具、狐狸挑战、同伴、两张不同原班单或只到 W2 外台代本人完成。",
    "允许保留已经确证的一栏，另栏和 W1 核单各自待补；须两栏本人实据齐且 W1 实际核同单后，才记本人已回送。不更改公钟、不拿另一单填缺。",
    "绯衣：『两台那两栏都是你亲手办的，各有原回执。竹棚核的是同一张原单。别让两台硬打一拍。』",
    "只续确知未做的一栏或 W1 核单；已提交不重领、不重投、不重校，结果不明先查原号；确证未用原件仅可在实际原授权保管点退托。按当前可退的原外梯或外台返竹棚，岗位、落脚未知先止，不由 W1 文牌授新通行。"),
  "split-shift":work("crimson-windpass","writer-missing","绯衣",
    "承本人已核的同一原班单，从 W4、W5 各自获准真实值席按实际本地游戏时钟分别取得本人实签班记；两边可分时。同版正式 W8 已另获准、真去返路和原有权接信席确立后，本人才带两份有效真签亲到 W8 原脚核同一原出纳号。",
    "同档同代同获准版、本人同一原受理下，分别留实际独立值席、原班窗版本、签时原逻辑时刻及各自唯一签认号；每份在本窗签时有效且相位真正不同，并由同一正式图版本人的实际 W8 原脚与原有权接信席对本人同一原出纳号真实受理。保留其唯一原封；实际班窗、正式 W8 房版、写者和收件尚未接。W4/W5 异形牌名、旧铃、队友以及另版 W8 同坐标或隔离练习不代任何一份。",
    "未齐时逐栏只显示已证或待补；两份真签和 W8 真实核号俱证后，才为本人留异相册和唯一原封，确认两栏已收、工作信尚未发渡。云缆另有实际发与收才可引用，不开缆线、不授奖励或通行、不证旧事同日。",
    "绯衣：『给两边各留一格，别赶着把时间对成一样。』",
    "错过一窗保留已证，下一实际获准原工作窗或另有真实签认且证明异相的原维护作业只补缺栏；变化时核原号，未知不补签或重做。原 crimson-windpass-shift-study@1 的 W8 仍岩封；另版 crimson-windpass-w8-passage@1 的遮风绕肩与接信牌仅是作者几何。实际同版、授权席或核号缺失便依法从原外梯撤，不破封、发信或投渡。"),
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
    "空手亦可从已有真实准入的原来岸、原派工台 (20,30) 与低沟原牌 (30,34)/脚 (29,35) 先认路。仅在两套真实测点、仪表与原读权接成后，本人才分别到实际干脚实读两处独立水源，再回原派工核同工况；未接只认已核干路撤回，不称做了双测。",
    "同档同代、本人当前访次和同一获准图版下，分别留本人原受理、真干脚、独立真实水源和仪表、实际当次读回及同工况原证。旧低沟一次训练远读原水盘不抵双测。新拟糖汐作者图 sugar-tide-shoal-dual-gauge-author-study@1 给旧水盘样格 (54,30)、拟尺 (52,29)/脚 (52,30)，另拟北回水槽 (14,28)、拟尺 (16,27)/脚 (16,28)；260/180 是作者初填量，北岩挡样格直视，均未接现场仪表与实际源绑定、量读及持久写者。旧牌、同牌复读、别人的读、初填量或无实证的干地零值不算。",
    "两份本人独立真实同工况读据俱证才记双读；本地只核自己实际可走可撤的干线，不据读数直接猜货况，不需先有河原粮，也不作实运、原批或干签的证。",
    "可可：『箱底那圈水印，比盖上写的“干”管用。』",
    "保留已核原读，不明先待核；同工况未变只亲自补确知缺的一站，变化则保历史并分别复核当前两站。未接真实第二测点只沿此刻已确认可退的原合法来岸撤，不从旧湿沟或南服务岸另造返航，不补签。"),
  "secure-a-load":work("sugar-tide-shoal","writer-missing","糖霜",
    "只有经济已确证本人的同一河原原磨批或另已实际受理的合规维护批真实到糖汐原派工、本人接托后，才可在原 #508 (47,26)/干脚 (46,27) 实付同批 #163×2 烤成仍由原批托管的 #602×1，再按实际脚走一条已获准的真干线到原阴棚或南干岸验原签（北线经 (46,17) 到 (58,17)，南线经 (51,27)、(51,47) 到 (60,47)）；另经批准的导流保护须另外实作与核真出口。",
    "同档同代本人原受理、原封和同批真实保管，必须有原炉实付、同一托管原生扣发与出炉凭；同批实际走的真干线与对应有效原干签始终必需，原规则要求的复称及真实湿损、温况、有效窗各自独立实证。另获准导流时本人的该实作与真实出口反馈另须成对，不代原干签或实原批。阴棚 #513 (57,16)/脚 (58,17)、南干岸 #513 (61,48)/脚 (60,47) 只为原验签物，不证明实际屋顶、私仓、温窗或货况。本步正式原批实付和持久原生收条写者仍未接，本地试箱、通用背包同量和原 #923 普通姜饼炉都不替此炉。",
    "以实际真工序保护仍在本人原托管的这批，按实际货况保原有效干签或退隔离待核记录，不把本地保护当正式晚班实收、入包、发奖或另批准入。原收货规则仍要求首批确证失格且已真正处置后，才凭本人资格另交已受理的合规维护批；旧批原收条不可复作。先前当地四麦、两磨、原炉及本人北箱源码候选未选用，不能充正式到岸或仓储权。",
    "糖霜：『先把封口护住。湿了就回检查处，不用给箱换个名字。』",
    "结果不明先查同一原单、真实扣发与现保管，不重烤、重扣、重发、造干签或换等量批。真失格或湿损保原号在实际有权的隔离点处置复核；本人沿当下已核能走的原干路退出，不拿真原批试水，不由此取得运输。"),
  "preserved-delivery":work("sugar-tide-shoal","transport-gated","可可",
    "本人按持有的同一河原实磨批在真获准运送后达到原(73,33)干脚，由授权当班席实收复秤，确认温湿和本地仓入。",
    "必须河原原 J/M/N/K 托管、实际批准装卸和同一原批到岸、干签温湿与唯一同原仓提交成功；K局部交托/糖游客不能当到货。",
    "本人保留原真正收条，只是这批确实到了晚班；双岸实际运输另由授许可的原机制，不因游戏页放行。",
    "可可：『袋号、秤记、封口都对。这张才叫收到。』",
    "未获运输或装卸时听原台退回提示，不借自助投影。结果未知只查秤单。"),
  "find-two-docks":work("cloud-cable-isles","partial-original","云帆／岚维",
    "从本人实际获准的来路进同一获准原图，在迎风原干脚 (13,14) 读 #516 (13,13) 原字『扇旗箭头 · 迎风码头』，背风原干脚 (49,24) 读 #516 (49,23) 原字『石锚方框 · 背风码头』，先后可换。本人亲行当访已验南避风干路至 (34,29) 核 #522 (34,30) 原回撤标。读形、字皆可，不必借检具、飞行、先运物或先结风廊。",
    "同档同代同实际获准版、同一本人正式原受理；在各自获准真实访次核两个独立原牌、本人实际原身体与干脚、实走干线及亲至原回撤脚，原正式写者三项俱证才入个人记事。原 cloud-cable-isles-two-dock-study@1 seed753 地图只是几何，南路两码头经 (12,14)→(12,29)→(33,29)→(34,29)→(48,29)→(48,24) 为58格边（回撤标脚隔迎风38、背风20）；seed792 封存服务步道另版，坐标相同不借访问或事实。云帆／岚维仅该封存版作者导读卡，真实正式受理和写者尚缺。12-30 窄批原本人空检具借同具、双牌各亲读及手选核形、湾标、原迎风台签回另归同具和同档冷续作为独立待交接地方源码，不是本步正式读走或真班窗、信号及运输回执。同伴、Atlas 视线练习或坐标也不替。",
    "本人只在已核两牌和真退脚后留记事；与原空检具记录分开，不由回撤标推出实际灯态、天气、真实承载、停靠、到岛外或公共入口。",
    "云帆：『旗尖是迎风那张。』岚维：『方锚是背风那张。两张都是你亲眼认的，回头那段也是你自己走的。』",
    "只补未证的原牌/退脚，已证留原记录；走不通沿当前真干的已证原南路撤，北脊只有实际可达且可退、另获准才作替代，未知停在当前安全脚不报可退。迎风固屏 (12,13) 与原地图北撤及鲸门仍封，不跳云、不拆岩，本正式步不重借或扣原地方检具。"),
  "pass-a-real-load":work("cloud-cable-isles","transport-gated","云帆／岚维",
    "若办本人已确证的风廊 W8 原号，须实际分别获准的装卸/交运、云缆合法到岸及同一封原信真到迎风站后，由实际有权迎风出纳核原件交本人；或独立按实际有权本地出纳受理合法地方工作信，不要求先结风廊、跨区交运或补 W8 缺件。本人接唯一原封与真托管，亲沿当访获准、已验原南干路从迎风干脚 (13,14) 步行至背风干脚 (49,24)；仅另获准的真缆/真桥等通道才用其相应实际承载和停靠/到脚，由背风独立实际有权收件席核同件后收下。",
    "同档同代同获准版、同一本人正式原受理，记录真实来向、唯一原出纳号及原件号/封内容、迎风原席实际出库与本人合法承托、所选真路线的本人原身体实走/实到、背风另一实际有权席的原件真交接及已提交原收条，实际保管转归与收条同号俱证才记。两个地卡只是导读拟岗，真实出纳/收件席、原件、保管点与持久写者仍缺；transport-gated 只约束 W8、真缆与跨区等实际运输分支，不授运输或阻断地方本人的合法独立工作。原窄批空检具无真实物料、教学拨样、未批跨岛、到站未交、台外放件、同型物件、他人代签都不计。",
    "本人原号分明显示是否实际出库、本人原托管待收、背风已经实收及原件实际转归保管点。只有背风真实独立原收条经核才记本步，原信交后不再留本人第二件；地方工作不替原 W8 物证，不当下一步真回签。",
    "岚维：『真收下的是这封原信。这张收条写谁收、收哪封，不能由来时的人自己填上。』",
    "未交可沿当前真干且获准的原南路退安全站；原件依实际原权保管，退人不当退件。失联按同号查最后真实原保管及已提交收条，未知先待核；确有原授权留托方可取回同件，确证未交且原件已实际回托才能撤原单，已提交不重领、不重投、不补签或造第二封。"),
  "two-station-relay":work("cloud-cable-isles","writer-missing","岚维／云帆",
    "承本人的 pass-a-real-load 真原件及背风实际实收，不重新领原信。背风实际有权接件席在其真实有效本地游戏时窗对同原件号及收件号制作并交本人唯一对应原回签（原信已交实际收件点，后续按真实原保管记录核原件；回签是独立对应的真答）。本人按已验原南干路经原回撤脚亲返迎风，由另一实际有效本地窗口的原有权收答席核同号真回签、实收。两端可以分时，先后真实办完，不要求同一时刻或两名真人同时在线。",
    "同档同代同获准版、同一本人正式原受理下，分别核原信迎风实际出发/背风真收、背风真实独立答签/迎风真回收四处的原提交事实、独立真实有权席、原件/收件/回签唯一号及实际保管、本人真站脚和原线路，记各自实际窗口版本、有效原本地逻辑签时且两端真正异相；答签确指同一原收件，不借旧练习纸钟、导读卡拟窗420–690/870–1140、坐标、单灯一闪或同伴代填。实际双有权岗位、真班窗、真收答和持久写者仍缺。原 #1264 空检具地方链与旧 Wind–Cloud 内存 teaching docket/reply 皆独立，不证明正式真实收答。",
    "本人只得地方真回信的独立可查事实；给回页的 local-time-handoff 始终另须同一本人确证的 split-shift 唯一原封与真实完成 two-station-relay 的同号原回签，两项俱证。该回签还须确切关联此原封的实际合法往返与到件来向：用同一次实际合法往返、真到件的原回条；或限本人另获准并真实完成的合法维护回条能核接同一实际到件来向。维护只补这层关联，不代两固定步。没风廊原来向仍保地方本人已证、不填班次案，不能拼两份无关旧签，不设置两台相同时间、不给既有公共工程或交通新权，也不证旧事同日/中央因果。",
    "云帆：『这边先下班没关系。背风那班真答了，迎风这班也真收了同号回签。至于来向，没核清的那格先留空。』",
    "逐段同号恢复已发待收、实收待答、已答待回、已实收及两件各自真实保管；结果不明只待核，已提交只读，错过窗只在下一实际有权班窗核异相后续缺段。仅当前真获准干路能退才退；确有真实留托方按原权取回同件，不重发/重签、不换单、不从真地方收答提前写回页联合案。"),
  "open-a-case":clockwork("open-a-case"),
  "compare-independent-records":clockwork("compare-independent-records"),
  "coordinate-three-lines":clockwork("coordinate-three-lines"),
  "leave-the-clock-to-the-islands":clockwork("leave-the-clock-to-the-islands"),
} satisfies Record<CampaignStep,WorkScene>);
