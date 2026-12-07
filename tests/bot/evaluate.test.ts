import { describe, expect, it } from 'vitest';
import { WEIGHTS, evaluate, material } from '../../src/bot/evaluate';
import { position } from '../engine/helpers';
import type { GameState } from '../../src/engine/types';

const chessTurn: Partial<GameState> = { sideToMove: 'chess', chessMovesLeft: 1 };
const checkersTurn: Partial<GameState> = { sideToMove: 'checkers', chessMovesLeft: 1 };

describe('material', () => {
  it('values chess pieces P 1, N 3, B 3, R 5, Q 9 and does not count the king', () => {
    const cases: [string, number][] = [['K', 0], ['P', 1], ['P!', 1], ['N', 3], ['B', 3], ['R', 5], ['Q', 9]];
    for (const [code, value] of cases) {
      const pieces: Record<string, string> = { a8: 'K' };
      if (code !== 'K') {
        pieces.d4 = code;
      }
      expect(material(position(pieces).board)).toBe(value);
    }
  });

  it('values checkers pawn 1, king 2, plus 0.5 for each piece of height above one', () => {
    const cases: [string, number][] = [['p', 1], ['k', 2], ['pk', 3.5], ['kp', 3.5], ['kkk', 7], ['pppp', 5.5]];
    for (const [code, value] of cases) {
      expect(material(position({ a8: 'K', d4: code }).board)).toBe(-value);
    }
  });

  it('exposes the weights as the named constants the arena tunes', () => {
    expect(WEIGHTS.chess).toEqual({ K: 0, Q: 9, R: 5, B: 3, N: 3, P: 1 });
    expect([WEIGHTS.pawn, WEIGHTS.king, WEIGHTS.stackLevel, WEIGHTS.win]).toEqual([1, 2, 0.5, 10_000]);
  });
});

describe('evaluate', () => {
  it('scores a finished game as +10,000 for a chess win, -10,000 for a checkers win and 0 for a draw', () => {
    const s = position({ a8: 'K', d4: 'Q', h6: 'kkk' });
    expect(evaluate({ ...s, result: { winner: 'chess', reason: 'four-corners' } })).toBe(10_000);
    expect(evaluate({ ...s, result: { winner: 'checkers', reason: 'checkmate' } })).toBe(-10_000);
    expect(evaluate({ ...s, result: { winner: null, reason: 'stalemate' } })).toBe(0);
  });

  it('raises chess’s score with each corner the king has visited, by more each time', () => {
    const s = position({ d4: 'K', h6: 'k' }, chessTurn);
    const none = evaluate(s);
    const one = evaluate({ ...s, corners: { a1: true, h1: false, a8: false, h8: false } });
    const two = evaluate({ ...s, corners: { a1: true, h1: true, a8: false, h8: false } });
    const three = evaluate({ ...s, corners: { a1: true, h1: true, a8: true, h8: false } });
    expect(one).toBeGreaterThan(none);
    expect(two - one).toBeGreaterThan(one - none);
    expect(three - two).toBeGreaterThan(two - one);
  });

  it('counts a piece the side to move can capture partly against its owner', () => {
    const safe = evaluate(position({ a8: 'K', h4: 'Q', d5: 'p' }, checkersTurn));
    const hanging = evaluate(position({ a8: 'K', c4: 'Q', d5: 'p' }, checkersTurn));
    expect(hanging).toBeLessThan(safe);
    expect(hanging).toBeGreaterThan(safe - 9);
    const checkerSafe = evaluate(position({ a8: 'K', h1: 'R', d5: 'p' }, chessTurn));
    const checkerHanging = evaluate(position({ a8: 'K', d1: 'R', d5: 'p' }, chessTurn));
    expect(checkerHanging).toBeGreaterThan(checkerSafe);
  });

  it('gives checkers a small bonus for pawns nearer chess’s back rank', () => {
    const far = evaluate(position({ a8: 'K', d7: 'p' }, chessTurn));
    const near = evaluate(position({ a8: 'K', d3: 'p' }, chessTurn));
    expect(near).toBeLessThan(far);
    expect(far - near).toBeLessThan(1);
  });

  it('counts a stranded all-pawn stack on rank 1 as nearly nothing (Q27)', () => {
    const stranded = evaluate(position({ a8: 'K', d1: 'pp' }, chessTurn));
    const free = evaluate(position({ a8: 'K', d4: 'pp' }, chessTurn));
    expect(stranded).toBeGreaterThan(free + 2);
    expect(stranded).toBeLessThan(0);
  });

  it('does not change the position it scores', () => {
    const s = position({ a8: 'K', c4: 'Q', d5: 'pk' }, checkersTurn);
    const before = JSON.stringify(s);
    evaluate(s);
    expect(JSON.stringify(s)).toBe(before);
  });
});
