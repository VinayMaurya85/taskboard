import { Router } from 'express';
import { z } from 'zod';
import { generateNKeysBetween, ROLES } from '../../shared/index.js';
import {
  ActivityLog,
  Board,
  Card,
  Comment,
  Label,
  List,
} from '../../models/index.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireWorkspaceRole } from '../../middleware/workspaceGuard.js';
import { executeBoardMutation } from '../../sync/boardMutationEngine.js';
import { getBoardSnapshot } from '../../sync/boardSnapshot.js';
import { AppError, assertValidObjectId, asyncHandler, parseSchema } from '../../utils/errors.js';

const router = Router();
router.use(requireAuth);

const boardTitleSchema = z.object({
  title: z.string().trim().min(1, 'Board title is required').max(120),
  createDefaults: z.boolean().optional().default(true),
});

const renameBoardSchema = z.object({
  title: z.string().trim().min(1, 'Board title is required').max(120),
});

const mutationSchema = z.object({
  clientMutationId: z.string().min(1).max(120).optional().nullable(),
  type: z.string().min(1),
  payload: z.record(z.any()).optional().default({}),
});

router.get(
  '/workspaces/:workspaceId/boards',
  requireWorkspaceRole(ROLES.VIEWER, 'workspaceParam'),
  asyncHandler(async (req, res) => {
    const boards = await Board.find({ workspaceId: req.workspaceId }).sort({ createdAt: -1 });
    res.json({
      boards: boards.map((b) => b.toJSON()),
      myRole: req.workspaceMember.role,
    });
  })
);

router.post(
  '/workspaces/:workspaceId/boards',
  requireWorkspaceRole(ROLES.MEMBER, 'workspaceParam'),
  asyncHandler(async (req, res) => {
    const { title, createDefaults } = parseSchema(boardTitleSchema, req.body);

    const board = await Board.create({
      workspaceId: req.workspaceId,
      title,
      createdById: req.user._id,
    });

    if (createDefaults) {
      const positions = generateNKeysBetween(null, null, 3);
      await Promise.all([
        List.insertMany([
          { workspaceId: req.workspaceId, boardId: board._id, title: 'To Do', position: positions[0] },
          { workspaceId: req.workspaceId, boardId: board._id, title: 'In Progress', position: positions[1] },
          { workspaceId: req.workspaceId, boardId: board._id, title: 'Done', position: positions[2] },
        ]),
        Label.insertMany([
          { workspaceId: req.workspaceId, boardId: board._id, name: 'Bug', color: 'rose' },
          { workspaceId: req.workspaceId, boardId: board._id, name: 'Feature', color: 'sky' },
          { workspaceId: req.workspaceId, boardId: board._id, name: 'Urgent', color: 'amber' },
        ]),
      ]);
    }

    res.status(201).json({ board: board.toJSON() });
  })
);

router.patch(
  '/boards/:boardId',
  requireWorkspaceRole(ROLES.MEMBER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const { title } = parseSchema(renameBoardSchema, req.body);
    const board = await Board.findByIdAndUpdate(
      req.board._id,
      { $set: { title } },
      { new: true }
    );
    res.json({ board: board.toJSON() });
  })
);

router.post(
  '/boards/:boardId/archive',
  requireWorkspaceRole(ROLES.MEMBER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const board = await Board.findByIdAndUpdate(
      req.board._id,
      { $set: { archivedAt: new Date() } },
      { new: true }
    );
    res.json({ board: board.toJSON() });
  })
);

router.post(
  '/boards/:boardId/restore',
  requireWorkspaceRole(ROLES.MEMBER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const board = await Board.findByIdAndUpdate(
      req.board._id,
      { $set: { archivedAt: null } },
      { new: true }
    );
    res.json({ board: board.toJSON() });
  })
);

router.delete(
  '/boards/:boardId',
  requireWorkspaceRole(ROLES.MEMBER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const boardId = req.board._id;
    await Promise.all([
      Comment.deleteMany({ boardId }),
      Card.deleteMany({ boardId }),
      List.deleteMany({ boardId }),
      Label.deleteMany({ boardId }),
      ActivityLog.deleteMany({ boardId }),
      Board.deleteOne({ _id: boardId }),
    ]);
    res.json({ ok: true });
  })
);

router.get(
  '/boards/:boardId',
  requireWorkspaceRole(ROLES.VIEWER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const snapshot = await getBoardSnapshot(req.board._id);
    if (!snapshot) {
      throw new AppError(404, 'Board not found', 'BOARD_NOT_FOUND');
    }
    res.json({
      ...snapshot,
      myRole: req.workspaceMember.role,
    });
  })
);

router.get(
  '/boards/:boardId/head',
  requireWorkspaceRole(ROLES.VIEWER, 'boardParam'),
  asyncHandler(async (req, res) => {
    res.json({
      seq: req.board.seq,
      myRole: req.workspaceMember.role,
    });
  })
);

router.get(
  '/boards/:boardId/sync',
  requireWorkspaceRole(ROLES.VIEWER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const snapshot = await getBoardSnapshot(req.board._id);
    if (!snapshot) {
      throw new AppError(404, 'Board not found', 'BOARD_NOT_FOUND');
    }
    res.json({
      ...snapshot,
      myRole: req.workspaceMember.role,
    });
  })
);

router.post(
  '/boards/:boardId/mutations',
  requireWorkspaceRole(ROLES.MEMBER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const { clientMutationId, type, payload } = parseSchema(mutationSchema, req.body);

    const result = await executeBoardMutation({
      boardId: req.board._id,
      user: req.user,
      role: req.workspaceMember.role,
      clientMutationId,
      type,
      payload,
    });

    const status = result.conflict ? 409 : 200;
    res.status(status).json(result);
  })
);

router.get(
  '/boards/:boardId/activities',
  requireWorkspaceRole(ROLES.VIEWER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const activities = await ActivityLog.find({ boardId: req.board._id })
      .populate('actorId', 'name email')
      .sort({ boardSeq: -1 })
      .limit(100);

    res.json({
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
    });
  })
);

router.get(
  '/boards/:boardId/cards/:cardId/history',
  requireWorkspaceRole(ROLES.VIEWER, 'boardParam'),
  asyncHandler(async (req, res) => {
    const cardId = assertValidObjectId(req.params.cardId, 'card ID');
    const history = await ActivityLog.find({ boardId: req.board._id, cardId })
      .populate('actorId', 'name email')
      .sort({ boardSeq: -1 })
      .limit(50);

    res.json({
      history: history.map((a) => ({
        id: String(a._id),
        actionType: a.actionType,
        actorId: String(a.actorId?._id || a.actorId),
        actorName: a.actorId?.name || 'Unknown',
        summary: a.summary,
        boardSeq: a.boardSeq,
        undoneAt: a.undoneAt || null,
        createdAt: a.createdAt,
      })),
    });
  })
);

export default router;
