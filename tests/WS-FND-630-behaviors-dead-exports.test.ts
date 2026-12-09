/**
 * WS-FND-630 · 怪物 AI(`server/src/mobs/behaviors.ts`)里「全仓零读取」的死导出的去留。
 *
 * 用户 12-09 的裁决与 mobfix 车道的逐个结论:
 *  - 删:`NOCTURNAL_MOBS`(过时死表:多一个不存在的 `mob_lantern`、少 `mob_scorpion` / `mob_thunder_sprite`;
 *    真正生效的夜行名单只有刷怪器 `spawner.ts#NOCTURNAL`)、`BEAVER_STEAL_TILES`(河狸偷木板从不看距离,
 *    设计文本也没有距离数字)、`MIMIC_EXPOSE_SEC`(拟态宝箱现形后没有计时器,设计文本没有「暴露 8 秒」);
 *  - 留:`PUDDING_CARAMEL_SEC`(焦糖球「困住玩家」的秒数,服务端还没有粘住的生产者)、
 *    `LAVA_SHIELD_HP`(火灵护盾池,护盾读口已通、写点没人写;`world_sim.ts#mobTargetProfileOf` 的注释依赖它)。
 *    这两个是设计预留参数,删 / 接线都会改玩法,等用户裁决。
 *
 * 钉什么:
 *  - 三个被删的名字不再出现在模块命名空间里(用命名空间取键,避免「导出已删 ⇒ tsc 报错」);
 *  - 两个保留的预留参数仍在且值是设计值;
 *  - 夜行名单只剩刷怪器那一份,且它的每个 id 都是 `MOB_LIST` 里真实存在的生物
 *    (死表正是在这一点上和现实对不上)。
 *
 * 为什么:一份没人读的名单与真名单悄悄分叉,下一个人会以为改它就能改夜间刷怪。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import * as behaviors from '../server/src/mobs/behaviors.ts';
import { LAVA_SHIELD_HP, PUDDING_CARAMEL_SEC } from '../server/src/mobs/behaviors.ts';
import { isNocturnal, NOCTURNAL } from '../server/src/mobs/spawner.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';

const has = (name: string): boolean => Object.prototype.hasOwnProperty.call(behaviors, name);

test('FND630-1 NOCTURNAL_MOBS 已删:夜行名单只剩刷怪器那一份', () => {
  ok(!has('NOCTURNAL_MOBS'), '★ behaviors.ts 不再导出 NOCTURNAL_MOBS');
  eq(
    [...NOCTURNAL].sort(),
    ['mob_bat_sonic', 'mob_lava_elem', 'mob_scorpion', 'mob_tanuki', 'mob_thunder_sprite'],
    '★ 真名单是刷怪器的 5 个,删死表不许顺手改它',
  );
  for (const id of NOCTURNAL) {
    ok(MOB_BY_ID.has(id), `★ 夜行名单里的 ${id} 必须是 MOB_LIST 里真实存在的生物`);
    ok(isNocturnal(id), `${id} 经 isNocturnal 读到`);
  }
});

test('FND630-2 BEAVER_STEAL_TILES / MIMIC_EXPOSE_SEC 已删(零读取,设计文本无此参数)', () => {
  for (const name of ['BEAVER_STEAL_TILES', 'MIMIC_EXPOSE_SEC']) {
    ok(!has(name), `★ behaviors.ts 不再导出 ${name}`);
  }
});

test('FND630-3 保留的两个预留参数仍在且值不变:PUDDING_CARAMEL_SEC = 3、LAVA_SHIELD_HP = 400', () => {
  ok(has('PUDDING_CARAMEL_SEC') && has('LAVA_SHIELD_HP'), '★ 两个预留参数仍导出');
  eq(PUDDING_CARAMEL_SEC, 3.0, '★ 焦糖球困住秒数(设计值,尚无生产者)');
  eq(LAVA_SHIELD_HP, 400, '★ 火灵护盾池(设计值,尚无写点)');
});

report('WS-FND-630');
