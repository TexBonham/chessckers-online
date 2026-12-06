import { describe, expect, it } from 'vitest';
import {
  sq, fileOf, rankOf, onBoard, inGrid, isTransient, squareName, parseSquare, newGame, isBlackSquare,
} from '../../src/engine/board';
import type { CheckersCell, ChessCell } from '../../src/engine/types';

const at = (name: string) => parseSquare(name);

describe('geometry', () => {
  it('maps file/rank to a 10x10 index and back', () => {
    expect(sq(5, 4)).toBe(45);
    expect(fileOf(45)).toBe(5);
    expect(rankOf(45)).toBe(4);
  });

  it('names board squares in algebraic notation and the transient ring as z/i files and 0/9 ranks (Q3)', () => {
    expect(squareName(sq(5, 1))).toBe('e1');
    expect(squareName(sq(0, 5))).toBe('z5');
    expect(squareName(sq(9, 9))).toBe('i9');
    expect(squareName(sq(1, 0))).toBe('a0');
    expect(parseSquare('e4')).toBe(sq(5, 4));
    expect(parseSquare('z0')).toBe(sq(0, 0));
  });

  it('treats ranks/files 1..8 as the board and the outer ring as transient', () => {
    expect(onBoard(1, 1)).toBe(true);
    expect(onBoard(8, 8)).toBe(true);
    expect(onBoard(0, 5)).toBe(false);
    expect(onBoard(5, 9)).toBe(false);
    expect(isTransient(0, 5)).toBe(true);
    expect(isTransient(9, 9)).toBe(true);
    expect(isTransient(5, 5)).toBe(false);
    expect(isTransient(10, 5)).toBe(false);
    expect(inGrid(9, 0)).toBe(true);
    expect(inGrid(-1, 4)).toBe(false);
    expect(inGrid(4, 10)).toBe(false);
  });

  it('colours a1 black (dark), like a standard board', () => {
    expect(isBlackSquare(sq(1, 1))).toBe(true);
    expect(isBlackSquare(sq(2, 1))).toBe(false);
  });
});

describe('newGame', () => {
  for (const chessColour of ['white', 'black'] as const) {
    it(`Q5: puts the chess king on e1 and queen on d1 when chess plays ${chessColour}`, () => {
      const s = newGame({ chessColour });
      expect(s.board[at('e1')]).toEqual({ side: 'chess', kind: 'K', reversed: false });
      expect(s.board[at('d1')]).toEqual({ side: 'chess', kind: 'Q', reversed: false });
      expect(s.options.chessColour).toBe(chessColour);
    });
  }

  it('sets up the rest of the chess army in the standard way', () => {
    const s = newGame({ chessColour: 'white' });
    const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
    for (let f = 1; f <= 8; f++) {
      expect((s.board[sq(f, 1)] as ChessCell).kind).toBe(back[f - 1]);
      expect(s.board[sq(f, 2)]).toEqual({ side: 'chess', kind: 'P', reversed: false });
    }
  });

  it('Q6: fills every square of ranks 6-8 with single checkers, kings on b7-g7', () => {
    const s = newGame({ chessColour: 'white' });
    let count = 0;
    for (let r = 6; r <= 8; r++) {
      for (let f = 1; f <= 8; f++) {
        const cell = s.board[sq(f, r)] as CheckersCell;
        expect(cell.side).toBe('checkers');
        expect(cell.stack).toHaveLength(1);
        const isKing = r === 7 && f >= 2 && f <= 7;
        expect(cell.stack[0].king).toBe(isKing);
        count++;
      }
    }
    expect(count).toBe(24);
  });

  it('Q4: puts red checkers on red squares and black checkers on black squares, 12 each', () => {
    const s = newGame({ chessColour: 'white' });
    let red = 0;
    let black = 0;
    for (let r = 6; r <= 8; r++) {
      for (let f = 1; f <= 8; f++) {
        const piece = (s.board[sq(f, r)] as CheckersCell).stack[0];
        expect(piece.colour).toBe(isBlackSquare(sq(f, r)) ? 'black' : 'red');
        if (piece.colour === 'red') { red++; } else { black++; }
      }
    }
    expect(red).toBe(12);
    expect(black).toBe(12);
  });

  it('leaves ranks 3-5 and the whole transient ring empty', () => {
    const s = newGame({ chessColour: 'white' });
    for (let i = 0; i < 100; i++) {
      const r = rankOf(i);
      const f = fileOf(i);
      if (isTransient(f, r) || (r >= 3 && r <= 5)) {
        expect(s.board[i]).toBeNull();
      }
    }
  });

  it('starts with chess to move, two moves this turn, full castling rights and no corners visited', () => {
    const s = newGame({ chessColour: 'white' });
    expect(s.sideToMove).toBe('chess');
    expect(s.chessMovesLeft).toBe(2);
    expect(s.castling).toEqual({ kingSide: true, queenSide: true });
    expect(s.corners).toEqual({ a1: false, h1: false, a8: false, h8: false });
    expect(s.quietTurns).toBe(0);
    expect(s.result).toBeNull();
    expect(s.diPassaggio).toBeNull();
    expect(s.board).toHaveLength(100);
  });
});
