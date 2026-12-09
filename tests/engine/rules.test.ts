import { describe, expect, it } from 'vitest';
import { newGame, parseSquare } from '../../src/engine/board';
import { applyMove, legalMoves, movesEqual, positionKey, replay, status } from '../../src/engine/rules';
import type { GameState, Move, OrthoMove } from '../../src/engine/types';
import { IllegalMoveError } from '../../src/engine/types';
import { at, position } from './helpers';

const c = (from: string, to: string): Move => ({ side: 'chess', from: at(from), to: at(to) });
const step = (from: string, to: string, count = 1): Move => ({ side: 'checkers', kind: 'step', from: at(from), count, to: at(to) });
const chessTurn = { sideToMove: 'chess' as const, chessMovesLeft: 1 as const };
const checkersTurn = { sideToMove: 'checkers' as const, chessMovesLeft: 1 as const };

describe('turn flow', () => {
  it('Q7: chess makes two moves on its first turn, the same piece allowed', () => {
    let s = newGame({ chessColour: 'white' });
    s = applyMove(s, c('e2', 'e4'));
    expect(s.sideToMove).toBe('chess');
    expect(s.chessMovesLeft).toBe(1);
    s = applyMove(s, c('e4', 'e5'));
    expect(s.sideToMove).toBe('checkers');
    expect(s.turn).toBe(1);
  });

  it('after the opening, sides alternate one move each', () => {
    let s = replay({ chessColour: 'white' }, [c('e2', 'e4'), c('d2', 'd4')]);
    s = applyMove(s, step('a6', 'b5'));
    expect(s.sideToMove).toBe('chess');
    expect(s.chessMovesLeft).toBe(1);
    s = applyMove(s, c('g1', 'f3'));
    expect(s.sideToMove).toBe('checkers');
  });

  it('refuses illegal moves, moves out of turn and moves after the game ended', () => {
    const s = newGame({ chessColour: 'white' });
    expect(() => applyMove(s, c('e2', 'e5'))).toThrow(IllegalMoveError);
    expect(() => applyMove(s, step('a6', 'b5'))).toThrow(IllegalMoveError);
    const over: GameState = { ...s, result: { winner: 'chess', reason: 'resign' } };
    expect(() => applyMove(over, c('e2', 'e4'))).toThrow(IllegalMoveError);
    expect(legalMoves(over)).toEqual([]);
  });

  it('accepts any valid choice of kings to flip, and refuses an invalid one', () => {
    const s = position({ a1: 'K', d4: 'kpk' }, checkersTurn);
    const m: OrthoMove = { side: 'checkers', kind: 'ortho', from: at('d4'), count: 3, dir: 0, dist: 1, flips: [2] };
    expect(applyMove(s, m).board[at('d5')]).toMatchObject({ stack: [{ king: true }, { king: false }, { king: false }] });
    expect(() => applyMove(s, { ...m, flips: [1] })).toThrow(IllegalMoveError);
  });

  it('movesEqual compares sideways flips as sets', () => {
    const a: OrthoMove = { side: 'checkers', kind: 'ortho', from: 1, count: 2, dir: 0, dist: 2, flips: [0, 1] };
    expect(movesEqual(a, { ...a, flips: [1, 0] })).toBe(true);
    expect(movesEqual(a, { ...a, dist: 1, flips: [0] })).toBe(false);
  });

  it('replay equals applying the moves one at a time', () => {
    const moves = [c('e2', 'e4'), c('g1', 'f3'), step('a6', 'b5'), c('f1', 'd3'), step('b5', 'a4')];
    let s = newGame({ chessColour: 'black' });
    for (const m of moves) {
      s = applyMove(s, m);
    }
    expect(replay({ chessColour: 'black' }, moves)).toEqual(s);
  });
});

describe('sideways captures (ruling 2026-12-09)', () => {
  it('may take several pieces in one move', () => {
    const s = position({ h1: 'K', d4: 'kkk', c4: 'Q', b4: 'P' }, checkersTurn);
    const m: OrthoMove = { side: 'checkers', kind: 'ortho', from: at('d4'), count: 3, dir: 1, dist: 3, flips: [0, 1, 2] };
    const next = applyMove(s, m);
    expect([next.board[at('c4')], next.board[at('b4')]]).toEqual([null, null]);
    expect(next.board[at('a4')]?.side).toBe('checkers');
  });

  it('never chain: the turn ends even when a jump is open from where the stack lands', () => {
    const s = position({ h1: 'K', d4: 'kkk', c4: 'Q', a5: 'N' }, checkersTurn);
    const m: OrthoMove = { side: 'checkers', kind: 'ortho', from: at('d4'), count: 3, dir: 1, dist: 2, flips: [0, 1] };
    const next = applyMove(s, m);
    expect(next.board[at('c4')]).toBeNull();
    expect(next.board[at('b4')]?.side).toBe('checkers');
    expect(next.sideToMove).toBe('chess');
    expect(legalMoves(next).every((l) => l.side === 'chess')).toBe(true);
  });
});

