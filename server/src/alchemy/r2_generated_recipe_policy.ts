import { types } from 'node:util';
import { checkGate } from './gate.ts';

/** Closed game-only R2 authoring vocabulary. Neither previews nor definitions
 * are V1 item IDs, game actions, a model provenance claim, or permission to pay. */
export const R2_RECIPE_REVIEW = 'r2-charm-review@1';
export const R2_RECIPE_ORIGIN = 'offline-procedural@1';
export const R2_RECIPE_MATERIALS = Object.freeze([101, 106, 118, 121] as const);
type Ingredient = (typeof R2_RECIPE_MATERIALS)[number];
type Palette = 'mist' | 'ochre' | 'berry' | 'moss';
const shapes = {
  101: ['松纹', '年轮'], 106: ['云母', '圆石'],
  118: ['风草', '结穗'], 121: ['甜莓', '莓露'],
} as const;
const palettes: Record<Ingredient, Palette> = { 101: 'ochre', 106: 'mist', 118: 'moss', 121: 'berry' };

export interface R2ReviewedRecipe {
  readonly recipeKey: string;
  readonly review: typeof R2_RECIPE_REVIEW;
  readonly itemKey: string;
  readonly archetype: 'keepsake-charm';
  readonly label: string;
  readonly palette: Palette;
}

/** Approve only a small material economy, and require the real game gate to
 * pass as-is. No substitutions, dew, opaque oddities, or inferred materials. */
export function normalizeR2RecipeMaterials(input: readonly number[]): readonly Ingredient[] | null {
  if (types.isProxy(input) || !Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype ||
      input.length < 2 || input.length > 3 || Reflect.ownKeys(input).length !== input.length + 1) return null;
  const items: Ingredient[] = [];
  for (let i = 0; i < input.length; i++) {
    const d = Object.getOwnPropertyDescriptor(input, i);
    if (!d || !('value' in d) || !R2_RECIPE_MATERIALS.includes(d.value as Ingredient)) return null;
    items.push(d.value as Ingredient);
  }
  items.sort((a, b) => a - b);
  const gate = checkGate({ itemIds: items });
  return gate.code === 'PASS' && !gate.usesDew && gate.materialIds.join('_') === items.join('_') ? Object.freeze(items) : null;
}
function style(items: readonly Ingredient[]) {
  const i = items.reduce((p, n, step) => p * 5 + (step + 3) * n, 7);
  const lead = items[i % items.length]!, tail = items[(i + 1) % items.length]!;
  return {
    label: shapes[lead][i % 2]! + shapes[tail][Math.floor(i / 3) % 2]! + '纪念坠',
    palette: palettes[tail],
  };
}

/** A real deterministic offline draft, generated from ingredient tags and the
 * reviewed vocabulary. It does not import or invoke a learned model. */
export function draftR2RecipeOffline(input: readonly number[]): string | null {
  const items = normalizeR2RecipeMaterials(input);
  return items && JSON.stringify({ ...style(items), archetype: 'keepsake-charm' });
}

/** Data only: consumes bounded raw JSON text, never executes producer objects,
 * and approves only closed text/visuals for this exact recipe. Extra fields
 * (effect, origin, cost, ID, commands, links, HTML, etc.) are not accepted. */
export function reviewR2RecipeDraft(input: readonly number[], json: unknown): R2ReviewedRecipe | null {
  if (typeof json !== 'string' || json.length > 160) return null;
  const items = normalizeR2RecipeMaterials(input);
  if (!items) return null;
  let draft: unknown;
  try { draft = JSON.parse(json); } catch { return null; }
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return null;
  const { label, palette } = style(items);
  const d = draft as Record<string, unknown>;
  if (Object.keys(d).length !== 3 || !['label','palette','archetype'].every(k => Object.hasOwn(d,k)) ||
      d.label !== label || d.palette !== palette || d.archetype !== 'keepsake-charm') return null;
  const recipeKey = items.join('_');
  return Object.freeze({
    recipeKey, review: R2_RECIPE_REVIEW, itemKey: 'r2:charm@1/' + recipeKey,
    archetype: 'keepsake-charm', label, palette,
  });
}
