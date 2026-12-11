import { execFileSync, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  BackupEntry,
  BanEntry,
  FileEntry,
  JvmPreset,
  MinecraftEdition,
  PlayerIdentity,
  PlayerOpEntry,
  PluginEntry,
  ServerRecord,
  ServerSoftware,
  WorldEntry,
} from '../shared/types.ts';
import { resolveConfinedPath } from './security.ts';
import { SERVERS_ROOT, store } from './store.ts';
import { collectDirectoryZipEntries, createZipBuffer, extractZipBuffer } from './zip.ts';

export function getServerRoot(serverId: string): string {
  return resolveConfinedPath(SERVERS_ROOT, serverId);
}

export function isModLoaderSoftware(software: ServerSoftware): boolean {
  return software === 'Forge' || software === 'Fabric' || software === 'NeoForge' || software === 'Quilt';
}

export function getPluginOrModFolder(software: ServerSoftware): 'mods' | 'plugins' {
  return isModLoaderSoftware(software) ? 'mods' : 'plugins';
}

export function buildJvmFlags(preset: JvmPreset, ramMb: number): string {
  const heapMb = Math.max(1024, ramMb - 512);
  if (preset === 'zgc') {
    return [
      '-Xms512M',
      `-Xmx${heapMb}M`,
      '-XX:+UseZGC',
      '-Dusing.aikars.flags=https://mcflags.emc.gs',
    ].join(' ');
  }
  if (preset === 'balanced') {
    return [
      '-Xms512M',
      `-Xmx${heapMb}M`,
      '-XX:+UseG1GC',
      '-XX:MaxGCPauseMillis=100',
    ].join(' ');
  }
  return [
    '-Xms512M',
    `-Xmx${heapMb}M`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=30',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1HeapRegionSize=8M',
    '-XX:G1ReservePercent=20',
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    '-XX:InitiatingHeapOccupancyPercent=15',
    '-Dusing.aikars.flags=https://mcflags.emc.gs',
  ].join(' ');
}

export function buildDefaultProperties(server: ServerRecord): Record<string, string> {
  const panelName = store.getSettings().panelName || 'ATLAS HOST';
  if (server.edition === 'bedrock' || server.software === 'Bedrock') {
    return {
      'server-name': server.name,
      gamemode: 'survival',
      difficulty: 'normal',
      'allow-cheats': 'false',
      'max-players': String(server.maxPlayers),
      'online-mode': 'true',
      'white-list': 'false',
      'server-port': String(server.port),
      'server-portv6': String(server.port + 1),
      'view-distance': '32',
      'tick-distance': '4',
      'player-idle-timeout': '30',
      'max-threads': String(Math.max(2, server.cpuCores * 2)),
      'level-name': 'Bedrock level',
      'level-seed': '',
      'default-player-permission-level': 'member',
      'texturepack-required': 'false',
      'content-log-file-enabled': 'true',
      motd: `${server.name} | ${panelName} (Bedrock ${server.version})`,
    };
  }
  return {
    'server-port': String(server.port),
    'server-ip': '0.0.0.0',
    motd: `\\u00A7b${server.name} \\u00A77| \\u00A7f${panelName} (${server.software} ${server.version})`,
    gamemode: 'survival',
    difficulty: 'normal',
    'max-players': String(server.maxPlayers),
    pvp: 'true',
    'online-mode': 'true',
    'white-list': 'false',
    'enforce-whitelist': 'false',
    'view-distance': '8',
    'simulation-distance': '6',
    'level-name': 'world',
    'level-seed': '',
    'level-type': 'minecraft:normal',
    'spawn-protection': '16',
    'allow-nether': 'true',
    'allow-end': 'true',
    'allow-flight': 'false',
    'enable-command-block': 'false',
    'resource-pack': '',
    'resource-pack-sha1': '',
    'require-resource-pack': 'false',
    'network-compression-threshold': '256',
    'sync-chunk-writes': 'true',
    'max-tick-time': '60000',
    'enable-status': 'true',
    hardcore: 'false',
  };
}

export function serializeProperties(props: Record<string, string>, headerComment?: string): string {
  const panelName = store.getSettings().panelName || 'ATLAS HOST';
  const lines: string[] = [
    headerComment || '#Minecraft server properties',
    `#Managed by ${panelName} (${new Date().toISOString()})`,
  ];
  for (const [k, v] of Object.entries(props)) {
    lines.push(`${k}=${v}`);
  }
  return lines.join('\n') + '\n';
}

export function parsePropertiesText(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (key) {
      result[key] = val;
    }
  }
  return result;
}

export function buildPlayitToml(server: ServerRecord): string {
  const panelName = store.getSettings().panelName || 'ATLAS HOST';
  return [
    `# playit.gg Tunnel Configuration (${panelName})`,
    `# Public Endpoint: ${server.playit.publicAddress || '(not configured)'}`,
    `# Custom Bind IP : ${server.playit.customIp || '127.0.0.1'}`,
    '',
    '# Agent authentication is managed by the Playit agent.',
    '',
    '[[tunnels]]',
    `name = "${server.name.replace(/"/g, '')}"`,
    `tunnel_id = "${server.playit.tunnelId || ''}"`,
    `tunnel_type = "${server.edition === 'bedrock' ? 'minecraft-bedrock' : 'minecraft-java'}"`,
    `port_type = "${server.playit.protocol}"`,
    `local_ip = "${server.playit.customIp || '127.0.0.1'}"`,
    `local_port = ${server.port}`,
    `enabled = ${server.playit.enabled ? 'true' : 'false'}`,
    '',
  ].join('\n');
}

