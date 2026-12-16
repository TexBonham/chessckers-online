import {
  CHECKERS_BACK_RANK,
  CHECKERS_FORWARD_DIAG,
  CHECKERS_FORWARD_ORTHO,
  DIAG,
  DIAG_DIRS,
  ORTHO,
  ORTHO_DIRS,
  fileOf,
  inGrid,
  isReverse,
  isTransient,
  onBoard,
  rankOf,
  sq,
} from './board';
import type {
  Cell,
  CheckerPiece,
  CheckersCell,
  CheckersMove,
  DiagDir,
  GameState,
  JumpMove,
  OrthoDir,
  OrthoMove,
  Sq,
} from './types';
import { IllegalMoveError } from './types';

export interface Pos { f: number; r: number }

export interface JumpTrace {
  landings: Pos[];
  captured: Sq[];
  end: 'landed' | 'suicide' | 'returned';
  finalSq: Sq | null;
  promoted: boolean;
  /** The moving stack after any promotion. */
  stack: CheckerPiece[];
  /** Per jump: the square the stack came back to when that jump landed beyond the ring (Q14, Q15), else null. */
  returns: (Sq | null)[];
}

export interface OrthoTrace {
  path: Pos[];
  captured: Sq[];
  end: 'landed' | 'suicide' | 'returned';
  finalSq: Sq | null;
}

const at = (board: Cell[], f: number, r: number): Cell => (inGrid(f, r) ? board[sq(f, r)] : null);

function stackOf(board: Cell[], s: Sq): CheckerPiece[] | null {
  const c = board[s];
  return c !== null && c.side === 'checkers' ? c.stack : null;
}

function captainDiagDirs(stack: CheckerPiece[]): DiagDir[] {
  return stack[stack.length - 1].king ? DIAG_DIRS : CHECKERS_FORWARD_DIAG;
}

function promoteAll(stack: CheckerPiece[]): CheckerPiece[] {
  return stack.map((p) => ({ ...p, king: true }));
}

/**
 * Does the top piece have a capture of normal checkers' shape from (f, r) at distance `dist`: empty squares, then an
 * enemy on the last square passed, then an empty on-board square to land on? At distance 1 this is the standard
 * capture that forces a turn (Q8); at a chain's locked distance it forces the chain on (clarification G, 2026-12-15).
 */
function normalCaptureAt(
  board: Cell[], f: number, r: number, stack: CheckerPiece[], dist: number, lastDir: DiagDir | null,
): boolean {
  for (const d of captainDiagDirs(stack)) {
    if (lastDir !== null && isReverse(lastDir, d)) {
      continue;
    }
    const [df, dr] = DIAG[d];
    if (!onBoard(f + dist * df, r + dist * dr) || !onBoard(f + (dist + 1) * df, r + (dist + 1) * dr)) {
      continue;
    }
    let clear = true;
    for (let i = 1; i < dist; i++) {
      if (at(board, f + i * df, r + i * dr) !== null) {
        clear = false;
        break;
      }
    }
    const enemy = at(board, f + dist * df, r + dist * dr);
    const landing = at(board, f + (dist + 1) * df, r + (dist + 1) * dr);
    if (clear && enemy?.side === 'chess' && landing === null) {
      return true;
    }
  }
  return false;
}

/** The turn-level forcing test: does any checkers top piece have a standard capture? (Q8) */
export function hasStandardCapture(board: Cell[]): boolean {
  for (let s = 0; s < 100; s++) {
    const stack = stackOf(board, s);
    if (stack && normalCaptureAt(board, fileOf(s), rankOf(s), stack, 1, null)) {
      return true;
    }
  }
  return false;
}

interface JumpStep {
  passed: Pos[];
  captured: Sq[];
  landing: Pos;
  outcome: 'landed' | 'transient' | 'beyond' | 'suicide';
}

