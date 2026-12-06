// Runs only against the Firestore emulator: `npm run test:rules` (needs Java + network access to download it).
import 'firebase/compat/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { newGameDoc } from '../../src/net/game-logic';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const opts = { chessColour: 'white' as const };

describe.skipIf(!host)('firestore security rules', () => {
  let env: RulesTestEnvironment;
  const as = (uid: string) => env.authenticatedContext(uid).firestore();

  beforeAll(async () => {
    const [h, p] = (host as string).split(':');
    env = await initializeTestEnvironment({
      projectId: 'demo-chessckers',
      firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: h, port: Number(p) },
    });
  });
  afterAll(async () => env?.cleanup());
  beforeEach(async () => env.clearFirestore());

  const seed = async (id: string, data: Record<string, unknown>) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('games').doc(id).set(data);
    });
  const waiting = () => newGameDoc({ uid: 'ana', name: 'Ana', seat: 'chess', options: opts, clock: null, nowMs: 1 });
  const active = () => ({ ...waiting(), status: 'active', seats: { chess: { uid: 'ana', name: 'Ana' }, checkers: { uid: 'ben', name: 'Ben' } } });
  const solo = () => newGameDoc({ uid: 'ana', name: 'Ana', seat: 'both', options: opts, clock: null, nowMs: 1 });

  it('signed-out visitors cannot read games', async () => {
    await seed('g', waiting());
    await assertFails(env.unauthenticatedContext().firestore().collection('games').doc('g').get());
  });

  it('anyone signed in can read a game', async () => {
    await seed('g', waiting());
    await assertSucceeds(as('zoe').collection('games').doc('g').get());
  });

  it('a creator may only seat themselves in a fresh game', async () => {
    await assertSucceeds(as('ana').collection('games').doc('a').set(waiting()));
    await assertFails(as('zoe').collection('games').doc('b').set(waiting()));
    await assertFails(as('ana').collection('games').doc('c').set({ ...waiting(), moveCount: 1 }));
  });

  it('a player may join an empty seat but not a taken one', async () => {
    await seed('g', waiting());
    const seats = { chess: { uid: 'ana', name: 'Ana' }, checkers: { uid: 'ben', name: 'Ben' } };
    await assertSucceeds(as('ben').collection('games').doc('g').update({ seats, status: 'active', updatedAtMs: 2 }));
    const stolen = { chess: { uid: 'zoe', name: 'Zoe' }, checkers: { uid: 'ben', name: 'Ben' } };
    await assertFails(as('zoe').collection('games').doc('g').update({ seats: stolen, updatedAtMs: 3 }));
  });

  it('only the player on move may move, and only with the matching move-log entry', async () => {
    await seed('g', active());
    const ok = as('ana').batch();
    ok.update(as('ana').collection('games').doc('g'), { moveCount: 1, stateJson: '{}', updatedAtMs: 2 });
    ok.set(as('ana').collection('games').doc('g').collection('moves').doc('1'), { n: 1, moveJson: '{}', by: 'ana', atMs: 2 });
    await assertSucceeds(ok.commit());

    await seed('h', active());
    const wrongSide = as('ben').batch();
    wrongSide.update(as('ben').collection('games').doc('h'), { moveCount: 1, stateJson: '{}', updatedAtMs: 2 });
    wrongSide.set(as('ben').collection('games').doc('h').collection('moves').doc('1'), { n: 1, moveJson: '{}', by: 'ben', atMs: 2 });
    await assertFails(wrongSide.commit());

    await assertFails(as('ana').collection('games').doc('h').update({ moveCount: 1, stateJson: '{}', updatedAtMs: 2 }));
    await assertFails(as('zoe').collection('games').doc('h').collection('moves').doc('1').set({ n: 1, moveJson: '{}', by: 'zoe', atMs: 2 }));
  });

  it('a stranger cannot resign, and a result is final', async () => {
    await seed('g', active());
    await assertFails(as('zoe').collection('games').doc('g').update({ status: 'finished', result: { winner: 'checkers', reason: 'resign' }, updatedAtMs: 2 }));
    await assertSucceeds(as('ana').collection('games').doc('g').update({ status: 'finished', result: { winner: 'checkers', reason: 'resign' }, updatedAtMs: 2 }));
    await assertFails(as('ben').collection('games').doc('g').update({ result: { winner: 'chess', reason: 'resign' }, updatedAtMs: 3 }));
  });

  it('a player cannot resign for their opponent', async () => {
    await seed('g', active());
    await assertFails(as('ana').collection('games').doc('g').update({ status: 'finished', result: { winner: 'chess', reason: 'resign' }, updatedAtMs: 2 }));
  });

  it('only the creator may delete, and only while waiting', async () => {
    await seed('w', waiting());
    await seed('a', active());
    await assertFails(as('ben').collection('games').doc('w').delete());
    await assertSucceeds(as('ana').collection('games').doc('w').delete());
    await assertFails(as('ana').collection('games').doc('a').delete());
  });

  it('undo is only for someone holding both seats', async () => {
    await seed('s', { ...solo(), moveCount: 1 });
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('games').doc('s').collection('moves').doc('1').set({ n: 1, moveJson: '{}', by: 'ana', atMs: 2 });
    });
    const undo = as('ana').batch();
    undo.update(as('ana').collection('games').doc('s'), { moveCount: 0, stateJson: '{}', updatedAtMs: 3 });
    undo.delete(as('ana').collection('games').doc('s').collection('moves').doc('1'));
    await assertSucceeds(undo.commit());

    await seed('t', { ...active(), moveCount: 1 });
    const cheat = as('ana').batch();
    cheat.update(as('ana').collection('games').doc('t'), { moveCount: 0, stateJson: '{}', updatedAtMs: 3 });
    await assertFails(cheat.commit());
  });
});
