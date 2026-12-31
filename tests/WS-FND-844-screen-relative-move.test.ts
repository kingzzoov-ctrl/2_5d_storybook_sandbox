/**
 * WS-FND-844:主游戏里「推哪个方向,角色就往屏幕哪个方向走」。
 *
 * 镜头方位角是 45°,摇杆和方向键原样当地图坐标发出去时,推右角色会往屏幕左下走(浏览器实测过)。
 * 这里用游戏实际用的正交相机投影来判方向,不抄换算公式。
 */
import { readFileSync } from 'node:fs';
// @ts-expect-error three 没有类型声明文件(与 WS-FND-288 同一处理,不是笔误)
import * as THREE from 'three';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { buildOrthographicCamera } from '../client/src/three/stage_assembly.ts';
import { mapToStick } from '../client/src/stage/assembly_math.ts';
import { ClientChunkStore, type StoredChunk } from '../client/src/net/chunk_store.ts';
import { originalBoboPrepGoal } from '../client/src/ui/original_bobo_prep.ts';
import { createFirstAltarTrail } from '../client/src/ui/first_altar_trail.ts';
import { ORIGINAL_TOAST_OVEN } from '../shared/net/original_toast_oven.ts';
import { terrainChunkKey } from '../shared/net/terrain.ts';
import { CHUNK_SIZE as S, BaseFluid, packTile } from '../shared/types/tile.ts';
import { Landmark } from '../shared/world/landmarks.ts';
import { floorSlotOfId } from '../shared/world/design.ts';
import { STAIR_OBJS, groundZOf } from '../shared/world/passable.ts';
import { overworld, overworldCell, SPAWN_POINT } from '../shared/world/overworld.ts';
import { planCamps, CAMP_WAKE_DIST, CAMP_RADIUS, CAMP_SPAWN_MIN_PLAYER_DIST } from '../server/src/mobs/camps.ts';
import { FIRST_HUNT_CAMPS, planHuntBearing, planMainlineHud } from '../client/src/ui/mainline_hud.ts';
import { ALTAR_PLACES, ALTAR_USE_RANGE } from '../client/src/stage/altar_offering.ts';
import { ORDINARY_MEADOW_BOBO_P1 } from '../shared/content/ordinary_meadow_bobo_first_ring.ts';
import { InputSource } from '../client/src/net/input.ts';
import { AnalogStick } from '../client/src/net/joystick.ts';
import { stripCommentsForAudit } from '../server/src/combat/wiring_ledger.ts';

const camera = buildOrthographicCamera({
  scale: 32, zoom: 1, viewportW: 844, viewportH: 390,
  focusX: 0, focusY: 0, focusZ: 0, originX: 0, originY: 0,
});
camera.updateMatrixWorld();

/** 地图位移在屏幕上的单位方向(右为正、下为正,与指针坐标同向)。 */
function onScreen(x: number, y: number): { x: number; y: number } {
  const a = new THREE.Vector3(0, 0, 0).project(camera);
  const b = new THREE.Vector3(x, y, 0).project(camera);
  const dx = (b.x - a.x) * 422;
  const dy = (a.y - b.y) * 195;
  const len = Math.hypot(dx, dy);
  ok(len > 1e-6, '有位移');
  return { x: dx / len, y: dy / len };
}

function heads(x: number, y: number, wantX: number, wantY: number, what: string): void {
  const got = onScreen(x, y);
  ok(Math.abs(got.x - wantX) < 1e-6 && Math.abs(got.y - wantY) < 1e-6,
    `${what}:屏幕方向应为 (${wantX},${wantY}),实际 (${got.x.toFixed(3)},${got.y.toFixed(3)})`);
}

const WAYS = [
  { key: 'd', x: 1, y: 0, name: '右' },
  { key: 'a', x: -1, y: 0, name: '左' },
  { key: 'w', x: 0, y: -1, name: '上' },
  { key: 's', x: 0, y: 1, name: '下' },
] as const;

