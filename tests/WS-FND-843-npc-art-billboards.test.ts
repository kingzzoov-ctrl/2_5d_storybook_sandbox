/**
 * WS-FND-843:故事居民的原画立牌(`docs/CR-DRAFT-NPC-LOOK.md` S1,D2=A 保持原画)。
 * 只收自然站姿的原画:T 字设定图是设计时看造型用的(用户 2026-12-26),不进游戏;
 * 还没有自然站姿图的居民先走图集。
 *
 * 前半段是行为判据(名单、取图路径、缩放、脚底对齐、图片本身);
 * 后半段钉接线:`boot.ts` 的立牌路径要浏览器才能跑,这里只能按源码文本钉,
 * 画面效果另由真浏览器截图取证,本套件不代替它。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { ATLAS_ANCHOR_Y } from '../client/src/stage/assembly_math.ts';
import {
  NPC_ART_CENTER_Y, NPC_ART_HEIGHT_RATIO, NPC_ART_IDS, npcArtScale, npcArtUrl,
} from '../client/src/stage/npc_art.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
/* 去掉注释再钉:把实现注释掉不能算还在。 */
const code = (rel: string): string =>
  read(rel).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
const count = (s: string, needle: string): number => s.split(needle).length - 1;

const artIds = readdirSync(join(ROOT, 'assets/npc'))
  .filter((f) => f.endsWith('.png'))
  .map((f) => f.slice(0, -4))
  .sort();

test('FND843-1 名单与素材一一对应且都是故事居民,其余居民不走整图', () => {
  const story = [...code('server/src/npc/story_npcs.ts').matchAll(/\bid: *'(npc_[a-z0-9_]+)'/g)]
    .map((m) => m[1]!)
    .sort();
  eq(story.length, 16, '前提:故事居民 16 位');
  eq([...NPC_ART_IDS].sort(), artIds, '名单与 assets/npc 里的文件一一对应');
  eq(artIds.length, 12, '现有自然站姿原画 12 张(每补一张加一)');
  for (const id of artIds) {
    ok(story.includes(id), `${id} 是故事居民`);
    eq(npcArtUrl(id), `npc/${id}.png`, `${id} 走整图`);
  }
  for (const id of [...story.filter((s) => !artIds.includes(s)), 'npc_mayor', 'npc_carpenter', '']) {
    eq(npcArtUrl(id), null, `「${id}」没有原画,仍走图集`);
  }
});

test('FND843-2 图片是缩好的带透明通道小图(高 256,RGBA),且不是 T 字图', () => {
  for (const id of artIds) {
    const png = readFileSync(join(ROOT, 'assets/npc', `${id}.png`));
    eq(png.readUInt32BE(20), 256, `${id} 高 256(原尺寸大图不许进包)`);
    eq(png[25], 6, `${id} 是 RGBA(不带米白底色块)`);
    /* 裁到包围盒后,T 字图两臂平举、宽约为高的 0.75;现有自然站姿图都在 0.55 以下。 */
    ok(png.readUInt32BE(16) <= 256 * 0.6, `${id} 是自然站姿(实际宽 ${png.readUInt32BE(16)})`);
  }
});

test('FND843-3 缩放保持宽高比;脚底与图集角色格对齐', () => {
  eq(npcArtScale(190, 256, 2), { x: 2 * 190 / 256, y: 2 }, '按给定高度等比缩放');
  for (const [w, h, height] of [[0, 256, 2], [190, 0, 2], [190, 256, 0], [NaN, 256, 2]] as const) {
    eq(npcArtScale(w, h, height), null, `非法尺寸 ${w}x${h}@${height} ⇒ null`);
  }
  eq(NPC_ART_HEIGHT_RATIO, 58 / 64, '身高取角色格的内容高 58/64');
  /* 图集角色格 320..325 的鞋底下沿在第 61 行(透明通道包围盒实测),低于锚点 ATLAS_ANCHOR_Y。
     原画的下边缘就是鞋底,要落到同一条线上。 */
  const atlasFootBelowAnchor = 61 / 64 - ATLAS_ANCHOR_Y;
  ok(Math.abs(NPC_ART_CENTER_Y * NPC_ART_HEIGHT_RATIO - atlasFootBelowAnchor) < 0.002,
    `原画鞋底与图集鞋底同线(实际 ${NPC_ART_CENTER_Y * NPC_ART_HEIGHT_RATIO},应为 ${atlasFootBelowAnchor})`);
});

test('FND843-4 boot.ts:立牌优先用原画,锚点、尺寸、名牌和头顶标记跟着原画走', () => {
  const boot = code('client/src/three/boot.ts');
  for (const needle of [
    'const art = npcArtOf(p.id);',
    'let material = art === null ? null : art.material;',
    'sp.material = material;',
    'sp.center.set(SPRITE_CENTER_X, art === null ? SPRITE_CENTER_Y : art.centerY);',
    'sp.userData.headRatio = art === null ? undefined : 1 - art.centerY;',
    'sp.scale.set(art?.width ?? CHARACTER_SIZE_WORLD, art?.height ?? CHARACTER_SIZE_WORLD, 1);',
    'npcArtScale(img.naturalWidth, img.naturalHeight, CHARACTER_SIZE_WORLD * NPC_ART_HEIGHT_RATIO)',
  ]) eq(count(boot, needle), 1, `接线恰 1 处:${needle}`);
  eq(count(boot, 'sp.scale.y * headRatioOf(sp)'), 2, '名牌与头顶标记两处都按原画头顶摆');
});

test('FND843-5 boot.ts:到图即刷新,昼夜乘色与卸载释放都覆盖原画材质', () => {
  const boot = code('client/src/three/boot.ts');
  ok(/npcArt\.set\(id, \{[^}]*centerY: NPC_ART_CENTER_Y \}\);\s*refreshNpcSprites\(\);/.test(boot), '图到了立刻换上');
  ok(/map: tex, transparent: true \}\);\s*material\.color\.copy\(propTint\);/.test(boot), '新建材质带上当前乘色');
  ok(boot.includes('for (const a of npcArt.values()) a?.material.color.copy(propTint);'), '每帧乘色覆盖原画');
  ok(boot.includes('npcArtClosed = true;'), '卸载后迟到的图不再建材质');
  ok(boot.includes('a?.material.map?.dispose(); a?.material.dispose();'), '贴图与材质都释放');
});

test('FND843-6 打包:原画复制插件已挂上', () => {
  ok(/plugins: \[[^\]]*copyNpcArtPlugin\(\)/.test(code('vite.config.ts')), 'copyNpcArtPlugin 在 plugins 里');
});

report('WS-FND-843-npc-art-billboards');
