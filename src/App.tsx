import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Terminal,
  FolderOpen,
  Sliders,
  Package,
  Cpu,
  Activity,
  LogOut,
  Trash2,
  Menu,
  X,
  LayoutGrid,
  Server,
  Plus,
  Settings,
  User,
  ChevronLeft,
  ChevronRight,
  Archive,
  Globe,
  Users,
  Layers,
  Bell,
  LifeBuoy,
  Sun,
  Moon,
  ShieldAlert,
  Upload,
  RotateCcw,
} from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth } from './lib/firebase.ts';
import { api, getAuthToken, setAuthToken } from './lib/api.ts';
import { uploadManager, type UploadJobSnapshot } from './lib/uploadManager.ts';
import { AuthView } from './components/AuthView.tsx';
import { InstancesDashboard } from './components/InstancesDashboard.tsx';
import { ConsoleView } from './components/ConsoleView.tsx';
import { FileManagerView } from './components/FileManagerView.tsx';
import { WorldsView } from './components/WorldsView.tsx';
import { PlayersView } from './components/PlayersView.tsx';
import { BackupsView } from './components/BackupsView.tsx';
import { SoftwareManagerView } from './components/SoftwareManagerView.tsx';
import { PropertiesView } from './components/PropertiesView.tsx';
import { PluginsView } from './components/PluginsView.tsx';
import { OptimizationView } from './components/OptimizationView.tsx';
import { NotificationsView } from './components/NotificationsView.tsx';
import { SupportView } from './components/SupportView.tsx';
import { AdminNodeView } from './components/AdminNodeView.tsx';
import { AdminSettingsPage } from './components/AdminSettingsPage.tsx';
import { AccountView } from './components/AccountView.tsx';
import type {
  AdminNodeSnapshot,
  AnnouncementItem,
  ConsoleLogLine,
  NotificationItem,
  PlatformSettings,
  ServerWithMetrics,
  SoftwareCatalogItem,
  UserPublic,
  UserRole,
  WSMessage,
} from '../shared/types.ts';

type WorkspaceTab =
  | 'overview'
  | 'servers'
  | 'console'
  | 'files'
  | 'worlds'
  | 'players'
  | 'backups'
  | 'software'
  | 'plugins'
  | 'properties'
  | 'optimization'
  | 'notifications'
  | 'support'
  | 'admin-node'
  | 'admin-deploy'
  | 'admin-settings'
  | 'account';

const DEFAULT_SETTINGS: PlatformSettings = {
  panelName: 'ATLAS host',
  websiteDomain: 'atlashost.local',
  websiteDescription: 'Minecraft server hosting control plane with Java & Bedrock support.',
  tagline: 'Minecraft Server Control Plane',
  accentColor: 'blue',
  themeMode: 'dark',
  nodeName: 'local-node-01',
  defaultRamMb: 4096,
  defaultCpuCores: 2,
  defaultDiskMb: 10240,
  defaultServerLimit: 1,
  hibernationHours: 6,
  hibernationDeleteHours: 48,
  offlinePolicyEnabled: true,
  offlinePolicyDays: 7,
  deletionGraceHours: 48,
  autoFinalBackupBeforeDelete: true,
  wakeOnJoinEnabled: true,
  enforceIpLimit: true,
  registrationEnabled: true,
  requireEmailVerification: false,
  maintenanceMode: false,
  maintenanceMessage: '',
  autoCrashRecovery: true,
  autoUpdateCatalog: true,
  backupStorageLimitMb: 4096,
  backupRetentionDefault: 5,
  maxUploadMb: 102400,
  maxZipMb: 102400,
  rateLimitPerMin: 180,
  smtp: {
    host: '',
    port: 587,
    secure: false,
    username: '',
    senderEmail: 'noreply@atlashost.local',
    senderName: 'ATLAS host',
    configured: false,
  },
  pluginPolicy: {
    allowedSources: ['modrinth', 'hangar', 'spigot', 'curseforge'],
    approvedSlugs: [],
    blockedSlugs: [],
    requireCompatibilityCheck: true,
  },
};

const ACCENT_CLASSES: Record<PlatformSettings['accentColor'], string> = {
  blue: 'text-blue-400',
  emerald: 'text-emerald-400',
  cyan: 'text-cyan-400',
  amber: 'text-amber-400',
  rose: 'text-rose-400',
};

function isStaffRole(role: UserRole): boolean {
  return role !== 'user';
}

function isAdminRole(role: UserRole): boolean {
  return role === 'super_admin' || role === 'admin';
}

const SERVER_SUBTABS: WorkspaceTab[] = [
  'console',
  'files',
  'worlds',
  'players',
  'backups',
  'software',
  'plugins',
  'properties',
  'optimization',
];

