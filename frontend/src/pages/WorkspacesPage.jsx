import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  Copy,
  Edit3,
  FolderKanban,
  Layers,
  Link2,
  LogOut,
  Mail,
  Plus,
  Trash2,
  UserMinus,
  Users,
} from 'lucide-react';
import { ASSIGNABLE_ROLES, canEditBoardContent, canManageMembers, ROLES } from '../shared/index.js';
import { apiFetch } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { NotificationBell } from '../components/NotificationBell.jsx';

export default function WorkspacesPage() {
  const { user, logout, refreshMe } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [workspaces, setWorkspaces] = useState([]);
  const [pendingInvites, setPendingInvites] = useState([]);
  const [selectedId, setSelectedId] = useState(() => searchParams.get('selected') || null);
  const [wsDetail, setWsDetail] = useState(null);
  const [boards, setBoards] = useState([]);
  const [showArchivedBoards, setShowArchivedBoards] = useState(false);

  const [newWsName, setNewWsName] = useState('');
  const [newBoardTitle, setNewBoardTitle] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState(ROLES.MEMBER);
  const [inviteHours, setInviteHours] = useState(48);
  const [generatedLink, setGeneratedLink] = useState('');
  const [renamingBoardId, setRenamingBoardId] = useState(null);
  const [renameBoardDraft, setRenameBoardDraft] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const loadWorkspaces = useCallback(async () => {
    try {
      setLoading(true);
      const [wsRes, invRes] = await Promise.all([
        apiFetch('/api/workspaces'),
        apiFetch('/api/invites/pending'),
      ]);
      const list = wsRes.workspaces || [];
      setWorkspaces(list);
      setPendingInvites(invRes.invites || []);

      if (list.length > 0) {
        const paramId = searchParams.get('selected');
        const target =
          list.find((w) => w.id === (paramId || selectedId))?.id || list[0].id;
        setSelectedId(target);
      } else {
        setSelectedId(null);
        setWsDetail(null);
        setBoards([]);
      }
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to load workspaces');
    } finally {
      setLoading(false);
    }
  }, [searchParams, selectedId]);

  const loadWorkspaceDetail = useCallback(async (wsId) => {
    if (!wsId) return;
    try {
      const [detailRes, boardsRes] = await Promise.all([
        apiFetch(`/api/workspaces/${wsId}`),
        apiFetch(`/api/workspaces/${wsId}/boards`),
      ]);
      setWsDetail(detailRes);
      setBoards(boardsRes.boards || []);
      setError(null);
    } catch (err) {
      setError(err.message || 'Failed to load workspace details');
    }
  }, []);

  useEffect(() => {
    loadWorkspaces();
  }, []);

  useEffect(() => {
    if (selectedId) {
      loadWorkspaceDetail(selectedId);
    }
  }, [selectedId, loadWorkspaceDetail]);

  const handleCreateWorkspace = async (e) => {
    e.preventDefault();
    const clean = newWsName.trim();
    if (!clean) return;
    try {
      const res = await apiFetch('/api/workspaces', {
        method: 'POST',
        body: { name: clean },
      });
      setNewWsName('');
      setSearchParams({ selected: res.workspace.id });
      setSelectedId(res.workspace.id);
      await loadWorkspaces();
      setNotice(`Workspace "${clean}" created.`);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleAcceptPendingInvite = async (token) => {
    try {
      const res = await apiFetch(`/api/invites/${token}/accept`, { method: 'POST' });
      setSearchParams({ selected: res.workspaceId });
      setSelectedId(res.workspaceId);
      await Promise.all([loadWorkspaces(), refreshMe()]);
      setNotice('Joined workspace!');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCreateBoard = async (e) => {
    e.preventDefault();
    const clean = newBoardTitle.trim();
    if (!clean || !selectedId) return;
    try {
      const res = await apiFetch(`/api/workspaces/${selectedId}/boards`, {
        method: 'POST',
        body: { title: clean },
      });
      setNewBoardTitle('');
      setBoards((prev) => [res.board, ...prev]);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRenameBoard = async (boardId) => {
    const clean = renameBoardDraft.trim();
    setRenamingBoardId(null);
    if (!clean) return;
    try {
      const res = await apiFetch(`/api/boards/${boardId}`, {
        method: 'PATCH',
        body: { title: clean },
      });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleArchiveBoard = async (boardId) => {
    try {
      const res = await apiFetch(`/api/boards/${boardId}/archive`, { method: 'POST' });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRestoreBoard = async (boardId) => {
    try {
      const res = await apiFetch(`/api/boards/${boardId}/restore`, { method: 'POST' });
      setBoards((prev) => prev.map((b) => (b.id === boardId ? res.board : b)));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteBoard = async (boardId) => {
    try {
      await apiFetch(`/api/boards/${boardId}`, { method: 'DELETE' });
      setBoards((prev) => prev.filter((b) => b.id !== boardId));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCreateInvite = async (e) => {
    e.preventDefault();
    if (!selectedId) return;
    try {
      const res = await apiFetch(`/api/workspaces/${selectedId}/invites`, {
        method: 'POST',
        body: {
          email: inviteEmail.trim() || null,
          role: inviteRole,
          expiresInHours: Number(inviteHours) || 48,
        },
      });
      const fullUrl = `${window.location.origin}${res.invitePath}`;
      setGeneratedLink(fullUrl);
      setInviteEmail('');
      await loadWorkspaceDetail(selectedId);
      setNotice('Invite created!');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRevokeInvite = async (inviteId) => {
    try {
      await apiFetch(`/api/workspaces/${selectedId}/invites/${inviteId}`, { method: 'DELETE' });
      await loadWorkspaceDetail(selectedId);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRoleChange = async (memberId, newRole) => {
    try {
      await apiFetch(`/api/workspaces/${selectedId}/members/${memberId}`, {
        method: 'PATCH',
        body: { role: newRole },
      });
      await loadWorkspaceDetail(selectedId);
      setNotice('Member role updated.');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRemoveMember = async (memberId) => {
    try {
      await apiFetch(`/api/workspaces/${selectedId}/members/${memberId}`, { method: 'DELETE' });
      await loadWorkspaceDetail(selectedId);
      setNotice('Member removed and live access revoked immediately.');
    } catch (err) {
      setError(err.message);
    }
  };

  const myRole = wsDetail?.workspace?.myRole;
  const canEdit = canEditBoardContent(myRole);
  const canManage = canManageMembers(myRole);

  const activeBoards = boards.filter((b) => !b.archivedAt);
  const archivedBoards = boards.filter((b) => b.archivedAt);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur px-6 py-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight">SyncBoard</h1>
            <p className="text-[11px] text-slate-400">Workspaces & Collaboration</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <NotificationBell />
          <div className="hidden sm:flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs">
            <span className="font-medium text-slate-200">{user?.name}</span>
            <span className="text-slate-500">({user?.email})</span>
          </div>
          <button
            type="button"
            onClick={async () => {
              await logout();
              navigate('/auth');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            Log Out
          </button>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-xs underline">
              Dismiss
            </button>
          </div>
        )}

        {notice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300 flex items-center justify-between">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-xs underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Pending email invites */}
        {pendingInvites.length > 0 && (
          <div className="rounded-2xl border border-indigo-500/40 bg-indigo-500/10 p-4 space-y-2">
            <h2 className="text-sm font-semibold text-indigo-200 flex items-center gap-2">
              <Mail className="w-4 h-4" />
              Pending Workspace Invites ({pendingInvites.length})
            </h2>
            <div className="flex flex-wrap gap-3">
              {pendingInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center gap-3 rounded-xl border border-indigo-500/30 bg-slate-900 px-4 py-2.5"
                >
                  <div>
                    <div className="text-sm font-semibold">{inv.workspaceName}</div>
                    <div className="text-xs text-slate-400">Role: {inv.role}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAcceptPendingInvite(inv.token)}
                    className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Accept
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Workspaces sidebar */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-4">
              <h2 className="text-sm font-semibold text-slate-200">Your Workspaces</h2>

              <form onSubmit={handleCreateWorkspace} className="flex gap-2">
                <input
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  placeholder="Enter workspace name"
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3 py-2 text-xs font-semibold text-white"
                >
                  <Plus className="w-4 h-4" />
                  Create
                </button>
              </form>

              {loading ? (
                <p className="text-xs text-slate-400">Loading workspaces...</p>
              ) : workspaces.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No workspaces yet. Create one above or accept an invite!
                </p>
              ) : (
                <div className="space-y-2">
                  {workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(ws.id);
                        setSearchParams({ selected: ws.id });
                        setGeneratedLink('');
                      }}
                      className={`w-full text-left rounded-xl border p-3 transition ${
                        selectedId === ws.id
                          ? 'border-indigo-500 bg-indigo-500/15'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm truncate">{ws.name}</span>
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-indigo-300">
                          {ws.role}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-400">
                        {ws.boardCount} boards · {ws.memberCount} members
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>

          {/* Right: Selected Workspace Boards & Members */}
          <section className="lg:col-span-8 space-y-6">
            {!wsDetail ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                Select or create a workspace to see boards and team members.
              </div>
            ) : (
              <>
                {/* Boards */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <FolderKanban className="w-5 h-5 text-indigo-400" />
                      <h2 className="text-base font-bold">{wsDetail.workspace.name} — Boards</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowArchivedBoards((v) => !v)}
                      className="text-xs text-slate-400 hover:text-slate-200 underline"
                    >
                      {showArchivedBoards
                        ? 'Show Active Boards'
                        : `Archived Boards (${archivedBoards.length})`}
                    </button>
                  </div>

                  {canEdit && !showArchivedBoards && (
                    <form onSubmit={handleCreateBoard} className="flex gap-2">
                      <input
                        value={newBoardTitle}
                        onChange={(e) => setNewBoardTitle(e.target.value)}
                        placeholder="Enter board title"
                        className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-semibold text-white"
                      >
                        <Plus className="w-4 h-4" />
                        New Board
                      </button>
                    </form>
                  )}

                  {!showArchivedBoards ? (
                    activeBoards.length === 0 ? (
                      <p className="text-sm text-slate-400 py-4">No active boards in this workspace.</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {activeBoards.map((board) => (
                          <div
                            key={board.id}
                            className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 flex flex-col justify-between gap-3 hover:border-indigo-500/50 transition"
                          >
                            <div>
                              {renamingBoardId === board.id ? (
                                <input
                                  autoFocus
                                  value={renameBoardDraft}
                                  onChange={(e) => setRenameBoardDraft(e.target.value)}
                                  onBlur={() => handleRenameBoard(board.id)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleRenameBoard(board.id);
                                    if (e.key === 'Escape') setRenamingBoardId(null);
                                  }}
                                  className="w-full rounded bg-slate-800 px-2 py-1 text-sm font-semibold text-slate-100"
                                />
                              ) : (
                                <Link
                                  to={`/boards/${board.id}`}
                                  className="text-sm font-semibold text-slate-100 hover:text-indigo-300 block truncate"
                                >
                                  {board.title}
                                </Link>
                              )}
                              <span className="text-[11px] text-slate-500">
                                Seq #{board.seq}
                              </span>
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                              <Link
                                to={`/boards/${board.id}`}
                                className="text-xs font-semibold text-indigo-400 hover:text-indigo-300"
                              >
                                Open Board →
                              </Link>
                              {canEdit && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    title="Rename board"
                                    onClick={() => {
                                      setRenamingBoardId(board.id);
                                      setRenameBoardDraft(board.title);
                                    }}
                                    className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Archive board"
                                    onClick={() => handleArchiveBoard(board.id)}
                                    className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-amber-300"
                                  >
                                    <Archive className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Delete board"
                                    onClick={() => handleDeleteBoard(board.id)}
                                    className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : (
                    <div className="space-y-2">
                      {archivedBoards.length === 0 ? (
                        <p className="text-sm text-slate-400">No archived boards.</p>
                      ) : (
                        archivedBoards.map((board) => (
                          <div
                            key={board.id}
                            className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                          >
                            <span className="text-sm text-slate-300">{board.title}</span>
                            {canEdit && (
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleRestoreBoard(board.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 border border-emerald-500/40 px-2.5 py-1 text-xs text-emerald-300"
                                >
                                  <ArchiveRestore className="w-3.5 h-3.5" />
                                  Restore
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteBoard(board.id)}
                                  className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {/* Members & Invites */}
                <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-5">
                  <div className="flex items-center gap-2">
                    <Users className="w-5 h-5 text-indigo-400" />
                    <h2 className="text-base font-bold">
                      Members ({wsDetail.members.length})
                    </h2>
                  </div>

                  {canManage && (
                    <form
                      onSubmit={handleCreateInvite}
                      className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
                    >
                      <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                        <Link2 className="w-3.5 h-3.5 text-indigo-400" />
                        Invite Teammate (by email or expiring link)
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          type="email"
                          value={inviteEmail}
                          onChange={(e) => setInviteEmail(e.target.value)}
                          placeholder="Enter teammate email (optional)"
                          className="sm:col-span-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                        />
                        <select
                          value={inviteRole}
                          onChange={(e) => setInviteRole(e.target.value)}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                        >
                          {ASSIGNABLE_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <select
                          value={inviteHours}
                          onChange={(e) => setInviteHours(e.target.value)}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                        >
                          <option value={1}>Expires: 1h</option>
                          <option value={24}>Expires: 24h</option>
                          <option value={48}>Expires: 48h</option>
                          <option value={168}>Expires: 7 days</option>
                        </select>
                      </div>
                      <button
                        type="submit"
                        className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white"
                      >
                        Create Invite
                      </button>

                      {generatedLink && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs">
                          <span className="truncate text-indigo-200">{generatedLink}</span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(generatedLink);
                              setNotice('Invite link copied!');
                            }}
                            className="inline-flex items-center gap-1 text-indigo-300 hover:text-white shrink-0"
                          >
                            <Copy className="w-3.5 h-3.5" /> Copy
                          </button>
                        </div>
                      )}
                    </form>
                  )}

                  <div className="divide-y divide-slate-800/80">
                    {wsDetail.members.map((m) => (
                      <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="text-sm font-medium text-slate-100">
                            {m.name} {m.userId === user?.id ? '(You)' : ''}
                          </div>
                          <div className="text-xs text-slate-400">{m.email}</div>
                        </div>

                        <div className="flex items-center gap-2">
                          {canManage &&
                          m.role !== ROLES.OWNER &&
                          !(myRole === ROLES.ADMIN && m.role === ROLES.ADMIN) ? (
                            <select
                              value={m.role}
                              onChange={(e) => handleRoleChange(m.id, e.target.value)}
                              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                            >
                              {ASSIGNABLE_ROLES.filter(
                                (r) => myRole === ROLES.OWNER || r !== ROLES.ADMIN
                              ).map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="rounded bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-300">
                              {m.role}
                            </span>
                          )}

                          {canManage &&
                            m.role !== ROLES.OWNER &&
                            !(myRole === ROLES.ADMIN && m.role === ROLES.ADMIN) && (
                              <button
                                type="button"
                                title="Remove member (cuts off live access immediately)"
                                onClick={() => handleRemoveMember(m.id)}
                                className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                              >
                                <UserMinus className="w-4 h-4" />
                              </button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {canManage && wsDetail.invites?.length > 0 && (
                    <div className="pt-3 border-t border-slate-800 space-y-2">
                      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                        Active Invites
                      </h3>
                      {wsDetail.invites.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                        >
                          <div className="truncate">
                            <span className="font-medium text-slate-200">
                              {inv.email || 'Open Invite Link'}
                            </span>{' '}
                            <span className="text-slate-400">
                              ({inv.role}) · Expires {new Date(inv.expiresAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const url = `${window.location.origin}/invite/${inv.token}`;
                                navigator.clipboard?.writeText(url);
                                setNotice('Invite link copied!');
                              }}
                              className="text-indigo-400 hover:text-indigo-300"
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevokeInvite(inv.id)}
                              className="text-rose-400 hover:text-rose-300"
                            >
                              Revoke
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
