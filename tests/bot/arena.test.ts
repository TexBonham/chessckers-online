import { describe, expect, it } from 'vitest';
import { LEVEL_TIME_MS, SEARCH_DEPTH_CAP, makeBot, playGame, playMatch } from '../../src/bot/registry';
import { searchMove } from '../../src/bot/search';
import { applyMove } from '../../src/engine/rules';
import { newGame } from '../../src/engine/board';
import { legalMoves, movesEqual, replay } from '../../src/engine/rules';
import type { Bot } from '../../src/bot/bot';
import type { GameState, Side } from '../../src/engine/types';

describe('makeBot', () => {
  it('builds every named bot and level, each returning a legal opening move', async () => {
    const s = newGame({ chessColour: 'white' });
    for (const spec of ['random', 'search:easy', 'search:medium', 'search:hard', 'mcts:easy', 'mcts:medium', 'mcts:hard']) {
      const bot = makeBot(spec);
      expect(bot.name).toBe(spec);
      const m = bot.chooseMove(s, { timeMs: 30, seed: 1 });
      expect(legalMoves(s).some((l) => movesEqual(l, m))).toBe(true);
    }
  });

  it('gives each level its thinking time: Easy 0.3 s, Medium 1 s, Hard 3 s', async () => {
    expect(LEVEL_TIME_MS).toEqual({ easy: 300, medium: 1000, hard: 3000 });
    expect(makeBot('mcts:easy').timeMs).toBe(300);
    expect(makeBot('search:medium').timeMs).toBe(1000);
    expect(makeBot('mcts:hard').timeMs).toBe(3000);
  });

  it('caps Medium search at depth 3 and leaves Hard uncapped, so Hard is reliably deeper (2026-12-09)', async () => {
    expect(SEARCH_DEPTH_CAP).toEqual({ medium: 3 });
    let s = newGame({ chessColour: 'white' });
    const moves = legalMoves(s);
    s = applyMove(s, moves[3]);
    s = applyMove(s, legalMoves(s)[5]);
    const medium = makeBot('search:medium').chooseMove(s, { timeMs: 60_000, seed: 4 });
    expect(medium).toEqual(searchMove(s, { timeMs: 60_000, seed: 4, maxDepth: 3 }).move);
  });

  it('rejects an unknown bot or level by name', async () => {
    expect(() => makeBot('alphazero:medium')).toThrow(/alphazero:medium/);
    expect(() => makeBot('search:extreme')).toThrow(/search:extreme/);
    expect(() => makeBot('search')).toThrow(/search/);
  });
});

describe('playMatch', () => {
  it('plays a 2-game match between random bots, alternating sides, and the report adds up', async () => {
    const report = await playMatch(makeBot('random'), makeBot('random'), { games: 2, timeMs: 10, seed: 3, maxMoves: 300 });
    expect(report.games).toHaveLength(2);
    expect(report.games[0].chess).toBe('a');
    expect(report.games[1].chess).toBe('b');
    expect(report.a.wins + report.b.wins + report.draws).toBe(2);
    expect(report.a.wins).toBe(report.b.losses);
    expect(report.a.asChess.wins + report.a.asCheckers.wins).toBe(report.a.wins);
    expect(report.chessWins + report.checkersWins + report.draws).toBe(2);
    for (const g of report.games) {
      expect(g.moves.length).toBeLessThanOrEqual(300);
      const end = replay({ chessColour: 'white' }, g.moves);
      expect(end.result).toEqual(g.result);
    }
    expect(report.averageMoves).toBe((report.games[0].moves.length + report.games[1].moves.length) / 2);
  });

  it('stops a game at maxMoves and scores it as a draw', async () => {
    const report = await playMatch(makeBot('random'), makeBot('random'), { games: 1, timeMs: 10, seed: 3, maxMoves: 6 });
    expect(report.games[0].moves).toHaveLength(6);
    expect(report.games[0].result).toBeNull();
    expect(report.games[0].winner).toBeNull();
    expect(report.draws).toBe(1);
  });

  it('is reproducible for the same seed', async () => {
    const run = async () => (await playMatch(makeBot('random'), makeBot('search:easy'), { games: 2, timeMs: 10, seed: 8, maxMoves: 40 }))
      .games.map((g) => ({ ...g, ms: 0 }));
    expect(JSON.stringify(await run())).toBe(JSON.stringify(await run()));
  });
});

