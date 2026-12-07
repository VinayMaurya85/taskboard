import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { PasswordResetOtp, User, WorkspaceInvite } from '../../models/index.js';
import { requireAuth, signAccessToken } from '../../middleware/auth.js';
import { AppError, asyncHandler, parseSchema } from '../../utils/errors.js';
import { sendPasswordResetOtpEmail } from '../../utils/mailer.js';

const router = Router();
const MAX_OTP_ATTEMPTS = 5;

function hashResetValue(value) {
  return crypto.createHmac('sha256', env.jwtSecret).update(String(value)).digest('hex');
}

function safeHashEquals(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
});

const verifyOtpSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
});

const resetPasswordSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  resetToken: z.string().trim().min(1, 'Reset token is required'),
  newPassword: z.string().min(6, 'Password must be at least 6 characters').max(128),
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

router.post(
  '/forgot-password',
  asyncHandler(async (req, res) => {
    const { email } = parseSchema(forgotPasswordSchema, req.body);

    const user = await User.findOne({ email });
    if (!user) {
      throw new AppError(404, 'No account found with this email', 'USER_NOT_FOUND');
    }

    await PasswordResetOtp.updateMany(
      { email, usedAt: null },
      { $set: { usedAt: new Date() } }
    );

    const otp = String(crypto.randomInt(100000, 1000000));
    const expiresInMinutes = env.otpExpiryMinutes > 0 ? env.otpExpiryMinutes : 10;
    const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000);

    const otpDoc = await PasswordResetOtp.create({
      userId: user._id,
      email,
      otpHash: hashResetValue(`${email}:${otp}`),
      expiresAt,
    });

    try {
      await sendPasswordResetOtpEmail({
        to: user.email,
        name: user.name,
        otp,
        expiresInMinutes,
      });
    } catch (err) {
      await PasswordResetOtp.deleteOne({ _id: otpDoc._id });
      throw err;
    }

    res.json({
      ok: true,
      message: `OTP sent to ${email}`,
      expiresInMinutes,
    });
  })
);

router.post(
  '/verify-otp',
  asyncHandler(async (req, res) => {
    const { email, otp } = parseSchema(verifyOtpSchema, req.body);

    const record = await PasswordResetOtp.findOne({ email, usedAt: null }).sort({ createdAt: -1 });
    if (!record) {
      throw new AppError(400, 'No active OTP found. Please request a new OTP.', 'OTP_NOT_FOUND');
    }
    if (record.verifiedAt) {
      throw new AppError(400, 'This OTP has already been verified. Please request a new one.', 'OTP_ALREADY_USED');
    }
    if (record.expiresAt <= new Date()) {
      record.usedAt = new Date();
      await record.save();
      throw new AppError(400, 'OTP has expired. Please request a new one.', 'OTP_EXPIRED');
    }
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.usedAt = new Date();
      await record.save();
      throw new AppError(429, 'Too many invalid attempts. Please request a new OTP.', 'OTP_ATTEMPTS_EXCEEDED');
    }

    const expectedHash = hashResetValue(`${email}:${otp}`);
    if (!safeHashEquals(record.otpHash, expectedHash)) {
      record.attempts += 1;
      const exhausted = record.attempts >= MAX_OTP_ATTEMPTS;
      if (exhausted) {
        record.usedAt = new Date();
      }
      await record.save();
      throw new AppError(
        exhausted ? 429 : 400,
        exhausted
          ? 'Too many invalid attempts. Please request a new OTP.'
          : `Invalid OTP. ${MAX_OTP_ATTEMPTS - record.attempts} attempt(s) remaining.`,
        exhausted ? 'OTP_ATTEMPTS_EXCEEDED' : 'INVALID_OTP'
      );
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetWindowMinutes = env.otpExpiryMinutes > 0 ? env.otpExpiryMinutes : 10;
    record.verifiedAt = new Date();
    record.resetTokenHash = hashResetValue(`${email}:${resetToken}`);
    record.expiresAt = new Date(Date.now() + resetWindowMinutes * 60 * 1000);
    await record.save();

    res.json({
      ok: true,
      message: 'OTP verified successfully',
      resetToken,
    });
  })
);

router.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const { email, resetToken, newPassword } = parseSchema(resetPasswordSchema, req.body);

    const record = await PasswordResetOtp.findOne({
      email,
      usedAt: null,
      verifiedAt: { $ne: null },
      resetTokenHash: { $ne: null },
    }).sort({ createdAt: -1 });

    if (!record) {
      throw new AppError(
        400,
        'Invalid or expired password reset session. Please request a new OTP.',
        'INVALID_RESET_TOKEN'
      );
    }
    if (record.expiresAt <= new Date()) {
      record.usedAt = new Date();
      await record.save();
      throw new AppError(400, 'Reset session has expired. Please request a new OTP.', 'RESET_TOKEN_EXPIRED');
    }

    const expectedTokenHash = hashResetValue(`${email}:${resetToken}`);
    if (!safeHashEquals(record.resetTokenHash, expectedTokenHash)) {
      throw new AppError(400, 'Invalid password reset token.', 'INVALID_RESET_TOKEN');
    }

    const user = await User.findById(record.userId);
    if (!user || user.email !== email) {
      throw new AppError(404, 'User account not found', 'USER_NOT_FOUND');
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    await user.save();

    await PasswordResetOtp.updateMany(
      { userId: user._id, usedAt: null },
      { $set: { usedAt: new Date() } }
    );

    res.json({
      ok: true,
      message: 'Password reset successfully. You can now log in with your new password.',
    });
  })
);

export default router;
