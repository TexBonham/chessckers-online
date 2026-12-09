import { newGame } from '../engine/board';
import { chessPseudoMoves } from '../engine/chess';
import { checkersCaptureTargets } from '../engine/checkers';
import type { Cell, CheckerPiece, ChessKind, GameState, Sq } from '../engine/types';

export interface Weights {
  chess: Record<ChessKind, number>;
  pawn: number;
  king: number;
  /** Added for each piece of stack height above one, once the game is down to stackLevelStandardAt pieces. */
  stackLevel: number;
  /** The same bonus on a full board; it falls linearly to stackLevel as pieces come off. */
  stackLevelEarly: number;
  /** Pieces left on the board (each checker in a stack counted) at which the stack bonus reaches stackLevel. */
  stackLevelStandardAt: number;
  /** Share of a piece's value lost when the side to move can capture it. */
  threatShare: number;
  /** Bonus by number of corners the chess king has visited (0–3; the fourth wins). */
  corners: number[];
  /** Per checkers pawn, per rank travelled from rank 8 toward chess's back rank. */
  progressPerRank: number;
  /** Share of its value a stranded all-pawn stack on rank 1 keeps (Q27). */
  strandedShare: number;
  win: number;
}

export const WEIGHTS: Weights = {
  chess: { K: 0, Q: 9, R: 5, B: 3, N: 3, P: 1 },
  pawn: 1,
  king: 2,
  stackLevel: 0.5,
  stackLevelEarly: 1,
  stackLevelStandardAt: 16,
  threatShare: 0.25,
  corners: [0, 1, 3, 6],
  progressPerRank: 0.05,
  strandedShare: 0.1,
  win: 10_000,
};

/** Chess pieces plus every checker, stacked or not: the game's clock, since pieces only ever come off. */
export function piecesOnBoard(board: Cell[]): number {
  let pieces = 0;
  for (const c of board) {
    if (c === null) {
      continue;
    }
    if (c.side === 'chess') {
      pieces++;
    } else {
      pieces += c.stack.length;
    }
  }
  return pieces;
}

const START_PIECES = piecesOnBoard(newGame({ chessColour: 'white' }).board);

/** The bonus per stack level with `pieces` left: stackLevelEarly on a full board down to stackLevel. */
export function stackLevelBonus(pieces: number, w: Weights = WEIGHTS): number {
  const span = START_PIECES - w.stackLevelStandardAt;
  const early = Math.min(1, Math.max(0, (pieces - w.stackLevelStandardAt) / span));
  return w.stackLevel + (w.stackLevelEarly - w.stackLevel) * early;
}

export function stackValue(stack: CheckerPiece[], w: Weights = WEIGHTS, levelBonus: number = w.stackLevel): number {
  let value = levelBonus * (stack.length - 1);
  for (const p of stack) {
    if (p.king) {
      value += w.king;
    } else {
      value += w.pawn;
    }
  }
  return value;
}

/** Chess material minus checkers material, in points. */
export function material(board: Cell[], w: Weights = WEIGHTS): number {
  let score = 0;
  for (const c of board) {
    if (c === null) {
      continue;
    }
    if (c.side === 'chess') {
      score += w.chess[c.kind];
    } else {
      score -= stackValue(c.stack, w);
    }
  }
  return score;
}

function checkersWorth(stack: CheckerPiece[], at: Sq, w: Weights, levelBonus: number): number {
  const rank = Math.floor(at / 10);
  const value = stackValue(stack, w, levelBonus);
  let pawns = 0;
  for (const p of stack) {
    if (!p.king) {
      pawns++;
    }
  }
  if (pawns === stack.length && rank === 1) {
    return value * w.strandedShare;
  }
  return value + pawns * w.progressPerRank * Math.max(0, 8 - rank);
}

/** Checkers squares some chess move could capture now (pseudo-legal: a heuristic, not a legality test). */
function chessThreats(s: GameState): Set<Sq> {
  const out = new Set<Sq>();
  const dp = s.diPassaggio;
  for (const m of chessPseudoMoves(s)) {
    const target = s.board[m.to];
    if (target !== null && target.side === 'checkers') {
      out.add(m.to);
    }
    const mover = s.board[m.from];
    if (dp !== null && m.to === dp.passed && mover !== null && mover.side === 'chess' && mover.kind === 'P') {
      out.add(dp.checker);
    }
  }
  return out;
}

/** Score from chess's point of view, in points. Does not change `s`. */
export function evaluate(s: GameState, w: Weights = WEIGHTS): number {
  if (s.result) {
    if (s.result.winner === 'chess') {
      return w.win;
    }
    if (s.result.winner === 'checkers') {
      return -w.win;
    }
    return 0;
  }
  const c = s.corners;
  let corners = 0;
  for (const visited of [c.a1, c.h1, c.a8, c.h8]) {
    if (visited) {
      corners++;
    }
  }
  if (corners === 4) {
    return w.win;
  }
  let score = w.corners[corners];
  const levelBonus = stackLevelBonus(piecesOnBoard(s.board), w);
  for (let at = 0; at < 100; at++) {
    const cell = s.board[at];
    if (cell === null) {
      continue;
    }
    if (cell.side === 'chess') {
      score += w.chess[cell.kind];
    } else {
      score -= checkersWorth(cell.stack, at, w, levelBonus);
    }
  }
  if (s.sideToMove === 'checkers') {
    for (const t of checkersCaptureTargets(s.board)) {
      const target = s.board[t];
      if (target !== null && target.side === 'chess') {
        score -= w.threatShare * w.chess[target.kind];
      }
    }
  } else {
    for (const t of chessThreats(s)) {
      const target = s.board[t];
      if (target !== null && target.side === 'checkers') {
        score += w.threatShare * stackValue(target.stack, w, levelBonus);
      }
    }
  }
  return score;
}
