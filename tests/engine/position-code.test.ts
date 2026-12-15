import { describe, expect, it } from 'vitest';
import { newGame, parseSquare } from '../../src/engine/board';
import { PositionCodeError, decodePosition, encodePosition, positionProblems } from '../../src/engine/position-code';
import { applyMove, legalMoves } from '../../src/engine/rules';
import type { GameState } from '../../src/engine/types';
import { seeded } from '../../src/bot/random';
import { position } from './helpers';

const withoutHistory = (s: GameState) => ({ ...s, repetition: {}, result: null });

function playoutStates(games: number, maxPlies: number): GameState[] {
  const rand = seeded(7);
  const out: GameState[] = [];
  for (let g = 0; g < games; g++) {
    let s = newGame({ chessColour: g % 2 === 0 ? 'white' : 'black' });
    for (let ply = 0; ply < maxPlies && s.result === null; ply++) {
      const moves = legalMoves(s);
      s = applyMove(s, moves[Math.floor(rand() * moves.length)]);
      if (s.result === null) {
        out.push(s);
      }
    }
  }
  return out;
}

describe('position codes', () => {
  it('round-trips the opening exactly', () => {
    const s = newGame({ chessColour: 'white' });
    const code = encodePosition(s);
    expect(code.startsWith('ck1/')).toBe(true);
    expect(code).not.toMatch(/[\s"']/);
    expect(decodePosition(code)).toEqual(s);
  });

  it('round-trips every position reached in random games, apart from repetition history', () => {
    const states = playoutStates(6, 60);
    expect(states.length).toBeGreaterThan(300);
    for (const s of states) {
      expect(withoutHistory(decodePosition(encodePosition(s)))).toEqual(withoutHistory(s));
    }
  });

  it('carries reversed pawns, mixed stacks, di passaggio, the opening turn and every other field', () => {
    const s = position(
      { e1: 'K', a2: 'P!', c3: 'pk', d6: 'p', h8: 'p' },
      {
        sideToMove: 'chess',
        chessMovesLeft: 2,
        castling: { kingSide: true, queenSide: false },
        diPassaggio: { passed: parseSquare('d7'), checker: parseSquare('d6') },
        corners: { a1: true, h1: false, a8: false, h8: true },
        quietTurns: 37,
        turn: 12,
        turnHadReset: true,
        options: { chessColour: 'black' },
      },
    );
    const c3 = s.board[parseSquare('c3')];
    if (c3?.side === 'checkers') {
      c3.stack[1].colour = 'black';
    }
    expect(decodePosition(encodePosition(s))).toEqual({ ...s, repetition: {} });
  });

  it('accepts a code pasted with spaces and line breaks around and inside it', () => {
    const code = encodePosition(newGame({ chessColour: 'white' }));
    const mangled = `  ${code.slice(0, 20)}\n${code.slice(20)}\r\n `;
    expect(decodePosition(mangled)).toEqual(newGame({ chessColour: 'white' }));
  });

  it('works out the result of a position that is already over', () => {
    const noCheckers = position({ e1: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    expect(decodePosition(encodePosition(noCheckers)).result).toEqual({ winner: 'chess', reason: 'no-checkers-moves' });
    expect(decodePosition(encodePosition(newGame({ chessColour: 'white' }))).result).toBeNull();
  });

  it('rejects malformed codes with a message saying what is wrong', () => {
    const good = encodePosition(newGame({ chessColour: 'white' }));
    const parts = good.split('/');
    const ranks = parts[1].split('.');
    const cases: [string, RegExp][] = [
      ['ck9' + good.slice(3), /version/i],
      [[parts[0], ranks.slice(0, 9).join('.'), ...parts.slice(2)].join('/'), /10 ranks/],
      [[parts[0], ['10', ...ranks.slice(1, 9), 'X9'].join('.'), ...parts.slice(2)].join('/'), /X/],
      [[parts[0], ['11', ...ranks.slice(1)].join('.'), ...parts.slice(2)].join('/'), /rank 9/],
      [parts.slice(0, -1).join('/'), /field/i],
      [good.replace('/c/', '/z/'), /side to move/i],
      ['', /empty/i],
    ];
    for (const [code, message] of cases) {
      expect(() => decodePosition(code), code).toThrow(PositionCodeError);
      expect(() => decodePosition(code), code).toThrow(message);
    }
  });

  it('rejects positions the editor would not allow: one chess king, chess pieces on the 8x8', () => {
    expect(positionProblems(position({ e1: 'K' }))).toEqual([]);
    expect(positionProblems(position({ e1: 'K', e8: 'K' }))[0]).toMatch(/one chess king.*found 2/i);
    expect(positionProblems(position({}))[0]).toMatch(/one chess king.*found 0/i);
    expect(positionProblems(position({ e1: 'K', z3: 'R' }))[0]).toMatch(/z3/);
    expect(() => decodePosition(encodePosition(position({ e1: 'K', e8: 'K' })))).toThrow(/one chess king/i);
    // A pending di passaggio must point at an empty passed square and a checker that made the move.
    const dp = (passed: string, checker: string) => ({ passed: parseSquare(passed), checker: parseSquare(checker) });
    expect(positionProblems(position({ e1: 'K', d6: 'p' }, { diPassaggio: dp('d7', 'd6') }))).toEqual([]);
    expect(positionProblems(position({ e1: 'K' }, { diPassaggio: dp('d7', 'd6') }))[0]).toMatch(/di passaggio/i);
    expect(positionProblems(position({ e1: 'K', d6: 'p', d7: 'p' }, { diPassaggio: dp('d7', 'd6') }))[0]).toMatch(/di passaggio/i);
  });
});
