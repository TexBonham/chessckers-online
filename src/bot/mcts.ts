import { isKingAttacked } from '../engine/check';
import { fastApply, fastLegalMoves, fastResult } from '../engine/fast';
import type { GameState, Move, Result, Side } from '../engine/types';
import { WEIGHTS, evaluate, material } from './evaluate';
import { seeded } from './random';

export interface MctsOptions {
  timeMs: number;
  seed: number;
  /** Half-moves of greedy play before the value estimate (default 12). */
  playoutDepth?: number;
  /** Move probabilities for `moves` (same order). Given: PUCT selection; absent: plain UCT. */
  prior?: (s: GameState, moves: Move[]) => number[];
  /** Probability in [0, 1] that the side to move in `s` wins. Default: logistic(evaluate / 6). */
  value?: (s: GameState) => number;
  /** Stop after this many iterations even with time left (reproducible runs and tests). */
  maxIterations?: number;
}

export interface MctsResult {
  move: Move;
  iterations: number;
}

const EXPLORATION = Math.SQRT2;
const DEFAULT_PLAYOUT_DEPTH = 12;
const VALUE_SCALE = 6;
const PLAYOUT_SLACK = 0.5;

interface Node {
  move: Move | null;
  parent: Node | null;
  /** The side that played `move`; its wins are counted from this side's view. */
  mover: Side;
  state: GameState | null;
  legal: Move[];
  result: Result | null;
  children: Node[] | null;
  prior: number;
  visits: number;
  wins: number;
}

function chessSign(side: Side): number {
  if (side === 'chess') {
    return 1;
  }
  return -1;
}

