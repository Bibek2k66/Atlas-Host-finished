import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  AnnouncementItem,
  ApiTokenRecord,
  AuditLogEntry,
  DocArticle,
  EmailLogEntry,
  FaqItem,
  NotificationItem,
  PlatformSettings,
  RoleDefinition,
  ServerRecord,
  SoftwareCatalogItem,
  SupportTicket,
  UserPublic,
  UserRole,
  UserSessionInfo,
} from '../shared/types.ts';
import { hashPassword, isAdminRole, SESSION_TTL_MS } from './security.ts';
import { hasStoredSmtpPassword, resolveEffectiveSmtpConfig } from './mailer.ts';
import { isSqlConfigured } from '../src/db/index.ts';
import {
  loadDatabaseSnapshotFromPostgres,
  syncDatabaseSnapshotToPostgres,
} from '../src/db/repository.ts';

export interface StoredUser {
  id: string;
  uid?: string;
  username: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  customRoleId?: string;
  avatarUrl?: string;
  registeredIp: string;
  emailVerified: boolean;
  suspended: boolean;
  twoFactorEnabled: boolean;
  twoFactorSecret?: string;
  twoFactorPendingSecret?: string;
  lastLoginAt: string | null;
  serverLimit: number;
  mustChangePassword?: boolean;
  createdAt: string;
}

export interface StoredApiToken extends ApiTokenRecord {
  tokenHash: string;
}

export interface StoredSession extends UserSessionInfo {
  tokenHash?: string;
}

export interface StoredNode {
  id: string;
  name: string;
  location: string;
  fqdn?: string;
  daemonPort?: number;
  isBuiltin?: boolean;
  maintenanceMode?: boolean;
  totalCpuCores?: number;
  totalRamMb?: number;
  totalDiskMb?: number;
  createdAt: string;
}

export interface TokenRecord {
  token: string;
  userId: string;
  email: string;
  expiresAt: string;
  attempts?: number;
}

export interface DatabaseState {
  users: StoredUser[];
  roles: RoleDefinition[];
  sessions: StoredSession[];
  apiTokens: StoredApiToken[];
  nodes: StoredNode[];
  servers: ServerRecord[];
  notifications: NotificationItem[];
  announcements: AnnouncementItem[];
  emailLogs: EmailLogEntry[];
  tickets: SupportTicket[];
  faqs: FaqItem[];
  docs: DocArticle[];
  auditLogs: AuditLogEntry[];
  softwareCatalog: SoftwareCatalogItem[];
  deletionHistory: Array<{
    id: string;
    serverName: string;
    ownerUsername: string;
    reason: string;
    deletedAt: string;
  }>;
  verificationTokens: TokenRecord[];
  resetTokens: TokenRecord[];
  settings: PlatformSettings;
  nextPort: number;
}

export const DATA_ROOT = path.resolve(process.cwd(), 'data');
export const SERVERS_ROOT = path.join(DATA_ROOT, 'servers');
const DB_FILE = path.join(DATA_ROOT, 'aethernode.json');

export const DEFAULT_ROLES: RoleDefinition[] = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    description: 'Unrestricted infrastructure, security, and root platform control.',
    permissions: [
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
    ],
    isSystem: true,
  },
  {
    id: 'admin',
    name: 'Admin',
    description: 'Full operational management over servers, nodes, users, and policies.',
    permissions: [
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
    ],
    isSystem: true,
  },
  {
    id: 'support',
    name: 'Support Staff',
    description: 'Handle support tickets, inspect server status, and view user accounts.',
    permissions: ['servers.view_all', 'users.view', 'support.manage'],
    isSystem: true,
  },
  {
    id: 'moderator',
    name: 'Moderator',
    description: 'Power control, console/file inspection, and user moderation.',
    permissions: ['servers.view_all', 'servers.power', 'servers.files', 'users.view', 'support.manage'],
    isSystem: true,
  },
  {
    id: 'readonly_staff',
    name: 'Read-only Staff',
    description: 'Audit infrastructure health, server statuses, and logs without mutation rights.',
    permissions: ['servers.view_all', 'users.view', 'security.audit'],
    isSystem: true,
  },
];

export function compareMcVersionsDesc(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  const maxLen = Math.max(pa.length, pb.length);
  for (let i = 0; i < maxLen; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return vb - va;
  }
  return b.localeCompare(a);
}

export const ALL_MINECRAFT_JAVA_RELEASES: string[] = [
  '26.3', '26.2', '26.1.2', '26.1.1', '26.1',
  '1.21.11', '1.21.10', '1.21.9', '1.21.8', '1.21.7', '1.21.6', '1.21.5', '1.21.4', '1.21.3', '1.21.2', '1.21.1', '1.21',
  '1.20.6', '1.20.5', '1.20.4', '1.20.3', '1.20.2', '1.20.1', '1.20',
  '1.19.4', '1.19.3', '1.19.2', '1.19.1', '1.19',
  '1.18.2', '1.18.1', '1.18',
  '1.17.1', '1.17',
  '1.16.5', '1.16.4', '1.16.3', '1.16.2', '1.16.1', '1.16',
  '1.15.2', '1.15.1', '1.15',
  '1.14.4', '1.14.3', '1.14.2', '1.14.1', '1.14',
  '1.13.2', '1.13.1', '1.13',
  '1.12.2', '1.12.1', '1.12',
  '1.11.2', '1.11.1', '1.11',
  '1.10.2', '1.10.1', '1.10',
  '1.9.4', '1.9.3', '1.9.2', '1.9.1', '1.9',
  '1.8.9', '1.8.8', '1.8.7', '1.8.6', '1.8.5', '1.8.4', '1.8.3', '1.8.2', '1.8.1', '1.8',
  '1.7.10', '1.7.9', '1.7.8', '1.7.7', '1.7.6', '1.7.5', '1.7.4', '1.7.2',
  '1.6.4', '1.6.2', '1.6.1',
  '1.5.2', '1.5.1',
  '1.4.7', '1.4.6', '1.4.5', '1.4.4', '1.4.2',
  '1.3.2', '1.3.1',
  '1.2.5', '1.2.4', '1.2.3', '1.2.2', '1.2.1',
  '1.1', '1.0',
];

