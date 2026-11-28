import { eq, ilike, notInArray } from 'drizzle-orm';
import { db, isSqlConfigured } from './index.ts';
import {
  auditLogs,
  emailLogs,
  nodes,
  notifications,
  panelState,
  servers,
  tickets,
  users,
} from './schema.ts';
import type { DatabaseState, StoredUser } from '../../server/store.ts';
import type { ServerRecord, UserPublic } from '../../shared/types.ts';

export async function upsertPostgresUser(user: StoredUser | UserPublic, uid?: string): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    const resolvedUid = uid || (user as StoredUser & { uid?: string }).uid || `local:${user.id}`;
    await db
      .insert(users)
      .values({
        id: user.id,
        uid: resolvedUid,
        username: user.username,
        email: user.email,
        role: user.role,
        customRoleId: user.customRoleId ?? null,
        avatarUrl: user.avatarUrl ?? null,
        registeredIp: user.registeredIp || '127.0.0.1',
        emailVerified: Boolean(user.emailVerified),
        suspended: Boolean(user.suspended),
        twoFactorEnabled: Boolean(user.twoFactorEnabled),
        serverLimit: user.serverLimit ?? 1,
        lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt) : null,
      })
      .onConflictDoUpdate({
        target: users.id,
        set: {
          uid: resolvedUid,
          username: user.username,
          email: user.email,
          role: user.role,
          customRoleId: user.customRoleId ?? null,
          avatarUrl: user.avatarUrl ?? null,
          emailVerified: Boolean(user.emailVerified),
          suspended: Boolean(user.suspended),
          twoFactorEnabled: Boolean(user.twoFactorEnabled),
          serverLimit: user.serverLimit ?? 1,
          lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt) : null,
        },
      });
  } catch (error) {
    console.error('PostgreSQL user upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertPostgresServer(srv: ServerRecord): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    await db
      .insert(servers)
      .values({
        id: srv.id,
        ownerId: srv.ownerId,
        ownerUsername: srv.ownerUsername,
        nodeId: srv.nodeId,
        name: srv.name,
        edition: srv.edition,
        software: srv.software,
        version: srv.version,
        port: srv.port,
        ramLimitMb: srv.ramLimitMb,
        cpuCores: srv.cpuCores,
        diskLimitMb: srv.diskLimitMb,
        status: srv.status,
        suspended: Boolean(srv.suspended),
        excludeFromInactivity: Boolean(srv.excludeFromInactivity),
        scheduledDeletionAt: srv.scheduledDeletionAt ? new Date(srv.scheduledDeletionAt) : null,
        lastOfflineAt: srv.lastOfflineAt ? new Date(srv.lastOfflineAt) : null,
      })
      .onConflictDoUpdate({
        target: servers.id,
        set: {
          ownerId: srv.ownerId,
          ownerUsername: srv.ownerUsername,
          nodeId: srv.nodeId,
          name: srv.name,
          edition: srv.edition,
          software: srv.software,
          version: srv.version,
          port: srv.port,
          ramLimitMb: srv.ramLimitMb,
          cpuCores: srv.cpuCores,
          diskLimitMb: srv.diskLimitMb,
          status: srv.status,
          suspended: Boolean(srv.suspended),
          excludeFromInactivity: Boolean(srv.excludeFromInactivity),
          scheduledDeletionAt: srv.scheduledDeletionAt ? new Date(srv.scheduledDeletionAt) : null,
          lastOfflineAt: srv.lastOfflineAt ? new Date(srv.lastOfflineAt) : null,
        },
      });
  } catch (error) {
    console.error('PostgreSQL server upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deletePostgresServer(serverId: string): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    await db.delete(servers).where(eq(servers.id, serverId));
  } catch (error) {
    console.error('PostgreSQL server delete failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function loadDatabaseSnapshotFromPostgres(): Promise<Partial<DatabaseState> | null> {
  if (!isSqlConfigured()) return null;
  try {
    const rows = await db
      .select()
      .from(panelState)
      .where(eq(panelState.id, 'main'));
    if (rows.length === 0) return null;
    const data = rows[0].stateJson;
    if (data && typeof data === 'object') {
      return data as Partial<DatabaseState>;
    }
    return null;
  } catch (error) {
    console.error('PostgreSQL state load failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function syncDatabaseSnapshotToPostgres(state: DatabaseState): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    await db
      .insert(panelState)
      .values({
        id: 'main',
        stateJson: state,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: panelState.id,
        set: {
          stateJson: state,
          updatedAt: new Date(),
        },
      });

    for (const u of state.users) {
      await upsertPostgresUser(u);
    }

    for (const n of state.nodes) {
      await db
        .insert(nodes)
        .values({
          id: n.id,
          name: n.name,
          location: n.location,
          fqdn: n.fqdn ?? null,
          daemonPort: n.daemonPort ?? 8080,
          isBuiltin: Boolean(n.isBuiltin),
          maintenanceMode: Boolean(n.maintenanceMode),
          totalCpuCores: n.totalCpuCores ?? 4,
          totalRamMb: n.totalRamMb ?? 16384,
          totalDiskMb: n.totalDiskMb ?? 102400,
        })
        .onConflictDoUpdate({
          target: nodes.id,
          set: {
            name: n.name,
            location: n.location,
            fqdn: n.fqdn ?? null,
            daemonPort: n.daemonPort ?? 8080,
            maintenanceMode: Boolean(n.maintenanceMode),
            totalCpuCores: n.totalCpuCores ?? 4,
            totalRamMb: n.totalRamMb ?? 16384,
            totalDiskMb: n.totalDiskMb ?? 102400,
          },
        });
    }

    const userIds = new Set(state.users.map((u) => u.id));
    for (const srv of state.servers) {
      if (userIds.has(srv.ownerId)) {
        await upsertPostgresServer(srv);
      }
    }

    for (const notif of state.notifications.slice(0, 100)) {
      if (!userIds.has(notif.userId)) continue;
      await db
        .insert(notifications)
        .values({
          id: notif.id,
          userId: notif.userId,
          type: notif.type,
          title: notif.title,
          message: notif.message,
          read: Boolean(notif.read),
          serverId: notif.serverId ?? null,
        })
        .onConflictDoUpdate({
          target: notifications.id,
          set: { read: Boolean(notif.read) },
        });
    }

    for (const t of state.tickets.slice(0, 100)) {
      await db
        .insert(tickets)
        .values({
          id: t.id,
          userId: t.userId,
          username: t.username,
          subject: t.subject,
          category: t.category,
          priority: t.priority,
          status: t.status,
          messagesJson: t.messages,
        })
        .onConflictDoUpdate({
          target: tickets.id,
          set: {
            status: t.status,
            messagesJson: t.messages,
            updatedAt: new Date(),
          },
        });
    }

    for (const a of state.auditLogs.slice(0, 50)) {
      await db
        .insert(auditLogs)
        .values({
          id: a.id,
          actorId: a.actorId,
          actorUsername: a.actorUsername,
          actorRole: a.actorRole,
          action: a.action,
          targetType: a.targetType,
          targetId: a.targetId,
          details: a.details,
          ip: a.ip,
        })
        .onConflictDoNothing({ target: auditLogs.id });
    }

    for (const em of state.emailLogs.slice(0, 50)) {
      await db
        .insert(emailLogs)
        .values({
          id: em.id,
          recipient: em.to,
          subject: em.subject,
          template: em.template,
          status: em.status,
          error: em.error ?? null,
          previewBody: em.previewBody,
        })
        .onConflictDoUpdate({
          target: emailLogs.id,
          set: {
            status: em.status,
            error: em.error ?? null,
          },
        });
    }
    // Prune records deleted from active state in FK-safe order
    const activeUserIds = state.users.map((u) => u.id);
    const activeNodeIds = state.nodes.map((n) => n.id);
    const activeServerIds = state.servers.map((s) => s.id);
    const activeNotifIds = state.notifications.map((n) => n.id);

    if (activeNotifIds.length > 0) {
      await db.delete(notifications).where(notInArray(notifications.id, activeNotifIds));
    } else {
      await db.delete(notifications);
    }

    if (activeServerIds.length > 0) {
      await db.delete(servers).where(notInArray(servers.id, activeServerIds));
    } else {
      await db.delete(servers);
    }

    if (activeUserIds.length > 0) {
      await db.delete(users).where(notInArray(users.id, activeUserIds));
    }

    if (activeNodeIds.length > 0) {
      await db.delete(nodes).where(notInArray(nodes.id, activeNodeIds));
    }
  } catch (error) {
    console.error('PostgreSQL sync error:', error);
    throw new Error('Database persistence failed. Please try again later.', { cause: error });
  }
}

export async function findPostgresUsersCount(): Promise<number> {
  if (!isSqlConfigured()) return 0;
  try {
    const rows = await db.select({ id: users.id }).from(users);
    return rows.length;
  } catch (error) {
    console.error('PostgreSQL users count query failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findPostgresUserByEmail(email: string): Promise<{
  id: string;
  username: string;
  email: string;
  role: string;
  emailVerified: boolean;
  suspended: boolean;
  twoFactorEnabled: boolean;
  serverLimit: number;
  registeredIp: string;
  createdAt: Date;
} | null> {
  if (!isSqlConfigured()) return null;
  try {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        role: users.role,
        emailVerified: users.emailVerified,
        suspended: users.suspended,
        twoFactorEnabled: users.twoFactorEnabled,
        serverLimit: users.serverLimit,
        registeredIp: users.registeredIp,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(ilike(users.email, email.trim()))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('PostgreSQL user lookup by email failed:', error);
    return null;
  }
}
