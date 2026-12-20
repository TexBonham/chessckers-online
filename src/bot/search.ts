import { ORTHO, inGrid, sq } from '../engine/board';
import { isChessMoveLegal, isKingAttacked } from '../engine/check';
import { chessPseudoMoves } from '../engine/chess';
import { checkersMoves, traceJump } from '../engine/checkers';
import { fastApply, fastLegalMoves, zobrist } from '../engine/fast';
import { positionKey } from '../engine/rules';
import type { GameState, Move, Result, Side } from '../engine/types';
import { WEIGHTS, evaluate, stackValue } from './evaluate';
import { seeded } from './random';

export interface SearchOptions {
  timeMs: number;
  seed: number;
  maxDepth?: number;
  /** Stop after this many nodes even with time left, so a cut-off search is reproducible (tests, the arena). */
  maxNodes?: number;
  /** A table kept from earlier searches (Hard keeps one per game). Absent: a fresh table for this search. */
  table?: SearchTable;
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

export interface TableEntry {
  depth: number;
  score: number;
  flag: number;
  best: number;
}

/** The transposition table. When full it drops its oldest half, so a long search never loses everything at once. */
export class SearchTable {
  private readonly entries = new Map<string, TableEntry>();

  constructor(readonly limit: number = TT_LIMIT) {}

  get size(): number {
    return this.entries.size;
  }

  get(key: string): TableEntry | undefined {
    return this.entries.get(key);
  }

  set(key: string, e: TableEntry): void {
    if (this.entries.size >= this.limit && !this.entries.has(key)) {
      let drop = Math.floor(this.limit / 2);
      for (const old of this.entries.keys()) {
        if (drop <= 0) {
          break;
        }
        this.entries.delete(old);
        drop--;
      }
    }
    this.entries.set(key, e);
  }

  clear(): void {
    this.entries.clear();
  }
}

interface Child {
  index: number;
  move: Move;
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

/** The value a move captures, read from the move without playing it; -1 when it captures nothing. */
export function captureValue(s: GameState, m: Move): number {
  if (m.side === 'chess') {
    const target = s.board[m.to];
    if (target !== null && target.side === 'checkers') {
      return stackValue(target.stack);
    }
    const mover = s.board[m.from];
    const dp = s.diPassaggio;
    if (dp !== null && m.to === dp.passed && target === null && mover !== null && mover.side === 'chess' && mover.kind === 'P') {
      const victim = s.board[dp.checker];
      if (victim !== null && victim.side === 'checkers') {
        return stackValue(victim.stack);
      }
    }
    return -1;
  }
  if (m.kind === 'jump') {
    let value = 0;
    for (const at of traceJump(s.board, m).captured) {
      const c = s.board[at];
      if (c !== null && c.side === 'chess') {
        value += WEIGHTS.chess[c.kind];
      }
    }
    return value;
  }
  if (m.kind === 'ortho') {
    const [df, dr] = ORTHO[m.dir];
    const f0 = m.from % 10;
    const r0 = Math.floor(m.from / 10);
    let value = -1;
    for (let i = 1; i < m.dist; i++) {
      const f = f0 + i * df;
      const r = r0 + i * dr;
      if (!inGrid(f, r)) {
        continue;
      }
      const c = s.board[sq(f, r)];
      if (c !== null && c.side === 'chess') {
        value = Math.max(value, 0) + WEIGHTS.chess[c.kind];
      }
    }
    return value;
  }
  return -1;
}

/** Moves to try at a node: chess moves pseudo-legal (checked one by one as they are tried), checkers moves legal. */
function nodeMoves(s: GameState): Move[] {
  if (s.sideToMove === 'chess') {
    return chessPseudoMoves(s);
  }
  return checkersMoves(s);
}

/**
 * True when every legal move captures, so the side to move may not stand pat: checkers under the forcing rule, or
 * chess in check with only captures to get out of it. Chess quiet moves are checked for legality one at a time.
 */
export function forcedToCapture(s: GameState, moves: Move[]): boolean {
  let anyCapture = false;
  for (const m of moves) {
    if (captureValue(s, m) >= 0) {
      anyCapture = true;
      continue;
    }
    if (m.side === 'checkers' || isChessMoveLegal(s, m)) {
      return false;
    }
  }
  return anyCapture;
}

function anyLegal(s: GameState, moves: Move[]): boolean {
  if (s.sideToMove === 'checkers') {
    return moves.length > 0;
  }
  return moves.some((m) => m.side === 'chess' && isChessMoveLegal(s, m));
}

class Searcher {
  nodes = 0;
  constructor(
    private readonly deadline: number,
    private readonly maxNodes: number = Infinity,
    private readonly tt: SearchTable = new SearchTable(),
  ) {}

  private tick(): void {
    this.nodes++;
    if (this.nodes > this.maxNodes || performance.now() > this.deadline) {
      throw new Timeout();
    }
  }

