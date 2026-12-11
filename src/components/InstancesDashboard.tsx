import React, { useEffect, useState } from 'react';
import {
  Server,
  Plus,
  Settings,
  ChevronRight,
  Play,
  Square,
  Search,
  Cpu,
  HardDrive,
  Activity,
  Bell,
  Clock,
  AlertTriangle,
  Copy,
  Check,
  ShieldAlert,
  Lock,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  formatTimeRemaining,
  isServerTimeExpired,
  type AdminNodeSnapshot,
  type AnnouncementItem,
  type NotificationItem,
  type PlatformSettings,
  type ServerWithMetrics,
  type UserPublic,
} from '../../shared/types.ts';

interface InstancesDashboardProps {
  mode: 'overview' | 'servers';
  settings: PlatformSettings;
  user: UserPublic;
  servers: ServerWithMetrics[];
  notifications: NotificationItem[];
  announcements: AnnouncementItem[];
  adminSnapshot: AdminNodeSnapshot | null;
  onSelectServer: (server: ServerWithMetrics) => void;
  onAdminDeploy?: () => void;
  onManageNode: () => void;
  onOpenNotifications: () => void;
  onOpenSupport?: () => void;
  onServerUpdated: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function InstancesDashboard({
  mode,
  settings,
  user,
  servers,
  notifications,
  announcements,
  adminSnapshot,
  onSelectServer,
  onAdminDeploy,
  onManageNode,
  onOpenNotifications,
  onOpenSupport,
  onServerUpdated,
  onNotify,
}: InstancesDashboardProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'online' | 'hibernating' | 'offline' | 'crashed' | 'suspended'
  >('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasTimedServers = servers.some((s) => Boolean(s.expiresAt));
  useEffect(() => {
    if (!hasTimedServers) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasTimedServers]);

  async function handleQuickPower(
    e: React.MouseEvent,
    srv: ServerWithMetrics,
    action: 'start' | 'stop' | 'wake'
  ) {
    e.stopPropagation();
    setBusyId(srv.id);
    try {
      const res = await api.powerAction(srv.id, action);
      onServerUpdated(res.server);
      onNotify(
        action === 'stop'
          ? `Stopping "${srv.name}"`
          : action === 'wake'
            ? `Waking "${srv.name}"`
            : `Starting "${srv.name}"`
      );
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusyId(null);
    }
  }

  function handleCopyAddress(
    e: React.MouseEvent,
    srv: ServerWithMetrics,
    selectedAddress?: string
  ) {
    e.stopPropagation();
    const addr = selectedAddress ||
      (srv.playit.enabled && (srv.playit.javaAddress || srv.playit.publicAddress)
        ? (srv.playit.javaAddress || srv.playit.publicAddress)!
        : `${srv.playit.customIp || '127.0.0.1'}:${srv.port}`);
    navigator.clipboard
      .writeText(addr)
      .then(() => {
        setCopiedId(srv.id);
        onNotify(`Copied ${addr}`);
        setTimeout(() => setCopiedId((curr) => (curr === srv.id ? null : curr)), 1600);
      })
      .catch(() => onNotify('Clipboard permission denied; copy address manually', true));
  }

  const filteredServers = servers.filter((srv) => {
    if (statusFilter !== 'all' && srv.status !== statusFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        srv.name.toLowerCase().includes(q) ||
        srv.software.toLowerCase().includes(q) ||
        srv.version.toLowerCase().includes(q) ||
        srv.ownerUsername.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const isStaff = user.role !== 'user';
  const isAdmin = user.role === 'super_admin' || user.role === 'admin';
  const onlineCount = servers.filter((s) => s.status === 'online' || s.status === 'starting').length;
  const offlineCount = servers.filter((s) => s.status === 'offline').length;
  const hibernatingCount = servers.filter((s) => s.status === 'hibernating').length;
  const totalRamAllocatedMb = servers.reduce((acc, s) => acc + s.ramLimitMb, 0);
  const totalRamUsedMb = servers.reduce((acc, s) => acc + s.metrics.ramUsedMb, 0);
  const totalDiskUsedMb = servers.reduce((acc, s) => acc + s.metrics.diskUsedMb, 0);
  const totalDiskLimitMb = servers.reduce((acc, s) => acc + s.diskLimitMb, 0);
  const totalPlayers = servers.reduce((acc, s) => acc + s.onlinePlayers, 0);

  const recentActivity = servers
    .flatMap((s) =>
      (s.activityHistory || []).slice(0, 4).map((a) => ({ ...a, serverName: s.name }))
    )
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 6);

  return (
    <div className="max-w-6xl mx-auto py-3 space-y-6">
      {/* Announcements Banner */}
      {announcements
        .filter((a) => a.bannerActive)
        .map((ann) => (
          <div
            key={ann.id}
            className={`px-4 py-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
              ann.severity === 'emergency'
                ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-200'
                : ann.severity === 'maintenance'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
                  : 'bg-blue-500/10 border-blue-500/30 text-blue-700 dark:text-blue-200'
            }`}
          >
            <div className="space-y-0.5">
              <div className="font-semibold">{ann.title}</div>
              <div className="opacity-90">{ann.message}</div>
            </div>
            <span className="font-mono text-[11px] uppercase shrink-0">{ann.severity}</span>
          </div>
        ))}

      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 tracking-wide">
            {settings.panelName} · {settings.nodeName}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight mt-1">
            {mode === 'overview' ? 'Dashboard Overview' : 'Your Assigned Servers'}
          </h1>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {isStaff && (
            <button
              type="button"
              onClick={onManageNode}
              className="px-4 py-2 rounded-lg bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Settings className="w-3.5 h-3.5 text-zinc-400" />
              <span>Admin Panel</span>
            </button>
          )}
          {isAdmin && onAdminDeploy && (
            <button
              type="button"
              onClick={onAdminDeploy}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 shadow-md shadow-blue-600/20"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create &amp; Assign Server</span>
            </button>
          )}
        </div>
      </div>

      {/* Overview KPI Strip */}
      {mode === 'overview' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="obsidian-panel rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Assigned Servers</span>
                <Server className="w-3.5 h-3.5 text-blue-500" />
              </div>
              <div className="font-mono text-2xl font-semibold tabular-nums mt-1.5">
                {onlineCount}{' '}
                <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                  online / {servers.length} total
                </span>
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                {offlineCount} offline · {hibernatingCount} hibernating · {totalPlayers} players
              </div>
            </div>

            <div className="obsidian-panel rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Memory Usage</span>
                <Activity className="w-3.5 h-3.5 text-emerald-500" />
              </div>
              <div className="font-mono text-2xl font-semibold tabular-nums mt-1.5">
                {(totalRamUsedMb / 1024).toFixed(1)}{' '}
                <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                  / {(totalRamAllocatedMb / 1024).toFixed(1)} GB
                </span>
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                {totalRamUsedMb.toLocaleString()} MB allocated heap
              </div>
            </div>

            <div className="obsidian-panel rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Disk Storage</span>
                <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
              </div>
              <div className="font-mono text-2xl font-semibold tabular-nums mt-1.5">
                {totalDiskUsedMb.toFixed(1)}{' '}
                <span className="text-xs font-normal text-zinc-500 dark:text-zinc-400">
                  / {(totalDiskLimitMb / 1024).toFixed(1)} GB
                </span>
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono">
                Isolated server volumes
              </div>
            </div>

            <div className="obsidian-panel rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
                <span>Node Health</span>
                <Cpu className="w-3.5 h-3.5 text-blue-500" />
              </div>
              <div className="font-mono text-2xl font-semibold tabular-nums mt-1.5">
                {adminSnapshot ? `${adminSnapshot.node.cpuLoadPercent.toFixed(1)}%` : 'Nominal'}
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono truncate">
                {settings.nodeName} · {settings.offlinePolicyDays}d inactivity limit
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="obsidian-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Bell className="w-4 h-4 text-blue-500" />
                  <span>Recent Notifications</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenNotifications}
                  className="text-xs text-blue-500 hover:underline"
                >
                  View all
                </button>
              </div>
              {notifications.length === 0 ? (
                <div className="text-xs text-zinc-500 py-3">No recent alerts.</div>
              ) : (
                <div className="space-y-2">
                  {notifications.slice(0, 4).map((n) => (
                    <div
                      key={n.id}
                      className="text-xs p-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200 dark:border-zinc-800/80 flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{n.title}</div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          {n.message}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0 tabular-nums">
                        {new Date(n.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="obsidian-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Clock className="w-4 h-4 text-emerald-500" />
                <span>Recent Activity</span>
              </div>
              {recentActivity.length === 0 ? (
                <div className="text-xs text-zinc-500 py-3">No recent server events recorded.</div>
              ) : (
                <div className="space-y-2">
                  {recentActivity.map((act) => (
                    <div
                      key={act.id}
                      className="text-xs p-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950/80 border border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <span className="font-medium">{act.serverName}</span>
                        <span className="text-zinc-500 mx-1.5">·</span>
                        <span>{act.action}</span>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          {act.actor} · {act.details}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-zinc-500 shrink-0 tabular-nums">
                        {new Date(act.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Search & Status Filter Toolbar */}
      {servers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            {(['all', 'online', 'hibernating', 'offline', 'crashed', 'suspended'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search assigned servers..."
              className="pl-9 pr-3.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs w-60 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>
      )}

      {/* Assigned Servers List */}
      {servers.length === 0 ? (
        <div className="obsidian-panel rounded-xl p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 mx-auto flex items-center justify-center">
            {isAdmin ? (
              <Server className="w-5 h-5 text-blue-500" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-amber-500" />
            )}
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold">
              {isAdmin ? 'No Servers Provisioned Yet' : 'No Servers Assigned to Your Account'}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto leading-relaxed">
              {isAdmin
                ? 'Open the Admin Panel to provision a new Java or Bedrock Minecraft server and assign it to a registered user.'
                : 'Minecraft servers are provisioned and assigned exclusively by administrators. Once an administrator assigns a server to your email, it will appear here automatically.'}
            </p>
          </div>
          {isAdmin && onAdminDeploy ? (
            <button
              type="button"
              onClick={onAdminDeploy}
              className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold text-white inline-flex items-center gap-2 transition-all whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Create &amp; Assign Server</span>
            </button>
          ) : (
            onOpenSupport && (
              <button
                type="button"
                onClick={onOpenSupport}
                className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <span>Open Support Ticket</span>
              </button>
            )
          )}
        </div>
      ) : filteredServers.length === 0 ? (
        <div className="obsidian-panel rounded-xl p-8 text-center text-xs text-zinc-500">
          No servers match your filter criteria.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredServers.map((srv) => {
            const isOnline = srv.status === 'online';
            const isStarting = srv.status === 'starting';
            const isHibernating = srv.status === 'hibernating';
            const isCrashed = srv.status === 'crashed';
            const isSuspended = srv.status === 'suspended' || srv.suspended;
            const isTimeExpired = isServerTimeExpired(srv, nowMs);
            const statusColor = isOnline
              ? 'text-emerald-500'
              : isCrashed || isSuspended || isTimeExpired
                ? 'text-red-500'
                : isStarting || isHibernating
                  ? 'text-amber-500'
                  : 'text-zinc-400';

            const javaAddress =

              srv.playit.javaAddress ||

              srv.playit.publicAddress ||

              (srv.playit.enabled ? 'Not assigned' : `${srv.playit.customIp || '127.0.0.1'}:${srv.port}`);
            const bedrockAddress = srv.playit.bedrockAddress || '';

            return (
              <div
                key={srv.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectServer(srv)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectServer(srv);
                  }
                }}
                className="obsidian-panel rounded-xl p-5 hover:border-blue-500/50 transition-all cursor-pointer space-y-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700/80 flex items-center justify-center shrink-0">
                      <Server className="w-5 h-5 text-blue-500" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5">
                        <h3 className="font-display text-base font-semibold truncate">{srv.name}</h3>
                        {isStaff && (
                          <span className="text-xs text-zinc-500 font-mono">· {srv.ownerUsername}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs mt-0.5">
                        <span className={`font-semibold capitalize inline-flex items-center gap-1.5 ${statusColor}`}>
                          {(isOnline || isStarting) && (
                            <span className="w-2 h-2 rounded-full bg-current animate-pulse" />
                          )}
                          {isSuspended
                            ? 'Suspended'
                            : isCrashed
                              ? 'Crashed'
                              : isHibernating
                                ? 'Hibernating'
                                : isOnline
                                  ? `Online · ${srv.onlinePlayers}/${srv.maxPlayers} players`
                                  : isStarting
                                    ? 'Starting'
                                    : 'Offline'}
                        </span>
                        <span aria-hidden="true" className="text-zinc-500">·</span>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="inline-flex items-center gap-1">
                            <span className="text-zinc-500 font-semibold">JAVA IP:</span>
                            <button
                              type="button"
                              onClick={(e) => handleCopyAddress(e, srv, javaAddress)}
                              className="font-mono text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 tabular-nums"
                            >
                              {javaAddress}
                              {copiedId === srv.id
                                ? <Check className="w-3 h-3 text-emerald-500" />
                                : <Copy className="w-3 h-3" />}
                            </button>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="text-zinc-500 font-semibold">BEDROCK IP:</span>
                            {bedrockAddress ? (
                              <button
                                type="button"
                                onClick={(e) => handleCopyAddress(e, srv, bedrockAddress)}
                                className="font-mono text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 tabular-nums"
                              >
                                {bedrockAddress}
                                <Copy className="w-3 h-3" />
                              </button>
                            ) : (
                              <span className="font-mono text-zinc-500">Not assigned</span>
                            )}
                          </span>
                        </div>
                        <span aria-hidden="true" className="text-zinc-500">·</span>
                        <span className="text-zinc-500 font-mono tabular-nums">
                          Created {new Date(srv.createdAt).toLocaleDateString()}
                        </span>
                        <span aria-hidden="true" className="text-zinc-500">·</span>
                        <span
                          className={`font-mono tabular-nums ${
                            isTimeExpired
                              ? 'text-red-500 font-semibold'
                              : srv.expiresAt
                                ? 'text-amber-500'
                                : 'text-emerald-500'
                          }`}
                        >
                          {isTimeExpired
                            ? 'Time Limit Ended'
                            : srv.expiresAt
                              ? `Time Left: ${formatTimeRemaining(srv.expiresAt, nowMs)}`
                              : 'Permanent'}
                        </span>
                      </div>
                      {isTimeExpired && (
                        <div className="text-[11px] text-red-500 flex items-center gap-1 mt-1 font-mono">
                          <Lock className="w-3 h-3 shrink-0" />
                          <span>
                            Time limit reached — server stopped cleanly with zero data loss. Contact admin to add time.
                          </span>
                        </div>
                      )}
                      {srv.scheduledDeletionAt && (
                        <div className="text-[11px] text-red-500 flex items-center gap-1 mt-1 font-mono">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>
                            Inactivity deletion countdown: {new Date(srv.scheduledDeletionAt).toLocaleString()}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!isSuspended &&
                      (isHibernating ? (
                        <button
                          type="button"
                          disabled={busyId === srv.id || isTimeExpired}
                          title={isTimeExpired ? 'Time limit ended — administrator must add time' : 'Wake'}
                          onClick={(e) => handleQuickPower(e, srv, 'wake')}
                          className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          {isTimeExpired ? <Lock className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          <span>{isTimeExpired ? 'Start Blocked' : 'Wake'}</span>
                        </button>
                      ) : isOnline || isStarting ? (
                        <button
                          type="button"
                          disabled={busyId === srv.id}
                          onClick={(e) => handleQuickPower(e, srv, 'stop')}
                          className="px-3.5 py-1.5 rounded-lg bg-[#fb4242] hover:brightness-110 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          <span>Stop</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === srv.id || isTimeExpired}
                          title={isTimeExpired ? 'Time limit ended — administrator must add time' : 'Start'}
                          onClick={(e) => handleQuickPower(e, srv, 'start')}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          {isTimeExpired ? <Lock className="w-3 h-3" /> : <Play className="w-3 h-3 fill-current" />}
                          <span>{isTimeExpired ? 'Start Blocked' : 'Start'}</span>
                        </button>
                      ))}
                    <span className="p-1.5 text-zinc-400" aria-hidden="true">
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  </div>
                </div>

                <div className="rounded-lg bg-zinc-50 dark:bg-zinc-950/70 border border-zinc-200 dark:border-zinc-800/80 px-5 py-3.5 grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <div className="text-[11px] font-mono text-zinc-500">CPU Load</div>
                    <div className="font-mono text-sm font-semibold tabular-nums mt-0.5">
                      {srv.cpuCores} vCore ({srv.metrics.cpuPercent.toFixed(1)}%)
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-zinc-500">Memory</div>
                    <div className="font-mono text-sm font-semibold tabular-nums mt-0.5">
                      {(srv.metrics.ramUsedMb / 1024).toFixed(1)} / {(srv.ramLimitMb / 1024).toFixed(1)} GB
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-zinc-500">Disk</div>
                    <div className="font-mono text-sm font-semibold tabular-nums mt-0.5">
                      {srv.metrics.diskUsedMb.toFixed(1)} / {srv.diskLimitMb} MB
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-zinc-500">Software</div>
                    <div className="font-mono text-sm font-semibold tabular-nums mt-0.5">
                      {srv.software} {srv.version} ({srv.edition})
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
