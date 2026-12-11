export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'support'
  | 'moderator'
  | 'readonly_staff'
  | 'user';

export type MinecraftEdition = 'java' | 'bedrock';

export type ServerSoftware =
  | 'Vanilla'
  | 'Paper'
  | 'Purpur'
  | 'Spigot'
  | 'Bukkit'
  | 'Fabric'
  | 'Forge'
  | 'NeoForge'
  | 'Quilt'
  | 'Folia'
  | 'Bedrock';

export type ServerStatus =
  | 'offline'
  | 'starting'
  | 'online'
  | 'hibernating'
  | 'suspended'
  | 'crashed';

export type JvmPreset = 'aikar' | 'zgc' | 'balanced';

export type AccentColor = 'blue' | 'emerald' | 'cyan' | 'amber' | 'rose';

export type TimeLimitPreset =
  | '5m'
  | '30m'
  | '1d'
  | '15d'
  | '1mo'
  | '2mo'
  | '3mo'
  | '4mo'
  | '5mo'
  | '6mo'
  | '7mo'
  | '8mo'
  | '9mo'
  | '10mo'
  | '11mo'
  | '12mo'
  | 'permanent';

export interface TimeLimitOption {
  id: TimeLimitPreset;
  label: string;
  shortTag: string;
}

export const TIME_LIMIT_OPTIONS: TimeLimitOption[] = [
  { id: '5m', label: '5 Minutes', shortTag: '5 MIN' },
  { id: '30m', label: '30 Minutes', shortTag: '30 MIN' },
  { id: '1d', label: '1 Day', shortTag: '1 DAY' },
  { id: '15d', label: '15 Days', shortTag: '15 DAYS' },
  { id: '1mo', label: '1 Month', shortTag: '1 MO' },
  { id: '2mo', label: '2 Months', shortTag: '2 MOS' },
  { id: '3mo', label: '3 Months', shortTag: '3 MOS' },
  { id: '4mo', label: '4 Months', shortTag: '4 MOS' },
  { id: '5mo', label: '5 Months', shortTag: '5 MOS' },
  { id: '6mo', label: '6 Months', shortTag: '6 MOS' },
  { id: '7mo', label: '7 Months', shortTag: '7 MOS' },
  { id: '8mo', label: '8 Months', shortTag: '8 MOS' },
  { id: '9mo', label: '9 Months', shortTag: '9 MOS' },
  { id: '10mo', label: '10 Months', shortTag: '10 MOS' },
  { id: '11mo', label: '11 Months', shortTag: '11 MOS' },
  { id: '12mo', label: '12 Months', shortTag: '12 MOS' },
  { id: 'permanent', label: 'Permanent', shortTag: 'NO LIMIT' },
];

export function isValidTimeLimitPreset(val: unknown): val is TimeLimitPreset {
  return typeof val === 'string' && TIME_LIMIT_OPTIONS.some((o) => o.id === val);
}

export function getTimeLimitLabel(preset: TimeLimitPreset): string {
  return TIME_LIMIT_OPTIONS.find((o) => o.id === preset)?.label || 'Permanent';
}

export function computeExpiresAtFromPreset(
  preset: TimeLimitPreset,
  baseDate: Date = new Date()
): string | null {
  if (preset === 'permanent') return null;
  if (preset === '5m') return new Date(baseDate.getTime() + 5 * 60_000).toISOString();
  if (preset === '30m') return new Date(baseDate.getTime() + 30 * 60_000).toISOString();
  if (preset === '1d') return new Date(baseDate.getTime() + 24 * 60 * 60_000).toISOString();
  if (preset === '15d') return new Date(baseDate.getTime() + 15 * 24 * 60 * 60_000).toISOString();

  const monthMatch = /^(\d+)mo$/.exec(preset);
  if (monthMatch) {
    const months = Number(monthMatch[1]);
    const target = new Date(baseDate.getTime());
    const startDay = target.getDate();
    target.setDate(1);
    target.setMonth(target.getMonth() + months);
    const maxDayInMonth = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(startDay, maxDayInMonth));
    return target.toISOString();
  }
  return null;
}

