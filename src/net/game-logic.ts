import { newGame } from '../engine/board';
import { decodePosition } from '../engine/position-code';
import { optionsWith, withVariants } from '../engine/variants';
import { applyMove } from '../engine/rules';
import type { GameOptions, GameState, Move, Result, Side } from '../engine/types';

export const ENGINE_VERSION = 4;
export const ABANDONED_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

export interface Seat { uid: string; name: string }
export interface ClockSpec { initialMs: number; incrementMs: number }
export interface ClockState { remainingMs: { chess: number; checkers: number }; turnStartedAtMs: number | null }

export interface GameDoc {
  id: string;
  status: 'waiting' | 'active' | 'finished';
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
  seats: { chess: Seat | null; checkers: Seat | null };
  options: GameOptions & { clock: ClockSpec | null };
  engineVersion: number;
  moveCount: number;
  sideToMove: Side;
  stateJson: string;
  clock: ClockState | null;
  drawOffer: Side | null;
  result: Result | null;
  /** A position code the game started from instead of the opening; set at creation, never changed. */
  startCode?: string;
}

export class StaleMoveError extends Error {
  constructor() {
    super('The game moved on before this move was sent');
    this.name = 'StaleMoveError';
  }
}

export class TimeExpiredError extends Error {
  constructor() {
    super('Time ran out before this move was sent');
    this.name = 'TimeExpiredError';
  }
}

const other = (s: Side): Side => (s === 'chess' ? 'checkers' : 'chess');

/** The engine's options only — the doc's options also carry the clock. */
export const engineOptions = (doc: GameDoc): GameOptions => optionsWith(doc.options.chessColour, doc.options.variants);

export function newGameDoc(args: {
  uid: string;
  name: string;
  seat: Side | 'both';
  options: GameOptions;
  clock: ClockSpec | null;
  nowMs: number;
  /** A position code to start from; its chess colour wins over `options`, and it plays under `options.variants`. */
  start?: string;
}): Omit<GameDoc, 'id'> {
  const me: Seat = { uid: args.uid, name: args.name };
  const both = args.seat === 'both';
  let state = newGame(optionsWith(args.options.chessColour, args.options.variants));
  if (args.start !== undefined) {
    state = withVariants(decodePosition(args.start), args.options.variants);
  }
  const doc: Omit<GameDoc, 'id'> = {
    status: both ? 'active' : 'waiting',
    createdBy: args.uid,
    createdAtMs: args.nowMs,
    updatedAtMs: args.nowMs,
    seats: {
      chess: both || args.seat === 'chess' ? me : null,
      checkers: both || args.seat === 'checkers' ? me : null,
    },
    options: { ...state.options, clock: args.clock },
    engineVersion: ENGINE_VERSION,
    moveCount: 0,
    sideToMove: state.sideToMove,
    stateJson: JSON.stringify(state),
    clock: args.clock
      ? { remainingMs: { chess: args.clock.initialMs, checkers: args.clock.initialMs }, turnStartedAtMs: both ? args.nowMs : null }
      : null,
    drawOffer: null,
    result: null,
  };
  // Only a game from a position carries the field, so every other game document is exactly as before.
  if (args.start !== undefined) {
    doc.startCode = args.start;
  }
  return doc;
}

/** The position a game started from: its start code, or the opening. */
export function startState(doc: GameDoc): GameState {
  if (doc.startCode !== undefined) {
    return withVariants(decodePosition(doc.startCode), doc.options.variants);
  }
  return newGame(engineOptions(doc));
}

/** Plays the move log from the game's start position. */
export function replayGame(doc: GameDoc, moves: Move[]): GameState {
  return moves.reduce((s, m) => applyMove(s, m), startState(doc));
}

export function afterJoin(doc: GameDoc, seat: Side, s: Seat, nowMs: number): Partial<GameDoc> {
  if (doc.status !== 'waiting' || doc.seats[seat] !== null) {
    throw new Error('That seat is taken');
  }
  const seats = { ...doc.seats, [seat]: s };
  const full = seats.chess !== null && seats.checkers !== null;
  return {
    seats,
    status: full ? 'active' : 'waiting',
    clock: doc.clock && full ? { ...doc.clock, turnStartedAtMs: nowMs } : doc.clock,
    updatedAtMs: nowMs,
  };
}

export function remainingNow(doc: GameDoc, nowMs: number): { chess: number; checkers: number } | null {
  if (!doc.clock) {
    return null;
  }
  const r = { ...doc.clock.remainingMs };
  if (doc.status === 'active' && doc.result === null && doc.clock.turnStartedAtMs !== null) {
    r[doc.sideToMove] = Math.max(0, r[doc.sideToMove] - (nowMs - doc.clock.turnStartedAtMs));
  }
  return r;
}

