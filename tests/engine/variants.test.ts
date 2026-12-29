import { describe, expect, it } from 'vitest';
import { applyRaw } from '../../src/engine/apply';
import { newGame } from '../../src/engine/board';
import { applyMove, legalMoves, replay } from '../../src/engine/rules';
import type { DiagDir, GameState, Move, RuleVariants } from '../../src/engine/types';
import { activeVariants, describeVariants, variantsFromQuery, variantsToQuery, withVariants } from '../../src/engine/variants';
import { at, position, stackAt } from './helpers';

const step = (from: string, count: number, to: string): Move => ({ side: 'checkers', kind: 'step', from: at(from), count, to: at(to) });
const jump = (from: string, dist: number, dirs: DiagDir[]): Move => ({ side: 'checkers', kind: 'jump', from: at(from), dist, dirs });
const withRules = (variants: RuleVariants): Partial<GameState> => ({ options: { chessColour: 'white', variants } });
const run = (pieces: Record<string, string>, m: Move, variants: RuleVariants = {}) => applyRaw(position(pieces, withRules(variants)), m).state;
const startingKings = (variants?: RuleVariants): string[] => {
  const s = newGame({ chessColour: 'white', variants });
  return ['a7', 'b7', 'c7', 'd7', 'e7', 'f7', 'g7', 'h7'].filter((n) => stackAt(s, n) === 'k');
};
const ONE_CROWN: RuleVariants = { singlePromotion: true };

describe('rule variants (2026-12-22): absent or off means the standard rules', () => {
  it('standard: a stack reaching rank 1 crowns every piece', () => {
    expect(stackAt(run({ c2: 'pp' }, step('c2', 2, 'b1')), 'b1')).toBe('kk');
    expect(stackAt(run({ c2: 'pp' }, step('c2', 2, 'b1'), { singlePromotion: false }), 'b1')).toBe('kk');
  });

  it('standard: checkers starts with kings on b7 to g7 and chess opens with two moves', () => {
    expect(startingKings()).toEqual(['b7', 'c7', 'd7', 'e7', 'f7', 'g7']);
    expect(startingKings({})).toEqual(['b7', 'c7', 'd7', 'e7', 'f7', 'g7']);
    expect(newGame({ chessColour: 'white' }).chessMovesLeft).toBe(2);
  });

  it('newGame keeps the variants in the game options', () => {
    expect(newGame({ chessColour: 'black', variants: ONE_CROWN }).options).toEqual({ chessColour: 'black', variants: ONE_CROWN });
  });

  it('one crown: a step onto rank 1 crowns only the top piece', () => {
    expect(stackAt(run({ c2: 'pp' }, step('c2', 2, 'b1'), ONE_CROWN), 'b1')).toBe('pk');
  });

  it('one crown: a king-topped stack crowns its topmost pawn', () => {
    expect(stackAt(run({ c2: 'ppk' }, step('c2', 3, 'b1'), ONE_CROWN), 'b1')).toBe('pkk');
  });

  it('one crown: a jump onto rank 1 crowns only the top piece', () => {
    expect(stackAt(run({ c3: 'pp', b2: 'P' }, jump('c3', 1, [2]), ONE_CROWN), 'a1')).toBe('pk');
  });

  it('one crown: a chain that touches rank 1 twice crowns one piece in all', () => {
    // e3 over d2 to c1 (crowned), over b2 to a3, over b4 to c5, over d4 to e3, over f2 to g1 (rank 1 again).
    const pieces = { e3: 'ppp', d2: 'P', b2: 'P', b4: 'P', d4: 'P', f2: 'P' };
    expect(stackAt(run(pieces, jump('e3', 1, [2, 1, 0, 3, 3])), 'g1')).toBe('kkk');
    expect(stackAt(run(pieces, jump('e3', 1, [2, 1, 0, 3, 3]), ONE_CROWN), 'g1')).toBe('ppk');
  });

  it('one crown: the crowned captain still captures backwards for the rest of the chain', () => {
    // The chain above is only legal because c1's crowning lets the stack turn up-left.
    const s = position({ e3: 'ppp', d2: 'P', b2: 'P', b4: 'P', d4: 'P', f2: 'P' }, { ...withRules(ONE_CROWN), sideToMove: 'checkers' });
    const chains = legalMoves(s).filter((m) => m.side === 'checkers' && m.kind === 'jump' && m.from === at('e3') && m.dist === 1);
    expect(chains.some((m) => m.side === 'checkers' && m.kind === 'jump' && m.dirs.join() === '2,1,0,3,3')).toBe(true);
  });

  it('pawn middle kings: d7 and e7 start as pawns, the other four kings stay', () => {
    expect(startingKings({ pawnMiddleKings: true })).toEqual(['b7', 'c7', 'f7', 'g7']);
    const s = newGame({ chessColour: 'white', variants: { pawnMiddleKings: true } });
    expect(stackAt(s, 'd7')).toBe('p');
    expect(stackAt(s, 'e7')).toBe('p');
  });

  it('one-move opening: chess starts with a single move, then checkers moves', () => {
    const s = newGame({ chessColour: 'white', variants: { oneMoveOpening: true } });
    expect(s.chessMovesLeft).toBe(1);
    expect(applyMove(s, legalMoves(s)[0]).sideToMove).toBe('checkers');
    const standard = newGame({ chessColour: 'white' });
    expect(applyMove(standard, legalMoves(standard)[0]).sideToMove).toBe('chess');
  });

  it('replaying a game from its options plays by its variants', () => {
    const options = { chessColour: 'white' as const, variants: { oneMoveOpening: true, pawnMiddleKings: true } };
    const s = newGame(options);
    const m = legalMoves(s)[0];
    const replayed = replay(options, [m]);
    expect(replayed.sideToMove).toBe('checkers');
    expect(stackAt(replayed, 'd7')).toBe('p');
  });

  it('no back-rank double: a back-rank pawn keeps its one-square steps but loses the two-square move (2026-12-28)', () => {
    const pieces = { c8: 'p', h1: 'K' };
    const fromC8 = (variants: RuleVariants, kind: string) => legalMoves(position(pieces, { ...withRules(variants), sideToMove: 'checkers' }))
      .filter((m) => m.side === 'checkers' && m.from === at('c8') && m.kind === kind);
    expect(fromC8({}, 'double')).toHaveLength(2);
    expect(fromC8({ noBackRankDouble: true }, 'double')).toHaveLength(0);
    expect(fromC8({ noBackRankDouble: true }, 'step')).toEqual(fromC8({}, 'step'));
    expect(fromC8({}, 'step')).toHaveLength(2);
  });

  it('the three variants combine', () => {
    const s = newGame({ chessColour: 'white', variants: { singlePromotion: true, pawnMiddleKings: true, oneMoveOpening: true } });
    expect(s.chessMovesLeft).toBe(1);
    expect(stackAt(s, 'd7')).toBe('p');
    expect(s.options.variants).toEqual({ singlePromotion: true, pawnMiddleKings: true, oneMoveOpening: true });
  });
});