function writeEngineConfigFiles(server: ServerRecord, root: string, onlyIfMissing: boolean = false): void {
  const flags = server.javaArgs?.trim() || buildJvmFlags(server.jvmPreset, server.ramLimitMb);
  const jarName = `${server.software.toLowerCase()}-${server.version}.jar`;
  const writeIfAllowed = (filePath: string, content: string) => {
    if (onlyIfMissing && fs.existsSync(filePath)) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  };

  if (server.edition === 'bedrock' || server.software === 'Bedrock') {
    fs.mkdirSync(path.join(root, 'behavior_packs'), { recursive: true });
    fs.mkdirSync(path.join(root, 'resource_packs'), { recursive: true });
    fs.mkdirSync(path.join(root, 'worlds', 'Bedrock level'), { recursive: true });
    writeIfAllowed(
      path.join(root, 'start.sh'),
      `#!/usr/bin/env bash\n# Auto-generated Bedrock startup script for ${server.name}\nLD_LIBRARY_PATH=. ./bedrock_server\n`
    );
    writeIfAllowed(
      path.join(root, 'worlds', 'Bedrock level', 'level.dat.json'),
      JSON.stringify(
        {
          levelName: 'Bedrock level',
          edition: 'bedrock',
          software: 'Bedrock',
          version: server.version,
          dimension: 'overworld',
          createdAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
    return;
  }

  writeIfAllowed(
    path.join(root, 'start.sh'),
    `#!/usr/bin/env bash\n# Auto-generated startup script for ${server.name}\njava ${flags} -jar ${jarName} nogui\n`
  );

  if (
    server.software === 'Paper' ||
    server.software === 'Purpur' ||
    server.software === 'Spigot' ||
    server.software === 'Bukkit' ||
    server.software === 'Folia'
  ) {
    writeIfAllowed(
      path.join(root, 'bukkit.yml'),
      `settings:\n  allow-end: true\n  warn-on-overload: true\n  connection-throttle: 4000\nspawn-limits:\n  monsters: 50\n  animals: 8\n  water-animals: 5\n  ambient: 5\nticks-per:\n  animal-spawns: 400\n  monster-spawns: 2\n  autosave: 6000\n`
    );
    writeIfAllowed(
      path.join(root, 'spigot.yml'),
      `settings:\n  save-user-cache-on-stop-only: true\n  bungeecord: false\nworld-settings:\n  default:\n    mob-spawn-range: 6\n    entity-activation-range:\n      animals: 24\n      monsters: 24\n      raiders: 48\n      misc: 12\n    merge-radius:\n      item: 3.5\n      exp: 5.0\n    hopper-transfer: 8\n    hopper-check: 3\n`
    );
  }

  if (server.software === 'Paper' || server.software === 'Purpur' || server.software === 'Folia') {
    writeIfAllowed(
      path.join(root, 'config', 'paper-global.yml'),
      `# ${server.software} Global Configuration\n_version: 29\nchunk-loading-basic:\n  player-max-chunk-generate-rate: -1.0\n  player-max-chunk-load-rate: 100.0\n  player-max-chunk-send-rate: 75.0\npacket-limiter:\n  all-packets:\n    action: KICK\n    interval: 7.0\n    max-packet-rate: 500.0\nproxies:\n  velocity:\n    enabled: false\n`
    );
    writeIfAllowed(
      path.join(root, 'config', 'paper-world-defaults.yml'),
      `_version: 31\nanticheat:\n  anti-xray:\n    enabled: true\n    engine-mode: 1\nchunks:\n  auto-save-interval: default\n  max-auto-save-chunks-per-tick: 8\n  prevent-moving-into-unloaded-chunks: true\nentities:\n  spawning:\n    per-player-mob-spawns: true\n`
    );
  }

  if (server.software === 'Folia') {
    writeIfAllowed(
      path.join(root, 'config', 'folia-global.yml'),
      `# Folia Regionized Multithreading Config\nthreading:\n  region-tick-threads: ${Math.max(2, server.cpuCores)}\n  max-tick-time-ms: 50\n`
    );
  }

  if (server.software === 'Purpur') {
    writeIfAllowed(
      path.join(root, 'purpur.yml'),
      `# Purpur Server Configuration\nverbose: false\nconfig-version: 34\nsettings:\n  lagging-threshold: 19.0\n  use-alternate-keepalive: true\n  tps-catchup: true\nworld-settings:\n  default:\n    gameplay-mechanics:\n      entity-lifespan: 0\n`
    );
  }

  if (server.software === 'Forge' || server.software === 'NeoForge') {
    writeIfAllowed(
      path.join(root, 'config', 'fml.toml'),
      `# ${server.software} Mod Loader Configuration\nmaxThreads = ${Math.max(2, server.cpuCores)}\nversionCheck = true\ndefaultConfigPath = "defaultconfigs"\n`
    );
    writeIfAllowed(
      path.join(root, 'config', 'forge-common.toml'),
      `[general]\n\tremoveErroringBlockEntities = false\n\tremoveErroringEntities = false\n\tlogCascadingWorldGeneration = false\n`
    );
  }

  if (server.software === 'Fabric' || server.software === 'Quilt') {
    writeIfAllowed(
      path.join(root, 'config', `${server.software.toLowerCase()}-loader.properties`),
      `# ${server.software} Loader Configuration\n# Add loader API & mods inside /mods\n`
    );
  }
}

export function ensureWorkspaceBaseFiles(server: ServerRecord): void {
  const root = getServerRoot(server.id);
  const isBedrock = server.edition === 'bedrock' || server.software === 'Bedrock';
  const dirs = isBedrock
    ? [root, path.join(root, 'logs'), path.join(root, 'backups'), path.join(root, 'behavior_packs'), path.join(root, 'resource_packs'), path.join(root, 'worlds')]
    : [
        root,
        path.join(root, 'config'),
        path.join(root, 'world'),
        path.join(root, 'logs'),
        path.join(root, 'backups'),
        path.join(root, getPluginOrModFolder(server.software)),
      ];

  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!fs.existsSync(path.join(root, 'eula.txt'))) {
    fs.writeFileSync(
      path.join(root, 'eula.txt'),
      `#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\n#${new Date().toISOString()}\neula=true\n`,
      'utf8'
    );
  }

  if (!fs.existsSync(path.join(root, 'server.properties'))) {
    const props = buildDefaultProperties(server);
    fs.writeFileSync(path.join(root, 'server.properties'), serializeProperties(props), 'utf8');
  }

  if (!fs.existsSync(path.join(root, 'ops.json'))) {
    fs.writeFileSync(path.join(root, 'ops.json'), '[]\n', 'utf8');
  }
  if (!fs.existsSync(path.join(root, 'whitelist.json'))) {
    fs.writeFileSync(path.join(root, 'whitelist.json'), '[]\n', 'utf8');
  }
  if (!fs.existsSync(path.join(root, 'banned-players.json'))) {
    fs.writeFileSync(path.join(root, 'banned-players.json'), '[]\n', 'utf8');
  }
  if (!fs.existsSync(path.join(root, 'playit.toml'))) {
    fs.writeFileSync(path.join(root, 'playit.toml'), buildPlayitToml(server), 'utf8');
  }

  writeEngineConfigFiles(server, root, true);
}

export function provisionServerWorkspace(server: ServerRecord): void {
  const root = getServerRoot(server.id);
  const dirs = [
    root,
    path.join(root, 'config'),
    path.join(root, 'world'),
    path.join(root, 'world', 'region'),
    path.join(root, 'world_nether'),
    path.join(root, 'world_the_end'),
    path.join(root, 'logs'),
    path.join(root, 'backups'),
    path.join(root, getPluginOrModFolder(server.software)),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(
    path.join(root, 'eula.txt'),
    `#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\n#${new Date().toISOString()}\neula=true\n`,
    'utf8'
  );

  const props = buildDefaultProperties(server);
  fs.writeFileSync(path.join(root, 'server.properties'), serializeProperties(props), 'utf8');

  fs.writeFileSync(path.join(root, 'ops.json'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(root, 'whitelist.json'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(root, 'banned-players.json'), '[]\n', 'utf8');
  fs.writeFileSync(path.join(root, 'playit.toml'), buildPlayitToml(server), 'utf8');

  writeEngineConfigFiles(server, root, false);

  fs.writeFileSync(
    path.join(root, 'world', 'level.dat.json'),
    JSON.stringify(
      {
        levelName: 'world',
        edition: server.edition,
        software: server.software,
        version: server.version,
        dimension: 'overworld',
        createdAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );
  fs.writeFileSync(
    path.join(root, 'world_nether', 'level.dat.json'),
    JSON.stringify({ levelName: 'world_nether', dimension: 'nether', createdAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
  fs.writeFileSync(
    path.join(root, 'world_the_end', 'level.dat.json'),
    JSON.stringify({ levelName: 'world_the_end', dimension: 'end', createdAt: new Date().toISOString() }, null, 2),
    'utf8'
  );
}

export function applySoftwareSwitch(
  server: ServerRecord,
  edition: MinecraftEdition,
  software: ServerSoftware,
  version: string
): void {
  const root = getServerRoot(server.id);
  const nextServer: ServerRecord = { ...server, edition, software, version };
  fs.mkdirSync(path.join(root, getPluginOrModFolder(software)), { recursive: true });

  // Remove old installed marker & jar when switching engines/versions via Software Manager
  const markerPath = path.join(root, '.atlas-installed.json');
  const jarPath = path.join(root, 'server.jar');
  if (fs.existsSync(markerPath)) {
    fs.rmSync(markerPath, { force: true });
  }
  if (fs.existsSync(jarPath)) {
    fs.rmSync(jarPath, { force: true });
  }

  writeEngineConfigFiles(nextServer, root, false);
  fs.writeFileSync(path.join(root, 'playit.toml'), buildPlayitToml(nextServer), 'utf8');
}

export function deleteServerWorkspace(serverId: string): void {
  const root = getServerRoot(serverId);
  if (fs.existsSync(root)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export function calculateDirectoryBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += calculateDirectoryBytes(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

export function getDiskUsedMb(serverId: string): number {
  const bytes = calculateDirectoryBytes(getServerRoot(serverId));
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

export function listDirectory(serverId: string, relDir: string = ''): FileEntry[] {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relDir);
  if (!fs.existsSync(target)) {
    return [];
  }
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) {
    throw new Error('Target path is not a directory');
  }
  const entries = fs.readdirSync(target, { withFileTypes: true });
  const items: FileEntry[] = entries.map((entry) => {
    const full = path.join(target, entry.name);
    const entryStat = fs.statSync(full);
    const relPath = path.relative(root, full).replace(/\\/g, '/');
    const isDir = entry.isDirectory();
    return {
      name: entry.name,
      path: relPath,
      isDirectory: isDir,
      sizeBytes: isDir ? calculateDirectoryBytes(full) : entryStat.size,
      modifiedAt: entryStat.mtime.toISOString(),
      extension: isDir ? '' : path.extname(entry.name).toLowerCase(),
      permissions: isDir ? 'drwxr-xr-x' : '-rw-r--r--',
    };
  });

  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return items;
}

export function readServerFile(serverId: string, relPath: string): { content: string; sizeBytes: number } {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    throw new Error('File not found');
  }
  const stat = fs.statSync(target);
  if (stat.size > 2 * 1024 * 1024) {
    throw new Error('Binary or large file (>2 MB) cannot be opened in the text editor');
  }
  return {
    content: fs.readFileSync(target, 'utf8'),
    sizeBytes: stat.size,
  };
}

export function readServerBinaryFile(
  serverId: string,
  relPath: string
): { fileName: string; buffer: Buffer } {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  if (!fs.existsSync(target)) {
    throw new Error('Path not found');
  }
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    const entries = collectDirectoryZipEntries(root, [relPath], new Set());
    return {
      fileName: `${path.basename(target) || 'folder'}.zip`,
      buffer: createZipBuffer(entries),
    };
  }
  return {
    fileName: path.basename(target),
    buffer: fs.readFileSync(target),
  };
}

export function writeServerFile(
  serverId: string,
  relPath: string,
  content: string,
  diskLimitMb: number
): void {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  const existingBytes = fs.existsSync(target) && fs.statSync(target).isFile() ? fs.statSync(target).size : 0;
  const nextBytes = Buffer.byteLength(content, 'utf8');
  const currentTotalBytes = calculateDirectoryBytes(root);
  const projectedMb = (currentTotalBytes - existingBytes + nextBytes) / (1024 * 1024);

  if (projectedMb > diskLimitMb) {
    throw new Error(`Disk quota exceeded (${projectedMb.toFixed(1)} MB / ${diskLimitMb} MB limit)`);
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
}

export function createServerDirectory(serverId: string, relPath: string): void {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  fs.mkdirSync(target, { recursive: true });
}

export function renameServerEntry(serverId: string, oldRel: string, newRel: string): void {
  const root = getServerRoot(serverId);
  const src = resolveConfinedPath(root, oldRel);
  const dst = resolveConfinedPath(root, newRel);
  if (src === root || dst === root) {
    throw new Error('Cannot rename server root directory');
  }
  if (!fs.existsSync(src)) {
    throw new Error('Source path does not exist');
  }
  if (fs.existsSync(dst)) {
    throw new Error('Destination path already exists');
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.renameSync(src, dst);
}

export function copyServerEntry(
  serverId: string,
  srcRel: string,
  dstRel: string,
  diskLimitMb: number
): void {
  const root = getServerRoot(serverId);
  const src = resolveConfinedPath(root, srcRel);
  const dst = resolveConfinedPath(root, dstRel);
  if (src === root || dst === root) {
    throw new Error('Cannot copy server root directory');
  }
  if (!fs.existsSync(src)) {
    throw new Error('Source path does not exist');
  }
  const srcBytes = fs.statSync(src).isDirectory()
    ? calculateDirectoryBytes(src)
    : fs.statSync(src).size;
  const totalBytes = calculateDirectoryBytes(root);
  if ((totalBytes + srcBytes) / (1024 * 1024) > diskLimitMb) {
    throw new Error(`Copy exceeds ${diskLimitMb} MB server disk quota`);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true, force: true });
}

export function moveServerEntry(serverId: string, srcRel: string, dstRel: string): void {
  renameServerEntry(serverId, srcRel, dstRel);
}

export function bulkDeleteEntries(serverId: string, relPaths: string[]): number {
  let count = 0;
  for (const rel of relPaths) {
    try {
      deleteServerEntry(serverId, rel);
      count += 1;
    } catch {
      // skip missing
    }
  }
  return count;
}

export function bulkCopyEntries(
  serverId: string,
  relPaths: string[],
  targetDir: string,
  diskLimitMb: number
): number {
  const root = getServerRoot(serverId);
  const destFolder = resolveConfinedPath(root, targetDir);
  fs.mkdirSync(destFolder, { recursive: true });
  let count = 0;
  for (const rel of relPaths) {
    const base = path.posix.basename(rel.replace(/\\/g, '/'));
    const dstRel = targetDir ? path.posix.join(targetDir, base) : base;
    copyServerEntry(serverId, rel, dstRel, diskLimitMb);
    count += 1;
  }
  return count;
}

export function bulkMoveEntries(serverId: string, relPaths: string[], targetDir: string): number {
  const root = getServerRoot(serverId);
  const destFolder = resolveConfinedPath(root, targetDir);
  fs.mkdirSync(destFolder, { recursive: true });
  let count = 0;
  for (const rel of relPaths) {
    const base = path.posix.basename(rel.replace(/\\/g, '/'));
    const dstRel = targetDir ? path.posix.join(targetDir, base) : base;
    if (rel !== dstRel) {
      moveServerEntry(serverId, rel, dstRel);
      count += 1;
    }
  }
  return count;
}

export function zipEntriesToBuffer(serverId: string, relPaths: string[]): Buffer {
  const root = getServerRoot(serverId);
  const entries = collectDirectoryZipEntries(root, relPaths, new Set());
  return createZipBuffer(entries);
}

const LARGE_ZIP_THRESHOLD_BYTES = 128 * 1024 * 1024;

const PY_SAFE_EXTRACT_SCRIPT = `
import os, shutil, stat, subprocess, sys, zipfile

zip_path = sys.argv[1]
dest_root = os.path.realpath(sys.argv[2])
max_bytes = int(sys.argv[3])
total_bytes = 0
files_extracted = 0

def normalize_entry(raw_name):
    norm = raw_name.replace('\\\\', '/')
    is_dir = norm.endswith('/')
    parts = [p for p in norm.split('/') if p and p != '.']
    if '..' in parts:
        raise ValueError(f'Blocked unsafe archive path: {raw_name}')
    return parts, is_dir

with zipfile.ZipFile(zip_path, 'r') as zf:
    infos = zf.infolist()
    # Pre-validate every entry before writing anything
    declared_total = 0
    for info in infos:
        parts, _ = normalize_entry(info.filename)
        if not parts:
            continue
        target = os.path.realpath(os.path.join(dest_root, *parts))
        if target != dest_root and not target.startswith(dest_root + os.sep):
            raise ValueError(f'Path escape attempt rejected: {info.filename}')
        mode = info.external_attr >> 16
        if not stat.S_ISLNK(mode) and not info.is_dir():
            declared_total += max(0, info.file_size)
            if declared_total > max_bytes:
                raise ValueError('ZIP extraction aborted: exceeds allocated server storage quota')

    try:
        for info in infos:
            parts, is_dir_name = normalize_entry(info.filename)
            if not parts:
                continue
            mode = info.external_attr >> 16
            if stat.S_ISLNK(mode):
                continue
            target = os.path.realpath(os.path.join(dest_root, *parts))
            if target != dest_root and not target.startswith(dest_root + os.sep):
                raise ValueError(f'Path escape attempt rejected: {info.filename}')
            if info.is_dir() or is_dir_name:
                if os.path.isfile(target):
                    os.unlink(target)
                os.makedirs(target, exist_ok=True)
                continue
            if os.path.isdir(target):
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            if os.path.exists(target):
                try:
                    os.chmod(target, 0o644)
                except OSError:
                    pass
            with zf.open(info, 'r') as src, open(target, 'wb') as dst:
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > max_bytes:
                        raise ValueError('ZIP extraction aborted: exceeds allocated server storage quota')
                    dst.write(chunk)
            files_extracted += 1
    except NotImplementedError:
        unzip_bin = shutil.which('unzip')
        if not unzip_bin:
            raise
        proc = subprocess.run(
            [unzip_bin, '-o', '-qq', zip_path, '-d', dest_root],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        if proc.returncode not in (0, 1):
            raise ValueError(proc.stderr.strip() or 'unzip failed on archive')
        files_extracted = sum(1 for info in infos if not info.is_dir() and not stat.S_ISLNK(info.external_attr >> 16))
        total_bytes = declared_total

print(f'{files_extracted}:{total_bytes}')
`;

const PY_STREAM_COMPRESS_SCRIPT = `
import json, os, sys, zipfile
root = os.path.realpath(sys.argv[1])
out_zip = os.path.realpath(sys.argv[2])
rel_paths = json.loads(sys.argv[3])
os.makedirs(os.path.dirname(out_zip), exist_ok=True)
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, allowZip64=True) as zf:
    for rel in rel_paths:
        clean_rel = rel.lstrip('/').replace('\\\\', '/')
        abs_p = os.path.realpath(os.path.join(root, clean_rel))
        if abs_p != root and not abs_p.startswith(root + os.sep):
            raise ValueError(f'Unsafe compression path: {clean_rel}')
        if not os.path.exists(abs_p):
            continue
        if os.path.isdir(abs_p):
            for dirpath, _, filenames in os.walk(abs_p):
                for fn in filenames:
                    full = os.path.join(dirpath, fn)
                    arc = os.path.relpath(full, root).replace(os.sep, '/')
                    zf.write(full, arc)
        elif os.path.isfile(abs_p):
            arc = os.path.relpath(abs_p, root).replace(os.sep, '/')
            zf.write(abs_p, arc)
print(os.path.getsize(out_zip))
`;

function parseCleanPythonZipError(rawMsg: string): string {
  const lines = String(rawMsg || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lastLine = lines[lines.length - 1] || 'ZIP extraction failed';
  return lastLine.replace(/^(ValueError|zipfile\.BadZipFile|NotImplementedError|OSError):\s*/i, '');
}

function parseExtractCounts(stdout: string): { filesExtracted: number; totalBytes: number } {
  const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
  const last = lines[lines.length - 1] || '0:0';
  const [filesStr, bytesStr] = last.split(':');
  return {
    filesExtracted: Number(filesStr) || 0,
    totalBytes: Number(bytesStr) || 0,
  };
}

function extractZipFileStreamed(
  zipAbsPath: string,
  destAbs: string,
  maxExtractedBytes: number
): { filesExtracted: number; totalBytes: number } {
  try {
    const out = execFileSync(
      'python3',
      ['-c', PY_SAFE_EXTRACT_SCRIPT, zipAbsPath, destAbs, String(Math.floor(maxExtractedBytes))],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
    );
    return parseExtractCounts(out);
  } catch (err) {
    const errObj = err as { code?: string; stderr?: string; message?: string };
    if (errObj.code === 'ENOENT') {
      const zipStat = fs.statSync(zipAbsPath);
      if (zipStat.size <= LARGE_ZIP_THRESHOLD_BYTES) {
        return extractZipBuffer(fs.readFileSync(zipAbsPath), destAbs, maxExtractedBytes);
      }
    }
    throw new Error(parseCleanPythonZipError(errObj.stderr || errObj.message || 'ZIP extraction failed'));
  }
}

function extractZipFileStreamedAsync(
  zipAbsPath: string,
  destAbs: string,
  maxExtractedBytes: number
): Promise<{ filesExtracted: number; totalBytes: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'python3',
      ['-c', PY_SAFE_EXTRACT_SCRIPT, zipAbsPath, destAbs, String(Math.floor(maxExtractedBytes))],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        try {
          resolve(extractZipBuffer(fs.readFileSync(zipAbsPath), destAbs, maxExtractedBytes));
        } catch (fallbackErr) {
          reject(fallbackErr);
        }
        return;
      }
      reject(err);
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve(parseExtractCounts(stdout));
      } else {
        reject(new Error(parseCleanPythonZipError(stderr || `ZIP extractor exited with code ${code}`)));
      }
    });
  });
}

function estimateEntriesBytes(root: string, relPaths: string[]): number {
  let sum = 0;
  for (const rel of relPaths) {
    const cleanRel = rel.replace(/^\/+/, '');
    const abs = resolveConfinedPath(root, cleanRel);
    if (!fs.existsSync(abs)) continue;
    const st = fs.statSync(abs);
    sum += st.isDirectory() ? calculateDirectoryBytes(abs) : st.size;
  }
  return sum;
}

export function compressEntriesToZipFile(
  serverId: string,
  relPaths: string[],
  outputRelPath: string,
  diskLimitMb: number
): { fileName: string; sizeBytes: number } {
  const root = getServerRoot(serverId);
  const safeOut = resolveConfinedPath(root, outputRelPath);
  const currentDiskBytes = calculateDirectoryBytes(root);
  const rawBytes = estimateEntriesBytes(root, relPaths);

  if (rawBytes <= LARGE_ZIP_THRESHOLD_BYTES) {
    const buffer = zipEntriesToBuffer(serverId, relPaths);
    const projectedMb = (currentDiskBytes + buffer.length) / (1024 * 1024);
    if (projectedMb > diskLimitMb) {
      throw new Error(`Compressed archive exceeds ${diskLimitMb} MB server disk quota`);
    }
    fs.mkdirSync(path.dirname(safeOut), { recursive: true });
    fs.writeFileSync(safeOut, buffer);
    return { fileName: path.basename(safeOut), sizeBytes: buffer.length };
  }

  const remainingBytes = Math.max(0, diskLimitMb * 1024 * 1024 - currentDiskBytes);
  if (remainingBytes < 1024) {
    throw new Error(`Compressed archive exceeds ${diskLimitMb} MB server disk quota`);
  }
  fs.mkdirSync(path.dirname(safeOut), { recursive: true });
  const sizeStr = execFileSync(
    'python3',
    ['-c', PY_STREAM_COMPRESS_SCRIPT, root, safeOut, JSON.stringify(relPaths)],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }
  ).trim();
  const sizeBytes = Number(sizeStr) || fs.statSync(safeOut).size;
  if ((currentDiskBytes + sizeBytes) / (1024 * 1024) > diskLimitMb) {
    fs.rmSync(safeOut, { force: true });
    throw new Error(`Compressed archive exceeds ${diskLimitMb} MB server disk quota`);
  }
  return { fileName: path.basename(safeOut), sizeBytes };
}


/**
 * Build a selected-file ZIP on disk rather than buffering the archive in RAM.
 * Python's zipfile enables ZIP64, so large selections are supported.
 * The destination is a caller-owned temporary file outside the server workspace.
 */
export function createZipArchiveFile(
  serverId: string,
  relPaths: string[],
  outputAbsPath: string
): { fileName: string; sizeBytes: number } {
  if (!Array.isArray(relPaths) || relPaths.length === 0) {
    throw new Error('Select at least one file or folder');
  }
  const root = getServerRoot(serverId);
  const safePaths = relPaths.map((rel) => {
    const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.split('/').some((part) => part === '..')) {
      throw new Error(`Invalid selection path: ${rel}`);
    }
    const abs = resolveConfinedPath(root, clean);
    if (!fs.existsSync(abs)) throw new Error(`Selected path does not exist: ${clean}`);
    return clean;
  });
  const script = String.raw`
import json, os, sys, zipfile
root = os.path.realpath(sys.argv[1])
out = os.path.abspath(sys.argv[2])
paths = json.loads(sys.argv[3])
os.makedirs(os.path.dirname(out), exist_ok=True)
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True) as zf:
    for rel in paths:
        clean = rel.replace('\\', '/').lstrip('/')
        src = os.path.realpath(os.path.join(root, clean))
        if src != root and not src.startswith(root + os.sep):
            raise ValueError('Selection path escapes server directory')
        if os.path.isfile(src):
            zf.write(src, clean)
        elif os.path.isdir(src):
            for base, dirs, files in os.walk(src, followlinks=False):
                dirs[:] = [d for d in dirs if not os.path.islink(os.path.join(base, d))]
                for name in files:
                    full = os.path.join(base, name)
                    if os.path.islink(full) or not os.path.isfile(full):
                        continue
                    arc = os.path.relpath(full, root).replace(os.sep, '/')
                    zf.write(full, arc)
print(os.path.getsize(out))
`;
  try {
    execFileSync('python3', ['-c', script, root, outputAbsPath, JSON.stringify(safePaths)], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
    });
    return {
      fileName: `atlas-selection-${Date.now()}.zip`,
      sizeBytes: fs.statSync(outputAbsPath).size,
    };
  } catch (err) {
    try { fs.rmSync(outputAbsPath, { force: true }); } catch {}
    const detail = (err as { stderr?: string; message?: string }).stderr ||
      (err as Error).message || 'ZIP creation failed';
    throw new Error(String(detail).trim().split(/\r?\n/).slice(-1)[0]);
  }
}

export function extractZipToServer(
  serverId: string,
  zipRelPath: string,
  destRelDir: string,
  diskLimitMb: number
): { filesExtracted: number; totalBytes: number } {
  const root = getServerRoot(serverId);
  const zipAbs = resolveConfinedPath(root, zipRelPath);
  if (!fs.existsSync(zipAbs) || fs.statSync(zipAbs).isDirectory()) {
    throw new Error('ZIP archive not found');
  }
  const destAbs = resolveConfinedPath(root, destRelDir);
  fs.mkdirSync(destAbs, { recursive: true });
  const remainingBytes = Math.max(
    1024 * 1024,
    diskLimitMb * 1024 * 1024 - calculateDirectoryBytes(root)
  );
  return extractZipFileStreamed(zipAbs, destAbs, remainingBytes);
}

export async function extractZipToServerAsync(
  serverId: string,
  zipRelPath: string,
  destRelDir: string,
  diskLimitMb: number
): Promise<{ filesExtracted: number; totalBytes: number }> {
  const root = getServerRoot(serverId);
  const zipAbs = resolveConfinedPath(root, zipRelPath);
  if (!fs.existsSync(zipAbs) || fs.statSync(zipAbs).isDirectory()) {
    throw new Error('ZIP archive not found');
  }
  const destAbs = resolveConfinedPath(root, destRelDir);
  fs.mkdirSync(destAbs, { recursive: true });
  const remainingBytes = Math.max(
    1024 * 1024,
    diskLimitMb * 1024 * 1024 - calculateDirectoryBytes(root)
  );
  return extractZipFileStreamedAsync(zipAbs, destAbs, remainingBytes);
}

export function extractUploadedZipFile(
  serverId: string,
  tempZipAbsPath: string,
  destRelDir: string,
  diskLimitMb: number
): { filesExtracted: number; totalBytes: number } {
  const root = getServerRoot(serverId);
  const destAbs = resolveConfinedPath(root, destRelDir);
  fs.mkdirSync(destAbs, { recursive: true });
  const remainingBytes = Math.max(
    1024 * 1024,
    diskLimitMb * 1024 * 1024 - calculateDirectoryBytes(root)
  );
  return extractZipFileStreamed(tempZipAbsPath, destAbs, remainingBytes);
}

export async function extractUploadedZipFileAsync(
  serverId: string,
  tempZipAbsPath: string,
  destRelDir: string,
  diskLimitMb: number
): Promise<{ filesExtracted: number; totalBytes: number }> {
  const root = getServerRoot(serverId);
  const destAbs = resolveConfinedPath(root, destRelDir);
  fs.mkdirSync(destAbs, { recursive: true });
  const remainingBytes = Math.max(
    1024 * 1024,
    diskLimitMb * 1024 * 1024 - calculateDirectoryBytes(root)
  );
  return extractZipFileStreamedAsync(tempZipAbsPath, destAbs, remainingBytes);
}

export function extractUploadedZipBuffer(
  serverId: string,
  zipBuf: Buffer,
  destRelDir: string,
  diskLimitMb: number
): { filesExtracted: number; totalBytes: number } {
  const root = getServerRoot(serverId);
  const destAbs = resolveConfinedPath(root, destRelDir);
  fs.mkdirSync(destAbs, { recursive: true });
  const remainingBytes = Math.max(
    1024 * 1024,
    diskLimitMb * 1024 * 1024 - calculateDirectoryBytes(root)
  );
  return extractZipBuffer(zipBuf, destAbs, remainingBytes);
}

export function deleteServerEntry(serverId: string, relPath: string): void {
  const root = getServerRoot(serverId);
  const target = resolveConfinedPath(root, relPath);
  if (target === root) {
    throw new Error('Cannot delete server root directory');
  }

  // AtlasHost permanent core plugin protection.
  const normalized = path.relative(root, target).split(path.sep).filter(Boolean);
  const protectedCoreNames = new Set([
    'playit-minecraft-plugin.jar',
    'geyser-spigot.jar',
    'floodgate-spigot.jar',
    'playit-minecraft-plugin.jar.disabled',
    'geyser-spigot.jar.disabled',
    'floodgate-spigot.jar.disabled',
  ]);

  if (normalized.length === 1 && normalized[0].toLowerCase() === 'plugins') {
    throw new Error('AtlasHost core plugins folder is protected');
  }

  if (
    normalized.length >= 2 &&
    normalized[0].toLowerCase() === 'plugins' &&
    protectedCoreNames.has(normalized[1].toLowerCase())
  ) {
    throw new Error('AtlasHost core plugin files cannot be deleted');
  }

  if (!fs.existsSync(target)) {
    throw new Error('Path not found');
  }
  fs.rmSync(target, { recursive: true, force: true });
}

export function readServerPropertiesMap(serverId: string): Record<string, string> {
  const root = getServerRoot(serverId);
  const propPath = path.join(root, 'server.properties');
  if (!fs.existsSync(propPath)) return {};
  return parsePropertiesText(fs.readFileSync(propPath, 'utf8'));
}

export function writeServerPropertiesMap(
  server: ServerRecord,
  updates: Record<string, string>
): Record<string, string> {
  const current = readServerPropertiesMap(server.id);
  const merged: Record<string, string> = { ...current };
  for (const [key, value] of Object.entries(updates)) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    if (cleanKey === 'server-port') {
      merged['server-port'] = String(server.port);
    } else {
      merged[cleanKey] = String(value);
    }
  }
  merged['server-port'] = String(server.port);
  writeServerFile(server.id, 'server.properties', serializeProperties(merged), server.diskLimitMb);
  return merged;
}

export function listPluginsOrMods(serverId: string, software: ServerSoftware): PluginEntry[] {
  const root = getServerRoot(serverId);
  const folder = getPluginOrModFolder(software);
  const kind: 'plugin' | 'mod' = isModLoaderSoftware(software) ? 'mod' : 'plugin';
  const dir = path.join(root, folder);
  if (!fs.existsSync(dir)) return [];

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: PluginEntry[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const isEnabled = entry.name.endsWith('.jar');
    const isDisabled = entry.name.endsWith('.jar.disabled');
    if (!isEnabled && !isDisabled) continue;
    const stat = fs.statSync(path.join(dir, entry.name));
    const displayName = entry.name
      .replace(/\.jar\.disabled$/, '')
      .replace(/\.jar$/, '');
    results.push({
      name: displayName,
      fileName: entry.name,
      enabled: isEnabled,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      kind,
      compatible: true,
    });
  }
  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export function writeDownloadedPackageBuffer(
  server: ServerRecord,
  folder: 'plugins' | 'mods',
  rawFileName: string,
  buffer: Buffer
): string {
  const root = getServerRoot(server.id);
  const safeName = path.basename(rawFileName).replace(/[^a-zA-Z0-9._+-]/g, '_');
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Package file must be a .jar archive');
  }
  const destFile = resolveConfinedPath(root, path.posix.join(folder, safeName));
  const existingBytes =
    fs.existsSync(destFile) && fs.statSync(destFile).isFile() ? fs.statSync(destFile).size : 0;
  const currentBytes = calculateDirectoryBytes(root);
  const projectedMb = (currentBytes - existingBytes + buffer.length) / (1024 * 1024);
  if (projectedMb > server.diskLimitMb) {
    throw new Error(`Disk quota exceeded (${projectedMb.toFixed(1)} MB / ${server.diskLimitMb} MB limit)`);
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.writeFileSync(destFile, buffer);
  return safeName;
}

export function writeDownloadedPackageFromFile(
  server: ServerRecord,
  folder: 'plugins' | 'mods',
  rawFileName: string,
  tempFilePath: string
): string {
  const root = getServerRoot(server.id);
  const safeName = path.basename(rawFileName).replace(/[^a-zA-Z0-9._+-]/g, '_');
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Package file must be a .jar archive');
  }
  const destFile = resolveConfinedPath(root, path.posix.join(folder, safeName));
  const existingBytes =
    fs.existsSync(destFile) && fs.statSync(destFile).isFile() ? fs.statSync(destFile).size : 0;
  const fileSize = fs.statSync(tempFilePath).size;
  const currentBytes = calculateDirectoryBytes(root);
  const projectedMb = (currentBytes - existingBytes + fileSize) / (1024 * 1024);
  if (projectedMb > server.diskLimitMb) {
    throw new Error(`Disk quota exceeded (${projectedMb.toFixed(1)} MB / ${server.diskLimitMb} MB limit)`);
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.copyFileSync(tempFilePath, destFile);
  return safeName;
}

export function togglePluginOrMod(
  serverId: string,
  software: ServerSoftware,
  fileName: string
): PluginEntry[] {
  const root = getServerRoot(serverId);
  const folder = getPluginOrModFolder(software);
  const target = resolveConfinedPath(root, path.posix.join(folder, path.basename(fileName)));
  if (!fs.existsSync(target)) {
    throw new Error('Plugin or mod file not found');
  }
  let nextName: string;
  if (target.endsWith('.jar')) {
    nextName = `${target}.disabled`;
  } else if (target.endsWith('.jar.disabled')) {
    nextName = target.slice(0, -'.disabled'.length);
  } else {
    throw new Error('Only .jar files can be toggled');
  }
  fs.renameSync(target, nextName);
  return listPluginsOrMods(serverId, software);
}

export function removePluginOrMod(
  serverId: string,
  software: ServerSoftware,
  fileName: string
): PluginEntry[] {
  const root = getServerRoot(serverId);
  const folder = getPluginOrModFolder(software);
  const target = resolveConfinedPath(root, path.posix.join(folder, path.basename(fileName)));

  const protectedCoreNames = new Set([
    'playit-minecraft-plugin.jar',
    'geyser-spigot.jar',
    'floodgate-spigot.jar',
    'playit-minecraft-plugin.jar.disabled',
    'geyser-spigot.jar.disabled',
    'floodgate-spigot.jar.disabled',
  ]);
  if (folder === 'plugins' && protectedCoreNames.has(path.basename(fileName).toLowerCase())) {
    throw new Error('AtlasHost core plugins cannot be deleted');
  }
  if (!fs.existsSync(target)) {
    throw new Error('Plugin or mod file not found');
  }
  fs.rmSync(target, { force: true });
  return listPluginsOrMods(serverId, software);
}

export function applyOptimizationPreset(
  server: ServerRecord,
  preset: JvmPreset,
  antiLagTuning: boolean
): { flags: string; updatedFiles: string[] } {
  const root = getServerRoot(server.id);
  const flags = buildJvmFlags(preset, server.ramLimitMb);
  const jarName = `${server.software.toLowerCase()}-${server.version}.jar`;
  writeServerFile(
    server.id,
    'start.sh',
    `#!/usr/bin/env bash\n# Optimized (${preset.toUpperCase()}) startup script for ${server.name}\njava ${flags} -jar ${jarName} nogui\n`,
    server.diskLimitMb
  );
  const updatedFiles = ['start.sh'];

  if (antiLagTuning) {
    writeServerPropertiesMap(server, {
      'view-distance': '7',
      'simulation-distance': '5',
      'network-compression-threshold': '256',
      'sync-chunk-writes': 'false',
    });
    updatedFiles.push('server.properties');

    if (
      server.software === 'Paper' ||
      server.software === 'Purpur' ||
      server.software === 'Spigot' ||
      server.software === 'Folia'
    ) {
      const spigotPath = path.join(root, 'spigot.yml');
      if (fs.existsSync(spigotPath)) {
        writeServerFile(
          server.id,
          'spigot.yml',
          `settings:\n  save-user-cache-on-stop-only: true\n  bungeecord: false\nworld-settings:\n  default:\n    mob-spawn-range: 5\n    entity-activation-range:\n      animals: 16\n      monsters: 20\n      raiders: 32\n      misc: 8\n    merge-radius:\n      item: 4.0\n      exp: 6.0\n    hopper-transfer: 8\n    hopper-check: 4\n`,
          server.diskLimitMb
        );
        updatedFiles.push('spigot.yml');
      }
    }
  }

  return { flags, updatedFiles };
}

// ---------------------------------------------------------------------------
// Backups (ZIP snapshots with SHA-256 verification & retention)
// ---------------------------------------------------------------------------
function getBackupsManifestPath(serverId: string): string {
  return path.join(getServerRoot(serverId), 'backups', '.manifest.json');
}

function readBackupManifest(serverId: string): BackupEntry[] {
  const p = getBackupsManifestPath(serverId);
  if (!fs.existsSync(p)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    return Array.isArray(data) ? (data as BackupEntry[]) : [];
  } catch {
    return [];
  }
}

function writeBackupManifest(serverId: string, entries: BackupEntry[]): void {
  const backupsDir = path.join(getServerRoot(serverId), 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  fs.writeFileSync(getBackupsManifestPath(serverId), JSON.stringify(entries, null, 2), 'utf8');
}

function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Buffer.allocUnsafe(1024 * 1024);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hash.update(chunk.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function listBackups(serverId: string): BackupEntry[] {
  const root = getServerRoot(serverId);
  const backupsDir = path.join(root, 'backups');
  if (!fs.existsSync(backupsDir)) return [];
  const manifest = readBackupManifest(serverId);
  const manifestById = new Map(manifest.map((m) => [m.id, m]));

  const dirEntries = fs.readdirSync(backupsDir, { withFileTypes: true });
  const results: BackupEntry[] = [];

  for (const d of dirEntries) {
    if (d.name === '.manifest.json') continue;
    const full = path.join(backupsDir, d.name);
    const stat = fs.statSync(full);
    if (d.isFile() && d.name.endsWith('.zip')) {
      const id = d.name.replace(/\.zip$/, '');
      const existing = manifestById.get(id);
      if (existing) {
        results.push(existing);
      } else {
        const hash = computeFileSha256(full);
        results.push({
          id,
          name: id.replace(/^\d+_/, '').replace(/-/g, ' '),
          fileName: d.name,
          createdAt: stat.mtime.toISOString(),
          sizeMb: Number((stat.size / (1024 * 1024)).toFixed(3)),
          scope: 'full',
          status: 'completed',
          checksumSha256: hash,
          verified: true,
          isAuto: false,
          format: 'zip',
        });
      }
    } else if (d.isDirectory()) {
      const existing = manifestById.get(d.name);
      const bytes = calculateDirectoryBytes(full);
      results.push(
        existing || {
          id: d.name,
          name: d.name.replace(/^\d+_/, '').replace(/-/g, ' '),
          fileName: d.name,
          createdAt: stat.mtime.toISOString(),
          sizeMb: Number((bytes / (1024 * 1024)).toFixed(3)),
          scope: 'full',
          status: 'completed',
          checksumSha256: '',
          verified: true,
          isAuto: false,
          format: 'dir',
        }
      );
    }
  }

  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createBackup(
  server: ServerRecord,
  options:
    | string
    | {
        label?: string;
        scope?: 'full' | 'world' | 'selected';
        selectedPaths?: string[];
        isAuto?: boolean;
      }
): BackupEntry {
  const opts = typeof options === 'string' ? { label: options } : options;
  const scope: 'full' | 'world' | 'selected' = opts.scope || 'full';
  const root = getServerRoot(server.id);
  const backupsDir = path.join(root, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });

  const cleanLabel =
    (opts.label || 'snapshot')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'snapshot';
  const id = `${Date.now()}_${cleanLabel}`;
  const fileName = `${id}.zip`;
  const zipPath = resolveConfinedPath(root, `backups/${fileName}`);

  let targetPaths: string[] = [];
  if (scope === 'world') {
    const props = readServerPropertiesMap(server.id);
    const defaultWorld = props['level-name'] || 'world';
    targetPaths = [defaultWorld, 'world_nether', 'world_the_end'].filter((w) =>
      fs.existsSync(path.join(root, w))
    );
    if (targetPaths.length === 0) targetPaths = ['world'];
  } else if (scope === 'selected' && opts.selectedPaths && opts.selectedPaths.length > 0) {
    targetPaths = opts.selectedPaths;
  } else {
    targetPaths = [];
  }

  const zipEntries = collectDirectoryZipEntries(root, targetPaths, new Set(['backups']));
  const zipBuf = createZipBuffer(zipEntries);
  const checksumSha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
  const sizeMb = Number((zipBuf.length / (1024 * 1024)).toFixed(3));

  const storageLimitMb = Math.min(server.diskLimitMb, store.getSettings().backupStorageLimitMb || 4096);
  const existingBackupMb = listBackups(server.id).reduce((acc, b) => acc + b.sizeMb, 0);
  if (existingBackupMb + sizeMb > storageLimitMb) {
    throw new Error(`Backup storage quota exceeded (${(existingBackupMb + sizeMb).toFixed(2)} / ${storageLimitMb} MB)`);
  }

  fs.writeFileSync(zipPath, zipBuf);

  const entry: BackupEntry = {
    id,
    name: cleanLabel.replace(/-/g, ' '),
    fileName,
    createdAt: new Date().toISOString(),
    sizeMb,
    scope,
    status: 'completed',
    checksumSha256,
    verified: true,
    isAuto: Boolean(opts.isAuto),
    format: 'zip',
    selectedPaths: scope === 'selected' ? targetPaths : undefined,
  };

  const manifest = readBackupManifest(server.id).filter((b) => b.id !== id);
  manifest.unshift(entry);
  writeBackupManifest(server.id, manifest);

  enforceBackupRetention(server.id, server.backupRetentionCount || store.getSettings().backupRetentionDefault || 5);
  return entry;
}

export function enforceBackupRetention(serverId: string, maxCount: number): void {
  if (maxCount <= 0) return;
  const backups = listBackups(serverId);
  if (backups.length <= maxCount) return;
  const toDelete = backups.slice(maxCount);
  for (const old of toDelete) {
    try {
      deleteBackup(serverId, old.id);
    } catch {
      // ignore
    }
  }
}

export function renameBackup(serverId: string, backupId: string, newName: string): BackupEntry {
  const cleanName = newName.trim().slice(0, 64);
  if (!cleanName) throw new Error('Backup name cannot be empty');
  const backups = listBackups(serverId);
  const found = backups.find((b) => b.id === backupId);
  if (!found) throw new Error('Backup not found');
  const updated: BackupEntry = { ...found, name: cleanName };
  const manifest = readBackupManifest(serverId).filter((b) => b.id !== backupId);
  manifest.unshift(updated);
  writeBackupManifest(serverId, manifest);
  return updated;
}

export function verifyBackupIntegrity(
  serverId: string,
  backupId: string
): { valid: boolean; expectedSha256: string; actualSha256: string } {
  const root = getServerRoot(serverId);
  const safeId = path.basename(backupId);
  const zipPath = resolveConfinedPath(root, `backups/${safeId}.zip`);
  const backups = listBackups(serverId);
  const found = backups.find((b) => b.id === safeId);
  if (!found || !fs.existsSync(zipPath)) {
    throw new Error('ZIP backup archive not found');
  }
  const actualSha256 = computeFileSha256(zipPath);
  const expectedSha256 = found.checksumSha256 || actualSha256;
  const valid = expectedSha256 === actualSha256;
  const manifest = readBackupManifest(serverId).map((b) =>
    b.id === safeId ? { ...b, checksumSha256: expectedSha256, verified: valid } : b
  );
  writeBackupManifest(serverId, manifest);
  return { valid, expectedSha256, actualSha256 };
}

export function getBackupDownloadSource(
  serverId: string,
  backupId: string
): { fileName: string; filePath?: string; sizeBytes?: number; buffer?: Buffer } {
  const root = getServerRoot(serverId);
  const safeId = path.basename(backupId);
  const zipPath = resolveConfinedPath(root, `backups/${safeId}.zip`);
  if (fs.existsSync(zipPath)) {
    const stat = fs.statSync(zipPath);
    return { fileName: `${safeId}.zip`, filePath: zipPath, sizeBytes: stat.size };
  }
  const dirPath = resolveConfinedPath(root, `backups/${safeId}`);
  if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
    const entries = collectDirectoryZipEntries(dirPath, [], new Set());
    const buffer = createZipBuffer(entries);
    return { fileName: `${safeId}.zip`, sizeBytes: buffer.length, buffer };
  }
  throw new Error('Backup not found');
}

export function getBackupZipBuffer(serverId: string, backupId: string): { fileName: string; buffer: Buffer } {
  const src = getBackupDownloadSource(serverId, backupId);
  if (src.buffer) return { fileName: src.fileName, buffer: src.buffer };
  return { fileName: src.fileName, buffer: fs.readFileSync(src.filePath!) };
}

export function saveUploadedBackupZip(
  server: ServerRecord,
  rawFileName: string,
  buffer: Buffer
): BackupEntry {
  const root = getServerRoot(server.id);
  const baseLabel = path
    .basename(rawFileName, '.zip')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .slice(0, 32) || 'uploaded';
  const id = `${Date.now()}_${baseLabel}`;
  const fileName = `${id}.zip`;
  const zipPath = resolveConfinedPath(root, `backups/${fileName}`);
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.writeFileSync(zipPath, buffer);
  const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const entry: BackupEntry = {
    id,
    name: `${baseLabel} (uploaded)`,
    fileName,
    createdAt: new Date().toISOString(),
    sizeMb: Number((buffer.length / (1024 * 1024)).toFixed(3)),
    scope: 'full',
    status: 'completed',
    checksumSha256,
    verified: true,
    isAuto: false,
    format: 'zip',
  };
  const manifest = readBackupManifest(server.id);
  manifest.unshift(entry);
  writeBackupManifest(server.id, manifest);
  return entry;
}

export function saveUploadedBackupZipFromFile(
  server: ServerRecord,
  rawFileName: string,
  tempFilePath: string
): BackupEntry {
  const root = getServerRoot(server.id);
  const stat = fs.statSync(tempFilePath);
  const projectedMb = (calculateDirectoryBytes(root) + stat.size) / (1024 * 1024);
  if (projectedMb > server.diskLimitMb) {
    throw new Error(`Uploaded backup exceeds ${server.diskLimitMb} MB server disk quota`);
  }
  const baseLabel = path
    .basename(rawFileName, '.zip')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .slice(0, 32) || 'uploaded';
  const id = `${Date.now()}_${baseLabel}`;
  const fileName = `${id}.zip`;
  const zipPath = resolveConfinedPath(root, `backups/${fileName}`);
  fs.mkdirSync(path.dirname(zipPath), { recursive: true });
  fs.copyFileSync(tempFilePath, zipPath);
  const checksumSha256 = computeFileSha256(zipPath);
  const entry: BackupEntry = {
    id,
    name: `${baseLabel} (uploaded)`,
    fileName,
    createdAt: new Date().toISOString(),
    sizeMb: Number((stat.size / (1024 * 1024)).toFixed(3)),
    scope: 'full',
    status: 'completed',
    checksumSha256,
    verified: true,
    isAuto: false,
    format: 'zip',
  };
  const manifest = readBackupManifest(server.id);
  manifest.unshift(entry);
  writeBackupManifest(server.id, manifest);
  return entry;
}

export function restoreBackup(serverId: string, backupId: string): void {
  const root = getServerRoot(serverId);
  const safeId = path.basename(backupId);
  const zipPath = resolveConfinedPath(root, `backups/${safeId}.zip`);
  if (fs.existsSync(zipPath)) {
    const srv = store.getServerById(serverId);
    const maxBytes = (srv?.diskLimitMb || 102400) * 1024 * 1024;
    extractZipFileStreamed(zipPath, root, maxBytes);
    return;
  }
  const backupDir = resolveConfinedPath(root, `backups/${safeId}`);
  if (!fs.existsSync(backupDir)) {
    throw new Error('Backup not found');
  }
  const entries = fs.readdirSync(backupDir);
  for (const entry of entries) {
    fs.cpSync(path.join(backupDir, entry), path.join(root, entry), { recursive: true, force: true });
  }
}

export function deleteBackup(serverId: string, backupId: string): void {
  const root = getServerRoot(serverId);
  const safeId = path.basename(backupId);
  const zipPath = resolveConfinedPath(root, `backups/${safeId}.zip`);
  const dirPath = resolveConfinedPath(root, `backups/${safeId}`);
  if (fs.existsSync(zipPath)) {
    fs.rmSync(zipPath, { force: true });
  } else if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } else {
    throw new Error('Backup not found');
  }
  const manifest = readBackupManifest(serverId).filter((b) => b.id !== safeId);
  writeBackupManifest(serverId, manifest);
}

// ---------------------------------------------------------------------------
// World Management
// ---------------------------------------------------------------------------
const NON_WORLD_DIRS = new Set([
  'config',
  'logs',
  'backups',
  'plugins',
  'mods',
  'behavior_packs',
  'resource_packs',
]);

export function listWorlds(serverId: string): WorldEntry[] {
  const root = getServerRoot(serverId);
  if (!fs.existsSync(root)) return [];
  const props = readServerPropertiesMap(serverId);
  const defaultWorld = props['level-name'] || 'world';
  const results: WorldEntry[] = [];

  const checkDir = (dirPath: string, worldName: string) => {
    const stat = fs.statSync(dirPath);
    let seed = props['level-seed'] || '';
    const levelJsonPath = path.join(dirPath, 'level.dat.json');
    if (fs.existsSync(levelJsonPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(levelJsonPath, 'utf8'));
        if (meta.seed) seed = String(meta.seed);
      } catch {
        // ignore
      }
    }
    const lower = worldName.toLowerCase();
    const dimension: WorldEntry['dimension'] = lower.includes('nether')
      ? 'nether'
      : lower.includes('end')
        ? 'end'
        : worldName === defaultWorld
          ? 'overworld'
          : 'custom';
    results.push({
      name: worldName,
      dimension,
      sizeMb: Number((calculateDirectoryBytes(dirPath) / (1024 * 1024)).toFixed(3)),
      modifiedAt: stat.mtime.toISOString(),
      isDefault: worldName === defaultWorld,
      seed,
    });
  };

  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (NON_WORLD_DIRS.has(entry.name)) continue;
    if (entry.name === 'worlds') {
      const bedrockWorlds = path.join(root, 'worlds');
      for (const bw of fs.readdirSync(bedrockWorlds, { withFileTypes: true })) {
        if (bw.isDirectory()) {
          checkDir(path.join(bedrockWorlds, bw.name), bw.name);
        }
      }
      continue;
    }
    const full = path.join(root, entry.name);
    if (
      entry.name.startsWith('world') ||
      fs.existsSync(path.join(full, 'level.dat.json')) ||
      fs.existsSync(path.join(full, 'level.dat')) ||
      fs.existsSync(path.join(full, 'region'))
    ) {
      checkDir(full, entry.name);
    }
  }

  return results.sort((a, b) => (a.isDefault === b.isDefault ? a.name.localeCompare(b.name) : a.isDefault ? -1 : 1));
}

function resolveWorldDir(serverId: string, worldName: string): string {
  const root = getServerRoot(serverId);
  const cleanName = path.basename(worldName).trim();
  if (!cleanName || NON_WORLD_DIRS.has(cleanName)) {
    throw new Error('Invalid world name');
  }
  const bedrockSub = path.join(root, 'worlds', cleanName);
  if (fs.existsSync(bedrockSub)) return bedrockSub;
  return resolveConfinedPath(root, cleanName);
}

export function createWorld(
  server: ServerRecord,
  worldName: string,
  dimension: WorldEntry['dimension'] = 'custom',
  seed: string = ''
): WorldEntry[] {
  const cleanName = worldName.trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 32);
  if (!cleanName || NON_WORLD_DIRS.has(cleanName)) {
    throw new Error('Invalid world name');
  }
  const root = getServerRoot(server.id);
  const basePath =
    server.edition === 'bedrock'
      ? resolveConfinedPath(root, `worlds/${cleanName}`)
      : resolveConfinedPath(root, cleanName);
  if (fs.existsSync(basePath)) {
    throw new Error('World already exists');
  }
  fs.mkdirSync(path.join(basePath, 'region'), { recursive: true });
  fs.writeFileSync(
    path.join(basePath, 'level.dat.json'),
    JSON.stringify(
      {
        levelName: cleanName,
        dimension,
        seed,
        createdAt: new Date().toISOString(),
      },
      null,
      2
    ),
    'utf8'
  );
  return listWorlds(server.id);
}

