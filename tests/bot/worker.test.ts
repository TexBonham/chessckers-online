import { describe, expect, it } from 'vitest';
import type { AsyncBot } from '../../src/bot/bot';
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

describe('worker host with an async bot (the trained bot, 2026-12-29)', () => {
  const s0 = newGame({ chessColour: 'white' });
  const think = (id: number, spec = 'trained:hard') => ({ type: 'think' as const, id, state: s0, spec, timeMs: 50, seed: 1 });

  /** An async bot whose moves wait for `release`, built by a counted factory. */
  function slowBot() {
    let made = 0;
    const pending: (() => void)[] = [];
    const bot: AsyncBot = {
      name: 'trained:hard', timeMs: 0,
      chooseMove: (s) => new Promise<Move>((resolve) => { pending.push(() => resolve(legalMoves(s)[0])); }),
    };
    const makeAsync = async () => { made++; return bot; };
    return { makeAsync, made: () => made, release: () => pending.splice(0).forEach((r) => r()) };
  }

  it('waits for the async bot and answers with its move', async () => {
    const b = slowBot();
    const host = createBotHost({ makeAsync: b.makeAsync });
    const reply = host.respond(think(4));
    await flush();
    b.release();
    const r = await reply;
    expect(r?.id).toBe(4);
    expect(isLegal(s0, r?.move)).toBe(true);
  });

  it('answers registry bots through respond as before', async () => {
    const host = createBotHost();
    const r = await host.respond(think(5, 'search:easy'));
    expect(isLegal(s0, r?.move)).toBe(true);
  });

  it('drops the answer of a think that a stop superseded', async () => {
    const b = slowBot();
    const host = createBotHost({ makeAsync: b.makeAsync });
    const reply = host.respond(think(6));
    await flush();
    expect(await host.respond({ type: 'stop' })).toBeNull();
    b.release();
    expect(await reply).toBeNull();
  });

  it('answers only the newest of two thinks', async () => {
    const b = slowBot();
    const host = createBotHost({ makeAsync: b.makeAsync });
    const first = host.respond(think(7));
    await flush();
    const second = host.respond(think(8));
    await flush();
    b.release();
    expect(await first).toBeNull();
    expect((await second)?.id).toBe(8);
  });

  it('builds the async bot once per spec', async () => {
    const b = slowBot();
    const host = createBotHost({ makeAsync: b.makeAsync });
    const one = host.respond(think(9));
    await flush();
    b.release();
    await one;
    const two = host.respond(think(10));
    await flush();
    b.release();
    await two;
    expect(b.made()).toBe(1);
  });

  it('answers a failed load with its message, and tries loading again on the next think', async () => {
    let attempts = 0;
    const host = createBotHost({
      makeAsync: async () => {
        attempts++;
        if (attempts === 1) {
          throw new Error("Couldn't download the trained bot (HTTP 404). The game may have been updated: reload the page.");
        }
        return { name: 'trained:hard', timeMs: 0, chooseMove: async (s) => legalMoves(s)[0] };
      },
    });
    const failed = await host.respond(think(11));
    expect(failed).toEqual({ id: 11, error: "Couldn't download the trained bot (HTTP 404). The game may have been updated: reload the page." });
    const ok = await host.respond(think(12));
    expect(isLegal(s0, ok?.move)).toBe(true);
    expect(attempts).toBe(2);
  });

  it('does not ponder the trained bot', async () => {
    const host = createBotHost({ makeAsync: slowBot().makeAsync });
    expect(await host.respond({ type: 'ponder', state: s0, spec: 'trained:hard' })).toBeNull();
    expect(host.pondering()).toBe(false);
  });

  it('names an unknown trained level instead of loading anything', async () => {
    const host = createBotHost();
    expect(await host.respond(think(13, 'trained:expert'))).toEqual({ id: 13, error: 'Unknown trained bot level "expert"' });
  });
});
