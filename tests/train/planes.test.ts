import { describe, expect, it } from 'vitest';
import { newGame, parseSquare } from '../../src/engine/board';
import { positionKey } from '../../src/engine/rules';
import { PLANES, encodePlanes } from '../../src/train/planes';
import { position } from '../engine/helpers';

const plane = (x: Float32Array, name: string) => {
  const p = PLANES.indexOf(name);
  expect(p, name).toBeGreaterThanOrEqual(0);
  return x.subarray(p * 100, p * 100 + 100);
};
const at = (x: Float32Array, name: string, square: string) => plane(x, name)[parseSquare(square)];
const sum = (a: Float32Array) => a.reduce((t, v) => t + v, 0);

describe('position planes', () => {
  it('encodes the opening: one king, the ring, chess to move', () => {
    const x = encodePlanes(newGame({ chessColour: 'white' }));
    expect(x).toHaveLength(PLANES.length * 100);
    expect(sum(plane(x, 'chess-K'))).toBe(1);
    expect(at(x, 'chess-K', 'e1')).toBe(1);
    expect(sum(plane(x, 'ring'))).toBe(36);
    expect(sum(plane(x, 'chess-to-move'))).toBe(100);
    expect(sum(plane(x, 'chess-two-moves'))).toBe(100);
  });

  it('encodes stacks, reversed pawns, the side to move and corners visited', () => {
    const s = position({ c3: 'ppk', e1: 'K', a2: 'P!' }, {
      sideToMove: 'checkers', chessMovesLeft: 1, corners: { a1: true, h1: false, a8: false, h8: true },
    });
    const x = encodePlanes(s);
    expect(at(x, 'stack-height', 'c3')).toBeCloseTo(0.75);
    expect(at(x, 'stack-pawns', 'c3')).toBeCloseTo(0.5);
    expect(at(x, 'stack-kings', 'c3')).toBeCloseTo(0.25);
    expect(at(x, 'top-is-king', 'c3')).toBe(1);
    expect(at(x, 'chess-P-reversed', 'a2')).toBe(1);
    expect(at(x, 'chess-P', 'a2')).toBe(0);
    expect(sum(plane(x, 'chess-to-move'))).toBe(0);
    expect(sum(plane(x, 'chess-two-moves'))).toBe(0);
    expect(sum(plane(x, 'corners-visited'))).toBe(2);
    expect([at(x, 'corners-visited', 'a1'), at(x, 'corners-visited', 'h8')]).toEqual([1, 1]);
  });

  it('encodes the quiet count, repetitions, castling and a pending di passaggio', () => {
    const base = position({ e1: 'K', d6: 'p' }, {
      quietTurns: 50, castling: { kingSide: true, queenSide: false },
      diPassaggio: { passed: parseSquare('d7'), checker: parseSquare('d6') },
    });
    const s = { ...base, repetition: { [positionKey(base)]: 2 } };
    const x = encodePlanes(s);
    expect(plane(x, 'quiet-turns')[0]).toBeCloseTo(0.5);
    expect(plane(x, 'repetitions')[55]).toBeCloseTo(2 / 3);
    expect(sum(plane(x, 'castle-king-side'))).toBe(100);
    expect(sum(plane(x, 'castle-queen-side'))).toBe(0);
    expect(sum(plane(x, 'di-passaggio'))).toBe(1);
    expect(at(x, 'di-passaggio', 'd7')).toBe(1);
  });
});