/** One jump of `dist` squares from pos. Null when illegal (no enemy passed, a friendly passed or landed on). */
function jumpOnce(board: Cell[], pos: Pos, d: DiagDir, dist: number): JumpStep | null {
  const [df, dr] = DIAG[d];
  const passed: Pos[] = [];
  const captured: Sq[] = [];
  for (let i = 1; i <= dist; i++) {
    const p = { f: pos.f + i * df, r: pos.r + i * dr };
    const c = at(board, p.f, p.r);
    if (c?.side === 'checkers') {
      return null;
    }
    if (c?.side === 'chess') {
      captured.push(sq(p.f, p.r));
    }
    passed.push(p);
  }
  if (captured.length === 0) {
    return null;
  }
  const landing = { f: pos.f + (dist + 1) * df, r: pos.r + (dist + 1) * dr };
  const lc = at(board, landing.f, landing.r);
  if (lc?.side === 'checkers') {
    return null;
  }
  let outcome: JumpStep['outcome'];
  if (lc?.side === 'chess') {
    outcome = 'suicide';
  } else if (onBoard(landing.f, landing.r)) {
    outcome = 'landed';
  } else if (inGrid(landing.f, landing.r)) {
    outcome = 'transient';
  } else {
    outcome = 'beyond';
  }
  return { passed, captured, landing, outcome };
}

/** Clarification B: landing on or passing one of chess's eight back-rank squares promotes. */
function touchesPromotionRank(step: JumpStep): boolean {
  return [...step.passed, step.landing].some((p) => p.r === 1 && onBoard(p.f, p.r));
}

/** Q15: the last on-board square on or passed over during the final jump. */
function returnSquare(step: JumpStep): Sq {
  const cells = [...step.passed, step.landing].filter((p) => onBoard(p.f, p.r));
  const last = cells[cells.length - 1];
  return sq(last.f, last.r);
}

interface ChainVisitor {
  /** Called after each jump with the squares it captured. */
  onJump?: (captured: Sq[]) => void;
  /** Called for every chain that is a complete legal move. */
  onComplete?: (dirs: DiagDir[]) => void;
}

/**
 * Depth-first search over every jump chain of the whole stack at `from` with a fixed distance.
 * Mutates `board` while searching and restores it.
 */
function exploreChains(board: Cell[], from: Sq, dist: number, visit: ChainVisitor): void {
  const origin = board[from] as CheckersCell;
  board[from] = null;
  const dirs: DiagDir[] = [];

  const recurse = (pos: Pos, stack: CheckerPiece[], onTransient: boolean) => {
    const last = dirs.length > 0 ? dirs[dirs.length - 1] : null;
    for (const d of captainDiagDirs(stack)) {
      if (last !== null && isReverse(last, d)) {
        continue;
      }
      const step = jumpOnce(board, pos, d, dist);
      if (step === null) {
        continue;
      }
      dirs.push(d);
      const removed = step.captured.map((s) => [s, board[s]] as const);
      for (const [s] of removed) {
        board[s] = null;
      }
      visit.onJump?.(step.captured);
      const nextStack = touchesPromotionRank(step) ? promoteAll(stack) : stack;
      if (step.outcome === 'suicide') {
        visit.onComplete?.([...dirs]);
      } else if (step.outcome === 'beyond') {
        // Q14 as revised 2026-12-15: back at once to the return square, and the chain goes on from there.
        const back = returnSquare(step);
        recurse({ f: fileOf(back), r: rankOf(back) }, nextStack, false);
      } else {
        recurse(step.landing, nextStack, step.outcome === 'transient');
      }
      for (const [s, c] of removed) {
        board[s] = c;
      }
      dirs.pop();
    }
    if (dirs.length === 0) {
      return;
    }
    // Ending here: always allowed from a transient square (Q13); on the board only when no capture of normal
    // checkers' shape at the locked distance forces the chain on (clarification G). A forced chain may then go
    // on in any direction at that distance (Q21), and such a capture is always one of them.
    const forced = !onTransient && normalCaptureAt(board, pos.f, pos.r, stack, dist, last);
    if (!forced) {
      visit.onComplete?.([...dirs]);
    }
  };

  recurse({ f: fileOf(from), r: rankOf(from) }, origin.stack, false);
  board[from] = origin;
}

function jumpMoves(board: Cell[], from: Sq): JumpMove[] {
  const stack = stackOf(board, from);
  if (!stack) {
    return [];
  }
  const out: JumpMove[] = [];
  for (let dist = 1; dist <= stack.length; dist++) {
    exploreChains(board, from, dist, {
      onComplete: (dirs) => out.push({ side: 'checkers', kind: 'jump', from, dist, dirs }),
    });
  }
  return out;
}

