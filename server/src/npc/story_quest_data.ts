/**
 * 故事差事数据(L4 / WS-FND-370):新差事的纯数据表。
 *
 * ## 为什么是纯数据
 * 排队、出牌、结算都在 `story_quests.ts`(L2,纯函数,名册与差事表都是参数);本文件只回答「有哪些差事」。
 * 所以它**零运行时 import**:只有一条 `import type`,没有函数、没有计算、不读名册、不触发世界生成,
 * 合法性由 `assertStoryQuests(OVERWORLD_NPCS ∪ STORY_NPCS, STORY_QUESTS)` 与 WS-FND-370 在外面核。
 * 居民一律写 id(`npc_xxx`),不 import `story_npcs.ts`,免得这张表和名册互相拖进加载环。
 *
 * ## 约束
 * - 表序即出牌序:同一发布者名下,`currentQuestOf` 按「主线 → 链 → 其余支线」排,同级按本表出现顺序。
 * - 分批追加,批次顺序不能换:门 B 要求 `quest_cavern_main3` 已在表里,门 C 要求八章 `*_main3` 全在表里,
 *   否则 `assertStoryQuests` 在装配期就抛(见 `story_quests.ts` 的门引用自检)。
 * - 需求物只取已核实「世界里采得到、存量 >= 件数 x 3」的天然采集物;谢礼只取冻结表里有价值的配方产物,
 *   不用价值为 0 的 746..754。
 * - 台词三句 = 开价 / 催办 / 道谢,每句 14~80 字;道谢句必带下一站线索(居民名 + 方位词),
 *   因为新居民没有线格式里的 `quest` 槽,头顶不会亮感叹号,玩家只能靠这句找下一个人。
 *   relay 的道谢句按收话人(`to`)的口吻写:送到的那一刻,开口的是收信的人。
 * - 笑点靠具体的小事,不靠感叹号;不写「差事 / 任务」,不写「杀 / 死 / 血」,终章之前不提第九声与庆典。
 */
import type { StoryQuest } from './story_quests.ts';

