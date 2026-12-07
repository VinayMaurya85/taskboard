import { WebSocketServer, WebSocket } from 'ws';
import { canEditBoardContent } from '../shared/index.js';
import { Board, User, WorkspaceMember } from '../models/index.js';
import { verifyAccessToken } from '../middleware/auth.js';
import { executeBoardMutation } from '../sync/boardMutationEngine.js';
import { onRealtimeHook } from './accessHooks.js';

export function attachWebSocketServer(httpServer) {
  const wss = new WebSocketServer({ noServer: true });

  // userId -> Set<WebSocket>
  const userSockets = new Map();
  // boardId -> Set<WebSocket>
  const boardRooms = new Map();
  // boardId -> Map<userId, { userId, name, email, count }>
  const boardPresence = new Map();
  // boardId -> Map<`${cardId}:${userId}`, { cardId, userId, userName, field, expiresAt }>
  const boardEditors = new Map();

  function sendJson(ws, data) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  function broadcastBoard(boardId, data) {
    const room = boardRooms.get(String(boardId));
    if (!room) return;
    const raw = JSON.stringify(data);
    for (const client of room) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  }

  function getPresenceSnapshot(boardId) {
    const key = String(boardId);
    const viewersMap = boardPresence.get(key);
    const editorsMap = boardEditors.get(key);
    const now = Date.now();

    const viewers = viewersMap
      ? Array.from(viewersMap.values()).map(({ userId, name, email }) => ({
          userId,
          name,
          email,
        }))
      : [];

    const editors = [];
    if (editorsMap) {
      for (const [k, entry] of editorsMap.entries()) {
        if (entry.expiresAt <= now) {
          editorsMap.delete(k);
        } else {
          editors.push({
            cardId: entry.cardId,
            userId: entry.userId,
            userName: entry.userName,
            field: entry.field,
          });
        }
      }
    }

    return { viewers, editors };
  }

  function broadcastPresence(boardId) {
    const { viewers, editors } = getPresenceSnapshot(boardId);
    broadcastBoard(boardId, {
      type: 'presence.state',
      boardId: String(boardId),
      viewers,
      editors,
    });
  }

  function unsubscribeSocketFromBoard(ws, boardId) {
    const bId = String(boardId);
    const room = boardRooms.get(bId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) boardRooms.delete(bId);
    }

    if (!ws.meta.subscribedBoards.has(bId)) return;
    ws.meta.subscribedBoards.delete(bId);

    const userId = String(ws.meta.user._id);
    const viewersMap = boardPresence.get(bId);
    if (viewersMap && viewersMap.has(userId)) {
      const entry = viewersMap.get(userId);
      entry.count -= 1;
      if (entry.count <= 0) {
        viewersMap.delete(userId);
        // Clear any card editing indicators held by this user
        const editorsMap = boardEditors.get(bId);
        if (editorsMap) {
          for (const [k, ed] of editorsMap.entries()) {
            if (ed.userId === userId) editorsMap.delete(k);
          }
        }
      }
      if (viewersMap.size === 0) boardPresence.delete(bId);
    }

    broadcastPresence(bId);
  }

  function cleanupSocket(ws) {
    if (!ws.meta) return;
    const boardIds = Array.from(ws.meta.subscribedBoards.keys());
    for (const bId of boardIds) {
      unsubscribeSocketFromBoard(ws, bId);
    }

    const userId = String(ws.meta.user._id);
    const set = userSockets.get(userId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) userSockets.delete(userId);
    }
  }

  // Subscribe to domain events & security revocations
  const unsubHooks = [
    onRealtimeHook('boardEvent', ({ boardId, payload }) => {
      broadcastBoard(boardId, payload);
    }),
    onRealtimeHook('notification', ({ userId, notification }) => {
      const sockets = userSockets.get(String(userId));
      if (!sockets) return;
      for (const client of sockets) {
        sendJson(client, { type: 'notification.new', notification });
      }
    }),
    onRealtimeHook('accessRevoked', ({ workspaceId, userId }) => {
      const sockets = userSockets.get(String(userId));
      if (!sockets) return;
      for (const client of Array.from(sockets)) {
        for (const [bId, wsId] of client.meta.subscribedBoards.entries()) {
          if (String(wsId) === String(workspaceId)) {
            unsubscribeSocketFromBoard(client, bId);
          }
        }
        sendJson(client, {
          type: 'workspace.accessRevoked',
          workspaceId: String(workspaceId),
          message: 'Your access to this workspace has been revoked.',
        });
      }
    }),
    onRealtimeHook('roleUpdated', ({ workspaceId, userId, role }) => {
      const sockets = userSockets.get(String(userId));
      if (!sockets) return;
      for (const client of sockets) {
        sendJson(client, {
          type: 'workspace.roleUpdated',
          workspaceId: String(workspaceId),
          role,
        });
      }
    }),
  ];

  // Periodically prune stale editing indicators
  const editorCleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [bId, editorsMap] of boardEditors.entries()) {
      let changed = false;
      for (const [k, entry] of editorsMap.entries()) {
        if (entry.expiresAt <= now) {
          editorsMap.delete(k);
          changed = true;
        }
      }
      if (changed) {
        broadcastPresence(bId);
      }
    }
  }, 5000);
  if (typeof editorCleanupTimer.unref === 'function') editorCleanupTimer.unref();

  httpServer.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      const token = url.searchParams.get('token');
      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const payload = verifyAccessToken(token);
      const user = await User.findById(payload.sub);
      if (!user) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.meta = {
          user,
          subscribedBoards: new Map(), // boardId -> workspaceId
        };
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const userId = String(ws.meta.user._id);
    if (!userSockets.has(userId)) {
      userSockets.set(userId, new Set());
    }
    userSockets.get(userId).add(ws);

    sendJson(ws, {
      type: 'ws.connected',
      userId,
      userName: ws.meta.user.name,
    });

    ws.on('message', async (rawData) => {
      let msg;
      try {
        msg = JSON.parse(String(rawData));
      } catch {
        sendJson(ws, { type: 'error', code: 'INVALID_JSON', message: 'Malformed WebSocket message' });
        return;
      }

      try {
        if (msg.type === 'ping') {
          sendJson(ws, { type: 'pong', ts: Date.now() });
          return;
        }

        if (msg.type === 'board.subscribe') {
          const boardId = String(msg.boardId || '');
          const board = await Board.findById(boardId).select('workspaceId seq archivedAt');
          if (!board) {
            sendJson(ws, { type: 'error', code: 'BOARD_NOT_FOUND', message: 'Board not found' });
            return;
          }

          const member = await WorkspaceMember.findOne({
            workspaceId: board.workspaceId,
            userId: ws.meta.user._id,
          });
          if (!member) {
            sendJson(ws, {
              type: 'error',
              code: 'WORKSPACE_FORBIDDEN',
              message: 'You do not belong to this workspace',
            });
            return;
          }

          const bId = String(board._id);
          if (!boardRooms.has(bId)) boardRooms.set(bId, new Set());
          boardRooms.get(bId).add(ws);

          if (!ws.meta.subscribedBoards.has(bId)) {
            ws.meta.subscribedBoards.set(bId, String(board.workspaceId));
            if (!boardPresence.has(bId)) boardPresence.set(bId, new Map());
            const viewersMap = boardPresence.get(bId);
            const existing = viewersMap.get(userId);
            if (existing) {
              existing.count += 1;
            } else {
              viewersMap.set(userId, {
                userId,
                name: ws.meta.user.name,
                email: ws.meta.user.email,
                count: 1,
              });
            }
          }

          const presence = getPresenceSnapshot(bId);
          sendJson(ws, {
            type: 'board.subscribed',
            boardId: bId,
            seq: board.seq,
            role: member.role,
            ...presence,
          });
          broadcastPresence(bId);
          return;
        }

        if (msg.type === 'board.unsubscribe') {
          unsubscribeSocketFromBoard(ws, msg.boardId);
          return;
        }

        if (msg.type === 'presence.editing') {
          const bId = String(msg.boardId || '');
          if (!ws.meta.subscribedBoards.has(bId)) return;

          const workspaceId = ws.meta.subscribedBoards.get(bId);
          const member = await WorkspaceMember.findOne({
            workspaceId,
            userId: ws.meta.user._id,
          });
          if (!member || !canEditBoardContent(member.role)) return;

          if (!boardEditors.has(bId)) boardEditors.set(bId, new Map());
          const editorsMap = boardEditors.get(bId);
          const key = `${msg.cardId}:${userId}`;

          if (msg.isEditing && msg.cardId) {
            editorsMap.set(key, {
              cardId: String(msg.cardId),
              userId,
              userName: ws.meta.user.name,
              field: msg.field || 'card',
              expiresAt: Date.now() + 12_000,
            });
          } else {
            editorsMap.delete(key);
          }

          broadcastPresence(bId);
          return;
        }

        if (msg.type === 'board.mutate') {
          const { requestId, boardId, clientMutationId, mutationType, payload } = msg;
          const bId = String(boardId || '');

          const board = await Board.findById(bId).select('workspaceId');
          if (!board) {
            sendJson(ws, {
              type: 'mutation.ack',
              requestId,
              clientMutationId,
              ok: false,
              statusCode: 404,
              code: 'BOARD_NOT_FOUND',
              error: 'Board not found',
            });
            return;
          }

          // Re-verify live membership and role from MongoDB on every WS mutation
          const member = await WorkspaceMember.findOne({
            workspaceId: board.workspaceId,
            userId: ws.meta.user._id,
          });
          if (!member) {
            unsubscribeSocketFromBoard(ws, bId);
            sendJson(ws, {
              type: 'mutation.ack',
              requestId,
              clientMutationId,
              ok: false,
              statusCode: 403,
              code: 'WORKSPACE_FORBIDDEN',
              error: 'You are no longer a member of this workspace',
            });
            return;
          }

          const result = await executeBoardMutation({
            boardId: bId,
            user: ws.meta.user,
            role: member.role,
            clientMutationId,
            type: mutationType,
            payload,
          });

          sendJson(ws, {
            type: 'mutation.ack',
            requestId,
            clientMutationId,
            ...result,
          });
          return;
        }

        sendJson(ws, { type: 'error', code: 'UNKNOWN_MESSAGE', message: `Unknown WS event: ${msg.type}` });
      } catch (err) {
        const isCastError = err?.name === 'CastError';
        const statusCode = isCastError ? 400 : err.statusCode || 500;
        const code = isCastError ? 'INVALID_ID' : err.code || 'MUTATION_ERROR';
        const message = isCastError ? 'Invalid resource identifier' : err.message;
        if (msg.type === 'board.mutate') {
          sendJson(ws, {
            type: 'mutation.ack',
            requestId: msg.requestId,
            clientMutationId: msg.clientMutationId,
            ok: false,
            statusCode,
            code,
            error: message || 'Mutation failed',
          });
        } else {
          sendJson(ws, {
            type: 'error',
            code,
            message: message || 'WebSocket request failed',
          });
        }
      }
    });

    ws.on('close', () => {
      cleanupSocket(ws);
    });

    ws.on('error', () => {
      cleanupSocket(ws);
    });
  });

  return {
    wss,
    close() {
      clearInterval(editorCleanupTimer);
      for (const unsub of unsubHooks) unsub();
      wss.close();
    },
  };
}