export function copyWorld(server: ServerRecord, srcName: string, dstName: string): WorldEntry[] {
  const src = resolveWorldDir(server.id, srcName);
  if (!fs.existsSync(src)) throw new Error('Source world not found');
  const cleanDst = dstName.trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 32);
  if (!cleanDst || NON_WORLD_DIRS.has(cleanDst)) throw new Error('Invalid destination world name');
  const root = getServerRoot(server.id);
  const dst =
    server.edition === 'bedrock'
      ? resolveConfinedPath(root, `worlds/${cleanDst}`)
      : resolveConfinedPath(root, cleanDst);
  if (fs.existsSync(dst)) throw new Error('Destination world already exists');
  const addedMb = calculateDirectoryBytes(src) / (1024 * 1024);
  if (getDiskUsedMb(server.id) + addedMb > server.diskLimitMb) {
    throw new Error(`Copy exceeds ${server.diskLimitMb} MB disk quota`);
  }
  fs.cpSync(src, dst, { recursive: true });
  return listWorlds(server.id);
}

export function renameWorld(serverId: string, oldName: string, newName: string): WorldEntry[] {
  const src = resolveWorldDir(serverId, oldName);
  if (!fs.existsSync(src)) throw new Error('World not found');
  const cleanNew = newName.trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 32);
  if (!cleanNew || NON_WORLD_DIRS.has(cleanNew)) throw new Error('Invalid new world name');
  const dst = path.join(path.dirname(src), cleanNew);
  if (fs.existsSync(dst)) throw new Error('A world with that name already exists');
  fs.renameSync(src, dst);
  return listWorlds(serverId);
}

