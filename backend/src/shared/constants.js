export const ROLES = Object.freeze({
  OWNER: 'OWNER',
  ADMIN: 'ADMIN',
  MEMBER: 'MEMBER',
  VIEWER: 'VIEWER',
});

export const ROLE_RANK = Object.freeze({
  VIEWER: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
});

export const ASSIGNABLE_ROLES = [ROLES.ADMIN, ROLES.MEMBER, ROLES.VIEWER];

export function hasMinRole(userRole, requiredRole) {
  if (!userRole || !(userRole in ROLE_RANK) || !(requiredRole in ROLE_RANK)) {
    return false;
  }
  return ROLE_RANK[userRole] >= ROLE_RANK[requiredRole];
}

export function canEditBoardContent(role) {
  return hasMinRole(role, ROLES.MEMBER);
}

export function canManageMembers(role) {
  return hasMinRole(role, ROLES.ADMIN);
}

export function isOwner(role) {
  return role === ROLES.OWNER;
}

export const CONNECTION_STATUS = Object.freeze({
  ONLINE: 'online',
  RECONNECTING: 'reconnecting',
  OFFLINE: 'offline',
  SYNCING: 'syncing',
});

export const ENTITY_TYPES = Object.freeze({
  BOARD: 'BOARD',
  LIST: 'LIST',
  CARD: 'CARD',
  COMMENT: 'COMMENT',
});

export const ACTION_TYPES = Object.freeze({
  CREATED: 'CREATED',
  RENAMED: 'RENAMED',
  EDITED: 'EDITED',
  MOVED: 'MOVED',
  ASSIGNED: 'ASSIGNED',
  UNASSIGNED: 'UNASSIGNED',
  LABELED: 'LABELED',
  UNLABELED: 'UNLABELED',
  CHECKLIST_UPDATED: 'CHECKLIST_UPDATED',
  COMMENTED: 'COMMENTED',
  ARCHIVED: 'ARCHIVED',
  RESTORED: 'RESTORED',
  DELETED: 'DELETED',
  UNDONE: 'UNDONE',
});

export const NOTIFICATION_TYPES = Object.freeze({
  ASSIGNED: 'ASSIGNED',
  MENTIONED: 'MENTIONED',
  DUE_SOON: 'DUE_SOON',
});
