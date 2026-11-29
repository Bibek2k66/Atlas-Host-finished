import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ServerRecord } from '../shared/types.ts';
import {
  calculateDirectoryBytes,
  extractUploadedZipFileAsync,
  getServerRoot,
} from './provisioning.ts';
import { resolveConfinedPath } from './security.ts';
import { DATA_ROOT, store } from './store.ts';

export const UPLOADS_ROOT = path.join(DATA_ROOT, 'uploads');
export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024; // Keep chunks compatible with the original working upload path

export interface UploadSessionMeta {
  uploadId: string;
  serverId: string;
  userId: string;
  directory: string;
  relativePath: string;
  fileName: string;
  fileSize: number;
  extract: boolean;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  status: 'uploading' | 'assembling' | 'completed' | 'error';
  error?: string;
  filesExtracted?: number;
  uploadedLabel?: string;
  createdAt: string;
  updatedAt: string;
}

const sessionCache = new Map<string, UploadSessionMeta>();
const sessionWriteChains = new Map<string, Promise<void>>();

fs.mkdirSync(UPLOADS_ROOT, { recursive: true });

function getUploadDir(uploadId: string): string {
  if (!/^up_[a-f0-9]{16,40}$/.test(uploadId)) {
    throw new Error('Invalid upload session ID');
  }
  return path.join(UPLOADS_ROOT, uploadId);
}

function getMetaPath(uploadId: string): string {
  return path.join(getUploadDir(uploadId), 'meta.json');
}

function persistMeta(meta: UploadSessionMeta): void {
  sessionCache.set(meta.uploadId, meta);
  const metaPath = getMetaPath(meta.uploadId);
  const snapshot = JSON.stringify(meta, null, 2);
  const prev = sessionWriteChains.get(meta.uploadId) || Promise.resolve();
  const next = prev
    .then(async () => {
      const tmp = `${metaPath}.${process.pid}.tmp`;
      await fs.promises.mkdir(path.dirname(metaPath), { recursive: true });
      await fs.promises.writeFile(tmp, snapshot, 'utf8');
      try {
        // Atomic replacement on POSIX and on Windows versions/filesystems that support it.
        await fs.promises.rename(tmp, metaPath);
      } catch (renameError) {
        // Windows can reject replacing an existing destination (for example when
        // antivirus/indexing briefly holds the file). Fall back to a replace.
        try {
          await fs.promises.unlink(metaPath);
        } catch (unlinkError) {
          if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError;
        }
        await fs.promises.rename(tmp, metaPath);
      }
    })
    .catch((error) => {
      // Keep upload metadata failures visible in the local server terminal.
      console.error(`[AtlasHost] Failed to persist upload session ${meta.uploadId}:`, error);
    });
  sessionWriteChains.set(meta.uploadId, next);
}

