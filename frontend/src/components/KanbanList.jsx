import React, { useState } from 'react';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Archive, GripVertical, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import { KanbanCard } from './KanbanCard.jsx';

export function KanbanList({
  list,
  cards,
  labelsById,
  membersById,
  commentCountsByCard,
  editorsByCard,
  canEdit,
  onOpenCard,
  onAddCard,
  onRenameList,
  onArchiveList,
  onDeleteList,
}) {
  const [addingCard, setAddingCard] = useState(false);
  const [newCardTitle, setNewCardTitle] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(list.title);
  const [menuOpen, setMenuOpen] = useState(false);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: list.id,
    data: { type: 'list', list },
    disabled: !canEdit,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const submitNewCard = (e) => {
    e.preventDefault();
    const clean = newCardTitle.trim();
    if (!clean) return;
    onAddCard(list.id, clean);
    setNewCardTitle('');
    setAddingCard(false);
  };

  const commitRename = () => {
    const clean = titleDraft.trim();
    setEditingTitle(false);
    if (clean && clean !== list.title) {
      onRenameList(list.id, clean);
    } else {
      setTitleDraft(list.title);
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-testid={`list-${list.id}`}
      className="w-80 shrink-0 flex flex-col max-h-full rounded-2xl border border-slate-800/90 bg-slate-900/60 backdrop-blur"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-3 border-b border-slate-800/80">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {canEdit && (
            <button
              type="button"
              {...attributes}
              {...listeners}
              className="p-1 rounded text-slate-500 hover:text-slate-300 cursor-grab active:cursor-grabbing"
              title="Drag to reorder list"
            >
              <GripVertical className="w-4 h-4" />
            </button>
          )}
          {editingTitle && canEdit ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename();
                if (e.key === 'Escape') {
                  setTitleDraft(list.title);
                  setEditingTitle(false);
                }
              }}
              className="w-full rounded bg-slate-800 px-2 py-1 text-sm font-semibold text-slate-100 outline-none ring-1 ring-indigo-500"
            />
          ) : (
            <h3
              onClick={() => {
                if (canEdit) {
                  setTitleDraft(list.title);
                  setEditingTitle(true);
                }
              }}
              className={`text-sm font-semibold text-slate-100 truncate ${
                canEdit ? 'cursor-pointer hover:text-indigo-300' : ''
              }`}
              title={canEdit ? 'Click to rename list' : list.title}
            >
              {list.title}
            </h3>
          )}
          <span className="ml-1 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-400">
            {cards.length}
          </span>
        </div>

        {canEdit && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 mt-1 w-40 rounded-xl border border-slate-700 bg-slate-900 shadow-xl z-20 py-1">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onArchiveList(list.id);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Archive List
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDeleteList(list.id);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs text-rose-400 hover:bg-slate-800"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete List
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 min-h-[60px]">
        <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          {cards.map((card) => (
            <KanbanCard
              key={card.id}
              card={card}
              labelsById={labelsById}
              membersById={membersById}
              commentsCount={commentCountsByCard.get(card.id) || 0}
              editors={editorsByCard.get(card.id) || []}
              canEdit={canEdit}
              onOpen={onOpenCard}
            />
          ))}
        </SortableContext>
        {cards.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-800 py-5 text-center text-xs text-slate-500">
            Drop card here
          </div>
        )}
      </div>

      {canEdit && (
        <div className="p-2.5 border-t border-slate-800/80">
          {addingCard ? (
            <form onSubmit={submitNewCard} className="space-y-2">
              <textarea
                autoFocus
                rows={2}
                value={newCardTitle}
                onChange={(e) => setNewCardTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submitNewCard(e);
                  }
                }}
                placeholder="Enter card title"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white transition"
                >
                  Add Card
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingCard(false);
                    setNewCardTitle('');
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
              onClick={() => setAddingCard(true)}
              className="w-full flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition"
            >
              <Plus className="w-4 h-4" />
              Add a card
            </button>
          )}
        </div>
      )}
    </div>
  );
}
