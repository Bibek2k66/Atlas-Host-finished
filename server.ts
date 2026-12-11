import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AccentColor,
  AnnouncementItem,
  DocArticle,
  FaqItem,
  JvmPreset,
  MinecraftEdition,
  PermissionKey,
  RoleDefinition,
  ServerRecord,
  ServerSoftware,
  SupportTicket,
  TimeLimitPreset,
  UserRole,
  WSMessage,
} from './shared/types.ts';
import {
  computeExpiresAtFromPreset,
  getTimeLimitLabel,
  isValidTimeLimitPreset,
} from './shared/types.ts';
import {
  applyOptimizationPreset,
  bulkCopyEntries,
  bulkDeleteEntries,
  bulkMoveEntries,
  calculateDirectoryBytes,
  compressEntriesToZipFile,
  copyServerEntry,
  copyWorld,
  createBackup,
  createZipArchiveFile,
  createServerDirectory,
  createWorld,
  deleteBackup,
  deleteServerEntry,
  deleteServerWorkspace,
  deleteWorld,
  exportWorldZip,
  extractUploadedZipFileAsync,
  extractZipToServerAsync,
  getBackupDownloadSource,
  getBackupZipBuffer,
  getPluginOrModFolder,
  getServerRoot,
  importWorldZipFromFile,
  isModLoaderSoftware,
  listBackups,
  listDirectory,
  listPluginsOrMods,
  listWorlds,
  moveServerEntry,
  provisionServerWorkspace,
  readBannedPlayers,
  readOps,
  readServerBinaryFile,
  readServerFile,
  readServerPropertiesMap,
  readWhitelist,
  removePluginOrMod,
  renameBackup,
  renameServerEntry,
  renameWorld,
  resetWorld,
  restoreBackup,
  saveUploadedBackupZipFromFile,
  setDefaultWorld,
  togglePluginOrMod,
  verifyBackupIntegrity,
  writeDownloadedPackageBuffer,
  writeDownloadedPackageFromFile,
  writeServerFile,
  writeServerPropertiesMap,
  zipEntriesToBuffer,
} from './server/provisioning.ts';
import { runtime } from './server/runtime.ts';
import {
  buildTotpUri,
  checkRateLimit,
  clearSessionCookie,
  extractBearerToken,
  generateApiToken,
  generateSessionToken,
  generateTotpSecret,
  getClientIp,
  hasPermission,
  hashApiToken,
  hashPassword,
  hashSessionToken,
  isAdminRole,
  isStaffRole,
  parseCookies,
  resolveConfinedPath,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signSessionToken,
  verifyCsrfForCookieAuth,
  verifyPassword,
  verifySessionToken,
  verifyTotpCode,
} from './server/security.ts';
import {
  clearSmtpPassword,
  hasStoredSmtpPassword,
  resolveEffectiveSmtpConfig,
  saveSmtpPassword,
} from './server/mailer.ts';
import {
  assembleAndFinalizeUpload,
  cancelUploadSession,
  cleanupStaleUploads,
  initUploadSession,
  loadUploadMeta,
  saveUploadChunk,
} from './server/uploads.ts';
import { DATA_ROOT, store, type StoredUser } from './server/store.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { findPostgresUserByEmail, upsertPostgresUser } from './src/db/repository.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const VALID_SOFTWARES: ServerSoftware[] = [
  'Vanilla',
  'Paper',
  'Purpur',
  'Spigot',
  'Bukkit',
  'Fabric',
  'Forge',
  'NeoForge',
  'Quilt',
  'Folia',
  'Bedrock',
];
const VALID_ACCENTS: AccentColor[] = ['blue', 'emerald', 'cyan', 'amber', 'rose'];
const VALID_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'support',
  'moderator',
  'readonly_staff',
  'user',
];

interface AuthenticatedRequest extends Request {
  authUser?: StoredUser;
  authSessionId?: string;
}

const TMP_UPLOADS_DIR = path.join(DATA_ROOT, '.tmp-uploads');
fs.mkdirSync(TMP_UPLOADS_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(TMP_UPLOADS_DIR, { recursive: true });
      cb(null, TMP_UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const safeExt = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 100 * 1024 * 1024 * 1024, // 100 GB hard safety cap; bounded per-server by diskLimitMb
    files: 200,
  },
});

function cleanupUploadedFiles(files: Express.Multer.File | Express.Multer.File[] | undefined): void {
  if (!files) return;
  const list = Array.isArray(files) ? files : [files];
  for (const f of list) {
    if (f?.path) {
      try {
        fs.unlinkSync(f.path);
      } catch {
        // ignore missing temp file
      }
    }
  }
}

function resolveAuth(token: string | null): { user: StoredUser; sessionId?: string } | null {
  if (!token) return null;
  if (token.startsWith('atlas_sess_')) {
    const sess = store.findSessionByTokenHash(hashSessionToken(token));
    if (!sess) return null;
    const user = store.findUserById(sess.userId);
    if (!user || user.suspended) return null;
    store.touchSession(sess.id);
    return { user, sessionId: sess.id };
  }
  if (token.startsWith('atlas_')) {
    const rec = store.findApiTokenByHash(hashApiToken(token));
    if (!rec) return null;
    const user = store.findUserById(rec.userId);
    if (!user || user.suspended) return null;
    return { user };
  }
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const user = store.findUserById(payload.userId);
  if (!user || user.suspended) return null;
  if (payload.sessionId) {
    const activeSession = store.findSessionById(payload.sessionId);
    if (!activeSession) return null;
    store.touchSession(payload.sessionId);
  }
  return { user, sessionId: payload.sessionId };
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const ip = getClientIp(req);
  const baseLimit = store.getSettings().rateLimitPerMin || 180;
  const isChunkTransfer = req.path.includes('/files/upload/');
  const limit = isChunkTransfer ? Math.max(baseLimit, 2400) : baseLimit;
  const rl = checkRateLimit(isChunkTransfer ? `upload:${ip}` : `api:${ip}`, limit, 60_000);
  if (!rl.allowed) {
    res.status(429).json({ error: 'Rate limit exceeded. Slow down requests and retry shortly.' });
    return;
  }
  const bearerToken = extractBearerToken(req);
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || null;

  const token = bearerToken || cookieToken;
  const authMethod: 'bearer' | 'cookie' | null = bearerToken ? 'bearer' : cookieToken ? 'cookie' : null;

  if (
    authMethod === 'cookie' &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
    !verifyCsrfForCookieAuth(req)
  ) {
    res.status(403).json({ error: 'Cross-site request rejected' });
    return;
  }

  const auth = resolveAuth(bearerToken) || resolveAuth(cookieToken);
  if (auth) {
    req.authUser = auth.user;
    req.authSessionId = auth.sessionId;
    next();
    return;
  }

  if (bearerToken) {
    try {
      const decoded = await adminAuth.verifyIdToken(bearerToken);
      if (decoded && decoded.email) {
        const upserted = store.upsertFirebaseUser({
          uid: decoded.uid,
          email: decoded.email,
          displayName: decoded.name || null,
          avatarUrl: decoded.picture || null,
          ip,
          emailVerified: Boolean(decoded.email_verified),
        });
        if (upserted.user.suspended) {
          res.status(403).json({ error: 'This account is suspended. Contact an administrator.' });
          return;
        }
        upsertPostgresUser(upserted.user, decoded.uid).catch((err) => {
          console.error('Failed to sync Firebase user to PostgreSQL:', err);
        });
        req.authUser = upserted.user;
        next();
        return;
      }
    } catch {
      // Not a valid Firebase ID token; fall through to 401
    }
  }

  res.status(401).json({ error: 'Authentication required' });
}

function requireStaff(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || !isStaffRole(req.authUser.role)) {
    res.status(403).json({ error: 'Staff or administrator privileges required' });
    return;
  }
  next();
}

function requirePermission(perm: PermissionKey) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const u = req.authUser;
    if (!u || !hasPermission(u.role, u.customRoleId, store.getRoles(), perm)) {
      res.status(403).json({ error: `Missing required permission: ${perm}` });
      return;
    }
    next();
  };
}

function audit(
  req: AuthenticatedRequest,
  action: string,
  targetType: string,
  targetId: string,
  details: string
): void {
  const u = req.authUser;
  if (!u) return;
  store.addAuditLog({
    actorId: u.id,
    actorUsername: u.username,
    actorRole: u.role,
    action,
    targetType,
    targetId,
    details,
    ip: getClientIp(req),
  });
}

function getAuthorizedServer(req: AuthenticatedRequest, res: Response): ServerRecord | null {
  const server = store.getServerById(String(req.params.id || ''));
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return null;
  }
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  const canViewAll = hasPermission(
    req.authUser.role,
    req.authUser.customRoleId,
    store.getRoles(),
    'servers.view_all'
  );
  if (server.ownerId !== req.authUser.id && !canViewAll) {
    res.status(403).json({ error: 'You do not have permission to manage this server' });
    return null;
  }
  return server;
}

function getAllSupportedVersions(): string[] {
  const set = new Set<string>();
  for (const item of store.getSoftwareCatalog()) {
    for (const v of item.versions) set.add(v);
  }
  return Array.from(set);
}

