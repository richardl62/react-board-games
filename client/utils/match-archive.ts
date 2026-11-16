import { isMatchState, MatchState } from '@shared/match-state';
import { sAssert } from '@shared/utils/assert';
import { initializeApp } from 'firebase/app';
import {
  and,
  collection,
  doc,
  Firestore,
  getCount,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  or,
  orderBy,
  query,
  QueryCompositeFilterConstraint,
  Timestamp,
  where,
} from 'firebase/firestore/lite';

// Read access to the online match archive (Firestore - see server/match-archive.ts
// and firestore.rules). Matches are saved by the server; the client only reads
// them, which the security rules allow without signing in.

// The number of matches returned by listArchivedMatches.
const listLimit = 50;

export interface ArchivedMatchSummary {
  id: string;
  game: string; // GameControl.name
  players: (string | null)[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ArchivedMatch {
  game: string; // GameControl.name
  updatedAt: Date;
  archiveVersion: number; // GameControl.stateVersion when the match was saved
  matchState: MatchState;
}

// The current state version of a game (i.e. GameControl.stateVersion)
export interface ArchiveGameVersion {
  game: string; // GameControl.name
  version: number;
}

/** The most recently updated archived matches that were saved with the current
 * version of their game, newest first */
export async function listArchivedMatches(
  currentVersions: ArchiveGameVersion[],
): Promise<ArchivedMatchSummary[]> {
  const snapshot = await getDocs(
    query(
      collection(getDb(), 'matches'),
      versionsFilter(currentVersions),
      orderBy('updated_at', 'desc'),
      limit(listLimit),
    ),
  );

  return snapshot.docs.map((matchDoc) => {
    const { game, players, created_at, updated_at } = matchDoc.data();
    sAssert(typeof game === 'string', 'Archived match has invalid game');
    sAssert(isPlayerNames(players), 'Archived match has invalid players');

    return {
      id: matchDoc.id,
      game,
      players,
      createdAt: toDate(created_at),
      updatedAt: toDate(updated_at),
    };
  });
}

/** Count the archived matches that were not saved with the current version of
 * their game (i.e. those that listArchivedMatches never returns). This includes
 * matches of games that are not in 'currentVersions'. */
export async function countOtherVersionMatches(
  currentVersions: ArchiveGameVersion[],
): Promise<number> {
  // Firestore can't count the matches that don't satisfy a filter, so count all
  // matches and subtract those that do.
  const matches = collection(getDb(), 'matches');
  const [all, current] = await Promise.all([
    getCount(matches),
    getCount(query(matches, versionsFilter(currentVersions))),
  ]);
  return all.data().count - current.data().count;
}

export async function fetchArchivedMatch(id: string): Promise<ArchivedMatch> {
  const db = getDb();
  const [summary, state] = await Promise.all([
    getDoc(doc(db, 'matches', id)),
    getDoc(doc(db, 'match_states', id)),
  ]);
  if (!summary.exists()) {
    throw new Error('Saved game not found');
  }
  sAssert(state.exists(), 'Archived match has no match state');

  const { game, updated_at, archive_version } = summary.data();
  sAssert(typeof game === 'string', 'Archived match has invalid game');
  sAssert(
    typeof archive_version === 'number' && Number.isInteger(archive_version),
    'Archived match has invalid archive version',
  );

  const { match_state } = state.data();
  sAssert(typeof match_state === 'string', 'Archived match has invalid match state');
  const matchState: unknown = JSON.parse(match_state);
  sAssert(isMatchState(matchState), 'Archived match has invalid match state');

  return {
    game,
    updatedAt: toDate(updated_at),
    archiveVersion: archive_version,
    matchState,
  };
}

let db: Firestore | null = null;

function getDb(): Firestore {
  if (!db) {
    const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
    const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
    sAssert(
      apiKey && projectId,
      'VITE_FIREBASE_API_KEY and/or VITE_FIREBASE_PROJECT_ID are not set (see .env.example)',
    );
    db = getFirestore(initializeApp({ apiKey, projectId }));
  }
  return db;
}

// Return a filter matching matches that were saved with the given version of
// their game.
function versionsFilter(versions: ArchiveGameVersion[]): QueryCompositeFilterConstraint {
  sAssert(versions.length > 0, 'No archived games');

  return or(
    ...versions.map(({ game, version }) =>
      and(where('game', '==', game), where('archive_version', '==', version)),
    ),
  );
}

function isPlayerNames(obj: unknown): obj is (string | null)[] {
  return Array.isArray(obj) && obj.every((name) => name === null || typeof name === 'string');
}

function toDate(obj: unknown): Date {
  sAssert(obj instanceof Timestamp, 'Archived match has invalid timestamp');
  return obj.toDate();
}
