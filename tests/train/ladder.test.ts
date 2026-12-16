import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MatchReport } from '../../src/bot/registry';
import {
  ADOPT_SCORE, gateVerdict, initialState, mergeReports, nextStage, packSources, readState, rungBots, statusMarkdown, stopRequested,
  writeState, type GateResult, type LadderState, type ModelRef,
} from '../../src/train/ladder';

const easyModel: ModelRef = { name: 'm2', onnx: 'm2/model.onnx', pt: 'm2/best.pt' };
const candidate: ModelRef = { name: 'gen-001', onnx: 'gen-001/train/model.onnx', pt: 'gen-001/train/best.pt' };

function gate(results: [string, boolean][]): { gate: GateResult[] } {
  return { gate: results.map(([bot, passed]) => ({ bot, score: 0, asChess: 0, asCheckers: 0, games: 100, passed })) };
}

function at(rung: LadderState['rung'], patch: Partial<LadderState> = {}): LadderState {
  return { ...initialState(rung, easyModel), ...patch };
}

describe('nextStage', () => {
  it('starts each rung with a gate of the current best model, before any training', () => {
    const s = initialState('medium', easyModel);
    expect(s).toMatchObject({ rung: 'medium', stage: 'gate', round: 'gate-only', generation: 0, best: easyModel });
  });

  it('moves up a rung on a passed gate, and starts the new rung with a gate', () => {
    const fromEasy = nextStage(at('easy'), gate([['search:easy', true], ['mcts:easy', true]]));
    expect(fromEasy).toMatchObject({ rung: 'medium', stage: 'gate', round: 'gate-only' });
    const fromMedium = nextStage(at('medium'), gate([['search:medium', true], ['mcts:medium', true]]));
    expect(fromMedium).toMatchObject({ rung: 'hard', stage: 'gate', round: 'gate-only' });
  });

  it('needs both bots of a rung below Hard', () => {
    const s = nextStage(at('medium', { teacherDone: true }), gate([['search:medium', true], ['mcts:medium', false]]));
    expect(s).toMatchObject({ rung: 'medium', stage: 'selfplay' });
  });

  it('finishes on a pass against search:hard even if mcts:hard is not beaten', () => {
    const s = nextStage(at('hard'), gate([['search:hard', true], ['mcts:hard', false]]));
    expect(s.stage).toBe('finished');
  });

  it('does not finish when only mcts:hard is beaten', () => {
    const s = nextStage(at('hard'), gate([['search:hard', false], ['mcts:hard', true]]));
    expect(s).toMatchObject({ stage: 'selfplay', generation: 1 });
  });

  it('answers a failed first Medium gate with one depth-4 teacher round, then self-play', () => {
    const first = nextStage(at('medium'), gate([['search:medium', false], ['mcts:medium', true]]));
    expect(first).toMatchObject({ stage: 'teacher', round: 'teacher', generation: 1 });
    const packed = nextStage(nextStage(first, {}), {});
    expect(packed).toMatchObject({ stage: 'train', teacherDone: true });
    const trained = nextStage(packed, { candidate });
    expect(trained).toMatchObject({ stage: 'match', candidate });
    const adopted = nextStage(trained, { matchScore: 0.6 });
    const again = nextStage(adopted, gate([['search:medium', false], ['mcts:medium', false]]));
    expect(again).toMatchObject({ stage: 'selfplay', round: 'selfplay', generation: 2 });
  });

  it('answers a failed Hard gate with self-play straight away', () => {
    expect(nextStage(at('hard'), gate([['search:hard', false], ['mcts:hard', false]]))).toMatchObject({ stage: 'selfplay', round: 'selfplay' });
  });

  it('runs a self-play round as selfplay, pack, train, match', () => {
    let s = at('hard', { stage: 'selfplay', round: 'selfplay', generation: 3 });
    s = nextStage(s, {});
    expect(s.stage).toBe('pack');
    s = nextStage(s, {});
    expect(s.stage).toBe('train');
    s = nextStage(s, { candidate });
    expect(s).toMatchObject({ stage: 'match', candidate, generation: 3 });
  });

  it('adopts a candidate at exactly the adoption score and gates it', () => {
    const s = nextStage(at('hard', { stage: 'match', generation: 3, candidate }), { matchScore: ADOPT_SCORE });
    expect(ADOPT_SCORE).toBe(0.55);
    expect(s).toMatchObject({ stage: 'gate', best: candidate, candidate: null, generation: 3 });
    expect(s.history.at(-1)).toMatchObject({ kind: 'match', adopted: true, score: 0.55, generation: 3 });
  });

  it('keeps the best model below the adoption score and moves on to the next generation', () => {
    const s = nextStage(at('hard', { stage: 'match', generation: 3, candidate }), { matchScore: 0.54 });
    expect(s).toMatchObject({ stage: 'selfplay', best: easyModel, candidate: null, generation: 4 });
    expect(s.history.at(-1)).toMatchObject({ kind: 'match', adopted: false });
  });

  it('records every gate in the history', () => {
    const s = nextStage(at('medium'), gate([['search:medium', true], ['mcts:medium', true]]));
    expect(s.history.at(-1)).toMatchObject({ kind: 'gate', rung: 'medium', passed: true, model: 'm2' });
  });

  it('stays finished', () => {
    const done = at('hard', { stage: 'finished' });
    expect(nextStage(done, {})).toEqual(done);
  });

  it('refuses an outcome that does not fit the stage', () => {
    expect(() => nextStage(at('medium'), {})).toThrow(/gate/);
    expect(() => nextStage(at('hard', { stage: 'train' }), {})).toThrow(/candidate/);
    expect(() => nextStage(at('hard', { stage: 'match', candidate }), {})).toThrow(/score/);
  });
});

