import { describe, expect, it } from 'vitest';
import { createBotHost } from '../../src/bot/worker';
import { newGame } from '../../src/engine/board';
import { applyMove, legalMoves, movesEqual } from '../../src/engine/rules';
import type { GameState, Move } from '../../src/engine/types';
import { position } from '../engine/helpers';

const flush = () => new Promise((r) => setTimeout(r, 0));
const isLegal = (s: GameState, m: Move | undefined) => m !== undefined && legalMoves(s).some((l) => movesEqual(l, m));

describe('worker host', () => {
  it('answers a think request with a legal move for the named bot', () => {
    const host = createBotHost();
    const state = newGame({ chessColour: 'white' });
    for (const spec of ['search:easy', 'mcts:easy']) {
      const reply = host.handle({ type: 'think', id: 7, state, spec, timeMs: 50, seed: 1 });
      expect(reply?.id).toBe(7);
      expect(isLegal(state, reply?.move)).toBe(true);
    }
  });

  it('reports an unknown bot instead of throwing', () => {
    const host = createBotHost();
    const reply = host.handle({ type: 'think', id: 1, state: newGame({ chessColour: 'white' }), spec: 'nope:easy', timeMs: 50, seed: 1 });
    expect(reply?.move).toBeUndefined();
    expect(reply?.error).toContain('nope:easy');
  });

  it('keeps one bot per spec', () => {
    const host = createBotHost();
    expect(host.bot('search:hard')).toBe(host.bot('search:hard'));
  });

  it('ponders a Hard bot until the next message, then answers it', async () => {
    const host = createBotHost({ sliceMs: 5 });
    const s = newGame({ chessColour: 'white' });
    expect(host.handle({ type: 'ponder', state: s, spec: 'search:hard' })).toBeNull();
    expect(host.pondering()).toBe(true);
    await flush();
    await flush();
    const reply = host.handle({ type: 'think', id: 2, state: s, spec: 'search:hard', timeMs: 50, seed: 1 });
    expect(isLegal(s, reply?.move)).toBe(true);
    await host.ponderDone();
    expect(host.pondering()).toBe(false);
  });

  it('stops pondering on a stop message', async () => {
    const host = createBotHost({ sliceMs: 5 });
    host.handle({ type: 'ponder', state: newGame({ chessColour: 'white' }), spec: 'search:hard' });
    expect(host.pondering()).toBe(true);
    await flush();
    expect(host.handle({ type: 'stop' })).toBeNull();
    await host.ponderDone();
    expect(host.pondering()).toBe(false);
  });

  it('does not ponder Easy or Medium', () => {
    const host = createBotHost({ sliceMs: 5 });
    host.handle({ type: 'ponder', state: newGame({ chessColour: 'white' }), spec: 'search:medium' });
    expect(host.pondering()).toBe(false);
  });

  it('stops pondering at the limit', async () => {
    const host = createBotHost({ sliceMs: 5, limitMs: 30 });
    host.handle({ type: 'ponder', state: newGame({ chessColour: 'white' }), spec: 'search:hard' });
    expect(host.pondering()).toBe(true);
    await host.ponderDone();
    expect(host.pondering()).toBe(false);
  });

  it('survives a ponder of a finished position', async () => {
    const mate = position({ h1: 'K', f3: 'p', f2: 'p', g3: 'k', h3: 'p' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const mating = legalMoves(mate).find((m) => applyMove(mate, m).result?.reason === 'checkmate') as Move;
    const finished = applyMove(mate, mating);
    const host = createBotHost({ sliceMs: 5, limitMs: 30 });
    for (const spec of ['search:hard', 'mcts:hard']) {
      host.handle({ type: 'ponder', state: finished, spec });
      await host.ponderDone();
      const live = newGame({ chessColour: 'white' });
      const reply = host.handle({ type: 'think', id: 3, state: live, spec, timeMs: 50, seed: 1 });
      expect(isLegal(live, reply?.move)).toBe(true);
    }
  });
});
