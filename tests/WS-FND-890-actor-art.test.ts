/**
 * WS-FND-890:玩家、果冻怪、果冻国王、绵羊、野猪换成原画立牌;盖住主角的野怪要看得穿。
 *
 * 实测(2026-12-27,390×844):换图后野猪贴身时把主角几乎整个盖住,只露出帽尖。
 */
import { eq, near, ok, report, test } from '../shared/testing/harness.ts';
import { readFileSync } from 'node:fs';
// @ts-expect-error three 没有类型声明文件(与 WS-FND-243 同一处理,不是笔误)
import * as THREE from 'three';
import {
  BOAR_ART, COVER_OPACITY, JELLY_KING_ART, PLAYER_ART, SHEEP_ART, SLIME_ART,
  bossArt, entityArt, playerArt,
} from '../client/src/stage/actor_art.ts';
import { createActorArtLayer, createSpriteFx } from '../client/src/three/sprite_fx_layer.ts';

/* Node 没有 Image:给一个一赋 src 就加载完的替身,尺寸 200×100。 */
class LoadedImage {
  naturalWidth = 200;
  naturalHeight = 100;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_url: string) { this.onload?.(); }
}
(globalThis as { Image?: unknown }).Image = LoadedImage;

/** 镜头沿 -Z 看:z 越大越靠前。 */
const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
camera.position.set(0, 0, 10);
camera.updateMatrixWorld();

const sprite = (x: number, z: number, data: Record<string, string> = {}, opacity = 1): THREE.Sprite => {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xffffff, transparent: true, opacity }));
  sp.position.set(x, 0, z);
  Object.assign(sp.userData, data);
  return sp;
};
const boar = { kind: 'mob', label: 'mob_boar' };
const player = sprite(0, 0);
const front = sprite(0, 1, boar);
const back = sprite(0.1, -1, boar);
const aside = sprite(8, 1, boar);
const friend = sprite(0, 1, { kind: 'player', label: 'u2' });
const block = sprite(0, 1, { kind: 'mob', label: 'mob_unknown' }, 0.9);
const entities = new Map<string, THREE.Sprite>([
  ['mob:boar#1', front], ['mob:boar#2', back], ['mob:boar#3', aside],
  ['player:u2', friend], ['mob:unknown#1', block],
]);

const fx = createSpriteFx();
const layer = createActorArtLayer({ character: 2, mob: 2, boss: 4 });
const tint = new THREE.Color(1, 1, 1);
/* 生产顺序:特效层逐立牌收尾(给每张立牌一份自己的材质),再跑原画层。 */
const frame = (): void => {
  fx.beginFrame();
  for (const [key, sp] of entities) fx.step(key, sp, sp.position.x, 0, Number.NaN, 0, 0.016);
  fx.endFrame();
  layer.step(player, 'me', entities, new Map(), camera, tint);
};
for (let i = 0; i < 3; i += 1) frame();
const covered = {
  front: front.material.opacity, back: back.material.opacity, aside: aside.material.opacity,
  friend: friend.material.opacity, block: block.material.opacity,
};
player.position.x = -8;
frame();
const afterLeaving = front.material.opacity;

test('FND890-1 名单:五种角色各有原画,名单外的照旧走图集格', () => {
  eq(entityArt('mob', 'mob_boar', 'a'), BOAR_ART);
  eq(entityArt('mob', 'mob_slime_green', 'a'), SLIME_ART);
  eq(entityArt('pet', 'mob_sheep', 'a'), SHEEP_ART);
  eq(entityArt('mob', 'mob_unknown', 'a'), null);
  eq(entityArt('player', 'u2', 'u2'), playerArt('u2'));
  eq(bossArt('boss:boss_jelly_king'), JELLY_KING_ART);
  eq(bossArt('boss:other'), null);
});

test('FND890-2 每条原画都有图', () => {
  for (const spec of [...PLAYER_ART, SLIME_ART, SHEEP_ART, BOAR_ART, JELLY_KING_ART]) {
    const bytes = readFileSync(new URL(`../assets/${spec.url}`, import.meta.url));
    eq(bytes.subarray(1, 4).toString('latin1'), 'PNG', spec.url);
  }
});

test('FND890-3 换皮后按原图长宽比摆,别的玩家与主角同一套', () => {
  for (const sp of [front, friend]) ok(sp.userData.dressed === true, '应已换皮');
  near(front.scale.x / front.scale.y, 2, 1e-6);
  ok(block.userData.dressed !== true, '名单外的不换');
});