describe('rule variant helpers', () => {
  it('activeVariants keeps only the variants that are on, and is undefined for the standard rules', () => {
    expect(activeVariants(undefined)).toBeUndefined();
    expect(activeVariants({})).toBeUndefined();
    expect(activeVariants({ singlePromotion: false, pawnMiddleKings: false, oneMoveOpening: false, noBackRankDouble: false })).toBeUndefined();
    expect(activeVariants({ noBackRankDouble: true })).toEqual({ noBackRankDouble: true });
    expect(activeVariants({ singlePromotion: true, pawnMiddleKings: false })).toEqual({ singlePromotion: true });
    expect(activeVariants({ singlePromotion: true, pawnMiddleKings: true, oneMoveOpening: true }))
      .toEqual({ singlePromotion: true, pawnMiddleKings: true, oneMoveOpening: true });
  });

  it('withVariants sets the rules on a copy and leaves no empty field for the standard rules', () => {
    const s = newGame({ chessColour: 'black' });
    const v = withVariants(s, { singlePromotion: true, oneMoveOpening: false });
    expect(v.options).toEqual({ chessColour: 'black', variants: { singlePromotion: true } });
    expect(s.options).toEqual({ chessColour: 'black' });
    const back = withVariants(v, undefined);
    expect(back.options).toEqual({ chessColour: 'black' });
    expect(Object.keys(back.options)).toEqual(['chessColour']);
  });

  it('the address-bar form round-trips every combination and ignores unknown names', () => {
    expect(variantsToQuery(undefined)).toBe('');
    expect(variantsToQuery({ singlePromotion: false })).toBe('');
    expect(variantsToQuery({ singlePromotion: true, pawnMiddleKings: true, oneMoveOpening: true })).toBe('one-crown,pawn-kings,one-move');
    expect(variantsToQuery({ noBackRankDouble: true, pawnMiddleKings: true })).toBe('pawn-kings,no-double');
    for (let bits = 0; bits < 16; bits++) {
      const v = { singlePromotion: (bits & 1) > 0, pawnMiddleKings: (bits & 2) > 0, oneMoveOpening: (bits & 4) > 0, noBackRankDouble: (bits & 8) > 0 };
      expect(variantsFromQuery(variantsToQuery(v))).toEqual(activeVariants(v));
    }
    expect(variantsFromQuery(null)).toBeUndefined();
    expect(variantsFromQuery('')).toBeUndefined();
    expect(variantsFromQuery('nonsense')).toBeUndefined();
    expect(variantsFromQuery('one-move,nonsense')).toEqual({ oneMoveOpening: true });
  });

  it('describeVariants names the variants that are on, in a fixed order', () => {
    expect(describeVariants(undefined)).toEqual([]);
    expect(describeVariants({ oneMoveOpening: true, singlePromotion: true }))
      .toEqual(['One crown per arrival', 'Chess opens with one move']);
    expect(describeVariants({ pawnMiddleKings: true })).toEqual(['d7 and e7 start as pawns']);
    expect(describeVariants({ noBackRankDouble: true, singlePromotion: true }))
      .toEqual(['One crown per arrival', 'No two-square move from the back rank']);
  });
});
