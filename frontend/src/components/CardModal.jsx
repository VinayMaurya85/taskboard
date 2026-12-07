import React, { useEffect, useState } from 'react';
import {
  Archive,
  Calendar,
  CheckSquare,
  History,
  MessageSquare,
  Pencil,
  Plus,
  Tag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../api/client.js';
import { MarkdownLite } from './MarkdownLite.jsx';
import { LABEL_COLOR_MAP, LABEL_COLOR_OPTIONS } from './labelColors.js';

function toLocalInputValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function CardModal({
  card,
  boardId,
  listTitle,
  members,
  labels,
  comments,
  cachedActivities,
  editors,
  canEdit,
  onClose,
  onMutate,
  onEditingPresence,
}) {
  const [titleDraft, setTitleDraft] = useState(card.title);
  const [descDraft, setDescDraft] = useState(card.description || '');
  const [editingDesc, setEditingDesc] = useState(false);
  const [dueDraft, setDueDraft] = useState(toLocalInputValue(card.dueDate));
  const [newCheckItem, setNewCheckItem] = useState('');
  const [newComment, setNewComment] = useState('');
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelColor, setNewLabelColor] = useState('sky');
  const [showLabelForm, setShowLabelForm] = useState(false);
  const [activeTab, setActiveTab] = useState('details'); // details | history
  const [cardHistory, setCardHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  useEffect(() => {
    setTitleDraft(card.title);
  }, [card.title]);

  useEffect(() => {
    if (!editingDesc) {
      setDescDraft(card.description || '');
    }
  }, [card.description, editingDesc]);

  useEffect(() => {
    setDueDraft(toLocalInputValue(card.dueDate));
  }, [card.dueDate]);

  useEffect(() => {
    if (activeTab !== 'history') return;
    let cancelled = false;
    setHistoryLoading(true);
    apiFetch(`/api/boards/${boardId}/cards/${card.id}/history`)
      .then((res) => {
        if (!cancelled) setCardHistory(res.history || []);
      })
      .catch(() => {
        if (!cancelled) {
          setCardHistory(cachedActivities.filter((a) => a.cardId === card.id));
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, boardId, card.id, cachedActivities]);

  const saveTitle = () => {
    onEditingPresence(card.id, 'title', false);
    const clean = titleDraft.trim();
    if (!clean) {
      setTitleDraft(card.title);
      return;
    }
    if (clean !== card.title) {
      onMutate('card.updateField', {
        cardId: card.id,
        field: 'title',
        value: clean,
        expectedFieldVersion: card.fieldVersions?.title ?? 1,
      });
    }
  };

  const saveDescription = () => {
    onEditingPresence(card.id, 'description', false);
    setEditingDesc(false);
    if (descDraft !== (card.description || '')) {
      onMutate('card.updateField', {
        cardId: card.id,
        field: 'description',
        value: descDraft,
        expectedFieldVersion: card.fieldVersions?.description ?? 1,
      });
    }
  };

  const saveDueDate = (val) => {
    setDueDraft(val);
    onMutate('card.updateField', {
      cardId: card.id,
      field: 'dueDate',
      value: val ? new Date(val).toISOString() : null,
      expectedFieldVersion: card.fieldVersions?.dueDate ?? 1,
    });
  };

  const handleAddChecklist = (e) => {
    e.preventDefault();
    const clean = newCheckItem.trim();
    if (!clean) return;
    onMutate('checklist.add', { cardId: card.id, text: clean });
    setNewCheckItem('');
  };

  const handleAddComment = (e) => {
    e.preventDefault();
    const clean = newComment.trim();
    if (!clean) return;
    onMutate('comment.add', { cardId: card.id, body: clean });
    setNewComment('');
  };

  const handleCreateLabel = (e) => {
    e.preventDefault();
    const clean = newLabelName.trim();
    if (!clean) return;
    onMutate('label.create', { name: clean, color: newLabelColor });
    setNewLabelName('');
    setShowLabelForm(false);
  };

  const totalCheck = card.checklist?.length || 0;
  const doneCheck = card.checklist?.filter((i) => i.isDone).length || 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="max-w-3xl w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-800 bg-slate-900/95 backdrop-blur px-6 py-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-400 mb-1.5">
              <span>in list</span>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-medium text-slate-200">
                {listTitle}
              </span>
              {editors.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-amber-300">
                  <Pencil className="w-3 h-3 animate-pulse" />
                  {editors.map((e) => e.userName).join(', ')} editing
                </span>
              )}
            </div>
            {canEdit ? (
              <input
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onFocus={() => onEditingPresence(card.id, 'title', true)}
                onBlur={saveTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                }}
                className="w-full rounded-lg bg-transparent px-1 py-0.5 text-lg font-bold text-slate-100 focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            ) : (
              <h2 className="text-lg font-bold text-slate-100">{card.title}</h2>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-nav tabs */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-2">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('details')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'details'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:bg-slate-800'
              }`}
            >
              Details
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                activeTab === 'history'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:bg-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Card History
            </button>
          </div>

          {canEdit && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onMutate('card.archive', { cardId: card.id });
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
              >
                <Archive className="w-3.5 h-3.5" />
                Archive
              </button>
              <button
                type="button"
                onClick={() => {
                  onMutate('card.delete', { cardId: card.id });
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 px-2.5 py-1 text-xs text-rose-400 hover:bg-rose-500/10"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            </div>
          )}
        </div>

        {activeTab === 'history' ? (
          <div className="p-6 space-y-3">
            {historyLoading ? (
              <p className="text-sm text-slate-400">Loading card history...</p>
            ) : cardHistory.length === 0 ? (
              <p className="text-sm text-slate-400">No recorded history yet for this card.</p>
            ) : (
              cardHistory.map((item) => (
                <div
                  key={item.id}
                  className="flex items-start justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                >
                  <div>
                    <p className="text-sm text-slate-200">{item.summary}</p>
                    {item.undoneAt && (
                      <span className="mt-1 inline-block rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                        Undone
                      </span>
                    )}
                  </div>
                  <span className="text-xs text-slate-500 shrink-0">
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Main left column */}
            <div className="md:col-span-2 space-y-6">
              {/* Description */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Description
                  </h3>
                  {canEdit && !editingDesc && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDesc(true);
                        onEditingPresence(card.id, 'description', true);
                      }}
                      className="text-xs text-indigo-400 hover:text-indigo-300"
                    >
                      Edit
                    </button>
                  )}
                </div>

                {editingDesc && canEdit ? (
                  <div className="space-y-2">
                    <textarea
                      autoFocus
                      rows={5}
                      value={descDraft}
                      onChange={(e) => setDescDraft(e.target.value)}
                      placeholder="Enter card description (supports **bold**, *italic*, `code`, # headings, - lists)"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-slate-500">
                        Tip: **bold**, *italic*, `code`, - list
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onEditingPresence(card.id, 'description', false);
                            setDescDraft(card.description || '');
                            setEditingDesc(false);
                          }}
                          className="rounded-lg px-3 py-1.5 text-xs text-slate-400 hover:bg-slate-800"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={saveDescription}
                          className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Save Description
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => {
                      if (canEdit) {
                        setEditingDesc(true);
                        onEditingPresence(card.id, 'description', true);
                      }
                    }}
                    className={`rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 ${
                      canEdit ? 'cursor-pointer hover:border-slate-700' : ''
                    }`}
                  >
                    <MarkdownLite text={card.description} />
                  </div>
                )}
              </div>

              {/* Checklist */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    <CheckSquare className="w-3.5 h-3.5" />
                    Checklist {totalCheck > 0 ? `(${doneCheck}/${totalCheck})` : ''}
                  </h3>
                </div>

                {totalCheck > 0 && (
                  <div className="w-full h-1.5 rounded-full bg-slate-800 mb-3 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${Math.round((doneCheck / totalCheck) * 100)}%` }}
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  {(card.checklist || []).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2"
                    >
                      <label className="flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          checked={item.isDone}
                          disabled={!canEdit}
                          onChange={() =>
                            onMutate('checklist.toggle', { cardId: card.id, itemId: item.id })
                          }
                          className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                        />
                        <span className={item.isDone ? 'line-through text-slate-500' : ''}>
                          {item.text}
                        </span>
                      </label>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() =>
                            onMutate('checklist.delete', { cardId: card.id, itemId: item.id })
                          }
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                {canEdit && (
                  <form onSubmit={handleAddChecklist} className="mt-2 flex gap-2">
                    <input
                      value={newCheckItem}
                      onChange={(e) => setNewCheckItem(e.target.value)}
                      placeholder="Enter checklist item"
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200"
                    >
                      Add
                    </button>
                  </form>
                )}
              </div>

              {/* Comments */}
              <div>
                <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
                  <MessageSquare className="w-3.5 h-3.5" />
                  Comments ({comments.length})
                </h3>

                {canEdit && (
                  <form onSubmit={handleAddComment} className="mb-4 space-y-2">
                    <textarea
                      rows={2}
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      placeholder="Enter a comment (use @name to mention someone)"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1">
                        {members.slice(0, 5).map((m) => (
                          <button
                            key={m.userId}
                            type="button"
                            onClick={() =>
                              setNewComment((prev) =>
                                `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@${m.name} `
                              )
                            }
                            className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-[11px] text-indigo-300"
                          >
                            @{m.name}
                          </button>
                        ))}
                      </div>
                      <button
                        type="submit"
                        className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Post Comment
                      </button>
                    </div>
                  </form>
                )}

                <div className="space-y-2.5">
                  {comments.map((cm) => (
                    <div
                      key={cm.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-200">{cm.authorName}</span>
                        <span className="text-slate-500">
                          {new Date(cm.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-sm text-slate-300 whitespace-pre-wrap">{cm.body}</p>
                    </div>
                  ))}
                  {comments.length === 0 && (
                    <p className="text-xs text-slate-500">No comments yet.</p>
                  )}
                </div>
              </div>
            </div>

            {/* Right metadata sidebar */}
            <div className="space-y-5">
              {/* Due Date */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 space-y-2">
                <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Calendar className="w-3.5 h-3.5" />
                  Due Date
                </h4>
                {canEdit ? (
                  <div className="space-y-2">
                    <input
                      type="datetime-local"
                      value={dueDraft}
                      onChange={(e) => saveDueDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                    />
                    {dueDraft && (
                      <button
                        type="button"
                        onClick={() => saveDueDate('')}
                        className="text-xs text-rose-400 hover:underline"
                      >
                        Clear due date
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-300">
                    {card.dueDate ? new Date(card.dueDate).toLocaleString() : 'No due date'}
                  </p>
                )}
              </div>

              {/* Assignees */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 space-y-2">
                <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <UserPlus className="w-3.5 h-3.5" />
                  Assignees
                </h4>
                <div className="space-y-1.5">
                  {members.map((m) => {
                    const assigned = card.assigneeIds.includes(m.userId);
                    return (
                      <button
                        key={m.userId}
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          onMutate('card.toggleAssignee', { cardId: card.id, userId: m.userId })
                        }
                        className={`w-full flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs transition ${
                          assigned
                            ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                            : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                        } disabled:opacity-60`}
                      >
                        <span className="truncate">{m.name}</span>
                        <span className="text-[10px] text-slate-400">{assigned ? '✓' : '+'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Labels */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    <Tag className="w-3.5 h-3.5" />
                    Labels
                  </h4>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setShowLabelForm((v) => !v)}
                      className="text-xs text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" /> New
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {labels.map((lbl) => {
                    const active = card.labelIds.includes(lbl.id);
                    return (
                      <div key={lbl.id} className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() =>
                            onMutate('card.toggleLabel', { cardId: card.id, labelId: lbl.id })
                          }
                          className={`rounded-md border px-2 py-1 text-xs font-medium transition ${
                            LABEL_COLOR_MAP[lbl.color] || LABEL_COLOR_MAP.sky
                          } ${active ? 'ring-2 ring-white/50' : 'opacity-65 hover:opacity-100'}`}
                        >
                          {active ? '✓ ' : ''}
                          {lbl.name}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {showLabelForm && canEdit && (
                  <form onSubmit={handleCreateLabel} className="pt-2 border-t border-slate-800 space-y-2">
                    <input
                      value={newLabelName}
                      onChange={(e) => setNewLabelName(e.target.value)}
                      placeholder="Enter label name"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-100"
                    />
                    <div className="flex items-center justify-between">
                      <select
                        value={newLabelColor}
                        onChange={(e) => setNewLabelColor(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                      >
                        {LABEL_COLOR_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white"
                      >
                        Create
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
