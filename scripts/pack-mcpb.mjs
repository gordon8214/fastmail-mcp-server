#!/usr/bin/env node
// Build the fastmail-mcp MCP Bundle (.mcpb) for the Claude desktop app.
// Stages files into dist-mcpb/, installs production deps, prunes upstream
// cruft from node_modules/, and produces fastmail-mcp-<version>.mcpb.

import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stage = join(root, 'dist-mcpb');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = `fastmail-mcp-${version}.mcpb`;

const log = (msg) => console.log(`[pack-mcpb] ${msg}`);

log('cleaning dist-mcpb/');
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

log('staging build/, manifest.json, package.json');
cpSync(join(root, 'build'), join(stage, 'build'), { recursive: true });
cpSync(join(root, 'manifest.json'), join(stage, 'manifest.json'));
cpSync(join(root, 'package.json'), join(stage, 'package.json'));

log('installing production deps');
execSync('npm install --omit=dev --no-package-lock --loglevel=error', {
  cwd: stage,
  stdio: 'inherit',
});

log('pruning upstream test/source cruft from node_modules/');
const prunePatterns = [
  /\.test\.(?:js|d\.ts)$/,
  /[\\/]zod[\\/]src[\\/]/,
  /\.package-lock\.json$/,
];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const matched = prunePatterns.some((p) => p.test(path));
    if (matched) {
      rmSync(path, { recursive: true, force: true });
      continue;
    }
    if (entry.isDirectory()) walk(path);
  }
};
walk(join(stage, 'node_modules'));

log(`packing ${out}`);
execSync(`npx -y @anthropic-ai/mcpb@latest pack dist-mcpb ${out}`, {
  cwd: root,
  stdio: 'inherit',
});

log(`done: ${out}`);
