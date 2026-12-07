import React from 'react';
import { ArchiveRestore, History, Trash2, X } from 'lucide-react';

export function ActivityDrawer({ open, onClose, activities }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 bg-slate-950/50 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-md h-full bg-slate-900 border-l border-slate-800 flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-indigo-400" />
            <h3 className="font-semibold text-slate-100">Board Activity Log</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {activities.length === 0 ? (
            <p className="text-sm text-slate-400 text-center py-8">No activity recorded yet.</p>
          ) : (
            activities.map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-1"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span className="font-medium text-indigo-300">{a.actorName}</span>
                  <span>{new Date(a.createdAt).toLocaleString()}</span>
                </div>
                <p className="text-xs text-slate-200">{a.summary}</p>
                {a.undoneAt && (
                  <span className="inline-block rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    Undone
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function ArchiveDrawer({
  open,
  onClose,
  archivedLists,
  archivedCards,
  canEdit,
  onRestoreList,
  onDeleteList,
  onRestoreCard,
  onDeleteCard,
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 bg-slate-950/50 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-md h-full bg-slate-900 border-l border-slate-800 flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <h3 className="font-semibold text-slate-100">Archived Lists & Cards</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Archived Lists ({archivedLists.length})
            </h4>
            {archivedLists.length === 0 ? (
              <p className="text-xs text-slate-500">No archived lists.</p>
            ) : (
              <div className="space-y-2">
                {archivedLists.map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                  >
                    <span className="text-sm text-slate-200 truncate">{l.title}</span>
                    {canEdit && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRestoreList(l.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 border border-emerald-500/40 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-600/30"
                        >
                          <ArchiveRestore className="w-3.5 h-3.5" />
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteList(l.id)}
                          className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Archived Cards ({archivedCards.length})
            </h4>
            {archivedCards.length === 0 ? (
              <p className="text-xs text-slate-500">No archived cards.</p>
            ) : (
              <div className="space-y-2">
                {archivedCards.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                  >
                    <span className="text-sm text-slate-200 truncate">{c.title}</span>
                    {canEdit && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRestoreCard(c.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 border border-emerald-500/40 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-600/30"
                        >
                          <ArchiveRestore className="w-3.5 h-3.5" />
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCard(c.id)}
                          className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
