import { describe, expect, it } from 'vitest';
import { greedyMove } from '../../src/bot/bot';
import { seeded } from '../../src/bot/random';
import { newGame } from '../../src/engine/board';
import { applyMove, legalMoves, movesEqual } from '../../src/engine/rules';
import { position } from '../engine/helpers';
import type { GameState } from '../../src/engine/types';

const chessTurn: Partial<GameState> = { sideToMove: 'chess', chessMovesLeft: 1 };
const checkersTurn: Partial<GameState> = { sideToMove: 'checkers', chessMovesLeft: 1 };

function isLegal(s: GameState, m: ReturnType<typeof greedyMove>): boolean {
  return legalMoves(s).some((l) => movesEqual(l, m));
}

describe('seeded', () => {
  it('gives the same sequence for the same seed, in [0, 1)', () => {
    const a = seeded(42);
    const b = seeded(42);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(b()).toBe(x);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('gives different sequences for different seeds, including seed 0', () => {
    const a = seeded(0);
    const b = seeded(1);
    const xs = [a(), a(), a()];
    expect(xs.every((x) => x === xs[0])).toBe(false);
    expect([b(), b(), b()]).not.toEqual(xs);
  });
});

describe('greedyMove', () => {
  it('takes the fourth corner', () => {
    const s = position({ h2: 'K', c5: 'k' }, { ...chessTurn, corners: { a1: true, h1: false, a8: true, h8: true } });
    expect(applyMove(s, greedyMove(s, seeded(1), 0)).result).toEqual({ winner: 'chess', reason: 'four-corners' });
  });

  it('captures the last checker', () => {
    const s = position({ a1: 'K', d1: 'R', d5: 'p' }, chessTurn);
    expect(applyMove(s, greedyMove(s, seeded(1), 0)).result).toEqual({ winner: 'chess', reason: 'no-checkers-moves' });
  });

  it('gives checkmate', () => {
    const s = position({ h1: 'K', f3: 'p', f2: 'p', g3: 'k', h3: 'p' }, checkersTurn);
    expect(applyMove(s, greedyMove(s, seeded(1), 0)).result).toEqual({ winner: 'checkers', reason: 'checkmate' });
  });

  it('takes a free queen over a pawn', () => {
    const s = position({ a8: 'K', c4: 'P', e4: 'Q', d5: 'p' }, checkersTurn);
    const next = applyMove(s, greedyMove(s, seeded(1), 0));
    const queens = next.board.filter((c) => c !== null && c.side === 'chess' && c.kind === 'Q');
    expect(queens).toHaveLength(0);
  });

  it('still returns a legal move when every move loses the last checker (review focus 2)', () => {
    const s = position({ a8: 'K', d4: 'p', c3: 'P', b2: 'R', e3: 'N', f2: 'B' }, checkersTurn);
    expect(legalMoves(s).length).toBe(2);
    for (let seed = 0; seed < 10; seed++) {
      expect(isLegal(s, greedyMove(s, seeded(seed), 0))).toBe(true);
    }
  });

  it('returns the same move for the same seed and slack', () => {
    const s = newGame({ chessColour: 'white' });
    for (let seed = 0; seed < 20; seed++) {
      expect(greedyMove(s, seeded(seed), 2)).toEqual(greedyMove(s, seeded(seed), 2));
    }
  });

  it('with slack picks among near-best moves, so different seeds can differ', () => {
    const s = newGame({ chessColour: 'white' });
    const picks = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      picks.add(JSON.stringify(greedyMove(s, seeded(seed), 0.5)));
    }
    expect(picks.size).toBeGreaterThan(1);
  });

  it('returns a legal move for either side across random playout positions', () => {
    const rand = seeded(9);
    for (let g = 0; g < 6; g++) {
      let s = newGame({ chessColour: 'white' });
      for (let p = 0; p < 60 && !s.result; p++) {
        const m = greedyMove(s, rand, 1);
        expect(isLegal(s, m)).toBe(true);
        s = applyMove(s, m);
      }
    }
  }, 60_000);
});
