import { describe, expect, it } from 'vitest';
import { DISC_HEIGHT, cellAt, cellCenter, modelKey, stackLevels, upsideDown } from '../../src/ui/view3d/geometry';
import type { Cell, CheckerPiece } from '../../src/engine/types';

describe('3D board coordinates', () => {
  it('round-trips every grid and margin cell in both orientations', () => {
    for (const o of ['chess', 'checkers'] as const) {
      for (let f = -1; f <= 10; f++) {
        for (let r = -1; r <= 10; r++) {
          const { x, z } = cellCenter({ f, r }, o);
          expect(cellAt(x, z, o)).toEqual({ f, r });
          expect(cellAt(x + 0.45, z - 0.45, o)).toEqual({ f, r });
        }
      }
    }
  });

  it('puts rank 1 nearest the camera and file a on the left for chess, the reverse for checkers', () => {
    const chess = (f: number, r: number) => cellCenter({ f, r }, 'chess');
    expect(chess(1, 1).z).toBeGreaterThan(chess(1, 8).z);
    expect(chess(1, 1).x).toBeLessThan(chess(8, 1).x);
    const checkers = (f: number, r: number) => cellCenter({ f, r }, 'checkers');
    expect(checkers(1, 8).z).toBeGreaterThan(checkers(1, 1).z);
    expect(checkers(8, 1).x).toBeLessThan(checkers(1, 1).x);
  });

  it('centres the 10x10 grid on the origin', () => {
    expect(cellCenter({ f: 0, r: 0 }, 'chess')).toEqual({ x: -4.5, z: 4.5 });
    expect(cellCenter({ f: 9, r: 9 }, 'chess')).toEqual({ x: 4.5, z: -4.5 });
  });

  it('answers null for points beyond the margin', () => {
    expect(cellAt(7, 0, 'chess')).toBeNull();
    expect(cellAt(0, -7, 'checkers')).toBeNull();
  });
});

describe('3D pieces', () => {
  const stack = (code: string): CheckerPiece[] => [...code].map((ch) => ({ king: ch === 'k', colour: 'red' }));

  it('stacks discs bottom to top, one disc height apart, up to 24 high', () => {
    expect(stackLevels(stack('p'))).toEqual([{ y: 0, king: false, colour: 'red' }]);
    expect(stackLevels(stack('pk')).map((l) => [l.y, l.king])).toEqual([[0, false], [DISC_HEIGHT, true]]);
    const tall = stackLevels(stack('k'.repeat(24)));
    expect(tall).toHaveLength(24);
    expect(tall[23].y).toBeCloseTo(23 * DISC_HEIGHT, 10);
  });

  it('picks one model per chess kind, a checker model for stacks, and turns the reversed pawn over', () => {
    const chess = (kind: 'K' | 'Q' | 'R' | 'B' | 'N' | 'P', reversed = false): Exclude<Cell, null> => ({ side: 'chess', kind, reversed });
    expect((['K', 'Q', 'R', 'B', 'N', 'P'] as const).map((k) => modelKey(chess(k)))).toEqual(['K', 'Q', 'R', 'B', 'N', 'P']);
    expect(modelKey({ side: 'checkers', stack: stack('pk') })).toBe('checker');
    expect(upsideDown(chess('P', true))).toBe(true);
    expect(upsideDown(chess('P'))).toBe(false);
    expect(upsideDown({ side: 'checkers', stack: stack('p') })).toBe(false);
  });
});
