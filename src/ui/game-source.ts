import { newGame } from '../engine/board';
import { notate } from '../engine/notation';
import { applyMove } from '../engine/rules';
import type { GameState, Move, Result, Side } from '../engine/types';
import type { GameDoc } from '../net/game-logic';
import { parseState, seatsOf, startState, verifyReplay } from '../net/game-logic';

export interface ClockView {
  remaining: { chess: number; checkers: number };
  runningSide: Side | null;
  sinceMs: number;
}

/** Everything the game screen draws, whether the game is online or a local practice board. */
export interface GameView {
  state: GameState;
  moves: Move[];
  mySides: Side[];
  players: { chess: string | null; checkers: string | null };
  status: 'waiting' | 'active' | 'finished';
  result: Result | null;
  drawOffer: Side | null;
  clock: ClockView | null;
  integrityOk: boolean;
  gameId: string | null;
  isCreator: boolean;
  /** Notation for each move, in order (Q3). */
  notation: string[];
  /** Against the computer: it is choosing a move, so the board takes no input. */
  thinking?: boolean;
  /** Against the computer, while it thinks: a status to show instead of the usual one, such as a bot still loading. */
  thinkingNote?: string;
  /** Against the computer: there is a move of yours to take back. */
  canUndo?: boolean;
  /** A message to show above the move list, such as the computer failing to move. */
  notice?: string;
}

export interface GameSource {
  mode: 'online' | 'practice' | 'computer';
  subscribe(cb: (view: GameView) => void): () => void;
  submit(move: Move, expectedMoveCount: number): Promise<void>;
  resign(side: Side): Promise<void>;
  offerDraw(side: Side): Promise<void>;
  respondDraw(accept: boolean): Promise<void>;
  claimTimeout(): Promise<void>;
  undo(): Promise<void>;
  join(side: Side): Promise<void>;
}

/** A local board for one person playing both sides, with undo — works without Firebase. */
export function practiceSource(initial?: GameState): GameSource {
  const start = initial ?? newGame({ chessColour: 'white' });
  const states: GameState[] = [start];
  const moves: Move[] = [];
  const notation: string[] = [];
  let listener: ((v: GameView) => void) | null = null;
  let manualResult: Result | null = null;
  const view = (): GameView => {
    const state = states[states.length - 1];
    const result = manualResult ?? state.result;
    return {
      state, moves: [...moves], mySides: ['chess', 'checkers'], players: { chess: 'You', checkers: 'You' },
      status: result ? 'finished' : 'active', result, drawOffer: null, clock: null, integrityOk: true, gameId: null, isCreator: true,
      notation: [...notation],
    };
  };
  const emit = () => listener?.(view());
  return {
    mode: 'practice',
    subscribe(cb) {
      listener = cb;
      cb(view());
      return () => {
        listener = null;
      };
    },
    async submit(move) {
      const before = states[states.length - 1];
      const after = applyMove(before, move);
      notation.push(notate(before, move));
      states.push(after);
      moves.push(move);
      emit();
    },
    async resign(side) {
      manualResult = { winner: side === 'chess' ? 'checkers' : 'chess', reason: 'resign' };
      emit();
    },
    async offerDraw() {
      manualResult = { winner: null, reason: 'agreement' };
      emit();
    },
    async respondDraw() {},
    async claimTimeout() {},
    async undo() {
      if (manualResult) {
        manualResult = null;
      } else if (moves.length > 0) {
        states.pop();
        moves.pop();
        notation.pop();
      }
      emit();
    },
    async join() {},
  };
}

function notationFor(doc: GameDoc, moves: Move[]): string[] {
  const out: string[] = [];
  try {
    let s = startState(doc);
    for (const m of moves) {
      out.push(notate(s, m));
      s = applyMove(s, m);
    }
  } catch {
    // An unverifiable log still shows the moves it could replay; integrityOk flags the rest.
  }
  return out;
}

export function viewFromDoc(doc: GameDoc, moves: Move[], uid: string): GameView {
  const c = doc.clock;
  return {
    state: parseState(doc),
    moves,
    mySides: doc.status === 'finished' ? [] : seatsOf(doc, uid),
    players: { chess: doc.seats.chess?.name ?? null, checkers: doc.seats.checkers?.name ?? null },
    status: doc.status,
    result: doc.result,
    drawOffer: doc.drawOffer,
    clock: c
      ? {
          remaining: c.remainingMs,
          runningSide: doc.status === 'active' && !doc.result && c.turnStartedAtMs !== null ? doc.sideToMove : null,
          sinceMs: c.turnStartedAtMs ?? 0,
        }
      : null,
    integrityOk: verifyReplay(doc, moves),
    gameId: doc.id,
    isCreator: doc.createdBy === uid,
    notation: notationFor(doc, moves),
  };
}
