import { execFileSync, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { MinecraftEdition, ServerRecord, ServerSoftware } from '../shared/types.ts';
import { DATA_ROOT } from './store.ts';
import { getServerRoot } from './provisioning.ts';

const RUNTIME_DIR = path.join(DATA_ROOT, 'runtime');
const PLAYIT_ASSET = process.platform === 'win32'
  ? 'playit-windows-x86_64.exe'
  : process.arch === 'arm64'
    ? 'playit-linux-aarch64'
    : 'playit-linux-amd64';
const PLAYIT_BIN = path.join(RUNTIME_DIR, process.platform === 'win32' ? 'playit.exe' : 'playit');
const PLAYIT_DOWNLOAD_URL =
  `https://github.com/playit-cloud/playit-agent/releases/download/v2.0.2/${PLAYIT_ASSET}`;
const JAR_CACHE_DIR = path.join(DATA_ROOT, 'cache');

export function getRequiredJavaMajor(mcVersion: string): 21 | 25 {
  const parts = String(mcVersion || '')
    .trim()
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map(Number);
  const first = parts[0] || 1;
  // Mojang 26.x+ and modern snapshots require Java 25 (classfile 69)
  if (first >= 26) {
    return 25;
  }
  return 21;
}

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'api.adoptium.net',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'fill.papermc.io',
  'fill-data.papermc.io',
  'api.papermc.io',
  'api.purpurmc.org',
  'launchermeta.mojang.com',
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launcher.mojang.com',
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  'meta.quiltmc.org',
  'maven.quiltmc.org',
  'maven.neoforged.net',
  'files.minecraftforge.net',
  'maven.minecraftforge.net',
  'download.getbukkit.org',
  'cdn.getbukkit.org',
  'net-secondary.web.minecraft-services.net',
  'www.minecraft.net',
  'minecraft.azureedge.net',
]);

function assertSafeDownloadUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked non-HTTPS download URL: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_DOWNLOAD_HOSTS.has(host)) {
    throw new Error(`Blocked untrusted download host: ${host}`);
  }
  return parsed;
}

