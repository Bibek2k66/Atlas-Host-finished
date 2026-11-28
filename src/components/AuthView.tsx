import React, { useEffect, useState } from 'react';
import {
  Lock,
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  ArrowLeft,
  ShieldCheck,
  MailCheck,
  KeyRound,
  Sun,
  Moon,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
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
  const [previewInfo, setPreviewInfo] = useState<string | null>(null);

  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getBootstrapStatus()
      .then((status) => {
        setBootstrap(status);
      })
      .catch(() => {});
  }, []);

  async function handleGoogleSignIn() {
    setError(null);
    setPreviewInfo(null);
    setGoogleLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const res = await api.firebaseLogin(idToken);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError((err as Error).message || 'Google sign-in failed');
    } finally {
      setGoogleLoading(false);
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
        setPreviewInfo(
          res.resetPreviewCode
            ? `Reset code dispatched (Preview code: ${res.resetPreviewCode})`
            : res.message
        );
        setMode('reset');
      } else if (mode === 'reset') {
        await api.resetPassword({ email, code: resetCode, newPassword });
        setPreviewInfo('Password reset complete. Sign in with your new credentials.');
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
    <div className="min-h-screen bg-zinc-100 dark:bg-zinc-950 obsidian-grid-bg text-zinc-900 dark:text-zinc-100 flex flex-col justify-between">
      <header className="border-b border-zinc-200 dark:border-zinc-800/80 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 shrink-0">
            {onBackToSite && (
              <button
                type="button"
                onClick={onBackToSite}
                className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-600 dark:text-zinc-300 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 border border-blue-400/30 flex items-center justify-center shrink-0 overflow-hidden shadow-md shadow-blue-600/20">
              {settings.panelLogo ? (
                <img src={settings.panelLogo} alt={settings.panelName} className="w-full h-full object-cover" />
              ) : (
                <span className="font-display text-sm font-bold text-white">
                  {brandHead.slice(0, 1).toUpperCase()}
                </span>
              )}
            </div>
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
              {brandHead}
              {brandTail ? <span className="text-blue-500"> {brandTail}</span> : null}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label="Toggle theme"
                className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              >
                {activeTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setNeedsTotp(false);
                setError(null);
              }}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              {mode === 'login' ? 'Create Account' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md bg-white dark:bg-zinc-900/90 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-8 space-y-5 shadow-2xl shadow-black/20">
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-bold tracking-tight">
              {mode === 'register'
                ? `Join ${settings.panelName}`
                : mode === 'forgot'
                  ? 'Reset Password'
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

          {(mode === 'login' || mode === 'register') && (
            <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setNeedsTotp(false);
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm border border-zinc-200 dark:border-zinc-700'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setNeedsTotp(false);
                  setError(null);
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-sm border border-zinc-200 dark:border-zinc-700'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                Register Account
              </button>
            </div>
          )}

          {mode === 'forgot' && (
            <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <KeyRound className="w-4 h-4 text-blue-500 shrink-0" />
              <span>Enter your registered email to request a password reset code.</span>
            </div>
          )}

          {mode === 'reset' && (
            <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <MailCheck className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>Enter the code dispatched to {email} and set a new password.</span>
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

          {previewInfo && (
            <div className="px-3.5 py-2.5 rounded-lg bg-blue-500/10 border border-blue-500/30 text-xs text-blue-600 dark:text-blue-200">
              {previewInfo}
            </div>
          )}

          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <>
              <button
                type="button"
                disabled={googleLoading || loading}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 rounded-lg bg-zinc-100 dark:bg-zinc-950 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-700/80 text-xs font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>{googleLoading ? 'Connecting Google...' : 'Continue with Google'}</span>
              </button>

              <div className="flex items-center gap-3 text-[11px] text-zinc-500">
                <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
                <span>or with credentials</span>
                <div className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Username</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={24}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Choose a username"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Email Address</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="player@example.com"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:border-blue-500"
                  />
                </div>
              </>
            )}

            {mode === 'login' && (
              <div>
                <label className="block text-xs font-medium mb-1.5">Username or Email</label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Username or email"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div>
                <label className="block text-xs font-medium mb-1.5">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={5}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {mode === 'login' && needsTotp && (
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium mb-1.5 text-blue-500">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>6-Digit Two-Factor Authentication Code</span>
                </label>
                <input
                  type="text"
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456"
                  maxLength={6}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-blue-500 font-mono text-sm tracking-widest focus:outline-none"
                />
              </div>
            )}

            {(mode === 'forgot' || mode === 'reset') && (
              <div>
                <label className="block text-xs font-medium mb-1.5">Registered Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm"
                />
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Reset Code</label>
                  <input
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="8-character code"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">New Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading || googleLoading}
              className="w-full py-2.5 px-4 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-60 text-sm font-semibold text-white flex items-center justify-center gap-2 transition-all shadow-lg shadow-blue-600/20"
            >
              <span>
                {loading
                  ? 'Processing...'
                  : mode === 'register'
                    ? 'Create Account'
                    : mode === 'forgot'
                      ? 'Send Reset Code'
                      : mode === 'reset'
                        ? 'Reset Password'
                        : needsTotp
                          ? 'Verify 2FA & Sign In'
                          : 'Sign In to Panel'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="flex items-center justify-between text-xs text-zinc-500 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
            {mode === 'login' ? (
              <button
                type="button"
                onClick={() => {
                  setMode('forgot');
                  setError(null);
                }}
                className="hover:text-blue-500"
              >
                Forgot password?
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="hover:text-blue-500"
              >
                Back to Sign In
              </button>
            )}
            <span>{settings.panelName}</span>
          </div>
        </div>
      </main>

      <footer className="border-t border-zinc-200 dark:border-zinc-800/60 py-4 px-6">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
          <span>{settings.panelName} · {settings.nodeName}</span>
          <span>Admin-Managed Server Allocation</span>
        </div>
      </footer>
    </div>
  );
}