describe('rungBots', () => {
  it('names the search and Monte Carlo bots of each level', () => {
    expect(rungBots('easy')).toEqual(['search:easy', 'mcts:easy']);
    expect(rungBots('hard')).toEqual(['search:hard', 'mcts:hard']);
  });
});

function tallies(wins: number, draws: number, losses: number, asChess: [number, number, number], asCheckers: [number, number, number]) {
  const t = (x: [number, number, number]) => ({ wins: x[0], draws: x[1], losses: x[2] });
  return { name: 'trained', wins, draws, losses, asChess: t(asChess), asCheckers: t(asCheckers) };
}

describe('gateVerdict', () => {
  it('passes at 70% overall with at least 50% on each side', () => {
    const v = gateVerdict('search:easy', tallies(65, 10, 25, [35, 5, 10], [30, 5, 15]));
    expect(v).toMatchObject({ bot: 'search:easy', games: 100, score: 0.7, asChess: 0.75, asCheckers: 0.65, passed: true });
  });

  it('fails just under 70% overall', () => {
    expect(gateVerdict('x', tallies(64, 11, 25, [35, 5, 10], [29, 6, 15])).passed).toBe(false);
  });

  it('fails a strong overall score that is under 50% as one side', () => {
    const v = gateVerdict('x', tallies(74, 2, 24, [50, 0, 0], [24, 2, 24]));
    expect(v.score).toBeCloseTo(0.75);
    expect(v.asCheckers).toBeCloseTo(0.5);
    expect(v.passed).toBe(true);
    expect(gateVerdict('x', tallies(74, 0, 26, [50, 0, 0], [24, 0, 26])).passed).toBe(false);
  });

  it('fails with no games', () => {
    expect(gateVerdict('x', tallies(0, 0, 0, [0, 0, 0], [0, 0, 0])).passed).toBe(false);
  });
});

function shardReport(indices: number[], aWins: number): MatchReport {
  const t = { wins: aWins, draws: 0, losses: indices.length - aWins };
  const half = { wins: 0, draws: 0, losses: 0 };
  return {
    a: { name: 'a', ...t, asChess: { ...half, wins: aWins }, asCheckers: { ...half, losses: indices.length - aWins } },
    b: { name: 'b', wins: t.losses, draws: 0, losses: aWins, asChess: { ...half, wins: indices.length - aWins }, asCheckers: { ...half, losses: aWins } },
    draws: 0, chessWins: aWins, checkersWins: indices.length - aWins, averageMoves: 10,
    games: indices.map((index) => ({ index, chess: 'a', result: null, winner: null, moves: Array.from({ length: 10 + index }), ms: 1 })) as MatchReport['games'],
  };
}