/** Replays a jump chain and reports what it does. Throws IllegalMoveError if a jump is impossible. */
export function traceJump(boardIn: Cell[], m: JumpMove): JumpTrace {
  const board = boardIn.slice();
  let stack = stackOf(board, m.from);
  if (!stack || m.dirs.length === 0 || m.dist < 1 || m.dist > stack.length) {
    throw new IllegalMoveError('Not a jump from a checkers stack');
  }
  board[m.from] = null;
  let pos: Pos = { f: fileOf(m.from), r: rankOf(m.from) };
  const landings: Pos[] = [];
  const returns: (Sq | null)[] = [];
  const captured: Sq[] = [];
  let promoted = false;
  let lastStep: JumpStep | null = null;
  for (let i = 0; i < m.dirs.length; i++) {
    const d = m.dirs[i];
    if (i > 0 && isReverse(m.dirs[i - 1], d)) {
      throw new IllegalMoveError('A chain cannot reverse');
    }
    if (!captainDiagDirs(stack).includes(d)) {
      throw new IllegalMoveError('That direction is not open to this stack');
    }
    const step = jumpOnce(board, pos, d, m.dist);
    if (step === null) {
      throw new IllegalMoveError('Impossible jump');
    }
    if (i < m.dirs.length - 1 && step.outcome === 'suicide') {
      throw new IllegalMoveError('The chain ended before this jump');
    }
    for (const s of step.captured) {
      board[s] = null;
      captured.push(s);
    }
    if (touchesPromotionRank(step) && stack.some((p) => !p.king)) {
      stack = promoteAll(stack);
      promoted = true;
    }
    landings.push(step.landing);
    if (step.outcome === 'beyond') {
      const back = returnSquare(step);
      returns.push(back);
      pos = { f: fileOf(back), r: rankOf(back) };
    } else {
      returns.push(null);
      pos = step.landing;
    }
    lastStep = step;
  }
  const step = lastStep as JumpStep;
  if (step.outcome === 'suicide') {
    return { landings, captured, end: 'suicide', finalSq: null, promoted, stack, returns };
  }
  if (step.outcome === 'landed') {
    return { landings, captured, end: 'landed', finalSq: sq(pos.f, pos.r), promoted, stack, returns };
  }
  return { landings, captured, end: 'returned', finalSq: returnSquare(step), promoted, stack, returns };
}

function orthoMoves(board: Cell[], from: Sq): OrthoMove[] {
  const stack = stackOf(board, from);
  if (!stack) {
    return [];
  }
  const out: OrthoMove[] = [];
  const f0 = fileOf(from);
  const r0 = rankOf(from);
  for (let count = 1; count <= stack.length; count++) {
    const group = stack.slice(stack.length - count);
    const kingIdx = group.map((p, i) => (p.king ? i : -1)).filter((i) => i >= 0);
    if (kingIdx.length === 0) {
      continue;
    }
    // Q23: the direction is fixed by the top piece before any king flips.
    const dirs: OrthoDir[] = group[count - 1].king ? ORTHO_DIRS : [CHECKERS_FORWARD_ORTHO];
    for (const dir of dirs) {
      const [df, dr] = ORTHO[dir];
      let capturedSoFar = 0;
      for (let dist = 1; dist <= kingIdx.length; dist++) {
        if (dist > 1) {
          const prev = at(board, f0 + (dist - 1) * df, r0 + (dist - 1) * dr);
          if (prev?.side === 'checkers') {
            break;
          }
          if (prev?.side === 'chess') {
            capturedSoFar++;
          }
        }
        const lf = f0 + dist * df;
        const lr = r0 + dist * dr;
        const lc = at(board, lf, lr);
        let legal: boolean;
        if (capturedSoFar === 0) {
          legal = onBoard(lf, lr) && lc?.side !== 'chess';
        } else {
          legal = count === stack.length && lc?.side !== 'checkers';
        }
        if (legal) {
          out.push({ side: 'checkers', kind: 'ortho', from, count, dir, dist, flips: kingIdx.slice(0, dist) });
        }
      }
    }
  }
  return out;
}

