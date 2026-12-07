import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ASSIGNABLE_ROLES, canManageMembers, ROLES } from '../../shared/index.js';
import { Board, Workspace, WorkspaceInvite, WorkspaceMember } from '../../models/index.js';
import { requireAuth } from '../../middleware/auth.js';
import { requireWorkspaceRole } from '../../middleware/workspaceGuard.js';
import { emitAccessRevoked, emitRoleUpdated } from '../../realtime/accessHooks.js';
import { env } from '../../config/env.js';
import { AppError, assertValidObjectId, asyncHandler, parseSchema } from '../../utils/errors.js';

const router = Router();
router.use(requireAuth);

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(100),
});

const createInviteSchema = z.object({
  email: z.string().trim().email('Valid email required').toLowerCase().optional().nullable(),
  role: z.enum(ASSIGNABLE_ROLES).default(ROLES.MEMBER),
  expiresInHours: z.number().int().min(1).max(720).optional(),
});

const updateRoleSchema = z.object({
  role: z.enum(ASSIGNABLE_ROLES),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const memberships = await WorkspaceMember.find({ userId: req.user._id }).populate('workspaceId');
    const workspaceIds = memberships.map((m) => m.workspaceId?._id).filter(Boolean);

    const [memberCounts, boardCounts] = await Promise.all([
      WorkspaceMember.aggregate([
        { $match: { workspaceId: { $in: workspaceIds } } },
        { $group: { _id: '$workspaceId', count: { $sum: 1 } } },
      ]),
      Board.aggregate([
        { $match: { workspaceId: { $in: workspaceIds }, archivedAt: null } },
        { $group: { _id: '$workspaceId', count: { $sum: 1 } } },
      ]),
    ]);

    const memberCountMap = new Map(memberCounts.map((c) => [String(c._id), c.count]));
    const boardCountMap = new Map(boardCounts.map((c) => [String(c._id), c.count]));

    const workspaces = memberships
      .filter((m) => m.workspaceId)
      .map((m) => ({
        id: String(m.workspaceId._id),
        name: m.workspaceId.name,
        ownerId: String(m.workspaceId.ownerId),
        role: m.role,
        memberCount: memberCountMap.get(String(m.workspaceId._id)) || 1,
        boardCount: boardCountMap.get(String(m.workspaceId._id)) || 0,
        createdAt: m.workspaceId.createdAt,
      }));

    res.json({ workspaces });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { name } = parseSchema(createWorkspaceSchema, req.body);

    const workspace = await Workspace.create({
      name,
      ownerId: req.user._id,
    });

    await WorkspaceMember.create({
      workspaceId: workspace._id,
      userId: req.user._id,
      role: ROLES.OWNER,
    });

    res.status(201).json({
      workspace: {
        ...workspace.toJSON(),
        role: ROLES.OWNER,
        memberCount: 1,
        boardCount: 0,
      },
    });
  })
);

router.get(
  '/:workspaceId',
  requireWorkspaceRole(ROLES.VIEWER),
  asyncHandler(async (req, res) => {
    const workspace = await Workspace.findById(req.workspaceId);
    if (!workspace) {
      throw new AppError(404, 'Workspace not found', 'WORKSPACE_NOT_FOUND');
    }

    const members = await WorkspaceMember.find({ workspaceId: req.workspaceId })
      .populate('userId', 'name email')
      .sort({ joinedAt: 1 });

    let invites = [];
    if (canManageMembers(req.workspaceMember.role)) {
      invites = await WorkspaceInvite.find({
        workspaceId: req.workspaceId,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }).sort({ createdAt: -1 });
    }

    res.json({
      workspace: {
        ...workspace.toJSON(),
        myRole: req.workspaceMember.role,
      },
      members: members
        .filter((m) => m.userId)
        .map((m) => ({
          id: String(m._id),
          userId: String(m.userId._id),
          name: m.userId.name,
          email: m.userId.email,
          role: m.role,
          joinedAt: m.joinedAt,
        })),
      invites: invites.map((inv) => inv.toJSON()),
    });
  })
);

router.patch(
  '/:workspaceId',
  requireWorkspaceRole(ROLES.ADMIN),
  asyncHandler(async (req, res) => {
    const { name } = parseSchema(createWorkspaceSchema, req.body);
    const workspace = await Workspace.findByIdAndUpdate(
      req.workspaceId,
      { $set: { name } },
      { new: true }
    );
    if (!workspace) {
      throw new AppError(404, 'Workspace not found', 'WORKSPACE_NOT_FOUND');
    }
    res.json({ workspace: workspace.toJSON() });
  })
);

