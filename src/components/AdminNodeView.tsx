import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  HardDrive,
  LifeBuoy,
  Lock,
  Mail,
  Megaphone,
  Network,
  Package,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Server,
  Shield,
  Skull,
  Sliders,
  Square,
  Trash2,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { TimeLimitSelector } from './TimeLimitSelector.tsx';
import {
  formatTimeRemaining,
  isServerTimeExpired,
  type AdminNodeSnapshot,
  type AnnouncementItem,
  type MinecraftEdition,
  type PermissionKey,
  type PlatformSettings,
  type RoleDefinition,
  type ServerSoftware,
  type ServerWithMetrics,
  type SupportTicket,
  type TimeLimitPreset,
  type UserPublic,
  type UserRole,
} from '../../shared/types.ts';

type AdminSubTab =
  | 'overview'
  | 'servers'
  | 'nodes'
  | 'users'
  | 'policies'
  | 'comms';

interface AdminNodeViewProps {
  currentUser: UserPublic;
  liveSnapshot: AdminNodeSnapshot | null;
  initialSubTab?: AdminSubTab;
  initialOpenCreateServer?: boolean;
  onSnapshotUpdate: (snapshot: AdminNodeSnapshot) => void;
  onSettingsUpdate: (settings: PlatformSettings) => void;
  onUserUpdated: (token: string, user: UserPublic) => void;
  onInspectServer: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const ALL_PERMISSIONS: PermissionKey[] = [
  'servers.view_all',
  'servers.create',
  'servers.power',
  'servers.delete',
  'servers.files',
  'servers.backups',
  'users.view',
  'users.manage',
  'nodes.manage',
  'settings.manage',
  'support.manage',
  'announcements.manage',
  'security.audit',
];

function formatNodeUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  return `${h}h ${m}m`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

const RAM_TIER_GB_OPTIONS = [2, 4, 6, 8, 10, 12, 13, 15] as const;
const STORAGE_TIER_GB_OPTIONS = [4, 6, 10, 20, 30, 40, 50, 100] as const;

export function AdminNodeView({
  currentUser,
  liveSnapshot,
  initialSubTab = 'overview',
  initialOpenCreateServer = false,
  onSnapshotUpdate,
  onSettingsUpdate,
  onInspectServer,
  onNotify,
}: AdminNodeViewProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>(initialSubTab);
  const [loading, setLoading] = useState(!liveSnapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Server create & assign 2-step wizard (strict DB email lock before resource allocation)
  const [showCreateServer, setShowCreateServer] = useState(Boolean(initialOpenCreateServer));
  const [assignStep, setAssignStep] = useState<1 | 2>(1);
  const [verifyingRecipient, setVerifyingRecipient] = useState(false);
  const [verifiedRecipient, setVerifiedRecipient] = useState<UserPublic | null>(null);
  const [verifiedServerCount, setVerifiedServerCount] = useState<number>(0);
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [searchedAssignUsers, setSearchedAssignUsers] = useState<UserPublic[]>([]);
  const [serverCreateForm, setServerCreateForm] = useState<{
    name: string;
    ownerEmailOrId: string;
    edition: MinecraftEdition;
    software: ServerSoftware;
    version: string;
    nodeId: string;
    ramLimitMb: number;
    cpuCores: number;
    diskLimitMb: number;
    timeLimitPreset: TimeLimitPreset;
    sendEmailDetails: boolean;
  }>({
    name: '',
    ownerEmailOrId: '',
    edition: 'java',
    software: 'Paper',
    version: '26.3',
    nodeId: 'local-node',
    ramLimitMb: 4096,
    cpuCores: 2,
    diskLimitMb: 10240,
    timeLimitPreset: 'permanent',
    sendEmailDetails: true,
  });

  // Server edit/migrate/quota modal
  const [editingServer, setEditingServer] = useState<{
    id: string;
    name: string;
    ramLimitMb: number;
    cpuCores: number;
    diskLimitMb: number;
    nodeId: string;
    ownerEmailOrId: string;
  } | null>(null);

  // Admin add/extend server time limit panel
  const [timeLimitServer, setTimeLimitServer] = useState<ServerWithMetrics | null>(null);
  const [timeLimitPresetDraft, setTimeLimitPresetDraft] = useState<TimeLimitPreset>('1mo');
  const [timeLimitMode, setTimeLimitMode] = useState<'add' | 'set'>('add');
  const [savingTimeLimit, setSavingTimeLimit] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Add Node form
  const [showAddNode, setShowAddNode] = useState(false);
  const [nodeForm, setNodeForm] = useState({
    name: '',
    fqdn: '',
    daemonPort: 8080,
    location: 'Frankfurt, DE',
    totalCpuCores: 8,
    totalRamGb: 32,
    totalDiskGb: 250,
  });

  // Users search & create
  const [userSearch, setUserSearch] = useState('');
  const [newUserForm, setNewUserForm] = useState<{
    username: string;
    email: string;
    password: string;
    role: UserRole;
    serverLimit: number;
  }>({ username: '', email: '', password: '', role: 'user', serverLimit: 1 });
  const [editingUser, setEditingUser] = useState<{
    id: string;
    username: string;
    role: UserRole;
    serverLimit: number;
    newPassword: string;
    suspended: boolean;
    emailVerified: boolean;
  } | null>(null);

  // Custom RBAC Role form
  const [roleForm, setRoleForm] = useState<RoleDefinition>({
    id: '',
    name: '',
    description: '',
    permissions: ['servers.view_all', 'support.manage'],
    isSystem: false,
  });

  // Announcements form
  const [annForm, setAnnForm] = useState<Partial<AnnouncementItem>>({
    title: '',
    message: '',
    severity: 'info',
    target: 'all',
    published: true,
    bannerActive: true,
  });

  // Ticket reply
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [ticketReply, setTicketReply] = useState('');
  const [ticketFilter, setTicketFilter] = useState<'all' | SupportTicket['status']>('all');

  // Blocked plugin slug input
  const [blockedSlugInput, setBlockedSlugInput] = useState('');

  function fetchNodeSnapshot() {
    setLoading(true);
    setLoadError(null);
    api
      .getAdminNode()
      .then((snap) => onSnapshotUpdate(snap))
      .catch((err) => {
        const msg = (err as Error).message;
        setLoadError(msg);
        onNotify(msg, true);
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    fetchNodeSnapshot();
  }, []);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (subTab === 'comms') {
      fetchNodeSnapshot();
    }
  }, [subTab]);

  useEffect(() => {
    if (initialOpenCreateServer) {
      setShowCreateServer(true);
      setAssignStep(1);
      setVerifiedRecipient(null);
      setVerifiedServerCount(0);
      setRecipientError(null);
    }
  }, [initialOpenCreateServer]);

  useEffect(() => {
    const q = serverCreateForm.ownerEmailOrId.trim();
    if (!q || !showCreateServer) {
      setSearchedAssignUsers([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .searchAdminUsers(q)
        .then((res) => {
          if (!cancelled) setSearchedAssignUsers(res.users);
        })
        .catch(() => {
          if (!cancelled) setSearchedAssignUsers([]);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [serverCreateForm.ownerEmailOrId, showCreateServer]);

  const hasTimedServers = Boolean(liveSnapshot?.servers.some((s) => Boolean(s.expiresAt)));
  useEffect(() => {
    if (!hasTimedServers) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasTimedServers]);

  if (loading && !liveSnapshot) {
    return (
      <div className="obsidian-panel rounded-xl p-8 text-center text-sm text-zinc-500">
        Loading ATLAS host administrative control plane...
      </div>
    );
  }

  if (!liveSnapshot) {
    return (
      <div className="obsidian-panel rounded-xl p-8 text-center space-y-3">
        <p className="text-sm text-red-500">{loadError || 'Unable to load admin snapshot.'}</p>
        <button
          type="button"
          onClick={fetchNodeSnapshot}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  const {
    node,
    nodes,
    settings,
    servers,
    users,
    roles,
    softwareCatalog,
    auditLogs,
    emailLogs,
    announcements,
    tickets,
    sessions,
    deletionHistory,
    backgroundTasks,
  } = liveSnapshot;

  const clusterNodes = nodes && nodes.length > 0 ? nodes : [node];

  const totalAllocatedRam = servers.reduce((acc, s) => acc + s.ramLimitMb, 0);
  const totalClusterRam = clusterNodes.reduce((acc, n) => acc + n.totalRamMb, 0);
  const totalAllocatedCpu = servers.reduce((acc, s) => acc + s.cpuCores, 0);
  const totalClusterCpu = clusterNodes.reduce((acc, n) => acc + n.totalCpuCores, 0);
  const onlineServers = servers.filter((s) => s.status === 'online' || s.status === 'starting').length;
  const offlineServers = servers.filter((s) => s.status === 'offline' || s.status === 'hibernating').length;
  const crashedServers = servers.filter((s) => s.status === 'crashed').length;
  const suspendedServers = servers.filter((s) => s.suspended || s.status === 'suspended').length;
  const scheduledDeleteCount = servers.filter((s) => Boolean(s.scheduledDeletionAt)).length;
  const staffCount = users.filter((u) => u.role !== 'user').length;

  async function handleAdminPower(
    serverId: string,
    action: 'start' | 'stop' | 'restart' | 'wake' | 'force-stop' | 'kill'
  ) {
    setBusyId(serverId);
    try {
      const snap = await api.adminServerPower(serverId, action);
      onSnapshotUpdate(snap);
      onNotify(`Executed ${action}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmRecipientEmail(emailOverride?: string) {
    const emailQuery = (emailOverride ?? serverCreateForm.ownerEmailOrId).trim();
    if (!emailQuery) {
      setRecipientError('Please enter a registered user email address.');
      return;
    }
    setVerifyingRecipient(true);
    setRecipientError(null);
    try {
      const res = await api.lookupAdminUserByEmail(emailQuery);
      setVerifiedRecipient(res.user);
      setVerifiedServerCount(res.existingServerCount ?? 0);
      setServerCreateForm((prev) => ({
        ...prev,
        ownerEmailOrId: res.user.email,
        name: prev.name.trim() || `${res.user.username}-mc`,
      }));
      setAssignStep(2);
    } catch (err) {
      setVerifiedRecipient(null);
      setVerifiedServerCount(0);
      setAssignStep(1);
      setRecipientError((err as Error).message);
    } finally {
      setVerifyingRecipient(false);
    }
  }

  function handleUnlockRecipient() {
    setVerifiedRecipient(null);
    setVerifiedServerCount(0);
    setRecipientError(null);
    setAssignStep(1);
  }

  async function handleAdminCreateServer(e: React.FormEvent) {
    e.preventDefault();
    if (!verifiedRecipient) {
      setAssignStep(1);
      setRecipientError('Validate and lock a registered email account before deploying.');
      return;
    }
    try {
      const res = await api.adminCreateServer({
        ...serverCreateForm,
        ownerEmailOrId: verifiedRecipient.email,
        lockedUserId: verifiedRecipient.id,
      });
      onSnapshotUpdate(res.snapshot);
      setShowCreateServer(false);
      setAssignStep(1);
      setVerifiedRecipient(null);
      setVerifiedServerCount(0);
      setRecipientError(null);
      setServerCreateForm({
        ...serverCreateForm,
        name: '',
        ownerEmailOrId: '',
        ramLimitMb: 4096,
        diskLimitMb: 10240,
        timeLimitPreset: 'permanent',
      });
      onNotify(`Provisioned and assigned "${res.server.name}" to ${res.server.ownerUsername}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleSaveServerTimeLimit(e: React.FormEvent) {
    e.preventDefault();
    if (!timeLimitServer) return;
    setSavingTimeLimit(true);
    try {
      const res = await api.adminUpdateServerTimeLimit(timeLimitServer.id, {
        timeLimitPreset: timeLimitPresetDraft,
        mode: timeLimitMode,
      });
      onSnapshotUpdate(res.snapshot);
      setTimeLimitServer(null);
      onNotify(
        timeLimitPresetDraft === 'permanent'
          ? `Set "${res.server.name}" to Permanent (no time limit).`
          : `Updated time limit for "${res.server.name}" (${res.server.timeLimitLabel || timeLimitPresetDraft}).`
      );
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingTimeLimit(false);
    }
  }

  async function handleSaveServerEdits(e: React.FormEvent) {
    e.preventDefault();
    if (!editingServer) return;
    try {
      const snap = await api.adminUpdateServerQuota(editingServer.id, {
        name: editingServer.name,
        ramLimitMb: Number(editingServer.ramLimitMb),
        cpuCores: Number(editingServer.cpuCores),
        diskLimitMb: Number(editingServer.diskLimitMb),
        nodeId: editingServer.nodeId,
        ownerEmailOrId: editingServer.ownerEmailOrId.trim() || undefined,
      });
      onSnapshotUpdate(snap);
      setEditingServer(null);
      onNotify('Updated server allocation / migration');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleServerFlag(
    srv: ServerWithMetrics,
    patch: {
      suspended?: boolean;
      excludeFromInactivity?: boolean;
      cancelScheduledDeletion?: boolean;
    },
    msg: string
  ) {
    try {
      const snap = await api.adminUpdateServerQuota(srv.id, patch);
      onSnapshotUpdate(snap);
      onNotify(msg);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  const filteredUsers = users.filter((u) => {
    if (!userSearch.trim()) return true;
    const q = userSearch.toLowerCase();
    return u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  const localAssignMatches = serverCreateForm.ownerEmailOrId.trim()
    ? users
        .filter((u) => {
          const q = serverCreateForm.ownerEmailOrId.toLowerCase();
          return u.email.toLowerCase().includes(q) || u.username.toLowerCase().includes(q);
        })
        .slice(0, 6)
    : users.slice(0, 6);

  const matchingAssignUsers =
    serverCreateForm.ownerEmailOrId.trim() && searchedAssignUsers.length > 0
      ? searchedAssignUsers.slice(0, 6)
      : localAssignMatches;

  const selectedSoftwareEntry = softwareCatalog.find(
    (c) => c.software === serverCreateForm.software
  );
  const availableSoftwareVersions = selectedSoftwareEntry?.versions?.length
    ? selectedSoftwareEntry.versions
    : [serverCreateForm.version || '26.3'];

  return (
    <div className="space-y-6">
      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl">
          {[
            { id: 'overview' as const, label: 'Admin Overview', icon: <Activity className="w-3.5 h-3.5" /> },
            { id: 'servers' as const, label: `Servers (${servers.length})`, icon: <Server className="w-3.5 h-3.5" /> },
            { id: 'nodes' as const, label: `Nodes (${clusterNodes.length})`, icon: <HardDrive className="w-3.5 h-3.5" /> },
            { id: 'users' as const, label: `Users & RBAC (${users.length})`, icon: <Users className="w-3.5 h-3.5" /> },
            { id: 'policies' as const, label: 'Catalog & Plugins', icon: <Package className="w-3.5 h-3.5" /> },
            {
              id: 'comms' as const,
              label: `Tickets (${tickets.length}) & Comms`,
              icon: <Megaphone className="w-3.5 h-3.5" />,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                subTab === tab.id
                  ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-white'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setSubTab('servers');
            setShowCreateServer(true);
            setAssignStep(1);
            setVerifiedRecipient(null);
            setVerifiedServerCount(0);
            setRecipientError(null);
          }}
          className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shadow-md shadow-blue-600/20"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Admin Deploy Server</span>
        </button>
      </div>

      {/* OVERVIEW */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="obsidian-panel rounded-xl p-4">
              <div className="text-xs text-zinc-500">Users &amp; Staff</div>
              <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">
                {users.length}{' '}
                <span className="text-xs font-normal text-zinc-500">({staffCount} staff)</span>
              </div>
              <div className="text-[11px] text-zinc-500 mt-1 font-mono">
                {sessions.length} active sessions
              </div>
            </div>

            <div className="obsidian-panel rounded-xl p-4">
              <div className="text-xs text-zinc-500">Servers Fleet</div>
              <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">
                {onlineServers}{' '}
                <span className="text-xs font-normal text-zinc-500">/ {servers.length} online</span>
              </div>
              <div className="text-[11px] text-zinc-500 mt-1 font-mono">
                {offlineServers} offline · {crashedServers} crashed · {suspendedServers} suspended
              </div>
            </div>

            <div className="obsidian-panel rounded-xl p-4">
              <div className="text-xs text-zinc-500">Cluster Allocation</div>
              <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">
                {(totalAllocatedRam / 1024).toFixed(1)}{' '}
                <span className="text-xs font-normal text-zinc-500">
                  / {(totalClusterRam / 1024).toFixed(0)} GB RAM
                </span>
              </div>
              <div className="text-[11px] text-zinc-500 mt-1 font-mono">
                {totalAllocatedCpu} / {totalClusterCpu} vCores allocated
              </div>
            </div>

            <div className="obsidian-panel rounded-xl p-4">
              <div className="text-xs text-zinc-500">7-Day Inactivity Policy</div>
              <div className="font-mono text-2xl font-semibold mt-1 tabular-nums">
                {scheduledDeleteCount}{' '}
                <span className="text-xs font-normal text-zinc-500">scheduled</span>
              </div>
              <div className="text-[11px] text-zinc-500 mt-1 font-mono">
                {settings.offlinePolicyEnabled
                  ? `Active · ${settings.offlinePolicyDays}d + ${settings.deletionGraceHours}h grace`
                  : 'Policy paused'}
              </div>
            </div>
          </div>

          {tickets.filter((t) => t.status === 'open').length > 0 && (
            <div className="obsidian-panel border-blue-500/40 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5">
                <LifeBuoy className="w-4 h-4 text-blue-500 shrink-0" />
                <span>
                  <strong>{tickets.filter((t) => t.status === 'open').length} open support ticket(s)</strong> raised by users ({tickets.length} total).
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('comms')}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                View Support Queue
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="obsidian-panel rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold">
                Background Automation Tasks
              </div>
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {backgroundTasks.map((t) => (
                  <div key={t.name} className="px-4 py-2.5 flex items-center justify-between">
                    <div>
                      <div className="font-medium">{t.name}</div>
                      <div className="font-mono text-[11px] text-zinc-500">{t.intervalLabel}</div>
                    </div>
                    <div className="text-right">
                      <span className="text-emerald-500 font-mono uppercase text-[11px]">
                        {t.status}
                      </span>
                      <div className="font-mono text-[10px] text-zinc-500">
                        {new Date(t.lastRunAt).toLocaleTimeString()}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="obsidian-panel rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold">
                Inactivity &amp; Deletion History ({deletionHistory.length})
              </div>
              {deletionHistory.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500">
                  No automatic or policy deletions recorded yet.
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                  {deletionHistory.map((d) => (
                    <div key={d.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-medium">{d.serverName}</div>
                        <div className="text-[11px] text-zinc-500">
                          Owner: {d.ownerUsername} · {d.reason}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                        {new Date(d.deletedAt).toLocaleDateString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SERVERS & 7-DAY POLICY */}
      {subTab === 'servers' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold">Server Fleet &amp; Provisioning</h2>
              <p className="text-xs text-zinc-500">
                Create and assign servers by email, migrate across nodes, suspend/restore, or override inactivity deletions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateServer((v) => !v)}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap shadow-md shadow-blue-600/20"
            >
              {showCreateServer ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showCreateServer ? 'Close Form' : 'Create & Give Server'}</span>
            </button>
          </div>

          {showCreateServer && (
            <div className="obsidian-panel rounded-xl p-5 space-y-5 border-blue-500/30">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                <div>
                  <h3 className="font-display text-sm font-semibold">
                    Admin Server Deploy — Email Account Lookup &amp; Allocation
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {assignStep === 1 || !verifiedRecipient
                      ? 'Step 1 of 2: Validate a registered user email against the database to unlock RAM & Storage allocation.'
                      : 'Step 2 of 2: Account locked. Configure RAM (2–15 GB), Storage (4–100 GB), software & Minecraft version.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <span
                    className={`px-2.5 py-1 rounded-md border ${
                      assignStep === 1 || !verifiedRecipient
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-emerald-600/15 text-emerald-500 border-emerald-500/30'
                    }`}
                  >
                    1. Email Lookup
                  </span>
                  <span className="text-zinc-500">→</span>
                  <span
                    className={`px-2.5 py-1 rounded-md border ${
                      assignStep === 2 && verifiedRecipient
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-zinc-900 text-zinc-500 border-zinc-800'
                    }`}
                  >
                    2. Resource Allocation
                  </span>
                </div>
              </div>

              {assignStep === 1 || !verifiedRecipient ? (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium mb-1.5">
                      Registered User Email <span className="text-blue-500">*</span>
                    </label>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mb-2">
                      Resource allocation (RAM 2–15 GB, Storage 4–100 GB) remains locked until the email is verified in the user database.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <input
                        type="email"
                        value={serverCreateForm.ownerEmailOrId}
                        onChange={(e) => {
                          setRecipientError(null);
                          setServerCreateForm({ ...serverCreateForm, ownerEmailOrId: e.target.value });
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleConfirmRecipientEmail();
                          }
                        }}
                        placeholder="Enter user's registered email (e.g. player@gmail.com)"
                        className="flex-1 px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="button"
                        disabled={verifyingRecipient}
                        onClick={() => void handleConfirmRecipientEmail()}
                        className="px-6 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap shadow-md shadow-blue-600/20 inline-flex items-center justify-center gap-1.5"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>{verifyingRecipient ? 'Validating Database...' : 'Validate & Lock User'}</span>
                      </button>
                    </div>
                    {recipientError && (
                      <div className="mt-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-400">
                        {recipientError}
                      </div>
                    )}
                  </div>

                  {matchingAssignUsers.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-zinc-500">Registered accounts (click to populate email):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {matchingAssignUsers.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              setRecipientError(null);
                              setServerCreateForm({ ...serverCreateForm, ownerEmailOrId: u.email });
                            }}
                            className="text-[11px] font-mono px-2.5 py-1 rounded-md bg-blue-600/10 text-blue-400 hover:bg-blue-600/20 border border-blue-500/25 transition-colors"
                          >
                            {u.username} · {u.email}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleAdminCreateServer} className="space-y-5">
                  {/* Locked Recipient Account Card */}
                  <div className="px-4 py-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs">
                      <div className="w-7 h-7 rounded-md bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                        <Lock className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <div className="font-mono text-emerald-400 font-semibold flex flex-wrap items-center gap-2">
                          <span>Deployment Locked to: {verifiedRecipient.username}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 uppercase">
                            {verifiedRecipient.role}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-zinc-400">
                          {verifiedRecipient.email} · ID: {verifiedRecipient.id.slice(0, 8)} · {verifiedServerCount} existing server(s)
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleUnlockRecipient}
                      className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:border-zinc-500 text-[11px] text-zinc-200 font-medium"
                    >
                      Unlock / Change Email
                    </button>
                  </div>

                  {/* Server Identity & Runtime */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Server Name</label>
                      <input
                        type="text"
                        required
                        value={serverCreateForm.name}
                        onChange={(e) => setServerCreateForm({ ...serverCreateForm, name: e.target.value })}
                        placeholder="Atlas Survival"
                        className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Target Node</label>
                      <select
                        value={serverCreateForm.nodeId}
                        onChange={(e) => setServerCreateForm({ ...serverCreateForm, nodeId: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                      >
                        {clusterNodes.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name} ({n.status})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Software</label>
                      <select
                        value={serverCreateForm.software}
                        onChange={(e) => {
                          const sw = e.target.value as ServerSoftware;
                          const cat = softwareCatalog.find((c) => c.software === sw);
                          setServerCreateForm({
                            ...serverCreateForm,
                            software: sw,
                            edition: cat?.edition || 'java',
                            version: cat?.latestVersion || '26.3',
                          });
                        }}
                        className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                      >
                        {softwareCatalog.map((c) => (
                          <option key={c.software} value={c.software}>
                            {c.software} ({c.edition})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">
                        Version ({availableSoftwareVersions.length} releases)
                      </label>
                      <select
                        value={serverCreateForm.version}
                        onChange={(e) => setServerCreateForm({ ...serverCreateForm, version: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                      >
                        {!availableSoftwareVersions.includes(serverCreateForm.version) && (
                          <option value={serverCreateForm.version}>{serverCreateForm.version}</option>
                        )}
                        {availableSoftwareVersions.map((ver) => (
                          <option key={ver} value={ver}>
                            {ver}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* RAM Selection Section (Up to 15 GB) */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-blue-500" />
                        <span>Select Server RAM (Up to 15 GB)</span>
                      </label>
                      <span className="font-mono text-xs text-blue-400 font-semibold">
                        {(serverCreateForm.ramLimitMb / 1024).toFixed(0)} GB ({serverCreateForm.ramLimitMb} MB)
                      </span>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                      {RAM_TIER_GB_OPTIONS.map((gb) => {
                        const mb = gb * 1024;
                        const active = serverCreateForm.ramLimitMb === mb;
                        return (
                          <button
                            key={gb}
                            type="button"
                            onClick={() =>
                              setServerCreateForm({
                                ...serverCreateForm,
                                ramLimitMb: mb,
                                cpuCores: gb >= 12 ? 6 : gb >= 8 ? 4 : gb >= 4 ? 2 : 1,
                              })
                            }
                            className={`py-2.5 px-2 rounded-lg border text-center transition-all ${
                              active
                                ? 'bg-blue-600/20 border-blue-500 text-white shadow-sm shadow-blue-500/20'
                                : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                            }`}
                          >
                            <div className="font-mono text-xs font-bold">{gb} GB</div>
                            <div className="font-mono text-[10px] text-zinc-500">{mb} MB</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Storage Selection Section (Directly below RAM: 4 GB to 100 GB) */}
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Select Server Storage (4 GB – 100 GB)</span>
                      </label>
                      <span className="font-mono text-xs text-indigo-400 font-semibold">
                        {(serverCreateForm.diskLimitMb / 1024).toFixed(0)} GB ({serverCreateForm.diskLimitMb} MB)
                      </span>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                      {STORAGE_TIER_GB_OPTIONS.map((gb) => {
                        const mb = gb * 1024;
                        const active = serverCreateForm.diskLimitMb === mb;
                        return (
                          <button
                            key={gb}
                            type="button"
                            onClick={() => setServerCreateForm({ ...serverCreateForm, diskLimitMb: mb })}
                            className={`py-2.5 px-2 rounded-lg border text-center transition-all ${
                              active
                                ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-sm shadow-indigo-500/20'
                                : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-400 hover:border-zinc-600 hover:text-zinc-200'
                            }`}
                          >
                            <div className="font-mono text-xs font-bold">{gb} GB</div>
                            <div className="font-mono text-[10px] text-zinc-500">SSD</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Time Limit Selection Section (5m, 30m, 1d, 15d, 1-12mo, Permanent) */}
                  <TimeLimitSelector
                    value={serverCreateForm.timeLimitPreset}
                    onChange={(preset) =>
                      setServerCreateForm({ ...serverCreateForm, timeLimitPreset: preset })
                    }
                    title="Select Server Time Limit"
                  />

                  {/* Final Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-2 text-xs">
                        <span className="text-zinc-400">CPU vCores:</span>
                        <input
                          type="number"
                          min={1}
                          max={32}
                          value={serverCreateForm.cpuCores}
                          onChange={(e) =>
                            setServerCreateForm({ ...serverCreateForm, cpuCores: Number(e.target.value) })
                          }
                          className="w-16 px-2 py-1 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={serverCreateForm.sendEmailDetails}
                          onChange={(e) =>
                            setServerCreateForm({ ...serverCreateForm, sendEmailDetails: e.target.checked })
                          }
                          className="accent-blue-500"
                        />
                        <span>Email provisioning details to assigned user</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold text-white shadow-md shadow-blue-600/20"
                    >
                      Give Server to User
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {editingServer && (
            <form
              onSubmit={handleSaveServerEdits}
              className="obsidian-panel border-blue-500/40 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-7 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={editingServer.name}
                  onChange={(e) => setEditingServer({ ...editingServer, name: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">RAM (MB)</label>
                <input
                  type="number"
                  min={512}
                  value={editingServer.ramLimitMb}
                  onChange={(e) =>
                    setEditingServer({ ...editingServer, ramLimitMb: Number(e.target.value) })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">vCores</label>
                <input
                  type="number"
                  min={1}
                  value={editingServer.cpuCores}
                  onChange={(e) =>
                    setEditingServer({ ...editingServer, cpuCores: Number(e.target.value) })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">Disk (MB)</label>
                <input
                  type="number"
                  min={1024}
                  value={editingServer.diskLimitMb}
                  onChange={(e) =>
                    setEditingServer({ ...editingServer, diskLimitMb: Number(e.target.value) })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">Node</label>
                <select
                  value={editingServer.nodeId}
                  onChange={(e) => setEditingServer({ ...editingServer, nodeId: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                >
                  {clusterNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">Transfer Owner Email</label>
                <input
                  type="text"
                  value={editingServer.ownerEmailOrId}
                  onChange={(e) =>
                    setEditingServer({ ...editingServer, ownerEmailOrId: e.target.value })
                  }
                  placeholder="Optional new owner"
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="submit"
                  className="flex-1 py-1.5 px-3 rounded bg-blue-600 text-xs font-medium text-white"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingServer(null)}
                  className="py-1.5 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 text-xs"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {timeLimitServer && (
            <form
              onSubmit={handleSaveServerTimeLimit}
              className="obsidian-panel border-amber-500/40 rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-500" />
                    <span>Add / Update Server Time Limit — {timeLimitServer.name}</span>
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Current status:{' '}
                    <span className="font-mono font-semibold text-zinc-200">
                      {isServerTimeExpired(timeLimitServer, nowMs)
                        ? 'Expired (Start blocked · Zero data lost)'
                        : timeLimitServer.expiresAt
                          ? `Remaining ${formatTimeRemaining(timeLimitServer.expiresAt, nowMs)} (ends ${new Date(timeLimitServer.expiresAt).toLocaleString()})`
                          : 'Permanent (No Limit)'}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs">
                  <button
                    type="button"
                    onClick={() => setTimeLimitMode('add')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors ${
                      timeLimitMode === 'add'
                        ? 'bg-amber-600 text-white'
                        : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    Add Time
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeLimitMode('set')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors ${
                      timeLimitMode === 'set'
                        ? 'bg-blue-600 text-white'
                        : 'text-zinc-500 hover:text-zinc-200'
                    }`}
                  >
                    Reset From Now
                  </button>
                </div>
              </div>

              <TimeLimitSelector
                value={timeLimitPresetDraft}
                onChange={setTimeLimitPresetDraft}
                title="Select Time Limit to Add"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <p className="text-[11px] text-emerald-500">
                  Zero data loss guarantee: worlds, files, configs, and backups remain completely intact.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTimeLimitServer(null)}
                    className="px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingTimeLimit}
                    className="px-5 py-2 rounded-lg bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 disabled:opacity-50 text-xs font-semibold text-white shadow-md shadow-amber-600/20"
                  >
                    {savingTimeLimit
                      ? 'Applying Time...'
                      : timeLimitPresetDraft === 'permanent'
                        ? 'Make Permanent'
                        : timeLimitMode === 'add'
                          ? 'Add Time to Server'
                          : 'Set New Time Limit'}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="obsidian-panel rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 bg-zinc-50 dark:bg-zinc-900/90">
                    <th className="py-2.5 px-4 font-medium">Server &amp; Node</th>
                    <th className="py-2.5 px-3 font-medium">Owner</th>
                    <th className="py-2.5 px-3 font-medium">Status &amp; Time Limit</th>
                    <th className="py-2.5 px-3 font-medium text-right">Resources</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                  {servers.map((srv) => {
                    const srvTimeExpired = isServerTimeExpired(srv, nowMs);
                    return (
                    <tr key={srv.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70">
                      <td className="py-2.5 px-4">
                        <div className="font-medium">{srv.name}</div>
                        <div className="font-mono text-[11px] text-zinc-500">
                          {srv.software} {srv.version} · :{srv.port} · {srv.nodeId}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">{srv.ownerUsername}</td>
                      <td className="py-2.5 px-3">
                        <div className="capitalize font-medium">{srv.status}</div>
                        {srvTimeExpired ? (
                          <div className="text-[11px] text-red-500 font-mono font-semibold">
                            Time Limit Ended · Blocked
                          </div>
                        ) : srv.expiresAt ? (
                          <div className="text-[11px] text-amber-500 font-mono">
                            Time Left: {formatTimeRemaining(srv.expiresAt, nowMs)}
                          </div>
                        ) : (
                          <div className="text-[10px] text-emerald-500 font-mono">Permanent</div>
                        )}
                        {srv.scheduledDeletionAt && (
                          <div className="text-[11px] text-red-500 font-mono">
                            Deletes {new Date(srv.scheduledDeletionAt).toLocaleDateString()}
                          </div>
                        )}
                        {srv.excludeFromInactivity && (
                          <div className="text-[10px] text-emerald-500 font-mono">Exempt from 7d policy</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {srv.metrics.ramUsedMb}/{srv.ramLimitMb} MB · {srv.cpuCores}c
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => onInspectServer(srv)}
                            title="Inspect Console"
                            className="px-2 py-1 rounded bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-blue-500 inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Open</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTimeLimitServer(srv);
                              setTimeLimitPresetDraft(srv.timeLimitPreset || '1mo');
                              setTimeLimitMode('add');
                            }}
                            title="Add / Update Time Limit"
                            className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 ${
                              srvTimeExpired
                                ? 'border-red-500/50 text-red-400 bg-red-500/10'
                                : 'border-amber-500/40 text-amber-400'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            <span>Add Time</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingServer({
                                id: srv.id,
                                name: srv.name,
                                ramLimitMb: srv.ramLimitMb,
                                cpuCores: srv.cpuCores,
                                diskLimitMb: srv.diskLimitMb,
                                nodeId: srv.nodeId,
                                ownerEmailOrId: '',
                              })
                            }
                            title="Edit Quotas / Migrate / Transfer"
                            className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800"
                          >
                            <Sliders className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleServerFlag(
                                srv,
                                { suspended: !srv.suspended },
                                srv.suspended ? `Restored "${srv.name}"` : `Suspended "${srv.name}"`
                              )
                            }
                            title={srv.suspended ? 'Unsuspend' : 'Suspend'}
                            className={`px-2 py-1 rounded border text-[11px] ${
                              srv.suspended
                                ? 'border-emerald-500/40 text-emerald-500'
                                : 'border-amber-500/40 text-amber-500'
                            }`}
                          >
                            {srv.suspended ? 'Restore' : 'Suspend'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleServerFlag(
                                srv,
                                {
                                  excludeFromInactivity: !srv.excludeFromInactivity,
                                  cancelScheduledDeletion: srv.scheduledDeletionAt ? true : undefined,
                                },
                                srv.excludeFromInactivity
                                  ? 'Removed 7-day policy exemption'
                                  : 'Exempted server from 7-day inactivity deletion'
                              )
                            }
                            title="Toggle 7-day inactivity exemption"
                            className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-400 hover:text-emerald-500"
                          >
                            <Shield className="w-3.5 h-3.5" />
                          </button>
                          {srv.status === 'online' || srv.status === 'starting' ? (
                            <>
                              <button
                                type="button"
                                disabled={busyId === srv.id || srvTimeExpired}
                                onClick={() => handleAdminPower(srv.id, 'restart')}
                                title={srvTimeExpired ? 'Time limit ended — add time first' : 'Restart'}
                                className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 disabled:opacity-40"
                              >
                                <RotateCw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyId === srv.id}
                                onClick={() => handleAdminPower(srv.id, 'force-stop')}
                                title="Force Stop"
                                className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 text-amber-500"
                              >
                                <Square className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busyId === srv.id}
                                onClick={() => handleAdminPower(srv.id, 'kill')}
                                title="Kill Process"
                                className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 text-red-500"
                              >
                                <Skull className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === srv.id || srvTimeExpired}
                              title={srvTimeExpired ? 'Time limit ended — add time before starting' : 'Start / Wake'}
                              onClick={() =>
                                handleAdminPower(srv.id, srv.status === 'hibernating' ? 'wake' : 'start')
                              }
                              className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 text-emerald-500 disabled:opacity-35 disabled:text-zinc-500 disabled:cursor-not-allowed"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              api
                                .adminDeleteServer(srv.id)
                                .then((snap) => {
                                  onSnapshotUpdate(snap);
                                  onNotify(`Deleted server "${srv.name}"`);
                                })
                                .catch((err) => onNotify((err as Error).message, true))
                            }
                            title="Delete Server"
                            className="p-1.5 text-zinc-400 hover:text-red-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* NODES */}
      {subTab === 'nodes' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-bold">Cluster Nodes</h2>
              <p className="text-xs text-zinc-500">
                Manage execution hosts, resource capacities, and maintenance mode.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddNode((v) => !v)}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              {showAddNode ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showAddNode ? 'Close Form' : 'Add Wings Node'}</span>
            </button>
          </div>

          {showAddNode && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await api.adminCreateNode({
                    name: nodeForm.name,
                    fqdn: nodeForm.fqdn,
                    daemonPort: Number(nodeForm.daemonPort),
                    location: nodeForm.location,
                    totalCpuCores: Number(nodeForm.totalCpuCores),
                    totalRamMb: Number(nodeForm.totalRamGb) * 1024,
                    totalDiskMb: Number(nodeForm.totalDiskGb) * 1024,
                  });
                  onSnapshotUpdate(res.snapshot);
                  setShowAddNode(false);
                  onNotify('Added execution node');
                } catch (err) {
                  onNotify((err as Error).message, true);
                }
              }}
              className="obsidian-panel rounded-xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3"
            >
              <input
                type="text"
                required
                placeholder="Node Name"
                value={nodeForm.name}
                onChange={(e) => setNodeForm({ ...nodeForm, name: e.target.value })}
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              />
              <input
                type="text"
                required
                placeholder="FQDN / IP"
                value={nodeForm.fqdn}
                onChange={(e) => setNodeForm({ ...nodeForm, fqdn: e.target.value })}
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
              />
              <input
                type="text"
                required
                placeholder="Location"
                value={nodeForm.location}
                onChange={(e) => setNodeForm({ ...nodeForm, location: e.target.value })}
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                Create Node
              </button>
            </form>
          )}

          <div className="space-y-4">
            {clusterNodes.map((n) => {
              const cpuPct = Math.min(100, Math.round(n.cpuLoadPercent));
              const ramPct = Math.min(100, Math.round((n.usedRamMb / Math.max(1, n.totalRamMb)) * 100));
              const diskPct = Math.min(100, Math.round((n.usedDiskMb / Math.max(1, n.totalDiskMb)) * 100));
              return (
                <div key={n.id} className="obsidian-panel rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="font-display text-base font-bold">
                        {n.isBuiltin ? `Built-in Node (${n.name})` : n.name}
                      </h3>
                      <p className="text-xs text-zinc-500 font-mono">
                        {n.fqdn || n.hostname} · {n.location} · Uptime {formatNodeUptime(n.uptimeSeconds)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-mono uppercase ${
                          n.maintenanceMode ? 'text-amber-500' : 'text-emerald-500'
                        }`}
                      >
                        {n.maintenanceMode ? 'Maintenance' : n.status}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          api
                            .adminUpdateNode(n.id, { maintenanceMode: !n.maintenanceMode })
                            .then((snap) => {
                              onSnapshotUpdate(snap);
                              onNotify(
                                n.maintenanceMode
                                  ? `Disabled maintenance on ${n.name}`
                                  : `Enabled maintenance on ${n.name}`
                              );
                            })
                            .catch((err) => onNotify((err as Error).message, true))
                        }
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs inline-flex items-center gap-1"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        <span>{n.maintenanceMode ? 'Exit Maintenance' : 'Maintenance'}</span>
                      </button>
                      {!n.isBuiltin && (
                        <button
                          type="button"
                          onClick={() =>
                            api
                              .adminDeleteNode(n.id)
                              .then((snap) => {
                                onSnapshotUpdate(snap);
                                onNotify(`Removed node "${n.name}"`);
                              })
                              .catch((err) => onNotify((err as Error).message, true))
                          }
                          className="p-1.5 text-zinc-400 hover:text-red-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs font-mono">
                    <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                      <div className="flex items-center justify-between text-zinc-500">
                        <span className="inline-flex items-center gap-1">
                          <Cpu className="w-3.5 h-3.5 text-blue-500" /> CPU
                        </span>
                        <span>{cpuPct}%</span>
                      </div>
                      <div className="mt-2 text-zinc-400">
                        {n.allocatedCpuCores}/{n.totalCpuCores} cores allocated
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                      <div className="flex items-center justify-between text-zinc-500">
                        <span className="inline-flex items-center gap-1">
                          <Activity className="w-3.5 h-3.5 text-emerald-500" /> RAM
                        </span>
                        <span>{ramPct}%</span>
                      </div>
                      <div className="mt-2 text-zinc-400">
                        {(n.allocatedRamMb / 1024).toFixed(1)}/{(n.totalRamMb / 1024).toFixed(1)} GB alloc
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                      <div className="flex items-center justify-between text-zinc-500">
                        <span className="inline-flex items-center gap-1">
                          <HardDrive className="w-3.5 h-3.5 text-indigo-400" /> DISK
                        </span>
                        <span>{diskPct}%</span>
                      </div>
                      <div className="mt-2 text-zinc-400">
                        {(n.allocatedDiskMb / 1024).toFixed(1)}/{(n.totalDiskMb / 1024).toFixed(1)} GB alloc
                      </div>
                    </div>
                    <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                      <div className="flex items-center gap-1 text-zinc-500">
                        <Network className="w-3.5 h-3.5 text-cyan-400" /> NETWORK
                      </div>
                      <div className="mt-2 text-zinc-400">
                        ↓{formatBytes(n.networkRxBytes)} · ↑{formatBytes(n.networkTxBytes)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* USERS, RBAC ROLES & AUDIT LOGS */}
      {subTab === 'users' && (
        <div className="space-y-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const snap = await api.adminCreateUser(newUserForm);
                onSnapshotUpdate(snap);
                setNewUserForm({ username: '', email: '', password: '', role: 'user', serverLimit: 1 });
                onNotify('Created user account');
              } catch (err) {
                onNotify((err as Error).message, true);
              }
            }}
            className="obsidian-panel rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-display font-semibold">
              <UserPlus className="w-4 h-4 text-blue-500" />
              <span>Create User or Staff Account</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
              <input
                type="text"
                required
                placeholder="Username"
                value={newUserForm.username}
                onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              />
              <input
                type="email"
                required
                placeholder="Email"
                value={newUserForm.email}
                onChange={(e) => setNewUserForm({ ...newUserForm, email: e.target.value })}
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              />
              <input
                type="password"
                required
                minLength={5}
                placeholder="Password"
                value={newUserForm.password}
                onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              />
              <select
                value={newUserForm.role}
                onChange={(e) => setNewUserForm({ ...newUserForm, role: e.target.value as UserRole })}
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              >
                <option value="user">User</option>
                <option value="readonly_staff">Read-only Staff</option>
                <option value="moderator">Moderator</option>
                <option value="support">Support Staff</option>
                <option value="admin">Admin</option>
                <option value="super_admin">Super Admin</option>
              </select>
              <input
                type="number"
                min={0}
                max={100}
                value={newUserForm.serverLimit}
                onChange={(e) => setNewUserForm({ ...newUserForm, serverLimit: Number(e.target.value) })}
                placeholder="Server Limit"
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                Create
              </button>
            </div>
          </form>

          {editingUser && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const snap = await api.adminUpdateUser(editingUser.id, {
                    role: editingUser.role,
                    serverLimit: editingUser.serverLimit,
                    suspended: editingUser.suspended,
                    emailVerified: editingUser.emailVerified,
                    newPassword: editingUser.newPassword.trim() || undefined,
                  });
                  onSnapshotUpdate(snap);
                  setEditingUser(null);
                  onNotify('Updated user account');
                } catch (err) {
                  onNotify((err as Error).message, true);
                }
              }}
              className="obsidian-panel border-blue-500/40 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
            >
              <div>
                <div className="text-xs font-semibold mb-1">{editingUser.username}</div>
                <select
                  value={editingUser.role}
                  onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value as UserRole })}
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                >
                  <option value="user">User</option>
                  <option value="readonly_staff">Read-only Staff</option>
                  <option value="moderator">Moderator</option>
                  <option value="support">Support Staff</option>
                  <option value="admin">Admin</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">Server Limit</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={editingUser.serverLimit}
                  onChange={(e) =>
                    setEditingUser({ ...editingUser, serverLimit: Number(e.target.value) })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-500 mb-1">Reset Password</label>
                <input
                  type="password"
                  value={editingUser.newPassword}
                  onChange={(e) => setEditingUser({ ...editingUser, newPassword: e.target.value })}
                  placeholder="Optional"
                  className="w-full px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={editingUser.emailVerified}
                  onChange={(e) =>
                    setEditingUser({ ...editingUser, emailVerified: e.target.checked })
                  }
                />
                <span>Email Verified</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={editingUser.suspended}
                  onChange={(e) => setEditingUser({ ...editingUser, suspended: e.target.checked })}
                />
                <span>Suspended</span>
              </label>
              <div className="flex items-center gap-1.5">
                <button type="submit" className="flex-1 py-1.5 px-3 rounded bg-blue-600 text-xs text-white">
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="py-1.5 px-2.5 rounded border border-zinc-200 dark:border-zinc-700 text-xs"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Users Table */}
          <div className="obsidian-panel rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold">Registered Users ({filteredUsers.length})</span>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search email or username..."
                  className="pl-8 pr-3 py-1 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs w-56"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500">
                    <th className="py-2.5 px-4 font-medium">User</th>
                    <th className="py-2.5 px-3 font-medium">Role</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Limit &amp; IP</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70">
                      <td className="py-2.5 px-4">
                        <div className="font-medium">{u.username}</div>
                        <div className="text-[11px] text-zinc-500 font-mono">{u.email}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono">{u.role}</td>
                      <td className="py-2.5 px-3">
                        <span className={u.suspended ? 'text-red-500' : 'text-emerald-500'}>
                          {u.suspended ? 'Suspended' : 'Active'}
                        </span>
                        <span className="text-zinc-500 ml-2">
                          {u.emailVerified ? 'Verified' : 'Unverified'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-zinc-500">
                        {u.serverLimit} srv · {u.registeredIp}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setShowCreateServer(true);
                              setSubTab('servers');
                              setServerCreateForm((prev) => ({ ...prev, ownerEmailOrId: u.email }));
                              void handleConfirmRecipientEmail(u.email);
                            }}
                            className="px-2.5 py-1 rounded bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-blue-500 text-xs font-medium"
                          >
                            Deploy Server
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingUser({
                                id: u.id,
                                username: u.username,
                                role: u.role,
                                serverLimit: u.serverLimit,
                                newPassword: '',
                                suspended: u.suspended,
                                emailVerified: u.emailVerified,
                              })
                            }
                            className="px-2.5 py-1 rounded border border-zinc-200 dark:border-zinc-800 text-xs"
                          >
                            Edit
                          </button>
                          {u.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() =>
                                api
                                  .adminDeleteUser(u.id)
                                  .then((snap) => {
                                    onSnapshotUpdate(snap);
                                    onNotify(`Deleted user ${u.username}`);
                                  })
                                  .catch((err) => onNotify((err as Error).message, true))
                              }
                              className="p-1.5 text-zinc-400 hover:text-red-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* RBAC Role Matrix & Active Sessions */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="obsidian-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold">RBAC Roles &amp; Permissions ({roles.length})</h3>
              <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
                {roles.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold">
                        {r.name} <span className="font-mono text-[11px] text-zinc-500">({r.id})</span>
                      </div>
                      <div className="text-[11px] text-zinc-500">{r.permissions.join(', ')}</div>
                    </div>
                    {!r.isSystem && (
                      <button
                        type="button"
                        onClick={() =>
                          api
                            .adminDeleteRole(r.id)
                            .then((snap) => {
                              onSnapshotUpdate(snap);
                              onNotify(`Deleted custom role ${r.name}`);
                            })
                            .catch((err) => onNotify((err as Error).message, true))
                        }
                        className="text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const res = await api.adminUpsertRole({
                      ...roleForm,
                      id:
                        roleForm.id.trim() ||
                        roleForm.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
                    });
                    onSnapshotUpdate(res.snapshot);
                    setRoleForm({
                      id: '',
                      name: '',
                      description: '',
                      permissions: ['servers.view_all', 'support.manage'],
                      isSystem: false,
                    });
                    onNotify('Saved custom RBAC role');
                  } catch (err) {
                    onNotify((err as Error).message, true);
                  }
                }}
                className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 text-xs"
              >
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={roleForm.name}
                    onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                    placeholder="Custom Role Name"
                    className="px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                  <input
                    type="text"
                    value={roleForm.description}
                    onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                    placeholder="Description"
                    className="px-2.5 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {ALL_PERMISSIONS.map((perm) => {
                    const checked = roleForm.permissions.includes(perm);
                    return (
                      <label key={perm} className="inline-flex items-center gap-1 font-mono text-[10px]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setRoleForm({
                              ...roleForm,
                              permissions: e.target.checked
                                ? [...roleForm.permissions, perm]
                                : roleForm.permissions.filter((p) => p !== perm),
                            })
                          }
                        />
                        <span>{perm}</span>
                      </label>
                    );
                  })}
                </div>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium"
                >
                  Save Role
                </button>
              </form>
            </div>

            <div className="obsidian-panel rounded-xl p-5 space-y-4">
              <h3 className="font-display text-sm font-semibold">
                Security Audit Logs ({auditLogs.length}) &amp; Active Sessions ({sessions.length})
              </h3>
              <div className="max-h-48 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {auditLogs.slice(0, 25).map((log) => (
                  <div key={log.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-blue-500">{log.action}</span> · {log.details}
                      <div className="text-[10px] text-zinc-500 font-mono">
                        {log.actorUsername} ({log.actorRole}) · {log.ip}
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                      {new Date(log.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 max-h-40 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {sessions.slice(0, 12).map((s) => (
                  <div key={s.id} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono truncate">
                      {s.username} · {s.ip}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        api
                          .adminRevokeSession(s.id)
                          .then((snap) => {
                            onSnapshotUpdate(snap);
                            onNotify('Revoked user session');
                          })
                          .catch((err) => onNotify((err as Error).message, true))
                      }
                      className="text-red-500 hover:underline shrink-0"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SOFTWARE CATALOG & PLUGIN POLICIES */}
      {subTab === 'policies' && (
        <div className="space-y-6">
          <div className="obsidian-panel rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold">
              Minecraft Software Catalog Control ({softwareCatalog.length} Engines)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500">
                    <th className="py-2.5 px-4 font-medium">Software</th>
                    <th className="py-2.5 px-3 font-medium">Edition</th>
                    <th className="py-2.5 px-3 font-medium">Latest Version</th>
                    <th className="py-2.5 px-3 font-medium">Build</th>
                    <th className="py-2.5 px-4 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                  {softwareCatalog.map((item) => (
                    <tr key={item.software}>
                      <td className="py-2.5 px-4 font-semibold">{item.software}</td>
                      <td className="py-2.5 px-3 font-mono uppercase">{item.edition}</td>
                      <td className="py-2.5 px-3 font-mono">{item.latestVersion}</td>
                      <td className="py-2.5 px-3 font-mono text-zinc-500">{item.buildNumber}</td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            api
                              .adminUpdateCatalog(item.software, { approved: !item.approved })
                              .then((snap) => {
                                onSnapshotUpdate(snap);
                                onNotify(
                                  `${item.software} ${item.approved ? 'blocked' : 'approved'}`
                                );
                              })
                              .catch((err) => onNotify((err as Error).message, true))
                          }
                          className={`px-3 py-1 rounded text-xs font-medium ${
                            item.approved
                              ? 'bg-emerald-600/15 text-emerald-500'
                              : 'bg-red-600/15 text-red-500'
                          }`}
                        >
                          {item.approved ? 'Approved' : 'Blocked'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="obsidian-panel rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold">Plugin &amp; Mod Marketplace Policy</h3>
            <div className="flex flex-wrap gap-2 text-xs">
              {(['modrinth', 'hangar', 'spigot', 'curseforge'] as const).map((src) => {
                const enabled = settings.pluginPolicy.allowedSources.includes(src);
                return (
                  <button
                    key={src}
                    type="button"
                    onClick={() => {
                      const nextSources = enabled
                        ? settings.pluginPolicy.allowedSources.filter((s) => s !== src)
                        : [...settings.pluginPolicy.allowedSources, src];
                      api
                        .updateAdminSettings({
                          pluginPolicy: { ...settings.pluginPolicy, allowedSources: nextSources },
                        })
                        .then((res) => {
                          onSnapshotUpdate(res.snapshot);
                          onSettingsUpdate(res.settings);
                          onNotify('Updated marketplace sources');
                        })
                        .catch((err) => onNotify((err as Error).message, true));
                    }}
                    className={`px-3 py-1.5 rounded-lg border capitalize ${
                      enabled
                        ? 'bg-emerald-600/15 border-emerald-500/40 text-emerald-500'
                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
                    }`}
                  >
                    {src} ({enabled ? 'Allowed' : 'Blocked'})
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={blockedSlugInput}
                onChange={(e) => setBlockedSlugInput(e.target.value)}
                placeholder="Block plugin/mod slug (e.g. exploit-mod)"
                className="px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono w-64"
              />
              <button
                type="button"
                onClick={() => {
                  const clean = blockedSlugInput.trim().toLowerCase();
                  if (!clean) return;
                  const next = Array.from(new Set([...settings.pluginPolicy.blockedSlugs, clean]));
                  api
                    .updateAdminSettings({
                      pluginPolicy: { ...settings.pluginPolicy, blockedSlugs: next },
                    })
                    .then((res) => {
                      onSnapshotUpdate(res.snapshot);
                      onSettingsUpdate(res.settings);
                      setBlockedSlugInput('');
                      onNotify(`Blocked slug "${clean}"`);
                    })
                    .catch((err) => onNotify((err as Error).message, true));
                }}
                className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-medium"
              >
                Block Slug
              </button>
            </div>
            {settings.pluginPolicy.blockedSlugs.length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs">
                {settings.pluginPolicy.blockedSlugs.map((slug) => (
                  <button
                    key={slug}
                    type="button"
                    onClick={() =>
                      api
                        .updateAdminSettings({
                          pluginPolicy: {
                            ...settings.pluginPolicy,
                            blockedSlugs: settings.pluginPolicy.blockedSlugs.filter((s) => s !== slug),
                          },
                        })
                        .then((res) => {
                          onSnapshotUpdate(res.snapshot);
                          onSettingsUpdate(res.settings);
                        })
                        .catch((err) => onNotify((err as Error).message, true))
                    }
                    className="px-2.5 py-1 rounded bg-red-500/10 border border-red-500/30 font-mono text-red-500 inline-flex items-center gap-1"
                  >
                    <Ban className="w-3 h-3" />
                    <span>{slug} ×</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* COMMUNICATIONS: ANNOUNCEMENTS, TICKETS & EMAIL LOGS */}
      {subTab === 'comms' && (
        <div className="space-y-6">
          {/* Announcements */}
          <div className="obsidian-panel rounded-xl p-5 space-y-4">
            <h3 className="font-display text-sm font-semibold">Announcements &amp; Banners</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await api.adminUpsertAnnouncement(annForm);
                  onSnapshotUpdate(res.snapshot);
                  setAnnForm({
                    title: '',
                    message: '',
                    severity: 'info',
                    target: 'all',
                    published: true,
                    bannerActive: true,
                  });
                  onNotify('Published announcement');
                } catch (err) {
                  onNotify((err as Error).message, true);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs"
            >
              <input
                type="text"
                required
                value={annForm.title || ''}
                onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })}
                placeholder="Announcement title"
                className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
              />
              <input
                type="text"
                required
                value={annForm.message || ''}
                onChange={(e) => setAnnForm({ ...annForm, message: e.target.value })}
                placeholder="Banner message..."
                className="sm:col-span-2 px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
              />
              <div className="flex gap-2">
                <select
                  value={annForm.severity || 'info'}
                  onChange={(e) =>
                    setAnnForm({
                      ...annForm,
                      severity: e.target.value as AnnouncementItem['severity'],
                    })
                  }
                  className="px-2.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                >
                  <option value="info">Info</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="emergency">Emergency</option>
                </select>
                <button
                  type="submit"
                  className="flex-1 px-3 py-2 rounded-lg bg-blue-600 text-white font-semibold"
                >
                  Publish
                </button>
              </div>
            </form>

            <div className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
              {announcements.map((a) => (
                <div key={a.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono uppercase text-[10px] text-amber-500 mr-2">
                      {a.severity}
                    </span>
                    <span className="font-semibold">{a.title}</span>
                    <div className="text-zinc-500">{a.message}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      api
                        .adminDeleteAnnouncement(a.id)
                        .then((snap) => {
                          onSnapshotUpdate(snap);
                          onNotify('Deleted announcement');
                        })
                        .catch((err) => onNotify((err as Error).message, true))
                    }
                    className="p-1 text-zinc-400 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Support Ticket Triage */}
            {(() => {
              const filteredTickets =
                ticketFilter === 'all'
                  ? tickets
                  : tickets.filter((t) => t.status === ticketFilter);
              const activeTicket = selectedTicket
                ? tickets.find((t) => t.id === selectedTicket.id) || selectedTicket
                : null;
              return (
            <div className="obsidian-panel rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-display font-semibold">
                  <LifeBuoy className="w-4 h-4 text-blue-500" />
                  <span>Support Queue ({tickets.length})</span>
                </div>
                <div className="flex items-center gap-1">
                  {(['all', 'open', 'answered', 'closed'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setTicketFilter(st)}
                      className={`px-2 py-1 rounded text-[11px] font-medium capitalize ${
                        ticketFilter === st
                          ? 'bg-blue-600 text-white'
                          : 'bg-zinc-100 dark:bg-zinc-950 text-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={fetchNodeSnapshot}
                    title="Refresh tickets"
                    className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-400 hover:text-zinc-200 ml-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {filteredTickets.length === 0 ? (
                  <div className="text-zinc-500 py-4">
                    {tickets.length === 0
                      ? 'No support tickets raised yet.'
                      : `No ${ticketFilter} tickets.`}
                  </div>
                ) : (
                  filteredTickets.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => setSelectedTicket(t)}
                      className={`py-2.5 cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900/70 px-2 rounded flex items-center justify-between gap-2 ${
                        activeTicket?.id === t.id ? 'bg-blue-600/10' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{t.subject}</div>
                        <div className="text-[11px] text-zinc-500">
                          {t.username} · {t.category} · {t.priority} · {new Date(t.updatedAt).toLocaleString()}
                        </div>
                      </div>
                      <span
                        className={`font-mono uppercase text-[10px] shrink-0 ${
                          t.status === 'closed'
                            ? 'text-zinc-500'
                            : t.status === 'answered'
                              ? 'text-emerald-500'
                              : 'text-amber-500'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {activeTicket && (
                <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{activeTicket.subject}</div>
                      <div className="text-[11px] text-zinc-500 font-mono">
                        #{activeTicket.id} · Raised by {activeTicket.username}
                      </div>
                    </div>
                    <select
                      value={activeTicket.status}
                      onChange={(e) =>
                        api
                          .updateTicketStatus(
                            activeTicket.id,
                            e.target.value as SupportTicket['status']
                          )
                          .then((res) => {
                            setSelectedTicket(res.ticket);
                            fetchNodeSnapshot();
                          })
                          .catch((err) => onNotify((err as Error).message, true))
                      }
                      className="px-2 py-1 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-[11px]"
                    >
                      <option value="open">Open</option>
                      <option value="answered">Answered</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                  <div className="max-h-32 overflow-y-auto space-y-1.5">
                    {activeTicket.messages.map((m) => (
                      <div key={m.id} className="text-[11px]">
                        <span className="font-semibold">{m.authorName}:</span> {m.message}
                      </div>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!ticketReply.trim()) return;
                      api
                        .replyTicket(activeTicket.id, ticketReply.trim())
                        .then((res) => {
                          setSelectedTicket(res.ticket);
                          setTicketReply('');
                          fetchNodeSnapshot();
                          onNotify('Replied to ticket');
                        })
                        .catch((err) => onNotify((err as Error).message, true));
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={ticketReply}
                      onChange={(e) => setTicketReply(e.target.value)}
                      placeholder="Reply as staff..."
                      className="flex-1 px-2.5 py-1.5 rounded bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded bg-blue-600 text-white inline-flex items-center gap-1"
                    >
                      <Send className="w-3 h-3" />
                      <span>Reply</span>
                    </button>
                  </form>
                </div>
              )}
            </div>
              );
            })()}

            {/* Email Delivery Logs */}
            <div className="obsidian-panel rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-display font-semibold">
                  <Mail className="w-4 h-4 text-emerald-500" />
                  <span>Email Logs ({emailLogs.length})</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    api
                      .adminSendTestEmail()
                      .then((res) => {
                        onSnapshotUpdate(res.snapshot);
                        if (res.emailLog.status === 'failed') {
                          onNotify(res.emailLog.error || 'SMTP test delivery failed', true);
                        } else {
                          onNotify(`Test email delivered to ${res.emailLog.to}`);
                        }
                      })
                      .catch((err) => onNotify((err as Error).message, true))
                  }
                  className="px-3 py-1 rounded bg-emerald-600 text-white text-xs font-medium"
                >
                  Send Test Email
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {emailLogs.length === 0 ? (
                  <div className="text-zinc-500 py-4">No emails dispatched yet.</div>
                ) : (
                  emailLogs.slice(0, 20).map((em) => (
                    <div key={em.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium truncate">
                          {em.subject} &rarr; {em.to}
                        </div>
                        <div className="text-[11px] text-zinc-500 truncate">{em.previewBody}</div>
                        {em.error && (
                          <div className="text-[11px] text-red-500 truncate">{em.error}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={
                            em.status === 'sent' ? 'text-emerald-500' : 'text-red-500'
                          }
                        >
                          {em.status}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            api
                              .adminRetryEmail(em.id)
                              .then((res) => {
                                onSnapshotUpdate(res.snapshot);
                                if (res.emailLog.status === 'failed') {
                                  onNotify(res.emailLog.error || 'Retry failed', true);
                                } else {
                                  onNotify(`Email sent to ${res.emailLog.to}`);
                                }
                              })
                              .catch((err) => onNotify((err as Error).message, true))
                          }
                          className="text-blue-500 hover:underline"
                        >
                          Retry
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