export function isServerTimeExpired(
  server: { expiresAt?: string | null },
  nowMs: number = Date.now()
): boolean {
  if (!server.expiresAt) return false;
  const ts = new Date(server.expiresAt).getTime();
  return Number.isFinite(ts) && nowMs >= ts;
}

export function formatTimeRemaining(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now()
): string {
  if (!expiresAt) return 'Permanent';
  const targetMs = new Date(expiresAt).getTime();
  if (!Number.isFinite(targetMs)) return 'Permanent';
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Expired';
  const totalSec = Math.ceil(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days >= 30) {
    const months = Math.floor(days / 30);
    const remDays = days % 30;
    return remDays > 0 ? `${months}mo ${remDays}d` : `${months}mo`;
  }
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export type PermissionKey =
  | 'servers.view_all'
  | 'servers.create'
  | 'servers.power'
  | 'servers.delete'
  | 'servers.files'
  | 'servers.backups'
  | 'users.view'
  | 'users.manage'
  | 'nodes.manage'
  | 'settings.manage'
  | 'support.manage'
  | 'announcements.manage'
  | 'security.audit';

export interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  permissions: PermissionKey[];
  isSystem: boolean;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  senderEmail: string;
  senderName: string;
  configured: boolean;
  hasPassword?: boolean;
}

export interface PluginPolicy {
  allowedSources: Array<'modrinth' | 'hangar' | 'spigot' | 'curseforge'>;
  approvedSlugs: string[];
  blockedSlugs: string[];
  requireCompatibilityCheck: boolean;
}

export interface PlatformSettings {
  panelName: string;
  panelLogo?: string;
  faviconUrl?: string;
  websiteDomain?: string;
  websiteDescription?: string;
  tagline: string;
  accentColor: AccentColor;
  themeMode: 'dark' | 'light';
  nodeName: string;
  defaultRamMb: number;
  defaultCpuCores: number;
  defaultDiskMb: number;
  defaultServerLimit: number;
  hibernationHours: number;
  hibernationDeleteHours: number;
  offlinePolicyEnabled: boolean;
  offlinePolicyDays: number;
  deletionGraceHours: number;
  autoFinalBackupBeforeDelete: boolean;
  wakeOnJoinEnabled: boolean;
  enforceIpLimit: boolean;
  registrationEnabled: boolean;
  requireEmailVerification: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  autoCrashRecovery: boolean;
  autoUpdateCatalog: boolean;
  backupStorageLimitMb: number;
  backupRetentionDefault: number;
  maxUploadMb: number;
  maxZipMb: number;
  rateLimitPerMin: number;
  smtp: SmtpConfig;
  pluginPolicy: PluginPolicy;
}

export interface UserPublic {
  id: string;
  username: string;
  email: string;
  role: UserRole;
  customRoleId?: string;
  avatarUrl?: string;
  registeredIp: string;
  emailVerified: boolean;
  suspended: boolean;
  twoFactorEnabled: boolean;
  lastLoginAt: string | null;
  serverLimit: number;
  mustChangePassword?: boolean;
  createdAt: string;
}

export interface UserSessionInfo {
  id: string;
  userId: string;
  username: string;
  ip: string;
  userAgent: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt?: string;
  current?: boolean;
}

export interface ApiTokenRecord {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  permissions: string[];
  lastUsedAt: string | null;
  createdAt: string;
}

export interface PlayitTunnelConfig {
  enabled: boolean;
  status: 'connected' | 'unclaimed' | 'disconnected';
  tunnelId: string;
  claimCode: string;
  claimUrl: string;
  publicAddress: string;
  javaAddress?: string;
  bedrockAddress?: string;
  customIp: string;
  localTarget: string;
  protocol: 'tcp' | 'tcp+udp';
  lastUpdatedAt: string;
}

export interface ServerMetrics {
  cpuPercent: number;
  ramUsedMb: number;
  ramLimitMb: number;
  diskUsedMb: number;
  diskLimitMb: number;
  tps: number;
  mspt: number;
  netRxBps: number;
  netTxBps: number;
  uptimeSeconds: number;
  idleElapsedMs: number;
  hibernationThresholdMs: number;
  hibernationElapsedMs: number;
  hibernationDeleteThresholdMs: number;
  isTimeExpired?: boolean;
  timeRemainingMs?: number | null;
}

