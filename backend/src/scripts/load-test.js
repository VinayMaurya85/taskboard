import http from 'node:http';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { comparePositions, generateNKeysBetween, ROLES } from '../shared/index.js';
import { createApp } from '../app.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { attachWebSocketServer } from '../realtime/wsServer.js';
import { Board, List, User, Workspace, WorkspaceMember } from '../models/index.js';
import { signAccessToken } from '../middleware/auth.js';
import { getBoardSnapshot } from '../sync/boardSnapshot.js';

const USER_COUNT = 50;
const MUTATIONS_PER_USER = 5;

function applyLocalEvent(state, eventType, data) {
  if (eventType === 'card.created') {
    const cards = state.cards.filter((c) => c.id !== data.card.id);
    cards.push(data.card);
    cards.sort(comparePositions);
    state.cards = cards;
  } else if (eventType === 'card.updated') {
    const exists = state.cards.some((c) => c.id === data.card.id);
    state.cards = (exists
      ? state.cards.map((c) => (c.id === data.card.id ? data.card : c))
      : [...state.cards, data.card]
    ).sort(comparePositions);
  } else if (eventType === 'comment.added') {
    if (!state.comments.some((c) => c.id === data.comment.id)) {
      state.comments.push(data.comment);
    }
  }
}

function canonicalBoardDigest(snapshot) {
  const lists = [...snapshot.lists].sort(comparePositions).map((l) => `${l.id}:${l.position}:${l.title}`);
  const cards = [...snapshot.cards]
    .sort(comparePositions)
    .map((c) => `${c.id}:${c.listId}:${c.position}:${c.title}:${c.description}`);
  return JSON.stringify({
    seq: snapshot.board.seq,
    lists,
    cards,
    commentCount: snapshot.comments.length,
  });
}

