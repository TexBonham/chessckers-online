import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MatchReport } from '../../src/bot/registry';
import {
  gateArgs, gateVerdict, initialState, mergeReports, nextStage, packSources, readState, rungBots, skipGate, statusMarkdown,
  stopRequested, trainArgs, writeState, type GateResult, type HistoryEntry, type LadderState, type ModelRef,
} from '../../src/train/ladder';

const easyModel: ModelRef = { name: 'm2', onnx: 'm2/model.onnx', pt: 'm2/best.pt' };
const candidate: ModelRef = { name: 'gen-001', onnx: 'gen-001/train/model.onnx', pt: 'gen-001/train/best.pt' };

function gate(results: [string, boolean][]): { gate: GateResult[] } {
  return { gate: results.map(([bot, passed]) => ({ bot, score: 0, asChess: 0, asCheckers: 0, games: 100, passed })) };
}

function at(rung: LadderState['rung'], patch: Partial<LadderState> = {}): LadderState {
  return { ...initialState(rung, easyModel), ...patch };
}

function result(bot: string, score: number, passed: boolean): GateResult {
  return { bot, score, asChess: score, asCheckers: score, games: 100, passed };
}

/** A failed gate scoring `searchScore` against search:<rung> and passing the Monte Carlo bot. */
function scored(rung: LadderState['rung'], searchScore: number): { gate: GateResult[] } {
  return { gate: [result(`search:${rung}`, searchScore, false), result(`mcts:${rung}`, 0.98, true)] };
}

function gateEntry(rung: LadderState['rung'], model: string, searchScore: number): Extract<HistoryEntry, { kind: 'gate' }> {
  return { kind: 'gate', generation: 0, rung, model, passed: false, results: scored(rung, searchScore).gate };
}

/** Generation 3 of `rung`, waiting to gate `candidate`; the best model `m2` scored `bestScore` at its own gate. */
function candidateGate(rung: LadderState['rung'], bestScore: number): LadderState {
  return at(rung, { stage: 'gate', round: 'selfplay', generation: 3, candidate, teacherDone: true, history: [gateEntry(rung, 'm2', bestScore)] });
}

const climb = { keepClimbing: true };

/** A gate passing search:hard with `searchScore`. */
function passing(searchScore: number): { gate: GateResult[] } {
  return { gate: [result('search:hard', searchScore, true), result('mcts:hard', 0.99, true)] };
}

function passedEntry(model: string, searchScore: number): Extract<HistoryEntry, { kind: 'gate' }> {
  return { kind: 'gate', generation: 0, rung: 'hard', model, passed: true, results: passing(searchScore).gate };
}