export function checkExpected(doc: GameDoc, expectedMoveCount: number): void {
  if (doc.moveCount !== expectedMoveCount) {
    throw new StaleMoveError();
  }
}

export function parseState(doc: GameDoc): GameState {
  return JSON.parse(doc.stateJson) as GameState;
}

export function afterMove(doc: GameDoc, move: Move, nowMs: number): Partial<GameDoc> {
  if (doc.status !== 'active' || doc.result) {
    throw new Error('The game is not in progress');
  }
  const state = parseState(doc);
  let clock = doc.clock;
  if (clock) {
    const left = remainingNow(doc, nowMs) as { chess: number; checkers: number };
    if (left[state.sideToMove] <= 0) {
      throw new TimeExpiredError();
    }
  }
  const next = applyMove(state, move);
  if (clock && next.sideToMove !== state.sideToMove) {
    const mover = state.sideToMove;
    const elapsed = nowMs - (clock.turnStartedAtMs ?? nowMs);
    const increment = doc.options.clock?.incrementMs ?? 0;
    clock = {
      remainingMs: { ...clock.remainingMs, [mover]: clock.remainingMs[mover] - elapsed + increment },
      turnStartedAtMs: nowMs,
    };
  }
  return {
    stateJson: JSON.stringify(next),
    moveCount: doc.moveCount + 1,
    sideToMove: next.sideToMove,
    clock,
    status: next.result ? 'finished' : 'active',
    result: next.result,
    drawOffer: null,
    updatedAtMs: nowMs,
  };
}

export function afterResign(_doc: GameDoc, side: Side, nowMs: number): Partial<GameDoc> {
  return { status: 'finished', result: { winner: other(side), reason: 'resign' }, drawOffer: null, updatedAtMs: nowMs };
}

export function afterDrawOffer(_doc: GameDoc, side: Side, nowMs: number): Partial<GameDoc> {
  return { drawOffer: side, updatedAtMs: nowMs };
}

export function afterDrawResponse(_doc: GameDoc, accept: boolean, nowMs: number): Partial<GameDoc> {
  if (accept) {
    return { status: 'finished', result: { winner: null, reason: 'agreement' }, drawOffer: null, updatedAtMs: nowMs };
  }
  return { drawOffer: null, updatedAtMs: nowMs };
}

export function afterTimeout(doc: GameDoc, nowMs: number): Partial<GameDoc> {
  const left = remainingNow(doc, nowMs);
  if (!left || doc.status !== 'active' || left[doc.sideToMove] > 0) {
    throw new Error('No clock has run out');
  }
  return {
    status: 'finished',
    result: { winner: other(doc.sideToMove), reason: 'time' },
    clock: { remainingMs: left, turnStartedAtMs: nowMs },
    drawOffer: null,
    updatedAtMs: nowMs,
  };
}

/** Rewinds the last move (only offered when one person holds both seats). */
export function afterUndo(doc: GameDoc, moves: Move[], nowMs: number): Partial<GameDoc> {
  if (moves.length === 0 || moves.length !== doc.moveCount) {
    throw new Error('Nothing to undo');
  }
  const state = replayGame(doc, moves.slice(0, -1));
  return {
    stateJson: JSON.stringify(state),
    moveCount: doc.moveCount - 1,
    sideToMove: state.sideToMove,
    status: 'active',
    result: null,
    drawOffer: null,
    clock: doc.clock ? { ...doc.clock, turnStartedAtMs: nowMs } : null,
    updatedAtMs: nowMs,
  };
}

export function seatsOf(doc: GameDoc, uid: string): Side[] {
  const out: Side[] = [];
  if (doc.seats.chess?.uid === uid) {
    out.push('chess');
  }
  if (doc.seats.checkers?.uid === uid) {
    out.push('checkers');
  }
  return out;
}

export function lobbySections(docs: GameDoc[], nowMs: number) {
  const sorted = [...docs].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const idle = (g: GameDoc) => g.status !== 'finished' && nowMs - g.updatedAtMs > ABANDONED_AFTER_MS;
  return {
    waiting: sorted.filter((g) => g.status === 'waiting' && !idle(g)),
    active: sorted.filter((g) => g.status === 'active' && !idle(g)),
    finished: sorted.filter((g) => g.status === 'finished'),
    abandoned: sorted.filter(idle),
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Replays the move log and checks it reproduces the stored snapshot (the integrity check, spec §5.3). */
export function verifyReplay(doc: GameDoc, moves: Move[]): boolean {
  if (moves.length !== doc.moveCount) {
    return false;
  }
  try {
    return canonical(replayGame(doc, moves)) === canonical(parseState(doc));
  } catch {
    return false;
  }
}
