import { comparePositions } from '../shared/index.js';
import {
  ActivityLog,
  Board,
  Card,
  Comment,
  Label,
  List,
  WorkspaceMember,
} from '../models/index.js';

export function serializeCard(card) {
  const obj = typeof card.toJSON === 'function' ? card.toJSON() : { ...card, id: String(card._id || card.id) };
  return {
    id: String(obj.id || obj._id),
    workspaceId: String(obj.workspaceId),
    boardId: String(obj.boardId),
    listId: String(obj.listId),
    title: obj.title,
    description: obj.description || '',
    position: obj.position,
    dueDate: obj.dueDate || null,
    assigneeIds: (obj.assigneeIds || []).map(String),
    labelIds: (obj.labelIds || []).map(String),
    checklist: (obj.checklist || []).map((item) => ({
      id: String(item.id || item._id),
      text: item.text,
      isDone: Boolean(item.isDone),
      position: item.position,
    })),
    fieldVersions: obj.fieldVersions || {
      title: 1,
      description: 1,
      dueDate: 1,
      position: 1,
    },
    archivedAt: obj.archivedAt || null,
    createdById: String(obj.createdById),
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

export function serializeList(list) {
  const obj = typeof list.toJSON === 'function' ? list.toJSON() : { ...list, id: String(list._id || list.id) };
  return {
    id: String(obj.id || obj._id),
    workspaceId: String(obj.workspaceId),
    boardId: String(obj.boardId),
    title: obj.title,
    position: obj.position,
    version: obj.version || 1,
    archivedAt: obj.archivedAt || null,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

export async function getBoardSnapshot(boardId) {
  const board = await Board.findById(boardId);
  if (!board) return null;

  const [lists, cards, labels, comments, members, activities] = await Promise.all([
    List.find({ boardId }),
    Card.find({ boardId }),
    Label.find({ boardId }).sort({ createdAt: 1 }),
    Comment.find({ boardId }).populate('authorId', 'name email').sort({ createdAt: 1 }),
    WorkspaceMember.find({ workspaceId: board.workspaceId }).populate('userId', 'name email'),
    ActivityLog.find({ boardId })
      .populate('actorId', 'name email')
      .sort({ boardSeq: -1 })
      .limit(100),
  ]);

  const activeLists = lists.filter((l) => !l.archivedAt).map(serializeList).sort(comparePositions);
  const archivedLists = lists.filter((l) => l.archivedAt).map(serializeList);

  const activeCards = cards.filter((c) => !c.archivedAt).map(serializeCard).sort(comparePositions);
  const archivedCards = cards.filter((c) => c.archivedAt).map(serializeCard);

  return {
    board: {
      id: String(board._id),
      workspaceId: String(board.workspaceId),
      title: board.title,
      seq: board.seq,
      archivedAt: board.archivedAt || null,
      createdAt: board.createdAt,
      updatedAt: board.updatedAt,
    },
    lists: activeLists,
    archivedLists,
    cards: activeCards,
    archivedCards,
    labels: labels.map((l) => ({
      id: String(l._id),
      boardId: String(l.boardId),
      name: l.name,
      color: l.color,
    })),
    comments: comments.map((c) => ({
      id: String(c._id),
      cardId: String(c.cardId),
      boardId: String(c.boardId),
      authorId: String(c.authorId?._id || c.authorId),
      authorName: c.authorId?.name || 'Unknown',
      body: c.body,
      mentions: (c.mentions || []).map(String),
      createdAt: c.createdAt,
    })),
    members: members
      .filter((m) => m.userId)
      .map((m) => ({
        userId: String(m.userId._id),
        name: m.userId.name,
        email: m.userId.email,
        role: m.role,
      })),
    activities: activities.map((a) => ({
      id: String(a._id),
      boardId: String(a.boardId),
      cardId: a.cardId ? String(a.cardId) : null,
      actorId: String(a.actorId?._id || a.actorId),
      actorName: a.actorId?.name || 'Unknown',
      actionType: a.actionType,
      entityType: a.entityType,
      entityId: String(a.entityId),
      summary: a.summary,
      boardSeq: a.boardSeq,
      undoneAt: a.undoneAt || null,
      createdAt: a.createdAt,
    })),
  };
}
