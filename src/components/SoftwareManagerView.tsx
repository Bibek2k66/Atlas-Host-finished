import React, { useEffect, useMemo, useState } from 'react';
import { Check, Cpu, History, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  MinecraftEdition,
  ServerSoftware,
  ServerWithMetrics,
  SoftwareCatalogItem,
} from '../../shared/types.ts';

interface SoftwareManagerViewProps {
  server: ServerWithMetrics;
  softwareCatalog: SoftwareCatalogItem[];
  isAdmin: boolean;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onCatalogUpdate?: (catalog: SoftwareCatalogItem[]) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function SoftwareManagerView({
  server,
  softwareCatalog,
  isAdmin,
  onServerUpdate,
  onCatalogUpdate,
  onNotify,
}: SoftwareManagerViewProps) {
  const [edition, setEdition] = useState<MinecraftEdition>(server.edition || 'java');
  const [software, setSoftware] = useState<ServerSoftware>(server.software);
  const [version, setVersion] = useState<string>(server.version);
  const [versionSearch, setVersionSearch] = useState<string>('');
  const [switching, setSwitching] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);

  useEffect(() => {
    setEdition(server.edition || 'java');
    setSoftware(server.software);
    setVersion(server.version);
  }, [server.id, server.edition, server.software, server.version]);