async function startApplication(): Promise<void> {
  cleanupStaleUploads();
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '8mb' }));

  const httpServer = http.createServer(app);

  // WebSocket server on /ws for live console, notifications & telemetry
  const wss = new WebSocketServer({ noServer: true });
  const clientSubscriptions = new Map<
    WebSocket,
    { userId: string; role: UserRole; serverId: string | null; adminMode: boolean }
  >();

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/ws') {
      return;
    }
    const queryToken = reqUrl.searchParams.get('token');
    const cookies = parseCookies(request.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || null;
    if (!queryToken && cookieToken && request.headers.origin) {
      const forwardedHost = request.headers['x-forwarded-host'];
      const expectedHost = (
        typeof forwardedHost === 'string' && forwardedHost.trim()
          ? forwardedHost.split(',')[0].trim()
          : request.headers.host || ''
      ).toLowerCase();
      try {
        const originHost = new URL(request.headers.origin).host.toLowerCase();
        if (!expectedHost || originHost !== expectedHost) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
      } catch {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    const token = queryToken || cookieToken;
    const auth = resolveAuth(token);
    if (!auth) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      clientSubscriptions.set(ws, {
        userId: auth.user.id,
        role: auth.user.role,
        serverId: null,
        adminMode: false,
      });
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          action?: string;
          serverId?: string;
          command?: string;
        };
        const sub = clientSubscriptions.get(ws);
        if (!sub) return;

        if (msg.action === 'subscribe:server' && msg.serverId) {
          const srv = store.getServerById(msg.serverId);
          if (!srv || (srv.ownerId !== sub.userId && !isStaffRole(sub.role))) {
            ws.send(JSON.stringify({ type: 'error', payload: 'Forbidden server subscription' }));
            return;
          }
          sub.serverId = srv.id;
          ws.send(
            JSON.stringify({
              type: 'console:history',
              serverId: srv.id,
              payload: runtime.getConsoleHistory(srv.id),
            })
          );
          ws.send(
            JSON.stringify({
              type: 'server:update',
              serverId: srv.id,
              payload: runtime.enrichServer(srv),
            })
          );
        } else if (msg.action === 'subscribe:admin') {
          if (!isStaffRole(sub.role)) return;
          sub.adminMode = true;
          ws.send(JSON.stringify({ type: 'node:update', payload: runtime.getAdminSnapshot() }));
        } else if (msg.action === 'console:command' && msg.serverId && typeof msg.command === 'string') {
          const srv = store.getServerById(msg.serverId);
          if (!srv || (srv.ownerId !== sub.userId && !isStaffRole(sub.role))) return;
          runtime.sendCommand(srv.id, msg.command);
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      clientSubscriptions.delete(ws);
    });
  });

  runtime.subscribe((msg: WSMessage) => {
    const serialized = JSON.stringify(msg);
    for (const [ws, sub] of clientSubscriptions.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (msg.type === 'node:update') {
        if (sub.adminMode && isStaffRole(sub.role)) {
          ws.send(serialized);
        }
      } else if (msg.type === 'settings:update' || msg.type === 'announcement:update') {
        ws.send(serialized);
      } else if (msg.type === 'notification:new') {
        if (msg.userId === sub.userId || sub.adminMode) {
          ws.send(serialized);
        }
      } else if (msg.type === 'support:update') {
        if (msg.userId === sub.userId || isStaffRole(sub.role)) {
          ws.send(serialized);
        }
      } else if (msg.type === 'server:deleted' && !msg.serverId) {
        ws.send(serialized);
      } else if (msg.serverId && (sub.serverId === msg.serverId || sub.adminMode)) {
        ws.send(serialized);
      }
    }
  });

  // ---------------------------------------------------------------------------
  // Public Website, Status & Auth Routes
  // ---------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => {
    const settings = store.getSettings();
    res.json({ ok: true, panelName: settings.panelName, node: settings.nodeName });
  });

  app.get('/api/settings/public', (_req, res) => {
    res.json({ settings: store.getSettings() });
  });

  app.get('/api/public/status', (_req, res) => {
    const nodes = runtime.getAllNodesInfo();
    const servers = store.getServers();
    const onlineServers = servers.filter((s) => s.status === 'online').length;
    const totalPlayers = servers.reduce((acc, s) => acc + s.onlinePlayers, 0);
    const announcements = store.getAnnouncements().filter((a) => a.published && a.bannerActive);
    res.json({
      settings: store.getSettings(),
      nodes,
      summary: {
        totalNodes: nodes.length,
        onlineNodes: nodes.filter((n) => n.status === 'online').length,
        totalServers: servers.length,
        onlineServers,
        totalPlayers,
      },
      announcements,
    });
  });

  app.get('/api/public/content', (_req, res) => {
    res.json({
      faqs: store.getFaqs(),
      docs: store.getDocs(),
      softwareCatalog: store.getSoftwareCatalog().filter((s) => s.approved),
      settings: store.getSettings(),
    });
  });

  app.post('/api/public/contact', (req, res) => {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`contact:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: 'Too many contact submissions. Please wait a minute.' });
      return;
    }
    const { name, email, subject, message } = req.body as {
      name?: string;
      email?: string;
      subject?: string;
      message?: string;
    };
    const cleanEmail = String(email || '').trim();
    const cleanSubject = String(subject || '').trim();
    const cleanMessage = String(message || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanSubject.length < 3 || cleanMessage.length < 10) {
      res.status(400).json({ error: 'Provide a valid email, subject, and message (min 10 chars)' });
      return;
    }
    const ticket: SupportTicket = {
      id: `tkt_${crypto.randomBytes(4).toString('hex')}`,
      userId: 'public',
      username: String(name || cleanEmail.split('@')[0]).trim().slice(0, 32),
      subject: `[Public Inquiry] ${cleanSubject.slice(0, 80)}`,
      category: 'technical',
      priority: 'medium',
      status: 'open',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      messages: [
        {
          id: crypto.randomUUID(),
          authorId: 'public',
          authorName: `${String(name || 'Visitor').trim()} (${cleanEmail})`,
          authorRole: 'user',
          message: cleanMessage.slice(0, 4000),
          createdAt: new Date().toISOString(),
        },
      ],
    };
    store.addTicket(ticket);
    for (const staffUser of store.getUsers().filter((x) => x.role !== 'user')) {
      runtime.emitUserNotification({
        userId: staffUser.id,
        type: 'ticket_reply',
        title: `New Contact Ticket: ${ticket.subject}`,
        message: `${name || 'Visitor'} (${cleanEmail}) raised ticket ${ticket.id}.`,
      });
    }
    runtime.broadcast({ type: 'support:update', userId: 'public', payload: ticket });
    runtime.broadcast({ type: 'node:update', payload: runtime.getAdminSnapshot() });
    void runtime.sendSystemEmail({
      to: cleanEmail,
      subject: `Inquiry Received (${ticket.id})`,
      template: 'contact_confirmation',
      previewBody: `We received your inquiry "${cleanSubject}" and logged ticket ${ticket.id}.`,
    });
    res.status(201).json({ ok: true, ticketId: ticket.id });
  });

  app.get('/api/auth/bootstrap-status', (req, res) => {
    const ip = getClientIp(req);
    const settings = store.getSettings();
    const existingForIp = settings.enforceIpLimit ? store.findUserByIp(ip) : undefined;
    res.json({
      ipAlreadyRegistered: Boolean(existingForIp),
      detectedIp: ip,
      enforceIpLimit: settings.enforceIpLimit,
      registrationEnabled: settings.registrationEnabled,
      requireEmailVerification: settings.requireEmailVerification,
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`auth-reg:${ip}`, 15, 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: 'Too many registration attempts. Try again later.' });
      return;
    }
    const settings = store.getSettings();
    if (!settings.registrationEnabled) {
      res.status(403).json({ error: 'Public user registration is currently disabled by administrator' });
      return;
    }

    const { username, email, password } = req.body as {
      username?: string;
      email?: string;
      password?: string;
    };

    const cleanUsername = String(username || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPassword = String(password || '');

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username must be 3-24 characters (letters, numbers, underscores)' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid email address' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }

    if (settings.enforceIpLimit) {
      const ipCollision = store.findUserByIp(ip);
      if (ipCollision) {
        res.status(409).json({
          error: `An account already exists from this IP address (${ip}).`,
        });
        return;
      }
    }

    if (store.findUserByEmailOrUsername(cleanEmail)) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }
    if (store.findUserByEmailOrUsername(cleanUsername)) {
      res.status(409).json({ error: 'This username is already taken' });
      return;
    }

    const nowIso = new Date().toISOString();
    const newUser: StoredUser = {
      id: crypto.randomUUID(),
      username: cleanUsername,
      email: cleanEmail,
      passwordHash: hashPassword(cleanPassword),
      role: 'user',
      registeredIp: ip,
      emailVerified: !settings.requireEmailVerification,
      suspended: false,
      twoFactorEnabled: false,
      lastLoginAt: nowIso,
      serverLimit: settings.defaultServerLimit || 1,
      mustChangePassword: false,
      createdAt: nowIso,
    };

    store.addUser(newUser);
    const verificationCode = store.createVerificationToken(newUser.id, newUser.email);
    if (settings.requireEmailVerification) {
      void runtime.sendSystemEmail({
        to: newUser.email,
        subject: `Verify your ${settings.panelName} Account`,
        template: 'email_verification',
        previewBody: `Welcome ${newUser.username}!\n\nYour email verification code is: ${verificationCode}\n\nPlease enter this code in Account Security to verify your email address.`,
        loggedPreviewBody: `Email verification code sent to ${newUser.email} (code hidden).`,
      });
    }

    const sessionId = crypto.randomUUID();
    const { rawToken, tokenHash, expiresAt } = generateSessionToken();
    store.addSession({
      id: sessionId,
      userId: newUser.id,
      username: newUser.username,
      ip,
      userAgent: String(req.headers['user-agent'] || 'Web Browser').slice(0, 120),
      createdAt: nowIso,
      lastActiveAt: nowIso,
      expiresAt,
      tokenHash,
    });

    setSessionCookie(res, rawToken, undefined, req);
    res.status(201).json({
      token: rawToken,
      user: store.toPublicUser(newUser),
      verificationCodeSent: settings.requireEmailVerification,
    });
  });

  app.post('/api/auth/verify-email', (req, res) => {
    const { identifier, code } = req.body as { identifier?: string; code?: string };
    const updated = store.consumeVerificationToken(String(identifier || ''), String(code || ''));
    if (!updated) {
      res.status(400).json({ error: 'Invalid or expired email verification code' });
      return;
    }
    res.json({ ok: true, user: store.toPublicUser(updated) });
  });

  app.post('/api/auth/resend-verification', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const settings = store.getSettings();
    const code = store.createVerificationToken(user.id, user.email);
    const rec = await runtime.sendSystemEmail({
      to: user.email,
      subject: 'Email Verification Code',
      template: 'email_verification',
      previewBody: `Dear ${user.username},\n\nYour ${settings.panelName} email verification code is: ${code}\n\nPlease enter this code in Account Security to complete verification.`,
      loggedPreviewBody: `Verification code sent to ${user.email} (code hidden).`,
    });
    if (rec.status === 'failed') {
      res.status(503).json({
        error: rec.error || 'Unable to send verification email because SMTP is not configured.',
      });
      return;
    }
    res.json({
      ok: true,
      message: `A verification code has been sent to ${user.email}.`,
    });
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`forgot:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: 'Too many password reset requests' });
      return;
    }
    const settings = store.getSettings();
    const effectiveSmtp = resolveEffectiveSmtpConfig(settings.smtp);
    if (!effectiveSmtp.host || (effectiveSmtp.username && !effectiveSmtp.password)) {
      res.status(503).json({
        error:
          'Outbound email delivery (SMTP) is not configured yet. Please ask an administrator to configure SMTP Host, Username, and App Password in Admin Settings -> SMTP & Email.',
      });
      return;
    }

    const rawSender = (
      effectiveSmtp.senderEmail ||
      settings.smtp?.senderEmail ||
      'noreply@atlashost.local'
    ).trim();
    const fromAddress = rawSender.toLowerCase().includes('noreply')
      ? rawSender
      : rawSender.includes('@')
        ? rawSender
        : 'noreply@atlashost.local';

    const { email } = req.body as { email?: string };
    const cleanInput = String(email || '').trim();
    if (!cleanInput) {
      res.status(400).json({ error: 'Please enter your registered email address or username.' });
      return;
    }

    const user = store.findUserByEmailOrUsername(cleanInput);
    if (user) {
      const otp = store.createResetToken(user.id, user.email);
      const dateStr = new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
      const letterBody = [
        `From: ${settings.panelName} Account Security Desk <${fromAddress}> (Automated No-Reply Notice)`,
        `To: ${user.username} <${user.email}>`,
        `Date: ${dateStr}`,
        `Subject: Official Password Reset Verification Code (OTP)`,
        '',
        `Dear ${user.username},`,
        '',
        `We write to you with warm regards from ${settings.panelName}. A request has been respectfully submitted to reset the password associated with your registered account (${user.email}).`,
        '',
        `In order to safeguard your account and verify your identity, please find your confidential One-Time Password (OTP) below:`,
        '',
        `    One-Time Verification Code (OTP): ${otp}`,
        '',
        `For your security, this verification code will remain valid for the next 15 minutes and may only be used once. Kindly enter the 6-digit OTP on the password reset page to establish your new password.`,
        '',
        `If you did not initiate this request, please accept our sincere apologies for any inconvenience. You may safely disregard this message and no changes will be made to your account.`,
        '',
        `Note: This is an automated system correspondence sent from a no-reply address (${fromAddress}). Replies to this message are not monitored.`,
        '',
        `With utmost respect and gratitude,`,
        `Account Security & Operations Team`,
        `${settings.panelName}`,
      ].join('\n');

      const emailRec = await runtime.sendSystemEmail({
        to: user.email,
        from: fromAddress,
        subject: 'Official Password Reset Verification Code (OTP)',
        template: 'password_reset_otp',
        previewBody: letterBody,
        loggedPreviewBody: `Official Password Reset OTP letter dispatched from ${fromAddress} to ${user.email} (OTP redacted for security).`,
      });

      if (emailRec.status === 'failed') {
        res.status(502).json({
          error:
            emailRec.error ||
            'Failed to deliver OTP email to your registered address. Please verify SMTP settings.',
        });
        return;
      }

      res.json({
        ok: true,
        message: `An official password reset email containing your 6-digit OTP has been sent from ${fromAddress} to ${user.email}. Please check your inbox and spam folder.`,
        fromAddress,
      });
      return;
    }

    res.json({
      ok: true,
      message: `If an account is registered under that address, an official password reset email containing a 6-digit OTP has been dispatched from ${fromAddress}.`,
      fromAddress,
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { email, code, newPassword } = req.body as {
      email?: string;
      code?: string;
      newPassword?: string;
    };
    const cleanPass = String(newPassword || '');
    if (cleanPass.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }
    const targetInput = String(email || '').trim();
    const matchedUser = store.findUserByEmailOrUsername(targetInput);
    const lookupEmail = matchedUser ? matchedUser.email : targetInput;
    const user = store.consumeResetToken(lookupEmail, String(code || ''), hashPassword(cleanPass));
    if (!user) {
      res.status(400).json({ error: 'Invalid or expired OTP verification code' });
      return;
    }
    res.json({ ok: true, message: 'Your password has been updated securely.' });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`login:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }

    const { identifier, password, totpCode } = req.body as {
      identifier?: string;
      password?: string;
      totpCode?: string;
    };
    const cleanIdentifier = String(identifier || '').trim();
    const cleanPassword = String(password || '');

    if (!cleanIdentifier || !cleanPassword) {
      res.status(400).json({ error: 'Username/email and password are required' });
      return;
    }

    const user = store.findUserByEmailOrUsername(cleanIdentifier);
    if (!user || !verifyPassword(cleanPassword, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }
    if (user.suspended) {
      res.status(403).json({ error: 'This account is suspended. Contact an administrator.' });
      return;
    }
    if (user.twoFactorEnabled && user.twoFactorSecret) {
      if (!totpCode) {
        res.status(200).json({ requiresTwoFactor: true });
        return;
      }
      if (!verifyTotpCode(user.twoFactorSecret, String(totpCode))) {
        res.status(401).json({ error: 'Invalid 6-digit Two-Factor Authentication code' });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    store.updateUser(user.id, { lastLoginAt: nowIso });
    const sessionId = crypto.randomUUID();
    const { rawToken, tokenHash, expiresAt } = generateSessionToken();
    store.addSession({
      id: sessionId,
      userId: user.id,
      username: user.username,
      ip,
      userAgent: String(req.headers['user-agent'] || 'Web Browser').slice(0, 120),
      createdAt: nowIso,
      lastActiveAt: nowIso,
      expiresAt,
      tokenHash,
    });

    if (isStaffRole(user.role)) {
      store.addAuditLog({
        actorId: user.id,
        actorUsername: user.username,
        actorRole: user.role,
        action: 'staff.login',
        targetType: 'session',
        targetId: sessionId,
        details: 'Staff sign-in authenticated',
        ip,
      });
    }

    setSessionCookie(res, rawToken, undefined, req);
    res.json({
      token: rawToken,
      user: store.toPublicUser(user),
    });
  });

  app.post('/api/auth/firebase', async (req, res) => {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`firebase-login:${ip}`, 30, 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: 'Too many authentication attempts. Try again shortly.' });
      return;
    }
    const { idToken } = req.body as { idToken?: string };
    if (!idToken || typeof idToken !== 'string') {
      res.status(400).json({ error: 'Firebase ID token is required' });
      return;
    }
    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      const email = decoded.email;
      if (!email) {
        res.status(400).json({ error: 'Google account must provide a verified email address' });
        return;
      }
      const settings = store.getSettings();
      const existing =
        store.findUserByUid(decoded.uid) || store.findUserByEmailOrUsername(email);
      if (!existing && !settings.registrationEnabled) {
        res.status(403).json({ error: 'New account registration is currently disabled by administrator' });
        return;
      }
      if (!existing && settings.enforceIpLimit) {
        const ipCollision = store.findUserByIp(ip);
        if (ipCollision) {
          res.status(409).json({ error: `An account already exists from this IP address (${ip}).` });
          return;
        }
      }

      const { user, created } = store.upsertFirebaseUser({
        uid: decoded.uid,
        email,
        displayName: decoded.name || null,
        avatarUrl: decoded.picture || null,
        ip,
        emailVerified: Boolean(decoded.email_verified ?? true),
      });

      if (user.suspended) {
        res.status(403).json({ error: 'This account is suspended. Contact an administrator.' });
        return;
      }

      await upsertPostgresUser(user, decoded.uid);

      const nowIso = new Date().toISOString();
      const sessionId = crypto.randomUUID();
      const { rawToken, tokenHash, expiresAt } = generateSessionToken();
      store.addSession({
        id: sessionId,
        userId: user.id,
        username: user.username,
        ip,
        userAgent: String(req.headers['user-agent'] || 'Web Browser').slice(0, 120),
        createdAt: nowIso,
        lastActiveAt: nowIso,
        expiresAt,
        tokenHash,
      });

      if (created) {
        runtime.sendSystemEmail({
          to: user.email,
          subject: `Welcome to ${settings.panelName}`,
          template: 'welcome',
          previewBody: `Welcome ${user.username}! Your account is verified and ready. Servers are assigned by administrators.`,
        });
      }

      setSessionCookie(res, rawToken, undefined, req);
      res.json({
        token: rawToken,
        user: store.toPublicUser(user),
      });
    } catch (err) {
      console.error('Firebase token verification failed:', err);
      res.status(401).json({ error: 'Invalid or expired Google sign-in token' });
    }
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authSessionId) {
      store.removeSession(req.authSessionId);
    }
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  app.get('/api/auth/session', (req, res) => {
    const bearerToken = extractBearerToken(req);
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || null;
    const auth = resolveAuth(bearerToken) || resolveAuth(cookieToken);
    if (!auth) {
      res.json({ authenticated: false, user: null });
      return;
    }
    const wsToken = signSessionToken({
      userId: auth.user.id,
      sessionId: auth.sessionId,
      role: auth.user.role,
    });
    res.json({ authenticated: true, user: store.toPublicUser(auth.user), wsToken });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const wsToken = signSessionToken({
      userId: req.authUser!.id,
      sessionId: req.authSessionId,
      role: req.authUser!.role,
    });
    res.json({ user: store.toPublicUser(req.authUser!), wsToken });
  });

  app.post('/api/auth/change-credentials', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { currentPassword, newUsername, newEmail, newPassword } = req.body as {
      currentPassword?: string;
      newUsername?: string;
      newEmail?: string;
      newPassword?: string;
    };

    if (!currentPassword || !verifyPassword(String(currentPassword), user.passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }

    const patch: Partial<StoredUser> = {};

    if (typeof newUsername === 'string' && newUsername.trim() && newUsername.trim() !== user.username) {
      const cleanU = newUsername.trim();
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanU)) {
        res.status(400).json({ error: 'Username must be 3-24 characters (letters, numbers, underscores)' });
        return;
      }
      const existing = store.findUserByEmailOrUsername(cleanU);
      if (existing && existing.id !== user.id) {
        res.status(409).json({ error: 'This username is already taken' });
        return;
      }
      patch.username = cleanU;
    }

    if (typeof newEmail === 'string' && newEmail.trim() && newEmail.trim().toLowerCase() !== user.email) {
      const cleanE = newEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanE)) {
        res.status(400).json({ error: 'Enter a valid email address' });
        return;
      }
      const existing = store.findUserByEmailOrUsername(cleanE);
      if (existing && existing.id !== user.id) {
        res.status(409).json({ error: 'This email is already in use' });
        return;
      }
      patch.email = cleanE;
      patch.emailVerified = !store.getSettings().requireEmailVerification;
    }

    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 5) {
        res.status(400).json({ error: 'New password must be at least 5 characters' });
        return;
      }
      patch.passwordHash = hashPassword(newPassword);
      patch.mustChangePassword = false;
    }

    const updated = store.updateUser(user.id, patch)!;
    const existingBearer = extractBearerToken(req);
    const cookies = parseCookies(req.headers.cookie);
    const existingCookieToken = cookies[SESSION_COOKIE_NAME] || null;
    const activeOpaque =
      (existingBearer && existingBearer.startsWith('atlas_sess_') ? existingBearer : null) ||
      (existingCookieToken && existingCookieToken.startsWith('atlas_sess_') ? existingCookieToken : null);
    const token =
      activeOpaque ||
      signSessionToken({ userId: updated.id, sessionId: req.authSessionId, role: updated.role });
    res.json({ token, user: store.toPublicUser(updated) });
  });

  app.post('/api/auth/avatar', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { avatarUrl } = req.body as { avatarUrl?: string };
    if (typeof avatarUrl !== 'string') {
      res.status(400).json({ error: 'Invalid avatar payload' });
      return;
    }
    if (
      avatarUrl !== '' &&
      !/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(avatarUrl)
    ) {
      res.status(400).json({ error: 'Avatar must be a PNG, JPEG, or WebP image under 512 KB' });
      return;
    }
    if (avatarUrl.length > 750 * 1024) {
      res.status(400).json({ error: 'Avatar image exceeds 512 KB limit' });
      return;
    }
    const updated = store.updateUser(user.id, { avatarUrl })!;
    res.json({ user: store.toPublicUser(updated) });
  });

  app.post('/api/auth/2fa/setup', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const secret = generateTotpSecret();
    store.updateUser(user.id, { twoFactorPendingSecret: secret });
    const uri = buildTotpUri(user.email, store.getSettings().panelName, secret);
    res.json({ secret, otpauthUri: uri });
  });

  app.post('/api/auth/2fa/enable', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { code } = req.body as { code?: string };
    const secret = user.twoFactorPendingSecret || user.twoFactorSecret;
    if (!secret) {
      res.status(400).json({ error: 'Generate a 2FA setup secret first' });
      return;
    }
    if (!verifyTotpCode(secret, String(code || ''))) {
      res.status(400).json({ error: 'Invalid verification code' });
      return;
    }
    const updated = store.updateUser(user.id, {
      twoFactorEnabled: true,
      twoFactorSecret: secret,
      twoFactorPendingSecret: undefined,
    })!;
    res.json({ user: store.toPublicUser(updated) });
  });

  app.post('/api/auth/2fa/disable', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const { password } = req.body as { password?: string };
    if (!password || !verifyPassword(String(password), user.passwordHash)) {
      res.status(401).json({ error: 'Password verification required to disable 2FA' });
      return;
    }
    const updated = store.updateUser(user.id, {
      twoFactorEnabled: false,
      twoFactorSecret: undefined,
      twoFactorPendingSecret: undefined,
    })!;
    res.json({ user: store.toPublicUser(updated) });
  });

  app.get('/api/auth/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
    const list = store.getSessions(req.authUser!.id).map((s) => ({
      ...s,
      current: s.id === req.authSessionId,
    }));
    res.json({ sessions: list });
  });

  app.delete('/api/auth/sessions/:sessionId', requireAuth, (req: AuthenticatedRequest, res) => {
    const sid = String(req.params.sessionId || '');
    const owned = store.getSessions(req.authUser!.id).some((s) => s.id === sid);
    if (!owned) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    store.removeSession(sid);
    res.json({ ok: true });
  });

  app.get('/api/auth/tokens', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ tokens: store.getApiTokens(req.authUser!.id) });
  });

  app.post('/api/auth/tokens', requireAuth, (req: AuthenticatedRequest, res) => {
    const { name, permissions } = req.body as { name?: string; permissions?: string[] };
    const cleanName = String(name || '').trim().slice(0, 40) || 'API Token';
    const { rawToken, prefix, tokenHash } = generateApiToken();
    const record = {
      id: `tok_${crypto.randomBytes(4).toString('hex')}`,
      userId: req.authUser!.id,
      name: cleanName,
      prefix,
      tokenHash,
      permissions: Array.isArray(permissions) && permissions.length > 0 ? permissions : ['servers:*'],
      lastUsedAt: null,
      createdAt: new Date().toISOString(),
    };
    store.addApiToken(record);
    const { tokenHash: _omit, ...pub } = record;
    res.status(201).json({ token: rawToken, record: pub });
  });

  app.delete('/api/auth/tokens/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const ok = store.deleteApiToken(String(req.params.id || ''), req.authUser!.id);
    if (!ok) {
      res.status(404).json({ error: 'Token not found' });
      return;
    }
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Notifications, Announcements & Support Tickets (User)
  // ---------------------------------------------------------------------------
  app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ notifications: store.getNotifications(req.authUser!.id) });
  });

  app.post('/api/notifications/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const { notificationId } = req.body as { notificationId?: string };
    store.markNotificationRead(req.authUser!.id, notificationId);
    res.json({ ok: true, notifications: store.getNotifications(req.authUser!.id) });
  });

  app.get('/api/announcements', requireAuth, (req: AuthenticatedRequest, res) => {
    const ownsServer = store.getServersByOwner(req.authUser!.id).length > 0;
    res.json({ announcements: store.getAnnouncements(req.authUser!.id, ownsServer) });
  });

  app.get('/api/tickets', requireAuth, (req: AuthenticatedRequest, res) => {
    const u = req.authUser!;
    const canManage =
      isAdminRole(u.role) ||
      hasPermission(u.role, u.customRoleId, store.getRoles(), 'support.manage');
    const list =
      canManage && req.query.scope === 'all' ? store.getTickets() : store.getTickets(u.id);
    const sorted = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ tickets: sorted });
  });

  app.post('/api/tickets', requireAuth, (req: AuthenticatedRequest, res) => {
    const u = req.authUser!;
    const { subject, category, priority, message, attachments } = req.body as {
      subject?: string;
      category?: SupportTicket['category'];
      priority?: SupportTicket['priority'];
      message?: string;
      attachments?: string[];
    };
    const cleanSubject = String(subject || '').trim();
    const cleanMessage = String(message || '').trim();
    if (cleanSubject.length < 3 || cleanMessage.length < 5) {
      res.status(400).json({ error: 'Subject and message are required' });
      return;
    }
    const nowIso = new Date().toISOString();
    const ticket: SupportTicket = {
      id: `tkt_${crypto.randomBytes(4).toString('hex')}`,
      userId: u.id,
      username: u.username,
      subject: cleanSubject.slice(0, 100),
      category: category || 'technical',
      priority: priority || 'medium',
      status: 'open',
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: [
        {
          id: crypto.randomUUID(),
          authorId: u.id,
          authorName: u.username,
          authorRole: u.role,
          message: cleanMessage.slice(0, 4000),
          attachments: Array.isArray(attachments) ? attachments.slice(0, 5) : undefined,
          createdAt: nowIso,
        },
      ],
    };
    store.addTicket(ticket);
    for (const staffUser of store.getUsers().filter((x) => x.role !== 'user' && x.id !== u.id)) {
      runtime.emitUserNotification({
        userId: staffUser.id,
        type: 'ticket_reply',
        title: `New Support Ticket: ${ticket.subject}`,
        message: `${u.username} opened ticket ${ticket.id} (${ticket.priority} priority).`,
      });
    }
    runtime.broadcast({ type: 'support:update', userId: u.id, payload: ticket });
    runtime.broadcast({ type: 'node:update', payload: runtime.getAdminSnapshot() });
    res.status(201).json({ ticket });
  });

  app.post('/api/tickets/:id/reply', requireAuth, (req: AuthenticatedRequest, res) => {
    const u = req.authUser!;
    const ticket = store.getTicketById(String(req.params.id || ''));
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found' });
      return;
    }
    const isSupport =
      isAdminRole(u.role) ||
      hasPermission(u.role, u.customRoleId, store.getRoles(), 'support.manage');
    if (ticket.userId !== u.id && !isSupport) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const { message, attachments } = req.body as { message?: string; attachments?: string[] };
    const cleanMessage = String(message || '').trim();
    if (!cleanMessage) {
      res.status(400).json({ error: 'Reply message cannot be empty' });
      return;
    }
    const nowIso = new Date().toISOString();
    ticket.messages.push({
      id: crypto.randomUUID(),
      authorId: u.id,
      authorName: u.username,
      authorRole: u.role,
      message: cleanMessage.slice(0, 4000),
      attachments: Array.isArray(attachments) ? attachments.slice(0, 5) : undefined,
      createdAt: nowIso,
    });
    const nextStatus: SupportTicket['status'] = isSupport ? 'answered' : 'open';
    const updated = store.updateTicket(ticket.id, { status: nextStatus, updatedAt: nowIso, messages: ticket.messages })!;

    if (isSupport && ticket.userId !== u.id && ticket.userId !== 'public') {
      runtime.emitUserNotification({
        userId: ticket.userId,
        type: 'ticket_reply',
        title: `Support Reply: ${ticket.subject}`,
        message: `${u.username} replied to ticket ${ticket.id}.`,
      });
    } else if (!isSupport) {
      for (const staffUser of store.getUsers().filter((x) => x.role !== 'user' && x.id !== u.id)) {
        runtime.emitUserNotification({
          userId: staffUser.id,
          type: 'ticket_reply',
          title: `Ticket Reply: ${ticket.subject}`,
          message: `${u.username} replied to ticket ${ticket.id}.`,
        });
      }
    }
    runtime.broadcast({ type: 'support:update', userId: ticket.userId, payload: updated });
    runtime.broadcast({ type: 'node:update', payload: runtime.getAdminSnapshot() });
    res.json({ ticket: updated });
  });

  app.patch('/api/tickets/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const u = req.authUser!;
    const ticket = store.getTicketById(String(req.params.id || ''));
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found' });
      return;
    }
    const isSupport =
      isAdminRole(u.role) ||
      hasPermission(u.role, u.customRoleId, store.getRoles(), 'support.manage');
    if (ticket.userId !== u.id && !isSupport) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    const { status } = req.body as { status?: SupportTicket['status'] };
    if (!status || !['open', 'answered', 'closed'].includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    const updated = store.updateTicket(ticket.id, { status, updatedAt: new Date().toISOString() })!;
    runtime.broadcast({ type: 'support:update', userId: ticket.userId, payload: updated });
    runtime.broadcast({ type: 'node:update', payload: runtime.getAdminSnapshot() });
    res.json({ ticket: updated });
  });

  // ---------------------------------------------------------------------------
  // Server Lifecycle, Software, Console & Config Routes
  // ---------------------------------------------------------------------------
  app.get('/api/servers', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const canViewAll = hasPermission(user.role, user.customRoleId, store.getRoles(), 'servers.view_all');
    const list =
      req.query.scope === 'all' && canViewAll
        ? store.getServers().map((s) => runtime.enrichServer(s))
        : store.getServersByOwner(user.id).map((s) => runtime.enrichServer(s));

    res.json({
      servers: list,
      supportedVersions: getAllSupportedVersions(),
      softwareCatalog: store.getSoftwareCatalog(),
    });
  });

  function createServerRecord(opts: {
    owner: StoredUser;
    name: string;
    edition?: MinecraftEdition;
    software?: ServerSoftware;
    version?: string;
    nodeId?: string;
    ramLimitMb?: number;
    cpuCores?: number;
    diskLimitMb?: number;
    startupCommand?: string;
    envVars?: Record<string, string>;
    timeLimitPreset?: TimeLimitPreset;
    actor: string;
  }): ServerRecord {
    const settings = store.getSettings();
    const chosenSoftware: ServerSoftware = VALID_SOFTWARES.includes(opts.software as ServerSoftware)
      ? (opts.software as ServerSoftware)
      : 'Paper';
    const chosenEdition: MinecraftEdition =
      opts.edition === 'bedrock' || chosenSoftware === 'Bedrock' ? 'bedrock' : 'java';
    const catalogItem = store.getSoftwareCatalog().find((c) => c.software === chosenSoftware);
    const chosenVersion = String(opts.version || catalogItem?.latestVersion || '1.21.4');
    const ramLimitMb = opts.ramLimitMb || settings.defaultRamMb;
    const cpuCores = opts.cpuCores || settings.defaultCpuCores;
    const diskLimitMb = opts.diskLimitMb || settings.defaultDiskMb;
    const chosenPreset: TimeLimitPreset = isValidTimeLimitPreset(opts.timeLimitPreset)
      ? opts.timeLimitPreset
      : 'permanent';
    const expiresAt = computeExpiresAtFromPreset(chosenPreset);
    const timeLimitLabel = getTimeLimitLabel(chosenPreset);
    const id = `srv_${crypto.randomBytes(5).toString('hex')}`;
    const port = store.allocatePort();
    const playit = runtime.createInitialPlayitConfig(port);

    const newServer: ServerRecord = {
      id,
      ownerId: opts.owner.id,
      ownerUsername: opts.owner.username,
      nodeId: opts.nodeId || 'local-node',
      name: opts.name,
      edition: chosenEdition,
      software: chosenSoftware,
      version: chosenVersion,
      port,
      ramLimitMb,
      cpuCores,
      diskLimitMb,
      status: 'offline',
      suspended: false,
      onlinePlayers: 0,
      maxPlayers: 20,
      playerNames: [],
      knownPlayers: [],
      bannedPlayers: [],
      playerHistory: [],
      lastPlayerActivityAt: new Date().toISOString(),
      lastOfflineAt: new Date().toISOString(),
      hibernatedAt: null,
      scheduledDeletionAt: null,
      excludeFromInactivity: false,
      startedAt: null,
      crashCount: 0,
      lastCrashAt: null,
      jvmPreset: 'aikar',
      javaArgs: '',
      startupCommand:
        opts.startupCommand ||
        (chosenEdition === 'bedrock'
          ? './bedrock_server'
          : `java -Xms1024M -Xmx${Math.max(1024, ramLimitMb - 512)}M -jar server.jar nogui`),
      envVars: opts.envVars || { SERVER_EDITION: chosenEdition.toUpperCase(), EULA: 'TRUE' },
      autoRestartEnabled: true,
      autoBackupSchedule: 'off',
      backupRetentionCount: settings.backupRetentionDefault || 5,
      softwareHistory: [
        {
          id: crypto.randomUUID(),
          edition: chosenEdition,
          software: chosenSoftware,
          version: chosenVersion,
          buildNumber: catalogItem?.buildNumber || 'latest',
          actor: opts.actor,
          installedAt: new Date().toISOString(),
        },
      ],
      activityHistory: [
        {
          id: crypto.randomUUID(),
          action: 'Server Created',
          actor: opts.actor,
          details: `${chosenSoftware} ${chosenVersion} (${chosenEdition}) · Time Limit: ${timeLimitLabel}`,
          timestamp: new Date().toISOString(),
        },
      ],
      fileOperations: [],
      playit,
      expiresAt,
      timeLimitPreset: chosenPreset,
      timeLimitLabel,
      timeLimitExpiredNotified: false,
      createdAt: new Date().toISOString(),
    };

    provisionServerWorkspace(newServer);
    store.addServer(newServer);
    runtime.appendLog(
      newServer.id,
      'SYSTEM',
      settings.panelName,
      `Provisioned ${chosenSoftware} ${chosenVersion} (${chosenEdition}) on ${newServer.nodeId} (${ramLimitMb} MB RAM · ${cpuCores} vCore · ${diskLimitMb} MB Disk).`
    );
    runtime.emitUserNotification({
      userId: opts.owner.id,
      type: 'server_created',
      title: `Server Deployed: ${newServer.name}`,
      message: `${chosenSoftware} ${chosenVersion} is provisioned on port ${port}.`,
      serverId: newServer.id,
    });
    return newServer;
  }

  app.post('/api/servers', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const canCreate =
      isAdminRole(user.role) ||
      hasPermission(user.role, user.customRoleId, store.getRoles(), 'servers.create');
    if (!canCreate) {
      res.status(403).json({
        error: 'Only administrators can create and assign Minecraft servers.',
      });
      return;
    }

    const {
      name,
      ownerEmailOrId,
      edition,
      software,
      version,
      nodeId,
      ramLimitMb,
      cpuCores,
      diskLimitMb,
      startupCommand,
      envVars,
      timeLimitPreset,
    } = req.body as {
      name?: string;
      ownerEmailOrId?: string;
      edition?: MinecraftEdition;
      software?: ServerSoftware;
      version?: string;
      nodeId?: string;
      ramLimitMb?: number;
      cpuCores?: number;
      diskLimitMb?: number;
      startupCommand?: string;
      envVars?: Record<string, string>;
      timeLimitPreset?: TimeLimitPreset;
    };

    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 36) {
      res.status(400).json({ error: 'Server name must be between 2 and 36 characters' });
      return;
    }

    const owner =
      (ownerEmailOrId &&
        (store.findUserById(ownerEmailOrId) || store.findUserByEmailOrUsername(ownerEmailOrId))) ||
      user;

    const catalogItem = store.getSoftwareCatalog().find((c) => c.software === software);
    if (catalogItem && !catalogItem.approved) {
      res.status(403).json({ error: `${software} is currently disabled by administrator policy` });
      return;
    }

    const newServer = createServerRecord({
      owner,
      name: cleanName,
      edition,
      software,
      version,
      nodeId,
      ramLimitMb,
      cpuCores,
      diskLimitMb,
      startupCommand,
      envVars,
      timeLimitPreset,
      actor: user.username,
    });

    res.status(201).json({ server: runtime.enrichServer(newServer) });
  });

  app.delete('/api/servers/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const canDelete =
      isAdminRole(user.role) ||
      hasPermission(user.role, user.customRoleId, store.getRoles(), 'servers.delete');
    if (!canDelete) {
      res.status(403).json({ error: 'Only administrators can delete servers.' });
      return;
    }
    const server = store.getServerById(String(req.params.id || ''));
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    runtime.deleteServerCompletely(server.id, `Deleted by ${user.username}`);
    audit(req, 'server.delete', 'server', server.id, `Deleted "${server.name}"`);
    res.json({ deleted: true });
  });

  app.post('/api/servers/:id/power', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { action } = req.body as {
      action?: 'start' | 'stop' | 'restart' | 'wake' | 'force-stop' | 'kill';
    };

    try {
      let updated;
      if (action === 'start' || action === 'wake') {
        updated = runtime.startServer(server.id, action === 'wake' ? 'wake' : 'start', undefined, req.authUser!.username);
      } else if (action === 'stop') {
        updated = runtime.stopServer(server.id, false, false, req.authUser!.username);
      } else if (action === 'force-stop' || action === 'kill') {
        updated = runtime.stopServer(server.id, false, true, req.authUser!.username);
      } else if (action === 'restart') {
        updated = runtime.restartServer(server.id, req.authUser!.username);
      } else {
        res.status(400).json({ error: 'Invalid power action' });
        return;
      }
      res.json({ server: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/command', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { command } = req.body as { command?: string };
    try {
      runtime.sendCommand(server.id, String(command || ''));
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/software', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { edition, software, version, rollback } = req.body as {
      edition?: MinecraftEdition;
      software?: ServerSoftware;
      version?: string;
      rollback?: boolean;
    };
    const chosenSoftware = VALID_SOFTWARES.includes(software as ServerSoftware)
      ? (software as ServerSoftware)
      : server.software;
    const chosenEdition: MinecraftEdition =
      edition === 'bedrock' || chosenSoftware === 'Bedrock' ? 'bedrock' : 'java';
    const cat = store.getSoftwareCatalog().find((c) => c.software === chosenSoftware);
    if (cat && !cat.approved && !isAdminRole(req.authUser!.role)) {
      res.status(403).json({ error: `${chosenSoftware} is not currently approved` });
      return;
    }
    const chosenVersion = String(version || cat?.latestVersion || server.version).trim();
    try {
      const updated = runtime.switchServerSoftware(
        server.id,
        chosenEdition,
        chosenSoftware,
        chosenVersion,
        req.authUser!.username,
        Boolean(rollback)
      );
      res.json({ server: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/software/catalog', requireAuth, (_req, res) => {
    res.json({
      softwareCatalog: store.getSoftwareCatalog(),
      lastSyncedAt: runtime.getLastCatalogSyncAt(),
    });
  });

  app.post('/api/software/sync', requireAuth, async (_req, res) => {
    const softwareCatalog = await runtime.syncSoftwareCatalog();
    runtime.broadcast({ type: 'node:update', payload: runtime.getAdminSnapshot() });
    res.json({
      softwareCatalog,
      lastSyncedAt: runtime.getLastCatalogSyncAt(),
    });
  });

  app.put('/api/servers/:id/startup', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { javaArgs, startupCommand, envVars, jvmPreset, autoRestartEnabled } = req.body as {
      javaArgs?: string;
      startupCommand?: string;
      envVars?: Record<string, string>;
      jvmPreset?: JvmPreset;
      autoRestartEnabled?: boolean;
    };
    const patch: Partial<ServerRecord> = {};
    if (typeof javaArgs === 'string') patch.javaArgs = javaArgs.trim().slice(0, 512);
    if (typeof startupCommand === 'string' && startupCommand.trim()) {
      patch.startupCommand = startupCommand.trim().slice(0, 512);
    }
    if (envVars && typeof envVars === 'object') {
      const cleanEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(envVars)) {
        const ck = k.trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 40);
        if (ck) cleanEnv[ck] = String(v).slice(0, 200);
      }
      patch.envVars = cleanEnv;
    }
    if (jvmPreset && ['aikar', 'zgc', 'balanced'].includes(jvmPreset)) {
      patch.jvmPreset = jvmPreset;
    }
    if (typeof autoRestartEnabled === 'boolean') {
      patch.autoRestartEnabled = autoRestartEnabled;
    }
    const updated = store.updateServer(server.id, patch)!;
    runtime.recordServerActivity(server.id, 'Startup Config Updated', req.authUser!.username, 'Updated JVM/startup settings');
    res.json({ server: runtime.enrichServer(updated) });
  });

  // ---------------------------------------------------------------------------
  // Player Management Routes
  // ---------------------------------------------------------------------------
  app.get('/api/servers/:id/players', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({
      onlinePlayers: server.playerNames,
      knownPlayers: server.knownPlayers || [],
      whitelist: readWhitelist(server.id),
      ops: readOps(server.id),
      bannedPlayers: readBannedPlayers(server.id),
      playerHistory: server.playerHistory || [],
    });
  });

  app.post('/api/servers/:id/players/action', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { action, playerName, reason } = req.body as {
      action?: 'kick' | 'ban' | 'unban' | 'whitelist_add' | 'whitelist_remove' | 'op' | 'deop';
      playerName?: string;
      reason?: string;
    };
    const pName = String(playerName || '').trim();
    if (!pName) {
      res.status(400).json({ error: 'Player username is required' });
      return;
    }
    try {
      let updated;
      const actor = req.authUser!.username;
      if (action === 'kick') updated = runtime.kickPlayer(server.id, pName, reason, actor);
      else if (action === 'ban') updated = runtime.banPlayer(server.id, pName, reason, actor);
      else if (action === 'unban') updated = runtime.unbanPlayer(server.id, pName, actor);
      else if (action === 'whitelist_add') updated = runtime.setWhitelistPlayer(server.id, pName, true, actor);
      else if (action === 'whitelist_remove') updated = runtime.setWhitelistPlayer(server.id, pName, false, actor);
      else if (action === 'op') updated = runtime.setOpPlayer(server.id, pName, true, actor);
      else if (action === 'deop') updated = runtime.setOpPlayer(server.id, pName, false, actor);
      else {
        res.status(400).json({ error: 'Invalid player action' });
        return;
      }
      res.json({
        server: updated,
        onlinePlayers: updated.playerNames,
        knownPlayers: updated.knownPlayers,
        whitelist: readWhitelist(server.id),
        ops: readOps(server.id),
        bannedPlayers: readBannedPlayers(server.id),
        playerHistory: updated.playerHistory,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------------------------------------------------------------
  // World Management Routes
  // ---------------------------------------------------------------------------
  app.get('/api/servers/:id/worlds', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({ worlds: listWorlds(server.id) });
  });

  app.post('/api/servers/:id/worlds', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { action, worldName, targetName, dimension, seed } = req.body as {
      action?: 'create' | 'copy' | 'rename' | 'reset' | 'set_default';
      worldName?: string;
      targetName?: string;
      dimension?: 'overworld' | 'nether' | 'end' | 'custom';
      seed?: string;
    };
    try {
      const name = String(worldName || '').trim();
      if (!name) throw new Error('World name is required');
      if (action === 'create') createWorld(server, name, dimension || 'custom', seed || '');
      else if (action === 'copy') copyWorld(server, name, String(targetName || `${name}_copy`));
      else if (action === 'rename') renameWorld(server.id, name, String(targetName || ''));
      else if (action === 'reset') resetWorld(server, name);
      else if (action === 'set_default') setDefaultWorld(server, name);
      else throw new Error('Invalid world action');
      runtime.recordServerActivity(server.id, `World ${action}`, req.authUser!.username, name);
      res.json({ worlds: listWorlds(server.id), server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/servers/:id/worlds/:worldName', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      const worlds = deleteWorld(server.id, String(req.params.worldName || ''));
      runtime.recordServerActivity(server.id, 'World Deleted', req.authUser!.username, String(req.params.worldName));
      res.json({ worlds, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/servers/:id/worlds/:worldName/export', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      const { fileName, buffer } = exportWorldZip(server.id, String(req.params.worldName || ''));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/servers/:id/worlds/import',
    requireAuth,
    upload.single('file'),
    (req: AuthenticatedRequest, res) => {
      const server = getAuthorizedServer(req, res);
      if (!server) {
        cleanupUploadedFiles(req.file);
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'ZIP archive file is required' });
        return;
      }
      const worldName = String(req.body?.worldName || path.basename(file.originalname, '.zip') || 'imported_world');
      try {
        const worlds = importWorldZipFromFile(server, worldName, file.path);
        runtime.recordServerActivity(server.id, 'World Imported', req.authUser!.username, worldName);
        res.json({ worlds, server: runtime.enrichServer(server) });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      } finally {
        cleanupUploadedFiles(file);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // File Manager Routes (CRUD + Bulk + Copy/Move + ZIP Compress/Extract + History)
  // ---------------------------------------------------------------------------
  app.get('/api/servers/:id/files', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const relPath = String(req.query.path || '');
    try {
      const entries = listDirectory(server.id, relPath);
      const metrics = runtime.getServerMetrics(server);
      res.json({ entries, path: relPath, metrics, operations: server.fileOperations || [] });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/servers/:id/files/content', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const relPath = String(req.query.path || '');
    try {
      const file = readServerFile(server.id, relPath);
      res.json({ path: relPath, ...file });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/servers/:id/files/content', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { path: relPath, content } = req.body as { path?: string; content?: string };
    if (!relPath || typeof content !== 'string') {
      res.status(400).json({ error: 'File path and content are required' });
      return;
    }
    try {
      writeServerFile(server.id, relPath, content, server.diskLimitMb);
      runtime.recordFileOperation(server.id, 'edit', relPath, req.authUser!.username, 'Saved file changes');
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/servers/:id/files/download', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const relPath = String(req.query.path || '');
    try {
      const { fileName, buffer } = readServerBinaryFile(server.id, relPath);
      res.setHeader('Content-Type', fileName.endsWith('.zip') ? 'application/zip' : 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
      res.send(buffer);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/download-zip', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { paths } = req.body as { paths?: string[] };
    if (!Array.isArray(paths) || paths.length === 0) {
      res.status(400).json({ error: 'Select at least one file or folder' });
      return;
    }
    const tempZip = path.join(TMP_UPLOADS_DIR, `atlas-download-${crypto.randomBytes(12).toString('hex')}.zip`);
    try {
      const archive = createZipArchiveFile(server.id, paths, tempZip);
      const safeServerName = server.name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'server';
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(archive.sizeBytes));
      res.setHeader('Content-Disposition', `attachment; filename="${safeServerName}-selection.zip"`);
      const stream = fs.createReadStream(tempZip);
      stream.on('error', (err) => {
        if (!res.headersSent) res.status(500).json({ error: 'Failed to stream ZIP download' });
        else res.destroy(err);
      });
      stream.on('close', () => fs.promises.unlink(tempZip).catch(() => {}));
      res.on('close', () => {
        if (!stream.destroyed) stream.destroy();
        fs.promises.unlink(tempZip).catch(() => {});
      });
      stream.pipe(res);
    } catch (err) {
      fs.promises.unlink(tempZip).catch(() => {});
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/mkdir', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { path: relPath } = req.body as { path?: string };
    if (!relPath) {
      res.status(400).json({ error: 'Directory path is required' });
      return;
    }
    try {
      createServerDirectory(server.id, relPath);
      runtime.recordFileOperation(server.id, 'mkdir', relPath, req.authUser!.username, 'Created folder');
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/rename', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { oldPath, newPath } = req.body as { oldPath?: string; newPath?: string };
    if (!oldPath || !newPath) {
      res.status(400).json({ error: 'oldPath and newPath are required' });
      return;
    }
    try {
      renameServerEntry(server.id, oldPath, newPath);
      runtime.recordFileOperation(server.id, 'rename', oldPath, req.authUser!.username, 'Renamed entry', newPath);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/copy', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { sourcePath, targetPath } = req.body as { sourcePath?: string; targetPath?: string };
    if (!sourcePath || !targetPath) {
      res.status(400).json({ error: 'sourcePath and targetPath are required' });
      return;
    }
    try {
      copyServerEntry(server.id, sourcePath, targetPath, server.diskLimitMb);
      runtime.recordFileOperation(server.id, 'copy', sourcePath, req.authUser!.username, 'Copied entry', targetPath);
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/move', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { sourcePath, targetPath } = req.body as { sourcePath?: string; targetPath?: string };
    if (!sourcePath || !targetPath) {
      res.status(400).json({ error: 'sourcePath and targetPath are required' });
      return;
    }
    try {
      moveServerEntry(server.id, sourcePath, targetPath);
      runtime.recordFileOperation(server.id, 'move', sourcePath, req.authUser!.username, 'Moved entry', targetPath);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/bulk', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { action, paths, targetDir, archiveName } = req.body as {
      action?: 'delete' | 'copy' | 'move' | 'compress';
      paths?: string[];
      targetDir?: string;
      archiveName?: string;
    };
    if (!Array.isArray(paths) || paths.length === 0) {
      res.status(400).json({ error: 'Select one or more paths' });
      return;
    }
    try {
      if (action === 'delete') {
        const count = bulkDeleteEntries(server.id, paths);
        runtime.recordFileOperation(server.id, 'bulk_delete', paths[0], req.authUser!.username, `Deleted ${count} items`);
      } else if (action === 'copy') {
        const count = bulkCopyEntries(server.id, paths, String(targetDir || ''), server.diskLimitMb);
        runtime.recordFileOperation(server.id, 'bulk_copy', paths[0], req.authUser!.username, `Copied ${count} items`, targetDir);
      } else if (action === 'move') {
        const count = bulkMoveEntries(server.id, paths, String(targetDir || ''));
        runtime.recordFileOperation(server.id, 'bulk_move', paths[0], req.authUser!.username, `Moved ${count} items`, targetDir);
      } else if (action === 'compress') {
        const rawArchive = (archiveName || `archive-${Date.now()}.zip`).trim().replace(/\\/g, '/').replace(/^\/+/, '');
        const normalizedPosix = path.posix.normalize(rawArchive);
        const rawDir = path.posix.dirname(normalizedPosix);
        const rawBase = path.posix.basename(normalizedPosix);
        const sanitizedBase = (rawBase && rawBase !== '.' && rawBase !== '..' ? rawBase : `archive-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, '_');
        const zipFileName = sanitizedBase.toLowerCase().endsWith('.zip') ? sanitizedBase : `${sanitizedBase}.zip`;
        const effectiveDir = targetDir
          ? String(targetDir).trim().replace(/\\/g, '/').replace(/^\/+/, '')
          : rawDir !== '.' && rawDir !== '/'
            ? rawDir
            : '';
        const outPath = effectiveDir ? path.posix.join(effectiveDir, zipFileName) : zipFileName;
        const info = compressEntriesToZipFile(server.id, paths, outPath, server.diskLimitMb);
        runtime.recordFileOperation(
          server.id,
          'compress',
          outPath,
          req.authUser!.username,
          `Compressed ${paths.length} items (${info.sizeBytes} bytes)`
        );
      } else {
        res.status(400).json({ error: 'Invalid bulk file action' });
        return;
      }
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/files/extract', requireAuth, async (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { zipPath, destDir, deleteAfter } = req.body as {
      zipPath?: string;
      destDir?: string;
      deleteAfter?: boolean;
    };
    if (!zipPath) {
      res.status(400).json({ error: 'zipPath is required' });
      return;
    }
    try {
      const result = await extractZipToServerAsync(server.id, zipPath, String(destDir || ''), server.diskLimitMb);
      if (deleteAfter) {
        deleteServerEntry(server.id, zipPath);
      }
      runtime.recordFileOperation(
        server.id,
        'extract',
        zipPath,
        req.authUser!.username,
        `Unzipped ${result.filesExtracted} files (${result.totalBytes} bytes)${deleteAfter ? ' and removed archive' : ''}`,
        destDir || '/'
      );
      res.json({ ok: true, ...result, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/servers/:id/files', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const relPath = String(req.query.path || '');
    if (!relPath) {
      res.status(400).json({ error: 'File path is required' });
      return;
    }
    try {
      deleteServerEntry(server.id, relPath);
      runtime.recordFileOperation(server.id, 'delete', relPath, req.authUser!.username, 'Deleted file/folder');
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/servers/:id/files/upload',
    requireAuth,
    upload.array('files', 200),
    async (req: AuthenticatedRequest, res) => {
      const uploadedFiles = req.files as Express.Multer.File[] | undefined;
      const server = getAuthorizedServer(req, res);
      if (!server) {
        cleanupUploadedFiles(uploadedFiles);
        return;
      }

      const targetDir = String(req.body?.directory || '');
      const extractZip = String(req.body?.extract || '') === 'true';
      if (!uploadedFiles || uploadedFiles.length === 0) {
        res.status(400).json({ error: 'No files uploaded' });
        return;
      }

      try {
        const root = getServerRoot(server.id);
        const destDir = resolveConfinedPath(root, targetDir);
        fs.mkdirSync(destDir, { recursive: true });

        const incomingBytes = uploadedFiles.reduce((acc, f) => acc + f.size, 0);
        const currentBytes = calculateDirectoryBytes(root);
        const projectedMb = (currentBytes + incomingBytes) / (1024 * 1024);
        if (projectedMb > server.diskLimitMb) {
          res.status(400).json({
            error: `Upload exceeds your ${(server.diskLimitMb / 1024).toFixed(0)} GB (${server.diskLimitMb} MB) server storage quota`,
          });
          return;
        }

        const savedNames: string[] = [];
        for (const file of uploadedFiles) {
          if (extractZip && file.originalname.toLowerCase().endsWith('.zip')) {
            const ext = await extractUploadedZipFileAsync(server.id, file.path, targetDir, server.diskLimitMb);
            savedNames.push(`${file.originalname} (${ext.filesExtracted} extracted)`);
          } else {
            const safeName = path.basename(file.originalname).replace(/[/\\?%*:|"<>]/g, '_');
            const destFile = resolveConfinedPath(destDir, safeName);
            fs.copyFileSync(file.path, destFile);
            savedNames.push(safeName);
          }
        }

        runtime.appendLog(
          server.id,
          'SYSTEM',
          'FileManager',
          `Uploaded ${savedNames.length} file(s) to /${targetDir || ''}: ${savedNames.join(', ')}`
        );
        runtime.recordFileOperation(
          server.id,
          'upload',
          targetDir || '/',
          req.authUser!.username,
          `Uploaded: ${savedNames.join(', ')}`
        );
        runtime.emitUserNotification({
          userId: server.ownerId,
          type: 'file_upload',
          title: `Files Uploaded (${server.name})`,
          message: `Uploaded ${savedNames.join(', ')} to /${targetDir || ''}.`,
          serverId: server.id,
        });

        res.json({ ok: true, uploaded: savedNames, server: runtime.enrichServer(server) });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      } finally {
        cleanupUploadedFiles(uploadedFiles);
      }
    }
  );

  // Persistent Chunked File Upload Routes (resumable across refresh, fast parallel binary chunks)
  app.post('/api/servers/:id/files/upload/init', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { directory, relativePath, fileName, fileSize, extract, chunkSize } = req.body as {
      directory?: string;
      relativePath?: string;
      fileName?: string;
      fileSize?: number;
      extract?: boolean;
      chunkSize?: number;
    };
    const cleanName = String(fileName || '').trim();
    if (!cleanName || typeof fileSize !== 'number' || !Number.isFinite(fileSize) || fileSize < 0) {
      res.status(400).json({ error: 'Valid fileName and numeric fileSize are required' });
      return;
    }
    try {
      const meta = initUploadSession({
        server,
        userId: req.authUser!.id,
        directory: String(directory || ''),
        relativePath: typeof relativePath === 'string' ? relativePath : undefined,
        fileName: cleanName,
        fileSize,
        extract: Boolean(extract),
        chunkSize,
      });
      res.status(201).json({
        uploadId: meta.uploadId,
        chunkSize: meta.chunkSize,
        totalChunks: meta.totalChunks,
        uploadedChunks: meta.uploadedChunks,
        status: meta.status,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put(
    '/api/servers/:id/files/upload/:uploadId/chunk/:index',
    requireAuth,
    express.raw({ type: ['application/octet-stream', '*/*'], limit: '16mb' }),
    async (req: AuthenticatedRequest, res) => {
      const server = getAuthorizedServer(req, res);
      if (!server) return;
      const uploadId = String(req.params.uploadId || '');
      const index = Number(req.params.index);
      const meta = loadUploadMeta(uploadId);
      if (!meta) {
        res.status(404).json({ error: 'Upload session not found or expired' });
        return;
      }
      if (meta.serverId !== server.id) {
        res.status(403).json({ error: 'Upload session does not belong to this server' });
        return;
      }
      try {
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const updated = await saveUploadChunk(uploadId, index, buf);
        res.json({
          ok: true,
          uploadId: updated.uploadId,
          index,
          uploadedChunks: updated.uploadedChunks,
          status: updated.status,
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get('/api/servers/:id/files/upload/:uploadId/status', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const uploadId = String(req.params.uploadId || '');
    const meta = loadUploadMeta(uploadId);
    if (!meta) {
      res.status(404).json({ error: 'Upload session not found or expired' });
      return;
    }
    if (meta.serverId !== server.id) {
      res.status(403).json({ error: 'Upload session does not belong to this server' });
      return;
    }
    res.json({
      uploadId: meta.uploadId,
      status: meta.status,
      uploadedChunks: meta.uploadedChunks,
      totalChunks: meta.totalChunks,
      error: meta.error,
      filesExtracted: meta.filesExtracted,
      uploadedLabel: meta.uploadedLabel,
      server: meta.status === 'completed' ? runtime.enrichServer(server) : undefined,
    });
  });

  app.post('/api/servers/:id/files/upload/:uploadId/complete', requireAuth, async (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const uploadId = String(req.params.uploadId || '');
    const meta = loadUploadMeta(uploadId);
    if (!meta) {
      res.status(404).json({ error: 'Upload session not found or expired' });
      return;
    }
    if (meta.serverId !== server.id) {
      res.status(403).json({ error: 'Upload session does not belong to this server' });
      return;
    }
    try {
      const actor = req.authUser!.username;
      const updated = await assembleAndFinalizeUpload(uploadId, actor, ({ server: srv, uploadedLabel, destDir }) => {
        runtime.appendLog(
          srv.id,
          'SYSTEM',
          'FileManager',
          `Uploaded ${uploadedLabel} to /${destDir || ''}`
        );
        runtime.recordFileOperation(
          srv.id,
          'upload',
          destDir || '/',
          actor,
          `Uploaded: ${uploadedLabel}`
        );
        runtime.emitUserNotification({
          userId: srv.ownerId,
          type: 'file_upload',
          title: `File Uploaded (${srv.name})`,
          message: `Uploaded ${uploadedLabel} to /${destDir || ''}.`,
          serverId: srv.id,
        });
        runtime.broadcast({
          type: 'server:update',
          serverId: srv.id,
          payload: runtime.enrichServer(srv),
        });
      });
      res.json({
        uploadId: updated.uploadId,
        status: updated.status,
        uploadedChunks: updated.uploadedChunks,
        totalChunks: updated.totalChunks,
        error: updated.error,
        filesExtracted: updated.filesExtracted,
        uploadedLabel: updated.uploadedLabel,
        server: updated.status === 'completed' ? runtime.enrichServer(server) : undefined,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/servers/:id/files/upload/:uploadId', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const uploadId = String(req.params.uploadId || '');
    const meta = loadUploadMeta(uploadId);
    if (meta && meta.serverId !== server.id) {
      res.status(403).json({ error: 'Upload session does not belong to this server' });
      return;
    }
    cancelUploadSession(uploadId);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Server Properties, Plugins/Mods Marketplace, Optimizations & Backups
  // ---------------------------------------------------------------------------
  app.get('/api/servers/:id/properties', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({ properties: readServerPropertiesMap(server.id) });
  });

  app.put('/api/servers/:id/properties', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { properties } = req.body as { properties?: Record<string, string> };
    if (!properties || typeof properties !== 'object') {
      res.status(400).json({ error: 'Invalid properties payload' });
      return;
    }
    try {
      const saved = writeServerPropertiesMap(server, properties);
      const maxPlayers = Math.max(1, Math.min(500, Number(saved['max-players']) || 20));
      const updated = store.updateServer(server.id, { maxPlayers })!;
      runtime.appendLog(server.id, 'SYSTEM', 'Config', 'Updated server.properties on disk.');
      runtime.recordServerActivity(server.id, 'Properties Updated', req.authUser!.username, 'Saved server.properties');
      res.json({ properties: saved, server: runtime.enrichServer(updated) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/servers/:id/icon', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;

    const iconDataUrl = req.body?.iconDataUrl;
    if (iconDataUrl !== null && iconDataUrl !== '') {
      if (typeof iconDataUrl !== 'string' ||
          !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(iconDataUrl) ||
          iconDataUrl.length > 700000 ||
          Buffer.from(iconDataUrl.split(',')[1], 'base64').length > 512 * 1024) {
        res.status(400).json({ error: 'Invalid image. Use PNG, JPG, WEBP or GIF up to 512 KB.' });
        return;
      }
    }

    const updated = store.updateServer(server.id, {
      iconDataUrl: iconDataUrl || null,
    })!;
    runtime.recordServerActivity(
      server.id,
      'Server Icon Updated',
      req.authUser!.username,
      iconDataUrl ? 'Uploaded a custom server icon' : 'Removed custom server icon'
    );
    res.json({ server: runtime.enrichServer(updated) });
  });

  app.get('/api/servers/:id/plugins', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({
      items: listPluginsOrMods(server.id, server.software),
      folder: getPluginOrModFolder(server.software),
    });
  });

  app.post('/api/servers/:id/plugins/toggle', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { fileName } = req.body as { fileName?: string };
    try {
      const items = togglePluginOrMod(server.id, server.software, String(fileName || ''));
      runtime.recordServerActivity(server.id, 'Plugin/Mod Toggled', req.authUser!.username, String(fileName));
      res.json({ items });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/servers/:id/plugins/:fileName', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      const items = removePluginOrMod(server.id, server.software, String(req.params.fileName || ''));
      runtime.recordServerActivity(server.id, 'Plugin/Mod Removed', req.authUser!.username, String(req.params.fileName));
      res.json({ items, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/servers/:id/plugins/upload',
    requireAuth,
    upload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      const server = getAuthorizedServer(req, res);
      if (!server) {
        cleanupUploadedFiles(req.file);
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Upload a .jar or .zip modpack file' });
        return;
      }
      try {
        const folder = getPluginOrModFolder(server.software);
        if (file.originalname.toLowerCase().endsWith('.zip')) {
          const ext = await extractUploadedZipFileAsync(server.id, file.path, folder, server.diskLimitMb);
          runtime.recordServerActivity(
            server.id,
            'Modpack Installed',
            req.authUser!.username,
            `${file.originalname} (${ext.filesExtracted} files)`
          );
          res.json({
            ok: true,
            installedFile: file.originalname,
            items: listPluginsOrMods(server.id, server.software),
            server: runtime.enrichServer(server),
          });
          return;
        }
        const saved = writeDownloadedPackageFromFile(server, folder, file.originalname, file.path);
        runtime.recordServerActivity(server.id, 'Package Uploaded', req.authUser!.username, `${saved} -> /${folder}`);
        res.json({
          ok: true,
          installedFile: saved,
          items: listPluginsOrMods(server.id, server.software),
          server: runtime.enrichServer(server),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      } finally {
        cleanupUploadedFiles(file);
      }
    }
  );

  // Modrinth + Multi-Source Marketplace Proxy
  const MODRINTH_LOADERS = new Set([
    'paper',
    'purpur',
    'spigot',
    'bukkit',
    'folia',
    'forge',
    'fabric',
    'neoforge',
    'quilt',
    'velocity',
    'waterfall',
    'bungeecord',
  ]);

  app.get('/api/modrinth/search', requireAuth, async (req, res) => {
    const query = String(req.query.q || '').trim();
    const loader = String(req.query.loader || '').trim().toLowerCase();
    const version = String(req.query.version || '').trim();
    const projectType = String(req.query.projectType || '').trim().toLowerCase();
    const source = String(req.query.source || 'modrinth').trim().toLowerCase();
    const limit = Math.min(30, Math.max(6, Number(req.query.limit) || 18));

    const policy = store.getSettings().pluginPolicy;
    if (
      source !== 'modrinth' &&
      !policy.allowedSources.includes(source as 'hangar' | 'spigot' | 'curseforge')
    ) {
      res.status(403).json({ error: `Source "${source}" is blocked by platform policy` });
      return;
    }

    const facets: string[][] = [];
    if (projectType === 'plugin' || projectType === 'mod') {
      if (['paper', 'purpur', 'spigot', 'bukkit', 'folia'].includes(loader)) {
        facets.push(['project_type:plugin', 'project_type:mod']);
      } else {
        facets.push([`project_type:${projectType}`]);
      }
    } else {
      facets.push(['project_type:plugin', 'project_type:mod']);
    }
    if (loader && MODRINTH_LOADERS.has(loader)) {
      if (loader === 'purpur' || loader === 'folia') {
        facets.push(['categories:purpur', 'categories:paper', 'categories:spigot']);
      } else if (loader === 'paper') {
        facets.push(['categories:paper', 'categories:spigot', 'categories:bukkit']);
      } else {
        facets.push([`categories:${loader}`]);
      }
    }
    if (version && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(version)) {
      facets.push([`versions:${version}`]);
    }

    const params = new URLSearchParams({
      limit: String(limit),
      index: query ? 'relevance' : 'downloads',
      facets: JSON.stringify(facets),
    });
    if (query) {
      params.set('query', query);
    }

    try {
      const mrRes = await fetch(`https://api.modrinth.com/v2/search?${params.toString()}`, {
        headers: {
          'User-Agent': `${store.getSettings().panelName || 'ATLAS HOST'}/1.0 (minecraft-panel)`,
        },
      });
      if (!mrRes.ok) {
        res.status(502).json({ error: `Modrinth API returned HTTP ${mrRes.status}` });
        return;
      }
      const data = (await mrRes.json()) as {
        hits?: Array<{
          project_id: string;
          slug: string;
          title: string;
          description: string;
          author: string;
          icon_url: string | null;
          downloads: number;
          project_type: string;
          categories?: string[];
          display_categories?: string[];
          versions?: string[];
        }>;
      };
      const items = (data.hits || [])
        .filter((h) => !policy.blockedSlugs.includes(h.slug))
        .map((hit) => {
          const cats = [...(hit.display_categories || []), ...(hit.categories || [])];
          const loaders = Array.from(
            new Set(cats.map((c) => c.toLowerCase()).filter((c) => MODRINTH_LOADERS.has(c)))
          );
          return {
            projectId: hit.project_id,
            slug: hit.slug,
            title: hit.title,
            description: hit.description,
            author: hit.author,
            iconUrl: hit.icon_url || null,
            downloads: hit.downloads,
            projectType: hit.project_type,
            categories: hit.display_categories || hit.categories || [],
            loaders,
            versions: hit.versions || [],
            source: (source as 'modrinth' | 'hangar' | 'spigot' | 'curseforge') || 'modrinth',
          };
        });
      res.json({ items });
    } catch (err) {
      res.status(502).json({ error: `Failed to reach plugin catalog: ${(err as Error).message}` });
    }
  });

  app.get('/api/modrinth/project/:projectId/versions', requireAuth, async (req, res) => {
    const projectId = String(req.params.projectId || '').trim();
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(projectId)) {
      res.status(400).json({ error: 'Invalid project ID' });
      return;
    }
    const loader = String(req.query.loader || '').trim().toLowerCase();
    const version = String(req.query.version || '').trim();

    const params = new URLSearchParams();
    if (loader && MODRINTH_LOADERS.has(loader)) {
      const loaderList =
        loader === 'purpur' || loader === 'folia'
          ? ['purpur', 'paper', 'spigot', 'bukkit']
          : loader === 'paper'
            ? ['paper', 'spigot', 'bukkit']
            : [loader];
      params.set('loaders', JSON.stringify(loaderList));
    }
    if (version && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(version)) {
      params.set('game_versions', JSON.stringify([version]));
    }

    const qs = params.toString();
    const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version${qs ? `?${qs}` : ''}`;

    try {
      const mrRes = await fetch(url, {
        headers: {
          'User-Agent': `${store.getSettings().panelName || 'ATLAS HOST'}/1.0 (minecraft-panel)`,
        },
      });
      if (!mrRes.ok) {
        res.status(502).json({ error: `Modrinth versions API returned HTTP ${mrRes.status}` });
        return;
      }
      const raw = (await mrRes.json()) as Array<{
        id: string;
        name: string;
        version_number: string;
        version_type: string;
        loaders: string[];
        game_versions: string[];
        date_published: string;
        downloads: number;
        files: Array<{ filename: string; url: string; size: number; primary: boolean }>;
      }>;
      const versions = raw
        .filter((v) => v.files && v.files.some((f) => f.filename.toLowerCase().endsWith('.jar')))
        .slice(0, 25)
        .map((v) => ({
          id: v.id,
          name: v.name,
          versionNumber: v.version_number,
          versionType: v.version_type,
          loaders: v.loaders || [],
          gameVersions: v.game_versions || [],
          datePublished: v.date_published,
          downloads: v.downloads,
          files: v.files.map((f) => ({
            filename: f.filename,
            url: f.url,
            size: f.size,
            primary: f.primary,
          })),
        }));
      res.json({ versions });
    } catch (err) {
      res.status(502).json({ error: `Failed to fetch versions: ${(err as Error).message}` });
    }
  });

  app.post('/api/servers/:id/modrinth/install', requireAuth, async (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;

    const { projectId, projectTitle, loader, gameVersion, versionId } = req.body as {
      projectId?: string;
      projectTitle?: string;
      loader?: string;
      gameVersion?: string;
      versionId?: string;
    };

    const cleanProjectId = String(projectId || '').trim();
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cleanProjectId)) {
      res.status(400).json({ error: 'Invalid project ID' });
      return;
    }

    const policy = store.getSettings().pluginPolicy;
    if (policy.blockedSlugs.includes(cleanProjectId)) {
      res.status(403).json({ error: 'This package is blocked by platform policy' });
      return;
    }

    const chosenLoader = String(loader || server.software).trim().toLowerCase();
    const chosenMcVer = String(gameVersion || server.version).trim();

    try {
      const mrRes = await fetch(
        `https://api.modrinth.com/v2/project/${encodeURIComponent(cleanProjectId)}/version`,
        {
          headers: {
            'User-Agent': `${store.getSettings().panelName || 'ATLAS HOST'}/1.0 (minecraft-panel)`,
          },
        }
      );
      if (!mrRes.ok) {
        res.status(502).json({ error: `Modrinth versions lookup failed (HTTP ${mrRes.status})` });
        return;
      }

      const allVersions = (await mrRes.json()) as Array<{
        id: string;
        name: string;
        version_number: string;
        loaders: string[];
        game_versions: string[];
        files: Array<{ filename: string; url: string; size: number; primary: boolean }>;
      }>;

      const jarVersions = allVersions.filter((v) =>
        v.files?.some((f) => f.filename.toLowerCase().endsWith('.jar'))
      );
      if (jarVersions.length === 0) {
        res.status(404).json({ error: 'No .jar release files available on Modrinth for this project' });
        return;
      }

      const compatibleLoaderAliases =
        chosenLoader === 'purpur' || chosenLoader === 'folia'
          ? ['purpur', 'paper', 'spigot', 'bukkit']
          : chosenLoader === 'paper'
            ? ['paper', 'purpur', 'spigot', 'bukkit']
            : chosenLoader === 'spigot' || chosenLoader === 'bukkit'
              ? ['spigot', 'bukkit', 'paper']
              : chosenLoader === 'quilt'
                ? ['quilt', 'fabric']
                : [chosenLoader];

      const matchesLoader = (v: (typeof jarVersions)[number]) =>
        v.loaders?.some((l) => compatibleLoaderAliases.includes(l.toLowerCase()));
      const matchesGameVer = (v: (typeof jarVersions)[number]) =>
        !chosenMcVer || chosenMcVer === 'any' || v.game_versions?.includes(chosenMcVer);

      let chosenVersion = versionId ? jarVersions.find((v) => v.id === versionId) : undefined;
      if (!chosenVersion) {
        chosenVersion =
          jarVersions.find((v) => matchesLoader(v) && matchesGameVer(v)) ||
          jarVersions.find((v) => matchesLoader(v)) ||
          jarVersions.find((v) => matchesGameVer(v)) ||
          jarVersions[0];
      }

      const primaryFile =
        chosenVersion.files.find((f) => f.primary && f.filename.toLowerCase().endsWith('.jar')) ||
        chosenVersion.files.find((f) => f.filename.toLowerCase().endsWith('.jar'));
      if (!primaryFile) {
        res.status(404).json({ error: 'No downloadable .jar file found in selected version' });
        return;
      }

      const parsedUrl = new URL(primaryFile.url);
      if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname.endsWith('modrinth.com')) {
        res.status(400).json({ error: 'Untrusted download URL rejected' });
        return;
      }

      if (primaryFile.size > 96 * 1024 * 1024) {
        res.status(400).json({ error: 'File exceeds 96 MB safety limit' });
        return;
      }

      const fileRes = await fetch(primaryFile.url, {
        headers: {
          'User-Agent': `${store.getSettings().panelName || 'ATLAS HOST'}/1.0 (minecraft-panel)`,
        },
      });
      if (!fileRes.ok) {
        res.status(502).json({ error: `Failed to download .jar (HTTP ${fileRes.status})` });
        return;
      }

      const buf = Buffer.from(await fileRes.arrayBuffer());
      const modLoaders = ['forge', 'fabric', 'neoforge', 'quilt'];
      const targetFolder: 'mods' | 'plugins' = modLoaders.includes(chosenLoader)
        ? 'mods'
        : getPluginOrModFolder(server.software);

      const savedFileName = writeDownloadedPackageBuffer(server, targetFolder, primaryFile.filename, buf);

      runtime.appendLog(
        server.id,
        'SYSTEM',
        'Marketplace',
        `Installed ${projectTitle || cleanProjectId} (${savedFileName}) for ${chosenLoader} into /${targetFolder}`
      );
      runtime.recordServerActivity(
        server.id,
        'Package Installed',
        req.authUser!.username,
        `${savedFileName} (${chosenVersion.version_number})`
      );

      res.json({
        ok: true,
        installedFile: savedFileName,
        folder: targetFolder,
        versionNumber: chosenVersion.version_number,
        items: listPluginsOrMods(server.id, server.software),
        server: runtime.enrichServer(server),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/optimize', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { jvmPreset, antiLagTuning, autoRestartEnabled } = req.body as {
      jvmPreset?: JvmPreset;
      antiLagTuning?: boolean;
      autoRestartEnabled?: boolean;
    };

    const preset: JvmPreset =
      jvmPreset && ['aikar', 'zgc', 'balanced'].includes(jvmPreset) ? jvmPreset : server.jvmPreset;

    try {
      const result = applyOptimizationPreset(server, preset, Boolean(antiLagTuning));
      const updated = store.updateServer(server.id, {
        jvmPreset: preset,
        autoRestartEnabled:
          typeof autoRestartEnabled === 'boolean' ? autoRestartEnabled : server.autoRestartEnabled,
      })!;
      runtime.appendLog(
        server.id,
        'SYSTEM',
        'Optimizer',
        `Applied ${preset.toUpperCase()} JVM optimization (${result.updatedFiles.join(', ')})`
      );
      res.json({ ...result, server: runtime.enrichServer(updated) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Backups CRUD + ZIP Download/Upload + Verify + Rename + Schedule
  app.get('/api/servers/:id/backups', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    res.json({
      backups: listBackups(server.id),
      schedule: server.autoBackupSchedule,
      retentionCount: server.backupRetentionCount,
      storageLimitMb: Math.min(server.diskLimitMb, store.getSettings().backupStorageLimitMb || 4096),
    });
  });

  app.post('/api/servers/:id/backups', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { label, scope, selectedPaths } = req.body as {
      label?: string;
      scope?: 'full' | 'world' | 'selected';
      selectedPaths?: string[];
    };
    try {
      const backup = createBackup(server, {
        label: String(label || 'manual-snapshot'),
        scope: scope || 'full',
        selectedPaths,
      });
      runtime.appendLog(server.id, 'SYSTEM', 'Backup', `Created ZIP backup "${backup.fileName}" (${backup.sizeMb} MB)`);
      runtime.recordServerActivity(server.id, 'Backup Created', req.authUser!.username, backup.fileName);
      runtime.emitUserNotification({
        userId: server.ownerId,
        type: 'backup_completed',
        title: `Backup Ready (${server.name})`,
        message: `${backup.fileName} (${backup.sizeMb} MB) saved and SHA-256 verified.`,
        serverId: server.id,
      });
      res.status(201).json({ backup, backups: listBackups(server.id), server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/servers/:id/backups/schedule', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { autoBackupSchedule, backupRetentionCount } = req.body as {
      autoBackupSchedule?: ServerRecord['autoBackupSchedule'];
      backupRetentionCount?: number;
    };
    const patch: Partial<ServerRecord> = {};
    if (autoBackupSchedule && ['off', '6h', 'daily', 'weekly'].includes(autoBackupSchedule)) {
      patch.autoBackupSchedule = autoBackupSchedule;
    }
    if (typeof backupRetentionCount === 'number' && backupRetentionCount >= 1 && backupRetentionCount <= 30) {
      patch.backupRetentionCount = Math.round(backupRetentionCount);
    }
    const updated = store.updateServer(server.id, patch)!;
    res.json({ server: runtime.enrichServer(updated) });
  });

  app.get('/api/servers/:id/backups/:backupId/download', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      const src = getBackupDownloadSource(server.id, String(req.params.backupId || ''));
      res.setHeader('Content-Type', 'application/zip');
      if (typeof src.sizeBytes === 'number') {
        res.setHeader('Content-Length', String(src.sizeBytes));
      }
      res.setHeader('Content-Disposition', `attachment; filename="${src.fileName}"`);
      if (src.filePath) {
        const stream = fs.createReadStream(src.filePath);
        stream.on('error', (err) => {
          if (!res.headersSent) res.status(500).json({ error: 'Failed to stream backup ZIP' });
          else res.destroy(err);
        });
        res.on('close', () => {
          if (!stream.destroyed) stream.destroy();
        });
        stream.pipe(res);
      } else {
        res.send(src.buffer);
      }
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/servers/:id/backups/upload',
    requireAuth,
    upload.single('file'),
    (req: AuthenticatedRequest, res) => {
      const server = getAuthorizedServer(req, res);
      if (!server) {
        cleanupUploadedFiles(req.file);
        return;
      }
      const file = req.file;
      if (!file || !file.originalname.toLowerCase().endsWith('.zip')) {
        cleanupUploadedFiles(req.file);
        res.status(400).json({ error: 'Upload a valid .zip backup archive' });
        return;
      }
      try {
        const backup = saveUploadedBackupZipFromFile(server, file.originalname, file.path);
        res.status(201).json({ backup, backups: listBackups(server.id), server: runtime.enrichServer(server) });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      } finally {
        cleanupUploadedFiles(file);
      }
    }
  );

  app.post('/api/servers/:id/backups/:backupId/verify', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      const verification = verifyBackupIntegrity(server.id, String(req.params.backupId || ''));
      res.json({ verification, backups: listBackups(server.id) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/servers/:id/backups/:backupId', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { name } = req.body as { name?: string };
    try {
      const backup = renameBackup(server.id, String(req.params.backupId || ''), String(name || ''));
      res.json({ backup, backups: listBackups(server.id) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/backups/:backupId/restore', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      restoreBackup(server.id, String(req.params.backupId || ''));
      runtime.appendLog(server.id, 'SYSTEM', 'Backup', `Restored snapshot ${req.params.backupId}`);
      runtime.recordServerActivity(server.id, 'Backup Restored', req.authUser!.username, String(req.params.backupId));
      res.json({ ok: true, server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/servers/:id/backups/:backupId', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    try {
      deleteBackup(server.id, String(req.params.backupId || ''));
      res.json({ ok: true, backups: listBackups(server.id), server: runtime.enrichServer(server) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/servers/:id/tunnel', requireAuth, (req: AuthenticatedRequest, res) => {
    const server = getAuthorizedServer(req, res);
    if (!server) return;
    const { enabled, publicAddress, customIp, claimCode, protocol, tomlContent } = req.body as {
      enabled?: boolean;
      publicAddress?: string;
      customIp?: string;
      claimCode?: string;
      protocol?: 'tcp' | 'tcp+udp';
      tomlContent?: string;
    };
    try {
      const updated = runtime.updatePlayitTunnel(server.id, {
        enabled,
        publicAddress,
        customIp,
        claimCode,
        protocol,
        tomlContent,
      });
      res.json({ server: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // ---------------------------------------------------------------------------
  // Admin Panel, Nodes, Users, RBAC, Catalog, Email, Announcements & Settings
  // ---------------------------------------------------------------------------
  app.get('/api/admin/node', requireAuth, requireStaff, (_req, res) => {
    res.json(runtime.getAdminSnapshot());
  });

  app.get('/api/admin/users/search', requireAuth, requireStaff, (req, res) => {
    const q = String(req.query.q || req.query.email || '').trim().toLowerCase();
    const matches = store
      .getUsers()
      .filter((u) => !q || u.email.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
      .slice(0, 25)
      .map((u) => store.toPublicUser(u));
    res.json({ users: matches });
  });

  app.get('/api/admin/users/lookup', requireAuth, requireStaff, async (req, res) => {
    const emailQuery = String(req.query.email || '').trim().toLowerCase();
    if (!emailQuery) {
      res.status(400).json({ error: 'Please enter a registered user email address.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailQuery)) {
      res.status(400).json({ error: 'Please enter a valid email address (e.g. player@example.com).' });
      return;
    }
    let match = store.getUsers().find((u) => u.email.toLowerCase() === emailQuery);
    if (!match) {
      const pgUser = await findPostgresUserByEmail(emailQuery);
      if (pgUser) {
        match = store.findUserById(pgUser.id) || store.getUsers().find((u) => u.email.toLowerCase() === pgUser.email.toLowerCase());
        if (!match) {
          const validRole: UserRole = VALID_ROLES.includes(pgUser.role as UserRole)
            ? (pgUser.role as UserRole)
            : 'user';
          const hydrated: StoredUser = {
            id: pgUser.id,
            username: pgUser.username,
            email: pgUser.email.toLowerCase(),
            passwordHash: hashPassword(crypto.randomBytes(16).toString('hex')),
            role: validRole,
            registeredIp: pgUser.registeredIp || '127.0.0.1',
            emailVerified: Boolean(pgUser.emailVerified),
            suspended: Boolean(pgUser.suspended),
            twoFactorEnabled: Boolean(pgUser.twoFactorEnabled),
            lastLoginAt: null,
            serverLimit: pgUser.serverLimit ?? 1,
            createdAt: pgUser.createdAt ? new Date(pgUser.createdAt).toISOString() : new Date().toISOString(),
          };
          store.addUser(hydrated);
          match = hydrated;
        }
      }
    }
    if (!match) {
      res.status(404).json({
        error: `No registered account found for "${emailQuery}" in the database. The user must register first.`,
      });
      return;
    }
    const existingServerCount = store.getServersByOwner(match.id).length;
    res.json({
      user: store.toPublicUser(match),
      existingServerCount,
      lockedEmail: match.email,
    });
  });

  app.post('/api/admin/nodes', requireAuth, requirePermission('nodes.manage'), (req: AuthenticatedRequest, res) => {
    const { name, fqdn, daemonPort, location, totalCpuCores, totalRamMb, totalDiskMb } = req.body as {
      name?: string;
      fqdn?: string;
      daemonPort?: number;
      location?: string;
      totalCpuCores?: number;
      totalRamMb?: number;
      totalDiskMb?: number;
    };

    const cleanName = String(name || '').trim();
    const cleanFqdn = String(fqdn || '').trim();
    if (cleanName.length < 2 || cleanName.length > 40) {
      res.status(400).json({ error: 'Node name must be between 2 and 40 characters' });
      return;
    }
    if (cleanFqdn.length < 2 || cleanFqdn.length > 80) {
      res.status(400).json({ error: 'Node FQDN or host IP is required' });
      return;
    }

    const node = store.addNode({
      id: `node_${crypto.randomBytes(4).toString('hex')}`,
      name: cleanName,
      fqdn: cleanFqdn,
      daemonPort:
        typeof daemonPort === 'number' && daemonPort >= 1 && daemonPort <= 65535
          ? Math.round(daemonPort)
          : 8080,
      location: String(location || 'Remote Wings Node').trim().slice(0, 48),
      isBuiltin: false,
      maintenanceMode: false,
      totalCpuCores:
        typeof totalCpuCores === 'number' && totalCpuCores >= 1 && totalCpuCores <= 128
          ? Math.round(totalCpuCores)
          : 4,
      totalRamMb:
        typeof totalRamMb === 'number' && totalRamMb >= 1024 && totalRamMb <= 1048576
          ? Math.round(totalRamMb)
          : 16384,
      totalDiskMb:
        typeof totalDiskMb === 'number' && totalDiskMb >= 4096 && totalDiskMb <= 4194304
          ? Math.round(totalDiskMb)
          : 102400,
      createdAt: new Date().toISOString(),
    });
    audit(req, 'node.create', 'node', node.id, `Added node ${node.name} (${node.fqdn})`);
    res.status(201).json({ node, snapshot: runtime.getAdminSnapshot() });
  });

  app.patch('/api/admin/nodes/:id', requireAuth, requirePermission('nodes.manage'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    const { name, location, fqdn, maintenanceMode, totalCpuCores, totalRamMb, totalDiskMb } = req.body as {
      name?: string;
      location?: string;
      fqdn?: string;
      maintenanceMode?: boolean;
      totalCpuCores?: number;
      totalRamMb?: number;
      totalDiskMb?: number;
    };
    const patch: Record<string, unknown> = {};
    if (typeof name === 'string' && name.trim()) patch.name = name.trim().slice(0, 40);
    if (typeof location === 'string' && location.trim()) patch.location = location.trim().slice(0, 48);
    if (typeof fqdn === 'string' && fqdn.trim()) patch.fqdn = fqdn.trim().slice(0, 80);
    if (typeof maintenanceMode === 'boolean') patch.maintenanceMode = maintenanceMode;
    if (typeof totalCpuCores === 'number') patch.totalCpuCores = Math.round(totalCpuCores);
    if (typeof totalRamMb === 'number') patch.totalRamMb = Math.round(totalRamMb);
    if (typeof totalDiskMb === 'number') patch.totalDiskMb = Math.round(totalDiskMb);
    const updated = store.updateNode(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'Node not found' });
      return;
    }
    audit(req, 'node.update', 'node', id, `Updated node ${updated.name} (maintenance=${updated.maintenanceMode})`);
    res.json(runtime.getAdminSnapshot());
  });

  app.delete('/api/admin/nodes/:id', requireAuth, requirePermission('nodes.manage'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    if (id === 'local-node') {
      res.status(400).json({ error: 'Cannot delete the built-in local node' });
      return;
    }
    const deleted = store.deleteNode(id);
    if (!deleted) {
      res.status(404).json({ error: 'Node not found' });
      return;
    }
    audit(req, 'node.delete', 'node', id, 'Removed remote node');
    res.json(runtime.getAdminSnapshot());
  });

  // Admin Create & Assign Server (via Email or User ID)
  app.post('/api/admin/servers', requireAuth, requirePermission('servers.create'), (req: AuthenticatedRequest, res) => {
    const {
      name,
      ownerEmailOrId,
      lockedUserId,
      edition,
      software,
      version,
      nodeId,
      ramLimitMb,
      cpuCores,
      diskLimitMb,
      startupCommand,
      envVars,
      sendEmailDetails,
      timeLimitPreset,
    } = req.body as {
      name?: string;
      ownerEmailOrId?: string;
      lockedUserId?: string;
      edition?: MinecraftEdition;
      software?: ServerSoftware;
      version?: string;
      nodeId?: string;
      ramLimitMb?: number;
      cpuCores?: number;
      diskLimitMb?: number;
      startupCommand?: string;
      envVars?: Record<string, string>;
      sendEmailDetails?: boolean;
      timeLimitPreset?: TimeLimitPreset;
    };

    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 36) {
      res.status(400).json({ error: 'Server name must be between 2 and 36 characters' });
      return;
    }

    const cleanOwnerQuery = String(ownerEmailOrId || '').trim();
    if (!cleanOwnerQuery) {
      res.status(400).json({ error: 'Please validate and lock the recipient user\'s registered email first.' });
      return;
    }

    const owner =
      (lockedUserId ? store.findUserById(String(lockedUserId).trim()) : undefined) ||
      store.findUserById(cleanOwnerQuery) ||
      store.findUserByEmailOrUsername(cleanOwnerQuery);
    if (!owner) {
      res.status(404).json({
        error: `No registered user found for "${cleanOwnerQuery}". Validate a registered email first.`,
      });
      return;
    }
    if (lockedUserId && owner.id !== String(lockedUserId).trim()) {
      res.status(400).json({ error: 'Locked recipient account mismatch. Re-validate the target email.' });
      return;
    }

    // Overallocation prevention check against remote node limits (local built-in node supports up to 15 GB RAM & 100 GB Storage per server)
    const nodes = runtime.getAllNodesInfo();
    const targetNode = nodes.find((n) => n.id === (nodeId || 'local-node')) || nodes[0];
    if (targetNode.maintenanceMode) {
      res.status(400).json({ error: `Target node "${targetNode.name}" is in maintenance mode` });
      return;
    }
    const requestedRam = Number(ramLimitMb) || store.getSettings().defaultRamMb;
    if (requestedRam < 1024 || requestedRam > 15360) {
      res.status(400).json({ error: 'Server RAM allocation must be between 1 GB (1024 MB) and 15 GB (15360 MB).' });
      return;
    }
    const requestedDisk = Number(diskLimitMb) || store.getSettings().defaultDiskMb;
    if (requestedDisk < 2048 || requestedDisk > 102400) {
      res.status(400).json({ error: 'Server storage allocation must be between 2 GB and 100 GB (102400 MB).' });
      return;
    }
    if (!targetNode.isBuiltin && targetNode.allocatedRamMb + requestedRam > targetNode.totalRamMb * 1.5) {
      res.status(400).json({
        error: `Overallocation prevented: Node "${targetNode.name}" exceeds RAM allocation headroom.`,
      });
      return;
    }

    const server = createServerRecord({
      owner,
      name: cleanName,
      edition,
      software,
      version,
      nodeId: targetNode.id,
      ramLimitMb: requestedRam,
      cpuCores: Number(cpuCores) || store.getSettings().defaultCpuCores,
      diskLimitMb: requestedDisk,
      startupCommand,
      envVars,
      timeLimitPreset,
      actor: req.authUser!.username,
    });

    if (owner.id !== req.authUser!.id) {
      runtime.emitUserNotification({
        userId: owner.id,
        type: 'server_assigned',
        title: `New Server Assigned: ${server.name}`,
        message: `Admin ${req.authUser!.username} assigned "${server.name}" (${server.software} ${server.version}) to your account (${server.timeLimitLabel || 'Permanent'}).`,
        serverId: server.id,
      });
    }
    if (sendEmailDetails !== false) {
      runtime.sendSystemEmail({
        to: owner.email,
        subject: `Server Provisioned & Assigned: ${server.name}`,
        template: 'server_assigned',
        previewBody: `Server "${server.name}" (${server.software} ${server.version}) is ready on node ${targetNode.name}, Port ${server.port}, ${server.ramLimitMb} MB RAM, Time Limit: ${server.timeLimitLabel || 'Permanent'}.`,
      });
    }

    const enriched = runtime.enrichServer(server);
    const snapshot = runtime.getAdminSnapshot();
    runtime.broadcast({ type: 'server:update', serverId: server.id, payload: enriched });
    runtime.broadcast({ type: 'node:update', payload: snapshot });

    audit(req, 'server.create_assign', 'server', server.id, `Created "${server.name}" assigned to ${owner.email} (${server.timeLimitLabel || 'Permanent'})`);
    res.status(201).json({ server: enriched, snapshot });
  });

  app.post('/api/admin/servers/:id/time-limit', requireAuth, requirePermission('servers.create'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    const srv = store.getServerById(id);
    if (!srv) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const { timeLimitPreset, mode } = req.body as {
      timeLimitPreset?: TimeLimitPreset;
      mode?: 'add' | 'set';
    };
    if (!isValidTimeLimitPreset(timeLimitPreset)) {
      res.status(400).json({ error: 'Please select a valid time limit option.' });
      return;
    }

    const applyMode: 'add' | 'set' = mode === 'set' ? 'set' : 'add';
    const label = getTimeLimitLabel(timeLimitPreset);
    let nextExpiresAt: string | null = null;

    if (timeLimitPreset !== 'permanent') {
      const existingMs = srv.expiresAt ? new Date(srv.expiresAt).getTime() : NaN;
      const baseDate =
        applyMode === 'add' && Number.isFinite(existingMs) && existingMs > Date.now()
          ? new Date(existingMs)
          : new Date();
      nextExpiresAt = computeExpiresAtFromPreset(timeLimitPreset, baseDate);
    }

    const updated = store.updateServer(id, {
      expiresAt: nextExpiresAt,
      timeLimitPreset,
      timeLimitLabel: label,
      timeLimitExpiredNotified: false,
      scheduledDeletionAt: null,
    })!;

    const detail =
      timeLimitPreset === 'permanent'
        ? `Set to Permanent (no time limit)`
        : `${applyMode === 'add' ? 'Added' : 'Set'} ${label} (expires ${new Date(nextExpiresAt!).toLocaleString()})`;

    runtime.appendLog(id, 'SYSTEM', 'TimeLimit', `Administrator ${req.authUser!.username} updated time limit: ${detail}. All server data preserved.`);
    runtime.recordServerActivity(id, 'Time Limit Updated', req.authUser!.username, detail);
    runtime.emitUserNotification({
      userId: updated.ownerId,
      type: 'time_limit_extended',
      title: `Time Limit Updated: ${updated.name}`,
      message: `Administrator ${req.authUser!.username} updated your server time limit (${detail}).`,
      serverId: updated.id,
    });

    const enriched = runtime.enrichServer(updated);
    const snapshot = runtime.getAdminSnapshot();
    runtime.broadcast({ type: 'server:update', serverId: id, payload: enriched });
    runtime.broadcast({ type: 'node:update', payload: snapshot });
    audit(req, 'server.time_limit', 'server', id, `Updated time limit on "${updated.name}": ${detail}`);

    res.json({ server: enriched, snapshot });
  });

  app.post('/api/admin/servers/:id/power', requireAuth, requirePermission('servers.power'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    const { action } = req.body as { action?: 'start' | 'stop' | 'restart' | 'wake' | 'force-stop' | 'kill' };
    try {
      if (action === 'stop') runtime.stopServer(id, false, false, req.authUser!.username);
      else if (action === 'force-stop' || action === 'kill') runtime.stopServer(id, false, true, req.authUser!.username);
      else if (action === 'restart') runtime.restartServer(id, req.authUser!.username);
      else if (action === 'wake' || action === 'start') {
        runtime.startServer(id, action === 'wake' ? 'wake' : 'start', undefined, req.authUser!.username);
      } else {
        res.status(400).json({ error: 'Invalid admin power action' });
        return;
      }
      audit(req, `server.power.${action}`, 'server', id, `Executed ${action}`);
      res.json(runtime.getAdminSnapshot());
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/admin/servers/:id/quota', requireAuth, requirePermission('servers.create'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    const srv = store.getServerById(id);
    if (!srv) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const {
      ramLimitMb,
      cpuCores,
      diskLimitMb,
      name,
      nodeId,
      ownerEmailOrId,
      suspended,
      excludeFromInactivity,
      cancelScheduledDeletion,
    } = req.body as {
      ramLimitMb?: number;
      cpuCores?: number;
      diskLimitMb?: number;
      name?: string;
      nodeId?: string;
      ownerEmailOrId?: string;
      suspended?: boolean;
      excludeFromInactivity?: boolean;
      cancelScheduledDeletion?: boolean;
    };

    const patch: Partial<ServerRecord> = {};
    if (typeof ramLimitMb === 'number' && ramLimitMb >= 512 && ramLimitMb <= 65536) {
      patch.ramLimitMb = Math.round(ramLimitMb);
    }
    if (typeof cpuCores === 'number' && cpuCores >= 1 && cpuCores <= 32) {
      patch.cpuCores = Math.round(cpuCores);
    }
    if (typeof diskLimitMb === 'number' && diskLimitMb >= 1024 && diskLimitMb <= 262144) {
      patch.diskLimitMb = Math.round(diskLimitMb);
    }
    if (typeof name === 'string' && name.trim().length >= 2) {
      patch.name = name.trim().slice(0, 36);
    }
    if (typeof nodeId === 'string' && store.getNodes().some((n) => n.id === nodeId)) {
      patch.nodeId = nodeId;
      runtime.recordServerActivity(id, 'Node Migration', req.authUser!.username, `Migrated to node ${nodeId}`);
    }
    if (typeof ownerEmailOrId === 'string' && ownerEmailOrId.trim()) {
      const newOwner =
        store.findUserById(ownerEmailOrId.trim()) || store.findUserByEmailOrUsername(ownerEmailOrId.trim());
      if (!newOwner) {
        res.status(404).json({ error: 'Target owner account not found' });
        return;
      }
      patch.ownerId = newOwner.id;
      patch.ownerUsername = newOwner.username;
      runtime.emitUserNotification({
        userId: newOwner.id,
        type: 'server_assigned',
        title: `Server Ownership Transferred: ${srv.name}`,
        message: `You are now the owner of "${srv.name}".`,
        serverId: srv.id,
      });
    }
    if (typeof suspended === 'boolean') {
      patch.suspended = suspended;
      if (suspended) {
        if (srv.status === 'online' || srv.status === 'starting') {
          runtime.stopServer(id, false, false, req.authUser!.username);
        }
        patch.status = 'suspended';
      } else if (srv.status === 'suspended') {
        patch.status = 'offline';
        patch.scheduledDeletionAt = null;
      }
    }
    if (typeof excludeFromInactivity === 'boolean') {
      patch.excludeFromInactivity = excludeFromInactivity;
    }
    if (cancelScheduledDeletion) {
      patch.scheduledDeletionAt = null;
      patch.suspended = false;
      if (srv.status === 'suspended') patch.status = 'offline';
      patch.lastOfflineAt = new Date().toISOString();
    }

    const updated = store.updateServer(id, patch);
    if (updated) {
      runtime.broadcast({ type: 'server:update', serverId: id, payload: runtime.enrichServer(updated) });
    }
    const snapshot = runtime.getAdminSnapshot();
    runtime.broadcast({ type: 'node:update', payload: snapshot });
    audit(req, 'server.update_admin', 'server', id, `Updated quotas/assignment/status on ${srv.name}`);
    res.json(snapshot);
  });

  app.delete('/api/admin/servers/:id', requireAuth, requirePermission('servers.delete'), (req: AuthenticatedRequest, res) => {
    const id = String(req.params.id || '');
    const srv = store.getServerById(id);
    if (!srv) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    runtime.deleteServerCompletely(id, `Deleted by ${req.authUser!.username}`);
    audit(req, 'server.delete', 'server', id, `Deleted server "${srv.name}"`);
    res.json(runtime.getAdminSnapshot());
  });

  // Admin Users & Roles
  app.post('/api/admin/users', requireAuth, requirePermission('users.manage'), (req: AuthenticatedRequest, res) => {
    const { username, email, password, role, serverLimit } = req.body as {
      username?: string;
      email?: string;
      password?: string;
      role?: UserRole;
      serverLimit?: number;
    };
    const cleanU = String(username || '').trim();
    const cleanE = String(email || '').trim().toLowerCase();
    const cleanP = String(password || '');
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanU)) {
      res.status(400).json({ error: 'Username must be 3-24 characters' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanE)) {
      res.status(400).json({ error: 'Invalid email address' });
      return;
    }
    if (cleanP.length < 5) {
      res.status(400).json({ error: 'Password must be at least 5 characters' });
      return;
    }
    if (store.findUserByEmailOrUsername(cleanU) || store.findUserByEmailOrUsername(cleanE)) {
      res.status(409).json({ error: 'Username or email already exists' });
      return;
    }

    const chosenRole: UserRole = role && VALID_ROLES.includes(role) ? role : 'user';
    const user: StoredUser = {
      id: crypto.randomUUID(),
      username: cleanU,
      email: cleanE,
      passwordHash: hashPassword(cleanP),
      role: chosenRole,
      registeredIp: 'admin-created',
      emailVerified: true,
      suspended: false,
      twoFactorEnabled: false,
      lastLoginAt: null,
      serverLimit: typeof serverLimit === 'number' ? Math.max(0, serverLimit) : store.getSettings().defaultServerLimit || 1,
      mustChangePassword: false,
      createdAt: new Date().toISOString(),
    };
    store.addUser(user);
    audit(req, 'user.create', 'user', user.id, `Created user ${user.username} (${user.role})`);
    res.status(201).json(runtime.getAdminSnapshot());
  });

  app.patch('/api/admin/users/:id', requireAuth, requirePermission('users.manage'), (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '');
    const target = store.findUserById(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const { role, customRoleId, suspended, emailVerified, serverLimit, newPassword } = req.body as {
      role?: UserRole;
      customRoleId?: string;
      suspended?: boolean;
      emailVerified?: boolean;
      serverLimit?: number;
      newPassword?: string;
    };
    if (targetId === req.authUser?.id && role && !isAdminRole(role)) {
      res.status(400).json({ error: 'You cannot demote your own active admin session' });
      return;
    }
    const patch: Partial<StoredUser> = {};
    if (role && VALID_ROLES.includes(role)) patch.role = role;
    if (typeof customRoleId === 'string') patch.customRoleId = customRoleId || undefined;
    if (typeof suspended === 'boolean' && targetId !== req.authUser?.id) patch.suspended = suspended;
    if (typeof emailVerified === 'boolean') patch.emailVerified = emailVerified;
    if (typeof serverLimit === 'number' && serverLimit >= 0 && serverLimit <= 500) {
      patch.serverLimit = Math.round(serverLimit);
    }
    if (typeof newPassword === 'string' && newPassword.length >= 5) {
      patch.passwordHash = hashPassword(newPassword);
    }
    store.updateUser(targetId, patch);
    audit(req, 'user.update', 'user', targetId, `Updated user ${target.username}`);
    res.json(runtime.getAdminSnapshot());
  });

  app.patch('/api/admin/users/:id/role', requireAuth, requirePermission('users.manage'), (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '');
    const { role } = req.body as { role?: UserRole };
    if (targetId === req.authUser?.id && (!role || !isAdminRole(role))) {
      res.status(400).json({ error: 'You cannot demote your own active admin session' });
      return;
    }
    const target = store.findUserById(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const chosenRole: UserRole = role && VALID_ROLES.includes(role) ? role : 'user';
    store.updateUser(targetId, { role: chosenRole });
    audit(req, 'user.role', 'user', targetId, `Set role to ${chosenRole}`);
    res.json(runtime.getAdminSnapshot());
  });

  app.delete('/api/admin/users/:id', requireAuth, requirePermission('users.manage'), (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '');
    if (targetId === req.authUser?.id) {
      res.status(400).json({ error: 'You cannot delete your own active admin account' });
      return;
    }
    const target = store.findUserById(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    for (const srv of store.getServersByOwner(targetId)) {
      if (srv.status === 'online' || srv.status === 'starting') {
        runtime.stopServer(srv.id, false, false, req.authUser!.username);
      }
      deleteServerWorkspace(srv.id);
      store.deleteServer(srv.id);
    }
    store.deleteUser(targetId);
    audit(req, 'user.delete', 'user', targetId, `Deleted user ${target.username}`);
    res.json(runtime.getAdminSnapshot());
  });

  app.post('/api/admin/roles', requireAuth, requirePermission('settings.manage'), (req: AuthenticatedRequest, res) => {
    const role = req.body as Partial<RoleDefinition>;
    if (!role.id || !role.name || !Array.isArray(role.permissions)) {
      res.status(400).json({ error: 'Role id, name, and permissions array are required' });
      return;
    }
    const saved = store.upsertRole({
      id: role.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
      name: role.name.trim().slice(0, 40),
      description: String(role.description || '').slice(0, 140),
      permissions: role.permissions,
      isSystem: Boolean(role.isSystem),
    });
    audit(req, 'role.upsert', 'role', saved.id, `Updated role ${saved.name}`);
    res.json({ role: saved, snapshot: runtime.getAdminSnapshot() });
  });

  app.delete('/api/admin/roles/:id', requireAuth, requirePermission('settings.manage'), (req: AuthenticatedRequest, res) => {
    const ok = store.deleteRole(String(req.params.id || ''));
    if (!ok) {
      res.status(400).json({ error: 'System roles cannot be deleted' });
      return;
    }
    audit(req, 'role.delete', 'role', String(req.params.id), 'Deleted custom role');
    res.json(runtime.getAdminSnapshot());
  });

  app.delete('/api/admin/sessions/:sessionId', requireAuth, requirePermission('security.audit'), (req: AuthenticatedRequest, res) => {
    store.removeSession(String(req.params.sessionId || ''));
    audit(req, 'session.revoke', 'session', String(req.params.sessionId), 'Terminated user session');
    res.json(runtime.getAdminSnapshot());
  });

  // Catalog, Email, Announcements, CMS (FAQ/Docs), Settings & DB Recovery
  app.patch('/api/admin/catalog/:software', requireAuth, requirePermission('settings.manage'), (req: AuthenticatedRequest, res) => {
    const software = String(req.params.software || '') as ServerSoftware;
    const { approved, latestVersion, versions, buildNumber } = req.body as {
      approved?: boolean;
      latestVersion?: string;
      versions?: string[];
      buildNumber?: string;
    };
    const updated = store.updateSoftwareCatalogItem(software, {
      ...(typeof approved === 'boolean' ? { approved } : {}),
      ...(typeof latestVersion === 'string' && latestVersion.trim() ? { latestVersion: latestVersion.trim() } : {}),
      ...(Array.isArray(versions) && versions.length > 0 ? { versions } : {}),
      ...(typeof buildNumber === 'string' && buildNumber.trim() ? { buildNumber: buildNumber.trim() } : {}),
    });
    if (!updated) {
      res.status(404).json({ error: 'Software catalog item not found' });
      return;
    }
    audit(req, 'catalog.update', 'software', software, `Updated catalog for ${software}`);
    res.json(runtime.getAdminSnapshot());
  });

  app.post('/api/admin/smtp/test', requireAuth, requirePermission('settings.manage'), async (req: AuthenticatedRequest, res) => {
    const { to } = req.body as { to?: string };
    const recipient = String(to || req.authUser!.email || '').trim();
    const smtpCfg = store.getSettings().smtp;
    const rec = await runtime.sendSystemEmail({
      to: recipient,
      subject: 'SMTP Test Delivery',
      template: 'smtp_test',
      previewBody: `Dear ${req.authUser!.username},\n\nThis is a live SMTP verification message dispatched from ${store.getSettings().panelName} via ${smtpCfg.host || 'configured relay'}.\n\nIf you received this email in your inbox, outbound OTP and notification delivery is working properly.\n\nWith regards,\n${store.getSettings().panelName} Mail System`,
    });
    res.json({ emailLog: rec, snapshot: runtime.getAdminSnapshot() });
  });

  app.post('/api/admin/emails/:id/retry', requireAuth, requirePermission('settings.manage'), async (req, res) => {
    try {
      const rec = await runtime.retryEmailLog(String(req.params.id || ''));
      res.json({ emailLog: rec, snapshot: runtime.getAdminSnapshot() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/announcements', requireAuth, requirePermission('announcements.manage'), (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<AnnouncementItem>;
    if (!body.title || !body.message) {
      res.status(400).json({ error: 'Title and message are required' });
      return;
    }
    const item: AnnouncementItem = {
      id: body.id || `ann_${crypto.randomBytes(4).toString('hex')}`,
      title: body.title.trim().slice(0, 80),
      message: body.message.trim().slice(0, 1000),
      severity: body.severity || 'info',
      target: body.target || 'all',
      targetUserIds: body.targetUserIds,
      scheduledAt: body.scheduledAt,
      published: body.published !== false,
      bannerActive: Boolean(body.bannerActive),
      createdAt: body.createdAt || new Date().toISOString(),
      createdBy: req.authUser!.username,
    };
    store.upsertAnnouncement(item);
    runtime.broadcast({ type: 'announcement:update', payload: item });
    audit(req, 'announcement.upsert', 'announcement', item.id, item.title);
    res.json({ announcement: item, snapshot: runtime.getAdminSnapshot() });
  });

  app.delete('/api/admin/announcements/:id', requireAuth, requirePermission('announcements.manage'), (req: AuthenticatedRequest, res) => {
    store.deleteAnnouncement(String(req.params.id || ''));
    runtime.broadcast({ type: 'announcement:update', payload: null });
    audit(req, 'announcement.delete', 'announcement', String(req.params.id), 'Removed announcement');
    res.json(runtime.getAdminSnapshot());
  });

  app.post('/api/admin/faqs', requireAuth, requirePermission('support.manage'), (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<FaqItem>;
    if (!body.question || !body.answer) {
      res.status(400).json({ error: 'Question and answer are required' });
      return;
    }
    const item: FaqItem = {
      id: body.id || `faq_${crypto.randomBytes(4).toString('hex')}`,
      category: String(body.category || 'General').trim(),
      question: body.question.trim(),
      answer: body.answer.trim(),
      updatedAt: new Date().toISOString(),
    };
    store.upsertFaq(item);
    audit(req, 'cms.faq.upsert', 'faq', item.id, item.question);
    res.json({ faq: item, faqs: store.getFaqs() });
  });

  app.delete('/api/admin/faqs/:id', requireAuth, requirePermission('support.manage'), (req, res) => {
    store.deleteFaq(String(req.params.id || ''));
    res.json({ faqs: store.getFaqs() });
  });

  app.post('/api/admin/docs', requireAuth, requirePermission('support.manage'), (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<DocArticle>;
    if (!body.title || !body.content) {
      res.status(400).json({ error: 'Title and content are required' });
      return;
    }
    const item: DocArticle = {
      id: body.id || `doc_${crypto.randomBytes(4).toString('hex')}`,
      slug: (body.slug || body.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 48),
      title: body.title.trim(),
      category: String(body.category || 'Guide').trim(),
      summary: String(body.summary || body.content.slice(0, 120)).trim(),
      content: body.content.trim(),
      updatedAt: new Date().toISOString(),
    };
    store.upsertDoc(item);
    audit(req, 'cms.doc.upsert', 'doc', item.id, item.title);
    res.json({ doc: item, docs: store.getDocs() });
  });

  app.delete('/api/admin/docs/:id', requireAuth, requirePermission('support.manage'), (req, res) => {
    store.deleteDoc(String(req.params.id || ''));
    res.json({ docs: store.getDocs() });
  });

  app.put('/api/admin/settings', requireAuth, requirePermission('settings.manage'), (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const patch: Record<string, unknown> = {};

    if (typeof body.panelName === 'string' && body.panelName.trim().length >= 2) {
      patch.panelName = body.panelName.trim().slice(0, 32);
    }
    if (typeof body.panelLogo === 'string') {
      if (body.panelLogo === '') {
        patch.panelLogo = '';
      } else if (
        /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(body.panelLogo) &&
        body.panelLogo.length <= 2 * 1024 * 1024
      ) {
        patch.panelLogo = body.panelLogo;
      }
    }
    if (typeof body.faviconUrl === 'string') patch.faviconUrl = body.faviconUrl.slice(0, 256);
    if (typeof body.websiteDomain === 'string') patch.websiteDomain = body.websiteDomain.trim().slice(0, 120);
    if (typeof body.websiteDescription === 'string') patch.websiteDescription = body.websiteDescription.trim().slice(0, 240);
    if (typeof body.tagline === 'string' && body.tagline.trim().length >= 2) {
      patch.tagline = body.tagline.trim().slice(0, 100);
    }
    if (body.accentColor && VALID_ACCENTS.includes(body.accentColor as AccentColor)) {
      patch.accentColor = body.accentColor;
    }
    if (body.themeMode === 'dark' || body.themeMode === 'light') {
      patch.themeMode = body.themeMode;
    }
    if (typeof body.nodeName === 'string' && body.nodeName.trim().length >= 2) {
      patch.nodeName = body.nodeName.trim().slice(0, 32);
    }
    const numericBounds: Array<[string, number, number]> = [
      ['defaultRamMb', 512, 65536],
      ['defaultCpuCores', 1, 32],
      ['defaultDiskMb', 1024, 262144],
      ['defaultServerLimit', 1, 50],
      ['hibernationHours', 1, 72],
      ['hibernationDeleteHours', 1, 720],
      ['offlinePolicyDays', 1, 90],
      ['deletionGraceHours', 1, 720],
      ['backupStorageLimitMb', 256, 262144],
      ['backupRetentionDefault', 1, 50],
      ['maxUploadMb', 4, 102400],
      ['maxZipMb', 16, 102400],
      ['rateLimitPerMin', 30, 5000],
    ];
    for (const [key, min, max] of numericBounds) {
      const val = body[key];
      if (typeof val === 'number' && val >= min && val <= max) {
        patch[key] = Math.round(val);
      }
    }
    const booleanKeys = [
      'offlinePolicyEnabled',
      'autoFinalBackupBeforeDelete',
      'wakeOnJoinEnabled',
      'enforceIpLimit',
      'registrationEnabled',
      'requireEmailVerification',
      'maintenanceMode',
      'autoCrashRecovery',
      'autoUpdateCatalog',
    ];
    for (const key of booleanKeys) {
      if (typeof body[key] === 'boolean') {
        patch[key] = body[key];
      }
    }
    if (typeof body.maintenanceMessage === 'string') {
      patch.maintenanceMessage = body.maintenanceMessage.trim().slice(0, 240);
    }
    if (body.smtp && typeof body.smtp === 'object') {
      const s = body.smtp as Record<string, unknown>;
      if (s.clearPassword === true) {
        clearSmtpPassword();
      } else if (typeof s.password === 'string' && s.password.trim().length > 0) {
        saveSmtpPassword(s.password.trim());
      }
      const nextHost = String(s.host || '').trim();
      const nextPort = Number(s.port) || 587;
      const nextUsername = String(s.username || '').trim();
      const hasPass = hasStoredSmtpPassword();
      patch.smtp = {
        host: nextHost,
        port: nextPort,
        secure: Boolean(s.secure),
        username: nextUsername,
        senderEmail: String(s.senderEmail || 'noreply@atlashost.local').trim(),
        senderName: String(s.senderName || 'ATLAS HOST').trim(),
        hasPassword: hasPass,
        configured: Boolean(nextHost && (!nextUsername || hasPass)),
      };
    }
    if (body.pluginPolicy && typeof body.pluginPolicy === 'object') {
      patch.pluginPolicy = body.pluginPolicy;
    }

    const updated = store.updateSettings(patch);
    runtime.broadcast({ type: 'settings:update', payload: updated });
    audit(req, 'settings.update', 'settings', 'platform', 'Updated platform settings');
    res.json({ settings: updated, snapshot: runtime.getAdminSnapshot() });
  });

  app.get('/api/admin/database/export', requireAuth, requirePermission('settings.manage'), (req: AuthenticatedRequest, res) => {
    audit(req, 'database.export', 'database', 'atlashost', 'Exported database JSON backup');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="atlas-host-db-${Date.now()}.json"`);
    res.send(store.exportDatabaseJson());
  });

  app.post('/api/admin/database/import', requireAuth, requirePermission('settings.manage'), (req: AuthenticatedRequest, res) => {
    const { snapshotJson } = req.body as { snapshotJson?: string };
    try {
      store.importDatabaseJson(String(snapshotJson || ''));
      audit(req, 'database.import', 'database', 'atlashost', 'Restored database snapshot');
      runtime.broadcast({ type: 'settings:update', payload: store.getSettings() });
      res.json(runtime.getAdminSnapshot());
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/admin/reset-panel', requireAuth, requirePermission('settings.manage'), (req: AuthenticatedRequest, res) => {
    const { mode } = req.body as { mode?: 'servers' | 'everything' };
    const cleanMode: 'servers' | 'everything' = mode === 'everything' ? 'everything' : 'servers';
    runtime.resetPanel(cleanMode, req.authUser?.id);
    audit(req, 'panel.reset', 'platform', cleanMode, `Performed panel reset (${cleanMode})`);
    res.json(runtime.getAdminSnapshot());
  });

  // ---------------------------------------------------------------------------
  // Frontend Serving (Vite dev middleware or dist static build)
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    if (disableHmr) {
      app.get(['/@vite/client', '/bundledDevClient.mjs'], (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.requestTimeout = 0;
  httpServer.listen(PORT, '0.0.0.0', () => {
    const settings = store.getSettings();
    console.log(`${settings.panelName} listening on http://0.0.0.0:${PORT} (Node: ${settings.nodeName})`);
    store.hydrateFromPostgresOnce().catch((err) => {
      console.error('Deferred PostgreSQL hydration warning:', err);
    });
  });
}

startApplication().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
