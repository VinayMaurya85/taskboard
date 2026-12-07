import mongoose from 'mongoose';
import {
  ACTION_TYPES,
  canEditBoardContent,
  comparePositions,
  ENTITY_TYPES,
  generateKeyBetween,
  NOTIFICATION_TYPES,
} from '../shared/index.js';
import {
  ActivityLog,
  Board,
  Card,
  Comment,
  Label,
  List,
  Notification,
  ProcessedMutation,
  WorkspaceMember,
} from '../models/index.js';
import { emitBoardEvent, emitUserNotification } from '../realtime/accessHooks.js';
import { AppError } from '../utils/errors.js';
import { withBoardLock } from './boardMutex.js';
import { serializeCard, serializeList } from './boardSnapshot.js';
import { checkDueSoonNotifications } from '../jobs/dueSoonJob.js';

function formatActivity(log, actorName) {
  return {
    id: String(log._id),
    boardId: String(log.boardId),
    cardId: log.cardId ? String(log.cardId) : null,
    actorId: String(log.actorId),
    actorName,
    actionType: log.actionType,
    entityType: log.entityType,
    entityId: String(log.entityId),
    summary: log.summary,
    boardSeq: log.boardSeq,
    undoneAt: log.undoneAt || null,
    createdAt: log.createdAt,
  };
}

function computeInsertedPosition(orderedItems, beforeId, afterId, fallbackIndex) {
  let prev = null;
  let next = null;

  const afterIdx = afterId
    ? orderedItems.findIndex((item) => String(item._id) === String(afterId))
    : -1;
  const beforeIdx = beforeId
    ? orderedItems.findIndex((item) => String(item._id) === String(beforeId))
    : -1;

  if (afterIdx !== -1 && beforeIdx !== -1 && beforeIdx < afterIdx) {
    prev = orderedItems[afterIdx - 1];
    next = orderedItems[afterIdx];
  } else if (afterIdx !== -1) {
    prev = orderedItems[afterIdx - 1] || null;
    next = orderedItems[afterIdx];
  } else if (beforeIdx !== -1) {
    prev = orderedItems[beforeIdx];
    next = orderedItems[beforeIdx + 1] || null;
  } else {
    const idx =
      typeof fallbackIndex === 'number'
        ? Math.max(0, Math.min(fallbackIndex, orderedItems.length))
        : orderedItems.length;
    prev = orderedItems[idx - 1] || null;
    next = orderedItems[idx] || null;
  }

  return generateKeyBetween(prev?.position ?? null, next?.position ?? null);
}