const MODERN_TO_1_8_RELEASES = ALL_MINECRAFT_JAVA_RELEASES.slice(
  0,
  ALL_MINECRAFT_JAVA_RELEASES.indexOf('1.8') + 1
);
const MODERN_TO_1_14_RELEASES = ALL_MINECRAFT_JAVA_RELEASES.slice(
  0,
  ALL_MINECRAFT_JAVA_RELEASES.indexOf('1.14') + 1
);
const MODERN_TO_1_5_RELEASES = ALL_MINECRAFT_JAVA_RELEASES.slice(
  0,
  ALL_MINECRAFT_JAVA_RELEASES.indexOf('1.5.2') + 1
);

export const DEFAULT_SOFTWARE_CATALOG: SoftwareCatalogItem[] = [
  {
    software: 'Paper',
    edition: 'java',
    latestVersion: '26.3',
    versions: MODERN_TO_1_8_RELEASES,
    buildNumber: 'build-latest',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'High-performance Spigot fork with async chunks and Bukkit/Paper plugin support.',
  },
  {
    software: 'Purpur',
    edition: 'java',
    latestVersion: '26.3',
    versions: MODERN_TO_1_14_RELEASES,
    buildNumber: 'build-latest',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Drop-in Paper replacement adding deep gameplay customization via purpur.yml.',
  },
  {
    software: 'Spigot',
    edition: 'java',
    latestVersion: '26.3',
    versions: MODERN_TO_1_8_RELEASES,
    buildNumber: 'spigot-26.3',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Classic optimized CraftBukkit server supporting standard Bukkit/Spigot plugins.',
  },
  {
    software: 'Bukkit',
    edition: 'java',
    latestVersion: '26.3',
    versions: MODERN_TO_1_8_RELEASES,
    buildNumber: 'craftbukkit-26.3',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Standard CraftBukkit runtime for legacy plugin compatibility.',
  },
  {
    software: 'Vanilla',
    edition: 'java',
    latestVersion: '26.3',
    versions: ALL_MINECRAFT_JAVA_RELEASES,
    buildNumber: 'mojang-official',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Official unmodified Mojang Java Edition dedicated server (every official release 1.0 - 26.3).',
  },
  {
    software: 'Folia',
    edition: 'java',
    latestVersion: '26.3',
    versions: ALL_MINECRAFT_JAVA_RELEASES.slice(0, ALL_MINECRAFT_JAVA_RELEASES.indexOf('1.19.4') + 1),
    buildNumber: 'folia-26.3',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Regionized multithreading fork of Paper designed for high player counts.',
  },
  {
    software: 'Fabric',
    edition: 'java',
    latestVersion: '26.3',
    versions: MODERN_TO_1_14_RELEASES,
    buildNumber: 'loader-0.16.14',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Lightweight modular toolchain for modern performance & content mods.',
  },
  {
    software: 'Forge',
    edition: 'java',
    latestVersion: '26.3',
    versions: MODERN_TO_1_5_RELEASES,
    buildNumber: 'forge-latest',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Classic modloader supporting large curated Forge modpacks and libraries.',
  },
  {
    software: 'NeoForge',
    edition: 'java',
    latestVersion: '26.3',
    versions: ALL_MINECRAFT_JAVA_RELEASES.slice(0, ALL_MINECRAFT_JAVA_RELEASES.indexOf('1.20.1') + 1),
    buildNumber: 'neoforge-latest',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Modern community-maintained fork of Forge for 1.20.1+ modded servers.',
  },
  {
    software: 'Quilt',
    edition: 'java',
    latestVersion: '26.3',
    versions: MODERN_TO_1_14_RELEASES,
    buildNumber: 'quilt-latest',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Open-governance modloader backward-compatible with most Fabric mods.',
  },
  {
    software: 'Bedrock',
    edition: 'bedrock',
    latestVersion: '26.30',
    versions: [
      '26.30', '26.20', '26.10',
      '1.21.130', '1.21.120', '1.21.111', '1.21.100', '1.21.93', '1.21.80',
      '1.21.70', '1.21.62', '1.21.51', '1.21.44', '1.21.31', '1.21.20', '1.21.0',
      '1.20.81', '1.20.71', '1.20.60', '1.20.51', '1.20.40', '1.20.30', '1.20.15', '1.20.0',
      '1.19.83', '1.19.73', '1.19.63', '1.19.51', '1.19.40', '1.19.0',
      '1.18.33', '1.18.12', '1.18.0',
      '1.17.41', '1.17.11', '1.17.0',
      '1.16.221', '1.16.201', '1.16.100',
    ],
    buildNumber: 'bds-26.30',
    updatedAt: new Date().toISOString(),
    approved: true,
    description: 'Official Bedrock Dedicated Server for Windows, Console, iOS, and Android cross-play.',
  },
];

export const DEFAULT_FAQS: FaqItem[] = [
  {
    id: 'faq_1',
    category: 'General',
    question: 'Which Minecraft editions and server engines does ATLAS HOST support?',
    answer:
      'ATLAS HOST supports both Minecraft Java Edition (Vanilla, Paper, Purpur, Spigot, Bukkit, Folia, Fabric, Forge, NeoForge, Quilt) and Minecraft Bedrock Dedicated Server.',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'faq_2',
    category: 'Backups & Retention',
    question: 'How does the 7-day offline policy and automatic backup deletion work?',
    answer:
      'Servers left offline for 7 consecutive days receive automated warning notifications and enter suspension before a final ZIP snapshot is captured prior to scheduled deletion. Administrators can exclude servers or cancel scheduled deletions at any time.',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'faq_3',
    category: 'Plugins & Mods',
    question: 'Can I install plugins and mods directly from Modrinth or upload my own JARs?',
    answer:
      'Yes. You can browse and 1-click install compatible builds from Modrinth, Hangar, Spigot, and CurseForge catalogs, or upload custom .jar files and .zip modpacks directly in the File Manager.',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'faq_4',
    category: 'Security',
    question: 'How do I enable Two-Factor Authentication (2FA) and API tokens?',
    answer:
      'Open My Account -> Account Security to enable TOTP Two-Factor Authentication with any authenticator app and generate scoped personal API tokens.',
    updatedAt: new Date().toISOString(),
  },
];

