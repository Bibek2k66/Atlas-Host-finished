import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Cpu,
  Eye,
  EyeOff,
  FolderArchive,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  Moon,
  ShieldCheck,
  Sun,
  Terminal,
  User,
} from 'lucide-react';
import { api, type BootstrapStatus } from '../lib/api.ts';
import type { PlatformSettings, UserPublic } from '../../shared/types.ts';

interface AuthViewProps {
  settings: PlatformSettings;
  activeTheme?: 'dark' | 'light';
  initialMode?: 'login' | 'register';
  onBackToSite?: () => void;
  onToggleTheme?: () => void;
  onAuthenticated: (token: string, user: UserPublic) => void;
}

type VoxelKind = 'grass' | 'emerald' | 'diamond' | 'obsidian';

const VOXEL_PALETTES: Record<
  VoxelKind,
  { top: string; left: string; right: string; highlight: string; edge: string }
> = {
  grass: {
    top: '#34d399',
    left: '#059669',
    right: '#047857',
    highlight: '#6ee7b7',
    edge: '#10b981',
  },
  emerald: {
    top: '#2dd4bf',
    left: '#0d9488',
    right: '#115e59',
    highlight: '#99f6e4',
    edge: '#14b8a6',
  },
  diamond: {
    top: '#38bdf8',
    left: '#0284c7',
    right: '#0369a1',
    highlight: '#bae6fd',
    edge: '#0ea5e9',
  },
  obsidian: {
    top: '#818cf8',
    left: '#4f46e5',
    right: '#3730a3',
    highlight: '#c7d2fe',
    edge: '#6366f1',
  },
};

function IsometricVoxelBlock({
  kind,
  size = 64,
  className = '',
}: {
  kind: VoxelKind;
  size?: number;
  className?: string;
}) {
  const c = VOXEL_PALETTES[kind];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Top Face */}
      <polygon points="32,6 56,19 32,32 8,19" fill={c.top} />
      {/* Left Face */}
      <polygon points="8,19 32,32 32,58 8,45" fill={c.left} />
      {/* Right Face */}
      <polygon points="56,19 32,32 32,58 56,45" fill={c.right} />
      {/* Top Voxel Bevel Pixels */}
      <rect x="24" y="15" width="6" height="4" transform="rotate(-28 24 15)" fill={c.highlight} opacity="0.55" />
      <rect x="15" y="30" width="5" height="5" fill={c.highlight} opacity="0.35" />
      <rect x="41" y="34" width="5" height="5" fill={c.highlight} opacity="0.25" />
      {/* Isometric Crisp Wire Edges */}
      <polyline
        points="32,6 56,19 56,45 32,58 8,45 8,19 32,6"
        stroke={c.edge}
        strokeOpacity="0.65"
        strokeWidth="1.25"
      />
      <polyline
        points="8,19 32,32 56,19"
        stroke={c.highlight}
        strokeOpacity="0.6"
        strokeWidth="1"
      />
      <line x1="32" y1="32" x2="32" y2="58" stroke={c.highlight} strokeOpacity="0.45" strokeWidth="1" />
    </svg>
  );
}

function MinecraftParticleField({ theme }: { theme: 'dark' | 'light' }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let animId = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', handleResize);

    const palette =
      theme === 'dark'
        ? ['#34d399', '#38bdf8', '#60a5fa', '#818cf8']
        : ['#059669', '#0284c7', '#2563eb', '#4f46e5'];

    const count = Math.min(44, Math.max(20, Math.floor(width / 36)));
    const particles = Array.from({ length: count }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      size: 2.5 + Math.random() * 4.5,
      speedY: -(0.18 + Math.random() * 0.42),
      speedX: (Math.random() - 0.5) * 0.22,
      alpha: 0.16 + Math.random() * 0.42,
      phase: Math.random() * Math.PI * 2,
      color: palette[i % palette.length],
    }));

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        if (!reduceMotion) {
          p.y += p.speedY;
          p.x += p.speedX + Math.sin(time * 0.0006 + p.phase) * 0.12;
          if (p.y < -12) {
            p.y = height + 12;
            p.x = Math.random() * width;
          }
          if (p.x < -12) p.x = width + 12;
          if (p.x > width + 12) p.x = -12;
        }
        const twinkle = reduceMotion
          ? p.alpha
          : p.alpha * (0.65 + 0.35 * Math.sin(time * 0.002 + p.phase));
        ctx.globalAlpha = twinkle;
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), Math.round(p.size), Math.round(p.size));
      }
      ctx.globalAlpha = 1;
      if (!reduceMotion) {
        animId = window.requestAnimationFrame(draw);
      }
    };

    if (reduceMotion) {
      draw(0);
    } else {
      animId = window.requestAnimationFrame(draw);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      if (animId) window.cancelAnimationFrame(animId);
    };
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 opacity-80"
    />
  );
}

