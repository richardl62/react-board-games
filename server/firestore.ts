import { cert, initializeApp, ServiceAccount } from 'firebase-admin/app';
import { FieldValue, Firestore, getFirestore } from 'firebase-admin/firestore';

// Server access to the Firestore database (see firestore.rules). Uses a service
// account, which bypasses the security rules, so must only be used on the server.

const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT;

export const isFirestoreEnabled = Boolean(serviceAccountJson);
if (!isFirestoreEnabled) {
  // See .env.example for details of how to set this.
  console.warn(
    'FIREBASE_SERVICE_ACCOUNT environment variable is not set. ',
    'Matches will not be archived, or saved so that they survive a server restart.',
  );
}

let db: Firestore | null = null;

function getDb(): Firestore {
  if (!serviceAccountJson) {
    throw new Error('Firestore is not enabled');
  }
  if (!db) {
    const serviceAccount = JSON.parse(serviceAccountJson) as ServiceAccount;
    db = getFirestore(initializeApp({ credential: cert(serviceAccount) }));
  }
  return db;
}

// Return the data of the given document, or null if there is none.
export async function readDocument(
  collection: string,
  id: string,
): Promise<Record<string, unknown> | null> {
  const snapshot = await getDb().collection(collection).doc(id).get();
  return snapshot.data() ?? null;
}

export interface DocumentWrite {
  collection: string;
  id: string;
  data: Record<string, unknown>;
}

// Insert or update the given documents, as a single atomic operation. The
// fields given replace any existing ones with the same name. 'created_at' is set
// when a document is first written.
export async function upsertDocuments(writes: DocumentWrite[]): Promise<void> {
  const db = getDb();
  const refs = writes.map(({ collection, id }) => db.collection(collection).doc(id));

  await db.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(...refs);
    writes.forEach(({ data }, index) => {
      const created = snapshots[index].exists ? {} : { created_at: FieldValue.serverTimestamp() };
      transaction.set(refs[index], { ...data, ...created }, { merge: true });
    });
  });
}
