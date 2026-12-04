import fs from 'fs';
import path from 'path';
import nodemailer from 'nodemailer';
import type { SmtpConfig } from '../shared/types.ts';

const SMTP_PASS_FILE = path.resolve(process.cwd(), 'data', '.smtp-pass');

function readStoredSmtpPassword(): string {
  try {
    if (fs.existsSync(SMTP_PASS_FILE)) {
      return fs.readFileSync(SMTP_PASS_FILE, 'utf8').trim();
    }
  } catch {
    // Ignore file read errors
  }
  return '';
}

export function getEffectiveSmtpPassword(): string {
  const stored = readStoredSmtpPassword();
  if (stored) return stored;
  return (process.env.SMTP_PASS || '').trim();
}

export function hasStoredSmtpPassword(): boolean {
  return getEffectiveSmtpPassword().length > 0;
}

export function saveSmtpPassword(password: string): void {
  const dir = path.dirname(SMTP_PASS_FILE);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(SMTP_PASS_FILE, password.trim(), { encoding: 'utf8', mode: 0o600 });
}

export function clearSmtpPassword(): void {
  try {
    if (fs.existsSync(SMTP_PASS_FILE)) {
      fs.unlinkSync(SMTP_PASS_FILE);
    }
  } catch {
    // Ignore unlink errors
  }
}

export function resolveEffectiveSmtpConfig(smtp: SmtpConfig): {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  senderEmail: string;
  senderName: string;
} {
  const host = (smtp.host || process.env.SMTP_HOST || '').trim();
  const port = Number(smtp.port || process.env.SMTP_PORT || 587) || 587;
  const secure =
    smtp.host?.trim()
      ? Boolean(smtp.secure)
      : process.env.SMTP_SECURE
        ? process.env.SMTP_SECURE === 'true' || process.env.SMTP_SECURE === '1'
        : port === 465;
  const username = (smtp.username || process.env.SMTP_USER || '').trim();
  const password = getEffectiveSmtpPassword();
  const senderEmail = (
    smtp.senderEmail ||
    process.env.SMTP_SENDER_EMAIL ||
    username ||
    'noreply@atlashost.local'
  ).trim();
  const senderName = (smtp.senderName || process.env.SMTP_SENDER_NAME || 'ATLAS host').trim();

  return {
    host,
    port,
    secure,
    username,
    password,
    senderEmail,
    senderName,
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatOfficialHtmlEmail(params: {
  panelName: string;
  subject: string;
  textBody: string;
  fromAddress: string;
}): string {
  const safePanel = escapeHtml(params.panelName);
  const safeSubject = escapeHtml(params.subject);
  const safeFrom = escapeHtml(params.fromAddress);

  const paragraphs = params.textBody
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const otpMatch = /One-Time Verification Code \(OTP\):\s*(\d{6})/i.exec(block);
      if (otpMatch) {
        return `<div style="margin:20px 0;padding:18px 20px;border-radius:10px;background:#0f172a;border:1px solid #1e293b;text-align:center;">
          <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#94a3b8;margin-bottom:8px;">One-Time Verification Code (OTP)</div>
          <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:28px;font-weight:700;letter-spacing:0.28em;color:#34d399;">${escapeHtml(otpMatch[1])}</div>
        </div>`;
      }
      return `<p style="margin:0 0 14px 0;font-size:14px;line-height:1.65;color:#1e293b;">${escapeHtml(block).replace(/\n/g, '<br />')}</p>`;
    })
    .join('\n');

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
      <div style="padding:20px 26px;background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);color:#f8fafc;">
        <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#34d399;font-weight:600;">${safePanel} · Official Automated Correspondence</div>
        <h1 style="margin:6px 0 0 0;font-size:18px;font-weight:700;line-height:1.35;">${safeSubject}</h1>
      </div>
      <div style="padding:26px;">
        ${paragraphs}
      </div>
      <div style="padding:14px 26px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;line-height:1.5;">
        Sent from <strong>${safeFrom}</strong>. This is an automated no-reply mailbox; please do not reply directly to this email.
      </div>
    </div>
  </body>
</html>`;
}

export async function sendMailViaSmtp(opts: {
  smtp: SmtpConfig;
  panelName: string;
  to: string;
  fromAddress: string;
  subject: string;
  textBody: string;
  htmlBody?: string;
}): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const cfg = resolveEffectiveSmtpConfig(opts.smtp);

  if (!cfg.host) {
    return {
      ok: false,
      error:
        'Outbound SMTP is not configured. Please enter your SMTP Host, Username, and App Password in Admin Settings → SMTP & Email (or set SMTP_HOST/SMTP_USER/SMTP_PASS in .env).',
    };
  }

  if (cfg.username && !cfg.password) {
    return {
      ok: false,
      error:
        'SMTP username is set, but SMTP Password / App Password is missing. Add it in Admin Settings → SMTP & Email.',
    };
  }

  const envelopeFromEmail =
    cfg.username && cfg.username.includes('@') && opts.fromAddress.endsWith('.local')
      ? cfg.username
      : opts.fromAddress;

  try {
    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: cfg.username || cfg.password ? { user: cfg.username, pass: cfg.password } : undefined,
      connectionTimeout: 12_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    const info = await transporter.sendMail({
      from: `"${cfg.senderName.replace(/"/g, '')}" <${envelopeFromEmail}>`,
      replyTo: opts.fromAddress,
      to: opts.to,
      subject: opts.subject,
      text: opts.textBody,
      html:
        opts.htmlBody ||
        formatOfficialHtmlEmail({
          panelName: opts.panelName,
          subject: opts.subject,
          textBody: opts.textBody,
          fromAddress: opts.fromAddress,
        }),
    });

    return { ok: true, messageId: info.messageId || 'sent' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `SMTP delivery failed: ${msg}` };
  }
}
