import { newGame } from '../engine/board';
import { fastLegalMoves } from '../engine/fast';
import { applyMove } from '../engine/rules';
import type { Move, Result, RuleVariants, Side } from '../engine/types';
import type { AsyncBot, Bot } from './bot';
import { greedyMove } from './bot';
import { createMctsSession, mctsMove } from './mcts';
import { seeded } from './random';
import { SearchTable, searchMove } from './search';

export type Level = 'easy' | 'medium' | 'hard';

export const LEVEL_TIME_MS: Record<Level, number> = { easy: 300, medium: 1000, hard: 3000 };

/**
 * Search depth caps by level. Time alone left Hard only about half a move deeper than Medium (each level of depth
 * costs several times the last), so Medium stops at depth 3 and Hard searches as deep as its time allows.
 */
export const SEARCH_DEPTH_CAP: Partial<Record<Level, number>> = { medium: 3 };

/** Easy search picks at random among moves within this many points of the best one-move score. */
export const EASY_SLACK = 0.75;

export interface NamedBot extends Bot {
  name: string;
  /** The level's thinking time; callers pass it as timeMs unless they override it (the arena's --time). */
  timeMs: number;
}

const LEVELS: Level[] = ['easy', 'medium', 'hard'];

/** Hard search keeps its table for the whole game and fills it on the opponent's time. */
function hardSearchBot(name: string, timeMs: number): NamedBot {
  let table = new SearchTable();
  return {
    name,
    timeMs,
    chooseMove: (s, o) => searchMove(s, { ...o, table }).move,
    ponder: (s, ms) => {
      if (s.result !== null || fastLegalMoves(s).length === 0) {
        return;
      }
      searchMove(s, { timeMs: ms, seed: 0, table });
    },
    reset: () => {
      table = new SearchTable();
    },
  };
}

/** Hard Monte Carlo keeps its tree for the whole game and grows it on the opponent's time. */
function hardMctsBot(name: string, timeMs: number): NamedBot {
  const session = createMctsSession();
  return {
    name,
    timeMs,
    chooseMove: (s, o) => session.move(s, o).move,
    ponder: (s, ms) => session.ponder(s, ms),
    reset: () => session.reset(),
  };
}

/**
 * Hard Search keeps its state and ponders unless `keepState: false` (then it is what it was before 2026-12-15: fresh
 * every move, no pondering). Hard Monte Carlo does so only with `keepState: true`: held back on 2026-12-16 until a fair
 * arena test shows its pondering helps.
 */
export function makeBot(spec: string, o: { keepState?: boolean } = {}): NamedBot {
  if (spec === 'random') {
    return {
      name: spec,
      timeMs: 0,
      chooseMove: (s, o) => {
        const moves = fastLegalMoves(s);
        return moves[Math.floor(seeded(o.seed)() * moves.length)];
      },
    };
  }
  const [kind, levelName] = spec.split(':');
  const level = LEVELS.find((l) => l === levelName);
  if (level === undefined || (kind !== 'search' && kind !== 'mcts')) {
    throw new Error(`Unknown bot "${spec}": use random, search:<level> or mcts:<level> with easy, medium or hard`);
  }
  const timeMs = LEVEL_TIME_MS[level];
  const keep = level === 'hard' && o.keepState !== false;
  if (kind === 'mcts') {
    if (level === 'hard' && o.keepState === true) {
      return hardMctsBot(spec, timeMs);
    }
    return { name: spec, timeMs, chooseMove: (s, o) => mctsMove(s, o).move };
  }
  if (level === 'easy') {
    return { name: spec, timeMs, chooseMove: (s, o) => greedyMove(s, seeded(o.seed), EASY_SLACK) };
  }
  if (keep) {
    return hardSearchBot(spec, timeMs);
  }
  const maxDepth = SEARCH_DEPTH_CAP[level];
  return { name: spec, timeMs, chooseMove: (s, o) => searchMove(s, { ...o, maxDepth }).move };
}

export interface MatchOptions {
  games: number;
  /** Thinking time per move for both bots. */
  timeMs: number;
  seed: number;
  /** A game still running after this many moves is a draw. */
  maxMoves: number;
  /** Index of the first game, so a match can be split into slices that play exactly its games (default 0). */
  first?: number;
  /** Simulated think time: before each move, the waiting bot ponders the position this long (default 0). */
  ponderMs?: number;
  /** Rule variants every game is played under (default: the standard rules). */
  variants?: RuleVariants;
}

