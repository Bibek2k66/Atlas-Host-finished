import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Globe,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { ServerWithMetrics, WorldEntry } from '../../shared/types.ts';

interface WorldsViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function WorldsView({ server, onServerUpdate, onNotify }: WorldsViewProps) {
  const [worlds, setWorlds] = useState<WorldEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [newDimension, setNewDimension] = useState<WorldEntry['dimension']>('overworld');
  const [newSeed, setNewSeed] = useState('');
  const [creating, setCreating] = useState(false);

  const [renaming, setRenaming] = useState<{ oldName: string; nextName: string } | null>(null);
  const [importName, setImportName] = useState('imported_world');
  const importInputRef = useRef<HTMLInputElement>(null);

  async function loadWorlds() {
    setLoading(true);
    try {
      const res = await api.getWorlds(server.id);
      setWorlds(res.worlds);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadWorlds();
  }, [server.id]);

  async function handleCreateWorld(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const res = await api.worldAction(server.id, {
        action: 'create',
        worldName: newName.trim(),
        dimension: newDimension,
        seed: newSeed.trim() || undefined,
      });
      setWorlds(res.worlds);
      onServerUpdate(res.server);
      setNewName('');
      setNewSeed('');
      onNotify(`Created world "${newName.trim()}"`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setCreating(false);
    }
  }

  async function runWorldAction(
    action: 'copy' | 'rename' | 'reset' | 'set_default',
    worldName: string,
    targetName?: string
  ): Promise<boolean> {
    try {
      const res = await api.worldAction(server.id, { action, worldName, targetName });
      setWorlds(res.worlds);
      onServerUpdate(res.server);
      onNotify(`World ${action.replace('_', ' ')} completed for ${worldName}`);
      return true;
    } catch (err) {
      onNotify((err as Error).message, true);
      return false;
    }
  }

  async function handleDelete(worldName: string) {
    try {
      const res = await api.deleteWorld(server.id, worldName);
      setWorlds(res.worlds);
      onServerUpdate(res.server);
      onNotify(`Deleted world "${worldName}"`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleImportZip(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.importWorldZip(server.id, importName.trim() || 'imported_world', file);
      setWorlds(res.worlds);
      onServerUpdate(res.server);
      onNotify(`Imported world ZIP into /${importName.trim() || 'imported_world'}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      e.target.value = '';
    }
  }

  return (
    <div className="space-y-6">
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Globe className="w-5 h-5 text-emerald-500" />
          <div>
            <h2 className="font-display text-base font-semibold">World &amp; Dimension Manager</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Manage Overworld, Nether, End, and custom worlds with ZIP import/export and reset controls.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={importName}
            onChange={(e) => setImportName(e.target.value)}
            placeholder="Target world name"
            className="px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono w-36"
          />
          <input
            ref={importInputRef}
            type="file"
            accept=".zip"
            onChange={handleImportZip}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="px-3.5 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-blue-500" />
            <span>Import World ZIP</span>
          </button>
        </div>
      </div>

      {/* Create World Form */}
      <form
        onSubmit={handleCreateWorld}
        className="obsidian-panel rounded-xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-medium mb-1">New World Folder</label>
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="world_creative"
            className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">Dimension Type</label>
          <select
            value={newDimension}
            onChange={(e) => setNewDimension(e.target.value as WorldEntry['dimension'])}
            className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
          >
            <option value="overworld">Overworld</option>
            <option value="nether">Nether</option>
            <option value="end">The End</option>
            <option value="custom">Custom World</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium mb-1">Seed (Optional)</label>
          <input
            type="text"
            value={newSeed}
            onChange={(e) => setNewSeed(e.target.value)}
            placeholder="Random seed"
            className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="py-2 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{creating ? 'Creating...' : 'Create World'}</span>
        </button>
      </form>

      {renaming && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await runWorldAction('rename', renaming.oldName, renaming.nextName);
            if (ok) setRenaming(null);
          }}
          className="obsidian-panel border-blue-500/40 rounded-xl p-3 flex items-center gap-3"
        >
          <span className="text-xs text-zinc-500">Rename {renaming.oldName} to:</span>
          <input
            type="text"
            required
            value={renaming.nextName}
            onChange={(e) => setRenaming({ ...renaming, nextName: e.target.value })}
            className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-xs font-medium text-white"
          >
            Rename
          </button>
          <button type="button" onClick={() => setRenaming(null)} className="p-1 text-zinc-400">
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      <div className="obsidian-panel rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/90 text-xs font-semibold">
          Worlds &amp; Dimensions ({worlds.length})
        </div>
        {loading ? (
          <div className="p-8 text-center text-xs text-zinc-500">Scanning server worlds...</div>
        ) : worlds.length === 0 ? (
          <div className="p-8 text-center text-xs text-zinc-500">No worlds detected.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500">
                  <th className="py-2.5 px-4 font-medium">World</th>
                  <th className="py-2.5 px-3 font-medium">Dimension</th>
                  <th className="py-2.5 px-3 font-medium text-right">Size</th>
                  <th className="py-2.5 px-3 font-medium text-right">Modified</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {worlds.map((w) => (
                  <tr key={w.name} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70">
                    <td className="py-2.5 px-4">
                      <div className="font-mono font-medium">
                        {w.name}{' '}
                        {w.isDefault && <span className="text-emerald-500">· Default</span>}
                      </div>
                      {w.seed && <div className="font-mono text-[10px] text-zinc-500">Seed: {w.seed}</div>}
                    </td>
                    <td className="py-2.5 px-3 capitalize font-mono">{w.dimension}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {w.sizeMb.toFixed(2)} MB
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-zinc-500">
                      {w.modifiedAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {!w.isDefault && (
                          <button
                            type="button"
                            onClick={() => runWorldAction('set_default', w.name)}
                            className="px-2 py-1 rounded bg-emerald-600/15 text-emerald-500 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Check className="w-3 h-3" />
                            <span>Set Default</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            api
                              .exportWorldZip(server.id, w.name)
                              .catch((err) => onNotify((err as Error).message, true))
                          }
                          title="Export ZIP"
                          className="p-1.5 text-zinc-400 hover:text-blue-500"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => runWorldAction('copy', w.name, `${w.name}_copy`)}
                          title="Clone World"
                          className="p-1.5 text-zinc-400 hover:text-emerald-500"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenaming({ oldName: w.name, nextName: w.name })}
                          title="Rename"
                          className="p-1.5 text-zinc-400 hover:text-zinc-200"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => runWorldAction('reset', w.name)}
                          title="Reset World Region"
                          className="p-1.5 text-zinc-400 hover:text-amber-500"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                        {!w.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleDelete(w.name)}
                            title="Delete World"
                            className="p-1.5 text-zinc-400 hover:text-red-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
