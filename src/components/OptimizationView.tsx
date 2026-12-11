import React, { useEffect, useState } from 'react';
import { Check, Cpu, Globe, Save } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { JvmPreset, ServerWithMetrics } from '../../shared/types.ts';

interface OptimizationViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const PRESETS: Array<{ id: JvmPreset; title: string; summary: string }> = [
  {
    id: 'aikar',
    title: "Aikar's G1GC Flags (Recommended)",
    summary: 'Eliminates lag spikes on high-throughput servers with tuned G1 NewSize & IHOP.',
  },
  {
    id: 'zgc',
    title: 'Generational ZGC (Low Latency)',
    summary: 'Sub-millisecond GC pauses for modern Minecraft 1.20.4+ and 1.21+ servers.',
  },
  {
    id: 'balanced',
    title: 'Balanced Profile',
    summary: 'Conservative initial heap growth for lightweight SMP & modded servers.',
  },
];

export function OptimizationView({ server, onServerUpdate, onNotify }: OptimizationViewProps) {
  const [jvmPreset, setJvmPreset] = useState<JvmPreset>(server.jvmPreset);
  const [antiLagTuning, setAntiLagTuning] = useState(true);
  const [autoRestartEnabled, setAutoRestartEnabled] = useState(server.autoRestartEnabled);
  const [savingOpt, setSavingOpt] = useState(false);

  const [tunnelEnabled, setTunnelEnabled] = useState(server.playit.enabled);
  const [publicAddress, setPublicAddress] = useState(server.playit.publicAddress || '');
  const [customIp, setCustomIp] = useState(server.playit.customIp || '');
  const [protocol, setProtocol] = useState<'tcp' | 'tcp+udp'>(server.playit.protocol || 'tcp');
  const [savingTunnel, setSavingTunnel] = useState(false);

  useEffect(() => {
    setJvmPreset(server.jvmPreset);
    setAutoRestartEnabled(server.autoRestartEnabled);
    setTunnelEnabled(server.playit.enabled);
    setPublicAddress(server.playit.publicAddress || '');
    setCustomIp(server.playit.customIp || '');
    setProtocol(server.playit.protocol || 'tcp');
  }, [server.id]);

  async function handleApplyOptimization() {
    setSavingOpt(true);
    try {
      const res = await api.applyOptimization(server.id, {
        jvmPreset,
        antiLagTuning,
        autoRestartEnabled,
      });
      onServerUpdate(res.server);
      onNotify(`Applied ${jvmPreset.toUpperCase()} tuning (${res.updatedFiles.join(', ')})`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingOpt(false);
    }
  }

  async function handleSaveTunnel(e: React.FormEvent) {
    e.preventDefault();
    setSavingTunnel(true);
    try {
      const res = await api.updateTunnel(server.id, {
        enabled: tunnelEnabled,
        publicAddress,
        customIp,
        protocol,
      });
      onServerUpdate(res.server);
      onNotify('Saved network tunnel & public endpoint configuration');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSavingTunnel(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* JVM & Anti-Lag Tuning */}
      <div className="obsidian-panel rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Cpu className="w-5 h-5 text-blue-500" />
            <div>
              <h2 className="font-display text-base font-semibold">
                Performance Optimization &amp; CrashGuard
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Tailored for {server.ramLimitMb} MB RAM and {server.cpuCores} vCore CPU allocation.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={savingOpt}
            onClick={handleApplyOptimization}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
          >
            {savingOpt ? 'Applying...' : 'Apply Optimization'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {PRESETS.map((p) => {
            const active = jvmPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setJvmPreset(p.id)}
                className={`text-left p-4 rounded-xl border transition-colors ${
                  active
                    ? 'bg-blue-600/10 border-blue-500'
                    : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-sm font-semibold">{p.title}</span>
                  {active && <Check className="w-4 h-4 text-blue-500 shrink-0" />}
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  {p.summary}
                </p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
          <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 cursor-pointer">
            <div>
              <div className="text-xs font-medium">Apply Anti-Lag Config Tuning</div>
              <div className="text-xs text-zinc-500 mt-0.5">
                Tunes view-distance (7), simulation-distance (5), and entity activation ranges.
              </div>
            </div>
            <input
              type="checkbox"
              checked={antiLagTuning}
              onChange={(e) => setAntiLagTuning(e.target.checked)}
              className="accent-blue-500"
            />
          </label>

          <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 cursor-pointer">
            <div>
              <div className="text-xs font-medium">Crash Detection &amp; Auto-Recovery</div>
              <div className="text-xs text-zinc-500 mt-0.5">
                Automatically detects non-zero exits and restarts crashed servers safely.
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoRestartEnabled}
              onChange={(e) => setAutoRestartEnabled(e.target.checked)}
              className="accent-blue-500"
            />
          </label>
        </div>
      </div>

      {/* Playit.gg & Public Endpoint Tunnel */}
      <form onSubmit={handleSaveTunnel} className="obsidian-panel rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
          <div className="flex items-center gap-3">
            <Globe className="w-5 h-5 text-emerald-500" />
            <div>
              <h2 className="font-display text-base font-semibold">
                Public Endpoint &amp; playit.gg Tunnel
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Status: <span className="font-mono capitalize">{server.playit.status}</span> · Local target{' '}
                <span className="font-mono">{server.playit.localTarget}</span>
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={savingTunnel}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{savingTunnel ? 'Saving...' : 'Save Tunnel'}</span>
          </button>
        </div>

        <label className="flex items-center justify-between gap-3 p-3.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 cursor-pointer">
          <div>
            <div className="text-xs font-medium">Enable playit.gg Tunnel</div>
            <div className="text-xs text-zinc-500">
              Exposes your server over an encrypted anycast tunnel without port forwarding.
            </div>
          </div>
          <input
            type="checkbox"
            checked={tunnelEnabled}
            onChange={(e) => setTunnelEnabled(e.target.checked)}
            className="accent-emerald-500"
          />
        </label>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Public Address</label>
            <input
              type="text"
              value={publicAddress}
              onChange={(e) => setPublicAddress(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Custom Fallback IP / Host</label>
            <input
              type="text"
              value={customIp}
              onChange={(e) => setCustomIp(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            />
          </div>
          <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
            <label className="block text-xs font-medium mb-2">Playit Account Claim</label>
            {server.playit.claimUrl ? (
              <a
                href={server.playit.claimUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-amber-500 hover:text-amber-400 underline underline-offset-4"
              >
                Open Playit claim page
              </a>
            ) : (
              <p className="text-xs text-zinc-500">
                Enable the tunnel and start the server to generate a Playit claim link.
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Protocol</label>
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as 'tcp' | 'tcp+udp')}
              className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
            >
              <option value="tcp">TCP (Java Edition)</option>
              <option value="tcp+udp">TCP + UDP (Bedrock / Geyser)</option>
            </select>
          </div>
        </div>
      </form>
    </div>
  );
}
