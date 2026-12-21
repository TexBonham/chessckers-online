import { describe, expect, it } from 'vitest';
import { arenaArgs, shardPlan, summarise, type ShardProgress } from '../../src/train/run-status';

function seedsOf(plan: ReturnType<typeof shardPlan>): number[] {
  return plan.flatMap((s) => Array.from({ length: s.games }, (_, i) => s.seed + i));
}

describe('shardPlan', () => {
  it('splits games evenly with the larger shards first', () => {
    const plan = shardPlan(10, 3, 1);
    expect(plan.map((s) => s.games)).toEqual([4, 3, 3]);
    expect(plan.map((s) => s.file)).toEqual(['shard-00.jsonl', 'shard-01.jsonl', 'shard-02.jsonl']);
  });

  it('covers every game seed exactly once, with no seed shared between shards', () => {
    for (const [games, workers] of [[10, 3], [10000, 14], [7, 7], [5, 1], [13, 4]]) {
      const seeds = seedsOf(shardPlan(games, workers, 100));
      expect(seeds).toHaveLength(games);
      expect(new Set(seeds).size).toBe(games);
      expect(Math.min(...seeds)).toBe(100);
      expect(Math.max(...seeds)).toBe(100 + games - 1);
    }
  });

  it('makes no empty shards when there are more workers than games', () => {
    const plan = shardPlan(2, 4, 1);
    expect(plan.map((s) => s.games)).toEqual([1, 1]);
    expect(plan.map((s) => s.seed)).toEqual([1, 2]);
  });

  it('puts everything in one shard for one worker', () => {
    expect(shardPlan(5, 1, 9)).toEqual([{ file: 'shard-00.jsonl', games: 5, seed: 9 }]);
  });

  it('plans nothing for no games', () => {
    expect(shardPlan(0, 4, 1)).toEqual([]);
  });

  it('refuses a worker count below 1 or a fractional game count', () => {
    expect(() => shardPlan(10, 0, 1)).toThrow(/workers/);
    expect(() => shardPlan(2.5, 2, 1)).toThrow(/games/);
    expect(() => shardPlan(-1, 2, 1)).toThrow(/games/);
  });
});

function shard(games: number, done: number, playedThisRun: number): ShardProgress {
  return { games, done, playedThisRun, finished: done === games };
}

describe('summarise', () => {
  const hour = 3_600_000;

  it('gives no rate and no estimate before any game is played', () => {
    const p = summarise([shard(5, 0, 0), shard(5, 0, 0)], 0, hour);
    expect(p).toMatchObject({ games: 10, done: 0, shards: 2, shardsFinished: 0, finished: false });
    expect(p.gamesPerHour).toBeNull();
    expect(p.secondsLeft).toBeNull();
  });

  it('estimates from the games played in this run, not the ones resumed from earlier', () => {
    const p = summarise([shard(10, 6, 2), shard(10, 4, 2)], 0, hour);
    expect(p.done).toBe(10);
    expect(p.gamesPerHour).toBe(4);
    expect(p.secondsLeft).toBe(10 / 4 * 3600);
  });

  it('counts finished shards and finishes when all are done', () => {
    const half = summarise([shard(3, 3, 3), shard(3, 1, 1)], 0, hour);
    expect(half.shardsFinished).toBe(1);
    expect(half.finished).toBe(false);
    const all = summarise([shard(3, 3, 3), shard(3, 3, 3)], 0, hour);
    expect(all).toMatchObject({ done: 6, shardsFinished: 2, finished: true, secondsLeft: 0 });
  });

  it('is finished with nothing to do when there are no shards', () => {
    expect(summarise([], 0, hour)).toMatchObject({ games: 0, done: 0, finished: true });
  });

  it('gives no rate when no time has passed', () => {
    expect(summarise([shard(3, 1, 1)], 5, 5).gamesPerHour).toBeNull();
  });
});

describe('arenaArgs', () => {
  const settings = { a: 'trained:m.onnx:200', b: 'search:hard', seed: 1, time: 3000, max: 300 };
  const plain = [
    'arena.ts', '--a', 'trained:m.onnx:200', '--b', 'search:hard', '--games', '13', '--first', '26', '--seed', '1',
    '--time', '3000', '--max', '300', '--report', 'shard-02.json',
  ];

  it('gives a shard its games, its first game index and the match settings', () => {
    expect(arenaArgs('arena.ts', settings, 13, 26, 'shard-02.json')).toEqual(plain);
  });

  it('passes the think time on when there is one', () => {
    expect(arenaArgs('arena.ts', { ...settings, ponderMs: 3000 }, 13, 26, 'shard-02.json')).toEqual([...plain, '--ponder-ms', '3000']);
  });

  it('leaves the think time out when it is 0', () => {
    expect(arenaArgs('arena.ts', { ...settings, ponderMs: 0 }, 13, 26, 'shard-02.json')).toEqual(plain);
  });
});
