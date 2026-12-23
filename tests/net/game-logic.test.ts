import { describe, expect, it } from 'vitest';
import { newGame, parseSquare } from '../../src/engine/board';
import { applyMove, legalMoves } from '../../src/engine/rules';
import { decodePosition, encodePosition } from '../../src/engine/position-code';
import { position } from '../engine/helpers';
import type { Move } from '../../src/engine/types';
import {
  afterDrawOffer, afterDrawResponse, afterJoin, afterMove, afterResign, afterTimeout, afterUndo,
  checkExpected, lobbySections, newGameDoc, remainingNow, seatsOf, startState, verifyReplay,
  StaleMoveError, TimeExpiredError, type GameDoc,
} from '../../src/net/game-logic';

const c = (from: string, to: string): Move => ({ side: 'chess', from: parseSquare(from), to: parseSquare(to) });
const opts = { chessColour: 'white' as const };
const DAY = 24 * 60 * 60 * 1000;

function doc(partial: Partial<GameDoc> = {}): GameDoc {
  return { id: 'g1', ...newGameDoc({ uid: 'u1', name: 'Ana', seat: 'chess', options: opts, clock: null, nowMs: 1000 }), ...partial };
}

describe('newGameDoc', () => {
  it('seats the creator and waits for an opponent', () => {
    const d = newGameDoc({ uid: 'u1', name: 'Ana', seat: 'checkers', options: opts, clock: null, nowMs: 5 });
    expect(d.status).toBe('waiting');
    expect(d.seats).toEqual({ chess: null, checkers: { uid: 'u1', name: 'Ana' } });
    expect(d.moveCount).toBe(0);
    expect(d.sideToMove).toBe('chess');
    expect(JSON.parse(d.stateJson)).toEqual(newGame(opts));
    expect(d.createdBy).toBe('u1');
    expect(d.result).toBeNull();
  });

  it('starts at once when the creator takes both seats', () => {
    const d = newGameDoc({ uid: 'u1', name: 'Ana', seat: 'both', options: opts, clock: { initialMs: 60_000, incrementMs: 0 }, nowMs: 5 });
    expect(d.status).toBe('active');
    expect(d.seats.chess?.uid).toBe('u1');
    expect(d.seats.checkers?.uid).toBe('u1');
    expect(d.clock).toEqual({ remainingMs: { chess: 60_000, checkers: 60_000 }, turnStartedAtMs: 5 });
  });
});

describe('afterJoin', () => {
  it('fills the empty seat, activates the game and starts the clock', () => {
    const d = doc({ options: { ...opts, clock: { initialMs: 60_000, incrementMs: 0 } }, clock: { remainingMs: { chess: 60_000, checkers: 60_000 }, turnStartedAtMs: null } });
    const p = afterJoin(d, 'checkers', { uid: 'u2', name: 'Ben' }, 2000);
    expect(p.seats).toEqual({ chess: { uid: 'u1', name: 'Ana' }, checkers: { uid: 'u2', name: 'Ben' } });
    expect(p.status).toBe('active');
    expect(p.clock?.turnStartedAtMs).toBe(2000);
  });

  it('refuses a taken seat', () => {
    expect(() => afterJoin(doc(), 'chess', { uid: 'u2', name: 'Ben' }, 2000)).toThrow();
  });
});

