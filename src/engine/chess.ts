import { fileOf, onBoard, rankOf, sq } from './board';
import type { ChessMove, GameState, PromotionChoice, Sq } from './types';

const KNIGHT: [number, number][] = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK: [number, number][] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const BISHOP: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
const PROMOTIONS: PromotionChoice[] = ['Q', 'R', 'B', 'N', 'P'];

export const E1 = sq(5, 1);
export const G1 = sq(7, 1);
export const C1 = sq(3, 1);
export const A1 = sq(1, 1);
export const H1 = sq(8, 1);

/** Chess moves ignoring the safety of the chess king (applied by check.ts). */
export function chessPseudoMoves(s: GameState): ChessMove[] {
  const moves: ChessMove[] = [];
  const b = s.board;
  const canLand = (t: Sq) => b[t]?.side !== 'chess';

  for (let from = 0; from < 100; from++) {
    const c = b[from];
    if (c === null || c.side !== 'chess') {
      continue;
    }
    const f = fileOf(from);
    const r = rankOf(from);
    const add = (to: Sq) => moves.push({ side: 'chess', from, to });

    if (c.kind === 'N' || c.kind === 'K') {
      for (const [df, dr] of c.kind === 'N' ? KNIGHT : KING) {
        if (onBoard(f + df, r + dr) && canLand(sq(f + df, r + dr))) {
          add(sq(f + df, r + dr));
        }
      }
    }
    if (c.kind === 'R' || c.kind === 'B' || c.kind === 'Q') {
      const dirs = c.kind === 'R' ? ROOK : c.kind === 'B' ? BISHOP : [...ROOK, ...BISHOP];
      for (const [df, dr] of dirs) {
        let tf = f + df;
        let tr = r + dr;
        while (onBoard(tf, tr)) {
          const t = sq(tf, tr);
          if (b[t] !== null) {
            if (canLand(t)) {
              add(t);
            }
            break;
          }
          add(t);
          tf += df;
          tr += dr;
        }
      }
    }
    if (c.kind === 'P') {
      pawnMoves(s, from, c.reversed, moves);
    }
    if (c.kind === 'K' && from === E1) {
      castlingMoves(s, moves);
    }
  }
  return moves;
}

function pawnMoves(s: GameState, from: Sq, reversed: boolean, out: ChessMove[]): void {
  const b = s.board;
  const f = fileOf(from);
  const r = rankOf(from);
  const dr = reversed ? -1 : 1;
  const lastRank = reversed ? 1 : 8;
  const push = (to: Sq) => {
    if (rankOf(to) === lastRank) {
      for (const promotion of PROMOTIONS) {
        out.push({ side: 'chess', from, to, promotion });
      }
    } else {
      out.push({ side: 'chess', from, to });
    }
  };

  if (onBoard(f, r + dr) && b[sq(f, r + dr)] === null) {
    push(sq(f, r + dr));
    if (!reversed && r === 2 && b[sq(f, r + 2)] === null) {
      push(sq(f, r + 2));
    }
  }
  for (const df of [-1, 1]) {
    if (!onBoard(f + df, r + dr)) {
      continue;
    }
    const t = sq(f + df, r + dr);
    if (b[t]?.side === 'checkers' || s.diPassaggio?.passed === t) {
      push(t);
    }
  }
}

function castlingMoves(s: GameState, out: ChessMove[]): void {
  const b = s.board;
  const rookAt = (t: Sq) => b[t]?.side === 'chess' && b[t]?.kind === 'R';
  if (s.castling.kingSide && rookAt(H1) && b[sq(6, 1)] === null && b[sq(7, 1)] === null) {
    out.push({ side: 'chess', from: E1, to: G1 });
  }
  if (s.castling.queenSide && rookAt(A1) && b[sq(2, 1)] === null && b[sq(3, 1)] === null && b[sq(4, 1)] === null) {
    out.push({ side: 'chess', from: E1, to: C1 });
  }
}