export function deleteWorld(serverId: string, worldName: string): WorldEntry[] {
  const target = resolveWorldDir(serverId, worldName);
  if (!fs.existsSync(target)) throw new Error('World not found');
  fs.rmSync(target, { recursive: true, force: true });
  return listWorlds(serverId);
}

export function resetWorld(server: ServerRecord, worldName: string): WorldEntry[] {
  const target = resolveWorldDir(server.id, worldName);
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(target, 'region'), { recursive: true });
  fs.writeFileSync(
    path.join(target, 'level.dat.json'),
    JSON.stringify(
      {
        levelName: worldName,
        resetAt: new Date().toISOString(),
        version: server.version,
      },
      null,
      2
    ),
    'utf8'
  );
  return listWorlds(server.id);
}

export function setDefaultWorld(server: ServerRecord, worldName: string): Record<string, string> {
  const target = resolveWorldDir(server.id, worldName);
  if (!fs.existsSync(target)) throw new Error('World directory not found');
  return writeServerPropertiesMap(server, { 'level-name': worldName });
}

export function exportWorldZip(serverId: string, worldName: string): { fileName: string; buffer: Buffer } {
  const target = resolveWorldDir(serverId, worldName);
  if (!fs.existsSync(target)) throw new Error('World not found');
  const entries = collectDirectoryZipEntries(target, [], new Set());
  return {
    fileName: `${worldName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.zip`,
    buffer: createZipBuffer(entries),
  };
}

