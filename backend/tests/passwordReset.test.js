import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PasswordResetOtp } from '../src/models/index.js';
import { setMailSenderOverride } from '../src/utils/mailer.js';
import { signupUser, startTestServer } from './testHelper.js';

describe('Forgot Password OTP Flow', () => {
  let ctx;
  let sentEmails;

  beforeAll(async () => {
    ctx = await startTestServer('password_reset_test');
  });

  beforeEach(async () => {
    await ctx.clearDb();
    sentEmails = [];
    setMailSenderOverride(async (mail) => {
      sentEmails.push(mail);
    });
  });

  afterEach(() => {
    setMailSenderOverride(null);
  });

  afterAll(async () => {
    await ctx?.close();
  });

  it('sends OTP, verifies OTP, resets password, and allows login with the new password', async () => {
    await signupUser(ctx.api, {
      name: 'Vinay',
      email: 'vinay@example.com',
      password: 'OldPassword123',
    });

    const missingRes = await ctx.api
      .post('/api/auth/forgot-password')
      .send({ email: 'unknown@example.com' });
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.code).toBe('USER_NOT_FOUND');

    const forgotRes = await ctx.api
      .post('/api/auth/forgot-password')
      .send({ email: 'vinay@example.com' });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.ok).toBe(true);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe('vinay@example.com');
    expect(sentEmails[0].otp).toMatch(/^\d{6}$/);

    const otpDoc = await PasswordResetOtp.findOne({ email: 'vinay@example.com' });
    expect(otpDoc).toBeTruthy();
    expect(otpDoc.otpHash).not.toBe(sentEmails[0].otp);

    const verifyRes = await ctx.api
      .post('/api/auth/verify-otp')
      .send({ email: 'vinay@example.com', otp: sentEmails[0].otp });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.ok).toBe(true);
    expect(typeof verifyRes.body.resetToken).toBe('string');

    // Same OTP cannot be verified twice
    const reVerifyRes = await ctx.api
      .post('/api/auth/verify-otp')
      .send({ email: 'vinay@example.com', otp: sentEmails[0].otp });
    expect(reVerifyRes.status).toBe(400);

    const resetRes = await ctx.api
      .post('/api/auth/reset-password')
      .send({
        email: 'vinay@example.com',
        resetToken: verifyRes.body.resetToken,
        newPassword: 'NewPassword456',
      });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.ok).toBe(true);

    // Reset token cannot be reused
    const reuseResetRes = await ctx.api
      .post('/api/auth/reset-password')
      .send({
        email: 'vinay@example.com',
        resetToken: verifyRes.body.resetToken,
        newPassword: 'AnotherPassword789',
      });
    expect(reuseResetRes.status).toBe(400);

    const oldLoginRes = await ctx.api
      .post('/api/auth/login')
      .send({ email: 'vinay@example.com', password: 'OldPassword123' });
    expect(oldLoginRes.status).toBe(401);

    const newLoginRes = await ctx.api
      .post('/api/auth/login')
      .send({ email: 'vinay@example.com', password: 'NewPassword456' });
    expect(newLoginRes.status).toBe(200);
    expect(newLoginRes.body.token).toBeTruthy();
  });

  it('rejects expired OTP, invalidates older OTP on resend, and locks after 5 failed attempts', async () => {
    await signupUser(ctx.api, {
      name: 'User',
      email: 'user@example.com',
      password: 'Password123',
    });

    await ctx.api.post('/api/auth/forgot-password').send({ email: 'user@example.com' });
    const firstOtp = sentEmails[0].otp;

    // Resend invalidates the first OTP so only one active OTP remains
    await ctx.api.post('/api/auth/forgot-password').send({ email: 'user@example.com' });
    const secondOtp = sentEmails[1].otp;
    const activeCount = await PasswordResetOtp.countDocuments({
      email: 'user@example.com',
      usedAt: null,
    });
    expect(activeCount).toBe(1);

    const wrongOtp = secondOtp === '000000' ? '000001' : '000000';
    for (let i = 0; i < 4; i++) {
      const badRes = await ctx.api
        .post('/api/auth/verify-otp')
        .send({ email: 'user@example.com', otp: wrongOtp });
      expect(badRes.status).toBe(400);
      expect(badRes.body.code).toBe('INVALID_OTP');
    }
    const fifthBadRes = await ctx.api
      .post('/api/auth/verify-otp')
      .send({ email: 'user@example.com', otp: wrongOtp });
    expect(fifthBadRes.status).toBe(429);
    expect(fifthBadRes.body.code).toBe('OTP_ATTEMPTS_EXCEEDED');

    // Request fresh OTP and test expiration
    await ctx.api.post('/api/auth/forgot-password').send({ email: 'user@example.com' });
    const thirdOtp = sentEmails[2].otp;
    await PasswordResetOtp.updateMany(
      { email: 'user@example.com', usedAt: null },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const expiredRes = await ctx.api
      .post('/api/auth/verify-otp')
      .send({ email: 'user@example.com', otp: thirdOtp });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.code).toBe('OTP_EXPIRED');
  });
});
