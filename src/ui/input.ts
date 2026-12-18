import { DIAG, ORTHO, fileOf, inGrid, onBoard, rankOf, sq } from '../engine/board';
import { legalMoves } from '../engine/rules';
import type { ChessMove, DiagDir, GameState, JumpMove, Move, OrthoMove, PromotionChoice, Side, Sq } from '../engine/types';

export interface Pos { f: number; r: number }

export type Selection =
  | { phase: 'idle' }
  | { phase: 'piece'; from: Sq; count: number | null; candidates: Move[] }
  | { phase: 'chain'; from: Sq; dist: number; dirs: DiagDir[]; at: Pos; candidates: JumpMove[] }
  | { phase: 'flips'; move: OrthoMove; kingIndices: number[] }
  | { phase: 'promotion'; from: Sq; to: Sq; options: ChessMove[] };

/** A move landing beyond the transient ring: drawn as an arrow from `from` towards `to`; the piece returns to `returnTo` (Q15). */
export interface OffBoardTarget { from: Pos; to: Pos; returnTo: Sq }

export interface Targets {
  moveTo: Sq[];
  captureTo: Sq[];
  orthoTo: Sq[];
  /** Moves beyond the transient ring; clicking the return square (or the arrow's head) makes the move. */
  offBoard: OffBoardTarget[];
  canEndChain: boolean;
  countChoices: number[];
}

const NO_TARGETS: Targets = { moveTo: [], captureTo: [], orthoTo: [], offBoard: [], canEndChain: false, countChoices: [] };

/** Where a jump in direction d from pos lands (it passes `dist` squares). */
function jumpLanding(pos: Pos, d: DiagDir, dist: number): Pos {
  const [df, dr] = DIAG[d];
  return { f: pos.f + (dist + 1) * df, r: pos.r + (dist + 1) * dr };
}

function orthoLanding(m: OrthoMove): Pos {
  const [df, dr] = ORTHO[m.dir];
  return { f: fileOf(m.from) + m.dist * df, r: rankOf(m.from) + m.dist * dr };
}

/**
 * The square a player clicks to reach `to`: the landing itself, or for a landing beyond the grid the last on-board
 * square passed on the way, where the piece returns (Q15). Nothing is drawn past the grid to click on.
 */
function clickPoint(from: Pos, to: Pos): Pos {
  if (inGrid(to.f, to.r)) {
    return to;
  }
  const steps = Math.max(Math.abs(to.f - from.f), Math.abs(to.r - from.r));
  const df = Math.sign(to.f - from.f);
  const dr = Math.sign(to.r - from.r);
  for (let i = steps - 1; i >= 1; i--) {
    const p = { f: from.f + i * df, r: from.r + i * dr };
    if (onBoard(p.f, p.r)) {
      return p;
    }
  }
  return to;
}

const samePos = (a: Pos, b: Pos) => a.f === b.f && a.r === b.r;
const posOf = (s: Sq): Pos => ({ f: fileOf(s), r: rankOf(s) });

function liftCount(state: GameState, m: Move): number {
  if (m.side === 'chess') {
    return 1;
  }
  if (m.kind === 'step' || m.kind === 'ortho') {
    return m.count;
  }
  if (m.kind === 'double') {
    return 1;
  }
  const c = state.board[m.from];
  return c?.side === 'checkers' ? c.stack.length : 1;
}

/** Where a candidate's next click lands, given the selection so far. */
function nextPoint(state: GameState, sel: Selection, m: Move): Pos | null {
  if (sel.phase === 'chain') {
    const j = m as JumpMove;
    return j.dirs.length > sel.dirs.length ? jumpLanding(sel.at, j.dirs[sel.dirs.length], j.dist) : null;
  }
  if (m.side === 'chess' || m.kind === 'step' || m.kind === 'double') {
    return posOf(m.to);
  }
  if (m.kind === 'jump') {
    return jumpLanding(posOf(m.from), m.dirs[0], m.dist);
  }
  void state;
  return orthoLanding(m);
}

