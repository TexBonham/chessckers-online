import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newGame } from '../engine/board';
import { fastLegalMoves } from '../engine/fast';
import { applyMove, movesEqual } from '../engine/rules';
import type { GameState, Result } from '../engine/types';
import { ENGINE_VERSION } from '../net/game-logic';
import { encodeMoves, type MoveBatch } from './move-features';
import { encodePlanes } from './planes';
import { decodeMoveBlob, decodePlanesBlob, type SelfPlayRecord } from './selfplay';

export type CarryOver = { ok: true; record: SelfPlayRecord } | { ok: false; reason: string; ply?: number };

export interface CarryOverSummary {
  from: string;
  to: string;
  engineVersion: number;
  files: string[];
  games: number;
  kept: number;
  /** Games refused, by reason. */
  refused: Record<string, number>;
}

function same(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function sameMoves(a: MoveBatch, b: MoveBatch): boolean {
  return same(a.from, b.from) && same(a.to, b.to) && same(a.captured, b.captured) && same(a.kind, b.kind)
    && same(a.scalars, b.scalars);
}

function sameResult(a: Result | null, b: Result | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.winner === b.winner && a.reason === b.reason;
}

/**
 * A training record from an older engine, replayed under this one. When every ply has the same side to move, position,
 * legal moves in the same order and move played, and the game ends the same way, the record is the same training data
 * and comes back stamped with this engine version. Otherwise it is refused at its first difference. `r` is not changed.
 */
export function carryOver(r: SelfPlayRecord): CarryOver {
  if (r.start !== 'opening') {
    return { ok: false, reason: 'the game is from a custom start' };
  }
  if (r.plies.length !== r.moves.length) {
    return { ok: false, reason: 'the plies and moves differ in number' };
  }
  let s: GameState = newGame({ chessColour: 'white' });
  for (let i = 0; i < r.plies.length; i++) {
    const ply = r.plies[i];
    if (s.result !== null) {
      return { ok: false, reason: 'the game had already ended', ply: i + 1 };
    }
    if (ply.side !== s.sideToMove) {
      return { ok: false, reason: 'the side to move differs', ply: i + 1 };
    }
    if (!same(encodePlanes(s), decodePlanesBlob(ply.planes))) {
      return { ok: false, reason: 'the position differs', ply: i + 1 };
    }
    const legal = fastLegalMoves(s);
    if (legal.length !== ply.visits.length || !sameMoves(encodeMoves(s, legal), decodeMoveBlob(ply.moves, legal.length))) {
      return { ok: false, reason: 'the legal moves differ', ply: i + 1 };
    }
    const played = legal[ply.chosen];
    if (played === undefined || !movesEqual(played, r.moves[i])) {
      return { ok: false, reason: 'the move played differs', ply: i + 1 };
    }
    s = applyMove(s, played);
  }
  if (!sameResult(s.result, r.result)) {
    return { ok: false, reason: 'the game ends differently' };
  }
  return { ok: true, record: { ...r, engineVersion: ENGINE_VERSION } };
}

/**
 * Carries over every record of every .jsonl in `from` (or only the files named in `only`) into a file of the same name
 * in `to`, keeping the games `carryOver` accepts, and writes a summary beside them: carry-over.json, or
 * carry-over-<names>.json for `only`. Refuses, before writing anything, to overwrite a file already in `to`.
 */
export function carryOverFolder(from: string, to: string, only?: string[]): CarryOverSummary {
  const all = readdirSync(from).filter((f) => f.endsWith('.jsonl')).sort();
  if (all.length === 0) {
    throw new Error(`There are no .jsonl files in ${from}`);
  }
  let files = all;
  let summaryName = 'carry-over.json';
  if (only !== undefined) {
    for (const name of only) {
      if (!all.includes(name)) {
        throw new Error(`${name} is not a .jsonl file in ${from}`);
      }
    }
    files = all.filter((f) => only.includes(f));
    summaryName = `carry-over-${files.join('+')}.json`;
  }
  for (const f of files) {
    if (existsSync(join(to, f))) {
      throw new Error(`${join(to, f)} already exists: carry over into an empty folder`);
    }
  }
  mkdirSync(to, { recursive: true });
  const summary: CarryOverSummary = { from, to, engineVersion: ENGINE_VERSION, files, games: 0, kept: 0, refused: {} };
  for (const f of files) {
    const out: string[] = [];
    for (const line of readFileSync(join(from, f), 'utf8').split('\n')) {
      if (line.trim() === '') {
        continue;
      }
      summary.games++;
      const v = carryOver(JSON.parse(line) as SelfPlayRecord);
      if (v.ok) {
        summary.kept++;
        out.push(`${JSON.stringify(v.record)}\n`);
      } else {
        summary.refused[v.reason] = (summary.refused[v.reason] ?? 0) + 1;
      }
    }
    writeFileSync(join(to, f), out.join(''));
  }
  writeFileSync(join(to, summaryName), `${JSON.stringify(summary, null, 1)}\n`);
  return summary;
}
