import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  History,
  Plus,
  Search,
  Undo2,
  Users,
  X,
} from 'lucide-react';
import { canEditBoardContent, comparePositions, CONNECTION_STATUS } from '../shared/index.js';
import { apiFetch } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { RealtimeClient } from '../sync/realtimeClient.js';
import {
  clearBoardOfflineData,
  enqueueOfflineMutation,
  getBoardOutbox,
  loadBoardSnapshot,
  remapTempIdInOutbox,
  removeOutboxItem,
  saveBoardSnapshot,
} from '../sync/offlineDb.js';
import { applyBoardEvent, applyOptimisticMutation } from '../sync/boardReducer.js';
import { ConnectionBadge } from '../components/ConnectionBadge.jsx';
import { NotificationBell } from '../components/NotificationBell.jsx';
import { KanbanList } from '../components/KanbanList.jsx';
import { KanbanCard } from '../components/KanbanCard.jsx';
import { CardModal } from '../components/CardModal.jsx';
import { ActivityDrawer, ArchiveDrawer } from '../components/BoardDrawers.jsx';

export default function BoardPage() {
  const { boardId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { token, user } = useAuth();

  const [boardState, setBoardState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState(null);
  const [revokedMessage, setRevokedMessage] = useState(null);

  const [connectionStatus, setConnectionStatus] = useState(
    navigator.onLine ? CONNECTION_STATUS.RECONNECTING : CONNECTION_STATUS.OFFLINE
  );
  const [pendingCount, setPendingCount] = useState(0);
  const [viewers, setViewers] = useState([]);
  const [editors, setEditors] = useState([]);
  const [incomingNotification, setIncomingNotification] = useState(null);

  const [conflicts, setConflicts] = useState([]);
  const [toast, setToast] = useState(null);

  // Filters
  const [searchText, setSearchText] = useState('');
  const [filterAssignee, setFilterAssignee] = useState('');
  const [filterLabel, setFilterLabel] = useState('');
  const [filterDue, setFilterDue] = useState(''); // '' | 'overdue' | 'week' | 'none'

  // Modals / Drawers
  const [selectedCardId, setSelectedCardId] = useState(() => searchParams.get('card') || null);
  const [activityOpen, setActivityOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [addingList, setAddingList] = useState(false);
  const [newListTitle, setNewListTitle] = useState('');
  const [activeDragItem, setActiveDragItem] = useState(null);

  const wsRef = useRef(null);
  const lastSeqRef = useRef(0);
  const flushingRef = useRef(false);
  const restOnlineRef = useRef(false);
  const selectedCardIdRef = useRef(selectedCardId);
  selectedCardIdRef.current = selectedCardId;
  const workspaceIdRef = useRef(null);
  workspaceIdRef.current = boardState?.board?.workspaceId || null;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const showToast = useCallback((message, variant = 'info') => {
    setToast({ message, variant, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshPendingCount = useCallback(async () => {
    try {
      const items = await getBoardOutbox(boardId);
      setPendingCount(items.length);
    } catch {
      // ignore
    }
  }, [boardId]);

  const syncFromServer = useCallback(async () => {
    const data = await apiFetch(`/api/boards/${boardId}/sync`);
    lastSeqRef.current = data.board.seq;
    setBoardState(data);
    await saveBoardSnapshot(boardId, data);
    return data;
  }, [boardId]);

  const flushOutboxAndSync = useCallback(async () => {
    if (flushingRef.current || !navigator.onLine) return;
    flushingRef.current = true;
    try {
      let outbox = await getBoardOutbox(boardId);
      if (outbox.length > 0) {
        setConnectionStatus(CONNECTION_STATUS.SYNCING);
      }

      while (outbox.length > 0) {
        const item = outbox[0];
        try {
          const res = await apiFetch(`/api/boards/${boardId}/mutations`, {
            method: 'POST',
            body: {
              clientMutationId: item.clientMutationId,
              type: item.type,
              payload: { ...item.payload, isOfflineReplay: true },
            },
          });

          if (res.tempIdMap) {
            for (const [tempId, realId] of Object.entries(res.tempIdMap)) {
              await remapTempIdInOutbox(boardId, tempId, realId);
              if (selectedCardIdRef.current === tempId) {
                setSelectedCardId(realId);
              }
            }
          }

          await removeOutboxItem(item.id);
        } catch (err) {
          if (err.status === 409 && err.data?.conflictInfo) {
            setConflicts((prev) => [
              { id: item.clientMutationId, ...err.data.conflictInfo },
              ...prev,
            ]);
            await removeOutboxItem(item.id);
          } else if (err.status === 403) {
            setConflicts((prev) => [
              {
                id: item.clientMutationId,
                message: 'Your offline change could not sync because your workspace role no longer permits edits.',
              },
              ...prev,
            ]);
            await removeOutboxItem(item.id);
          } else if (err.status === 0) {
            // Network dropped mid-sync
            setConnectionStatus(CONNECTION_STATUS.OFFLINE);
            return;
          } else {
            setConflicts((prev) => [
              {
                id: item.clientMutationId,
                message: err.message || 'An offline mutation could not be applied.',
              },
              ...prev,
            ]);
            await removeOutboxItem(item.id);
          }
        }
        outbox = await getBoardOutbox(boardId);
        setPendingCount(outbox.length);
      }

      await syncFromServer();
      setConnectionStatus(wsRef.current?.isOpen() ? CONNECTION_STATUS.ONLINE : CONNECTION_STATUS.RECONNECTING);
    } catch (err) {
      if (err.status === 403 || err.status === 404) {
        await clearBoardOfflineData(boardId);
        setFatalError(err.message);
      }
    } finally {
      flushingRef.current = false;
      refreshPendingCount();
    }
  }, [boardId, refreshPendingCount, syncFromServer]);

  // Initial load (offline snapshot first, then network sync)
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setLoading(true);
      setFatalError(null);
      await refreshPendingCount();

      const cached = await loadBoardSnapshot(boardId);
      if (cached && !cancelled) {
        lastSeqRef.current = cached.board?.seq || 0;
        setBoardState(cached);
        setLoading(false);
      }

      if (!navigator.onLine) {
        setConnectionStatus(CONNECTION_STATUS.OFFLINE);
        if (!cached && !cancelled) {
          setFatalError('You are offline and this board has not been cached yet.');
          setLoading(false);
        }
        return;
      }

      try {
        const fresh = await apiFetch(`/api/boards/${boardId}`);
        if (cancelled) return;
        restOnlineRef.current = true;
        lastSeqRef.current = fresh.board.seq;
        setBoardState(fresh);
        await saveBoardSnapshot(boardId, fresh);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (err.status === 0 && cached) {
          setConnectionStatus(CONNECTION_STATUS.OFFLINE);
          setLoading(false);
        } else {
          if (err.status === 403 || err.status === 404) {
            await clearBoardOfflineData(boardId);
          }
          setFatalError(err.message || 'Unable to load board');
          setLoading(false);
        }
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, [boardId, refreshPendingCount]);

  // WebSocket lifecycle
  useEffect(() => {
    if (!token || !boardId) return;

    const client = new RealtimeClient({
      token,
      onStatusChange: (status) => {
        if (status === CONNECTION_STATUS.OFFLINE) {
          restOnlineRef.current = false;
        }
        setConnectionStatus((curr) => {
          if (curr === CONNECTION_STATUS.SYNCING && status === CONNECTION_STATUS.ONLINE) {
            return CONNECTION_STATUS.SYNCING;
          }
          if (!navigator.onLine) return CONNECTION_STATUS.OFFLINE;
          if (status === CONNECTION_STATUS.RECONNECTING && restOnlineRef.current) {
            return CONNECTION_STATUS.ONLINE;
          }
          return status;
        });
      },
      onMessage: async (msg) => {
        if (msg.type === 'ws.connected') {
          client.send({ type: 'board.subscribe', boardId });
          await flushOutboxAndSync();
          return;
        }

        if (msg.type === 'board.subscribed') {
          setViewers(msg.viewers || []);
          setEditors(msg.editors || []);
          if (msg.seq > lastSeqRef.current) {
            flushOutboxAndSync();
          }
          return;
        }

        if (msg.type === 'presence.state' && msg.boardId === boardId) {
          setViewers(msg.viewers || []);
          setEditors(msg.editors || []);
          return;
        }

        if (msg.type === 'board.event' && msg.boardId === boardId) {
          if (msg.seq <= lastSeqRef.current) return;
          if (msg.seq > lastSeqRef.current + 1) {
            syncFromServer().catch(() => {});
            return;
          }
          lastSeqRef.current = msg.seq;
          setBoardState((prev) => {
            if (!prev) return prev;
            let next = applyBoardEvent(prev, msg.eventType, msg.data);
            next = {
              ...next,
              board: { ...next.board, seq: msg.seq },
              activities: msg.activity
                ? [msg.activity, ...(next.activities || [])].slice(0, 100)
                : next.activities,
            };
            saveBoardSnapshot(boardId, next).catch(() => {});
            return next;
          });
          return;
        }

        if (msg.type === 'notification.new') {
          setIncomingNotification(msg.notification);
          return;
        }

        if (msg.type === 'workspace.accessRevoked') {
          if (!workspaceIdRef.current || workspaceIdRef.current === msg.workspaceId) {
            await clearBoardOfflineData(boardId);
            setRevokedMessage(msg.message || 'Your workspace access has been removed.');
          }
          return;
        }

        if (msg.type === 'workspace.roleUpdated') {
          setBoardState((prev) => {
            if (!prev || prev.board.workspaceId !== msg.workspaceId) return prev;
            showToast(`Your workspace role changed to ${msg.role}`, 'info');
            return { ...prev, myRole: msg.role };
          });
        }
      },
    });

    wsRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      wsRef.current = null;
    };
  }, [token, boardId, flushOutboxAndSync, syncFromServer, showToast]);

  // Lightweight serverless/fallback head sync & access check (supports Vercel multi-instance & WS fallback)
  useEffect(() => {
    if (!token || !boardId) return;
    const timer = setInterval(async () => {
      if (!navigator.onLine) {
        restOnlineRef.current = false;
        setConnectionStatus(CONNECTION_STATUS.OFFLINE);
        return;
      }
      if (flushingRef.current) return;
      try {
        const head = await apiFetch(`/api/boards/${boardId}/head`);
        restOnlineRef.current = true;
        if (!wsRef.current?.isOpen()) {
          const outbox = await getBoardOutbox(boardId);
          if (outbox.length > 0) {
            await flushOutboxAndSync();
          } else {
            setConnectionStatus(CONNECTION_STATUS.ONLINE);
          }
        }
        if (head.seq > lastSeqRef.current) {
          await syncFromServer();
        }
        setBoardState((prev) => {
          if (!prev || prev.myRole === head.myRole) return prev;
          showToast(`Your workspace role changed to ${head.myRole}`, 'info');
          return { ...prev, myRole: head.myRole };
        });
      } catch (err) {
        if (err.status === 403) {
          await clearBoardOfflineData(boardId);
          setRevokedMessage('Your access to this workspace has been removed.');
        } else if (err.status === 0) {
          restOnlineRef.current = false;
          if (!wsRef.current?.isOpen()) {
            setConnectionStatus(CONNECTION_STATUS.OFFLINE);
          }
        }
      }
    }, 2000);

    return () => clearInterval(timer);
  }, [token, boardId, flushOutboxAndSync, syncFromServer, showToast]);

  const mutateBoard = useCallback(
    async (mutationType, rawPayload = {}) => {
      const clientMutationId = `mut-${crypto.randomUUID()}`;
      const payload = { ...rawPayload };

      if (mutationType === 'list.create' || mutationType === 'card.create') {
        payload.tempId = payload.tempId || `tmp-${crypto.randomUUID()}`;
      }

      // Apply immediate optimistic state
      setBoardState((prev) => {
        if (!prev) return prev;
        const optimistic = applyOptimisticMutation(prev, mutationType, payload, user);
        saveBoardSnapshot(boardId, optimistic).catch(() => {});
        return optimistic;
      });

      const queueOffline = async () => {
        if (mutationType === 'board.undo') {
          showToast('Undo requires an active connection.', 'error');
          return;
        }
        await enqueueOfflineMutation({
          boardId,
          clientMutationId,
          type: mutationType,
          payload,
        });
        await refreshPendingCount();
      };

      const client = wsRef.current;
      if (!client || !client.isOpen()) {
        if (!navigator.onLine) {
          await queueOffline();
          return;
        }
        try {
          const res = await apiFetch(`/api/boards/${boardId}/mutations`, {
            method: 'POST',
            body: {
              clientMutationId,
              type: mutationType,
              payload,
            },
          });
          if (res.tempIdMap) {
            for (const [tempId, realId] of Object.entries(res.tempIdMap)) {
              if (selectedCardIdRef.current === tempId) {
                setSelectedCardId(realId);
              }
            }
          }
          if (res.seq && res.seq > lastSeqRef.current) {
            if (res.seq === lastSeqRef.current + 1) {
              lastSeqRef.current = res.seq;
              setBoardState((prev) => {
                if (!prev) return prev;
                let next = applyBoardEvent(prev, res.eventType, res.data);
                next = {
                  ...next,
                  board: { ...next.board, seq: res.seq },
                  activities: res.activity
                    ? [res.activity, ...(next.activities || [])].slice(0, 100)
                    : next.activities,
                };
                saveBoardSnapshot(boardId, next).catch(() => {});
                return next;
              });
            } else {
              await syncFromServer();
            }
          }
          setConnectionStatus(CONNECTION_STATUS.ONLINE);
          return;
        } catch (err) {
          if (err.status === 409 && err.data?.conflictInfo) {
            setConflicts((prev) => [
              { id: clientMutationId, ...err.data.conflictInfo },
              ...prev,
            ]);
            await syncFromServer().catch(() => {});
            return;
          }
          if (err.status === 403 || err.status === 400 || err.status === 404) {
            showToast(err.message || 'Action failed', 'error');
            await syncFromServer().catch(() => {});
            return;
          }
          setConnectionStatus(CONNECTION_STATUS.OFFLINE);
          await queueOffline();
          return;
        }
      }

      try {
        const res = await client.sendMutation({
          boardId,
          clientMutationId,
          mutationType,
          payload,
        });

        if (!res.ok) {
          if (res.conflict) {
            setConflicts((prev) => [
              { id: clientMutationId, ...(res.conflictInfo || { message: res.error }) },
              ...prev,
            ]);
            if (res.card) {
              setBoardState((prev) => {
                const updated = applyBoardEvent(prev, 'card.updated', { card: res.card });
                saveBoardSnapshot(boardId, updated).catch(() => {});
                return updated;
              });
            } else {
              await syncFromServer();
            }
          } else {
            showToast(res.error || 'Action failed', 'error');
            await syncFromServer();
          }
        }
      } catch {
        // Connection dropped mid-request -> queue offline seamlessly
        await queueOffline();
      }
    },
    [boardId, refreshPendingCount, showToast, syncFromServer, user]
  );

  const handleEditingPresence = useCallback(
    (cardId, field, isEditing) => {
      wsRef.current?.send({
        type: 'presence.editing',
        boardId,
        cardId,
        field,
        isEditing,
      });
    },
    [boardId]
  );

  const canEdit = canEditBoardContent(boardState?.myRole);

  const labelsById = useMemo(() => {
    const map = new Map();
    for (const l of boardState?.labels || []) map.set(l.id, l);
    return map;
  }, [boardState?.labels]);

  const membersById = useMemo(() => {
    const map = new Map();
    for (const m of boardState?.members || []) map.set(m.userId, m);
    return map;
  }, [boardState?.members]);

  const commentsByCard = useMemo(() => {
    const map = new Map();
    for (const cm of boardState?.comments || []) {
      if (!map.has(cm.cardId)) map.set(cm.cardId, []);
      map.get(cm.cardId).push(cm);
    }
    return map;
  }, [boardState?.comments]);

  const commentCountsByCard = useMemo(() => {
    const map = new Map();
    for (const [k, v] of commentsByCard.entries()) map.set(k, v.length);
    return map;
  }, [commentsByCard]);

  const editorsByCard = useMemo(() => {
    const map = new Map();
    for (const ed of editors) {
      if (ed.userId === user?.id) continue;
      if (!map.has(ed.cardId)) map.set(ed.cardId, []);
      map.get(ed.cardId).push(ed);
    }
    return map;
  }, [editors, user?.id]);

  const sortedLists = useMemo(
    () => [...(boardState?.lists || [])].sort(comparePositions),
    [boardState?.lists]
  );

  const filteredCards = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const now = new Date();
    const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    return (boardState?.cards || []).filter((card) => {
      if (q) {
        const cardComments = (commentsByCard.get(card.id) || [])
          .map((c) => c.body.toLowerCase())
          .join(' ');
        const match =
          card.title.toLowerCase().includes(q) ||
          (card.description || '').toLowerCase().includes(q) ||
          cardComments.includes(q);
        if (!match) return false;
      }

      if (filterAssignee && !card.assigneeIds.includes(filterAssignee)) return false;
      if (filterLabel && !card.labelIds.includes(filterLabel)) return false;

      if (filterDue === 'none' && card.dueDate) return false;
      if (filterDue === 'overdue') {
        if (!card.dueDate || new Date(card.dueDate) >= now) return false;
      }
      if (filterDue === 'week') {
        if (!card.dueDate) return false;
        const d = new Date(card.dueDate);
        if (d < now || d > weekEnd) return false;
      }
      return true;
    });
  }, [boardState?.cards, commentsByCard, filterAssignee, filterDue, filterLabel, searchText]);

  const cardsByList = useMemo(() => {
    const map = new Map();
    for (const list of sortedLists) map.set(list.id, []);
    for (const card of [...filteredCards].sort(comparePositions)) {
      if (!map.has(card.listId)) map.set(card.listId, []);
      map.get(card.listId).push(card);
    }
    return map;
  }, [filteredCards, sortedLists]);

  const handleDragStart = (event) => {
    setActiveDragItem(event.active.data.current || null);
  };

  const handleDragEnd = (event) => {
    setActiveDragItem(null);
    if (!canEdit) return;
    const { active, over } = event;
    if (!over) return;

    const activeData = active.data.current;
    const overData = over.data.current;

    if (activeData?.type === 'list') {
      const targetListId =
        overData?.type === 'list' ? over.id : overData?.card?.listId || null;
      if (!targetListId || targetListId === active.id) return;

      const others = sortedLists.filter((l) => l.id !== active.id);
      const oldIdx = sortedLists.findIndex((l) => l.id === active.id);
      const overOrigIdx = sortedLists.findIndex((l) => l.id === targetListId);
      const overIdx = others.findIndex((l) => l.id === targetListId);
      if (overIdx === -1) return;

      const insertIdx = oldIdx < overOrigIdx ? overIdx + 1 : overIdx;
      mutateBoard('list.reorder', {
        listId: active.id,
        beforeListId: others[insertIdx - 1]?.id || null,
        afterListId: others[insertIdx]?.id || null,
        fallbackIndex: insertIdx,
      });
      return;
    }

    if (activeData?.type === 'card') {
      const activeCard = activeData.card;
      const targetListId =
        overData?.type === 'card'
          ? overData.card.listId
          : overData?.type === 'list'
            ? over.id
            : null;

      if (!targetListId) return;

      const allTargetCards = (boardState?.cards || [])
        .filter((c) => c.listId === targetListId)
        .sort(comparePositions);
      const siblings = allTargetCards.filter((c) => c.id !== activeCard.id);

      let insertIdx = siblings.length;
      if (overData?.type === 'card' && over.id !== activeCard.id) {
        const overIdx = siblings.findIndex((c) => c.id === over.id);
        if (overIdx !== -1) {
          if (activeCard.listId === targetListId) {
            const origActiveIdx = allTargetCards.findIndex((c) => c.id === activeCard.id);
            const origOverIdx = allTargetCards.findIndex((c) => c.id === over.id);
            insertIdx = origActiveIdx < origOverIdx ? overIdx + 1 : overIdx;
          } else {
            insertIdx = overIdx;
          }
        }
      }

      if (
        activeCard.listId === targetListId &&
        allTargetCards.findIndex((c) => c.id === activeCard.id) === insertIdx
      ) {
        return;
      }

      mutateBoard('card.move', {
        cardId: activeCard.id,
        targetListId,
        beforeCardId: siblings[insertIdx - 1]?.id || null,
        afterCardId: siblings[insertIdx]?.id || null,
        fallbackIndex: insertIdx,
        expectedPositionVersion: activeCard.fieldVersions?.position ?? 1,
      });
    }
  };

  if (revokedMessage) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-rose-500/40 bg-slate-900 p-6 space-y-4">
          <h2 className="text-lg font-bold text-rose-400">Access Removed</h2>
          <p className="text-sm text-slate-300">{revokedMessage}</p>
          <button
            type="button"
            onClick={() => navigate('/workspaces', { replace: true })}
            className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-sm font-semibold text-white"
          >
            Back to Workspaces
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
        Loading board...
      </div>
    );
  }

  if (fatalError || !boardState) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
          <h2 className="text-lg font-bold text-rose-400">Unable to Open Board</h2>
          <p className="text-sm text-slate-300">{fatalError || 'Board data unavailable.'}</p>
          <Link
            to="/workspaces"
            className="inline-block rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-sm font-semibold text-white"
          >
            Return to Workspaces
          </Link>
        </div>
      </div>
    );
  }

  const selectedCard = boardState.cards.find((c) => c.id === selectedCardId) || null;
  const selectedCardList = selectedCard
    ? boardState.lists.find((l) => l.id === selectedCard.listId)
    : null;

  return (
    <div className="h-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      {/* Header */}
      <header className="shrink-0 border-b border-slate-800 bg-slate-900/80 backdrop-blur px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              to={`/workspaces?selected=${boardState.board.workspaceId}`}
              className="p-2 rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-800 text-slate-300"
              title="Back to Workspace"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-bold truncate">
                  {boardState.board.title}
                </h1>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                  {boardState.myRole}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ConnectionBadge status={connectionStatus} pendingCount={pendingCount} />

            {/* Live Board Viewers */}
            <div
              className="hidden sm:flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-300"
              title={`Viewing: ${viewers.map((v) => v.name).join(', ')}`}
            >
              <Users className="w-3.5 h-3.5 text-indigo-400" />
              <span>{viewers.length || 1} live</span>
              <div className="flex -space-x-1 ml-1">
                {viewers.slice(0, 4).map((v) => (
                  <span
                    key={v.userId}
                    title={v.name}
                    className="w-5 h-5 rounded-full bg-indigo-600 border border-slate-900 text-[9px] font-bold flex items-center justify-center uppercase"
                  >
                    {v.name.slice(0, 2)}
                  </span>
                ))}
              </div>
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() => mutateBoard('board.undo')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
                title="Undo your last action"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo
              </button>
            )}

            <button
              type="button"
              onClick={() => setArchiveOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
            >
              <Archive className="w-3.5 h-3.5" />
              Archive
            </button>

            <button
              type="button"
              onClick={() => setActivityOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
            >
              <History className="w-3.5 h-3.5" />
              Activity
            </button>

            <NotificationBell incomingNotification={incomingNotification} />
          </div>
        </div>

        {/* Search & Filters bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Enter keyword to search cards"
              className="w-full rounded-lg border border-slate-800 bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <select
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="">All Assignees</option>
            {boardState.members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>

          <select
            value={filterLabel}
            onChange={(e) => setFilterLabel(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="">All Labels</option>
            {boardState.labels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>

          <select
            value={filterDue}
            onChange={(e) => setFilterDue(e.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="">Any Due Date</option>
            <option value="overdue">Overdue</option>
            <option value="week">Due this week</option>
            <option value="none">No due date</option>
          </select>

          {(searchText || filterAssignee || filterLabel || filterDue) && (
            <button
              type="button"
              onClick={() => {
                setSearchText('');
                setFilterAssignee('');
                setFilterLabel('');
                setFilterDue('');
              }}
              className="text-xs text-indigo-400 hover:underline px-2"
            >
              Clear filters
            </button>
          )}
        </div>
      </header>

      {/* Conflict Alert Banners */}
      {conflicts.length > 0 && (
        <div className="shrink-0 px-4 pt-2 space-y-2">
          {conflicts.map((c) => (
            <div
              key={c.id}
              data-testid="conflict-banner"
              className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-200 flex items-start justify-between gap-4"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">{c.message}</div>
                  {c.attemptedValue !== undefined && (
                    <div className="mt-1 text-amber-300/90">
                      Your unsaved edit: <code className="bg-slate-900/70 px-1 rounded">{String(c.attemptedValue)}</code>
                    </div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConflicts((prev) => prev.filter((item) => item.id !== c.id))}
                className="text-amber-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl ${
            toast.variant === 'error'
              ? 'border-rose-500/40 bg-rose-950 text-rose-200'
              : 'border-indigo-500/40 bg-slate-900 text-slate-100'
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Board Columns Canvas */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden p-4 sm:p-6">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="flex items-start gap-4 h-full">
            <SortableContext
              items={sortedLists.map((l) => l.id)}
              strategy={horizontalListSortingStrategy}
            >
              {sortedLists.map((list) => (
                <KanbanList
                  key={list.id}
                  list={list}
                  cards={cardsByList.get(list.id) || []}
                  labelsById={labelsById}
                  membersById={membersById}
                  commentCountsByCard={commentCountsByCard}
                  editorsByCard={editorsByCard}
                  canEdit={canEdit}
                  onOpenCard={(cardId) => {
                    setSelectedCardId(cardId);
                    setSearchParams({ card: cardId });
                  }}
                  onAddCard={(listId, title) => mutateBoard('card.create', { listId, title })}
                  onRenameList={(listId, title) => mutateBoard('list.rename', { listId, title })}
                  onArchiveList={(listId) => mutateBoard('list.archive', { listId })}
                  onDeleteList={(listId) => mutateBoard('list.delete', { listId })}
                />
              ))}
            </SortableContext>

            {canEdit && (
              <div className="w-80 shrink-0">
                {addingList ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = newListTitle.trim();
                      if (!clean) return;
                      mutateBoard('list.create', { title: clean });
                      setNewListTitle('');
                      setAddingList(false);
                    }}
                    className="rounded-2xl border border-slate-800 bg-slate-900 p-3 space-y-2"
                  >
                    <input
                      autoFocus
                      value={newListTitle}
                      onChange={(e) => setNewListTitle(e.target.value)}
                      placeholder="Enter list title"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Add List
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingList(false);
                          setNewListTitle('');
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingList(true)}
                    className="w-full flex items-center gap-2 rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 hover:bg-slate-900 px-4 py-3 text-sm font-medium text-slate-300 transition"
                  >
                    <Plus className="w-4 h-4" />
                    Add another list
                  </button>
                )}
              </div>
            )}
          </div>

          <DragOverlay>
            {activeDragItem?.type === 'card' ? (
              <div className="w-72">
                <KanbanCard
                  card={activeDragItem.card}
                  labelsById={labelsById}
                  membersById={membersById}
                  commentsCount={commentCountsByCard.get(activeDragItem.card.id) || 0}
                  canEdit={canEdit}
                  onOpen={() => {}}
                  isDraggingOverlay
                />
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>

      {selectedCard && (
        <CardModal
          card={selectedCard}
          boardId={boardId}
          listTitle={selectedCardList?.title || 'List'}
          members={boardState.members}
          labels={boardState.labels}
          comments={commentsByCard.get(selectedCard.id) || []}
          cachedActivities={boardState.activities || []}
          editors={editorsByCard.get(selectedCard.id) || []}
          canEdit={canEdit}
          onClose={() => {
            handleEditingPresence(selectedCard.id, 'card', false);
            setSelectedCardId(null);
            setSearchParams({});
          }}
          onMutate={mutateBoard}
          onEditingPresence={handleEditingPresence}
        />
      )}

      <ActivityDrawer
        open={activityOpen}
        onClose={() => setActivityOpen(false)}
        activities={boardState.activities || []}
      />

      <ArchiveDrawer
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        archivedLists={boardState.archivedLists || []}
        archivedCards={boardState.archivedCards || []}
        canEdit={canEdit}
        onRestoreList={(listId) => mutateBoard('list.restore', { listId })}
        onDeleteList={(listId) => mutateBoard('list.delete', { listId })}
        onRestoreCard={(cardId) => mutateBoard('card.restore', { cardId })}
        onDeleteCard={(cardId) => mutateBoard('card.delete', { cardId })}
      />
    </div>
  );
}
