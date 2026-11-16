# Firestore database

The match archive and the saved live matches are stored in Cloud Firestore, in
the Firebase project `react-board-games` (free Spark plan, `(default)` database).
See `.env.example` for the environment variables the server and client need.

The server writes and reads using a service account, which bypasses the security
rules. Browsers, including the static GitHub Pages build, use the public web API
key and are limited by the rules in `firestore.rules` to reading the archive.

## Collections

All documents are keyed on a match ID. Field names are snake_case. Every
document has `created_at` (set by the server when the document is first written)
and `updated_at` (timestamps).

### `matches` - archive summaries (public, read-only)

Written by `server/match-archive.ts`; listed by the past-games page.

| Field             | Type                    | Notes                                 |
| ----------------- | ----------------------- | ------------------------------------- |
| `game`            | string                  | `GameControl.name`                    |
| `players`         | array of string or null | Player names                          |
| `archive_version` | integer                 | `GameControl.stateVersion` when saved |

### `match_states` - archived match states (public, read-only)

Written alongside `matches`, with the same ID. Kept separate so that listing
matches doesn't download their states, which can be a few hundred KB.

| Field         | Type   | Notes                      |
| ------------- | ------ | -------------------------- |
| `match_state` | string | `MatchState`, as JSON text |

### `live_matches` - matches in progress (private)

Written and read by `server/live-matches.ts`, to restore matches after a server
restart. Includes player credentials, so has no browser access.

| Field           | Type    | Notes                                 |
| --------------- | ------- | ------------------------------------- |
| `game`          | string  | `GameControl.name`                    |
| `state_version` | integer | `GameControl.stateVersion` when saved |
| `data`          | string  | `SavedMatch`, as JSON text            |

## Why JSON text?

Match states and live match data are stored as JSON strings rather than
Firestore maps because:

- Firestore does not support arrays nested directly in arrays (e.g. game boards).
- Firestore does not preserve the order of object keys. A restored match must
  match the original exactly, as clients compare states as JSON text when
  checking optimistic updates.

## Limits to be aware of

- A document can be at most 1 MiB. The largest Scrabble states are about 220 KB.
  A save that fails is logged, and does not affect the live match.
- The free plan allows 50,000 reads and 20,000 writes a day. For each move, the server
  writes about three documents, and reads the same three (to check whether each
  already exists, so that `created_at` is set only once).

## Deploying rules and indexes

`firestore.rules` and `firestore.indexes.json` are deployed with:

```bash
npx firebase-tools login   # once
npx firebase-tools deploy --only firestore
```

A new index can take a few minutes to build; until then, queries that need it
fail with "The query requires an index".
