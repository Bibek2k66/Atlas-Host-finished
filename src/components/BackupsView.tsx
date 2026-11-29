import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Clock,
  Download,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { BackupEntry, FileEntry, ServerWithMetrics } from '../../shared/types.ts';

interface BackupsViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function BackupsView({ server, onServerUpdate, onNotify }: BackupsViewProps) {
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [schedule, setSchedule] = useState<'off' | '6h' | 'daily' | 'weekly'>(
    server.autoBackupSchedule || 'off'
  );
  const [retentionCount, setRetentionCount] = useState<number>(server.backupRetentionCount || 5);
  const [storageLimitMb, setStorageLimitMb] = useState<number>(4096);
  const [loading, setLoading] = useState(true);

  const [label, setLabel] = useState('manual-snapshot');
  const [scope, setScope] = useState<'full' | 'world' | 'selected'>('full');
  const [rootEntries, setRootEntries] = useState<FileEntry[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [verifyMap, setVerifyMap] = useState<Record<string, { valid: boolean; sha256: string }>>({});
  const uploadRef = useRef<HTMLInputElement>(null);

  async function loadBackups() {
    setLoading(true);
    try {
      const [bRes, fRes] = await Promise.all([
        api.listBackups(server.id),
        api.listFiles(server.id, ''),
      ]);
      setBackups(bRes.backups);
      setSchedule(bRes.schedule);
      setRetentionCount(bRes.retentionCount);
      setStorageLimitMb(bRes.storageLimitMb);
      setRootEntries(fRes.entries);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBackups();
  }, [server.id]);

  async function handleCreateBackup(e: React.FormEvent) {
    e.preventDefault();
    if (scope === 'selected' && selectedPaths.length === 0) {
      onNotify('Select at least one file or folder for a custom backup', true);
      return;
    }
    setCreating(true);
    try {
      const res = await api.createBackup(server.id, {
        label,
        scope,
        selectedPaths: scope === 'selected' ? selectedPaths : undefined,
      });
      setBackups(res.backups);
      onServerUpdate(res.server);
      onNotify(`Created ZIP backup "${res.backup.name}" (${res.backup.sizeMb.toFixed(2)} MB)`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveSchedule(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await api.updateBackupSchedule(server.id, {
        autoBackupSchedule: schedule,
        backupRetentionCount: retentionCount,
      });
      onServerUpdate(res.server);
      onNotify(`Updated auto-backup policy (${schedule}, retain ${retentionCount})`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleUploadZip(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadBackupZip(server.id, file);
      setBackups(res.backups);
      onServerUpdate(res.server);
      onNotify(`Uploaded backup "${res.backup.name}"`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      e.target.value = '';
    }
  }

  async function handleVerify(backupId: string) {
    try {
      const res = await api.verifyBackup(server.id, backupId);
      setBackups(res.backups);
      setVerifyMap((prev) => ({
        ...prev,
        [backupId]: { valid: res.verification.valid, sha256: res.verification.actualSha256 },
      }));
      onNotify(
        res.verification.valid ? 'Backup SHA-256 integrity verified' : 'Backup checksum mismatch',
        !res.verification.valid
      );
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!renaming) return;
    try {
      const res = await api.renameBackup(server.id, renaming.id, renaming.name);
      setBackups(res.backups);
      setRenaming(null);
      onNotify('Renamed backup');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleRestore(backupId: string) {
    try {
      const res = await api.restoreBackup(server.id, backupId);
      onServerUpdate(res.server);
      onNotify('Restored server directory from backup');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDelete(backupId: string) {
    try {
      const res = await api.deleteBackup(server.id, backupId);
      setBackups(res.backups);
      onServerUpdate(res.server);
      onNotify('Deleted backup');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  const usedBackupMb = backups.reduce((sum, b) => sum + b.sizeMb, 0);
  const quotaPct = Math.min(100, (usedBackupMb / Math.max(1, storageLimitMb)) * 100);

  return (
    <div className="space-y-6">
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Archive className="w-5 h-5 text-emerald-500" />
          <div>
            <h2 className="font-display text-base font-semibold">ZIP Backups &amp; Recovery</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Create full, world-only, or custom ZIP backups with SHA-256 verification and automatic retention.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right text-xs font-mono">
            <div>
              {usedBackupMb.toFixed(2)} / {storageLimitMb} MB
            </div>
            <div className="w-36 h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden mt-1">
              <div className="h-full bg-emerald-500" style={{ width: `${quotaPct}%` }} />
            </div>
          </div>
          <input
            ref={uploadRef}
            type="file"
            accept=".zip"
            onChange={handleUploadZip}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="px-3.5 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-blue-500" />
            <span>Upload ZIP Backup</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Manual ZIP Backup Creator */}
        <form onSubmit={handleCreateBackup} className="lg:col-span-2 obsidian-panel rounded-xl p-5 space-y-4">
          <h3 className="font-display text-sm font-semibold">Create Manual ZIP Backup</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Backup Name</label>
              <input
                type="text"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Backup Scope</label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as 'full' | 'world' | 'selected')}
                className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              >
                <option value="full">Complete Server Directory</option>
                <option value="world">World Dimensions Only</option>
                <option value="selected">Select Individual Files / Folders</option>
              </select>
            </div>
          </div>

          {scope === 'selected' && (
            <div className="rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-3 max-h-40 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {rootEntries.map((entry) => (
                <label key={entry.path} className="flex items-center gap-2 cursor-pointer truncate">
                  <input
                    type="checkbox"
                    checked={selectedPaths.includes(entry.path)}
                    onChange={(e) =>
                      setSelectedPaths((prev) =>
                        e.target.checked
                          ? [...prev, entry.path]
                          : prev.filter((p) => p !== entry.path)
                      )
                    }
                    className="accent-emerald-500"
                  />
                  <span className="font-mono truncate">
                    {entry.isDirectory ? `${entry.name}/` : entry.name}
                  </span>
                </label>
              ))}
            </div>
          )}

          <button
            type="submit"
            disabled={creating}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
          >
            {creating ? 'Compressing ZIP...' : 'Create ZIP Backup'}
          </button>
        </form>

        {/* Auto-Backup Schedule */}
        <form onSubmit={handleSaveSchedule} className="obsidian-panel rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-blue-500" />
            <h3 className="font-display text-sm font-semibold">Auto-Backup Schedule</h3>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Frequency</label>
            <select
              value={schedule}
              onChange={(e) => setSchedule(e.target.value as 'off' | '6h' | 'daily' | 'weekly')}
              className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
            >
              <option value="off">Disabled</option>
              <option value="6h">Every 6 Hours</option>
              <option value="daily">Daily (24 Hours)</option>
              <option value="weekly">Weekly (7 Days)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Retention Limit (Keep Latest)</label>
            <input
              type="number"
              min={1}
              max={50}
              value={retentionCount}
              onChange={(e) => setRetentionCount(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
          >
            Save Schedule
          </button>
        </form>
      </div>

      {renaming && (
        <form
          onSubmit={handleRenameSubmit}
          className="obsidian-panel border-blue-500/40 rounded-xl p-3 flex items-center gap-3"
        >
          <span className="text-xs text-zinc-500">Rename backup:</span>
          <input
            type="text"
            required
            value={renaming.name}
            onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
            className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white"
          >
            Save Name
          </button>
          <button type="button" onClick={() => setRenaming(null)} className="p-1 text-zinc-400">
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* Backup History Table */}
      <div className="obsidian-panel rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/90 text-xs font-semibold">
          Backup History ({backups.length})
        </div>
        {loading ? (
          <div className="p-8 text-center text-xs text-zinc-500">Loading backups...</div>
        ) : backups.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">
            No backups found yet. Create a manual ZIP backup above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500">
                  <th className="py-2.5 px-4 font-medium">Name</th>
                  <th className="py-2.5 px-3 font-medium">Scope &amp; Integrity</th>
                  <th className="py-2.5 px-3 font-medium text-right">Size</th>
                  <th className="py-2.5 px-3 font-medium text-right">Created</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {backups.map((b) => {
                  const verifyInfo = verifyMap[b.id];
                  return (
                    <tr key={b.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70">
                      <td className="py-2.5 px-4">
                        <div className="font-medium">{b.name}</div>
                        <div className="font-mono text-[11px] text-zinc-500">
                          {b.fileName} · {b.isAuto ? 'Auto' : 'Manual'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono capitalize">
                          {b.scope} ·{' '}
                          <span className={b.verified ? 'text-emerald-500' : 'text-amber-500'}>
                            {b.verified ? 'Verified' : b.status}
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-zinc-500 truncate max-w-[220px]">
                          SHA256: {(verifyInfo?.sha256 || b.checksumSha256 || 'pending').slice(0, 18)}...
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {b.sizeMb.toFixed(2)} MB
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-zinc-500 tabular-nums">
                        {b.createdAt.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleVerify(b.id)}
                            title="Verify SHA-256 Integrity"
                            className="px-2 py-1 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            {verifyInfo?.valid || b.verified ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <ShieldCheck className="w-3 h-3 text-blue-500" />
                            )}
                            <span>Verify</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              api
                                .downloadBackup(server.id, b.id)
                                .catch((err) => onNotify((err as Error).message, true))
                            }
                            title="Download ZIP"
                            className="p-1.5 text-zinc-400 hover:text-blue-500"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenaming({ id: b.id, name: b.name })}
                            title="Rename"
                            className="p-1.5 text-zinc-400 hover:text-zinc-200"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRestore(b.id)}
                            className="px-2.5 py-1 rounded bg-blue-600/15 hover:bg-blue-600/25 text-blue-500 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(b.id)}
                            title="Delete"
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
        )}
      </div>
    </div>
  );
}
