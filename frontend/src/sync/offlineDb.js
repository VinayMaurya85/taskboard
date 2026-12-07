import { openDB } from 'idb';

const DB_NAME = 'syncboard-offline-db';
const DB_VERSION = 1;

let dbPromise = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('snapshots')) {
          db.createObjectStore('snapshots', { keyPath: 'boardId' });
        }
        if (!db.objectStoreNames.contains('outbox')) {
          const store = db.createObjectStore('outbox', {
            keyPath: 'id',
            autoIncrement: true,
          });
          store.createIndex('byBoard', 'boardId');
        }
      },
    });
  }
  return dbPromise;
}

export async function saveBoardSnapshot(boardId, snapshot) {
  const db = await getDb();
  await db.put('snapshots', {
    boardId: String(boardId),
    snapshot,
    savedAt: Date.now(),
  });
}

export async function loadBoardSnapshot(boardId) {
  const db = await getDb();
  const record = await db.get('snapshots', String(boardId));
  return record?.snapshot || null;
}

export async function deleteBoardSnapshot(boardId) {
  const db = await getDb();
  await db.delete('snapshots', String(boardId));
}

export async function enqueueOfflineMutation(entry) {
  const db = await getDb();
  const id = await db.add('outbox', {
    ...entry,
    boardId: String(entry.boardId),
    createdAt: Date.now(),
  });
  return id;
}

export async function getBoardOutbox(boardId) {
  const db = await getDb();
  const items = await db.getAllFromIndex('outbox', 'byBoard', String(boardId));
  return items.sort((a, b) => a.id - b.id);
}

export async function removeOutboxItem(id) {
  const db = await getDb();
  await db.delete('outbox', id);
}

export async function updateOutboxItem(item) {
  const db = await getDb();
  await db.put('outbox', item);
}

export async function clearBoardOfflineData(boardId) {
  const db = await getDb();
  const tx = db.transaction(['snapshots', 'outbox'], 'readwrite');
  await tx.objectStore('snapshots').delete(String(boardId));
  const outboxItems = await tx.objectStore('outbox').index('byBoard').getAll(String(boardId));
  for (const item of outboxItems) {
    await tx.objectStore('outbox').delete(item.id);
  }
  await tx.done;
}

function replaceIdDeep(value, tempId, realId) {
  if (value === tempId) return realId;
  if (Array.isArray(value)) return value.map((v) => replaceIdDeep(v, tempId, realId));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = replaceIdDeep(v, tempId, realId);
    }
    return out;
  }
  return value;
}

export async function remapTempIdInOutbox(boardId, tempId, realId) {
  const items = await getBoardOutbox(boardId);
  for (const item of items) {
    const updatedPayload = replaceIdDeep(item.payload, tempId, realId);
    await updateOutboxItem({ ...item, payload: updatedPayload });
  }
}