function getInitialRouteState(): {
  path: string;
  authMode: 'login' | 'register' | null;
  tab: WorkspaceTab;
  serverId: string | null;
} {
  const path = window.location.pathname || '/';
  if (path === '/login') return { path, authMode: 'login', tab: 'overview', serverId: null };
  if (path === '/register') return { path, authMode: 'register', tab: 'overview', serverId: null };
  if (path === '/admin/settings') return { path, authMode: null, tab: 'admin-settings', serverId: null };
  if (path === '/admin/servers/create') return { path, authMode: null, tab: 'admin-deploy', serverId: null };
  if (path.startsWith('/admin')) return { path, authMode: null, tab: 'admin-node', serverId: null };
  if (path === '/servers') return { path, authMode: null, tab: 'servers', serverId: null };
  if (path.startsWith('/servers/')) {
    const parts = path.split('/').filter(Boolean);
    const sid = parts[1] || null;
    const sub = parts[2] as WorkspaceTab | undefined;
    const validTab = sub && SERVER_SUBTABS.includes(sub) ? sub : 'console';
    return { path, authMode: null, tab: validTab, serverId: sid };
  }
  if (path === '/notifications') return { path, authMode: null, tab: 'notifications', serverId: null };
  if (path === '/support') return { path, authMode: null, tab: 'support', serverId: null };
  if (path === '/account') return { path, authMode: null, tab: 'account', serverId: null };
  return { path, authMode: null, tab: 'overview', serverId: null };
}

