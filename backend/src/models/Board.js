import mongoose from 'mongoose';

const boardSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    seq: { type: Number, default: 0 },
    archivedAt: { type: Date, default: null },
    createdById: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  {
    timestamps: true,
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

boardSchema.index({ workspaceId: 1, archivedAt: 1 });

export const Board = mongoose.model('Board', boardSchema);
