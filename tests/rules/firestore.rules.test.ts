// Runs only against the Firestore emulator: `npm run test:rules` (needs Java; CI runs it on every push).
// The emulator loads firestore.rules from firebase.json and accepts fake sign-ins via mockUserToken.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectFirestoreEmulator, deleteDoc, doc, getDoc, getFirestore, setDoc, updateDoc, writeBatch, type Firestore,
} from 'firebase/firestore';
import { newGameDoc } from '../../src/net/game-logic';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = 'demo-chessckers';
const opts = { chessColour: 'white' as const };
const apps: FirebaseApp[] = [];

function dbAs(uid: string | null): Firestore {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'demo-key' }, `t-${uid}-${apps.length}`);
  apps.push(app);
  const db = getFirestore(app);
  const [h, p] = (host as string).split(':');
  connectFirestoreEmulator(db, h, Number(p), uid === null ? {} : { mockUserToken: uid === 'owner' ? 'owner' : { sub: uid, user_id: uid } });
  return db;
}

const denied = async (p: Promise<unknown>) => {
  await expect(p).rejects.toMatchObject({ code: 'permission-denied' });
};
const allowed = async (p: Promise<unknown>) => {
  await expect(p).resolves.not.toThrow();
};

describe.skipIf(!host)('firestore security rules', () => {
  const admin = () => dbAs('owner');
  const seed = (id: string, data: Record<string, unknown>) => setDoc(doc(admin(), 'games', id), data);
  const waiting = () => newGameDoc({ uid: 'ana', name: 'Ana', seat: 'chess', options: opts, clock: null, nowMs: 1 });
  const active = () => ({ ...waiting(), status: 'active', seats: { chess: { uid: 'ana', name: 'Ana' }, checkers: { uid: 'ben', name: 'Ben' } } });
  const solo = () => newGameDoc({ uid: 'ana', name: 'Ana', seat: 'both', options: opts, clock: null, nowMs: 1 });

  beforeEach(async () => {
    await fetch(`http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  });
  afterAll(async () => {
    await Promise.all(apps.map((a) => deleteApp(a)));
  });

  it('signed-out visitors cannot read games', async () => {
    await seed('g', waiting());
    await denied(getDoc(doc(dbAs(null), 'games', 'g')));
  });

  it('anyone signed in can read a game', async () => {
    await seed('g', waiting());
    await allowed(getDoc(doc(dbAs('zoe'), 'games', 'g')));
  });

  it('a creator may only seat themselves in a fresh game', async () => {
    await allowed(setDoc(doc(dbAs('ana'), 'games', 'a'), waiting()));
    await denied(setDoc(doc(dbAs('zoe'), 'games', 'b'), waiting()));
    await denied(setDoc(doc(dbAs('ana'), 'games', 'c'), { ...waiting(), moveCount: 1 }));
    await allowed(setDoc(doc(dbAs('ana'), 'games', 'd'), solo()));
  });

  it('a game may start from a position, with checkers to move, and its start can never change', async () => {
    const code = 'ck1/10.10.10.10.10.10.10.2(rk)7.4K5.10/x/1/-/-/0/0/-/w/0';
    const fromCode = () => newGameDoc({ uid: 'ana', name: 'Ana', seat: 'both', options: opts, clock: null, nowMs: 1, start: code });
    await allowed(setDoc(doc(dbAs('ana'), 'games', 'p'), fromCode()));
    await denied(setDoc(doc(dbAs('ana'), 'games', 'q'), { ...solo(), sideToMove: 'checkers' }));
    await denied(setDoc(doc(dbAs('ana'), 'games', 'r'), { ...fromCode(), startCode: 'x'.repeat(1001) }));
    await denied(updateDoc(doc(dbAs('ana'), 'games', 'p'), { startCode: 'ck1/other', updatedAtMs: 2 }));
  });

  it('a player may join an empty seat but not a taken one', async () => {
    await seed('g', waiting());
    const seats = { chess: { uid: 'ana', name: 'Ana' }, checkers: { uid: 'ben', name: 'Ben' } };
    await allowed(updateDoc(doc(dbAs('ben'), 'games', 'g'), { seats, status: 'active', updatedAtMs: 2 }));
    const stolen = { chess: { uid: 'zoe', name: 'Zoe' }, checkers: { uid: 'ben', name: 'Ben' } };
    await denied(updateDoc(doc(dbAs('zoe'), 'games', 'g'), { seats: stolen, updatedAtMs: 3 }));
  });

  it('only the player on move may move, and only with the matching move-log entry', async () => {
    await seed('g', active());
    const ana = dbAs('ana');
    const ok = writeBatch(ana);
    ok.update(doc(ana, 'games', 'g'), { moveCount: 1, stateJson: '{}', updatedAtMs: 2 });
    ok.set(doc(ana, 'games', 'g', 'moves', '1'), { n: 1, moveJson: '{}', by: 'ana', atMs: 2 });
    await allowed(ok.commit());

    await seed('h', active());
    const ben = dbAs('ben');
    const wrongSide = writeBatch(ben);
    wrongSide.update(doc(ben, 'games', 'h'), { moveCount: 1, stateJson: '{}', updatedAtMs: 2 });
    wrongSide.set(doc(ben, 'games', 'h', 'moves', '1'), { n: 1, moveJson: '{}', by: 'ben', atMs: 2 });
    await denied(wrongSide.commit());

    await denied(updateDoc(doc(dbAs('ana'), 'games', 'h'), { moveCount: 1, stateJson: '{}', updatedAtMs: 2 }));
    await denied(setDoc(doc(dbAs('zoe'), 'games', 'h', 'moves', '1'), { n: 1, moveJson: '{}', by: 'zoe', atMs: 2 }));
  });

  it('a stranger cannot resign, and a result is final', async () => {
    await seed('g', active());
    const resign = { status: 'finished', result: { winner: 'checkers', reason: 'resign' }, updatedAtMs: 2 };
    await denied(updateDoc(doc(dbAs('zoe'), 'games', 'g'), resign));
    await allowed(updateDoc(doc(dbAs('ana'), 'games', 'g'), resign));
    await denied(updateDoc(doc(dbAs('ben'), 'games', 'g'), { result: { winner: 'chess', reason: 'resign' }, updatedAtMs: 3 }));
  });

  it('a player cannot resign for their opponent', async () => {
    await seed('g', active());
    await denied(updateDoc(doc(dbAs('ana'), 'games', 'g'), { status: 'finished', result: { winner: 'chess', reason: 'resign' }, updatedAtMs: 2 }));
  });

  it('draws need an offer from the other player', async () => {
    await seed('g', active());
    const agree = { status: 'finished', result: { winner: null, reason: 'agreement' }, drawOffer: null, updatedAtMs: 3 };
    await denied(updateDoc(doc(dbAs('ana'), 'games', 'g'), agree));
    await denied(updateDoc(doc(dbAs('ana'), 'games', 'g'), { drawOffer: 'checkers', updatedAtMs: 2 }));
    await allowed(updateDoc(doc(dbAs('ana'), 'games', 'g'), { drawOffer: 'chess', updatedAtMs: 2 }));
    await denied(updateDoc(doc(dbAs('ana'), 'games', 'g'), agree));
    await allowed(updateDoc(doc(dbAs('ben'), 'games', 'g'), agree));
  });

  it('only the creator may delete, and only while waiting', async () => {
    await seed('w', waiting());
    await seed('a', active());
    await denied(deleteDoc(doc(dbAs('ben'), 'games', 'w')));
    await allowed(deleteDoc(doc(dbAs('ana'), 'games', 'w')));
    await denied(deleteDoc(doc(dbAs('ana'), 'games', 'a')));
  });

  it('undo is only for someone holding both seats', async () => {
    await seed('s', { ...solo(), moveCount: 1 });
    await setDoc(doc(admin(), 'games', 's', 'moves', '1'), { n: 1, moveJson: '{}', by: 'ana', atMs: 2 });
    const ana = dbAs('ana');
    const undo = writeBatch(ana);
    undo.update(doc(ana, 'games', 's'), { moveCount: 0, stateJson: '{}', updatedAtMs: 3 });
    undo.delete(doc(ana, 'games', 's', 'moves', '1'));
    await allowed(undo.commit());

    await seed('t', { ...active(), moveCount: 1 });
    await denied(updateDoc(doc(dbAs('ana'), 'games', 't'), { moveCount: 0, stateJson: '{}', updatedAtMs: 3 }));
  });
});
