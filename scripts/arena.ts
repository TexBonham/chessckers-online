import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeBot, playMatch } from '../src/bot/registry';
import type { BotTally, GameRecord, Tally } from '../src/bot/registry';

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

const a = makeBot(aSpec);
const b = makeBot(bSpec);
console.log(`${aSpec} vs ${bSpec}: ${games} games, ${timeMs} ms per move, seed ${seed}, cap ${maxMoves} moves`);

function describe(g: GameRecord): string {
  let ending = `stopped at ${maxMoves} moves (draw)`;
  if (g.result !== null) {
    ending = `${g.result.winner ?? 'draw'} by ${g.result.reason}`;
  }
  let chessName = aSpec;
  if (g.chess === 'b') {
    chessName = bSpec;
  }
  return `game ${String(g.index + 1).padStart(2)}  chess ${chessName.padEnd(14)} ${ending.padEnd(32)} ${String(g.moves.length).padStart(3)} moves  ${(g.ms / 1000).toFixed(0)} s`;
}

const report = playMatch(a, b, { games, timeMs, seed, maxMoves }, (g) => console.log(describe(g)));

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
const file = join(out, `${aSpec}-vs-${bSpec}-${games}g-${timeMs}ms-seed${seed}.json`.replace(/:/g, '_'));
writeFileSync(file, JSON.stringify({ a: aSpec, b: bSpec, games, timeMs, seed, maxMoves, report }, null, 1));
console.log(`moves for replay: ${file}`);
