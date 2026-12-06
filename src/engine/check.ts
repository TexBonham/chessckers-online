import { sq } from './board';
import { applyRaw } from './apply';
import { C1, E1, G1, chessPseudoMoves } from './chess';
import { checkersCaptureTargets } from './checkers';
import type { Cell, ChessMove, GameState, Sq } from './types';

export function findKing(board: Cell[]): Sq | null {
  const i = board.findIndex((c) => c?.side === 'chess' && c.kind === 'K');
  return i < 0 ? null : i;
}

/** Could any legal checkers move capture the chess king? (Q29) */
export function isKingAttacked(board: Cell[]): boolean {
  const king = findKing(board);
  return king !== null && checkersCaptureTargets(board).has(king);
}

/** Would a chess king standing on `s` (moved there from its current square) be capturable? */
export function squareAttacked(board: Cell[], s: Sq): boolean {
  const copy = board.slice();
  const king = findKing(copy);
  if (king !== null) {
    copy[king] = null;
  }
  copy[s] = { side: 'chess', kind: 'K', reversed: false };
  return checkersCaptureTargets(copy).has(s);
}

/** Chess moves that do not leave the chess king capturable. */
export function chessLegalMoves(s: GameState): ChessMove[] {
  return chessPseudoMoves(s).filter((m) => {
    const mover = s.board[m.from];
    const isCastle = m.from === E1 && (m.to === G1 || m.to === C1) && mover?.side === 'chess' && mover.kind === 'K';
    if (isCastle) {
      const through = m.to === G1 ? sq(6, 1) : sq(4, 1);
      if (isKingAttacked(s.board) || squareAttacked(s.board, through)) {
        return false;
      }
    }
    return !isKingAttacked(applyRaw(s, m).state.board);
  });
}