export function importWorldZip(server: ServerRecord, worldName: string, zipBuffer: Buffer): WorldEntry[] {
  const cleanName = worldName.trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 32) || `world_${Date.now()}`;
  const root = getServerRoot(server.id);
  const dest =
    server.edition === 'bedrock'
      ? resolveConfinedPath(root, `worlds/${cleanName}`)
      : resolveConfinedPath(root, cleanName);
  fs.mkdirSync(dest, { recursive: true });
  const remainingBytes = Math.max(1024 * 1024, (server.diskLimitMb - getDiskUsedMb(server.id)) * 1024 * 1024);
  extractZipBuffer(zipBuffer, dest, remainingBytes);
  return listWorlds(server.id);
}

export function importWorldZipFromFile(
  server: ServerRecord,
  worldName: string,
  tempFilePath: string
): WorldEntry[] {
  const cleanName = worldName.trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 32) || `world_${Date.now()}`;
  const root = getServerRoot(server.id);
  const dest =
    server.edition === 'bedrock'
      ? resolveConfinedPath(root, `worlds/${cleanName}`)
      : resolveConfinedPath(root, cleanName);
  fs.mkdirSync(dest, { recursive: true });
  const remainingBytes = Math.max(1024 * 1024, (server.diskLimitMb - getDiskUsedMb(server.id)) * 1024 * 1024);
  extractZipFileStreamed(tempFilePath, dest, remainingBytes);
  return listWorlds(server.id);
}

