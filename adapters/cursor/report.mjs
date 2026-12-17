#!/usr/bin/env node
/** BatonHook Cursor adapter report: delegates to the core report with the Cursor state dir. */
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLUGIN_SLUG, readBatonEnv } from '../../scripts/env.mjs';

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
process.env.BATON_HARNESS = 'cursor';
process.env.PRO_HARNESS = 'cursor';
const explicitStateDir = readBatonEnv('STATE_DIR', { legacy: ['ARGON_STATE_DIR'] });
if (!explicitStateDir && !process.env.PLUGIN_DATA) {
  const cursorStateDir = path.join(
    process.env.CURSOR_HOME || path.join(os.homedir(), '.cursor'),
    'plugin-data', PLUGIN_SLUG);
  process.env.BATON_STATE_DIR = cursorStateDir;
  process.env.PRO_STATE_DIR = cursorStateDir;
} else if (explicitStateDir) {
  process.env.BATON_STATE_DIR = explicitStateDir;
  process.env.PRO_STATE_DIR = explicitStateDir;
}
const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'report.mjs'), ...process.argv.slice(2)], {
  encoding: 'utf8', env: process.env, timeout: 30000, windowsHide: true,
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exitCode = result.status ?? 1;
