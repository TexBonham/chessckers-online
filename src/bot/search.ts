import { isKingAttacked } from '../engine/check';
import { fastApply, fastLegalMoves, fastResult, zobrist } from '../engine/fast';
import { positionKey } from '../engine/rules';
import type { GameState, Move, Result, Side } from '../engine/types';
import { WEIGHTS, evaluate, material } from './evaluate';
import { seeded } from './random';

export interface SearchOptions {
  timeMs: number;
  seed: number;
  maxDepth?: number;
}

export interface SearchResult {
  move: Move;
  /** Deepest fully searched depth, in half-moves. */
  depth: number;
  /** From the side to move's point of view, in evaluation points. */
  score: number;
  nodes: number;
}

const WIN = WEIGHTS.win;
const MATE_ZONE = WIN - 1000;
const INF = WIN * 10;
const QUIESCENCE_DEPTH = 4;
const TT_LIMIT = 400_000;
const DEFAULT_MAX_DEPTH = 64;

const EXACT = 0;
const LOWER = 1;
const UPPER = 2;

interface Entry {
  depth: number;
  score: number;
  flag: number;
  best: number;
}

interface Child {
  index: number;
  move: Move;
  state: GameState;
  capture: boolean;
  order: number;
}

class Timeout extends Error {}

function sign(side: Side): number {
  if (side === 'chess') {
    return 1;
  }
  return -1;
}

function pieces(s: GameState, side: Side): { count: number; kings: number } {
  let count = 0;
  let kings = 0;
  for (const c of s.board) {
    if (c === null || c.side !== side) {
      continue;
    }
    if (c.side === 'chess') {
      count++;
      continue;
    }
    count += c.stack.length;
    for (const p of c.stack) {
      if (p.king) {
        kings++;
      }
    }
  }
  return { count, kings };
}

function other(side: Side): Side {
  if (side === 'chess') {
    return 'checkers';
  }
  return 'chess';
}

function terminalScore(r: Result, side: Side, ply: number): number {
  if (r.winner === null) {
    return 0;
  }
  if (r.winner === side) {
    return WIN - ply;
  }
  return -(WIN - ply);
}

/** Mate scores are stored relative to the node, so a transposition at another ply reads the right distance. */
function toTable(score: number, ply: number): number {
  if (score > MATE_ZONE) {
    return score + ply;
  }
  if (score < -MATE_ZONE) {
    return score - ply;
  }
  return score;
}

function fromTable(score: number, ply: number): number {
  if (score > MATE_ZONE) {
    return score - ply;
  }
  if (score < -MATE_ZONE) {
    return score + ply;
  }
  return score;
}

class Searcher {
  nodes = 0;
  private readonly tt = new Map<string, Entry>();

  constructor(private readonly deadline: number) {}

  private tick(): void {
    this.nodes++;
    if (performance.now() > this.deadline) {
      throw new Timeout();
    }
  }

  /**
   * Children ordered: table move, captures by gain, promotions, checks, then the rest. `timed` is false only
   * at the root, which must always produce a move to return.
   */
  children(s: GameState, legal: Move[], ttBest: number, timed = true): Child[] {
    const mover = s.sideToMove;
    const enemy = pieces(s, other(mover));
    const own = pieces(s, mover);
    const before = sign(mover) * material(s.board);
    const out: Child[] = [];
    for (let i = 0; i < legal.length; i++) {
      if (timed && performance.now() > this.deadline) {
        throw new Timeout();
      }
      const move = legal[i];
      const state = fastApply(s, move);
      const capture = pieces(state, other(mover)).count < enemy.count;
      let order = 0;
      if (i === ttBest) {
        order += 1_000_000;
      }
      if (capture) {
        order += 10_000 + 100 * (sign(mover) * material(state.board) - before);
      }
      if (move.side === 'chess' && move.promotion !== undefined) {
        order += 500;
      }
      if (move.side === 'checkers') {
        if (pieces(state, mover).kings > own.kings) {
          order += 500;
        }
        if (isKingAttacked(state.board)) {
          order += 300;
        }
      }
      out.push({ index: i, move, state, capture, order });
    }
    out.sort((a, b) => b.order - a.order);
    return out;
  }

  /** Score of `child` from the parent mover's side; the side keeps the move between chess's opening pair. */
  private childScore(parent: GameState, child: GameState, depth: number, alpha: number, beta: number, ply: number, quiet: boolean): number {
    if (child.sideToMove === parent.sideToMove) {
      return this.next(child, depth, alpha, beta, ply, quiet);
    }
    return -this.next(child, depth, -beta, -alpha, ply, quiet);
  }

  private next(s: GameState, depth: number, alpha: number, beta: number, ply: number, quiet: boolean): number {
    if (quiet) {
      return this.quiescence(s, alpha, beta, ply, depth);
    }
    return this.negamax(s, depth, alpha, beta, ply);
  }

