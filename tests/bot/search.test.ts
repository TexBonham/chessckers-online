import { describe, expect, it } from 'vitest';
import { SearchTable, forcedToCapture, searchMove } from '../../src/bot/search';
import { chessPseudoMoves } from '../../src/engine/chess';
import { checkersMoves } from '../../src/engine/checkers';
import { seeded } from '../../src/bot/random';
import { emptyGame, newGame, sq } from '../../src/engine/board';
import { checkersCaptureTargets } from '../../src/engine/checkers';
import { fastApply } from '../../src/engine/fast';
import { applyMove, legalMoves, movesEqual, positionKey } from '../../src/engine/rules';
import type { GameState, Move } from '../../src/engine/types';
import { at, position } from '../engine/helpers';

const chessTurn: Partial<GameState> = { sideToMove: 'chess', chessMovesLeft: 1 };
const checkersTurn: Partial<GameState> = { sideToMove: 'checkers', chessMovesLeft: 1 };

function isLegal(s: GameState, m: Move): boolean {
  return legalMoves(s).some((l) => movesEqual(l, m));
}

function pieceCount(s: GameState, side: 'chess' | 'checkers'): number {
  let n = 0;
  for (const c of s.board) {
    if (c !== null && c.side === side) {
      if (c.side === 'checkers') {
        n += c.stack.length;
      } else {
        n++;
      }
    }
  }
  return n;
}

/** Checkers to move with `stacks` all-king stacks of `height` among chess pawns. */
function towers(height: number, stacks: number, seed: number): GameState {
  const rand = seeded(seed);
  const s = emptyGame();
  s.sideToMove = 'checkers';
  s.chessMovesLeft = 1;
  s.castling = { kingSide: false, queenSide: false };
  s.board[sq(5, 1)] = { side: 'chess', kind: 'K', reversed: false };
  for (let i = 0; i < 8; i++) {
    const t = sq(1 + Math.floor(rand() * 8), 2 + Math.floor(rand() * 6));
    if (s.board[t] === null) {
      s.board[t] = { side: 'chess', kind: 'P', reversed: false };
    }
  }
  let placed = 0;
  while (placed < stacks) {
    const t = sq(1 + Math.floor(rand() * 8), 2 + Math.floor(rand() * 7));
    if (s.board[t] === null) {
      const stack = [];
      for (let h = 0; h < height; h++) {
        stack.push({ king: true, colour: 'red' as const });
      }
      s.board[t] = { side: 'checkers', stack };
      placed++;
    }
  }
  return s;
}

describe('forcedToCapture', () => {
  it('is true for chess in check whose only legal moves are captures, though many illegal quiet moves exist', () => {
    const s = position({ h1: 'K', f1: 'B', f3: 'p', f2: 'p', g3: 'k', g2: 'p' }, chessTurn);
    expect(legalMoves(s)).toHaveLength(1);
    expect(chessPseudoMoves(s).length).toBeGreaterThan(1);
    expect(forcedToCapture(s, chessPseudoMoves(s))).toBe(true);
  });

  it('is false for chess with a legal quiet move', () => {
    const s = newGame({ chessColour: 'white' });
    expect(forcedToCapture(s, chessPseudoMoves(s))).toBe(false);
  });

  it('is true for checkers under the forcing rule and false without a capture', () => {
    const forced = position({ a1: 'K', d5: 'p', c4: 'P' }, checkersTurn);
    expect(forcedToCapture(forced, checkersMoves(forced))).toBe(true);
    const free = position({ a1: 'K', d5: 'p' }, checkersTurn);
    expect(forcedToCapture(free, checkersMoves(free))).toBe(false);
  });
});