function logistic(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** Chess's share of a finished game: 1, 0 or ½. */
function resultForChess(r: Result): number {
  if (r.winner === 'chess') {
    return 1;
  }
  if (r.winner === 'checkers') {
    return 0;
  }
  return 0.5;
}

function defaultValue(s: GameState): number {
  return logistic((chessSign(s.sideToMove) * evaluate(s)) / VALUE_SCALE);
}

/** Material and corners only: the playout policy's one-move score, cheap enough for every candidate move. */
function quickScore(s: GameState): number {
  let corners = 0;
  for (const visited of [s.corners.a1, s.corners.h1, s.corners.a8, s.corners.h8]) {
    if (visited) {
      corners++;
    }
  }
  if (corners === 4) {
    return WEIGHTS.win;
  }
  return material(s.board) + WEIGHTS.corners[corners];
}

function materialise(node: Node): void {
  if (node.state !== null || node.parent === null || node.parent.state === null || node.move === null) {
    return;
  }
  node.state = fastApply(node.parent.state, node.move);
  node.legal = fastLegalMoves(node.state);
  node.result = fastResult(node.state, node.legal);
}

class Tree {
  iterations = 0;

  constructor(
    private readonly rand: () => number,
    private readonly o: MctsOptions,
  ) {}

  expand(node: Node): void {
    const state = node.state as GameState;
    let priors: number[] = node.legal.map(() => 1 / node.legal.length);
    if (this.o.prior !== undefined) {
      priors = this.o.prior(state, node.legal);
    }
    const children: Node[] = node.legal.map((move, i) => ({
      move,
      parent: node,
      mover: state.sideToMove,
      state: null,
      legal: [],
      result: null,
      children: null,
      prior: priors[i] ?? 0,
      visits: 0,
      wins: 0,
    }));
    for (let i = children.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      const t = children[i];
      children[i] = children[j];
      children[j] = t;
    }
    node.children = children;
  }

  select(node: Node): Node {
    const children = node.children as Node[];
    let best = children[0];
    let bestScore = -Infinity;
    for (const c of children) {
      let score = 0;
      if (this.o.prior !== undefined) {
        let q = 0;
        if (c.visits > 0) {
          q = c.wins / c.visits;
        }
        score = q + (EXPLORATION * c.prior * Math.sqrt(node.visits)) / (1 + c.visits);
      } else {
        if (c.visits === 0) {
          return c;
        }
        score = c.wins / c.visits + EXPLORATION * Math.sqrt(Math.log(node.visits) / c.visits);
      }
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /** Greedy play on material for up to playoutDepth half-moves; returns chess's estimated share. */
  playout(start: GameState, startLegal: Move[]): number {
    let s = start;
    let legal = startLegal;
    let depth = DEFAULT_PLAYOUT_DEPTH;
    if (this.o.playoutDepth !== undefined) {
      depth = this.o.playoutDepth;
    }
    for (let ply = 0; ply < depth; ply++) {
      const sign = chessSign(s.sideToMove);
      const nexts = legal.map((m) => fastApply(s, m));
      const scores = nexts.map((n) => sign * quickScore(n));
      const top = Math.max(...scores);
      const near = nexts.filter((_, i) => scores[i] >= top - PLAYOUT_SLACK);
      s = near[Math.floor(this.rand() * near.length)];
      legal = fastLegalMoves(s);
      const result = fastResult(s, legal);
      if (result !== null) {
        return resultForChess(result);
      }
    }
    let v = defaultValue(s);
    if (this.o.value !== undefined) {
      v = this.o.value(s);
    }
    if (s.sideToMove === 'chess') {
      return v;
    }
    return 1 - v;
  }

  iterate(root: Node): void {
    let node = root;
    while (node.children !== null && node.result === null) {
      node = this.select(node);
      materialise(node);
    }
    let forChess = 0;
    if (node.result !== null) {
      forChess = resultForChess(node.result);
    } else {
      this.expand(node);
      const child = this.select(node);
      materialise(child);
      node = child;
      if (child.result !== null) {
        forChess = resultForChess(child.result);
      } else {
        forChess = this.playout(child.state as GameState, child.legal);
      }
    }
    for (let n: Node | null = node; n !== null; n = n.parent) {
      n.visits++;
      if (n.mover === 'chess') {
        n.wins += forChess;
      } else {
        n.wins += 1 - forChess;
      }
    }
    this.iterations++;
  }
}

/** Chess can only win next move by its fourth corner or by leaving checkers no move, so few stacks or three corners. */
const FEW_STACKS = 3;

/**
 * Can the side to move in `next` win with its very next move? Checkmate replies are found exactly; chess wins
 * are looked for only when three corners are visited or checkers is down to a few stacks. Past `until` the
 * answer is "not that we found".
 */
function opponentWinsAtOnce(next: GameState, mover: Side, until: number): boolean {
  if (next.sideToMove === mover) {
    return false;
  }
  const replies = fastLegalMoves(next);
  if (next.sideToMove === 'checkers') {
    for (const r of replies) {
      if (performance.now() > until) {
        return false;
      }
      const after = fastApply(next, r);
      if (isKingAttacked(after.board) && fastLegalMoves(after).length === 0) {
        return true;
      }
    }
    return false;
  }
  let stacks = 0;
  for (const c of next.board) {
    if (c !== null && c.side === 'checkers') {
      stacks++;
    }
  }
  const corners = [next.corners.a1, next.corners.h1, next.corners.a8, next.corners.h8].filter(Boolean).length;
  if (stacks > FEW_STACKS && corners < 3) {
    return false;
  }
  for (const r of replies) {
    if (performance.now() > until) {
      return false;
    }
    const after = fastApply(next, r);
    const result = fastResult(after, fastLegalMoves(after));
    if (result !== null && result.winner === 'chess') {
      return true;
    }
  }
  return false;
}

/** UCT (PUCT with a prior) over greedy playouts until `timeMs` runs out; plays the most visited move. */
export function mctsMove(s: GameState, o: MctsOptions): MctsResult {
  const start = performance.now();
  const deadline = start + o.timeMs;
  // The safety scan below may use half the budget; the tree gets the rest.
  const scanUntil = start + o.timeMs / 2;
  const legal = fastLegalMoves(s);
  if (legal.length === 0) {
    throw new Error('No legal moves: the game is over');
  }
  if (legal.length === 1) {
    return { move: legal[0], iterations: 0 };
  }
  const nexts = legal.map((m) => fastApply(s, m));
  const ended: (Result | null)[] = [];
  for (let i = 0; i < legal.length; i++) {
    const r = fastResult(nexts[i], fastLegalMoves(nexts[i]));
    if (r !== null && r.winner === s.sideToMove) {
      return { move: legal[i], iterations: 0 };
    }
    ended.push(r);
  }
  const safe: Move[] = [];
  for (let i = 0; i < legal.length; i++) {
    if (ended[i] === null && !opponentWinsAtOnce(nexts[i], s.sideToMove, scanUntil)) {
      safe.push(legal[i]);
    }
  }
  let candidates = legal;
  if (safe.length > 0) {
    candidates = safe;
  }
  if (candidates.length === 1) {
    return { move: candidates[0], iterations: 0 };
  }
  const root: Node = {
    move: null,
    parent: null,
    mover: s.sideToMove,
    state: s,
    legal: candidates,
    result: null,
    children: null,
    prior: 1,
    visits: 0,
    wins: 0,
  };
  const tree = new Tree(seeded(o.seed), o);
  let limit = Infinity;
  if (o.maxIterations !== undefined) {
    limit = o.maxIterations;
  }
  while (tree.iterations < limit && performance.now() < deadline) {
    tree.iterate(root);
  }
  if (root.children === null) {
    return { move: candidates[0], iterations: tree.iterations };
  }
  let best = root.children[0];
  for (const c of root.children) {
    if (c.visits > best.visits || (c.visits === best.visits && c.wins > best.wins)) {
      best = c;
    }
  }
  return { move: best.move as Move, iterations: tree.iterations };
}
