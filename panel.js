#!/usr/bin/env node
/**
 * AetherNode Panel Launcher
 * Start the full-stack Minecraft hosting panel & Local Node daemon via:
 *   node panel.js
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const port = process.env.PORT || '3000';
const mode = process.env.NODE_ENV === 'production' ? 'production' : 'development';
const tsxCli = path.join(__dirname, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const serverEntry = path.join(__dirname, 'server.ts');

if (!fs.existsSync(serverEntry)) {
  console.error('[AetherNode] Error: server.ts was not found in', __dirname);
  process.exit(1);
}

if (!fs.existsSync(tsxCli)) {
  console.error('[AetherNode] Dependencies are missing. Run "npm install" first.');
  process.exit(1);
}

console.log('');
console.log('  AetherNode Control Plane & Local Node Daemon');
console.log('  ────────────────────────────────────────────────────');
console.log(`  Host        : ${os.hostname()} (${os.platform()} ${os.arch()})`);
console.log(`  Environment : ${mode}`);
console.log(`  Panel URL   : http://localhost:${port}`);
console.log(`  Node Name   : local node (6 GB RAM · 2 vCore · 8 GB Disk/user)`);
console.log('  ────────────────────────────────────────────────────');
console.log('');

const child = spawn(process.execPath, [tsxCli, serverEntry], {
  cwd: __dirname,
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: port,
  },
});

const forwardSignal = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};

process.on('SIGINT', () => forwardSignal('SIGINT'));
process.on('SIGTERM', () => forwardSignal('SIGTERM'));

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
