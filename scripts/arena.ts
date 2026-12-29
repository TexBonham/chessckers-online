import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeBot, playMatch } from '../src/bot/registry';
import type { BotTally, GameRecord, NamedBot, Tally } from '../src/bot/registry';
import type { RuleVariants } from '../src/engine/types';
import { activeVariants, describeVariants } from '../src/engine/variants';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

const aSpec = arg('a', 'search:medium');
const bSpec = arg('b', 'mcts:medium');
const games = Number(arg('games', '20'));
const timeMs = Number(arg('time', '500'));
const seed = Number(arg('seed', '1'));
const maxMoves = Number(arg('max', '300'));
const out = arg('out', 'arena-results');
/** Simulated think time: the waiting bot ponders this long before each opponent move (Hard bots only). */
const ponderMs = Number(arg('ponder-ms', '0'));
/** `a` or `b`: that bot plays as before 2026-12-15, fresh every move and without pondering. */
const plain = arg('plain', '');
/** `a` or `b`: that bot keeps its state and ponders even where the game does not (Hard Monte Carlo). */
const keep = arg('keep', '');
/**
 * Rule variants: `--single-promotion 1`, `--pawn-middle-kings 1`, `--one-move-opening 1`, `--no-back-rank-double 1`
 * (default: the standard rules).
 */
const variants: RuleVariants | undefined = activeVariants({
  singlePromotion: arg('single-promotion', '0') === '1',
  pawnMiddleKings: arg('pawn-middle-kings', '0') === '1',
  oneMoveOpening: arg('one-move-opening', '0') === '1',
  noBackRankDouble: arg('no-back-rank-double', '0') === '1',
});

function build(spec: string, which: string): NamedBot {
  if (plain === which) {
    return { ...makeBot(spec, { keepState: false }), name: `${spec} plain` };
  }
  if (keep === which) {
    return { ...makeBot(spec, { keepState: true }), name: `${spec} ponder` };
  }
  return makeBot(spec);
}

const a = build(aSpec, 'a');
const b = build(bSpec, 'b');
let plainNote = 'none';
if (plain === 'a' || plain === 'b') {
  plainNote = plain;
}
console.log(`${a.name} vs ${b.name}: ${games} games, ${timeMs} ms per move, ponder ${ponderMs} ms, plain ${plainNote}, seed ${seed}, cap ${maxMoves} moves`);
console.log(`rules: ${describeVariants(variants).join(', ') || 'standard'}`);

function describe(g: GameRecord): string {
  let ending = `stopped at ${maxMoves} moves (draw)`;
  if (g.result !== null) {
    ending = `${g.result.winner ?? 'draw'} by ${g.result.reason}`;
  }
  let chessName = a.name;
  if (g.chess === 'b') {
    chessName = b.name;
  }
  return `game ${String(g.index + 1).padStart(2)}  chess ${chessName.padEnd(17)} ${ending.padEnd(32)} ${String(g.moves.length).padStart(3)} moves  ${(g.ms / 1000).toFixed(0)} s`;
}

const report = playMatch(a, b, { games, timeMs, seed, maxMoves, ponderMs, variants }, (g) => console.log(describe(g)));

function line(t: Tally): string {
  return `${t.wins}W ${t.draws}D ${t.losses}L`;
}

function row(t: BotTally): string {
  const pct = Math.round((100 * t.wins) / games);
  return `${t.name.padEnd(14)} ${line(t).padEnd(12)} ${String(pct).padStart(3)}% wins   as chess ${line(t.asChess).padEnd(12)} as checkers ${line(t.asCheckers)}`;
}

console.log('');
console.log(row(report.a));
console.log(row(report.b));
console.log(`chess won ${report.chessWins}, checkers won ${report.checkersWins}, drawn ${report.draws}; average ${report.averageMoves.toFixed(1)} moves`);

mkdirSync(out, { recursive: true });
const file = join(out, `${a.name}-vs-${b.name}-${games}g-${timeMs}ms-ponder${ponderMs}-seed${seed}.json`.replace(/[: ]/g, '_'));
writeFileSync(file, JSON.stringify({ a: a.name, b: b.name, games, timeMs, ponderMs, seed, maxMoves, report }, null, 1));
console.log(`moves for replay: ${file}`);