test('FND844-1 方向键:打开换算后,角色在屏幕上朝按键方向走', () => {
  for (const way of WAYS) {
    const input = new InputSource();
    input.screenRelative = true;
    input.press(way.key);
    const cmd = input.nextCmd();
    heads(cmd.moveX, cmd.moveY, way.x, way.y, `按${way.name}`);
  }
});

test('FND844-2 摇杆:打开换算后,角色在屏幕上朝推杆方向走,推满仍是满速', () => {
  for (const way of WAYS) {
    const stick = new AnalogStick({ maxRadius: 50 });
    stick.screenRelative = true;
    stick.begin(100, 100);
    stick.moveTo(100 + 50 * way.x, 100 + 50 * way.y);
    const v = stick.vector();
    heads(v.x, v.y, way.x, way.y, `推${way.name}`);
    ok(Math.abs(Math.hypot(v.x, v.y) - 1) < 1e-9, `推${way.name}:长度为 1`);
  }
});

test('FND844-3 两键齐按不超速;没打开换算的场景保持原样', () => {
  const both = new InputSource();
  both.screenRelative = true;
  both.press('w');
  both.press('d');
  const cmd = both.nextCmd();
  ok(Math.hypot(cmd.moveX, cmd.moveY) <= 1 + 1e-9, '两键齐按长度不超过 1');

  const plain = new InputSource();
  plain.press('d');
  const raw = plain.nextCmd();
  eq([raw.moveX, raw.moveY], [1, 0], '默认不换算(键盘)');
  const stick = new AnalogStick({ maxRadius: 50 });
  stick.begin(100, 100);
  stick.moveTo(150, 100);
  const v = stick.vector();
  eq([v.x, v.y], [1, 0], '默认不换算(摇杆)');
});

