import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeBot, playMatch } from '../../src/bot/registry';
import { newGame } from '../../src/engine/board';
import { fastLegalMoves } from '../../src/engine/fast';
import { applyMove, movesEqual } from '../../src/engine/rules';
import { loadNet } from '../../src/train/net';
import { makeAnyBot, makeTrainedBot } from '../../src/train/trained-bot';

const DUMMY = join('models', 'dummy.onnx');

function afterOpening() {
  let s = newGame({ chessColour: 'white' });
  for (let i = 0; i < 3; i++) {
    s = applyMove(s, fastLegalMoves(s)[i]);
  }
  return s;
}

describe('makeTrainedBot', () => {
  it('returns a legal move, the same one for the same seed', async () => {
    const bot = await makeTrainedBot(`trained:${DUMMY}:16`);
    const s = afterOpening();
    const a = await bot.chooseMove(s, { timeMs: 0, seed: 4 });
    const b = await bot.chooseMove(s, { timeMs: 0, seed: 4 });
    expect(fastLegalMoves(s).some((m) => movesEqual(m, a))).toBe(true);
    expect(movesEqual(a, b)).toBe(true);
    expect(bot.name).toBe('trained:dummy:16');
  });

  it('defaults to 200 simulations', async () => {
    expect((await makeTrainedBot(`trained:${DUMMY}`)).name).toBe('trained:dummy:200');
  });

  it('plays the highest-logit move without searching at 0 simulations', async () => {
    const bot = await makeTrainedBot(`trained:${DUMMY}:0`);
    const net = await loadNet(DUMMY);
    const s = afterOpening();
    const legal = fastLegalMoves(s);
    const { logits } = await net.run([{ state: s, moves: legal }]);
    let best = 0;
    for (let i = 1; i < legal.length; i++) {
      if (logits[0][i] > logits[0][best]) {
        best = i;
      }
    }
    for (const seed of [1, 2, 3]) {
      expect(movesEqual(await bot.chooseMove(s, { timeMs: 0, seed }), legal[best])).toBe(true);
    }
  });

  it('accepts a Windows path with a drive letter', async () => {
    const bot = await makeTrainedBot(`trained:${join(process.cwd(), DUMMY)}:8`);
    expect(bot.name).toBe('trained:dummy:8');
  });

  it('refuses a missing model, a simulation count that is not a number, and a negative one', async () => {
    await expect(makeTrainedBot('trained:models/nope.onnx')).rejects.toThrow(/nope\.onnx/);
    await expect(makeTrainedBot(`trained:${DUMMY}:abc`)).rejects.toThrow(/abc/);
    await expect(makeTrainedBot(`trained:${DUMMY}:-3`)).rejects.toThrow(/-3/);
    await expect(makeTrainedBot(`trained:${DUMMY}:2.5`)).rejects.toThrow(/2\.5/);
    await expect(makeTrainedBot('search:easy')).rejects.toThrow(/trained:/);
  });
});

describe('makeAnyBot', () => {
  it('makes trained bots and the registry bots', async () => {
    expect((await makeAnyBot(`trained:${DUMMY}:4`)).name).toBe('trained:dummy:4');
    expect((await makeAnyBot('search:easy')).name).toBe('search:easy');
    await expect(makeAnyBot('nonsense')).rejects.toThrow(/nonsense/);
  });
});

describe('a match with a trained bot', () => {
  it('plays a two-game match against random and the report adds up', async () => {
    const trained = await makeTrainedBot(`trained:${DUMMY}:8`);
    const report = await playMatch(trained, makeBot('random'), { games: 2, timeMs: 0, seed: 2, maxMoves: 20 });
    expect(report.games).toHaveLength(2);
    expect(report.a.name).toBe('trained:dummy:8');
    expect(report.a.wins + report.b.wins + report.draws).toBe(2);
    expect(report.a.wins).toBe(report.b.losses);
    expect(report.a.asChess.wins + report.a.asChess.draws + report.a.asChess.losses).toBe(1);
  });
});
