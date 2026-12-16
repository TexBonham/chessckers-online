import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { applyMove, movesEqual } from '../../src/engine/rules';
import { newGame } from '../../src/engine/board';
import type { GameState } from '../../src/engine/types';
import { loadNet, type Net } from '../../src/train/net';
import { decodeMoveBlob, playSelfPlayGame, type SelfPlayRecord } from '../../src/train/selfplay';
import { position } from '../engine/helpers';

const options = { seed: 1, simulations: 16, sampleUntilPly: 10, maxPlies: 40, rootNoise: { alpha: 0.3, weight: 0.25 } };

function replay(r: SelfPlayRecord, start: GameState): GameState {
  return r.moves.reduce((s, m) => applyMove(s, m), start);
}

describe('self-play records', () => {
  it('records a game that replays to its result, one ply per move, true side to move', async () => {
    const net = await loadNet(join('models', 'dummy.onnx'));
    const r = await playSelfPlayGame(net, options);
    expect(r.plies).toHaveLength(r.moves.length);
    const end = replay(r, newGame({ chessColour: 'white' }));
    expect(end.result).toEqual(r.result);
    if (r.result === null) {
      expect(r.moves).toHaveLength(options.maxPlies);
      expect(r.adjudicated).not.toBeNull();
    }
    expect(r.plies.slice(0, 2).map((p) => p.side)).toEqual(['chess', 'chess']);
    r.plies.forEach((p, i) => {
      const total = p.visits.reduce((a, b) => a + b, 0);
      // A move chosen without searching (only move, immediate win, only safe move) records a single visit.
      expect([options.simulations, 1]).toContain(total);
      const moves = decodeMoveBlob(p.moves, p.visits.length);
      expect(moves.from[p.chosen]).toBe(r.moves[i].from);
    });
    expect(r).toMatchObject({ version: 1, model: 'dummy', start: 'opening', seed: 1 });
  });

  it('plays the same game for the same seed and a different one for another', async () => {
    const net = await loadNet(join('models', 'dummy.onnx'));
    const a = await playSelfPlayGame(net, { ...options, maxPlies: 12 });
    const b = await playSelfPlayGame(net, { ...options, maxPlies: 12 });
    const c = await playSelfPlayGame(net, { ...options, maxPlies: 12, seed: 2 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.moves.every((m, i) => movesEqual(m, c.moves[i]))).toBe(false);
  });

  it('stops at a win from a custom start without asking the network about the finished game', async () => {
    const start = position({ b7: 'K', h2: 'p' }, {
      sideToMove: 'chess', chessMovesLeft: 1, corners: { a1: true, h1: true, a8: false, h8: true },
    });
    const real = await loadNet(join('models', 'dummy.onnx'));
    const evaluate = vi.fn(real.evaluate);
    const net: Net = { ...real, evaluate };
    const r = await playSelfPlayGame(net, { ...options, start });
    expect(r.moves).toHaveLength(1);
    expect(r.result).toEqual({ winner: 'chess', reason: 'four-corners' });
    expect(r.start).toBe('custom');
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('adjudicates a game stopped at the ply cap', async () => {
    const net = await loadNet(join('models', 'dummy.onnx'));
    const r = await playSelfPlayGame(net, { ...options, maxPlies: 6 });
    expect(r.moves).toHaveLength(6);
    expect(r.result).toBeNull();
    expect(['chess', 'checkers', 'draw']).toContain(r.adjudicated);
  });
});
