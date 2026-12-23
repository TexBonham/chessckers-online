import { cloneState, fileOf, rankOf, sq } from './board';
import { A1, C1, E1, G1, H1 } from './chess';
import { crown, traceJump, traceOrtho } from './checkers';
import type { Cell, CheckerPiece, ChessMove, CheckersMove, GameState, Move, Sq } from './types';
import { IllegalMoveError } from './types';

const CORNERS: Record<Sq, keyof GameState['corners']> = {
  [sq(1, 1)]: 'a1',
  [sq(8, 1)]: 'h1',
  [sq(1, 8)]: 'a8',
  [sq(8, 8)]: 'h8',
};

export interface Applied {
  state: GameState;
  /** A chess pawn moved or a piece died (Q2). */
  resetsQuiet: boolean;
}

/** Applies a move already known to be legal. Does not switch turns or score the game. */
export function applyRaw(s: GameState, m: Move): Applied {
  const next = cloneState(s);
  const resetsQuiet = applyInPlace(next, m);
  return { state: next, resetsQuiet };
}

/**
 * Applies a move already known to be legal to `s` itself; returns whether it resets the quiet count.
 * Cells are replaced, never edited, so `s.board` may share cell objects with another state.
 */
export function applyInPlace(s: GameState, m: Move): boolean {
  if (m.side === 'chess') {
    return applyChess(s, m);
  }
  return applyCheckers(s, m);
}

/** Moves the pieces for a chess move on `b` alone (captures, castling rook, promotion, di passaggio). */
export function moveChessPieces(b: Cell[], m: ChessMove, dp: GameState['diPassaggio']): boolean {
  const piece = b[m.from];
  if (piece === null || piece.side !== 'chess') {
    throw new IllegalMoveError('No chess piece on that square');
  }
  let resets = piece.kind === 'P' || b[m.to] !== null;
  if (piece.kind === 'P' && dp !== null && m.to === dp.passed && b[m.to] === null) {
    b[dp.checker] = null;
    resets = true;
  }
  b[m.to] = { ...piece };
  b[m.from] = null;
  if (piece.kind === 'K' && m.from === E1 && (m.to === G1 || m.to === C1)) {
    const [rookFrom, rookTo] = m.to === G1 ? [H1, sq(6, 1)] : [A1, sq(4, 1)];
    b[rookTo] = b[rookFrom];
    b[rookFrom] = null;
  }
  if (m.promotion) {
    b[m.to] = m.promotion === 'P'
      ? { side: 'chess', kind: 'P', reversed: !piece.reversed }
      : { side: 'chess', kind: m.promotion, reversed: false };
  }
  return resets;
}

function applyChess(s: GameState, m: ChessMove): boolean {
  const piece = s.board[m.from];
  const resets = moveChessPieces(s.board, m, s.diPassaggio);
  if (piece !== null && piece.side === 'chess' && piece.kind === 'K') {
    s.castling = { kingSide: false, queenSide: false };
    const corner = CORNERS[m.to];
    if (corner) {
      s.corners = { ...s.corners, [corner]: true };
    }
  }
  if (m.from === H1) {
    s.castling = { ...s.castling, kingSide: false };
  }
  if (m.from === A1) {
    s.castling = { ...s.castling, queenSide: false };
  }
  s.diPassaggio = null;
  return resets;
}

function place(s: GameState, at: Sq, pieces: CheckerPiece[]): void {
  const existing = s.board[at];
  const below = existing !== null && existing.side === 'checkers' ? existing.stack : [];
  s.board[at] = { side: 'checkers', stack: [...below, ...pieces] };
}

/** Takes the top `count` pieces off the stack at `from`. */
function lift(s: GameState, from: Sq, count: number): CheckerPiece[] {
  const cell = s.board[from];
  if (cell === null || cell.side !== 'checkers' || count < 1 || count > cell.stack.length) {
    throw new IllegalMoveError('Cannot lift that many checkers');
  }
  const stack = cell.stack;
  const group = stack.slice(stack.length - count);
  const rest = stack.slice(0, stack.length - count);
  s.board[from] = rest.length > 0 ? { side: 'checkers', stack: rest } : null;
  return group;
}

function applyCheckers(s: GameState, m: CheckersMove): boolean {
  s.diPassaggio = null;
  if (m.kind === 'step' || m.kind === 'double') {
    const group = lift(s, m.from, m.kind === 'step' ? m.count : 1);
    let promoted = group;
    if (rankOf(m.to) === 1) {
      promoted = crown(group, s.options.variants?.singlePromotion === true);
    }
    const landsOnEmpty = s.board[m.to] === null;
    place(s, m.to, promoted);
    if (m.kind === 'double' && landsOnEmpty) {
      const passed = sq((fileOf(m.from) + fileOf(m.to)) / 2, (rankOf(m.from) + rankOf(m.to)) / 2);
      s.diPassaggio = { passed, checker: m.to };
    }
    return false;
  }
  if (m.kind === 'jump') {
    const trace = traceJump(s.board, m, s.options.variants?.singlePromotion === true);
    s.board[m.from] = null;
    for (const c of trace.captured) {
      s.board[c] = null;
    }
    if (trace.finalSq !== null) {
      place(s, trace.finalSq, trace.stack);
    }
    return true;
  }
  const trace = traceOrtho(s.board, m);
  const group = lift(s, m.from, m.count);
  const flips = new Set(m.flips);
  if (flips.size !== m.dist || m.flips.some((i) => !group[i]?.king)) {
    throw new IllegalMoveError('Flip exactly one king per square moved');
  }
  const flipped = group.map((p, i) => (flips.has(i) ? { ...p, king: false } : p));
  for (const c of trace.captured) {
    s.board[c] = null;
  }
  if (trace.finalSq !== null) {
    place(s, trace.finalSq, flipped);
  }
  return trace.captured.length > 0;
}
