import mongoose from 'mongoose';
import { ASSIGNABLE_ROLES, ROLES } from '../shared/index.js';

const workspaceInviteSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    token: { type: String, required: true, unique: true },
    email: { type: String, lowercase: true, trim: true, default: null, index: true },
    role: {
      type: String,
      enum: ASSIGNABLE_ROLES,
      required: true,
      default: ROLES.MEMBER,
    },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    acceptedByIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    maxUses: { type: Number, default: null },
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

export const WorkspaceInvite = mongoose.model('WorkspaceInvite', workspaceInviteSchema);
