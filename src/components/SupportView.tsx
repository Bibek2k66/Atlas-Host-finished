import React, { useEffect, useState } from 'react';
import { BookOpen, LifeBuoy, Plus, RefreshCw, Send, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { DocArticle, FaqItem, SupportTicket, UserPublic } from '../../shared/types.ts';

interface SupportViewProps {
  user?: UserPublic;
  refreshKey?: number;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function SupportView({ user, refreshKey = 0, onNotify }: SupportViewProps) {
  const isStaff = Boolean(user && user.role !== 'user');
  const [subTab, setSubTab] = useState<'tickets' | 'docs' | 'faqs'>('tickets');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [docs, setDocs] = useState<DocArticle[]>([]);
  const [faqs, setFaqs] = useState<FaqItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<SupportTicket['category']>('technical');
  const [priority, setPriority] = useState<SupportTicket['priority']>('medium');
  const [message, setMessage] = useState('');
  const [attachmentNote, setAttachmentNote] = useState('');

  const [replyText, setReplyText] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadAll(silent = false) {
    if (!silent) setLoading(true);
    try {
      const [tRes, cRes] = await Promise.all([
        api.getTickets(isStaff ? 'all' : undefined),
        api.getPublicContent(),
      ]);
      setTickets(tRes.tickets);
      setDocs(cRes.docs);
      setFaqs(cRes.faqs);
      if (tRes.tickets.length > 0 && !selectedTicketId) {
        setSelectedTicketId(tRes.tickets[0].id);
      }
    } catch (err) {
      if (!silent) onNotify((err as Error).message, true);
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(false);
  }, [isStaff]);

  useEffect(() => {
    if (refreshKey > 0) {
      void loadAll(true);
    }
  }, [refreshKey]);

  async function handleCreateTicket(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const attachments = attachmentNote
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.createTicket({
        subject,
        category,
        priority,
        message,
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      setTickets((prev) => [res.ticket, ...prev]);
      setSelectedTicketId(res.ticket.id);
      setShowNewForm(false);
      setSubject('');
      setMessage('');
      setAttachmentNote('');
      onNotify('Created support ticket');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTicketId || !replyText.trim()) return;
    setBusy(true);
    try {
      const res = await api.replyTicket(selectedTicketId, replyText.trim());
      setTickets((prev) => prev.map((t) => (t.id === res.ticket.id ? res.ticket : t)));
      setReplyText('');
      onNotify('Reply sent');
    } catch (err) {
      onNotify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(ticketId: string, status: SupportTicket['status']) {
    try {
      const res = await api.updateTicketStatus(ticketId, status);
      setTickets((prev) => prev.map((t) => (t.id === res.ticket.id ? res.ticket : t)));
      onNotify(`Ticket marked ${status}`);
    } catch (err) {
      onNotify((err as Error).message, true);
    }
  }

  const activeTicket = tickets.find((t) => t.id === selectedTicketId) || null;

  return (
    <div className="max-w-5xl mx-auto py-4 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <LifeBuoy className="w-5 h-5 text-blue-500" />
          <div>
            <h1 className="font-display text-2xl font-bold">Support &amp; Documentation</h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Open technical support tickets, read platform guides, or browse FAQs.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            {[
              { id: 'tickets' as const, label: `Tickets (${tickets.length})` },
              { id: 'docs' as const, label: `Docs (${docs.length})` },
              { id: 'faqs' as const, label: `FAQ (${faqs.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap ${
                  subTab === tab.id ? 'bg-zinc-200 dark:bg-zinc-800' : 'text-zinc-500'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {subTab === 'tickets' && (
            <>
              <button
                type="button"
                onClick={() => void loadAll(false)}
                title="Refresh tickets"
                className="p-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowNewForm((v) => !v)}
                className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {showNewForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{showNewForm ? 'Cancel' : 'New Ticket'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {subTab === 'tickets' && (
        <div className="space-y-5">
          {showNewForm && (
            <form onSubmit={handleCreateTicket} className="obsidian-panel rounded-xl p-5 space-y-4">
              <h2 className="font-display text-sm font-semibold">Open a Support Ticket</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="sm:col-span-1">
                  <label className="block text-xs font-medium mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SupportTicket['category'])}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                  >
                    <option value="technical">Technical</option>
                    <option value="server">Server Issue</option>
                    <option value="account">Account</option>
                    <option value="billing">Quota / Plan</option>
                    <option value="abuse">Abuse Report</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as SupportTicket['priority'])}
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Attachment Links / IDs</label>
                  <input
                    type="text"
                    value={attachmentNote}
                    onChange={(e) => setAttachmentNote(e.target.value)}
                    placeholder="crash-log.txt, screenshot.png"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Brief summary of the issue"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Details</label>
                <textarea
                  rows={4}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe steps to reproduce, server name, and console output..."
                  className="w-full px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                {busy ? 'Submitting...' : 'Submit Ticket'}
              </button>
            </form>
          )}

          {loading ? (
            <div className="obsidian-panel rounded-xl p-8 text-center text-xs text-zinc-500">
              Loading tickets...
            </div>
          ) : tickets.length === 0 ? (
            <div className="obsidian-panel rounded-xl p-8 text-center text-xs text-zinc-500">
              No support tickets yet. Click New Ticket to contact staff.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="obsidian-panel rounded-xl overflow-hidden divide-y divide-zinc-200 dark:divide-zinc-800/70">
                {tickets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTicketId(t.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      activeTicket?.id === t.id
                        ? 'bg-blue-600/10'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span
                        className={
                          t.status === 'closed'
                            ? 'text-zinc-500'
                            : t.status === 'answered'
                              ? 'text-emerald-500'
                              : 'text-amber-500'
                        }
                      >
                        {t.status.toUpperCase()}
                      </span>
                      <span className="text-zinc-500">{t.priority}</span>
                    </div>
                    <div className="text-xs font-semibold mt-1 truncate">{t.subject}</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 capitalize">
                      {t.username} · {t.category} · {new Date(t.updatedAt).toLocaleDateString()}
                    </div>
                  </button>
                ))}
              </div>

              <div className="lg:col-span-2 obsidian-panel rounded-xl p-5 space-y-4">
                {activeTicket ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                      <div>
                        <h3 className="font-display text-base font-semibold">
                          {activeTicket.subject}
                        </h3>
                        <div className="text-xs text-zinc-500 font-mono">
                          #{activeTicket.id.slice(0, 8)} · Raised by {activeTicket.username} · {activeTicket.category} ·{' '}
                          {activeTicket.priority} priority
                        </div>
                      </div>
                      {activeTicket.status === 'closed' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(activeTicket.id, 'open')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600/15 text-emerald-500 text-xs font-medium"
                        >
                          Reopen Ticket
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(activeTicket.id, 'closed')}
                          className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs"
                        >
                          Close Ticket
                        </button>
                      )}
                    </div>

                    <div className="space-y-3 max-h-80 overflow-y-auto">
                      {activeTicket.messages.map((m) => (
                        <div
                          key={m.id}
                          className="p-3.5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between text-[11px] text-zinc-500">
                            <span className="font-semibold text-zinc-700 dark:text-zinc-200">
                              {m.authorName} ({m.authorRole})
                            </span>
                            <span className="font-mono">
                              {new Date(m.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap leading-relaxed">{m.message}</p>
                          {m.attachments && m.attachments.length > 0 && (
                            <div className="text-[11px] font-mono text-blue-500">
                              Attachments: {m.attachments.join(', ')}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {activeTicket.status !== 'closed' && (
                      <form onSubmit={handleReply} className="flex gap-2 pt-2">
                        <input
                          type="text"
                          required
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder="Write a reply..."
                          className="flex-1 px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-xs"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Send</span>
                        </button>
                      </form>
                    )}
                  </>
                ) : (
                  <div className="text-xs text-zinc-500 py-8 text-center">
                    Select a ticket to view messages.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'docs' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {docs.map((doc) => (
            <div key={doc.id} className="obsidian-panel rounded-xl p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-mono text-blue-500">
                <BookOpen className="w-3.5 h-3.5" />
                <span>{doc.category}</span>
              </div>
              <h3 className="font-display text-base font-semibold">{doc.title}</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">{doc.summary}</p>
              <div className="text-xs leading-relaxed whitespace-pre-wrap pt-2 border-t border-zinc-200 dark:border-zinc-800">
                {doc.content}
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'faqs' && (
        <div className="space-y-3">
          {faqs.map((faq) => (
            <div key={faq.id} className="obsidian-panel rounded-xl p-5 space-y-1.5">
              <div className="text-[11px] font-mono text-emerald-500">{faq.category}</div>
              <h3 className="font-display text-sm font-semibold">{faq.question}</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {faq.answer}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
