import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { comparePositions, ROLES } from '../src/shared/index.js';
import { connectWsClient, signupUser, startTestServer } from './testHelper.js';

describe('Real-Time Concurrency, Card Ordering, Offline Sync & Undo', () => {
  let ctx;

  beforeAll(async () => {
    ctx = await startTestServer('collab_test');
  });

  beforeEach(async () => {
    await ctx.clearDb();
  });

  afterAll(async () => {
    await ctx?.close();
  });

  async function setupTwoMembersOnBoard() {
    const alice = await signupUser(ctx.api, { name: 'Alice', email: 'alice@c.com' });
    const bob = await signupUser(ctx.api, { name: 'Bob', email: 'bob@c.com' });

    const wsRes = await ctx.api
      .post('/api/workspaces')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ name: 'Collab WS' });
    const workspaceId = wsRes.body.workspace.id;

    const invRes = await ctx.api
      .post(`/api/workspaces/${workspaceId}/invites`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ role: ROLES.MEMBER });
    await ctx.api
      .post(`/api/invites/${invRes.body.invite.token}/accept`)
      .set('Authorization', `Bearer ${bob.token}`);

    const boardRes = await ctx.api
      .post(`/api/workspaces/${workspaceId}/boards`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ title: 'Sprint Board' });
    const boardId = boardRes.body.board.id;

    const snap = await ctx.api
      .get(`/api/boards/${boardId}`)
      .set('Authorization', `Bearer ${alice.token}`);

    return {
      alice,
      bob,
      workspaceId,
      boardId,
      lists: snap.body.lists,
    };
  }

  it('merges simultaneous edits to different fields on the same card and handles same-field conflict deterministically', async () => {
    const { alice, bob, boardId, lists } = await setupTwoMembersOnBoard();
    const listId = lists[0].id;

    const createRes = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ type: 'card.create', payload: { listId, title: 'Initial Title' } });
    const cardId = createRes.body.data.card.id;

    const aliceWs = await connectWsClient(ctx.wsBaseUrl, alice.token);
    const bobWs = await connectWsClient(ctx.wsBaseUrl, bob.token);

    aliceWs.ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
    bobWs.ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
    await Promise.all([
      aliceWs.waitFor((m) => m.type === 'board.subscribed'),
      bobWs.waitFor((m) => m.type === 'board.subscribed'),
    ]);

    // 1. Different fields edited concurrently (title vs description)
    const dueIso = new Date(Date.now() + 86400_000).toISOString();
    const [ackA, ackB] = await Promise.all([
      aliceWs.sendMutate(boardId, 'card.updateField', {
        cardId,
        field: 'title',
        value: 'Alice Updated Title',
        expectedFieldVersion: 1,
      }),
      bobWs.sendMutate(boardId, 'card.updateField', {
        cardId,
        field: 'dueDate',
        value: dueIso,
        expectedFieldVersion: 1,
      }),
    ]);

    expect(ackA.ok).toBe(true);
    expect(ackB.ok).toBe(true);

    const afterDiff = await ctx.api
      .get(`/api/boards/${boardId}`)
      .set('Authorization', `Bearer ${alice.token}`);
    const mergedCard = afterDiff.body.cards.find((c) => c.id === cardId);
    expect(mergedCard.title).toBe('Alice Updated Title');
    expect(new Date(mergedCard.dueDate).toISOString()).toBe(dueIso);

    // 2. Same field edited concurrently with stale expectedFieldVersion
    const [sameA, sameB] = await Promise.all([
      aliceWs.sendMutate(boardId, 'card.updateField', {
        cardId,
        field: 'title',
        value: 'Title V3 By Alice',
        expectedFieldVersion: 2,
      }),
      bobWs.sendMutate(boardId, 'card.updateField', {
        cardId,
        field: 'title',
        value: 'Title V3 By Bob',
        expectedFieldVersion: 2,
      }),
    ]);

    const acks = [sameA, sameB];
    const successes = acks.filter((a) => a.ok);
    const conflicts = acks.filter((a) => !a.ok && a.conflict);
    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].conflictInfo.attemptedValue).toBeDefined();

    // Both Alice and Bob reading the board see identical final title
    const [snapAlice, snapBob] = await Promise.all([
      ctx.api.get(`/api/boards/${boardId}`).set('Authorization', `Bearer ${alice.token}`),
      ctx.api.get(`/api/boards/${boardId}`).set('Authorization', `Bearer ${bob.token}`),
    ]);
    expect(snapAlice.body.cards[0].title).toBe(snapBob.body.cards[0].title);

    aliceWs.ws.close();
    bobWs.ws.close();
  });

  it('keeps identical card order when two users move cards in the same list simultaneously', async () => {
    const { alice, bob, boardId, lists } = await setupTwoMembersOnBoard();
    const listId = lists[0].id;

    const cardIds = [];
    for (const title of ['C1', 'C2', 'C3', 'C4']) {
      const r = await ctx.api
        .post(`/api/boards/${boardId}/mutations`)
        .set('Authorization', `Bearer ${alice.token}`)
        .send({ type: 'card.create', payload: { listId, title } });
      cardIds.push(r.body.data.card.id);
    }

    const aliceWs = await connectWsClient(ctx.wsBaseUrl, alice.token);
    const bobWs = await connectWsClient(ctx.wsBaseUrl, bob.token);
    aliceWs.ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
    bobWs.ws.send(JSON.stringify({ type: 'board.subscribe', boardId }));
    await Promise.all([
      aliceWs.waitFor((m) => m.type === 'board.subscribed'),
      bobWs.waitFor((m) => m.type === 'board.subscribed'),
    ]);

    // 10 rounds of simultaneous moves inside the same list
    for (let i = 0; i < 10; i++) {
      const [mA, mB] = await Promise.all([
        aliceWs.sendMutate(boardId, 'card.move', {
          cardId: cardIds[i % 4],
          targetListId: listId,
          afterCardId: cardIds[(i + 2) % 4],
          fallbackIndex: 0,
        }),
        bobWs.sendMutate(boardId, 'card.move', {
          cardId: cardIds[(i + 1) % 4],
          targetListId: listId,
          beforeCardId: cardIds[(i + 3) % 4],
          fallbackIndex: 3,
        }),
      ]);
      expect(mA.ok).toBe(true);
      expect(mB.ok).toBe(true);
    }

    const [snapAlice, snapBob] = await Promise.all([
      ctx.api.get(`/api/boards/${boardId}`).set('Authorization', `Bearer ${alice.token}`),
      ctx.api.get(`/api/boards/${boardId}`).set('Authorization', `Bearer ${bob.token}`),
    ]);

    const aliceOrder = snapAlice.body.cards.sort(comparePositions).map((c) => c.id);
    const bobOrder = snapBob.body.cards.sort(comparePositions).map((c) => c.id);
    expect(aliceOrder).toEqual(bobOrder);

    // Every position must be strictly increasing
    for (let i = 1; i < snapAlice.body.cards.length; i++) {
      expect(snapAlice.body.cards[i - 1].position < snapAlice.body.cards[i].position).toBe(true);
    }

    aliceWs.ws.close();
    bobWs.ws.close();
  });

  it('syncs offline edits after reconnect and resolves offline conflicts predictably', async () => {
    const { alice, bob, boardId, lists } = await setupTwoMembersOnBoard();
    const listId = lists[0].id;

    // Seed an existing card
    const existingRes = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ type: 'card.create', payload: { listId, title: 'Original Card' } });
    const existingCardId = existingRes.body.data.card.id;

    // Meanwhile Bob edits that existing card's title online while Alice is offline
    await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({
        type: 'card.updateField',
        payload: {
          cardId: existingCardId,
          field: 'title',
          value: 'Bob Online Title',
          expectedFieldVersion: 1,
        },
      });

    // Alice reconnects and replays her offline outbox:
    // 1. Offline card creation with tempId
    const offlineCreate = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        clientMutationId: 'offline-mut-1',
        type: 'card.create',
        payload: { listId, title: 'Offline Created Card', tempId: 'tmp-1', isOfflineReplay: true },
      });
    expect(offlineCreate.status).toBe(200);
    const realNewCardId = offlineCreate.body.tempIdMap['tmp-1'];
    expect(realNewCardId).toBeDefined();

    // 2. Offline follow-up edit referencing remapped realNewCardId
    const offlineDesc = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        clientMutationId: 'offline-mut-2',
        type: 'card.updateField',
        payload: {
          cardId: realNewCardId,
          field: 'description',
          value: 'Written offline',
          expectedFieldVersion: 1,
          isOfflineReplay: true,
        },
      });
    expect(offlineDesc.status).toBe(200);

    // 3. Offline conflicting edit on existingCardId (Alice had stale version 1)
    const offlineConflict = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        clientMutationId: 'offline-mut-3',
        type: 'card.updateField',
        payload: {
          cardId: existingCardId,
          field: 'title',
          value: 'Alice Offline Title',
          expectedFieldVersion: 1,
          isOfflineReplay: true,
        },
      });
    expect(offlineConflict.status).toBe(409);
    expect(offlineConflict.body.conflict).toBe(true);
    expect(offlineConflict.body.conflictInfo.currentValue).toBe('Bob Online Title');
    expect(offlineConflict.body.conflictInfo.attemptedValue).toBe('Alice Offline Title');

    const finalSnap = await ctx.api
      .get(`/api/boards/${boardId}`)
      .set('Authorization', `Bearer ${alice.token}`);
    expect(finalSnap.body.cards.some((c) => c.title === 'Offline Created Card' && c.description === 'Written offline')).toBe(true);
    expect(finalSnap.body.cards.find((c) => c.id === existingCardId).title).toBe('Bob Online Title');
  });

  it('allows undoing own last action unless another user modified the same item since, and sends @mention notifications', async () => {
    const { alice, bob, boardId, lists } = await setupTwoMembersOnBoard();
    const listId = lists[0].id;

    const cRes = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ type: 'card.create', payload: { listId, title: 'Undo Test Card' } });
    const cardId = cRes.body.data.card.id;

    // Alice renames card -> then undoes it successfully
    await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        type: 'card.updateField',
        payload: { cardId, field: 'title', value: 'Renamed Once' },
      });

    const undoOk = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ type: 'board.undo', payload: {} });
    expect(undoOk.status).toBe(200);
    expect(undoOk.body.data.card.title).toBe('Undo Test Card');

    // Alice edits card -> Bob edits same card -> Alice's undo is blocked
    await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        type: 'card.updateField',
        payload: { cardId, field: 'title', value: 'Alice Edit 2' },
      });

    await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({
        type: 'card.updateField',
        payload: { cardId, field: 'description', value: 'Bob touched card' },
      });

    const undoBlocked = await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({ type: 'board.undo', payload: {} });
    expect(undoBlocked.status).toBe(409);

    // Mention notification check
    await ctx.api
      .post(`/api/boards/${boardId}/mutations`)
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        type: 'comment.add',
        payload: { cardId, body: 'Hey @Bob please check this!' },
      });

    const bobNotifs = await ctx.api
      .get('/api/notifications')
      .set('Authorization', `Bearer ${bob.token}`);
    expect(bobNotifs.status).toBe(200);
    expect(bobNotifs.body.notifications.some((n) => n.type === 'MENTIONED')).toBe(true);
  });
});
