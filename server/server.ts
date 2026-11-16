// Must be the first import so DICTIONARY_API_KEY, FIREBASE_SERVICE_ACCOUNT etc. (from .env, in
// development) are set on process.env before the modules below read them.
import 'dotenv/config';

import express from 'express';
import path from 'path';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { runLobbyFunction } from './run-lobby-function.js';
import { Matches } from './matches.js';
import { defaultPort } from '../shared/default-port.js';
import { processConnection, processDisconnection } from './process-connection.js';
import { processActionRequest } from './process-action-request.js';
import { lookupDefinition } from './dictionary.js';
import { sAssert } from '../shared/utils/assert.js';

// Used to keep connections alive and to detect dead connections.  A connection
// that does not respond to pings for this interval will be closed.
const HEARTBEAT_INTERVAL = 25 * 1000; // 25 seconds

// Used to check if a connection is idle in the sense of there not being any user requests,
// such as moves.  If the timeout is exceeded the connection will be closed.
const IDLE_TIMEOUT = 60 * 60 * 1000; // 60 minutes

const matches = new Matches();

const app = express();
const PORT = process.env.PORT ?? defaultPort;

app.use(
  cors({
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173'], // Vite default port
  }),
);

const server = app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT} (http://localhost:${PORT}/ if running locally).`);

  if (PORT !== defaultPort) {
    console.warn(
      `(Note that when running on localhost, the port is expected to be ${defaultPort}.)`,
    );
  }
});

const wss = new WebSocketServer({ server });

const isAliveMap = new WeakMap<object, boolean>();

const lastUserRequest = new WeakMap<object, number>();

// Heartbeat runs once every 25s and checks EVERY connected client.
const interval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (isAliveMap.get(ws) === false) {
      return ws.terminate();
    }

    isAliveMap.set(ws, false);
    ws.ping();

    // Check if the connection is idle
    const lastSeen = lastUserRequest.get(ws);
    if (lastSeen !== undefined && Date.now() - lastSeen > IDLE_TIMEOUT) {
      ws.close(1000, 'Idle timeout');
    }
  });
}, HEARTBEAT_INTERVAL);

// Clean up global interval when server closes
wss.on('close', () => clearInterval(interval));

// Resolve __dirname for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Serve static files from the client build (see vite.config.ts). Only the client
// directory is served, so the compiled server code is not publicly readable.
const distPath = path.resolve(__dirname, '../../dist/client');

// Run all the functions provided by the LobbyClient
// The name of the function to run (createMatch, joinMatch etc)
// is provided as a query parameter.
app.get('/lobby', async (req, res) => {
  try {
    const result = await runLobbyFunction(matches, req.query);
    res.send(JSON.stringify(result));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error';
    console.error('Error in /lobby:', message);
    res.status(400).send(`Lobby error: ${message}`);
  }
});

// Look up a word's definition via the Merriam-Webster Collegiate Dictionary API.
// This is proxied through the server (rather than called directly from the
// client) so that the API key is never exposed to players.
app.get('/dictionary', async (req, res) => {
  try {
    const { word } = req.query;
    sAssert(typeof word === 'string', 'word query parameter must be a string');
    const result = await lookupDefinition(word);
    res.send(JSON.stringify(result));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error';
    console.error('Error in /dictionary:', message);
    res.status(400).send(`Dictionary error: ${message}`);
  }
});

app.use(express.static(distPath));

// Fallback - Catch-all for SPA routing
app.use((_req, res) => {
  res.sendFile(path.join(distPath, 'index.html'));
});

wss.on('connection', (ws, req) => {
  isAliveMap.set(ws, true);
  lastUserRequest.set(ws, Date.now());

  ws.on('pong', () => isAliveMap.set(ws, true));

  // Processing the connection can take a while if the match has to be restored (e.g.
  // after a server restart). Messages and disconnection are processed after it, in
  // order. (On reconnection, a client may immediately resend unconfirmed requests.)
  const connected = processConnection(matches, ws, req.url);

  ws.on('message', (message) => {
    lastUserRequest.set(ws, Date.now()); // Update last activity
    void connected.then(() => {
      // eslint-disable-next-line @typescript-eslint/no-base-to-string
      processActionRequest(matches, ws, message.toString());
    });
  });

  ws.on('close', () => {
    void connected.then(() => processDisconnection(matches, ws));
    // WeakMap entries are garbage collected automatically
  });
});

// The longest time to wait, on shutdown, for pending saves. (Heroku allows 30
// seconds between SIGTERM and forcibly stopping the process.)
const SHUTDOWN_SAVE_TIMEOUT = 10 * 1000; // 10 seconds

// Shut down gracefully, e.g. when Heroku restarts the server or a new version is
// deployed. New connections are refused and existing ones are closed with a code that
// tells clients to try to reconnect. Pending saves are then given a chance to complete,
// so that the latest moves are not lost.
function shutdown(signal: string) {
  console.log(`${signal} received: shutting down`);

  for (const ws of wss.clients) {
    ws.close(1012, 'Server restarting'); // 1012: 'Service Restart'
  }
  wss.close();
  server.close();

  const timeout = new Promise((resolve) => setTimeout(resolve, SHUTDOWN_SAVE_TIMEOUT));
  void Promise.race([matches.allSavesCompleted(), timeout]).then(() => {
    console.log('Shutdown complete');
    process.exit(0);
  });
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
