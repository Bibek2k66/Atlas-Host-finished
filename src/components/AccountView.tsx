import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Key,
  KeyRound,
  MailCheck,
  MonitorSmartphone,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { ApiTokenRecord, UserPublic, UserSessionInfo } from '../../shared/types.ts';

interface AccountViewProps {
  user: UserPublic;
  onUserUpdated: (token: string | null, user: UserPublic) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function AccountView({ user, onUserUpdated, onNotify }: AccountViewProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState(user.username);
  const [newEmail, setNewEmail] = useState(user.email);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [verifyCode, setVerifyCode] = useState('');

  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [totpEnableCode, setTotpEnableCode] = useState('');
  const [totpDisablePass, setTotpDisablePass] = useState('');

  const [sessions, setSessions] = useState<UserSessionInfo[]>([]);
  const [apiTokens, setApiTokens] = useState<ApiTokenRecord[]>([]);
  const [newTokenName, setNewTokenName] = useState('');
  const [createdRawToken, setCreatedRawToken] = useState<string | null>(null);

  const [showOtpReset, setShowOtpReset] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpSentInfo, setOtpSentInfo] = useState<{
    message: string;
    fromAddress?: string;
  } | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpNewPassword, setOtpNewPassword] = useState('');
  const [otpConfirmPassword, setOtpConfirmPassword] = useState('');
  const [otpResetting, setOtpResetting] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNewUsername(user.username);
    setNewEmail(user.email);
  }, [user.username, user.email]);

  async function loadSecurityData() {
    try {
      const [sRes, tRes] = await Promise.all([api.getSessions(), api.getApiTokens()]);
      setSessions(sRes.sessions);
      setApiTokens(tRes.tokens);
    } catch {
      // Ignore secondary security load errors
    }
  }

  useEffect(() => {
    loadSecurityData();
  }, [user.id]);

  async function handleSaveCredentials(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.changeCredentials({
        currentPassword,
        newUsername,
        newEmail,
        newPassword: newPassword.trim() ? newPassword : undefined,
      });
      onUserUpdated(res.token, res.user);
      setCurrentPassword('');
      setNewPassword('');
      onNotify('Account details updated');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  async function handleRequestPasswordOtp() {
    setOtpSending(true);
    try {
      const res = await api.forgotPassword(user.email);
      setOtpSentInfo(res);
      onNotify(`OTP sent from ${res.fromAddress || 'noreply@atlashost.local'} to ${user.email}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setOtpSending(false);
    }
  }

  async function handleOtpPasswordReset(e: React.FormEvent) {
    e.preventDefault();
    if (otpNewPassword !== otpConfirmPassword) {
      onNotify('New password and confirmation do not match', true);
      return;
    }
    setOtpResetting(true);
    try {
      await api.resetPassword({
        email: user.email,
        code: otpCode.trim(),
        newPassword: otpNewPassword,
      });
      setOtpCode('');
      setOtpNewPassword('');
      setOtpConfirmPassword('');
      setOtpSentInfo(null);
      setShowOtpReset(false);
      onNotify('Password updated via official OTP verification');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setOtpResetting(false);
    }
  }

  function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.2 * 1024 * 1024) {
      onNotify('Profile image must be under 1.2 MB', true);
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      try {
        const res = await api.updateAvatar(dataUrl);
        onUserUpdated(null, res.user);
        onNotify('Updated profile picture');
      } catch (err) {
        onNotify((err as Error).message, true);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleResendVerify() {
    try {
      const res = await api.resendVerification();
      onNotify(res.message || `Verification code dispatched to ${user.email}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleVerifyEmail(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await api.verifyEmail(user.email, verifyCode.trim());
      onUserUpdated(null, res.user);
      setVerifyCode('');
      onNotify('Email verified');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleSetup2fa() {
    try {
      const res = await api.setup2fa();
      setTotpSetup(res);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleEnable2fa(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await api.enable2fa(totpEnableCode.trim());
      onUserUpdated(null, res.user);
      setTotpSetup(null);
      setTotpEnableCode('');
      onNotify('Two-Factor Authentication enabled');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDisable2fa(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await api.disable2fa(totpDisablePass);
      onUserUpdated(null, res.user);
      setTotpDisablePass('');
      onNotify('Two-Factor Authentication disabled');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleRevokeSession(sessionId: string) {
    try {
      await api.revokeSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      onNotify('Revoked session');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleCreateToken(e: React.FormEvent) {
    e.preventDefault();
    if (!newTokenName.trim()) return;
    try {
      const res = await api.createApiToken(newTokenName.trim());
      setCreatedRawToken(res.token);
      setApiTokens((prev) => [res.record, ...prev]);
      setNewTokenName('');
      onNotify('Generated personal API token');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  async function handleDeleteToken(id: string) {
    try {
      await api.deleteApiToken(id);
      setApiTokens((prev) => prev.filter((t) => t.id !== id));
      onNotify('Revoked API token');
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  return (
    <div className="max-w-4xl mx-auto py-4 space-y-6">
      <div>
        <div className="text-xs font-mono text-zinc-500">Account &amp; Security</div>
        <h1 className="font-display text-3xl font-bold mt-1">My Account</h1>
      </div>

      {/* Profile Header & Avatar Upload */}
      <div className="obsidian-panel rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-xl bg-teal-600/20 border border-teal-500/30 flex items-center justify-center overflow-hidden shrink-0">
            {user.avatarUrl ? (
              <img src={user.avatarUrl} alt={user.username} className="w-full h-full object-cover" />
            ) : (
              <span className="font-display text-2xl font-bold text-teal-500">
                {user.username.slice(0, 1).toUpperCase()}
              </span>
            )}
          </div>
          <div className="space-y-1 text-xs">
            <div className="font-display text-base font-semibold">{user.username}</div>
            <div className="font-mono text-zinc-500">
              {user.email} · {user.role.replace('_', ' ')} · Limit {user.serverLimit} servers
            </div>
            <div className="font-mono text-zinc-500">
              IP {user.registeredIp} · Joined {new Date(user.createdAt).toLocaleDateString()}
            </div>
          </div>
        </div>

        <div>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleAvatarUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => avatarInputRef.current?.click()}
            className="px-3.5 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-teal-500" />
            <span>Change Picture</span>
          </button>
        </div>
      </div>

      {/* Email Verification */}
      <div className="obsidian-panel rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm font-display font-semibold">
            <MailCheck className="w-4 h-4 text-blue-500" />
            <span>Email Verification</span>
          </div>
          {user.emailVerified ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-500">
              <CheckCircle2 className="w-4 h-4" />
              <span>Verified</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleResendVerify}
              className="px-3 py-1.5 rounded-lg bg-blue-600/15 text-blue-500 text-xs font-medium"
            >
              Send Verification Code
            </button>
          )}
        </div>

        {!user.emailVerified && (
          <form onSubmit={handleVerifyEmail} className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              required
              value={verifyCode}
              onChange={(e) => setVerifyCode(e.target.value)}
              placeholder="Enter 6-digit code"
              className="px-3 py-1.5 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs font-mono w-44"
            />
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-xs font-medium text-white"
            >
              Verify Email
            </button>
          </form>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Update Credentials & Forgot Password OTP */}
        <div className="obsidian-panel rounded-xl p-6 space-y-4">
          <form onSubmit={handleSaveCredentials} className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-display font-semibold">
                <KeyRound className="w-4 h-4 text-teal-500" />
                <span>Profile &amp; Password</span>
              </div>
              <button
                type="button"
                onClick={() => setShowOtpReset((v) => !v)}
                className="text-xs text-blue-500 hover:text-blue-400 underline underline-offset-2"
              >
                {showOtpReset ? 'Use Current Password' : 'Forgot password? Reset via Email OTP'}
              </button>
            </div>

            {!showOtpReset && (
              <>
                <div>
                  <label className="block text-xs font-medium mb-1">Current Password</label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Username</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={24}
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium mb-1">New Password (optional)</label>
                  <input
                    type="password"
                    minLength={5}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 5 characters"
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
                  />
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
                >
                  {saving ? 'Saving...' : 'Save Account Changes'}
                </button>
              </>
            )}
          </form>

          {showOtpReset && (
            <form onSubmit={handleOtpPasswordReset} className="space-y-3 pt-1">
              <div className="p-3 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 space-y-2 text-xs">
                <div className="text-zinc-600 dark:text-zinc-300">
                  Request a confidential 6-digit OTP sent from a no-reply address to{' '}
                  <span className="font-mono text-teal-500">{user.email}</span>.
                </div>
                <button
                  type="button"
                  disabled={otpSending}
                  onClick={() => void handleRequestPasswordOtp()}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-medium text-white"
                >
                  {otpSending ? 'Sending OTP...' : 'Send Official No-Reply OTP'}
                </button>
              </div>

              {otpSentInfo && (
                <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/30 text-xs space-y-1">
                  <div className="text-blue-700 dark:text-blue-200 font-medium">
                    {otpSentInfo.message}
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Check your inbox (and spam folder) at <span className="font-mono">{user.email}</span> for the 6-digit OTP.
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium mb-1">6-Digit OTP</label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\s+/g, ''))}
                  placeholder="Enter 6-digit OTP"
                  className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 font-mono text-xs tracking-widest"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">New Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={otpNewPassword}
                  onChange={(e) => setOtpNewPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={otpConfirmPassword}
                  onChange={(e) => setOtpConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={otpResetting}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap"
              >
                {otpResetting ? 'Updating Password...' : 'Verify OTP & Reset Password'}
              </button>
            </form>
          )}
        </div>

        {/* Two-Factor Authentication */}
        <div className="obsidian-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-display font-semibold">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>Two-Factor Authentication (TOTP)</span>
            </div>
            <span className={`text-xs font-medium ${user.twoFactorEnabled ? 'text-emerald-500' : 'text-zinc-500'}`}>
              {user.twoFactorEnabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>

          {user.twoFactorEnabled ? (
            <form onSubmit={handleDisable2fa} className="space-y-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Your account requires a 6-digit authenticator code on login. Enter your password to disable 2FA.
              </p>
              <input
                type="password"
                required
                value={totpDisablePass}
                onChange={(e) => setTotpDisablePass(e.target.value)}
                placeholder="Confirm password"
                className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-medium text-white"
              >
                Disable 2FA
              </button>
            </form>
          ) : totpSetup ? (
            <form onSubmit={handleEnable2fa} className="space-y-3">
              <div className="p-3 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 space-y-1 text-xs font-mono">
                <div className="text-zinc-500">Secret Key (Base32):</div>
                <div className="break-all select-all text-emerald-500">{totpSetup.secret}</div>
                <div className="text-[10px] text-zinc-500 break-all pt-1">{totpSetup.otpauthUri}</div>
              </div>
              <input
                type="text"
                required
                value={totpEnableCode}
                onChange={(e) => setTotpEnableCode(e.target.value)}
                placeholder="Enter 6-digit code from authenticator app"
                className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white"
              >
                Verify &amp; Enable 2FA
              </button>
            </form>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Protect your ATLAS HOST account using Google Authenticator, Authy, or 1Password TOTP.
              </p>
              <button
                type="button"
                onClick={handleSetup2fa}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white"
              >
                Configure 2FA
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Personal API Tokens */}
      <div className="obsidian-panel rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-display font-semibold">
          <Key className="w-4 h-4 text-blue-500" />
          <span>Personal API Tokens</span>
        </div>

        <form onSubmit={handleCreateToken} className="flex flex-wrap gap-2">
          <input
            type="text"
            required
            value={newTokenName}
            onChange={(e) => setNewTokenName(e.target.value)}
            placeholder="Token label (e.g. CI Deploy Script)"
            className="flex-1 px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-[#0A0D12] border border-zinc-200 dark:border-zinc-800 text-xs"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white whitespace-nowrap"
          >
            Generate Token
          </button>
        </form>

        {createdRawToken && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-emerald-500">Copy this token now (shown once):</div>
              <div className="font-mono break-all mt-0.5">{createdRawToken}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  .writeText(createdRawToken)
                  .then(() => onNotify('Copied API token'))
                  .catch(() => onNotify('Clipboard permission denied; copy the token manually', true));
              }}
              className="px-2.5 py-1 rounded bg-emerald-600 text-white inline-flex items-center gap-1"
            >
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </button>
          </div>
        )}

        <div className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
          {apiTokens.length === 0 ? (
            <div className="text-zinc-500 py-2">No API tokens generated.</div>
          ) : (
            apiTokens.map((t) => (
              <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <span className="font-medium">{t.name}</span>
                  <span className="font-mono text-zinc-500 ml-2">{t.prefix}...</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-[11px] text-zinc-500">
                    {t.lastUsedAt ? `Used ${new Date(t.lastUsedAt).toLocaleDateString()}` : 'Never used'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteToken(t.id)}
                    className="p-1 text-zinc-400 hover:text-red-500"
                    title="Revoke token"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Active Sessions */}
      <div className="obsidian-panel rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-display font-semibold">
          <MonitorSmartphone className="w-4 h-4 text-zinc-400" />
          <span>Active Sessions ({sessions.length})</span>
        </div>
        <div className="divide-y divide-zinc-200 dark:divide-zinc-800/60 text-xs">
          {sessions.map((s) => (
            <div key={s.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono">
                  {s.ip} {s.current && <span className="text-emerald-500">· Current Session</span>}
                </div>
                <div className="text-[11px] text-zinc-500 truncate max-w-md">{s.userAgent}</div>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-[11px] text-zinc-500">
                  Active {new Date(s.lastActiveAt).toLocaleString()}
                </span>
                {!s.current && (
                  <button
                    type="button"
                    onClick={() => handleRevokeSession(s.id)}
                    className="px-2.5 py-1 rounded border border-red-500/30 text-red-500 hover:bg-red-500/10"
                  >
                    Revoke
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
