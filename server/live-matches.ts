import { ActiveMatchState } from '../shared/match-state.js';
import { isMatchOptions, MatchOptions } from '../shared/match-options.js';
import { isCtxData } from '../shared/game-control/ctx.js';
import { sAssert } from '../shared/utils/assert.js';
import { readDocument, upsertDocuments } from './firestore.js';

// Saves live matches to a private Firestore collection, 'live_matches' (see
// firestore.rules), so that they can be restored after a server restart. Unlike the
// match archive, this includes player credentials, so the collection must never be
// publicly readable.
//
// The data is saved as JSON text. This preserves the order of object keys, which
// matters as a restored match must match the original exactly: clients compare
// states as JSON text when checking optimistic updates. (Also, Firestore does not
// support nested arrays.)

export interface SavedPlayer {
  id: string;
  name: string | null;
  credentials: string;
  gameData?: unknown;
  wantsRematch: boolean;
}

// Everything needed to restore a match. (Transient data such as connections is
// not included.)
export interface SavedMatch {
  setupData: unknown;
  matchOptions: MatchOptions;
  activeData: ActiveMatchState;
  players: SavedPlayer[];
  rematchSeed: number | null;
  gameNumber: number;
}

export interface LiveMatchRecord {
  id: string; // Match.matchID
  game: string; // GameControl.name
  stateVersion: number; // GameControl.stateVersion
  data: SavedMatch;
}

// Return the saved record of the given match, or null if there is none.
export async function loadLiveMatch(id: string): Promise<LiveMatchRecord | null> {
  const doc = await readDocument('live_matches', id);
  if (!doc) {
    return null;
  }

  const { game, state_version, data: dataJson } = doc;
  sAssert(typeof game === 'string', `Saved match ${id} has invalid game`);
  sAssert(
    typeof state_version === 'number' && Number.isInteger(state_version),
    `Saved match ${id} has invalid state version`,
  );
  sAssert(typeof dataJson === 'string', `Saved match ${id} has invalid data`);
  const data: unknown = JSON.parse(dataJson);
  sAssert(isSavedMatch(data), `Saved match ${id} has invalid data`);

  return { id, game, stateVersion: state_version, data };
}

// A quick check that the data has the expected structure. (It is written only by
// this server, so a full check is not needed.)
function isSavedMatch(obj: unknown): obj is SavedMatch {
  if (typeof obj !== 'object' || obj === null) return false;

  const candidate = obj as SavedMatch;
  return (
    isMatchOptions(candidate.matchOptions) &&
    typeof candidate.activeData === 'object' &&
    candidate.activeData !== null &&
    isCtxData(candidate.activeData.ctxData) &&
    typeof candidate.activeData.prngState === 'number' &&
    Array.isArray(candidate.players) &&
    candidate.players.every(
      (p) =>
        typeof p.id === 'string' &&
        (p.name === null || typeof p.name === 'string') &&
        typeof p.credentials === 'string' &&
        typeof p.wantsRematch === 'boolean',
    ) &&
    (candidate.rematchSeed === null || typeof candidate.rematchSeed === 'number') &&
    Number.isInteger(candidate.gameNumber)
  );
}

// Insert or update (keyed on id) a live match record.
export async function saveLiveMatch(record: LiveMatchRecord, updatedAt: Date): Promise<void> {
  await upsertDocuments([
    {
      collection: 'live_matches',
      id: record.id,
      data: {
        game: record.game,
        state_version: record.stateVersion,
        updated_at: updatedAt,
        data: JSON.stringify(record.data),
      },
    },
  ]);
}
