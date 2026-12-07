import mongoose from 'mongoose';
import { env } from './env.js';

export async function connectDB(uri = env.mongodbUri) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  if (!globalThis.__mongooseConnectPromise) {
    globalThis.__mongooseConnectPromise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 8000,
      })
      .finally(() => {
        globalThis.__mongooseConnectPromise = null;
      });
  }

  await globalThis.__mongooseConnectPromise;
  return mongoose.connection;
}

export async function disconnectDB() {
  globalThis.__mongooseConnectPromise = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
