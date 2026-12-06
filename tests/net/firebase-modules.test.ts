import { expect, it } from 'vitest';
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Two installed copies of @firebase/app make getFirestore throw "Service firestore is not available"
// — in tests and in the shipped bundle alike. This failed before the dependency tree was cleaned up.
it('firebase/app, auth and firestore share one Firebase core', () => {
  const app = initializeApp({ projectId: 'demo-x', apiKey: 'demo-key' }, 'module-check');
  expect(() => getFirestore(app)).not.toThrow();
  expect(() => getAuth(app)).not.toThrow();
});
