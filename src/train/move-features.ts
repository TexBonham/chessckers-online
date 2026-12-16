import { fileOf, inGrid, rankOf, sq } from '../engine/board';
import { traceJump, traceOrtho, type Pos } from '../engine/checkers';
import type { GameState, Move, Sq } from '../engine/types';

/**
 * How the network sees a legal move (spec 2026-12-06 §3, "move scoring instead of a fixed action space"): its start
 * and end squares, the squares of every piece it takes, its kind, and a few counts. The orders are part of the model
 * contract (train/CONTRACT.md).
 */
export const MOVE_KINDS = ['chess', 'chess-promotion', 'step', 'double', 'jump', 'ortho'] as const;
export const MOVE_SCALARS = ['lifted', 'distance', 'chain', 'flips'] as const;

/** Counts are divided by this so they land in [0, 1] for any stack the game can build. */
const COUNT_SCALE = 12;

export interface MoveBatch {
  count: number;
  from: Int32Array;
  /** Where the moving piece ends: the landing, the return square off the board, or a suicide's target. */
  to: Int32Array;
  /** count × 100: 1 on every square whose piece the move takes. */
  captured: Float32Array;
  /** count × MOVE_KINDS.length, one-hot. */
  kind: Float32Array;
  /** count × MOVE_SCALARS.length. */
  scalars: Float32Array;
}

interface Described {
  to: Sq;
  captured: Sq[];
  kind: (typeof MOVE_KINDS)[number];
  lifted: number;
  distance: number;
  chain: number;
  flips: number;
}

/** The square a traced checkers move ends on: its final square, or for a suicide the last square it reached. */
function endSquare(finalSq: Sq | null, path: Pos[]): Sq {
  if (finalSq !== null) {
    return finalSq;
  }
  const inside = path.filter((p) => inGrid(p.f, p.r));
  const last = inside[inside.length - 1];
  return sq(last.f, last.r);
}

function describe(s: GameState, m: Move): Described {
  if (m.side === 'chess') {
    const captured: Sq[] = [];
    if (s.board[m.to] !== null) {
      captured.push(m.to);
    }
    if (s.diPassaggio !== null && s.diPassaggio.passed === m.to) {
      captured.push(s.diPassaggio.checker);
    }
    let kind: Described['kind'] = 'chess';
    if (m.promotion !== undefined) {
      kind = 'chess-promotion';
    }
    const distance = Math.max(Math.abs(fileOf(m.to) - fileOf(m.from)), Math.abs(rankOf(m.to) - rankOf(m.from)));
    return { to: m.to, captured, kind, lifted: 1, distance, chain: 0, flips: 0 };
  }
  if (m.kind === 'step') {
    return { to: m.to, captured: [], kind: 'step', lifted: m.count, distance: 1, chain: 0, flips: 0 };
  }
  if (m.kind === 'double') {
    return { to: m.to, captured: [], kind: 'double', lifted: 1, distance: 2, chain: 0, flips: 0 };
  }
  if (m.kind === 'jump') {
    const t = traceJump(s.board, m);
    const cell = s.board[m.from];
    let lifted = 1;
    if (cell?.side === 'checkers') {
      lifted = cell.stack.length;
    }
    return { to: endSquare(t.finalSq, t.landings), captured: t.captured, kind: 'jump', lifted, distance: m.dist, chain: m.dirs.length, flips: 0 };
  }
  const t = traceOrtho(s.board, m);
  return { to: endSquare(t.finalSq, t.path), captured: t.captured, kind: 'ortho', lifted: m.count, distance: m.dist, chain: 0, flips: m.flips.length };
}

export function encodeMoves(s: GameState, moves: Move[]): MoveBatch {
  const n = moves.length;
  const b: MoveBatch = {
    count: n,
    from: new Int32Array(n),
    to: new Int32Array(n),
    captured: new Float32Array(n * 100),
    kind: new Float32Array(n * MOVE_KINDS.length),
    scalars: new Float32Array(n * MOVE_SCALARS.length),
  };
  moves.forEach((m, i) => {
    const d = describe(s, m);
    b.from[i] = m.from;
    b.to[i] = d.to;
    for (const c of d.captured) {
      b.captured[i * 100 + c] = 1;
    }
    b.kind[i * MOVE_KINDS.length + MOVE_KINDS.indexOf(d.kind)] = 1;
    const values = [d.lifted, d.distance, d.chain, d.flips];
    values.forEach((v, k) => {
      b.scalars[i * MOVE_SCALARS.length + k] = v / COUNT_SCALE;
    });
  });
  return b;
}
