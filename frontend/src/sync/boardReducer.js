import { comparePositions, generateKeyBetween } from '../shared/index.js';

/**
 * Pure reducer that applies either an optimistic local mutation or an authoritative
 * server `board.event` to the in-memory board state, preserving deterministic sort order.
 */
export function applyBoardEvent(state, eventType, data) {
  if (!state) return state;

  switch (eventType) {
    case 'list.created': {
      const incoming = data.list;
      const lists = state.lists.filter(
        (l) => l.id !== incoming.id && (!data.tempId || l.id !== data.tempId)
      );
      lists.push(incoming);
      lists.sort(comparePositions);
      return { ...state, lists };
    }

    case 'list.updated': {
      const incoming = data.list;
      const lists = state.lists
        .map((l) => (l.id === incoming.id ? incoming : l))
        .sort(comparePositions);
      return { ...state, lists };
    }

    case 'list.archived': {
      const incoming = data.list;
      const lists = state.lists.filter((l) => l.id !== incoming.id);
      const archivedLists = [
        incoming,
        ...state.archivedLists.filter((l) => l.id !== incoming.id),
      ];
      return { ...state, lists, archivedLists };
    }

    case 'list.restored': {
      const incoming = data.list;
      const archivedLists = state.archivedLists.filter((l) => l.id !== incoming.id);
      const lists = [
        ...state.lists.filter((l) => l.id !== incoming.id),
        incoming,
      ].sort(comparePositions);
      return { ...state, lists, archivedLists };
    }

    case 'list.deleted': {
      const deletedSet = new Set(data.deletedCardIds || []);
      return {
        ...state,
        lists: state.lists.filter((l) => l.id !== data.listId),
        archivedLists: state.archivedLists.filter((l) => l.id !== data.listId),
        cards: state.cards.filter((c) => c.listId !== data.listId && !deletedSet.has(c.id)),
        archivedCards: state.archivedCards.filter(
          (c) => c.listId !== data.listId && !deletedSet.has(c.id)
        ),
      };
    }

    case 'card.created': {
      const incoming = data.card;
      const cards = state.cards.filter(
        (c) => c.id !== incoming.id && (!data.tempId || c.id !== data.tempId)
      );
      cards.push(incoming);
      cards.sort(comparePositions);
      return { ...state, cards };
    }

    case 'card.updated': {
      const incoming = data.card;
      const exists = state.cards.some((c) => c.id === incoming.id);
      const cards = exists
        ? state.cards.map((c) => (c.id === incoming.id ? incoming : c))
        : [...state.cards, incoming];
      cards.sort(comparePositions);
      return { ...state, cards };
    }

    case 'card.archived': {
      const incoming = data.card;
      return {
        ...state,
        cards: state.cards.filter((c) => c.id !== incoming.id),
        archivedCards: [
          incoming,
          ...state.archivedCards.filter((c) => c.id !== incoming.id),
        ],
      };
    }

    case 'card.restored': {
      const incoming = data.card;
      return {
        ...state,
        archivedCards: state.archivedCards.filter((c) => c.id !== incoming.id),
        cards: [...state.cards.filter((c) => c.id !== incoming.id), incoming].sort(comparePositions),
      };
    }

    case 'card.deleted': {
      return {
        ...state,
        cards: state.cards.filter((c) => c.id !== data.cardId),
        archivedCards: state.archivedCards.filter((c) => c.id !== data.cardId),
        comments: state.comments.filter((cm) => cm.cardId !== data.cardId),
      };
    }

    case 'comment.added': {
      const incoming = data.comment;
      if (state.comments.some((c) => c.id === incoming.id)) return state;
      return { ...state, comments: [...state.comments, incoming] };
    }

    case 'label.created': {
      const incoming = data.label;
      if (state.labels.some((l) => l.id === incoming.id)) return state;
      return { ...state, labels: [...state.labels, incoming] };
    }

    case 'label.deleted': {
      return {
        ...state,
        labels: state.labels.filter((l) => l.id !== data.labelId),
        cards: state.cards.map((c) => ({
          ...c,
          labelIds: c.labelIds.filter((id) => id !== data.labelId),
        })),
      };
    }

    default:
      return state;
  }
}

