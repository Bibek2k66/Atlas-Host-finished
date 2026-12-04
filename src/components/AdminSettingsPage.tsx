import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Cpu,
  Database,
  Download,
  KeyRound,
  LayoutGrid,
  Mail,
  Palette,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type {
  AccentColor,
  AdminNodeSnapshot,
  DocArticle,
  FaqItem,
  PlatformSettings,
  UserPublic,
} from '../../shared/types.ts';

type AdminSettingsSection =
  | 'branding'
  | 'runtime'
  | 'offline'
  | 'smtp'
  | 'security'
  | 'cms'
  | 'system';

interface AdminSettingsPageProps {
  currentUser: UserPublic;
  settings: PlatformSettings;
  liveSnapshot: AdminNodeSnapshot | null;
  onSnapshotUpdate: (snapshot: AdminNodeSnapshot) => void;
  onSettingsUpdate: (settings: PlatformSettings) => void;
  onUserUpdated: (token: string, user: UserPublic) => void;
  onBackToApp: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const SECTION_NAV: Array<{
  id: AdminSettingsSection;
  label: string;
  icon: React.ReactNode;
}> = [
  { id: 'branding', label: 'Branding & Theme', icon: <LayoutGrid className="w-4 h-4" /> },
  { id: 'runtime', label: 'Runtime & Quotas', icon: <Cpu className="w-4 h-4" /> },
  { id: 'offline', label: '7-Day Offline Policy', icon: <Clock className="w-4 h-4" /> },
  { id: 'smtp', label: 'SMTP & Email', icon: <Mail className="w-4 h-4" /> },
  { id: 'security', label: 'Auth & Security', icon: <KeyRound className="w-4 h-4" /> },
  { id: 'cms', label: 'Docs & FAQ CMS', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'system', label: 'Backup & Recovery', icon: <Database className="w-4 h-4" /> },
];

export function AdminSettingsPage({
  currentUser,
  settings,
  liveSnapshot,
  onSnapshotUpdate,
  onSettingsUpdate,
  onUserUpdated,
  onBackToApp,
  onNotify,
}: AdminSettingsPageProps) {
  const [section, setSection] = useState<AdminSettingsSection>('branding');
  const [form, setForm] = useState<PlatformSettings>(settings);
  const [saving, setSaving] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const dbImportInputRef = useRef<HTMLInputElement>(null);

  const [credForm, setCredForm] = useState({
    currentPassword: '',
    newUsername: currentUser.username,
    newEmail: currentUser.email,
    newPassword: '',
  });
  const [savingCreds, setSavingCreds] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resettingPanel, setResettingPanel] = useState(false);

  // Write-only SMTP password and test recipient state
  const [smtpPassword, setSmtpPassword] = useState('');
  const [clearSmtpPass, setClearSmtpPass] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState(currentUser.email);
  const [testingEmail, setTestingEmail] = useState(false);

