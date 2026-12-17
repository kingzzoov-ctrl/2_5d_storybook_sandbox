/**
 * 晨曦镇三位居民的离线情境台词。只读说话者自己的账本、包内材料、房间钟点；
 * 没有适用情境时返回 null，让原脚本继续说话。不接任务、不送物品、不改日程。
 */
import type { NpcDef } from './defs.ts';
import type { NpcOffer, NpcPlayerState } from './dialogue.ts';

export function townVoiceLine(
  voice: NonNullable<NpcDef['townVoice']>, actor: NpcPlayerState,
  offer: NpcOffer | undefined, hour: number | undefined,
): string | null {
  // 午夜不等于「没读到钟」。这两段是镇民的作息，不另造世界昼夜判据。
  const validHour = typeof hour === 'number' && Number.isFinite(hour) && hour >= 0 && hour < 24;
  const lunch = validHour && hour >= 11 && hour < 14;
  const supper = validHour && hour >= 17 && hour < 20;
  if (voice === 'mayor') {
    if (actor.quests.quest_first_pick === 'completed') {
      return '阿榫跟我说，你的暖松交齐了。想试试石镐，就去西街问炉生哪儿有寒铁；他讲起矿石可停不住。';
    }
    if (actor.quests.quest_first_pick === 'accepted') {
      return '还记得西街木工棚吧？你替阿榫备的暖松要交到他手里。他量木料比我数钟声还认真。';
    }
    if (lunch) return '该是午饭的时候了。东街桂姨守着汤锅，西街阿榫要的暖松从草甸带回来。你先往哪边走都行。';
    if (supper) return '这会儿镇上该摆晚饭了。第一次出镇不妨先认路：西街是阿榫的木工棚，东街能找到桂姨。';
    return null;
  }

  const expected = voice === 'carpenter' ? 'quest_first_pick' : 'quest_berry_tea';
  if (offer?.questId !== expected) return null;
  if (offer.status === 'accepted' && offer.have > 0 && offer.have < offer.needCount) {
    const left = offer.needCount - offer.have;
    return voice === 'carpenter'
      ? `这 ${offer.have} 根暖松先放在你包里。还差 ${left} 根，凑齐带回来，我再给你换石镐。`
      : `这 ${offer.have} 颗甜莓先别下锅。还差 ${left} 颗，去草甸看看矮灌木；齐了我才好煮果茶。`;
  }
  if (offer.status !== 'completed') return null;
  if (voice === 'carpenter' && supper) return '傍晚的光照木纹正好。你那批暖松的榫口都对上了；下次路过，看看我新打的接头。';
  if (voice === 'cook' && lunch) return '正逢午饭，我最惦记你带来的那锅甜莓。煮果茶最后才放果子，香气才留得住。';
  if (voice === 'cook' && supper) return '晚饭时最想喝一口酸甜的。上回你送来的莓子正合适，酸得我把汤勺都握紧了。';
  return null;
}
