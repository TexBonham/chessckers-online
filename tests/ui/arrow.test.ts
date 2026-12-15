import { describe, expect, it } from 'vitest';
import { offBoardArrow } from '../../src/ui/arrow';

describe('offBoardArrow', () => {
  it('runs from just off the moving piece, along its line, to just past the edge of the grid', () => {
    // The reported rook capture: from i2 over h1 and g0, landing beyond the ring at e-2.
    const { start, tip } = offBoardArrow({ f: 9, r: 2 }, { f: 5, r: -2 });
    expect(start.f).toBeCloseTo(8.65);
    expect(start.r).toBeCloseTo(1.65);
    // g0 is the last square on the grid; the tip is 0.35 squares past the grid's edge (r = -0.5).
    expect(tip.f).toBeCloseTo(6.15);
    expect(tip.r).toBeCloseTo(-0.85);
  });

  it('works for sideways moves and for every edge', () => {
    const close = (p: { f: number; r: number }, f: number, r: number) => {
      expect(p.f).toBeCloseTo(f);
      expect(p.r).toBeCloseTo(r);
    };
    close(offBoardArrow({ f: 4, r: 8 }, { f: 4, r: 11 }).tip, 4, 9.85);
    close(offBoardArrow({ f: 1, r: 4 }, { f: -2, r: 4 }).tip, -0.85, 4);
    close(offBoardArrow({ f: 8, r: 8 }, { f: 11, r: 11 }).tip, 9.85, 9.85);
  });
});
