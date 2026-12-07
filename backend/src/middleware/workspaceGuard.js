import { hasMinRole, ROLES } from '../shared/index.js';
import { Board, Card, List, WorkspaceMember } from '../models/index.js';
import { AppError, assertValidObjectId, asyncHandler } from '../utils/errors.js';

export async function resolveWorkspaceMembership(workspaceId, userId) {
  return WorkspaceMember.findOne({ workspaceId, userId });
}

export async function assertWorkspaceRole(workspaceId, userId, minRole = ROLES.VIEWER) {
  const member = await resolveWorkspaceMembership(workspaceId, userId);
  if (!member) {
    throw new AppError(403, 'You do not have access to this workspace', 'WORKSPACE_FORBIDDEN');
  }
  if (!hasMinRole(member.role, minRole)) {
    throw new AppError(
      403,
      `Insufficient permissions: requires ${minRole} role or higher`,
      'INSUFFICIENT_ROLE'
    );
  }
  return member;
}

export function requireWorkspaceRole(minRole = ROLES.VIEWER, source = 'workspaceParam') {
  return asyncHandler(async (req, _res, next) => {
    let workspaceId = null;

    if (source === 'workspaceParam') {
      workspaceId = assertValidObjectId(req.params.workspaceId, 'workspace ID');
    } else if (source === 'boardParam') {
      const boardId = assertValidObjectId(req.params.boardId, 'board ID');
      const board = await Board.findById(boardId).select('workspaceId archivedAt title seq');
      if (!board) {
        throw new AppError(404, 'Board not found', 'BOARD_NOT_FOUND');
      }
      workspaceId = String(board.workspaceId);
      req.board = board;
    } else if (source === 'listParam') {
      const listId = assertValidObjectId(req.params.listId, 'list ID');
      const list = await List.findById(listId);
      if (!list) {
        throw new AppError(404, 'List not found', 'LIST_NOT_FOUND');
      }
      workspaceId = String(list.workspaceId);
      req.list = list;
    } else if (source === 'cardParam') {
      const cardId = assertValidObjectId(req.params.cardId, 'card ID');
      const card = await Card.findById(cardId);
      if (!card) {
        throw new AppError(404, 'Card not found', 'CARD_NOT_FOUND');
      }
      workspaceId = String(card.workspaceId);
      req.card = card;
    }

    const member = await assertWorkspaceRole(workspaceId, req.user._id, minRole);
    req.workspaceId = workspaceId;
    req.workspaceMember = member;
    next();
  });
}
