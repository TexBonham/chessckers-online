import { describe, expect, it } from 'vitest';
import { notate } from '../../src/engine/notation';
import type { DiagDir, GameState, Move, OrthoDir } from '../../src/engine/types';
import { at, position } from './helpers';

const n = (s: GameState, m: Move) => notate(s, m);
const chessTurn = { sideToMove: 'chess' as const, chessMovesLeft: 1 as const };
const checkersTurn = { sideToMove: 'checkers' as const, chessMovesLeft: 1 as const };

describe('Q3 notation', () => {
  it('writes chess moves in long algebraic form', () => {
    expect(n(position({ g1: 'N' }, chessTurn), { side: 'chess', from: at('g1'), to: at('f3') })).toBe('Ng1-f3');
    expect(n(position({ e2: 'P' }, chessTurn), { side: 'chess', from: at('e2'), to: at('e4') })).toBe('e2-e4');
    expect(n(position({ c4: 'B', f7: 'p' }, chessTurn), { side: 'chess', from: at('c4'), to: at('f7') })).toBe('Bc4xf7');
    expect(n(position({ e7: 'P' }, chessTurn), { side: 'chess', from: at('e7'), to: at('e8'), promotion: 'Q' })).toBe('e7-e8=Q');
    expect(n(position({ e7: 'P' }, chessTurn), { side: 'chess', from: at('e7'), to: at('e8'), promotion: 'P' })).toBe('e7-e8=P↓');
    expect(n(position({ e1: 'K', h1: 'R' }, chessTurn), { side: 'chess', from: at('e1'), to: at('g1') })).toBe('O-O');
    expect(n(position({ e1: 'K', a1: 'R' }, chessTurn), { side: 'chess', from: at('e1'), to: at('c1') })).toBe('O-O-O');
  });

  it('writes checkers steps with the number of pieces moved', () => {
    expect(n(position({ c6: 'p' }, checkersTurn), { side: 'checkers', kind: 'step', from: at('c6'), count: 1, to: at('d5') })).toBe('c6-d5');
    expect(n(position({ c6: 'ppp' }, checkersTurn), { side: 'checkers', kind: 'step', from: at('c6'), count: 3, to: at('e4') })).toBe('3:c6-e4');
    expect(n(position({ c8: 'p' }, checkersTurn), { side: 'checkers', kind: 'double', from: at('c8'), to: at('a6') })).toBe('c8-a6');
  });

  it('writes jumps with landings, suicide and returns', () => {
    const jump = (from: string, dist: number, dirs: DiagDir[]): Move => ({ side: 'checkers', kind: 'jump', from: at(from), dist, dirs });
    expect(n(position({ c3: 'k', d4: 'P', f4: 'P', f2: 'P', d2: 'P' }, checkersTurn), jump('c3', 1, [0, 3, 2, 1]))).toBe('c3xe5xg3xe1xc3');
    expect(n(position({ d5: 'p', c4: 'P', b3: 'R' }, checkersTurn), jump('d5', 1, [2]))).toBe('d5xb3†');
    expect(n(position({ b2: 'p', a1: 'R' }, checkersTurn), jump('b2', 1, [2]))).toBe('b2xz0 ↩a1');
    expect(n(position({ c4: 'ppp', b3: 'P' }, checkersTurn), jump('c4', 3, [2]))).toBe('3:c4x→off ↩a2');
  });

  it('writes a chain that goes on from a ring square and ends past the ring', () => {
    const jump = (from: string, dist: number, dirs: DiagDir[]): Move => ({ side: 'checkers', kind: 'jump', from: at(from), dist, dirs });
    expect(n(position({ e6: 'ppk', g4: 'P', h1: 'R' }, checkersTurn), jump('e6', 3, [3, 2]))).toBe('3:e6xi2x→off ↩h1');
    expect(n(position({ b6: 'pp', a5: 'B', a1: 'R' }, checkersTurn), jump('b6', 2, [2]))).toBe('2:b6x→off ↩a5');
  });

  it('writes sideways moves with the kings flipped', () => {
    const ortho = (from: string, count: number, dir: OrthoDir, dist: number): Move =>
      ({ side: 'checkers', kind: 'ortho', from: at(from), count, dir, dist, flips: [...Array(dist).keys()] });
    expect(n(position({ c6: 'kk' }, checkersTurn), ortho('c6', 2, 2, 2))).toBe('2:c6⇒c4 (flip 2)');
    expect(n(position({ d4: 'kkk', c4: 'Q', b4: 'P' }, checkersTurn), ortho('d4', 3, 1, 3))).toBe('3:d4⇒xa4 (flip 3)');
  });
});
