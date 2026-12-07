import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

let mailSenderOverride = null;
let cachedTransporter = null;
let cachedKey = '';

export function setMailSenderOverride(fn) {
  mailSenderOverride = typeof fn === 'function' ? fn : null;
}

function resolveSmtpConfig() {
  const user = env.smtpUser.trim();
  const pass = env.smtpPass;
  let host = env.smtpHost.trim();
  if (!host && user.toLowerCase().endsWith('@gmail.com')) {
    host = 'smtp.gmail.com';
  }
  if (!host || !user || !pass) {
    return null;
  }
  const port = env.smtpPort || 587;
  const secure = env.smtpSecure || port === 465;
  const from = env.smtpFrom.trim() || user;
  return { host, port, secure, user, pass, from };
}

function getTransporter(smtp) {
  const key = `${smtp.host}:${smtp.port}:${smtp.secure}:${smtp.user}`;
  if (!cachedTransporter || cachedKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
    });
    cachedKey = key;
  }
  return cachedTransporter;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendPasswordResetOtpEmail({ to, name, otp, expiresInMinutes }) {
  const payload = { to, name, otp, expiresInMinutes };

  if (mailSenderOverride) {
    await mailSenderOverride(payload);
    return { delivered: true, mode: 'override' };
  }

  const smtp = resolveSmtpConfig();
  if (!smtp) {
    if (env.nodeEnv === 'development') {
      console.warn(`[DEV Mailer] SMTP not configured. Password reset OTP for ${to}: ${otp}`);
      return { delivered: false, mode: 'console' };
    }
    throw new AppError(
      503,
      'Email service is not configured on the server. Set SMTP_HOST, SMTP_USER, and SMTP_PASS.',
      'EMAIL_NOT_CONFIGURED'
    );
  }

  const safeName = escapeHtml(name || 'there');
  const safeOtp = escapeHtml(otp);
  const subject = `${otp} is your SyncBoard password reset OTP`;
  const text = [
    `Hi ${name || 'there'},`,
    '',
    `Your SyncBoard password reset OTP is: ${otp}`,
    `This code expires in ${expiresInMinutes} minutes.`,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #0f172a; color: #e2e8f0; border-radius: 12px;">
      <h2 style="margin: 0 0 12px; color: #ffffff;">SyncBoard Password Reset</h2>
      <p style="margin: 0 0 16px; color: #cbd5e1;">Hi ${safeName},</p>
      <p style="margin: 0 0 16px; color: #cbd5e1;">Use the OTP below to reset your password. It is valid for <strong>${expiresInMinutes} minutes</strong>.</p>
      <div style="background: #1e293b; border: 1px solid #4f46e5; border-radius: 10px; padding: 16px; text-align: center; margin: 20px 0;">
        <span style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #ffffff;">${safeOtp}</span>
      </div>
      <p style="margin: 0; font-size: 12px; color: #94a3b8;">If you didn't request this, you can safely ignore this email.</p>
    </div>
  `;

  try {
    const transporter = getTransporter(smtp);
    await transporter.sendMail({
      from: smtp.from,
      to,
      subject,
      text,
      html,
    });
    return { delivered: true, mode: 'smtp' };
  } catch (err) {
    console.error('[Mailer Error]', err);
    throw new AppError(
      502,
      'Failed to send OTP email. Please check email server settings.',
      'EMAIL_SEND_FAILED'
    );
  }
}
