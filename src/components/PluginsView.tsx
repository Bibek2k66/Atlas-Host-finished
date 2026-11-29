import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  FileCode2,
  Loader2,
  Package,
  Power,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  ModrinthSearchItem,
  ModrinthVersionInfo,
  PluginEntry,
  ServerWithMetrics,
  SoftwareCatalogItem,
} from '../../shared/types.ts';

interface PluginsViewProps {
  server: ServerWithMetrics;
  softwareCatalog?: SoftwareCatalogItem[];
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const LOADER_OPTIONS: Array<{ id: string; label: string; kind: 'plugin' | 'mod' }> = [
  { id: 'paper', label: 'Paper', kind: 'plugin' },
  { id: 'purpur', label: 'Purpur', kind: 'plugin' },
  { id: 'spigot', label: 'Spigot', kind: 'plugin' },
  { id: 'bukkit', label: 'Bukkit', kind: 'plugin' },
  { id: 'folia', label: 'Folia', kind: 'plugin' },
  { id: 'forge', label: 'Forge', kind: 'mod' },
  { id: 'fabric', label: 'Fabric', kind: 'mod' },
  { id: 'neoforge', label: 'NeoForge', kind: 'mod' },
  { id: 'quilt', label: 'Quilt', kind: 'mod' },
];

const MARKETPLACE_SOURCES: Array<{
  id: 'modrinth' | 'hangar' | 'spigot' | 'curseforge';
  label: string;
}> = [
  { id: 'modrinth', label: 'Modrinth' },
  { id: 'hangar', label: 'Hangar (Paper)' },
  { id: 'spigot', label: 'SpigotMC' },
  { id: 'curseforge', label: 'CurseForge' },
];

const CATEGORIES = ['all', 'optimization', 'management', 'worldgen', 'mechanics', 'utility'];

function formatDownloads(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

const FALLBACK_MC_VERSIONS = [
  '26.3', '26.2', '26.1.2', '26.1.1', '26.1',
  '1.21.11', '1.21.10', '1.21.9', '1.21.8', '1.21.7', '1.21.6', '1.21.5',
  '1.21.4', '1.21.3', '1.21.1', '1.21',
  '1.20.6', '1.20.4', '1.20.1',
  '1.19.4', '1.19.2',
  '1.18.2', '1.17.1', '1.16.5', '1.12.2', '1.8.8',
];

function normalizePackageToken(val: string): string {
  return val.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function PluginsView({ server, softwareCatalog = [], onServerUpdate, onNotify }: PluginsViewProps) {
  const [viewMode, setViewMode] = useState<'marketplace' | 'installed' | 'history'>('marketplace');
  const [items, setItems] = useState<PluginEntry[]>([]);
  const [loadingInstalled, setLoadingInstalled] = useState(true);
  const uploadRef = useRef<HTMLInputElement>(null);

  const isModServer = ['Forge', 'Fabric', 'NeoForge', 'Quilt'].includes(server.software);
  const isVanillaOrBedrock = server.software === 'Vanilla' || server.software === 'Bedrock';
  const defaultLoader = isVanillaOrBedrock ? 'paper' : server.software.toLowerCase();
  const folder = isModServer ? 'mods' : 'plugins';
  const label = isModServer ? 'Mods & Modpacks' : 'Plugins';

  const mcVersionOptions = React.useMemo(() => {
    const swEntry =
      softwareCatalog.find((c) => c.software === server.software) ||
      softwareCatalog.find((c) => c.software === 'Paper') ||
      softwareCatalog.find((c) => c.software === 'Vanilla');
    const sourceList = swEntry?.versions?.length ? swEntry.versions : FALLBACK_MC_VERSIONS;
    const set = new Set<string>([server.version, ...sourceList, ...FALLBACK_MC_VERSIONS]);
    return Array.from(set).filter((v) => /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(v));
  }, [softwareCatalog, server.software, server.version]);

  const [source, setSource] = useState<'modrinth' | 'hangar' | 'spigot' | 'curseforge'>('modrinth');
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [loaderFilter, setLoaderFilter] = useState<string>(defaultLoader);
  const [versionFilter, setVersionFilter] = useState<string>(server.version);
  const [searchResults, setSearchResults] = useState<ModrinthSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [quickInstallingId, setQuickInstallingId] = useState<string | null>(null);

  const [installModalItem, setInstallModalItem] = useState<ModrinthSearchItem | null>(null);
  const [modalLoader, setModalLoader] = useState<string>(defaultLoader);
  const [modalGameVersion, setModalGameVersion] = useState<string>(server.version);
  const [modalVersions, setModalVersions] = useState<ModrinthVersionInfo[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [installingModal, setInstallingModal] = useState(false);

  // Plugin/Mod Config Editor modal
  const [configModal, setConfigModal] = useState<{
    pluginName: string;
    path: string;
    content: string;
    saving: boolean;
  } | null>(null);

  async function refreshInstalled() {
    setLoadingInstalled(true);
    try {
      const res = await api.getPlugins(server.id);
      setItems(res.items);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setLoadingInstalled(false);
    }
  }

  async function runMarketplaceSearch(
    qVal: string = query,
    loaderVal: string = loaderFilter,
    verVal: string = versionFilter,
    srcVal: 'modrinth' | 'hangar' | 'spigot' | 'curseforge' = source
  ) {
    setSearching(true);
    setSearchError(null);
    try {
      const projectType = ['forge', 'fabric', 'neoforge', 'quilt'].includes(loaderVal)
        ? 'mod'
        : ['paper', 'purpur', 'spigot', 'bukkit', 'folia'].includes(loaderVal)
          ? 'all'
          : 'all';
      const res = await api.searchModrinth({
        q: qVal.trim(),
        loader: loaderVal,
        version: verVal,
        projectType,
        source: srcVal,
      });
      setSearchResults(res.items);
    } catch (err) {
      setSearchError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    const sw = isVanillaOrBedrock ? 'paper' : server.software.toLowerCase();
    setLoaderFilter(sw);
    setVersionFilter(server.version);
    refreshInstalled();
    runMarketplaceSearch('', sw, server.version, source);
  }, [server.id, server.software, server.version]);

  useEffect(() => {
    if (!installModalItem) return;
    let cancelled = false;
    setLoadingVersions(true);
    setModalVersions([]);
    setSelectedVersionId('');
    api
      .getModrinthVersions(installModalItem.projectId, modalLoader, modalGameVersion)
      .then((res) => {
        if (cancelled) return;
        setModalVersions(res.versions);
        if (res.versions.length > 0) setSelectedVersionId(res.versions[0].id);
      })
      .catch(() => {
        if (!cancelled) setModalVersions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingVersions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [installModalItem?.projectId, modalLoader, modalGameVersion]);

  async function handleQuickInstall(item: ModrinthSearchItem) {
    setQuickInstallingId(item.projectId);
    const preferredLoader =
      loaderFilter !== 'all' ? loaderFilter : item.loaders[0] || server.software.toLowerCase();
    try {
      const res = await api.installModrinthPackage(server.id, {
        projectId: item.projectId,
        projectTitle: item.title,
        loader: preferredLoader,
        gameVersion: versionFilter,
      });
      setItems(res.items);
      onServerUpdate(res.server);
      onNotify(`Installed ${res.installedFile} (${preferredLoader}) into /${res.folder}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setQuickInstallingId(null);
    }
  }

  async function handleModalInstall(e: React.FormEvent) {
    e.preventDefault();
    if (!installModalItem) return;
    setInstallingModal(true);
    try {
      const res = await api.installModrinthPackage(server.id, {
        projectId: installModalItem.projectId,
        projectTitle: installModalItem.title,
        loader: modalLoader,
        gameVersion: modalGameVersion,
        versionId: selectedVersionId || undefined,
      });
      setItems(res.items);
      onServerUpdate(res.server);
      onNotify(`Installed ${res.installedFile} (${modalLoader}) into /${res.folder}`);
      setInstallModalItem(null);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setInstallingModal(false);
    }
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadPluginOrModpack(server.id, file);
      setItems(res.items);
      onServerUpdate(res.server);
      onNotify(`Installed ${res.installedFile} into /${folder}`);
      setViewMode('installed');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      e.target.value = '';
    }
  }

  async function handleToggle(fileName: string) {
    try {
      const res = await api.togglePlugin(server.id, fileName);
      setItems(res.items);
      onNotify(`Toggled ${fileName}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDelete(fileName: string) {
    try {
      const res = await api.removePlugin(server.id, fileName);
      setItems(res.items);
      onServerUpdate(res.server);
      onNotify(`Uninstalled ${fileName}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function openConfigEditor(item: PluginEntry) {
    const cfgPath = isModServer ? `config/${item.name}.toml` : `plugins/${item.name}/config.yml`;
    try {
      const res = await api.readFile(server.id, cfgPath);
      setConfigModal({ pluginName: item.name, path: res.path, content: res.content, saving: false });
    } catch {
      const starter = isModServer
        ? `# Configuration for ${item.name}\nenabled = true\n`
        : `# Configuration for ${item.name}\nenabled: true\ndebug: false\n`;
      setConfigModal({ pluginName: item.name, path: cfgPath, content: starter, saving: false });
    }
  }

  async function saveConfigEditor(e: React.FormEvent) {
    e.preventDefault();
    if (!configModal) return;
    setConfigModal({ ...configModal, saving: true });
    try {
      const res = await api.writeFile(server.id, configModal.path, configModal.content);
      onServerUpdate(res.server);
      onNotify(`Saved ${configModal.path}`);
      setConfigModal(null);
    } catch (err) {
      onNotify((err as Error).message, true);
      setConfigModal((prev) => (prev ? { ...prev, saving: false } : null));
    }
  }

  const installedTokens = items.map((i) => normalizePackageToken(i.name));
  const filteredResults = searchResults.filter((item) => {
    if (categoryFilter === 'all') return true;
    return item.categories.some((c) => c.toLowerCase().includes(categoryFilter));
  });

  const pluginHistory = (server.fileOperations || []).filter(
    (op) => op.path.startsWith('plugins') || op.path.startsWith('mods') || op.action.includes('plugin')
  );

  return (
    <div className="space-y-6">
      {/* Header & Mode Switcher */}
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Package className="w-5 h-5 text-emerald-500 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold">
                {label} Marketplace &amp; Manager
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Modrinth Connected
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Download plugins &amp; mods directly from Modrinth into <span className="font-mono">/{folder}</span>, or upload custom <span className="font-mono">.jar</span> / <span className="font-mono">.zip</span> files.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg">
            {[
              { id: 'marketplace' as const, label: 'Marketplace' },
              { id: 'installed' as const, label: `Installed (${items.length})` },
              { id: 'history' as const, label: 'Install History' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === tab.id
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <input
            ref={uploadRef}
            type="file"
            accept=".jar,.zip"
            onChange={handleUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => uploadRef.current?.click()}
            className="px-3.5 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-blue-500" />
            <span>Upload .jar / Modpack</span>
          </button>
        </div>
      </div>

      {viewMode === 'marketplace' && (
        <div className="space-y-4">
          {/* Source & Category Filter Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {MARKETPLACE_SOURCES.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => {
                    setSource(src.id);
                    runMarketplaceSearch(query, loaderFilter, versionFilter, src.id);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap ${
                    source === src.id
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  {src.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 py-1 rounded text-[11px] capitalize ${
                    categoryFilter === cat
                      ? 'bg-blue-600/15 text-blue-500 font-medium'
                      : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Search Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runMarketplaceSearch(query, loaderFilter, versionFilter, source);
            }}
            className="obsidian-panel rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center"
          >
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search plugins, mods & modpacks..."
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="md:col-span-3">
              <select
                value={loaderFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setLoaderFilter(next);
                  runMarketplaceSearch(query, next, versionFilter, source);
                }}
                className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
              >
                <option value="all">All Platforms</option>
                {LOADER_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} ({opt.kind === 'mod' ? 'Mods' : 'Plugins'})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={versionFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setVersionFilter(next);
                  runMarketplaceSearch(query, loaderFilter, next, source);
                }}
                className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
              >
                <option value="any">Any MC Version</option>
                {mcVersionOptions.map((ver) => (
                  <option key={ver} value={ver}>
                    MC {ver}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={searching}
                className="w-full py-2 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
              >
                {searching ? 'Searching...' : 'Search'}
              </button>
            </div>
          </form>

          {isVanillaOrBedrock && (
            <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
              Your server is currently running <span className="font-mono font-semibold">{server.software}</span>. Plugins downloaded here will be saved in <span className="font-mono">/{folder}</span>; switch to <span className="font-mono">Paper</span> or <span className="font-mono">Purpur</span> under Software to load plugins on startup.
            </div>
          )}

          {searchError && (
            <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500">
              {searchError}
            </div>
          )}

          {searching && filteredResults.length === 0 ? (
            <div className="obsidian-panel rounded-xl p-10 text-center text-xs text-zinc-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-500" />
              <span>Querying Modrinth repository...</span>
            </div>
          ) : filteredResults.length === 0 ? (
            <div className="obsidian-panel rounded-xl p-10 text-center space-y-3">
              <p className="text-xs text-zinc-400">
                No Modrinth packages explicitly tagged <span className="font-mono">MC {versionFilter}</span> matched this query. Many Paper/Spigot plugins work across versions without a matching tag.
              </p>
              {versionFilter !== 'any' && (
                <button
                  type="button"
                  onClick={() => {
                    setVersionFilter('any');
                    void runMarketplaceSearch(query, loaderFilter, 'any', source);
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                >
                  Search Across Any MC Version
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredResults.map((item) => {
                const isQuickBusy = quickInstallingId === item.projectId;
                const slugToken = normalizePackageToken(item.slug);
                const titleToken = normalizePackageToken(item.title);
                const likelyInstalled = installedTokens.some(
                  (tok) => tok === slugToken || tok.includes(slugToken) || (titleToken.length >= 4 && tok.includes(titleToken))
                );
                const compatible =
                  item.loaders.length === 0 ||
                  item.loaders.includes(defaultLoader) ||
                  (server.software === 'Purpur' && item.loaders.includes('paper')) ||
                  (server.software === 'Paper' && item.loaders.includes('spigot'));
                return (
                  <div
                    key={item.projectId}
                    className="obsidian-panel rounded-xl p-4 flex flex-col justify-between gap-3.5"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center overflow-hidden shrink-0">
                        {item.iconUrl ? (
                          <img
                            src={item.iconUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Package className="w-5 h-5 text-emerald-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-display text-sm font-semibold truncate">{item.title}</h3>
                          <span className="font-mono text-[11px] text-zinc-500 tabular-nums shrink-0">
                            {formatDownloads(item.downloads)} DL
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                          by {item.author} · {item.source || source} ·{' '}
                          <span className={compatible ? 'text-emerald-500' : 'text-amber-500'}>
                            {compatible ? 'Compatible' : 'Check loader'}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 line-clamp-2 leading-relaxed">
                          {item.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500 capitalize">
                        <span>{item.projectType}</span>
                        <a
                          href={`https://modrinth.com/${item.projectType === 'mod' ? 'mod' : 'plugin'}/${item.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-400 hover:text-emerald-400"
                          title="Open on Modrinth"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        {likelyInstalled && <span className="text-emerald-500 font-semibold">· Added</span>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const defLoader =
                              loaderFilter !== 'all'
                                ? loaderFilter
                                : item.loaders[0] || defaultLoader;
                            setModalLoader(defLoader);
                            setModalGameVersion(versionFilter || server.version);
                            setInstallModalItem(item);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-white/[0.08] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <SlidersHorizontal className="w-3 h-3 text-zinc-400" />
                          <span>Versions</span>
                        </button>
                        <button
                          type="button"
                          disabled={isQuickBusy}
                          onClick={() => handleQuickInstall(item)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          {isQuickBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Zap className="w-3.5 h-3.5" />
                          )}
                          <span>{isQuickBusy ? 'Downloading...' : likelyInstalled ? 'Update / Re-add' : 'Add to Server'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {viewMode === 'installed' && (
        <div className="obsidian-panel rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800/90 text-xs font-medium bg-zinc-50 dark:bg-zinc-900/90 flex items-center justify-between">
            <span>
              Installed {label} in /{folder} ({items.length})
            </span>
            <button
              type="button"
              onClick={() => setViewMode('marketplace')}
              className="text-emerald-500 hover:underline font-medium"
            >
              + Browse Marketplace
            </button>
          </div>
          {loadingInstalled ? (
            <div className="p-8 text-center text-xs text-zinc-500">Scanning /{folder}...</div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-xs text-zinc-500">
                No {label.toLowerCase()} installed in /{folder} yet.
              </p>
              <button
                type="button"
                onClick={() => setViewMode('marketplace')}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Browse Marketplace</span>
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800/80 text-xs text-zinc-500">
                    <th className="py-2.5 px-4 font-medium">Package</th>
                    <th className="py-2.5 px-3 font-medium">File</th>
                    <th className="py-2.5 px-3 font-medium">Compatibility &amp; Deps</th>
                    <th className="py-2.5 px-3 font-medium">State</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
                  {items.map((item) => (
                    <tr key={item.fileName} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/70">
                      <td className="py-2.5 px-4 font-medium">{item.name}</td>
                      <td className="py-2.5 px-3 font-mono text-zinc-500">{item.fileName}</td>
                      <td className="py-2.5 px-3 text-zinc-500">
                        <span className={item.compatible !== false ? 'text-emerald-500' : 'text-amber-500'}>
                          {item.compatible !== false ? 'Compatible' : 'Check deps'}
                        </span>
                        {item.dependencies && item.dependencies.length > 0 && (
                          <span className="ml-1.5 font-mono text-[11px]">
                            ({item.dependencies.join(', ')})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={item.enabled ? 'text-emerald-500' : 'text-amber-500'}>
                          {item.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openConfigEditor(item)}
                            title="Edit Config"
                            className="px-2 py-1 rounded bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <FileCode2 className="w-3 h-3 text-blue-500" />
                            <span>Config</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              api
                                .downloadFileOrFolder(server.id, `${folder}/${item.fileName}`)
                                .catch((err) => onNotify((err as Error).message, true))
                            }
                            title="Download"
                            className="p-1.5 text-zinc-400 hover:text-blue-500"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggle(item.fileName)}
                            className="px-2.5 py-1 rounded bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Power className="w-3 h-3" />
                            <span>{item.enabled ? 'Disable' : 'Enable'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item.fileName)}
                            className="p-1.5 text-zinc-400 hover:text-red-500"
                            title="Uninstall"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {viewMode === 'history' && (
        <div className="obsidian-panel rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold">
            Plugin &amp; Mod Installation History ({pluginHistory.length})
          </div>
          {pluginHistory.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">
              No plugin or mod changes recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
              {pluginHistory.map((op) => (
                <div key={op.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="font-mono">
                    <span className="text-emerald-500">{op.action}</span> · {op.path} ({op.details})
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500">
                    {op.actor} · {new Date(op.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Version Selector Modal */}
      {installModalItem && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleModalInstall}
            className="w-full max-w-lg rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#10141B] p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-bold">Install {installModalItem.title}</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Choose target loader and release version.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInstallModalItem(null)}
                className="p-1 text-zinc-400 hover:text-zinc-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {LOADER_OPTIONS.map((opt) => {
                const active = modalLoader === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setModalLoader(opt.id)}
                    className={`px-2 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1 whitespace-nowrap ${
                      active
                        ? 'bg-emerald-600/20 border-emerald-500 text-emerald-500'
                        : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-white/[0.08]'
                    }`}
                  >
                    {active && <Check className="w-3 h-3" />}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium mb-1">Minecraft Version</label>
                <select
                  value={modalGameVersion}
                  onChange={(e) => setModalGameVersion(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-white/[0.08] text-xs font-mono"
                >
                  <option value="any">Any Compatible</option>
                  {mcVersionOptions.map((ver) => (
                    <option key={ver} value={ver}>
                      {ver}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Release Build</label>
                <select
                  value={selectedVersionId}
                  onChange={(e) => setSelectedVersionId(e.target.value)}
                  disabled={loadingVersions || modalVersions.length === 0}
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-white/[0.08] text-xs font-mono"
                >
                  {loadingVersions ? (
                    <option value="">Loading builds...</option>
                  ) : modalVersions.length === 0 ? (
                    <option value="">Auto-select best build</option>
                  ) : (
                    modalVersions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.versionNumber} ({v.loaders.join('/')})
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-zinc-200 dark:border-white/[0.07]">
              <button
                type="button"
                onClick={() => setInstallModalItem(null)}
                className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-white/[0.08] text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={installingModal}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{installingModal ? 'Installing...' : 'Install Version'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Plugin / Mod Config Editor Modal */}
      {configModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={saveConfigEditor}
            className="w-full max-w-2xl rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-[#10141B] overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <div className="font-display text-sm font-semibold">
                  {configModal.pluginName} Configuration
                </div>
                <div className="font-mono text-[11px] text-zinc-500">/{configModal.path}</div>
              </div>
              <button
                type="button"
                onClick={() => setConfigModal(null)}
                className="p-1 text-zinc-400 hover:text-zinc-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={14}
              value={configModal.content}
              onChange={(e) => setConfigModal({ ...configModal, content: e.target.value })}
              className="w-full p-4 bg-[#06090F] text-zinc-100 font-mono text-xs leading-relaxed focus:outline-none"
            />
            <div className="px-5 py-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfigModal(null)}
                className="px-4 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={configModal.saving}
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{configModal.saving ? 'Saving...' : 'Save Config'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
