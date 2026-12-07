import mongoose from 'mongoose';

const processedMutationSchema = new mongoose.Schema({
  clientMutationId: { type: String, required: true, unique: true },
  boardId: { type: mongoose.Schema.Types.ObjectId, ref: 'Board', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  result: { type: mongoose.Schema.Types.Mixed, required: true },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 7 },
});

export const ProcessedMutation = mongoose.model('ProcessedMutation', processedMutationSchema);