describe('playMatch slices', () => {
  it('plays games from a given index exactly as the whole match does', async () => {
    const o = { games: 3, timeMs: 10, seed: 5, maxMoves: 30 };
    const whole = await playMatch(makeBot('random'), makeBot('search:easy'), o);
    const tail = await playMatch(makeBot('random'), makeBot('search:easy'), { ...o, games: 2, first: 1 });
    expect(tail.games.map((g) => g.index)).toEqual([1, 2]);
    expect(tail.games.map((g) => g.chess)).toEqual(['b', 'a']);
    expect(JSON.stringify(tail.games.map((g) => g.moves))).toBe(JSON.stringify(whole.games.slice(1).map((g) => g.moves)));
  });
});

describe('Hard bots keep state and ponder (2026-12-15)', () => {
  it('only Hard Search keeps state and ponders by default; Hard Monte Carlo only when asked (held back 2026-12-16)', () => {
    for (const spec of ['random', 'search:easy', 'search:medium', 'search:hard', 'mcts:easy', 'mcts:medium', 'mcts:hard']) {
      const bot = makeBot(spec);
      expect(typeof bot.ponder === 'function').toBe(spec === 'search:hard');
      expect(typeof bot.reset === 'function').toBe(spec === 'search:hard');
    }
    expect(makeBot('search:hard', { keepState: false }).ponder).toBeUndefined();
    expect(typeof makeBot('mcts:hard', { keepState: true }).ponder).toBe('function');
    expect(makeBot('mcts:medium', { keepState: true }).ponder).toBeUndefined();
  });

  function recorder() {
    const r = { resets: 0, moved: [] as { game: number; side: Side }[], pondered: [] as { game: number; side: Side }[] };
    const bot: Bot = {
      chooseMove: (s: GameState) => {
        r.moved.push({ game: r.resets, side: s.sideToMove });
        return legalMoves(s)[0];
      },
      ponder: (s: GameState, ms: number) => {
        expect(ms).toBe(5);
        r.pondered.push({ game: r.resets, side: s.sideToMove });
      },
      reset: () => {
        r.resets++;
      },
    };
    return { bot, r };
  }

  it('gives the waiting bot ponder time and resets both bots every game', async () => {
    const a = recorder();
    const b = recorder();
    await playMatch(a.bot, b.bot, { games: 2, timeMs: 1, seed: 1, maxMoves: 6, ponderMs: 5 });
    for (const x of [a, b]) {
      expect(x.r.resets).toBe(2);
      expect(x.r.pondered.length).toBeGreaterThan(0);
      for (const p of x.r.pondered) {
        expect(x.r.moved.some((m) => m.game === p.game && m.side === p.side)).toBe(false);
      }
    }
  });

  it('gives no ponder time unless asked', async () => {
    const a = recorder();
    const b = recorder();
    await playMatch(a.bot, b.bot, { games: 2, timeMs: 1, seed: 1, maxMoves: 6 });
    expect(a.r.pondered).toHaveLength(0);
    expect(b.r.pondered).toHaveLength(0);
  });
});

describe('playGame with rule variants (2026-12-22)', () => {
  const first: Bot = { chooseMove: (s: GameState) => legalMoves(s)[0] };
  const base = { games: 1, timeMs: 1, seed: 1, maxMoves: 3 };

  it('starts every game from the variants it is given', async () => {
    const variants = { oneMoveOpening: true, pawnMiddleKings: true };
    const { moves } = await playGame(first, first, { ...base, variants }, 0);
    expect(moves.map((m) => m.side)).toEqual(['chess', 'checkers', 'chess']);
    const s = replay({ chessColour: 'white', variants }, moves);
    expect(s.options.variants).toEqual(variants);
  });

  it('plays the standard rules without variants', async () => {
    const { moves } = await playGame(first, first, base, 0);
    expect(moves.map((m) => m.side)).toEqual(['chess', 'chess', 'checkers']);
  });
});
