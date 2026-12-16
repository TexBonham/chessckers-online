import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { playMatch } from '../src/bot/registry';
import type { BotTally, GameRecord, Tally } from '../src/bot/registry';
import { makeAnyBot } from '../src/train/trained-bot';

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
// A slice of a bigger match (scripts/shard-run.ts): games first..first+games-1, the report written to exactly --report,
// with <report>.progress.json after each game and <report>.done at the end.
const first = Number(arg('first', '0'));
const reportFile = arg('report', '');

const a = await makeAnyBot(aSpec);
const b = await makeAnyBot(bSpec);
const aName = a.name;
const bName = b.name;
console.log(`${aName} vs ${bName}: ${games} games, ${timeMs} ms per move, seed ${seed}, cap ${maxMoves} moves`);

function describe(g: GameRecord): string {
  let ending = `stopped at ${maxMoves} moves (draw)`;
  if (g.result !== null) {
    ending = `${g.result.winner ?? 'draw'} by ${g.result.reason}`;
  }
  let chessName = aName;
  if (g.chess === 'b') {
    chessName = bName;
  }
  return `game ${String(g.index + 1).padStart(2)}  chess ${chessName.padEnd(22)} ${ending.padEnd(32)} ${String(g.moves.length).padStart(3)} moves  ${(g.ms / 1000).toFixed(0)} s`;
}

let played = 0;
function progress(): void {
  if (reportFile === '') {
    return;
  }
  writeFileSync(`${reportFile}.progress.json.tmp`, `${JSON.stringify({ games, done: played, playedThisRun: played, updatedAt: new Date().toISOString() })}\n`);
  renameSync(`${reportFile}.progress.json.tmp`, `${reportFile}.progress.json`);
}
if (reportFile !== '') {
  mkdirSync(dirname(reportFile), { recursive: true });
}
progress();
const report = await playMatch(a, b, { games, timeMs, seed, maxMoves, first }, (g) => {
  console.log(describe(g));
  played++;
  progress();
});

function line(t: Tally): string {
  return `${t.wins}W ${t.draws}D ${t.losses}L`;
}

function row(t: BotTally): string {
  const pct = Math.round((100 * t.wins) / games);
  return `${t.name.padEnd(22)} ${line(t).padEnd(12)} ${String(pct).padStart(3)}% wins   as chess ${line(t.asChess).padEnd(12)} as checkers ${line(t.asCheckers)}`;
}

console.log('');
console.log(row(report.a));
console.log(row(report.b));
console.log(`chess won ${report.chessWins}, checkers won ${report.checkersWins}, drawn ${report.draws}; average ${report.averageMoves.toFixed(1)} moves`);

let file = reportFile;
if (file === '') {
  mkdirSync(out, { recursive: true });
  file = join(out, `${aName}-vs-${bName}-${games}g-${timeMs}ms-seed${seed}.json`.replace(/[:\\/]/g, '_'));
}
writeFileSync(file, JSON.stringify({ a: aSpec, b: bSpec, aName, bName, games, first, timeMs, seed, maxMoves, report }, null, 1));
if (reportFile !== '') {
  writeFileSync(`${reportFile}.done`, `${new Date().toISOString()}\n`);
}
console.log(`moves for replay: ${file}`);