describe('afterMove', () => {
  const active = () => doc({ status: 'active', seats: { chess: { uid: 'u1', name: 'Ana' }, checkers: { uid: 'u2', name: 'Ben' } } });

  it('applies the move, counts it and passes the turn after chess\'s two opening moves', () => {
    const one = { ...active(), ...afterMove(active(), c('e2', 'e4'), 2000) } as GameDoc;
    expect(one.moveCount).toBe(1);
    expect(one.sideToMove).toBe('chess');
    const two = { ...one, ...afterMove(one, c('d2', 'd4'), 3000) } as GameDoc;
    expect(two.moveCount).toBe(2);
    expect(two.sideToMove).toBe('checkers');
    expect(two.updatedAtMs).toBe(3000);
  });

  it('charges elapsed time only to the mover, adds the increment, and keeps the opening on one clock turn', () => {
    const clocked = doc({
      status: 'active',
      options: { ...opts, clock: { initialMs: 60_000, incrementMs: 2_000 } },
      clock: { remainingMs: { chess: 60_000, checkers: 60_000 }, turnStartedAtMs: 10_000 },
    });
    const one = { ...clocked, ...afterMove(clocked, c('e2', 'e4'), 15_000) } as GameDoc;
    expect(one.clock).toEqual({ remainingMs: { chess: 60_000, checkers: 60_000 }, turnStartedAtMs: 10_000 });
    const two = { ...one, ...afterMove(one, c('d2', 'd4'), 20_000) } as GameDoc;
    expect(two.clock).toEqual({ remainingMs: { chess: 52_000, checkers: 60_000 }, turnStartedAtMs: 20_000 });
  });

  it('refuses a move after the mover\'s time ran out', () => {
    const clocked = doc({
      status: 'active',
      options: { ...opts, clock: { initialMs: 1_000, incrementMs: 0 } },
      clock: { remainingMs: { chess: 1_000, checkers: 1_000 }, turnStartedAtMs: 0 },
    });
    expect(() => afterMove(clocked, c('e2', 'e4'), 5_000)).toThrow(TimeExpiredError);
  });

  it('clears a pending draw offer', () => {
    const d = { ...active(), drawOffer: 'checkers' as const };
    expect(afterMove(d, c('e2', 'e4'), 2000).drawOffer).toBeNull();
  });

  it('finishes the game when the engine ends it', () => {
    let s = newGame(opts);
    s = { ...s, sideToMove: 'chess', chessMovesLeft: 1, corners: { a1: true, h1: true, a8: true, h8: false } };
    s.board = s.board.map(() => null);
    s.board[parseSquare('g8')] = { side: 'chess', kind: 'K', reversed: false };
    s.board[parseSquare('a3')] = { side: 'checkers', stack: [{ king: false, colour: 'red' }] };
    const d = { ...active(), stateJson: JSON.stringify(s) };
    const p = afterMove(d, c('g8', 'h8'), 2000);
    expect(p.status).toBe('finished');
    expect(p.result).toEqual({ winner: 'chess', reason: 'four-corners' });
  });

  it('refuses an illegal move', () => {
    expect(() => afterMove(active(), c('e2', 'e5'), 2000)).toThrow();
  });
});

