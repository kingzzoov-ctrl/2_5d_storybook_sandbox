/**
 * WS-FND-695 —— `buildIcon` 面对脏缓存行(剪影未知 / 样式缺失 / 矩阵非法)时不许抛错,必须回退到规范美术
 *
 * 为什么要有它:`buildIcon` 的注释承诺「矩阵不合法时自动回退到该剪影的规范美术,玩家永远看不到空气立牌」,
 * 但这个承诺只兑现了一半:矩阵坏了会回退,**剪影或样式坏了会直接抛 TypeError**(未知剪影时
 * `SILHOUETTE_ART[silhouette]` 为 undefined,`rasterizePixelIcon` 读它的第 0 行;样式为 undefined 时
 * `paletteFrom` 读 `style.primary_color_hex`)。已入库的配方缓存行是 JSON,schema 可能来自旧版本或被写脏,
 * 这些行经 `forge()` 缓存命中 → `buildIcon` 时,抛错会把整次炼金打成失败,而不是给玩家一个能看见的立牌。
 *
 * 钉死的行为:
 *   · 剪影不是九个枚举值之一(含 undefined / null / 数字 / 原型链键名):回退到 GIZMO(与降级器 `FALLBACK_RULE` 同口径);
 *   · 样式缺失或不是对象:用默认调色(DEFAULT_PRIMARY / SECONDARY / OUTLINE);
 *   · 矩阵合法而剪影未知:用矩阵本身,不因为剪影未知就丢掉玩家的图;
 *   · 已知剪影的行为**逐字节不变**(负对照:防止有人图省事把所有输入都归一成 GIZMO);
 *   · 任何脏输入组合都不抛、都有 ≥ MIN_INK_PIXELS 个墨点、数据长 1024。
 *
 * 怎么变红:删掉 `buildIcon` 里的剪影归一 ⇒ A1 / A2 / A3 / A6 抛错;删掉样式兜底 ⇒ A4 / A6 抛错;
 * 把所有剪影都归一成 GIZMO ⇒ A5 红;矩阵合法时也丢弃矩阵 ⇒ A3 红。
 *
 * `test()` 不等待 async 回调,这里全部写同步。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseSilhouette } from '../shared/types/alchemy.ts';
import {
  DEFAULT_OUTLINE,
  DEFAULT_PRIMARY,
  DEFAULT_SECONDARY,
  ICON_BYTES,
  MIN_INK_PIXELS,
  SILHOUETTE_ART,
  buildIcon,
  canonicalArt,
  paletteFrom,
  rasterizePixelIcon,
} from '../server/src/alchemy/pixel_icon.ts';

const STYLE = { primary_color_hex: '#4d5a66', secondary_color_hex: '#9fd7c8', outline_color_hex: '#161d24' };
const SILS = Object.values(BaseSilhouette) as BaseSilhouette[];

/** 脏剪影:枚举外的各种值。`constructor` / `__proto__` 专门防「用 in 判存在」被原型链骗过。 */
const DIRTY_SILHOUETTES: unknown[] = [undefined, null, '', 'NOPE', 'sword', 5, {}, 'constructor', '__proto__', 'toString'];
/** 脏样式。 */
const DIRTY_STYLES: unknown[] = [undefined, null, 'x', 7, {}, { primary_color_hex: 5 }];
/** 脏矩阵(都不是合法的 16×16)。 */
const DIRTY_MATRICES: unknown[] = [undefined, null, [], 'abc', {}, ['1111'], Array.from({ length: 16 }, () => 'zzzzzzzzzzzzzzzz')];

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** 期望的 GIZMO 规范立牌(用公开的光栅化入口独立算一遍,不经过 buildIcon)。 */
function expectedGizmo(style: typeof STYLE = STYLE): Uint8Array {
  return rasterizePixelIcon(SILHOUETTE_ART.GIZMO, paletteFrom(style)).data;
}

test('A1 剪影未知 + 矩阵非法:不抛,回退到 GIZMO 规范美术,silhouette 报 GIZMO', () => {
  const r = buildIcon(undefined, 'NOPE' as never, STYLE, 'k');
  eq(r.silhouette, 'GIZMO', '回报的剪影');
  eq(r.check.ok, false, '矩阵本身仍如实判为不合法');
  ok(bytesEqual(r.raster.data, expectedGizmo()), '像素必须是 GIZMO 规范美术');
});

test('A2 十种脏剪影逐个:都不抛、都回退 GIZMO、像素与 GIZMO 规范美术逐字节相同', () => {
  let n = 0;
  for (const s of DIRTY_SILHOUETTES) {
    let r: ReturnType<typeof buildIcon> | null = null;
    let err = '';
    try { r = buildIcon(undefined, s as never, STYLE, 'k'); } catch (e) { err = (e as Error).message; }
    ok(r !== null, `剪影 ${String(s)} 不许抛:${err}`);
    if (!r) continue;
    eq(r.silhouette, 'GIZMO', `剪影 ${String(s)} 的回报`);
    ok(bytesEqual(r.raster.data, expectedGizmo()), `剪影 ${String(s)} 的像素`);
    n += 1;
  }
  eq(n, DIRTY_SILHOUETTES.length, '防循环写空:十种全部走到');
});