export interface SoftwareInstallEntry {
  id: string;
  edition: MinecraftEdition;
  software: ServerSoftware;
  version: string;
  buildNumber: string;
  actor: string;
  installedAt: string;
}

export interface ActivityLogEntry {
  id: string;
  action: string;
  actor: string;
  details: string;
  timestamp: string;
}

export interface PlayerIdentity {
  uuid: string;
  name: string;
  addedAt: string;
}

export interface PlayerOpEntry extends PlayerIdentity {
  level: number;
}

export interface BanEntry extends PlayerIdentity {
  reason: string;
  bannedBy: string;
}

export interface PlayerActivityEntry {
  id: string;
  playerName: string;
  uuid: string;
  action: 'join' | 'leave' | 'kick' | 'ban' | 'unban' | 'whitelist_add' | 'whitelist_remove' | 'op' | 'deop';
  details: string;
  timestamp: string;
}

export interface FileOperationEntry {
  id: string;
  action: string;
  path: string;
  targetPath?: string;
  actor: string;
  timestamp: string;
  details: string;
}

export interface ServerRecord {
  id: string;
  ownerId: string;
  ownerUsername: string;
  nodeId: string;
  name: string;
  iconDataUrl?: string | null;
  edition: MinecraftEdition;
  software: ServerSoftware;
  version: string;
  port: number;
  ramLimitMb: number;
  cpuCores: number;
  diskLimitMb: number;
  status: ServerStatus;
  suspended: boolean;
  onlinePlayers: number;
  maxPlayers: number;
  playerNames: string[];
  knownPlayers: PlayerIdentity[];
  bannedPlayers: BanEntry[];
  playerHistory: PlayerActivityEntry[];
  lastPlayerActivityAt: string;
  lastOfflineAt: string | null;
  hibernatedAt: string | null;
  scheduledDeletionAt: string | null;
  excludeFromInactivity: boolean;
  startedAt: string | null;
  crashCount: number;
  lastCrashAt: string | null;
  jvmPreset: JvmPreset;
  javaArgs: string;
  startupCommand: string;
  envVars: Record<string, string>;
  autoRestartEnabled: boolean;
  autoBackupSchedule: 'off' | '6h' | 'daily' | 'weekly';
  backupRetentionCount: number;
  softwareHistory: SoftwareInstallEntry[];
  activityHistory: ActivityLogEntry[];
  fileOperations: FileOperationEntry[];
  playit: PlayitTunnelConfig;
  expiresAt: string | null;
  timeLimitPreset?: TimeLimitPreset;
  timeLimitLabel?: string | null;
  timeLimitExpiredNotified?: boolean;
  createdAt: string;
}

export interface ServerWithMetrics extends ServerRecord {
  metrics: ServerMetrics;
}

export interface ConsoleLogLine {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'SYSTEM' | 'TUNNEL' | 'CRASH';
  source: string;
  message: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number;
  modifiedAt: string;
  extension: string;
  permissions: string;
}

export interface PluginEntry {
  name: string;
  fileName: string;
  enabled: boolean;
  sizeBytes: number;
  modifiedAt: string;
  kind: 'plugin' | 'mod';
  version?: string;
  source?: string;
  dependencies?: string[];
  compatible?: boolean;
}

export interface BackupEntry {
  id: string;
  name: string;
  fileName: string;
  createdAt: string;
  sizeMb: number;
  scope: 'full' | 'world' | 'selected';
  status: 'completed' | 'failed' | 'verifying';
  checksumSha256: string;
  verified: boolean;
  isAuto: boolean;
  format: 'zip' | 'dir';
  selectedPaths?: string[];
}

export interface WorldEntry {
  name: string;
  dimension: 'overworld' | 'nether' | 'end' | 'custom';
  sizeMb: number;
  modifiedAt: string;
  isDefault: boolean;
  seed?: string;
}

