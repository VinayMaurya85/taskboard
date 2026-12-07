import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROLES } from '../src/shared/index.js';
import { WorkspaceInvite } from '../src/models/index.js';
import { connectWsClient, signupUser, startTestServer } from './testHelper.js';

describe('Permissions, Security Isolation & Immediate Revocation', () => {
  let ctx;

  beforeAll(async () => {
    ctx = await startTestServer('permissions_test');
  });

  beforeEach(async () => {
    await ctx.clearDb();
  });

  afterAll(async () => {
    await ctx?.close();
  });

  it('enforces Owner, Admin, Member, and Viewer permissions on REST and WebSocket, blocks cross-workspace access, and revokes removed members live', async () => {
    const owner = await signupUser(ctx.api, { name: 'Owner', email: 'owner@t.com' });
    const admin = await signupUser(ctx.api, { name: 'Admin', email: 'admin@t.com' });
    const member = await signupUser(ctx.api, { name: 'Member', email: 'member@t.com' });
    const viewer = await signupUser(ctx.api, { name: 'Viewer', email: 'viewer@t.com' });
    const outsider = await signupUser(ctx.api, { name: 'Outsider', email: 'outsider@t.com' });

    // Owner creates workspace & board
    const wsRes = await ctx.api
      .post('/api/workspaces')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ name: 'Team Alpha' });
    expect(wsRes.status).toBe(201);
    const workspaceId = wsRes.body.workspace.id;

    const boardRes = await ctx.api
      .post(`/api/workspaces/${workspaceId}/boards`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ title: 'Roadmap' });
    expect(boardRes.status).toBe(201);
    const boardId = boardRes.body.board.id;

    // Invite Admin, Member, Viewer via expiring invite tokens
    const joinWithRole = async (userObj, role) => {
      const invRes = await ctx.api
        .post(`/api/workspaces/${workspaceId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role, expiresInHours: 24 });
      expect(invRes.status).toBe(201);
      const token = invRes.body.invite.token;
      const accRes = await ctx.api
        .post(`/api/invites/${token}/accept`)
        .set('Authorization', `Bearer ${userObj.token}`);
      expect(accRes.status).toBe(200);
    };

    await joinWithRole(admin, ROLES.ADMIN);
    await joinWithRole(member, ROLES.MEMBER);
    await joinWithRole(viewer, ROLES.VIEWER);

    // Expired invite cannot be accepted
    const expInv = await ctx.api
      .post(`/api/workspaces/${workspaceId}/invites`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ role: ROLES.MEMBER, expiresInHours: 1 });
    await WorkspaceInvite.updateOne(
      { _id: expInv.body.invite.id },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } }
    );
    const expiredAccept = await ctx.api
      .post(`/api/invites/${expInv.body.invite.token}/accept`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(expiredAccept.status).toBe(410);

    // Outsider cannot read workspace or board (REST or WS)
    const outWs = await ctx.api
      .get(`/api/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outWs.status).toBe(403);

    const outBoard = await ctx.api
      .get(`/api/boards/${boardId}`)
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(outBoard.status).toBe(403);

    const outClient = await connectWsClient(ctx.wsBaseUrl, outsider.token);
    outClient.ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
    const forbiddenErr = await outClient.waitFor((m) => m.type === 'error');
    expect(forbiddenErr.code).toBe('WORKSPACE_FORBIDDEN');
    outClient.ws.close();

    // Viewer can read board, but CANNOT create/edit via REST or WS
    const viewerBoard = await ctx.api
      .get(`/api/boards/${boardId}`)
      .set('Authorization', `Bearer ${viewer.token}`);
    expect(viewerBoard.status).toBe(200);
    const firstListId = viewerBoard.body.lists[0].id;

    const viewerRestCreate = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${viewer.token}`)
      .send({ type: 'card.create', payload: { listId: firstListId, title: 'Hacked card' } });
    expect(viewerRestCreate.status).toBe(403);

    const viewerClient = await connectWsClient(ctx.wsBaseUrl, viewer.token);
    viewerClient.ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
    await viewerClient.waitFor((m) => m.type === 'board.subscribed');

    const viewerWsMutate = await viewerClient.sendMutate(boardId, 'card.create', {
      listId: firstListId,
      title: 'WS Hacked card',
    });
    expect(viewerWsMutate.ok).toBe(false);
    expect(viewerWsMutate.statusCode).toBe(403);
    viewerClient.ws.close();

    // Member can create cards, but CANNOT create invites
    const memberInviteAttempt = await ctx.api
      .post(`/api/workspaces/${workspaceId}/invites`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ role: ROLES.VIEWER });
    expect(memberInviteAttempt.status).toBe(403);

    const memberCreateCard = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ type: 'card.create', payload: { listId: firstListId, title: 'Valid member card' } });
    expect(memberCreateCard.status).toBe(200);

    // Admin can create invites
    const adminInvite = await ctx.api
      .post(`/api/workspaces/${workspaceId}/invites`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ role: ROLES.VIEWER });
    expect(adminInvite.status).toBe(201);

    // Immediate revocation: Member is connected live on WS, Owner removes Member -> immediate kick-out
    const memberClient = await connectWsClient(ctx.wsBaseUrl, member.token);
    memberClient.ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
    await memberClient.waitFor((m) => m.type === 'board.subscribed');

    const wsDetail = await ctx.api
      .get(`/api/workspaces/${workspaceId}`)
      .set('Authorization', `Bearer ${owner.token}`);
    const memberRecord = wsDetail.body.members.find((m) => m.userId === member.user.id);

    const delRes = await ctx.api
      .delete(`/api/workspaces/${workspaceId}/members/${memberRecord.id}`)
      .set('Authorization', `Bearer ${owner.token}`);
    expect(delRes.status).toBe(200);

    const revokedEvent = await memberClient.waitFor((m) => m.type === 'workspace.accessRevoked');
    expect(revokedEvent.workspaceId).toBe(workspaceId);

    // Any subsequent WS mutation from removed member is rejected immediately
    const postRemovalMutate = await memberClient.sendMutate(boardId, 'card.create', {
      listId: firstListId,
      title: 'After removal',
    });
    expect(postRemovalMutate.ok).toBe(false);
    expect(postRemovalMutate.statusCode).toBe(403);
    memberClient.ws.close();
  });
});
