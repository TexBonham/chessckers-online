import { CHECKERS_FORWARD_DIAG, CHECKERS_FORWARD_ORTHO, DIAG, DIAG_DIRS, ORTHO, ORTHO_DIRS, inGrid, onBoard, sq } from './board';
import { moveChessPieces } from './apply';
import { C1, E1, G1, chessPseudoMoves } from './chess';
import type { Cell, CheckerPiece, ChessMove, DiagDir, GameState, OrthoDir, Sq } from './types';

export function findKing(board: Cell[]): Sq | null {
  for (let i = 0; i < 100; i++) {
    const c = board[i];
    if (c !== null && c.side === 'chess' && c.kind === 'K') {
      return i;
    }
  }
  return null;
}

function cellAt(board: Cell[], f: number, r: number): Cell {
  if (!inGrid(f, r)) {
    return null;
  }
  return board[r * 10 + f];
}

/**
 * Does any jump chain of the stack now at (f, r) capture `target`? Same chains as the move generator:
 * locked distance, no reversals, captured pieces removed as it goes, continuing from transient squares and from
 * the return square of a landing beyond the ring.
 * Mutates `board` while searching and restores it.
 */
function chainCaptures(board: Cell[], f: number, r: number, dist: number, allDirs: boolean, lastDir: number, target: Sq): boolean {
  let dirs: DiagDir[] = CHECKERS_FORWARD_DIAG;
  if (allDirs) {
    dirs = DIAG_DIRS;
  }
  for (const d of dirs) {
    if (lastDir >= 0 && (lastDir + 2) % 4 === d) {
      continue;
    }
    const [df, dr] = DIAG[d];
    let captured = 0;
    let blocked = false;
    let promotes = false;
    let hitsTarget = false;
    for (let i = 1; i <= dist; i++) {
      const pf = f + i * df;
      const pr = r + i * dr;
      const c = cellAt(board, pf, pr);
      if (c !== null && c.side === 'checkers') {
        blocked = true;
        break;
      }
      if (c !== null) {
        captured++;
        if (sq(pf, pr) === target) {
          hitsTarget = true;
        }
      }
      if (pr === 1 && onBoard(pf, pr)) {
        promotes = true;
      }
    }
    if (blocked || captured === 0) {
      continue;
    }
    const lf = f + (dist + 1) * df;
    const lr = r + (dist + 1) * dr;
    const landing = cellAt(board, lf, lr);
    if (landing !== null && landing.side === 'checkers') {
      continue;
    }
    if (hitsTarget) {
      return true;
    }
    if (landing !== null) {
      continue;
    }
    let nf = lf;
    let nr = lr;
    if (!inGrid(lf, lr)) {
      // Q14 as revised 2026-12-15: back to the last on-board square passed (Q15), and the chain goes on from there.
      for (let i = dist; i >= 1; i--) {
        if (onBoard(f + i * df, r + i * dr)) {
          nf = f + i * df;
          nr = r + i * dr;
          break;
        }
      }
    }
    if (lr === 1 && onBoard(lf, lr)) {
      promotes = true;
    }
    const removed: Sq[] = [];
    const cells: Cell[] = [];
    for (let i = 1; i <= dist; i++) {
      const pf = f + i * df;
      const pr = r + i * dr;
      const c = cellAt(board, pf, pr);
      if (c !== null) {
        removed.push(sq(pf, pr));
        cells.push(c);
        board[sq(pf, pr)] = null;
      }
    }
    const found = chainCaptures(board, nf, nr, dist, allDirs || promotes, d, target);
    for (let i = 0; i < removed.length; i++) {
      board[removed[i]] = cells[i];
    }
    if (found) {
      return true;
    }
  }
  return false;
}

/** Does a whole-stack sideways move from `from` pass over `target`? Only the whole stack may pass pieces. */
function orthoCaptures(board: Cell[], from: Sq, stack: CheckerPiece[], target: Sq): boolean {
  let kings = 0;
  for (const p of stack) {
    if (p.king) {
      kings++;
    }
  }
  let dirs: OrthoDir[] = [CHECKERS_FORWARD_ORTHO];
  if (stack[stack.length - 1].king) {
    dirs = ORTHO_DIRS;
  }
  const f0 = from % 10;
  const r0 = Math.floor(from / 10);
  for (const dir of dirs) {
    const [df, dr] = ORTHO[dir];
    // Passing over the square k away needs a move of k + 1, one king flipped per square.
    for (let k = 1; k < kings; k++) {
      const c = cellAt(board, f0 + k * df, r0 + k * dr);
      if (c !== null && c.side === 'checkers') {
        break;
      }
      if (c !== null && sq(f0 + k * df, r0 + k * dr) === target) {
        const landing = cellAt(board, f0 + (k + 1) * df, r0 + (k + 1) * dr);
        return landing === null || landing.side !== 'checkers';
      }
    }
  }
  return false;
}

/** Could any legal checkers capture remove the piece on `target`? (Q29) Exits on the first hit. */
export function squareCapturable(boardIn: Cell[], target: Sq): boolean {
  const board = boardIn.slice();
  for (let from = 0; from < 100; from++) {
    const c = board[from];
    if (c === null || c.side !== 'checkers') {
      continue;
    }
    const stack = c.stack;
    const topKing = stack[stack.length - 1].king;
    board[from] = null;
    let hit = false;
    for (let dist = 1; dist <= stack.length && !hit; dist++) {
      hit = chainCaptures(board, from % 10, Math.floor(from / 10), dist, topKing, -1, target);
    }
    board[from] = c;
    if (hit || orthoCaptures(board, from, stack, target)) {
      return true;
    }
  }
  return false;
}

/** Could any legal checkers move capture the chess king? (Q29) */
export function isKingAttacked(board: Cell[]): boolean {
  const king = findKing(board);
  return king !== null && squareCapturable(board, king);
}

/** Would a chess king standing on `s` (moved there from its current square) be capturable? */
export function squareAttacked(board: Cell[], s: Sq): boolean {
  const copy = board.slice();
  const king = findKing(copy);
  if (king !== null) {
    copy[king] = null;
  }
  copy[s] = { side: 'chess', kind: 'K', reversed: false };
  return squareCapturable(copy, s);
}

/** Whether one pseudo-legal chess move leaves the king safe (and castles only out of, and through, safe squares). */
export function isChessMoveLegal(s: GameState, m: ChessMove): boolean {
  const mover = s.board[m.from];
  const isCastle = m.from === E1 && (m.to === G1 || m.to === C1) && mover?.side === 'chess' && mover.kind === 'K';
  if (isCastle) {
    let through = sq(4, 1);
    if (m.to === G1) {
      through = sq(6, 1);
    }
    if (isKingAttacked(s.board) || squareAttacked(s.board, through)) {
      return false;
    }
  }
  const board = s.board.slice();
  moveChessPieces(board, m, s.diPassaggio);
  return !isKingAttacked(board);
}

/** Chess moves that do not leave the chess king capturable. Tested on a board copy, not a state copy. */
export function chessLegalMoves(s: GameState): ChessMove[] {
  return chessPseudoMoves(s).filter((m) => isChessMoveLegal(s, m));
}