  /** Ordered without playing any move: the table's move, captures by value taken, promotions, then the rest. */
  children(s: GameState, moves: Move[], ttBest: number): Child[] {
    const out: Child[] = [];
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      const value = captureValue(s, move);
      let order = 0;
      if (i === ttBest) {
        order += 1_000_000;
      }
      if (value >= 0) {
        order += 10_000 + 100 * value;
      }
      if (move.side === 'chess' && move.promotion !== undefined) {
        order += 500;
      }
      out.push({ index: i, move, capture: value >= 0, order });
    }
    out.sort((a, b) => b.order - a.order);
    return out;
  }

  /** The side to move has no legal move: checkmate or stalemate for chess, a loss for checkers. */
  private noMoves(s: GameState, ply: number): number {
    if (s.sideToMove === 'checkers' || isKingAttacked(s.board)) {
      return -(WIN - ply);
    }
    return 0;
  }

  /** Endings decided before any move is tried (same order as the rules: corners, no moves, fifty moves). */
  private settled(s: GameState, moves: Move[], ply: number): number | null {
    const c = s.corners;
    if (c.a1 && c.h1 && c.a8 && c.h8) {
      return terminalScore({ winner: 'chess', reason: 'four-corners' }, s.sideToMove, ply);
    }
    if (s.sideToMove === 'checkers' && moves.length === 0) {
      return this.noMoves(s, ply);
    }
    if (s.quietTurns >= 100) {
      if (!anyLegal(s, moves)) {
        return this.noMoves(s, ply);
      }
      return 0;
    }
    return null;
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
    const moves = nodeMoves(s);
    const ended = this.settled(s, moves, ply);
    if (ended !== null) {
      return ended;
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
    let tried = 0;
    for (const c of this.children(s, moves, ttBest)) {
      if (c.move.side === 'chess' && !isChessMoveLegal(s, c.move)) {
        continue;
      }
      tried++;
      const v = this.childScore(s, fastApply(s, c.move), depth - 1, alpha, beta, ply + 1, false);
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
    if (tried === 0) {
      return this.noMoves(s, ply);
    }
    let flag = EXACT;
    if (best <= startAlpha) {
      flag = UPPER;
    } else if (best >= beta) {
      flag = LOWER;
    }
    this.tt.set(key, { depth, score: toTable(best, ply), flag, best: bestIndex });
    return best;
  }

  /**
   * Captures only, so the search never stops mid-exchange. Standing pat is allowed only when a quiet move
   * exists: when every move captures (checkers' forcing rule), one of them must be played.
   */
  quiescence(s: GameState, alpha: number, beta: number, ply: number, depth: number): number {
    this.tick();
    const moves = nodeMoves(s);
    const ended = this.settled(s, moves, ply);
    if (ended !== null) {
      return ended;
    }
    if (s.sideToMove === 'chess' && !anyLegal(s, moves)) {
      return this.noMoves(s, ply);
    }
    const stand = sign(s.sideToMove) * evaluate(s);
    if (depth <= 0) {
      return stand;
    }
    const kids = this.children(s, moves, -1);
    const captures = kids.filter((c) => c.capture);
    const forced = forcedToCapture(s, moves);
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
      if (c.move.side === 'chess' && !isChessMoveLegal(s, c.move)) {
        continue;
      }
      const v = this.childScore(s, fastApply(s, c.move), depth - 1, alpha, beta, ply + 1, true);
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
    if (best === -INF) {
      return stand;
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
  let table = o.table;
  if (table === undefined) {
    table = new SearchTable();
  }
  const searcher = new Searcher(start + o.timeMs, o.maxNodes, table);
  const legal = shuffle(fastLegalMoves(s), seeded(o.seed));
  if (legal.length === 0) {
    throw new Error('No legal moves: the game is over');
  }
  const kids = searcher.children(s, legal, -1);
  const states = new Map<number, GameState>();
  for (const c of kids) {
    states.set(c.index, fastApply(s, c.move));
  }
  const stateOf = (c: Child) => states.get(c.index) as GameState;
  let best = kids[0];
  let bestScore = sign(s.sideToMove) * evaluate(stateOf(best));
  let depthDone = 0;
  if (kids.length === 1) {
    return { move: best.move, depth: 0, score: bestScore, nodes: 0 };
  }
  let maxDepth = DEFAULT_MAX_DEPTH;
  if (o.maxDepth !== undefined) {
    maxDepth = o.maxDepth;
  }
  const draws = new Set(kids.filter((c) => repeatsThirdTime(s, stateOf(c))).map((c) => c.index));
  let order = kids;
  for (let depth = 1; depth <= maxDepth; depth++) {
    const scores = new Map<number, number>();
    let alpha = -INF;
    let iterationBest: Child | null = null;
    try {
      for (const c of order) {
        let v = 0;
        if (!draws.has(c.index)) {
          const child = stateOf(c);
          if (child.sideToMove === s.sideToMove) {
            v = searcher.negamax(child, depth - 1, alpha, INF, 1);
          } else {
            v = -searcher.negamax(child, depth - 1, -INF, -alpha, 1);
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
      // Each pass searches the previous best move first, so the best move fully searched in a cut-off pass was
      // compared with it at the deeper level; keeping it is how extra thinking time counts.
      if (iterationBest !== null) {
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