describe('searchMove', () => {
  it('finds mate in one and scores it as a win for the side to move', () => {
    const s = position({ h1: 'K', f3: 'p', f2: 'p', g3: 'k', h3: 'p' }, checkersTurn);
    const r = searchMove(s, { timeMs: 1000, seed: 1, maxDepth: 3 });
    expect(applyMove(s, r.move).result).toEqual({ winner: 'checkers', reason: 'checkmate' });
    expect(r.score).toBeGreaterThan(9000);
  });

  it('takes the fourth corner', () => {
    const s = position({ h2: 'K', c5: 'k', e6: 'kk' }, { ...chessTurn, corners: { a1: true, h1: false, a8: true, h8: true } });
    const r = searchMove(s, { timeMs: 1000, seed: 1, maxDepth: 3 });
    expect(applyMove(s, r.move).result).toEqual({ winner: 'chess', reason: 'four-corners' });
  });

  it('does not leave its queen capturable when a safe move exists (depth 2)', () => {
    const s = position({ a5: 'K', c4: 'Q', d5: 'p', g7: 'pp', h6: 'k' }, chessTurn);
    expect(checkersCaptureTargets(s.board).has(at('c4'))).toBe(true);
    const r = searchMove(s, { timeMs: 2000, seed: 1, maxDepth: 2 });
    const next = applyMove(s, r.move);
    const queen = next.board.findIndex((c) => c !== null && c.side === 'chess' && c.kind === 'Q');
    expect(queen).toBeGreaterThanOrEqual(0);
    expect(checkersCaptureTargets(next.board).has(queen)).toBe(false);
  });

  it('wins material with a two-jump chain over a single capture elsewhere', () => {
    const s = position({ a6: 'K', e5: 'p', d4: 'N', d2: 'R', h5: 'p', g4: 'P' }, checkersTurn);
    const r = searchMove(s, { timeMs: 2000, seed: 1, maxDepth: 2 });
    const next = applyMove(s, r.move);
    expect(pieceCount(s, 'chess') - pieceCount(next, 'chess')).toBe(2);
    expect(next.board[at('d4')]).toBeNull();
    expect(next.board[at('d2')]).toBeNull();
  });

  it('plays the opening double move: two chess moves in a row, each legal (review focus 1)', () => {
    const s = newGame({ chessColour: 'white' });
    const first = searchMove(s, { timeMs: 300, seed: 3 });
    expect(isLegal(s, first.move)).toBe(true);
    const mid = applyMove(s, first.move);
    expect(mid.sideToMove).toBe('chess');
    const second = searchMove(mid, { timeMs: 300, seed: 3 });
    expect(isLegal(mid, second.move)).toBe(true);
    expect(applyMove(mid, second.move).sideToMove).toBe('checkers');
  });

  it('does not negate the score between chess’s two opening moves (review focus 1)', () => {
    const s = position({ a3: 'K', d1: 'Q', h8: 'kkk' }, { sideToMove: 'chess', chessMovesLeft: 2 });
    const r = searchMove(s, { timeMs: 2000, seed: 1, maxDepth: 2 });
    expect(r.score).toBeGreaterThan(9000);
    const mid = applyMove(s, r.move);
    const finish = searchMove(mid, { timeMs: 2000, seed: 1, maxDepth: 1 });
    expect(applyMove(mid, finish.move).result).toEqual({ winner: 'chess', reason: 'no-checkers-moves' });
  });

  it('scores a move into a third repetition as a draw, so a winning side avoids it', () => {
    const s = position({ a3: 'K', d1: 'Q', h6: 'k' }, chessTurn);
    const first = searchMove(s, { timeMs: 5000, seed: 2, maxDepth: 2 });
    const repeated = { ...s, repetition: { [positionKey(fastApply(s, first.move))]: 2 } };
    const second = searchMove(repeated, { timeMs: 5000, seed: 2, maxDepth: 2 });
    expect(movesEqual(second.move, first.move)).toBe(false);
    expect(second.score).toBeGreaterThan(0);
  });

  it('returns within timeMs + 100 ms on a heavy position (review focus 3)', () => {
    const s = towers(8, 3, 11);
    const start = performance.now();
    const r = searchMove(s, { timeMs: 300, seed: 1 });
    expect(performance.now() - start).toBeLessThan(400);
    expect(isLegal(s, r.move)).toBe(true);
  });

  it('stays within time with a 6-high stack of kings (review focus 4)', () => {
    const s = towers(6, 1, 4);
    const start = performance.now();
    const r = searchMove(s, { timeMs: 500, seed: 1 });
    expect(performance.now() - start).toBeLessThan(600);
    expect(isLegal(s, r.move)).toBe(true);
    expect(r.depth).toBeGreaterThanOrEqual(1);
  });

  it('still returns a legal move when the time limit is too short to finish one ply', () => {
    const s = towers(8, 3, 11);
    for (const timeMs of [0, 1, 5]) {
      expect(isLegal(s, searchMove(s, { timeMs, seed: 1 }).move)).toBe(true);
    }
  });

  it('stops at maxNodes, reproducibly', () => {
    const s = newGame({ chessColour: 'white' });
    const a = searchMove(s, { timeMs: 60_000, seed: 1, maxNodes: 50 });
    const b = searchMove(s, { timeMs: 60_000, seed: 1, maxNodes: 50 });
    expect(a.nodes).toBeLessThanOrEqual(51);
    expect(a.move).toEqual(b.move);
  });

  it('plays the better move a cut-off deeper search has already found (Hard v. Medium, 2026-12-09)', () => {
    const rand = seeded(77);
    let checked = 0;
    for (let g = 0; g < 40 && checked < 3; g++) {
      let s = newGame({ chessColour: 'white' });
      const plies = 10 + Math.floor(rand() * 30);
      for (let p = 0; p < plies && !s.result; p++) {
        const moves = legalMoves(s);
        s = applyMove(s, moves[Math.floor(rand() * moves.length)]);
      }
      if (s.result || legalMoves(s).length < 3) {
        continue;
      }
      const shallow = searchMove(s, { timeMs: 60_000, seed: 1, maxDepth: 1 });
      const deep = searchMove(s, { timeMs: 60_000, seed: 1, maxDepth: 2 });
      if (movesEqual(shallow.move, deep.move)) {
        continue;
      }
      checked++;
      let foundEarly = false;
      const step = Math.max(1, Math.floor((deep.nodes - shallow.nodes) / 40));
      for (let budget = shallow.nodes + 1; budget < deep.nodes; budget += step) {
        const cut = searchMove(s, { timeMs: 60_000, seed: 1, maxDepth: 2, maxNodes: budget });
        expect(cut.depth).toBe(1);
        expect(isLegal(s, cut.move)).toBe(true);
        if (movesEqual(cut.move, deep.move)) {
          foundEarly = true;
        }
      }
      expect(foundEarly).toBe(true);
    }
    expect(checked).toBeGreaterThan(0);
  }, 120_000);

  it('gives the same move for the same seed at a fixed depth', () => {
    const s = newGame({ chessColour: 'white' });
    const a = searchMove(s, { timeMs: 10_000, seed: 7, maxDepth: 2 });
    const b = searchMove(s, { timeMs: 10_000, seed: 7, maxDepth: 2 });
    expect(a.move).toEqual(b.move);
    expect(a.score).toBe(b.score);
  });

  it('returns a legal move for either side across random playout positions (review focus 2)', () => {
    const rand = seeded(21);
    for (let g = 0; g < 4; g++) {
      let s = newGame({ chessColour: 'white' });
      for (let p = 0; p < 40 && !s.result; p++) {
        const r = searchMove(s, { timeMs: 40, seed: p });
        expect(isLegal(s, r.move)).toBe(true);
        const moves = legalMoves(s);
        s = applyMove(s, moves[Math.floor(rand() * moves.length)]);
      }
    }
  }, 60_000);
});

