import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  RotateCw,
  Copy,
  Check,
  Terminal,
  Send,
  Search,
  Trash2,
  Skull,
  OctagonAlert,
  Activity,
  History,
  X,
  Globe,
  Cpu,
  HardDrive,
  ArrowDown,
  ArrowUp,
  Clock,
  Lock,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { Sparkline } from './Sparkline.tsx';
import {
  formatTimeRemaining,
  isServerTimeExpired,
  type ConsoleLogLine,
  type ServerWithMetrics,
} from '../../shared/types.ts';

interface ConsoleViewProps {
  server: ServerWithMetrics;
  logs: ConsoleLogLine[];
  wsConnected: boolean;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onSendCommand: (cmd: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

export function ConsoleView({
  server,
  logs,
  wsConnected,
  onServerUpdate,
  onSendCommand,
  onNotify,
}: ConsoleViewProps) {
  const [command, setCommand] = useState('');
  const [busyPower, setBusyPower] = useState(false);
  const [copiedIp, setCopiedIp] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [logFilter, setLogFilter] = useState<'ALL' | 'INFO' | 'SYSTEM' | 'TUNNEL' | 'CRASH' | 'ALERTS'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [clearedBeforeId, setClearedBeforeId] = useState<string | null>(null);
  const [showActivityDrawer, setShowActivityDrawer] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [cpuHistory, setCpuHistory] = useState<number[]>([server.metrics.cpuPercent]);
  const [ramHistory, setRamHistory] = useState<number[]>([server.metrics.ramUsedMb]);
  const [netHistory, setNetHistory] = useState<number[]>([
    Math.round((server.metrics.netRxBps + server.metrics.netTxBps) / 1024),
  ]);

  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!server.expiresAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [server.expiresAt]);

  useEffect(() => {
    setCpuHistory((prev) => [...prev.slice(-23), server.metrics.cpuPercent]);
    setRamHistory((prev) => [...prev.slice(-23), server.metrics.ramUsedMb]);
    setNetHistory((prev) => [
      ...prev.slice(-23),
      Math.round((server.metrics.netRxBps + server.metrics.netTxBps) / 1024),
    ]);
  }, [
    server.metrics.cpuPercent,
    server.metrics.ramUsedMb,
    server.metrics.netRxBps,
    server.metrics.netTxBps,
    server.status,
  ]);

  useEffect(() => {
    if (autoScroll && logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'auto' });
    }
  }, [logs.length, autoScroll]);

  async function handlePower(
    action: 'start' | 'stop' | 'restart' | 'wake' | 'force-stop' | 'kill'
  ) {
    setBusyPower(true);
    try {
      const res = await api.powerAction(server.id, action);
      onServerUpdate(res.server);
      if (action === 'kill') onNotify('Sent SIGKILL to server process');
      if (action === 'force-stop') onNotify('Force-stopped server process');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusyPower(false);
    }
  }

  function handleCopyAddress() {
    const addr =
      server.playit.enabled && server.playit.publicAddress
        ? server.playit.publicAddress
        : `${server.playit.customIp || '127.0.0.1'}:${server.port}`;
    navigator.clipboard
      .writeText(addr)
      .then(() => {
        setCopiedIp(true);
        setTimeout(() => setCopiedIp(false), 1800);
      })
      .catch(() => onNotify('Clipboard permission denied; copy address manually', true));
  }

  function submitCommand(e: React.FormEvent) {
    e.preventDefault();
    if (!command.trim()) return;
    onSendCommand(command.trim());
    setCommand('');
  }

  const statusTextColor =
    server.status === 'online'
      ? 'text-emerald-500'
      : server.status === 'crashed' || server.status === 'suspended'
        ? 'text-red-500'
        : server.status === 'hibernating' || server.status === 'starting'
          ? 'text-amber-500'
          : 'text-zinc-400';

  const startIdx = clearedBeforeId
    ? Math.max(0, logs.findIndex((l) => l.id === clearedBeforeId) + 1)
    : 0;
  const visibleLogs = logs.slice(startIdx).filter((line) => {
    if (logFilter === 'INFO' && line.level !== 'INFO') return false;
    if (logFilter === 'SYSTEM' && line.level !== 'SYSTEM') return false;
    if (logFilter === 'TUNNEL' && line.level !== 'TUNNEL') return false;
    if (logFilter === 'CRASH' && line.level !== 'CRASH') return false;
    if (
      logFilter === 'ALERTS' &&
      line.level !== 'WARN' &&
      line.level !== 'ERROR' &&
      line.level !== 'CRASH'
    ) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        line.message.toLowerCase().includes(q) ||
        line.source.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const displayEndpoint =
    server.playit.enabled && server.playit.publicAddress
      ? server.playit.publicAddress
      : `${server.playit.customIp || '127.0.0.1'}:${server.port}`;

  const isRunning = server.status === 'online' || server.status === 'starting';
  const timeExpired = isServerTimeExpired(server, nowMs);
  const timeRemainingText = formatTimeRemaining(server.expiresAt, nowMs);

  return (
    <div className="space-y-5">
      {timeExpired && (
        <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/40 text-xs text-red-700 dark:text-red-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Lock className="w-4 h-4 text-red-500 shrink-0" />
            <span>
              <strong>Server time limit ended.</strong> This server was stopped cleanly with zero data loss (all worlds, files, configs, and backups are preserved). Starting is blocked until an administrator adds more time.
            </span>
          </div>
          <span className="font-mono text-[11px] uppercase px-2 py-0.5 rounded bg-red-500/20 text-red-400">
            Start Blocked
          </span>
        </div>
      )}

      {server.status === 'crashed' && (
        <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <OctagonAlert className="w-4 h-4 text-red-500 shrink-0" />
            <span>
              Server crash detected ({server.crashCount} total).{' '}
              {timeExpired
                ? 'Time limit has ended — administrator must add time before recovery start.'
                : server.autoRestartEnabled
                  ? 'CrashGuard auto-recovery is active and will restart automatically, or click Start.'
                  : 'Auto-recovery is disabled for this instance. Review Crash logs and click Start.'}
            </span>
          </div>
          <button
            type="button"
            disabled={busyPower || server.suspended || timeExpired}
            title={timeExpired ? 'Time limit ended — administrator must add time' : 'Recover & Start'}
            onClick={() => handlePower('start')}
            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium whitespace-nowrap"
          >
            {timeExpired ? 'Blocked (Time Ended)' : 'Recover & Start'}
          </button>
        </div>
      )}

      {server.suspended && (
        <div className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-200">
          This server has been suspended by an administrator. Power and file actions are restricted until suspension is removed.
        </div>
      )}

      {/* Top Power Bar (AxoraCloud Control Header) */}
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-xl font-bold tracking-tight">{server.name}</h2>
            <span className={`text-xs font-semibold capitalize inline-flex items-center gap-1.5 ${statusTextColor}`}>
              {(server.status === 'online' || server.status === 'starting') && (
                <span className="w-2 h-2 rounded-full bg-current animate-pulse" />
              )}
              {server.status === 'hibernating' ? 'Hibernating' : server.status}
            </span>
            {server.crashCount > 0 && (
              <span className="text-xs font-mono text-amber-500">
                · {server.crashCount} crash{server.crashCount === 1 ? '' : 'es'}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span>
              {server.software} {server.version} ({server.edition})
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              TPS {server.metrics.tps.toFixed(2)} · MSPT {server.metrics.mspt.toFixed(1)}ms
            </span>
            <span aria-hidden="true">·</span>
            <span className={wsConnected ? 'text-emerald-500' : 'text-amber-500'}>
              {wsConnected ? 'Live Stream' : 'Reconnecting'}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-mono ${
                timeExpired
                  ? 'text-red-500 font-semibold'
                  : server.expiresAt
                    ? 'text-amber-500'
                    : 'text-emerald-500'
              }`}
            >
              {timeExpired
                ? 'Time Limit Ended'
                : server.expiresAt
                  ? `Time Left: ${timeRemainingText}`
                  : 'Permanent'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {server.status === 'hibernating' ? (
            <button
              type="button"
              disabled={busyPower || server.suspended || timeExpired}
              title={timeExpired ? 'Time limit ended — contact administrator to add time' : 'Wake'}
              onClick={() => handlePower('wake')}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap"
            >
              {timeExpired ? <Lock className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>{timeExpired ? 'Start Blocked' : 'Wake'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busyPower || isRunning || server.suspended || timeExpired}
              onClick={() => handlePower('start')}
              title={timeExpired ? 'Time limit ended — contact administrator to add time' : 'Start'}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap"
            >
              {timeExpired ? <Lock className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>{timeExpired ? 'Start Blocked' : 'Start'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={busyPower || !isRunning || server.suspended || timeExpired}
            onClick={() => handlePower('restart')}
            title={timeExpired ? 'Time limit ended — contact administrator to add time' : 'Restart'}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>Restart</span>
          </button>
          <button
            type="button"
            disabled={busyPower || !isRunning}
            onClick={() => handlePower('stop')}
            title="Graceful Stop"
            className="px-4 py-2 rounded-lg bg-[#fb4242] hover:brightness-110 disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>Stop</span>
          </button>
          <button
            type="button"
            disabled={busyPower || !isRunning}
            onClick={() => handlePower('force-stop')}
            title="Force Stop"
            className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>Force Stop</span>
          </button>
          <button
            type="button"
            disabled={busyPower || !isRunning}
            onClick={() => handlePower('kill')}
            title="Force Kill (SIGKILL)"
            className="px-3.5 py-2 rounded-lg bg-[#7f1d1d] hover:bg-[#991b1b] disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-all whitespace-nowrap"
          >
            <Skull className="w-3.5 h-3.5" />
            <span>Kill</span>
          </button>
          <button
            type="button"
            onClick={() => setShowActivityDrawer((v) => !v)}
            className="px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <History className="w-3.5 h-3.5 text-blue-500" />
            <span>History</span>
          </button>
        </div>
      </div>

      {/* Activity Drawer */}
      {showActivityDrawer && (
        <div className="obsidian-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Activity className="w-4 h-4 text-blue-500" />
              <span>Server Activity History ({server.activityHistory?.length || 0})</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowActivityDrawer(false)}
                className="p-1 text-zinc-400 hover:text-zinc-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {!server.activityHistory || server.activityHistory.length === 0 ? (
            <div className="text-xs text-zinc-500 py-2">No activity recorded yet.</div>
          ) : (
            <div className="max-h-48 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/70 text-xs">
              {server.activityHistory.slice(0, 20).map((item) => (
                <div key={item.id} className="py-2 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono font-medium">{item.action}</span>
                    <span className="text-zinc-500 mx-1.5">·</span>
                    <span>{item.details}</span>
                    <span className="text-zinc-500 ml-2">by {item.actor}</span>
                  </div>
                  <span className="font-mono text-[11px] text-zinc-500 shrink-0 tabular-nums">
                    {new Date(item.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* AxoraCloud Main Console Split: [Terminal | 320px Telemetry Stack] */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-5 items-start">
        {/* Left: Real-Time Terminal */}
        <div className="space-y-3 min-w-0">
          <div className="bg-[#131010] border border-zinc-800/90 rounded-[10px] overflow-hidden flex flex-col shadow-xl shadow-black/30">
            <div className="px-4 py-2.5 bg-zinc-900/90 border-b border-zinc-800/90 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                <Terminal className="w-4 h-4 text-blue-400" />
                <span>Console</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-0.5 p-0.5 bg-zinc-950 border border-zinc-800 rounded-lg">
                  {(['ALL', 'INFO', 'SYSTEM', 'TUNNEL', 'CRASH', 'ALERTS'] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setLogFilter(lvl)}
                      className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                        logFilter === lvl
                          ? 'bg-zinc-800 text-zinc-100'
                          : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      {lvl === 'ALL'
                        ? 'All'
                        : lvl === 'ALERTS'
                          ? 'Warn/Err'
                          : lvl === 'CRASH'
                            ? 'Crash'
                            : lvl[0] + lvl.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter logs..."
                    className="pl-8 pr-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 placeholder:text-zinc-600 w-32 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (logs.length > 0) setClearedBeforeId(logs[logs.length - 1].id);
                  }}
                  title="Clear console view"
                  className="p-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-200"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>

                <label className="flex items-center gap-1.5 text-xs text-zinc-400 cursor-pointer select-none pl-1">
                  <input
                    type="checkbox"
                    checked={autoScroll}
                    onChange={(e) => setAutoScroll(e.target.checked)}
                    className="rounded border-zinc-700 bg-zinc-900 accent-blue-500"
                  />
                  <span>Follow</span>
                </label>
              </div>
            </div>

            <div className="h-[420px] xl:h-[540px] overflow-y-auto overflow-x-hidden px-4 py-3.5 bg-[#0d0c0c] font-mono text-[12px] sm:text-[12.5px] leading-[1.62] text-[#c9c9c9] space-y-1 select-text">
              {visibleLogs.length === 0 ? (
                <div className="text-zinc-500 py-16 text-center">
                  {logs.length === 0
                    ? `Console ready. Click Start to boot ${server.software} ${server.version}.`
                    : 'No log lines match the current filter.'}
                </div>
              ) : (
                visibleLogs.map((line) => {
                  const claimUrlMatch =
                    line.message.match(/https?:\/\/playit\.gg\/claim\/[a-zA-Z0-9_-]+/i);
                  const claimCode = claimUrlMatch?.[0].split('/').pop() || '';
                  const levelClass =
                    line.level === 'CRASH'
                      ? 'text-rose-400 font-semibold'
                      : line.level === 'ERROR'
                        ? 'text-red-400'
                        : line.level === 'WARN'
                          ? 'text-amber-400'
                          : line.level === 'TUNNEL'
                            ? 'text-cyan-400'
                            : line.level === 'SYSTEM'
                              ? 'text-blue-400'
                              : 'text-emerald-400';

                  return (
                    <div
                      key={line.id}
                      className="flex items-start gap-2 break-all hover:bg-white/[0.03] px-1 rounded"
                    >
                      <span className="text-zinc-600 shrink-0 tabular-nums">[{line.timestamp}]</span>
                      <span className={`${levelClass} shrink-0`}>
                        [{line.source}/{line.level}]
                      </span>
                      {claimUrlMatch ? (
                        <span className="text-yellow-300 font-semibold">
                          Playit claim code: {claimCode}{' '}
                          <a
                            href={claimUrlMatch[0]}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline decoration-yellow-400 text-yellow-300 hover:text-yellow-100 cursor-pointer"
                            title="Open Playit claim page"
                          >
                            Click to open
                          </a>
                        </span>
                      ) : (
                        <span className="text-[#d4d4d8]">{line.message}</span>
                      )}
                    </div>
                  );
                })
              )}
              <div ref={logEndRef} />
            </div>

            <form
              onSubmit={submitCommand}
              className="border-t border-zinc-800/90 bg-zinc-900/90 p-2.5 flex items-center gap-2"
            >
              <span className="font-mono text-xs text-blue-400 pl-2 shrink-0">&gt;_</span>
              <input
                type="text"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                disabled={!isRunning}
                placeholder={
                  server.status === 'online'
                    ? 'Type a command...'
                    : 'Start server to send commands...'
                }
                className="flex-1 bg-transparent text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none py-1.5"
              />
              <button
                type="submit"
                disabled={!command.trim() || !isRunning}
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </form>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-zinc-500 mr-1">Quick commands:</span>
            {['help', 'list', 'tps', 'plugins', 'save-all', 'playit status'].map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={server.status !== 'online'}
                onClick={() => onSendCommand(cmd)}
                className="px-2.5 py-1 rounded bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 border border-zinc-200 dark:border-zinc-800 font-mono text-zinc-700 dark:text-zinc-300 transition-colors"
              >
                {cmd}
              </button>
            ))}
          </div>
        </div>

        {/* Right: 320px AxoraCloud Server Telemetry Stack */}
        <div className="space-y-3">
          <div className="obsidian-panel rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Address</span>
              <Globe className="w-3.5 h-3.5 text-blue-500" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 truncate tabular-nums">
                {displayEndpoint}
              </span>
              <button
                type="button"
                onClick={handleCopyAddress}
                title="Copy Connection Info"
                className="p-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
              >
                {copiedIp ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="text-[11px] font-mono text-zinc-500">
              Port {server.port} · Node {server.nodeId}
            </div>
          </div>

          <div className="obsidian-panel rounded-xl p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Uptime &amp; Time Limit</span>
              <Clock className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="font-mono text-lg font-semibold tabular-nums">
              {formatDuration(server.metrics.uptimeSeconds)}
            </div>
            <div className="text-[11px] font-mono text-zinc-500">
              {server.status === 'hibernating'
                ? 'Hibernating'
                : server.status === 'online'
                  ? server.onlinePlayers > 0
                    ? `${server.onlinePlayers}/${server.maxPlayers} online`
                    : 'Online'
                  : server.autoRestartEnabled
                    ? 'CrashGuard Armed'
                    : 'CrashGuard Off'}
            </div>
            <div
              className={`text-[11px] font-mono pt-1 border-t border-zinc-200 dark:border-zinc-800/80 ${
                timeExpired
                  ? 'text-red-500 font-semibold'
                  : server.expiresAt
                    ? 'text-amber-500'
                    : 'text-emerald-500'
              }`}
            >
              {timeExpired
                ? 'Limit Ended · Admin Time Required'
                : server.expiresAt
                  ? `Remaining: ${timeRemainingText}`
                  : 'Time Limit: Permanent'}
            </div>
          </div>

          <div className="obsidian-panel rounded-xl p-4 space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-blue-500" />
                <span>CPU Load ({server.cpuCores} vCore)</span>
              </span>
              <span className="font-mono text-sm font-semibold tabular-nums">
                {server.metrics.cpuPercent.toFixed(1)}%
              </span>
            </div>
            <Sparkline data={cpuHistory} max={100} stroke="#3B82F6" fill="rgba(59,130,246,0.18)" />
          </div>

          <div className="obsidian-panel rounded-xl p-4 space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Memory ({(server.ramLimitMb / 1024).toFixed(1)} GB)
              </span>
              <span className="font-mono text-sm font-semibold tabular-nums">
                {server.metrics.ramUsedMb} MB
              </span>
            </div>
            <Sparkline
              data={ramHistory}
              max={server.ramLimitMb}
              stroke="#10B981"
              fill="rgba(16,185,129,0.18)"
            />
          </div>

          <div className="obsidian-panel rounded-xl p-4 space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-indigo-400" />
                <span>Disk</span>
              </span>
              <span className="font-mono text-xs font-semibold tabular-nums">
                {server.metrics.diskUsedMb.toFixed(1)} / {server.diskLimitMb} MB
              </span>
            </div>
            <div className="h-1.5 rounded bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-indigo-500 transition-all"
                style={{
                  width: `${Math.min(100, (server.metrics.diskUsedMb / Math.max(1, server.diskLimitMb)) * 100)}%`,
                }}
              />
            </div>
          </div>

          <div className="obsidian-panel rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>Network</span>
              <span className="font-mono text-[11px] tabular-nums flex items-center gap-2">
                <span className="inline-flex items-center gap-0.5 text-cyan-500">
                  <ArrowDown className="w-3 h-3" />
                  {formatRate(server.metrics.netRxBps)}
                </span>
                <span className="inline-flex items-center gap-0.5 text-indigo-400">
                  <ArrowUp className="w-3 h-3" />
                  {formatRate(server.metrics.netTxBps)}
                </span>
              </span>
            </div>
            <Sparkline
              data={netHistory}
              max={Math.max(64, ...netHistory)}
              stroke="#06B6D4"
              fill="rgba(6,182,212,0.18)"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