async function fetchJsonStrict<T>(url: string, timeoutMs: number = 15000): Promise<T> {
  assertSafeDownloadUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'ATLAS-host/1.0 (Minecraft Server Panel)' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadFileStrict(
  url: string,
  destPath: string,
  onProgress?: (downloadedMb: number, totalMb: number | null) => void
): Promise<void> {
  let currentUrl = url;
  for (let hops = 0; hops < 6; hops += 1) {
    assertSafeDownloadUrl(currentUrl);
    const res = await fetch(currentUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': 'ATLAS-host/1.0 (Minecraft Server Panel)' },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`Redirect without location from ${currentUrl}`);
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok || !res.body) {
      throw new Error(`Download failed (${res.status}) from ${currentUrl}`);
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.part-${Date.now()}`;
    const totalBytesHeader = Number(res.headers.get('content-length') || 0);
    const totalMb = totalBytesHeader > 0 ? totalBytesHeader / (1024 * 1024) : null;

    const writer = fs.createWriteStream(tmpPath);
    const reader = res.body.getReader();
    let downloadedBytes = 0;
    let lastReportedMb = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          downloadedBytes += value.byteLength;
          if (!writer.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => writer.once('drain', resolve));
          }
          const mb = downloadedBytes / (1024 * 1024);
          if (onProgress && mb - lastReportedMb >= 8) {
            lastReportedMb = mb;
            onProgress(mb, totalMb);
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
        writer.end();
      });
      fs.renameSync(tmpPath, destPath);
      return;
    } catch (err) {
      try {
        writer.destroy();
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  }
  throw new Error(`Too many redirects while downloading ${url}`);
}

function getJreDir(major: 21 | 25): string {
  return path.join(RUNTIME_DIR, `jre-${major}`);
}

function getJreBin(major: 21 | 25): string {
  return path.join(getJreDir(major), 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
}

function parseJavaMajorFromVersionOutput(output: string): number | null {
  const m = output.match(/version\s+"(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  const first = Number(m[1]);
  if (first === 1 && m[2]) return Number(m[2]);
  return Number.isFinite(first) ? first : null;
}

export function resolveInstalledJavaBinary(
  requiredMajor: 21 | 25 = 21
): { javaBin: string; version: string; major: number } | null {
  const preferredBin = getJreBin(requiredMajor);
  const fallbackBin = requiredMajor === 25 ? getJreBin(21) : getJreBin(25);
  const candidates = [
    fs.existsSync(preferredBin) ? preferredBin : '',
    process.env.JAVA_BIN?.trim() || '',
    'java',
    fs.existsSync(fallbackBin) ? fallbackBin : '',
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ['-version'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 5000,
      });
      if (res.status === 0) {
        const combined = `${res.stderr || ''}\n${res.stdout || ''}`.trim();
        const firstLine = combined.split('\n')[0]?.trim() || `Java ${requiredMajor}`;
        const detectedMajor = parseJavaMajorFromVersionOutput(combined) || requiredMajor;
        if (requiredMajor === 25 && detectedMajor < 25) {
          continue;
        }
        if (requiredMajor === 21 && detectedMajor < 21) {
          continue;
        }
        return { javaBin: bin, version: firstLine, major: detectedMajor };
      }
    } catch {
      // candidate unavailable
    }
  }
  return null;
}

const pendingJavaInstalls = new Map<number, Promise<{ javaBin: string; version: string; major: number }>>();

export async function ensureJavaRuntime(
  requiredMajor: 21 | 25,
  log: (msg: string) => void
): Promise<{ javaBin: string; version: string; major: number }> {
  const existing = resolveInstalledJavaBinary(requiredMajor);
  if (existing) return existing;

  const inflight = pendingJavaInstalls.get(requiredMajor);
  if (inflight) {
    log(`Waiting for OpenJDK ${requiredMajor} JRE installation already in progress...`);
    return inflight;
  }

  const installPromise = (async () => {
    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    const jreDir = getJreDir(requiredMajor);
    const isWindows = process.platform === 'win32';
    const os = isWindows ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
    const architecture = process.arch === 'arm64' ? 'aarch64' : 'x64';
    const archivePath = path.join(
      RUNTIME_DIR,
      `temurin-jre-${requiredMajor}-${os}-${architecture}.${isWindows ? 'zip' : 'tar.gz'}`
    );
    const url = `https://api.adoptium.net/v3/binary/latest/${requiredMajor}/ga/${os}/${architecture}/jre/hotspot/normal/eclipse`;

    log(`Java ${requiredMajor} runtime not detected — downloading Eclipse Temurin OpenJDK ${requiredMajor} JRE for ${os}/${architecture}...`);
    await downloadFileStrict(url, archivePath, (mb, totalMb) => {
      log(
        totalMb
          ? `Downloading OpenJDK ${requiredMajor} JRE: ${mb.toFixed(1)} / ${totalMb.toFixed(1)} MB`
          : `Downloading OpenJDK ${requiredMajor} JRE: ${mb.toFixed(1)} MB`
      );
    });

    log(`Extracting OpenJDK ${requiredMajor} JRE into ${jreDir}...`);
    if (fs.existsSync(jreDir)) {
      fs.rmSync(jreDir, { recursive: true, force: true });
    }
    fs.mkdirSync(jreDir, { recursive: true });
    if (isWindows) {
      // Windows Temurin packages are ZIP files. Expand them with the PowerShell
      // utility available on supported Windows installations.
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Expand-Archive -LiteralPath $env:ATLAS_JAVA_ARCHIVE -DestinationPath $env:ATLAS_JAVA_DEST -Force',
        ],
        {
          stdio: 'ignore',
          env: { ...process.env, ATLAS_JAVA_ARCHIVE: archivePath, ATLAS_JAVA_DEST: jreDir },
        }
      );
      // Adoptium ZIPs contain one versioned top-level directory. Flatten it so
      // getJreBin() has the same stable path on Windows and Unix.
      const entries = fs.readdirSync(jreDir, { withFileTypes: true });
      const nested = entries.length === 1 && entries[0].isDirectory()
        ? path.join(jreDir, entries[0].name)
        : '';
      if (nested && fs.existsSync(path.join(nested, 'bin', 'java.exe'))) {
        for (const name of fs.readdirSync(nested)) {
          fs.renameSync(path.join(nested, name), path.join(jreDir, name));
        }
        fs.rmSync(nested, { recursive: true, force: true });
      }
    } else {
      execFileSync('tar', ['-xzf', archivePath, '-C', jreDir, '--strip-components=1'], {
        stdio: 'ignore',
      });
    }
    if (fs.existsSync(archivePath)) {
      fs.unlinkSync(archivePath);
    }

    const installed = resolveInstalledJavaBinary(requiredMajor);
    if (!installed) {
      throw new Error(`Failed to verify installed OpenJDK ${requiredMajor} binary`);
    }
    log(`OpenJDK ${requiredMajor} ready: ${installed.version}`);
    return installed;
  })();

  pendingJavaInstalls.set(requiredMajor, installPromise);
  try {
    return await installPromise;
  } finally {
    pendingJavaInstalls.delete(requiredMajor);
  }
}

