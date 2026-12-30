import { LEVEL_TIME_MS } from '../bot/registry';
import type { PonderRequest, StopRequest, ThinkReply, ThinkRequest } from '../bot/worker';
import { newGame } from '../engine/board';
import { notate } from '../engine/notation';
import { applyMove } from '../engine/rules';
import type { GameState, Move, Result, RuleVariants, Side } from '../engine/types';
import { optionsWith, withVariants } from '../engine/variants';
import type { GameSource, GameView } from './game-source';
import type { BotKind, BotLevel } from './router';

export interface ComputerOptions {
  bot: BotKind;
  level: BotLevel;
  human: Side;
  /** Chooses the computer's move; defaults to the bot running in a Web Worker. */
  think?: (s: GameState) => Promise<Move>;
  /** The reply never comes sooner than this, so an instant move is still visible as a reply. */
  minThinkMs?: number;
  /** A position to play from instead of the opening; the computer moves first when it is its turn. */
  start?: GameState;
  /** Rule variants the game plays under (default: the standard rules); a start position takes them too. */
  variants?: RuleVariants;
  /** Thinks on the player's time; used only at level hard. Defaults to the game's worker. */
  ponder?: Ponderer;
}

/** Starts and stops the computer thinking on the player's time. */
export interface Ponderer {
  /** Think about `s`, the player to move, until told otherwise. */
  start(s: GameState): void;
  stop(): void;
}

const BOT_LABEL: Record<BotKind, string> = { search: 'Search', mcts: 'Monte Carlo', trained: 'Trained bot' };

const TRAINED_LOADING = 'Loading the trained bot… the first move takes a little longer.';
const LEVEL_LABEL: Record<BotLevel, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const DEFAULT_MIN_THINK_MS = 400;

function other(side: Side): Side {
  if (side === 'chess') {
    return 'checkers';
  }
  return 'chess';
}

/** Shown when the worker cannot load: a deploy replaced its file while this page was open. */
export const OUTDATED_PAGE =
  'The game was updated after this page was opened. Reload the page to play the computer; copy the position first to keep this game.';

/**
 * Why the worker failed. A worker file that will not load fires a bare Event with no message (seen after a deploy
 * removed the old file); an error thrown inside the worker fires an ErrorEvent.
 */
export function describeWorkerError(e: Event): string {
  if (!(e instanceof ErrorEvent)) {
    return OUTDATED_PAGE;
  }
  if (e.message === undefined || e.message === '') {
    return 'The computer stopped unexpectedly.';
  }
  return e.message;
}