function extractMentions(body, members) {
  const lowerBody = body.toLowerCase();
  const matchedIds = new Set();

  for (const m of members) {
    if (!m.userId) continue;
    const name = m.userId.name.toLowerCase();
    const firstName = name.split(/\s+/)[0];
    const emailHandle = m.userId.email.split('@')[0].toLowerCase();

    const candidates = [name, firstName, emailHandle].filter((c) => c && c.length >= 2);
    for (const token of candidates) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(^|\\s)@${escaped}(\\b|$)`, 'i');
      if (regex.test(lowerBody)) {
        matchedIds.add(String(m.userId._id));
        break;
      }
    }
  }

  return Array.from(matchedIds);
}

async function createAndEmitNotification({ userId, workspaceId, boardId, cardId, actorId, type, message }) {
  const notif = await Notification.create({
    userId,
    workspaceId,
    boardId,
    cardId,
    actorId,
    type,
    message,
  });
  emitUserNotification(userId, notif.toJSON());
  return notif;
}

export async function executeBoardMutation({
  boardId,
  user,
  role,
  clientMutationId = null,
  type,
  payload = {},
}) {
  if (!canEditBoardContent(role)) {
    throw new AppError(403, 'Viewers have read-only access and cannot modify board data', 'VIEWER_READ_ONLY');
  }

  return withBoardLock(boardId, async () => {
    if (clientMutationId) {
      const existing = await ProcessedMutation.findOne({ clientMutationId });
      if (existing) {
        return existing.result;
      }
    }

    const board = await Board.findById(boardId);
    if (!board || board.archivedAt) {
      throw new AppError(404, 'Active board not found', 'BOARD_NOT_FOUND');
    }

    const saveIdempotent = async (result) => {
      if (clientMutationId) {
        try {
          await ProcessedMutation.create({
            clientMutationId,
            boardId: board._id,
            userId: user._id,
            result,
          });
        } catch (err) {
          if (err?.code !== 11000) throw err;
        }
      }
      return result;
    };

    const nextSeq = board.seq + 1;
    let eventType = type;
    let eventData = {};
    let activityDoc = null;
    let tempIdMap = undefined;

    const recordActivity = async ({
      cardId = null,
      actionType,
      entityType,
      entityId,
      summary,
      beforeSnapshot = null,
      afterSnapshot = null,
    }) => {
      activityDoc = await ActivityLog.create({
        workspaceId: board.workspaceId,
        boardId: board._id,
        cardId,
        actorId: user._id,
        actionType,
        entityType,
        entityId,
        summary,
        beforeSnapshot,
        afterSnapshot,
        boardSeq: nextSeq,
      });
    };

    switch (type) {
      case 'list.create': {
        const title = String(payload.title || '').trim();
        if (!title) throw new AppError(400, 'List title is required', 'VALIDATION_ERROR');

        const activeLists = await List.find({ boardId: board._id, archivedAt: null });
        activeLists.sort(comparePositions);
        const lastPos = activeLists[activeLists.length - 1]?.position ?? null;
        const position = generateKeyBetween(lastPos, null);

        const list = await List.create({
          workspaceId: board.workspaceId,
          boardId: board._id,
          title,
          position,
        });

        if (payload.tempId) {
          tempIdMap = { [payload.tempId]: String(list._id) };
        }

        const serialized = serializeList(list);
        eventType = 'list.created';
        eventData = { list: serialized, tempId: payload.tempId || null };

        await recordActivity({
          actionType: ACTION_TYPES.CREATED,
          entityType: ENTITY_TYPES.LIST,
          entityId: list._id,
          summary: `${user.name} created list "${list.title}"`,
          beforeSnapshot: null,
          afterSnapshot: { list: serialized },
        });
        break;
      }

      case 'list.rename': {
        const { listId, title } = payload;
        const cleanTitle = String(title || '').trim();
        if (!cleanTitle) throw new AppError(400, 'List title is required', 'VALIDATION_ERROR');

        const list = await List.findOne({ _id: listId, boardId: board._id });
        if (!list) throw new AppError(404, 'List not found', 'LIST_NOT_FOUND');

        const prevTitle = list.title;
        list.title = cleanTitle;
        list.version += 1;
        await list.save();

        const serialized = serializeList(list);
        eventType = 'list.updated';
        eventData = { list: serialized };

        await recordActivity({
          actionType: ACTION_TYPES.RENAMED,
          entityType: ENTITY_TYPES.LIST,
          entityId: list._id,
          summary: `${user.name} renamed list "${prevTitle}" to "${cleanTitle}"`,
          beforeSnapshot: { title: prevTitle },
          afterSnapshot: { title: cleanTitle },
        });
        break;
      }

      case 'list.reorder': {
        const { listId, beforeListId, afterListId, fallbackIndex } = payload;
        const list = await List.findOne({ _id: listId, boardId: board._id, archivedAt: null });
        if (!list) throw new AppError(404, 'List not found', 'LIST_NOT_FOUND');

        const others = await List.find({
          boardId: board._id,
          archivedAt: null,
          _id: { $ne: list._id },
        });
        others.sort(comparePositions);

        const prevPos = list.position;
        list.position = computeInsertedPosition(others, beforeListId, afterListId, fallbackIndex);
        list.version += 1;
        await list.save();

        const serialized = serializeList(list);
        eventType = 'list.updated';
        eventData = { list: serialized };

        await recordActivity({
          actionType: ACTION_TYPES.MOVED,
          entityType: ENTITY_TYPES.LIST,
          entityId: list._id,
          summary: `${user.name} reordered list "${list.title}"`,
          beforeSnapshot: { position: prevPos },
          afterSnapshot: { position: list.position },
        });
        break;
      }

      case 'list.archive': {
        const { listId } = payload;
        const list = await List.findOne({ _id: listId, boardId: board._id, archivedAt: null });
        if (!list) throw new AppError(404, 'Active list not found', 'LIST_NOT_FOUND');

        list.archivedAt = new Date();
        list.version += 1;
        await list.save();

        const serialized = serializeList(list);
        eventType = 'list.archived';
        eventData = { list: serialized };

        await recordActivity({
          actionType: ACTION_TYPES.ARCHIVED,
          entityType: ENTITY_TYPES.LIST,
          entityId: list._id,
          summary: `${user.name} archived list "${list.title}"`,
          beforeSnapshot: { archivedAt: null },
          afterSnapshot: { archivedAt: list.archivedAt },
        });
        break;
      }

      case 'list.restore': {
        const { listId } = payload;
        const list = await List.findOne({ _id: listId, boardId: board._id, archivedAt: { $ne: null } });
        if (!list) throw new AppError(404, 'Archived list not found', 'LIST_NOT_FOUND');

        const prevArchivedAt = list.archivedAt;
        list.archivedAt = null;
        list.version += 1;
        await list.save();

        const serialized = serializeList(list);
        eventType = 'list.restored';
        eventData = { list: serialized };

        await recordActivity({
          actionType: ACTION_TYPES.RESTORED,
          entityType: ENTITY_TYPES.LIST,
          entityId: list._id,
          summary: `${user.name} restored list "${list.title}"`,
          beforeSnapshot: { archivedAt: prevArchivedAt },
          afterSnapshot: { archivedAt: null },
        });
        break;
      }

      case 'list.delete': {
        const { listId } = payload;
        const list = await List.findOne({ _id: listId, boardId: board._id });
        if (!list) throw new AppError(404, 'List not found', 'LIST_NOT_FOUND');

        const cardsInList = await Card.find({ listId: list._id }).select('_id');
        const cardIds = cardsInList.map((c) => c._id);

        await Promise.all([
          Comment.deleteMany({ cardId: { $in: cardIds } }),
          Card.deleteMany({ listId: list._id }),
          List.deleteOne({ _id: list._id }),
        ]);

        eventType = 'list.deleted';
        eventData = { listId: String(list._id), deletedCardIds: cardIds.map(String) };

        await recordActivity({
          actionType: ACTION_TYPES.DELETED,
          entityType: ENTITY_TYPES.LIST,
          entityId: list._id,
          summary: `${user.name} permanently deleted list "${list.title}"`,
          beforeSnapshot: null,
          afterSnapshot: null,
        });
        break;
      }

      case 'card.create': {
        const title = String(payload.title || '').trim();
        if (!title) throw new AppError(400, 'Card title is required', 'VALIDATION_ERROR');

        if (!mongoose.Types.ObjectId.isValid(String(payload.listId || ''))) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              field: 'listId',
              message: 'Target list was unavailable before your card synced.',
            },
          });
        }

        const list = await List.findOne({ _id: payload.listId, boardId: board._id, archivedAt: null });
        if (!list) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              field: 'listId',
              message: 'Target list was archived or deleted before your card synced.',
            },
          });
        }

        const existingCards = await Card.find({ listId: list._id, archivedAt: null });
        existingCards.sort(comparePositions);
        const lastPos = existingCards[existingCards.length - 1]?.position ?? null;
        const position = generateKeyBetween(lastPos, null);

        const card = await Card.create({
          workspaceId: board.workspaceId,
          boardId: board._id,
          listId: list._id,
          title,
          description: String(payload.description || ''),
          position,
          createdById: user._id,
        });

        if (payload.tempId) {
          tempIdMap = { [payload.tempId]: String(card._id) };
        }

        const serialized = serializeCard(card);
        eventType = 'card.created';
        eventData = { card: serialized, tempId: payload.tempId || null };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.CREATED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: `${user.name} created card "${card.title}" in ${list.title}`,
          beforeSnapshot: null,
          afterSnapshot: { card: serialized },
        });
        break;
      }

      case 'card.updateField': {
        const { cardId, field, value, expectedFieldVersion } = payload;
        if (!['title', 'description', 'dueDate'].includes(field)) {
          throw new AppError(400, `Unsupported card field: ${field}`, 'VALIDATION_ERROR');
        }
        if (!mongoose.Types.ObjectId.isValid(String(cardId || ''))) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              entityId: cardId,
              field,
              message: 'Card could not be matched on server.',
            },
          });
        }

        const card = await Card.findOne({ _id: cardId, boardId: board._id });
        if (!card || card.archivedAt) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              entityId: cardId,
              field,
              message: 'Card was archived or deleted by another user.',
            },
          });
        }

        const currentVer = card.fieldVersions?.[field] ?? 1;
        if (expectedFieldVersion != null && expectedFieldVersion !== currentVer) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              entityId: String(card._id),
              cardTitle: card.title,
              field,
              currentValue: card[field],
              currentVersion: currentVer,
              attemptedValue: value,
              message: `Conflict on "${card.title}" (${field}): another user updated it first. Kept the latest server value.`,
            },
            card: serializeCard(card),
          });
        }

        let cleanValue = value;
        if (field === 'title') {
          cleanValue = String(value || '').trim();
          if (!cleanValue) throw new AppError(400, 'Card title cannot be empty', 'VALIDATION_ERROR');
        } else if (field === 'description') {
          cleanValue = String(value ?? '');
        } else if (field === 'dueDate') {
          cleanValue = value ? new Date(value) : null;
          if (cleanValue && Number.isNaN(cleanValue.getTime())) {
            throw new AppError(400, 'Invalid due date', 'VALIDATION_ERROR');
          }
        }

        const prevValue = card[field];
        card[field] = cleanValue;
        card.fieldVersions = {
          ...(card.fieldVersions?.toObject ? card.fieldVersions.toObject() : card.fieldVersions),
          [field]: currentVer + 1,
        };
        await card.save();

        if (field === 'dueDate' && cleanValue) {
          await checkDueSoonNotifications();
        }

        const serialized = serializeCard(card);
        eventType = 'card.updated';
        eventData = { card: serialized };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.EDITED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: `${user.name} updated ${field} on "${card.title}"`,
          beforeSnapshot: { field, value: prevValue },
          afterSnapshot: { field, value: cleanValue },
        });
        break;
      }

      case 'card.move': {
        const {
          cardId,
          targetListId,
          beforeCardId,
          afterCardId,
          fallbackIndex,
          expectedPositionVersion,
          isOfflineReplay,
        } = payload;

        if (
          !mongoose.Types.ObjectId.isValid(String(cardId || '')) ||
          !mongoose.Types.ObjectId.isValid(String(targetListId || ''))
        ) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              entityId: cardId,
              field: 'position',
              message: 'Card or target list was unavailable during sync.',
            },
          });
        }

        const card = await Card.findOne({ _id: cardId, boardId: board._id });
        if (!card || card.archivedAt) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              entityId: cardId,
              field: 'position',
              message: 'Card was archived or deleted while you were editing.',
            },
          });
        }

        const targetList = await List.findOne({
          _id: targetListId,
          boardId: board._id,
          archivedAt: null,
        });
        if (!targetList) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              entityId: String(card._id),
              cardTitle: card.title,
              field: 'listId',
              message: `Target list is no longer active for card "${card.title}".`,
            },
            card: serializeCard(card),
          });
        }

        const currentPosVer = card.fieldVersions?.position ?? 1;
        if (
          isOfflineReplay &&
          expectedPositionVersion != null &&
          expectedPositionVersion !== currentPosVer
        ) {
          return saveIdempotent({
            ok: false,
            conflict: true,
            conflictInfo: {
              entityType: ENTITY_TYPES.CARD,
              entityId: String(card._id),
              cardTitle: card.title,
              field: 'position',
              currentVersion: currentPosVer,
              message: `Conflict moving "${card.title}": another user moved it while you were offline. Kept latest board position.`,
            },
            card: serializeCard(card),
          });
        }

        const siblings = await Card.find({
          boardId: board._id,
          listId: targetList._id,
          archivedAt: null,
          _id: { $ne: card._id },
        });
        siblings.sort(comparePositions);

        const prevSnapshot = {
          listId: String(card.listId),
          position: card.position,
        };

        const newPosition = computeInsertedPosition(
          siblings,
          beforeCardId,
          afterCardId,
          fallbackIndex
        );

        const movedAcrossLists = String(card.listId) !== String(targetList._id);
        card.listId = targetList._id;
        card.position = newPosition;
        card.fieldVersions = {
          ...(card.fieldVersions?.toObject ? card.fieldVersions.toObject() : card.fieldVersions),
          position: currentPosVer + 1,
        };
        await card.save();

        const serialized = serializeCard(card);
        eventType = 'card.updated';
        eventData = { card: serialized };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.MOVED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: movedAcrossLists
            ? `${user.name} moved "${card.title}" to ${targetList.title}`
            : `${user.name} reordered "${card.title}"`,
          beforeSnapshot: prevSnapshot,
          afterSnapshot: { listId: String(targetList._id), position: newPosition },
        });
        break;
      }

      case 'card.toggleAssignee': {
        const { cardId, userId: targetUserId } = payload;
        const card = await Card.findOne({ _id: cardId, boardId: board._id, archivedAt: null });
        if (!card) throw new AppError(404, 'Card not found', 'CARD_NOT_FOUND');

        const targetMember = await WorkspaceMember.findOne({
          workspaceId: board.workspaceId,
          userId: targetUserId,
        }).populate('userId', 'name');

        if (!targetMember || !targetMember.userId) {
          throw new AppError(400, 'Assignee must be a member of this workspace', 'INVALID_ASSIGNEE');
        }

        const prevAssignees = card.assigneeIds.map(String);
        const alreadyAssigned = prevAssignees.includes(String(targetUserId));

        if (alreadyAssigned) {
          card.assigneeIds = card.assigneeIds.filter((id) => String(id) !== String(targetUserId));
        } else {
          card.assigneeIds.push(new mongoose.Types.ObjectId(targetUserId));
        }
        await card.save();

        if (!alreadyAssigned && String(targetUserId) !== String(user._id)) {
          await createAndEmitNotification({
            userId: targetUserId,
            workspaceId: board.workspaceId,
            boardId: board._id,
            cardId: card._id,
            actorId: user._id,
            type: NOTIFICATION_TYPES.ASSIGNED,
            message: `${user.name} assigned you to "${card.title}"`,
          });
        }

        if (!alreadyAssigned && card.dueDate) {
          await checkDueSoonNotifications();
        }

        const serialized = serializeCard(card);
        eventType = 'card.updated';
        eventData = { card: serialized };

        await recordActivity({
          cardId: card._id,
          actionType: alreadyAssigned ? ACTION_TYPES.UNASSIGNED : ACTION_TYPES.ASSIGNED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: alreadyAssigned
            ? `${user.name} unassigned ${targetMember.userId.name} from "${card.title}"`
            : `${user.name} assigned ${targetMember.userId.name} to "${card.title}"`,
          beforeSnapshot: { assigneeIds: prevAssignees },
          afterSnapshot: { assigneeIds: serialized.assigneeIds },
        });
        break;
      }

      case 'card.toggleLabel': {
        const { cardId, labelId } = payload;
        const [card, label] = await Promise.all([
          Card.findOne({ _id: cardId, boardId: board._id, archivedAt: null }),
          Label.findOne({ _id: labelId, boardId: board._id }),
        ]);

        if (!card) throw new AppError(404, 'Card not found', 'CARD_NOT_FOUND');
        if (!label) throw new AppError(404, 'Label not found', 'LABEL_NOT_FOUND');

        const prevLabels = card.labelIds.map(String);
        const exists = prevLabels.includes(String(label._id));

        if (exists) {
          card.labelIds = card.labelIds.filter((id) => String(id) !== String(label._id));
        } else {
          card.labelIds.push(label._id);
        }
        await card.save();

        const serialized = serializeCard(card);
        eventType = 'card.updated';
        eventData = { card: serialized };

        await recordActivity({
          cardId: card._id,
          actionType: exists ? ACTION_TYPES.UNLABELED : ACTION_TYPES.LABELED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: exists
            ? `${user.name} removed label "${label.name}" from "${card.title}"`
            : `${user.name} added label "${label.name}" to "${card.title}"`,
          beforeSnapshot: { labelIds: prevLabels },
          afterSnapshot: { labelIds: serialized.labelIds },
        });
        break;
      }

      case 'checklist.add':
      case 'checklist.toggle':
      case 'checklist.rename':
      case 'checklist.delete': {
        const { cardId, itemId, text } = payload;
        const card = await Card.findOne({ _id: cardId, boardId: board._id, archivedAt: null });
        if (!card) throw new AppError(404, 'Card not found', 'CARD_NOT_FOUND');

        const prevChecklist = card.checklist.map((i) => ({
          _id: String(i._id),
          text: i.text,
          isDone: i.isDone,
          position: i.position,
        }));

        let summary = `${user.name} updated checklist on "${card.title}"`;

        if (type === 'checklist.add') {
          const cleanText = String(text || '').trim();
          if (!cleanText) throw new AppError(400, 'Checklist item text is required', 'VALIDATION_ERROR');
          const lastPos = card.checklist[card.checklist.length - 1]?.position ?? null;
          card.checklist.push({
            text: cleanText,
            isDone: false,
            position: generateKeyBetween(lastPos, null),
          });
          summary = `${user.name} added checklist item "${cleanText}" on "${card.title}"`;
        } else if (type === 'checklist.toggle') {
          const item = card.checklist.id(itemId);
          if (!item) throw new AppError(404, 'Checklist item not found', 'CHECKLIST_ITEM_NOT_FOUND');
          item.isDone = !item.isDone;
          summary = `${user.name} marked "${item.text}" ${item.isDone ? 'done' : 'incomplete'} on "${card.title}"`;
        } else if (type === 'checklist.rename') {
          const item = card.checklist.id(itemId);
          if (!item) throw new AppError(404, 'Checklist item not found', 'CHECKLIST_ITEM_NOT_FOUND');
          const cleanText = String(text || '').trim();
          if (!cleanText) throw new AppError(400, 'Checklist item text is required', 'VALIDATION_ERROR');
          item.text = cleanText;
        } else if (type === 'checklist.delete') {
          const item = card.checklist.id(itemId);
          if (!item) throw new AppError(404, 'Checklist item not found', 'CHECKLIST_ITEM_NOT_FOUND');
          item.deleteOne();
        }

        await card.save();
        const serialized = serializeCard(card);
        eventType = 'card.updated';
        eventData = { card: serialized };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.CHECKLIST_UPDATED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary,
          beforeSnapshot: { checklist: prevChecklist },
          afterSnapshot: { checklist: serialized.checklist },
        });
        break;
      }

      case 'comment.add': {
        const { cardId, body } = payload;
        const cleanBody = String(body || '').trim();
        if (!cleanBody) throw new AppError(400, 'Comment text is required', 'VALIDATION_ERROR');

        const card = await Card.findOne({ _id: cardId, boardId: board._id, archivedAt: null });
        if (!card) throw new AppError(404, 'Card not found', 'CARD_NOT_FOUND');

        const members = await WorkspaceMember.find({ workspaceId: board.workspaceId }).populate(
          'userId',
          'name email'
        );
        const mentionedUserIds = extractMentions(cleanBody, members);

        const comment = await Comment.create({
          workspaceId: board.workspaceId,
          boardId: board._id,
          cardId: card._id,
          authorId: user._id,
          body: cleanBody,
          mentions: mentionedUserIds,
        });

        for (const targetUserId of mentionedUserIds) {
          if (String(targetUserId) === String(user._id)) continue;
          await createAndEmitNotification({
            userId: targetUserId,
            workspaceId: board.workspaceId,
            boardId: board._id,
            cardId: card._id,
            actorId: user._id,
            type: NOTIFICATION_TYPES.MENTIONED,
            message: `${user.name} mentioned you in a comment on "${card.title}"`,
          });
        }

        const serializedComment = {
          id: String(comment._id),
          cardId: String(comment.cardId),
          boardId: String(comment.boardId),
          authorId: String(user._id),
          authorName: user.name,
          body: comment.body,
          mentions: mentionedUserIds,
          createdAt: comment.createdAt,
        };

        eventType = 'comment.added';
        eventData = { comment: serializedComment };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.COMMENTED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: `${user.name} commented on "${card.title}"`,
          beforeSnapshot: null,
          afterSnapshot: { commentId: String(comment._id) },
        });
        break;
      }

      case 'card.archive': {
        const { cardId } = payload;
        const card = await Card.findOne({ _id: cardId, boardId: board._id, archivedAt: null });
        if (!card) throw new AppError(404, 'Active card not found', 'CARD_NOT_FOUND');

        card.archivedAt = new Date();
        await card.save();

        const serialized = serializeCard(card);
        eventType = 'card.archived';
        eventData = { card: serialized };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.ARCHIVED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: `${user.name} archived card "${card.title}"`,
          beforeSnapshot: { archivedAt: null },
          afterSnapshot: { archivedAt: card.archivedAt },
        });
        break;
      }

      case 'card.restore': {
        const { cardId } = payload;
        const card = await Card.findOne({ _id: cardId, boardId: board._id, archivedAt: { $ne: null } });
        if (!card) throw new AppError(404, 'Archived card not found', 'CARD_NOT_FOUND');

        const parentList = await List.findOne({ _id: card.listId, boardId: board._id, archivedAt: null });
        if (!parentList) {
          throw new AppError(400, 'Restore the parent list before restoring this card', 'LIST_ARCHIVED');
        }

        const prevArchivedAt = card.archivedAt;
        card.archivedAt = null;
        await card.save();

        const serialized = serializeCard(card);
        eventType = 'card.restored';
        eventData = { card: serialized };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.RESTORED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: `${user.name} restored card "${card.title}"`,
          beforeSnapshot: { archivedAt: prevArchivedAt },
          afterSnapshot: { archivedAt: null },
        });
        break;
      }

      case 'card.delete': {
        const { cardId } = payload;
        const card = await Card.findOne({ _id: cardId, boardId: board._id });
        if (!card) throw new AppError(404, 'Card not found', 'CARD_NOT_FOUND');

        await Promise.all([
          Comment.deleteMany({ cardId: card._id }),
          Card.deleteOne({ _id: card._id }),
        ]);

        eventType = 'card.deleted';
        eventData = { cardId: String(card._id) };

        await recordActivity({
          cardId: card._id,
          actionType: ACTION_TYPES.DELETED,
          entityType: ENTITY_TYPES.CARD,
          entityId: card._id,
          summary: `${user.name} permanently deleted card "${card.title}"`,
          beforeSnapshot: null,
          afterSnapshot: null,
        });
        break;
      }

      case 'label.create': {
        const name = String(payload.name || '').trim();
        const color = String(payload.color || 'sky').trim();
        if (!name) throw new AppError(400, 'Label name is required', 'VALIDATION_ERROR');

        const label = await Label.create({
          workspaceId: board.workspaceId,
          boardId: board._id,
          name,
          color,
        });

        eventType = 'label.created';
        eventData = {
          label: {
            id: String(label._id),
            boardId: String(label.boardId),
            name: label.name,
            color: label.color,
          },
        };

        await recordActivity({
          actionType: ACTION_TYPES.CREATED,
          entityType: ENTITY_TYPES.BOARD,
          entityId: board._id,
          summary: `${user.name} created label "${label.name}"`,
          beforeSnapshot: null,
          afterSnapshot: eventData,
        });
        break;
      }

      case 'label.delete': {
        const { labelId } = payload;
        const label = await Label.findOneAndDelete({ _id: labelId, boardId: board._id });
        if (!label) throw new AppError(404, 'Label not found', 'LABEL_NOT_FOUND');

        await Card.updateMany(
          { boardId: board._id, labelIds: label._id },
          { $pull: { labelIds: label._id } }
        );

        eventType = 'label.deleted';
        eventData = { labelId: String(label._id) };

        await recordActivity({
          actionType: ACTION_TYPES.DELETED,
          entityType: ENTITY_TYPES.BOARD,
          entityId: board._id,
          summary: `${user.name} deleted label "${label.name}"`,
          beforeSnapshot: null,
          afterSnapshot: null,
        });
        break;
      }

      case 'board.undo': {
        const lastLog = await ActivityLog.findOne({
          boardId: board._id,
          actorId: user._id,
          undoneAt: null,
          actionType: { $ne: ACTION_TYPES.UNDONE },
        }).sort({ boardSeq: -1 });

        if (!lastLog) {
          throw new AppError(400, 'Nothing available to undo', 'NOTHING_TO_UNDO');
        }

        const otherModification = await ActivityLog.findOne({
          boardId: board._id,
          actorId: { $ne: user._id },
          boardSeq: { $gt: lastLog.boardSeq },
          $or: [
            { entityId: lastLog.entityId },
            ...(lastLog.cardId ? [{ cardId: lastLog.cardId }] : []),
          ],
        });

        if (otherModification) {
          throw new AppError(
            409,
            'Cannot undo: another user modified this item afterwards',
            'UNDO_CONFLICT'
          );
        }

        if (
          lastLog.actionType === ACTION_TYPES.DELETED ||
          lastLog.actionType === ACTION_TYPES.COMMENTED ||
          (lastLog.entityType === ENTITY_TYPES.BOARD)
        ) {
          throw new AppError(400, 'Your last action cannot be undone', 'UNDO_UNSUPPORTED');
        }

        if (lastLog.entityType === ENTITY_TYPES.CARD) {
          const card = await Card.findOne({ _id: lastLog.entityId, boardId: board._id });
          if (!card) {
            throw new AppError(409, 'Card no longer exists to undo', 'UNDO_CONFLICT');
          }

          if (lastLog.actionType === ACTION_TYPES.CREATED) {
            card.archivedAt = new Date();
            await card.save();
            eventType = 'card.archived';
            eventData = { card: serializeCard(card) };
          } else {
            const snap = lastLog.beforeSnapshot || {};
            if (lastLog.actionType === ACTION_TYPES.EDITED && snap.field) {
              card[snap.field] = snap.value;
              const ver = card.fieldVersions?.[snap.field] ?? 1;
              card.fieldVersions = {
                ...(card.fieldVersions?.toObject ? card.fieldVersions.toObject() : card.fieldVersions),
                [snap.field]: ver + 1,
              };
            } else if (lastLog.actionType === ACTION_TYPES.MOVED) {
              card.listId = snap.listId;
              card.position = snap.position;
              const ver = card.fieldVersions?.position ?? 1;
              card.fieldVersions = {
                ...(card.fieldVersions?.toObject ? card.fieldVersions.toObject() : card.fieldVersions),
                position: ver + 1,
              };
            } else if (
              lastLog.actionType === ACTION_TYPES.ASSIGNED ||
              lastLog.actionType === ACTION_TYPES.UNASSIGNED
            ) {
              card.assigneeIds = snap.assigneeIds || [];
            } else if (
              lastLog.actionType === ACTION_TYPES.LABELED ||
              lastLog.actionType === ACTION_TYPES.UNLABELED
            ) {
              card.labelIds = snap.labelIds || [];
            } else if (lastLog.actionType === ACTION_TYPES.CHECKLIST_UPDATED) {
              card.checklist = (snap.checklist || []).map((i) => ({
                _id: new mongoose.Types.ObjectId(i._id || i.id),
                text: i.text,
                isDone: i.isDone,
                position: i.position,
              }));
            } else if (lastLog.actionType === ACTION_TYPES.ARCHIVED) {
              card.archivedAt = null;
            } else if (lastLog.actionType === ACTION_TYPES.RESTORED) {
              card.archivedAt = snap.archivedAt || new Date();
            }

            await card.save();
            const serialized = serializeCard(card);
            eventType =
              lastLog.actionType === ACTION_TYPES.ARCHIVED
                ? 'card.restored'
                : lastLog.actionType === ACTION_TYPES.RESTORED
                  ? 'card.archived'
                  : 'card.updated';
            eventData = { card: serialized };
          }
        } else if (lastLog.entityType === ENTITY_TYPES.LIST) {
          const list = await List.findOne({ _id: lastLog.entityId, boardId: board._id });
          if (!list) {
            throw new AppError(409, 'List no longer exists to undo', 'UNDO_CONFLICT');
          }

          if (lastLog.actionType === ACTION_TYPES.CREATED) {
            list.archivedAt = new Date();
            list.version += 1;
            await list.save();
            eventType = 'list.archived';
            eventData = { list: serializeList(list) };
          } else {
            const snap = lastLog.beforeSnapshot || {};
            if (lastLog.actionType === ACTION_TYPES.RENAMED) {
              list.title = snap.title;
              eventType = 'list.updated';
            } else if (lastLog.actionType === ACTION_TYPES.MOVED) {
              list.position = snap.position;
              eventType = 'list.updated';
            } else if (lastLog.actionType === ACTION_TYPES.ARCHIVED) {
              list.archivedAt = null;
              eventType = 'list.restored';
            } else if (lastLog.actionType === ACTION_TYPES.RESTORED) {
              list.archivedAt = snap.archivedAt || new Date();
              eventType = 'list.archived';
            }
            list.version += 1;
            await list.save();
            eventData = { list: serializeList(list) };
          }
        }

        lastLog.undoneAt = new Date();
        await lastLog.save();

        await recordActivity({
          cardId: lastLog.cardId,
          actionType: ACTION_TYPES.UNDONE,
          entityType: lastLog.entityType,
          entityId: lastLog.entityId,
          summary: `${user.name} undid: ${lastLog.summary}`,
          beforeSnapshot: null,
          afterSnapshot: { undoneLogId: String(lastLog._id) },
        });
        break;
      }

      default:
        throw new AppError(400, `Unsupported mutation type: ${type}`, 'UNSUPPORTED_MUTATION');
    }

    board.seq = nextSeq;
    await board.save();

    const formattedActivity = activityDoc ? formatActivity(activityDoc, user.name) : null;
    const broadcastPayload = {
      type: 'board.event',
      boardId: String(board._id),
      seq: nextSeq,
      eventType,
      data: eventData,
      activity: formattedActivity,
      actorId: String(user._id),
    };

    emitBoardEvent(board._id, broadcastPayload);

    return saveIdempotent({
      ok: true,
      conflict: false,
      seq: nextSeq,
      eventType,
      data: eventData,
      activity: formattedActivity,
      tempIdMap,
    });
  });
}