export interface NodeInfo {
  id: string;
  name: string;
  location: string;
  hostname: string;
  fqdn?: string;
  daemonPort?: number;
  isBuiltin?: boolean;
  maintenanceMode?: boolean;
  platform: string;
  arch: string;
  javaAvailable: boolean;
  javaVersion: string | null;
  playitBinaryAvailable: boolean;
  totalCpuCores: number;
  allocatedCpuCores: number;
  cpuLoadPercent: number;
  totalRamMb: number;
  usedRamMb: number;
  allocatedRamMb: number;
  totalDiskMb: number;
  usedDiskMb: number;
  allocatedDiskMb: number;
  networkRxBytes: number;
  networkTxBytes: number;
  uptimeSeconds: number;
  status: 'online' | 'offline' | 'maintenance' | 'degraded';
}

export interface SoftwareCatalogItem {
  software: ServerSoftware;
  edition: MinecraftEdition;
  latestVersion: string;
  versions: string[];
  buildNumber: string;
  updatedAt: string;
  approved: boolean;
  description: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  type:
    | 'server_created'
    | 'server_assigned'
    | 'server_online'
    | 'server_offline'
    | 'server_crash'
    | 'backup_completed'
    | 'backup_failed'
    | 'file_upload'
    | 'plugin_update'
    | 'minecraft_update'
    | 'maintenance'
    | 'inactivity_warning'
    | 'suspension_warning'
    | 'deletion_warning'
    | 'time_limit_expired'
    | 'time_limit_extended'
    | 'ticket_reply';
  title: string;
  message: string;
  read: boolean;
  serverId?: string;
  createdAt: string;
}

export interface AnnouncementItem {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'maintenance' | 'emergency';
  target: 'all' | 'selected_users' | 'server_owners';
  targetUserIds?: string[];
  scheduledAt?: string;
  published: boolean;
  bannerActive: boolean;
  createdAt: string;
  createdBy: string;
}

export interface EmailLogEntry {
  id: string;
  from?: string;
  to: string;
  subject: string;
  template: string;
  status: 'sent' | 'failed';
  error?: string;
  previewBody: string;
  createdAt: string;
}

export interface TicketMessage {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  message: string;
  attachments?: string[];
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  userId: string;
  username: string;
  subject: string;
  category: 'technical' | 'billing' | 'abuse' | 'server' | 'account';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'answered' | 'closed';
  createdAt: string;
  updatedAt: string;
  messages: TicketMessage[];
}

export interface FaqItem {
  id: string;
  category: string;
  question: string;
  answer: string;
  updatedAt: string;
}

export interface DocArticle {
  id: string;
  slug: string;
  title: string;
  category: string;
  summary: string;
  content: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorUsername: string;
  actorRole: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  ip: string;
  createdAt: string;
}

export interface AdminNodeSnapshot {
  node: NodeInfo;
  nodes: NodeInfo[];
  settings: PlatformSettings;
  servers: ServerWithMetrics[];
  users: UserPublic[];
  roles: RoleDefinition[];
  ipLocks: Array<{ ip: string; userId: string; username: string; createdAt: string }>;
  softwareCatalog: SoftwareCatalogItem[];
  auditLogs: AuditLogEntry[];
  emailLogs: EmailLogEntry[];
  announcements: AnnouncementItem[];
  tickets: SupportTicket[];
  sessions: UserSessionInfo[];
  deletionHistory: Array<{ id: string; serverName: string; ownerUsername: string; reason: string; deletedAt: string }>;
  backgroundTasks: Array<{ name: string; status: 'running' | 'idle'; lastRunAt: string; intervalLabel: string }>;
}

export interface ModrinthSearchItem {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  projectType: 'plugin' | 'mod' | string;
  categories: string[];
  loaders: string[];
  versions: string[];
  source?: 'modrinth' | 'hangar' | 'spigot' | 'curseforge';
}

export interface ModrinthVersionFile {
  filename: string;
  url: string;
  size: number;
  primary: boolean;
}

export interface ModrinthVersionInfo {
  id: string;
  name: string;
  versionNumber: string;
  versionType: 'release' | 'beta' | 'alpha' | string;
  loaders: string[];
  gameVersions: string[];
  datePublished: string;
  downloads: number;
  files: ModrinthVersionFile[];
}

export interface WSMessage {
  type:
    | 'console:history'
    | 'console:line'
    | 'server:update'
    | 'server:deleted'
    | 'node:update'
    | 'settings:update'
    | 'notification:new'
    | 'announcement:update'
    | 'support:update'
    | 'error';
  serverId?: string;
  userId?: string;
  payload: unknown;
}
