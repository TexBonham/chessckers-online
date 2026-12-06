import { describe, expect, it } from 'vitest';
import { newGame } from '../../src/engine/board';
import { notate } from '../../src/engine/notation';
import { applyMove, legalMoves, replay } from '../../src/engine/rules';
import type { Move } from '../../src/engine/types';

function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0x100000000;
  };
}

describe('random playouts', () => {
  it('every offered move can be applied and notated, and replay reproduces the game', () => {
    let pliesPlayed = 0;
    for (let game = 0; game < 12; game++) {
      const rand = rng(1234 + game);
      let s = newGame({ chessColour: game % 2 === 0 ? 'white' : 'black' });
      const played: Move[] = [];
      for (let ply = 0; ply < 160 && !s.result; ply++) {
        const moves = legalMoves(s);
        expect(moves.length).toBeGreaterThan(0);
        const m = moves[Math.floor(rand() * moves.length)];
        expect(typeof notate(s, m)).toBe('string');
        s = applyMove(s, m);
        played.push(m);
        pliesPlayed++;
      }
      expect(replay(s.options, played)).toEqual(s);
    }
    expect(pliesPlayed).toBeGreaterThan(500);
  }, 60_000);
});
