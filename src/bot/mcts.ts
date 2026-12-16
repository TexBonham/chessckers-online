import { isKingAttacked } from '../engine/check';
import { fastApply, fastLegalMoves, fastResult, zobrist } from '../engine/fast';
import { movesEqual } from '../engine/rules';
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

/** A network's answer for a position: move probabilities over `moves` (same order) and the side to move's win chance. */
export interface Evaluation {
  priors: number[];
  value: number;
}

export type Evaluator = (s: GameState, moves: Move[]) => Promise<Evaluation>;

export interface AsyncMctsOptions extends Omit<MctsOptions, 'prior' | 'value' | 'playoutDepth'> {
  evaluate: Evaluator;
  /** Dirichlet noise mixed into the root priors (self-play exploration): p = (1 - weight) p + weight · noise. */
  rootNoise?: { alpha: number; weight: number };
}

export interface AsyncMctsResult extends MctsResult {
  /** Every legal move in the position, and how often the search visited each at the root. */
  legal: Move[];
  visits: number[];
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
  /** Priors for `legal` from an evaluator, kept until the node is expanded. */
  priors: number[] | null;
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

  /** PUCT selection when priors come from somewhere (a prior function or an evaluator); plain UCT otherwise. */
  private readonly puct: boolean;

  constructor(
    private readonly rand: () => number,
    private readonly o: MctsOptions,
    puct = false,
  ) {
    this.puct = puct || o.prior !== undefined;
  }