describe('mergeReports', () => {
  it('adds the shards up and orders the games by index', () => {
    const r = mergeReports([shardReport([3, 4, 5], 2), shardReport([0, 1, 2], 1)]);
    expect(r.games.map((g) => g.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(r.a).toMatchObject({ name: 'a', wins: 3, losses: 3, asChess: { wins: 3 }, asCheckers: { losses: 3 } });
    expect(r.b).toMatchObject({ wins: 3, losses: 3 });
    expect(r.chessWins).toBe(3);
    expect(r.averageMoves).toBeCloseTo((10 + 11 + 12 + 13 + 14 + 15) / 6);
  });

  it('refuses shards that play the same game twice', () => {
    expect(() => mergeReports([shardReport([0, 1], 1), shardReport([1, 2], 1)])).toThrow(/game 1/);
  });
});

describe('state file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ladder-'));

  it('round-trips a state', () => {
    const file = join(dir, 'state.json');
    const s = at('medium', { generation: 2 });
    writeState(file, s);
    expect(readState(file)).toEqual(s);
  });

  it('refuses a state file cut off mid-write instead of starting over', () => {
    const file = join(dir, 'cut.json');
    const text = JSON.stringify(at('medium'));
    writeFileSync(file, text.slice(0, text.length / 2));
    expect(() => readState(file)).toThrow(/cut\.json/);
  });

  it('refuses a state file with a missing field', () => {
    const file = join(dir, 'partial.json');
    const { best: _, ...rest } = at('medium');
    writeFileSync(file, JSON.stringify(rest));
    expect(() => readState(file)).toThrow(/best/);
  });

  it('sees a STOP file', () => {
    const d = mkdtempSync(join(tmpdir(), 'ladder-stop-'));
    expect(stopRequested(d)).toBe(false);
    writeFileSync(join(d, 'STOP'), '');
    expect(stopRequested(d)).toBe(true);
  });
});

describe('statusMarkdown', () => {
  it('shows the rung, generation, stage, best model and recent results', () => {
    let s = at('medium');
    s = nextStage(s, { gate: [{ bot: 'search:medium', score: 0.62, asChess: 0.7, asCheckers: 0.54, games: 100, passed: false }, { bot: 'mcts:medium', score: 0.8, asChess: 0.8, asCheckers: 0.8, games: 100, passed: true }] });
    const text = statusMarkdown(s, '2026-12-16T10:00:00Z', ['self-play: 120/2000 games']);
    expect(text).toContain('Rung: **medium**');
    expect(text).toContain('Stage: **teacher**');
    expect(text).toContain('Best model: m2');
    expect(text).toContain('search:medium 62.0%');
    expect(text).toContain('self-play: 120/2000 games');
    expect(text).toContain('STOP');
  });
});

describe('packSources', () => {
  it('trains the teacher round on the depth-4 games, with the depth-3 games as a share', () => {
    expect(packSources('teacher', { main: 'd3', d4: 'd4' }, [], 0.2)).toEqual({ src: ['d4'], mix: [['d3', 0.2]] });
  });

  it('trains the teacher round on the depth-3 games alone when there are no depth-4 games', () => {
    expect(packSources('teacher', { main: 'd3', d4: null }, [], 0.2)).toEqual({ src: ['d3'], mix: [] });
  });

  it('splits the teacher share of a self-play round across both teacher folders', () => {
    expect(packSources('selfplay', { main: 'd3', d4: 'd4' }, ['g1', 'g2'], 0.2)).toEqual({
      src: ['g1', 'g2'], mix: [['d3', 0.1], ['d4', 0.1]],
    });
  });

  it('gives a self-play round the whole teacher share from depth 3 when there are no depth-4 games', () => {
    expect(packSources('selfplay', { main: 'd3', d4: null }, ['g1'], 0.2)).toEqual({ src: ['g1'], mix: [['d3', 0.2]] });
  });

  it('refuses a self-play round with no finished self-play games', () => {
    expect(() => packSources('selfplay', { main: 'd3', d4: 'd4' }, [], 0.2)).toThrow(/self-play/);
  });

  it('refuses to pack for a gate-only round', () => {
    expect(() => packSources('gate-only', { main: 'd3', d4: 'd4' }, ['g1'], 0.2)).toThrow(/gate-only/);
  });
});