export default function App() {
  const initialRoute = getInitialRouteState();
  const [settings, setSettings] = useState<PlatformSettings>(DEFAULT_SETTINGS);
  const [localThemeOverride, setLocalThemeOverride] = useState<'dark' | 'light' | null>(null);
  const [authViewMode, setAuthViewMode] = useState<'login' | 'register' | null>(initialRoute.authMode);
  const [routePath, setRoutePath] = useState<string>(initialRoute.path);

  const [authInitializing, setAuthInitializing] = useState(true);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [servers, setServers] = useState<ServerWithMetrics[]>([]);
  const [selectedServerId, setSelectedServerId] = useState<string | null>(initialRoute.serverId);
  const [softwareCatalog, setSoftwareCatalog] = useState<SoftwareCatalogItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialRoute.tab);
  const [consoleLogs, setConsoleLogs] = useState<Record<string, ConsoleLogLine[]>>({});
  const [adminSnapshot, setAdminSnapshot] = useState<AdminNodeSnapshot | null>(null);
  const [supportUpdateTick, setSupportUpdateTick] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [toast, setToast] = useState<{ text: string; isError: boolean } | null>(null);
  const [uploadJobs, setUploadJobs] = useState<UploadJobSnapshot[]>([]);

  const shouldReduceMotion = useReducedMotion();
  const wsRef = useRef<WebSocket | null>(null);
  const activeServer = servers.find((s) => s.id === selectedServerId) || servers[0] || null;
  const activeTheme = localThemeOverride || settings.themeMode || 'dark';

  function pushPath(nextPath: string) {
    setRoutePath(nextPath);
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
  }

  function notify(text: string, isError: boolean = false) {
    setToast({ text, isError });
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 3800);
  }

  useEffect(() => {
    const onPopState = () => {
      const next = getInitialRouteState();
      setRoutePath(next.path);
      setAuthViewMode(next.authMode);
      setActiveTab(next.tab);
      if (next.serverId) {
        setSelectedServerId(next.serverId);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', activeTheme === 'dark');
  }, [activeTheme]);

  useEffect(() => {
    api
      .getPublicSettings()
      .then((res) => setSettings(res.settings))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function restoreSession() {
      const delays = [0, 450, 900];
      for (let i = 0; i < delays.length; i++) {
        if (cancelled) return;
        if (delays[i] > 0) {
          await new Promise((r) => setTimeout(r, delays[i]));
        }
        try {
          const res = await api.session();
          if (cancelled) return;
          if (res.authenticated && res.user) {
            const currentToken = getAuthToken();
            if (!currentToken && res.wsToken) {
              setAuthToken(res.wsToken);
            } else if (currentToken) {
              setAuthToken(currentToken);
            }
            setUser(res.user);
            if (initialRoute.authMode) {
              setAuthViewMode(null);
              pushPath('/');
            }
          } else {
            setAuthToken(null);
            setUser(null);
          }
          if (!cancelled) {
            setAuthInitializing(false);
          }
          return;
        } catch {
          if (i === delays.length - 1 && !cancelled) {
            setAuthInitializing(false);
          }
        }
      }
    }

    void restoreSession();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.title = `${settings.panelName} — Minecraft Server Hosting Panel`;
  }, [settings.panelName]);

  async function loadUserWorkspace(currentUser: UserPublic) {
    try {
      const [srvRes, notifRes, annRes] = await Promise.all([
        api.listServers(isStaffRole(currentUser.role) ? 'all' : undefined),
        api.getNotifications(),
        api.getAnnouncements(),
      ]);
      setServers(srvRes.servers);
      setSelectedServerId((curr) => {
        if (curr && srvRes.servers.some((s) => s.id === curr)) return curr;
        return srvRes.servers[0]?.id || null;
      });
      if (srvRes.softwareCatalog) {
        setSoftwareCatalog(srvRes.softwareCatalog);
      }
      setNotifications(notifRes.notifications);
      setAnnouncements(annRes.announcements);
    } catch (err) {
      notify((err as Error).message, true);
    }
  }

  function handleAuthenticated(token: string, authedUser: UserPublic) {
    setAuthToken(token);
    setUser(authedUser);
    setAuthInitializing(false);
    setAuthViewMode(null);
    if (routePath.startsWith('/admin') && isStaffRole(authedUser.role)) {
      setActiveTab(routePath === '/admin/settings' ? 'admin-settings' : 'admin-node');
    } else if (routePath === '/login' || routePath === '/register') {
      setActiveTab('overview');
      pushPath('/');
    } else {
      const next = getInitialRouteState();
      setActiveTab(next.tab);
      if (next.serverId) setSelectedServerId(next.serverId);
    }
  }

  function handleLogout() {
    api.logout().catch(() => {});
    signOut(auth).catch(() => {});
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setAuthToken(null);
    setUser(null);
    setServers([]);
    setSelectedServerId(null);
    setConsoleLogs({});
    setAdminSnapshot(null);
    setNotifications([]);
    setActiveTab('overview');
    pushPath('/');
  }

  function handleToggleTheme() {
    const next = activeTheme === 'dark' ? 'light' : 'dark';
    setLocalThemeOverride(next);
    if (user && isAdminRole(user.role)) {
      api
        .updateAdminSettings({ themeMode: next })
        .then((res) => {
          setSettings(res.settings);
          setAdminSnapshot(res.snapshot);
        })
        .catch(() => {});
    }
  }

  useEffect(() => {
    if (!user) return;
    loadUserWorkspace(user);
    if (isStaffRole(user.role)) {
      api
        .getAdminNode()
        .then((snap) => setAdminSnapshot(snap))
        .catch(() => {});
    }
    const unsubJobs = uploadManager.subscribe(setUploadJobs);
    const unsubDone = uploadManager.onCompleted(({ job, server: updatedSrv }) => {
      if (updatedSrv) {
        setServers((prev) => prev.map((s) => (s.id === updatedSrv.id ? updatedSrv : s)));
      }
      notify(`Uploaded ${job.uploadedLabel || job.relativePath}`);
    });
    void uploadManager.resumeAll();
    return () => {
      unsubJobs();
      unsubDone();
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    const token = getAuthToken();

    let closedByEffect = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      if (closedByEffect) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = token
        ? `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(token)}`
        : `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        if (activeServer) {
          ws.send(JSON.stringify({ action: 'subscribe:server', serverId: activeServer.id }));
        }
        if (user && isStaffRole(user.role)) {
          ws.send(JSON.stringify({ action: 'subscribe:admin' }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as WSMessage;
          if (msg.type === 'console:history' && msg.serverId) {
            setConsoleLogs((prev) => ({
              ...prev,
              [msg.serverId!]: msg.payload as ConsoleLogLine[],
            }));
          } else if (msg.type === 'console:line' && msg.serverId) {
            const line = msg.payload as ConsoleLogLine;
            setConsoleLogs((prev) => {
              const existing = prev[msg.serverId!] || [];
              if (existing.some((l) => l.id === line.id)) return prev;
              const next = [...existing, line].slice(-400);
              return { ...prev, [msg.serverId!]: next };
            });
          } else if (msg.type === 'server:update' && msg.serverId) {
            const updated = msg.payload as ServerWithMetrics;
            setServers((prev) => {
              const exists = prev.some((s) => s.id === updated.id);
              if (exists) {
                return prev.map((s) => (s.id === updated.id ? updated : s));
              }
              if (user && (updated.ownerId === user.id || isStaffRole(user.role))) {
                return [updated, ...prev];
              }
              return prev;
            });
          } else if (msg.type === 'server:deleted') {
            if (msg.serverId) {
              setServers((prev) => prev.filter((s) => s.id !== msg.serverId));
              setSelectedServerId((curr) => (curr === msg.serverId ? null : curr));
              setConsoleLogs((prev) => {
                const next = { ...prev };
                delete next[msg.serverId!];
                return next;
              });
              const reason = (msg.payload as { reason?: string } | undefined)?.reason;
              if (reason) notify(`Server removed: ${reason}`);
            } else {
              setServers([]);
              setSelectedServerId(null);
              setConsoleLogs({});
              notify('Panel servers were reset by administrator');
            }
          } else if (msg.type === 'node:update') {
            setAdminSnapshot(msg.payload as AdminNodeSnapshot);
          } else if (msg.type === 'settings:update') {
            setSettings(msg.payload as PlatformSettings);
          } else if (msg.type === 'notification:new') {
            const item = msg.payload as NotificationItem;
            setNotifications((prev) => [item, ...prev.filter((n) => n.id !== item.id)].slice(0, 100));
          } else if (msg.type === 'announcement:update') {
            if (Array.isArray(msg.payload)) {
              setAnnouncements(msg.payload as AnnouncementItem[]);
            } else {
              api
                .getAnnouncements()
                .then((res) => setAnnouncements(res.announcements))
                .catch(() => {});
            }
          } else if (msg.type === 'support:update') {
            setSupportUpdateTick((c) => c + 1);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByEffect) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    }

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [user?.id, activeServer?.id]);

  function handleSendCommand(cmd: string) {
    if (!activeServer) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ action: 'console:command', serverId: activeServer.id, command: cmd })
      );
    } else {
      api.sendCommand(activeServer.id, cmd).catch((err) => notify((err as Error).message, true));
    }
  }

  async function handleAdminDeleteServer() {
    if (!activeServer || !isAdminRole(user?.role || 'user')) return;
    try {
      await api.deleteServer(activeServer.id);
      setServers((prev) => prev.filter((s) => s.id !== activeServer.id));
      setSelectedServerId(null);
      setConsoleLogs((prev) => {
        const next = { ...prev };
        delete next[activeServer.id];
        return next;
      });
      navigateTo('servers');
      notify('Server deleted');
    } catch (err) {
      notify((err as Error).message, true);
    }
  }

  if (authInitializing) {
    return (
      <div className="min-h-screen obsidian-ambient-bg text-zinc-900 dark:text-zinc-100 flex items-center justify-center">
        <div className="obsidian-panel rounded-xl px-6 py-4 text-xs text-zinc-500 dark:text-zinc-400">
          Restoring session...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        settings={settings}
        activeTheme={activeTheme}
        initialMode={authViewMode || 'login'}
        onToggleTheme={handleToggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const staff = isStaffRole(user.role);
  const admin = isAdminRole(user.role);
  const unreadNotifs = notifications.filter((n) => !n.read).length;
  const accentText = ACCENT_CLASSES[settings.accentColor] || 'text-blue-400';
  const isModEngine = activeServer
    ? ['Forge', 'Fabric', 'NeoForge', 'Quilt'].includes(activeServer.software)
    : false;

  const isServerSubTab =
    activeTab === 'console' ||
    activeTab === 'files' ||
    activeTab === 'worlds' ||
    activeTab === 'players' ||
    activeTab === 'backups' ||
    activeTab === 'software' ||
    activeTab === 'plugins' ||
    activeTab === 'properties' ||
    activeTab === 'optimization';

  const serverNavItems: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode }> = [
    { id: 'console', label: 'Terminal', icon: <Terminal className="w-4 h-4" /> },
    { id: 'properties', label: 'Properties', icon: <Sliders className="w-4 h-4" /> },
    { id: 'files', label: 'File Manager', icon: <FolderOpen className="w-4 h-4" /> },
    { id: 'worlds', label: 'Worlds', icon: <Globe className="w-4 h-4" /> },
    { id: 'players', label: 'Players', icon: <Users className="w-4 h-4" /> },
    { id: 'plugins', label: isModEngine ? 'Mods' : 'Plugins', icon: <Package className="w-4 h-4" /> },
    { id: 'software', label: 'Software', icon: <Layers className="w-4 h-4" /> },
    { id: 'backups', label: 'Backup', icon: <Archive className="w-4 h-4" /> },
    { id: 'optimization', label: 'Settings & Playit', icon: <Cpu className="w-4 h-4" /> },
  ];

  function navigateTo(tab: WorkspaceTab, serverIdOverride?: string) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    const sid = serverIdOverride || activeServer?.id;
    if (tab === 'overview') pushPath('/');
    else if (tab === 'servers') pushPath('/servers');
    else if (tab === 'notifications') pushPath('/notifications');
    else if (tab === 'support') pushPath('/support');
    else if (tab === 'account') pushPath('/account');
    else if (tab === 'admin-node') pushPath('/admin');
    else if (tab === 'admin-deploy') pushPath('/admin/servers/create');
    else if (tab === 'admin-settings') pushPath('/admin/settings');
    else if (sid) {
      pushPath(tab === 'console' ? `/servers/${sid}` : `/servers/${sid}/${tab}`);
    }
  }

  const breadcrumbTrail = (() => {
    if (activeTab === 'overview') return ['Overview'];
    if (activeTab === 'servers') return ['Servers'];
    if (activeTab === 'notifications') return ['Notifications'];
    if (activeTab === 'support') return ['Support & Docs'];
    if (activeTab === 'admin-node') return ['Admin', 'Control Plane'];
    if (activeTab === 'admin-deploy') return ['Admin', 'Create & Assign Server'];
    if (activeTab === 'admin-settings') return ['Admin', 'System Settings'];
    if (activeTab === 'account') return ['My Account'];
    const tabLabel = serverNavItems.find((i) => i.id === activeTab)?.label || 'Terminal';
    return ['Servers', activeServer?.name || 'Instance', tabLabel];
  })();

  const isUnauthorizedAdminPath =
    (activeTab === 'admin-node' || activeTab === 'admin-deploy' || activeTab === 'admin-settings' || routePath.startsWith('/admin')) &&
    !staff;

  const isUnauthorizedSettingsPath = activeTab === 'admin-settings' && !admin;

  if (activeTab === 'admin-settings' && admin) {
    return (
      <>
        {toast && (
          <div
            className={`fixed top-4 right-4 z-50 px-4 py-2.5 rounded-lg border text-xs flex items-center gap-3 shadow-xl ${
              toast.isError
                ? 'bg-red-950/95 border-red-500/40 text-red-100'
                : 'bg-emerald-950/95 border-emerald-500/40 text-emerald-100'
            }`}
          >
            <span>{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} className="text-zinc-300">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <AdminSettingsPage
          currentUser={user}
          settings={settings}
          liveSnapshot={adminSnapshot}
          onSnapshotUpdate={(snap) => {
            setAdminSnapshot(snap);
            setServers(snap.servers);
            setSoftwareCatalog(snap.softwareCatalog);
          }}
          onSettingsUpdate={(nextSettings) => {
            setSettings(nextSettings);
            setLocalThemeOverride(null);
          }}
          onUserUpdated={(newToken, updatedUser) => {
            if (newToken) setAuthToken(newToken);
            setUser(updatedUser);
          }}
          onBackToApp={() => navigateTo('overview')}
          onNotify={notify}
        />
      </>
    );
  }

  const nameParts = (settings.panelName || 'ATLAS host').trim().split(' ');
  const brandHead = nameParts[0];
  const brandTail = nameParts.slice(1).join(' ');

  return (
    <div className="relative min-h-screen obsidian-ambient-bg text-zinc-900 dark:text-zinc-100 flex overflow-x-hidden">
      {/* Continuous ambient telemetry orbs inside the panel */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0" aria-hidden="true">
        <div className="panel-aurora-a absolute -top-24 -left-20 w-96 h-96 rounded-full bg-blue-500/10 blur-3xl" />
        <div className="panel-aurora-b absolute -bottom-24 right-[8%] w-[28rem] h-[28rem] rounded-full bg-emerald-500/10 blur-3xl" />
        {!shouldReduceMotion && (
          <motion.div
            className="absolute top-1/3 left-1/2 w-72 h-72 rounded-full bg-indigo-500/10 blur-3xl"
            animate={{ x: [-40, 40, -40], y: [-24, 24, -24], opacity: [0.25, 0.55, 0.25] }}
            transition={{ duration: 15, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}
      </div>

      {/* AxoraCloud Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 ${
          sidebarCollapsed ? 'lg:w-20' : 'lg:w-64'
        } w-64 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-xl border-r border-zinc-200 dark:border-zinc-800/80 flex flex-col justify-between transition-all duration-300 select-none lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col min-h-0 overflow-y-auto">
          <div className="h-16 px-4 border-b border-zinc-200 dark:border-zinc-800/70 bg-zinc-50/70 dark:bg-zinc-900/30 flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('overview')}
              className="flex items-center gap-2.5 min-w-0 text-left"
            >
              <div className="panel-logo-halo w-8 h-8 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 border border-blue-400/30 flex items-center justify-center shrink-0 overflow-hidden shadow-md shadow-blue-600/20">
                {settings.panelLogo ? (
                  <img src={settings.panelLogo} alt={settings.panelName} className="w-full h-full object-cover" />
                ) : (
                  <span className="font-display text-sm font-bold text-white">
                    {brandHead.slice(0, 1).toUpperCase()}
                  </span>
                )}
              </div>
              {!sidebarCollapsed && (
                <span className="font-display text-sm font-bold tracking-tight truncate">
                  {brandHead}
                  {brandTail ? <span className="text-blue-500"> {brandTail}</span> : null}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="hidden lg:inline-flex p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
            >
              {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1 text-zinc-400"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3 space-y-5">
            {/* Navigation */}
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-2.5 py-1 text-[11px] font-medium text-zinc-500">Navigation</div>
              )}
              <button
                type="button"
                onClick={() => navigateTo('overview')}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'overview'
                    ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/25'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                }`}
              >
                <LayoutGrid className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Overview</span>}
              </button>

              <button
                type="button"
                onClick={() => navigateTo('servers')}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'servers'
                    ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/25'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                }`}
              >
                <Server className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Servers ({servers.length})</span>}
              </button>

              <button
                type="button"
                onClick={() => navigateTo('notifications')}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'notifications'
                    ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/25'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Bell className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Notifications</span>}
                </span>
                {unreadNotifs > 0 && !sidebarCollapsed && (
                  <span className="font-mono text-[11px] text-amber-500 font-semibold tabular-nums">
                    {unreadNotifs}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => navigateTo('support')}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'support'
                    ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/25'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                }`}
              >
                <LifeBuoy className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Support &amp; Docs</span>}
              </button>
            </div>

            {/* Fleet & Control — Strictly Admin/Staff ONLY */}
            {staff && (
              <div className="space-y-1">
                {!sidebarCollapsed && (
                  <div className="px-2.5 py-1 text-[11px] font-medium text-zinc-500">
                    Fleet &amp; Control
                  </div>
                )}
                {admin && (
                  <button
                    type="button"
                    onClick={() => navigateTo('admin-deploy')}
                    className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      activeTab === 'admin-deploy'
                        ? 'bg-indigo-500/10 text-indigo-500 dark:text-indigo-400 border border-indigo-500/25'
                        : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                    }`}
                  >
                    <Plus className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && <span>Deploy Server</span>}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigateTo('admin-node')}
                  className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    activeTab === 'admin-node'
                      ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/25'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                  }`}
                >
                  <Activity className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Admin Panel (/admin)</span>}
                </button>
                {admin && (
                  <button
                    type="button"
                    onClick={() => navigateTo('admin-settings')}
                    className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70 transition-colors whitespace-nowrap"
                  >
                    <Settings className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && <span>Admin Settings</span>}
                  </button>
                )}
              </div>
            )}

            {/* Active Server Control */}
            {activeServer && isServerSubTab && (
              <div className="space-y-1">
                {!sidebarCollapsed && (
                  <div className="px-2.5 py-1 text-[11px] font-medium text-zinc-500">
                    Server Management
                  </div>
                )}
                {!sidebarCollapsed && servers.length > 1 && (
                  <div className="px-1 pb-1.5">
                    <select
                      value={activeServer.id}
                      onChange={(e) => setSelectedServerId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs"
                    >
                      {servers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.ownerUsername})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {serverNavItems.map((item) => {
                  const selected = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateTo(item.id)}
                      className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-zinc-200/80 dark:bg-zinc-800/80 text-zinc-900 dark:text-white border border-zinc-300 dark:border-zinc-700/80'
                          : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                      }`}
                    >
                      <span className={selected ? accentText : 'text-zinc-400'}>{item.icon}</span>
                      {!sidebarCollapsed && <span>{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Account */}
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-2.5 py-1 text-[11px] font-medium text-zinc-500">Account</div>
              )}
              <button
                type="button"
                onClick={() => navigateTo('account')}
                className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'account'
                    ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/25'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>My Account</span>}
              </button>
            </div>
          </div>
        </div>

        {/* Account Footer */}
        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800/70 space-y-2.5 shrink-0">
          {admin && activeServer && isServerSubTab && !sidebarCollapsed && (
            <button
              type="button"
              onClick={handleAdminDeleteServer}
              className="w-full py-1.5 px-3 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-red-500/15 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 hover:text-red-500 flex items-center justify-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Server</span>
            </button>
          )}

          <div className="flex items-center justify-between gap-2.5 px-2 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-md bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-xs font-semibold text-blue-600 dark:text-blue-300 shrink-0 overflow-hidden">
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} alt={user.username} className="w-full h-full object-cover" />
                ) : (
                  user.username.slice(0, 1).toUpperCase()
                )}
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{user.username}</div>
                  <div className="text-[11px] font-mono text-zinc-500 truncate">
                    {user.role.replace('_', ' ')}
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Logout"
              className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        <header className="relative overflow-hidden h-16 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/85 dark:bg-zinc-950/85 backdrop-blur-md px-6 flex items-center justify-between gap-6">
          <div
            aria-hidden="true"
            className="panel-header-beam pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-blue-500/10 to-transparent"
          />
          <div className="relative flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-zinc-500 truncate">
              <span className="inline-flex items-center gap-2 font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  {wsConnected && !shouldReduceMotion && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span
                    className={`relative inline-flex rounded-full h-2 w-2 ${
                      wsConnected ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                </span>
                <span>{settings.panelName}</span>
              </span>
              {breadcrumbTrail.map((crumb, idx) => (
                <React.Fragment key={crumb + idx}>
                  <span aria-hidden="true">/</span>
                  <span
                    className={`truncate ${
                      idx === breadcrumbTrail.length - 1
                        ? 'text-zinc-900 dark:text-zinc-100 font-medium'
                        : 'text-zinc-500'
                    }`}
                  >
                    {crumb}
                  </span>
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="relative flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleTheme}
              title={activeTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
            >
              {activeTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {isServerSubTab ? (
              <button
                type="button"
                onClick={() => navigateTo('servers')}
                className="px-3.5 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium whitespace-nowrap"
              >
                All Servers
              </button>
            ) : admin ? (
              <button
                type="button"
                onClick={() => navigateTo('admin-deploy')}
                className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold text-white whitespace-nowrap"
              >
                Create &amp; Assign Server
              </button>
            ) : null}
          </div>
        </header>

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto">
          {settings.maintenanceMode && (
            <div className="mb-4 px-4 py-2.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-200">
              Platform Maintenance Mode Active: {settings.maintenanceMessage || 'Scheduled maintenance in progress.'}
            </div>
          )}

          {toast && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className={`mb-5 px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between ${
                toast.isError
                  ? 'bg-red-500/10 border-red-500/30 text-red-600 dark:text-red-200'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-200'
              }`}
            >
              <span>{toast.text}</span>
              <button type="button" onClick={() => setToast(null)} className="ml-4">
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}

          <motion.div
            key={activeTab + (activeServer?.id || 'none')}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {isUnauthorizedAdminPath || isUnauthorizedSettingsPath ? (
              <div className="obsidian-panel rounded-xl p-10 text-center space-y-4 max-w-lg mx-auto mt-8">
                <div className="w-12 h-12 rounded-xl bg-red-500/10 border border-red-500/30 mx-auto flex items-center justify-center">
                  <ShieldAlert className="w-6 h-6 text-red-500" />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold">403 — Access Restricted</h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    The Admin Panel at /admin is strictly restricted to authorized administrators.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo('servers')}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
                >
                  Return to Assigned Servers
                </button>
              </div>
            ) : null}

            {(activeTab === 'overview' || activeTab === 'servers') && !isUnauthorizedAdminPath && (
              <InstancesDashboard
                mode={activeTab}
                settings={settings}
                user={user}
                servers={servers}
                notifications={notifications}
                announcements={announcements}
                adminSnapshot={adminSnapshot}
                onSelectServer={(srv) => {
                  setSelectedServerId(srv.id);
                  navigateTo('console', srv.id);
                }}
                onAdminDeploy={admin ? () => navigateTo('admin-deploy') : undefined}
                onManageNode={() => navigateTo('admin-node')}
                onOpenNotifications={() => navigateTo('notifications')}
                onOpenSupport={() => navigateTo('support')}
                onServerUpdated={(srv) =>
                  setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                }
                onNotify={notify}
              />
            )}

            {activeTab === 'notifications' && (
              <NotificationsView
                notifications={notifications}
                onNotificationsChange={setNotifications}
                onOpenServer={(serverId) => {
                  setSelectedServerId(serverId);
                  navigateTo('console', serverId);
                }}
                onNotify={notify}
              />
            )}

            {activeTab === 'support' && (
              <SupportView user={user} refreshKey={supportUpdateTick} onNotify={notify} />
            )}

            {(activeTab === 'admin-node' || activeTab === 'admin-deploy') && staff && (
              <AdminNodeView
                currentUser={user}
                liveSnapshot={adminSnapshot}
                initialSubTab={activeTab === 'admin-deploy' ? 'servers' : 'overview'}
                initialOpenCreateServer={activeTab === 'admin-deploy'}
                onSnapshotUpdate={(snap) => {
                  setAdminSnapshot(snap);
                  setServers(snap.servers);
                  setSoftwareCatalog(snap.softwareCatalog);
                }}
                onSettingsUpdate={(nextSettings) => {
                  setSettings(nextSettings);
                  setLocalThemeOverride(null);
                }}
                onUserUpdated={(newToken, updatedUser) => {
                  if (newToken) setAuthToken(newToken);
                  setUser(updatedUser);
                }}
                onInspectServer={(srv) => {
                  setSelectedServerId(srv.id);
                  navigateTo('console', srv.id);
                }}
                onNotify={notify}
              />
            )}

            {activeTab === 'account' && (
              <AccountView
                user={user}
                onUserUpdated={(newToken, updatedUser) => {
                  if (newToken) setAuthToken(newToken);
                  setUser(updatedUser);
                }}
                onNotify={notify}
              />
            )}

            {isServerSubTab &&
              (!activeServer ? (
                <div className="obsidian-panel rounded-xl p-10 text-center space-y-3">
                  <h2 className="font-display text-lg font-semibold">No Server Selected</h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Select an assigned server from your dashboard to manage its console, files, and backups.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigateTo('servers')}
                    className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white"
                  >
                    View Servers
                  </button>
                </div>
              ) : (
                <>
                  {activeTab === 'console' && (
                    <ConsoleView
                      server={activeServer}
                      logs={consoleLogs[activeServer.id] || []}
                      wsConnected={wsConnected}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onSendCommand={handleSendCommand}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'files' && (
                    <FileManagerView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'worlds' && (
                    <WorldsView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'players' && (
                    <PlayersView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'backups' && (
                    <BackupsView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'software' && (
                    <SoftwareManagerView
                      server={activeServer}
                      softwareCatalog={softwareCatalog}
                      isAdmin={admin}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onCatalogUpdate={setSoftwareCatalog}
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'plugins' && (
                    <PluginsView
                      server={activeServer}
                      softwareCatalog={softwareCatalog}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'properties' && (
                    <PropertiesView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                  {activeTab === 'optimization' && (
                    <OptimizationView
                      server={activeServer}
                      onServerUpdate={(srv) =>
                        setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)))
                      }
                      onNotify={notify}
                    />
                  )}
                </>
              ))}
          </motion.div>
        </main>
        {uploadJobs.length > 0 && (
          <div className="fixed bottom-4 left-4 lg:left-72 z-40 w-80 max-w-[calc(100vw-2rem)] obsidian-panel rounded-xl border border-blue-500/35 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-xl shadow-2xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-blue-500" />
                <span>Transfers ({uploadJobs.length})</span>
              </span>
              <button
                type="button"
                onClick={() => void uploadManager.clearFinished()}
                className="text-[11px] font-normal text-zinc-500 hover:text-zinc-200"
              >
                Clear finished
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
              {uploadJobs.slice(0, 4).map((job) => {
                const pct =
                  job.fileSize > 0
                    ? Math.min(100, Math.round((job.bytesUploaded / job.fileSize) * 100))
                    : job.status === 'completed'
                    ? 100
                    : 0;
                const speedText =
                  job.speedBps >= 1024 * 1024
                    ? `${(job.speedBps / (1024 * 1024)).toFixed(1)} MB/s`
                    : `${Math.round(job.speedBps / 1024)} KB/s`;
                return (
                  <div key={job.id} className="space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="truncate text-zinc-700 dark:text-zinc-200">
                        {job.fileName}
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0 tabular-nums">
                        {job.status === 'uploading' && (
                          <span className="text-blue-500">
                            {pct}% · {speedText}
                          </span>
                        )}
                        {job.status === 'queued' && <span className="text-zinc-500">Queued</span>}
                        {job.status === 'assembling' && (
                          <span className="text-amber-500">Saving...</span>
                        )}
                        {job.status === 'completed' && (
                          <span className="text-emerald-500">Done</span>
                        )}
                        {job.status === 'error' && (
                          <button
                            type="button"
                            onClick={() => void uploadManager.retryJob(job.id)}
                            title={job.error || 'Retry'}
                            className="text-red-500 hover:text-red-400 inline-flex items-center gap-0.5"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        )}
                        {job.status !== 'completed' && (
                          <button
                            type="button"
                            onClick={() => void uploadManager.cancelJob(job.id)}
                            title="Cancel transfer"
                            className="text-zinc-400 hover:text-red-500"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="h-1 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-150 ${
                          job.status === 'error'
                            ? 'bg-red-500'
                            : job.status === 'completed'
                            ? 'bg-emerald-500'
                            : job.status === 'assembling'
                            ? 'bg-amber-500 animate-pulse'
                            : 'bg-blue-500'
                        }`}
                        style={{ width: `${job.status === 'assembling' ? 100 : pct}%` }}
                      />
                    </div>
                    {job.status === 'error' && job.error && (
                      <div className="text-[10px] font-mono text-red-500 truncate" title={job.error}>
                        {job.error}
                      </div>
                    )}
                  </div>
                );
              })}
              {uploadJobs.length > 4 && (
                <div className="text-[11px] font-mono text-zinc-500">
                  +{uploadJobs.length - 4} more in queue
                </div>
              )}
            </div>
          </div>
        )}
        <div className="fixed bottom-3 right-4 z-50 flex items-center gap-2">
          <a
            href="https://www.youtube.com/@BivexOfficial"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-red-500/30 bg-zinc-950/95 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-white shadow-lg hover:bg-red-600 transition-colors"
          >
            YT: @BivexOfficial
          </a>
          <a
            href="https://discord.gg/GQgVn3AyCe"
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-indigo-500/30 bg-indigo-600 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-white shadow-lg hover:bg-indigo-500 transition-colors"
          >
            Join Discord to Claim Your Free Server ↗
          </a>
        </div>
      </div>
    </div>
  );
}
