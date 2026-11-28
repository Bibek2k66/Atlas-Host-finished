import React, { useState } from 'react';
import { Bell, CheckCheck, Server } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { NotificationItem } from '../../shared/types.ts';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  onNotificationsChange: (items: NotificationItem[]) => void;
  onOpenServer?: (serverId: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function NotificationsView({
  notifications,
  onNotificationsChange,
  onOpenServer,
  onNotify,
}: NotificationsViewProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busy, setBusy] = useState(false);

  async function markRead(notificationId?: string) {
    setBusy(true);
    try {
      const res = await api.markNotificationsRead(notificationId);
      onNotificationsChange(res.notifications);
      if (!notificationId) onNotify('Marked all notifications as read');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  const unreadCount = notifications.filter((n) => !n.read).length;
  const visible =
    filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  return (
    <div className="max-w-4xl mx-auto py-4 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Bell className="w-5 h-5 text-blue-500" />
          <div>
            <h1 className="font-display text-2xl font-bold">Notifications</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {unreadCount} unread alert{unreadCount === 1 ? '' : 's'} across your servers and account.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1 rounded text-xs font-medium ${
                filter === 'all'
                  ? 'bg-zinc-200 dark:bg-zinc-800'
                  : 'text-zinc-500'
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`px-3 py-1 rounded text-xs font-medium ${
                filter === 'unread'
                  ? 'bg-zinc-200 dark:bg-zinc-800'
                  : 'text-zinc-500'
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          <button
            type="button"
            disabled={busy || unreadCount === 0}
            onClick={() => markRead()}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark All Read</span>
          </button>
        </div>
      </div>

      <div className="obsidian-panel rounded-xl overflow-hidden">
        {visible.length === 0 ? (
          <div className="p-10 text-center text-xs text-zinc-500">
            {filter === 'unread'
              ? 'All caught up. No unread notifications.'
              : 'No notifications yet.'}
          </div>
        ) : (
          <div className="divide-y divide-zinc-200 dark:divide-zinc-800/70">
            {visible.map((n) => (
              <div
                key={n.id}
                className={`p-4 flex flex-wrap items-start justify-between gap-3 ${
                  !n.read ? 'bg-blue-500/5' : ''
                }`}
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono uppercase text-[10px] text-blue-500">
                      {n.type.replace(/_/g, ' ')}
                    </span>
                    {!n.read && <span className="text-[11px] font-medium text-emerald-500">· New</span>}
                  </div>
                  <div className="text-sm font-semibold">{n.title}</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">{n.message}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] text-zinc-500">
                    {new Date(n.createdAt).toLocaleString()}
                  </span>
                  {n.serverId && onOpenServer && (
                    <button
                      type="button"
                      onClick={() => onOpenServer(n.serverId!)}
                      className="px-2.5 py-1 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs inline-flex items-center gap-1"
                    >
                      <Server className="w-3 h-3" />
                      <span>Open Server</span>
                    </button>
                  )}
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => markRead(n.id)}
                      className="px-2.5 py-1 rounded bg-blue-600/15 text-blue-500 text-xs font-medium"
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
