import { deflateSync, inflateSync } from 'node:zlib';
import { evaluate } from '../bot/evaluate';
import { mctsMoveAsync } from '../bot/mcts';
import { seeded } from '../bot/random';
import { newGame } from '../engine/board';
import { applyMove } from '../engine/rules';
import type { GameState, Move, Result, Side } from '../engine/types';
import { ENGINE_VERSION } from '../net/game-logic';
import { MOVE_KINDS, MOVE_SCALARS, encodeMoves, type MoveBatch } from './move-features';
import type { Net } from './net';
import { PLANES, encodePlanes } from './planes';

/**
 * One self-play game for training (train/CONTRACT.md, "Self-play records"). `planes` and `moves` are the network's
 * inputs for that ply, little-endian, zlib-deflated and base64-encoded; `visits` are the search's root visit counts
 * over the same legal moves, in the same order; `chosen` is the move played.
 */
export interface PlyRecord {
  side: Side;
  planes: string;
  moves: string;
  visits: number[];
  chosen: number;
}

export interface SelfPlayRecord {
  version: 1;
  engineVersion: number;
  model: string;
  seed: number;
  /** 'opening', or 'custom' for a game from another position (a position code once codes reach this branch). */
  start: string;
  moves: Move[];
  plies: PlyRecord[];
  result: Result | null;
  /** For a game stopped at the ply cap: who `evaluate` says is ahead. */
  adjudicated: Side | 'draw' | null;
}

export interface SelfPlayOptions {
  seed: number;
  /** Search iterations per move. */
  simulations: number;
  /** Before this ply moves are sampled in proportion to visits (exploration); after it the most visited is played. */
  sampleUntilPly: number;
  maxPlies: number;
  rootNoise: { alpha: number; weight: number };
  start?: GameState;
}

/** A material lead (in `evaluate` units) that decides a capped game; anything closer is a draw. */
const ADJUDICATE_MARGIN = 1.5;

export function blob(arrays: ArrayBufferView[]): string {
  const bytes = Buffer.concat(arrays.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
  return deflateSync(bytes).toString('base64');
}

function unblob(text: string): Buffer {
  return inflateSync(Buffer.from(text, 'base64'));
}

function view<T>(bytes: Buffer, offset: number, length: number, Kind: { new (b: ArrayBuffer): T; BYTES_PER_ELEMENT: number }): T {
  const start = bytes.byteOffset + offset;
  return new Kind(bytes.buffer.slice(start, start + length * Kind.BYTES_PER_ELEMENT) as ArrayBuffer);
}

export function decodePlanesBlob(text: string): Float32Array {
  const bytes = unblob(text);
  return view(bytes, 0, PLANES.length * 100, Float32Array);
}

/** The ply's move features back from its `moves` blob; `count` is the number of legal moves (`visits.length`). */
export function decodeMoveBlob(text: string, count: number): MoveBatch {
  const bytes = unblob(text);
  let offset = 0;
  const take = <T>(length: number, Kind: { new (b: ArrayBuffer): T; BYTES_PER_ELEMENT: number }) => {
    const v = view(bytes, offset, length, Kind);
    offset += length * Kind.BYTES_PER_ELEMENT;
    return v;
  };
  return {
    count,
    from: take(count, Int32Array),
    to: take(count, Int32Array),
    captured: take(count * 100, Float32Array),
    kind: take(count * MOVE_KINDS.length, Float32Array),
    scalars: take(count * MOVE_SCALARS.length, Float32Array),
  };
}

export function adjudicate(s: GameState): Side | 'draw' {
  const score = evaluate(s);
  if (score > ADJUDICATE_MARGIN) {
    return 'chess';
  }
  if (score < -ADJUDICATE_MARGIN) {
    return 'checkers';
  }
  return 'draw';
}

function sampleIndex(visits: number[], rand: () => number): number {
  const total = visits.reduce((a, b) => a + b, 0);
  let r = rand() * total;
  for (let i = 0; i < visits.length; i++) {
    r -= visits[i];
    if (r < 0) {
      return i;
    }
  }
  return visits.length - 1;
}

export async function playSelfPlayGame(net: Net, o: SelfPlayOptions): Promise<SelfPlayRecord> {
  const rand = seeded(o.seed);
  let s = o.start ?? newGame({ chessColour: 'white' });
  let start = 'opening';
  if (o.start !== undefined) {
    start = 'custom';
  }
  const moves: Move[] = [];
  const plies: PlyRecord[] = [];
  for (let ply = 0; ply < o.maxPlies && s.result === null; ply++) {
    const r = await mctsMoveAsync(s, {
      timeMs: Number.MAX_SAFE_INTEGER,
      seed: (o.seed * 7919 + ply) >>> 0,
      maxIterations: o.simulations,
      evaluate: net.evaluate,
      rootNoise: o.rootNoise,
    });
    let chosen = r.legal.indexOf(r.move);
    if (ply < o.sampleUntilPly && r.iterations > 0) {
      chosen = sampleIndex(r.visits, rand);
    }
    const m = r.legal[chosen];
    const batch = encodeMoves(s, r.legal);
    plies.push({
      side: s.sideToMove,
      planes: blob([encodePlanes(s)]),
      moves: blob([batch.from, batch.to, batch.captured, batch.kind, batch.scalars]),
      visits: r.visits,
      chosen,
    });
    moves.push(m);
    s = applyMove(s, m);
  }
  let adjudicated: SelfPlayRecord['adjudicated'] = null;
  if (s.result === null) {
    adjudicated = adjudicate(s);
  }
  return {
    version: 1, engineVersion: ENGINE_VERSION, model: net.meta.name, seed: o.seed, start, moves, plies,
    result: s.result, adjudicated,
  };
}
