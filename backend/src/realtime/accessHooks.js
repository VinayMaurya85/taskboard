const listeners = {
  accessRevoked: new Set(),
  roleUpdated: new Set(),
  boardEvent: new Set(),
  notification: new Set(),
};

export function onRealtimeHook(event, handler) {
  listeners[event]?.add(handler);
  return () => listeners[event]?.delete(handler);
}

export function emitAccessRevoked(workspaceId, userId) {
  for (const fn of listeners.accessRevoked) {
    fn({ workspaceId: String(workspaceId), userId: String(userId) });
  }
}

export function emitRoleUpdated(workspaceId, userId, role) {
  for (const fn of listeners.roleUpdated) {
    fn({ workspaceId: String(workspaceId), userId: String(userId), role });
  }
}

export function emitBoardEvent(boardId, payload) {
  for (const fn of listeners.boardEvent) {
    fn({ boardId: String(boardId), payload });
  }
}

export function emitUserNotification(userId, notification) {
  for (const fn of listeners.notification) {
    fn({ userId: String(userId), notification });
  }
}
