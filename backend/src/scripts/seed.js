import bcrypt from 'bcryptjs';
import { generateNKeysBetween, NOTIFICATION_TYPES, ROLES } from '../shared/index.js';
import { connectDB, disconnectDB } from '../config/db.js';
import {
  ActivityLog,
  Board,
  Card,
  Comment,
  Label,
  List,
  Notification,
  User,
  Workspace,
  WorkspaceMember,
} from '../models/index.js';

const DEMO_PASSWORD = 'Password123!';

async function seed() {
  await connectDB();
  console.log('[Seed] Connected to MongoDB');

  const existingOwner = await User.findOne({ email: 'owner@demo.com' });
  if (existingOwner && !process.argv.includes('--reset')) {
    console.log('[Seed] Demo accounts already exist. Pass --reset to recreate.');
    await disconnectDB();
    return;
  }

  if (process.argv.includes('--reset')) {
    const demoEmails = ['owner@demo.com', 'admin@demo.com', 'member@demo.com', 'viewer@demo.com'];
    const users = await User.find({ email: { $in: demoEmails } }).select('_id');
    const userIds = users.map((u) => u._id);
    const ownedWorkspaces = await Workspace.find({ ownerId: { $in: userIds } }).select('_id');
    const wsIds = ownedWorkspaces.map((w) => w._id);

    await Promise.all([
      Notification.deleteMany({ workspaceId: { $in: wsIds } }),
      ActivityLog.deleteMany({ workspaceId: { $in: wsIds } }),
      Comment.deleteMany({ workspaceId: { $in: wsIds } }),
      Card.deleteMany({ workspaceId: { $in: wsIds } }),
      Label.deleteMany({ workspaceId: { $in: wsIds } }),
      List.deleteMany({ workspaceId: { $in: wsIds } }),
      Board.deleteMany({ workspaceId: { $in: wsIds } }),
      WorkspaceMember.deleteMany({ workspaceId: { $in: wsIds } }),
      Workspace.deleteMany({ _id: { $in: wsIds } }),
      User.deleteMany({ email: { $in: demoEmails } }),
    ]);
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const [owner, admin, member, viewer] = await User.insertMany([
    { name: 'Demo Owner', email: 'owner@demo.com', passwordHash },
    { name: 'Demo Admin', email: 'admin@demo.com', passwordHash },
    { name: 'Demo Member', email: 'member@demo.com', passwordHash },
    { name: 'Demo Viewer', email: 'viewer@demo.com', passwordHash },
  ]);

  const workspace = await Workspace.create({
    name: 'Acme Product Team (Demo)',
    ownerId: owner._id,
  });

  await WorkspaceMember.insertMany([
    { workspaceId: workspace._id, userId: owner._id, role: ROLES.OWNER },
    { workspaceId: workspace._id, userId: admin._id, role: ROLES.ADMIN },
    { workspaceId: workspace._id, userId: member._id, role: ROLES.MEMBER },
    { workspaceId: workspace._id, userId: viewer._id, role: ROLES.VIEWER },
  ]);

  const board = await Board.create({
    workspaceId: workspace._id,
    title: 'Product Launch Roadmap',
    seq: 5,
    createdById: owner._id,
  });

  const listPositions = generateNKeysBetween(null, null, 3);
  const [todoList, doingList, doneList] = await List.insertMany([
    { workspaceId: workspace._id, boardId: board._id, title: 'To Do', position: listPositions[0] },
    { workspaceId: workspace._id, boardId: board._id, title: 'In Progress', position: listPositions[1] },
    { workspaceId: workspace._id, boardId: board._id, title: 'Done', position: listPositions[2] },
  ]);

  const [bugLabel, featureLabel, urgentLabel] = await Label.insertMany([
    { workspaceId: workspace._id, boardId: board._id, name: 'Bug', color: 'rose' },
    { workspaceId: workspace._id, boardId: board._id, name: 'Feature', color: 'sky' },
    { workspaceId: workspace._id, boardId: board._id, name: 'Urgent', color: 'amber' },
  ]);

  const todoPos = generateNKeysBetween(null, null, 2);
  const doingPos = generateNKeysBetween(null, null, 2);
  const donePos = generateNKeysBetween(null, null, 1);

  const in12Hours = new Date(Date.now() + 12 * 60 * 60 * 1000);
  const in3Days = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

  const cards = await Card.insertMany([
    {
      workspaceId: workspace._id,
      boardId: board._id,
      listId: todoList._id,
      title: 'Finalize onboarding flow',
      description: 'Review **welcome modal** copy and add `- Quick links` for invite acceptance.',
      position: todoPos[0],
      dueDate: in12Hours,
      assigneeIds: [member._id],
      labelIds: [featureLabel._id, urgentLabel._id],
      checklist: [
        { text: 'Design empty workspace state', isDone: true, position: 'F' },
        { text: 'Test expiring invite link', isDone: false, position: 'V' },
      ],
      createdById: owner._id,
    },
    {
      workspaceId: workspace._id,
      boardId: board._id,
      listId: todoList._id,
      title: 'Fix Safari drag scroll jitter',
      description: 'Pointer sensor needs `distance: 6` threshold before starting drag.',
      position: todoPos[1],
      dueDate: in3Days,
      assigneeIds: [admin._id],
      labelIds: [bugLabel._id],
      checklist: [],
      createdById: admin._id,
    },
    {
      workspaceId: workspace._id,
      boardId: board._id,
      listId: doingList._id,
      title: 'Build WebSocket reconnection backoff',
      description: 'Automatically flush IndexedDB `outbox` on reconnect.',
      position: doingPos[0],
      assigneeIds: [owner._id, member._id],
      labelIds: [featureLabel._id],
      checklist: [
        { text: 'Exponential backoff timer', isDone: true, position: 'F' },
        { text: 'Conflict toast banner', isDone: true, position: 'V' },
      ],
      createdById: member._id,
    },
    {
      workspaceId: workspace._id,
      boardId: board._id,
      listId: doingList._id,
      title: 'Run 50-user concurrency benchmark',
      description: 'Verify identical board convergence across all 50 WebSocket clients.',
      position: doingPos[1],
      assigneeIds: [owner._id],
      labelIds: [urgentLabel._id],
      checklist: [],
      createdById: owner._id,
    },
    {
      workspaceId: workspace._id,
      boardId: board._id,
      listId: doneList._id,
      title: 'Configure MongoDB Atlas & RBAC guards',
      description: 'Server-side role verification for Owner, Admin, Member, Viewer.',
      position: donePos[0],
      assigneeIds: [admin._id],
      labelIds: [featureLabel._id],
      checklist: [],
      createdById: owner._id,
    },
  ]);

  await Comment.create({
    workspaceId: workspace._id,
    boardId: board._id,
    cardId: cards[0]._id,
    authorId: owner._id,
    body: 'Hey @Demo Member please prioritize this before tomorrow!',
    mentions: [member._id],
  });

  await ActivityLog.create({
    workspaceId: workspace._id,
    boardId: board._id,
    cardId: cards[0]._id,
    actorId: owner._id,
    actionType: 'CREATED',
    entityType: 'CARD',
    entityId: cards[0]._id,
    summary: 'Demo Owner seeded demo workspace board',
    boardSeq: 5,
  });

  await Notification.create({
    userId: member._id,
    workspaceId: workspace._id,
    boardId: board._id,
    cardId: cards[0]._id,
    actorId: owner._id,
    type: NOTIFICATION_TYPES.ASSIGNED,
    message: 'Demo Owner assigned you to "Finalize onboarding flow"',
  });

  console.log('[Seed] Seeded Demo Workspace & 4 Role Accounts successfully!');
  console.log('       owner@demo.com / admin@demo.com / member@demo.com / viewer@demo.com');
  console.log('       Password: Password123!');
  await disconnectDB();
}

seed().catch((err) => {
  console.error('[Seed] Error:', err);
  process.exit(1);
});
