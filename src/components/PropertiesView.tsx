import React, { useEffect, useState } from 'react';
import { Plus, Save, Sliders, Terminal, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { ServerWithMetrics } from '../../shared/types.ts';

interface PropertiesViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function PropertiesView({ server, onServerUpdate, onNotify }: PropertiesViewProps) {
  const [propsMap, setPropsMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [javaArgs, setJavaArgs] = useState(server.javaArgs || '');
  const [startupCommand, setStartupCommand] = useState(server.startupCommand || '');
  const [envPairs, setEnvPairs] = useState<Array<{ key: string; value: string }>>(
    Object.entries(server.envVars || {}).map(([key, value]) => ({ key, value }))
  );
  const [savingStartup, setSavingStartup] = useState(false);
  const [savingIcon, setSavingIcon] = useState(false);

  useEffect(() => {
    setLoading(true);
    setJavaArgs(server.javaArgs || '');
    setStartupCommand(server.startupCommand || '');
    setEnvPairs(Object.entries(server.envVars || {}).map(([key, value]) => ({ key, value })));
    api
      .getProperties(server.id)
      .then((res) => setPropsMap(res.properties))
      .catch((err) => onNotify((err as Error).message, true))
      .finally(() => setLoading(false));
  }, [server.id]);

  function updateField(key: string, value: string) {
    setPropsMap((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.saveProperties(server.id, propsMap);
      setPropsMap(res.properties);
      onServerUpdate(res.server);
      onNotify('Saved server.properties to disk');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveStartup(e: React.FormEvent) {
    e.preventDefault();
    setSavingStartup(true);
    try {
      const envVars: Record<string, string> = {};
      for (const pair of envPairs) {
        const k = pair.key.trim();
        if (k) envVars[k] = pair.value;
      }
      const res = await api.updateStartup(server.id, {
        javaArgs,
        startupCommand,
        envVars,
      });
      onServerUpdate(res.server);
      onNotify('Saved startup flags and environment variables');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingStartup(false);
    }
  }

  if (loading) {
    return (
      <div className="obsidian-panel rounded-xl p-8 text-center text-sm text-zinc-500">
        Loading server.properties...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="obsidian-panel rounded-xl p-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold">Server Icon</h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Upload a custom icon for this server. PNG, JPG, WEBP or GIF · Maximum 512 KB.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="w-20 h-20 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center">
            {server.iconDataUrl ? (
              <img src={server.iconDataUrl} alt="Server icon" className="w-full h-full object-cover" />
            ) : (
              <span className="text-3xl">⛏️</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white cursor-pointer">
              {savingIcon ? 'Uploading...' : 'Upload / Change Icon'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                disabled={savingIcon}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
                    onNotify('Choose a PNG, JPG, WEBP or GIF image.', true);
                    return;
                  }
                  if (file.size > 512 * 1024) {
                    onNotify('Image must be 512 KB or smaller.', true);
                    return;
                  }
                  setSavingIcon(true);
                  try {
                    const reader = new FileReader();
                    const dataUrl = await new Promise<string>((resolve, reject) => {
                      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read image'));
                      reader.onerror = () => reject(new Error('Could not read image'));
                      reader.readAsDataURL(file);
                    });
                    const result = await api.updateServerIcon(server.id, dataUrl);
                    onServerUpdate(result.server);
                    onNotify('Server icon updated successfully.');
                  } catch (err) {
                    onNotify((err as Error).message, true);
                  } finally {
                    setSavingIcon(false);
                  }
                }}
              />
            </label>

            {server.iconDataUrl && (
              <button
                type="button"
                disabled={savingIcon}
                onClick={async () => {
                  setSavingIcon(true);
                  try {
                    const result = await api.updateServerIcon(server.id, null);
                    onServerUpdate(result.server);
                    onNotify('Custom server icon removed.');
                  } catch (err) {
                    onNotify((err as Error).message, true);
                  } finally {
                    setSavingIcon(false);
                  }
                }}
                className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
              >
                Remove Icon
              </button>
            )}
          </div>
        </div>
      </section>

      <form onSubmit={handleSave} className="space-y-5">
        <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Sliders className="w-5 h-5 text-blue-500" />
            <div>
              <h2 className="font-display text-base font-semibold">server.properties Editor</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Configure gameplay, world dimensions, resource packs, and network parameters.
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Properties'}</span>
          </button>
        </div>

        <div className="obsidian-panel rounded-xl p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="block text-xs font-medium mb-1.5">Server Name (server-name)</label>
            <input
              type="text"
              value={propsMap['server-name'] ?? server.name}
              onChange={(e) => updateField('server-name', e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Server MOTD (motd)</label>
            <input
              type="text"
              value={propsMap.motd ?? ''}
              onChange={(e) => updateField('motd', e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Gamemode (gamemode)</label>
            <select
              value={propsMap.gamemode || 'survival'}
              onChange={(e) => updateField('gamemode', e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
            >
              <option value="survival">Survival</option>
              <option value="creative">Creative</option>
              <option value="adventure">Adventure</option>
              <option value="spectator">Spectator</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Difficulty (difficulty)</label>
            <select
              value={propsMap.difficulty || 'normal'}
              onChange={(e) => updateField('difficulty', e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
            >
              <option value="peaceful">Peaceful</option>
              <option value="easy">Easy</option>
              <option value="normal">Normal</option>
              <option value="hard">Hard</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Max Players (max-players)</label>
            <input
              type="number"
              min={1}
              max={500}
              value={propsMap['max-players'] || '20'}
              onChange={(e) => updateField('max-players', e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">
              Spawn Protection Radius (spawn-protection)
            </label>
            <input
              type="number"
              min={0}
              max={256}
              value={propsMap['spawn-protection'] ?? '16'}
              onChange={(e) => updateField('spawn-protection', e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">
              View Distance (chunks: {propsMap['view-distance'] || '8'})
            </label>
            <input
              type="range"
              min={3}
              max={24}
              value={Number(propsMap['view-distance'] || 8)}
              onChange={(e) => updateField('view-distance', e.target.value)}
              className="w-full accent-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">
              Simulation Distance (chunks: {propsMap['simulation-distance'] || '6'})
            </label>
            <input
              type="range"
              min={3}
              max={16}
              value={Number(propsMap['simulation-distance'] || 6)}
              onChange={(e) => updateField('simulation-distance', e.target.value)}
              className="w-full accent-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">World Name (level-name)</label>
            <input
              type="text"
              value={propsMap['level-name'] || 'world'}
              onChange={(e) => updateField('level-name', e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">Level Seed (level-seed)</label>
            <input
              type="text"
              value={propsMap['level-seed'] ?? ''}
              onChange={(e) => updateField('level-seed', e.target.value)}
              placeholder="Leave empty for random seed"
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">
              Resource Pack URL (resource-pack)
            </label>
            <input
              type="url"
              value={propsMap['resource-pack'] ?? ''}
              onChange={(e) => updateField('resource-pack', e.target.value)}
              placeholder="https://example.com/pack.zip"
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1.5">
              Resource Pack SHA-1 (resource-pack-sha1)
            </label>
            <input
              type="text"
              value={propsMap['resource-pack-sha1'] ?? ''}
              onChange={(e) => updateField('resource-pack-sha1', e.target.value)}
              placeholder="Optional 40-char SHA-1 checksum"
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>

          <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
            {[
              { key: 'pvp', label: 'Enable PvP' },
              { key: 'online-mode', label: 'Online Mode (Mojang)' },
              { key: 'white-list', label: 'Enable Whitelist' },
              { key: 'enable-command-block', label: 'Command Blocks' },
              { key: 'allow-nether', label: 'Allow Nether' },
              { key: 'allow-end', label: 'Allow The End' },
              { key: 'allow-flight', label: 'Allow Flight' },
              { key: 'hardcore', label: 'Hardcore Mode' },
            ].map((item) => {
              const checked = propsMap[item.key] === 'true';
              return (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 cursor-pointer"
                >
                  <span className="text-xs">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => updateField(item.key, e.target.checked ? 'true' : 'false')}
                    className="accent-blue-500"
                  />
                </label>
              );
            })}
          </div>
        </div>
      </form>

      {/* Startup Configuration, Java Args & Environment Variables */}
      <form onSubmit={handleSaveStartup} className="obsidian-panel rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Terminal className="w-4 h-4 text-emerald-500" />
            <div>
              <h3 className="font-display text-sm font-semibold">
                Startup Configuration, Java Arguments &amp; Environment
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Port <span className="font-mono">{server.port}</span> · Allocated Memory{' '}
                <span className="font-mono">{server.ramLimitMb} MB</span> · CPU{' '}
                <span className="font-mono">{server.cpuCores} vCore</span>
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={savingStartup}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
          >
            {savingStartup ? 'Saving...' : 'Save Startup Config'}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1.5">Startup Command</label>
            <input
              type="text"
              value={startupCommand}
              onChange={(e) => setStartupCommand(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1.5">Java Arguments / JVM Flags</label>
            <textarea
              rows={2}
              value={javaArgs}
              onChange={(e) => setJavaArgs(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium">Environment Variables</label>
            <button
              type="button"
              onClick={() => setEnvPairs((prev) => [...prev, { key: '', value: '' }])}
              className="px-2.5 py-1 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              <span>Add Variable</span>
            </button>
          </div>
          {envPairs.length === 0 ? (
            <div className="text-xs text-zinc-500">No custom environment variables defined.</div>
          ) : (
            <div className="space-y-2">
              {envPairs.map((pair, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={pair.key}
                    onChange={(e) =>
                      setEnvPairs((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                      )
                    }
                    placeholder="KEY"
                    className="w-1/3 px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={pair.value}
                    onChange={(e) =>
                      setEnvPairs((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, value: e.target.value } : item
                        )
                      )
                    }
                    placeholder="VALUE"
                    className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setEnvPairs((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-zinc-400 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
