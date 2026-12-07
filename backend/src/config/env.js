import dotenv from 'dotenv';

dotenv.config();

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 4000),
  mongodbUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  clientOrigin: process.env.CLIENT_ORIGIN || '',
  inviteExpiryHours: Number(process.env.INVITE_EXPIRY_HOURS || 48),
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: process.env.SMTP_SECURE === 'true' || Number(process.env.SMTP_PORT) === 465,
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  smtpFrom: process.env.SMTP_FROM || process.env.SMTP_USER || '',
  otpExpiryMinutes: Number(process.env.OTP_EXPIRY_MINUTES || 10),
};

if (env.nodeEnv !== 'test') {
  if (!env.mongodbUri) {
    throw new Error('Missing MONGODB_URI in backend/.env');
  }
  if (!env.jwtSecret) {
    throw new Error('Missing JWT_SECRET in backend/.env');
  }
} else {
  env.jwtSecret = env.jwtSecret || 'test-jwt-secret';
}
