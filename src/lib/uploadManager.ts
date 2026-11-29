import type { ServerWithMetrics } from '../../shared/types.ts';
import { getAuthToken } from './api.ts';

export type UploadJobStatus =
  | 'queued'
  | 'uploading'
  | 'assembling'
  | 'completed'
  | 'error'
  | 'paused';

export interface UploadJobSnapshot {
  id: string;
  uploadId?: string;
  serverId: string;
  directory: string;
  relativePath: string;
  fileName: string;
  fileSize: number;
  extract: boolean;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  status: UploadJobStatus;
  error?: string;
  bytesUploaded: number;
  speedBps: number;
  uploadedLabel?: string;
  createdAt: number;
}

interface PersistedUploadRecord extends UploadJobSnapshot {
  fileBlob: Blob;
}

interface UploadInitResponse {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  status: 'uploading' | 'assembling' | 'completed' | 'error';
}

interface UploadStatusResponse {
  uploadId: string;
  status: 'uploading' | 'assembling' | 'completed' | 'error';
  uploadedChunks: number[];
  totalChunks: number;
  error?: string;
  filesExtracted?: number;
  uploadedLabel?: string;
  server?: ServerWithMetrics;
}

const DB_NAME = 'atlas_upload_queue_v1';
const STORE_NAME = 'jobs';
const DEFAULT_CLIENT_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks
const MAX_PARALLEL_TRANSFERS = 6;
const MAX_CHUNK_RETRIES = 3;

export async function collectDroppedFiles(
  dataTransfer: DataTransfer
): Promise<Array<{ file: File; relativePath: string }>> {
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((item) =>
      typeof (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null })
        .webkitGetAsEntry === 'function'
        ? (
            item as DataTransferItem & { webkitGetAsEntry: () => FileSystemEntry | null }
          ).webkitGetAsEntry()
        : null
    )
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length === 0) {
    return Array.from(dataTransfer.files || []).map((file) => ({
      file,
      relativePath:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    }));
  }

  const collected: Array<{ file: File; relativePath: string }> = [];

  async function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
    const out: FileSystemEntry[] = [];
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (!batch || batch.length === 0) break;
      out.push(...batch);
    }
    return out;
  }

  async function walkEntry(entry: FileSystemEntry, prefix: string): Promise<void> {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject);
      });
      const rel = prefix ? `${prefix}/${file.name}` : file.name;
      collected.push({ file, relativePath: rel });
      return;
    }
    if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const children = await readAllEntries(reader);
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      for (const child of children) {
        await walkEntry(child, nextPrefix);
      }
    }
  }

  for (const entry of entries) {
    await walkEntry(entry, '');
  }

  return collected;
}

