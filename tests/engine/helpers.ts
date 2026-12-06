import { emptyGame, isBlackSquare, parseSquare, squareName } from '../../src/engine/board';
import type { Cell, ChessKind, GameState, Move, Sq } from '../../src/engine/types';

/**
 * Build a position. Codes: chess 'K' 'Q' 'R' 'B' 'N' 'P', reversed pawn 'P!';
 * checkers stacks as lowercase p/k strings, bottom first ('p', 'k', 'pk' = pawn under a king).
 * Castling rights default to off for hand-built positions.
 */
export function position(pieces: Record<string, string>, patch: Partial<GameState> = {}): GameState {
  const s = emptyGame();
  s.castling = { kingSide: false, queenSide: false };
  for (const [name, code] of Object.entries(pieces)) {
    s.board[parseSquare(name)] = cellFor(name, code);
  }
  return { ...s, ...patch };
}

function cellFor(name: string, code: string): Cell {
  if (/^[KQRBNP]!?$/.test(code)) {
    return { side: 'chess', kind: code[0] as ChessKind, reversed: code.endsWith('!') };
  }
  if (/^[pk]+$/.test(code)) {
    const colour = isBlackSquare(parseSquare(name)) ? 'black' : 'red';
    return { side: 'checkers', stack: [...code].map((c) => ({ king: c === 'k', colour })) };
  }
  throw new Error(`bad code ${code} at ${name}`);
}

export const at = parseSquare;

export function names(squares: Iterable<Sq>): string[] {
  return [...squares].map(squareName).sort();
}

export function destinations(moves: Move[], from: string): string[] {
  const f = parseSquare(from);
  return names(
    new Set(
      moves.filter((m) => m.from === f && 'to' in m).map((m) => (m as { to: Sq }).to),
    ),
  );
}

export function stackAt(s: GameState, name: string): string {
  const c = s.board[parseSquare(name)];
  if (c === null) { return ''; }
  if (c.side === 'chess') { return c.kind + (c.reversed ? '!' : ''); }
  return c.stack.map((p) => (p.king ? 'k' : 'p')).join('');
}