export function loadUploadMeta(uploadId: string): UploadSessionMeta | null {
  const cached = sessionCache.get(uploadId);
  if (cached) return cached;
  try {
    const metaPath = getMetaPath(uploadId);
    if (!fs.existsSync(metaPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as UploadSessionMeta;
    sessionCache.set(uploadId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeRelativeTarget(directory: string, relativePath: string, fileName: string): {
  cleanDir: string;
  cleanRel: string;
  safeFileName: string;
} {
  const cleanDir = String(directory || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  const rawRel = String(relativePath || fileName || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = rawRel
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[?%*:|"<>]/g, '_'));
  const safeParts = parts.length > 0 ? parts : [path.basename(fileName || 'upload.bin').replace(/[/\\?%*:|"<>]/g, '_')];
  return {
    cleanDir,
    cleanRel: safeParts.join('/'),
    safeFileName: safeParts[safeParts.length - 1],
  };
}

export function initUploadSession(params: {
  server: ServerRecord;
  userId: string;
  directory: string;
  relativePath?: string;
  fileName: string;
  fileSize: number;
  extract: boolean;
  chunkSize?: number;
}): UploadSessionMeta {
  const { server, userId, directory, relativePath, fileName, fileSize, extract } = params;
  if (!Number.isFinite(fileSize) || fileSize < 0) {
    throw new Error('Invalid file size');
  }
  // Hard safety ceiling: 100 GiB per individual file. The admin-configured
  // limit may be lower, but can never raise this physical safety ceiling.
  const hardMaxBytes = 100 * 1024 * 1024 * 1024;
  const settings = store.getSettings();
  const configuredMaxBytes = Math.min(
    hardMaxBytes,
    Math.max(4, Number(settings.maxUploadMb) || 102400) * 1024 * 1024
  );
  if (fileSize > configuredMaxBytes) {
    throw new Error(`File exceeds the configured upload limit of ${(configuredMaxBytes / (1024 * 1024)).toLocaleString()} MB (maximum 100 GB)`);
  }
  if (fileName.toLowerCase().endsWith('.zip')) {
    const configuredZipMaxBytes = Math.min(
      hardMaxBytes,
      Math.max(16, Number(settings.maxZipMb) || 102400) * 1024 * 1024
    );
    if (fileSize > configuredZipMaxBytes) {
      throw new Error(`ZIP exceeds the configured ZIP upload limit of ${(configuredZipMaxBytes / (1024 * 1024)).toLocaleString()} MB (maximum 100 GB)`);
    }
  }
  const chunkSize = Math.min(8 * 1024 * 1024, Math.max(512 * 1024, Number(params.chunkSize) || DEFAULT_CHUNK_SIZE));
  const root = getServerRoot(server.id);
  const { cleanDir, cleanRel, safeFileName } = sanitizeRelativeTarget(
    directory,
    relativePath || fileName,
    fileName
  );
  const destDir = resolveConfinedPath(root, cleanDir);
  resolveConfinedPath(destDir, cleanRel);

  const currentBytes = calculateDirectoryBytes(root);
  const projectedMb = (currentBytes + fileSize) / (1024 * 1024);
  if (projectedMb > server.diskLimitMb) {
    throw new Error(
      `Upload exceeds your ${(server.diskLimitMb / 1024).toFixed(0)} GB (${server.diskLimitMb} MB) server storage quota`
    );
  }

  const totalChunks = Math.max(1, Math.ceil(fileSize / chunkSize));
  const uploadId = `up_${crypto.randomBytes(12).toString('hex')}`;
  const upDir = getUploadDir(uploadId);
  fs.mkdirSync(upDir, { recursive: true });

  const nowIso = new Date().toISOString();
  const meta: UploadSessionMeta = {
    uploadId,
    serverId: server.id,
    userId,
    directory: cleanDir,
    relativePath: cleanRel,
    fileName: safeFileName,
    fileSize,
    extract: Boolean(extract),
    chunkSize,
    totalChunks,
    uploadedChunks: [],
    status: 'uploading',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  persistMeta(meta);
  return meta;
}

export async function saveUploadChunk(
  uploadId: string,
  index: number,
  chunkBuffer: Buffer
): Promise<UploadSessionMeta> {
  const meta = loadUploadMeta(uploadId);
  if (!meta) {
    throw new Error('Upload session not found or expired');
  }
  if (!Number.isInteger(index) || index < 0 || index >= meta.totalChunks) {
    throw new Error(`Invalid chunk index ${index}`);
  }
  if (meta.status === 'completed') {
    return meta;
  }

  const upDir = getUploadDir(uploadId);
  await fs.promises.mkdir(upDir, { recursive: true });
  const chunkPath = path.join(upDir, `chunk_${index}.part`);
  const tmpPath = `${chunkPath}.tmp`;
  await fs.promises.writeFile(tmpPath, chunkBuffer);
  await fs.promises.rename(tmpPath, chunkPath);

  if (!meta.uploadedChunks.includes(index)) {
    meta.uploadedChunks.push(index);
    meta.uploadedChunks.sort((a, b) => a - b);
  }
  meta.updatedAt = new Date().toISOString();
  persistMeta(meta);
  return meta;
}

export async function assembleAndFinalizeUpload(
  uploadId: string,
  actorUsername: string,
  onComplete: (result: {
    server: ServerRecord;
    meta: UploadSessionMeta;
    uploadedLabel: string;
    destDir: string;
  }) => void
): Promise<UploadSessionMeta> {
  const meta = loadUploadMeta(uploadId);
  if (!meta) {
    throw new Error('Upload session not found');
  }
  if (meta.status === 'completed' || meta.status === 'assembling') {
    return meta;
  }

  for (let i = 0; i < meta.totalChunks; i += 1) {
    const chunkPath = path.join(getUploadDir(uploadId), `chunk_${i}.part`);
    if (!fs.existsSync(chunkPath)) {
      throw new Error(`Missing chunk ${i + 1} of ${meta.totalChunks}`);
    }
  }

  meta.status = 'assembling';
  meta.error = undefined;
  meta.updatedAt = new Date().toISOString();
  persistMeta(meta);

  void (async () => {
    const upDir = getUploadDir(uploadId);
    const mergedTmpPath = path.join(upDir, 'merged.bin');
    try {
      const server = store.getServerById(meta.serverId);
      if (!server) throw new Error('Target server no longer exists');

      const root = getServerRoot(server.id);
      const destDir = resolveConfinedPath(root, meta.directory);
      const finalTarget = resolveConfinedPath(destDir, meta.relativePath);
      fs.mkdirSync(path.dirname(finalTarget), { recursive: true });

      // Stream all chunks sequentially into mergedTmpPath
      const writer = fs.createWriteStream(mergedTmpPath);
      for (let i = 0; i < meta.totalChunks; i += 1) {
        const chunkPath = path.join(upDir, `chunk_${i}.part`);
        await new Promise<void>((resolve, reject) => {
          const reader = fs.createReadStream(chunkPath);
          reader.on('error', reject);
          reader.on('end', resolve);
          reader.pipe(writer, { end: false });
        });
      }
      await new Promise<void>((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
        writer.end();
      });

      const currentBytes = calculateDirectoryBytes(root);
      const mergedSize = fs.statSync(mergedTmpPath).size;
      if ((currentBytes + mergedSize) / (1024 * 1024) > server.diskLimitMb) {
        throw new Error(
          `Upload exceeds your ${(server.diskLimitMb / 1024).toFixed(0)} GB (${server.diskLimitMb} MB) server storage quota`
        );
      }

      let label = meta.relativePath;
      if (meta.extract && meta.fileName.toLowerCase().endsWith('.zip')) {
        const relDir = path.posix.dirname(meta.relativePath);
        const targetSubDir =
          relDir && relDir !== '.' ? path.posix.join(meta.directory, relDir) : meta.directory;
        const ext = await extractUploadedZipFileAsync(
          server.id,
          mergedTmpPath,
          targetSubDir,
          server.diskLimitMb
        );
        meta.filesExtracted = ext.filesExtracted;
        label = `${meta.relativePath} (${ext.filesExtracted} extracted)`;
        try {
          fs.unlinkSync(mergedTmpPath);
        } catch {
          // ignore
        }
      } else {
        try {
          fs.renameSync(mergedTmpPath, finalTarget);
        } catch {
          await fs.promises.copyFile(mergedTmpPath, finalTarget);
          await fs.promises.unlink(mergedTmpPath).catch(() => {});
        }
      }

      meta.status = 'completed';
      meta.uploadedLabel = label;
      meta.updatedAt = new Date().toISOString();
      persistMeta(meta);

      // Remove chunk files to free space immediately while retaining meta.json briefly
      for (let i = 0; i < meta.totalChunks; i += 1) {
        fs.promises.unlink(path.join(upDir, `chunk_${i}.part`)).catch(() => {});
      }

      onComplete({ server, meta, uploadedLabel: label, destDir: meta.directory });

      setTimeout(() => {
        sessionCache.delete(uploadId);
        fs.promises.rm(upDir, { recursive: true, force: true }).catch(() => {});
      }, 15 * 60 * 1000);
    } catch (err) {
      meta.status = 'error';
      meta.error = (err as Error).message || 'Upload assembly failed';
      meta.updatedAt = new Date().toISOString();
      persistMeta(meta);
      fs.promises.unlink(mergedTmpPath).catch(() => {});
    }
  })();

  return meta;
}

export function cancelUploadSession(uploadId: string): void {
  sessionCache.delete(uploadId);
  try {
    const dir = getUploadDir(uploadId);
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

// Cleanup stale upload sessions older than 24h on boot
export function cleanupStaleUploads(): void {
  try {
    if (!fs.existsSync(UPLOADS_ROOT)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(UPLOADS_ROOT)) {
      const full = path.join(UPLOADS_ROOT, entry);
      try {
        const st = fs.statSync(full);
        if (st.isDirectory() && now - st.mtimeMs > 24 * 60 * 60 * 1000) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}