router.post(
  '/:workspaceId/invites',
  requireWorkspaceRole(ROLES.ADMIN),
  asyncHandler(async (req, res) => {
    const { email, role, expiresInHours } = parseSchema(createInviteSchema, req.body);

    const hours = expiresInHours ?? env.inviteExpiryHours;
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
    const token = crypto.randomBytes(24).toString('hex');

    const invite = await WorkspaceInvite.create({
      workspaceId: req.workspaceId,
      token,
      email: email || null,
      role,
      expiresAt,
      maxUses: email ? 1 : null,
      createdById: req.user._id,
    });

    res.status(201).json({
      invite: invite.toJSON(),
      invitePath: `/invite/${token}`,
    });
  })
);

router.delete(
  '/:workspaceId/invites/:inviteId',
  requireWorkspaceRole(ROLES.ADMIN),
  asyncHandler(async (req, res) => {
    const inviteId = assertValidObjectId(req.params.inviteId, 'invite ID');
    const invite = await WorkspaceInvite.findOneAndUpdate(
      { _id: inviteId, workspaceId: req.workspaceId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
      { new: true }
    );
    if (!invite) {
      throw new AppError(404, 'Invite not found', 'INVITE_NOT_FOUND');
    }
    res.json({ ok: true });
  })
);

router.patch(
  '/:workspaceId/members/:memberId',
  requireWorkspaceRole(ROLES.ADMIN),
  asyncHandler(async (req, res) => {
    const memberId = assertValidObjectId(req.params.memberId, 'member ID');
    const { role: newRole } = parseSchema(updateRoleSchema, req.body);

    const target = await WorkspaceMember.findOne({
      _id: memberId,
      workspaceId: req.workspaceId,
    });

    if (!target) {
      throw new AppError(404, 'Workspace member not found', 'MEMBER_NOT_FOUND');
    }

    if (target.role === ROLES.OWNER) {
      throw new AppError(403, 'Workspace owner role cannot be changed', 'OWNER_IMMUTABLE');
    }

    // Admins cannot modify another Admin's role; only Owner can promote/demote Admins
    if (
      req.workspaceMember.role === ROLES.ADMIN &&
      (target.role === ROLES.ADMIN || newRole === ROLES.ADMIN)
    ) {
      throw new AppError(
        403,
        'Only workspace Owner can manage Admin roles',
        'ADMIN_MANAGEMENT_FORBIDDEN'
      );
    }

    target.role = newRole;
    await target.save();

    emitRoleUpdated(req.workspaceId, target.userId, newRole);

    res.json({
      member: {
        id: String(target._id),
        userId: String(target.userId),
        role: target.role,
      },
    });
  })
);

router.delete(
  '/:workspaceId/members/:memberId',
  requireWorkspaceRole(ROLES.VIEWER),
  asyncHandler(async (req, res) => {
    const memberId = assertValidObjectId(req.params.memberId, 'member ID');

    const target = await WorkspaceMember.findOne({
      _id: memberId,
      workspaceId: req.workspaceId,
    });

    if (!target) {
      throw new AppError(404, 'Workspace member not found', 'MEMBER_NOT_FOUND');
    }

    if (target.role === ROLES.OWNER) {
      throw new AppError(403, 'Workspace owner cannot be removed', 'OWNER_IMMUTABLE');
    }

    const isSelf = String(target.userId) === String(req.user._id);
    if (!isSelf && !canManageMembers(req.workspaceMember.role)) {
      throw new AppError(403, 'Insufficient permissions to remove member', 'INSUFFICIENT_ROLE');
    }

    if (!isSelf && req.workspaceMember.role === ROLES.ADMIN && target.role === ROLES.ADMIN) {
      throw new AppError(403, 'Only workspace Owner can remove an Admin', 'ADMIN_MANAGEMENT_FORBIDDEN');
    }

    await WorkspaceMember.deleteOne({ _id: target._id });

    // Immediately terminate active WebSocket access for the removed member
    emitAccessRevoked(req.workspaceId, target.userId);

    res.json({ ok: true, removedUserId: String(target.userId) });
  })
);

export default router;