describe('guards and helpers', () => {
  it('review focus #1: a stale tab cannot move on an out-of-date move count', () => {
    expect(() => checkExpected(doc({ moveCount: 3 }), 2)).toThrow(StaleMoveError);
    expect(() => checkExpected(doc({ moveCount: 3 }), 3)).not.toThrow();
  });

  it('remainingNow runs the clock of the side to move only while active', () => {
    const d = doc({ status: 'active', clock: { remainingMs: { chess: 60_000, checkers: 30_000 }, turnStartedAtMs: 1_000 } });
    expect(remainingNow(d, 11_000)).toEqual({ chess: 50_000, checkers: 30_000 });
    expect(remainingNow({ ...d, status: 'waiting' }, 11_000)).toEqual({ chess: 60_000, checkers: 30_000 });
    expect(remainingNow(doc(), 11_000)).toBeNull();
  });

  it('seatsOf lists the sides a browser holds', () => {
    const d = doc({ seats: { chess: { uid: 'u1', name: 'A' }, checkers: { uid: 'u1', name: 'A' } } });
    expect(seatsOf(d, 'u1')).toEqual(['chess', 'checkers']);
    expect(seatsOf(d, 'u9')).toEqual([]);
  });

  it('lobbySections files games by status, and games idle for 7 days as abandoned', () => {
    const now = 100 * DAY;
    const games = [
      doc({ id: 'w', status: 'waiting', updatedAtMs: now - DAY }),
      doc({ id: 'a', status: 'active', updatedAtMs: now - DAY }),
      doc({ id: 'f', status: 'finished', updatedAtMs: now - 30 * DAY }),
      doc({ id: 'x', status: 'active', updatedAtMs: now - 8 * DAY }),
      doc({ id: 'y', status: 'waiting', updatedAtMs: now - 8 * DAY }),
    ];
    const s = lobbySections(games, now);
    expect(s.waiting.map((g) => g.id)).toEqual(['w']);
    expect(s.active.map((g) => g.id)).toEqual(['a']);
    expect(s.finished.map((g) => g.id)).toEqual(['f']);
    expect(s.abandoned.map((g) => g.id)).toEqual(['x', 'y']);
  });

  it('verifyReplay accepts the snapshots afterMove writes, move after move', () => {
    let d = doc({ status: 'active', seats: { chess: { uid: 'u1', name: 'A' }, checkers: { uid: 'u2', name: 'B' } } });
    const played: Move[] = [];
    const script: Move[] = [c('e2', 'e4'), c('g1', 'f3'), { side: 'checkers', kind: 'step', from: parseSquare('a6'), count: 1, to: parseSquare('b5') }, c('f1', 'd3')];
    for (const m of script) {
      d = { ...d, ...afterMove(d, m, 5000) } as GameDoc;
      played.push(m);
      expect(verifyReplay(d, played)).toBe(true);
    }
  });

  it('verifyReplay accepts an honest snapshot and catches a tampered one', () => {
    const moves = [c('e2', 'e4'), c('d2', 'd4')];
    const state = applyMove(applyMove(newGame(opts), moves[0]), moves[1]);
    const honest = doc({ moveCount: 2, stateJson: JSON.stringify(state) });
    expect(verifyReplay(honest, moves)).toBe(true);
    const tampered = JSON.parse(honest.stateJson);
    tampered.board[parseSquare('e4')] = null;
    expect(verifyReplay({ ...honest, stateJson: JSON.stringify(tampered) }, moves)).toBe(false);
    expect(verifyReplay({ ...honest, moveCount: 3 }, moves)).toBe(false);
  });
});

describe('resign, draws, timeouts, undo', () => {
  it('resigning gives the game to the other side', () => {
    expect(afterResign(doc({ status: 'active' }), 'chess', 9)).toMatchObject({ status: 'finished', result: { winner: 'checkers', reason: 'resign' } });
  });

  it('a draw offer can be accepted or declined', () => {
    expect(afterDrawOffer(doc({ status: 'active' }), 'chess', 9)).toMatchObject({ drawOffer: 'chess' });
    expect(afterDrawResponse(doc({ status: 'active', drawOffer: 'chess' }), true, 9)).toMatchObject({ status: 'finished', result: { winner: null, reason: 'agreement' }, drawOffer: null });
    expect(afterDrawResponse(doc({ status: 'active', drawOffer: 'chess' }), false, 9)).toMatchObject({ drawOffer: null });
  });

  it('a loss on time can only be claimed once the clock is at zero', () => {
    const d = doc({ status: 'active', clock: { remainingMs: { chess: 5_000, checkers: 5_000 }, turnStartedAtMs: 0 } });
    expect(() => afterTimeout(d, 4_000)).toThrow();
    expect(afterTimeout(d, 6_000)).toMatchObject({ status: 'finished', result: { winner: 'checkers', reason: 'time' } });
  });

  it('undo rewinds one move', () => {
    const moves = [c('e2', 'e4'), c('d2', 'd4')];
    const state = applyMove(applyMove(newGame(opts), moves[0]), moves[1]);
    const d = doc({ status: 'active', moveCount: 2, sideToMove: 'checkers', stateJson: JSON.stringify(state) });
    const p = afterUndo(d, moves, 50);
    expect(p.moveCount).toBe(1);
    expect(p.sideToMove).toBe('chess');
    expect(JSON.parse(p.stateJson as string).chessMovesLeft).toBe(1);
  });
});

