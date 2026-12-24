import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newGame } from '../../src/engine/board';
import { traceJump, traceOrtho } from '../../src/engine/checkers';
import { applyMove, legalMoves } from '../../src/engine/rules';
import type { GameState, Move } from '../../src/engine/types';
import { MECHANICS, balanceReport, gameStats, readGames, wilson, type GameStats, type Mechanic } from '../../src/train/balance';
import { position } from '../engine/helpers';
import { rookCapturePosition } from './positions';

const none = Object.fromEntries(MECHANICS.map((m) => [m, 0])) as Record<Mechanic, number>;

function oneMove(s: GameState, pick: (m: Move) => boolean): GameStats {
  const m = legalMoves(s).find(pick);
  expect(m).toBeDefined();
  const after = applyMove(s, m as Move);
  return gameStats(s, [m as Move], after.result, null);
}

describe('gameStats', () => {
  it('counts nothing for a single checker stepping forward', () => {
    const s = position({ c3: 'p', a8: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const g = oneMove(s, (m) => m.side === 'checkers' && m.kind === 'step');
    expect(g.uses).toEqual(none);
    expect(g.plies).toBe(1);
  });

  it('counts a stack jumping off the board as a stack move, a jump and an off-board move', () => {
    const s = rookCapturePosition();
    const g = oneMove(s, (m) => m.side === 'checkers' && m.kind === 'jump' && m.dist === 3 && m.dirs.join() === '3,2');
    expect(g.uses).toEqual({ ...none, stack: 1, jump: 1, 'off-board': 1 });
  });

  it('counts a suicide capture as a jump and a suicide', () => {
    const s = position({ c3: 'k', d4: 'P', e5: 'N', a8: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const g = oneMove(s, (m) => m.side === 'checkers' && m.kind === 'jump' && traceJump(s.board, m).end === 'suicide');
    expect(g.uses).toEqual({ ...none, jump: 1, suicide: 1 });
  });

  it('counts a sideways move of one king as sideways only', () => {
    const s = position({ d4: 'k', a8: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const g = oneMove(s, (m) => m.side === 'checkers' && m.kind === 'ortho' && m.count === 1 && traceOrtho(s.board, m).end === 'landed');
    expect(g.uses).toEqual({ ...none, sideways: 1 });
  });

  it('counts a chess promotion', () => {
    const s = position({ b7: 'P', h1: 'K', f3: 'p' }, { sideToMove: 'chess', chessMovesLeft: 1 });
    const g = oneMove(s, (m) => m.side === 'chess' && m.promotion === 'Q');
    expect(g.uses).toEqual({ ...none, promotion: 1 });
  });

  it('marks a game stopped at the cap as capped, with its adjudication, not as a draw by rule', () => {
    const s = newGame({ chessColour: 'white' });
    const m = legalMoves(s)[0];
    const g = gameStats(s, [m], null, 'chess');
    expect(g).toMatchObject({ winner: null, capped: true, adjudicated: 'chess', drawByRule: false });
  });

  it('marks a finished game by its winner', () => {
    const s = position({ b7: 'K', h2: 'p' }, {
      sideToMove: 'chess', chessMovesLeft: 1, corners: { a1: true, h1: true, a8: false, h8: true },
    });
    const g = oneMove(s, (m) => applyMove(s, m).result !== null);
    expect(g).toMatchObject({ winner: 'chess', capped: false, drawByRule: false, reason: 'four-corners' });
  });
});

describe('wilson', () => {
  it('gives the 95% interval for 0, 5 and 10 out of 10', () => {
    const [lo0, hi0] = wilson(0, 10);
    expect(lo0).toBe(0);
    expect(hi0).toBeCloseTo(0.2775, 3);
    const [lo5, hi5] = wilson(5, 10);
    expect(lo5).toBeCloseTo(0.2366, 3);
    expect(hi5).toBeCloseTo(0.7634, 3);
    const [lo10, hi10] = wilson(10, 10);
    expect(lo10).toBeCloseTo(0.7225, 3);
    expect(hi10).toBe(1);
  });

  it('is the whole range with no games', () => {
    expect(wilson(0, 0)).toEqual([0, 1]);
  });
});

describe('readGames and balanceReport', () => {
  const dir = mkdtempSync(join(tmpdir(), 'balance-'));

  it('reads teacher records, skipping games from a custom start', () => {
    const file = join(dir, 'games.jsonl');
    const opening = newGame({ chessColour: 'white' });
    const m = legalMoves(opening)[0];
    const lines = [
      { start: 'opening', moves: [m], result: null, adjudicated: 'draw' },
      { start: 'custom', moves: [m], result: null, adjudicated: 'draw' },
    ].map((r) => JSON.stringify(r)).join('\n');
    writeFileSync(file, `${lines}\n`);
    const r = readGames([file]);
    expect(r.games).toHaveLength(1);
    expect(r.skipped).toBe(1);
    expect(r.games[0]).toMatchObject({ capped: true, adjudicated: 'draw', plies: 1 });
  });

  it('reads an arena report', () => {
    const file = join(dir, 'arena.json');
    const opening = newGame({ chessColour: 'white' });
    const m = legalMoves(opening)[0];
    writeFileSync(file, JSON.stringify({ a: 'x', b: 'y', maxMoves: 300, report: { games: [{ moves: [m], result: null }] } }));
    const r = readGames([file]);
    expect(r.games).toHaveLength(1);
    expect(r.games[0]).toMatchObject({ capped: true, adjudicated: null });
  });

  it('writes a report with the side win rates, lengths and mechanics', () => {
    const s = position({ c3: 'k', d4: 'P', e5: 'N', a8: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const suicide = oneMove(s, (m) => m.side === 'checkers' && m.kind === 'jump' && traceJump(s.board, m).end === 'suicide');
    const games: GameStats[] = [
      { ...suicide, winner: 'checkers', capped: false, plies: 40 },
      { ...suicide, uses: { ...none }, winner: 'chess', capped: false, plies: 60 },
      { ...suicide, uses: { ...none }, winner: null, capped: true, adjudicated: 'draw', plies: 300 },
    ];
    const text = balanceReport('Test games', games);
    expect(text).toContain('# Test games');
    expect(text).toMatch(/Chess wins \| 1 \| 33\.3%/);
    expect(text).toMatch(/Checkers wins \| 1 \| 33\.3%/);
    expect(text).toMatch(/Stopped at the cap \| 1 \| 33\.3%/);
    expect(text).toMatch(/Median length \| 60 plies/);
    expect(text).toMatch(/\| suicide \| 1 \(33\.3%\) \| 0\.33 \|/);
  });
});