/** Replays a sideways move and reports what it does. Throws IllegalMoveError if impossible. */
export function traceOrtho(board: Cell[], m: OrthoMove): OrthoTrace {
  const legal = orthoMoves(board, m.from).some((o) => o.count === m.count && o.dir === m.dir && o.dist === m.dist);
  if (!legal) {
    throw new IllegalMoveError('Impossible sideways move');
  }
  const [df, dr] = ORTHO[m.dir];
  const f0 = fileOf(m.from);
  const r0 = rankOf(m.from);
  const path: Pos[] = [];
  const captured: Sq[] = [];
  for (let i = 1; i <= m.dist; i++) {
    path.push({ f: f0 + i * df, r: r0 + i * dr });
  }
  for (const p of path.slice(0, -1)) {
    if (at(board, p.f, p.r)?.side === 'chess') {
      captured.push(sq(p.f, p.r));
    }
  }
  const landing = path[path.length - 1];
  const lc = at(board, landing.f, landing.r);
  if (lc?.side === 'chess') {
    return { path, captured, end: 'suicide', finalSq: null };
  }
  if (onBoard(landing.f, landing.r)) {
    return { path, captured, end: 'landed', finalSq: sq(landing.f, landing.r) };
  }
  const onBoardPath = path.filter((p) => onBoard(p.f, p.r));
  const last = onBoardPath[onBoardPath.length - 1];
  return { path, captured, end: 'returned', finalSq: sq(last.f, last.r) };
}

function stepMoves(board: Cell[], from: Sq, out: CheckersMove[]): void {
  const stack = stackOf(board, from);
  if (!stack) {
    return;
  }
  const f0 = fileOf(from);
  const r0 = rankOf(from);
  for (let count = 1; count <= stack.length; count++) {
    const top = stack[stack.length - 1];
    for (const d of top.king ? DIAG_DIRS : CHECKERS_FORWARD_DIAG) {
      const [df, dr] = DIAG[d];
      for (let k = 1; k <= count; k++) {
        const f = f0 + k * df;
        const r = r0 + k * dr;
        if (!onBoard(f, r)) {
          break;
        }
        const c = board[sq(f, r)];
        if (c?.side === 'chess') {
          break;
        }
        out.push({ side: 'checkers', kind: 'step', from, count, to: sq(f, r) });
        if (c !== null) {
          break;
        }
      }
    }
  }
  if (r0 === CHECKERS_BACK_RANK && !stack[stack.length - 1].king) {
    for (const d of CHECKERS_FORWARD_DIAG) {
      const [df, dr] = DIAG[d];
      if (!onBoard(f0 + 2 * df, r0 + 2 * dr) || board[sq(f0 + df, r0 + dr)] !== null) {
        continue;
      }
      if (board[sq(f0 + 2 * df, r0 + 2 * dr)]?.side !== 'chess') {
        out.push({ side: 'checkers', kind: 'double', from, to: sq(f0 + 2 * df, r0 + 2 * dr) });
      }
    }
  }
}

function isCapture(board: Cell[], m: CheckersMove): boolean {
  if (m.kind === 'jump') {
    return true;
  }
  if (m.kind === 'ortho') {
    return traceOrtho(board, m).captured.length > 0;
  }
  return false;
}

/** Every legal checkers move, with forcing applied (Q8, Q9). */
export function checkersMoves(s: GameState): CheckersMove[] {
  const board = s.board.slice();
  const all: CheckersMove[] = [];
  for (let from = 0; from < 100; from++) {
    if (!stackOf(board, from) || isTransient(fileOf(from), rankOf(from))) {
      continue;
    }
    stepMoves(board, from, all);
    all.push(...jumpMoves(board, from));
    all.push(...orthoMoves(board, from));
  }
  if (hasStandardCapture(board)) {
    return all.filter((m) => isCapture(board, m));
  }
  return all;
}

/** Every chess-occupied square that some checkers capture could remove (used for check). */
export function checkersCaptureTargets(boardIn: Cell[]): Set<Sq> {
  const board = boardIn.slice();
  const targets = new Set<Sq>();
  for (let from = 0; from < 100; from++) {
    const stack = stackOf(board, from);
    if (!stack) {
      continue;
    }
    for (let dist = 1; dist <= stack.length; dist++) {
      exploreChains(board, from, dist, {
        onJump: (captured) => {
          for (const c of captured) {
            targets.add(c);
          }
        },
      });
    }
    for (const m of orthoMoves(board, from)) {
      if (m.count === stack.length) {
        for (const c of traceOrtho(board, m).captured) {
          targets.add(c);
        }
      }
    }
  }
  return targets;
}