function workerThinker(spec: string, timeMs: number): { think: (s: GameState) => Promise<Move>; stop: () => void; ponder: Ponderer } {
  let worker: Worker | null = null;
  let nextId = 1;
  const waiting = new Map<number, { resolve: (m: Move) => void; reject: (e: Error) => void }>();
  const start = (): Worker => {
    if (worker !== null) {
      return worker;
    }
    const w = new Worker(new URL('../bot/worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<ThinkReply>) => {
      const entry = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (entry === undefined) {
        return;
      }
      if (e.data.move !== undefined) {
        entry.resolve(e.data.move);
      } else {
        entry.reject(new Error(e.data.error ?? 'The computer did not answer'));
      }
    };
    w.onerror = (e) => {
      const reason = describeWorkerError(e);
      for (const entry of waiting.values()) {
        entry.reject(new Error(reason));
      }
      waiting.clear();
      // A broken worker is dropped, so the next move tries a fresh one.
      w.terminate();
      if (worker === w) {
        worker = null;
      }
    };
    worker = w;
    return w;
  };
  return {
    think: (state) => new Promise<Move>((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      const request: ThinkRequest = { type: 'think', id, state, spec, timeMs, seed: Math.floor(Math.random() * 2 ** 31) };
      start().postMessage(request);
    }),
    stop: () => {
      worker?.terminate();
      worker = null;
      waiting.clear();
    },
    ponder: {
      start: (state) => {
        const request: PonderRequest = { type: 'ponder', state, spec };
        start().postMessage(request);
      },
      stop: () => {
        const request: StopRequest = { type: 'stop' };
        worker?.postMessage(request);
      },
    },
  };
}

/** A local game against a bot: you play `human`, the computer plays the other side. Works without Firebase. */
export function computerSource(o: ComputerOptions): GameSource {
  const computer = other(o.human);
  let first = newGame(optionsWith('white', o.variants));
  if (o.start !== undefined) {
    first = withVariants(o.start, o.variants);
  }
  const states: GameState[] = [first];
  const moves: Move[] = [];
  const notation: string[] = [];
  let listener: ((v: GameView) => void) | null = null;
  let manualResult: Result | null = null;
  let thinking = false;
  let notice: string | undefined;
  /** Bumped by undo and resign so a reply computed for an abandoned position is dropped. */
  let generation = 0;
  let minThinkMs = DEFAULT_MIN_THINK_MS;
  if (o.minThinkMs !== undefined) {
    minThinkMs = o.minThinkMs;
  }
  let think = o.think;
  let stopWorker = () => {};
  let workerPonder: Ponderer | null = null;
  if (think === undefined) {
    const w = workerThinker(`${o.bot}:${o.level}`, LEVEL_TIME_MS[o.level]);
    think = w.think;
    stopWorker = w.stop;
    workerPonder = w.ponder;
  }
  let ponder: Ponderer | null = null;
  // The trained bot does not ponder (issue #19).
  if (o.level === 'hard' && o.bot !== 'trained') {
    ponder = o.ponder ?? workerPonder;
  }
  /** The trained bot downloads its model on its first move; every other bot is ready at once. */
  let loaded = o.bot !== 'trained';
  const chooseMove = think;
  const computerName = `Computer (${BOT_LABEL[o.bot]}, ${LEVEL_LABEL[o.level]})`;

  const current = () => states[states.length - 1];
  const result = (): Result | null => manualResult ?? current().result;

  const thinkingNote = (): string | undefined => {
    if (thinking && !loaded) {
      return TRAINED_LOADING;
    }
    return undefined;
  };

  const view = (): GameView => {
    const players = { chess: 'You', checkers: 'You' };
    players[computer] = computerName;
    let status: GameView['status'] = 'active';
    if (result() !== null) {
      status = 'finished';
    }
    return {
      state: current(), moves: [...moves], mySides: [o.human], players, status, result: result(), drawOffer: null,
      clock: null, integrityOk: true, gameId: null, isCreator: true, notation: [...notation], thinking,
      canUndo: !thinking && moves.some((m) => m.side === o.human), notice,
      thinkingNote: thinkingNote(),
    };
  };
  const emit = () => listener?.(view());

  const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

  const stopPondering = () => {
    ponder?.stop();
  };

  /** The computer thinks on the player's turn of an unfinished game, while it is not already thinking and the page shows. */
  const ponderIfPlayersTurn = () => {
    if (ponder === null || thinking || result() !== null || current().sideToMove !== o.human || pageHidden()) {
      return;
    }
    ponder.start(current());
  };

  const onVisibility = () => {
    if (pageHidden()) {
      stopPondering();
    } else {
      ponderIfPlayersTurn();
    }
  };

  const play = (m: Move) => {
    const before = current();
    states.push(applyMove(before, m));
    notation.push(notate(before, m));
    moves.push(m);
  };

  const runComputer = async () => {
    const mine = generation;
    while (result() === null && current().sideToMove === computer && mine === generation) {
      stopPondering();
      thinking = true;
      notice = undefined;
      emit();
      try {
        const [m] = await Promise.all([chooseMove(current()), new Promise((r) => setTimeout(r, minThinkMs))]);
        if (mine !== generation) {
          return;
        }
        loaded = true;
        play(m as Move);
      } catch (e) {
        if (mine === generation) {
          thinking = false;
          notice = `The computer couldn't move: ${(e as Error).message}`;
          emit();
        }
        return;
      }
    }
    if (mine === generation) {
      thinking = false;
      emit();
      ponderIfPlayersTurn();
    }
  };

  return {
    mode: 'computer',
    subscribe(cb) {
      listener = cb;
      cb(view());
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibility);
      }
      void runComputer();
      return () => {
        listener = null;
        generation++;
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibility);
        }
        stopPondering();
        stopWorker();
      };
    },
    async submit(move) {
      if (thinking || result() !== null || current().sideToMove !== o.human) {
        return;
      }
      stopPondering();
      play(move);
      emit();
      await runComputer();
    },
    async resign(side) {
      generation++;
      stopPondering();
      thinking = false;
      manualResult = { winner: other(side), reason: 'resign' };
      emit();
    },
    async offerDraw() {},
    async respondDraw() {},
    async claimTimeout() {},
    async undo() {
      if (thinking) {
        return;
      }
      if (manualResult !== null) {
        manualResult = null;
        generation++;
        emit();
        void runComputer();
        return;
      }
      if (!moves.some((m) => m.side === o.human)) {
        return;
      }
      generation++;
      let tookHumanMove = false;
      while (moves.length > 0) {
        const m = moves.pop() as Move;
        states.pop();
        notation.pop();
        if (m.side === o.human) {
          tookHumanMove = true;
        }
        const top = current();
        const prev = states[states.length - 2];
        const turnStart = top.sideToMove === o.human && (prev === undefined || prev.sideToMove !== o.human);
        if (tookHumanMove && turnStart) {
          break;
        }
      }
      notice = undefined;
      emit();
      ponderIfPlayersTurn();
    },
    async join() {},
  };
}
