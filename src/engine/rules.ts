import { newGame } from './board';
import { applyRaw } from './apply';
import { chessLegalMoves, isKingAttacked } from './check';
import { checkersMoves, hasStandardCapture } from './checkers';
import type { GameOptions, GameState, Move, Result, Side } from './types';
import { IllegalMoveError } from './types';

export function legalMoves(s: GameState): Move[] {
  if (s.result) {
    return [];
  }
  return s.sideToMove === 'chess' ? chessLegalMoves(s) : checkersMoves(s);
}

function sameIgnoringFlips(a: Move, b: Move): boolean {
  if (a.side === 'chess' || b.side === 'chess') {
    return a.side === 'chess' && b.side === 'chess' && a.from === b.from && a.to === b.to && a.promotion === b.promotion;
  }
  if (a.kind !== b.kind || a.from !== b.from) {
    return false;
  }
  switch (a.kind) {
    case 'step':
      return b.kind === 'step' && a.count === b.count && a.to === b.to;
    case 'double':
      return b.kind === 'double' && a.to === b.to;
    case 'jump':
      return b.kind === 'jump' && a.dist === b.dist && a.dirs.join() === b.dirs.join();
    case 'ortho':
      return b.kind === 'ortho' && a.count === b.count && a.dir === b.dir && a.dist === b.dist;
  }
}

export function movesEqual(a: Move, b: Move): boolean {
  if (!sameIgnoringFlips(a, b)) {
    return false;
  }
  if (a.side === 'checkers' && a.kind === 'ortho' && b.side === 'checkers' && b.kind === 'ortho') {
    return [...a.flips].sort().join() === [...b.flips].sort().join();
  }
  return true;
}

/** Identity of a position for repetition (Q32): stack order and corners count, checker colours do not. */
export function positionKey(s: GameState): string {
  const cells = s.board
    .map((c) => {
      if (c === null) {
        return '.';
      }
      if (c.side === 'chess') {
        return c.kind + (c.reversed ? '!' : '');
      }
      return `(${c.stack.map((p) => (p.king ? 'k' : 'p')).join('')})`;
    })
    .join('');
  const corners = [s.corners.a1, s.corners.h1, s.corners.a8, s.corners.h8].map(Number).join('');
  const castling = `${Number(s.castling.kingSide)}${Number(s.castling.queenSide)}`;
  const dp = s.diPassaggio ? `${s.diPassaggio.passed}:${s.diPassaggio.checker}` : '-';
  return [cells, s.sideToMove, s.chessMovesLeft, castling, corners, dp].join('|');
}

const other = (side: Side): Side => (side === 'chess' ? 'checkers' : 'chess');

export function applyMove(s: GameState, m: Move): GameState {
  if (s.result) {
    throw new IllegalMoveError('The game is over');
  }
  if (m.side !== s.sideToMove) {
    throw new IllegalMoveError(`It is ${s.sideToMove}'s turn`);
  }
  if (!legalMoves(s).some((l) => sameIgnoringFlips(l, m))) {
    throw new IllegalMoveError('Illegal move');
  }
  const { state: next, resetsQuiet } = applyRaw(s, m);
  let completedKey: string | null = null;
  if (advanceTurn(s, next, resetsQuiet)) {
    completedKey = positionKey(next);
    next.repetition = { ...next.repetition, [completedKey]: (next.repetition[completedKey] ?? 0) + 1 };
  }
  next.result = terminalResult(next, legalMoves(next), completedKey !== null);
  if (next.result === null && completedKey !== null && (next.repetition[completedKey] ?? 0) >= 3) {
    next.result = { winner: null, reason: 'repetition' };
  }
  return next;
}

/** Turn flow once a move is on the board of `next` (a copy of `prev`). Returns whether a turn completed. */
export function advanceTurn(prev: GameState, next: GameState, resetsQuiet: boolean): boolean {
  next.turnHadReset = prev.turnHadReset || resetsQuiet;
  if (prev.sideToMove === 'chess' && prev.chessMovesLeft === 2) {
    next.chessMovesLeft = 1;
    return false;
  }
  next.sideToMove = other(prev.sideToMove);
  next.chessMovesLeft = 1;
  next.turn = prev.turn + 1;
  if (next.turnHadReset) {
    next.quietTurns = 0;
  } else {
    next.quietTurns = prev.quietTurns + 1;
  }
  next.turnHadReset = false;
  return true;
}

/** Every ending except repetition, given the legal moves of `s`. */
export function terminalResult(s: GameState, legal: Move[], turnCompleted: boolean): Result | null {
  const c = s.corners;
  if (c.a1 && c.h1 && c.a8 && c.h8) {
    return { winner: 'chess', reason: 'four-corners' };
  }
  if (legal.length === 0) {
    if (s.sideToMove === 'checkers') {
      return { winner: 'chess', reason: 'no-checkers-moves' };
    }
    if (isKingAttacked(s.board)) {
      return { winner: 'checkers', reason: 'checkmate' };
    }
    return { winner: null, reason: 'stalemate' };
  }
  if (turnCompleted && s.quietTurns >= 100) {
    return { winner: null, reason: 'fifty-move' };
  }
  return null;
}

export interface Status {
  toMove: Side;
  inCheck: boolean;
  mustCapture: boolean;
  result: Result | null;
  cornersVisited: number;
  quietTurns: number;
}

export function status(s: GameState): Status {
  const c = s.corners;
  return {
    toMove: s.sideToMove,
    inCheck: s.sideToMove === 'chess' && isKingAttacked(s.board),
    mustCapture: s.sideToMove === 'checkers' && hasStandardCapture(s.board),
    result: s.result,
    cornersVisited: [c.a1, c.h1, c.a8, c.h8].filter(Boolean).length,
    quietTurns: s.quietTurns,
  };
}

export function replay(options: GameOptions, moves: Move[]): GameState {
  return moves.reduce((s, m) => applyMove(s, m), newGame(options));
}
