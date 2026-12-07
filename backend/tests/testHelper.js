import http from 'node:http';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { attachWebSocketServer } from '../src/realtime/wsServer.js';
import { connectDB, disconnectDB } from '../src/config/db.js';

export async function startTestServer(dbNameSuffix = 'test') {
  const baseUri = process.env.TEST_MONGODB_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
  const url = new URL(baseUri);
  url.pathname = `/taskboard_${dbNameSuffix}`;

  await connectDB(url.toString());

  const app = createApp();
  const server = http.createServer(app);
  const wsControl = attachWebSocketServer(server);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsBaseUrl = `ws://127.0.0.1:${address.port}`;

  return {
    app,
    server,
    baseUrl,
    wsBaseUrl,
    api: request(app),
    async clearDb() {
      const collections = await mongoose.connection.db.collections();
      await Promise.all(collections.map((c) => c.deleteMany({})));
    },
    async close() {
      wsControl.close();
      await new Promise((resolve) => server.close(resolve));
      await disconnectDB();
    },
  };
}

export async function signupUser(api, { name, email, password = 'Password123!' }) {
  const res = await api.post('/api/auth/signup').send({ name, email, password });
  if (res.status !== 201) {
    throw new Error(`Signup failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

export function connectWsClient(wsBaseUrl, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws?token=${encodeURIComponent(token)}`);
    const messages = [];
    const waiters = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(msg)) {
          const { res, timer } = waiters[i];
          clearTimeout(timer);
          waiters.splice(i, 1);
          res(msg);
        }
      }
    });

    ws.once('error', reject);

    const waitFor = (predicate, timeoutMs = 5000) => {
      const found = messages.find(predicate);
      if (found) return Promise.resolve(found);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.res === res);
          if (idx !== -1) waiters.splice(idx, 1);
          rej(new Error('Timed out waiting for WebSocket message'));
        }, timeoutMs);
        waiters.push({ predicate, res, timer });
      });
    };

    const sendMutate = (boardId, mutationType, payload, clientMutationId = null) => {
      const requestId = `req-${Math.random().toString(36).slice(2)}`;
      const ackPromise = waitFor((m) => m.type === 'mutation.ack' && m.requestId === requestId);
      ws.send(
        JSON.stringify({
          type: 'board.mutate',
          requestId,
          boardId,
          clientMutationId,
          mutationType,
          payload,
        })
      );
      return ackPromise;
    };

    waitFor((m) => m.type === 'ws.connected')
      .then(() => resolve({ ws, messages, waitFor, sendMutate }))
      .catch(reject);
  });
}