/**
 * Generates an optimistic preview state for offline or instant UI feedback.
 */
export function applyOptimisticMutation(state, mutationType, payload, currentUser) {
  if (!state) return state;

  switch (mutationType) {
    case 'list.create': {
      const sorted = [...state.lists].sort(comparePositions);
      const pos = generateKeyBetween(sorted[sorted.length - 1]?.position ?? null, null);
      const tempList = {
        id: payload.tempId,
        boardId: state.board.id,
        workspaceId: state.board.workspaceId,
        title: payload.title,
        position: pos,
        version: 1,
        archivedAt: null,
        _optimistic: true,
      };
      return { ...state, lists: [...state.lists, tempList].sort(comparePositions) };
    }

    case 'list.rename': {
      return {
        ...state,
        lists: state.lists.map((l) =>
          l.id === payload.listId ? { ...l, title: payload.title } : l
        ),
      };
    }

    case 'list.reorder': {
      const others = state.lists
        .filter((l) => l.id !== payload.listId)
        .sort(comparePositions);
      const afterIdx = payload.afterListId
        ? others.findIndex((l) => l.id === payload.afterListId)
        : -1;
      const beforeIdx = payload.beforeListId
        ? others.findIndex((l) => l.id === payload.beforeListId)
        : -1;

      let prev = null;
      let next = null;
      if (afterIdx !== -1) {
        prev = others[afterIdx - 1] || null;
        next = others[afterIdx];
      } else if (beforeIdx !== -1) {
        prev = others[beforeIdx];
        next = others[beforeIdx + 1] || null;
      } else {
        const idx = Math.max(0, Math.min(payload.fallbackIndex ?? others.length, others.length));
        prev = others[idx - 1] || null;
        next = others[idx] || null;
      }
      const pos = generateKeyBetween(prev?.position ?? null, next?.position ?? null);
      return {
        ...state,
        lists: state.lists
          .map((l) => (l.id === payload.listId ? { ...l, position: pos } : l))
          .sort(comparePositions),
      };
    }

    case 'card.create': {
      const siblings = state.cards
        .filter((c) => c.listId === payload.listId)
        .sort(comparePositions);
      const pos = generateKeyBetween(siblings[siblings.length - 1]?.position ?? null, null);
      const tempCard = {
        id: payload.tempId,
        boardId: state.board.id,
        workspaceId: state.board.workspaceId,
        listId: payload.listId,
        title: payload.title,
        description: payload.description || '',
        position: pos,
        dueDate: null,
        assigneeIds: [],
        labelIds: [],
        checklist: [],
        fieldVersions: { title: 1, description: 1, dueDate: 1, position: 1 },
        archivedAt: null,
        createdById: currentUser?.id,
        _optimistic: true,
      };
      return { ...state, cards: [...state.cards, tempCard].sort(comparePositions) };
    }

    case 'card.updateField': {
      return {
        ...state,
        cards: state.cards.map((c) =>
          c.id === payload.cardId ? { ...c, [payload.field]: payload.value } : c
        ),
      };
    }

    case 'card.move': {
      const siblings = state.cards
        .filter((c) => c.listId === payload.targetListId && c.id !== payload.cardId)
        .sort(comparePositions);
      const afterIdx = payload.afterCardId
        ? siblings.findIndex((c) => c.id === payload.afterCardId)
        : -1;
      const beforeIdx = payload.beforeCardId
        ? siblings.findIndex((c) => c.id === payload.beforeCardId)
        : -1;

      let prev = null;
      let next = null;
      if (afterIdx !== -1) {
        prev = siblings[afterIdx - 1] || null;
        next = siblings[afterIdx];
      } else if (beforeIdx !== -1) {
        prev = siblings[beforeIdx];
        next = siblings[beforeIdx + 1] || null;
      } else {
        const idx = Math.max(0, Math.min(payload.fallbackIndex ?? siblings.length, siblings.length));
        prev = siblings[idx - 1] || null;
        next = siblings[idx] || null;
      }

      const pos = generateKeyBetween(prev?.position ?? null, next?.position ?? null);
      return {
        ...state,
        cards: state.cards
          .map((c) =>
            c.id === payload.cardId
              ? { ...c, listId: payload.targetListId, position: pos }
              : c
          )
          .sort(comparePositions),
      };
    }

    case 'card.toggleAssignee': {
      return {
        ...state,
        cards: state.cards.map((c) => {
          if (c.id !== payload.cardId) return c;
          const exists = c.assigneeIds.includes(payload.userId);
          return {
            ...c,
            assigneeIds: exists
              ? c.assigneeIds.filter((id) => id !== payload.userId)
              : [...c.assigneeIds, payload.userId],
          };
        }),
      };
    }

    case 'card.toggleLabel': {
      return {
        ...state,
        cards: state.cards.map((c) => {
          if (c.id !== payload.cardId) return c;
          const exists = c.labelIds.includes(payload.labelId);
          return {
            ...c,
            labelIds: exists
              ? c.labelIds.filter((id) => id !== payload.labelId)
              : [...c.labelIds, payload.labelId],
          };
        }),
      };
    }

    case 'checklist.add': {
      return {
        ...state,
        cards: state.cards.map((c) =>
          c.id === payload.cardId
            ? {
                ...c,
                checklist: [
                  ...(c.checklist || []),
                  {
                    id: `tmp-chk-${crypto.randomUUID()}`,
                    text: payload.text,
                    isDone: false,
                    position: 'z',
                  },
                ],
              }
            : c
        ),
      };
    }

    case 'checklist.toggle': {
      return {
        ...state,
        cards: state.cards.map((c) =>
          c.id === payload.cardId
            ? {
                ...c,
                checklist: c.checklist.map((item) =>
                  item.id === payload.itemId ? { ...item, isDone: !item.isDone } : item
                ),
              }
            : c
        ),
      };
    }

    case 'checklist.delete': {
      return {
        ...state,
        cards: state.cards.map((c) =>
          c.id === payload.cardId
            ? {
                ...c,
                checklist: c.checklist.filter((item) => item.id !== payload.itemId),
              }
            : c
        ),
      };
    }

    case 'comment.add': {
      const tempComment = {
        id: `tmp-cm-${crypto.randomUUID()}`,
        cardId: payload.cardId,
        boardId: state.board.id,
        authorId: currentUser?.id,
        authorName: currentUser?.name || 'You',
        body: payload.body,
        mentions: [],
        createdAt: new Date().toISOString(),
      };
      return {
        ...state,
        comments: [...state.comments, tempComment],
      };
    }

    case 'card.archive': {
      const target = state.cards.find((c) => c.id === payload.cardId);
      if (!target) return state;
      return {
        ...state,
        cards: state.cards.filter((c) => c.id !== payload.cardId),
        archivedCards: [{ ...target, archivedAt: new Date().toISOString() }, ...state.archivedCards],
      };
    }

    case 'card.restore': {
      const target = state.archivedCards.find((c) => c.id === payload.cardId);
      if (!target) return state;
      return {
        ...state,
        archivedCards: state.archivedCards.filter((c) => c.id !== payload.cardId),
        cards: [...state.cards, { ...target, archivedAt: null }].sort(comparePositions),
      };
    }

    case 'list.archive': {
      const target = state.lists.find((l) => l.id === payload.listId);
      if (!target) return state;
      return {
        ...state,
        lists: state.lists.filter((l) => l.id !== payload.listId),
        archivedLists: [{ ...target, archivedAt: new Date().toISOString() }, ...state.archivedLists],
      };
    }

    case 'list.restore': {
      const target = state.archivedLists.find((l) => l.id === payload.listId);
      if (!target) return state;
      return {
        ...state,
        archivedLists: state.archivedLists.filter((l) => l.id !== payload.listId),
        lists: [...state.lists, { ...target, archivedAt: null }].sort(comparePositions),
      };
    }

    default:
      return state;
  }
}