export function resolvePlayitBinary(): string | null {
  if (fs.existsSync(PLAYIT_BIN)) {
    try {
      const res = spawnSync(PLAYIT_BIN, ['--version'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 4000,
      });
      if (res.status === 0) return PLAYIT_BIN;
    } catch {
      // ignore
    }
  }
  return null;
}

let pendingPlayitInstall: Promise<string> | null = null;

export async function ensurePlayitBinary(log: (msg: string) => void): Promise<string> {
  const existing = resolvePlayitBinary();
  if (existing) return existing;

  if (pendingPlayitInstall) {
    return pendingPlayitInstall;
  }

  pendingPlayitInstall = (async () => {
    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    log('Downloading standalone playit.gg tunnel agent (v2.0.2)...');
    await downloadFileStrict(PLAYIT_DOWNLOAD_URL, PLAYIT_BIN, (mb, totalMb) => {
      log(
        totalMb
          ? `Downloading playit agent: ${mb.toFixed(1)} / ${totalMb.toFixed(1)} MB`
          : `Downloading playit agent: ${mb.toFixed(1)} MB`
      );
    });
    fs.chmodSync(PLAYIT_BIN, 0o755);
    const verified = resolvePlayitBinary();
    if (!verified) {
      throw new Error('Downloaded playit binary failed verification');
    }
    log('playit.gg agent ready.');
    return verified;
  })();

  try {
    return await pendingPlayitInstall;
  } finally {
    pendingPlayitInstall = null;
  }
}

interface InstalledMarker {
  edition: MinecraftEdition;
  software: ServerSoftware;
  version: string;
  launchKind: 'jar' | 'unix_args' | 'bedrock';
  jarFile?: string;
  unixArgsFile?: string;
  installedAt: string;
}

function readInstalledMarker(root: string): InstalledMarker | null {
  const p = path.join(root, '.atlas-installed.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as InstalledMarker;
  } catch {
    return null;
  }
}

function writeInstalledMarker(root: string, marker: InstalledMarker): void {
  fs.writeFileSync(path.join(root, '.atlas-installed.json'), JSON.stringify(marker, null, 2), 'utf8');
}

function findUnixArgsFile(root: string): string | null {
  const libsBase = path.join(root, 'libraries');
  if (!fs.existsSync(libsBase)) return null;
  const stack = [libsBase];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name === 'unix_args.txt') {
        return path.relative(root, full).replace(/\\/g, '/');
      }
    }
  }
  return null;
}