/** Generation 3 of the Hard rung, waiting to gate `candidate`, with `history` behind it. */
function hardAfterPass(history: HistoryEntry[]): LadderState {
  return at('hard', { stage: 'gate', round: 'selfplay', generation: 3, candidate, teacherDone: true, history });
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
    const first = nextStage(at('medium'), scored('medium', 0.4));
    expect(first).toMatchObject({ stage: 'teacher', round: 'teacher', generation: 1 });
    const packed = nextStage(nextStage(first, {}), {});
    expect(packed).toMatchObject({ stage: 'train', teacherDone: true });
    const trained = nextStage(packed, { candidate });
    expect(trained).toMatchObject({ stage: 'gate', candidate });
    const again = nextStage(trained, scored('medium', 0.3));
    expect(again).toMatchObject({ stage: 'selfplay', round: 'selfplay', generation: 2, best: easyModel });
  });

  it('answers a failed Hard gate with self-play straight away', () => {
    expect(nextStage(at('hard'), gate([['search:hard', false], ['mcts:hard', false]]))).toMatchObject({ stage: 'selfplay', round: 'selfplay' });
  });

  it('runs a self-play round as selfplay, pack, train, then a gate of the candidate', () => {
    let s = at('hard', { stage: 'selfplay', round: 'selfplay', generation: 3 });
    s = nextStage(s, {});
    expect(s.stage).toBe('pack');
    s = nextStage(s, {});
    expect(s.stage).toBe('train');
    s = nextStage(s, { candidate });
    expect(s).toMatchObject({ stage: 'gate', candidate, best: easyModel, generation: 3 });
  });

  it('adopts a candidate that scores higher against the search bot than the best model did', () => {
    const s = nextStage(candidateGate('hard', 0.4), scored('hard', 0.41));
    expect(s).toMatchObject({ stage: 'selfplay', best: candidate, candidate: null, generation: 4 });
    expect(s.history.at(-1)).toMatchObject({
      kind: 'gate', model: 'gen-001', passed: false, adopted: true, best: 'm2', bestScore: 0.4, generation: 3,
    });
  });

  it('keeps the best model when the candidate only ties its search score', () => {
    const s = nextStage(candidateGate('hard', 0.4), scored('hard', 0.4));
    expect(s).toMatchObject({ stage: 'selfplay', best: easyModel, candidate: null, generation: 4 });
    expect(s.history.at(-1)).toMatchObject({ kind: 'gate', model: 'gen-001', adopted: false, best: 'm2', bestScore: 0.4 });
  });

  it('keeps the best model when the candidate scores lower', () => {
    const s = nextStage(candidateGate('medium', 0.435), scored('medium', 0.345));
    expect(s).toMatchObject({ best: easyModel, candidate: null });
  });

  it('judges a candidate on the search bot only, whatever it scores against the Monte Carlo bot', () => {
    const s = nextStage(candidateGate('medium', 0.435), {
      gate: [result('search:medium', 0.42, false), result('mcts:medium', 1, true)],
    });
    expect(s.best).toEqual(easyModel);
  });

  it('compares with the latest gate of the best model on this rung, not other rungs or other models', () => {
    const s = at('medium', {
      stage: 'gate', round: 'selfplay', generation: 5, candidate, teacherDone: true,
      history: [
        gateEntry('easy', 'm2', 0.95),
        gateEntry('medium', 'm2', 0.3),
        gateEntry('medium', 'm2', 0.45),
        gateEntry('medium', 'gen-004', 0.6),
      ],
    });
    expect(nextStage(s, scored('medium', 0.44)).best).toEqual(easyModel);
    expect(nextStage(s, scored('medium', 0.46)).best).toEqual(candidate);
  });

  it('adopts a candidate when the best model has never been gated on this rung', () => {
    const s = at('medium', { stage: 'gate', round: 'selfplay', generation: 2, candidate, teacherDone: true, history: [gateEntry('easy', 'm2', 1)] });
    const next = nextStage(s, scored('medium', 0.1));
    expect(next.best).toEqual(candidate);
    expect(next.history.at(-1)).toMatchObject({ adopted: true, bestScore: null });
  });

  it('moves up a rung with the candidate as the best model when the candidate passes the gate', () => {
    const s = nextStage(candidateGate('medium', 0.435), gate([['search:medium', true], ['mcts:medium', true]]));
    expect(s).toMatchObject({ rung: 'hard', round: 'gate-only', stage: 'gate', best: candidate, candidate: null, generation: 3 });
    expect(s.history.at(-1)).toMatchObject({ kind: 'gate', model: 'gen-001', passed: true, adopted: true });
  });

  it('finishes with the candidate as the best model when a Hard candidate beats search:hard', () => {
    const s = nextStage(candidateGate('hard', 0.6), gate([['search:hard', true], ['mcts:hard', false]]));
    expect(s).toMatchObject({ stage: 'finished', best: candidate, candidate: null });
  });

  it('climbs on with self-play after a pass against search:hard when keepClimbing is set', () => {
    const s = nextStage(at('hard'), gate([['search:hard', true], ['mcts:hard', true]]), climb);
    expect(s).toMatchObject({ rung: 'hard', stage: 'selfplay', round: 'selfplay', generation: 1, best: easyModel });
    expect(s.history.at(-1)).toMatchObject({ kind: 'gate', rung: 'hard', passed: true, model: 'm2' });
  });

  it('adopts a Hard candidate that beats search:hard and climbs on when keepClimbing is set', () => {
    const s = nextStage(candidateGate('hard', 0.6), passing(0.72), climb);
    expect(s).toMatchObject({ rung: 'hard', stage: 'selfplay', best: candidate, candidate: null, generation: 4 });
    expect(s.history.at(-1)).toMatchObject({ model: 'gen-001', passed: true, adopted: true, bestScore: 0.6 });
  });

  it('finishes on a pass against search:hard when keepClimbing is off', () => {
    expect(nextStage(at('hard'), gate([['search:hard', true], ['mcts:hard', true]]), { keepClimbing: false }).stage).toBe('finished');
  });

  it('moves up a rung on a pass below Hard whether or not keepClimbing is set', () => {
    const s = nextStage(at('medium'), gate([['search:medium', true], ['mcts:medium', true]]), climb);
    expect(s).toMatchObject({ rung: 'hard', stage: 'gate', round: 'gate-only' });
  });

  it('once the best model has passed search:hard, adopts a candidate only if it also passes and scores higher', () => {
    const after = hardAfterPass([passedEntry('m2', 0.72)]);
    const higher = nextStage(after, passing(0.75), climb);
    expect(higher).toMatchObject({ stage: 'selfplay', best: candidate, generation: 4 });
    expect(higher.history.at(-1)).toMatchObject({ passed: true, adopted: true, bestScore: 0.72 });
    const lower = nextStage(after, passing(0.71), climb);
    expect(lower).toMatchObject({ stage: 'selfplay', best: easyModel, generation: 4 });
    expect(lower.history.at(-1)).toMatchObject({ passed: true, adopted: false, bestScore: 0.72 });
    expect(nextStage(after, passing(0.72), climb).best).toEqual(easyModel);
    const higherButFailed = nextStage(after, { gate: [result('search:hard', 0.76, false)] }, climb);
    expect(higherButFailed).toMatchObject({ stage: 'selfplay', best: easyModel, generation: 4 });
    expect(higherButFailed.history.at(-1)).toMatchObject({ passed: false, adopted: false });
  });

  it('decides whether the best model has passed from its latest gate on this rung', () => {
    const passedThenFailed = hardAfterPass([passedEntry('m2', 0.72), gateEntry('hard', 'm2', 0.68)]);
    expect(nextStage(passedThenFailed, { gate: [result('search:hard', 0.7, false)] }, climb).best).toEqual(candidate);
    const otherModelPassed = hardAfterPass([gateEntry('hard', 'm2', 0.68), passedEntry('gen-000', 0.72)]);
    expect(nextStage(otherModelPassed, { gate: [result('search:hard', 0.7, false)] }, climb).best).toEqual(candidate);
  });

  it('records every gate in the history', () => {
    const s = nextStage(at('medium'), gate([['search:medium', true], ['mcts:medium', true]]));
    expect(s.history.at(-1)).toMatchObject({ kind: 'gate', rung: 'medium', passed: true, model: 'm2' });
    expect(s.history.at(-1)).not.toHaveProperty('adopted');
  });

  it('stays finished', () => {
    const done = at('hard', { stage: 'finished' });
    expect(nextStage(done, {})).toEqual(done);
  });

  it('refuses an outcome that does not fit the stage', () => {
    expect(() => nextStage(at('medium'), {})).toThrow(/gate/);
    expect(() => nextStage(at('hard', { stage: 'train' }), {})).toThrow(/candidate/);
  });

  it('refuses a candidate gate without a result against the search bot', () => {
    expect(() => nextStage(candidateGate('medium', 0.4), { gate: [result('mcts:medium', 1, true)] })).toThrow(/search:medium/);
  });

  it('refuses a state left in the old match stage', () => {
    const old = at('hard', { stage: 'match' as unknown as LadderState['stage'], candidate });
    expect(() => nextStage(old, {})).toThrow(/match/);
  });
});