describe('results', () => {
  it('Q1: chess wins the moment its king reaches the fourth corner', () => {
    const s = position({ g8: 'K', a3: 'p' }, { ...chessTurn, corners: { a1: true, h1: true, a8: true, h8: false } });
    const after = applyMove(s, c('g8', 'h8'));
    expect(after.result).toEqual({ winner: 'chess', reason: 'four-corners' });
  });

  it('Q1: three corners are not enough', () => {
    const s = position({ g8: 'K', a3: 'p' }, { ...chessTurn, corners: { a1: true, h1: false, a8: true, h8: false } });
    expect(applyMove(s, c('g8', 'h8')).result).toBeNull();
  });

  it('checkers wins by checkmate', () => {
    const s = position({ h1: 'K', f3: 'p', f2: 'p', g3: 'k', h3: 'p' }, checkersTurn);
    expect(applyMove(s, step('h3', 'g2')).result).toEqual({ winner: 'checkers', reason: 'checkmate' });
  });

  it('a chess king with no legal move that is not in check is stalemate (a draw)', () => {
    const s = position({ h1: 'K', f2: 'p', g3: 'k', e4: 'p' }, checkersTurn);
    expect(applyMove(s, step('e4', 'f3')).result).toEqual({ winner: null, reason: 'stalemate' });
  });

  it('chess wins when checkers has no legal move', () => {
    const s = position({ a1: 'K', d1: 'R', d5: 'p' }, chessTurn);
    expect(applyMove(s, c('d1', 'd5')).result).toEqual({ winner: 'chess', reason: 'no-checkers-moves' });
  });

  it('Q27: checkers with only stranded pawns on rank 1 has no legal move and loses', () => {
    const s = position({ a8: 'K', d1: 'pp' }, chessTurn);
    expect(applyMove(s, c('a8', 'b8')).result).toEqual({ winner: 'chess', reason: 'no-checkers-moves' });
  });

  it('Q31: a lone chess king against two checkers kings is not an automatic draw', () => {
    const s = position({ e1: 'K', a8: 'k', h8: 'k' }, chessTurn);
    expect(applyMove(s, c('e1', 'e2')).result).toBeNull();
  });

  it('Q2: 100 quiet turns (50 per side) is a draw', () => {
    const s = position({ a1: 'K', h8: 'k' }, { ...checkersTurn, quietTurns: 99 });
    expect(applyMove(s, step('h8', 'g7')).result).toEqual({ winner: null, reason: 'fifty-move' });
  });

  it('Q2: a chess pawn move resets the count; a checkers promotion does not', () => {
    const pawn = applyMove(position({ a1: 'K', e2: 'P', h8: 'k' }, { ...chessTurn, quietTurns: 50 }), c('e2', 'e3'));
    expect(pawn.quietTurns).toBe(0);
    const promo = applyMove(position({ h8: 'K', c2: 'p' }, { ...checkersTurn, quietTurns: 50 }), step('c2', 'b1'));
    expect(promo.quietTurns).toBe(51);
  });

  it('Q2: chess\'s two-move opening turn counts as one turn', () => {
    const s = replay({ chessColour: 'white' }, [c('g1', 'f3'), c('f3', 'g1')]);
    expect(s.quietTurns).toBe(1);
    const t = replay({ chessColour: 'white' }, [c('e2', 'e4'), c('g1', 'f3')]);
    expect(t.quietTurns).toBe(0);
  });

  it('Q32: the third occurrence of a position is a draw', () => {
    // away from the corners, so corner visits do not change the position
    let s = position({ b1: 'K', h8: 'k' }, chessTurn);
    const cycle = [c('b1', 'c1'), step('h8', 'g7'), c('c1', 'b1'), step('g7', 'h8')];
    let i = 0;
    while (!s.result && i < 40) {
      s = applyMove(s, cycle[i % 4]);
      i++;
    }
    expect(s.result).toEqual({ winner: null, reason: 'repetition' });
    expect(s.turn).toBe(9);
  });

  it('Q32: repetition counts stack order and corners visited, not checker colours', () => {
    const a = position({ a1: 'K', d4: 'kp' }, chessTurn);
    const b = position({ a1: 'K', d4: 'pk' }, chessTurn);
    expect(positionKey(a)).not.toBe(positionKey(b));
    const recoloured = position({ a1: 'K', d4: 'kp' }, chessTurn);
    const cell = recoloured.board[parseSquare('d4')];
    if (cell?.side === 'checkers') {
      cell.stack = cell.stack.map((p) => ({ ...p, colour: p.colour === 'red' ? 'black' : 'red' }));
    }
    expect(positionKey(recoloured)).toBe(positionKey(a));
    const cornered = { ...a, corners: { ...a.corners, h1: true } };
    expect(positionKey(cornered)).not.toBe(positionKey(a));
  });
});

describe('status', () => {
  it('reports check, must-capture and corners', () => {
    expect(status(position({ e4: 'K', f5: 'p' }, chessTurn)).inCheck).toBe(true);
    expect(status(position({ a1: 'K', d5: 'p', c4: 'P' }, checkersTurn)).mustCapture).toBe(true);
    expect(status(position({ a1: 'K', d5: 'p' }, checkersTurn)).mustCapture).toBe(false);
    const s = position({ a1: 'K' }, { ...chessTurn, corners: { a1: true, h1: true, a8: false, h8: false } });
    expect(status(s).cornersVisited).toBe(2);
    expect(status(s).toMove).toBe('chess');
  });
});