async function runInstallerJar(javaBin: string, root: string, jarPath: string, args: string[], log: (m: string) => void): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(javaBin, ['-jar', jarPath, ...args], { cwd: root });
    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) log(line.trim());
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim()) log(line.trim());
      }
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Installer exited with code ${code ?? 'unknown'}`));
    });
  });
}

async function resolvePaperOrFoliaDownloadUrl(project: 'paper' | 'folia', version: string): Promise<string> {
  const builds = await fetchJsonStrict<
    Array<{
      id: number;
      channel?: string;
      downloads?: Record<string, { url?: string; name?: string }>;
    }>
  >(`https://fill.papermc.io/v3/projects/${project}/versions/${encodeURIComponent(version)}/builds`);
  if (!Array.isArray(builds) || builds.length === 0) {
    throw new Error(`No ${project} builds found for Minecraft ${version}`);
  }
  const preferred = builds.find((b) => b.channel === 'STABLE' && b.downloads?.['server:default']?.url) || builds[0];
  const url = preferred?.downloads?.['server:default']?.url;
  if (!url) {
    throw new Error(`No server download URL found for ${project} ${version}`);
  }
  return url;
}

async function resolveVanillaDownloadUrl(version: string): Promise<string> {
  const manifest = await fetchJsonStrict<{
    versions?: Array<{ id: string; url: string }>;
  }>('https://launchermeta.mojang.com/mc/game/version_manifest_v2.json');
  const entry = (manifest.versions || []).find((v) => v.id === version);
  if (!entry) {
    throw new Error(`Mojang release ${version} not found in version manifest`);
  }
  const meta = await fetchJsonStrict<{
    downloads?: { server?: { url?: string } };
  }>(entry.url);
  const url = meta.downloads?.server?.url;
  if (!url) {
    throw new Error(`Mojang server JAR URL not available for ${version}`);
  }
  return url;
}

async function resolveFabricDownloadUrl(version: string): Promise<string> {
  const [loaders, installers] = await Promise.all([
    fetchJsonStrict<Array<{ loader?: { version?: string; stable?: boolean } }>>(
      `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(version)}`
    ),
    fetchJsonStrict<Array<{ version?: string; stable?: boolean }>>(
      'https://meta.fabricmc.net/v2/versions/installer'
    ),
  ]);
  const loaderVer = loaders.find((l) => l.loader?.stable)?.loader?.version || loaders[0]?.loader?.version;
  const installerVer = installers.find((i) => i.stable)?.version || installers[0]?.version;
  if (!loaderVer || !installerVer) {
    throw new Error(`Fabric loader/installer not available for Minecraft ${version}`);
  }
  return `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(version)}/${encodeURIComponent(loaderVer)}/${encodeURIComponent(installerVer)}/server/jar`;
}

export interface PreparedLaunchSpec {
  edition: MinecraftEdition;
  launchKind: 'jar' | 'unix_args' | 'bedrock';
  javaBin?: string;
  jarFile?: string;
  unixArgsFile?: string;
}