export interface GameRecord {
  index: number;
  /** Which bot played chess in this game. */
  chess: 'a' | 'b';
  /** null when the game was stopped at maxMoves. */
  result: Result | null;
  winner: 'a' | 'b' | null;
  moves: Move[];
  ms: number;
}

export interface Tally {
  wins: number;
  draws: number;
  losses: number;
}

export interface BotTally extends Tally {
  name: string;
  asChess: Tally;
  asCheckers: Tally;
}

export interface MatchReport {
  a: BotTally;
  b: BotTally;
  draws: number;
  chessWins: number;
  checkersWins: number;
  averageMoves: number;
  games: GameRecord[];
}

function tally(): Tally {
  return { wins: 0, draws: 0, losses: 0 };
}

function botName(bot: Bot | AsyncBot, fallback: string): string {
  const named = bot as Partial<NamedBot>;
  if (typeof named.name === 'string') {
    return named.name;
  }
  return fallback;
}

/** Plays one game; seeds differ per game and per move so a match never repeats the same game by accident. */
export async function playGame(chessBot: Bot | AsyncBot, checkersBot: Bot | AsyncBot, o: MatchOptions, index: number): Promise<{ result: Result | null; moves: Move[] }> {
  let s = newGame({ chessColour: 'white', variants: o.variants });
  const moves: Move[] = [];
  while (s.result === null && moves.length < o.maxMoves) {
    let bot = chessBot;
    let waiting = checkersBot;
    if (s.sideToMove === 'checkers') {
      bot = checkersBot;
      waiting = chessBot;
    }
    if (o.ponderMs !== undefined && o.ponderMs > 0 && waiting.ponder !== undefined) {
      waiting.ponder(s, o.ponderMs);
    }
    const m = await bot.chooseMove(s, { timeMs: o.timeMs, seed: o.seed * 1_000_003 + index * 1009 + moves.length });
    s = applyMove(s, m);
    moves.push(m);
  }
  return { result: s.result, moves };
}

function record(t: BotTally, side: Side, outcome: keyof Tally): void {
  t[outcome]++;
  if (side === 'chess') {
    t.asChess[outcome]++;
  } else {
    t.asCheckers[outcome]++;
  }
}

/** Bot `a` plays chess in even-numbered games and checkers in odd ones. */
export async function playMatch(a: Bot | AsyncBot, b: Bot | AsyncBot, o: MatchOptions, onGame?: (g: GameRecord) => void): Promise<MatchReport> {
  const report: MatchReport = {
    a: { name: botName(a, 'a'), ...tally(), asChess: tally(), asCheckers: tally() },
    b: { name: botName(b, 'b'), ...tally(), asChess: tally(), asCheckers: tally() },
    draws: 0,
    chessWins: 0,
    checkersWins: 0,
    averageMoves: 0,
    games: [],
  };
  const first = o.first ?? 0;
  for (let i = first; i < first + o.games; i++) {
    a.reset?.();
    b.reset?.();
    const start = performance.now();
    let chess: 'a' | 'b' = 'a';
    let chessBot = a;
    let checkersBot = b;
    if (i % 2 === 1) {
      chess = 'b';
      chessBot = b;
      checkersBot = a;
    }
    const played = await playGame(chessBot, checkersBot, o, i);
    let winner: 'a' | 'b' | null = null;
    const won = played.result?.winner ?? null;
    if (won === 'chess') {
      winner = chess;
      report.chessWins++;
    } else if (won === 'checkers') {
      winner = 'a';
      if (chess === 'a') {
        winner = 'b';
      }
      report.checkersWins++;
    } else {
      report.draws++;
    }
    let aSide: Side = 'checkers';
    let bSide: Side = 'chess';
    if (chess === 'a') {
      aSide = 'chess';
      bSide = 'checkers';
    }
    if (winner === 'a') {
      record(report.a, aSide, 'wins');
      record(report.b, bSide, 'losses');
    } else if (winner === 'b') {
      record(report.b, bSide, 'wins');
      record(report.a, aSide, 'losses');
    } else {
      record(report.a, aSide, 'draws');
      record(report.b, bSide, 'draws');
    }
    const g: GameRecord = { index: i, chess, result: played.result, winner, moves: played.moves, ms: Math.round(performance.now() - start) };
    report.games.push(g);
    onGame?.(g);
  }
  let total = 0;
  for (const g of report.games) {
    total += g.moves.length;
  }
  if (report.games.length > 0) {
    report.averageMoves = total / report.games.length;
  }
  return report;
}
