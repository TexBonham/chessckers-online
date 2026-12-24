import { greedyMove } from '../bot/bot';
import { seeded } from '../bot/random';
import { EASY_SLACK } from '../bot/registry';
import { searchMove } from '../bot/search';
import { newGame } from '../engine/board';
import { fastLegalMoves } from '../engine/fast';
import { applyMove, movesEqual } from '../engine/rules';
import type { GameState, Move } from '../engine/types';
import { ENGINE_VERSION } from '../net/game-logic';
import { encodeMoves } from './move-features';
import { encodePlanes } from './planes';
import { adjudicate, blob, type PlyRecord, type SelfPlayRecord } from './selfplay';

export interface TeacherOptions {
  seed: number;
  /** The teacher's search depth in half-moves, with no time limit, so a run does not depend on machine load. */
  depth: number;
  maxPlies: number;
  /** The game opens with 0..easyPliesMax plies played by Easy, for variety; each still records the teacher's move. */
  easyPliesMax: number;
  start?: GameState;
}

/** The seed for the search (and Easy) at `ply` of the game seeded `seed`. */
export function plySeed(seed: number, ply: number): number {
  return (seed * 7919 + ply) >>> 0;
}

/** How many opening plies Easy plays in the game seeded `seed`. */
export function easyPlyCount(seed: number, max: number): number {
  return Math.floor(seeded((seed ^ 0x9e3779b9) >>> 0)() * (max + 1));
}

function indexOf(legal: Move[], m: Move): number {
  const i = legal.findIndex((x) => movesEqual(x, m));
  if (i < 0) {
    throw new Error('The chosen move is not in the legal list');
  }
  return i;
}

/**
 * One search-bot game as a training record (train/CONTRACT.md, "Teacher records"). Each ply's moves are listed in
 * `fastLegalMoves` order; `visits` holds a single 1 on the teacher's move (the policy target) and `chosen` is the move
 * played, which differs from the teacher's only on Easy's opening plies.
 */
export function playTeacherGame(o: TeacherOptions): SelfPlayRecord {
  let s = o.start ?? newGame({ chessColour: 'white' });
  let start = 'opening';
  if (o.start !== undefined) {
    start = 'custom';
  }
  const easy = easyPlyCount(o.seed, o.easyPliesMax);
  const moves: Move[] = [];
  const plies: PlyRecord[] = [];
  for (let ply = 0; ply < o.maxPlies && s.result === null; ply++) {
    const legal = fastLegalMoves(s);
    const seed = plySeed(o.seed, ply);
    const teacher = indexOf(legal, searchMove(s, { timeMs: Number.MAX_SAFE_INTEGER, seed, maxDepth: o.depth }).move);
    let chosen = teacher;
    if (ply < easy) {
      chosen = indexOf(legal, greedyMove(s, seeded(seed), EASY_SLACK));
    }
    const visits = legal.map(() => 0);
    visits[teacher] = 1;
    const batch = encodeMoves(s, legal);
    plies.push({
      side: s.sideToMove,
      planes: blob([encodePlanes(s)]),
      moves: blob([batch.from, batch.to, batch.captured, batch.kind, batch.scalars]),
      visits,
      chosen,
    });
    moves.push(legal[chosen]);
    s = applyMove(s, legal[chosen]);
  }
  let adjudicated: SelfPlayRecord['adjudicated'] = null;
  if (s.result === null) {
    adjudicated = adjudicate(s);
  }
  return {
    version: 1, engineVersion: ENGINE_VERSION, model: `search-depth-${o.depth}`, seed: o.seed, start, moves, plies,
    result: s.result, adjudicated,
  };
}

/**
 * Where an interrupted shard resumes: the number of whole records, and the text with any partial last line removed.
 * A line counts only once its newline is written, so a record cut off mid-write is replayed, never kept.
 */
export function resumePoint(text: string): { complete: number; keep: string } {
  const end = text.lastIndexOf('\n');
  const keep = text.slice(0, end + 1);
  let complete = 0;
  for (const line of keep.split('\n')) {
    if (line.trim() !== '') {
      complete++;
    }
  }
  return { complete, keep };
}