  expand(node: Node): void {
    const state = node.state as GameState;
    let priors: number[] = node.legal.map(() => 1 / node.legal.length);
    if (node.priors !== null) {
      priors = node.priors;
    } else if (this.o.prior !== undefined) {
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
      priors: null,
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
      if (this.puct) {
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
    this.backup(node, forChess);
  }

  /**
   * The synchronous iteration with the evaluator in place of `prior` and `value`: priors come from evaluating a
   * node before it is expanded, and the new child is scored by its evaluated value instead of a playout.
   */
  async iterateAsync(root: Node, evaluate: Evaluator): Promise<void> {
    let node = root;
    while (node.children !== null && node.result === null) {
      node = this.select(node);
      materialise(node);
    }
    let forChess = 0;
    if (node.result !== null) {
      forChess = resultForChess(node.result);
    } else {
      if (node.priors === null) {
        node.priors = (await evaluate(node.state as GameState, node.legal)).priors;
      }
      this.expand(node);
      const child = this.select(node);
      materialise(child);
      node = child;
      if (child.result !== null) {
        forChess = resultForChess(child.result);
      } else {
        const state = child.state as GameState;
        const e = await evaluate(state, child.legal);
        child.priors = e.priors;
        forChess = e.value;
        if (state.sideToMove !== 'chess') {
          forChess = 1 - e.value;
        }
      }
    }
    this.backup(node, forChess);
  }

  private backup(node: Node, forChess: number): void {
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

interface RootPlan {
  legal: Move[];
  /** A move decided without searching: the only one, an immediate win, or the only safe one. */
  decided: Move | null;
  candidates: Move[];
  deadline: number;
}

/** What both searches do first: refuse a finished game, take an immediate win, and drop moves that lose at once. */
function planRoot(s: GameState, timeMs: number): RootPlan {
  const start = performance.now();
  const deadline = start + timeMs;
  // The safety scan below may use half the budget; the tree gets the rest.
  const scanUntil = start + timeMs / 2;
  const legal = fastLegalMoves(s);
  if (legal.length === 0) {
    throw new Error('No legal moves: the game is over');
  }
  if (legal.length === 1) {
    return { legal, decided: legal[0], candidates: legal, deadline };
  }
  const nexts = legal.map((m) => fastApply(s, m));
  const ended: (Result | null)[] = [];
  for (let i = 0; i < legal.length; i++) {
    const r = fastResult(nexts[i], fastLegalMoves(nexts[i]));
    if (r !== null && r.winner === s.sideToMove) {
      return { legal, decided: legal[i], candidates: legal, deadline };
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
  let decided: Move | null = null;
  if (candidates.length === 1) {
    decided = candidates[0];
  }
  return { legal, decided, candidates, deadline };
}

function rootNode(s: GameState, candidates: Move[]): Node {
  return {
    move: null,
    parent: null,
    mover: s.sideToMove,
    state: s,
    legal: candidates,
    result: null,
    children: null,
    prior: 1,
    priors: null,
    visits: 0,
    wins: 0,
  };
}

function mostVisited(root: Node, fallback: Move): Move {
  if (root.children === null) {
    return fallback;
  }
  let best = root.children[0];
  for (const c of root.children) {
    if (c.visits > best.visits || (c.visits === best.visits && c.wins > best.wins)) {
      best = c;
    }
  }
  return best.move as Move;
}

function iterationLimit(o: { maxIterations?: number }): number {
  if (o.maxIterations !== undefined) {
    return o.maxIterations;
  }
  return Infinity;
}

/** UCT (PUCT with a prior) over greedy playouts until `timeMs` runs out; plays the most visited move. */
export function mctsMove(s: GameState, o: MctsOptions): MctsResult {
  const plan = planRoot(s, o.timeMs);
  if (plan.decided !== null) {
    return { move: plan.decided, iterations: 0 };
  }
  const root = rootNode(s, plan.candidates);
  const tree = new Tree(seeded(o.seed), o);
  const limit = iterationLimit(o);
  while (tree.iterations < limit && performance.now() < plan.deadline) {
    tree.iterate(root);
  }
  return { move: mostVisited(root, plan.candidates[0]), iterations: tree.iterations };
}

/** Most visits pondering grows the kept root to: bounds the tree's memory however long the player thinks. */
export const PONDER_VISIT_CAP = 20_000;

/** A Monte Carlo bot that keeps its tree between moves and grows it on the opponent's time (Hard). */
export interface MctsSession {
  move(s: GameState, o: MctsOptions): MctsResult;
  /** Grows the tree for `s`, the opponent to move, for up to `ms` or until the kept root reaches the visit cap. */
  ponder(s: GameState, ms: number): void;
  reset(): void;
  /** Visits the kept tree already has for `s` (0 when it does not reach it). */
  visitsFor(s: GameState): number;
}

/** The kept node for the position with this key: the root, or a materialised child or grandchild of it. */
function findKept(root: Node | null, key: string): Node | null {
  if (root === null) {
    return null;
  }
  if (root.state !== null && zobrist(root.state) === key) {
    return root;
  }
  for (const child of root.children ?? []) {
    if (child.state === null) {
      continue;
    }
    if (zobrist(child.state) === key) {
      return child;
    }
    for (const grand of child.children ?? []) {
      if (grand.state !== null && zobrist(grand.state) === key) {
        return grand;
      }
    }
  }
  return null;
}

/** Makes `node` a root for the real position `s`, letting the rest of the old tree go. */
function detach(node: Node, s: GameState): void {
  node.parent = null;
  node.move = null;
  node.state = s;
}

/** The root may only play the moves planRoot kept; children already grown keep their statistics. */
function restrict(node: Node, candidates: Move[]): void {
  node.legal = candidates;
  if (node.children === null) {
    return;
  }
  const kept = node.children.filter((c) => candidates.some((m) => movesEqual(m, c.move as Move)));
  if (kept.length === 0) {
    node.children = null;
  } else {
    node.children = kept;
  }
}

/** The child reached by `move`, ready to be the next root, or null when the tree never grew it. */
function childFor(node: Node | null, move: Move): Node | null {
  if (node === null || node.children === null) {
    return null;
  }
  const child = node.children.find((c) => c.move !== null && movesEqual(c.move, move));
  if (child === undefined) {
    return null;
  }
  materialise(child);
  if (child.state === null) {
    return null;
  }
  detach(child, child.state);
  return child;
}

export function createMctsSession(o: { visitCap?: number } = {}): MctsSession {
  let visitCap = PONDER_VISIT_CAP;
  if (o.visitCap !== undefined) {
    visitCap = o.visitCap;
  }
  let root: Node | null = null;
  let ponderSeed = 0;
  return {
    move(s, mo) {
      const plan = planRoot(s, mo.timeMs);
      const kept = findKept(root, zobrist(s));
      if (plan.decided !== null) {
        root = childFor(kept, plan.decided);
        return { move: plan.decided, iterations: 0 };
      }
      let start: Node;
      if (kept === null) {
        start = rootNode(s, plan.candidates);
      } else {
        start = kept;
        detach(start, s);
        restrict(start, plan.candidates);
      }
      const tree = new Tree(seeded(mo.seed), mo);
      const limit = iterationLimit(mo);
      while (tree.iterations < limit && performance.now() < plan.deadline) {
        tree.iterate(start);
      }
      const move = mostVisited(start, plan.candidates[0]);
      root = childFor(start, move);
      return { move, iterations: tree.iterations };
    },
    ponder(s, ms) {
      if (s.result !== null) {
        return;
      }
      const legal = fastLegalMoves(s);
      if (legal.length === 0) {
        return;
      }
      const deadline = performance.now() + ms;
      let start = findKept(root, zobrist(s));
      if (start === null) {
        start = rootNode(s, legal);
      } else {
        detach(start, s);
      }
      root = start;
      ponderSeed++;
      const tree = new Tree(seeded(ponderSeed), { timeMs: ms, seed: ponderSeed });
      while (start.visits < visitCap && performance.now() < deadline) {
        tree.iterate(start);
      }
    },
    reset() {
      root = null;
    },
    visitsFor(s) {
      const node = findKept(root, zobrist(s));
      if (node === null) {
        return 0;
      }
      return node.visits;
    },
  };
}

/** Gamma(alpha) for alpha > 0 (Marsaglia and Tsang, with the boost for alpha < 1), from a seeded generator. */
function gamma(rand: () => number, alpha: number): number {
  if (alpha < 1) {
    return gamma(rand, alpha + 1) * Math.pow(Math.max(rand(), 1e-12), 1 / alpha);
  }
  const d = alpha - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x = 0;
    let v = 0;
    do {
      // Box-Muller normal.
      x = Math.sqrt(-2 * Math.log(Math.max(rand(), 1e-12))) * Math.cos(2 * Math.PI * rand());
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (Math.log(Math.max(u, 1e-12)) < 0.5 * x * x + d - d * v + d * Math.log(v)) {
      return d * v;
    }
  }
}

function dirichlet(rand: () => number, alpha: number, n: number): number[] {
  const g = Array.from({ length: n }, () => gamma(rand, alpha));
  const total = g.reduce((a, b) => a + b, 0) || 1;
  return g.map((x) => x / total);
}

/**
 * PUCT search guided by an evaluator (a network): the same root handling and tree as `mctsMove`, with evaluated
 * priors and values in place of the prior function and playouts. Reports root visits for training targets.
 */
export async function mctsMoveAsync(s: GameState, o: AsyncMctsOptions): Promise<AsyncMctsResult> {
  const plan = planRoot(s, o.timeMs);
  const visitsFor = (root: Node | null, decided: Move | null) => plan.legal.map((m) => {
    if (decided !== null) {
      return Number(m === decided);
    }
    const child = root?.children?.find((c) => c.move === m);
    return child?.visits ?? 0;
  });
  if (plan.decided !== null) {
    return { move: plan.decided, iterations: 0, legal: plan.legal, visits: visitsFor(null, plan.decided) };
  }
  const rand = seeded(o.seed);
  const root = rootNode(s, plan.candidates);
  root.priors = (await o.evaluate(s, plan.candidates)).priors;
  if (o.rootNoise !== undefined) {
    const { alpha, weight } = o.rootNoise;
    const noise = dirichlet(seeded(o.seed ^ 0x5eed), alpha, root.legal.length);
    root.priors = root.priors.map((p, i) => (1 - weight) * p + weight * noise[i]);
  }
  const tree = new Tree(rand, o, true);
  const limit = iterationLimit(o);
  while (tree.iterations < limit && performance.now() < plan.deadline) {
    await tree.iterateAsync(root, o.evaluate);
  }
  const move = mostVisited(root, plan.candidates[0]);
  return { move, iterations: tree.iterations, legal: plan.legal, visits: visitsFor(root, null) };
}
