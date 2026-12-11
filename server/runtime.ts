import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import type {
  ActivityLogEntry,
  AdminNodeSnapshot,
  ConsoleLogLine,
  FileOperationEntry,
  MinecraftEdition,
  NodeInfo,
  NotificationItem,
  PlayitTunnelConfig,
  ServerMetrics,
  ServerRecord,
  ServerSoftware,
  ServerWithMetrics,
  SoftwareCatalogItem,
  WSMessage,
} from '../shared/types.ts';
import { isServerTimeExpired } from '../shared/types.ts';
import {
  applySoftwareSwitch,
  buildJvmFlags,
  buildPlayitToml,
  createBackup,
  deleteServerWorkspace,
  ensureWorkspaceBaseFiles,
  getDiskUsedMb,
  getPluginOrModFolder,
  getServerRoot,
  isModLoaderSoftware,
  listPluginsOrMods,
  readBannedPlayers,
  readOps,
  readServerPropertiesMap,
  readWhitelist,
  writeBannedPlayers,
  writeOps,
  writeServerPropertiesMap,
  writeWhitelist,
} from './provisioning.ts';
import { isAdminRole } from './security.ts';
import { sendMailViaSmtp } from './mailer.ts';

import { compareMcVersionsDesc, SERVERS_ROOT, store } from './store.ts';
import {
  ensurePlayitBinary,
  ensureServerRuntimeInstalled,
  getRequiredJavaMajor,
  resolveInstalledJavaBinary,
  resolvePlayitBinary,
  type PreparedLaunchSpec,
} from './minecraft-installer.ts';

interface ServerPlayitAgent {
  serverId: string;
  process: ChildProcessWithoutNullStreams;
  exchangeProcess?: ChildProcessWithoutNullStreams;
  stopping: boolean;
}

interface RuntimeSession {
  serverId: string;
  mode: 'native-java' | 'native-bedrock';
  childProcess?: ChildProcessWithoutNullStreams;
  geyserProcess?: ChildProcessWithoutNullStreams;
  geyserStarting?: boolean;
  bootTimer?: NodeJS.Timeout;
  tickTimer?: NodeJS.Timeout;
  crashRecoveryTimer?: NodeJS.Timeout;
  stopForceTimer?: NodeJS.Timeout;
  stopping?: boolean;
  pendingJoinPlayer?: string | null;
  lastProcJiffies?: number;
  lastSampleTimeMs?: number;
  cpuPercent: number;
  ramUsedMb: number;
  tps: number;
  mspt: number;
  netRxBps: number;
  netTxBps: number;
}

