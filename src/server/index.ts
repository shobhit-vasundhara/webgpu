import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { DEFAULT_PORT, ROOM_NAME } from '../shared/constants';
import { RaceRoom } from './room';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const app = express();
app.disable('x-powered-by');
app.get('/health', (_q, r) => { r.json({ ok: true }); });

// In production one process serves both the game files and the sockets.
const client = fileURLToPath(new URL('../client', import.meta.url));
if (existsSync(client)) {
  app.use('/assets', express.static(client + '/assets', { maxAge: '7d' }));
  app.use(express.static(client, { maxAge: 0 }));
}
const http = createServer(app);
const server = new Server({ transport: new WebSocketTransport({ server: http, pingInterval: 4000, pingMaxRetries: 3, maxPayload: 4096, perMessageDeflate: false }), greet: false });
server.define(ROOM_NAME, RaceRoom);
await server.listen(port);
console.log(`Apex Horizon server on http://localhost:${port}`);
