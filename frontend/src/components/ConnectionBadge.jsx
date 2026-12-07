import React from 'react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { CONNECTION_STATUS } from '../shared/index.js';

const STYLES = {
  [CONNECTION_STATUS.ONLINE]: {
    label: 'Online',
    classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-400',
    Icon: Wifi,
  },
  [CONNECTION_STATUS.RECONNECTING]: {
    label: 'Reconnecting',
    classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400 animate-pulse',
    Icon: RefreshCw,
  },
  [CONNECTION_STATUS.OFFLINE]: {
    label: 'Offline',
    classes: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-400',
    Icon: WifiOff,
  },
  [CONNECTION_STATUS.SYNCING]: {
    label: 'Syncing',
    classes: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    dot: 'bg-sky-400 animate-ping',
    Icon: RefreshCw,
  },
};

export function ConnectionBadge({ status, pendingCount = 0 }) {
  const cfg = STYLES[status] || STYLES[CONNECTION_STATUS.RECONNECTING];
  const Icon = cfg.Icon;
  const spinning = status === CONNECTION_STATUS.RECONNECTING || status === CONNECTION_STATUS.SYNCING;

  return (
    <div
      data-testid="connection-status"
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${cfg.classes}`}
    >
      <span className={`h-2 w-2 rounded-full ${cfg.dot}`} />
      <Icon className={`w-3.5 h-3.5 ${spinning ? 'animate-spin' : ''}`} />
      <span>{cfg.label}</span>
      {pendingCount > 0 && (
        <span className="ml-1 rounded-full bg-slate-900/70 px-1.5 py-0.5 text-[10px] font-semibold">
          {pendingCount} queued
        </span>
      )}
    </div>
  );
}