export const DEFAULT_DOCS: DocArticle[] = [
  {
    id: 'doc_1',
    slug: 'getting-started',
    title: 'Getting Started with ATLAS HOST',
    category: 'Platform Guide',
    summary: 'Deploy your first Java or Bedrock server, configure server.properties, and connect players.',
    content:
      '1. Sign in or register an account on ATLAS HOST.\n2. Click Deploy Server and choose Java Edition or Bedrock Dedicated Server.\n3. Pick your server software (Paper, Purpur, Fabric, Forge, NeoForge, Folia, etc.) and version.\n4. Start the server from the Live Console, copy your server IP:Port or playit.gg tunnel address, and share it with players.',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'doc_2',
    slug: 'file-manager-zip',
    title: 'Using the Code Editor & ZIP Archive Tools',
    category: 'Files & Worlds',
    summary: 'Edit YAML/JSON/TOML configs with search & replace, upload worlds, and compress or extract ZIPs.',
    content:
      'Open any server workspace and navigate to File Manager. Select multiple files or folders to compress into a ZIP archive, download folders as ZIP, or upload and extract world archives directly into your server root.',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'doc_3',
    slug: 'backups-and-recovery',
    title: 'Automated Backups & Integrity Verification',
    category: 'Reliability',
    summary: 'Schedule automatic ZIP snapshots, verify SHA-256 checksums, and restore server directories.',
    content:
      'Under Backups, create full-directory, world-only, or custom file-selection ZIP snapshots. Every archive generates a SHA-256 integrity hash that can be verified before restoration.',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'doc_4',
    slug: 'api-and-websockets',
    title: 'REST API & Live WebSocket Telemetry',
    category: 'Developers',
    summary: 'Authenticate programmatic workflows using Bearer API tokens and /ws console streams.',
    content:
      'Generate a scoped API token in My Account -> API Tokens. Pass Authorization: Bearer <token> on /api/servers, /api/servers/:id/power, /api/servers/:id/files, and /api/servers/:id/backups endpoints.',
    updatedAt: new Date().toISOString(),
  },
];

