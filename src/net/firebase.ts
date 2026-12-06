import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, onAuthStateChanged, signInAnonymously, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { firebaseConfig } from './firebase-config';

const useEmulators = import.meta.env.VITE_USE_EMULATORS === '1';

export function isConfigured(): boolean {
  return useEmulators || (firebaseConfig.apiKey !== '' && !firebaseConfig.apiKey.startsWith('PASTE'));
}

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

function init(): { auth: Auth; db: Firestore } {
  if (!isConfigured()) {
    throw new Error('Firebase is not configured');
  }
  if (!app) {
    const config = useEmulators ? { apiKey: 'demo-key', projectId: 'demo-chessckers', authDomain: 'localhost' } : firebaseConfig;
    app = initializeApp(config);
    auth = getAuth(app);
    db = getFirestore(app);
    if (useEmulators) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
    }
  }
  return { auth: auth as Auth, db: db as Firestore };
}

export function getDb(): Firestore {
  return init().db;
}

let signIn: Promise<string> | null = null;

/** Signs this browser in anonymously once and returns its stable uid. */
export function ensureSignedIn(): Promise<string> {
  if (!signIn) {
    const { auth: a } = init();
    signIn = new Promise<string>((resolve, reject) => {
      const stop = onAuthStateChanged(a, (user) => {
        if (user) {
          stop();
          resolve(user.uid);
        }
      }, reject);
      if (!a.currentUser) {
        signInAnonymously(a).catch((e) => {
          stop();
          signIn = null;
          reject(e);
        });
      }
    });
  }
  return signIn;
}