  negamax(s: GameState, depth: number, alpha: number, beta: number, ply: number): number {
    if (depth <= 0) {
      return this.quiescence(s, alpha, beta, ply, QUIESCENCE_DEPTH);
    }
    this.tick();
    const legal = fastLegalMoves(s);
    const result = fastResult(s, legal);
    if (result !== null) {
      return terminalScore(result, s.sideToMove, ply);
    }
    const key = zobrist(s);
    const entry = this.tt.get(key);
    let ttBest = -1;
    if (entry !== undefined) {
      ttBest = entry.best;
      if (entry.depth >= depth) {
        const score = fromTable(entry.score, ply);
        if (entry.flag === EXACT) {
          return score;
        }
        if (entry.flag === LOWER && score >= beta) {
          return score;
        }
        if (entry.flag === UPPER && score <= alpha) {
          return score;
        }
      }
    }
    const startAlpha = alpha;
    let best = -INF;
    let bestIndex = -1;
    for (const c of this.children(s, legal, ttBest)) {
      const v = this.childScore(s, c.state, depth - 1, alpha, beta, ply + 1, false);
      if (v > best) {
        best = v;
        bestIndex = c.index;
      }
      if (best > alpha) {
        alpha = best;
      }
      if (alpha >= beta) {
        break;
      }
    }
    let flag = EXACT;
    if (best <= startAlpha) {
      flag = UPPER;
    } else if (best >= beta) {
      flag = LOWER;
    }
    if (this.tt.size >= TT_LIMIT) {
      this.tt.clear();
    }
    this.tt.set(key, { depth, score: toTable(best, ply), flag, best: bestIndex });
    return best;
  }

  /**
   * Captures only, so the search never stops mid-exchange. Standing pat is allowed only when a quiet move
   * exists: when every legal move captures (checkers' forcing rule), one of them must be played.
   */
  quiescence(s: GameState, alpha: number, beta: number, ply: number, depth: number): number {
    this.tick();
    const legal = fastLegalMoves(s);
    const result = fastResult(s, legal);
    if (result !== null) {
      return terminalScore(result, s.sideToMove, ply);
    }
    const stand = sign(s.sideToMove) * evaluate(s);
    if (depth <= 0) {
      return stand;
    }
    const kids = this.children(s, legal, -1);
    const captures = kids.filter((c) => c.capture);
    const forced = captures.length === kids.length;
    let best = -INF;
    if (!forced || captures.length === 0) {
      best = stand;
      if (best >= beta) {
        return best;
      }
      if (best > alpha) {
        alpha = best;
      }
    }
    for (const c of captures) {
      const v = this.childScore(s, c.state, depth - 1, alpha, beta, ply + 1, true);
      if (v > best) {
        best = v;
      }
      if (best > alpha) {
        alpha = best;
      }
      if (alpha >= beta) {
        break;
      }
    }
    return best;
  }
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = out[i];
    out[i] = out[j];
    out[j] = t;
  }
  return out;
}

/** True when playing `child` completes a turn into a position already seen twice (threefold repetition). */
function repeatsThirdTime(s: GameState, child: GameState): boolean {
  if (child.sideToMove === s.sideToMove) {
    return false;
  }
  return (s.repetition[positionKey(child)] ?? 0) >= 2;
}

/** Negamax alpha-beta with iterative deepening until `timeMs` runs out; returns the deepest finished answer. */
export function searchMove(s: GameState, o: SearchOptions): SearchResult {
  const start = performance.now();
  const searcher = new Searcher(start + o.timeMs);
  const legal = shuffle(fastLegalMoves(s), seeded(o.seed));
  if (legal.length === 0) {
    throw new Error('No legal moves: the game is over');
  }
  const kids = searcher.children(s, legal, -1, false);
  let best = kids[0];
  let bestScore = sign(s.sideToMove) * evaluate(fastApply(s, best.move));
  let depthDone = 0;
  if (kids.length === 1) {
    return { move: best.move, depth: 0, score: bestScore, nodes: 0 };
  }
  let maxDepth = DEFAULT_MAX_DEPTH;
  if (o.maxDepth !== undefined) {
    maxDepth = o.maxDepth;
  }
  const draws = new Set(kids.filter((c) => repeatsThirdTime(s, c.state)).map((c) => c.index));
  let order = kids;
  for (let depth = 1; depth <= maxDepth; depth++) {
    const scores = new Map<number, number>();
    let alpha = -INF;
    let iterationBest: Child | null = null;
    try {
      for (const c of order) {
        let v = 0;
        if (!draws.has(c.index)) {
          if (c.state.sideToMove === s.sideToMove) {
            v = searcher.negamax(c.state, depth - 1, alpha, INF, 1);
          } else {
            v = -searcher.negamax(c.state, depth - 1, -INF, -alpha, 1);
          }
        }
        scores.set(c.index, v);
        if (iterationBest === null || v > alpha) {
          alpha = v;
          iterationBest = c;
        }
      }
    } catch (e) {
      if (!(e instanceof Timeout)) {
        throw e;
      }
      if (depthDone === 0 && iterationBest !== null) {
        best = iterationBest;
        bestScore = alpha;
      }
      break;
    }
    best = iterationBest as Child;
    bestScore = alpha;
    depthDone = depth;
    order = order.slice().sort((a, b) => (scores.get(b.index) ?? -INF) - (scores.get(a.index) ?? -INF));
    if (Math.abs(bestScore) > MATE_ZONE) {
      break;
    }
  }
  return { move: best.move, depth: depthDone, score: bestScore, nodes: searcher.nodes };
}
