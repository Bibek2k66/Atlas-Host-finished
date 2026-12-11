import type {
  AdminNodeSnapshot,
  AnnouncementItem,
  ApiTokenRecord,
  BackupEntry,
  BanEntry,
  DocArticle,
  EmailLogEntry,
  FaqItem,
  FileEntry,
  FileOperationEntry,
  JvmPreset,
  MinecraftEdition,
  ModrinthSearchItem,
  ModrinthVersionInfo,
  NodeInfo,
  NotificationItem,
  PlatformSettings,
  PlayerActivityEntry,
  PlayerIdentity,
  PlayerOpEntry,
  PluginEntry,
  RoleDefinition,
  ServerSoftware,
  ServerWithMetrics,
  SoftwareCatalogItem,
  SupportTicket,
  TimeLimitPreset,
  UserPublic,
  UserRole,
  UserSessionInfo,
  WorldEntry,
} from '../../shared/types.ts';

const AUTH_TOKEN_STORAGE_KEY = 'atlas_auth_token';
const WINDOW_NAME_PREFIX = '__atlas_sess__:';

function readStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (val) return val;
  } catch {
    // Ignore localStorage restrictions
  }
  try {
    const val = window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (val) return val;
  } catch {
    // Ignore sessionStorage restrictions
  }
  try {
    if (typeof window.name === 'string' && window.name.startsWith(WINDOW_NAME_PREFIX)) {
      const val = window.name.slice(WINDOW_NAME_PREFIX.length);
      if (val) return val;
    }
  } catch {
    // Ignore window.name access issues
  }
  return null;
}

function writeStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore localStorage quota / privacy restrictions
  }
  try {
    if (token) {
      window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore sessionStorage quota / privacy restrictions
  }
  try {
    if (token) {
      window.name = `${WINDOW_NAME_PREFIX}${token}`;
    } else if (typeof window.name === 'string' && window.name.startsWith(WINDOW_NAME_PREFIX)) {
      window.name = '';
    }
  } catch {
    // Ignore window.name issues
  }
}

let memoryToken: string | null = readStoredToken();

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  writeStoredToken(token);
}

export function getAuthToken(): string | null {
  if (!memoryToken) {
    memoryToken = readStoredToken();
  }
  return memoryToken;
}

async function apiRequest<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  const activeToken = getAuthToken();
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function downloadWithAuth(
  url: string,
  fallbackFileName: string,
  options: RequestInit = {}
): Promise<void> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'XMLHttpRequest');
  const activeToken = getAuthToken();
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...options, credentials: 'include', headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const fileName = match?.[1] || fallbackFileName;
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}

export interface BootstrapStatus {
  ipAlreadyRegistered: boolean;
  detectedIp: string;
  enforceIpLimit: boolean;
  registrationEnabled: boolean;
  requireEmailVerification: boolean;
}

export interface PublicStatusResponse {
  settings: PlatformSettings;
  nodes: NodeInfo[];
  summary: {
    totalNodes: number;
    onlineNodes: number;
    totalServers: number;
    onlineServers: number;
    totalPlayers: number;
  };
  announcements: AnnouncementItem[];
}

export interface PublicContentResponse {
  faqs: FaqItem[];
  docs: DocArticle[];
  softwareCatalog: SoftwareCatalogItem[];
  settings: PlatformSettings;
}