function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function buildMinecraftDisconnectPacket(messageText: string): Buffer {
  const jsonPayload = JSON.stringify({ text: messageText });
  const strBuf = Buffer.from(jsonPayload, 'utf8');
  const strLen = encodeVarInt(strBuf.length);
  const packetId = Buffer.from([0x00]);
  const body = Buffer.concat([packetId, strLen, strBuf]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

class RuntimeManager {
  private sessions = new Map<string, RuntimeSession>();
  private playitAgents = new Map<string, ServerPlayitAgent>();
  private playitAgentStarting = new Map<string, Promise<void>>();
  private wakeListeners = new Map<string, net.Server>();
  private stoppingChildren = new Map<string, ChildProcessWithoutNullStreams>();
  private logs = new Map<string, ConsoleLogLine[]>();
  private listeners = new Set<(msg: WSMessage) => void>();
  private lastAutoBackupRun = new Map<string, number>();
  private javaAvailable = false;
  private javaVersion: string | null = null;
  private playitBinaryAvailable = false;
  private lastCpuSample = this.sampleCpuTimes();
  private cachedHostCpuPercent = 4.2;
  private lastPolicySweepAt = new Date().toISOString();
  private lastBackupSweepAt = new Date().toISOString();
  private lastCatalogSweepAt = new Date().toISOString();
  private lastCatalogFetchMs = 0;

  private lastNetSample = this.readHostNetworkBytes();
  private lastNetSampleMs = Date.now();

  constructor() {
    this.probeHostCapabilities();
    for (const srv of store.getServers()) {
      if (srv.status === 'online' || srv.status === 'starting') {
        store.updateServer(srv.id, {
          status: 'offline',
          onlinePlayers: 0,
          playerNames: [],
          startedAt: null,
          lastOfflineAt: new Date().toISOString(),
        });

        if (srv.autoRestartEnabled && !srv.suspended && !isServerTimeExpired(srv)) {
          setTimeout(() => {
            try {
              this.startServer(srv.id, 'recovery', undefined, 'system');
            } catch (err) {
              console.error(`[AtlasHost] Startup recovery failed for ${srv.id}:`, err);
            }
          }, 5000);
        }
      }
      if (srv.status === 'hibernating' && !srv.suspended && store.getSettings().wakeOnJoinEnabled) {
        this.startWakeListener(srv);
      }
    }
    setInterval(() => {
      this.updateTelemetryAndWatchdog();
    }, 2000);
    setInterval(() => {
      this.runAutomationPolicies();
    }, 30000);
    setTimeout(() => {
      if (store.getSettings().autoUpdateCatalog) {
        void this.syncSoftwareCatalog();
      }
    }, 300);
  }

  public getLastCatalogSyncAt(): string {
    return this.lastCatalogSweepAt;
  }

  public async syncSoftwareCatalog(): Promise<SoftwareCatalogItem[]> {
    const mergeVersionLists = (liveVersions: string[], existingVersions: string[]): string[] => {
      const seen = new Set<string>();
      for (const v of [...liveVersions, ...existingVersions]) {
        const clean = String(v || '').trim();
        if (clean) seen.add(clean);
      }
      return Array.from(seen).sort(compareMcVersionsDesc);
    };

    const fetchJson = async <T>(url: string): Promise<T | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'ATLAS-host/1.0' },
        });
        if (!res.ok) return null;
        return (await res.json()) as T;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const extractPaperV3Versions = (data: { versions?: Record<string, string[]> | string[] } | null): string[] => {
      if (!data?.versions) return [];
      const rawList = Array.isArray(data.versions)
        ? data.versions
        : Object.values(data.versions).flat();
      return rawList
        .filter((v) => /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(v))
        .sort(compareMcVersionsDesc);
    };

    const [mojangData, paperV3Data, foliaV3Data, purpurData, fabricData] = await Promise.all([
      fetchJson<{ latest?: { release?: string }; versions?: Array<{ id: string; type: string }> }>(
        'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json'
      ),
      fetchJson<{ versions?: Record<string, string[]> | string[] }>('https://fill.papermc.io/v3/projects/paper'),
      fetchJson<{ versions?: Record<string, string[]> | string[] }>('https://fill.papermc.io/v3/projects/folia'),
      fetchJson<{ versions?: string[] }>('https://api.purpurmc.org/v2/purpur'),
      fetchJson<Array<{ version: string; stable: boolean }>>('https://meta.fabricmc.net/v2/versions/game'),
    ]);

    const mojangReleases = (mojangData?.versions || [])
      .filter((v) => v.type === 'release' && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(v.id))
      .map((v) => v.id)
      .sort(compareMcVersionsDesc);
    const paperVersions = extractPaperV3Versions(paperV3Data);
    const foliaVersions = extractPaperV3Versions(foliaV3Data);
    const purpurVersions = (purpurData?.versions || [])
      .filter((v) => /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(v))
      .sort(compareMcVersionsDesc);
    const fabricVersions = (Array.isArray(fabricData) ? fabricData : [])
      .filter((v) => v.stable && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(v.version))
      .map((v) => v.version)
      .sort(compareMcVersionsDesc);

    const existingCatalog = store.getSoftwareCatalog();
    const nowIso = new Date().toISOString();

    for (const item of existingCatalog) {
      let live: string[] = [];
      if (item.software === 'Vanilla') {
        live = mojangReleases;
      } else if (item.software === 'Paper') {
        live = paperVersions;
      } else if (item.software === 'Folia') {
        live = foliaVersions;
      } else if (item.software === 'Purpur') {
        live = purpurVersions;
      } else if (item.software === 'Fabric') {
        live = fabricVersions;
      } else if (item.edition === 'java' && mojangReleases.length > 0) {
        const minVersionByEngine: Partial<Record<string, string>> = {
          Spigot: '1.8',
          Bukkit: '1.8',
          Forge: '1.5.2',
          NeoForge: '1.20.1',
          Quilt: '1.14',
        };
        const minVer = minVersionByEngine[item.software];
        live = minVer
          ? mojangReleases.filter((v) => compareMcVersionsDesc(v, minVer) <= 0)
          : mojangReleases;
      }

      const merged = mergeVersionLists(live, item.versions);
      if (merged.length > 0) {
        store.updateSoftwareCatalogItem(item.software, {
          versions: merged,
          latestVersion: merged[0] || item.latestVersion,
          updatedAt: nowIso,
        });
      }
    }

    this.lastCatalogSweepAt = nowIso;
    this.lastCatalogFetchMs = Date.now();
    return store.getSoftwareCatalog();
  }

  private getHibernationThresholdMs(): number {
    const hours = Math.max(1, store.getSettings().hibernationHours || 6);
    return hours * 60 * 60 * 1000;
  }

  private getHibernationDeleteThresholdMs(): number {
    const hours = Math.max(1, store.getSettings().hibernationDeleteHours || 48);
    return hours * 60 * 60 * 1000;
  }

  private probeHostCapabilities(): void {
    const javaInfo = resolveInstalledJavaBinary(21) || resolveInstalledJavaBinary(25);
    if (javaInfo) {
      this.javaAvailable = true;
      this.javaVersion = javaInfo.version;
    } else {
      this.javaAvailable = false;
      this.javaVersion = 'Auto-install OpenJDK 21/25 on boot';
    }

    this.playitBinaryAvailable = Boolean(resolvePlayitBinary());
  }

  private sampleCpuTimes(): { idle: number; total: number } {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      idle += cpu.times.idle;
      total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
    }
    return { idle, total };
  }

  private computeHostCpuPercent(): number {
    const next = this.sampleCpuTimes();
    const idleDiff = next.idle - this.lastCpuSample.idle;
    const totalDiff = next.total - this.lastCpuSample.total;
    this.lastCpuSample = next;
    if (totalDiff > 0) {
      const usage = ((totalDiff - idleDiff) / totalDiff) * 100;
      this.cachedHostCpuPercent = Number(Math.max(0.5, Math.min(100, usage)).toFixed(1));
    }
    return this.cachedHostCpuPercent;
  }

  public subscribe(fn: (msg: WSMessage) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  public broadcast(msg: WSMessage): void {
    for (const listener of this.listeners) {
      try {
        listener(msg);
      } catch {
        // Ignore broken listener
      }
    }
  }

  public emitUserNotification(
    item: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>
  ): NotificationItem {
    const entry = store.addNotification(item);
    this.broadcast({
      type: 'notification:new',
      userId: entry.userId,
      serverId: entry.serverId,
      payload: entry,
    });
    return entry;
  }

  public async sendSystemEmail(opts: {
    to: string;
    from?: string;
    subject: string;
    template: string;
    previewBody: string;
    loggedPreviewBody?: string;
    htmlBody?: string;
  }) {
    const settings = store.getSettings();
    const recipient = opts.to.trim();
    const hasValidRecipient = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient);
    const rawSender = (opts.from || settings.smtp?.senderEmail || 'noreply@atlashost.local').trim();
    const fromAddress = rawSender.includes('@') ? rawSender : 'noreply@atlashost.local';
    const fullSubject = `[${settings.panelName}] ${opts.subject}`;
    const safePreview =
      opts.loggedPreviewBody ||
      opts.previewBody.replace(
        /(One-Time Verification Code \(OTP\):\s*)(\d{6})/gi,
        '$1******'
      );

    if (!hasValidRecipient) {
      return store.logEmail({
        to: recipient,
        from: fromAddress,
        subject: fullSubject,
        template: opts.template,
        status: 'failed',
        error: 'Invalid recipient email address',
        previewBody: safePreview,
      });
    }

    const result = await sendMailViaSmtp({
      smtp: settings.smtp,
      panelName: settings.panelName,
      to: recipient,
      fromAddress,
      subject: fullSubject,
      textBody: opts.previewBody,
      htmlBody: opts.htmlBody,
    });

    const rec = store.logEmail({
      to: recipient,
      from: fromAddress,
      subject: fullSubject,
      template: opts.template,
      status: result.ok ? 'sent' : 'failed',
      error: result.ok ? undefined : result.error,
      previewBody: safePreview,
    });
    return rec;
  }

  public async retryEmailLog(emailLogId: string) {
    const found = store.getEmailLogs().find((e) => e.id === emailLogId);
    if (!found) throw new Error('Email log not found');
    if (found.template === 'password_reset_otp' || found.template === 'email_verification') {
      throw new Error('For security, OTP emails cannot be re-sent from logs. Request a new code.');
    }
    return this.sendSystemEmail({
      to: found.to,
      from: found.from,
      subject: found.subject.replace(/^\[[^\]]+\]\s*/, ''),
      template: found.template,
      previewBody: found.previewBody,
    });
  }

  public recordServerActivity(
    serverId: string,
    action: string,
    actor: string,
    details: string
  ): void {
    const srv = store.getServerById(serverId);
    if (!srv) return;
    const entry: ActivityLogEntry = {
      id: crypto.randomUUID(),
      action,
      actor,
      details,
      timestamp: new Date().toISOString(),
    };
    const next = [entry, ...(srv.activityHistory || [])].slice(0, 100);
    store.updateServer(serverId, { activityHistory: next });
  }

  public recordFileOperation(
    serverId: string,
    action: string,
    relPath: string,
    actor: string,
    details: string,
    targetPath?: string
  ): void {
    const srv = store.getServerById(serverId);
    if (!srv) return;
    const entry: FileOperationEntry = {
      id: crypto.randomUUID(),
      action,
      path: relPath,
      targetPath,
      actor,
      timestamp: new Date().toISOString(),
      details,
    };
    const next = [entry, ...(srv.fileOperations || [])].slice(0, 100);
    store.updateServer(serverId, { fileOperations: next });
  }

  public getConsoleHistory(serverId: string): ConsoleLogLine[] {
    return this.logs.get(serverId) || [];
  }

  public appendLog(
    serverId: string,
    level: ConsoleLogLine['level'],
    source: string,
    message: string
  ): void {
    const line: ConsoleLogLine = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString().slice(11, 19),
      level,
      source,
      message,
    };
    const arr = this.logs.get(serverId) || [];
    arr.push(line);
    if (arr.length > 500) {
      arr.splice(0, arr.length - 500);
    }
    this.logs.set(serverId, arr);
    this.broadcast({
      type: 'console:line',
      serverId,
      payload: line,
    });
  }

  public getServerMetrics(server: ServerRecord): ServerMetrics {
    const session = this.sessions.get(server.id);
    const diskUsedMb = getDiskUsedMb(server.id);
    const uptimeSeconds =
      server.status === 'online' && server.startedAt
        ? Math.max(0, Math.floor((Date.now() - new Date(server.startedAt).getTime()) / 1000))
        : 0;
    const idleElapsedMs =
      server.status === 'online' && server.onlinePlayers === 0
        ? Math.max(0, Date.now() - new Date(server.lastPlayerActivityAt).getTime())
        : 0;
    const hibernationElapsedMs =
      server.status === 'hibernating' && server.hibernatedAt
        ? Math.max(0, Date.now() - new Date(server.hibernatedAt).getTime())
        : 0;

    const timeExpired = isServerTimeExpired(server);
    const timeRemainingMs =
      server.expiresAt && Number.isFinite(new Date(server.expiresAt).getTime())
        ? Math.max(0, new Date(server.expiresAt).getTime() - Date.now())
        : null;

    return {
      cpuPercent:
        server.status === 'online' || server.status === 'starting'
          ? session?.cpuPercent ?? 1.8
          : 0,
      ramUsedMb:
        server.status === 'online' || server.status === 'starting'
          ? session?.ramUsedMb ?? 480
          : 0,
      ramLimitMb: server.ramLimitMb,
      diskUsedMb,
      diskLimitMb: server.diskLimitMb,
      tps: server.status === 'online' ? session?.tps ?? 20.0 : 0,
      mspt: server.status === 'online' ? session?.mspt ?? 12.4 : 0,
      netRxBps: server.status === 'online' ? session?.netRxBps ?? 18400 : 0,
      netTxBps: server.status === 'online' ? session?.netTxBps ?? 42800 : 0,
      uptimeSeconds,
      idleElapsedMs,
      hibernationThresholdMs: this.getHibernationThresholdMs(),
      hibernationElapsedMs,
      hibernationDeleteThresholdMs: this.getHibernationDeleteThresholdMs(),
      isTimeExpired: timeExpired,
      timeRemainingMs,
    };
  }

  public enrichServer(server: ServerRecord): ServerWithMetrics {
    return {
      ...server,
      metrics: this.getServerMetrics(server),
    };
  }

  private readHostNetworkBytes(): { rxBytes: number; txBytes: number } {
    try {
      const content = fs.readFileSync('/proc/net/dev', 'utf8');
      let rxBytes = 0;
      let txBytes = 0;
      for (const rawLine of content.split(/\r?\n/).slice(2)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('lo:')) continue;
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
        const cols = line.slice(colonIdx + 1).trim().split(/\s+/);
        if (cols.length >= 9) {
          rxBytes += Number(cols[0]) || 0;
          txBytes += Number(cols[8]) || 0;
        }
      }
      return { rxBytes, txBytes };
    } catch {
      return { rxBytes: 0, txBytes: 0 };
    }
  }

  public getLocalNodeInfo(): NodeInfo {
    const nodeMeta = store.getLocalNode();
    const settings = store.getSettings();
    const servers = store.getServers().filter((s) => s.nodeId === nodeMeta.id || !s.nodeId);
    const totalRamMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeRamMb = Math.round(os.freemem() / (1024 * 1024));
    const usedRamMb = Math.max(0, totalRamMb - freeRamMb);
    const totalCpuCores = os.cpus().length || 2;

    let totalDiskMb = 65536;
    let usedDiskMb = 8192;
    try {
      const stat = fs.statfsSync(process.cwd());
      const blockSize = Number(stat.bsize);
      const totalBytes = Number(stat.blocks) * blockSize;
      const freeBytes = Number(stat.bfree) * blockSize;
      totalDiskMb = Math.round(totalBytes / (1024 * 1024));
      usedDiskMb = Math.max(0, totalDiskMb - Math.round(freeBytes / (1024 * 1024)));
    } catch {
      // Fallback values
    }

    const allocatedRamMb = servers.reduce((acc, s) => acc + s.ramLimitMb, 0);
    const allocatedCpuCores = servers.reduce((acc, s) => acc + s.cpuCores, 0);
    const allocatedDiskMb = servers.reduce((acc, s) => acc + s.diskLimitMb, 0);
    const netStats = this.readHostNetworkBytes();

    return {
      id: nodeMeta.id,
      name: settings.nodeName || nodeMeta.name,
      location: nodeMeta.location || 'Core System Node',
      hostname: os.hostname(),
      fqdn: nodeMeta.fqdn || os.hostname(),
      daemonPort: nodeMeta.daemonPort || 8080,
      isBuiltin: true,
      maintenanceMode: Boolean(nodeMeta.maintenanceMode),
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      javaAvailable: this.javaAvailable,
      javaVersion: this.javaVersion,
      playitBinaryAvailable: this.playitBinaryAvailable,
      totalCpuCores,
      allocatedCpuCores,
      cpuLoadPercent: this.cachedHostCpuPercent,
      totalRamMb,
      usedRamMb,
      allocatedRamMb,
      totalDiskMb,
      usedDiskMb,
      allocatedDiskMb,
      networkRxBytes: netStats.rxBytes,
      networkTxBytes: netStats.txBytes,
      uptimeSeconds: Math.floor(os.uptime()),
      status: nodeMeta.maintenanceMode ? 'maintenance' : 'online',
    };
  }

  public getAllNodesInfo(): NodeInfo[] {
    const localNode = this.getLocalNodeInfo();
    const allServers = store.getServers();
    const extraNodes: NodeInfo[] = store
      .getNodes()
      .filter((n) => n.id !== localNode.id)
      .map((n) => {
        const nodeServers = allServers.filter((s) => s.nodeId === n.id);
        const allocatedRamMb = nodeServers.reduce((acc, s) => acc + s.ramLimitMb, 0);
        const allocatedCpuCores = nodeServers.reduce((acc, s) => acc + s.cpuCores, 0);
        const allocatedDiskMb = nodeServers.reduce((acc, s) => acc + s.diskLimitMb, 0);
        const usedRamMb = nodeServers.reduce(
          (acc, s) => acc + (s.status === 'online' ? this.getServerMetrics(s).ramUsedMb : 0),
          0
        );
        const usedDiskMb = nodeServers.reduce(
          (acc, s) => acc + this.getServerMetrics(s).diskUsedMb,
          0
        );
        const uptimeSeconds = Math.max(
          0,
          Math.floor((Date.now() - new Date(n.createdAt).getTime()) / 1000)
        );

        return {
          id: n.id,
          name: n.name,
          location: n.location || 'Remote Wings Node',
          hostname: n.fqdn || n.name,
          fqdn: n.fqdn || n.name,
          daemonPort: n.daemonPort || 8080,
          isBuiltin: false,
          maintenanceMode: Boolean(n.maintenanceMode),
          platform: 'Wings Daemon',
          arch: 'x64',
          javaAvailable: this.javaAvailable,
          javaVersion: this.javaVersion,
          playitBinaryAvailable: this.playitBinaryAvailable,
          totalCpuCores: n.totalCpuCores || 4,
          allocatedCpuCores,
          cpuLoadPercent: Number(
            nodeServers
              .reduce(
                (acc, s) => acc + (s.status === 'online' ? this.getServerMetrics(s).cpuPercent : 0),
                0
              )
              .toFixed(1)
          ),
          totalRamMb: n.totalRamMb || 16384,
          usedRamMb,
          allocatedRamMb,
          totalDiskMb: n.totalDiskMb || 102400,
          usedDiskMb,
          allocatedDiskMb,
          networkRxBytes: 0,
          networkTxBytes: 0,
          uptimeSeconds,
          status: n.maintenanceMode ? 'maintenance' : 'online',
        };
      });

    return [localNode, ...extraNodes];
  }

  public getAdminSnapshot(): AdminNodeSnapshot {
    const nodes = this.getAllNodesInfo();
    const node = nodes[0];
    const settings = store.getSettings();
    const servers = store.getServers().map((s) => this.enrichServer(s));
    const users = store.getUsers().map((u) => store.toPublicUser(u));
    const ipLocks = users
      .filter((u) => !isAdminRole(u.role))
      .map((u) => ({
        ip: u.registeredIp,
        userId: u.id,
        username: u.username,
        createdAt: u.createdAt,
      }));
    return {
      node,
      nodes,
      settings,
      servers,
      users,
      roles: store.getRoles(),
      ipLocks,
      softwareCatalog: store.getSoftwareCatalog(),
      auditLogs: store.getAuditLogs(),
      emailLogs: store.getEmailLogs(),
      announcements: store.getAnnouncements(),
      tickets: [...store.getTickets()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      sessions: store.getSessions(),
      deletionHistory: store.getDeletionHistory(),
      backgroundTasks: [
        {
          name: 'Node Telemetry & Crash Watchdog',
          status: 'running',
          lastRunAt: new Date().toISOString(),
          intervalLabel: 'Every 2s',
        },
        {
          name: 'Auto-Backup Retention Engine',
          status: 'running',
          lastRunAt: this.lastBackupSweepAt,
          intervalLabel: 'Every 30s',
        },
        {
          name: '7-Day Offline Inactivity Policy',
          status: settings.offlinePolicyEnabled ? 'running' : 'idle',
          lastRunAt: this.lastPolicySweepAt,
          intervalLabel: `Threshold ${settings.offlinePolicyDays}d`,
        },
        {
          name: 'Minecraft Release Catalog Sync',
          status: settings.autoUpdateCatalog ? 'running' : 'idle',
          lastRunAt: this.lastCatalogSweepAt,
          intervalLabel: 'Scheduled',
        },
      ],
    };
  }

  public createInitialPlayitConfig(port: number): PlayitTunnelConfig {
    return {
      enabled: false,
      status: 'unclaimed',
      tunnelId: '',
      claimCode: '',
      claimUrl: '',
      publicAddress: '',
      javaAddress: '',
      bedrockAddress: '',
      customIp: '127.0.0.1',
      localTarget: `127.0.0.1:${port}`,
      protocol: 'tcp+udp',
      lastUpdatedAt: new Date().toISOString(),
    };
  }

  public updatePlayitTunnel(
    serverId: string,
    opts: {
      enabled?: boolean;
      publicAddress?: string;
      customIp?: string;
      claimCode?: string;
      protocol?: 'tcp' | 'tcp+udp';
      tomlContent?: string;
    }
  ): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');

    const nextPlayit: PlayitTunnelConfig = { ...server.playit };

    if (typeof opts.tomlContent === 'string' && opts.tomlContent.trim()) {
      const tunnelIdMatch = opts.tomlContent.match(/tunnel_id\s*=\s*"([^"]*)"/);
      const localIpMatch = opts.tomlContent.match(/local_ip\s*=\s*"([^"]*)"/);
      if (tunnelIdMatch) nextPlayit.tunnelId = tunnelIdMatch[1].trim();
      if (localIpMatch) nextPlayit.customIp = localIpMatch[1].trim() || '127.0.0.1';
      nextPlayit.enabled = true;
      nextPlayit.status = nextPlayit.publicAddress ? 'connected' : 'unclaimed';
    } else {
      if (typeof opts.publicAddress === 'string') {
        nextPlayit.publicAddress = opts.publicAddress.trim().replace(/[^a-zA-Z0-9.:-]/g, '');
      }
      if (typeof opts.customIp === 'string') {
        nextPlayit.customIp = opts.customIp.trim().replace(/[^a-zA-Z0-9.:-]/g, '') || '127.0.0.1';
      }
      if (typeof opts.claimCode === 'string') {
        nextPlayit.claimCode = opts.claimCode.trim();
        if (nextPlayit.claimCode) {
          nextPlayit.claimUrl = `https://playit.gg/claim/${nextPlayit.claimCode.slice(0, 12)}`;
        }
      }
      if (opts.protocol === 'tcp' || opts.protocol === 'tcp+udp') {
        nextPlayit.protocol = opts.protocol;
      }
      if (typeof opts.enabled === 'boolean') {
        nextPlayit.enabled = opts.enabled;
      }
      nextPlayit.status = nextPlayit.enabled
        ? nextPlayit.publicAddress ? 'connected' : 'unclaimed'
        : 'disconnected';
    }

    nextPlayit.localTarget = `${nextPlayit.customIp || '127.0.0.1'}:${server.port}`;
    nextPlayit.lastUpdatedAt = new Date().toISOString();

    const updated = store.updateServer(serverId, { playit: nextPlayit })!;
    fs.writeFileSync(path.join(getServerRoot(serverId), 'playit.toml'), buildPlayitToml(updated), 'utf8');
   writeServerPropertiesMap(updated, {
  'server-ip': '0.0.0.0',
});

    this.appendLog(
      serverId,
      'TUNNEL',
      'Network',
      nextPlayit.enabled
        ? `Tunnel configuration enabled (${nextPlayit.publicAddress || 'starting playit.gg agent...'}) -> ${nextPlayit.localTarget}`
        : 'Tunnel disabled; bound to local node interface.'
    );
    this.recordServerActivity(serverId, 'Network Tunnel Updated', server.ownerUsername, nextPlayit.publicAddress || nextPlayit.localTarget);

    const activeSession = this.sessions.get(serverId);
    if (nextPlayit.enabled && activeSession && (updated.status === 'online' || updated.status === 'starting')) {
      void this.startPlayitTunnel(updated, activeSession);
    } else if (!nextPlayit.enabled) {
      this.stopPlayitTunnel(serverId);
    }

    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  private stopPlayitTunnel(serverId: string): void {
    const agent = this.playitAgents.get(serverId);
    if (!agent || agent.stopping) return;

    agent.stopping = true;
    this.playitAgents.delete(serverId);

    try {
      if (agent.exchangeProcess && agent.exchangeProcess.exitCode === null) {
        agent.exchangeProcess.kill('SIGTERM');
      }
    } catch {}

    try {
      agent.process.kill('SIGTERM');
      setTimeout(() => {
        if (!agent.process.killed && agent.process.exitCode === null) {
          try { agent.process.kill('SIGKILL'); } catch {}
        }
      }, 2500);
    } catch {}
  }

  private async startPlayitTunnel(server: ServerRecord, session: RuntimeSession): Promise<void> {
    if (!server.playit.enabled || session.stopping) return;

    const serverId = server.id;
    const currentAgent = this.playitAgents.get(serverId);

    if (currentAgent && !currentAgent.stopping && currentAgent.process.exitCode === null) {
      return;
    }

    const pending = this.playitAgentStarting.get(serverId);
    if (pending) {
      await pending;
      if (this.sessions.get(serverId) !== session || session.stopping) return;

      const agent = this.playitAgents.get(serverId);
      if (agent && !agent.stopping && agent.process.exitCode === null) return;

      return this.startPlayitTunnel(server, session);
    }

    const launch = this.launchSharedPlayitAgent(server, session);
    this.playitAgentStarting.set(serverId, launch);

    try {
      await launch;

      if (this.sessions.get(serverId) !== session || session.stopping) {
        this.stopPlayitTunnel(serverId);
        return;
      }

      const agent = this.playitAgents.get(serverId);
      if (!agent || agent.stopping || agent.process.exitCode !== null) {
        return this.startPlayitTunnel(server, session);
      }
    } finally {
      if (this.playitAgentStarting.get(serverId) === launch) {
        this.playitAgentStarting.delete(serverId);
      }
    }
  }

  private async launchSharedPlayitAgent(
    server: ServerRecord,
    session: RuntimeSession
  ): Promise<void> {
    const serverId = server.id;

    try {
      const playitBin = await ensurePlayitBinary((msg) =>
        this.appendLog(serverId, 'TUNNEL', 'playit.gg', msg)
      );
      this.playitBinaryAvailable = true;

      if (this.sessions.get(serverId) !== session || session.stopping) return;

      // Every Minecraft server receives its own isolated Playit identity.
      const safeServer = crypto.createHash('sha256').update(serverId).digest('hex');
      const root = path.join(process.cwd(), 'data', 'playit-servers', safeServer);
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      try { fs.chmodSync(root, 0o700); } catch {}

      const secretPath = path.join(root, 'playit.secret');
      const socketPath = path.join('/tmp', `atlashost-playit-${safeServer.slice(0, 16)}.sock`);
      const cliPath = path.join(process.cwd(), 'data', 'runtime', 'playit-cli');

      if (fs.existsSync(secretPath)) {
        try { fs.chmodSync(secretPath, 0o600); } catch {}
      }

      const hasSecret = fs.existsSync(secretPath);
      let claimCode = '';

      const logForServer = (message: string) => {
        this.appendLog(serverId, 'TUNNEL', 'playit.gg', message);
      };

      // Only servers without their own secret need to be claimed.
      if (!hasSecret) {
        try {
          claimCode = execFileSync(cliPath, ['claim', 'generate'], {
            encoding: 'utf8',
            timeout: 15000,
          }).trim();

          if (!/^[a-zA-Z0-9_-]{4,64}$/.test(claimCode)) {
            throw new Error('Playit CLI returned an invalid claim code.');
          }

          const claimUrl = execFileSync(
            cliPath,
            ['claim', 'url', '--name', `AtlasHost-${serverId.slice(0, 8)}`, '--type', 'self-managed', claimCode],
            { encoding: 'utf8', timeout: 15000 }
          ).trim();

          if (!/^https:\/\/playit\.gg\/claim\/[a-zA-Z0-9_-]+$/.test(claimUrl)) {
            throw new Error('Playit CLI returned an invalid claim URL.');
          }

          const latest = store.getServerById(serverId);
          if (latest) {
            const updated = store.updateServer(serverId, {
              playit: {
                ...latest.playit,
                claimCode,
                claimUrl,
                status: 'unclaimed',
                lastUpdatedAt: new Date().toISOString(),
              },
            });

            if (updated) {
              this.broadcast({
                type: 'server:update',
                serverId,
                payload: this.enrichServer(updated),
              });
            }
          }

          logForServer(`Playit claim code: ${claimCode} ${claimUrl}`);
          logForServer('Open this server-specific claim link to activate its Playit agent.');
        } catch (claimError) {
          logForServer(`Unable to generate Playit claim link: ${(claimError as Error).message}`);
          claimCode = '';
        }
      } else {
        logForServer('Using this server’s existing Playit secret.');
      }

      const child = spawn(playitBin, [
        '--platform-docker',
        '--secret-path', secretPath,
        '--socket-path', socketPath,
      ], {
        cwd: root,
        env: { ...process.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const agent: ServerPlayitAgent = {
        serverId,
        process: child,
        stopping: false,
      };
      this.playitAgents.set(serverId, agent);

      const handleLine = (raw: string) => {
        const clean = raw.replace(/\x1B\[[0-9;]*m/g, '').trim();
        if (!clean) return;

        logForServer(clean);

        const claimMatch = clean.match(/https?:\/\/playit\.gg\/claim\/[a-zA-Z0-9_-]+/i);
        const addrMatch = clean.match(/\b([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:joinmc\.link|at\.ply\.gg)(?::\d+)?)\b/i);
        const localPortMatch = clean.match(/(?:127\.0\.0\.1|localhost|0\.0\.0\.0):(\d{2,5})/i);

        if (claimMatch) {
          const latest = store.getServerById(serverId);
          if (latest && latest.playit.claimUrl !== claimMatch[0]) {
            const updated = store.updateServer(serverId, {
              playit: {
                ...latest.playit,
                claimUrl: claimMatch[0],
                status: latest.playit.publicAddress ? 'connected' : 'unclaimed',
                lastUpdatedAt: new Date().toISOString(),
              },
            });
            if (updated) {
              this.broadcast({
                type: 'server:update',
                serverId,
                payload: this.enrichServer(updated),
              });
            }
          }
        }

        if (addrMatch) {
          const latest = store.getServerById(serverId);
          if (!latest) return;

          const bedrockPort = latest.port <= 55535
            ? latest.port + 10000
            : 19132 + ((Number.parseInt(latest.id.replace(/\D/g, ''), 10) || 0) % 30000);

          const matchedPort = localPortMatch ? Number(localPortMatch[1]) : null;
          const isBedrockTunnel = matchedPort !== null && matchedPort === bedrockPort;

          const updated = store.updateServer(serverId, {
            playit: {
              ...latest.playit,
              ...(isBedrockTunnel
                ? { bedrockAddress: addrMatch[1] }
                : { javaAddress: addrMatch[1], publicAddress: addrMatch[1] }),
              status: 'connected',
              lastUpdatedAt: new Date().toISOString(),
            },
          });

          if (updated) {
            this.broadcast({
              type: 'server:update',
              serverId,
              payload: this.enrichServer(updated),
            });
          }
        }
      };

      let outBuf = '';
      child.stdout.on('data', (chunk: Buffer) => {
        outBuf += chunk.toString('utf8');
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() ?? '';
        for (const line of lines) handleLine(line);
      });

      let errBuf = '';
      child.stderr.on('data', (chunk: Buffer) => {
        errBuf += chunk.toString('utf8');
        const lines = errBuf.split(/\r?\n/);
        errBuf = lines.pop() ?? '';
        for (const line of lines) handleLine(line);
      });

      // Exchange the claim only through this server's private daemon socket.
      if (claimCode) {
        await new Promise<void>((resolve) => setTimeout(resolve, 500));

        if (
          this.sessions.get(serverId) === session &&
          !session.stopping &&
          !agent.stopping &&
          child.exitCode === null
        ) {
          const exchange = spawn(cliPath, [
            '--socket-path', socketPath,
            'claim', 'exchange', claimCode, '--wait', '0',
          ], {
            cwd: root,
            env: { ...process.env },
            stdio: ['ignore', 'pipe', 'pipe'],
          });

          agent.exchangeProcess = exchange;

          // Consume output without logging it: never expose provisioned secrets.
          exchange.stdout.on('data', () => {});
          exchange.stderr.on('data', () => {});

          exchange.on('exit', (code) => {
            if (this.playitAgents.get(serverId) !== agent) return;
            if (code === 0) {
              logForServer('Playit claim accepted; this server’s secret was provisioned.');
            } else {
              logForServer(`Playit claim exchange ended (code=${code ?? 'null'}). Check this server’s claim link and try again.`);
            }
          });
        }
      }

      child.on('exit', (code) => {
        if (outBuf.trim()) handleLine(outBuf);
        if (errBuf.trim()) handleLine(errBuf);

        if (this.playitAgents.get(serverId) === agent) {
          this.playitAgents.delete(serverId);
        }

        try {
          if (agent.exchangeProcess && agent.exchangeProcess.exitCode === null) {
            agent.exchangeProcess.kill('SIGTERM');
          }
        } catch {}

        const latest = store.getServerById(serverId);
        if (latest?.playit.enabled) {
          this.appendLog(
            serverId,
            'WARN',
            'playit.gg',
            `This server's Playit agent exited (code=${code ?? 'null'}).`
          );
        }
      });

      child.on('error', (err) => {
        logForServer(`Playit agent process error: ${err.message}`);
      });
    } catch (err) {
      this.appendLog(
        serverId,
        'WARN',
        'playit.gg',
        `Unable to start this server's Playit agent: ${(err as Error).message}`
      );
    }
  }

  private startWakeListener(server: ServerRecord): void {
    if (
      this.wakeListeners.has(server.id) ||
      !store.getSettings().wakeOnJoinEnabled ||
      server.suspended ||
      isServerTimeExpired(server)
    ) {
      return;
    }

    const tcpServer = net.createServer((socket) => {
      const remoteAddr = socket.remoteAddress || 'player';
      let handled = false;
      const triggerWake = () => {
        if (handled) return;
        handled = true;
        try {
          socket.write(
            buildMinecraftDisconnectPacket(
              `${store.getSettings().panelName}: Waking "${server.name}" from hibernation. Rejoin in 5 seconds!`
            )
          );
        } catch {
          // Ignore socket write error
        }
        socket.end();
        this.appendLog(
          server.id,
          'TUNNEL',
          'Wake-on-Join',
          `Incoming player connection from ${remoteAddr} on :${server.port} — waking server...`
        );
        this.stopWakeListener(server.id);
        try {
          this.startServer(server.id, 'wake');
        } catch {
          // Ignore if already starting
        }
      };

      socket.once('data', triggerWake);
      setTimeout(triggerWake, 250);
      socket.on('error', () => {
        socket.destroy();
      });
    });

    tcpServer.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EADDRINUSE') {
        this.appendLog(
          server.id,
          'WARN',
          'Wake-on-Join',
          `Standby listener on :${server.port} unavailable (${err.code || err.message})`
        );
      }
      this.wakeListeners.delete(server.id);
    });

    try {
      tcpServer.listen(server.port, '0.0.0.0', () => {
        this.appendLog(
          server.id,
          'TUNNEL',
          'Wake-on-Join',
          `Standby listener active on :${server.port} — player join automatically wakes server.`
        );
      });
      this.wakeListeners.set(server.id, tcpServer);
    } catch {
      // Ignore bind issues in restricted containers
    }
  }

  private stopWakeListener(serverId: string): void {
    const listener = this.wakeListeners.get(serverId);
    if (!listener) return;
    try {
      listener.close();
    } catch {
      // ignore
    }
    this.wakeListeners.delete(serverId);
  }

  public startServer(
    serverId: string,
    reason: 'start' | 'wake' | 'recovery' = 'start',
    pendingJoinPlayer?: string,
    actor: string = 'system'
  ): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    if (server.suspended) {
      throw new Error('Server is suspended and cannot be started until unsuspended by an administrator');
    }
    if (isServerTimeExpired(server)) {
      throw new Error('Server time limit has ended. An administrator must add more time before this server can start.');
    }

    this.stopWakeListener(serverId);

    if (server.status === 'online') {
      if (pendingJoinPlayer) {
        return this.joinServer(serverId, pendingJoinPlayer);
      }
      return this.enrichServer(server);
    }

    if (server.status === 'starting') {
      const existingSession = this.sessions.get(serverId);
      if (existingSession && pendingJoinPlayer) {
        existingSession.pendingJoinPlayer = pendingJoinPlayer;
      }
      return this.enrichServer(server);
    }

    this.cleanupSession(serverId);

    const updated = store.updateServer(serverId, {
      status: 'starting',
      onlinePlayers: 0,
      playerNames: [],
      lastPlayerActivityAt: new Date().toISOString(),
      lastOfflineAt: null,
      hibernatedAt: null,
      scheduledDeletionAt: null,
      startedAt: null,
    })!;

    this.broadcast({ type: 'server:update', serverId, payload: this.enrichServer(updated) });

    if (reason === 'wake') {
      this.appendLog(serverId, 'SYSTEM', store.getSettings().panelName, 'Waking server from hibernation...');
    } else if (reason === 'recovery') {
      this.appendLog(serverId, 'SYSTEM', 'CrashGuard', 'Automatic crash recovery initiating fresh boot...');
    }
    this.recordServerActivity(serverId, `Server Start (${reason})`, actor, `${updated.software} ${updated.version}`);

    this.appendLog(
      serverId,
      'SYSTEM',
      store.getSettings().panelName,
      `Preparing real ${updated.software} ${updated.version} (${updated.edition}) server on port ${updated.port}...`
    );

    const session: RuntimeSession = {
      serverId,
      mode: updated.edition === 'bedrock' ? 'native-bedrock' : 'native-java',
      pendingJoinPlayer: pendingJoinPlayer || null,
      cpuPercent: 0,
      ramUsedMb: 0,
      tps: 20.0,
      mspt: 0,
      netRxBps: 0,
      netTxBps: 0,
    };
    this.sessions.set(serverId, session);

    void this.prepareAndLaunchRealServer(updated, session);

    return this.enrichServer(store.getServerById(serverId)!);
  }

  private async prepareAndLaunchRealServer(server: ServerRecord, session: RuntimeSession): Promise<void> {
    try {
      const stoppingChild = this.stoppingChildren.get(server.id);
      if (stoppingChild && stoppingChild.exitCode === null && !stoppingChild.killed) {
        this.appendLog(server.id, 'SYSTEM', 'Daemon', 'Waiting for previous Minecraft process to finish saving and exit...');
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 13000);
          stoppingChild.once('exit', () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }

      const spec = await ensureServerRuntimeInstalled(server, (msg) => {
        this.appendLog(server.id, 'SYSTEM', 'Installer', msg);
      });

      const curr = store.getServerById(server.id);
      if (!curr || curr.status !== 'starting' || this.sessions.get(server.id) !== session || session.stopping) {
        return;
      }

      if (spec.javaBin) {
        this.javaAvailable = true;
        const requiredJava = getRequiredJavaMajor(curr.version);
        this.javaVersion = resolveInstalledJavaBinary(requiredJava)?.version || `OpenJDK ${requiredJava}`;
      }

      // Restore any missing base directories/files (e.g. if user wiped folder and uploaded custom jar)
      ensureWorkspaceBaseFiles(curr);

      const root = getServerRoot(server.id);
      fs.writeFileSync(
        path.join(root, 'eula.txt'),
        `#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\n#${new Date().toISOString()}\neula=true\n`,
        'utf8'
      );

      // Bind to all interfaces so localhost, LAN clients, and Playit can reach
      // the same Minecraft process. Do not bind server-ip to a tunnel address.
      writeServerPropertiesMap(curr, {
        'server-port': String(curr.port),
        'server-ip': '0.0.0.0',
      });

      if (curr.playit.enabled) {
        void this.startPlayitTunnel(curr, session);
      }

      this.appendLog(
        server.id,
        'SYSTEM',
        'Network',
        `Minecraft will listen on 0.0.0.0:${curr.port}. Join from this PC with localhost:${curr.port} or 127.0.0.1:${curr.port}.`
      );
      this.spawnRealMinecraftProcess(curr, spec, session);
    } catch (err) {
      const errMsg = (err as Error).message || 'Failed to prepare Minecraft server runtime';
      this.appendLog(server.id, 'ERROR', 'Daemon', errMsg);
      if (this.sessions.get(server.id) === session) {
        this.cleanupSession(server.id);
        const stopped = store.updateServer(server.id, {
          status: 'offline',
          onlinePlayers: 0,
          playerNames: [],
          startedAt: null,
          lastOfflineAt: new Date().toISOString(),
        });
        if (stopped) {
          this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(stopped) });
        }
      }
    }
  }


  private async startGeyserBridge(
    server: ServerRecord,
    session: RuntimeSession
  ): Promise<void> {
    if (session.mode !== 'native-java' || session.geyserProcess || session.geyserStarting) return;
    session.geyserStarting = true;

    try {
      const fs = await import('node:fs/promises');
      const geyserDir = path.join(getServerRoot(server.id), '.atlashost-geyser');
      const jarPath = path.join(geyserDir, 'Geyser-Standalone.jar');
      const configPath = path.join(geyserDir, 'config.yml');

      await fs.mkdir(geyserDir, { recursive: true });

      if (this.sessions.get(server.id) !== session) return;

      try {
        await fs.access(jarPath);
      } catch {
        this.appendLog(server.id, 'SYSTEM', 'Geyser', 'Downloading official Geyser Standalone...');
        const response = await fetch(
          'https://download.geysermc.org/v2/projects/geyser/versions/latest/builds/latest/downloads/standalone',
          { signal: AbortSignal.timeout(120000) }
        );
        if (!response.ok) throw new Error(`Geyser download failed: HTTP ${response.status}`);
        await fs.writeFile(jarPath, Buffer.from(await response.arrayBuffer()));
      }

      if (this.sessions.get(server.id) !== session) return;

      // First launch creates Geyser's default config.
      try {
        await fs.access(configPath);
      } catch {
        this.appendLog(server.id, 'SYSTEM', 'Geyser', 'Generating initial Geyser configuration...');
        const bootstrap = spawn('java', ['-jar', jarPath], {
          cwd: geyserDir,
          stdio: 'ignore',
          windowsHide: true,
        });

        let configReady = false;
        for (let i = 0; i < 150; i++) {
          if (this.sessions.get(server.id) !== session) break;
          try {
            await fs.access(configPath);
            configReady = true;
            break;
          } catch {
            await new Promise(resolve => setTimeout(resolve, 100));
          }
        }

        try { bootstrap.kill('SIGTERM'); } catch {}
        await new Promise(resolve => setTimeout(resolve, 700));

        if (!configReady) {
          throw new Error('Geyser did not generate config.yml. Check Java 21+ and Geyser startup logs.');
        }
      }

      if (this.sessions.get(server.id) !== session) return;

      // Keep Geyser on a separate port: current Geyser uses TCP and UDP.
      const bedrockPort = server.port <= 55535
        ? server.port + 10000
        : 19132 + ((Number.parseInt(server.id.replace(/\D/g, ''), 10) || 0) % 30000);

      let config = await fs.readFile(configPath, 'utf8');

      const updateSection = (
        source: string,
        section: string,
        updates: Record<string, string | number>
      ): string => {
        const lines = source.split(/\r?\n/);
        const start = lines.findIndex(line =>
          new RegExp(`^${section}:\\s*(?:#.*)?$`).test(line)
        );
        if (start < 0) throw new Error(`Geyser config is missing the ${section}: section.`);

        let end = start + 1;
        while (end < lines.length) {
          const line = lines[end];
          if (line.trim() === '' || /^\s/.test(line) || /^\s*#/.test(line)) {
            end++;
          } else {
            break;
          }
        }

        for (const [key, value] of Object.entries(updates)) {
          const keyPattern = new RegExp(`^(\\s*)${key}\\s*:`);
          const index = lines.findIndex((line, i) =>
            i > start && i < end && keyPattern.test(line)
          );

          if (index >= 0) {
            const indent = lines[index].match(/^(\s*)/)?.[1] || '  ';
            lines[index] = `${indent}${key}: ${value}`;
          } else {
            lines.splice(end, 0, `  ${key}: ${value}`);
            end++;
          }
        }

        return lines.join('\n');
      };

      config = updateSection(config, 'bedrock', { port: bedrockPort });
      config = updateSection(config, 'java', {
        address: '127.0.0.1',
        port: server.port,
      });
      await fs.writeFile(configPath, config, 'utf8');

      if (this.sessions.get(server.id) !== session) return;

      const geyser = spawn('java', ['-jar', jarPath], {
        cwd: geyserDir,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      session.geyserProcess = geyser;
      this.appendLog(
        server.id,
        'SYSTEM',
        'Geyser',
        `Starting Bedrock bridge on TCP/UDP :${bedrockPort} -> Java :${server.port}`
      );

      geyser.stdout.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString().split(/\r?\n/).filter(Boolean)) {
          this.appendLog(server.id, 'INFO', 'Geyser', line);
        }
      });

      geyser.stderr.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString().split(/\r?\n/).filter(Boolean)) {
          this.appendLog(server.id, 'WARN', 'Geyser', line);
        }
      });

      geyser.on('error', (error) => {
        this.appendLog(server.id, 'ERROR', 'Geyser', `Process error: ${error.message}`);
      });

      geyser.on('exit', (code) => {
        if (session.geyserProcess === geyser) session.geyserProcess = undefined;
        this.appendLog(server.id, code === 0 ? 'INFO' : 'WARN', 'Geyser', `Stopped (exit ${code}).`);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.appendLog(server.id, 'ERROR', 'Geyser', `Could not start Bedrock bridge: ${message}`);
    } finally {
      session.geyserStarting = false;
    }
  }

  private spawnRealMinecraftProcess(
    server: ServerRecord,
    spec: PreparedLaunchSpec,
    session: RuntimeSession
  ): void {
    const root = getServerRoot(server.id);
    let command: string;
    let args: string[];
    let env: NodeJS.ProcessEnv = { ...process.env };

    if (spec.launchKind === 'bedrock') {
      command = './bedrock_server';
      args = [];
      env = { ...env, LD_LIBRARY_PATH: root };
      this.appendLog(server.id, 'SYSTEM', 'Daemon', `Executing Bedrock Dedicated Server on UDP :${server.port}`);
    } else {
      const javaBin = spec.javaBin || 'java';
      const rawFlags = (server.javaArgs?.trim() || buildJvmFlags(server.jvmPreset, server.ramLimitMb))
        .split(/\s+/)
        .filter(Boolean);
      if (spec.launchKind === 'unix_args' && spec.unixArgsFile) {
        args = [...rawFlags, `@${spec.unixArgsFile}`, 'nogui'];
      } else {
        args = [...rawFlags, '-jar', spec.jarFile || 'server.jar', 'nogui'];
      }
      command = javaBin;
      this.appendLog(server.id, 'SYSTEM', 'Daemon', `Executing real JVM: ${path.basename(javaBin)} ${args.join(' ')}`);
    }

    const child = spawn(command, args, {
      cwd: root,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    session.childProcess = child;

    const handleOutputLine = (rawLine: string, defaultLevel: ConsoleLogLine['level']) => {
      const line = rawLine.trimEnd();
      if (!line.trim()) return;

      const level: ConsoleLogLine['level'] =
        /\bERROR\b|Exception|FATAL/i.test(line)
          ? 'ERROR'
          : /\bWARN\b/i.test(line)
            ? 'WARN'
            : defaultLevel;
      this.appendLog(server.id, level, server.software, line);

      const isJavaDone = line.includes('Done (') && line.includes(')! For help');
      const isBedrockDone = line.includes('Server started.');
      if (isJavaDone && session.mode === 'native-java') {
        void this.startGeyserBridge(server, session);
      }
      if (isJavaDone || isBedrockDone) {
        const current = store.getServerById(server.id);
        if (current && current.status !== 'online') {
          const online = store.updateServer(server.id, {
            status: 'online',
            startedAt: new Date().toISOString(),
            lastPlayerActivityAt: new Date().toISOString(),
            lastOfflineAt: null,
            hibernatedAt: null,
          });
          if (online) {
            this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(online) });
            this.emitUserNotification({
              userId: online.ownerId,
              type: 'server_online',
              title: `${online.name} is Online`,
              message: `${online.software} ${online.version} is live on port ${online.port}.`,
              serverId: online.id,
            });
          }
        }
        return;
      }

      const javaJoin = line.match(/:\s+([a-zA-Z0-9_]{1,16})(?:\[.*\])?\s+joined the game/);
      const bedrockJoin = line.match(/Player connected:\s+([^,\s]+)/);
      const joinedName = javaJoin?.[1] || bedrockJoin?.[1];
      if (joinedName) {
        const srv = store.getServerById(server.id);
        if (srv && !srv.playerNames.includes(joinedName)) {
          const nextNames = [...srv.playerNames, joinedName];
          const patch = this.appendPlayerHistory(srv, joinedName, crypto.randomUUID(), 'join', 'Joined Minecraft server');
          const updatedSrv = store.updateServer(server.id, {
            playerNames: nextNames,
            onlinePlayers: nextNames.length,
            lastPlayerActivityAt: new Date().toISOString(),
            ...patch,
          })!;
          this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(updatedSrv) });
        }
        return;
      }

      const javaLeave = line.match(/:\s+([a-zA-Z0-9_]{1,16})\s+left the game/);
      const bedrockLeave = line.match(/Player disconnected:\s+([^,\s]+)/);
      const leftName = javaLeave?.[1] || bedrockLeave?.[1];
      if (leftName) {
        const srv = store.getServerById(server.id);
        if (srv) {
          const nextNames = srv.playerNames.filter((p) => p !== leftName);
          const patch = this.appendPlayerHistory(srv, leftName, crypto.randomUUID(), 'leave', 'Left Minecraft server');
          const updatedSrv = store.updateServer(server.id, {
            playerNames: nextNames,
            onlinePlayers: nextNames.length,
            lastPlayerActivityAt: new Date().toISOString(),
            ...patch,
          })!;
          this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(updatedSrv) });
        }
      }
    };

    let stdoutBuf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) handleOutputLine(line, 'INFO');
    });

    let stderrBuf = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() ?? '';
      for (const line of lines) handleOutputLine(line, 'WARN');
    });

    child.on('error', (err) => {
      if (this.stoppingChildren.get(server.id) === child) {
        this.stoppingChildren.delete(server.id);
      }
      this.appendLog(server.id, 'ERROR', 'Daemon', `Process spawn error: ${err.message}`);
      const isCurrentSession = this.sessions.get(server.id) === session;
      if (!isCurrentSession || session.stopping) {
        return;
      }
      this.cleanupSession(server.id);
      const stopped = store.updateServer(server.id, {
        status: 'crashed',
        onlinePlayers: 0,
        playerNames: [],
        startedAt: null,
        lastOfflineAt: new Date().toISOString(),
      });
      if (stopped) {
        this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(stopped) });
      }
    });

    child.on('exit', (code, signal) => {
      if (this.stoppingChildren.get(server.id) === child) {
        this.stoppingChildren.delete(server.id);
      }
      if (stdoutBuf.trim()) handleOutputLine(stdoutBuf, 'INFO');
      if (stderrBuf.trim()) handleOutputLine(stderrBuf, 'WARN');
      const wasStopping = Boolean(session.stopping);
      const isCurrentSession = this.sessions.get(server.id) === session;
      this.appendLog(
        server.id,
        code && code !== 0 && !wasStopping ? 'CRASH' : 'SYSTEM',
        'Daemon',
        `Minecraft process exited (code=${code ?? 'null'}, signal=${signal ?? 'none'})`
      );
      if (!isCurrentSession) {
        return;
      }
      this.cleanupSession(server.id);
      const curr = store.getServerById(server.id);
      if (curr && curr.status !== 'hibernating' && curr.status !== 'offline') {
        if (code && code !== 0 && !wasStopping) {
          this.triggerCrash(server.id, `Minecraft process exited unexpectedly with code ${code}`);
        } else {
          const stopped = store.updateServer(server.id, {
            status: 'offline',
            onlinePlayers: 0,
            playerNames: [],
            startedAt: null,
            lastOfflineAt: new Date().toISOString(),
          })!;
          this.broadcast({ type: 'server:update', serverId: server.id, payload: this.enrichServer(stopped) });
        }
      }
    });
  }

  public stopServer(
    serverId: string,
    hibernate: boolean = false,
    forceKill: boolean = false,
    actor: string = 'system'
  ): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');

    this.stopWakeListener(serverId);

    const session = this.sessions.get(serverId);
    if (session) {
      session.stopping = true;
    }
    if (session?.childProcess && !session.childProcess.killed && session.childProcess.exitCode === null) {
      const child = session.childProcess;
      this.stoppingChildren.set(serverId, child);
      child.once('exit', () => {
        if (this.stoppingChildren.get(serverId) === child) {
          this.stoppingChildren.delete(serverId);
        }
      });
      try {
        if (forceKill) {
          child.kill('SIGKILL');
        } else {
          if (server.edition === 'bedrock') {
            child.stdin.write('stop\n');
          } else {
            child.stdin.write('save-all\nstop\n');
          }
          setTimeout(() => {
            if (!child.killed && child.exitCode === null) {
              try {
                child.kill('SIGTERM');
              } catch {
                // ignore
              }
            }
          }, 12000);
        }
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }

    this.cleanupSession(serverId);

    const settings = store.getSettings();
    const hours = settings.hibernationHours || 6;
    this.appendLog(
      serverId,
      forceKill ? 'WARN' : hibernate ? 'SYSTEM' : 'INFO',
      forceKill ? 'ProcessKill' : hibernate ? `${settings.panelName} Watchdog` : server.software,
      forceKill
        ? 'Force-killed server process immediately (SIGKILL). Unsaved chunks may be rolled back.'
        : hibernate
          ? `Saving chunks... Server entered Hibernation after ${hours}h idle.`
          : 'Saving chunks for level "world"... Stopping Minecraft server.'
    );

    const nowIso = new Date().toISOString();
    const updated = store.updateServer(serverId, {
      status: hibernate ? 'hibernating' : 'offline',
      onlinePlayers: 0,
      playerNames: [],
      hibernatedAt: hibernate ? nowIso : null,
      lastOfflineAt: hibernate ? server.lastOfflineAt : nowIso,
      startedAt: null,
    })!;

    this.recordServerActivity(
      serverId,
      forceKill ? 'Force Kill' : hibernate ? 'Auto-Hibernated' : 'Server Stopped',
      actor,
      forceKill ? 'SIGKILL issued' : hibernate ? 'Idle threshold reached' : 'Clean shutdown'
    );

    if (!hibernate) {
      this.emitUserNotification({
        userId: updated.ownerId,
        type: 'server_offline',
        title: `${updated.name} Stopped`,
        message: forceKill ? 'Server process was forcefully terminated.' : 'Server shut down cleanly.',
        serverId: updated.id,
      });
    }

    if (hibernate && settings.wakeOnJoinEnabled && !updated.suspended) {
      this.startWakeListener(updated);
    }

    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public restartServer(serverId: string, actor: string = 'system'): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    if (isServerTimeExpired(server)) {
      if (server.status === 'online' || server.status === 'starting') {
        this.stopServer(serverId, false, false, 'TimeLimit');
      }
      throw new Error('Server time limit has ended. An administrator must add more time before this server can start.');
    }
    this.stopServer(serverId, false, false, actor);
    return this.startServer(serverId, 'start', undefined, actor);
  }

  public triggerCrash(serverId: string, reason: string = 'Unhandled tick exception'): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    this.stopWakeListener(serverId);
    this.cleanupSession(serverId);

    const nowIso = new Date().toISOString();
    const nextCrashCount = (server.crashCount || 0) + 1;
    this.appendLog(
      serverId,
      'CRASH',
      'CrashWatchdog',
      `FATAL EXCEPTION: ${reason}. Thread dump written to crash-reports/crash-${Date.now()}.txt`
    );

    const updated = store.updateServer(serverId, {
      status: 'crashed',
      onlinePlayers: 0,
      playerNames: [],
      startedAt: null,
      lastOfflineAt: nowIso,
      crashCount: nextCrashCount,
      lastCrashAt: nowIso,
    })!;

    this.recordServerActivity(serverId, 'Server Crashed', 'Watchdog', reason);
    this.emitUserNotification({
      userId: updated.ownerId,
      type: 'server_crash',
      title: `${updated.name} Crashed`,
      message: `Crash detected: ${reason}.`,
      serverId: updated.id,
    });

    const owner = store.findUserById(updated.ownerId);
    if (owner) {
      this.sendSystemEmail({
        to: owner.email,
        subject: `Crash Alert: ${updated.name}`,
        template: 'server_crash',
        previewBody: `Your server "${updated.name}" (${updated.software} ${updated.version}) crashed: ${reason}.`,
      });
    }

    const settings = store.getSettings();
    if (settings.autoCrashRecovery && updated.autoRestartEnabled && !updated.suspended && !isServerTimeExpired(updated)) {
      this.appendLog(serverId, 'SYSTEM', 'CrashGuard', 'Auto crash recovery scheduled in 3 seconds...');
      setTimeout(() => {
        const check = store.getServerById(serverId);
        if (check && check.status === 'crashed' && !check.suspended && !isServerTimeExpired(check)) {
          this.startServer(serverId, 'recovery', undefined, 'CrashGuard');
        }
      }, 3000);
    }

    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public switchServerSoftware(
    serverId: string,
    edition: MinecraftEdition,
    software: ServerSoftware,
    version: string,
    actor: string,
    isRollback: boolean = false
  ): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const catalogItem = store.getSoftwareCatalog().find((c) => c.software === software);
    const buildNumber = catalogItem?.buildNumber || 'latest';

    if (server.status === 'online' || server.status === 'starting') {
      this.stopServer(serverId, false, false, actor);
    }

    applySoftwareSwitch(server, edition, software, version);
    const entry = {
      id: crypto.randomUUID(),
      edition,
      software,
      version,
      buildNumber,
      actor,
      installedAt: new Date().toISOString(),
    };
    const updated = store.updateServer(serverId, {
      edition,
      software,
      version,
      softwareHistory: [entry, ...(server.softwareHistory || [])].slice(0, 50),
    })!;

    this.appendLog(
      serverId,
      'SYSTEM',
      'Software',
      `${isRollback ? 'Rolled back' : 'Installed'} ${software} ${version} (${edition}, ${buildNumber})`
    );
    this.recordServerActivity(
      serverId,
      isRollback ? 'Software Rollback' : 'Software Updated',
      actor,
      `${software} ${version} (${edition})`
    );

    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  private appendPlayerHistory(
    server: ServerRecord,
    playerName: string,
    uuid: string,
    action: ServerRecord['playerHistory'][number]['action'],
    details: string
  ) {
    const nextKnown = server.knownPlayers.some((p) => p.name.toLowerCase() === playerName.toLowerCase())
      ? server.knownPlayers
      : [...server.knownPlayers, { uuid, name: playerName, addedAt: new Date().toISOString() }].slice(-200);

    const historyEntry = {
      id: crypto.randomUUID(),
      playerName,
      uuid,
      action,
      details,
      timestamp: new Date().toISOString(),
    };

    return {
      knownPlayers: nextKnown,
      playerHistory: [historyEntry, ...(server.playerHistory || [])].slice(0, 150),
    };
  }

  public joinServer(serverId: string, playerName: string): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    if (server.suspended) throw new Error('Server is suspended');
    if (isServerTimeExpired(server)) {
      throw new Error('Server time limit has ended. An administrator must add more time to start.');
    }

    const cleanName = playerName.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'Player';
    const bans = readBannedPlayers(serverId);
    if (bans.some((b) => b.name.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error(`Player "${cleanName}" is banned from this server`);
    }

    const props = readServerPropertiesMap(serverId);
    if (props['white-list'] === 'true') {
      const wl = readWhitelist(serverId);
      if (!wl.some((w) => w.name.toLowerCase() === cleanName.toLowerCase())) {
        throw new Error(`Player "${cleanName}" is not whitelisted`);
      }
    }

    if (server.status === 'hibernating' || server.status === 'offline' || server.status === 'starting') {
      this.appendLog(serverId, 'SYSTEM', 'Join', `${cleanName} connected (${server.status}) — booting server...`);
      return this.startServer(serverId, server.status === 'hibernating' ? 'wake' : 'start', cleanName);
    }

    if (server.playerNames.length >= server.maxPlayers) {
      throw new Error(`Server is full (${server.maxPlayers} max players)`);
    }

    const nextNames = server.playerNames.includes(cleanName)
      ? server.playerNames
      : [...server.playerNames, cleanName];
    const existing = server.knownPlayers.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    const uuid = existing?.uuid || crypto.randomUUID();
    const playerPatch = this.appendPlayerHistory(server, cleanName, uuid, 'join', 'Connected to server');

    const updated = store.updateServer(serverId, {
      playerNames: nextNames,
      onlinePlayers: nextNames.length,
      lastPlayerActivityAt: new Date().toISOString(),
      ...playerPatch,
    })!;
    this.appendLog(serverId, 'INFO', server.software, `${cleanName} joined the game`);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public leaveServer(serverId: string, playerName?: string): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    if (server.status !== 'online') return this.enrichServer(server);
    const target = playerName?.trim() || server.playerNames[server.playerNames.length - 1];
    if (!target) return this.enrichServer(server);

    const nextNames = server.playerNames.filter((p) => p !== target);
    const existing = server.knownPlayers.find((p) => p.name.toLowerCase() === target.toLowerCase());
    const uuid = existing?.uuid || crypto.randomUUID();
    const playerPatch = this.appendPlayerHistory(server, target, uuid, 'leave', 'Disconnected');

    const updated = store.updateServer(serverId, {
      playerNames: nextNames,
      onlinePlayers: nextNames.length,
      lastPlayerActivityAt: new Date().toISOString(),
      ...playerPatch,
    })!;
    this.appendLog(serverId, 'INFO', server.software, `${target} left the game`);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public kickPlayer(serverId: string, playerName: string, reason: string = 'Kicked by operator', actor: string = 'admin'): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const cleanName = playerName.trim();
    const session = this.sessions.get(serverId);
    if (session?.childProcess && server.status === 'online') {
      session.childProcess.stdin.write(`kick ${cleanName} ${reason}\n`);
    }
    const nextNames = server.playerNames.filter((p) => p.toLowerCase() !== cleanName.toLowerCase());
    const existing = server.knownPlayers.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    const uuid = existing?.uuid || crypto.randomUUID();
    const playerPatch = this.appendPlayerHistory(server, cleanName, uuid, 'kick', `${actor}: ${reason}`);
    const updated = store.updateServer(serverId, {
      playerNames: nextNames,
      onlinePlayers: nextNames.length,
      ...playerPatch,
    })!;
    this.appendLog(serverId, 'WARN', 'Moderation', `Kicked ${cleanName}: ${reason}`);
    this.recordServerActivity(serverId, 'Kick Player', actor, `${cleanName} (${reason})`);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public banPlayer(serverId: string, playerName: string, reason: string = 'Banned by administrator', actor: string = 'admin'): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const cleanName = playerName.trim();
    const session = this.sessions.get(serverId);
    if (session?.childProcess && server.status === 'online') {
      session.childProcess.stdin.write(`ban ${cleanName} ${reason}\n`);
    }
    const existing = server.knownPlayers.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    const uuid = existing?.uuid || crypto.randomUUID();

    const bans = readBannedPlayers(serverId);
    if (!bans.some((b) => b.name.toLowerCase() === cleanName.toLowerCase())) {
      bans.push({ uuid, name: cleanName, reason, bannedBy: actor, addedAt: new Date().toISOString() });
      writeBannedPlayers(serverId, bans, server.diskLimitMb);
    }
    const nextNames = server.playerNames.filter((p) => p.toLowerCase() !== cleanName.toLowerCase());
    const playerPatch = this.appendPlayerHistory(server, cleanName, uuid, 'ban', `${actor}: ${reason}`);
    const updated = store.updateServer(serverId, {
      playerNames: nextNames,
      onlinePlayers: nextNames.length,
      bannedPlayers: bans,
      ...playerPatch,
    })!;
    this.appendLog(serverId, 'WARN', 'Moderation', `Banned ${cleanName}: ${reason}`);
    this.recordServerActivity(serverId, 'Ban Player', actor, `${cleanName} (${reason})`);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public unbanPlayer(serverId: string, playerName: string, actor: string = 'admin'): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const cleanName = playerName.trim();
    const session = this.sessions.get(serverId);
    if (session?.childProcess && server.status === 'online') {
      session.childProcess.stdin.write(`pardon ${cleanName}\n`);
    }
    const bans = readBannedPlayers(serverId).filter((b) => b.name.toLowerCase() !== cleanName.toLowerCase());
    writeBannedPlayers(serverId, bans, server.diskLimitMb);
    const uuid = crypto.randomUUID();
    const playerPatch = this.appendPlayerHistory(server, cleanName, uuid, 'unban', `Unbanned by ${actor}`);
    const updated = store.updateServer(serverId, { bannedPlayers: bans, ...playerPatch })!;
    this.appendLog(serverId, 'INFO', 'Moderation', `Unbanned ${cleanName}`);
    this.recordServerActivity(serverId, 'Unban Player', actor, cleanName);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public setWhitelistPlayer(serverId: string, playerName: string, add: boolean, actor: string = 'admin'): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const cleanName = playerName.trim();
    const session = this.sessions.get(serverId);
    if (session?.childProcess && server.status === 'online') {
      session.childProcess.stdin.write(`whitelist ${add ? 'add' : 'remove'} ${cleanName}\n`);
    }
    let wl = readWhitelist(serverId);
    const existing = server.knownPlayers.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    const uuid = existing?.uuid || crypto.randomUUID();
    if (add) {
      if (!wl.some((w) => w.name.toLowerCase() === cleanName.toLowerCase())) {
        wl.push({ uuid, name: cleanName, addedAt: new Date().toISOString() });
      }
    } else {
      wl = wl.filter((w) => w.name.toLowerCase() !== cleanName.toLowerCase());
    }
    writeWhitelist(serverId, wl, server.diskLimitMb);
    const playerPatch = this.appendPlayerHistory(
      server,
      cleanName,
      uuid,
      add ? 'whitelist_add' : 'whitelist_remove',
      `By ${actor}`
    );
    const updated = store.updateServer(serverId, playerPatch)!;
    this.appendLog(serverId, 'INFO', 'Whitelist', `${add ? 'Added' : 'Removed'} ${cleanName}`);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public setOpPlayer(serverId: string, playerName: string, grant: boolean, actor: string = 'admin'): ServerWithMetrics {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const cleanName = playerName.trim();
    const session = this.sessions.get(serverId);
    if (session?.childProcess && server.status === 'online') {
      session.childProcess.stdin.write(`${grant ? 'op' : 'deop'} ${cleanName}\n`);
    }
    let ops = readOps(serverId);
    const existing = server.knownPlayers.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    const uuid = existing?.uuid || crypto.randomUUID();
    if (grant) {
      if (!ops.some((o) => o.name.toLowerCase() === cleanName.toLowerCase())) {
        ops.push({ uuid, name: cleanName, level: 4, addedAt: new Date().toISOString() });
      }
    } else {
      ops = ops.filter((o) => o.name.toLowerCase() !== cleanName.toLowerCase());
    }
    writeOps(serverId, ops, server.diskLimitMb);
    const playerPatch = this.appendPlayerHistory(
      server,
      cleanName,
      uuid,
      grant ? 'op' : 'deop',
      `By ${actor}`
    );
    const updated = store.updateServer(serverId, playerPatch)!;
    this.appendLog(serverId, 'INFO', 'Permissions', `${grant ? 'Granted OP to' : 'Revoked OP from'} ${cleanName}`);
    const enriched = this.enrichServer(updated);
    this.broadcast({ type: 'server:update', serverId, payload: enriched });
    return enriched;
  }

  public deleteServerCompletely(serverId: string, reason: string = 'deleted'): void {
    const server = store.getServerById(serverId);
    if (!server) return;

    this.stopWakeListener(serverId);
    const session = this.sessions.get(serverId);
    if (session?.childProcess) {
      try {
        session.childProcess.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    this.cleanupSession(serverId);
    this.logs.delete(serverId);
    deleteServerWorkspace(serverId);
    store.deleteServer(serverId);
    store.addDeletionRecord(server.name, server.ownerUsername, reason);

    this.broadcast({
      type: 'server:deleted',
      serverId,
      payload: { serverId, reason },
    });
  }

  public resetPanel(mode: 'servers' | 'everything', keepUserId?: string): void {
    for (const srv of [...store.getServers()]) {
      this.stopWakeListener(srv.id);
      const session = this.sessions.get(srv.id);
      if (session?.childProcess) {
        try {
          session.childProcess.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      this.cleanupSession(srv.id);
      deleteServerWorkspace(srv.id);
    }

    if (fs.existsSync(SERVERS_ROOT)) {
      for (const entry of fs.readdirSync(SERVERS_ROOT)) {
        fs.rmSync(path.join(SERVERS_ROOT, entry), { recursive: true, force: true });
      }
    }

    this.logs.clear();
    store.resetPanel(mode, keepUserId);

    this.broadcast({ type: 'server:deleted', payload: { reason: 'panel-reset' } });
    this.broadcast({ type: 'settings:update', payload: store.getSettings() });
    this.broadcast({ type: 'node:update', payload: this.getAdminSnapshot() });
  }

  public sendCommand(serverId: string, rawCommand: string): void {
    const server = store.getServerById(serverId);
    if (!server) throw new Error('Server not found');
    const cmd = rawCommand.trim();
    if (!cmd) return;

    if (server.status !== 'online' && server.status !== 'starting') {
      throw new Error('Server must be online to execute console commands');
    }

    this.appendLog(serverId, 'SYSTEM', 'Console', `> ${cmd}`);

    const session = this.sessions.get(serverId);
    if (session?.childProcess && session.childProcess.stdin.writable) {
      session.childProcess.stdin.write(`${cmd}\n`);
      return;
    }

    throw new Error('Minecraft server process is still initializing — wait for JVM/server startup to attach stdin');
  }

  private sampleProcessMetrics(pid: number, session: RuntimeSession, ramLimitMb: number): void {
    try {
      const statusText = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const rssMatch = statusText.match(/VmRSS:\s+(\d+)\s+kB/);
      if (rssMatch) {
        session.ramUsedMb = Math.min(ramLimitMb, Math.round(Number(rssMatch[1]) / 1024));
      }
      const statText = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const rparen = statText.lastIndexOf(')');
      if (rparen !== -1) {
        const fields = statText.slice(rparen + 2).trim().split(/\s+/);
        const utime = Number(fields[11]) || 0;
        const stime = Number(fields[12]) || 0;
        const totalJiffies = utime + stime;
        const now = Date.now();
        if (session.lastProcJiffies !== undefined && session.lastSampleTimeMs !== undefined) {
          const dtSec = Math.max(0.1, (now - session.lastSampleTimeMs) / 1000);
          const dj = Math.max(0, totalJiffies - session.lastProcJiffies);
          // Linux USER_HZ is typically 100 ticks/sec
          const cpuPct = (dj / 100 / dtSec) * 100;
          session.cpuPercent = Number(Math.min(100, cpuPct).toFixed(1));
        }
        session.lastProcJiffies = totalJiffies;
        session.lastSampleTimeMs = now;
      }
    } catch {
      // Process may have exited
    }
  }

  private cleanupSession(serverId: string): void {
    const existing = this.sessions.get(serverId);
    if (!existing) return;
    if (existing.bootTimer) clearTimeout(existing.bootTimer);
    if (existing.tickTimer) clearInterval(existing.tickTimer);
    if (existing.crashRecoveryTimer) clearTimeout(existing.crashRecoveryTimer);
    if (existing.stopForceTimer) clearTimeout(existing.stopForceTimer);
    if (existing.geyserProcess) {
      try { existing.geyserProcess.kill('SIGTERM'); } catch {}
    }
    this.stopPlayitTunnel(serverId);
    this.sessions.delete(serverId);
  }

  private runAutomationPolicies(): void {
    const now = Date.now();
    const settings = store.getSettings();
    this.lastPolicySweepAt = new Date(now).toISOString();
    this.lastBackupSweepAt = new Date(now).toISOString();
    if (settings.autoUpdateCatalog && now - this.lastCatalogFetchMs > 6 * 60 * 60 * 1000) {
      this.lastCatalogFetchMs = now;
      void this.syncSoftwareCatalog();
    }

    const intervalMsMap: Record<ServerRecord['autoBackupSchedule'], number> = {
      off: 0,
      '6h': 6 * 60 * 60 * 1000,
      daily: 24 * 60 * 60 * 1000,
      weekly: 7 * 24 * 60 * 60 * 1000,
    };

    for (const server of [...store.getServers()]) {
      // 1. Scheduled auto-backups
      const bInterval = intervalMsMap[server.autoBackupSchedule || 'off'];
      if (bInterval > 0) {
        const lastRun = this.lastAutoBackupRun.get(server.id) || new Date(server.createdAt).getTime();
        if (now - lastRun >= bInterval) {
          this.lastAutoBackupRun.set(server.id, now);
          try {
            const bk = createBackup(server, {
              label: `auto-${server.autoBackupSchedule}`,
              scope: 'full',
              isAuto: true,
            });
            this.appendLog(server.id, 'SYSTEM', 'AutoBackup', `Scheduled backup created: ${bk.fileName}`);
            this.emitUserNotification({
              userId: server.ownerId,
              type: 'backup_completed',
              title: `Auto-Backup Completed (${server.name})`,
              message: `Scheduled ${server.autoBackupSchedule} backup (${bk.sizeMb} MB) verified.`,
              serverId: server.id,
            });
          } catch (err) {
            this.emitUserNotification({
              userId: server.ownerId,
              type: 'backup_failed',
              title: `Auto-Backup Failed (${server.name})`,
              message: (err as Error).message,
              serverId: server.id,
            });
          }
        }
      }

      // 2. 7-Day Offline Inactivity Policy (preserve time-limit expired servers without data loss)
      if (
        false && settings.offlinePolicyEnabled &&
        !server.excludeFromInactivity &&
        !isServerTimeExpired(server, now) &&
        server.status === 'offline' &&
        server.lastOfflineAt
      ) {
        const offlineDaysMs = (settings.offlinePolicyDays || 7) * 24 * 60 * 60 * 1000;
        const graceMs = (settings.deletionGraceHours || 48) * 60 * 60 * 1000;
        const offlineElapsed = now - new Date(server.lastOfflineAt || 0).getTime();

        if (!server.scheduledDeletionAt && offlineElapsed >= offlineDaysMs) {
          const deleteAt = new Date(now + graceMs).toISOString();
          if (settings.autoFinalBackupBeforeDelete) {
            try {
              createBackup(server, { label: 'final-inactivity-backup', scope: 'full', isAuto: true });
            } catch {
              // ignore if quota full
            }
          }
          store.updateServer(server.id, {
            suspended: true,
            status: 'suspended',
            scheduledDeletionAt: deleteAt,
          });
          this.emitUserNotification({
            userId: server.ownerId,
            type: 'deletion_warning',
            title: `Inactivity Suspension: ${server.name}`,
            message: `Offline for ${settings.offlinePolicyDays} days. Scheduled for deletion on ${new Date(deleteAt).toLocaleString()}.`,
            serverId: server.id,
          });
          const ownerEmail = String(store.findUserById(server.ownerId)?.email || '');
          if (ownerEmail.length > 0) {
            this.sendSystemEmail({
              to: ownerEmail,
              subject: `Action Required: ${server.name} Scheduled for Deletion`,
              template: 'inactivity_warning',
              previewBody: `Your server "${server.name}" has been offline for ${settings.offlinePolicyDays} days and will be deleted after ${settings.deletionGraceHours}h unless restored.`,
            });
          }
        }
      }

      if (false && server.scheduledDeletionAt && now >= new Date(server.scheduledDeletionAt || 0).getTime()) {
        this.deleteServerCompletely(
          server.id,
          `Auto-deleted under ${settings.offlinePolicyDays}-day offline policy`
        );
      }
    }
  }

  private updateTelemetryAndWatchdog(): void {
    this.computeHostCpuPercent();
    const now = Date.now();
    const nextNet = this.readHostNetworkBytes();
    const netDtSec = Math.max(0.5, (now - this.lastNetSampleMs) / 1000);
    const rxBps = Math.max(0, Math.round((nextNet.rxBytes - this.lastNetSample.rxBytes) / netDtSec));
    const txBps = Math.max(0, Math.round((nextNet.txBytes - this.lastNetSample.txBytes) / netDtSec));
    this.lastNetSample = nextNet;
    this.lastNetSampleMs = now;

    const thresholdMs = this.getHibernationThresholdMs();
    const deleteThresholdMs = this.getHibernationDeleteThresholdMs();

    for (const server of [...store.getServers()]) {
      if (isServerTimeExpired(server, now)) {
        this.stopWakeListener(server.id);

        if (server.status === 'online' || server.status === 'starting') {
          this.appendLog(
            server.id,
            'SYSTEM',
            'TimeLimit',
            'Server time limit ended. Saving all world and file data cleanly (zero data loss)...'
          );
          this.stopServer(server.id, false, false, 'TimeLimit');
          this.recordServerActivity(
            server.id,
            'Time Limit Ended',
            'TimeLimit',
            'Automatically stopped with full data preservation. Waiting for admin time renewal.'
          );
        } else if (server.status === 'hibernating') {
          const updated = store.updateServer(server.id, {
            status: 'offline',
            hibernatedAt: null,
            lastOfflineAt: new Date(now).toISOString(),
          });
          if (updated) {
            this.broadcast({
              type: 'server:update',
              serverId: server.id,
              payload: this.enrichServer(updated),
            });
          }
        }

        if (!server.timeLimitExpiredNotified) {
          const updatedFlag = store.updateServer(server.id, { timeLimitExpiredNotified: true });
          this.emitUserNotification({
            userId: server.ownerId,
            type: 'time_limit_expired',
            title: `Time Limit Ended: ${server.name}`,
            message: `Your server "${server.name}" has reached its active time limit and was safely stopped with all worlds and files preserved. An administrator must add time before it can start again.`,
            serverId: server.id,
          });
          if (updatedFlag) {
            this.broadcast({
              type: 'server:update',
              serverId: server.id,
              payload: this.enrichServer(updatedFlag),
            });
          }
        }
        continue;
      }

      if (server.status === 'online' || server.status === 'starting') {
        const session = this.sessions.get(server.id);
        if (session?.childProcess?.pid) {
          this.sampleProcessMetrics(session.childProcess.pid, session, server.ramLimitMb);
          session.netRxBps = rxBps;
          session.netTxBps = txBps;
          session.tps = 20.0;
          session.mspt = Number(Math.max(1.0, (session.cpuPercent / 100) * 50).toFixed(1));
        }

        if (server.status === 'online' && server.onlinePlayers === 0) {
          const idleMs = now - new Date(server.lastPlayerActivityAt).getTime();
          if (false && idleMs >= thresholdMs) {
            this.stopServer(server.id, true, false, 'Watchdog');
            continue;
          }
        }

        this.broadcast({
          type: 'server:update',
          serverId: server.id,
          payload: this.enrichServer(server),
        });
      } else if (server.status === 'hibernating') {
        const hibStart = server.hibernatedAt || server.lastPlayerActivityAt || server.createdAt;
        const hibElapsed = now - new Date(hibStart).getTime();
        if (false && hibElapsed >= deleteThresholdMs) {
          this.deleteServerCompletely(
            server.id,
            `Auto-deleted after ${store.getSettings().hibernationDeleteHours || 48}h in hibernation`
          );
          continue;
        }
        this.broadcast({
          type: 'server:update',
          serverId: server.id,
          payload: this.enrichServer(server),
        });
      }
    }

    this.broadcast({
      type: 'node:update',
      payload: this.getAdminSnapshot(),
    });
  }
}

export const runtime = new RuntimeManager();