describe('rungBots', () => {
  it('names the search and Monte Carlo bots of each level', () => {
    expect(rungBots('easy')).toEqual(['search:easy', 'mcts:easy']);
    expect(rungBots('hard')).toEqual(['search:hard', 'mcts:hard']);
  });
});

describe('skipGate', () => {
  it('skips the Hard Monte Carlo gate when the model did not pass Hard Search', () => {
    expect(skipGate('hard', 'mcts:hard', [result('search:hard', 0.6, false)])).toBe(true);
  });

  it('plays the Hard Monte Carlo gate when the model passed Hard Search', () => {
    expect(skipGate('hard', 'mcts:hard', [result('search:hard', 0.75, true)])).toBe(false);
  });

  it('plays the Hard Monte Carlo gate when there is no Hard Search result yet', () => {
    expect(skipGate('hard', 'mcts:hard', [])).toBe(false);
  });

  it('never skips the Hard Search gate', () => {
    expect(skipGate('hard', 'search:hard', [])).toBe(false);
    expect(skipGate('hard', 'search:hard', [result('search:hard', 0.6, false)])).toBe(false);
    expect(skipGate('hard', 'search:hard', [result('mcts:hard', 0.98, true)])).toBe(false);
  });

  it('gates both bots on Easy and Medium, whatever the search result', () => {
    expect(skipGate('easy', 'mcts:easy', [result('search:easy', 0.6, false)])).toBe(false);
    expect(skipGate('medium', 'mcts:medium', [result('search:medium', 0.6, false)])).toBe(false);
    expect(skipGate('easy', 'search:easy', [])).toBe(false);
    expect(skipGate('medium', 'search:medium', [])).toBe(false);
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

  it('shows whether a candidate was adopted, and old head-to-head matches', () => {
    const s = at('medium', {
      history: [
        { kind: 'match', generation: 1, rung: 'medium', candidate: 'gen-001', best: 'm2', score: 0.54, adopted: false },
        { ...gateEntry('medium', 'gen-002', 0.45), adopted: true, best: 'm2', bestScore: 0.435 },
        { ...gateEntry('medium', 'gen-003', 0.44), adopted: false, best: 'gen-002', bestScore: 0.45 },
        { ...gateEntry('medium', 'gen-004', 0.2), adopted: true, best: 'gen-002', bestScore: null },
      ],
    });
    const text = statusMarkdown(s, '2026-12-17T10:00:00Z', []);
    expect(text).toContain('gen-001 vs m2: 54.0%, kept the best');
    expect(text).toContain('gen-002: not passed. search:medium 45.0%');
    expect(text).toContain('adopted over m2 (43.5% against search:medium)');
    expect(text).toContain('kept gen-002 (45.0% against search:medium)');
    expect(text).toContain('adopted over gen-002 (no gate of it on this rung)');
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

describe('trainArgs', () => {
  const base = {
    data: 'g20/packed', run: 'g20/train', name: 'gen-020', best: { pt: 'g19/best.pt', width: 64, blocks: 6 },
    epochsSelfplay: 12, epochsTeacher: 6, lr: 0.002,
  };

  it('starts a self-play round from the best model when warm starting', () => {
    expect(trainArgs({ ...base, round: 'selfplay', warmStart: true })).toEqual([
      '-m', 'train.train', '--data', 'g20/packed', '--run', 'g20/train', '--init', 'g19/best.pt', '--epochs', '12', '--lr', '0.002',
      '--width', '64', '--blocks', '6', '--name', 'gen-020',
    ]);
  });

  it('trains a self-play round from scratch at the best model\'s size when not warm starting', () => {
    expect(trainArgs({ ...base, round: 'selfplay', warmStart: false })).toEqual([
      '-m', 'train.train', '--data', 'g20/packed', '--run', 'g20/train', '--epochs', '12', '--lr', '0.002',
      '--width', '64', '--blocks', '6', '--name', 'gen-020',
    ]);
  });

  it('gives a warm-started teacher round the teacher epochs', () => {
    expect(trainArgs({ ...base, round: 'teacher', warmStart: true })).toEqual([
      '-m', 'train.train', '--data', 'g20/packed', '--run', 'g20/train', '--init', 'g19/best.pt', '--epochs', '6', '--lr', '0.002',
      '--width', '64', '--blocks', '6', '--name', 'gen-020',
    ]);
  });

  it('gives a teacher round trained from scratch the teacher epochs', () => {
    expect(trainArgs({ ...base, round: 'teacher', warmStart: false })).toEqual([
      '-m', 'train.train', '--data', 'g20/packed', '--run', 'g20/train', '--epochs', '6', '--lr', '0.002',
      '--width', '64', '--blocks', '6', '--name', 'gen-020',
    ]);
  });

  it('refuses to train for a gate-only round', () => {
    expect(() => trainArgs({ ...base, round: 'gate-only', warmStart: true })).toThrow(/gate-only/);
  });
});

describe('gateArgs', () => {
  const base = { onnx: 'g20/model.onnx', sims: 200, games: 100, workers: 8, gateTime: '', maxPlies: 300, hardPonderMs: 3000 };

  function expected(bot: string, time: string): string[] {
    return ['--kind', 'arena', '--games', '100', '--workers', '8', '--a', 'trained:g20/model.onnx:200', '--b', bot, '--time', time,
      '--max', '300', '--seed', '1'];
  }

  it('gates the easy rung at the easy time with no think time', () => {
    expect(gateArgs({ ...base, rung: 'easy', bot: 'search:easy' })).toEqual(expected('search:easy', '300'));
  });

  it('gates the medium rung at the medium time with no think time', () => {
    expect(gateArgs({ ...base, rung: 'medium', bot: 'search:medium' })).toEqual(expected('search:medium', '1000'));
  });

  it('gives a hard gate against search the think time', () => {
    expect(gateArgs({ ...base, rung: 'hard', bot: 'search:hard' })).toEqual([...expected('search:hard', '3000'), '--ponder-ms', '3000']);
  });

  it('gives a hard gate against Monte Carlo the think time too (a bot that does not ponder in the game ignores it)', () => {
    expect(gateArgs({ ...base, rung: 'hard', bot: 'mcts:hard' })).toEqual([...expected('mcts:hard', '3000'), '--ponder-ms', '3000']);
  });

  it('leaves the think time out of a hard gate when it is 0', () => {
    expect(gateArgs({ ...base, rung: 'hard', bot: 'search:hard', hardPonderMs: 0 })).toEqual(expected('search:hard', '3000'));
  });

  it('uses the configured gate time in place of the level time', () => {
    expect(gateArgs({ ...base, rung: 'medium', bot: 'search:medium', gateTime: '50' })).toEqual(expected('search:medium', '50'));
  });
});
