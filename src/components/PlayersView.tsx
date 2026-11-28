import React, { useEffect, useState } from 'react';
import { Ban, Shield, UserCheck, UserMinus, UserPlus, Users, LogIn, LogOut } from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  BanEntry,
  PlayerActivityEntry,
  PlayerIdentity,
  PlayerOpEntry,
  ServerWithMetrics,
} from '../../shared/types.ts';

interface PlayersViewProps {
  server: ServerWithMetrics;
  onServerUpdate: (server: ServerWithMetrics) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function PlayersView({ server, onServerUpdate, onNotify }: PlayersViewProps) {
  const [onlinePlayers, setOnlinePlayers] = useState<string[]>(server.playerNames || []);
  const [knownPlayers, setKnownPlayers] = useState<PlayerIdentity[]>(server.knownPlayers || []);
  const [whitelist, setWhitelist] = useState<PlayerIdentity[]>([]);
  const [ops, setOps] = useState<PlayerOpEntry[]>([]);
  const [bannedPlayers, setBannedPlayers] = useState<BanEntry[]>(server.bannedPlayers || []);
  const [playerHistory, setPlayerHistory] = useState<PlayerActivityEntry[]>(
    server.playerHistory || []
  );
  const [loading, setLoading] = useState(true);

  const [playerInput, setPlayerInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadPlayers() {
    setLoading(true);
    try {
      const res = await api.getPlayers(server.id);
      setOnlinePlayers(res.onlinePlayers);
      setKnownPlayers(res.knownPlayers);
      setWhitelist(res.whitelist);
      setOps(res.ops);
      setBannedPlayers(res.bannedPlayers);
      setPlayerHistory(res.playerHistory);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPlayers();
  }, [server.id]);

  async function runAction(
    action:
      | 'join'
      | 'leave'
      | 'kick'
      | 'ban'
      | 'unban'
      | 'whitelist_add'
      | 'whitelist_remove'
      | 'op'
      | 'deop',
    targetName: string,
    reason?: string
  ) {
    const clean = targetName.trim();
    if (!clean) return;
    setBusy(true);
    try {
      const res = await api.playerAction(server.id, {
        action,
        playerName: clean,
        reason: reason?.trim() || undefined,
      });
      onServerUpdate(res.server);
      setOnlinePlayers(res.onlinePlayers);
      setKnownPlayers(res.knownPlayers);
      setWhitelist(res.whitelist);
      setOps(res.ops);
      setBannedPlayers(res.bannedPlayers);
      setPlayerHistory(res.playerHistory);
      onNotify(`Executed ${action.replace('_', ' ')} for ${clean}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Quick Moderation Bar */}
      <div className="obsidian-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Users className="w-5 h-5 text-blue-500" />
            <div>
              <h2 className="font-display text-base font-semibold">Player &amp; Permission Manager</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Online: {onlinePlayers.length} / {server.maxPlayers} · Whitelisted: {whitelist.length} · Operators: {ops.length} · Banned: {bannedPlayers.length}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <input
            type="text"
            value={playerInput}
            onChange={(e) => setPlayerInput(e.target.value)}
            placeholder="Minecraft username (e.g. Steve)"
            className="md:col-span-4 px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
          />
          <input
            type="text"
            value={reasonInput}
            onChange={(e) => setReasonInput(e.target.value)}
            placeholder="Reason (optional for kick/ban)"
            className="md:col-span-3 px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
          />
          <div className="md:col-span-5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !playerInput.trim()}
              onClick={() => runAction('op', playerInput)}
              className="px-2.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>OP</span>
            </button>
            <button
              type="button"
              disabled={busy || !playerInput.trim()}
              onClick={() => runAction('whitelist_add', playerInput)}
              className="px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Whitelist</span>
            </button>
            <button
              type="button"
              disabled={busy || !playerInput.trim()}
              onClick={() => runAction('kick', playerInput, reasonInput)}
              className="px-2.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <UserMinus className="w-3.5 h-3.5" />
              <span>Kick</span>
            </button>
            <button
              type="button"
              disabled={busy || !playerInput.trim()}
              onClick={() => runAction('ban', playerInput, reasonInput)}
              className="px-2.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Ban className="w-3.5 h-3.5" />
              <span>Ban</span>
            </button>
            <button
              type="button"
              disabled={busy || !playerInput.trim()}
              onClick={() => runAction('join', playerInput)}
              title="Simulate player join for testing"
              className="px-2.5 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5 text-emerald-500" />
              <span>Join</span>
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="obsidian-panel rounded-xl p-8 text-center text-xs text-zinc-500">
          Loading player rosters...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Online & Known Players */}
          <div className="obsidian-panel rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">
              Online Now ({onlinePlayers.length}) &amp; Offline Known ({knownPlayers.length})
            </h3>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {onlinePlayers.map((name) => {
                const known = knownPlayers.find((k) => k.name.toLowerCase() === name.toLowerCase());
                return (
                  <div
                    key={name}
                    className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-mono font-semibold text-emerald-500">{name} · Online</div>
                      {known && <div className="font-mono text-[10px] text-zinc-500">{known.uuid}</div>}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => runAction('leave', name)}
                        className="p-1 text-zinc-400 hover:text-amber-500"
                        title="Disconnect / Leave"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => runAction('kick', name, 'Kicked by admin')}
                        className="px-2 py-1 rounded bg-amber-600/20 text-amber-500 text-[11px]"
                      >
                        Kick
                      </button>
                      <button
                        type="button"
                        onClick={() => runAction('ban', name, 'Banned by admin')}
                        className="px-2 py-1 rounded bg-red-600/20 text-red-500 text-[11px]"
                      >
                        Ban
                      </button>
                    </div>
                  </div>
                );
              })}

              {knownPlayers
                .filter((k) => !onlinePlayers.some((p) => p.toLowerCase() === k.name.toLowerCase()))
                .map((p) => (
                  <div
                    key={p.uuid}
                    className="p-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-mono font-medium">{p.name} · Offline</div>
                      <div className="font-mono text-[10px] text-zinc-500">{p.uuid}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => runAction('op', p.name)}
                        className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 text-[11px]"
                      >
                        OP
                      </button>
                      <button
                        type="button"
                        onClick={() => runAction('ban', p.name, 'Banned by admin')}
                        className="px-2 py-1 rounded bg-red-600/15 text-red-500 text-[11px]"
                      >
                        Ban
                      </button>
                    </div>
                  </div>
                ))}

              {onlinePlayers.length === 0 && knownPlayers.length === 0 && (
                <div className="text-xs text-zinc-500 py-4 text-center">
                  No player records yet. Players appear automatically when they connect or when added above.
                </div>
              )}
            </div>
          </div>

          {/* Operators, Whitelist & Bans */}
          <div className="obsidian-panel rounded-xl p-5 space-y-4">
            <div>
              <h3 className="font-display text-sm font-semibold mb-2">
                Operators (ops.json · {ops.length})
              </h3>
              {ops.length === 0 ? (
                <div className="text-xs text-zinc-500">No operators configured.</div>
              ) : (
                <div className="space-y-1.5">
                  {ops.map((o) => (
                    <div
                      key={o.uuid}
                      className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-xs"
                    >
                      <span className="font-mono">
                        {o.name} (Level {o.level}) · <span className="text-zinc-500">{o.uuid.slice(0, 8)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => runAction('deop', o.name)}
                        className="text-red-500 hover:underline"
                      >
                        Remove OP
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="font-display text-sm font-semibold mb-2">
                Whitelist (whitelist.json · {whitelist.length})
              </h3>
              {whitelist.length === 0 ? (
                <div className="text-xs text-zinc-500">Whitelist is empty.</div>
              ) : (
                <div className="space-y-1.5">
                  {whitelist.map((w) => (
                    <div
                      key={w.uuid}
                      className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-xs"
                    >
                      <span className="font-mono">{w.name}</span>
                      <button
                        type="button"
                        onClick={() => runAction('whitelist_remove', w.name)}
                        className="text-red-500 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="font-display text-sm font-semibold mb-2">
                Banned Players (banned-players.json · {bannedPlayers.length})
              </h3>
              {bannedPlayers.length === 0 ? (
                <div className="text-xs text-zinc-500">No active bans.</div>
              ) : (
                <div className="space-y-1.5">
                  {bannedPlayers.map((b) => (
                    <div
                      key={b.uuid}
                      className="px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/25 flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="font-mono font-medium">{b.name}</span>
                        <span className="text-zinc-500 ml-2">({b.reason})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => runAction('unban', b.name)}
                        className="text-emerald-500 hover:underline font-medium"
                      >
                        Unban
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Player Join/Leave/Moderation History */}
      <div className="obsidian-panel rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/90 flex items-center gap-2 text-xs font-semibold">
          <UserPlus className="w-4 h-4 text-zinc-400" />
          <span>Player Activity Logs ({playerHistory.length})</span>
        </div>
        {playerHistory.length === 0 ? (
          <div className="p-6 text-center text-xs text-zinc-500">No player events logged yet.</div>
        ) : (
          <div className="max-h-64 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
            {playerHistory.map((ev) => (
              <div key={ev.id} className="px-4 py-2 flex items-center justify-between gap-3">
                <div>
                  <span className="font-mono font-semibold">{ev.playerName}</span>
                  <span className="text-zinc-500 mx-1.5">·</span>
                  <span className="uppercase font-mono text-[11px] text-blue-500">{ev.action}</span>
                  <span className="text-zinc-500 ml-2">{ev.details}</span>
                </div>
                <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                  {new Date(ev.timestamp).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