async function runLoadTest() {
  const baseUri = process.env.TEST_MONGODB_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
  const dbUrl = new URL(baseUri);
  dbUrl.pathname = '/taskboard_loadtest';

  await connectDB(dbUrl.toString());
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));

  const app = createApp();
  const server = http.createServer(app);
  const wsControl = attachWebSocketServer(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  const passwordHash = await bcrypt.hash('LoadTest123!', 6);
  const users = await User.insertMany(
    Array.from({ length: USER_COUNT }, (_, i) => ({
      name: `LoadUser ${i + 1}`,
      email: `loaduser${i + 1}@example.com`,
      passwordHash,
    }))
  );

  const workspace = await Workspace.create({ name: 'LoadTest WS', ownerId: users[0]._id });
  await WorkspaceMember.insertMany(
    users.map((u, idx) => ({
      workspaceId: workspace._id,
      userId: u._id,
      role: idx === 0 ? ROLES.OWNER : ROLES.MEMBER,
    }))
  );

  const board = await Board.create({
    workspaceId: workspace._id,
    title: '50-User Stress Board',
    seq: 0,
    createdById: users[0]._id,
  });

  const listPositions = generateNKeysBetween(null, null, 3);
  const lists = await List.insertMany([
    { workspaceId: workspace._id, boardId: board._id, title: 'Backlog', position: listPositions[0] },
    { workspaceId: workspace._id, boardId: board._id, title: 'Active', position: listPositions[1] },
    { workspaceId: workspace._id, boardId: board._id, title: 'Review', position: listPositions[2] },
  ]);

  const initialSnapshot = await getBoardSnapshot(board._id);
  const boardId = String(board._id);
  const listIds = lists.map((l) => String(l._id));

  // Connect 50 WebSocket clients simultaneously
  const clients = await Promise.all(
    users.map(async (u) => {
      const token = signAccessToken(u._id);
      const ws = new WebSocket(`${wsBaseUrl}/ws?token=${encodeURIComponent(token)}`);
      const state = structuredClone(initialSnapshot);
      const ackWaiters = new Map();
      let syncing = false;

      const syncSnapshot = async () => {
        if (syncing) return;
        syncing = true;
        try {
          const res = await fetch(`${baseUrl}/api/boards/${boardId}/sync`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          const fresh = await res.json();
          state.board = fresh.board;
          state.lists = fresh.lists;
          state.cards = fresh.cards;
          state.comments = fresh.comments;
        } finally {
          syncing = false;
        }
      };

      await new Promise((resolve, reject) => {
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'ws.connected') {
            ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
          } else if (msg.type === 'board.subscribed') {
            resolve();
          } else if (msg.type === 'board.event' && msg.boardId === boardId) {
            if (msg.seq === state.board.seq + 1) {
              state.board.seq = msg.seq;
              applyLocalEvent(state, msg.eventType, msg.data);
            } else if (msg.seq > state.board.seq + 1) {
              syncSnapshot();
            }
          } else if (msg.type === 'mutation.ack' && ackWaiters.has(msg.requestId)) {
            const cb = ackWaiters.get(msg.requestId);
            ackWaiters.delete(msg.requestId);
            cb(msg);
          }
        });
        ws.once('error', reject);
      });

      const sendMutation = (mutationType, payload) =>
        new Promise((resolve) => {
          const requestId = `req-${crypto.randomUUID()}`;
          ackWaiters.set(requestId, resolve);
          ws.send(
            JSON.stringify({
              type: 'board.mutate',
              requestId,
              boardId,
              clientMutationId: `load-${crypto.randomUUID()}`,
              mutationType,
              payload,
            })
          );
        });

      return { userId: String(u._id), token, ws, state, sendMutation, syncSnapshot };
    })
  );

  const startedAt = Date.now();
  let totalSuccess = 0;
  let totalErrors = 0;

  // All 50 users perform 5 concurrent operations each (250 total concurrent mutations)
  await Promise.all(
    clients.map(async (client, idx) => {
      // 1. Create a card
      const createAck = await client.sendMutation('card.create', {
        listId: listIds[idx % listIds.length],
        title: `Task from User ${idx + 1}`,
      });
      if (createAck.ok) totalSuccess += 1;
      else totalErrors += 1;
      const myCardId = createAck.data?.card?.id;

      // 2. Edit description
      const descAck = await client.sendMutation('card.updateField', {
        cardId: myCardId,
        field: 'description',
        value: `Concurrent description by User ${idx + 1}`,
      });
      if (descAck.ok) totalSuccess += 1;
      else totalErrors += 1;

      // 3. Move card to next list
      const moveAck1 = await client.sendMutation('card.move', {
        cardId: myCardId,
        targetListId: listIds[(idx + 1) % listIds.length],
        fallbackIndex: idx % 3,
      });
      if (moveAck1.ok) totalSuccess += 1;
      else totalErrors += 1;

      // 4. Reorder card inside same list
      const moveAck2 = await client.sendMutation('card.move', {
        cardId: myCardId,
        targetListId: listIds[(idx + 1) % listIds.length],
        fallbackIndex: 0,
      });
      if (moveAck2.ok) totalSuccess += 1;
      else totalErrors += 1;

      // 5. Add a comment
      const commentAck = await client.sendMutation('comment.add', {
        cardId: myCardId,
        body: `Load comment from User ${idx + 1}`,
      });
      if (commentAck.ok) totalSuccess += 1;
      else totalErrors += 1;
    })
  );

  const expectedSeq = USER_COUNT * MUTATIONS_PER_USER;

  // Wait briefly for final WebSocket broadcasts to arrive on all 50 clients
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (clients.every((c) => c.state.board.seq === expectedSeq)) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  // Catch up any client that still had an in-flight sync
  await Promise.all(
    clients.map(async (c) => {
      if (c.state.board.seq !== expectedSeq) {
        await c.syncSnapshot();
      }
    })
  );

  const elapsedMs = Date.now() - startedAt;
  const serverSnap = await getBoardSnapshot(board._id);
  const serverDigest = canonicalBoardDigest(serverSnap);

  let matchingClients = 0;
  for (const c of clients) {
    if (canonicalBoardDigest(c.state) === serverDigest) {
      matchingClients += 1;
    }
    c.ws.close();
  }

  console.log('\n=== 50-USER CONCURRENT LOAD TEST RESULTS ===');
  console.log(`Concurrent WebSocket users : ${USER_COUNT}`);
  console.log(`Total mutations executed   : ${expectedSeq}`);
  console.log(`Succeeded / Errors         : ${totalSuccess} / ${totalErrors}`);
  console.log(`Elapsed time               : ${elapsedMs} ms`);
  console.log(`Throughput                 : ${((expectedSeq / elapsedMs) * 1000).toFixed(1)} mutations/sec`);
  console.log(`Final board seq            : ${serverSnap.board.seq}`);
  console.log(`Total cards on board       : ${serverSnap.cards.length}`);
  console.log(`Total comments on board    : ${serverSnap.comments.length}`);
  console.log(`Clients with identical DB state: ${matchingClients}/${USER_COUNT}`);

  wsControl.close();
  await new Promise((resolve) => server.close(resolve));
  await disconnectDB();

  if (totalErrors > 0 || matchingClients !== USER_COUNT || serverSnap.board.seq !== expectedSeq) {
    console.error('LOAD TEST FAILED: Board states diverged or mutations failed.');
    process.exit(1);
  }
  console.log('PASS: All 50 clients converged to 100% identical board state & card order.\n');
}

runLoadTest().catch((err) => {
  console.error('[LoadTest] Fatal error:', err);
  process.exit(1);
});
