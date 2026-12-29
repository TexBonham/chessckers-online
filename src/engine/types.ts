export type Side = 'chess' | 'checkers';
/** Square index on the 10x10 grid: r * 10 + f, with f, r in 0..9. Ring squares are transient. */
export type Sq = number;
export type ChessKind = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';

export interface ChessCell {
  side: 'chess';
  kind: ChessKind;
  /** Only meaningful for pawns: a reversed pawn moves and captures toward rank 1 (joke rule, Q34). */
  reversed: boolean;
}

export interface CheckerPiece {
  king: boolean;
  /** Cosmetic only (Q4). */
  colour: 'red' | 'black';
}

export interface CheckersCell {
  side: 'checkers';
  /** Bottom first; the last element is the top piece, which captains the stack. */
  stack: CheckerPiece[];
}

export type Cell = ChessCell | CheckersCell | null;

/** Optional rule variants under test (2026-12-22); absent or false means the standard rules. */
export interface RuleVariants {
  /** When a stack reaches chess's back rank, only its topmost pawn is crowned, once per move. */
  singlePromotion?: boolean;
  /** Checkers' two middle starting kings, on d7 and e7, start as pawns. */
  pawnMiddleKings?: boolean;
  /** Chess makes one move on its opening turn instead of two. */
  oneMoveOpening?: boolean;
  /** Checkers pawns on their back rank have no two-square move (added 2026-12-28). */
  noBackRankDouble?: boolean;
}

export interface GameOptions {
  chessColour: 'white' | 'black';
  variants?: RuleVariants;
}

export type ResultReason =
  | 'checkmate'
  | 'four-corners'
  | 'no-checkers-moves'
  | 'stalemate'
  | 'fifty-move'
  | 'repetition'
  | 'resign'
  | 'agreement'
  | 'time';

export interface Result {
  winner: Side | null;
  reason: ResultReason;
}

export interface GameState {
  board: Cell[];
  sideToMove: Side;
  chessMovesLeft: 1 | 2;
  castling: { kingSide: boolean; queenSide: boolean };
  /** Set by a checkers pawn's two-square back-rank move onto an empty square; usable on chess's next move only. */
  diPassaggio: { passed: Sq; checker: Sq } | null;
  corners: { a1: boolean; h1: boolean; a8: boolean; h8: boolean };
  /** Completed turns since a chess pawn moved or any piece died (Q2). 100 = 50 per side. */
  quietTurns: number;
  repetition: Record<string, number>;
  /** A reset event happened earlier in the current (unfinished) turn — chess's two-move opening. */
  turnHadReset: boolean;
  /** Completed turns. */
  turn: number;
  result: Result | null;
  options: GameOptions;
}

/** DIAG[i] = [df, dr]. */
export type DiagDir = 0 | 1 | 2 | 3;
/** ORTHO[i] = [df, dr]. */
export type OrthoDir = 0 | 1 | 2 | 3;

export type PromotionChoice = 'Q' | 'R' | 'B' | 'N' | 'P';

export interface ChessMove {
  side: 'chess';
  from: Sq;
  to: Sq;
  /** 'P' = a pawn of the opposite orientation (joke rule, Q34). */
  promotion?: PromotionChoice;
}

export interface StepMove { side: 'checkers'; kind: 'step'; from: Sq; count: number; to: Sq }
export interface DoubleMove { side: 'checkers'; kind: 'double'; from: Sq; to: Sq }
export interface JumpMove { side: 'checkers'; kind: 'jump'; from: Sq; dist: number; dirs: DiagDir[] }
export interface OrthoMove {
  side: 'checkers';
  kind: 'ortho';
  from: Sq;
  count: number;
  dir: OrthoDir;
  dist: number;
  /** Indices of the kings flipped, within the lifted group (0 = bottom of the group). */
  flips: number[];
}

export type CheckersMove = StepMove | DoubleMove | JumpMove | OrthoMove;
export type Move = ChessMove | CheckersMove;

export class IllegalMoveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IllegalMoveError';
  }
}