  useEffect(() => {
    let active = true;
    api
      .syncSoftwareCatalog()
      .then((res) => {
        if (active && onCatalogUpdate) {
          onCatalogUpdate(res.softwareCatalog);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const visibleCatalog = useMemo(
    () => softwareCatalog.filter((c) => c.edition === edition && (isAdmin || c.approved)),
    [softwareCatalog, edition, isAdmin]
  );

  const selectedCatalog =
    visibleCatalog.find((c) => c.software === software) || visibleCatalog[0] || softwareCatalog[0];

  const versions = selectedCatalog?.versions || [server.version];
  const filteredVersions = useMemo(() => {
    const q = versionSearch.trim().toLowerCase();
    if (!q) return versions;
    const matched = versions.filter((v) => v.toLowerCase().includes(q));
    return matched.length > 0 ? matched : versions;
  }, [versions, versionSearch]);

  const currentEntry = softwareCatalog.find((c) => c.software === server.software);
  const updateAvailable =
    currentEntry && currentEntry.latestVersion !== server.version && currentEntry.edition === server.edition;

  function handleSelectEdition(nextEd: MinecraftEdition) {
    setEdition(nextEd);
    const first = softwareCatalog.find((c) => c.edition === nextEd && (isAdmin || c.approved));
    if (first) {
      setSoftware(first.software);
      setVersion(first.latestVersion);
    }
  }

  async function handleSyncCatalog() {
    setSyncingCatalog(true);
    try {
      const res = await api.syncSoftwareCatalog();
      if (onCatalogUpdate) {
        onCatalogUpdate(res.softwareCatalog);
      }
      onNotify('Synced all released Minecraft versions from Mojang, PaperMC, Purpur & Fabric');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSyncingCatalog(false);
    }
  }

  async function handleInstallOrSwitch(e: React.FormEvent) {
    e.preventDefault();
    setSwitching(true);
    try {
      const chosenVersion = filteredVersions.includes(version)
        ? version
        : versions.includes(version)
          ? version
          : filteredVersions[0] || versions[0];
      const res = await api.switchSoftware(server.id, {
        edition,
        software: selectedCatalog?.software || software,
        version: chosenVersion,
      });
      onServerUpdate(res.server);
      onNotify(`Installed ${res.server.software} ${res.server.version} (${res.server.edition})`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSwitching(false);
    }
  }

  async function handleRollback(entryId: string) {
    const target = (server.softwareHistory || []).find((h) => h.id === entryId);
    if (!target) return;
    setSwitching(true);
    try {
      const res = await api.switchSoftware(server.id, {
        edition: target.edition,
        software: target.software,
        version: target.version,
        rollback: true,
      });
      onServerUpdate(res.server);
      onNotify(`Rolled back to ${target.software} ${target.version}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSwitching(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Cpu className="w-5 h-5 text-blue-500" />
          <div>
            <h2 className="font-display text-base font-semibold">
              Minecraft Software &amp; All Released Versions ({versions.length} available)
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Current runtime: <span className="font-mono font-medium">{server.software} {server.version}</span> ({server.edition})
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingCatalog}
            onClick={() => void handleSyncCatalog()}
            className="px-3.5 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-500 ${syncingCatalog ? 'animate-spin' : ''}`} />
            <span>{syncingCatalog ? 'Syncing Releases...' : 'Sync All Releases'}</span>
          </button>
          {updateAvailable && currentEntry && (
            <button
              type="button"
              disabled={switching}
              onClick={() => {
                setEdition(currentEntry.edition);
                setSoftware(currentEntry.software);
                setVersion(currentEntry.latestVersion);
                api
                  .switchSoftware(server.id, {
                    edition: currentEntry.edition,
                    software: currentEntry.software,
                    version: currentEntry.latestVersion,
                  })
                  .then((res) => {
                    onServerUpdate(res.server);
                    onNotify(`Updated ${server.software} to ${currentEntry.latestVersion}`);
                  })
                  .catch((err) => onNotify((err as Error).message, true));
              }}
              className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Update to {currentEntry.latestVersion}</span>
            </button>
          )}
        </div>
      </div>

      <form onSubmit={handleInstallOrSwitch} className="obsidian-panel rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSelectEdition('java')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold border ${
                edition === 'java'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
              }`}
            >
              Java Edition
            </button>
            <button
              type="button"
              onClick={() => handleSelectEdition('bedrock')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold border ${
                edition === 'bedrock'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
              }`}
            >
              Bedrock Edition
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={versionSearch}
                onChange={(e) => {
                  const q = e.target.value;
                  setVersionSearch(q);
                  const firstMatch = versions.find((v) => v.toLowerCase().includes(q.trim().toLowerCase()));
                  if (firstMatch) setVersion(firstMatch);
                }}
                placeholder="Filter version (e.g. 1.20.4)"
                className="pl-8 pr-2.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono w-44 focus:outline-none focus:border-blue-500"
              />
            </div>
            <select
              value={filteredVersions.includes(version) ? version : filteredVersions[0]}
              onChange={(e) => setVersion(e.target.value)}
              className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            >
              {filteredVersions.map((v) => (
                <option key={v} value={v}>
                  MC {v} {v === selectedCatalog?.latestVersion ? '(Latest)' : ''}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={switching}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
            >
              {switching ? 'Installing...' : `Switch to ${selectedCatalog?.software || software} ${version}`}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {visibleCatalog.map((item) => {
            const active = selectedCatalog?.software === item.software;
            return (
              <button
                key={item.software}
                type="button"
                onClick={() => {
                  setSoftware(item.software);
                  if (!item.versions.includes(version)) {
                    setVersion(item.latestVersion);
                  }
                }}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  active
                    ? 'bg-blue-600/10 border-blue-500'
                    : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-semibold text-sm">{item.software}</span>
                  {active && <Check className="w-4 h-4 text-blue-500" />}
                </div>
                <div className="text-[11px] font-mono text-blue-500 mt-1">
                  Latest {item.latestVersion} · {item.versions.length} versions
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 leading-relaxed">
                  {item.description}
                </p>
              </button>
            );
          })}
        </div>

        <div className="text-xs text-zinc-500 dark:text-zinc-400 border-t border-zinc-200 dark:border-zinc-800 pt-3">
          Compatibility note: Plugin engines (Paper, Purpur, Spigot, Bukkit, Folia) load JARs from{' '}
          <span className="font-mono">/plugins</span>; Mod loaders (Fabric, Forge, NeoForge, Quilt) load JARs from{' '}
          <span className="font-mono">/mods</span>. Switching editions automatically preserves world data.
        </div>
      </form>

      {/* Software Installation History & Rollback */}
      <div className="obsidian-panel rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/90 flex items-center gap-2 text-xs font-semibold">
          <History className="w-4 h-4 text-zinc-400" />
          <span>Software Installation History ({server.softwareHistory?.length || 0})</span>
        </div>
        {!server.softwareHistory || server.softwareHistory.length === 0 ? (
          <div className="p-6 text-center text-xs text-zinc-500">No installation history recorded.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500">
                  <th className="py-2.5 px-4 font-medium">Software</th>
                  <th className="py-2.5 px-3 font-medium">Build</th>
                  <th className="py-2.5 px-3 font-medium">Actor</th>
                  <th className="py-2.5 px-3 font-medium text-right">Installed</th>
                  <th className="py-2.5 px-4 font-medium text-right">Rollback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                {server.softwareHistory.map((h) => {
                  const isCurrent =
                    h.software === server.software && h.version === server.version && h.edition === server.edition;
                  return (
                    <tr key={h.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70">
                      <td className="py-2.5 px-4 font-mono">
                        {h.software} {h.version} ({h.edition})
                      </td>
                      <td className="py-2.5 px-3 font-mono text-zinc-500">{h.buildNumber}</td>
                      <td className="py-2.5 px-3">{h.actor}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-zinc-500">
                        {new Date(h.installedAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {isCurrent ? (
                          <span className="text-emerald-500 font-medium">Active</span>
                        ) : (
                          <button
                            type="button"
                            disabled={switching}
                            onClick={() => handleRollback(h.id)}
                            className="px-2.5 py-1 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Rollback</span>
                          </button>
                        )}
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