describe('kept table', () => {
  function arenaPosition(): GameState {
    let s = newGame({ chessColour: 'white' });
    s = applyMove(s, legalMoves(s)[3]);
    return applyMove(s, legalMoves(s)[5]);
  }

  it('lets the search after the reply go deeper on the same node budget', { timeout: 60_000 }, () => {
    const P = arenaPosition();
    const table = new SearchTable();
    const first = searchMove(P, { timeMs: 600_000, seed: 1, maxNodes: 150_000, table });
    const Q = applyMove(P, first.move);
    const kept = searchMove(Q, { timeMs: 600_000, seed: 2, maxNodes: 10_000, table });
    const fresh = searchMove(Q, { timeMs: 600_000, seed: 2, maxNodes: 10_000 });
    expect(kept.depth).toBeGreaterThan(fresh.depth);
  });

  it('drops its oldest half when full, never everything', () => {
    const table = new SearchTable(1000);
    for (let i = 0; i <= 1000; i++) {
      table.set(`k${i}`, { depth: 1, score: 0, flag: 0, best: 0 });
    }
    expect(table.size).toBe(501);
    expect(table.get('k0')).toBeUndefined();
    expect(table.get('k999')).toBeDefined();
    searchMove(arenaPosition(), { timeMs: 60_000, seed: 1, maxNodes: 20_000, table });
    expect(table.size).toBeGreaterThanOrEqual(500);
    expect(table.size).toBeLessThanOrEqual(1000);
  });
});