test('FND890-4 ★ 只有盖住主角的野怪变淡,同款的另几只不受牵连', () => {
  eq(covered.front, COVER_OPACITY, '在前且相交');
  eq(covered.back, 1, '在主角身后');
  eq(covered.aside, 1, '在前但不相交');
  eq(covered.friend, 1, '别的玩家不淡');
  eq(covered.block, 0.9, '没换图的色块不归这一层管');
});

test('FND890-5 主角走开后恢复', () => {
  eq(afterLeaving, 1);
});

test('FND890-6 接线:原画层排在特效层收尾之后,图拷进构建产物', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  const end = boot.indexOf('spriteFx.endFrame()');
  ok(end > 0 && boot.indexOf('actorArt.step(') > end, 'actorArt.step 应在 spriteFx.endFrame 之后');
  const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
  ok(vite.includes("copyArtDirPlugin('actor'"), '构建应拷 assets/actor');
});

test('FND890-7 贴身谈话只淡化挡住本人的居民，换图与主角隐去后逐帧重算', () => {
  const me = sprite(0, 0);
  const carpenter = sprite(0, 1);
  const neighbor = sprite(0, -1);
  const hidden = sprite(0, 2);
  const atlas = carpenter.material;
  neighbor.material = atlas;
  hidden.material = atlas;
  hidden.visible = false;
  const residents = new Map([['carpenter', carpenter], ['neighbor', neighbor], ['hidden', hidden]]);
  const localFx = createSpriteFx();
  const localArt = createActorArtLayer({ character: 2, mob: 2, boss: 4 });
  const tick = () => {
    localFx.beginFrame();
    for (const [id, sp] of residents) {
      if (sp.visible) localFx.step('npc:' + id, sp, sp.position.x, sp.position.y, Number.NaN, 0, 0.016);
    }
    localFx.endFrame();
    localArt.step(me, '', new Map(), new Map(), camera, tint, residents);
  };
  tick();
  eq(carpenter.material.opacity, COVER_OPACITY, '图集居民挡在前面');
  eq(neighbor.material.opacity, 1, '同款居民在身后');
  eq(atlas.opacity, 1, '隐藏居民没有克隆，不可污染共享图集');
  const art = new THREE.SpriteMaterial({ transparent: true });
  carpenter.material = art;
  tick();
  eq(carpenter.material.opacity, COVER_OPACITY, '异步换成原画仍遮挡');
  eq(art.opacity, 1, '原画缓存原样');
  me.visible = false;
  tick();
  eq(carpenter.material.opacity, 1, '主角隐藏时还原');
  me.visible = true;
  tick();
  eq(carpenter.material.opacity, COVER_OPACITY, '主角重新出现');
  carpenter.position.x = 6;
  tick();
  eq(carpenter.material.opacity, 1, '居民走开时还原');
  localFx.dispose();
  localArt.dispose();
});

test('FND890-8 居民在本帧滑动与材质克隆之后才参加遮挡计算', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  const start = boot.indexOf('const endSpriteFx =');
  const moved = boot.indexOf('glideNpcInto(shown, n.x, n.y, frameDtSec)', start);
  const cloned = boot.indexOf('spriteFx.step(`npc:${n.id}`', moved);
  const end = boot.indexOf('spriteFx.endFrame()', cloned);
  const applied = boot.indexOf('actorArt.step(playerMarker, authority.localPlayerId, entitySprites, bossSprites, camera, propTint, npcSprites)', end);
  ok(start >= 0 && moved > start && cloned > moved && end > cloned && applied > end, '使用同帧居民和相机');
});

test('FND890-9 主角换图当帧立即按新宽度判断居民遮挡', () => {
  const me = sprite(0, 0);
  const resident = sprite(1.9, 1);
  const localFx = createSpriteFx();
  const localArt = createActorArtLayer({ character: 2, mob: 2, boss: 4 });
  const tick = () => {
    localFx.beginFrame();
    localFx.step('local-player:self', me, 0, 0, Number.NaN, 0, 0.016);
    localFx.step('npc:postman', resident, 1.9, 0, Number.NaN, 0, 0.016);
    localFx.endFrame();
    localArt.step(me, 'me', new Map(), new Map(), camera, tint, new Map([['postman', resident]]));
  };
  tick();
  eq(me.scale.x, 1, '原画首次请求暂用图集');
  eq(resident.material.opacity, 1, '旧宽度不相交');
  tick();
  ok(me.userData.dressed === true && me.scale.x > 3, '原画换上');
  eq(resident.material.opacity, COVER_OPACITY, '换上原画的这一帧已经相交');
  localFx.dispose();
  localArt.dispose();
});

report('WS-FND-890');
