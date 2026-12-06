import type { ChessKind } from '../engine/types';

/** Solid glyphs coloured by CSS; the text variation selector stops emoji rendering. */
export const CHESS_GLYPH: Record<ChessKind, string> = {
  K: '♚︎',
  Q: '♛︎',
  R: '♜︎',
  B: '♝︎',
  N: '♞︎',
  P: '♟︎',
};

export const CHESS_NAME: Record<ChessKind, string> = {
  K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight', P: 'Pawn',
};
