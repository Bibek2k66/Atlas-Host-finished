import React, { useEffect, useState } from 'react';
import {
  Server,
  Shield,
  Terminal,
  HardDrive,
  Cpu,
  Globe,
  BookOpen,
  HelpCircle,
  Mail,
  Activity,
  CheckCircle2,
  ArrowRight,
  Sun,
  Moon,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import heroImg from '../assets/images/hero_atlas_datacenter_1795851687536.jpg';
import nodeImg from '../assets/images/atlas_node_hardware_1795851688097.jpg';
import { api, type PublicContentResponse, type PublicStatusResponse } from '../lib/api.ts';
import type { PlatformSettings } from '../../shared/types.ts';

type PublicPage = 'home' | 'features' | 'about' | 'status' | 'docs' | 'faq' | 'contact' | 'legal';

interface PublicSiteProps {
  settings: PlatformSettings;
  onOpenAuth: (initialMode: 'login' | 'register') => void;
  onToggleTheme?: () => void;
}

export function PublicSite({ settings, onOpenAuth, onToggleTheme }: PublicSiteProps) {
  const [page, setPage] = useState<PublicPage>('home');
  const [statusData, setStatusData] = useState<PublicStatusResponse | null>(null);
  const [contentData, setContentData] = useState<PublicContentResponse | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [legalTab, setLegalTab] = useState<'terms' | 'privacy'>('terms');

  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactSubject, setContactSubject] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactSentId, setContactSentId] = useState<string | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);
  const [sendingContact, setSendingContact] = useState(false);

  useEffect(() => {
    api.getPublicStatus().then(setStatusData).catch(() => {});
    api
      .getPublicContent()
      .then((res) => {
        setContentData(res);
        if (res.docs.length > 0) setSelectedDocId(res.docs[0].id);
        if (res.faqs.length > 0) setOpenFaqId(res.faqs[0].id);
      })
      .catch(() => {});
  }, []);

  async function handleContactSubmit(e: React.FormEvent) {
    e.preventDefault();
    setContactError(null);
    setSendingContact(true);
    try {
      const res = await api.submitContact({
        name: contactName,
        email: contactEmail,
        subject: contactSubject,
        message: contactMessage,
      });
      setContactSentId(res.ticketId);
      setContactName('');
      setContactEmail('');
      setContactSubject('');
      setContactMessage('');
    } catch (err) {
      setContactError((err as Error).message);
    } finally {
      setSendingContact(false);
    }
  }

  const activeDoc = contentData?.docs.find((d) => d.id === selectedDocId) || contentData?.docs[0];
  const ramGb = (settings.defaultRamMb / 1024).toFixed(settings.defaultRamMb % 1024 === 0 ? 0 : 1);
  const diskGb = (settings.defaultDiskMb / 1024).toFixed(settings.defaultDiskMb % 1024 === 0 ? 0 : 1);

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex flex-col">
      {settings.maintenanceMode && (
        <div className="bg-amber-600 text-white text-xs py-2 px-6 text-center font-medium">
          Maintenance Notice: {settings.maintenanceMessage}
        </div>
      )}

      {/* Clean 3-Zone Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setPage('home')}
            className="flex items-center gap-2.5 shrink-0 text-left"
          >
            {settings.panelLogo ? (
              <img
                src={settings.panelLogo}
                alt={settings.panelName}
                className="w-8 h-8 rounded-lg object-cover border border-zinc-200 dark:border-zinc-800"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white font-display font-bold text-sm">
                A
              </div>
            )}
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
              {settings.panelName}
            </span>
          </button>
          <a
            href="https://discord.gg/GQgVn3AyCe"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white whitespace-nowrap transition-colors shrink-0"
          >
            Discord ↗
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                ['home', 'Home'],
                ['features', 'Features'],
                ['status', 'Status'],
                ['docs', 'Docs'],
                ['faq', 'FAQ'],
                ['about', 'About'],
                ['contact', 'Contact'],
              ] as Array<[PublicPage, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPage(id)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  page === id
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label="Toggle theme"
                className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors"
              >
                {settings.themeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-4 py-2 text-xs font-semibold rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('register')}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
            >
              Launch Panel
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {page === 'home' && (
          <>
            {/* Hero Section */}
            <section className="max-w-7xl mx-auto px-6 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
              <div className="lg:col-span-6 space-y-6">
                <p className="text-xs font-semibold tracking-wider uppercase text-blue-600 dark:text-blue-400">
                  {settings.tagline}
                </p>
                <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight leading-[1.1] [text-wrap:balance]">
                  Full-stack Minecraft Java &amp; Bedrock control plane.
                </h1>
                <p className="text-base text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-xl">
                  Deploy Paper, Purpur, Spigot, Bukkit, Folia, Fabric, Forge, NeoForge, Quilt, Vanilla, or Bedrock
                  instances with real-time WebSocket console telemetry, ZIP world backups, and automated recovery.
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenAuth('register')}
                    className="px-6 py-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                  >
                    <span>Deploy Free Server</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPage('status')}
                    className="px-5 py-3 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-sm font-medium transition-colors whitespace-nowrap"
                  >
                    Live Infrastructure Status
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-6 pt-6 border-t border-zinc-200 dark:border-zinc-800/80">
                  <div>
                    <div className="font-mono text-2xl font-bold tabular-nums">{ramGb} GB</div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">Default Memory</div>
                  </div>
                  <div>
                    <div className="font-mono text-2xl font-bold tabular-nums">
                      {settings.defaultCpuCores} vCore
                    </div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">Compute Allocation</div>
                  </div>
                  <div>
                    <div className="font-mono text-2xl font-bold tabular-nums">{diskGb} GB</div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">NVMe Workspace</div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="rounded-2xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-900 shadow-2xl">
                  <img
                    src={heroImg}
                    alt="ATLAS HOST Infrastructure Corridor"
                    referrerPolicy="no-referrer"
                    className="w-full h-[360px] object-cover opacity-90"
                  />
                  <div className="p-5 bg-zinc-950 text-zinc-200 grid grid-cols-3 gap-4 border-t border-zinc-800">
                    <div>
                      <div className="text-[11px] font-mono text-zinc-400">ENGINES</div>
                      <div className="text-sm font-semibold mt-0.5">11 Supported</div>
                    </div>
                    <div>
                      <div className="text-[11px] font-mono text-zinc-400">BACKUPS</div>
                      <div className="text-sm font-semibold mt-0.5">SHA-256 ZIP</div>
                    </div>
                    <div>
                      <div className="text-[11px] font-mono text-zinc-400">UPTIME</div>
                      <div className="text-sm font-semibold text-emerald-400 mt-0.5">
                        {statusData ? `${statusData.summary.onlineNodes}/${statusData.summary.totalNodes} Nodes` : 'Online'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Core Capabilities */}
            <section className="border-t border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#090D16] py-16">
              <div className="max-w-7xl mx-auto px-6 space-y-10">
                <div className="max-w-2xl">
                  <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                    Engineered for survival SMPs, modded networks, and enterprise node admins.
                  </h2>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-2">
                    Every workspace ships with isolated file systems, live console streaming, world management, and
                    fine-grained RBAC governance.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {[
                    {
                      icon: <Terminal className="w-5 h-5 text-blue-500" />,
                      title: 'Live Console & CrashGuard',
                      desc: 'Real-time WebSocket stdout streaming, startup/crash log filtering, force kill controls, and automated crash recovery.',
                    },
                    {
                      icon: <HardDrive className="w-5 h-5 text-emerald-500" />,
                      title: 'Code Editor & ZIP File Manager',
                      desc: 'Multi-select bulk operations, search & replace editor with line numbers, folder ZIP compression, and world import/export.',
                    },
                    {
                      icon: <Shield className="w-5 h-5 text-cyan-500" />,
                      title: '2FA, API Tokens & RBAC',
                      desc: 'TOTP Two-Factor Authentication, scoped Bearer API keys, audit trails, and 7-day offline policy automation.',
                    },
                  ].map((f) => (
                    <div
                      key={f.title}
                      className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0E1420] space-y-3"
                    >
                      {f.icon}
                      <h3 className="font-display text-base font-semibold">{f.title}</h3>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">{f.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </>
        )}

        {page === 'features' && (
          <section className="max-w-7xl mx-auto px-6 py-14 space-y-10">
            <div className="max-w-2xl">
              <h1 className="font-display text-3xl font-bold">Platform Features &amp; Hosting Specs</h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-2">
                Full support for Minecraft Java &amp; Bedrock editions across plugins, mods, backups, and multi-node operations.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[
                ['11 Server Engines', 'Vanilla, Paper, Purpur, Spigot, Bukkit, Folia, Fabric, Forge, NeoForge, Quilt, and Bedrock Dedicated Server.'],
                ['Marketplace Integrations', 'Browse & install .jar builds from Modrinth, Hangar, Spigot, and CurseForge catalogs or upload .zip modpacks.'],
                ['ZIP Backup & Recovery', 'Full directory, world-only, or custom selection ZIP backups with SHA-256 verification and scheduled retention.'],
                ['Player & World Controls', 'Online/offline player list, UUID tracking, Kick, Ban, Whitelist, OP management, and Overworld/Nether/End resets.'],
                ['Automated Inactivity Policy', `Configurable ${settings.offlinePolicyDays}-day offline detection with warning alerts, suspension, final backup, and grace window.`],
                ['Live Resource Telemetry', 'Real-time CPU, RAM, Disk, Network Rx/Tx, TPS, MSPT charts, and host node health diagnostics.'],
              ].map(([title, desc]) => (
                <div
                  key={title}
                  className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-2"
                >
                  <CheckCircle2 className="w-5 h-5 text-blue-500" />
                  <h3 className="font-display font-semibold text-base">{title}</h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {page === 'about' && (
          <section className="max-w-6xl mx-auto px-6 py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-6 space-y-4">
              <h1 className="font-display text-3xl font-bold">About {settings.panelName}</h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {settings.panelName} was architected to give community operators and network administrators a fast,
                transparent control plane without external bloat. Every server runs inside a strict path-confined
                workspace with real-time WebSocket process orchestration, hardware telemetry, and automated backup recovery.
              </p>
              <div className="grid grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <Cpu className="w-4 h-4 text-blue-500 mb-1.5" />
                  <div className="font-semibold text-sm">Isolated Workspaces</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Per-server disk quotas &amp; path confinement.</div>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <Globe className="w-4 h-4 text-emerald-500 mb-1.5" />
                  <div className="font-semibold text-sm">Global Tunneling</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Native playit.gg &amp; custom domain binding.</div>
                </div>
              </div>
            </div>
            <div className="lg:col-span-6">
              <img
                src={nodeImg}
                alt="ATLAS HOST Compute Blade Hardware"
                referrerPolicy="no-referrer"
                className="w-full h-80 object-cover rounded-2xl border border-zinc-200 dark:border-zinc-800"
              />
            </div>
          </section>
        )}

        {page === 'status' && (
          <section className="max-w-5xl mx-auto px-6 py-14 space-y-6">
            <div>
              <h1 className="font-display text-3xl font-bold">Live Infrastructure Status</h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
                Real-time node availability, compute capacity, and active announcements.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Nodes Online</div>
                <div className="font-mono text-2xl font-bold mt-1">
                  {statusData?.summary.onlineNodes ?? 1} / {statusData?.summary.totalNodes ?? 1}
                </div>
              </div>
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Active Servers</div>
                <div className="font-mono text-2xl font-bold mt-1">
                  {statusData?.summary.onlineServers ?? 0} / {statusData?.summary.totalServers ?? 0}
                </div>
              </div>
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Players Connected</div>
                <div className="font-mono text-2xl font-bold mt-1">
                  {statusData?.summary.totalPlayers ?? 0}
                </div>
              </div>
              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900">
                <div className="text-xs text-zinc-500 dark:text-zinc-400">API Gateway</div>
                <div className="font-mono text-2xl font-bold text-emerald-500 mt-1">Operational</div>
              </div>
            </div>

            <div className="space-y-3">
              {(statusData?.nodes || []).map((n) => (
                <div
                  key={n.id}
                  className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3">
                    <Activity className="w-5 h-5 text-emerald-500" />
                    <div>
                      <div className="font-semibold text-sm">{n.name}</div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">
                        {n.location} · {n.platform}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-6 font-mono text-xs tabular-nums">
                    <span>CPU {n.cpuLoadPercent.toFixed(1)}%</span>
                    <span>
                      RAM {(n.usedRamMb / 1024).toFixed(1)}/{(n.totalRamMb / 1024).toFixed(0)} GB
                    </span>
                    <span className="text-emerald-500 uppercase font-semibold">{n.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {page === 'docs' && (
          <section className="max-w-6xl mx-auto px-6 py-14 grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-3">
                <BookOpen className="w-4 h-4" />
                <span>Documentation</span>
              </div>
              {(contentData?.docs || []).map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setSelectedDocId(doc.id)}
                  className={`w-full text-left p-3.5 rounded-xl border text-xs transition-colors ${
                    activeDoc?.id === doc.id
                      ? 'bg-blue-600/10 border-blue-500 text-blue-600 dark:text-blue-300 font-semibold'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-zinc-400'
                  }`}
                >
                  <div>{doc.title}</div>
                  <div className="text-[11px] text-zinc-500 mt-1">{doc.category}</div>
                </button>
              ))}
            </div>
            <div className="md:col-span-8 p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4">
              {activeDoc ? (
                <>
                  <div className="text-xs font-mono text-blue-500">{activeDoc.category}</div>
                  <h1 className="font-display text-2xl font-bold">{activeDoc.title}</h1>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">{activeDoc.summary}</p>
                  <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 whitespace-pre-wrap text-sm leading-relaxed">
                    {activeDoc.content}
                  </div>
                </>
              ) : (
                <p className="text-sm text-zinc-500">Select an article to read documentation.</p>
              )}
            </div>
          </section>
        )}

        {page === 'faq' && (
          <section className="max-w-4xl mx-auto px-6 py-14 space-y-6">
            <div className="flex items-center gap-2.5">
              <HelpCircle className="w-6 h-6 text-blue-500" />
              <h1 className="font-display text-3xl font-bold">Frequently Asked Questions</h1>
            </div>
            <div className="space-y-3">
              {(contentData?.faqs || []).map((faq) => {
                const open = openFaqId === faq.id;
                return (
                  <div
                    key={faq.id}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqId(open ? null : faq.id)}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left text-sm font-semibold"
                    >
                      <span>{faq.question}</span>
                      {open ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
                    </button>
                    {open && (
                      <div className="px-5 pb-4 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed border-t border-zinc-100 dark:border-zinc-800/70 pt-3">
                        {faq.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {page === 'contact' && (
          <section className="max-w-2xl mx-auto px-6 py-14 space-y-6">
            <div className="flex items-center gap-2.5">
              <Mail className="w-6 h-6 text-blue-500" />
              <h1 className="font-display text-3xl font-bold">Contact &amp; Pre-Sales Support</h1>
            </div>
            {contactSentId && (
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-200">
                Inquiry received. Reference Ticket ID: <span className="font-mono font-semibold">{contactSentId}</span>
              </div>
            )}
            {contactError && (
              <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-200">
                {contactError}
              </div>
            )}
            <form
              onSubmit={handleContactSubmit}
              className="p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1.5">Your Name</label>
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Email Address</label>
                  <input
                    type="email"
                    required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Subject</label>
                <input
                  type="text"
                  required
                  value={contactSubject}
                  onChange={(e) => setContactSubject(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1.5">Message</label>
                <textarea
                  rows={5}
                  required
                  minLength={10}
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={sendingContact}
                className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                {sendingContact ? 'Sending...' : 'Send Support Message'}
              </button>
            </form>
          </section>
        )}

        {page === 'legal' && (
          <section className="max-w-4xl mx-auto px-6 py-14 space-y-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setLegalTab('terms')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold ${
                  legalTab === 'terms'
                    ? 'bg-blue-600 text-white'
                    : 'border border-zinc-200 dark:border-zinc-800'
                }`}
              >
                Terms of Service
              </button>
              <button
                type="button"
                onClick={() => setLegalTab('privacy')}
                className={`px-4 py-2 rounded-lg text-xs font-semibold ${
                  legalTab === 'privacy'
                    ? 'bg-blue-600 text-white'
                    : 'border border-zinc-200 dark:border-zinc-800'
                }`}
              >
                Privacy Policy
              </button>
            </div>
            <div className="p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
              {legalTab === 'terms' ? (
                <>
                  <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-zinc-50">
                    {settings.panelName} Terms of Service
                  </h1>
                  <p>
                    1. Acceptable Use: Users must comply with Minecraft EULA guidelines and avoid abusive CPU mining,
                    network flooding, or unauthorized file uploads.
                  </p>
                  <p>
                    2. Resource Quotas &amp; Inactivity: Servers inactive/offline for {settings.offlinePolicyDays} days are
                    subject to automated warning notices, suspension, final backup capture, and scheduled cleanup.
                  </p>
                  <p>
                    3. Backups &amp; Reliability: While automated ZIP snapshots and SHA-256 verification are provided,
                    operators should periodically download critical worlds off-node.
                  </p>
                </>
              ) : (
                <>
                  <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-zinc-50">
                    {settings.panelName} Privacy Policy
                  </h1>
                  <p>
                    1. Collected Account Data: We store your username, email address, hashed password credentials, session
                    metadata, and server operational logs strictly to deliver hosting functionality.
                  </p>
                  <p>
                    2. Security &amp; Access Control: Authentication tokens remain session-scoped, passwords are salted
                    with scrypt, and Two-Factor secrets are verified locally.
                  </p>
                </>
              )}
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-zinc-200 dark:border-zinc-800/80 py-6 px-6 bg-white dark:bg-zinc-950">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500 dark:text-zinc-400">
          <span>
            {settings.panelName} · {settings.websiteDomain || 'atlashost.local'} · {settings.nodeName}
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" onClick={() => setPage('status')} className="hover:text-blue-500">
              Status
            </button>
            <button type="button" onClick={() => setPage('docs')} className="hover:text-blue-500">
              Docs
            </button>
            <button type="button" onClick={() => setPage('faq')} className="hover:text-blue-500">
              FAQ
            </button>
            <button
              type="button"
              onClick={() => {
                setLegalTab('terms');
                setPage('legal');
              }}
              className="hover:text-blue-500"
            >
              Terms of Service
            </button>
            <button
              type="button"
              onClick={() => {
                setLegalTab('privacy');
                setPage('legal');
              }}
              className="hover:text-blue-500"
            >
              Privacy Policy
            </button>
            <button type="button" onClick={() => setPage('contact')} className="hover:text-blue-500">
              Support
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
