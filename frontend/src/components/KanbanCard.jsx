import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Calendar, CheckSquare, MessageSquare, Pencil } from 'lucide-react';
import { LABEL_COLOR_MAP } from './labelColors.js';

export function getDueStatus(dueDate) {
  if (!dueDate) return null;
  const due = new Date(dueDate);
  const now = new Date();
  const diffMs = due.getTime() - now.getTime();
  if (diffMs < 0) return 'overdue';
  if (diffMs <= 24 * 60 * 60 * 1000) return 'soon';
  return 'normal';
}

export function KanbanCard({
  card,
  labelsById,
  membersById,
  commentsCount = 0,
  editors = [],
  canEdit,
  onOpen,
  isDraggingOverlay = false,
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: card.id,
    data: { type: 'card', card },
    disabled: !canEdit || isDraggingOverlay,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  const cardLabels = (card.labelIds || []).map((id) => labelsById.get(id)).filter(Boolean);
  const assignees = (card.assigneeIds || []).map((id) => membersById.get(id)).filter(Boolean);
  const totalCheck = card.checklist?.length || 0;
  const doneCheck = card.checklist?.filter((i) => i.isDone).length || 0;
  const dueStatus = getDueStatus(card.dueDate);

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(card.id)}
      data-testid={`card-${card.id}`}
      className={`group rounded-xl border border-slate-800 bg-slate-900/95 p-3 shadow-sm hover:border-indigo-500/50 transition select-none ${
        canEdit ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      } ${isDraggingOverlay ? 'ring-2 ring-indigo-500 shadow-2xl rotate-1' : ''}`}
    >
      {cardLabels.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {cardLabels.map((lbl) => (
            <span
              key={lbl.id}
              className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                LABEL_COLOR_MAP[lbl.color] || LABEL_COLOR_MAP.sky
              }`}
            >
              {lbl.name}
            </span>
          ))}
        </div>
      )}

      <div className="text-sm font-medium text-slate-100 leading-snug break-words">
        {card.title}
      </div>

      {editors.length > 0 && (
        <div className="mt-2 inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[11px] text-amber-300">
          <Pencil className="w-3 h-3 animate-pulse" />
          <span>{editors.map((e) => e.userName).join(', ')} editing...</span>
        </div>
      )}

      {(card.dueDate || totalCheck > 0 || commentsCount > 0 || assignees.length > 0 || card._optimistic) && (
        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2">
            {card.dueDate && (
              <span
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                  dueStatus === 'overdue'
                    ? 'bg-rose-500/20 text-rose-300'
                    : dueStatus === 'soon'
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-slate-800 text-slate-300'
                }`}
              >
                <Calendar className="w-3 h-3" />
                {new Date(card.dueDate).toLocaleDateString()}
              </span>
            )}
            {totalCheck > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] ${
                  doneCheck === totalCheck
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                <CheckSquare className="w-3 h-3" />
                {doneCheck}/{totalCheck}
              </span>
            )}
            {commentsCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px]">
                <MessageSquare className="w-3 h-3" />
                {commentsCount}
              </span>
            )}
            {card._optimistic && (
              <span className="text-[10px] text-amber-300 font-medium">Pending sync</span>
            )}
          </div>

          {assignees.length > 0 && (
            <div className="flex -space-x-1.5">
              {assignees.slice(0, 3).map((m) => (
                <div
                  key={m.userId}
                  title={m.name}
                  className="w-6 h-6 rounded-full bg-indigo-600 border border-slate-900 flex items-center justify-center text-[10px] font-bold text-white uppercase"
                >
                  {m.name.slice(0, 2)}
                </div>
              ))}
              {assignees.length > 3 && (
                <div className="w-6 h-6 rounded-full bg-slate-700 border border-slate-900 flex items-center justify-center text-[10px] font-bold text-slate-200">
                  +{assignees.length - 3}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