class PersistentUploadManager {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private jobs = new Map<string, PersistedUploadRecord>();
  private listeners = new Set<(jobs: UploadJobSnapshot[]) => void>();
  private completedListeners = new Set<
    (event: { serverId: string; job: UploadJobSnapshot; server?: ServerWithMetrics }) => void
  >();
  private activeControllers = new Map<string, Set<AbortController | XMLHttpRequest>>();
  private inFlightBytesByJob = new Map<string, Map<number, number>>();
  private speedWindows = new Map<string, Array<{ ts: number; bytes: number }>>();
  private lastDeltaSnapshot = new Map<string, number>();
  private processingLoopRunning = false;
  private activeJobIds = new Set<string>();
  private activeWorkersCount = 0;
  private hydrated = false;

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open upload queue DB'));
    });
    return this.dbPromise;
  }

  private async idbGetAll(): Promise<PersistedUploadRecord[]> {
    try {
      const db = await this.openDb();
      return await new Promise<PersistedUploadRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as PersistedUploadRecord[]) || []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  private async idbPut(record: PersistedUploadRecord): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Fallback: if browser refuses cloning File directly, convert to raw Blob
      try {
        const buf = await record.fileBlob.arrayBuffer();
        const fallbackBlob = new Blob([buf], {
          type: record.fileBlob.type || 'application/octet-stream',
        });
        const cloned: PersistedUploadRecord = { ...record, fileBlob: fallbackBlob };
        const db = await this.openDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(cloned);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        this.jobs.set(record.id, cloned);
      } catch {
        // IndexedDB quota or disabled mode — keep in memory
      }
    }
  }

  private async idbDelete(id: string): Promise<void> {
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  }

  private toSnapshot(rec: PersistedUploadRecord): UploadJobSnapshot {
    const { fileBlob: _blob, ...snap } = rec;
    return {
      ...snap,
      uploadedChunks: [...snap.uploadedChunks],
    };
  }

  public getJobs(): UploadJobSnapshot[] {
    return Array.from(this.jobs.values())
      .map((r) => this.toSnapshot(r))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  private emit(): void {
    const snapshot = this.getJobs();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener failure
      }
    }
  }

  public subscribe(listener: (jobs: UploadJobSnapshot[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.getJobs());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onCompleted(
    listener: (event: {
      serverId: string;
      job: UploadJobSnapshot;
      server?: ServerWithMetrics;
    }) => void
  ): () => void {
    this.completedListeners.add(listener);
    return () => {
      this.completedListeners.delete(listener);
    };
  }

  private buildHeaders(json = false): HeadersInit {
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
    };
    const token = getAuthToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    if (json) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  private async apiJson<T>(url: string, options: RequestInit = {}): Promise<{ status: number; data: T }> {
    const res = await fetch(url, {
      ...options,
      credentials: 'include',
      headers: {
        ...this.buildHeaders(Boolean(options.body)),
        ...(options.headers || {}),
      },
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
        status?: number;
      };
      err.status = res.status;
      throw err;
    }
    return { status: res.status, data };
  }

  public async enqueueFiles(
    serverId: string,
    directory: string,
    items: Array<{ file: File; relativePath?: string }>,
    extract: boolean
  ): Promise<void> {
    const createdRecords: PersistedUploadRecord[] = [];
    const now = Date.now();
    for (let i = 0; i < items.length; i += 1) {
      const { file, relativePath } = items[i];
      const rel = (
        relativePath ||
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name
      )
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      const chunkSize = DEFAULT_CLIENT_CHUNK_SIZE;
      const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
      const id = `job_${now}_${i}_${Math.random().toString(36).slice(2, 8)}`;
      const rec: PersistedUploadRecord = {
        id,
        serverId,
        directory,
        relativePath: rel,
        fileName: file.name,
        fileSize: file.size,
        extract,
        chunkSize,
        totalChunks,
        uploadedChunks: [],
        status: 'queued',
        bytesUploaded: 0,
        speedBps: 0,
        createdAt: now + i,
        fileBlob: file,
      };
      this.jobs.set(id, rec);
      createdRecords.push(rec);
    }
    this.emit();
    await Promise.all(createdRecords.map((rec) => this.idbPut(rec)));
    void this.pumpQueue();
  }

  public async resumeAll(): Promise<void> {
    if (!this.hydrated) {
      this.hydrated = true;
      const stored = await this.idbGetAll();
      for (const rec of stored) {
        if (rec.status === 'completed') {
          await this.idbDelete(rec.id);
          continue;
        }
        if (!this.jobs.has(rec.id)) {
          // Reset transient in-memory speed on reload
          rec.speedBps = 0;
          if (rec.status === 'uploading') {
            rec.status = 'queued';
          }
          this.jobs.set(rec.id, rec);
        }
      }
      this.emit();
    }
    void this.pumpQueue();
  }

  public async retryJob(jobId: string): Promise<void> {
    const rec = this.jobs.get(jobId);
    if (!rec) return;
    rec.status = 'queued';
    rec.error = undefined;
    rec.speedBps = 0;
    await this.idbPut(rec);
    this.emit();
    void this.pumpQueue();
  }

  public async cancelJob(jobId: string): Promise<void> {
    const rec = this.jobs.get(jobId);
    const handles = this.activeControllers.get(jobId);
    if (handles) {
      for (const h of handles) {
        try {
          if (h instanceof XMLHttpRequest) h.abort();
          else h.abort();
        } catch {
          // ignore
        }
      }
      this.activeControllers.delete(jobId);
    }
    this.activeJobIds.delete(jobId);
    this.inFlightBytesByJob.delete(jobId);
    this.speedWindows.delete(jobId);
    this.lastDeltaSnapshot.delete(jobId);
    this.jobs.delete(jobId);
    this.emit();
    await this.idbDelete(jobId);

    if (rec?.uploadId) {
      fetch(
        `/api/servers/${encodeURIComponent(rec.serverId)}/files/upload/${encodeURIComponent(rec.uploadId)}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: this.buildHeaders(false),
        }
      ).catch(() => {});
    }
  }

  public async clearFinished(): Promise<void> {
    const toDelete: string[] = [];
    for (const rec of this.jobs.values()) {
      if (rec.status === 'completed' || rec.status === 'error') {
        toDelete.push(rec.id);
      }
    }
    for (const id of toDelete) {
      this.jobs.delete(id);
      await this.idbDelete(id);
    }
    this.emit();
  }

  private registerHandle(jobId: string, handle: AbortController | XMLHttpRequest): void {
    let set = this.activeControllers.get(jobId);
    if (!set) {
      set = new Set();
      this.activeControllers.set(jobId, set);
    }
    set.add(handle);
  }

  private unregisterHandle(jobId: string, handle: AbortController | XMLHttpRequest): void {
    this.activeControllers.get(jobId)?.delete(handle);
  }

  private computeDoneBytes(rec: PersistedUploadRecord): number {
    if (rec.fileSize === 0) return 0;
    let total = 0;
    for (const idx of rec.uploadedChunks) {
      const start = idx * rec.chunkSize;
      const end = Math.min(rec.fileSize, start + rec.chunkSize);
      total += Math.max(0, end - start);
    }
    const inflight = this.inFlightBytesByJob.get(rec.id);
    if (inflight) {
      for (const [idx, loaded] of inflight.entries()) {
        if (!rec.uploadedChunks.includes(idx)) {
          total += loaded;
        }
      }
    }
    return Math.min(rec.fileSize, total);
  }

  private updateTransferProgress(rec: PersistedUploadRecord): void {
    const now = Date.now();
    const currentBytes = this.computeDoneBytes(rec);
    const prevBytes = this.lastDeltaSnapshot.get(rec.id) ?? currentBytes;
    const delta = Math.max(0, currentBytes - prevBytes);
    this.lastDeltaSnapshot.set(rec.id, currentBytes);

    let win = this.speedWindows.get(rec.id);
    if (!win) {
      win = [];
      this.speedWindows.set(rec.id, win);
    }
    if (delta > 0) {
      win.push({ ts: now, bytes: delta });
    }
    const cutoff = now - 2500;
    while (win.length > 0 && win[0].ts < cutoff) {
      win.shift();
    }
    const sum = win.reduce((acc, item) => acc + item.bytes, 0);
    const spanSec = win.length > 1 ? Math.max(0.4, (now - win[0].ts) / 1000) : 1;

    rec.bytesUploaded = currentBytes;
    rec.speedBps = rec.status === 'uploading' ? Math.round(sum / spanSec) : 0;
    this.emit();
  }

  private async pumpQueue(): Promise<void> {
    if (this.processingLoopRunning) return;
    this.processingLoopRunning = true;
    try {
      while (true) {
        const pending = Array.from(this.jobs.values())
          .filter(
            (r) =>
              !this.activeJobIds.has(r.id) &&
              (r.status === 'queued' || r.status === 'assembling')
          )
          .sort((a, b) => a.createdAt - b.createdAt);

        if (pending.length === 0) break;

        // If files are small, process multiple concurrently; if large, focus 6 workers on 1-2 files
        const nextJob = pending[0];
        const isLarge = nextJob.fileSize > nextJob.chunkSize;
        if (this.activeJobIds.size >= 4 || (this.activeJobIds.size >= 1 && isLarge && this.activeWorkersCount >= 4)) {
          await new Promise((r) => setTimeout(r, 80));
          continue;
        }

        this.activeJobIds.add(nextJob.id);
        void this.processSingleJob(nextJob).finally(() => {
          this.activeJobIds.delete(nextJob.id);
          void this.pumpQueue();
        });
      }
    } finally {
      this.processingLoopRunning = false;
    }
  }

  private async processSingleJob(rec: PersistedUploadRecord): Promise<void> {
    try {
      // 1. If we already have an uploadId (e.g. after browser refresh), verify its server state
      if (rec.uploadId) {
        try {
          const { data: statusRes } = await this.apiJson<UploadStatusResponse>(
            `/api/servers/${encodeURIComponent(rec.serverId)}/files/upload/${encodeURIComponent(rec.uploadId)}/status`
          );
          if (statusRes.status === 'completed') {
            this.handleJobCompletion(rec, statusRes);
            return;
          }
          if (statusRes.status === 'assembling') {
            rec.status = 'assembling';
            rec.uploadedChunks = statusRes.uploadedChunks || rec.uploadedChunks;
            rec.bytesUploaded = rec.fileSize;
            rec.speedBps = 0;
            await this.idbPut(rec);
            this.emit();
            await this.pollUntilCompleted(rec);
            return;
          }
          if (statusRes.status === 'uploading') {
            rec.uploadedChunks = statusRes.uploadedChunks || [];
            rec.totalChunks = statusRes.totalChunks || rec.totalChunks;
          } else if (statusRes.status === 'error') {
            // Re-init fresh upload session cleanly
            rec.uploadId = undefined;
            rec.uploadedChunks = [];
          }
        } catch (err) {
          const status = (err as { status?: number }).status;
          if (status === 404) {
            rec.uploadId = undefined;
            rec.uploadedChunks = [];
          } else {
            throw err;
          }
        }
      }

      // 2. Initialize server upload session if needed
      if (!rec.uploadId) {
        const { data: initRes } = await this.apiJson<UploadInitResponse>(
          `/api/servers/${encodeURIComponent(rec.serverId)}/files/upload/init`,
          {
            method: 'POST',
            body: JSON.stringify({
              directory: rec.directory,
              relativePath: rec.relativePath,
              fileName: rec.fileName,
              fileSize: rec.fileSize,
              extract: rec.extract,
              chunkSize: rec.chunkSize,
            }),
          }
        );
        if (!this.jobs.has(rec.id)) return;
        rec.uploadId = initRes.uploadId;
        rec.chunkSize = initRes.chunkSize;
        rec.totalChunks = initRes.totalChunks;
        rec.uploadedChunks = initRes.uploadedChunks || [];
      }

      rec.status = 'uploading';
      rec.error = undefined;
      this.lastDeltaSnapshot.set(rec.id, this.computeDoneBytes(rec));
      await this.idbPut(rec);
      this.emit();

      // 3. Upload missing chunks in parallel (6x concurrency)
      const uploadedSet = new Set(rec.uploadedChunks);
      const missingIndices: number[] = [];
      for (let i = 0; i < rec.totalChunks; i += 1) {
        if (!uploadedSet.has(i)) missingIndices.push(i);
      }

      if (missingIndices.length > 0) {
        await this.uploadChunksParallel(rec, missingIndices);
      }
      if (!this.jobs.has(rec.id)) return;

      // 4. Trigger background assembly / ZIP extraction & poll until done
      rec.status = 'assembling';
      rec.bytesUploaded = rec.fileSize;
      rec.speedBps = 0;
      await this.idbPut(rec);
      this.emit();

      const { data: completeRes } = await this.apiJson<UploadStatusResponse>(
        `/api/servers/${encodeURIComponent(rec.serverId)}/files/upload/${encodeURIComponent(rec.uploadId!)}/complete`,
        { method: 'POST', body: JSON.stringify({}) }
      );

      if (completeRes.status === 'completed') {
        this.handleJobCompletion(rec, completeRes);
        return;
      }
      if (completeRes.status === 'error') {
        throw new Error(completeRes.error || 'Upload finalization failed');
      }

      await this.pollUntilCompleted(rec);
    } catch (err) {
      if (!this.jobs.has(rec.id)) return; // Cancelled by user
      const msg = (err as Error).message || 'Upload failed';
      rec.status = 'error';
      rec.error = msg;
      rec.speedBps = 0;
      await this.idbPut(rec);
      this.emit();
    }
  }

  private async uploadChunksParallel(
    rec: PersistedUploadRecord,
    missingIndices: number[]
  ): Promise<void> {
    let cursor = 0;
    let firstError: Error | null = null;
    const workerCount = Math.min(MAX_PARALLEL_TRANSFERS, missingIndices.length);

    const runWorker = async () => {
      while (cursor < missingIndices.length && !firstError && this.jobs.has(rec.id)) {
        // Respect global worker cap across concurrent files
        if (this.activeWorkersCount >= MAX_PARALLEL_TRANSFERS) {
          await new Promise((r) => setTimeout(r, 25));
          continue;
        }
        const chunkIndex = missingIndices[cursor++];
        this.activeWorkersCount += 1;
        try {
          await this.uploadSingleChunkWithRetry(rec, chunkIndex);
        } catch (err) {
          if (!firstError) firstError = err as Error;
        } finally {
          this.activeWorkersCount = Math.max(0, this.activeWorkersCount - 1);
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    if (firstError) throw firstError;
  }

  private async uploadSingleChunkWithRetry(
    rec: PersistedUploadRecord,
    chunkIndex: number
  ): Promise<void> {
    let attempt = 0;
    while (true) {
      if (!this.jobs.has(rec.id)) {
        throw new Error('Upload cancelled');
      }
      try {
        await this.uploadSingleChunkOnce(rec, chunkIndex);
        return;
      } catch (err) {
        if (!this.jobs.has(rec.id)) {
          throw new Error('Upload cancelled');
        }
        attempt += 1;
        if (attempt > MAX_CHUNK_RETRIES) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
      }
    }
  }

  private uploadSingleChunkOnce(
    rec: PersistedUploadRecord,
    chunkIndex: number
  ): Promise<void> {
    const start = chunkIndex * rec.chunkSize;
    const end = Math.min(rec.fileSize, start + rec.chunkSize);
    const slice = rec.fileBlob.slice(start, end);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      this.registerHandle(rec.id, xhr);

      let map = this.inFlightBytesByJob.get(rec.id);
      if (!map) {
        map = new Map();
        this.inFlightBytesByJob.set(rec.id, map);
      }

      xhr.open(
        'PUT',
        `/api/servers/${encodeURIComponent(rec.serverId)}/files/upload/${encodeURIComponent(rec.uploadId!)}/chunk/${chunkIndex}`
      );
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      const token = getAuthToken();
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && this.jobs.has(rec.id)) {
          this.inFlightBytesByJob.get(rec.id)?.set(chunkIndex, ev.loaded);
          this.updateTransferProgress(rec);
        }
      };

      xhr.onload = () => {
        this.unregisterHandle(rec.id, xhr);
        this.inFlightBytesByJob.get(rec.id)?.delete(chunkIndex);
        let data: { error?: string } = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          // ignore
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          if (!rec.uploadedChunks.includes(chunkIndex)) {
            rec.uploadedChunks.push(chunkIndex);
            rec.uploadedChunks.sort((a, b) => a - b);
          }
          this.updateTransferProgress(rec);
          // Persist chunk completion periodically (every 2 chunks or last chunk)
          if (rec.uploadedChunks.length % 2 === 0 || rec.uploadedChunks.length === rec.totalChunks) {
            void this.idbPut(rec);
          }
          resolve();
        } else {
          reject(new Error(data.error || `Chunk ${chunkIndex + 1} failed (${xhr.status})`));
        }
      };

      xhr.onerror = () => {
        this.unregisterHandle(rec.id, xhr);
        this.inFlightBytesByJob.get(rec.id)?.delete(chunkIndex);
        reject(new Error(`Network error sending chunk ${chunkIndex + 1}`));
      };

      xhr.onabort = () => {
        this.unregisterHandle(rec.id, xhr);
        this.inFlightBytesByJob.get(rec.id)?.delete(chunkIndex);
        reject(new Error('Upload cancelled'));
      };

      xhr.send(slice);
    });
  }

  private async pollUntilCompleted(rec: PersistedUploadRecord): Promise<void> {
    while (this.jobs.has(rec.id)) {
      await new Promise((r) => setTimeout(r, 700));
      if (!this.jobs.has(rec.id)) return;
      const { data: statusRes } = await this.apiJson<UploadStatusResponse>(
        `/api/servers/${encodeURIComponent(rec.serverId)}/files/upload/${encodeURIComponent(rec.uploadId!)}/status`
      );
      if (statusRes.status === 'completed') {
        this.handleJobCompletion(rec, statusRes);
        return;
      }
      if (statusRes.status === 'error') {
        throw new Error(statusRes.error || 'Upload finalization failed');
      }
    }
  }

  private handleJobCompletion(rec: PersistedUploadRecord, statusRes: UploadStatusResponse): void {
    rec.status = 'completed';
    rec.bytesUploaded = rec.fileSize;
    rec.speedBps = 0;
    rec.uploadedLabel = statusRes.uploadedLabel || rec.relativePath;
    rec.error = undefined;
    this.inFlightBytesByJob.delete(rec.id);
    this.speedWindows.delete(rec.id);
    this.lastDeltaSnapshot.delete(rec.id);
    this.emit();

    const snap = this.toSnapshot(rec);
    for (const cb of this.completedListeners) {
      try {
        cb({ serverId: rec.serverId, job: snap, server: statusRes.server });
      } catch {
        // ignore
      }
    }

    void this.idbDelete(rec.id);
    setTimeout(() => {
      if (this.jobs.get(rec.id)?.status === 'completed') {
        this.jobs.delete(rec.id);
        this.emit();
      }
    }, 4000);
  }
}

export const uploadManager = new PersistentUploadManager();
