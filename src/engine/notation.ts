import { inGrid, squareName, sq } from './board';
import { C1, E1, G1 } from './chess';
import { traceJump, traceOrtho } from './checkers';
import type { GameState, Move, Sq } from './types';

const where = (p: { f: number; r: number }) => (inGrid(p.f, p.r) ? squareName(sq(p.f, p.r)) : '→off');
const returnNote = (end: string, finalSq: Sq | null) => (end === 'returned' && finalSq !== null ? ` ↩${squareName(finalSq)}` : '');

/** Human-readable notation for a move, computed against the position before it (Q3). */
export function notate(s: GameState, m: Move): string {
  const b = s.board;
  if (m.side === 'chess') {
    const piece = b[m.from];
    if (piece?.side !== 'chess') {
      return '?';
    }
    if (piece.kind === 'K' && m.from === E1 && (m.to === G1 || m.to === C1)) {
      return m.to === G1 ? 'O-O' : 'O-O-O';
    }
    const dp = s.diPassaggio;
    const capture = b[m.to] !== null || (piece.kind === 'P' && dp !== null && dp.passed === m.to);
    const letter = piece.kind === 'P' ? '' : piece.kind;
    let text = `${letter}${squareName(m.from)}${capture ? 'x' : '-'}${squareName(m.to)}`;
    if (m.promotion === 'P') {
      text += piece.reversed ? '=P↑' : '=P↓';
    } else if (m.promotion) {
      text += `=${m.promotion}`;
    }
    return text;
  }
  const cell = b[m.from];
  const height = cell?.side === 'checkers' ? cell.stack.length : 1;
  const prefix = (n: number) => (n > 1 ? `${n}:` : '');
  switch (m.kind) {
    case 'step':
      return `${prefix(m.count)}${squareName(m.from)}-${squareName(m.to)}`;
    case 'double':
      return `${squareName(m.from)}-${squareName(m.to)}`;
    case 'jump': {
      const t = traceJump(b, m);
      const last = t.landings.length - 1;
      const path = t.landings.map((p, i) => {
        const back = t.returns[i];
        if (i < last && back !== null) {
          return `x${where(p)}↩${squareName(back)}`;
        }
        return `x${where(p)}`;
      }).join('');
      return `${prefix(height)}${squareName(m.from)}${path}${t.end === 'suicide' ? '†' : ''}${returnNote(t.end, t.finalSq)}`;
    }
    case 'ortho': {
      const t = traceOrtho(b, m);
      const landing = where(t.path[t.path.length - 1]);
      const x = t.captured.length > 0 ? 'x' : '';
      return `${prefix(m.count)}${squareName(m.from)}⇒${x}${landing}${t.end === 'suicide' ? '†' : ''}${returnNote(t.end, t.finalSq)} (flip ${m.dist})`;
    }
  }
}
