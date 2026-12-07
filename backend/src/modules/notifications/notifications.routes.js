import { Router } from 'express';
import { Notification } from '../../models/index.js';
import { requireAuth } from '../../middleware/auth.js';
import { checkDueSoonNotifications } from '../../jobs/dueSoonJob.js';
import { AppError, assertValidObjectId, asyncHandler } from '../../utils/errors.js';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    await checkDueSoonNotifications();

    const notifications = await Notification.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50);

    res.json({
      notifications: notifications.map((n) => n.toJSON()),
      unreadCount: notifications.filter((n) => !n.readAt).length,
    });
  })
);

router.post(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const id = assertValidObjectId(req.params.id, 'notification ID');
    const notif = await Notification.findOneAndUpdate(
      { _id: id, userId: req.user._id },
      { $set: { readAt: new Date() } },
      { new: true }
    );
    if (!notif) {
      throw new AppError(404, 'Notification not found', 'NOTIFICATION_NOT_FOUND');
    }
    res.json({ notification: notif.toJSON() });
  })
);

router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    await Notification.updateMany(
      { userId: req.user._id, readAt: null },
      { $set: { readAt: new Date() } }
    );
    res.json({ ok: true });
  })
);

export default router;
