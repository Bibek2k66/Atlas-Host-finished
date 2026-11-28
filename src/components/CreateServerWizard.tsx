import React, { useMemo, useState } from 'react';
import { Server, Cpu, HardDrive, Globe, AlertCircle, Check } from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  MinecraftEdition,
  PlatformSettings,
  ServerSoftware,
  ServerWithMetrics,
  SoftwareCatalogItem,
} from '../../shared/types.ts';

interface CreateServerWizardProps {
  settings: PlatformSettings;
  supportedVersions: string[];
  softwareCatalog: SoftwareCatalogItem[];
  existingServerCount?: number;
  serverLimit?: number;
  isAdmin?: boolean;
  onCreated: (server: ServerWithMetrics) => void;
  onCancel?: () => void;
}

export function CreateServerWizard({
  settings,
  softwareCatalog,
  existingServerCount = 0,
  serverLimit = 1,
  isAdmin = false,
  onCreated,
  onCancel,
}: CreateServerWizardProps) {
  const [name, setName] = useState('');
  const [edition, setEdition] = useState<MinecraftEdition>('java');
  const [software, setSoftware] = useState<ServerSoftware>('Paper');
  const [version, setVersion] = useState('1.21.4');
  const [startupCommand, setStartupCommand] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visibleCatalog = useMemo(
    () => softwareCatalog.filter((c) => c.edition === edition && (isAdmin || c.approved)),
    [softwareCatalog, edition, isAdmin]
  );

  const selectedCatalog =
    visibleCatalog.find((c) => c.software === software) || visibleCatalog[0] || softwareCatalog[0];

  const availableVersions = selectedCatalog?.versions || ['1.21.4'];
  const reachedLimit = !isAdmin && existingServerCount >= serverLimit;

  function handleEditionChange(nextEd: MinecraftEdition) {
    setEdition(nextEd);
    const first = softwareCatalog.find((c) => c.edition === nextEd && (isAdmin || c.approved));
    if (first) {
      setSoftware(first.software);
      setVersion(first.latestVersion);
    }
  }

  function handleSoftwareSelect(item: SoftwareCatalogItem) {
    setSoftware(item.software);
    setVersion(item.latestVersion);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.createServer({
        name,
        edition,
        software: selectedCatalog?.software || software,
        version: availableVersions.includes(version) ? version : availableVersions[0],
        startupCommand: startupCommand.trim() || undefined,
      });
      onCreated(res.server);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto py-4 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold">Deploy Minecraft Server</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Choose Java or Bedrock edition across 11 engines with automatic config generation on{' '}
            <span>{settings.nodeName}</span>.
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg bg-white dark:bg-[#12161E] border border-zinc-200 dark:border-zinc-800 text-xs font-medium whitespace-nowrap"
          >
            Back to Instances
          </button>
        )}
      </div>

      {reachedLimit && (
        <div className="px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
          Your account limit ({serverLimit} server{serverLimit === 1 ? '' : 's'}) has been reached.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 obsidian-panel rounded-xl p-5">
        <div className="flex items-center gap-3">
          <Server className="w-4 h-4 text-blue-500 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold tabular-nums">
              {settings.defaultRamMb.toLocaleString()} MB
            </div>
            <div className="text-xs text-zinc-500">RAM Allocation</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Cpu className="w-4 h-4 text-blue-500 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold tabular-nums">
              {settings.defaultCpuCores} vCore
            </div>
            <div className="text-xs text-zinc-500">CPU Threads</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <HardDrive className="w-4 h-4 text-blue-500 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold tabular-nums">
              {settings.defaultDiskMb.toLocaleString()} MB
            </div>
            <div className="text-xs text-zinc-500">NVMe Disk</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Globe className="w-4 h-4 text-emerald-500 shrink-0" />
          <div>
            <div className="font-mono text-sm font-semibold">Auto-Recovery</div>
            <div className="text-xs text-zinc-500">
              {settings.hibernationHours}h Hibernate · {settings.offlinePolicyDays}d Policy
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-600 dark:text-red-200 flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleCreate} className="obsidian-panel rounded-xl p-6 space-y-6">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleEditionChange('java')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              edition === 'java'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
            }`}
          >
            Minecraft Java Edition (10 Engines)
          </button>
          <button
            type="button"
            onClick={() => handleEditionChange('bedrock')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors ${
              edition === 'bedrock'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'border-zinc-200 dark:border-zinc-800 text-zinc-500'
            }`}
          >
            Minecraft Bedrock Edition
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-xs font-medium mb-2">Server Name</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={36}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Atlas Survival SMP"
              className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-2">Version</label>
            <select
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm font-mono focus:outline-none focus:border-blue-500"
            >
              {availableVersions.map((ver) => (
                <option key={ver} value={ver}>
                  {ver} {ver === selectedCatalog?.latestVersion ? '(Latest)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-2.5">Server Software</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {visibleCatalog.map((opt) => {
              const selected = selectedCatalog?.software === opt.software;
              return (
                <button
                  key={opt.software}
                  type="button"
                  onClick={() => handleSoftwareSelect(opt)}
                  className={`text-left p-4 rounded-xl border transition-colors ${
                    selected
                      ? 'bg-blue-600/10 border-blue-500'
                      : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-display font-semibold text-sm">{opt.software}</span>
                    {selected && <Check className="w-4 h-4 text-blue-500 shrink-0" />}
                  </div>
                  <div className="text-[11px] font-mono text-blue-500 mb-1.5">
                    {opt.latestVersion} · {opt.buildNumber}
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1.5">
            Custom Startup Command (Optional)
          </label>
          <input
            type="text"
            value={startupCommand}
            onChange={(e) => setStartupCommand(e.target.value)}
            placeholder={
              edition === 'bedrock'
                ? './bedrock_server'
                : `java -Xms1024M -Xmx${Math.max(1024, settings.defaultRamMb - 512)}M -jar server.jar nogui`
            }
            className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono text-xs"
          />
        </div>

        <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-zinc-500">
            Provisions confined workspace with <span className="font-mono">server.properties</span>,{' '}
            <span className="font-mono">ops.json</span>, <span className="font-mono">whitelist.json</span>, and{' '}
            <span className="font-mono">playit.toml</span>.
          </div>
          <button
            type="submit"
            disabled={loading || reachedLimit}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-medium text-white transition-colors whitespace-nowrap"
          >
            {loading ? 'Provisioning...' : `Create ${selectedCatalog?.software || software} Server`}
          </button>
        </div>
      </form>
    </div>
  );
}
