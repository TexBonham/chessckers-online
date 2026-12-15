import {
  collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, runTransaction, setDoc, type Unsubscribe,
} from 'firebase/firestore';
import type { GameOptions, Move, Side } from '../engine/types';
import { ensureSignedIn, getDb } from './firebase';
import {
  afterDrawOffer, afterDrawResponse, afterJoin, afterMove, afterResign, afterTimeout, afterUndo,
  checkExpected, newGameDoc, type ClockSpec, type GameDoc,
} from './game-logic';

const games = () => collection(getDb(), 'games');
const gameRef = (id: string) => doc(getDb(), 'games', id);
const moveRef = (id: string, n: number) => doc(getDb(), 'games', id, 'moves', String(n));

function toDoc(id: string, data: Record<string, unknown>): GameDoc {
  return { ...(data as Omit<GameDoc, 'id'>), id };
}

export function subscribeLobby(cb: (games: GameDoc[]) => void, onError: (e: Error) => void): Unsubscribe {
  const q = query(games(), orderBy('updatedAtMs', 'desc'), limit(100));
  return onSnapshot(q, (snap) => cb(snap.docs.map((d) => toDoc(d.id, d.data()))), onError);
}

/** Calls back with the game and its full move log whenever either changes. */
export function subscribeGame(id: string, cb: (game: GameDoc | null, moves: Move[]) => void, onError: (e: Error) => void): Unsubscribe {
  let game: GameDoc | null | undefined;
  let moves: Move[] | undefined;
  const emit = () => {
    if (game !== undefined && moves !== undefined) {
      cb(game, moves);
    }
  };
  const stopGame = onSnapshot(gameRef(id), (snap) => {
    game = snap.exists() ? toDoc(snap.id, snap.data()) : null;
    emit();
  }, onError);
  const stopMoves = onSnapshot(query(collection(getDb(), 'games', id, 'moves'), orderBy('n')), (snap) => {
    moves = snap.docs.map((d) => JSON.parse(d.data().moveJson as string) as Move);
    emit();
  }, onError);
  return () => {
    stopGame();
    stopMoves();
  };
}

export async function createGame(args: { name: string; seat: Side | 'both'; options: GameOptions; clock: ClockSpec | null; start?: string }): Promise<string> {
  const uid = await ensureSignedIn();
  const ref = doc(games());
  await setDoc(ref, newGameDoc({ uid, name: args.name, seat: args.seat, options: args.options, clock: args.clock, nowMs: Date.now(), start: args.start }));
  return ref.id;
}

async function update(id: string, change: (g: GameDoc, uid: string) => Record<string, unknown>): Promise<void> {
  const uid = await ensureSignedIn();
  await runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(gameRef(id));
    if (!snap.exists()) {
      throw new Error('That game no longer exists');
    }
    tx.update(gameRef(id), change(toDoc(id, snap.data()), uid));
  });
}

export async function joinGame(id: string, seat: Side, name: string): Promise<void> {
  await update(id, (g, uid) => afterJoin(g, seat, { uid, name }, Date.now()));
}

export async function cancelGame(id: string): Promise<void> {
  await deleteDoc(gameRef(id));
}

export async function submitMove(id: string, expectedMoveCount: number, move: Move): Promise<void> {
  const uid = await ensureSignedIn();
  await runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(gameRef(id));
    if (!snap.exists()) {
      throw new Error('That game no longer exists');
    }
    const g = toDoc(id, snap.data());
    checkExpected(g, expectedMoveCount);
    const now = Date.now();
    const change = afterMove(g, move, now);
    const n = expectedMoveCount + 1;
    tx.set(moveRef(id, n), { n, moveJson: JSON.stringify(move), by: uid, atMs: now });
    tx.update(gameRef(id), change);
  });
}

export async function resign(id: string, side: Side): Promise<void> {
  await update(id, (g) => afterResign(g, side, Date.now()));
}

export async function offerDraw(id: string, side: Side): Promise<void> {
  await update(id, (g) => afterDrawOffer(g, side, Date.now()));
}

export async function respondDraw(id: string, accept: boolean): Promise<void> {
  await update(id, (g) => afterDrawResponse(g, accept, Date.now()));
}

export async function claimTimeout(id: string): Promise<void> {
  await update(id, (g) => afterTimeout(g, Date.now()));
}

/** Only for a game where one browser holds both seats. */
export async function undoLast(id: string, moves: Move[]): Promise<void> {
  await runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(gameRef(id));
    if (!snap.exists()) {
      throw new Error('That game no longer exists');
    }
    const g = toDoc(id, snap.data());
    const change = afterUndo(g, moves, Date.now());
    tx.delete(moveRef(id, g.moveCount));
    tx.update(gameRef(id), change);
  });
}
