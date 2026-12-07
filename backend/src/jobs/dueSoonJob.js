import { NOTIFICATION_TYPES } from '../shared/index.js';
import { Card, Notification } from '../models/index.js';
import { emitUserNotification } from '../realtime/accessHooks.js';

/**
 * Checks active cards due within the next 24 hours and creates deduplicated
 * in-app notifications for each assigned user.
 */
export async function checkDueSoonNotifications() {
  const now = new Date();
  const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const cards = await Card.find({
    archivedAt: null,
    dueDate: { $gte: now, $lte: in24Hours },
    assigneeIds: { $exists: true, $not: { $size: 0 } },
  }).select('_id workspaceId boardId title dueDate assigneeIds');

  for (const card of cards) {
    const dueIso = card.dueDate.toISOString();
    const dedupeKey = `due-soon:${card._id}:${dueIso}`;

    for (const userId of card.assigneeIds) {
      const existing = await Notification.findOne({ userId, dedupeKey }).select('_id');
      if (existing) continue;

      const notif = await Notification.create({
        userId,
        workspaceId: card.workspaceId,
        boardId: card.boardId,
        cardId: card._id,
        type: NOTIFICATION_TYPES.DUE_SOON,
        message: `Card "${card.title}" is due within 24 hours`,
        dedupeKey,
      });

      emitUserNotification(userId, notif.toJSON());
    }
  }
}

export function startDueSoonScheduler(intervalMs = 60_000) {
  const timer = setInterval(() => {
    checkDueSoonNotifications().catch((err) => {
      console.error('[DueSoonJob] Failed:', err.message);
    });
  }, intervalMs);

  // Do not prevent process exit in tests or scripts
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}
