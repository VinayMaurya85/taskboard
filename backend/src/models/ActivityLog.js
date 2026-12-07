import mongoose from 'mongoose';

const activityLogSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    boardId: { type: mongoose.Schema.Types.ObjectId, ref: 'Board', required: true },
    cardId: { type: mongoose.Schema.Types.ObjectId, ref: 'Card', default: null },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    actionType: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
    summary: { type: String, required: true },
    beforeSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    afterSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    undoneAt: { type: Date, default: null },
    boardSeq: { type: Number, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  {
    toJSON: {
      transform(_doc, ret) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

activityLogSchema.index({ boardId: 1, boardSeq: -1 });
activityLogSchema.index({ cardId: 1, createdAt: -1 });
activityLogSchema.index({ boardId: 1, actorId: 1, undoneAt: 1, boardSeq: -1 });

export const ActivityLog = mongoose.model('ActivityLog', activityLogSchema);
