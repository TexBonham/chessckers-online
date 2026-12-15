import { inGrid } from '../engine/board';
import type { Pos } from './input';

/** How far an off-board arrow starts from the moving piece's centre, in squares. */
const START = 0.35;
/** How far past the grid's last square the arrow's tip reaches: 0.35 squares beyond the grid's edge. */
const REACH = 0.85;

/**
 * The arrow for a move that leaves the board, in grid coordinates: from just off the piece at `from`, along the line
 * towards `to`, to just past the edge of the grid.
 */
export function offBoardArrow(from: Pos, to: Pos): { start: Pos; tip: Pos } {
  const df = Math.sign(to.f - from.f);
  const dr = Math.sign(to.r - from.r);
  let last = from;
  for (let p = { f: from.f + df, r: from.r + dr }; inGrid(p.f, p.r); p = { f: p.f + df, r: p.r + dr }) {
    last = p;
  }
  return {
    start: { f: from.f + START * df, r: from.r + START * dr },
    tip: { f: last.f + REACH * df, r: last.r + REACH * dr },
  };
}
