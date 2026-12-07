const queues = new Map();

/**
 * Serializes async work per boardId so simultaneous card moves, field updates,
 * and seq increments execute in deterministic order without race conditions.
 */
export function withBoardLock(boardId, fn) {
  const key = String(boardId);
  const previous = queues.get(key) || Promise.resolve();

  const current = previous
    .catch(() => {})
    .then(() => fn());

  const cleanup = current
    .catch(() => {})
    .finally(() => {
      if (queues.get(key) === cleanup) {
        queues.delete(key);
      }
    });

  queues.set(key, cleanup);
  return current;
}