// ---------------------------------------------------------------------------
// Player JSON Lists (ops.json, whitelist.json, banned-players.json)
// ---------------------------------------------------------------------------
function readJsonList<T>(serverId: string, relFile: string): T[] {
  const filePath = resolveConfinedPath(getServerRoot(serverId), relFile);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function readWhitelist(serverId: string): PlayerIdentity[] {
  return readJsonList<PlayerIdentity>(serverId, 'whitelist.json');
}

export function writeWhitelist(serverId: string, list: PlayerIdentity[], diskLimitMb: number): void {
  writeServerFile(serverId, 'whitelist.json', JSON.stringify(list, null, 2) + '\n', diskLimitMb);
}

export function readOps(serverId: string): PlayerOpEntry[] {
  return readJsonList<PlayerOpEntry>(serverId, 'ops.json');
}

export function writeOps(serverId: string, list: PlayerOpEntry[], diskLimitMb: number): void {
  writeServerFile(serverId, 'ops.json', JSON.stringify(list, null, 2) + '\n', diskLimitMb);
}

export function readBannedPlayers(serverId: string): BanEntry[] {
  return readJsonList<BanEntry>(serverId, 'banned-players.json');
}

export function writeBannedPlayers(serverId: string, list: BanEntry[], diskLimitMb: number): void {
  writeServerFile(serverId, 'banned-players.json', JSON.stringify(list, null, 2) + '\n', diskLimitMb);
}
