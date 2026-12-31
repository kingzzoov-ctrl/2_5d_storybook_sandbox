/** Standalone authored local resident content, not a native roster,
 * a mounted role, a quest condition, a fixture alteration, or a player route.
 * Keep exact map identity; equal coordinates on another edition are not it. */
import type { CampaignRegion,CampaignStep } from '../../../shared/content/r2_campaign_book.ts';

export const R2_REGIONAL_RESIDENT_LIFE_CONTENT='r2-regional-resident-life-author@1';
type Cell=readonly [number,number];
type Fixture=readonly [number,number,number];
type MinuteWindow=readonly [number,number];
type NativeClock='native-world'|'original-orchard-shift';
type Provenance='original-private-first-roster-only'|'original-seasonal-roster-only'|'author-geometry-only';
type Surface='grass'|'rock'|'gold-sand';
export type R2RegionalResidentPlan=Readonly<{
  role:string;person:string;name:string;job:string;
  home:Cell;post:Cell;listener:Cell;fixture:Fixture;
  clock:NativeClock;localMinutes:readonly MinuteWindow[];
  task:CampaignStep;
  opening:string;
  /** Only text for a future real recipient-owned original proof. Not a
   * flag, material outcome, quest write or automatic fallback line. */
  afterOwnProof:string;requiresOriginalProof:string;
}>;
const key=(v:string)=>/^[a-z][a-z0-9-]{0,95}$/.test(v);
const cell=(v:Cell):Cell=>{
  if(!v.every(x=>Number.isSafeInteger(x)&&x>=0))throw Error('Bad authored resident foot');
  return Object.freeze([v[0],v[1]] as const);
};
const distinct=(a:Cell,b:Cell)=>a[0]!==b[0]||a[1]!==b[1];
function card(role:string,person:string,name:string,job:string,home:Cell,post:Cell,listener:Cell,
    fixture:Fixture,localMinutes:readonly MinuteWindow[],clock:NativeClock,task:CampaignStep,
    opening:string,afterOwnProof:string,requiresOriginalProof:string):R2RegionalResidentPlan{
  if(!key(role)||!key(person)||!name||!job||!distinct(home,post)||!distinct(post,listener)||
      Math.hypot(post[0]-listener[0],post[1]-listener[1])>2.35||!opening||!afterOwnProof||!requiresOriginalProof||
      !Number.isSafeInteger(fixture[2])||fixture[2]<=0||
      (clock==='original-orchard-shift'?localMinutes.length!==0:localMinutes.length===0)||
      localMinutes.some(([a,b],i)=>!Number.isInteger(a)||!Number.isInteger(b)||a<0||a>=b||b>1440||
        (i>0&&a<localMinutes[i-1]![1])))throw Error('Bad authored R2 resident plan');
  cell([fixture[0],fixture[1]]);
  return Object.freeze({role,person,name,job,home:cell(home),post:cell(post),listener:cell(listener),
    fixture:Object.freeze([fixture[0],fixture[1],fixture[2]] as const),clock,
    localMinutes:Object.freeze(localMinutes.map(([a,b])=>Object.freeze([a,b] as const))),
    task,opening,afterOwnProof,requiresOriginalProof});
}
function area(region:CampaignRegion,mapVersion:string,authoredTerrainVersion:string,surface:Surface,provenance:Provenance,
    rows:readonly R2RegionalResidentPlan[]){
  if(new Set(rows.map(x=>x.role)).size!==rows.length)throw Error('Duplicate regional resident job');
  // One authored person can appear on two job cards (老浆 at both mills).
  // Keep identity/rest-foot/clock consistent; a rest foot is not housing.
  const sameAuthor=new Map<string,R2RegionalResidentPlan>();
  for(const cardRow of rows){
    const earlier=sameAuthor.get(cardRow.person);
    if(earlier===undefined)sameAuthor.set(cardRow.person,cardRow);
    else if(earlier.name!==cardRow.name||distinct(earlier.home,cardRow.home)||earlier.clock!==cardRow.clock)
      throw Error('Conflicting regional resident identity');
  }
  return Object.freeze({region,mapVersion,authoredTerrainVersion,surface,provenance,rows:Object.freeze([...rows])});
}

