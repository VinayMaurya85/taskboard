import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, WorkspaceInvite } from '../../models/index.js';
import { requireAuth, signAccessToken } from '../../middleware/auth.js';
import { AppError, asyncHandler, parseSchema } from '../../utils/errors.js';

const router = Router();

const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

router.post(
  '/signup',
  asyncHandler(async (req, res) => {
    const { name, email, password } = parseSchema(signupSchema, req.body);

    const existing = await User.findOne({ email });
    if (existing) {
      throw new AppError(409, 'An account with this email already exists', 'EMAIL_TAKEN');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email, passwordHash });
    const token = signAccessToken(user._id);

    res.status(201).json({
      token,
      user: user.toJSON(),
    });
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = parseSchema(loginSchema, req.body);

    const user = await User.findOne({ email });
    if (!user) {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const token = signAccessToken(user._id);
    res.json({
      token,
      user: user.toJSON(),
    });
  })
);

router.post(
  '/logout',
  requireAuth,
  asyncHandler(async (_req, res) => {
    // JWT is discarded client-side; real-time sockets are closed by client disconnect
    res.json({ ok: true });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const pendingInvitesCount = await WorkspaceInvite.countDocuments({
      email: req.user.email,
      revokedAt: null,
      acceptedAt: null,
      expiresAt: { $gt: new Date() },
    });

    res.json({
      user: req.user.toJSON(),
      pendingInvitesCount,
    });
  })
);

export default router;
