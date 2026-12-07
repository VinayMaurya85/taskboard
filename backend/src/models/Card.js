import mongoose from 'mongoose';

const checklistItemSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 300 },
    isDone: { type: Boolean, default: false },
    position: { type: String, required: true },
  },
  {
    _id: true,
    toJSON: {
      transform(_doc, ret) {
        ret.id = String(ret._id);
        delete ret._id;
        return ret;
      },
    },
  }
);

const cardSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    boardId: { type: mongoose.Schema.Types.ObjectId, ref: 'Board', required: true },
    listId: { type: mongoose.Schema.Types.ObjectId, ref: 'List', required: true },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
    description: { type: String, default: '', maxlength: 20000 },
    position: { type: String, required: true },
    dueDate: { type: Date, default: null },
    dueSoonNotifiedAt: { type: Date, default: null },
    assigneeIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    labelIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Label' }],
    checklist: [checklistItemSchema],
    fieldVersions: {
      title: { type: Number, default: 1 },
      description: { type: Number, default: 1 },
      dueDate: { type: Number, default: 1 },
      position: { type: Number, default: 1 },
    },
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

cardSchema.index({ boardId: 1, listId: 1, archivedAt: 1, position: 1 });
cardSchema.index({ dueDate: 1, archivedAt: 1 });

export const Card = mongoose.model('Card', cardSchema);
