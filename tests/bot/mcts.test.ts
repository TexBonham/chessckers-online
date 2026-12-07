import { describe, expect, it } from 'vitest';
import { mctsMove } from '../../src/bot/mcts';
import { seeded } from '../../src/bot/random';
import { emptyGame, newGame, sq } from '../../src/engine/board';
import { applyMove, legalMoves, movesEqual } from '../../src/engine/rules';
import type { GameState, Move } from '../../src/engine/types';
import { position } from '../engine/helpers';

const chessTurn: Partial<GameState> = { sideToMove: 'chess', chessMovesLeft: 1 };
const checkersTurn: Partial<GameState> = { sideToMove: 'checkers', chessMovesLeft: 1 };

function isLegal(s: GameState, m: Move): boolean {
  return legalMoves(s).some((l) => movesEqual(l, m));
}

function towers(): GameState {
  const s = emptyGame();
  s.sideToMove = 'checkers';
  s.chessMovesLeft = 1;
  s.castling = { kingSide: false, queenSide: false };
  s.board[sq(5, 1)] = { side: 'chess', kind: 'K', reversed: false };
  for (const t of [sq(2, 3), sq(4, 5), sq(6, 4), sq(7, 6), sq(3, 7)]) {
    s.board[t] = { side: 'chess', kind: 'P', reversed: false };
  }
  for (const t of [sq(4, 7), sq(5, 5), sq(2, 6)]) {
    const stack = [];
    for (let h = 0; h < 8; h++) {
      stack.push({ king: true, colour: 'red' as const });
    }
    s.board[t] = { side: 'checkers', stack };
  }
  return s;
}

describe('mctsMove', () => {
  it('takes a one-move win: checkmate, the fourth corner, the last checker', () => {
    const mate = position({ h1: 'K', f3: 'p', f2: 'p', g3: 'k', h3: 'p' }, checkersTurn);
    expect(applyMove(mate, mctsMove(mate, { timeMs: 300, seed: 1 }).move).result?.reason).toBe('checkmate');
    const corner = position({ h2: 'K', c5: 'k', e6: 'kk' }, { ...chessTurn, corners: { a1: true, h1: false, a8: true, h8: true } });
    expect(applyMove(corner, mctsMove(corner, { timeMs: 300, seed: 1 }).move).result?.reason).toBe('four-corners');
    const last = position({ a1: 'K', d1: 'R', d5: 'p' }, chessTurn);
    expect(applyMove(last, mctsMove(last, { timeMs: 300, seed: 1 }).move).result?.reason).toBe('no-checkers-moves');
  });

  it('avoids a move that lets the opponent win at once when a safe move exists', () => {
    const s = position({ h1: 'K', a1: 'R', f3: 'p', f2: 'p', g3: 'k', h3: 'p' }, chessTurn);
    const allowsMate = (m: Move) => {
      const next = applyMove(s, m);
      return legalMoves(next).some((r) => applyMove(next, r).result?.reason === 'checkmate');
    };
    expect(legalMoves(s).filter(allowsMate).length).toBeGreaterThan(legalMoves(s).length / 2);
    for (let seed = 0; seed < 8; seed++) {
      expect(allowsMate(mctsMove(s, { timeMs: 60_000, seed, maxIterations: 3 }).move)).toBe(false);
    }
  });

  it('still returns a legal move when every move lets the opponent win at once', () => {
    const s = position({ h1: 'K', f3: 'p', f2: 'p', g3: 'k', h3: 'p', a6: 'P!', c6: 'P!' }, chessTurn);
    expect(legalMoves(s).length).toBe(2);
    for (let seed = 0; seed < 4; seed++) {
      expect(isLegal(s, mctsMove(s, { timeMs: 60_000, seed, maxIterations: 3 }).move)).toBe(true);
    }
  });

  it('is deterministic per seed for a fixed number of iterations', () => {
    const s = newGame({ chessColour: 'white' });
    const a = mctsMove(s, { timeMs: 60_000, seed: 4, maxIterations: 150 });
    const b = mctsMove(s, { timeMs: 60_000, seed: 4, maxIterations: 150 });
    expect(a.iterations).toBe(150);
    expect(a.move).toEqual(b.move);
  });

  it('returns within timeMs + 100 ms on a heavy position (review focus 3)', () => {
    const s = towers();
    const start = performance.now();
    const r = mctsMove(s, { timeMs: 300, seed: 1 });
    expect(performance.now() - start).toBeLessThan(400);
    expect(isLegal(s, r.move)).toBe(true);
    expect(r.iterations).toBeGreaterThan(0);
  });

  it('keeps to the time limit when checkers has a few tall stacks and chess has a queen (root safety scan)', () => {
    const s = towers();
    s.board[sq(8, 3)] = { side: 'chess', kind: 'Q', reversed: false };
    for (const timeMs of [0, 300]) {
      const start = performance.now();
      const r = mctsMove(s, { timeMs, seed: 1 });
      expect(performance.now() - start).toBeLessThan(timeMs + 100);
      expect(isLegal(s, r.move)).toBe(true);
    }
  });

  it('still returns a legal move with no time at all', () => {
    const s = towers();
    for (const timeMs of [0, 1]) {
      expect(isLegal(s, mctsMove(s, { timeMs, seed: 1 }).move)).toBe(true);
    }
  });

  it('follows the prior when given: all-zero but one move steers a tiny budget', () => {
    const s = newGame({ chessColour: 'white' });
    const moves = legalMoves(s);
    const plain = mctsMove(s, { timeMs: 60_000, seed: 1, maxIterations: 40 }).move;
    const k = moves.findIndex((m) => !movesEqual(m, plain));
    const prior = (_: GameState, ms: Move[]) => ms.map((_m, i) => Number(ms.length === moves.length && i === k));
    const steered = mctsMove(s, { timeMs: 60_000, seed: 1, maxIterations: 40, prior }).move;
    expect(steered).toEqual(moves[k]);
  });

  it('uses the value function when given, read from the side to move', () => {
    const s = newGame({ chessColour: 'white' });
    const target = legalMoves(s)[3];
    const favoured = (st: GameState) => st.board[target.from] === null && st.board[(target as { to: number }).to] !== null;
    const value = (st: GameState) => {
      let chessLikes = 0;
      if (favoured(st)) {
        chessLikes = 1;
      }
      if (st.sideToMove === 'chess') {
        return chessLikes;
      }
      return 1 - chessLikes;
    };
    const r = mctsMove(s, { timeMs: 60_000, seed: 2, maxIterations: 300, playoutDepth: 0, value });
    expect(r.move).toEqual(target);
  });

  it('returns a legal move for either side across random playout positions (review focus 2)', () => {
    const rand = seeded(13);
    for (let g = 0; g < 4; g++) {
      let s = newGame({ chessColour: 'white' });
      for (let p = 0; p < 40 && !s.result; p++) {
        expect(isLegal(s, mctsMove(s, { timeMs: 25, seed: p }).move)).toBe(true);
        const moves = legalMoves(s);
        s = applyMove(s, moves[Math.floor(rand() * moves.length)]);
      }
    }
  }, 60_000);
});
