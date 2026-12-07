import { Router } from 'express';
import { WorkspaceInvite, WorkspaceMember } from '../../models/index.js';
import { requireAuth } from '../../middleware/auth.js';
import { AppError, asyncHandler } from '../../utils/errors.js';

const router = Router();

router.get(
  '/pending',
  requireAuth,
  asyncHandler(async (req, res) => {
    const invites = await WorkspaceInvite.find({
      email: req.user.email,
      revokedAt: null,
      acceptedAt: null,
      expiresAt: { $gt: new Date() },
    })
      .populate('workspaceId', 'name')
      .sort({ createdAt: -1 });

    res.json({
      invites: invites
        .filter((inv) => inv.workspaceId)
        .map((inv) => ({
          id: String(inv._id),
          token: inv.token,
          workspaceId: String(inv.workspaceId._id),
          workspaceName: inv.workspaceId.name,
          role: inv.role,
          expiresAt: inv.expiresAt,
        })),
    });
  })
);

router.get(
  '/:token',
  asyncHandler(async (req, res) => {
    const invite = await WorkspaceInvite.findOne({ token: req.params.token }).populate(
      'workspaceId',
      'name'
    );

    if (!invite || !invite.workspaceId) {
      throw new AppError(404, 'Invite link is invalid', 'INVITE_NOT_FOUND');
    }

    const isExpired = invite.expiresAt <= new Date();
    const isRevoked = Boolean(invite.revokedAt);
    const isExhausted =
      invite.maxUses != null && invite.acceptedByIds.length >= invite.maxUses;

    res.json({
      invite: {
        workspaceName: invite.workspaceId.name,
        role: invite.role,
        requiresEmailMatch: Boolean(invite.email),
        expiresAt: invite.expiresAt,
        isValid: !isExpired && !isRevoked && !isExhausted,
        reason: isRevoked
          ? 'This invite has been revoked'
          : isExpired
            ? 'This invite link has expired'
            : isExhausted
              ? 'This invite has already been used'
              : null,
      },
    });
  })
);

router.post(
  '/:token/accept',
  requireAuth,
  asyncHandler(async (req, res) => {
    const invite = await WorkspaceInvite.findOne({ token: req.params.token });
    if (!invite) {
      throw new AppError(404, 'Invite link not found', 'INVITE_NOT_FOUND');
    }
    if (invite.revokedAt) {
      throw new AppError(410, 'This invite has been revoked', 'INVITE_REVOKED');
    }
    if (invite.expiresAt <= new Date()) {
      throw new AppError(410, 'This invite link has expired', 'INVITE_EXPIRED');
    }
    if (invite.maxUses != null && invite.acceptedByIds.length >= invite.maxUses) {
      throw new AppError(410, 'This invite has already been used', 'INVITE_EXHAUSTED');
    }
    if (invite.email && invite.email.toLowerCase() !== req.user.email.toLowerCase()) {
      throw new AppError(
        403,
        'This invite was issued for a different email address',
        'INVITE_EMAIL_MISMATCH'
      );
    }

    let member = await WorkspaceMember.findOne({
      workspaceId: invite.workspaceId,
      userId: req.user._id,
    });

    if (!member) {
      member = await WorkspaceMember.create({
        workspaceId: invite.workspaceId,
        userId: req.user._id,
        role: invite.role,
      });
    }

    if (!invite.acceptedByIds.some((id) => String(id) === String(req.user._id))) {
      invite.acceptedByIds.push(req.user._id);
    }
    if (invite.maxUses === 1) {
      invite.acceptedAt = new Date();
    }
    await invite.save();

    res.json({
      workspaceId: String(invite.workspaceId),
      role: member.role,
    });
  })
);

export default router;
