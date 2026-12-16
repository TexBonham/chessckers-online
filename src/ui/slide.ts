import { traceJump, traceOrtho } from '../engine/checkers';
import type { Cell, GameState, Move, Sq } from '../engine/types';
import type { Pos } from './input';

export interface Slide {
  /** The moving piece as it looked before the move: for a partial stack, only the pieces lifted. */
  piece: Cell;
  /** Waypoints from the start square to where it stops, in grid positions (margin cells allowed). */
  points: Pos[];
  /** The square it ends on in the new position, hidden while the piece travels; null when it does not survive. */
  lands: Sq | null;
}

const posOf = (s: Sq): Pos => ({ f: s % 10, r: Math.floor(s / 10) });

/** Landings far beyond the grid are drawn on the margin, where the off-board markers are. */
function clamp(p: Pos): Pos {
  return { f: Math.min(10, Math.max(-1, p.f)), r: Math.min(10, Math.max(-1, p.r)) };
}

function lifted(cell: Cell, count: number): Cell {
  if (cell === null || cell.side !== 'checkers') {
    return cell;
  }
  return { side: 'checkers', stack: cell.stack.slice(cell.stack.length - count) };
}

/** The path the moved piece takes, worked out from the position before the move. */
export function slideFor(before: GameState, m: Move): Slide {
  const start = posOf(m.from);
  const cell = before.board[m.from];
  if (m.side === 'chess') {
    return { piece: cell, points: [start, posOf(m.to)], lands: m.to };
  }
  if (m.kind === 'step') {
    return { piece: lifted(cell, m.count), points: [start, posOf(m.to)], lands: m.to };
  }
  if (m.kind === 'double') {
    return { piece: cell, points: [start, posOf(m.to)], lands: m.to };
  }
  if (m.kind === 'jump') {
    const trace = traceJump(before.board, m);
    const points = [start];
    for (let i = 0; i < trace.landings.length; i++) {
      points.push(clamp(trace.landings[i]));
      const back = trace.returns[i];
      if (back !== null) {
        points.push(posOf(back));
      }
    }
    // A chain that stops on a transient square returns from there too (Q13, Q15).
    const lastReturn = trace.returns[trace.returns.length - 1];
    if (trace.end === 'returned' && trace.finalSq !== null && lastReturn === null) {
      points.push(posOf(trace.finalSq));
    }
    return { piece: cell, points, lands: trace.finalSq };
  }
  const trace = traceOrtho(before.board, m);
  const points = [start, clamp(trace.path[trace.path.length - 1])];
  if (trace.end === 'returned' && trace.finalSq !== null) {
    points.push(posOf(trace.finalSq));
  }
  return { piece: lifted(cell, m.count), points, lands: trace.finalSq };
}

/** Where the piece is at time `t` (0 to 1), giving each hop of the path equal time. */
export function pointAlong(points: Pos[], t: number): Pos {
  if (points.length === 1 || t <= 0) {
    return points[0];
  }
  if (t >= 1) {
    return points[points.length - 1];
  }
  const hops = points.length - 1;
  const at = t * hops;
  const i = Math.floor(at);
  const k = at - i;
  const a = points[i];
  const b = points[i + 1];
  return { f: a.f + (b.f - a.f) * k, r: a.r + (b.r - a.r) * k };
}

export const SLIDE_MS = 250;

export function prefersReducedMotion(): boolean {
  if (typeof matchMedia !== 'function') {
    return false;
  }
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}
