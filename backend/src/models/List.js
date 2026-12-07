import mongoose from 'mongoose';

const listSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    boardId: { type: mongoose.Schema.Types.ObjectId, ref: 'Board', required: true },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    position: { type: String, required: true },
    version: { type: Number, default: 1 },
    archivedAt: { type: Date, default: null },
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

listSchema.index({ boardId: 1, archivedAt: 1, position: 1 });

export const List = mongoose.model('List', listSchema);