export interface Controller {
  selection(): Selection;
  targets(): Targets;
  clickAt(f: number, r: number): Move | null;
  chooseCount(n: number): void;
  endChain(): Move | null;
  chooseFlips(indices: number[]): Move | null;
  choosePromotion(p: PromotionChoice): Move | null;
  cancel(): void;
}

export function createController(getState: () => GameState, mySides: () => Side[]): Controller {
  let sel: Selection = { phase: 'idle' };
  let selState: GameState | null = null;
  let movesCache: { state: GameState; moves: Move[] } | null = null;

  const moves = (state: GameState) => {
    if (movesCache?.state !== state) {
      movesCache = { state, moves: legalMoves(state) };
    }
    return movesCache.moves;
  };

  /** Drops a selection made against an older game state (review focus #5). */
  const current = (): Selection => {
    if (sel.phase !== 'idle' && selState !== getState()) {
      sel = { phase: 'idle' };
      selState = null;
    }
    return sel;
  };

  const set = (next: Selection) => {
    sel = next;
    selState = next.phase === 'idle' ? null : getState();
  };

  const countChoices = (state: GameState, candidates: Move[]) =>
    [...new Set(candidates.map((m) => liftCount(state, m)))].sort((a, b) => a - b);

  const activeCandidates = (state: GameState, s: Selection): Move[] => {
    if (s.phase === 'chain') {
      return s.candidates;
    }
    if (s.phase !== 'piece') {
      return [];
    }
    if (s.count === null) {
      return s.candidates;
    }
    return s.candidates.filter((m) => liftCount(state, m) === s.count);
  };

  const selectPiece = (state: GameState, from: Sq): boolean => {
    const candidates = moves(state).filter((m) => m.from === from);
    if (candidates.length === 0) {
      return false;
    }
    const counts = countChoices(state, candidates);
    set({ phase: 'piece', from, count: counts.length > 1 ? counts[counts.length - 1] : null, candidates });
    return true;
  };

  const resolve = (state: GameState, s: Selection, matching: Move[], at: Pos): Move | null => {
    const first = matching[0];
    if (first.side === 'chess') {
      if (matching.length > 1) {
        set({ phase: 'promotion', from: first.from, to: first.to, options: matching as ChessMove[] });
        return null;
      }
      set({ phase: 'idle' });
      return first;
    }
    if (first.kind === 'jump') {
      const jumps = matching as JumpMove[];
      const depth = s.phase === 'chain' ? s.dirs.length + 1 : 1;
      const dirs = jumps[0].dirs.slice(0, depth);
      const prefixed = jumps.filter((j) => j.dirs.slice(0, depth).join() === dirs.join());
      // A square can be both a landing and the return of a longer jump off the board in the same direction. Both
      // take the same pieces, so the off-board jump is just this landing with the chain ended here.
      const continuing = prefixed.filter((j) => j.dirs.length > depth);
      if (continuing.length === 0) {
        set({ phase: 'idle' });
        return prefixed[0];
      }
      // The chain goes on from where this jump really landed, which past the ring is not the clicked return square
      // (Q14 as revised 2026-12-17). Each distance lands elsewhere there, so the shortest that goes on is the one
      // followed; the others stay only as ways to end the chain here.
      const dist = continuing[0].dist;
      let landing = at;
      const next = nextPoint(state, s, continuing[0]);
      if (next !== null) {
        landing = next;
      }
      const candidates = prefixed.filter((j) => j.dist === dist || j.dirs.length === depth);
      set({ phase: 'chain', from: first.from, dist, dirs, at: landing, candidates });
      return null;
    }
    if (first.kind === 'ortho') {
      const cell = state.board[first.from];
      const group = cell?.side === 'checkers' ? cell.stack.slice(cell.stack.length - first.count) : [];
      const kingIndices = group.map((p, i) => (p.king ? i : -1)).filter((i) => i >= 0);
      if (kingIndices.length > first.dist) {
        set({ phase: 'flips', move: first, kingIndices });
        return null;
      }
      set({ phase: 'idle' });
      return first;
    }
    set({ phase: 'idle' });
    return first;
  };

  return {
    selection: () => current(),

    targets(): Targets {
      const s = current();
      const state = getState();
      if (s.phase !== 'piece' && s.phase !== 'chain') {
        return NO_TARGETS;
      }
      const out: Targets = { moveTo: [], captureTo: [], orthoTo: [], offBoard: [], canEndChain: false, countChoices: [] };
      const origin = s.phase === 'chain' ? s.at : posOf(s.from);
      for (const m of activeCandidates(state, s)) {
        const p = nextPoint(state, s, m);
        if (p === null) {
          out.canEndChain = true;
          continue;
        }
        if (!inGrid(p.f, p.r)) {
          const back = clickPoint(origin, p);
          const returnTo = sq(back.f, back.r);
          if (!out.offBoard.some((o) => o.returnTo === returnTo)) {
            out.offBoard.push({ from: origin, to: p, returnTo });
          }
          continue;
        }
        const t = sq(p.f, p.r);
        let list: Sq[];
        if (m.side === 'chess') {
          const capture = state.board[t] !== null || state.diPassaggio?.passed === t;
          list = capture ? out.captureTo : out.moveTo;
        } else if (m.kind === 'jump') {
          list = out.captureTo;
        } else if (m.kind === 'ortho') {
          list = out.orthoTo;
        } else {
          list = out.moveTo;
        }
        if (!list.includes(t)) {
          list.push(t);
        }
      }
      if (s.phase === 'piece') {
        out.countChoices = countChoices(state, s.candidates);
      }
      return out;
    },

    clickAt(f: number, r: number): Move | null {
      const state = getState();
      const s = current();
      if (state.result || !mySides().includes(state.sideToMove)) {
        return null;
      }
      const clicked: Pos = { f, r };
      if (s.phase === 'piece' || s.phase === 'chain') {
        const origin = s.phase === 'chain' ? s.at : posOf(s.from);
        const matching = activeCandidates(state, s).filter((m) => {
          const p = nextPoint(state, s, m);
          if (p === null) {
            return false;
          }
          return samePos(clickPoint(origin, p), clicked);
        });
        if (matching.length > 0) {
          // Several distances in one direction can end on the same square identically; the shortest goes first.
          matching.sort((a, b) => ('dist' in a && 'dist' in b ? a.dist - b.dist : 0));
          return resolve(state, s, matching, clicked);
        }
      }
      if (s.phase === 'chain') {
        return null;
      }
      if (s.phase === 'piece' && inGrid(f, r) && sq(f, r) === s.from) {
        set({ phase: 'idle' });
        return null;
      }
      if (inGrid(f, r) && state.board[sq(f, r)]?.side === state.sideToMove && selectPiece(state, sq(f, r))) {
        return null;
      }
      set({ phase: 'idle' });
      return null;
    },

    chooseCount(n: number): void {
      const s = current();
      if (s.phase === 'piece') {
        set({ ...s, count: n });
      }
    },

    endChain(): Move | null {
      const s = current();
      if (s.phase !== 'chain') {
        return null;
      }
      const done = s.candidates.find((m) => m.dirs.length === s.dirs.length);
      if (!done) {
        return null;
      }
      set({ phase: 'idle' });
      return done;
    },

    chooseFlips(indices: number[]): Move | null {
      const s = current();
      if (s.phase !== 'flips' || indices.length !== s.move.dist || indices.some((i) => !s.kingIndices.includes(i))) {
        return null;
      }
      const move = { ...s.move, flips: [...indices].sort((a, b) => a - b) };
      set({ phase: 'idle' });
      return move;
    },

    choosePromotion(p: PromotionChoice): Move | null {
      const s = current();
      if (s.phase !== 'promotion') {
        return null;
      }
      const move = s.options.find((m) => m.promotion === p) ?? null;
      set({ phase: 'idle' });
      return move;
    },

    cancel(): void {
      set({ phase: 'idle' });
    },
  };
}
