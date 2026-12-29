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
 * Crowns a stack reaching chess's back rank: every piece, or under the single-promotion variant only its topmost pawn.
 */
export function crown(stack: CheckerPiece[], singlePromotion: boolean): CheckerPiece[] {
  if (!singlePromotion) {
    return promoteAll(stack);
  }
  const out = stack.map((p) => ({ ...p }));
  for (let i = out.length - 1; i >= 0; i--) {
    if (!out[i].king) {
      out[i].king = true;
      break;
    }
  }
  return out;
}

/**
 * The directions in which the top piece at (f, r) has a capture of normal checkers' shape: an enemy right beside the
 * stack and an empty on-board square behind it, never reversing the chain's last jump. This is the standard capture
 * that forces a turn (Q8) and, at any locked distance, a chain (clarification G as corrected 2026-12-19).
 */
function standardCaptureDirs(
  board: Cell[], f: number, r: number, stack: CheckerPiece[], lastDir: DiagDir | null,
): DiagDir[] {
  const out: DiagDir[] = [];
  for (const d of captainDiagDirs(stack)) {
    if (lastDir !== null && isReverse(lastDir, d)) {
      continue;
    }
    const [df, dr] = DIAG[d];
    if (!onBoard(f + df, r + dr) || !onBoard(f + 2 * df, r + 2 * dr)) {
      continue;
    }
    if (at(board, f + df, r + dr)?.side === 'chess' && at(board, f + 2 * df, r + 2 * dr) === null) {
      out.push(d);
    }
  }
  return out;
}

/** The turn-level forcing test: does any checkers top piece have a standard capture? (Q8) */
export function hasStandardCapture(board: Cell[]): boolean {
  for (let s = 0; s < 100; s++) {
    const stack = stackOf(board, s);
    if (stack && standardCaptureDirs(board, fileOf(s), rankOf(s), stack, null).length > 0) {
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

  const recurse = (pos: Pos, stack: CheckerPiece[], offBoard: boolean) => {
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
      // Only the captain steers the rest of the chain, and every rule variant crowns it.
      const nextStack = touchesPromotionRank(step) ? promoteAll(stack) : stack;
      if (step.outcome === 'suicide') {
        visit.onComplete?.([...dirs]);
      } else if (step.outcome === 'beyond') {
        // Q14 as revised 2026-12-17: the chain goes on from the landing point, as if the board went on; the piece
        // comes back to its return square only when the move ends.
        recurse(step.landing, nextStack, true);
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
    // Ending here: always allowed off the board, on a transient square (Q13) or past the ring (Q14); on the board
    // only when no capture of normal checkers' shape forces the chain on (clarification G as corrected 2026-12-19).
    // Such a capture forces the chain only when the jump at the locked distance in its direction is legal (a suicide
    // counts); a forced chain may then go on in any direction at that distance (Q21).
    const forced = !offBoard
      && standardCaptureDirs(board, pos.f, pos.r, stack, last).some((d) => jumpOnce(board, pos, d, dist) !== null);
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
export function traceJump(boardIn: Cell[], m: JumpMove, singlePromotion = false): JumpTrace {
  const board = boardIn.slice();
  let stack = stackOf(board, m.from);
  if (!stack || m.dirs.length === 0 || m.dist < 1 || m.dist > stack.length) {
    throw new IllegalMoveError('Not a jump from a checkers stack');
  }
  board[m.from] = null;
  let pos: Pos = { f: fileOf(m.from), r: rankOf(m.from) };
  const landings: Pos[] = [];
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
    if (touchesPromotionRank(step) && stack.some((p) => !p.king) && !(singlePromotion && promoted)) {
      stack = crown(stack, singlePromotion);
      promoted = true;
    }
    landings.push(step.landing);
    pos = step.landing;
    lastStep = step;
  }
  const step = lastStep as JumpStep;
  if (step.outcome === 'suicide') {
    return { landings, captured, end: 'suicide', finalSq: null, promoted, stack };
  }
  if (step.outcome === 'landed') {
    return { landings, captured, end: 'landed', finalSq: sq(pos.f, pos.r), promoted, stack };
  }
  return { landings, captured, end: 'returned', finalSq: returnSquare(step), promoted, stack };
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

function stepMoves(board: Cell[], from: Sq, out: CheckersMove[], allowDouble: boolean): void {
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
  if (allowDouble && r0 === CHECKERS_BACK_RANK && !stack[stack.length - 1].king) {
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
  const allowDouble = s.options.variants?.noBackRankDouble !== true;
  for (let from = 0; from < 100; from++) {
    if (!stackOf(board, from) || isTransient(fileOf(from), rankOf(from))) {
      continue;
    }
    stepMoves(board, from, all, allowDouble);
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