  // CMS FAQs & Docs state
  const [faqs, setFaqs] = useState<FaqItem[]>([]);
  const [docs, setDocs] = useState<DocArticle[]>([]);
  const [faqForm, setFaqForm] = useState({ category: 'General', question: '', answer: '' });
  const [docForm, setDocForm] = useState({
    slug: '',
    title: '',
    category: 'Guides',
    summary: '',
    content: '',
  });

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (!liveSnapshot) {
      api
        .getAdminNode()
        .then((snap) => onSnapshotUpdate(snap))
        .catch((err) => onNotify((err as Error).message, true));
    }
    api
      .getPublicContent()
      .then((res) => {
        setFaqs(res.faqs);
        setDocs(res.docs);
      })
      .catch(() => {
        // Ignore
      });
  }, []);

  async function savePartialSettings(
    patch: Omit<Partial<PlatformSettings>, 'smtp'> & {
      smtp?: Partial<PlatformSettings['smtp']> & { password?: string; clearPassword?: boolean };
    },
    successMsg: string
  ) {
    setSaving(true);
    try {
      const res = await api.updateAdminSettings(patch);
      onSnapshotUpdate(res.snapshot);
      onSettingsUpdate(res.settings);
      setForm(res.settings);
      onNotify(successMsg);
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.2 * 1024 * 1024) {
      onNotify('Logo image must be under 1.2 MB', true);
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setForm((prev) => ({ ...prev, panelLogo: dataUrl }));
      await savePartialSettings({ panelLogo: dataUrl }, 'Updated platform logo');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  async function handleImportDatabase(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const snap = await api.adminImportDatabase(text);
      onSnapshotUpdate(snap);
      onSettingsUpdate(snap.settings);
      onNotify('Restored database snapshot');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      e.target.value = '';
    }
  }

  const activeLabel = SECTION_NAV.find((s) => s.id === section)?.label || 'Branding';

  return (
    <div className="min-h-screen obsidian-ambient-bg flex">
      <aside className="w-60 sm:w-64 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border-r border-zinc-200 dark:border-zinc-800 flex flex-col justify-between shrink-0">
        <div>
          <div className="h-14 px-5 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center">
            <span className="font-display text-sm font-bold tracking-wider">
              {form.panelName} <span className="text-zinc-500 font-normal">SETTINGS</span>
            </span>
          </div>

          <div className="px-3 pt-5 pb-2">
            <nav className="space-y-1">
              {SECTION_NAV.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-zinc-200 dark:bg-blue-500/10 text-zinc-900 dark:text-white'
                        : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900/70'
                    }`}
                  >
                    <span className={active ? 'text-blue-500' : 'text-zinc-400'}>{item.icon}</span>
                    <span className="font-mono text-[11px]">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="p-4 border-t border-zinc-200 dark:border-zinc-800/80">
          <button
            type="button"
            onClick={onBackToApp}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-mono text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Back to App</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-8 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md flex items-center justify-between gap-4">
          <h1 className="font-display text-sm font-semibold uppercase tracking-wider">
            {activeLabel}
          </h1>
          <button
            type="button"
            onClick={onBackToApp}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to App</span>
          </button>
        </header>

        <main className="flex-1 p-6 lg:p-10 max-w-4xl w-full mx-auto space-y-6">
          {/* BRANDING & THEME */}
          {section === 'branding' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                savePartialSettings(
                  {
                    panelName: form.panelName,
                    websiteDomain: form.websiteDomain,
                    websiteDescription: form.websiteDescription,
                    tagline: form.tagline,
                    accentColor: form.accentColor,
                    themeMode: form.themeMode,
                  },
                  'Saved branding & theme settings'
                );
              }}
              className="obsidian-panel rounded-xl p-6 space-y-5"
            >
              <div className="flex items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800/80 pb-4">
                <div className="flex items-center gap-2">
                  <Palette className="w-4 h-4 text-blue-500" />
                  <h2 className="font-display text-base font-semibold">Website Branding &amp; Theme</h2>
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
                >
                  {saving ? 'Saving...' : 'Save Branding'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Website / Panel Name</label>
                  <input
                    type="text"
                    required
                    value={form.panelName}
                    onChange={(e) => setForm({ ...form, panelName: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Website Domain</label>
                  <input
                    type="text"
                    value={form.websiteDomain || ''}
                    onChange={(e) => setForm({ ...form, websiteDomain: e.target.value })}
                    placeholder="atlashost.gg"
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">Tagline</label>
                  <input
                    type="text"
                    value={form.tagline}
                    onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">SEO / Meta Description</label>
                  <input
                    type="text"
                    value={form.websiteDescription || ''}
                    onChange={(e) => setForm({ ...form, websiteDescription: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-2">Theme Mode</label>
                  <div className="flex gap-2">
                    {(['dark', 'light'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setForm({ ...form, themeMode: mode })}
                        className={`px-4 py-2 rounded-lg border text-xs capitalize ${
                          form.themeMode === mode
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'border-zinc-200 dark:border-zinc-800'
                        }`}
                      >
                        {mode} Mode
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-2">Accent Color</label>
                  <div className="flex flex-wrap gap-2">
                    {(['blue', 'emerald', 'cyan', 'amber', 'rose'] as AccentColor[]).map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setForm({ ...form, accentColor: color })}
                        className={`px-3 py-2 rounded-lg border text-xs capitalize ${
                          form.accentColor === color
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'border-zinc-200 dark:border-zinc-800'
                        }`}
                      >
                        {color}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800/80">
                <label className="block text-xs font-medium">Logo Upload</label>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-lg bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center overflow-hidden">
                    {form.panelLogo ? (
                      <img src={form.panelLogo} alt={form.panelName} className="w-full h-full object-cover" />
                    ) : (
                      <LayoutGrid className="w-5 h-5 text-zinc-400" />
                    )}
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Logo</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* RUNTIME & QUOTAS */}
          {section === 'runtime' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                savePartialSettings(
                  {
                    nodeName: form.nodeName,
                    defaultRamMb: Number(form.defaultRamMb),
                    defaultCpuCores: Number(form.defaultCpuCores),
                    defaultDiskMb: Number(form.defaultDiskMb),
                    defaultServerLimit: Number(form.defaultServerLimit),
                    hibernationHours: Number(form.hibernationHours),
                    hibernationDeleteHours: Number(form.hibernationDeleteHours),
                    backupStorageLimitMb: Number(form.backupStorageLimitMb),
                    backupRetentionDefault: Number(form.backupRetentionDefault),
                    wakeOnJoinEnabled: form.wakeOnJoinEnabled,
                    autoCrashRecovery: form.autoCrashRecovery,
                    autoUpdateCatalog: form.autoUpdateCatalog,
                  },
                  'Saved runtime & default quotas'
                );
              }}
              className="obsidian-panel rounded-xl p-6 space-y-5"
            >
              <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80 pb-4">
                <h2 className="font-display text-base font-semibold">Runtime &amp; Default Quotas</h2>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
                >
                  Save Runtime
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-medium mb-1">Primary Node Name</label>
                  <input
                    type="text"
                    value={form.nodeName}
                    onChange={(e) => setForm({ ...form, nodeName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Default RAM (MB)</label>
                  <input
                    type="number"
                    value={form.defaultRamMb}
                    onChange={(e) => setForm({ ...form, defaultRamMb: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Default CPU (vCore)</label>
                  <input
                    type="number"
                    value={form.defaultCpuCores}
                    onChange={(e) => setForm({ ...form, defaultCpuCores: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Default Disk (MB)</label>
                  <input
                    type="number"
                    value={form.defaultDiskMb}
                    onChange={(e) => setForm({ ...form, defaultDiskMb: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Default User Server Limit</label>
                  <input
                    type="number"
                    value={form.defaultServerLimit}
                    onChange={(e) =>
                      setForm({ ...form, defaultServerLimit: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Backup Quota (MB/server)</label>
                  <input
                    type="number"
                    value={form.backupStorageLimitMb}
                    onChange={(e) =>
                      setForm({ ...form, backupStorageLimitMb: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Idle Hibernation (Hours)</label>
                  <input
                    type="number"
                    value={form.hibernationHours}
                    onChange={(e) => setForm({ ...form, hibernationHours: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Hibernation Auto-Delete (Hours)</label>
                  <input
                    type="number"
                    value={form.hibernationDeleteHours}
                    onChange={(e) =>
                      setForm({ ...form, hibernationDeleteHours: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                  <span>Wake-on-Join</span>
                  <input
                    type="checkbox"
                    checked={form.wakeOnJoinEnabled}
                    onChange={(e) => setForm({ ...form, wakeOnJoinEnabled: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                  <span>Auto Crash Recovery</span>
                  <input
                    type="checkbox"
                    checked={form.autoCrashRecovery}
                    onChange={(e) => setForm({ ...form, autoCrashRecovery: e.target.checked })}
                  />
                </label>
                <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                  <span>Auto Catalog Updates</span>
                  <input
                    type="checkbox"
                    checked={form.autoUpdateCatalog}
                    onChange={(e) => setForm({ ...form, autoUpdateCatalog: e.target.checked })}
                  />
                </label>
              </div>
            </form>
          )}

          {/* 7-DAY OFFLINE INACTIVITY POLICY */}
          {section === 'offline' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                savePartialSettings(
                  {
                    offlinePolicyEnabled: form.offlinePolicyEnabled,
                    offlinePolicyDays: Number(form.offlinePolicyDays),
                    deletionGraceHours: Number(form.deletionGraceHours),
                    autoFinalBackupBeforeDelete: form.autoFinalBackupBeforeDelete,
                  },
                  'Saved 7-day offline inactivity policy'
                );
              }}
              className="obsidian-panel rounded-xl p-6 space-y-5"
            >
              <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80 pb-4">
                <h2 className="font-display text-base font-semibold">
                  Offline Server Auto-Deletion Policy
                </h2>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
                >
                  Save Policy
                </button>
              </div>

              <label className="flex items-center justify-between p-4 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80 text-xs">
                <div>
                  <div className="font-semibold">Enable Automatic Inactivity Cleanup</div>
                  <div className="text-zinc-500">
                    Warns owners and schedules cleanup when servers remain offline beyond threshold.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={form.offlinePolicyEnabled}
                  onChange={(e) => setForm({ ...form, offlinePolicyEnabled: e.target.checked })}
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium mb-1">Offline Threshold (Days)</label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={form.offlinePolicyDays}
                    onChange={(e) => setForm({ ...form, offlinePolicyDays: Number(e.target.value) })}
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Warning Grace Period (Hours)</label>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={form.deletionGraceHours}
                    onChange={(e) => setForm({ ...form, deletionGraceHours: Number(e.target.value) })}
                    className="w-full px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between p-4 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80 text-xs">
                <span>Create Final ZIP Backup Before Policy Deletion</span>
                <input
                  type="checkbox"
                  checked={form.autoFinalBackupBeforeDelete}
                  onChange={(e) =>
                    setForm({ ...form, autoFinalBackupBeforeDelete: e.target.checked })
                  }
                />
              </label>
            </form>
          )}

          {/* SMTP */}
          {section === 'smtp' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await savePartialSettings(
                  {
                    smtp: {
                      ...form.smtp,
                      password: smtpPassword.trim() || undefined,
                      clearPassword: clearSmtpPass || undefined,
                    },
                  },
                  'Saved SMTP configuration'
                );
                setSmtpPassword('');
                setClearSmtpPass(false);
              }}
              className="obsidian-panel rounded-xl p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800/80 pb-4">
                <div>
                  <h2 className="font-display text-base font-semibold">SMTP &amp; Notification Email</h2>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    Required to deliver password reset OTP letters and account emails directly to users&apos; inboxes.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-md text-[11px] font-mono ${
                      form.smtp.configured
                        ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-500 border border-amber-500/30'
                    }`}
                  >
                    {form.smtp.configured ? 'SMTP Configured' : 'SMTP Not Configured'}
                  </span>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white"
                  >
                    {saving ? 'Saving...' : 'Save SMTP'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-zinc-500">Quick Presets:</span>
                {[
                  { label: 'Gmail (App Password)', host: 'smtp.gmail.com', port: 465, secure: true },
                  { label: 'Brevo', host: 'smtp-relay.brevo.com', port: 587, secure: false },
                  { label: 'Resend', host: 'smtp.resend.com', port: 465, secure: true, username: 'resend' },
                  { label: 'Mailgun', host: 'smtp.mailgun.org', port: 587, secure: false },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        smtp: {
                          ...form.smtp,
                          host: preset.host,
                          port: preset.port,
                          secure: preset.secure,
                          username: preset.username ?? form.smtp.username,
                        },
                      })
                    }
                    className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 hover:border-blue-500/50 text-zinc-600 dark:text-zinc-300 font-medium"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium mb-1">SMTP Host</label>
                  <input
                    type="text"
                    value={form.smtp.host}
                    onChange={(e) =>
                      setForm({ ...form, smtp: { ...form.smtp, host: e.target.value } })
                    }
                    placeholder="smtp.gmail.com"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Port</label>
                  <input
                    type="number"
                    value={form.smtp.port}
                    onChange={(e) =>
                      setForm({ ...form, smtp: { ...form.smtp, port: Number(e.target.value) } })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">SMTP Username</label>
                  <input
                    type="text"
                    value={form.smtp.username}
                    onChange={(e) =>
                      setForm({ ...form, smtp: { ...form.smtp, username: e.target.value } })
                    }
                    placeholder="your-email@gmail.com"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium">SMTP Password / App Password</label>
                    {form.smtp.hasPassword && !clearSmtpPass && (
                      <button
                        type="button"
                        onClick={() => {
                          setClearSmtpPass(true);
                          setSmtpPassword('');
                        }}
                        className="text-[11px] text-red-500 hover:underline"
                      >
                        Clear Saved Password
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={smtpPassword}
                    onChange={(e) => {
                      setClearSmtpPass(false);
                      setSmtpPassword(e.target.value);
                    }}
                    placeholder={
                      clearSmtpPass
                        ? 'Will clear saved password on Save'
                        : form.smtp.hasPassword
                          ? '•••••••••••• (Saved — enter new to replace)'
                          : 'Enter SMTP password or Gmail 16-char App Password'
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">No-Reply Sender Email</label>
                  <input
                    type="email"
                    value={form.smtp.senderEmail}
                    onChange={(e) =>
                      setForm({ ...form, smtp: { ...form.smtp, senderEmail: e.target.value } })
                    }
                    placeholder="noreply@yourdomain.com"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Sender Name</label>
                  <input
                    type="text"
                    value={form.smtp.senderName}
                    onChange={(e) =>
                      setForm({ ...form, smtp: { ...form.smtp, senderName: e.target.value } })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                </div>
                <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80 sm:col-span-2">
                  <span>Use TLS / SSL (Enable for port 465; disable for STARTTLS on port 587)</span>
                  <input
                    type="checkbox"
                    checked={form.smtp.secure}
                    onChange={(e) =>
                      setForm({ ...form, smtp: { ...form.smtp, secure: e.target.checked } })
                    }
                  />
                </label>
              </div>

              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex-1 min-w-[220px]">
                  <input
                    type="email"
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                    placeholder="Recipient email for test (e.g. you@gmail.com)"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                  />
                </div>
                <button
                  type="button"
                  disabled={testingEmail}
                  onClick={() => {
                    setTestingEmail(true);
                    api
                      .adminSendTestEmail(testEmailTo.trim() || undefined)
                      .then((res) => {
                        onSnapshotUpdate(res.snapshot);
                        if (res.emailLog.status === 'failed') {
                          onNotify(res.emailLog.error || 'SMTP test delivery failed', true);
                        } else {
                          onNotify(`Test email delivered to ${res.emailLog.to}`);
                        }
                      })
                      .catch((err) => onNotify((err as Error).message, true))
                      .finally(() => setTestingEmail(false));
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap"
                >
                  {testingEmail ? 'Sending Test...' : 'Send Test Email'}
                </button>
              </div>
            </form>
          )}

          {/* AUTH & SECURITY */}
          {section === 'security' && (
            <div className="space-y-6">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  savePartialSettings(
                    {
                      registrationEnabled: form.registrationEnabled,
                      requireEmailVerification: form.requireEmailVerification,
                      enforceIpLimit: form.enforceIpLimit,
                      maintenanceMode: form.maintenanceMode,
                      maintenanceMessage: form.maintenanceMessage,
                      maxUploadMb: Number(form.maxUploadMb),
                      maxZipMb: Number(form.maxZipMb),
                      rateLimitPerMin: Number(form.rateLimitPerMin),
                    },
                    'Saved security & registration policies'
                  );
                }}
                className="obsidian-panel rounded-xl p-6 space-y-4 text-xs"
              >
                <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80 pb-3">
                  <h2 className="font-display text-base font-semibold">Platform Security &amp; Limits</h2>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
                  >
                    Save Policies
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                    <span>Allow User Registration</span>
                    <input
                      type="checkbox"
                      checked={form.registrationEnabled}
                      onChange={(e) => setForm({ ...form, registrationEnabled: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                    <span>Require Email Verification</span>
                    <input
                      type="checkbox"
                      checked={form.requireEmailVerification}
                      onChange={(e) =>
                        setForm({ ...form, requireEmailVerification: e.target.checked })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                    <span>1-Account-Per-IP Limit</span>
                    <input
                      type="checkbox"
                      checked={form.enforceIpLimit}
                      onChange={(e) => setForm({ ...form, enforceIpLimit: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80">
                    <span>Global Maintenance Mode</span>
                    <input
                      type="checkbox"
                      checked={form.maintenanceMode}
                      onChange={(e) => setForm({ ...form, maintenanceMode: e.target.checked })}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium mb-1">Max Upload per File (MB) — up to 102400</label>
                    <input
                      type="number"
                      value={form.maxUploadMb}
                      onChange={(e) => setForm({ ...form, maxUploadMb: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Max ZIP Size (MB) — up to 102400</label>
                    <input
                      type="number"
                      value={form.maxZipMb}
                      onChange={(e) => setForm({ ...form, maxZipMb: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Auth Rate Limit / min</label>
                    <input
                      type="number"
                      value={form.rateLimitPerMin}
                      onChange={(e) => setForm({ ...form, rateLimitPerMin: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono"
                    />
                  </div>
                </div>
              </form>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSavingCreds(true);
                  try {
                    const res = await api.changeCredentials(credForm);
                    onUserUpdated(res.token, res.user);
                    setCredForm({
                      currentPassword: '',
                      newUsername: res.user.username,
                      newEmail: res.user.email,
                      newPassword: '',
                    });
                    onNotify('Updated administrator credentials');
                  } catch (err) {
                    onNotify((err as Error).message, true);
                  } finally {
                    setSavingCreds(false);
                  }
                }}
                className="obsidian-panel rounded-xl p-6 space-y-4 text-xs"
              >
                <h2 className="font-display text-base font-semibold">Administrator Credentials</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="password"
                    required
                    value={credForm.currentPassword}
                    onChange={(e) => setCredForm({ ...credForm, currentPassword: e.target.value })}
                    placeholder="Current password"
                    className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                  <input
                    type="text"
                    required
                    value={credForm.newUsername}
                    onChange={(e) => setCredForm({ ...credForm, newUsername: e.target.value })}
                    placeholder="Username"
                    className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                  <input
                    type="email"
                    required
                    value={credForm.newEmail}
                    onChange={(e) => setCredForm({ ...credForm, newEmail: e.target.value })}
                    placeholder="Email"
                    className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                  <input
                    type="password"
                    value={credForm.newPassword}
                    onChange={(e) => setCredForm({ ...credForm, newPassword: e.target.value })}
                    placeholder="New password (optional)"
                    className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingCreds}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
                >
                  {savingCreds ? 'Saving...' : 'Update Credentials'}
                </button>
              </form>
            </div>
          )}

          {/* DOCS & FAQ CMS */}
          {section === 'cms' && (
            <div className="space-y-6 text-xs">
              <div className="obsidian-panel rounded-xl p-6 space-y-4">
                <h2 className="font-display text-base font-semibold">Manage FAQs ({faqs.length})</h2>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const res = await api.adminUpsertFaq(faqForm);
                      setFaqs(res.faqs);
                      setFaqForm({ category: 'General', question: '', answer: '' });
                      onNotify('Added FAQ item');
                    } catch (err) {
                      onNotify((err as Error).message, true);
                    }
                  }}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
                >
                  <input
                    type="text"
                    required
                    value={faqForm.question}
                    onChange={(e) => setFaqForm({ ...faqForm, question: e.target.value })}
                    placeholder="Question"
                    className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                  <input
                    type="text"
                    required
                    value={faqForm.answer}
                    onChange={(e) => setFaqForm({ ...faqForm, answer: e.target.value })}
                    placeholder="Answer"
                    className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                  <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">
                    Add FAQ
                  </button>
                </form>
                <div className="divide-y divide-zinc-200 dark:divide-white/[0.06]">
                  {faqs.map((f) => (
                    <div key={f.id} className="py-2 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold">{f.question}</div>
                        <div className="text-zinc-500">{f.answer}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          api
                            .adminDeleteFaq(f.id)
                            .then((r) => {
                              setFaqs(r.faqs);
                              onNotify('Deleted FAQ item');
                            })
                            .catch((err) => onNotify((err as Error).message, true))
                        }
                        className="p-1 text-zinc-400 hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="obsidian-panel rounded-xl p-6 space-y-4">
                <h2 className="font-display text-base font-semibold">
                  Documentation Articles ({docs.length})
                </h2>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const res = await api.adminUpsertDoc(docForm);
                      setDocs(res.docs);
                      setDocForm({ slug: '', title: '', category: 'Guides', summary: '', content: '' });
                      onNotify('Saved doc article');
                    } catch (err) {
                      onNotify((err as Error).message, true);
                    }
                  }}
                  className="space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      required
                      value={docForm.title}
                      onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
                      placeholder="Article Title"
                      className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                    />
                    <input
                      type="text"
                      value={docForm.summary}
                      onChange={(e) => setDocForm({ ...docForm, summary: e.target.value })}
                      placeholder="Short summary"
                      className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                    />
                    <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">
                      Publish Doc
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    required
                    value={docForm.content}
                    onChange={(e) => setDocForm({ ...docForm, content: e.target.value })}
                    placeholder="Article body..."
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800"
                  />
                </form>
                <div className="divide-y divide-zinc-200 dark:divide-white/[0.06]">
                  {docs.map((d) => (
                    <div key={d.id} className="py-2 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold">{d.title}</div>
                        <div className="text-zinc-500">{d.summary}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          api
                            .adminDeleteDoc(d.id)
                            .then((r) => {
                              setDocs(r.docs);
                              onNotify('Deleted documentation article');
                            })
                            .catch((err) => onNotify((err as Error).message, true))
                        }
                        className="p-1 text-zinc-400 hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* DATABASE BACKUP, RECOVERY & FACTORY RESET */}
          {section === 'system' && (
            <div className="space-y-6">
              <div className="obsidian-panel rounded-xl p-6 space-y-4">
                <div className="flex items-center gap-2.5">
                  <Database className="w-4 h-4 text-emerald-500" />
                  <h2 className="font-display text-base font-semibold">
                    Database Backup &amp; Recovery
                  </h2>
                </div>
                <p className="text-xs text-zinc-500">
                  Export the complete ATLAS HOST state (users, RBAC roles, nodes, servers, tickets, and settings) as JSON, or restore from an exported snapshot.
                </p>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      api.adminExportDatabase().catch((err) => onNotify((err as Error).message, true))
                    }
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Database JSON</span>
                  </button>
                  <input
                    ref={dbImportInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportDatabase}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => dbImportInputRef.current?.click()}
                    className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import &amp; Restore JSON</span>
                  </button>
                </div>
              </div>

              <div className="obsidian-panel border-red-500/30 rounded-xl p-6 space-y-4">
                <div className="flex items-center gap-2.5">
                  <RefreshCw className="w-4 h-4 text-blue-500" />
                  <h2 className="font-display text-base font-semibold">System Reset &amp; Cleanup</h2>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={resetConfirmText}
                    onChange={(e) => setResetConfirmText(e.target.value)}
                    placeholder='Type "RESET" to confirm'
                    className="px-3.5 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono w-52"
                  />
                  <button
                    type="button"
                    disabled={resettingPanel || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                    onClick={async () => {
                      setResettingPanel(true);
                      try {
                        const snap = await api.adminResetPanel('servers');
                        onSnapshotUpdate(snap);
                        onSettingsUpdate(snap.settings);
                        setResetConfirmText('');
                        onNotify('Reset all servers');
                      } catch (err) {
                        onNotify((err as Error).message, true);
                      } finally {
                        setResettingPanel(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-amber-600 disabled:opacity-40 text-xs font-semibold text-white"
                  >
                    Reset All Servers
                  </button>
                  <button
                    type="button"
                    disabled={resettingPanel || resetConfirmText.trim().toUpperCase() !== 'RESET'}
                    onClick={async () => {
                      setResettingPanel(true);
                      try {
                        const snap = await api.adminResetPanel('everything');
                        onSnapshotUpdate(snap);
                        onSettingsUpdate(snap.settings);
                        setResetConfirmText('');
                        onNotify('Factory reset completed');
                      } catch (err) {
                        onNotify((err as Error).message, true);
                      } finally {
                        setResettingPanel(false);
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-red-600 disabled:opacity-40 text-xs font-semibold text-white"
                  >
                    Factory Reset Everything
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