describe('online games from a position', () => {
  const start = position({ e1: 'K', d2: 'P', c5: 'k', h8: 'p' }, { sideToMove: 'checkers', chessMovesLeft: 1, turn: 9 });
  const code = encodePosition(start);
  const seats = { chess: { uid: 'ana', name: 'Ana' }, checkers: { uid: 'ana', name: 'Ana' } };

  it('stores the start code, and the state, side and colour it gives', () => {
    const d = newGameDoc({ uid: 'ana', name: 'Ana', seat: 'both', options: { chessColour: 'white' }, clock: null, nowMs: 1, start: code });
    expect(d.startCode).toBe(code);
    expect(d.sideToMove).toBe('checkers');
    expect(JSON.parse(d.stateJson)).toEqual(decodePosition(code));
    expect(startState({ id: 'g', ...d })).toEqual(decodePosition(code));
  });

  it('takes the chess colour from the code over the form', () => {
    const black = encodePosition({ ...start, options: { chessColour: 'black' } });
    const d = newGameDoc({ uid: 'ana', name: 'Ana', seat: 'both', options: { chessColour: 'white' }, clock: null, nowMs: 1, start: black });
    expect(d.options.chessColour).toBe('black');
  });

  it('checks and undoes the move log from the start position', () => {
    let d: GameDoc = { id: 'g', ...newGameDoc({ uid: 'ana', name: 'Ana', seat: 'both', options: { chessColour: 'white' }, clock: null, nowMs: 1, start: code }) };
    const m = legalMoves(decodePosition(code))[0];
    d = { ...d, ...afterMove(d, m, 2) };
    expect(verifyReplay(d, [m])).toBe(true);
    const undone = { ...d, ...afterUndo(d, [m], 3) };
    expect(JSON.parse(undone.stateJson)).toEqual(decodePosition(code));
    expect(verifyReplay(undone, [])).toBe(true);
    void seats;
  });

  it('leaves a game without a start code exactly as before', () => {
    const d = newGameDoc({ uid: 'ana', name: 'Ana', seat: 'both', options: { chessColour: 'white' }, clock: null, nowMs: 1 });
    expect('startCode' in d).toBe(false);
    expect(d.sideToMove).toBe('chess');
    expect(startState({ id: 'g', ...d })).toEqual(newGame({ chessColour: 'white' }));
  });
});

describe('rule variants in online games (2026-12-22)', () => {
  const variants = { singlePromotion: true, pawnMiddleKings: true, oneMoveOpening: true };
  const make = (options: Parameters<typeof newGameDoc>[0]['options'], start?: string) =>
    ({ id: 'g', ...newGameDoc({ uid: 'u1', name: 'Ana', seat: 'both', options, clock: null, nowMs: 1, start }) });

  it('a standard game stores exactly the options it always did, with no variants field', () => {
    const d = make({ chessColour: 'white', variants: { singlePromotion: false } });
    expect(d.options).toEqual({ chessColour: 'white', clock: null });
    expect(Object.keys(d.options)).toEqual(['chessColour', 'clock']);
  });

  it('a variant game stores the variants that are on and starts from their opening', () => {
    const d = make({ chessColour: 'white', variants: { ...variants, oneMoveOpening: false } });
    expect(d.options).toEqual({ chessColour: 'white', variants: { singlePromotion: true, pawnMiddleKings: true }, clock: null });
    const s = JSON.parse(d.stateJson);
    expect(s.options.variants).toEqual({ singlePromotion: true, pawnMiddleKings: true });
    expect(s.board[parseSquare('d7')].stack[0].king).toBe(false);
    expect(startState(d)).toEqual(s);
  });

  it('replays the move log under the variants', () => {
    const d = make({ chessColour: 'white', variants });
    const s = startState(d);
    expect(s.chessMovesLeft).toBe(1);
    const m = legalMoves(s)[0];
    const after = { ...d, ...afterMove(d, m, 2) };
    expect(after.sideToMove).toBe('checkers');
    expect(verifyReplay(after, [m])).toBe(true);
  });

  it('a game from a position code plays under the variants chosen with it', () => {
    const code = encodePosition(newGame({ chessColour: 'white' }));
    const d = make({ chessColour: 'white', variants: { singlePromotion: true } }, code);
    expect(d.options.variants).toEqual({ singlePromotion: true });
    expect(JSON.parse(d.stateJson).options.variants).toEqual({ singlePromotion: true });
    expect(startState(d).options.variants).toEqual({ singlePromotion: true });
    expect(startState(make({ chessColour: 'white' }, code)).options).toEqual({ chessColour: 'white' });
  });
});