export async function ensureServerRuntimeInstalled(
  server: ServerRecord,
  log: (msg: string) => void
): Promise<PreparedLaunchSpec> {
  const root = getServerRoot(server.id);
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(JAR_CACHE_DIR, { recursive: true });

  const isBedrock = server.edition === 'bedrock' || server.software === 'Bedrock';
  let javaInfo: { javaBin: string; version: string; major: number } | undefined;
  if (!isBedrock) {
    const requiredJava = getRequiredJavaMajor(server.version);
    javaInfo = await ensureJavaRuntime(requiredJava, log);
  }

  const marker = readInstalledMarker(root);
  const targetMatchesMarker =
    marker &&
    marker.edition === server.edition &&
    marker.software === server.software &&
    marker.version === server.version;

  if (targetMatchesMarker) {
    if (marker.launchKind === 'bedrock' && fs.existsSync(path.join(root, 'bedrock_server'))) {
      return { edition: 'bedrock', launchKind: 'bedrock' };
    }
    if (marker.launchKind === 'jar' && marker.jarFile && fs.existsSync(path.join(root, marker.jarFile))) {
      return { edition: 'java', launchKind: 'jar', javaBin: javaInfo!.javaBin, jarFile: marker.jarFile };
    }
    if (
      marker.launchKind === 'unix_args' &&
      marker.unixArgsFile &&
      fs.existsSync(path.join(root, marker.unixArgsFile))
    ) {
      return {
        edition: 'java',
        launchKind: 'unix_args',
        javaBin: javaInfo!.javaBin,
        unixArgsFile: marker.unixArgsFile,
      };
    }
  }

  // Preserve user-uploaded server.jar or Forge/NeoForge unix_args.txt when no conflicting panel marker exists
  const oldJar = path.join(root, 'server.jar');
  if (!isBedrock && !marker) {
    const customUnixArgs = findUnixArgsFile(root);
    if (customUnixArgs) {
      log(`Detected existing ${customUnixArgs} — launching uploaded/existing modpack runtime.`);
      return {
        edition: 'java',
        launchKind: 'unix_args',
        javaBin: javaInfo!.javaBin,
        unixArgsFile: customUnixArgs,
      };
    }
    if (fs.existsSync(oldJar) && fs.statSync(oldJar).size > 100 * 1024) {
      log('Detected existing custom server.jar — preserving and launching uploaded binary.');
      return {
        edition: 'java',
        launchKind: 'jar',
        javaBin: javaInfo!.javaBin,
        jarFile: 'server.jar',
      };
    }
  }

  // Clean old panel-managed binary only if switching versions/engines
  if (fs.existsSync(oldJar) && marker && !targetMatchesMarker) {
    fs.unlinkSync(oldJar);
  }

  if (isBedrock) {
    log('Fetching official Minecraft Bedrock Dedicated Server download link...');
    const linksRes = await fetchJsonStrict<{
      result?: { links?: Array<{ downloadType?: string; downloadUrl?: string }> };
    }>('https://net-secondary.web.minecraft-services.net/api/v1.0/download/links');
    const linuxLink = linksRes.result?.links?.find((l) => l.downloadType === 'serverBedrockLinux')?.downloadUrl;
    if (!linuxLink) {
      throw new Error('Could not find Bedrock Dedicated Server Linux download URL');
    }
    const zipPath = path.join(JAR_CACHE_DIR, `bedrock-linux-${server.version}.zip`);
    if (!fs.existsSync(zipPath)) {
      log(`Downloading Bedrock Dedicated Server from Mojang...`);
      await downloadFileStrict(linuxLink, zipPath, (mb, totalMb) => {
        log(totalMb ? `Downloading Bedrock server: ${mb.toFixed(1)} / ${totalMb.toFixed(1)} MB` : `Downloading Bedrock server: ${mb.toFixed(1)} MB`);
      });
    }
    log('Extracting Bedrock Dedicated Server...');
    execFileSync('unzip', ['-o', zipPath, '-d', root], { stdio: 'ignore' });
    const binPath = path.join(root, 'bedrock_server');
    if (!fs.existsSync(binPath)) {
      throw new Error('bedrock_server binary missing after extraction');
    }
    fs.chmodSync(binPath, 0o755);
    writeInstalledMarker(root, {
      edition: 'bedrock',
      software: 'Bedrock',
      version: server.version,
      launchKind: 'bedrock',
      installedAt: new Date().toISOString(),
    });
    return { edition: 'bedrock', launchKind: 'bedrock' };
  }

  // Java Edition engines
  const serverJarPath = path.join(root, 'server.jar');
  const cacheJarPath = path.join(
    JAR_CACHE_DIR,
    `${server.software.toLowerCase()}-${server.version.replace(/[^a-zA-Z0-9._-]/g, '_')}.jar`
  );

  if (server.software === 'Quilt') {
    const installers = await fetchJsonStrict<Array<{ url?: string; version?: string }>>(
      'https://meta.quiltmc.org/v3/versions/installer'
    );
    const installerUrl = installers[0]?.url;
    if (!installerUrl) throw new Error('Quilt installer metadata unavailable');
    const installerPath = path.join(root, 'quilt-installer.jar');
    log(`Downloading Quilt installer for Minecraft ${server.version}...`);
    await downloadFileStrict(installerUrl, installerPath);
    log(`Running Quilt server installer for ${server.version}...`);
    await runInstallerJar(
      javaInfo!.javaBin,
      root,
      installerPath,
      ['install', 'server', server.version, '--install-dir=.', '--download-server'],
      log
    );
    if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);
    const quiltLaunch = path.join(root, 'quilt-server-launch.jar');
    if (fs.existsSync(quiltLaunch)) {
      fs.copyFileSync(quiltLaunch, serverJarPath);
    }
    if (!fs.existsSync(serverJarPath)) {
      throw new Error('Quilt server launcher JAR was not generated');
    }
    writeInstalledMarker(root, {
      edition: 'java',
      software: server.software,
      version: server.version,
      launchKind: 'jar',
      jarFile: 'server.jar',
      installedAt: new Date().toISOString(),
    });
    return { edition: 'java', launchKind: 'jar', javaBin: javaInfo!.javaBin, jarFile: 'server.jar' };
  }

  if (server.software === 'NeoForge') {
    const meta = await fetchJsonStrict<{ versions?: string[] }>(
      'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge'
    );
    const mcParts = server.version.split('.');
    const neoPrefix = mcParts[0] === '1' && mcParts[1] ? `${mcParts[1]}.${mcParts[2] || '0'}.` : `${mcParts[0]}.${mcParts[1] || '0'}.`;
    const matching = (meta.versions || []).filter((v) => v.startsWith(neoPrefix));
    const neoVer = matching[matching.length - 1];
    if (!neoVer) {
      throw new Error(`No NeoForge build found for Minecraft ${server.version}`);
    }
    const installerUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(neoVer)}/neoforge-${encodeURIComponent(neoVer)}-installer.jar`;
    const installerPath = path.join(root, 'neoforge-installer.jar');
    log(`Downloading NeoForge ${neoVer} installer for Minecraft ${server.version}...`);
    await downloadFileStrict(installerUrl, installerPath, (mb, total) => {
      log(total ? `Downloading NeoForge: ${mb.toFixed(1)} / ${total.toFixed(1)} MB` : `Downloading NeoForge: ${mb.toFixed(1)} MB`);
    });
    log(`Installing NeoForge ${neoVer} server libraries...`);
    await runInstallerJar(javaInfo!.javaBin, root, installerPath, ['--installServer'], log);
    if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);
    const unixArgsFile = findUnixArgsFile(root);
    if (!unixArgsFile) {
      throw new Error('NeoForge installer completed without unix_args.txt');
    }
    writeInstalledMarker(root, {
      edition: 'java',
      software: server.software,
      version: server.version,
      launchKind: 'unix_args',
      unixArgsFile,
      installedAt: new Date().toISOString(),
    });
    return { edition: 'java', launchKind: 'unix_args', javaBin: javaInfo!.javaBin, unixArgsFile };
  }

  if (server.software === 'Forge') {
    const promos = await fetchJsonStrict<{ promos?: Record<string, string> }>(
      'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
    );
    const forgeBuild =
      promos.promos?.[`${server.version}-recommended`] || promos.promos?.[`${server.version}-latest`];
    if (!forgeBuild) {
      throw new Error(`No Forge build found for Minecraft ${server.version}`);
    }
    const fullVer = `${server.version}-${forgeBuild}`;
    const installerUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(fullVer)}/forge-${encodeURIComponent(fullVer)}-installer.jar`;
    const installerPath = path.join(root, 'forge-installer.jar');
    log(`Downloading Forge ${fullVer} installer...`);
    await downloadFileStrict(installerUrl, installerPath);
    log(`Installing Forge ${fullVer} server...`);
    await runInstallerJar(javaInfo!.javaBin, root, installerPath, ['--installServer'], log);
    if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);

    const unixArgsFile = findUnixArgsFile(root);
    if (unixArgsFile) {
      writeInstalledMarker(root, {
        edition: 'java',
        software: server.software,
        version: server.version,
        launchKind: 'unix_args',
        unixArgsFile,
        installedAt: new Date().toISOString(),
      });
      return { edition: 'java', launchKind: 'unix_args', javaBin: javaInfo!.javaBin, unixArgsFile };
    }
    const legacyForgeJar = fs.readdirSync(root).find((f) => f.startsWith('forge-') && f.endsWith('.jar'));
    if (legacyForgeJar) {
      fs.copyFileSync(path.join(root, legacyForgeJar), serverJarPath);
    }
    if (!fs.existsSync(serverJarPath)) {
      throw new Error('Forge installer completed without runnable server jar');
    }
    writeInstalledMarker(root, {
      edition: 'java',
      software: server.software,
      version: server.version,
      launchKind: 'jar',
      jarFile: 'server.jar',
      installedAt: new Date().toISOString(),
    });
    return { edition: 'java', launchKind: 'jar', javaBin: javaInfo!.javaBin, jarFile: 'server.jar' };
  }

  // Standard single-JAR engines: Paper, Folia, Purpur, Vanilla, Fabric, Spigot, Bukkit
  if (!fs.existsSync(cacheJarPath)) {
    let downloadUrl: string;
    if (server.software === 'Paper') {
      downloadUrl = await resolvePaperOrFoliaDownloadUrl('paper', server.version);
    } else if (server.software === 'Folia') {
      downloadUrl = await resolvePaperOrFoliaDownloadUrl('folia', server.version);
    } else if (server.software === 'Purpur') {
      downloadUrl = `https://api.purpurmc.org/v2/purpur/${encodeURIComponent(server.version)}/latest/download`;
    } else if (server.software === 'Vanilla') {
      downloadUrl = await resolveVanillaDownloadUrl(server.version);
    } else if (server.software === 'Fabric') {
      downloadUrl = await resolveFabricDownloadUrl(server.version);
    } else if (server.software === 'Spigot') {
      downloadUrl = `https://download.getbukkit.org/spigot/spigot-${encodeURIComponent(server.version)}.jar`;
    } else if (server.software === 'Bukkit') {
      downloadUrl = `https://download.getbukkit.org/craftbukkit/craftbukkit-${encodeURIComponent(server.version)}.jar`;
    } else {
      throw new Error(`Unsupported Minecraft software: ${server.software}`);
    }

    log(`Downloading ${server.software} ${server.version} server JAR...`);
    await downloadFileStrict(downloadUrl, cacheJarPath, (mb, total) => {
      log(
        total
          ? `Downloading ${server.software} ${server.version}: ${mb.toFixed(1)} / ${total.toFixed(1)} MB`
          : `Downloading ${server.software} ${server.version}: ${mb.toFixed(1)} MB`
      );
    });
  } else {
    log(`Using cached ${server.software} ${server.version} server JAR...`);
  }

  fs.copyFileSync(cacheJarPath, serverJarPath);
  writeInstalledMarker(root, {
    edition: 'java',
    software: server.software,
    version: server.version,
    launchKind: 'jar',
    jarFile: 'server.jar',
    installedAt: new Date().toISOString(),
  });

  return {
    edition: 'java',
    launchKind: 'jar',
    javaBin: javaInfo!.javaBin,
    jarFile: 'server.jar',
  };
}