const programs=Object.freeze([
  {region:"dawn-town",mapVersion:"dawn-town-first-shift@1",load:()=>area("dawn-town","dawn-town-first-shift@1","dawn-town-first-shift@1","grass","original-private-first-roster-only",[
    card("dawn-council-guide","r2-dawn-town-aling","阿岭","公所带路人",
      [8,14],[10,12],[11,11],[12,11,516],[[360,600]],"native-world","empty-bucket",
      "空桶就在喷泉边。先自己看看湿线，回来再跟公所说。",
      "你的桶沿观察已记入本人的原页，按公所牌上下一步办。",
      "同访本人原桶观察及原公所受理；私四人首装没有访客"),
    card("dawn-woodwork-desk","r2-dawn-town-asun","阿榫","暖松坊木工",
      [8,7],[11,4],[10,4],[9,4,502],[[480,690],[840,1020]],"native-world","first-shift",
      "先在公所选木工班。没拿准板纹前，工台不领第二份料。",
      "你这笔原木班已经落成；有多少板，还是看本人当前的包。",
      "本人正式选班和原工位实际扣发；班表不替授权"),
    card("dawn-postal-monitor","r2-dawn-town-geshao","鸽哨","回声邮站交班人",
      [27,7],[26,6],[25,5],[26,4,516],[[420,660],[780,960]],"native-world","first-shift",
      "领单看东街的原牌。我说一句，不算把信交给你。",
      "你这张原交件回条已经记好。可从外街去看回程灯。",
      "本人同访原封笺与原外圈收件；不代领、交或退"),
    card("dawn-lamp-keeper","r2-dawn-town-dengsui","灯穗","东街归灯人",
      [27,18],[24,17],[25,16],[26,17,522],[[1080,1320]],"native-world","first-return-bookmark",
      "先在灯边看清楚，回西门再收折页。那盏灯不是捷径。",
      "你原页记着看过灯了。没拿折页的话，到西门自己的牌边。",
      "同访本人真归灯与原书签；不确认已离镇"),
  ])},
  {region:"creek-bay",mapVersion:"creek-bay-graybox@2",load:()=>area("creek-bay","creek-bay-graybox@2","creek-bay-graybox@2","grass","author-geometry-only",[
    card("workshop-guide","r2-creek-bay-qinggeng","青梗","溪湾工棚学徒",
      [29,17],[27,16],[28,16],[26,15,516],[[420,690],[780,990]],"native-world","prepare-a-route",
      "板、邮包、枝架各走自己的路。要做板，先核你的原工单。",
      "工棚只记你那批已准备的原板；没装到闸上，便还没出工。",
      "待批准的新成年，D1 本人同号 fit/材料已确证；不能复制晨曦阿榫"),
    card("upper-gate-lookout","r2-creek-bay-zhabo","闸伯","上闸观察员",
      [55,22],[56,22],[57,21],[58,23,516],[[540,750],[840,1080]],"native-world","make-flow",
      "先从干脚看闸标。封件收到了，不等于水已经下去了。",
      "你这次有原开闸记录；去下游再看一眼，别把我说的当成水尺读数。",
      "D2 原 U 同本人原件与真开闸；不是普通邮收或公共水权"),
  ])},
  {region:"orchard-valley",mapVersion:"orchard-valley-first-mill@1",load:()=>area("orchard-valley","orchard-valley-first-mill@1","orchard-valley-first-mill@1","grass","original-seasonal-roster-only",[
    card("orchard-grain-keeper","r2-orchard-hezi","禾子","农仓留种人",
      [18,12],[17,10],[18,10],[18,9,516],[],"original-orchard-shift","stage-two-loads",
      "留种袋先系个结，别跟给磨坊的放一处。",
      "这是你的原分签，留种袋量不算西、东两磨的进料。",
      "同访原 J 本人分签；不是公开谷仓发放"),
    card("west-mill-keeper","r2-orchard-laojiang","老浆","西磨值台",
      [10,10],[9,8],[10,8],[11,7,516],[],"original-orchard-shift","stage-two-loads",
      "这一轮看西秤，东边那一袋留给东磨。",
      "原西秤确记了一份粉；东秤须核你自己的另一份。",
      "同访本人原 M 实扣实出；不是另一磨或留种"),
    card("east-mill-keeper","r2-orchard-laojiang","老浆","东磨值台",
      [10,10],[25,6],[26,6],[27,5,516],[],"original-orchard-shift","stage-two-loads",
      "认清绳结再往送料口放。今天这一班在东秤。",
      "原东秤确记了一份粉；两张原秤单齐了才能问渡市交托。",
      "同一位老浆不能同时到双岗；按原两小时轮值；同访原 N 自己实扣实出"),
    card("ferry-receiver","r2-orchard-ferryman","渡工","渡市陆侧保管人",
      [34,12],[35,10],[34,10],[35,9,516],[],"original-orchard-shift","first-mill-load",
      "我只核两张原秤，不收你替别人带来的那张。",
      "你的原收条记的是两份粉本地交托，不是船票。",
      "同访原 K 本人原两粉本地托管；不称封存、货运、载客或返粉"),
  ])},
  {region:"crimson-windpass",mapVersion:"crimson-windpass-shift-study@1",load:()=>area("crimson-windpass","crimson-windpass-shift-study@1","crimson-windpass-shift-study@1","grass","author-geometry-only",[
    card("shelf-signal-attendant","r2-windpass-zhushao","竹哨","竹架读旗人",
      [20,44],[22,44],[22,43],[21,42,516],[[360,660]],"native-world","hear-two-sides",
      "先记好回去的路。若两台的路已准通、能安全走回，就到下钟看双尖，到上钟看三圆；听不到铃也能看旗形。",
      "下钟和上钟的原读与当时站况，你都亲自查到了。这两处读据不代班单的核验，别拿牌上的字当班签。",
      "W1 作者原牌与脚位只供引路。须本人原受理、同档同代同一获准版，在 W4 下钟与 W5 上钟分别确证本人实地原读、当前真实在岗与独立站况，至少一项须本人现场实作；同伴、重复读教学牌、铃声、W3 返路牌与 W0/W1 原练习均不抵两站实据。本卡拟班窗不是实际值班或真班单许可；实际席未接仅可依法认路撤回。"),
    card("bath-outer-shift-note","r2-windpass-feiyi","绯衣","外梯班单人",
      [37,39],[37,38],[38,38],[37,37,526],[[990,1260]],"native-world","return-the-echo",
      "走准通的外梯，别跨黑着的桥。两栏各找有权的当班席核；一边没接班，先把另一栏收好。",
      "竹棚核的是你本人这张原单，两台都是你亲手办的。接下来分别记各自的真班时，别抄成同一刻。",
      "W2 作者外台原浴牌只供引路；须本人已接受同一原班单，在各自有权的 W4、W5 实际席分别送收对应真签，或另获准在两处亲自实校原旗并获各自真实前后反馈及本人已提交回执。之后本人真返 W1，由实际有权受理席核同一原单。须同档同代同获准版，留已证一栏，未知查原号不代签、不重发；本卡拟班窗、旧练习签回、队友、只在 W2 或另一单均不抵。实际异相班窗及 W8 原号受理属后一步，未接不称已有；不授入屋、短桥、运输或新岗位。"),
  ])},
  {region:"night-kiln",mapVersion:"night-kiln-sealed-native-terrain@1",load:()=>area("night-kiln","night-kiln-sealed-native-terrain@1","night-kiln-maintenance-dry-shoulder-study@1","rock","author-geometry-only",[
    card("lamp-ring-attendant","r2-night-kiln-yingshu","萤叔","浅台灯廊领路人",
      [23,29],[24,28],[25,28],[24,27,516],[[1020,1320]],"native-world","mark-the-lit-ring",
      "浅台先看牌。哪段断灯、哪段有风，走两处再写。",
      "你这张原巡灯记只写见过的灯和风片；借灯另查保管。",
      "冻结 K2 原牌与真站读，不能发灯或借 #831 的热风权限"),
    card("manual-local-attendant","r2-night-kiln-tiesheng","铁生","排班局原册看守",
      [68,24],[68,23],[69,23],[67,22,516],[[420,690],[810,1020]],"native-world","shift-manual",
      "手册和接班签联分开看。先看谁写的，再看写哪一版。",
      "你的原册和签副各有出处；它们还不能替另一城讲当年的原因。",
      "原册与签副均为本人实际合法读，普通看牌不认档"),
  ])},
  {region:"salt-tide-strait",mapVersion:"salt-tide-strait-sealed-native-terrain@1",load:()=>area("salt-tide-strait","salt-tide-strait-sealed-native-terrain@1","salt-tide-strait-high-bank-maintenance-study@1","grass","author-geometry-only",[
    card("gauge-bank-attendant","r2-salt-tide-shasha","沙沙","高岸潮尺记录人",
      [33,47],[33,46],[32,46],[31,45,516],[[420,660],[840,1080]],"native-world","read-high-bank",
      "看水尺时，脚别下高岸。没看清就退两格，再读一遍。",
      "你的原水尺和到岸记录可查；这并没有把低滩打开。",
      "原 T3/T4 事实另按实际室版本核，不认封存地形为潮窗、泊位"),
    card("separate-logs-attendant","r2-salt-tide-haishu","海叔","邮站独立原联看守",
      [26,28],[26,27],[25,27],[24,26,516],[[480,690],[810,1020]],"native-world","beacon-record",
      "陆岬的发出和岛塔的巡哨是两页，空栏留空。",
      "两份是你本人原读的独立记录，别把没准答说成没收到。",
      "本人有效当代工单，两端原不同版与本地原归档；不发试信或开放航路"),
  ])},
  {region:"sugar-tide-shoal",mapVersion:"sugar-tide-shoal-sealed-native-terrain@1",load:()=>area("sugar-tide-shoal","sugar-tide-shoal-sealed-native-terrain@1","sugar-tide-shoal-cool-outer-walk-study@1","gold-sand","author-geometry-only",[
    card("cool-load-receiver","r2-sugar-tide-keke","可可","阴棚收货看秤人",
      [72,34],[72,33],[73,33],[74,34,516],[[810,1080]],"native-world","preserved-delivery",
      "没带粮也能沿准走的原来岸去派工认路；原低沟牌只供认路，旧训练也只有一次读，两处真水尺得分别看，未接实尺就认干路撤回。带粮来再把袋号念慢些，我只认你原来的秤记和封口。",
      "这一张原收条认的是你当时交进来的那一袋，不是仓里全部的粮。即使粮后来用完了，原收条也还是那张。",
      "本卡只属拟收货席及原 (73,33) 干脚/原 #516，不是派工或水尺岗位。须原收货访次同档同代本人、原接受版、实际许可装卸运送的唯一原批及真实同根保管，本人同批先前原炉实付出炉、对应有效原干签、货况温湿与有效期、实际有权当班收货席；本人原批真实入库、托管结清和本人原收条同一已提交，原条只读。另受理维护批仅在首批确证失格且已真正处置、本人有资格和该新批合法实链后可另交；不借旧收条、公仓总数、训练读水/练习收条、原 K 地方交托或作者拟图作正式实收。另版 sugar-tide-shoal-dual-gauge-author-study@1 两处测点仅作者拟图，真正仪表绑定与测量写者未接；本卡拟班窗不授在岗、仓、运输或新通行。"),
    card("oven-dry-lane-guide","r2-sugar-tide-tangshuang","糖霜","炉旁干路指路人",
      [45,28],[45,27],[46,27],[47,26,508],[[420,690],[960,1140]],"native-world","secure-a-load",
      "先核是哪一袋。这里只烤真正到派工、你已接托的那批粉。烤好后走一条真干路，查那条原路的干签；别拿这袋粮来探水。",
      "你这份吐司的炉单、亲走的干路和那条原干签都对上了。若另办导流，也只看它自己的实作和出口回读；干签不代晚班收条。",
      "同档同代本人原访次、获准版、原受理、同一河原原磨批或另已受理合规维护批均须经济确证真到派工、本人实际接托与原封保管；在本人真实原 #508 干脚 (46,27) 实付同批 #163×2 并在同原托管实出 #602×1，有原生扣发出炉凭。本人的同批实际获准真干线与对应有效原干签始终必需；原规则所需复称、真实湿损/温况/有效窗各自核实，若另获准导流须本人实作及真出口反馈另成对，不能替干签或原批。原 #513 只为验签物，不据此认屋顶、私仓、货况或温窗。未知查同号，不重烤、不换批签；旧试箱、拟双尺和原 #923 普通姜饼炉均不能替正式原炉。实际保护不授实收资格、仓、运输、奖励或新维护批资格，拟班窗与炉体不是实岗或烤制写权。"),
  ])},
  {region:"cloud-cable-isles",mapVersion:"cloud-cable-isles-sealed-native-terrain@1",load:()=>area("cloud-cable-isles","cloud-cable-isles-sealed-native-terrain@1","cloud-cable-isles-dry-service-circuits-study@1","grass","author-geometry-only",[
    card("windward-dock-reader","r2-cloud-isles-yunfan","云帆","迎风站干边引导",
      [14,15],[14,14],[13,14],[13,13,516],[[420,690]],"native-world","find-two-docks",
      "迎风看扇旗箭头。回撤路先认清，别急着往云里跳。",
      "你亲读了原迎风牌；另一份背风牌要你自己去。",
      "真实本人原迎风牌读记录；不等于实停靠、缆车或飞行"),
    card("lee-dock-reader","r2-cloud-isles-lanwei","岚维","背风站干边引导",
      [49,25],[50,24],[49,24],[49,23,516],[[870,1140]],"native-world","find-two-docks",
      "背风看石锚方框。沿下面的干路回，不跟风旗抢路。",
      "两边原牌若都在你本次原记录里，还要自己走到回撤标。",
      "新本地成年待批准，原背风读与原回撤足独立，未接真实载信"),
  ])},
  {region:"clockwork-archive",mapVersion:"clockwork-archive-sealed-native-terrain@1",load:()=>area("clockwork-archive","clockwork-archive-sealed-native-terrain@1","clockwork-archive-foyer-south-service-study@1","grass","author-geometry-only",[
    card("foyer-case-clerk","r2-archive-yanshu","砚书","前庭开案接待",
      [25,15],[25,14],[24,14],[25,13,516],[[480,720],[840,1080]],"native-world","open-a-case",
      "有一张能追到出处的工单就先留在桌上，缺的先空着。",
      "你自己的案已受理；它最多能让你往下查，不会自动开下一步。",
      "原本人真开案、双独立档后来各自读；不向玩家交家庭隐私"),
    card("relay-floor-observer","r2-archive-dida","嘀嗒","南廊继电巡视员",
      [39,27],[39,26],[40,26],[41,27,502],[[540,780],[900,1140]],"native-world","coordinate-three-lines",
      "先让每一端自己报到了。没回的一份，先把格留给它。",
      "你那次原联调只有实际回到册页的各端才算，谁都不替谁亮灯。",
      "实同原个人工单与三来源分证；旧台只是布局，不给合成/继电/新通行授权"),
  ])},
] as const);
const frozen=new Map<(typeof programs)[number],ReturnType<typeof area>>();

/** Reads an authored card from its one exact local layer. Never upgrades a
 * sealed room, validates native provenance, or resolves a listening actor. */
export function r2RegionalResidentLifeFor(region:CampaignRegion,mapVersion:string){
  const editions=programs.filter(x=>x.region===region&&x.mapVersion===mapVersion);
  const exact=editions[0];
  if(editions.length!==1||!exact)return null;
  const prior=frozen.get(exact);
  if(prior)return prior;
  const selected=exact.load();
  if(selected.region!==region||selected.mapVersion!==mapVersion)return null;
  frozen.set(exact,selected);
  return selected;
}