export const DEFAULT_SETTINGS: PlatformSettings = {
  panelName: 'ATLAS host',
  panelLogo: '',
  faviconUrl: '',
  websiteDomain: 'atlashost.local',
  websiteDescription: 'Minecraft Server Hosting & Node Orchestration Control Plane',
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
  maintenanceMessage: 'Scheduled infrastructure maintenance is currently underway.',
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

const DEFAULT_STATE: DatabaseState = {
  users: [],
  roles: structuredClone(DEFAULT_ROLES),
  sessions: [],
  apiTokens: [],
  nodes: [
    {
      id: 'local-node',
      name: 'local node',
      location: 'Core System Node',
      fqdn: os.hostname(),
      daemonPort: 8080,
      isBuiltin: true,
      maintenanceMode: false,
      createdAt: new Date().toISOString(),
    },
  ],
  servers: [],
  notifications: [],
  announcements: [],
  emailLogs: [],
  tickets: [],
  faqs: structuredClone(DEFAULT_FAQS),
  docs: structuredClone(DEFAULT_DOCS),
  auditLogs: [],
  softwareCatalog: structuredClone(DEFAULT_SOFTWARE_CATALOG),
  deletionHistory: [],
  verificationTokens: [],
  resetTokens: [],
  settings: structuredClone(DEFAULT_SETTINGS),
  nextPort: 25565,
};

class Store {
  private state: DatabaseState;
  private writeQueue: Promise<void> = Promise.resolve();

  private hydratedFromSql = false;

  constructor() {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    fs.mkdirSync(SERVERS_ROOT, { recursive: true });
    this.state = this.loadFromDisk();
    this.normalizeState();
    this.ensureDefaultAdmin();
  }

  public async hydrateFromPostgresOnce(): Promise<void> {
    if (this.hydratedFromSql || !isSqlConfigured()) return;
    this.hydratedFromSql = true;
    try {
      const pgState = await loadDatabaseSnapshotFromPostgres();
      if (pgState && Array.isArray(pgState.users) && pgState.users.length > 0) {
        this.state = {
          ...structuredClone(DEFAULT_STATE),
          ...pgState,
          settings: {
            ...structuredClone(DEFAULT_SETTINGS),
            ...(pgState.settings || {}),
            smtp: { ...DEFAULT_SETTINGS.smtp, ...(pgState.settings?.smtp || {}) },
            pluginPolicy: {
              ...DEFAULT_SETTINGS.pluginPolicy,
              ...(pgState.settings?.pluginPolicy || {}),
            },
          },
        };
        this.normalizeState();
        this.ensureDefaultAdmin();
      } else {
        await syncDatabaseSnapshotToPostgres(this.state);
      }
    } catch (err) {
      console.error('PostgreSQL hydration skipped (falling back to local store):', err);
    }
  }

  private loadFromDisk(): DatabaseState {
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(DEFAULT_STATE, null, 2), 'utf8');
      return structuredClone(DEFAULT_STATE);
    }
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseState>;
      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        roles: Array.isArray(parsed.roles) && parsed.roles.length > 0 ? parsed.roles : structuredClone(DEFAULT_ROLES),
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        apiTokens: Array.isArray(parsed.apiTokens) ? parsed.apiTokens : [],
        nodes: Array.isArray(parsed.nodes) ? parsed.nodes : structuredClone(DEFAULT_STATE.nodes),
        servers: Array.isArray(parsed.servers) ? parsed.servers : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        announcements: Array.isArray(parsed.announcements) ? parsed.announcements : [],
        emailLogs: Array.isArray(parsed.emailLogs) ? parsed.emailLogs : [],
        tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
        faqs: Array.isArray(parsed.faqs) && parsed.faqs.length > 0 ? parsed.faqs : structuredClone(DEFAULT_FAQS),
        docs: Array.isArray(parsed.docs) && parsed.docs.length > 0 ? parsed.docs : structuredClone(DEFAULT_DOCS),
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
        softwareCatalog:
          Array.isArray(parsed.softwareCatalog) && parsed.softwareCatalog.length > 0
            ? parsed.softwareCatalog
            : structuredClone(DEFAULT_SOFTWARE_CATALOG),
        deletionHistory: Array.isArray(parsed.deletionHistory) ? parsed.deletionHistory : [],
        verificationTokens: Array.isArray(parsed.verificationTokens) ? parsed.verificationTokens : [],
        resetTokens: Array.isArray(parsed.resetTokens) ? parsed.resetTokens : [],
        settings: {
          ...structuredClone(DEFAULT_SETTINGS),
          ...(parsed.settings || {}),
          smtp: { ...DEFAULT_SETTINGS.smtp, ...(parsed.settings?.smtp || {}) },
          pluginPolicy: { ...DEFAULT_SETTINGS.pluginPolicy, ...(parsed.settings?.pluginPolicy || {}) },
        },
        nextPort: typeof parsed.nextPort === 'number' ? parsed.nextPort : 25565,
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  private normalizeState(): void {
    let changed = false;

    // Upgrade installations that still carry AtlasHost's former default limits.
    // Preserve any custom administrator limits rather than overwriting them.
    if (this.state.settings.maxUploadMb === 128) {
      this.state.settings.maxUploadMb = 102400;
      changed = true;
    }
    if (this.state.settings.maxZipMb === 256) {
      this.state.settings.maxZipMb = 102400;
      changed = true;
    }

    if (
      this.state.settings.panelName === 'AetherNode' ||
      this.state.settings.panelName === 'ATLAS HOST' ||
      this.state.settings.panelName === 'AxoraCloud'
    ) {
      this.state.settings.panelName = 'ATLAS host';
      changed = true;
    }
    if (this.state.settings.websiteDomain === 'axoracloud.local') {
      this.state.settings.websiteDomain = 'atlashost.local';
      changed = true;
    }
    if (this.state.settings.smtp?.senderEmail === 'noreply@axoracloud.local') {
      this.state.settings.smtp.senderEmail = 'noreply@atlashost.local';
      changed = true;
    }
    if (this.state.settings.smtp?.senderName === 'AxoraCloud') {
      this.state.settings.smtp.senderName = 'ATLAS host';
      changed = true;
    }
    if (!this.state.settings.tagline || this.state.settings.tagline === 'Game Server Control Plane') {
      this.state.settings.tagline = 'Minecraft Server Control Plane';
      changed = true;
    }

    const exists = this.state.nodes.some((n) => n.id === 'local-node');
    if (!exists) {
      this.state.nodes.unshift({
        id: 'local-node',
        name: this.state.settings.nodeName || 'local node',
        location: `${os.hostname()} · Local Host`,
        isBuiltin: true,
        maintenanceMode: false,
        createdAt: new Date().toISOString(),
      });
      changed = true;
    }

    const mergedCatalog: SoftwareCatalogItem[] = DEFAULT_SOFTWARE_CATALOG.map((defItem) => {
      const existing = this.state.softwareCatalog.find((c) => c.software === defItem.software);
      if (!existing) {
        changed = true;
        return structuredClone(defItem);
      }
      const versionSet = new Set<string>([...defItem.versions, ...existing.versions]);
      const combinedVersions = Array.from(versionSet).sort(compareMcVersionsDesc);
      const nextLatest = combinedVersions[0] || defItem.latestVersion;
      if (
        combinedVersions.length !== existing.versions.length ||
        existing.versions[0] !== combinedVersions[0] ||
        existing.latestVersion !== nextLatest
      ) {
        changed = true;
      }
      return {
        ...defItem,
        ...existing,
        versions: combinedVersions,
        latestVersion: nextLatest,
      };
    });
    if (mergedCatalog.length !== this.state.softwareCatalog.length) {
      changed = true;
    }
    this.state.softwareCatalog = mergedCatalog;

    for (const u of this.state.users) {
      if (typeof u.emailVerified !== 'boolean') {
        u.emailVerified = true;
        changed = true;
      }
      if (typeof u.suspended !== 'boolean') {
        u.suspended = false;
        changed = true;
      }
      if (typeof u.twoFactorEnabled !== 'boolean') {
        u.twoFactorEnabled = false;
        changed = true;
      }
      if (typeof u.serverLimit !== 'number') {
        u.serverLimit = isAdminRole(u.role) ? 50 : this.state.settings.defaultServerLimit || 1;
        changed = true;
      }
      if (u.lastLoginAt === undefined) {
        u.lastLoginAt = null;
        changed = true;
      }
    }

    for (const srv of this.state.servers) {
      if (srv.status === 'online' || srv.status === 'starting') {
        srv.status = 'offline';
        srv.onlinePlayers = 0;
        srv.playerNames = [];
        srv.startedAt = null;
        srv.lastOfflineAt = srv.lastOfflineAt || new Date().toISOString();
        changed = true;
      }
      if (!srv.edition) {
        srv.edition = srv.software === 'Bedrock' ? 'bedrock' : 'java';
        changed = true;
      }
      if (typeof srv.suspended !== 'boolean') {
        srv.suspended = false;
        changed = true;
      }
      if (!Array.isArray(srv.knownPlayers)) {
        srv.knownPlayers = [];
        changed = true;
      }
      if (!Array.isArray(srv.bannedPlayers)) {
        srv.bannedPlayers = [];
        changed = true;
      }
      if (!Array.isArray(srv.playerHistory)) {
        srv.playerHistory = [];
        changed = true;
      }
      if (!Array.isArray(srv.softwareHistory)) {
        srv.softwareHistory = [];
        changed = true;
      }
      if (!Array.isArray(srv.activityHistory)) {
        srv.activityHistory = [];
        changed = true;
      }
      if (!Array.isArray(srv.fileOperations)) {
        srv.fileOperations = [];
        changed = true;
      }
      if (!srv.envVars) {
        srv.envVars = { SERVER_EDITION: srv.edition.toUpperCase() };
        changed = true;
      }
      if (typeof srv.javaArgs !== 'string') {
        srv.javaArgs = '';
        changed = true;
      }
      if (typeof srv.startupCommand !== 'string') {
        srv.startupCommand = `java -Xms1024M -Xmx${Math.max(1024, srv.ramLimitMb - 512)}M -jar server.jar nogui`;
        changed = true;
      }
      if (typeof srv.crashCount !== 'number') {
        srv.crashCount = 0;
        srv.lastCrashAt = null;
        changed = true;
      }
      if (typeof srv.excludeFromInactivity !== 'boolean') {
        srv.excludeFromInactivity = false;
        changed = true;
      }
      if (!srv.autoBackupSchedule) {
        srv.autoBackupSchedule = 'off';
        srv.backupRetentionCount = this.state.settings.backupRetentionDefault || 5;
        changed = true;
      }
      if (srv.hibernatedAt === undefined) {
        srv.hibernatedAt =
          srv.status === 'hibernating'
            ? srv.lastPlayerActivityAt || srv.createdAt || new Date().toISOString()
            : null;
        changed = true;
      }
      if (srv.expiresAt === undefined) {
        srv.expiresAt = null;
        changed = true;
      }
      if (srv.timeLimitPreset === undefined) {
        srv.timeLimitPreset = srv.expiresAt ? '1mo' : 'permanent';
        changed = true;
      }
      if (srv.timeLimitLabel === undefined) {
        srv.timeLimitLabel = srv.expiresAt ? 'Timed' : 'Permanent';
        changed = true;
      }
      if (typeof srv.timeLimitExpiredNotified !== 'boolean') {
        srv.timeLimitExpiredNotified = false;
        changed = true;
      }
    }

    if (changed) {
      this.persist();
    }
  }

  private ensureDefaultAdmin(): void {
    const hasAdmin = this.state.users.some((u) => isAdminRole(u.role));
    if (!hasAdmin) {
      const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim();
      const initialPass = process.env.ADMIN_INITIAL_PASSWORD || 'admin';
      const adminUser: StoredUser = {
        id: crypto.randomUUID(),
        username: adminUsername,
        email: `${adminUsername}@atlashost.local`,
        passwordHash: hashPassword(initialPass),
        role: 'super_admin',
        registeredIp: '127.0.0.1',
        emailVerified: true,
        suspended: false,
        twoFactorEnabled: false,
        lastLoginAt: null,
        serverLimit: 100,
        mustChangePassword: true,
        createdAt: new Date().toISOString(),
      };
      this.state.users.unshift(adminUser);
      this.persist();
    }
  }

  public persist(): void {
    const snapshotObj = structuredClone(this.state);
    const snapshot = JSON.stringify(snapshotObj, null, 2);
    this.writeQueue = this.writeQueue
      .then(async () => {
        const tmpFile = `${DB_FILE}.tmp`;
        await fs.promises.writeFile(tmpFile, snapshot, 'utf8');
        await fs.promises.rename(tmpFile, DB_FILE);
        if (isSqlConfigured()) {
          await syncDatabaseSnapshotToPostgres(snapshotObj);
        }
      })
      .catch((err) => {
        console.error('Failed to persist store:', err);
      });
  }

  public persistSyncSafe(): void {
    try {
      const snapshot = JSON.stringify(this.state, null, 2);
      const tmpFile = `${DB_FILE}.sync.tmp`;
      fs.writeFileSync(tmpFile, snapshot, 'utf8');
      fs.renameSync(tmpFile, DB_FILE);
    } catch (err) {
      console.error('Failed synchronous store persist:', err);
    }
    this.persist();
  }

  public exportDatabaseJson(): string {
    return JSON.stringify(this.state, null, 2);
  }

  public importDatabaseJson(raw: string): void {
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
    if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.servers)) {
      throw new Error('Invalid ATLAS HOST database snapshot');
    }
    this.state = {
      ...structuredClone(DEFAULT_STATE),
      ...parsed,
      settings: {
        ...structuredClone(DEFAULT_SETTINGS),
        ...(parsed.settings || {}),
      },
    };
    this.normalizeState();
    this.persist();
  }

  // Settings
  public getSettings(): PlatformSettings {
    const resolved = resolveEffectiveSmtpConfig(this.state.settings.smtp);
    const hasPass = hasStoredSmtpPassword();
    return {
      ...this.state.settings,
      smtp: {
        ...this.state.settings.smtp,
        hasPassword: hasPass,
        configured: Boolean(resolved.host && (!resolved.username || hasPass)),
      },
    };
  }

  public updateSettings(patch: Partial<PlatformSettings>): PlatformSettings {
    const nextSmtp = patch.smtp
      ? { ...this.state.settings.smtp, ...patch.smtp }
      : this.state.settings.smtp;
    delete (nextSmtp as unknown as Record<string, unknown>).password;
    delete (nextSmtp as unknown as Record<string, unknown>).clearPassword;
    this.state.settings = {
      ...this.state.settings,
      ...patch,
      smtp: nextSmtp,
      pluginPolicy: patch.pluginPolicy
        ? { ...this.state.settings.pluginPolicy, ...patch.pluginPolicy }
        : this.state.settings.pluginPolicy,
    };
    if (patch.nodeName && this.state.nodes[0]) {
      this.state.nodes[0].name = patch.nodeName;
    }
    this.persist();
    return this.getSettings();
  }

  public resetPanel(mode: 'servers' | 'everything', keepUserId?: string): void {
    this.state.servers = [];
    this.state.nextPort = 25565;
    this.state.deletionHistory = [];
    if (mode === 'everything') {
      this.state.users = keepUserId
        ? this.state.users.filter((u) => u.id === keepUserId || isAdminRole(u.role))
        : this.state.users.filter((u) => isAdminRole(u.role));
      this.state.notifications = [];
      this.state.announcements = [];
      this.state.tickets = [];
      this.state.auditLogs = [];
      this.state.emailLogs = [];
      this.state.settings = structuredClone(DEFAULT_SETTINGS);
      if (this.state.nodes[0]) {
        this.state.nodes[0].name = DEFAULT_SETTINGS.nodeName;
      }
      this.ensureDefaultAdmin();
    }
    this.persist();
  }

  // Users
  public getUsers(): StoredUser[] {
    return this.state.users;
  }

  public toPublicUser(user: StoredUser): UserPublic {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      customRoleId: user.customRoleId,
      avatarUrl: user.avatarUrl,
      registeredIp: user.registeredIp,
      emailVerified: Boolean(user.emailVerified),
      suspended: Boolean(user.suspended),
      twoFactorEnabled: Boolean(user.twoFactorEnabled),
      lastLoginAt: user.lastLoginAt || null,
      serverLimit: user.serverLimit ?? 1,
      mustChangePassword: Boolean(user.mustChangePassword),
      createdAt: user.createdAt,
    };
  }

  public findUserByEmailOrUsername(identifier: string): StoredUser | undefined {
    const norm = identifier.trim().toLowerCase();
    return this.state.users.find(
      (u) => u.email.toLowerCase() === norm || u.username.toLowerCase() === norm
    );
  }

  public findUserByUid(uid: string): StoredUser | undefined {
    return this.state.users.find((u) => u.uid === uid);
  }

  public findUserById(id: string): StoredUser | undefined {
    return this.state.users.find((u) => u.id === id);
  }

  public findUserByIp(ip: string): StoredUser | undefined {
    return this.state.users.find((u) => !isAdminRole(u.role) && u.registeredIp === ip);
  }

  public upsertFirebaseUser(opts: {
    uid: string;
    email: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    ip: string;
    emailVerified?: boolean;
  }): { user: StoredUser; created: boolean } {
    const cleanEmail = opts.email.trim().toLowerCase();
    const nowIso = new Date().toISOString();
    let existing =
      this.state.users.find((u) => u.uid === opts.uid) ||
      this.state.users.find((u) => u.email.toLowerCase() === cleanEmail);

    if (existing) {
      existing.uid = opts.uid;
      existing.emailVerified = Boolean(opts.emailVerified ?? true);
      existing.lastLoginAt = nowIso;
      if (!existing.avatarUrl && opts.avatarUrl) {
        existing.avatarUrl = opts.avatarUrl;
      }
      this.persist();
      return { user: existing, created: false };
    }

    const baseName = (opts.displayName || cleanEmail.split('@')[0] || 'player')
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .slice(0, 18) || 'player';
    let username = baseName.length >= 3 ? baseName : `user_${baseName}`;
    while (this.findUserByEmailOrUsername(username)) {
      username = `${baseName.slice(0, 14)}_${crypto.randomBytes(2).toString('hex')}`;
    }

    const adminEmailEnv = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const shouldBeAdmin = Boolean(adminEmailEnv && cleanEmail === adminEmailEnv);

    const createdUser: StoredUser = {
      id: crypto.randomUUID(),
      uid: opts.uid,
      username,
      email: cleanEmail,
      passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
      role: shouldBeAdmin ? 'super_admin' : 'user',
      avatarUrl: opts.avatarUrl || undefined,
      registeredIp: opts.ip || '127.0.0.1',
      emailVerified: Boolean(opts.emailVerified ?? true),
      suspended: false,
      twoFactorEnabled: false,
      lastLoginAt: nowIso,
      serverLimit: shouldBeAdmin ? 100 : this.state.settings.defaultServerLimit || 1,
      mustChangePassword: false,
      createdAt: nowIso,
    };

    this.state.users.push(createdUser);
    this.persist();
    return { user: createdUser, created: true };
  }

  public addUser(user: StoredUser): void {
    this.state.users.push(user);
    this.persist();
  }

  public updateUser(id: string, patch: Partial<StoredUser>): StoredUser | undefined {
    const user = this.state.users.find((u) => u.id === id);
    if (!user) return undefined;
    Object.assign(user, patch);
    if (patch.username) {
      for (const srv of this.state.servers) {
        if (srv.ownerId === id) {
          srv.ownerUsername = patch.username;
        }
      }
    }
    this.persist();
    return user;
  }

  public deleteUser(id: string): boolean {
    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) return false;
    this.state.users.splice(idx, 1);
    this.state.sessions = this.state.sessions.filter((s) => s.userId !== id);
    this.state.apiTokens = this.state.apiTokens.filter((t) => t.userId !== id);
    this.state.notifications = this.state.notifications.filter((n) => n.userId !== id);
    this.persist();
    return true;
  }

  // Roles
  public getRoles(): RoleDefinition[] {
    return this.state.roles;
  }

  public upsertRole(role: RoleDefinition): RoleDefinition {
    const idx = this.state.roles.findIndex((r) => r.id === role.id);
    if (idx >= 0) {
      this.state.roles[idx] = role;
    } else {
      this.state.roles.push(role);
    }
    this.persist();
    return role;
  }

  public deleteRole(id: string): boolean {
    const target = this.state.roles.find((r) => r.id === id);
    if (!target || target.isSystem) return false;
    this.state.roles = this.state.roles.filter((r) => r.id !== id);
    this.persist();
    return true;
  }

  // Sessions & API Tokens
  public getSessions(userId?: string): UserSessionInfo[] {
    const now = Date.now();
    const active = this.state.sessions.filter(
      (s) => !s.expiresAt || new Date(s.expiresAt).getTime() > now
    );
    const list = userId ? active.filter((s) => s.userId === userId) : active;
    return list.map(({ tokenHash: _omit, ...pub }) => pub);
  }

  public addSession(session: StoredSession): void {
    const now = Date.now();
    this.state.sessions = this.state.sessions.filter(
      (s) => !s.expiresAt || new Date(s.expiresAt).getTime() > now
    );
    this.state.sessions.unshift(session);
    if (this.state.sessions.length > 200) {
      this.state.sessions = this.state.sessions.slice(0, 200);
    }
    this.persistSyncSafe();
  }

  public findSessionById(sessionId: string): StoredSession | undefined {
    const now = Date.now();
    const s = this.state.sessions.find((x) => x.id === sessionId);
    if (!s) return undefined;
    if (s.expiresAt && new Date(s.expiresAt).getTime() <= now) {
      this.removeSession(s.id);
      return undefined;
    }
    return s;
  }

  public findSessionByTokenHash(tokenHash: string): StoredSession | undefined {
    const now = Date.now();
    const s = this.state.sessions.find((x) => x.tokenHash === tokenHash);
    if (!s) return undefined;
    if (s.expiresAt && new Date(s.expiresAt).getTime() <= now) {
      this.removeSession(s.id);
      return undefined;
    }
    return s;
  }

  public touchSession(sessionId: string): void {
    const s = this.state.sessions.find((x) => x.id === sessionId);
    if (s) {
      const prevActive = new Date(s.lastActiveAt || 0).getTime();
      const now = Date.now();
      s.lastActiveAt = new Date(now).toISOString();
      if (now - prevActive > 5 * 60 * 1000) {
        s.expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
        this.persist();
      }
    }
  }

  public removeSession(sessionId: string): boolean {
    const before = this.state.sessions.length;
    this.state.sessions = this.state.sessions.filter((s) => s.id !== sessionId);
    if (this.state.sessions.length !== before) {
      this.persistSyncSafe();
      return true;
    }
    return false;
  }

  public getApiTokens(userId?: string): ApiTokenRecord[] {
    const list = userId
      ? this.state.apiTokens.filter((t) => t.userId === userId)
      : this.state.apiTokens;
    return list.map(({ tokenHash: _omit, ...pub }) => pub);
  }

  public addApiToken(token: StoredApiToken): void {
    this.state.apiTokens.unshift(token);
    this.persist();
  }

  public findApiTokenByHash(hash: string): StoredApiToken | undefined {
    const found = this.state.apiTokens.find((t) => t.tokenHash === hash);
    if (found) {
      found.lastUsedAt = new Date().toISOString();
      this.persist();
    }
    return found;
  }

  public deleteApiToken(id: string, userId?: string): boolean {
    const idx = this.state.apiTokens.findIndex(
      (t) => t.id === id && (!userId || t.userId === userId)
    );
    if (idx === -1) return false;
    this.state.apiTokens.splice(idx, 1);
    this.persist();
    return true;
  }

  // Verification & Reset Tokens
  public createVerificationToken(userId: string, email: string): string {
    const token = crypto.randomBytes(3).toString('hex').toUpperCase();
    this.state.verificationTokens = this.state.verificationTokens.filter((t) => t.userId !== userId);
    this.state.verificationTokens.push({
      token,
      userId,
      email,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
    this.persist();
    return token;
  }

  public consumeVerificationToken(emailOrUser: string, code: string): StoredUser | null {
    const norm = emailOrUser.trim().toLowerCase();
    const cleanCode = code.trim().toUpperCase();
    const idx = this.state.verificationTokens.findIndex(
      (t) =>
        (t.email.toLowerCase() === norm || t.userId === emailOrUser) &&
        t.token === cleanCode &&
        new Date(t.expiresAt).getTime() > Date.now()
    );
    if (idx === -1) return null;
    const rec = this.state.verificationTokens[idx];
    this.state.verificationTokens.splice(idx, 1);
    const user = this.updateUser(rec.userId, { emailVerified: true });
    return user || null;
  }

  public createResetToken(userId: string, email: string): string {
    const otp = String(crypto.randomInt(100000, 1000000));
    this.state.resetTokens = this.state.resetTokens.filter((t) => t.userId !== userId);
    this.state.resetTokens.push({
      token: otp,
      userId,
      email,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      attempts: 0,
    });
    this.persistSyncSafe();
    return otp;
  }

  public consumeResetToken(email: string, code: string, newPasswordHash: string): StoredUser | null {
    const norm = email.trim().toLowerCase();
    const cleanCode = code.trim().toUpperCase();
    const idx = this.state.resetTokens.findIndex(
      (t) => t.email.toLowerCase() === norm && new Date(t.expiresAt).getTime() > Date.now()
    );
    if (idx === -1) return null;
    const rec = this.state.resetTokens[idx];
    if (rec.token !== cleanCode) {
      rec.attempts = (rec.attempts || 0) + 1;
      if (rec.attempts >= 5) {
        this.state.resetTokens.splice(idx, 1);
      }
      this.persistSyncSafe();
      return null;
    }
    this.state.resetTokens.splice(idx, 1);
    const user = this.updateUser(rec.userId, {
      passwordHash: newPasswordHash,
      mustChangePassword: false,
    });
    this.persistSyncSafe();
    return user || null;
  }

  // Nodes
  public getLocalNode(): StoredNode {
    return this.state.nodes[0];
  }

  public getNodes(): StoredNode[] {
    return this.state.nodes;
  }

  public addNode(node: StoredNode): StoredNode {
    this.state.nodes.push(node);
    this.persist();
    return node;
  }

  public updateNode(id: string, patch: Partial<StoredNode>): StoredNode | undefined {
    const node = this.state.nodes.find((n) => n.id === id);
    if (!node) return undefined;
    Object.assign(node, patch);
    this.persist();
    return node;
  }

  public deleteNode(id: string): boolean {
    if (id === 'local-node') return false;
    const idx = this.state.nodes.findIndex((n) => n.id === id);
    if (idx === -1) return false;
    this.state.nodes.splice(idx, 1);
    this.persist();
    return true;
  }

  // Servers
  public getServers(): ServerRecord[] {
    return this.state.servers;
  }

  public getServersByOwner(ownerId: string): ServerRecord[] {
    return this.state.servers.filter((s) => s.ownerId === ownerId);
  }

  public getServerById(id: string): ServerRecord | undefined {
    return this.state.servers.find((s) => s.id === id);
  }

  public allocatePort(): number {
    const port = this.state.nextPort;
    this.state.nextPort += 1;
    this.persist();
    return port;
  }

  public addServer(server: ServerRecord): void {
    this.state.servers.push(server);
    this.persist();
  }

  public updateServer(id: string, patch: Partial<ServerRecord>): ServerRecord | undefined {
    const srv = this.state.servers.find((s) => s.id === id);
    if (!srv) return undefined;
    Object.assign(srv, patch);
    this.persist();
    return srv;
  }

  public deleteServer(id: string): boolean {
    const idx = this.state.servers.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    this.state.servers.splice(idx, 1);
    this.persist();
    return true;
  }

  public addDeletionRecord(serverName: string, ownerUsername: string, reason: string): void {
    this.state.deletionHistory.unshift({
      id: crypto.randomUUID(),
      serverName,
      ownerUsername,
      reason,
      deletedAt: new Date().toISOString(),
    });
    if (this.state.deletionHistory.length > 100) {
      this.state.deletionHistory = this.state.deletionHistory.slice(0, 100);
    }
    this.persist();
  }

  public getDeletionHistory() {
    return this.state.deletionHistory;
  }

  // Notifications
  public getNotifications(userId: string): NotificationItem[] {
    return this.state.notifications
      .filter((n) => n.userId === userId)
      .slice(0, 100);
  }

  public addNotification(item: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>): NotificationItem {
    const entry: NotificationItem = {
      ...item,
      id: crypto.randomUUID(),
      read: false,
      createdAt: new Date().toISOString(),
    };
    this.state.notifications.unshift(entry);
    if (this.state.notifications.length > 500) {
      this.state.notifications = this.state.notifications.slice(0, 500);
    }
    this.persist();
    return entry;
  }

  public markNotificationRead(userId: string, notificationId?: string): void {
    for (const n of this.state.notifications) {
      if (n.userId === userId && (!notificationId || n.id === notificationId)) {
        n.read = true;
      }
    }
    this.persist();
  }

  // Email Logs
  public getEmailLogs(): EmailLogEntry[] {
    return this.state.emailLogs.slice(0, 150);
  }

  public logEmail(entry: Omit<EmailLogEntry, 'id' | 'createdAt'>): EmailLogEntry {
    const rec: EmailLogEntry = {
      ...entry,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.state.emailLogs.unshift(rec);
    if (this.state.emailLogs.length > 200) {
      this.state.emailLogs = this.state.emailLogs.slice(0, 200);
    }
    this.persist();
    return rec;
  }

  // Announcements
  public getAnnouncements(onlyPublishedForUserId?: string, ownsServer?: boolean): AnnouncementItem[] {
    if (!onlyPublishedForUserId) return this.state.announcements;
    const now = Date.now();
    return this.state.announcements.filter((a) => {
      if (!a.published) return false;
      if (a.scheduledAt && new Date(a.scheduledAt).getTime() > now) return false;
      if (a.target === 'selected_users') {
        return a.targetUserIds?.includes(onlyPublishedForUserId) ?? false;
      }
      if (a.target === 'server_owners') {
        return Boolean(ownsServer);
      }
      return true;
    });
  }

  public upsertAnnouncement(item: AnnouncementItem): AnnouncementItem {
    const idx = this.state.announcements.findIndex((a) => a.id === item.id);
    if (idx >= 0) {
      this.state.announcements[idx] = item;
    } else {
      this.state.announcements.unshift(item);
    }
    this.persist();
    return item;
  }

  public deleteAnnouncement(id: string): boolean {
    const before = this.state.announcements.length;
    this.state.announcements = this.state.announcements.filter((a) => a.id !== id);
    if (this.state.announcements.length !== before) {
      this.persist();
      return true;
    }
    return false;
  }

  // Support Tickets
  public getTickets(userId?: string): SupportTicket[] {
    return userId
      ? this.state.tickets.filter((t) => t.userId === userId)
      : this.state.tickets;
  }

  public getTicketById(id: string): SupportTicket | undefined {
    return this.state.tickets.find((t) => t.id === id);
  }

  public addTicket(ticket: SupportTicket): SupportTicket {
    this.state.tickets.unshift(ticket);
    this.persist();
    return ticket;
  }

  public updateTicket(id: string, patch: Partial<SupportTicket>): SupportTicket | undefined {
    const t = this.state.tickets.find((x) => x.id === id);
    if (!t) return undefined;
    Object.assign(t, patch);
    this.persist();
    return t;
  }

  // FAQs & Docs
  public getFaqs(): FaqItem[] {
    return this.state.faqs;
  }

  public upsertFaq(item: FaqItem): FaqItem {
    const idx = this.state.faqs.findIndex((f) => f.id === item.id);
    if (idx >= 0) this.state.faqs[idx] = item;
    else this.state.faqs.unshift(item);
    this.persist();
    return item;
  }

  public deleteFaq(id: string): void {
    this.state.faqs = this.state.faqs.filter((f) => f.id !== id);
    this.persist();
  }

  public getDocs(): DocArticle[] {
    return this.state.docs;
  }

  public upsertDoc(item: DocArticle): DocArticle {
    const idx = this.state.docs.findIndex((d) => d.id === item.id);
    if (idx >= 0) this.state.docs[idx] = item;
    else this.state.docs.unshift(item);
    this.persist();
    return item;
  }

  public deleteDoc(id: string): void {
    this.state.docs = this.state.docs.filter((d) => d.id !== id);
    this.persist();
  }

  // Software Catalog
  public getSoftwareCatalog(): SoftwareCatalogItem[] {
    return this.state.softwareCatalog;
  }

  public updateSoftwareCatalogItem(
    software: SoftwareCatalogItem['software'],
    patch: Partial<SoftwareCatalogItem>
  ): SoftwareCatalogItem | undefined {
    const item = this.state.softwareCatalog.find((s) => s.software === software);
    if (!item) return undefined;
    Object.assign(item, patch, { updatedAt: new Date().toISOString() });
    this.persist();
    return item;
  }

  // Audit Logs
  public getAuditLogs(): AuditLogEntry[] {
    return this.state.auditLogs.slice(0, 250);
  }

  public addAuditLog(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry {
    const rec: AuditLogEntry = {
      ...entry,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.state.auditLogs.unshift(rec);
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 500);
    }
    this.persist();
    return rec;
  }
}

export const store = new Store();
