import type { GameOptions, GameState, RuleVariants } from './types';

type VariantKey = keyof RuleVariants;

/** Every variant, in the order the game lists them, with its address-bar name and its name for players. */
const VARIANTS: { key: VariantKey; query: string; label: string }[] = [
  { key: 'singlePromotion', query: 'one-crown', label: 'One crown per arrival' },
  { key: 'pawnMiddleKings', query: 'pawn-kings', label: 'd7 and e7 start as pawns' },
  { key: 'oneMoveOpening', query: 'one-move', label: 'Chess opens with one move' },
  { key: 'noBackRankDouble', query: 'no-double', label: 'No two-square move from the back rank' },
];

/** The variants that are on, or undefined for the standard rules — so a standard game stores no variants field. */
export function activeVariants(v: RuleVariants | undefined): RuleVariants | undefined {
  if (v === undefined) {
    return undefined;
  }
  const out: RuleVariants = {};
  let any = false;
  for (const { key } of VARIANTS) {
    if (v[key] === true) {
      out[key] = true;
      any = true;
    }
  }
  if (!any) {
    return undefined;
  }
  return out;
}

/** Game options with the given variants, leaving the field out for the standard rules. */
export function optionsWith(chessColour: GameOptions['chessColour'], variants: RuleVariants | undefined): GameOptions {
  const options: GameOptions = { chessColour };
  const active = activeVariants(variants);
  if (active !== undefined) {
    options.variants = active;
  }
  return options;
}

/** A copy of `s` played under `variants`: for a position code, which carries no rules of its own. */
export function withVariants(s: GameState, variants: RuleVariants | undefined): GameState {
  return { ...s, options: optionsWith(s.options.chessColour, variants) };
}

/** The address-bar form, e.g. `one-crown,one-move`; empty for the standard rules. */
export function variantsToQuery(v: RuleVariants | undefined): string {
  return VARIANTS.filter(({ key }) => v?.[key] === true).map(({ query }) => query).join(',');
}

/** Reads the address-bar form; unknown names are ignored. */
export function variantsFromQuery(text: string | null): RuleVariants | undefined {
  if (text === null) {
    return undefined;
  }
  const names = text.split(',');
  const v: RuleVariants = {};
  for (const { key, query } of VARIANTS) {
    if (names.includes(query)) {
      v[key] = true;
    }
  }
  return activeVariants(v);
}

/** The players' names of the variants that are on. */
export function describeVariants(v: RuleVariants | undefined): string[] {
  return VARIANTS.filter(({ key }) => v?.[key] === true).map(({ label }) => label);
}

/** The variants a player can choose, in order, with their names. */
export function variantChoices(): { key: VariantKey; label: string }[] {
  return VARIANTS.map(({ key, label }) => ({ key, label }));
}
