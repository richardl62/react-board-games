import { MatchState } from '../shared/match-state.js';
import { upsertDocuments } from './firestore.js';

// Saves match states to the online match archive (Firestore - see firestore.rules)
// so that matches can be reviewed later.
//
// Each match is saved as two documents with the same ID: a summary in 'matches',
// and the match state in 'match_states'. This lets the client list matches without
// downloading their (sometimes large) states. The match state is saved as JSON text,
// as Firestore does not support nested arrays.

export interface ArchiveRecord {
  id: string;
  game: string;
  players: (string | null)[];
  archiveVersion: number; // GameControl.stateVersion
  matchState: MatchState;
}

// Insert or update (keyed on id) a match record.
export async function saveMatch(record: ArchiveRecord, updatedAt: Date): Promise<void> {
  await upsertDocuments([
    {
      collection: 'matches',
      id: record.id,
      data: {
        game: record.game,
        players: record.players,
        updated_at: updatedAt,
        archive_version: record.archiveVersion,
      },
    },
    {
      collection: 'match_states',
      id: record.id,
      data: {
        updated_at: updatedAt,
        match_state: JSON.stringify(record.matchState),
      },
    },
  ]);
}