test('FND844-4 主程序把键盘和摇杆两个换算都打开了', () => {
  const main = stripCommentsForAudit(readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8'));
  ok(/\binput\.screenRelative\s*=\s*true\b/.test(main), '键盘换算要打开');
  ok(/\bstick\.screenRelative\s*=\s*true\b/.test(main), '摇杆换算要打开');
});

const hunt = { step: 5, stepId: 'hunt', done: false, progress: 4 / 6 };
const player = { x: 18, y: 20, hp: 10 };
const slime = { id: 'mob_slime_green#1', mobId: 'mob_slime_green', x: 21, y: 24, hp: 90, tameOwnerId: '' };

test('FND844-5 狩猎八向按实机键位推回地图，方向与目标位移一致', () => {
  for (const [keys, arrow] of [['d','→'],['ds','↘'],['s','↓'],['sa','↙'],['a','←'],['aw','↖'],['w','↑'],['wd','↗']] as const) {
    const input = new InputSource();
    input.screenRelative = true;
    for (const key of keys) input.press(key);
    const { moveX, moveY } = input.nextCmd();
    const mob = { ...slime, x: player.x + moveX * 10, y: player.y + moveY * 10 };
    const line = planHuntBearing(hunt, player, [mob], null, true, mapToStick);
    ok(line?.text.includes(arrow) === true && line.text.includes('点选') && !line.done, '摇杆方向 ' + arrow);
  }
});

test('FND844-6 只引导当前活野怪，选中优先，离场与换步撤掉方向', () => {
  const boar = { ...slime, id: 'mob_boar#2', mobId: 'mob_boar', x: 28 };
  const enemies = [boar, slime];
  const line = planHuntBearing(hunt, player, enemies, null, false, mapToStick);
  ok(line?.text.includes('甜莓果冻怪') === true && line.text.includes('约5格') && line.text.includes('空格打最近目标'), '最近一只');
  ok(planHuntBearing(hunt, player, enemies, boar.id, true, mapToStick)?.text.includes('野猪') === true, '保留玩家选中');
  eq(planHuntBearing(hunt, player, enemies, 'boss:other', true, mapToStick), null, '不覆盖其他选择');
  eq(planHuntBearing(hunt, player, [], null, true, mapToStick), null, '目标离场');
  eq(planHuntBearing(hunt, player, [{...slime,hp:0},{...boar,tameOwnerId:'u'}, {...slime,x:NaN},
    {...slime,mobId:'mob_sheep'}], null, true, mapToStick), null, '死亡、宠物、坐标失效或非指引物种');
  eq(planHuntBearing({...hunt,step:6,stepId:'boss'}, player, enemies, null, true, mapToStick), null, '已进入下一步');
  eq(planHuntBearing(hunt, {...player,hp:0}, enemies, null, true, mapToStick), null, '本人倒地');
  ok(planHuntBearing(hunt, player, [{...slime,...player}], null, true, mapToStick)?.text.includes('身旁') === true,
    '重合时不猜方向');
});

test('FND844-7 实际指引回调在第 5 步仍观察首锭，保留已接差事与采集提示', () => {
  const main = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  const start = main.indexOf('mainlineLine.setLocalObjective(');
  const source = main.slice(start, main.indexOf('\n  });', start) + 6);
  let read = 0;
  let delivered = false;
  const ledger = new Map<string, number>();
  const pick = { hud: { text: '采集', done: false }, gather: { x: 1, y: 2 } };
  const store = { localPlayerId: 'p', state: { players: [{ ...player, id: 'p', stateFlag: 0 }], wildlife: [slime] } };
  const session = { state: 'live', mainlineFrames: 4, ordinaryActionViewReady: true, connectionTerrain: { ready: true } };
  const load = new Function('mainlineLine','mainlineView','coarsePointer','firstPickNow','npcQuestProgress',
    'session','handle','playerId','STATE_FLAG_NAMES','selectedMob','planMainlineHud','mapToStick','stepsAtWelcome', 'return ' + source);
  const objective = load({ setLocalObjective: (fn: () => unknown) => fn }, hunt, true,
    () => { read++; return delivered ? null : pick; }, ledger, session, {store}, 'p', ['NORMAL'],
    () => null, planMainlineHud, mapToStick, 3);
  ok(objective().text.includes('果冻怪'), '尚未接的邀请不挡怪物');
  ledger.set('npc_carpenter', 1);
  eq(objective(), pick.hud, '已接差事的采集格可见');
  ledger.set('npc_carpenter', 2);
  eq(objective(), pick.hud, '交换过，尚未见证第一锭');
  delivered = true;
  ok(objective().text.includes('果冻怪'), '入包后恢复狩猎');
  eq(read, 4, '每帧观察交付');
  session.mainlineFrames = 3;
  eq(objective(), null, '本代主线尚未下发，不沿用上代方向');
  session.mainlineFrames = 4;
  session.ordinaryActionViewReady = false;
  eq(objective(), null, '旧入席不能指路');
});

test('FND844-8 普通地图的营地指引对应实际名单，外围能唤醒且不把玩家引到刷怪点上',()=>{
  const real=planCamps(overworld()).filter(c=>c.region==='meadow'&&c.roster.some(s=>s.mobId==='mob_slime_green'&&s.count>0));
  eq<readonly {x:number;y:number}[]>(FIRST_HUNT_CAMPS,real.map(({x,y})=>({x,y})),'逐一对照当前地图，不能把纯绵羊营地画进去');
  ok(real.length>0 && 24<CAMP_WAKE_DIST && 16>=CAMP_SPAWN_MIN_PLAYER_DIST+CAMP_RADIUS,'找到有余量的外围');
  const line=(x:number,y:number)=>planMainlineHud.huntCamp(hunt,{x,y,hp:10},mapToStick)!;
  const outer=line(234.5,186.5);
  ok(outer.text.includes('↗') && outer.text.includes('直线约30格') && !outer.done,'北边营地在地图正西');
  ok(line(224.5,186.5).text.includes('外围'),'外围不再往里指');
  ok(line(204.5,186.5).text.includes('稍远些'),'中心会妨碍补怪');
  eq(planMainlineHud.huntCamp(hunt,{...player,hp:0},mapToStick),null,'倒地收起');
  eq(planMainlineHud.huntCamp({...hunt,step:6},player,mapToStick),null,'换步收起');
});

test('FND844-9 原接线仅在普通岛本次已同步且无活目标时显示营地，保留选中优先',()=>{
  const main=readFileSync(new URL('../client/src/main.ts',import.meta.url),'utf8');
  const start=main.indexOf('mainlineLine.setLocalObjective(');
  const source=main.slice(start,main.indexOf('\n  });',start)+6);
  const me={...SPAWN_POINT,id:'p',stateFlag:0,hp:10};
  const state={roomId:'',players:[me],wildlife:[] as (typeof slime)[]};
  const store={localPlayerId:'p',state};
  const session={store,state:'live',serverContentClaim:'v1-unverified',mainlineFrames:4,
    ordinaryActionViewReady:true,connectionTerrain:{ready:true}};
  let selected:string|null=null, welcome:object|null={};
  const load=new Function('mainlineLine','mainlineView','coarsePointer','firstPickNow','npcQuestProgress',
    'session','handle','playerId','STATE_FLAG_NAMES','selectedMob','planMainlineHud','mapToStick','stepsAtWelcome',
    'currentTouchCraftWelcome','npcPromptWelcome','npcList','resolveSelection','bossList','predictor','return '+source);
  const read=load({setLocalObjective:(f:()=>unknown)=>f},hunt,true,()=>null,new Map(),session,
    {store},'p',['NORMAL'],()=>selected,planMainlineHud,mapToStick,3,
    ()=>({roomId:'play'}),()=>welcome,[{id:'npc_carpenter',quest:{id:'quest_first_pick'}}],
    ()=>({kind:'keep'}),[],{pos:me});
  eq(read(),null,'空底图尚未合入本人 FULL');
  state.roomId='play';
  session.store={...store};eq(read(),null,'另一只 store 不能指路');
  session.store=store;
  const scout=read();
  ok(scout.text.includes('暂未见猎物') && scout.text.includes('营地') && !scout.text.includes('「攻」'),'没有假怪');
  state.wildlife.push({...slime,x:257,y:260});
  ok(read().text.includes('「攻」') && !read().text.includes('营地'),'真实猎物优先');
  state.wildlife.length=0;
  selected='boss:kept';eq(read(),null,'保留的其他目标优先');
  selected=null;welcome=null;eq(read(),null,'旧居民帧不算');
  welcome={};state.roomId='other';eq(read(),null,'别的房间不套用营地');
  state.roomId='play';session.mainlineFrames=3;eq(read(),null,'等待本人本次主线');
});

test('FND844-10 手机第六步沿实际摇杆方向找祭坛，献祭与选中提示只看当前证据', () => {
  const main = readFileSync(new URL('../client/src/main.ts', import.meta.url), 'utf8');
  const start = main.indexOf('mainlineLine.setLocalObjective(');
  const source = main.slice(start, main.indexOf('\n  });', start) + 6);
  const step = { step: 6, stepId: 'boss', done: false, progress: 5 / 6 };
  const court = ORDINARY_MEADOW_BOBO_P1;
  const altar = ALTAR_PLACES.find(p => p.bossId === court.boss)!;
  const id = 'boss:' + court.boss;
  const me = { id: 'p', stateFlag: 0, hp: 10, x: altar.x + 30, y: altar.y };
  const state = { players: [me], bosses: [] as { id: string; bossId: string }[] };
  const current = { state: 'live', serverContentClaim: 'v1-unverified', mainlineFrames: 2 };
  const welcome = {}, bag = [{ id: court.item, count: 1 }];
  const prep = { welcome, bagFrame: {} as object | null, have: { '734': 1 } };
  const card = { bag, prompt: { owner: welcome, action: { kind: 'offer', place: altar } } };
  const stands: { bossId: string }[] = [];
  let live = false, selected: string | null = null, fresh = false, residents = true;
  const ledger = new Map<string, number>(), row = {};
  let leg: { dx: number; dy: number; steps: number } | null = { dx: -1, dy: 0, steps: 3 };
  let pick: { hud: { text: string } } | null = null;
  const load = new Function('mainlineLine','mainlineView','coarsePointer','firstPickNow','session','stepsAtWelcome',
    'jellyAltar','BOBO_FIRST_COURT','readOriginalBoboPrep','handle','playerId','STATE_FLAG_NAMES','BOSS_TARGET_PREFIX',
    'bossList','planMainlineHud','npcPromptWelcome','npcList','currentBossHudSource','selectedMob','ALTAR_USE_RANGE',
    'mapToStick','jellyOfferPaint','bag','sameAltar','npcQuestProgress','firstAltarLeg','predictor','chunkStore',
    'readPreferredBossHud','originalBoboPrepGoal','return ' + source);
  const read = (paint: typeof card | null = null, touch = true) => load(
    { setLocalObjective: (fn: () => unknown) => fn }, step, touch, () => pick, current, 1, altar, court, () => prep,
    { store: { state } }, 'p', ['NORMAL'], 'boss:', stands, planMainlineHud, () => residents ? welcome : null,
    [{ id: 'npc_carpenter', quest: { id: 'quest_first_pick' } }],
    (target: string) => live && target === id ? { place: altar, row } : null,
    () => selected, ALTAR_USE_RANGE, mapToStick, paint, bag, (a: object, b: object) => a === b,
    ledger, () => leg, {pos:me}, {}, () => fresh && selected === id ? {row} : null, originalBoboPrepGoal)();
  ok(read().text.includes('↗ 前段约3格'), '首段向地图正西，不能仍从镇子指右');
  leg = { dx: 1, dy: 0, steps: 2 };
  ok(read().text.includes('↙ 前段约2格'), '绕墙先向相反方向');
  leg = null;
  ok(read().text.includes('路段待核'), '缺路段不能直线穿墙');
  residents = false;
  ok(read().text.includes('镇右祭坛') && !read().text.includes('路段待核'), '缺居民帧沿用旧版');
  residents = true;
  eq(read(null, false), null, '键盘沿用原文');
  pick = { hud: { text: '差事' } };
  ok(read().text.includes('路段待核'), '尚未接的邀请让位');
  ledger.set('npc_carpenter', 1);
  eq(read(), pick.hud, '已接差事先行');
  pick = null;
  current.mainlineFrames = 1; eq(read(), null, '本次主线未到');
  current.mainlineFrames = 2; current.serverContentClaim = 'other'; eq(read(), null, '其它地图');
  current.serverContentClaim = 'v1-unverified'; prep.bagFrame = null; eq(read(), null, '无本人本次整包');
  prep.bagFrame = {}; me.hp = 0; eq(read(), null, '倒地');
  me.hp = 10; me.x = altar.x + ALTAR_USE_RANGE + 0.01;
  ok(read(card).text.includes('路段待核'), '按实距判范围，不按取整值');
  me.x = altar.x + ALTAR_USE_RANGE;
  ok(read().text.includes('等献祭卡'), '边界停止指路，不能让人点说话或拾取');
  ok(read({ ...card, bag: [...bag] }).text.includes('等献祭卡'), '同数旧包');
  ok(read({ ...card, prompt: { ...card.prompt, owner: {} } }).text.includes('等献祭卡'), '上次欢迎');
  ok(read(card).text.includes('点献祭提示卡'), '当帧原献祭卡');
  prep.have['734'] = 0;
  ok(read().text.includes('甜莓') && !read().text.includes('献祭'), '本人缺布丁时读材料');
  prep.have['734'] = 1;
  stands.push({ bossId: court.boss });
  ok(read(card).text.includes('核对'), '只有站位不劝重召或出手');
  prep.have['734'] = 0; stands.length = 0; state.bosses.push({ id, bossId: court.boss });
  ok(read().text.includes('核对'), '只有战斗行也不劝再做布丁');
  stands.push({ bossId: court.boss }); live = true; selected = 'boss:other';
  ok(read().text.includes('点选果冻国王') && !read().text.includes('「攻」'), '未选对不能直接打');
  selected = id;
  ok(read().text.includes('点选果冻国王'), '重连后旧选中编号不能代替本次点选');
  fresh = true;
  ok(read().text.includes('「攻」') && !read().done, '布丁已不在包里，当前选择可提示，不代通关');
  step.done = true; eq(read(), null, '完成帧优先');
});

test('FND844-11 从镇子到普通草甸原坛，用本人当前地块逐段复核台阶与落脚', () => {
  const world = overworld(), store = new ClientChunkStore();
  for (let cy = 15; cy <= 20; cy++) for (let cx = 12; cx <= 16; cx++) {
    const tiles = new Uint32Array(S * S);
    for (let y = 0; y < S; y++) {
      const start = (cy * S + y) * world.size + cx * S;
      tiles.set(world.tiles.subarray(start, start + S), y * S);
    }
    store.applyFrame({wireVersion: 1, bytesConsumed: 0, chunks: [{ cx, cy, version: 1, tiles }]});
  }
  const court = ORDINARY_MEADOW_BOBO_P1, owner = {};
  const read = createFirstAltarTrail(court, ALTAR_USE_RANGE);
  const me = { ...SPAWN_POINT, z: 0 };
  eq(read(owner, me, me, store, store), null, '没交画面的地块不能带路');
  store.clearDirty();
  let climbed = false;
  for (let i = 0; i < 300 && Math.hypot(me.x - court.x, me.y - court.y) > ALTAR_USE_RANGE; ++i) {
    const leg = read(owner, me, me, store, store);
    ok(leg !== null && (leg.dx === 0) !== (leg.dy === 0), '每次只走一轴，不直指实心坛或断在台阶前');
    const from = overworldCell(world, Math.floor(me.x), Math.floor(me.y))!;
    const x = me.x + leg!.dx, y = me.y + leg!.dy;
    const cell = overworldCell(world, Math.floor(x), Math.floor(y))!;
    const z = groundZOf(cell);
    if (z > me.z) {
      ok(STAIR_OBJS.has(from.obj), '升高必须从真阶出发');
      climbed = true;
    }
    Object.assign(me, { x, y, z });
  }
  ok(climbed && me.z === court.deckZ && Math.hypot(me.x - court.x, me.y - court.y) <= ALTAR_USE_RANGE,
    '到达祭坛附近的同层站位');
  eq(read(owner, me, me, store, store), null, '进入本人原提示卡范围即停');
});

test('FND844-12 台脚跨块，旧画面、同版换块、撤阶、水、压墙和拆坛均不得借旧路', () => {
  const court = ORDINARY_MEADOW_BOBO_P1;
  const read = createFirstAltarTrail(court, ALTAR_USE_RANGE);
  const blocks = new Map<string, StoredChunk>();
  const owner = {}, me = { x: 225.5, y: 312.5, z: 0 };
  const word = (obj: number, elev: number, base: number = BaseFluid.GRASS) => packTile({
    obj, elev, base, floor: floorSlotOfId(302), wire: 0, meta: 0,
  });
  for (const cx of [13, 14]) {
    const key = terrainChunkKey(cx, 19);
    const tiles = new Uint32Array(S * S).fill(word(351, 1));
    for (let x = 212; x <= 225; ++x) {
      if (Math.floor(x / S) !== cx) continue;
      tiles[8 * S + x % S] = word(x === 212 ? Landmark.ALTAR : x === 224 ? 377 : 0, x < 224 ? 2 : 1);
    }
    blocks.set(key, { key, cx, cy: 19, version: 1, tiles });
  }
  const west = terrainChunkKey(13, 19), east = terrainChunkKey(14, 19);
  const westBlock = blocks.get(west)!, eastBlock = blocks.get(east)!;
  const painted = new Map(blocks);
  const terrain = { get: (key: string) => blocks.get(key) };
  let rebuilding: string[] = [];
  const display = { get: (key: string) => painted.get(key), dirty: () => rebuilding };
  const step = () => read(owner, me, me, terrain, display);
  blocks.delete(west);
  eq(step(), null, '本代西块缺失，不借旧图');
  blocks.set(west, westBlock);
  ok(step()?.dx === -1, '补块后从真阶上台');
  eq(read(owner, me, { ...me, x: 224.5 }, terrain, display), null, '画面脚格不同');
  me.z = 1; eq(step(), null, '悬空'); me.z = 0;
  me.x = 225.9; eq(step(), null, '压墙退出豁免不是正向证据'); me.x = 225.5;
  const replace = (block: StoredChunk, x: number, tile: number) => {
    const tiles = block.tiles.slice();
    tiles[8 * S + x % S] = tile;
    const newer = { ...block, tiles };
    blocks.set(block.key, newer);
    return newer;
  };
  const identical = replace(eastBlock, 224, word(377, 1));
  eq(step(), null, '即使内容相同也要等新块交给画面');
  painted.set(east, identical); rebuilding = [east];
  eq(step(), null, '同块已到但重建未完成');
  rebuilding = []; ok(step() !== null, '重新核对');
  painted.set(east, replace(eastBlock, 224, word(0, 1)));
  eq(step(), null, '只有下台可行，不能倒推上台');
  painted.set(east, replace(eastBlock, 224, word(377, 1, BaseFluid.SHALLOW_WATER)));
  eq(step(), null, '水中木阶');
  blocks.set(east, eastBlock); painted.set(east, eastBlock);
  ok(step() !== null, '恢复干阶');
  // A straight west push hits the northwest corner even though an oblique
  // line to the next cell centre fits. Require a checked, short correction.
  const corner = { x: 219.09375, y: 312.33984375, z: 1 };
  const open = westBlock.tiles.slice();
  open[7 * S + 219 % S] = word(0, 2);
  const widened = { ...westBlock, tiles: open };
  blocks.set(west, widened); painted.set(west, widened);
  const shift = read(owner, corner, corner, terrain, display);
  ok(shift !== null && shift.dx === 0 && shift.dy > 0 && shift.steps === 0, '不向西撞墙，先往地图正南挪');
  const line = planMainlineHud.firstCourt({ ...hunt, step: 6, stepId: 'boss' }, { ...corner, hp: 1 },
    court, ALTAR_USE_RANGE, 'carry', mapToStick, shift)!;
  ok(line.text.includes('轻推 ↘') && !line.text.includes('前段约'), '提示实际摇杆方向，不显示未核的长距离');
  const aligned = { ...corner, y: corner.y + shift!.dy };
  ok(read(owner, aligned, aligned, terrain, display)!.dx < 0, '偏移已消除才向西');
  painted.set(west, replace(westBlock, 212, word(0, 2)));
  eq(step(), null, '拆掉原坛后旧路线立即失效');
});

test('FND844-13 从原炉携布丁走南路，晚到或未绘的中段不借旧图，恢复后可走到原坛', () => {
  const world = overworld(), store = new ClientChunkStore();
  for (let cy = 15; cy <= 24; cy++) for (let cx = 12; cx <= 17; cx++) {
    const tiles = new Uint32Array(S * S);
    for (let y = 0; y < S; y++) {
      const start = (cy * S + y) * world.size + cx * S;
      tiles.set(world.tiles.subarray(start, start + S), y * S);
    }
    store.applyFrame({wireVersion: 1, bytesConsumed: 0, chunks: [{ cx, cy, version: 1, tiles }]});
  }
  store.clearDirty();
  const oven = ORIGINAL_TOAST_OVEN, court = ORDINARY_MEADOW_BOBO_P1;
  const owner = {}, trail = createFirstAltarTrail(court, ALTAR_USE_RANGE);
  const site = overworldCell(world, oven.x, oven.y)!;
  eq(site.obj, oven.id, '原 #508');
  const me = { x: oven.x - .5, y: oven.y + .5, z: groundZOf(site) };
  eq(groundZOf(overworldCell(world, oven.x - 1, oven.y)!), me.z, '西侧相邻同层');
  const band = new Set([15, 16, 17].map(cx => terrainChunkKey(cx, 21)));
  let missing = false, dirty = false;
  const reads = new Set<string>();
  const terrain = { get(key: string) {
    reads.add(key);
    return missing && band.has(key) ? undefined : store.get(key);
  } };
  const display = { get: (key: string) => store.get(key), dirty: () => dirty ? [...band] : [] };
  const step = () => trail(owner, me, me, terrain, display);
  const near = { x: court.x + 6.5, y: court.y + .5, z: court.deckZ };
  ok(trail(owner, near, near, terrain, display) !== null, '先查坛外同层近点');
  // Both windows together fit in two expansion budgets, including a cold start.
  const finish = () => step() ?? step();
  ok(finish() !== null, '同一连接走远后可接着搜索到原炉');
  ok(reads.size <= 46, '只读镇子与糖屋重叠的两段');
  missing = true;
  eq(finish(), null, '南路中段仍在画面上，但本连接没收到');
  missing = false;
  dirty = true;
  eq(finish(), null, '补齐后尚未绘制，不能跨过缺口');
  dirty = false;
  const visited = new Set<string>();
  for (let i = 0; i < 400 && Math.hypot(me.x - court.x, me.y - court.y) > ALTAR_USE_RANGE; ++i) {
    const key = me.x + ',' + me.y;
    ok(!visited.has(key), '南路进入旧寻路区后不回头');
    visited.add(key);
    const leg = i === 0 ? finish() : step();
    ok(leg !== null && Math.abs(leg.dx) + Math.abs(leg.dy) === 1 && leg.steps >= 1 && leg.steps <= 6,
      '从格心沿已核实的一轴走一步');
    const before = overworldCell(world, Math.floor(me.x), Math.floor(me.y))!;
    me.x += leg!.dx;
    me.y += leg!.dy;
    const after = overworldCell(world, Math.floor(me.x), Math.floor(me.y))!;
    if (groundZOf(after) > me.z) ok(STAIR_OBJS.has(before.obj), '按原地形从下侧台阶上行');
    if (groundZOf(after) < me.z) ok(STAIR_OBJS.has(after.obj), '下行后仍有原阶可回');
    me.z = groundZOf(after);
  }
  ok(me.z === court.deckZ && Math.hypot(me.x - court.x, me.y - court.y) <= ALTAR_USE_RANGE,
    '从实炉旁走到同层献祭范围');
  eq(step(), null, '范围内停箭头，仍需玩家点原卡');
});

test('FND844-14 大片通地分次搜索，南路同版换块或换线均不能继承先前的搜索进度', () => {
  const court = ORDINARY_MEADOW_BOBO_P1, trail = createFirstAltarTrail(court, ALTAR_USE_RANGE);
  const me = { x: 281.5, y: 388.5, z: court.deckZ };
  const word = (obj: number) => packTile({ obj, elev: court.deckZ + 1, base: BaseFluid.GRASS,
    floor: floorSlotOfId(302), wire: 0, meta: 0 });
  const blocks = new Map<string, StoredChunk>();
  for (let cy = 15; cy <= 24; cy++) for (let cx = 12; cx <= 17; cx++) {
    const key = terrainChunkKey(cx, cy), tiles = new Uint32Array(S * S).fill(word(0));
    if (cx === Math.floor(court.x / S) && cy === Math.floor(court.y / S)) {
      tiles[(court.y % S) * S + court.x % S] = word(Landmark.ALTAR);
    }
    blocks.set(key, { key, cx, cy, version: 1, tiles });
  }
  const painted = new Map(blocks);
  const display = { get: (key: string) => painted.get(key), dirty: () => [] };
  let owner = {};
  const read = () => trail(owner, me, me, blocks, display);
  eq(read(), null, '远端超过一次扩展上限，不能预支箭头');
  owner = {};
  eq(read(), null, '换线后即使块相同也要重查');
  ok(read() !== null, '下一次沿队列续查到远端');
  const key = terrainChunkKey(17, 24), original = blocks.get(key)!;
  const replacement = { ...original, tiles: original.tiles.slice() };
  blocks.set(key, replacement);
  eq(read(), null, '原炉本块换了但画面未换，立即收箭头');
  painted.set(key, replacement);
  eq(read(), null, '换块重建后只查第一段队列');
  ok(read() !== null, '重查完成后恢复');
});

report('WS-FND-844-screen-relative-move');