export const STORY_QUESTS: readonly StoryQuest[] = [
  /* ── 序章「晨曦调」(镇):只受门 A 之外的约束,自己就是门 A 的钥匙 ── */
  {
    id: 'quest_town_main1', title: '要一点红', chapter: 'town', kind: 'show',
    giver: 'npc_painter', to: 'npc_painter',
    need: { itemId: 121, count: 3 }, reward: { itemId: 755, count: 15 },
    requires: [],
    lines: [
      '我的《彩虹画集》缺一点红。拿三颗露水甜莓来给我瞧瞧,只瞧不吃 —— 上回我说只瞧不吃,结果把画笔啃掉了半截。',
      '甜莓要红得透亮的,蔫的不行,蔫的红里掺了灰。三颗,摆在我的调色板旁边就好。',
      '就是这个红!我先记在画集的页边上了。街角那位更夫梆子总说夜里差了点什么,你去听听他怎么讲。',
    ],
  },
  {
    id: 'quest_town_main2', title: '差半个音', chapter: 'town', kind: 'relay',
    giver: 'npc_watchman', to: 'npc_mayor',
    reward: { itemId: 755, count: 15 },
    requires: [],
    lines: [
      '我是更夫梆子,三更敲三下,从没错过。可这几夜总觉得差了半下,敲完心里空落落的。你替我跑一趟,告诉镇长阿岭:镇上的更声差了半个音。',
      '镇长就在镇中的屋子里,别走错。上回有人把话捎给了我家的更鼓,更鼓一句都没回。',
      '差半个音?嗯,我也觉得夜里静得不对劲。谢你跑腿。西街的木匠阿榫有活等人,画师阿绘那边也盼着你回话。',
    ],
  },
  {
    id: 'quest_town_main3', title: '画集第一页', chapter: 'town', kind: 'report',
    giver: 'npc_painter', to: 'npc_painter',
    reward: { itemId: 164, count: 2 },
    requires: ['quest_town_main1', 'quest_town_main2', 'quest_first_pick'],
    lines: [
      '红有了,半个音的话也捎到了,镐也领了 —— 你可算齐了。我的画集第一页,今天终于可以落笔了。',
      '别走别走,颜料还没干。我先把天上那块发灰的蓝刮掉,再给你留一小块空白当签名。',
      '第一页画好了:一座睡着的发条城,城里一只钟都没响。南边草甸的牧羊娃团团在发愁,他的羊不肯蹦,你去看看。',
    ],
  },
  {
    id: 'quest_town_post1', title: '汤勺的收件人', chapter: 'town', kind: 'relay',
    giver: 'npc_postman', to: 'npc_cook',
    reward: { itemId: 160, count: 3 },
    requires: [],
    lines: [
      '这把汤勺要送给 —— 收件人是谁来着?哦,厨娘桂姨!我记得名字是倒着记的。你替我跑一趟,我还有三封信没分清寄件人。',
      '桂姨在汤锅边上,勺柄朝她递,勺子朝我 —— 呃,朝你自己。别问我为什么,我也说不清。',
      '这勺子是我上个月落在邮差包里的,他倒好,当成寄给我的礼物送回来了。谢你。街角杂货摊的钱串那儿有封写反的信,你去瞧瞧。',
    ],
  },
  {
    id: 'quest_town_post2', title: '写反的名字', chapter: 'town', kind: 'relay',
    giver: 'npc_postman', to: 'npc_merchant',
    reward: { itemId: 151, count: 2 },
    requires: ['quest_town_post1'],
    lines: [
      '这封信写着「寄给钱串」,可寄件人那一栏也写着钱串。他是不是自己给自己写了封信?你替我问问他,顺便把信交了。',
      '信别拆,拆了我得重新糊封口。钱串在杂货摊那儿,他要是说「这是我写的」,你就点头,别笑出声。',
      '嘿,是我写的!写完忘了寄,难怪总觉得家里少了封信。多谢你。西边河谷的禾子也有封信。先回邮差鸽哨那儿接下送信的活,再沿西路去金穗农庄找她。',
    ],
  },

  /* ── 第一章「叮」(草甸):前置只有门 A,章内按 main1 → main2 → main3 排 ── */
  {
    id: 'quest_meadow_main1', title: '蹦蹦绵羊', chapter: 'meadow', kind: 'deliver',
    giver: 'npc_shepherd', to: 'npc_shepherd',
    need: { itemId: 118, count: 6 }, reward: { itemId: 151, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '我的蹦蹦绵羊最近不蹦了,蹦蹦绵羊不蹦,那还叫什么绵羊?它们只肯吃柔韧风草。你割六把来,我拿好东西谢你。',
      '风草要韧的,一扯就断的羊嫌牙硌。六把,多割两把我也不拦着,羊吃得下。',
      '羊吃了风草,蹦了半尺高!就是落地时有一只直接坐在了我头上。谢你。先别走,再跟我聊一次,我有句话托你带给祭坛边的阿呆。',
    ],
  },
  {
    id: 'quest_meadow_main2', title: '绵羊的歌', chapter: 'meadow', kind: 'relay',
    giver: 'npc_shepherd', to: 'npc_meadow_keeper',
    reward: { itemId: 164, count: 1 },
    requires: ['quest_meadow_main1'],
    lines: [
      '羊一蹦,落地叮一声,清脆得很。我总觉得在哪听过,又想不起来。你去问问祭坛边上的阿呆,他耳朵比我灵。',
      '话要原样带到:「羊蹦一下,叮一声」。别说成「羊叮一下,蹦一声」,那是另一种羊。',
      '叮?叮!我没睡着,真的。祭坛等这一声等了好久,你回头再来找我。镇上的阿绘问起,就说草甸亮了一点。',
    ],
  },
  {
    id: 'quest_meadow_main3', title: '叮,归位', chapter: 'meadow', kind: 'report',
    giver: 'npc_meadow_keeper', to: 'npc_meadow_keeper',
    reward: { itemId: 162, count: 1 },
    requires: ['quest_meadow_main2'],
    lines: [
      '你回来啦。我刚才没睡着,是闭着眼睛在听。叮这一声,连祭坛上的石头都跟着响了一下。',
      '再等我一下,我把祭坛边的草抹平。叮归了位,总得有个像样的迎接。',
      '叮归位了。我还听见河谷那头闷闷的,像有人隔着被子敲了一声咚。守闸的闸伯应该知道,你往西走,看闸口的水。',
    ],
  },
  {
    id: 'quest_meadow_snack', title: '守夜小点心', chapter: 'meadow', kind: 'deliver',
    giver: 'npc_meadow_keeper', to: 'npc_meadow_keeper',
    need: { itemId: 121, count: 8 }, reward: { itemId: 164, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '守夜守到半夜,肚子叫得比更夫还准。你给我摘八颗露水甜莓当点心,我守着祭坛,走不开。',
      '甜莓要新摘的,放久了会出水,吃起来像在嚼早晨的露。八颗,我数着呢。',
      '真甜!我分你一颗 —— 算了,没剩。谢啦。羊圈那边的团团一直在找人搭手,你过去看看,羊比我会感谢人。',
    ],
  },
  {
    id: 'quest_meadow_fire', title: '守夜的火', chapter: 'meadow', kind: 'deliver',
    giver: 'npc_meadow_keeper', to: 'npc_meadow_keeper',
    need: { itemId: 101, count: 10 }, reward: { itemId: 151, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '夜里祭坛边冷,我想把篝火烧旺些。你能不能砍十根暖松原木来?我自己去砍,篝火就没人看了。',
      '暖松烧起来有股松香味,烧湿的会噼啪乱响,吵得我更精神了。我是说更清醒。十根。',
      '火旺了,连祭坛上的石头都暖烘烘的。谢你。羊圈缺石头,团团念叨好几天了,你顺路去看看他。',
    ],
  },
  {
    id: 'quest_meadow_fence', title: '羊圈补一补', chapter: 'meadow', kind: 'deliver',
    giver: 'npc_shepherd', to: 'npc_shepherd',
    need: { itemId: 106, count: 8 }, reward: { itemId: 160, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '羊圈的矮墙塌了一角,蹦蹦绵羊一蹦就出去了。你捡八块云母圆石来,我垒回去,再不垒羊都要去镇上赶集了。',
      '云母圆石亮晶晶的,别捡成灰扑扑的那种。八块,垒好以后羊就只能在圈里蹦了。',
      '垒好了!羊试着蹦了三下,一只都没出去,其中有一只看上去很失望。谢谢。祭坛边的阿呆想找人摘点心,你去搭把手。',
    ],
  },
  {
    id: 'quest_meadow_awake', title: '没睡着,真的', chapter: 'meadow', kind: 'relay',
    giver: 'npc_meadow_keeper', to: 'npc_mayor',
    reward: { itemId: 163, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '镇长上回路过,说我守夜时「睡得挺香」。你替我去镇上说一声:我没睡着,真的,我是在闭目听风。',
      '镇长就在镇中的屋子里。话要带全:没睡着,真的。后半句「真的」不能丢,那是重点。',
      '没睡着,真的?我就知道。那晚他打呼的节奏,跟祭坛的风声一模一样 —— 咳,多谢捎话。河谷的闸伯在嘀咕闸杆拉不动,你去瞧瞧。',
    ],
  },

  /* ── 第二章「咚」(河谷):同样只受门 A 约束 ── */
  {
    id: 'quest_valley_main1', title: '拉不动的闸杆', chapter: 'valley', kind: 'deliver',
    giver: 'npc_sluice', to: 'npc_sluice',
    need: { itemId: 101, count: 8 }, reward: { itemId: 151, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '闸杆卡住了,一拉就吱 —— 呀 —— 地叫,拉不动。我想拿暖松原木垫个新轴,你帮我砍八根来?',
      '轴要用暖松的,别的木头太脆,一拉就劈。八根,砍完别忘了给斧子道个谢。',
      '新轴一垫,闸杆顺多了!水位也听话。谢谢。老浆整天在河边抱怨水位,你去替我问问他吧。',
    ],
  },
  {
    id: 'quest_valley_main2', title: '问问水位', chapter: 'valley', kind: 'relay',
    giver: 'npc_sluice', to: 'npc_fisher',
    reward: { itemId: 160, count: 2 },
    requires: ['quest_valley_main1'],
    lines: [
      '闸杆是顺了,可水位该开几格我还没谱。老浆天天在河边钓鱼,最懂水线。你去替我问问他。',
      '老浆就在河边,鱼竿比他人还高。他要是说「正钓着」,你就等着,别吓跑他的鱼。',
      '水线在第三块石头那儿,鱼刚咬钩,谢你跑腿。你回闸口告诉闸伯,路上要是听见不成调的笛声,那是竹林里的竹哨。',
    ],
  },
  {
    id: 'quest_valley_main3', title: '咚,归位', chapter: 'valley', kind: 'report',
    giver: 'npc_sluice', to: 'npc_sluice',
    reward: { itemId: 162, count: 1 },
    requires: ['quest_valley_main2'],
    lines: [
      '老浆说的水线我记下了。我把闸杆拉到第三格 —— 你听,水声里是不是多了一个沉沉的动静?',
      '等我再拉一下,让它响得干净些。我守了一辈子闸,头一回觉得闸会唱歌。',
      '咚 —— 这一声沉下去,河谷踏实了。我听见水带着一小段笛声往竹林漂,你往北去找笛手竹哨吧,他保准在那儿。',
    ],
  },
  {
    id: 'quest_valley_peach', title: '蜜桃不上坝', chapter: 'valley', kind: 'deliver',
    giver: 'npc_fisher', to: 'npc_fisher',
    need: { itemId: 122, count: 6 }, reward: { itemId: 164, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '鱼饵那回的桃子,我自己尝了一个,惦记到现在。坝下的金秋蜜桃再给我摘六个吧,这回我自己吃,不骗人。',
      '桃子要熟透的,熟了会掉两瓣粉。六个,放在我鱼篓边上就行,鱼不爱桃子,我替它们说的。',
      '甜!比鱼饵那个还甜。谢你。禾子的面饼烤好没有,她老说我鼻子灵,你顺路去田边闻闻。',
    ],
  },
  {
    id: 'quest_valley_cake', title: '给闸伯的面饼', chapter: 'valley', kind: 'deliver',
    giver: 'npc_farmer', to: 'npc_farmer',
    need: { itemId: 123, count: 10 }, reward: { itemId: 163, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '闸伯修闸三天没回家吃饭,我想烙几张面饼给他送去。黄金小麦我家的磨完了,你帮我割十把来?',
      '小麦要黄透的,青的磨出来,烙饼甜里带点草腥味。十把,我先把磨盘擦干净。',
      '饼烙好了,一出锅就香了半个坝。我这就送一张去闸口,闸伯修闸三天没吃上热的。老浆要是闻着味来了,别让他全吃了。',
    ],
  },
  {
    id: 'quest_valley_pots', title: '红黏土瓦罐', chapter: 'valley', kind: 'deliver',
    giver: 'npc_farmer', to: 'npc_farmer',
    need: { itemId: 107, count: 6 }, reward: { itemId: 160, count: 3 },
    requires: [{ gate: 'A' }],
    lines: [
      '家里的腌菜罐裂了,汤汁漏了一桌。你挖六块河畔红黏土来,我自己捏几个新罐,捏歪了也认。',
      '黏土要湿润的才捏得起来,干的会掉渣。六块够捏两个罐子,第三个留给手滑。',
      '罐子捏好了,左边那个像歪脖鹅,右边那个像歪脖鹅的弟弟。谢谢你。镇上的桂姨想借个罐熬汤,你替我问问她?',
    ],
  },

  /* ── 第三章「铃」(绯樱 + 竹林):竹哨与阿绯是主线,樱子只加一件,绯衣不新增 ── */
  {
    id: 'quest_sakura_main1', title: '第一小节', chapter: 'sakura', kind: 'show',
    giver: 'npc_flutist', to: 'npc_flutist',
    need: { itemId: 103, count: 4 }, reward: { itemId: 152, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '我是竹哨,只会吹一支小曲,吹出来总不成调。你拿四根翠玉青竹来给我瞧瞧,我对着它们听,看哪一根的音最对。',
      '竹子带着就行,不用留给我,我只是对着它们听一听。四根并排放好,轻轻敲一下,看哪一根在点头。',
      '第一小节出来了:啦 —— 嘟 —— 还是歪的,但歪得有点道理。汤屋边上有个戴面具的小童阿绯,说不定听过,你往东去问问他。',
    ],
  },
  {
    id: 'quest_sakura_main2', title: '狐面小童在哪', chapter: 'sakura', kind: 'relay',
    giver: 'npc_flutist', to: 'npc_fox_cub',
    reward: { itemId: 160, count: 2 },
    requires: ['quest_sakura_main1'],
    lines: [
      '我吹的小曲,有一小节总觉得在哪听过。汤屋边上有个戴面具的小孩,你替我问问他:这一小节你听过没有?',
      '小孩戴着面具,别认错,就在汤屋旁边晃。他要是说自己不是狐狸,你就点头,千万别往他身后看。',
      '我可不是狐狸!……咦,这一小节我听过,在山上摇铃的时候。你先去汤屋找樱子老板娘讨杯茶喝,我把围巾捋顺,再跟你说山上的事。',
    ],
  },
  {
    id: 'quest_sakura_main3', title: '铃,归位', chapter: 'sakura', kind: 'report',
    giver: 'npc_fox_cub', to: 'npc_fox_cub',
    reward: { itemId: 164, count: 2 },
    requires: ['quest_sakura_main2'],
    lines: [
      '好吧,我招了:我是山上那只摇铃的狐狸变出来的分身,躲猫猫躲得最不想躲的那一只。陪我去玩一场不躲的,行吗?',
      '尾巴 —— 我是说围巾,别笑。山顶的铃一直在响,等有人去陪她。你听,是不是一声一声在叫人?',
      '铃响了,她不躲了,我也不躲了,我就留在汤屋端茶。蝙蝠不乱飞了,西南溶洞的萤叔说矿道敢点灯了,你往南去找他。',
    ],
  },
  {
    id: 'quest_sakura_soak', title: '池壁缺块石', chapter: 'sakura', kind: 'deliver',
    giver: 'npc_innkeeper', to: 'npc_innkeeper',
    need: { itemId: 109, count: 6 }, reward: { itemId: 162, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '汤池的池壁掉了一块,水一漫就漏。你去采六块白玉温泉石来,要白里透一点温的那种,我这儿忙着添热水,走不开。',
      '白玉温泉石只在温泉边的石缝里有,要拿镐敲。六块,别敲碎了,碎了池壁会漏得更欢。',
      '补上了,水一漫,池壁稳稳的,客人都说今天的水特别听话。谢你。汤屋隔壁的绯衣那边香火冷清,你要是路过,替我捎句好。',
    ],
  },
  {
    id: 'quest_sakura_flute', title: '笛身要空心', chapter: 'sakura', kind: 'deliver',
    giver: 'npc_flutist', to: 'npc_flutist',
    need: { itemId: 103, count: 8 }, reward: { itemId: 160, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '笛身要空心的才吹得响,我敲了半天,敲出来的全是闷的。你帮我砍八根翠玉青竹来,敲一下会空空响的才算数。',
      '竹子要挑直的,弯的吹出来的曲子更歪,我这支小曲已经够歪了。八根,砍的时候跟竹子打声招呼,它们会点头。',
      '笛子做好了,吹出来还是歪的,但这回是笛子替我歪的。清和老师说得对。老师就在竹林深处的小筑里,你有空去拜访他。',
    ],
  },
  {
    id: 'quest_sakura_tail', title: '草编的小尾巴', chapter: 'sakura', kind: 'deliver',
    giver: 'npc_fox_cub', to: 'npc_fox_cub',
    need: { itemId: 118, count: 6 }, reward: { itemId: 164, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '我的围巾 —— 咳,我的尾巴,不,围巾 —— 毛都乱了。你帮我割六把柔韧风草,我用草编一条新的,编得毛茸茸的。',
      '风草要韧的,编出来才不掉毛。六把,放这儿就行。你别看我,我在编围巾,不是在编尾巴。',
      '编好了,你看,这条围巾能自己摇,自己摇的那种……是我编得好。谢啦。汤屋里的樱子老板娘说池壁缺块石,你去搭把手。',
    ],
  },

  /* ── 第四章「嗡」(溶洞):萤叔 → 蘑宝 → 岩心;main3 一完成,门 B 就有钥匙了 ── */
  {
    id: 'quest_cavern_main1', title: '矿道点灯', chapter: 'cavern', kind: 'deliver',
    giver: 'npc_lamplighter', to: 'npc_lamplighter',
    need: { itemId: 104, count: 6 }, reward: { itemId: 155, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '矿道里的灯要靠夜光菌木点着,我库里只剩半根了。你帮我砍六根来,我得守着灯,走开一步蝙蝠就乱飞。',
      '夜光菌木在溶洞深处,黑黢黢的地方亮着幽幽的光,别被吓着。六根,带着斧子去。',
      '灯点上了,整条矿道都暖烘烘的,连蝙蝠都安稳了一点。谢你。隔壁的蘑宝一天到晚喊蘑菇会弹,你去洞里找她吧。',
    ],
  },
  {
    id: 'quest_cavern_main2', title: '它为什么会弹', chapter: 'cavern', kind: 'show',
    giver: 'npc_mushroom_girl', to: 'npc_mushroom_girl',
    need: { itemId: 124, count: 3 }, reward: { itemId: 162, count: 1 },
    requires: ['quest_cavern_main1'],
    lines: [
      '快看这朵蘑菇,一碰就弹!岩心偏说是我踩的。你摘三颗弹簧跳跳菇来给我瞧瞧,瞧了你就知道它们是有原因才弹的。',
      '三颗摆在我这儿的石头上,别捏,捏了它们生气,会弹得更远。我要听听它们弹的时候是不是在哼歌。',
      '你听,它哼的是不是一个嗡 —— 的调?哼歌的蘑菇肯定有来头。地质学家岩心就在矿道口,你替我把话捎过去。',
    ],
  },
  {
    id: 'quest_cavern_main3', title: '嗡,归位', chapter: 'cavern', kind: 'relay',
    giver: 'npc_mushroom_girl', to: 'npc_geologist',
    reward: { itemId: 157, count: 1 },
    requires: ['quest_cavern_main2'],
    lines: [
      '你去矿道口告诉岩心:蘑菇弹的时候哼的是一个嗡 —— 的调,不是我踩的。让他自己来听,别光会说「是你踩的」。',
      '话要原样带:「蘑菇弹的时候,哼的是嗡。」他要是还说是我踩的,你就让他蹲下来听,别站着听。',
      '哼歌?让我蹲下来听 —— 嗯,真有一声嗡,从地底下传上来。这一声一响,地窖里露出了一扇旧门。东边绿洲集市的沙沙,你去问问他。',
    ],
  },
  {
    id: 'quest_cavern_wick', title: '灯芯要亮的', chapter: 'cavern', kind: 'deliver',
    giver: 'npc_lamplighter', to: 'npc_lamplighter',
    need: { itemId: 116, count: 2 }, reward: { itemId: 155, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '灯芯要亮的才行,普通灯芯点一晚就哑了。你去敲两块萤光魔晶簇来,我拿它们当灯芯,能亮一整个月。',
      '萤光魔晶簇在溶洞更深处,发蓝光的那种,要用镐敲。两块就够,多了我也舍不得用。',
      '换了新灯芯,灯亮得像一小串星星。谢你。矿道里的铁生要是挖到了铜,你替我问问他今天有没有收成。',
    ],
  },
  {
    id: 'quest_cavern_bounce', title: '弹得再高一点', chapter: 'cavern', kind: 'deliver',
    giver: 'npc_geologist', to: 'npc_geologist',
    need: { itemId: 124, count: 6 }, reward: { itemId: 162, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '蘑宝说蘑菇弹是有原因的,我说是被踩的。你再给我拿六颗弹簧跳跳菇来,这回我趴在地上看,绝对不踩。',
      '趴着看比站着累,可我答应了不踩。你放那儿就好,我要看看它们是不是真的在哼歌。',
      '六颗都弹了,弹得比上回高。我没踩,我发誓,至少没踩到这几颗。谢你。蘑宝在洞里等着吵架,你去把结果告诉她。',
    ],
  },
  {
    id: 'quest_cavern_ore', title: '铜该上桌了', chapter: 'cavern', kind: 'deliver',
    giver: 'npc_miner', to: 'npc_miner',
    need: { itemId: 112, count: 8 }, reward: { itemId: 155, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '灶台上的铜壶漏了,我想拿黄铜矿石自己炼一块补上。你敲八块黄铜矿石来,溶洞里头和遗迹那边都有。',
      '黄铜矿石是金黄带点绿的石头,别敲成了石灰。八块,多的我留着炼个小铃铛玩。',
      '铜补上了,壶不漏了,我给它起了个名字叫「铁生二号」,其实它是铜的。谢你。溶洞口的萤叔灯油不够,你路过替我问一声。',
    ],
  },

  /* ── 第五章「沙」(绿洲):沙沙主线;阿蛮的旧差事 quest_banana 排在前面,新差事在它之后 ── */
  {
    id: 'quest_oasis_main1', title: '一把准的沙', chapter: 'oasis', kind: 'deliver',
    giver: 'npc_hourglass', to: 'npc_hourglass',
    need: { itemId: 108, count: 8 }, reward: { itemId: 154, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '摊上的沙漏没一只走得准,慢半拍是我的招牌,可今天我想要一只准的。你去沙丘捡八把琉璃石英砂来,要最细最匀的。',
      '石英砂要亮晶晶的,灰蒙蒙的是石灰粉,装进去会越走越慢。八把,别盯着它漏,越盯越慢,你转身去逛一圈再回来。',
      '装好了!这只沙漏走得准了一点 —— 就一点点,我已经很满意了。集市对面商队的驼铃正缺一根长绳,他那儿的绳子比我的沙子还多,你往南边走几步。',
    ],
  },
  {
    id: 'quest_oasis_main2', title: '借一根长绳', chapter: 'oasis', kind: 'relay',
    giver: 'npc_hourglass', to: 'npc_caravan',
    reward: { itemId: 160, count: 2 },
    requires: ['quest_oasis_main1'],
    lines: [
      '我想做一只能同时走两格的沙漏,缺一根长绳吊着。商队的驼铃绳子最多,你替我去借一根 —— 就说借了还,沙子抵押。',
      '话要这么带:「沙沙借长绳,沙子抵押。」驼铃要是问沙子是真的还是慢的,你就说,是真的,只是慢半拍。',
      '长绳?拿去,拿去,捆骆驼剩下的,我让伙计直接送到沙沙的摊子。你要是闲着,隔壁驯兽师阿蛮的小家伙又在找香蕉,集市这头就数他最吵。',
    ],
  },
  {
    id: 'quest_oasis_main3', title: '沙,归位', chapter: 'oasis', kind: 'report',
    giver: 'npc_hourglass', to: 'npc_hourglass',
    reward: { itemId: 164, count: 2 },
    requires: ['quest_oasis_main2'],
    lines: [
      '绳子送来了!我把两只沙漏吊在一根绳上,让它们比着走。你来得正好,看第一秒怎么落下去 —— 我一个人看总怕眨眼错过。',
      '别出声,沙子正在落。你听,它们在「沙 ——」地响,像有人把一整个下午轻轻倒了出来。',
      '沙 —— 落完了,集市上的沙漏头一回一起走过同一秒,连骆驼都抬起了头。南边甜点奇境的可可说池水太安静,你去尝尝。',
    ],
  },
  {
    id: 'quest_oasis_pepper', title: '辣到跳脚的汤', chapter: 'oasis', kind: 'deliver',
    giver: 'npc_caravan', to: 'npc_caravan',
    need: { itemId: 126, count: 6 }, reward: { itemId: 163, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '商队的汤要够辣才暖得了嗓子,可上回辣过头,伙计们是跳着脚喝完的。你摘六颗爆裂火椒来,这回我只放半颗。',
      '火椒红得发亮的最辣,别用手揉眼睛,别问我怎么知道。六颗,装在袋里,放我这儿就行。',
      '汤熬好了,辣得刚刚好 —— 伙计们只跳了一下。谢你。驯兽师阿蛮的小家伙到处找香蕉,你顺着集市往东去,一找一个准。',
    ],
  },
  {
    id: 'quest_oasis_banana', title: '肩上的小家伙爱吃', chapter: 'oasis', kind: 'deliver',
    giver: 'npc_tamer', to: 'npc_tamer',
    need: { itemId: 125, count: 5 }, reward: { itemId: 164, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '我肩上这位小家伙就爱吃滑溜香蕉,上回给了三根它嫌少,当场把我的帽子当了盘子。再来五根,我的帽子还想要。',
      '香蕉要黄里带点斑的才甜,绿的它会拿来扔我。五根,递给我就行,别直接递它,它会连手一起接。',
      '它吃完了,把香蕉皮盖在我脑袋上,说是回礼。谢你。我还有句话要带给灯塔岛的海叔,你再来找我,我跟你说。',
    ],
  },
  {
    id: 'quest_oasis_beacon', title: '给灯塔岛捎句话', chapter: 'oasis', kind: 'relay',
    giver: 'npc_tamer', to: 'npc_lighthouse',
    reward: { itemId: 161, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '东边海里有座灯塔,新来的守塔人叫海叔,爱讲笑话。我想带句话给他:「我肩上这位听过你的笑话,没笑。」你替我送到。',
      '灯塔在东边的海上,岛上那个自己先笑的人就是海叔。话要原样带,别替我圆场。',
      '没笑?我讲到「鲸鱼随身带着鲸纬度」的时候,它明明抖了一下 —— 好吧,是风。谢你大老远送话。回绿洲替我问问沙漏贩沙沙,摊上有没有能记浪的沙漏。',
    ],
  },

  /* ── 第六章「咕」(甜点):可可、脆脆、糖霜;糖霜的旧差事 quest_sweet_wood 排在前面 ── */
  {
    id: 'quest_dessert_main1', title: '池边的柴', chapter: 'dessert', kind: 'deliver',
    giver: 'npc_cocoa', to: 'npc_cocoa',
    need: { itemId: 105, count: 8 }, reward: { itemId: 164, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '巧克力池要烧火保温,凉了就凝成一块,我拿铲子都铲不动。你去砍八根焦糖威化木来,烧起来有焦糖香。',
      '威化木要焦黄的,青的会冒白烟。八根,堆在池边就行 —— 别咬,我试过了,硌牙。',
      '池子热乎了,咕嘟咕嘟的,总算有点会唱歌的样子。谢你。蛋糕山脚下的脆脆正为他大哥发愁,你过去看看他。',
    ],
  },
  {
    id: 'quest_dessert_main2', title: '第二份甜点', chapter: 'dessert', kind: 'show',
    giver: 'npc_gingerling', to: 'npc_gingerling',
    need: { itemId: 121, count: 4 }, reward: { itemId: 162, count: 1 },
    requires: ['quest_dessert_main1'],
    lines: [
      '我大哥守着一块蛋糕守了好多年,从没尝过第二份甜点。你拿四颗露水甜莓来,让我给他瞧瞧,他看一眼就会安静。',
      '甜莓要红的,红得跟果酱一样。你托在手里给我瞧就行,别递给我大哥,他一激动会连手一起握,握得你手背发麻。',
      '大哥看了一眼,说:这个,颜色,好。他半天没说话,估计在想味道。糖霜的铺子在池边,她刚烤了新果冻,你去看看,回头再来找我。',
    ],
  },
  {
    id: 'quest_dessert_main3', title: '咕,归位', chapter: 'dessert', kind: 'report',
    giver: 'npc_gingerling', to: 'npc_gingerling',
    reward: { itemId: 162, count: 2 },
    requires: ['quest_dessert_main2'],
    lines: [
      '大哥闻到甜莓味,把蛋糕往旁边让了半步 —— 守了好多年,头一回让。你听,山里好像有个声音,咕 —— 地冒出来。',
      '别靠太近,咕声是从蛋糕山肚子里传出来的,震得我饼干腰直发酥。等它再响一下,我就知道它是哪儿饿了。',
      '咕 —— 它响了,山顶的蛋糕上多了一根小蜡烛,谁点的我也不知道,可它亮了。北边云海的闪闪说云铺了路,你去看看。',
    ],
  },
  {
    id: 'quest_dessert_jelly', title: '会弹的果冻', chapter: 'dessert', kind: 'deliver',
    giver: 'npc_baker', to: 'npc_baker',
    need: { itemId: 124, count: 6 }, reward: { itemId: 164, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '我想做会弹的果冻,切一刀它能自己跳回盘子里的那种。你摘六颗弹簧跳跳菇来,我拿它们当弹性的底子。',
      '菇子要摘最弹的,捏一下能弹回原样的才行,软塌塌的会让果冻也塌。六颗,别让它们弹进巧克力池里。',
      '果冻做好了,切开自己弹回盘里,第三下落到了我的围裙上 —— 好吧,是我没接住。谢你。巧克力池边的可可总说新池水好,你去问问他到底有多好。',
    ],
  },
  {
    id: 'quest_dessert_runaway', title: '跑掉的姜饼人', chapter: 'dessert', kind: 'relay',
    giver: 'npc_gingerling', to: 'npc_baker',
    reward: { itemId: 163, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '我有个姜饼同学昨晚偷偷跑出去了,跑起来咔嚓咔嚓的,可能钻进了烤箱边。你去告诉糕点师糖霜,看见咔嚓咔嚓走路的小饼干,别拿去装盘。',
      '糖霜的铺子在池边,烤箱最香。话要原样带:「咔嚓咔嚓走路的,是同学,不是点心。」她要是问哪个同学,你说大哥的小弟的同学。',
      '咔嚓咔嚓走路的?哦,我家后门是有一块饼干天天来报到,我还以为是顾客。谢你捎话。池边的可可正愁没人尝新池,你过去搭把手。',
    ],
  },
  {
    id: 'quest_dessert_taste', title: '尝一口新池', chapter: 'dessert', kind: 'relay',
    giver: 'npc_cocoa', to: 'npc_baker',
    reward: { itemId: 164, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '我把池水改成第八版了,咕嘟 —— 嘶啦 —— 咕嘟,就差一个人来尝。糖霜的嘴最挑,你替我去请她来尝一口。',
      '话要说清楚:新池水,咕嘟嘶啦咕嘟,请她来尝一口。她要是说忙,你就说烤箱不会跑,池水会凉。',
      '新池水?前七版我都尝过,这版要是还不唱歌,我就把勺子塞给他自己去唱。谢你跑腿。蛋糕山脚下的脆脆在找他的饼干同学,你路过帮着瞧一眼。',
    ],
  },

  /* ── 第七章「呜」(云海):闪闪主线,云帆的旧差事 quest_patch_blimp 排在前面,新差事在它之后 ── */
  {
    id: 'quest_skysea_main1', title: '擦星布', chapter: 'skysea', kind: 'deliver',
    giver: 'npc_starpolisher', to: 'npc_starpolisher',
    need: { itemId: 119, count: 8 }, reward: { itemId: 161, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '擦星星得有块好布,我现在用的是袖子,擦一颗星,袖子脏一截。你去摘八朵云朵棉花来,我拿它们织块蓬松的擦星布。',
      '云朵棉花在云海里飘着,要摘最白最软的,攥紧了会散。八朵,放这儿就行,我哈口气试试软不软。',
      '这块布一抹,星星亮了一小截,我的袖子总算能歇歇了。谢你。云帆船长的飞艇还缺块补丁,他就在码头边上,你去看看他。',
    ],
  },
  {
    id: 'quest_skysea_main2', title: '请云帆上艇', chapter: 'skysea', kind: 'relay',
    giver: 'npc_starpolisher', to: 'npc_captain',
    reward: { itemId: 160, count: 2 },
    requires: ['quest_skysea_main1'],
    lines: [
      '云鲸背上有三颗脏星星,我的胳膊太短,够不着。你去码头找云帆船长,请他把飞艇开过来,载我上去擦。',
      '话要带全:「闪闪请船长开飞艇,载她去擦星。」他要是问怕不怕高,你就说闪闪不怕,擦的时候不看脚下。',
      '上艇?我这艇刚补好,正愁没人坐。谢你带话,你回去让闪闪等着。飞艇的新缆还缺,听说南边驼铃的绳比我的缆还长。',
    ],
  },
  {
    id: 'quest_skysea_main3', title: '呜,归位', chapter: 'skysea', kind: 'report',
    giver: 'npc_starpolisher', to: 'npc_starpolisher',
    reward: { itemId: 162, count: 2 },
    requires: ['quest_skysea_main2'],
    lines: [
      '飞艇开过来了,云帆船长手心全是汗,攥着舵不松手。我擦第一颗星,你来当见证人,行吗?',
      '别晃,飞艇一晃我手就抖。我先哈口气,再一圈一圈抹 —— 你听,星星在「呜 ——」地唱,像有人把一口长气慢慢吐出来。',
      '三颗都擦亮了,云铺出一条白路,一直通到南边的遗迹。钟表匠嘀嗒就在那头,他耳朵灵,准能听出这声呜对不对。',
    ],
  },
  {
    id: 'quest_skysea_mint', title: '壮胆薄荷茶', chapter: 'skysea', kind: 'deliver',
    giver: 'npc_captain', to: 'npc_captain',
    need: { itemId: 129, count: 6 }, reward: { itemId: 164, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '飞艇一过两千尺我就腿软,闪闪说我这是恐高,我说我这是尊重高度。你摘六片冰晶薄荷叶来,我泡茶壮胆。',
      '薄荷叶要冰得掉渣的才够凉,蔫的泡出来像洗锅水。六片,放舵盘边上就行,我不敢往下看,你替我放。',
      '茶喝完,腿居然不软了,就是手心有点凉。谢你。云海那头的闪闪在找人擦星,你去陪她,她一个人擦得慢。',
    ],
  },
  {
    id: 'quest_skysea_rope', title: '飞艇的新缆', chapter: 'skysea', kind: 'deliver',
    giver: 'npc_captain', to: 'npc_captain',
    need: { itemId: 118, count: 8 }, reward: { itemId: 160, count: 2 },
    requires: [{ gate: 'A' }],
    lines: [
      '飞艇的缆绳磨得只剩半股,云一刮风它就吱吱叫,叫得比我还怕。你割八把柔韧风草来,我编一根新的。',
      '风草要韧的,编出来的缆才拽不断。八把,别编太细,细了像给飞艇系了根头发。',
      '新缆编好了,艇拴得纹丝不动,风一吹都不吱声了。谢你。东边灯塔岛上的海叔总盼着有人去,他的笑话能让飞艇都抖一抖。',
    ],
  },
  {
    id: 'quest_skysea_star', title: '给星星照镜子', chapter: 'skysea', kind: 'show',
    giver: 'npc_starpolisher', to: 'npc_starpolisher',
    need: { itemId: 117, count: 1 }, reward: { itemId: 162, count: 1 },
    requires: [{ gate: 'A' }],
    lines: [
      '听说极光星辰碎片能映出星星的样子。你去云海深处找一块来给我瞧瞧,我想让脏星星对着它照照镜子。',
      '碎片亮得扎眼,别用手直接握,凉。拿一块来我瞧一眼就行,不用留着,我要看星星照镜子时的表情。',
      '看见了,星星对着碎片眨了眨,好像在说「我有这么亮?」你收好它。谢你。云帆船长的飞艇停在码头,他总说星星离他太近,你路过去逗他一句。',
    ],
  },

  /* ── 第八章「嘀嗒」(遗迹):前置全是门 B(溶洞章 main3 完成);灰的旧差事 quest_ruins_watch 排在前面 ── */
  {
    id: 'quest_ruins_main1', title: '发条的第一圈', chapter: 'ruins', kind: 'deliver',
    giver: 'npc_tick', to: 'npc_tick',
    need: { itemId: 112, count: 6 }, reward: { itemId: 155, count: 1 },
    requires: [{ gate: 'B' }],
    lines: [
      '发条城睡得太久,齿轮都忘了怎么转。我想给它拧第一圈,先得有根黄铜轴。你敲六块黄铜矿石来,我慢慢磨。',
      '黄铜矿石金黄带绿,别敲成灰石头。六块,不急,我耳朵灵,你一走近我就听得出矿石沉不沉。',
      '第一圈拧上去了。你听,嘀 —— 嗒 —— 慢是慢了点,可是对的。灰守在遗迹门口,总说发条城醒不过来,你去替我劝劝他。',
    ],
  },
  {
    id: 'quest_ruins_main2', title: '灰不信', chapter: 'ruins', kind: 'relay',
    giver: 'npc_tick', to: 'npc_ruins_guard',
    reward: { itemId: 160, count: 2 },
    requires: ['quest_ruins_main1'],
    lines: [
      '我说发条城能醒,灰守卫偏说那是梦话。你替我去门口跟他讲:「第一圈已经拧上了,真的在转。」让他自己来听。',
      '灰就在遗迹门口,盔甲亮,脾气硬,话少。他要是说不信,你就叫他把耳朵贴在发条匣上听一听。',
      '我不信。……你先站着,别出声。……有声了。嘀 —— 嗒 —— 我退半步,不是怕,是让路。回去告诉嘀嗒他赢了,路上看看遗迹深处画旧门的砚书。',
    ],
  },
  {
    id: 'quest_ruins_main3', title: '嘀嗒,归位', chapter: 'ruins', kind: 'report',
    giver: 'npc_tick', to: 'npc_tick',
    reward: { itemId: 157, count: 1 },
    requires: ['quest_ruins_main2'],
    lines: [
      '灰退了半步,算是信了。遗迹里的发条一圈一圈在转,你来得正好,我想听听最后合起来的那一声。',
      '别说话,让我听。……松紧对了,多一丝少一丝都不行,这一声刚好落在中间。',
      '嘀嗒,嘀嗒 —— 对了,这才是正的。可我耳朵里还留着一个空位,像一句话没说完。镇上的邮差鸽哨有封信要送,你回镇上去找他。',
    ],
  },
  {
    id: 'quest_ruins_wall', title: '矮墙补一补', chapter: 'ruins', kind: 'deliver',
    giver: 'npc_ruins_guard', to: 'npc_ruins_guard',
    need: { itemId: 106, count: 8 }, reward: { itemId: 151, count: 2 },
    requires: [{ gate: 'B' }],
    lines: [
      '遗迹东头的矮墙塌了一截,我站岗的位置没了遮挡。拿八块云母圆石来,我自己垒。别多话,我不爱聊天。',
      '石头要平的,圆滚滚的会滚,滚走了墙还是塌。八块,放脚边就行,我垒的时候不看人。',
      '垒好了,风吹不倒。……谢了。嘀嗒在遗迹里头拧发条,话比我多,你去陪他聊聊,我这儿不用人陪。',
    ],
  },
  {
    id: 'quest_ruins_door', title: '旧门的图', chapter: 'ruins', kind: 'relay',
    giver: 'npc_scholar', to: 'npc_tick',
    reward: { itemId: 155, count: 1 },
    requires: [{ gate: 'B' }],
    lines: [
      '我在遗迹里翻到半张旧门的图,另外半张大概在钟表匠手里。你替我送过去,让嘀嗒对一对,对上了我才敢开那扇门。',
      '图是半张,边上还有我洒的茶渍,别介意。话要带到:「砚书说,半张图请嘀嗒对一对。」',
      '对上了,齿轮的纹路一模一样。你听,门后面有「嘀 —— 嗒」的回声。谢你送图。遗迹口的灰在垒墙,他爱嘴硬,你去看看有没有缺石头。',
    ],
  },
  {
    id: 'quest_ruins_cog', title: '穿齿轮的绳', chapter: 'ruins', kind: 'deliver',
    giver: 'npc_tick', to: 'npc_tick',
    need: { itemId: 118, count: 8 }, reward: { itemId: 160, count: 2 },
    requires: [{ gate: 'B' }],
    lines: [
      '齿轮要用绳穿起来才转得稳,我手头的绳早磨细了。你割八把柔韧风草来,我搓一根粗的,穿大齿轮用。',
      '风草要韧的,搓出来的绳才不断。八把,放桌上,我先把齿轮一个一个数一遍 —— 数到哪个别问,我怕数乱。',
      '绳穿上去了,齿轮转得又稳又静,像一群很守规矩的小圆。谢你。砚书在遗迹深处画图,他的茶渍总盖住线条,你去看看他。',
    ],
  },

  /* ── 终章(镇 + 遗迹 + 灯塔岛):门 C = 八章 *_main3 全部完成。第九声与庆典只在本章的台词里出现 ── */
  {
    id: 'quest_finale_finale1', title: '请柬', chapter: 'finale', kind: 'relay',
    giver: 'npc_postman', to: 'npc_mayor',
    reward: { itemId: 164, count: 2 },
    requires: [{ gate: 'C' }],
    lines: [
      '请柬写好了,收件人是镇长阿岭,寄件人也是镇长阿岭 —— 他说庆典的请柬,先寄给自己看一遍。你替我送去,我这回认真念了三遍。',
      '请柬别拆,拆了镇长会说我偷看,其实我只是想确认收件人拼对了没有。镇长就在镇中的屋子里,别走错门。',
      '请柬?我自己寄给自己的?……字写得倒工整。庆典我定了,让街角的梆子把更鼓抬来,他会敲,就是敲三下的习惯改不掉。',
    ],
  },
  {
    id: 'quest_finale_finale2', title: '最后半个音', chapter: 'finale', kind: 'relay',
    giver: 'npc_watchman', to: 'npc_tick',
    reward: { itemId: 151, count: 2 },
    requires: ['quest_finale_finale1'],
    lines: [
      '最后半个音的拍子我背熟了:咚 —— 停半拍 —— 嗒。你替我原样念给遗迹的嘀嗒听,别抢拍,他的耳朵比我的更鼓还准。',
      '节拍记牢:咚,停半拍,嗒。停的那半拍最要紧,念快了嘀嗒会皱眉。他在遗迹里拧发条,往东南走就到。',
      '咚,停半拍,嗒 —— 对了,我就缺这半拍。谢你原样带来。遗迹里的砚书说通往神殿的路他画好了,你再来找我,我们一起进去。',
    ],
  },
  {
    id: 'quest_finale_finale3', title: '神殿里的笑', chapter: 'finale', kind: 'report',
    giver: 'npc_tick', to: 'npc_tick',
    reward: { itemId: 613, count: 1 },
    requires: ['quest_finale_finale2'],
    lines: [
      '八个音都在各自的地方响着了,可神殿里的钟还差最后一声。我听了一整夜,那一声不像是敲出来的,像是谁憋着没笑。',
      '别绷着脸。神殿里不用敲钟,想想今天最好笑的事,比如羊坐在牧羊娃头上,比如邮差把汤勺寄给了自己,想到哪个笑哪个。',
      '你一笑,钟就跟着响了 —— 不是敲的,是笑出来的,第九声。灯塔岛的海叔说他那儿的光等着这一声,你往东边的海上去找他。',
    ],
  },
  {
    id: 'quest_finale_finale4', title: '第一道光', chapter: 'finale', kind: 'report',
    giver: 'npc_lighthouse', to: 'npc_lighthouse',
    reward: { itemId: 162, count: 2 },
    requires: ['quest_finale_finale3'],
    lines: [
      '你来得正好,灯塔的灯我擦了九遍,就等一个人来看第一道光。听说神殿里的钟是被你逗笑的?我先笑为敬 —— 哈,哈。',
      '灯要天色再暗一点才亮,你先坐。我讲个新的:灯塔为什么不怕黑?因为它自带光。……没人笑,正常,笑话要晾一会儿。',
      '亮了!完整的《晨曦调》,从起音到最后一声笑,一个音都没少。镇上的阿绘说她想画今早的天,你回去看看她画得像不像。',
    ],
  },

  /* ── 跨群系链:邮路(鸽哨 → 禾子 → 樱子 → 驼铃 → 鸽哨)与画集(阿绘三页);链内不剧透终章 ── */
  {
    id: 'quest_link_mail1', title: '第一封信', chapter: 'link', kind: 'relay',
    giver: 'npc_postman', to: 'npc_farmer',
    reward: { itemId: 163, count: 1 },
    requires: ['quest_town_post2'],
    lines: [
      '我想试试岛上的邮路还通不通。第一封寄给河谷的禾子,信里就一句:「今天麦子好吗?」你替我送,我在这儿等回音。',
      '禾子在河谷田边,戴草帽、手上总沾着面粉的那位。话带到就行,别替她回答麦子好不好,她比我更清楚。',
      '麦子好得很,我回一句:好得想唱歌。这封回信你顺路带去汤屋,北边高地的樱子老板娘还没收到过这么傻的信。',
    ],
  },
  {
    id: 'quest_link_mail2', title: '汤屋的回信', chapter: 'link', kind: 'relay',
    giver: 'npc_farmer', to: 'npc_innkeeper',
    reward: { itemId: 152, count: 2 },
    requires: ['quest_link_mail1'],
    lines: [
      '邮差的信我回了,回的是:好得想唱歌。可他要的是一整圈邮路,所以这句话你接着送给汤屋的樱子,让她也回一句。',
      '话就一句:「麦子好得想唱歌。」樱子在北边高地的汤屋,石阶要爬,爬不动就当活动腿脚。',
      '好得想唱歌?那我回:汤池暖得想打盹。我这就写成明信片,集市的驼铃常跑远路,你替我送到东边去。',
    ],
  },
  {
    id: 'quest_link_mail3', title: '集市的明信片', chapter: 'link', kind: 'relay',
    giver: 'npc_innkeeper', to: 'npc_caravan',
    reward: { itemId: 154, count: 1 },
    requires: ['quest_link_mail2'],
    lines: [
      '汤池暖得想打盹 —— 这句我写成了明信片,画了一只泡温泉的小鸭。你送到东边集市的驼铃手上,他认得字,不认得鸭。',
      '明信片别折,折了小鸭的脖子会歪。驼铃在集市的骆驼旁边,个子最高、骆驼也最高的那一位就是他。',
      '泡温泉的小鸭?我收下了,挂在骆驼鞍上。我回一句:路远得想睡觉。这句还得回到镇上,鸽哨等着收一整圈呢。',
    ],
  },
  {
    id: 'quest_link_mail4', title: '信回到镇上', chapter: 'link', kind: 'relay',
    giver: 'npc_caravan', to: 'npc_postman',
    reward: { itemId: 161, count: 2 },
    requires: ['quest_link_mail3'],
    lines: [
      '路远得想睡觉 —— 这是邮路绕岛一圈的最后一句。你带回镇上交给邮差鸽哨,他等着看这一圈对不对得上。',
      '话要原样带:「路远得想睡觉。」前面三句他都收齐了,就差这一句。鸽哨在镇上的街角,背着个鼓鼓的包。',
      '从麦子到汤池再到骆驼,一圈回话一个字没丢,我的邮路通啦!我只把寄件人念反了一次,在心里。镇上的阿绘在等人,你去看看。',
    ],
  },
  {
    id: 'quest_link_paint1', title: '一页暖黄', chapter: 'link', kind: 'show',
    giver: 'npc_painter', to: 'npc_painter',
    need: { itemId: 123, count: 2 }, reward: { itemId: 163, count: 1 },
    requires: ['quest_valley_main3'],
    lines: [
      '画集里河谷那一页缺一抹暖黄,我调了三回,调出来的像煎蛋。拿两把黄金小麦来给我瞧瞧,我对着真麦穗调。',
      '麦穗别捏,我只看颜色,捏碎了颜色就跑了。摆在调色板旁边,斜着看,黄里藏着一点点橙。',
      '就是这个黄!像刚出锅的饼边。下一页想要樱花的粉,北边汤屋的樱子老板娘那儿花开得最粉,你上去看看。',
    ],
  },
  {
    id: 'quest_link_paint2', title: '一页樱粉', chapter: 'link', kind: 'show',
    giver: 'npc_painter', to: 'npc_painter',
    need: { itemId: 102, count: 2 }, reward: { itemId: 152, count: 2 },
    requires: ['quest_sakura_main3', 'quest_link_paint1'],
    lines: [
      '这一页要樱粉,绯樱原木的木纹里藏着一整个春天的粉。你拿两根来给我瞧瞧,我对着树皮调。',
      '木头别带太湿的,湿了粉会变灰。摆在调色板旁边,借点光看,粉里带一点点金,像在害羞。',
      '粉得正好,正好到我不敢下笔。……下笔了。再下一页要云白,云海那头的闪闪天天擦星星,白的东西她见得最多。',
    ],
  },
  {
    id: 'quest_link_paint3', title: '一页云白', chapter: 'link', kind: 'show',
    giver: 'npc_painter', to: 'npc_painter',
    need: { itemId: 119, count: 2 }, reward: { itemId: 161, count: 2 },
    requires: ['quest_skysea_main3', 'quest_link_paint2'],
    lines: [
      '这一页要云白,白得像刚发好的面。你摘两朵云朵棉花来给我瞧瞧,我对着棉絮调,调出来别像棉花糖就行。',
      '棉花别攥,攥了就瘪。我只看白里透的那点蓝,斜着看,像有风在里面。摆在调色板边上就好。',
      '白得有点蓝,蓝得有点痒,这一页画好了。暖黄、樱粉、云白,画集又厚了一截。镇上的鸽哨说想当第一个读者,你去告诉他。',
    ],
  },
];
