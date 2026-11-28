import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').notNull(),
  email: text('email').notNull(),
  role: text('role').notNull().default('user'),
  customRoleId: text('custom_role_id'),
  avatarUrl: text('avatar_url'),
  registeredIp: text('registered_ip').notNull().default('127.0.0.1'),
  emailVerified: boolean('email_verified').notNull().default(false),
  suspended: boolean('suspended').notNull().default(false),
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  serverLimit: integer('server_limit').notNull().default(1),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const nodes = pgTable('nodes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  location: text('location').notNull(),
  fqdn: text('fqdn'),
  daemonPort: integer('daemon_port').default(8080),
  isBuiltin: boolean('is_builtin').notNull().default(false),
  maintenanceMode: boolean('maintenance_mode').notNull().default(false),
  totalCpuCores: integer('total_cpu_cores').notNull().default(4),
  totalRamMb: integer('total_ram_mb').notNull().default(16384),
  totalDiskMb: integer('total_disk_mb').notNull().default(102400),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const servers = pgTable('servers', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  ownerUsername: text('owner_username').notNull(),
  nodeId: text('node_id').notNull().default('local-node'),
  name: text('name').notNull(),
  edition: text('edition').notNull().default('java'),
  software: text('software').notNull().default('Paper'),
  version: text('version').notNull().default('1.21.4'),
  port: integer('port').notNull(),
  ramLimitMb: integer('ram_limit_mb').notNull(),
  cpuCores: integer('cpu_cores').notNull(),
  diskLimitMb: integer('disk_limit_mb').notNull(),
  status: text('status').notNull().default('offline'),
  suspended: boolean('suspended').notNull().default(false),
  excludeFromInactivity: boolean('exclude_from_inactivity').notNull().default(false),
  scheduledDeletionAt: timestamp('scheduled_deletion_at'),
  lastOfflineAt: timestamp('last_offline_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  read: boolean('read').notNull().default(false),
  serverId: text('server_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tickets = pgTable('tickets', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  username: text('username').notNull(),
  subject: text('subject').notNull(),
  category: text('category').notNull(),
  priority: text('priority').notNull(),
  status: text('status').notNull().default('open'),
  messagesJson: jsonb('messages_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  actorId: text('actor_id').notNull(),
  actorUsername: text('actor_username').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  details: text('details').notNull(),
  ip: text('ip').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const emailLogs = pgTable('email_logs', {
  id: text('id').primaryKey(),
  recipient: text('recipient').notNull(),
  subject: text('subject').notNull(),
  template: text('template').notNull(),
  status: text('status').notNull(),
  error: text('error'),
  previewBody: text('preview_body').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const panelState = pgTable('panel_state', {
  id: text('id').primaryKey(),
  stateJson: jsonb('state_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  servers: many(servers),
  notifications: many(notifications),
}));

export const serversRelations = relations(servers, ({ one }) => ({
  owner: one(users, {
    fields: [servers.ownerId],
    references: [users.id],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  recipient: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
}));