export function AuthView({
  settings,
  activeTheme = 'dark',
  initialMode = 'login',
  onBackToSite,
  onToggleTheme,
  onAuthenticated,
}: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>(initialMode);
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null);

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);

  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [previewInfo, setPreviewInfo] = useState<string | null>(null);
  const [fromAddress, setFromAddress] = useState<string>('noreply@atlashost.local');

  const shouldReduceMotion = useReducedMotion();
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entranceSoundPlayedRef = useRef(false);

  useEffect(() => {
    if (shouldReduceMotion || entranceSoundPlayedRef.current) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let disposed = false;
    let ctx: AudioContext | null = null;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;

    const playChord = (audioCtx: AudioContext) => {
      if (disposed || entranceSoundPlayedRef.current) return;
      entranceSoundPlayedRef.current = true;

      const now = audioCtx.currentTime;
      const masterGain = audioCtx.createGain();
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(750, now);
      filter.frequency.exponentialRampToValueAtTime(3000, now + 2.0);
      filter.frequency.exponentialRampToValueAtTime(950, now + 5.05);
      filter.Q.setValueAtTime(0.9, now);

      masterGain.gain.setValueAtTime(0.0001, now);
      masterGain.gain.exponentialRampToValueAtTime(0.28, now + 0.7);
      masterGain.gain.exponentialRampToValueAtTime(0.21, now + 2.8);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 5.12);

      filter.connect(masterGain);
      masterGain.connect(audioCtx.destination);

      // Warm ascending Cmaj9 -> G5 ambient chime matching the 5s panel fade-in
      const notes: Array<{ freq: number; delay: number; gain: number; pan: number }> = [
        { freq: 261.63, delay: 0.0, gain: 0.36, pan: -0.25 }, // C4
        { freq: 392.0, delay: 0.32, gain: 0.3, pan: 0.2 }, // G4
        { freq: 493.88, delay: 0.68, gain: 0.26, pan: -0.15 }, // B4
        { freq: 587.33, delay: 1.08, gain: 0.24, pan: 0.25 }, // D5
        { freq: 659.25, delay: 1.5, gain: 0.22, pan: -0.08 }, // E5
        { freq: 783.99, delay: 1.96, gain: 0.25, pan: 0.14 }, // G5 (final resolving note)
      ];

      for (const note of notes) {
        const startAt = now + note.delay;
        const stopAt = now + 5.15;

        const oscMain = audioCtx.createOscillator();
        oscMain.type = 'sine';
        oscMain.frequency.setValueAtTime(note.freq, startAt);

        const oscWarm = audioCtx.createOscillator();
        oscWarm.type = 'triangle';
        oscWarm.frequency.setValueAtTime(note.freq * 2, startAt);

        const noteGain = audioCtx.createGain();
        noteGain.gain.setValueAtTime(0.0001, startAt);
        noteGain.gain.exponentialRampToValueAtTime(note.gain, startAt + 0.35);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, stopAt);

        const warmGain = audioCtx.createGain();
        warmGain.gain.setValueAtTime(0.0001, startAt);
        warmGain.gain.exponentialRampToValueAtTime(note.gain * 0.18, startAt + 0.28);
        warmGain.gain.exponentialRampToValueAtTime(0.0001, Math.min(stopAt, startAt + 3.4));

        if (typeof audioCtx.createStereoPanner === 'function') {
          const panner = audioCtx.createStereoPanner();
          panner.pan.setValueAtTime(note.pan, startAt);
          noteGain.connect(panner);
          panner.connect(filter);
        } else {
          noteGain.connect(filter);
        }

        oscMain.connect(noteGain);
        oscWarm.connect(warmGain);
        warmGain.connect(noteGain);

        oscMain.start(startAt);
        oscWarm.start(startAt);
        oscMain.stop(stopAt + 0.05);
        oscWarm.stop(stopAt + 0.05);
      }

      closeTimer = setTimeout(() => {
        if (audioCtx.state !== 'closed') {
          audioCtx.close().catch(() => {});
        }
      }, 5450);
    };

    const removeUnlockListeners = () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
    };

    const handleUnlock = () => {
      removeUnlockListeners();
      if (disposed || entranceSoundPlayedRef.current) return;
      try {
        if (!ctx || ctx.state === 'closed') {
          ctx = new AudioCtx();
        }
        ctx
          .resume()
          .then(() => {
            if (ctx && ctx.state === 'running') {
              playChord(ctx);
            }
          })
          .catch(() => {});
      } catch {
        // Ignore blocked audio contexts
      }
    };

    try {
      ctx = new AudioCtx();
      if (ctx.state === 'running') {
        playChord(ctx);
      } else {
        ctx
          .resume()
          .then(() => {
            if (ctx && ctx.state === 'running') {
              removeUnlockListeners();
              playChord(ctx);
            }
          })
          .catch(() => {});
        window.addEventListener('pointerdown', handleUnlock, { once: true, passive: true });
        window.addEventListener('keydown', handleUnlock, { once: true, passive: true });
      }
    } catch {
      // Web Audio unavailable
    }

    return () => {
      disposed = true;
      removeUnlockListeners();
      if (closeTimer) clearTimeout(closeTimer);
      if (ctx && ctx.state !== 'closed' && !entranceSoundPlayedRef.current) {
        ctx.close().catch(() => {});
      }
    };
  }, [shouldReduceMotion]);

  useEffect(() => {
    setMode(initialMode);
    setNeedsTotp(false);
    setError(null);
  }, [initialMode]);

  useEffect(() => {
    api
      .getBootstrapStatus()
      .then((status) => {
        setBootstrap(status);
      })
      .catch(() => {});
  }, []);

  function switchAuthMode(next: 'login' | 'register' | 'forgot' | 'reset') {
    setMode(next);
    setNeedsTotp(false);
    setError(null);
    if (next !== 'reset') {
      setPreviewInfo(null);
    }
  }

  async function dispatchOtpEmail() {
    setError(null);
    setPreviewInfo(null);
    setLoading(true);
    try {
      const res = await api.forgotPassword(email);
      if (res.fromAddress) setFromAddress(res.fromAddress);
      setPreviewInfo(res.message);
      setMode('reset');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPreviewInfo(null);
    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await api.register({ username, email, password });
        onAuthenticated(res.token, res.user);
      } else if (mode === 'login') {
        const res = await api.login({
          identifier,
          password,
          totpCode: needsTotp ? totpCode : undefined,
        });
        if (res.requiresTwoFactor) {
          setNeedsTotp(true);
          setLoading(false);
          return;
        }
        if (res.token && res.user) {
          onAuthenticated(res.token, res.user);
        }
      } else if (mode === 'forgot') {
        const res = await api.forgotPassword(email);
        if (res.fromAddress) setFromAddress(res.fromAddress);
        setPreviewInfo(res.message);
        setMode('reset');
      } else if (mode === 'reset') {
        if (newPassword !== confirmNewPassword) {
          setError('New password and confirmation do not match.');
          setLoading(false);
          return;
        }
        await api.resetPassword({ email, code: resetCode, newPassword });
        setPreviewInfo('Your password has been updated securely. Please sign in with your new credentials.');
        setResetCode('');
        setNewPassword('');
        setConfirmNewPassword('');
        setMode('login');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const nameParts = (settings.panelName || 'ATLAS host').trim().split(' ');
  const brandHead = nameParts[0];
  const brandTail = nameParts.slice(1).join(' ');

  return (
    <div className="relative min-h-screen overflow-hidden bg-zinc-100 dark:bg-[#070A0F] text-zinc-900 dark:text-zinc-100 flex flex-col justify-between">
      {/* Animated Minecraft Voxel Backdrop */}
      <div className="fixed inset-0 pointer-events-none auth-voxel-grid z-0" aria-hidden="true" />
      <div
        className="fixed inset-0 pointer-events-none z-0"
        aria-hidden="true"
        style={{
          background:
            activeTheme === 'dark'
              ? 'radial-gradient(ellipse 68% 48% at 18% 15%, rgba(16, 185, 129, 0.14), transparent 65%), radial-gradient(ellipse 62% 52% at 82% 80%, rgba(37, 99, 235, 0.16), transparent 65%), radial-gradient(ellipse 50% 45% at 55% 20%, rgba(14, 165, 233, 0.08), transparent 70%)'
              : 'radial-gradient(ellipse 68% 48% at 18% 15%, rgba(16, 185, 129, 0.1), transparent 65%), radial-gradient(ellipse 62% 52% at 82% 80%, rgba(37, 99, 235, 0.1), transparent 65%)',
        }}
      />
      <MinecraftParticleField theme={activeTheme} />

      {/* Floating Isometric Minecraft Blocks */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden" aria-hidden="true">
        <div className="voxel-float-slow hidden sm:block absolute top-24 left-[7%] opacity-75 drop-shadow-[0_14px_24px_rgba(16,185,129,0.25)]">
          <IsometricVoxelBlock kind="grass" size={72} />
        </div>
        <div
          className="voxel-float-alt hidden md:block absolute bottom-24 left-[12%] opacity-65 drop-shadow-[0_14px_24px_rgba(56,189,248,0.25)]"
          style={{ animationDelay: '1.3s' }}
        >
          <IsometricVoxelBlock kind="diamond" size={56} />
        </div>
        <div
          className="voxel-float-alt hidden sm:block absolute top-28 right-[8%] opacity-75 drop-shadow-[0_14px_24px_rgba(45,212,191,0.25)]"
          style={{ animationDelay: '0.7s' }}
        >
          <IsometricVoxelBlock kind="emerald" size={64} />
        </div>
        <div
          className="voxel-float-slow hidden lg:block absolute bottom-28 right-[9%] opacity-60 drop-shadow-[0_14px_24px_rgba(99,102,241,0.25)]"
          style={{ animationDelay: '2.1s' }}
        >
          <IsometricVoxelBlock kind="obsidian" size={60} />
        </div>
      </div>

      {/* Header */}
      <header className="relative z-10 border-b border-zinc-200/80 dark:border-zinc-800/80 bg-white/80 dark:bg-zinc-950/75 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 shrink-0">
            {onBackToSite && (
              <button
                type="button"
                onClick={onBackToSite}
                aria-label="Back to overview"
                className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-600 dark:text-zinc-300 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-9 h-9 rounded-lg bg-gradient-to-tr from-emerald-500 via-teal-500 to-blue-600 border border-emerald-400/35 flex items-center justify-center shrink-0 overflow-hidden shadow-lg shadow-emerald-600/20">
              {settings.panelLogo ? (
                <img src={settings.panelLogo} alt={settings.panelName} className="w-full h-full object-cover" />
              ) : (
                <span className="font-display text-sm font-bold text-white">
                  {brandHead.slice(0, 1).toUpperCase()}
                </span>
              )}
            </div>
            <div>
              <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap block leading-none">
                {brandHead}
                {brandTail ? <span className="text-emerald-500"> {brandTail}</span> : null}
              </span>
              <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 hidden sm:block">
                {settings.nodeName}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={activeTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              >
                {activeTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => switchAuthMode(mode === 'login' ? 'register' : 'login')}
              className="px-4 py-2 text-xs font-semibold rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {mode === 'login' ? 'Create Account' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Layout */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left Minecraft Hosting Identity Showcase */}
          <motion.section
            initial={shouldReduceMotion ? false : { opacity: 0, x: -20, filter: 'blur(6px)' }}
            animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
            transition={
              shouldReduceMotion
                ? { duration: 0.01 }
                : { duration: 4.8, delay: 0.1, ease: [0.22, 1, 0.36, 1] }
            }
            className="order-2 lg:order-1 lg:col-span-5 space-y-6 text-left"
          >
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 font-mono text-xs text-emerald-600 dark:text-emerald-400 tracking-wide">
                <IsometricVoxelBlock kind="emerald" size={20} />
                <span>{settings.panelName} · Minecraft Server Hosting</span>
              </div>
              <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.08]">
                Command your{' '}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-500 via-teal-400 to-blue-500">
                  Minecraft worlds
                </span>{' '}
                at full tick speed.
              </h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-md">
                {settings.websiteDescription ||
                  'Deploy, configure, and monitor Java & Bedrock game servers with real-time WebSocket console access, ZIP archiving, and live file management.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3">
              <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800/80 bg-white/75 dark:bg-zinc-900/55 backdrop-blur-md p-3.5 flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center shrink-0">
                  <Terminal className="w-4 h-4 text-emerald-500" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Live Console &amp; Power Control</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    Real-time WebSocket command execution, TPS telemetry, and auto crash recovery.
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800/80 bg-white/75 dark:bg-zinc-900/55 backdrop-blur-md p-3.5 flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-blue-500/12 border border-blue-500/25 flex items-center justify-center shrink-0">
                  <FolderArchive className="w-4 h-4 text-blue-500" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Files, ZIP/UNZIP &amp; World Tools</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    Resumable chunked uploads, inline config editor, SHA-256 backups, and dimension tools.
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200/80 dark:border-zinc-800/80 bg-white/75 dark:bg-zinc-900/55 backdrop-blur-md p-3.5 flex items-start gap-3 sm:col-span-2 lg:col-span-1">
                <div className="w-8 h-8 rounded-lg bg-cyan-500/12 border border-cyan-500/25 flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4 text-cyan-500" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Paper · Purpur · Fabric · Forge · Bedrock</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    One-click Modrinth plugins/mods, JVM optimization presets, and playit.gg tunneling.
                  </div>
                </div>
              </div>
            </div>
          </motion.section>

          {/* Right Auth Card */}
          <motion.div
            initial={
              shouldReduceMotion
                ? false
                : { opacity: 0, y: 24, scale: 0.96, filter: 'blur(8px)' }
            }
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
            transition={
              shouldReduceMotion
                ? { duration: 0.01 }
                : { duration: 5, ease: [0.22, 1, 0.36, 1] }
            }
            className="order-1 lg:order-2 lg:col-span-7 w-full max-w-md mx-auto lg:ml-auto lg:mr-0 relative"
          >
            {/* Subtle Ambient Card Halo */}
            <motion.div
              aria-hidden="true"
              initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.9 }}
              animate={{ opacity: 0.65, scale: 1 }}
              transition={
                shouldReduceMotion
                  ? { duration: 0.01 }
                  : { duration: 5.2, delay: 0.15, ease: [0.22, 1, 0.36, 1] }
              }
              className="absolute -inset-0.5 rounded-2xl bg-gradient-to-br from-emerald-500/30 via-blue-500/20 to-indigo-500/30 blur-lg pointer-events-none"
            />

            <div className="relative bg-white/95 dark:bg-zinc-900/90 backdrop-blur-xl border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-5 shadow-2xl shadow-black/25">
              {/* Top Voxel Accent Strip */}
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h1 className="font-display text-2xl font-bold tracking-tight">
                    {mode === 'register'
                      ? `Join ${settings.panelName}`
                      : mode === 'forgot'
                        ? 'Recover Account'
                        : mode === 'reset'
                          ? 'Verify Reset Code'
                          : `Sign in to ${settings.panelName}`}
                  </h1>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {mode === 'register'
                      ? 'Create your panel account. Servers are provisioned and assigned by administrators.'
                      : 'Access your assigned Minecraft instances, live console, and files.'}
                  </p>
                </div>
                <div className="hidden sm:flex w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 items-center justify-center shrink-0">
                  <Cpu className="w-5 h-5 text-emerald-500" />
                </div>
              </div>

              {/* Animated Segmented Mode Toggle */}
              {(mode === 'login' || mode === 'register') && (
                <div className="relative grid grid-cols-2 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl">
                  <button
                    type="button"
                    onClick={() => switchAuthMode('login')}
                    className={`relative z-10 py-2 px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      mode === 'login'
                        ? 'text-zinc-900 dark:text-white'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
                    }`}
                  >
                    {mode === 'login' && (
                      <motion.span
                        layoutId="auth-mode-indicator"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-zinc-800/95 border border-zinc-200 dark:border-zinc-700 shadow-sm -z-10"
                      />
                    )}
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => switchAuthMode('register')}
                    className={`relative z-10 py-2 px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      mode === 'register'
                        ? 'text-zinc-900 dark:text-white'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
                    }`}
                  >
                    {mode === 'register' && (
                      <motion.span
                        layoutId="auth-mode-indicator"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-zinc-800/95 border border-zinc-200 dark:border-zinc-700 shadow-sm -z-10"
                      />
                    )}
                    Create Account
                  </button>
                </div>
              )}

              {mode === 'forgot' && (
                <div className="flex items-start gap-2.5 text-xs text-zinc-600 dark:text-zinc-300 px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  <KeyRound className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                  <span>
                    Enter your registered email address. An official no-reply correspondence with a 6-digit OTP will be dispatched to your inbox.
                  </span>
                </div>
              )}

              {mode === 'reset' && (
                <div className="flex items-start justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-300 px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  <div className="flex items-start gap-2">
                    <MailCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>
                      Enter the 6-digit OTP sent to <span className="font-mono">{email}</span> from <span className="font-mono text-emerald-500">{fromAddress}</span>. Check your inbox and spam folder.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={loading || !email.trim()}
                    onClick={() => void dispatchOtpEmail()}
                    className="text-[11px] font-semibold text-blue-500 hover:text-blue-400 whitespace-nowrap shrink-0"
                  >
                    Resend OTP
                  </button>
                </div>
              )}

              {mode === 'register' && bootstrap && !bootstrap.registrationEnabled && (
                <div className="px-3.5 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-200 flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                  <span>Public user registration is currently disabled by administrator.</span>
                </div>
              )}

              {mode === 'register' && bootstrap?.enforceIpLimit && bootstrap?.ipAlreadyRegistered && (
                <div className="px-3.5 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-200 flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                  <span>
                    An account is already registered from IP{' '}
                    <span className="font-mono tabular-nums">{bootstrap.detectedIp}</span>.
                  </span>
                </div>
              )}

              <AnimatePresence mode="wait">
                {previewInfo && (
                  <motion.div
                    key="preview-info"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    className="px-3.5 py-2.5 rounded-lg bg-blue-500/10 border border-blue-500/30 text-xs text-blue-700 dark:text-blue-200"
                  >
                    {previewInfo}
                  </motion.div>
                )}

                {error && (
                  <motion.div
                    key="auth-error"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    role="alert"
                    className="px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-200 flex items-start gap-2.5"
                  >
                    <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />
                    <span>{error}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence mode="wait">
                <motion.form
                  key={mode}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  onSubmit={handleSubmit}
                  className="space-y-4"
                >
                  {mode === 'register' && (
                    <>
                      <div className="group">
                        <label htmlFor="auth-username" className="block text-xs font-medium mb-1.5">
                          Username
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-zinc-400 group-focus-within:text-emerald-500 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-username"
                            type="text"
                            required
                            minLength={3}
                            maxLength={24}
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            placeholder="Choose a username"
                            className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                          />
                        </div>
                      </div>
                      <div className="group">
                        <label htmlFor="auth-email" className="block text-xs font-medium mb-1.5">
                          Email Address
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-zinc-400 group-focus-within:text-emerald-500 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-email"
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="player@example.com"
                            className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {mode === 'login' && (
                    <div className="group">
                      <label htmlFor="auth-identifier" className="block text-xs font-medium mb-1.5">
                        Username or Email
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-zinc-400 group-focus-within:text-emerald-500 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-identifier"
                          type="text"
                          required
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder="Username or email"
                          className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                        />
                      </div>
                    </div>
                  )}

                  {(mode === 'login' || mode === 'register') && (
                    <div className="group">
                      <label htmlFor="auth-password" className="block text-xs font-medium mb-1.5">
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-zinc-400 group-focus-within:text-emerald-500 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={mode === 'register' ? 6 : 1}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={mode === 'register' ? 'Minimum 6 characters' : '••••••••'}
                          className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition-colors"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {mode === 'login' && needsTotp && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="group"
                    >
                      <label
                        htmlFor="auth-totp"
                        className="flex items-center gap-1.5 text-xs font-medium mb-1.5 text-emerald-500"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>6-Digit Two-Factor Authentication Code</span>
                      </label>
                      <input
                        id="auth-totp"
                        type="text"
                        required
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value)}
                        placeholder="123456"
                        maxLength={6}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-emerald-500 font-mono text-sm tracking-widest focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      />
                    </motion.div>
                  )}

                  {(mode === 'forgot' || mode === 'reset') && (
                    <div className="group">
                      <label htmlFor="auth-reset-email" className="block text-xs font-medium mb-1.5">
                        Registered Email
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-zinc-400 group-focus-within:text-emerald-500 transition-colors absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-reset-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="player@example.com"
                          className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                        />
                      </div>
                    </div>
                  )}

                  {mode === 'reset' && (
                    <>
                      <div className="group">
                        <label htmlFor="auth-reset-code" className="block text-xs font-medium mb-1.5">
                          6-Digit OTP Verification Code
                        </label>
                        <input
                          id="auth-reset-code"
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={6}
                          value={resetCode}
                          onChange={(e) => setResetCode(e.target.value.replace(/\s+/g, ''))}
                          placeholder="Enter 6-digit OTP"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono text-sm tracking-widest transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                        />
                      </div>
                      <div className="group">
                        <label htmlFor="auth-new-password" className="block text-xs font-medium mb-1.5">
                          New Password
                        </label>
                        <input
                          id="auth-new-password"
                          type="password"
                          required
                          minLength={6}
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                        />
                      </div>
                      <div className="group">
                        <label htmlFor="auth-confirm-password" className="block text-xs font-medium mb-1.5">
                          Confirm New Password
                        </label>
                        <input
                          id="auth-confirm-password"
                          type="password"
                          required
                          minLength={6}
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          placeholder="Re-enter new password"
                          className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm transition-all focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                        />
                      </div>
                    </>
                  )}

                  <motion.button
                    type="submit"
                    whileHover={{ y: -1 }}
                    whileTap={{ scale: 0.99 }}
                    disabled={loading}
                    className="group w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-blue-600 hover:from-emerald-500 hover:via-teal-500 hover:to-blue-500 disabled:opacity-60 text-sm font-semibold text-white flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-600/20"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                    <span>
                      {loading
                        ? mode === 'register'
                          ? 'Creating Account...'
                          : mode === 'login'
                            ? 'Signing In...'
                            : 'Processing...'
                        : mode === 'register'
                          ? 'Create Account'
                          : mode === 'forgot'
                            ? 'Send Official OTP Email'
                            : mode === 'reset'
                              ? 'Verify OTP & Reset Password'
                              : needsTotp
                                ? 'Verify 2FA & Sign In'
                                : 'Sign In to Panel'}
                    </span>
                    {!loading && (
                      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                    )}
                  </motion.button>
                </motion.form>
              </AnimatePresence>

              {mode === 'login' && (
                <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchAuthMode('register')}
                    className="font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 underline underline-offset-2 transition-colors"
                  >
                    Create one
                  </button>
                </p>
              )}

              <div className="flex items-center justify-between text-xs text-zinc-500 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
                {mode === 'login' ? (
                  <button
                    type="button"
                    onClick={() => switchAuthMode('forgot')}
                    className="hover:text-emerald-500 transition-colors"
                  >
                    Forgot password?
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchAuthMode('login')}
                    className="hover:text-emerald-500 transition-colors"
                  >
                    Back to Sign In
                  </button>
                )}
                <span className="font-mono text-[11px]">{settings.panelName}</span>
              </div>
            </div>
          </motion.div>
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-zinc-200/80 dark:border-zinc-800/60 bg-white/70 dark:bg-zinc-950/60 backdrop-blur-md py-4 px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
          <span>
            {settings.panelName} · {settings.nodeName}
          </span>
          <span>Admin-Managed Server Allocation</span>
        </div>
      </footer>
    </div>
  );
}