export const api = {
  // Public routes
  getPublicSettings: () => apiRequest<{ settings: PlatformSettings }>('/api/settings/public'),
  getPublicStatus: () => apiRequest<PublicStatusResponse>('/api/public/status'),
  getPublicContent: () => apiRequest<PublicContentResponse>('/api/public/content'),
  submitContact: (payload: { name: string; email: string; subject: string; message: string }) =>
    apiRequest<{ ok: boolean; ticketId: string }>('/api/public/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Auth & Security
  getBootstrapStatus: () => apiRequest<BootstrapStatus>('/api/auth/bootstrap-status'),
  register: (payload: { username: string; email: string; password: string }) =>
    apiRequest<{
      token: string;
      user: UserPublic;
      verificationCodeSent?: boolean;
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyEmail: (identifier: string, code: string) =>
    apiRequest<{ ok: boolean; user: UserPublic }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ identifier, code }),
    }),
  resendVerification: () =>
    apiRequest<{ ok: boolean; message?: string }>('/api/auth/resend-verification', {
      method: 'POST',
    }),
  forgotPassword: (email: string) =>
    apiRequest<{
      ok: boolean;
      message: string;
      fromAddress?: string;
    }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (payload: { email: string; code: string; newPassword: string }) =>
    apiRequest<{ ok: boolean; message?: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { identifier: string; password: string; totpCode?: string }) =>
    apiRequest<{ token?: string; user?: UserPublic; requiresTwoFactor?: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  firebaseLogin: (idToken: string) =>
    apiRequest<{ token: string; user: UserPublic }>('/api/auth/firebase', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    }),
  logout: () => apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  session: () =>
    apiRequest<{ authenticated: boolean; user: UserPublic | null; wsToken?: string }>('/api/auth/session'),
  me: () => apiRequest<{ user: UserPublic; wsToken?: string }>('/api/auth/me'),
  changeCredentials: (payload: {
    currentPassword: string;
    newUsername?: string;
    newEmail?: string;
    newPassword?: string;
  }) =>
    apiRequest<{ token: string; user: UserPublic }>('/api/auth/change-credentials', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAvatar: (avatarUrl: string) =>
    apiRequest<{ user: UserPublic }>('/api/auth/avatar', {
      method: 'POST',
      body: JSON.stringify({ avatarUrl }),
    }),
  setup2fa: () => apiRequest<{ secret: string; otpauthUri: string }>('/api/auth/2fa/setup', { method: 'POST' }),
  enable2fa: (code: string) =>
    apiRequest<{ user: UserPublic }>('/api/auth/2fa/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disable2fa: (password: string) =>
    apiRequest<{ user: UserPublic }>('/api/auth/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  getSessions: () => apiRequest<{ sessions: UserSessionInfo[] }>('/api/auth/sessions'),
  revokeSession: (sessionId: string) =>
    apiRequest<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }),
  getApiTokens: () => apiRequest<{ tokens: ApiTokenRecord[] }>('/api/auth/tokens'),
  createApiToken: (name: string, permissions?: string[]) =>
    apiRequest<{ token: string; record: ApiTokenRecord }>('/api/auth/tokens', {
      method: 'POST',
      body: JSON.stringify({ name, permissions }),
    }),
  deleteApiToken: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/auth/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Notifications, Announcements & Support
  getNotifications: () => apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
  markNotificationsRead: (notificationId?: string) =>
    apiRequest<{ ok: boolean; notifications: NotificationItem[] }>('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify({ notificationId }),
    }),
  getAnnouncements: () => apiRequest<{ announcements: AnnouncementItem[] }>('/api/announcements'),
  getTickets: (scope?: 'all') =>
    apiRequest<{ tickets: SupportTicket[] }>(scope === 'all' ? '/api/tickets?scope=all' : '/api/tickets'),
  createTicket: (payload: {
    subject: string;
    category: SupportTicket['category'];
    priority: SupportTicket['priority'];
    message: string;
    attachments?: string[];
  }) =>
    apiRequest<{ ticket: SupportTicket }>('/api/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  replyTicket: (id: string, message: string, attachments?: string[]) =>
    apiRequest<{ ticket: SupportTicket }>(`/api/tickets/${encodeURIComponent(id)}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message, attachments }),
    }),
  updateTicketStatus: (id: string, status: SupportTicket['status']) =>
    apiRequest<{ ticket: SupportTicket }>(`/api/tickets/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // Servers
  listServers: (scope?: 'all') =>
    apiRequest<{
      servers: ServerWithMetrics[];
      supportedVersions: string[];
      softwareCatalog: SoftwareCatalogItem[];
    }>(scope === 'all' ? '/api/servers?scope=all' : '/api/servers'),

  createServer: (payload: {
    name: string;
    edition?: MinecraftEdition;
    software: ServerSoftware;
    version: string;
    startupCommand?: string;
    envVars?: Record<string, string>;
    timeLimitPreset?: TimeLimitPreset;
  }) =>
    apiRequest<{ server: ServerWithMetrics }>('/api/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteServer: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/servers/${id}`, { method: 'DELETE' }),

  powerAction: (
    id: string,
    action: 'start' | 'stop' | 'restart' | 'wake' | 'force-stop' | 'kill'
  ) =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/power`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  sendCommand: (id: string, command: string) =>
    apiRequest<{ ok: boolean }>(`/api/servers/${id}/command`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),

  switchSoftware: (
    id: string,
    payload: { edition: MinecraftEdition; software: ServerSoftware; version: string; rollback?: boolean }
  ) =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/software`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSoftwareCatalog: () =>
    apiRequest<{ softwareCatalog: SoftwareCatalogItem[]; lastSyncedAt: string }>('/api/software/catalog'),

  syncSoftwareCatalog: () =>
    apiRequest<{ softwareCatalog: SoftwareCatalogItem[]; lastSyncedAt: string }>('/api/software/sync', {
      method: 'POST',
    }),

  updateStartup: (
    id: string,
    payload: {
      javaArgs?: string;
      startupCommand?: string;
      envVars?: Record<string, string>;
      jvmPreset?: JvmPreset;
      autoRestartEnabled?: boolean;
    }
  ) =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/startup`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Players
  getPlayers: (id: string) =>
    apiRequest<{
      onlinePlayers: string[];
      knownPlayers: PlayerIdentity[];
      whitelist: PlayerIdentity[];
      ops: PlayerOpEntry[];
      bannedPlayers: BanEntry[];
      playerHistory: PlayerActivityEntry[];
    }>(`/api/servers/${id}/players`),

  playerAction: (
    id: string,
    payload: {
      action: 'kick' | 'ban' | 'unban' | 'whitelist_add' | 'whitelist_remove' | 'op' | 'deop';
      playerName: string;
      reason?: string;
    }
  ) =>
    apiRequest<{
      server: ServerWithMetrics;
      onlinePlayers: string[];
      knownPlayers: PlayerIdentity[];
      whitelist: PlayerIdentity[];
      ops: PlayerOpEntry[];
      bannedPlayers: BanEntry[];
      playerHistory: PlayerActivityEntry[];
    }>(`/api/servers/${id}/players/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Worlds
  getWorlds: (id: string) => apiRequest<{ worlds: WorldEntry[] }>(`/api/servers/${id}/worlds`),
  worldAction: (
    id: string,
    payload: {
      action: 'create' | 'copy' | 'rename' | 'reset' | 'set_default';
      worldName: string;
      targetName?: string;
      dimension?: WorldEntry['dimension'];
      seed?: string;
    }
  ) =>
    apiRequest<{ worlds: WorldEntry[]; server: ServerWithMetrics }>(`/api/servers/${id}/worlds`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteWorld: (id: string, worldName: string) =>
    apiRequest<{ worlds: WorldEntry[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/worlds/${encodeURIComponent(worldName)}`,
      { method: 'DELETE' }
    ),
  exportWorldZip: (id: string, worldName: string) =>
    downloadWithAuth(`/api/servers/${id}/worlds/${encodeURIComponent(worldName)}/export`, `${worldName}.zip`),
  importWorldZip: (id: string, worldName: string, file: File) => {
    const form = new FormData();
    form.append('worldName', worldName);
    form.append('file', file);
    return apiRequest<{ worlds: WorldEntry[]; server: ServerWithMetrics }>(`/api/servers/${id}/worlds/import`, {
      method: 'POST',
      body: form,
    });
  },

  // File Manager
  listFiles: (id: string, path: string = '') =>
    apiRequest<{ entries: FileEntry[]; path: string; operations: FileOperationEntry[] }>(
      `/api/servers/${id}/files?path=${encodeURIComponent(path)}`
    ),
  readFile: (id: string, path: string) =>
    apiRequest<{ path: string; content: string; sizeBytes: number }>(
      `/api/servers/${id}/files/content?path=${encodeURIComponent(path)}`
    ),
  writeFile: (id: string, path: string, content: string) =>
    apiRequest<{ ok: boolean; server: ServerWithMetrics }>(`/api/servers/${id}/files/content`, {
      method: 'PUT',
      body: JSON.stringify({ path, content }),
    }),
  downloadFileOrFolder: (id: string, relPath: string) =>
    downloadWithAuth(`/api/servers/${id}/files/download?path=${encodeURIComponent(relPath)}`, 'download'),
  downloadSelectionZip: (id: string, paths: string[]) =>
    downloadWithAuth(`/api/servers/${id}/files/download-zip`, 'selection.zip', {
      method: 'POST',
      body: JSON.stringify({ paths }),
    }),
  mkdir: (id: string, path: string) =>
    apiRequest<{ ok: boolean }>(`/api/servers/${id}/files/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  renameFile: (id: string, oldPath: string, newPath: string) =>
    apiRequest<{ ok: boolean }>(`/api/servers/${id}/files/rename`, {
      method: 'POST',
      body: JSON.stringify({ oldPath, newPath }),
    }),
  copyFile: (id: string, sourcePath: string, targetPath: string) =>
    apiRequest<{ ok: boolean; server: ServerWithMetrics }>(`/api/servers/${id}/files/copy`, {
      method: 'POST',
      body: JSON.stringify({ sourcePath, targetPath }),
    }),
  moveFile: (id: string, sourcePath: string, targetPath: string) =>
    apiRequest<{ ok: boolean }>(`/api/servers/${id}/files/move`, {
      method: 'POST',
      body: JSON.stringify({ sourcePath, targetPath }),
    }),
  bulkFiles: (
    id: string,
    payload: { action: 'delete' | 'copy' | 'move' | 'compress'; paths: string[]; targetDir?: string; archiveName?: string }
  ) =>
    apiRequest<{ ok: boolean; server?: ServerWithMetrics }>(`/api/servers/${id}/files/bulk`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  extractZip: (
    id: string,
    zipPath: string,
    destDir: string = '',
    deleteAfter: boolean = false
  ) =>
    apiRequest<{ ok: boolean; filesExtracted: number; totalBytes: number; server: ServerWithMetrics }>(
      `/api/servers/${id}/files/extract`,
      {
        method: 'POST',
        body: JSON.stringify({ zipPath, destDir, deleteAfter }),
      }
    ),
  deleteFile: (id: string, path: string) =>
    apiRequest<{ ok: boolean; server: ServerWithMetrics }>(
      `/api/servers/${id}/files?path=${encodeURIComponent(path)}`,
      { method: 'DELETE' }
    ),
  uploadFiles: (
    id: string,
    directory: string,
    files: FileList | File[],
    extract: boolean = false,
    onProgress?: (percent: number) => void
  ): Promise<{ ok: boolean; uploaded: string[]; server: ServerWithMetrics }> => {
    const form = new FormData();
    form.append('directory', directory);
    form.append('extract', String(extract));
    for (const file of Array.from(files)) form.append('files', file);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/servers/${id}/files/upload`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      const token = getAuthToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(Math.min(100, Math.round(event.loaded / event.total * 100)));
      };
      xhr.onload = () => {
        let data: any = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* invalid response */ }
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100);
          resolve(data);
        } else reject(new Error(data.error || `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error('Network error while uploading. Check your connection and server logs.'));
      xhr.onabort = () => reject(new Error('Upload was cancelled.'));
      xhr.send(form);
    });
  },

  // Properties, Plugins & Optimizations
  getProperties: (id: string) =>
    apiRequest<{ properties: Record<string, string> }>(`/api/servers/${id}/properties`),
  saveProperties: (id: string, properties: Record<string, string>) =>
    apiRequest<{ properties: Record<string, string>; server: ServerWithMetrics }>(
      `/api/servers/${id}/properties`,
      {
        method: 'PUT',
        body: JSON.stringify({ properties }),
      }
    ),
  updateServerIcon: (id: string, iconDataUrl: string | null) =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/icon`, {
      method: 'PUT',
      body: JSON.stringify({ iconDataUrl }),
    }),
  getPlugins: (id: string) =>
    apiRequest<{ items: PluginEntry[]; folder: 'plugins' | 'mods' }>(`/api/servers/${id}/plugins`),
  togglePlugin: (id: string, fileName: string) =>
    apiRequest<{ items: PluginEntry[] }>(`/api/servers/${id}/plugins/toggle`, {
      method: 'POST',
      body: JSON.stringify({ fileName }),
    }),
  removePlugin: (id: string, fileName: string) =>
    apiRequest<{ items: PluginEntry[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/plugins/${encodeURIComponent(fileName)}`,
      { method: 'DELETE' }
    ),
  uploadPluginOrModpack: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiRequest<{
      ok: boolean;
      installedFile: string;
      items: PluginEntry[];
      server: ServerWithMetrics;
    }>(`/api/servers/${id}/plugins/upload`, {
      method: 'POST',
      body: form,
    });
  },
  searchModrinth: (params: {
    q?: string;
    loader?: string;
    version?: string;
    projectType?: 'plugin' | 'mod' | 'all';
    source?: 'modrinth' | 'hangar' | 'spigot' | 'curseforge';
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.loader && params.loader !== 'all') qs.set('loader', params.loader);
    if (params.version && params.version !== 'any') qs.set('version', params.version);
    if (params.projectType && params.projectType !== 'all') qs.set('projectType', params.projectType);
    if (params.source) qs.set('source', params.source);
    return apiRequest<{ items: ModrinthSearchItem[] }>(`/api/modrinth/search?${qs.toString()}`);
  },
  getModrinthVersions: (projectId: string, loader?: string, version?: string) => {
    const qs = new URLSearchParams();
    if (loader && loader !== 'all') qs.set('loader', loader);
    if (version && version !== 'any') qs.set('version', version);
    const str = qs.toString();
    return apiRequest<{ versions: ModrinthVersionInfo[] }>(
      `/api/modrinth/project/${encodeURIComponent(projectId)}/versions${str ? `?${str}` : ''}`
    );
  },
  installModrinthPackage: (
    serverId: string,
    payload: {
      projectId: string;
      projectTitle?: string;
      loader?: string;
      gameVersion?: string;
      versionId?: string;
    }
  ) =>
    apiRequest<{
      ok: boolean;
      installedFile: string;
      folder: 'plugins' | 'mods';
      versionNumber: string;
      items: PluginEntry[];
      server: ServerWithMetrics;
    }>(`/api/servers/${serverId}/modrinth/install`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  applyOptimization: (
    id: string,
    payload: { jvmPreset: JvmPreset; antiLagTuning: boolean; autoRestartEnabled: boolean }
  ) =>
    apiRequest<{ flags: string; updatedFiles: string[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/optimize`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  // Backups
  listBackups: (id: string) =>
    apiRequest<{
      backups: BackupEntry[];
      schedule: 'off' | '6h' | 'daily' | 'weekly';
      retentionCount: number;
      storageLimitMb: number;
    }>(`/api/servers/${id}/backups`),
  createBackup: (
    id: string,
    payload: string | { label: string; scope?: 'full' | 'world' | 'selected'; selectedPaths?: string[] }
  ) =>
    apiRequest<{ backup: BackupEntry; backups: BackupEntry[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/backups`,
      {
        method: 'POST',
        body: JSON.stringify(typeof payload === 'string' ? { label: payload } : payload),
      }
    ),
  updateBackupSchedule: (
    id: string,
    payload: { autoBackupSchedule?: 'off' | '6h' | 'daily' | 'weekly'; backupRetentionCount?: number }
  ) =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/backups/schedule`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  downloadBackup: (id: string, backupId: string) =>
    downloadWithAuth(
      `/api/servers/${id}/backups/${encodeURIComponent(backupId)}/download`,
      `${backupId}.zip`
    ),
  uploadBackupZip: (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiRequest<{ backup: BackupEntry; backups: BackupEntry[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/backups/upload`,
      { method: 'POST', body: form }
    );
  },
  verifyBackup: (id: string, backupId: string) =>
    apiRequest<{
      verification: { valid: boolean; expectedSha256: string; actualSha256: string };
      backups: BackupEntry[];
    }>(`/api/servers/${id}/backups/${encodeURIComponent(backupId)}/verify`, { method: 'POST' }),
  renameBackup: (id: string, backupId: string, name: string) =>
    apiRequest<{ backup: BackupEntry; backups: BackupEntry[] }>(
      `/api/servers/${id}/backups/${encodeURIComponent(backupId)}`,
      { method: 'PATCH', body: JSON.stringify({ name }) }
    ),
  restoreBackup: (id: string, backupId: string) =>
    apiRequest<{ ok: boolean; server: ServerWithMetrics }>(
      `/api/servers/${id}/backups/${encodeURIComponent(backupId)}/restore`,
      { method: 'POST' }
    ),
  deleteBackup: (id: string, backupId: string) =>
    apiRequest<{ ok: boolean; backups: BackupEntry[]; server: ServerWithMetrics }>(
      `/api/servers/${id}/backups/${encodeURIComponent(backupId)}`,
      { method: 'DELETE' }
    ),

  updateTunnel: (
    id: string,
    payload: {
      enabled?: boolean;
      publicAddress?: string;
      customIp?: string;
      claimCode?: string;
      protocol?: 'tcp' | 'tcp+udp';
      tomlContent?: string;
    }
  ) =>
    apiRequest<{ server: ServerWithMetrics }>(`/api/servers/${id}/tunnel`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Admin endpoints
  getAdminNode: () => apiRequest<AdminNodeSnapshot>('/api/admin/node'),
  searchAdminUsers: (query: string) =>
    apiRequest<{ users: UserPublic[] }>(`/api/admin/users/search?q=${encodeURIComponent(query)}`),
  lookupAdminUserByEmail: (email: string) =>
    apiRequest<{ user: UserPublic; existingServerCount?: number; lockedEmail?: string }>(
      `/api/admin/users/lookup?email=${encodeURIComponent(email)}`
    ),
  adminCreateNode: (payload: {
    name: string;
    fqdn: string;
    daemonPort?: number;
    location?: string;
    totalCpuCores?: number;
    totalRamMb?: number;
    totalDiskMb?: number;
  }) =>
    apiRequest<{ snapshot: AdminNodeSnapshot }>('/api/admin/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateNode: (
    id: string,
    payload: {
      name?: string;
      location?: string;
      fqdn?: string;
      maintenanceMode?: boolean;
      totalCpuCores?: number;
      totalRamMb?: number;
      totalDiskMb?: number;
    }
  ) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/nodes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminDeleteNode: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  adminCreateServer: (payload: {
    name: string;
    ownerEmailOrId?: string;
    lockedUserId?: string;
    edition?: MinecraftEdition;
    software?: ServerSoftware;
    version?: string;
    nodeId?: string;
    ramLimitMb?: number;
    cpuCores?: number;
    diskLimitMb?: number;
    startupCommand?: string;
    sendEmailDetails?: boolean;
    timeLimitPreset?: TimeLimitPreset;
  }) =>
    apiRequest<{ server: ServerWithMetrics; snapshot: AdminNodeSnapshot }>('/api/admin/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateServerTimeLimit: (
    id: string,
    payload: { timeLimitPreset: TimeLimitPreset; mode?: 'add' | 'set' }
  ) =>
    apiRequest<{ server: ServerWithMetrics; snapshot: AdminNodeSnapshot }>(
      `/api/admin/servers/${encodeURIComponent(id)}/time-limit`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  adminServerPower: (id: string, action: 'start' | 'stop' | 'restart' | 'wake' | 'force-stop' | 'kill') =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/servers/${id}/power`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  adminUpdateServerQuota: (
    id: string,
    payload: {
      ramLimitMb?: number;
      cpuCores?: number;
      diskLimitMb?: number;
      name?: string;
      nodeId?: string;
      ownerEmailOrId?: string;
      suspended?: boolean;
      excludeFromInactivity?: boolean;
      cancelScheduledDeletion?: boolean;
    }
  ) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/servers/${id}/quota`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminDeleteServer: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/servers/${id}`, {
      method: 'DELETE',
    }),
  adminCreateUser: (payload: {
    username: string;
    email: string;
    password: string;
    role: UserRole;
    serverLimit?: number;
  }) =>
    apiRequest<AdminNodeSnapshot>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateUser: (
    id: string,
    payload: {
      role?: UserRole;
      customRoleId?: string;
      suspended?: boolean;
      emailVerified?: boolean;
      serverLimit?: number;
      newPassword?: string;
    }
  ) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminSetUserRole: (id: string, role: UserRole) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/users/${id}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
  adminDeleteUser: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/users/${id}`, {
      method: 'DELETE',
    }),
  adminUpsertRole: (role: RoleDefinition) =>
    apiRequest<{ role: RoleDefinition; snapshot: AdminNodeSnapshot }>('/api/admin/roles', {
      method: 'POST',
      body: JSON.stringify(role),
    }),
  adminDeleteRole: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/roles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  adminRevokeSession: (sessionId: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
  adminUpdateCatalog: (
    software: ServerSoftware,
    payload: { approved?: boolean; latestVersion?: string; versions?: string[]; buildNumber?: string }
  ) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/catalog/${encodeURIComponent(software)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminSendTestEmail: (to?: string) =>
    apiRequest<{ emailLog: EmailLogEntry; snapshot: AdminNodeSnapshot }>('/api/admin/smtp/test', {
      method: 'POST',
      body: JSON.stringify({ to }),
    }),
  adminRetryEmail: (id: string) =>
    apiRequest<{ emailLog: EmailLogEntry; snapshot: AdminNodeSnapshot }>(
      `/api/admin/emails/${encodeURIComponent(id)}/retry`,
      { method: 'POST' }
    ),
  adminUpsertAnnouncement: (item: Partial<AnnouncementItem>) =>
    apiRequest<{ announcement: AnnouncementItem; snapshot: AdminNodeSnapshot }>('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify(item),
    }),
  adminDeleteAnnouncement: (id: string) =>
    apiRequest<AdminNodeSnapshot>(`/api/admin/announcements/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  adminUpsertFaq: (item: Partial<FaqItem>) =>
    apiRequest<{ faq: FaqItem; faqs: FaqItem[] }>('/api/admin/faqs', {
      method: 'POST',
      body: JSON.stringify(item),
    }),
  adminDeleteFaq: (id: string) =>
    apiRequest<{ faqs: FaqItem[] }>(`/api/admin/faqs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  adminUpsertDoc: (item: Partial<DocArticle>) =>
    apiRequest<{ doc: DocArticle; docs: DocArticle[] }>('/api/admin/docs', {
      method: 'POST',
      body: JSON.stringify(item),
    }),
  adminDeleteDoc: (id: string) =>
    apiRequest<{ docs: DocArticle[] }>(`/api/admin/docs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  updateAdminSettings: (
    payload: Omit<Partial<PlatformSettings>, 'smtp'> & {
      smtp?: Partial<PlatformSettings['smtp']> & { password?: string; clearPassword?: boolean };
    }
  ) =>
    apiRequest<{ settings: PlatformSettings; snapshot: AdminNodeSnapshot }>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  adminExportDatabase: () => downloadWithAuth('/api/admin/database/export', 'atlas-host-db.json'),
  adminImportDatabase: (snapshotJson: string) =>
    apiRequest<AdminNodeSnapshot>('/api/admin/database/import', {
      method: 'POST',
      body: JSON.stringify({ snapshotJson }),
    }),
  adminResetPanel: (mode: 'servers' | 'everything') =>
    apiRequest<AdminNodeSnapshot>('/api/admin/reset-panel', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
};