test('A3 矩阵合法而剪影未知:用矩阵本身,不因为剪影未知就丢掉玩家的图', () => {
  const mine = canonicalArt('HAMMER');
  const r = buildIcon(mine, 'NOPE' as never, STYLE, 'k');
  eq(r.check.ok, true, '矩阵合法');
  eq(r.silhouette, 'GIZMO', '剪影归一');
  ok(bytesEqual(r.raster.data, rasterizePixelIcon(mine, paletteFrom(STYLE)).data), '像素必须是传入矩阵');
  ok(!bytesEqual(r.raster.data, expectedGizmo()), '负对照:这张图不是 GIZMO');
});

test('A4 样式缺失或不是对象:不抛,用默认调色', () => {
  let n = 0;
  for (const st of DIRTY_STYLES) {
    let r: ReturnType<typeof buildIcon> | null = null;
    let err = '';
    try { r = buildIcon(undefined, 'SWORD', st as never, 'k'); } catch (e) { err = (e as Error).message; }
    ok(r !== null, `样式 ${JSON.stringify(st)} 不许抛:${err}`);
    if (!r) continue;
    eq(r.payload.palette.outline, DEFAULT_OUTLINE, `样式 ${JSON.stringify(st)} 的轮廓色`);
    n += 1;
  }
  eq(n, DIRTY_STYLES.length, '防循环写空');
  /* 全缺失时三色都是默认值 */
  const r = buildIcon(undefined, 'SWORD', undefined as never, 'k');
  eq(r.payload.palette.primary, DEFAULT_PRIMARY, '主色默认');
  eq(r.payload.palette.secondary, DEFAULT_SECONDARY, '副色默认');
  eq(r.payload.palette.outline, DEFAULT_OUTLINE, '轮廓色默认');
  /* 缺失样式下像素等于「用默认调色光栅化 SWORD 规范美术」 */
  const expect = rasterizePixelIcon(
    SILHOUETTE_ART.SWORD,
    paletteFrom({ primary_color_hex: DEFAULT_PRIMARY, secondary_color_hex: DEFAULT_SECONDARY, outline_color_hex: DEFAULT_OUTLINE }),
  ).data;
  ok(bytesEqual(r.raster.data, expect), '默认调色下的 SWORD 像素');
});

test('A5 负对照:九个已知剪影的行为逐字节不变(不许把所有输入都归一成 GIZMO)', () => {
  eq(SILS.length, 9, '九个剪影');
  for (const s of SILS) {
    const canon = rasterizePixelIcon(SILHOUETTE_ART[s], paletteFrom(STYLE)).data;
    const viaBad = buildIcon(undefined, s, STYLE, 'k');
    eq(viaBad.silhouette, s, `${s} 矩阵缺失时回报原剪影`);
    ok(bytesEqual(viaBad.raster.data, canon), `${s} 矩阵缺失 ⇒ 该剪影的规范美术`);
    const viaOwn = buildIcon(canonicalArt(s), s, STYLE, 'k');
    eq(viaOwn.silhouette, s, `${s} 矩阵合法时回报原剪影`);
    ok(bytesEqual(viaOwn.raster.data, canon), `${s} 矩阵合法 ⇒ 矩阵本身`);
  }
  /* 九个规范美术两两不同,否则上面的逐字节比较证明不了「没有被归一」 */
  const seen = new Set(SILS.map((s) => Array.from(SILHOUETTE_ART[s]).join('|')));
  eq(seen.size, 9, '九个规范美术互不相同');
});

test('A6 脏矩阵 × 脏剪影 × 脏样式的全组合:永远不抛、永远有立牌', () => {
  let n = 0;
  for (const m of DIRTY_MATRICES) {
    for (const s of DIRTY_SILHOUETTES) {
      for (const st of DIRTY_STYLES) {
        let r: ReturnType<typeof buildIcon> | null = null;
        let err = '';
        try { r = buildIcon(m as never, s as never, st as never, 'k'); } catch (e) { err = (e as Error).message; }
        ok(r !== null, `组合 ${JSON.stringify(m)} / ${String(s)} / ${JSON.stringify(st)} 不许抛:${err}`);
        if (!r) continue;
        eq(r.raster.data.length, ICON_BYTES, '数据长度 1024');
        ok(r.raster.inkPixels >= MIN_INK_PIXELS, `墨点 ${r.raster.inkPixels} 不得少于 ${MIN_INK_PIXELS}`);
        n += 1;
      }
    }
  }
  eq(n, DIRTY_MATRICES.length * DIRTY_SILHOUETTES.length * DIRTY_STYLES.length, '防循环写空:组合全部走到');
});

report('WS-FND-695');
