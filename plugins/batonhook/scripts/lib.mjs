#!/usr/bin/env node
/**
 * Shared helpers for BatonHook (v1.1.1) hooks.
 *
 * Design rules:
 *  - Hook reads fail safely. An explicit settings save must instead surface
 *    errors to the panel; never report a partial or failed save as successful.
 *  - Nothing here writes to stdout except `output()`; hooks must emit exactly
 *    one JSON object (a stray console.log corrupts the decision).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BRAND_NAME,
  PLUGIN_SLUG,
  LEGACY_PLUGIN_SLUG,
  GITHUB_REPO,
  GITHUB_REPO_GIT,
  GITHUB_LATEST_API,
  CODEX_MARKETPLACE_NAME,
  LEGACY_CODEX_MARKETPLACE_NAME,
  CODEX_PLUGIN_ID,
  LEGACY_CODEX_PLUGIN_ID,
  CODEX_BRIDGE_MARKER,
  LEGACY_CODEX_BRIDGE_MARKER,
  readBatonEnvMeta,
  readBatonEnv,
} from './env.mjs';

export {
  BRAND_NAME,
  PLUGIN_SLUG,
  LEGACY_PLUGIN_SLUG,
  GITHUB_REPO,
  GITHUB_REPO_GIT,
  GITHUB_LATEST_API,
  CODEX_MARKETPLACE_NAME,
  LEGACY_CODEX_MARKETPLACE_NAME,
  CODEX_PLUGIN_ID,
  LEGACY_CODEX_PLUGIN_ID,
  CODEX_BRIDGE_MARKER,
  LEGACY_CODEX_BRIDGE_MARKER,
  readBatonEnvMeta,
  readBatonEnv,
};

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_DIR = path.dirname(SCRIPTS_DIR);
const explicitStateDir = readBatonEnv('STATE_DIR', { legacy: ['ARGON_STATE_DIR'] });
const envHarness = readBatonEnv('HARNESS');
const AGY_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', PLUGIN_SLUG);
const LEGACY_AGY_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', LEGACY_PLUGIN_SLUG);
const CODEX_DATA_DIR = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'plugin-data', PLUGIN_SLUG);
const LEGACY_CODEX_DATA_DIR = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'plugin-data', LEGACY_PLUGIN_SLUG);
const CURSOR_DATA_DIR = path.join(process.env.CURSOR_HOME || path.join(os.homedir(), '.cursor'), 'plugin-data', PLUGIN_SLUG);
const LEGACY_CURSOR_DATA_DIR = path.join(process.env.CURSOR_HOME || path.join(os.homedir(), '.cursor'), 'plugin-data', LEGACY_PLUGIN_SLUG);
export const STATE_DIR = explicitStateDir
  ? path.resolve(explicitStateDir)
  : process.env.PLUGIN_DATA ? path.resolve(process.env.PLUGIN_DATA)
  : envHarness === 'codex' ? CODEX_DATA_DIR
  : envHarness === 'cursor' ? CURSOR_DATA_DIR
  : path.join(PLUGIN_DIR, '.state');
// PLUGIN_DATA is not reliably shared with sidecars. This per-user AGY data
// location survives install replacement and works with a read-only plugin.
export const PANEL_SETTINGS_FILE = path.join(explicitStateDir ? STATE_DIR : AGY_DATA_DIR, 'worker-settings.json');
export const SUBAGENT_ROUTING_FILE = path.join(explicitStateDir ? STATE_DIR : AGY_DATA_DIR, 'subagent-routing.json');
export const SESSION_DIR = path.join(STATE_DIR, 'sessions');
export const LOG_FILE = path.join(STATE_DIR, 'decisions.jsonl');
export const SPAWN_FILE = path.join(STATE_DIR, 'last_spawn.json');
export const SPAWN_LOCK = path.join(STATE_DIR, 'last_spawn.lock');
const SPAWN_TTL_MS = 10 * 60 * 1000;
export const CAPABILITIES_FILE = path.join(STATE_DIR, 'capabilities.json');
const CAPABILITIES_LOCK = `${CAPABILITIES_FILE}.lock`;
export const BYPASS_TURN_FILE = path.join(STATE_DIR, 'bypass-turn.json');
export const BYPASS_TURN_TTL_MS = 30 * 60 * 1000;
export const METRICS_FILE = path.join(STATE_DIR, 'metrics.json');
export const RUNTIME_STATUS_FILE = path.join(STATE_DIR, 'runtime-status.json');
export const BUILD_LOCK_FILE = path.join(STATE_DIR, 'build.lock');
export const UPDATE_CHECK_FILE = path.join(STATE_DIR, 'update-check.json');
export const UPDATE_CHECK_TTL_MS = 4 * 60 * 60 * 1000;
export const UPDATE_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
export const PLUGIN_VERSION = (() => {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.json'), 'utf8'));
    return typeof manifest?.version === 'string' && manifest.version.trim() ? manifest.version.trim() : '0.0.0';
  } catch {
    return '0.0.0';
  }
})();

/* ------------------------------------------------------------------- locks */

/**
 * Cross-platform spinlock using exclusive file creation ('wx').
 * Reap old locks only when their owner has exited. Never steal a live lock.
 */
const ownedLocks = new Map();

export function defaultLockTimeoutMs() {
  const raw = String(readBatonEnv('LOCK_TIMEOUT_MS') || '').trim();
  const parsed = raw ? Number(raw) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 4000;
}

export function acquireLock(lockFile, timeoutMs = defaultLockTimeoutMs()) {
  const start = Date.now();
  const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));
  const spinWait = () => Atomics.wait(sleepBuffer, 0, 0, 12 + Math.floor(Math.random() * 13));
  while (Date.now() - start < timeoutMs) {
    try {
      const fd = fs.openSync(lockFile, 'wx');
      const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token }));
        ownedLocks.set(lockFile, token);
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const st = fs.statSync(lockFile);
          if (Date.now() - st.mtimeMs > 5000) {
            let liveOwner = false;
            try {
              const owner = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
              if (Number.isInteger(owner.pid) && owner.pid > 0) {
                try {
                  process.kill(owner.pid, 0);
                  liveOwner = true;
                } catch (error) {
                  liveOwner = error.code !== 'ESRCH';
                }
              }
            } catch {
              /* Legacy/empty abandoned locks can still be reaped. */
            }
            if (liveOwner) {
              spinWait();
              continue;
            }
            try {
              fs.unlinkSync(lockFile);
            } catch {
              /* ignore */
            }
            continue;
          }
        } catch {
          // lock file may have just been removed by another process
          continue;
        }
        spinWait();
      } else {
        try {
          fs.mkdirSync(path.dirname(lockFile), { recursive: true });
        } catch {
          /* ignore */
        }
        spinWait();
      }
    }
  }
  return false;
}

export function releaseLock(lockFile) {
  try {
    const token = ownedLocks.get(lockFile);
    if (token && JSON.parse(fs.readFileSync(lockFile, 'utf8')).token === token) {
      fs.unlinkSync(lockFile);
    }
  } catch {
    /* ignore */
  } finally {
    ownedLocks.delete(lockFile);
  }
}

/**
 * Safe atomic write with Windows EPERM retry and copy fallback.
 */
export function safeWriteFileSync(filePath, content) {
  let tmpFile;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    tmpFile = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmpFile, content, { encoding: 'utf8', mode: 0o600 });
    let renamed = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fs.renameSync(tmpFile, filePath);
        renamed = true;
        break;
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15);
      }
    }
    if (!renamed) {
      try {
        fs.copyFileSync(tmpFile, filePath);
      } finally {
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          /* ignore */
        }
      }
    }
    return true;
  } catch {
    try {
      fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
      return true;
    } catch (err) {
      try {
        process.stderr.write(`[${BRAND_NAME}] state write failed: ${filePath}: ${err && err.message}\n`);
      } catch {
        /* ignore */
      }
      return false;
    }
  } finally {
    if (tmpFile) { try { fs.unlinkSync(tmpFile); } catch {} }
  }
}

/* -------------------------------------------------------------- spawn pool */

function isRecentSpawn(spawn, now) {
  const age = now - Number(spawn?.ts);
  return Number.isFinite(age) && age >= 0 && age < SPAWN_TTL_MS;
}

export function markSubagentSpawn(parentConvId) {
  try {
    ensureStateDir();
    const locked = acquireLock(SPAWN_LOCK);
    if (!locked) return false;
    try {
      const now = Date.now();
      let pool = { pendingCount: 0, spawns: [] };
      if (fs.existsSync(SPAWN_FILE)) {
        try {
          const raw = fs.readFileSync(SPAWN_FILE, 'utf8');
          const data = JSON.parse(raw);
          if (Array.isArray(data && data.spawns)) {
            pool.spawns = data.spawns;
          } else if (data && data.parent && data.ts) {
            pool.spawns = [{ parent: String(data.parent), ts: Number(data.ts), claimedBy: null }];
          }
        } catch {
          /* ignore json parse */
        }
      }
      pool.spawns = pool.spawns.filter((spawn) => isRecentSpawn(spawn, now));
      pool.spawns.push({
        id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
        parent: String(parentConvId || ''),
        ts: now,
        claimedBy: null,
      });
      pool.pendingCount = pool.spawns.filter((s) => !s.claimedBy).length;
      return safeWriteFileSync(SPAWN_FILE, JSON.stringify(pool, null, 2));
    } finally {
      if (locked) releaseLock(SPAWN_LOCK);
    }
  } catch {
    /* ignore */
  }
}

export function checkAndClaimSubagent(convId, verifiedParentId) {
  if (!convId || convId === 'unknown' || convId === 'doctor-test' || convId.startsWith('doctor-') || Boolean(readBatonEnv('TEST', { legacy: ['ARGON_TEST'] }))) return null;
  // A recent spawn is not identity evidence: another main session may start too.
  if (!verifiedParentId || verifiedParentId === convId) return null;
  try {
    ensureStateDir();
    const locked = acquireLock(SPAWN_LOCK);
    if (!locked) return null;
    try {
      if (!fs.existsSync(SPAWN_FILE)) return null;
      const raw = fs.readFileSync(SPAWN_FILE, 'utf8');
      const pool = JSON.parse(raw);
      if (!pool || !Array.isArray(pool.spawns)) return null;

      const now = Date.now();
      pool.spawns = pool.spawns.filter((spawn) => isRecentSpawn(spawn, now));

      // 1. check if already claimed by this convId
      const existing = pool.spawns.find((s) => s.claimedBy === convId && s.parent === verifiedParentId);
      if (existing) {
        return { isSubAgent: true, parent: existing.parent };
      }

      // Claim only a spawn belonging to the explicitly identified parent.
      const unclaimed = pool.spawns.find((s) => !s.claimedBy && s.parent === verifiedParentId);
      if (unclaimed) {
        unclaimed.claimedBy = convId;
        pool.pendingCount = pool.spawns.filter((s) => !s.claimedBy).length;
        if (!safeWriteFileSync(SPAWN_FILE, JSON.stringify(pool, null, 2))) return null;
        return { isSubAgent: true, parent: unclaimed.parent };
      }

      pool.pendingCount = pool.spawns.filter((s) => !s.claimedBy).length;
      safeWriteFileSync(SPAWN_FILE, JSON.stringify(pool, null, 2));
      return null;
    } finally {
      if (locked) releaseLock(SPAWN_LOCK);
    }
  } catch {
    return null;
  }
}

// Recover a parent only after transcript/contract evidence establishes the role.
// Claim under the spawn lock so concurrent children do not reuse another child.
function recoverSubagentParent(convId) {
  if (!convId || convId === 'unknown') return '';
  try {
    ensureStateDir();
    if (!acquireLock(SPAWN_LOCK)) return '';
    try {
      const pool = JSON.parse(fs.readFileSync(SPAWN_FILE, 'utf8'));
      if (!Array.isArray(pool?.spawns)) {
        if (!pool?.parent || !pool.ts) return '';
        pool.spawns = [{ parent: pool.parent, ts: pool.ts, claimedBy: null }];
      }
      const now = Date.now();
      const recent = pool.spawns.filter((spawn) => {
        return typeof spawn?.parent === 'string' && spawn.parent && spawn.parent !== convId &&
          isRecentSpawn(spawn, now);
      }).sort((a, b) => Number(b.ts) - Number(a.ts));
      const pending = recent.filter((entry) => !entry.claimedBy);
      // Timing cannot distinguish simultaneous parent sessions.
      const spawn = recent.find((entry) => entry.claimedBy === convId) ||
        (new Set(pending.map((entry) => entry.parent)).size === 1 ? pending[0] : null);
      if (!spawn) return '';
      if (!spawn.claimedBy) {
        spawn.claimedBy = convId;
        pool.spawns = recent;
        pool.pendingCount = recent.filter((entry) => !entry.claimedBy).length;
        if (!safeWriteFileSync(SPAWN_FILE, JSON.stringify(pool, null, 2))) return '';
      }
      return spawn.parent;
    } finally {
      releaseLock(SPAWN_LOCK);
    }
  } catch {
    return '';
  }
}

const MODES = new Set(['off', 'shadow', 'enforce']);
const MAX_LOG_BYTES = 1024 * 1024;

let CTX = null;
let HARNESS = 'antigravity';

/* ---------------------------------------------------------- harness adapter */

/**
 * Adapter contract (v0.9.0 design §4.1). Every supported host is described
 * once, here, as data: how it is detected, how its raw tool names classify
 * into the canonical tool classes the core guards consume, which worker
 * model it falls back to, and its capability level (design §3). Core logic
 * (quotas, dispatch discipline, Audit, locks, circuit breakers) only ever
 * sees the normalized payload shape produced by the per-harness normalizers
 * registered in HARNESS_NORMALIZERS below — adding a platform means adding
 * one table entry plus one normalizer, never a new branch in a guard.
 *
 * Capability levels: L2 = lifecycle hooks can intercept/rewrite tool calls
 * (hard guard); L1 = hooks/events cover only part of the surface, the rest
 * is rules; L0 = rules/skills injection only (soft constraint, no guard).
 */
export const HARNESS_ADAPTERS = {
  antigravity: {
    id: 'antigravity',
    capabilityLevel: 'L2',
    workerFallback: 'flash',
    failClosedOnError: false,
    supportsSubagentIdentity: true,
    supportsSpawnPool: true,
    usesBrainArtifacts: true,
    proRequiresUserMarker: true,
    enforcesSubagentModelEnum: true,
    // Antigravity payloads already arrive in the canonical shape.
    toolClasses: {
      read: ['read_file', 'view_file', 'view_content_chunk'],
      write: ['write_file', 'write_to_file', 'edit_file', 'replace_file_content', 'multi_replace_file_content'],
      shell: ['run_command'],
      spawn: ['invoke_subagent'],
    },
  },
  claude: {
    id: 'claude',
    capabilityLevel: 'L2',
    workerFallback: 'haiku',
    failClosedOnError: false,
    supportsSubagentIdentity: true,
    supportsSpawnPool: false,
    usesBrainArtifacts: false,
    proRequiresUserMarker: false,
    enforcesSubagentModelEnum: false,
    toolClasses: {
      read: ['Read', 'read_file', 'view_file'],
      write: ['Write', 'Edit', 'MultiEdit', 'apply_patch', 'write_file', 'edit_file'],
      shell: ['Bash', 'shell', 'exec_command', 'run_command'],
      spawn: ['Task', 'Agent', 'spawn_agent', 'invoke_subagent'],
    },
  },
  codex: {
    id: 'codex',
    capabilityLevel: 'L2',
    workerFallback: 'gpt-5-mini',
    failClosedOnError: true,
    supportsSubagentIdentity: true,
    supportsSpawnPool: false,
    usesBrainArtifacts: false,
    proRequiresUserMarker: true,
    enforcesSubagentModelEnum: false,
    toolClasses: {
      read: ['Read', 'read_file', 'view_file'],
      write: ['Write', 'Edit', 'MultiEdit', 'apply_patch', 'write_file', 'edit_file'],
      shell: ['Bash', 'shell', 'exec_command', 'run_command'],
      spawn: ['Task', 'Agent', 'spawn_agent', 'invoke_subagent'],
    },
  },
  cursor: {
    id: 'cursor',
    // Probed in docs/cursor-capabilities.md: hooks hard-gate preToolUse,
    // beforeShellExecution, beforeReadFile and subagentStart, but lack
    // caller-role identity for cross-subagent mutex and contract injection,
    // so Cursor lands as L1 (design §4.3 hybrid).
    capabilityLevel: 'L1',
    workerFallback: 'flash',
    failClosedOnError: false,
    supportsSubagentIdentity: false,
    supportsSpawnPool: false,
    usesBrainArtifacts: false,
    proRequiresUserMarker: false,
    enforcesSubagentModelEnum: false,
    toolClasses: {
      read: ['read_file', 'Read', 'view_file'],
      write: [
        'edit_file', 'write_file', 'Edit', 'Write', 'MultiEdit', 'apply_patch',
        'StrReplace', 'SearchReplace', 'Delete', 'EditNotebook',
      ],
      shell: ['run_command', 'shell', 'Shell', 'Bash', 'exec_command', 'run_terminal_cmd'],
      spawn: ['invoke_subagent', 'Task', 'Agent'],
    },
  },
  copilot: {
    id: 'copilot',
    // Instructions/skills injection only; covered by the generic Skill pack
    // (design §4.4), no runtime adapter and no guard claims.
    capabilityLevel: 'L0',
    workerFallback: 'flash',
    failClosedOnError: false,
    supportsSubagentIdentity: false,
    supportsSpawnPool: false,
    usesBrainArtifacts: false,
    proRequiresUserMarker: false,
    enforcesSubagentModelEnum: false,
    toolClasses: { read: [], write: [], shell: [], spawn: [] },
  },
};

export function adapterFor(harness = HARNESS) {
  return HARNESS_ADAPTERS[harness] || HARNESS_ADAPTERS.antigravity;
}

/** Capability level + guard posture for a harness (design §3 / §4.1). */
export function adapterCapability(harness = HARNESS) {
  const adapter = adapterFor(harness);
  return {
    harness: adapter.id,
    level: adapter.capabilityLevel,
    hardGuard: adapter.capabilityLevel === 'L2',
    partialGuard: adapter.capabilityLevel === 'L1',
  };
}

export function detectHarness(rawPayload) {
  const envHarnessVal = readBatonEnv('HARNESS');
  if (envHarnessVal && Object.hasOwn(HARNESS_ADAPTERS, envHarnessVal)) return envHarnessVal;
  const raw = rawPayload && typeof rawPayload === 'object' ? rawPayload : null;
  if (!raw) return 'antigravity';
  // Cursor hook payloads carry cursor_version / generation_id / workspace_roots
  // and never the Claude/Codex session_id + tool_name pair.
  if (raw.cursor_version !== undefined || typeof raw.generation_id === 'string' ||
      Array.isArray(raw.workspace_roots)) {
    return 'cursor';
  }
  if (raw.hook_event_name || raw.session_id || raw.tool_name) {
    const model = String(raw.model || '');
    if (/claude|^(?:haiku|sonnet|opus)\b/i.test(model)) return 'claude';
    if (/gpt|codex|^o\d\b/i.test(model) || 'turn_id' in raw ||
        /^(?:spawn_agent|exec_command|shell)$/.test(String(raw.tool_name || ''))) {
      return 'codex';
    }
    return 'claude';
  }
  return 'antigravity';
}

export function getHarness() {
  return HARNESS;
}

export function compareSemver(a, b) {
  const parse = (val) => {
    if (typeof val !== 'string') return null;
    const match = val.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  };
  const va = parse(a);
  const vb = parse(b);
  if (!va || !vb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (va[i] > vb[i]) return 1;
    if (va[i] < vb[i]) return -1;
  }
  return 0;
}

export function readUpdateNotice(payload = CTX, {
  currentVersion = PLUGIN_VERSION,
  checkFile = UPDATE_CHECK_FILE,
  spawnWorker = true,
  now = Date.now(),
} = {}) {
  try {
    if (readBatonEnv('NO_UPDATE_CHECK') === '1') return null;
    const convId = String(payload?.conversationId || payload?.session_id || '');
    if (readBatonEnv('TEST', { legacy: ['ARGON_TEST'] }) === '1' || /^doctor-/i.test(convId)) {
      return null;
    }
    const harness = payload?._harness || (payload && Object.keys(payload).length > 0 ? detectHarness(payload) : getHarness());
    if (harness !== 'antigravity') return null;
    if (capabilitySubagent(payload)) return null;

    let data = null;
    if (fs.existsSync(checkFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(checkFile, 'utf8'));
        if (parsed && typeof parsed === 'object') data = parsed;
      } catch {
        data = null;
      }
    }

    const checkedAt = Number(data?.checkedAt || 0);
    const lastAttemptAt = Number(data?.lastAttemptAt || 0);
    const expired = !checkedAt || now - checkedAt > UPDATE_CHECK_TTL_MS;
    const attemptCoolingDown = lastAttemptAt > 0 && now - lastAttemptAt < UPDATE_RETRY_COOLDOWN_MS;
    if (expired && !attemptCoolingDown) {
      fs.mkdirSync(path.dirname(checkFile), { recursive: true });
      const stamp = {
        ...(data || {}),
        lastAttemptAt: now,
        currentVersion,
      };
      safeWriteFileSync(checkFile, JSON.stringify(stamp, null, 2));
      const tmpRoot = path.resolve(os.tmpdir()).toLowerCase();
      const isTmpState = path.resolve(checkFile).toLowerCase().startsWith(tmpRoot);
      if (spawnWorker && readBatonEnv('UPDATE_SPAWN') !== '0' && (!isTmpState || readBatonEnv('ALLOW_UPDATE_WORKER') === '1')) {
        try {
          const child = spawn(process.execPath, [path.join(SCRIPTS_DIR, 'check-update-worker.mjs')], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: { ...process.env, BATON_STATE_DIR: path.dirname(checkFile), PRO_STATE_DIR: path.dirname(checkFile) },
          });
          child.unref();
        } catch {
          // Never block hook execution if background worker fails to spawn.
        }
      }
    }

    if (data && typeof data.latestVersion === 'string' && compareSemver(data.latestVersion, currentVersion) > 0) {
      const latestVersion = data.latestVersion.trim().replace(/^v/i, '');
      const releaseUrl = typeof data.releaseUrl === 'string' && data.releaseUrl.trim()
        ? data.releaseUrl.trim()
        : `${GITHUB_REPO}/releases/latest`;
      const assetUrl = typeof data.assetUrl === 'string' ? data.assetUrl.trim() : '';
      return {
        currentVersion: String(currentVersion).replace(/^v/i, ''),
        latestVersion,
        releaseUrl,
        assetUrl,
        updateCommand: `node "${path.join(PLUGIN_DIR, 'scripts', 'update.mjs')}"`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export const INVOCABLE_SUBAGENT_MODELS = new Set(['flash_lite', 'flash', 'pro', 'inherit']);
export const CUSTOM_MODEL_SLUG_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;
export const EXPERIMENTAL_MODEL_PRESETS = Object.freeze([
  'gemini-helium-high',
  'gemini-helium-medium',
  'gemini-4-hydrogen-high',
]);

export function isCustomSubagentModel(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower === 'auto' || INVOCABLE_SUBAGENT_MODELS.has(lower)) return false;
  return CUSTOM_MODEL_SLUG_RE.test(trimmed);
}

export function isValidSubagentModelValue(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return lower === 'auto' || INVOCABLE_SUBAGENT_MODELS.has(lower) || CUSTOM_MODEL_SLUG_RE.test(trimmed);
}

export function normalizeSubagentModelValue(value) {
  if (!isValidSubagentModelValue(value)) return '';
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'auto' || INVOCABLE_SUBAGENT_MODELS.has(lower)) return lower;
  return trimmed;
}

export function level1FallbackModel(role) {
  return String(role || '').trim().toLowerCase() === 'research' ? 'flash_lite' : 'flash';
}

const isPanelModel = (model) => model === 'auto' || INVOCABLE_SUBAGENT_MODELS.has(model);

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  // Unlike best-effort hook telemetry, settings must NEVER fall back to an
  // in-place copy/write. Readers see either the old or the complete new setting.
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n', 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, filePath);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* preserve the original error */ }
    throw error;
  }
}

function checkedPanelSettings(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Reflect.ownKeys(value).length !== 1 || !Object.hasOwn(value, 'model')) {
    throw new TypeError('Expected exactly one worker setting: model');
  }
  const { model } = value;
  if (!isPanelModel(model)) {
    throw new TypeError('Worker setting must be auto, flash_lite, flash, pro or inherit');
  }
  return { model };
}

export function readPanelSettings() {
  try {
    const file = resolveSettingsReadFile(PANEL_SETTINGS_FILE, 'worker-settings.json', 'antigravity');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Read legacy settings without rewriting them or picking between roles.
    if (saved && typeof saved === 'object' && Object.keys(saved).length === 2 &&
        Object.hasOwn(saved, 'research') && Object.hasOwn(saved, 'self')) {
      return { model: saved.research === saved.self && isPanelModel(saved.research) ? saved.research : 'auto' };
    }
    return checkedPanelSettings(saved);
  } catch { return { model: 'auto' }; }
}

export function writePanelSettings(value) {
  const settings = checkedPanelSettings(value);
  writeJsonAtomic(PANEL_SETTINGS_FILE, settings);
  return settings;
}

export function checkedSubagentRouting(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Reflect.ownKeys(value).length !== 2 ||
      !Object.hasOwn(value, 'researchModel') || !Object.hasOwn(value, 'workerModel')) {
    throw new TypeError('Expected exactly two subagent routing fields: researchModel and workerModel');
  }
  const researchModel = normalizeSubagentModelValue(value.researchModel);
  const workerModel = normalizeSubagentModelValue(value.workerModel);
  if (!researchModel || !workerModel) {
    throw new TypeError('Subagent routing model must be auto, flash_lite, flash, pro, inherit, or a valid model slug');
  }
  return { researchModel, workerModel };
}

export function readSubagentRouting() {
  try {
    const file = resolveSettingsReadFile(SUBAGENT_ROUTING_FILE, 'subagent-routing.json', 'antigravity');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return checkedSubagentRouting(saved);
  } catch {
    const legacy = readPanelSettings();
    const fallback = legacy.model !== 'auto' ? legacy.model : 'auto';
    return { researchModel: fallback, workerModel: fallback };
  }
}

export function writeSubagentRouting(value) {
  const routing = checkedSubagentRouting(value);
  writeJsonAtomic(SUBAGENT_ROUTING_FILE, routing);
  return routing;
}

function validAntigravitySubagentModel(value) {
  if (typeof value !== 'string') return '';
  const normalized = value.trim().toLowerCase();
  return INVOCABLE_SUBAGENT_MODELS.has(normalized) ? normalized : '';
}

function validAntigravityConfiguredModel(value) {
  if (typeof value !== 'string') return '';
  const normalized = normalizeSubagentModelValue(value);
  if (!normalized || normalized === 'auto') return '';
  return normalized;
}

function roleModelEnv(role, env = process.env) {
  return (role === 'research' ? readBatonEnv('RESEARCH_MODEL', { env }) : role === 'self' ? readBatonEnv('SELF_MODEL', { env }) : '') || '';
}

function agyEnvOverride(role, env = process.env) {
  return validAntigravityConfiguredModel(roleModelEnv(role, env)) ||
    validAntigravityConfiguredModel(readBatonEnv('WORKER_MODEL', { env })) ||
    null;
}

// Read-only role overrides. Neither the shared preference nor the
// lower-priority, capability-dependent Hydrogen fallback is an override.
export function panelModelOverrides(env = process.env) {
  return { research: agyEnvOverride('research', env), self: agyEnvOverride('self', env) };
}

export function economicAgyModel(payload) {
  // Hydrogen main sessions inherit; all other main sessions use Flash.
  return modelNames(payload).some((name) => /hydrogen/i.test(name)) ? 'inherit' : 'flash';
}

export function resolveAgySubagentTarget(role, payload = CTX, env = process.env) {
  const envOverride = agyEnvOverride(role, env);
  if (envOverride) {
    return { model: envOverride, isCustom: isCustomSubagentModel(envOverride), source: 'env' };
  }
  const routing = readSubagentRouting();
  const picked = role === 'research' ? routing.researchModel : routing.workerModel;
  if (picked && picked !== 'auto') {
    return { model: picked, isCustom: isCustomSubagentModel(picked), source: 'panel' };
  }
  const hydrogenId = readBatonEnv('HYDROGEN_ID', { env });
  const hydrogen = hydrogenId && readCapabilities(payload).hasHydrogen === true
    ? validAntigravitySubagentModel(hydrogenId)
    : '';
  if (hydrogen) {
    return { model: hydrogen, isCustom: false, source: 'hydrogen-id' };
  }
  return { model: economicAgyModel(payload), isCustom: false, source: 'auto' };
}

function configuredAgyModel(role, payload, env = process.env) {
  return resolveAgySubagentTarget(role, payload, env).model;
}

export function userAllowsAgyPro(payload) {
  // AGY supplies the original user turn; never use a task's Prompt or saved state.
  return typeof payload?.lastUserInput === 'string' && /\[(?:FORCE-BATON|FORCE-PRO|FORCE-ARGON)\]/i.test(payload.lastUserInput);
}

export function targetWorkerModel(harness = HARNESS, taskType = '', payload = CTX, env = process.env) {
  if (harness === 'antigravity') {
    const preferred = configuredAgyModel(taskType, payload, env);
    return preferred === 'pro' && !userAllowsAgyPro(payload) ? economicAgyModel(payload) : preferred;
  }
  const trimmedEnv = roleModelEnv(taskType, env).trim() || String(readBatonEnv('WORKER_MODEL', { env }) || '').trim();
  if (trimmedEnv) return trimmedEnv;
  // Per-platform worker fallback lives in the adapter contract table
  // (claude -> haiku, codex -> gpt-5-mini, everything else -> flash).
  return adapterFor(harness).workerFallback || 'flash';
}


/* --------------------------------------------------------- AGY capabilities */

const WORKER_MARKER_RE = /\[(?:BATON-WORKER|BATON-CONTRACT|FLASH-WORKER|PRO-CONTRACT|ARGON-CONTRACT)\]/;
const WORKER_PREFIX_RE = /^\s*\[(?:BATON-WORKER|BATON-CONTRACT|FLASH-WORKER|PRO-CONTRACT|ARGON-CONTRACT)\]/;
const WORKER_APPEND_RE = /\n\n\[(?:BATON-CONTRACT|PRO-CONTRACT|ARGON-CONTRACT)\]\s+(?:汇报仅限结构化摘要|【深度研报契约】|【并发调研契约】|完成后仅回复四列表格|保持紧凑回报)/;

export const HELIUM_MODEL_RE = /gemini[-\s]+(?:4[-\s]+)?helium\b/i;

export function isHeliumModel(value) {
  return typeof value === 'string' && HELIUM_MODEL_RE.test(value);
}

function modelNames(payload) {
  return [payload?.modelName, payload?.model].filter((name) => typeof name === 'string' && name.trim());
}

function hasGemini4Model(payload) {
  return modelNames(payload).some((name) => /neon|argon|carbon|hydrogen|orchestrator/i.test(name));
}

export function isLightMainModel(payload) {
  const names = modelNames(payload);
  return names.some((name) => isHeliumModel(name)) ||
    (names.some((name) => /flash/i.test(name)) && !hasGemini4Model(payload));
}

// Unlike isSubAgent(), this role check never persists identity. Capability
// readers are read-only even when called before the role guard has run.
function capabilitySubagent(payload) {
  const p = payload || {};
  if (p.parentConversationId || p.callerContext?.parentConversationId || p.is_subagent ||
      (p.agent_id && p.agent_id !== p.session_id)) return true;
  const verdict = (p._harness || detectHarness(p)) === 'antigravity' ? transcriptVerdict(p.transcriptPath) : null;
  if (verdict !== null) return verdict;
  const state = p.conversationId ? readSession(p.conversationId) : {};
  if (state.isSubAgent === true && state.subagentEvidence) return true;
  const input = String(p.lastUserInput || '');
  return WORKER_PREFIX_RE.test(input) ||
    WORKER_APPEND_RE.test(input) ||
    (input.includes('<SYSTEM_MESSAGE>') && (input.includes('[Message]') || input.includes('sender=')));
}

function capabilityStrategy(payload, capabilities) {
  if ((payload?._harness || detectHarness(payload)) === 'antigravity' &&
      modelNames(payload).some((name) => /hydrogen/i.test(name)) &&
      !capabilitySubagent(payload)) return 'hydrogen-main';
  if ((payload?._harness || detectHarness(payload)) === 'antigravity' &&
      isLightMainModel(payload) &&
      !capabilitySubagent(payload)) return 'flash-main-relaxed';
  return capabilities.hasHydrogen ? 'hydrogen-worker' : 'flash-fallback';
}

function cachedCapabilities() {
  try {
    const data = JSON.parse(fs.readFileSync(CAPABILITIES_FILE, 'utf8'));
    if (!data || typeof data !== 'object' || typeof data.hasHydrogen !== 'boolean') return null;
    return {
      ...data,
      hasNeon: data.hasNeon === true,
      hasArgon: data.hasArgon === true,
      hasCarbon: data.hasCarbon === true,
      hasFlash: data.hasFlash === true,
      availableModels: Array.isArray(data.availableModels)
        ? data.availableModels.filter((name) => typeof name === 'string').slice(0, 128) : [],
    };
  } catch { return null; }
}

function inferredCapabilities(payload) {
  const names = modelNames(payload);
  return {
    detectedAt: 0,
    agyPpid: process.ppid,
    hasHydrogen: hasGemini4Model(payload),
    hasNeon: names.some((name) => /neon/i.test(name)),
    hasArgon: names.some((name) => /argon|orchestrator/i.test(name)),
    hasCarbon: names.some((name) => /carbon/i.test(name)),
    hasFlash: true,
    availableModels: [...new Set(names)],
    cliProbeSucceeded: false,
    source: 'payload',
  };
}

/** Cheap, read-only routing: no command, cache write, or identity update. */
export function readCapabilities(payload = CTX) {
  const cached = cachedCapabilities();
  const capabilities = cached || inferredCapabilities(payload);
  // Payload inference cannot overrule an explicit CLI denial. A failed probe
  // may be upgraded when a later session provides Gemini 4 model evidence.
  if (cached?.cliProbeSucceeded === false && hasGemini4Model(payload)) capabilities.hasHydrogen = true;
  return { ...capabilities, strategy: capabilityStrategy(payload, capabilities) };
}

function reusableCapabilities(cached, now) {
  if (!cached || !Number.isFinite(cached.detectedAt)) return false;
  const age = now - cached.detectedAt;
  return age >= 0 && (age < 60 * 60 * 1000 ||
    (cached.agyPpid === process.ppid && age < 12 * 60 * 60 * 1000));
}

function parseAvailableModels(text) {
  const clean = String(text).replace(/\x1b\[[0-9;]*m/g, '');
  let rows;
  try {
    const data = JSON.parse(clean);
    rows = Array.isArray(data) ? data : data.models || data.availableModels;
    if (!Array.isArray(rows)) return [];
    return [...new Set(rows.filter((row) => typeof row === 'string' || (row &&
      row.available !== false && row.enabled !== false && row.accessible !== false && row.entitled !== false))
      .map((row) => typeof row === 'string' ? row : row.id || row.modelId || row.name || '')
      .filter((name) => typeof name === 'string' && name.trim()).map((name) => name.trim()))].slice(0, 128);
  } catch {
    return [...new Set(clean.split(/\r?\n/)
      .filter((line) => !/unavailable|not available|disabled|denied|no access|无权限|不可用|未授权/i.test(line))
      .flatMap((line) => line.match(/\b[a-z0-9][a-z0-9._:/-]*\b/gi) || [])
      .filter((name) => /neon|hydrogen|argon|carbon|orchestrator|flash/i.test(name)))].slice(0, 128);
  }
}

/** SessionStart-only probe, shared across AGY sessions with bounded caching. */
export function detectModelCapabilities(payload = CTX, force = false) {
  if ((payload?._harness || detectHarness(payload)) !== 'antigravity' || capabilitySubagent(payload)) {
    return readCapabilities(payload);
  }
  if (!force && reusableCapabilities(cachedCapabilities(), Date.now())) return readCapabilities(payload);
  ensureStateDir();
  const locked = acquireLock(CAPABILITIES_LOCK, 2500);
  if (!locked) return readCapabilities(payload);
  try {
    const cached = cachedCapabilities();
    if (!force && reusableCapabilities(cached, Date.now())) return readCapabilities(payload);
    let capabilities;
    const started = Date.now();
    const probeTimeoutMs = 5500;
    const options = { timeout: probeTimeoutMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, maxBuffer: 256 * 1024 };
    try {
      let text;
      try {
        text = process.platform === 'win32'
          ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'agy.cmd models'], options)
          : execFileSync('agy', ['models'], options);
      }
      catch (error) {
        if (process.platform !== 'win32' || error.code === 'ETIMEDOUT' || Date.now() - started >= probeTimeoutMs) throw error;
        // Windows cannot execute a .cmd shim directly through execFileSync.
        text = execFileSync('agy', ['models'],
          { ...options, timeout: Math.max(1, probeTimeoutMs - (Date.now() - started)) });
      }
      const models = parseAvailableModels(text);
      if (models.length === 0) throw new Error('No models parsed from agy output');
      capabilities = {
        hasHydrogen: models.some((name) => /hydrogen/i.test(name)),
        hasNeon: models.some((name) => /neon/i.test(name)),
        hasArgon: models.some((name) => /argon|orchestrator/i.test(name)),
        hasCarbon: models.some((name) => /carbon/i.test(name)),
        hasFlash: models.some((name) => /flash/i.test(name)),
        availableModels: models, cliProbeSucceeded: true, source: 'cli',
      };
    } catch {
      // Retain a previously successful ACL result when a later CLI is missing.
      capabilities = cached && cached.cliProbeSucceeded !== false
        ? { ...cached, source: 'cli-cache' } : inferredCapabilities(payload);
    }
    const result = { ...capabilities, detectedAt: Date.now(), agyPpid: process.ppid };
    result.strategy = capabilityStrategy(payload, result);
    safeWriteFileSync(CAPABILITIES_FILE, JSON.stringify(result, null, 2));
    return result;
  } finally { releaseLock(CAPABILITIES_LOCK); }
}

/* ------------------------------------------------------------ quota tiers */

/**
 * Task-scale quota tiers (design §5, numbers inherited verbatim from the
 * v1 §4.2 table). Implemented ONCE in the core layer: adapters only supply
 * signals (mentioned files, keywords, git state); every guard consumes
 * tierLimits(). M is exactly the v0.8.1 behaviour.
 */
export const DEFAULT_FANOUT_SAFETY_CAP = 10;
export const FANOUT_MIN = 1;
export const FANOUT_MAX = 16;
export const FANOUT_PANEL_CHOICES = ['auto', '5', '8', '10', '12', '16'];

export const TIER_ORDER = ['S', 'M', 'L', 'XL'];
export const TIER_TABLE = {
  S: { directRead: 2, directWrite: 1, benchmark: 1, fanout: DEFAULT_FANOUT_SAFETY_CAP, batches: 1, auditCap: 6 },
  M: { directRead: 3, directWrite: 2, benchmark: 2, fanout: DEFAULT_FANOUT_SAFETY_CAP, batches: 1, auditCap: 10 },
  L: { directRead: 5, directWrite: 3, benchmark: 2, fanout: DEFAULT_FANOUT_SAFETY_CAP, batches: 2, auditCap: 14 },
  XL: { directRead: 8, directWrite: 4, benchmark: 2, fanout: DEFAULT_FANOUT_SAFETY_CAP, batches: 3, auditCap: 20 },
};

const isAgyHarness = (harness) => !harness || harness === 'antigravity';
function legacySettingsDir(harness) {
  if (explicitStateDir) return '';
  if (isAgyHarness(harness)) return LEGACY_AGY_DATA_DIR;
  if (process.env.PLUGIN_DATA) return '';
  if (harness === 'codex') return LEGACY_CODEX_DATA_DIR;
  if (harness === 'cursor') return LEGACY_CURSOR_DATA_DIR;
  return '';
}

function resolveSettingsReadFile(primaryFile, filename, harness) {
  if (fs.existsSync(primaryFile)) return primaryFile;
  const legacyDir = legacySettingsDir(harness);
  if (legacyDir) {
    const legacyFile = path.join(legacyDir, filename);
    if (fs.existsSync(legacyFile)) return legacyFile;
  }
  return primaryFile;
}

const TASK_TIER_FILE = path.join(
  explicitStateDir || !isAgyHarness(envHarness)
    ? STATE_DIR
    : path.dirname(PANEL_SETTINGS_FILE),
  'task-tier.json'
);
export const TASK_TIER_CHOICES = ['auto', ...TIER_ORDER];

function checkedTaskTierSetting(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Reflect.ownKeys(value).length !== 1 || !Object.hasOwn(value, 'tier')) {
    throw new TypeError('Expected exactly one task tier setting: tier');
  }
  const { tier } = value;
  if (!TASK_TIER_CHOICES.includes(tier)) {
    throw new TypeError('Task tier must be auto, S, M, L or XL');
  }
  return { tier };
}

/** Panel "task scale" setting, stored beside worker-settings.json (AGY) or STATE_DIR. */
export function readTaskTierSetting(harness = readBatonEnv('HARNESS') || HARNESS) {
  try {
    const primary = !explicitStateDir && !isAgyHarness(harness)
      ? path.join(STATE_DIR, 'task-tier.json')
      : TASK_TIER_FILE;
    const file = resolveSettingsReadFile(primary, 'task-tier.json', harness);
    return checkedTaskTierSetting(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch { return { tier: 'auto' }; }
}

export const ORCHESTRATOR_MODE_CHOICES = ['coexist', 'lite-full'];
const ORCHESTRATOR_MODE_FILE = path.join(path.dirname(TASK_TIER_FILE), 'orchestrator-mode.json');

function atomicWriteSettingsFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n', 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, filePath);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* preserve the original error */ }
    throw error;
  }
  return data;
}

export function writeTaskTierSetting(value) {
  const settings = checkedTaskTierSetting(value);
  return atomicWriteSettingsFile(TASK_TIER_FILE, settings);
}

/** Panel "orchestrator mode" setting, stored beside task-tier.json. */
export function readOrchestratorModeSetting(harness = readBatonEnv('HARNESS') || HARNESS) {
  try {
    const primary = !explicitStateDir && !isAgyHarness(harness)
      ? path.join(STATE_DIR, 'orchestrator-mode.json')
      : ORCHESTRATOR_MODE_FILE;
    const file = resolveSettingsReadFile(primary, 'orchestrator-mode.json', harness);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const mode = parsed && typeof parsed.mode === 'string' ? parsed.mode.trim().toLowerCase() : '';
    return ORCHESTRATOR_MODE_CHOICES.includes(mode) ? mode : 'coexist';
  } catch {
    return 'coexist';
  }
}

export function writeOrchestratorModeSetting(value) {
  if (typeof value !== 'string' || !ORCHESTRATOR_MODE_CHOICES.includes(value)) {
    throw new TypeError('Orchestrator mode must be coexist or lite-full');
  }
  return atomicWriteSettingsFile(ORCHESTRATOR_MODE_FILE, { mode: value });
}

export function resolveOrchestratorPolicy(env = process.env) {
  const fromEnv = String(readBatonEnv('ORCHESTRATOR_MODE', { env }) || '').trim().toLowerCase();
  if (ORCHESTRATOR_MODE_CHOICES.includes(fromEnv)) return fromEnv;
  const fromSetting = readOrchestratorModeSetting(readBatonEnv('HARNESS', { env }) || HARNESS);
  return ORCHESTRATOR_MODE_CHOICES.includes(fromSetting) ? fromSetting : 'coexist';
}

const FANOUT_SETTINGS_FILE = path.join(path.dirname(TASK_TIER_FILE), 'fanout-settings.json');

function normalizeFanoutChoice(value) {
  if (typeof value === 'number' && Number.isInteger(value)) {
    const asStr = String(value);
    if (FANOUT_PANEL_CHOICES.includes(asStr)) return asStr;
  }
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    if (FANOUT_PANEL_CHOICES.includes(norm)) return norm;
  }
  throw new TypeError(`Max fanout must be one of: ${FANOUT_PANEL_CHOICES.join(', ')}`);
}

export const EXTERNAL_AGENT_CLI_CHOICES = Object.freeze([
  'claude',
  'codebuddy',
  'codex',
  'gemini',
  'qwen',
  'opencode',
  'local',
]);
const EXTERNAL_AGENT_BINARY_CLIS = Object.freeze([
  'claude',
  'codebuddy',
  'codex',
  'gemini',
  'qwen',
  'opencode',
]);
export const EXTERNAL_AGENT_SCOPE_CHOICES = Object.freeze(['all', 'self', 'research']);
export const EXTERNAL_AGENT_MODEL_RE = /^[a-z0-9][a-z0-9._:/#-]{0,127}$/i;
export const EXTERNAL_AGENT_LOCAL_PRESETS = Object.freeze({
  ollama: 'http://127.0.0.1:11434',
  strata: 'http://127.0.0.1:8080',
  vllm: 'http://127.0.0.1:8000',
  lmstudio: 'http://127.0.0.1:1234',
});
export const EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES = Object.freeze([1, 2, 4]);
export const EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES = Object.freeze([16384, 32768, 65536, 131072]);
export const EXTERNAL_AGENT_BASE_URL_CLIS = Object.freeze(['claude', 'codex', 'qwen', 'local']);
export const DEFAULT_EXTERNAL_AGENT_SETTING = Object.freeze({
  enabled: false,
  cli: 'claude',
  scope: 'all',
  allowBypass: false,
  claudeModel: '',
  codebuddyModel: '',
  codexModel: '',
  geminiModel: '',
  qwenModel: '',
  opencodeModel: '',
  localModel: '',
  claudeBaseUrl: '',
  codexBaseUrl: '',
  qwenBaseUrl: '',
  localBaseUrl: 'http://127.0.0.1:8080',
  localMaxConcurrency: 1,
  localContextTokens: 32768,
  localStripThinking: true,
});
const EXTERNAL_AGENT_SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_EXTERNAL_AGENT_SETTING));
const EXTERNAL_AGENT_SETTINGS_FILE = path.join(path.dirname(TASK_TIER_FILE), 'external-agent.json');
const EXTERNAL_AGENT_CACHE_TTL_MS = 5 * 60 * 1000;
const EXTERNAL_AGENT_LOCAL_CACHE_TTL_MS = 15 * 1000;

export function checkedBaseUrl(raw, { allowEmpty = true } = {}) {
  if (raw === undefined || raw === null || raw === '') {
    return allowEmpty
      ? { ok: true, value: '', error: '' }
      : { ok: false, value: '', error: 'Base URL is required' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, value: '', error: 'Base URL must be a string' };
  }
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    return { ok: false, value: '', error: 'Base URL must not contain control characters' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return allowEmpty
      ? { ok: true, value: '', error: '' }
      : { ok: false, value: '', error: 'Base URL is required' };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, value: '', error: 'Base URL must not contain whitespace' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, value: '', error: 'Invalid base URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, value: '', error: 'Base URL must use http: or https:' };
  }
  if (!parsed.hostname) {
    return { ok: false, value: '', error: 'Base URL must include a hostname' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, value: '', error: 'Base URL must not embed credentials' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, value: '', error: 'Base URL must not include query or fragment' };
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  while (/\/v1$/i.test(pathname)) {
    pathname = pathname.slice(0, -3).replace(/\/+$/, '');
  }
  return { ok: true, value: `${parsed.origin}${pathname}`, error: '' };
}

export function normalizeBaseUrl(raw, fallback = '') {
  const checked = checkedBaseUrl(raw, { allowEmpty: false });
  return checked.ok ? checked.value : fallback;
}

export function isLoopbackUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return false;
  try {
    const parsed = new URL(urlStr.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

export function getExternalAgentModel(config, cli) {
  if (!config || typeof config !== 'object') return '';
  const target = String(cli || config.cli || '').trim().toLowerCase();
  if (!EXTERNAL_AGENT_CLI_CHOICES.includes(target)) return '';
  const raw = config[`${target}Model`];
  return typeof raw === 'string' ? raw.trim() : '';
}

export function getExternalAgentBaseUrl(config, cli) {
  if (!config || typeof config !== 'object') return '';
  const target = String(cli || config.cli || '').trim().toLowerCase();
  if (!EXTERNAL_AGENT_BASE_URL_CLIS.includes(target)) return '';
  const fallback = target === 'local' ? DEFAULT_EXTERNAL_AGENT_SETTING.localBaseUrl : '';
  const raw = config[`${target}BaseUrl`];
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  return normalizeBaseUrl(raw, fallback);
}

export function getExternalAgentApiKey(env = process.env, cli = 'local') {
  if (!env || typeof env !== 'object') return '';
  const target = String(cli || 'local').trim().toLowerCase();
  const candidates = [];
  if (target === 'local') {
    candidates.push(readBatonEnv('LOCAL_API_KEY', { env }), env.OPENAI_API_KEY);
  } else if (target === 'claude') {
    candidates.push(readBatonEnv('CLAUDE_API_KEY', { env }), env.ANTHROPIC_API_KEY);
  } else if (target === 'codex') {
    candidates.push(readBatonEnv('CODEX_API_KEY', { env }), env.OPENAI_API_KEY);
  } else if (target === 'qwen') {
    candidates.push(readBatonEnv('QWEN_API_KEY', { env }), env.OPENAI_API_KEY, env.DASHSCOPE_API_KEY);
  } else if (target === 'gemini') {
    candidates.push(readBatonEnv('GEMINI_API_KEY', { env }), env.GEMINI_API_KEY, env.GOOGLE_API_KEY);
  } else if (target === 'opencode') {
    candidates.push(readBatonEnv('OPENCODE_API_KEY', { env }), env.OPENAI_API_KEY, env.ANTHROPIC_API_KEY);
  } else if (target === 'codebuddy') {
    candidates.push(readBatonEnv('CODEBUDDY_API_KEY', { env }));
  }
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return '';
}

function normalizeExternalAgentModel(value, fieldName) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') {
    throw new TypeError(`${fieldName} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!EXTERNAL_AGENT_MODEL_RE.test(trimmed)) {
    throw new TypeError(`${fieldName} contains invalid characters`);
  }
  return trimmed;
}

function normalizeExternalAgentBaseUrlField(value, fieldName, defaultVal = '') {
  if (value === undefined || value === null) return defaultVal;
  if (typeof value !== 'string') {
    throw new TypeError(`${fieldName} must be a string`);
  }
  if (/[\x00-\x1f\x7f]/.test(value)) {
    throw new TypeError(`${fieldName} must not contain control characters`);
  }
  if (!value.trim()) return defaultVal;
  const checked = checkedBaseUrl(value, { allowEmpty: false });
  if (!checked.ok) {
    throw new TypeError(`${fieldName}: ${checked.error}`);
  }
  return checked.value;
}

export function checkedExternalAgentSetting(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('External agent setting must be an object');
  }
  const keys = Reflect.ownKeys(value);
  if (!keys.every((k) => EXTERNAL_AGENT_SETTING_KEYS.includes(k))) {
    throw new TypeError(`External agent setting allows only keys: ${EXTERNAL_AGENT_SETTING_KEYS.join(', ')}`);
  }
  const enabled = Object.hasOwn(value, 'enabled') ? value.enabled : DEFAULT_EXTERNAL_AGENT_SETTING.enabled;
  if (typeof enabled !== 'boolean') {
    throw new TypeError('enabled must be a boolean');
  }
  const cli = Object.hasOwn(value, 'cli') ? String(value.cli).trim().toLowerCase() : DEFAULT_EXTERNAL_AGENT_SETTING.cli;
  if (!EXTERNAL_AGENT_CLI_CHOICES.includes(cli)) {
    throw new TypeError(`cli must be one of: ${EXTERNAL_AGENT_CLI_CHOICES.join(', ')}`);
  }
  const scope = Object.hasOwn(value, 'scope') ? String(value.scope).trim().toLowerCase() : DEFAULT_EXTERNAL_AGENT_SETTING.scope;
  if (!EXTERNAL_AGENT_SCOPE_CHOICES.includes(scope)) {
    throw new TypeError(`scope must be one of: ${EXTERNAL_AGENT_SCOPE_CHOICES.join(', ')}`);
  }
  const allowBypass = Object.hasOwn(value, 'allowBypass') ? value.allowBypass : DEFAULT_EXTERNAL_AGENT_SETTING.allowBypass;
  if (typeof allowBypass !== 'boolean') {
    throw new TypeError('allowBypass must be a boolean');
  }
  const claudeModel = normalizeExternalAgentModel(value.claudeModel, 'claudeModel');
  const codebuddyModel = normalizeExternalAgentModel(value.codebuddyModel, 'codebuddyModel');
  const codexModel = normalizeExternalAgentModel(value.codexModel, 'codexModel');
  const geminiModel = normalizeExternalAgentModel(value.geminiModel, 'geminiModel');
  const qwenModel = normalizeExternalAgentModel(value.qwenModel, 'qwenModel');
  const opencodeModel = normalizeExternalAgentModel(value.opencodeModel, 'opencodeModel');
  const localModel = normalizeExternalAgentModel(value.localModel, 'localModel');

  const claudeBaseUrl = normalizeExternalAgentBaseUrlField(value.claudeBaseUrl, 'claudeBaseUrl', '');
  const codexBaseUrl = normalizeExternalAgentBaseUrlField(value.codexBaseUrl, 'codexBaseUrl', '');
  const qwenBaseUrl = normalizeExternalAgentBaseUrlField(value.qwenBaseUrl, 'qwenBaseUrl', '');
  const localBaseUrl = normalizeExternalAgentBaseUrlField(
    value.localBaseUrl,
    'localBaseUrl',
    DEFAULT_EXTERNAL_AGENT_SETTING.localBaseUrl,
  );

  const localMaxConcurrency = Object.hasOwn(value, 'localMaxConcurrency') && value.localMaxConcurrency !== undefined
    ? value.localMaxConcurrency
    : DEFAULT_EXTERNAL_AGENT_SETTING.localMaxConcurrency;
  if (typeof localMaxConcurrency !== 'number' || !Number.isInteger(localMaxConcurrency) ||
      !EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES.includes(localMaxConcurrency)) {
    throw new TypeError(`localMaxConcurrency must be one of: ${EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES.join(', ')}`);
  }

  const localContextTokens = Object.hasOwn(value, 'localContextTokens') && value.localContextTokens !== undefined
    ? value.localContextTokens
    : DEFAULT_EXTERNAL_AGENT_SETTING.localContextTokens;
  if (typeof localContextTokens !== 'number' || !Number.isInteger(localContextTokens) ||
      !EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES.includes(localContextTokens)) {
    throw new TypeError(`localContextTokens must be one of: ${EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES.join(', ')}`);
  }

  const localStripThinking = Object.hasOwn(value, 'localStripThinking') && value.localStripThinking !== undefined
    ? value.localStripThinking
    : DEFAULT_EXTERNAL_AGENT_SETTING.localStripThinking;
  if (typeof localStripThinking !== 'boolean') {
    throw new TypeError('localStripThinking must be a boolean');
  }

  return {
    enabled,
    cli,
    scope,
    allowBypass,
    claudeModel,
    codebuddyModel,
    codexModel,
    geminiModel,
    qwenModel,
    opencodeModel,
    localModel,
    claudeBaseUrl,
    codexBaseUrl,
    qwenBaseUrl,
    localBaseUrl,
    localMaxConcurrency,
    localContextTokens,
    localStripThinking,
  };
}

export function readExternalAgentSetting(harness = readBatonEnv('HARNESS') || HARNESS) {
  try {
    const primary = !explicitStateDir && !isAgyHarness(harness)
      ? path.join(STATE_DIR, 'external-agent.json')
      : EXTERNAL_AGENT_SETTINGS_FILE;
    const file = resolveSettingsReadFile(primary, 'external-agent.json', harness);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return checkedExternalAgentSetting(parsed);
  } catch {
    return { ...DEFAULT_EXTERNAL_AGENT_SETTING };
  }
}

export function writeExternalAgentSetting(value) {
  const settings = checkedExternalAgentSetting(value);
  return atomicWriteSettingsFile(EXTERNAL_AGENT_SETTINGS_FILE, settings);
}

export function resolveExternalAgentConfig(env = process.env, harness = readBatonEnv('HARNESS', { env }) || HARNESS) {
  const base = readExternalAgentSetting(harness);
  const envOverrides = {};
  let {
    enabled,
    cli,
    scope,
    allowBypass,
    claudeModel,
    codebuddyModel,
    codexModel,
    geminiModel,
    qwenModel,
    opencodeModel,
    localModel,
    claudeBaseUrl,
    codexBaseUrl,
    qwenBaseUrl,
    localBaseUrl,
    localMaxConcurrency,
    localContextTokens,
    localStripThinking,
  } = base;

  const envEnabled = String(readBatonEnv('EXTERNAL_AGENT', { env }) || '').trim().toLowerCase();
  if (envEnabled === '1' || envEnabled === 'true' || envEnabled === 'on') {
    enabled = true;
    envOverrides.enabled = readBatonEnvMeta('EXTERNAL_AGENT', { env }).name || 'BATON_EXTERNAL_AGENT';
  } else if (envEnabled === '0' || envEnabled === 'false' || envEnabled === 'off') {
    enabled = false;
    envOverrides.enabled = readBatonEnvMeta('EXTERNAL_AGENT', { env }).name || 'BATON_EXTERNAL_AGENT';
  }

  const envCli = String(readBatonEnv('EXTERNAL_CLI', { env }) || '').trim().toLowerCase();
  if (EXTERNAL_AGENT_CLI_CHOICES.includes(envCli)) {
    cli = envCli;
    envOverrides.cli = readBatonEnvMeta('EXTERNAL_CLI', { env }).name || 'BATON_EXTERNAL_CLI';
  }

  const envScope = String(readBatonEnv('EXTERNAL_SCOPE', { env }) || '').trim().toLowerCase();
  if (EXTERNAL_AGENT_SCOPE_CHOICES.includes(envScope)) {
    scope = envScope;
    envOverrides.scope = readBatonEnvMeta('EXTERNAL_SCOPE', { env }).name || 'BATON_EXTERNAL_SCOPE';
  }

  const envBypass = String(readBatonEnv('EXTERNAL_ALLOW_BYPASS', { env }) || '').trim().toLowerCase();
  if (envBypass === '1' || envBypass === 'true' || envBypass === 'on') {
    allowBypass = true;
    envOverrides.allowBypass = readBatonEnvMeta('EXTERNAL_ALLOW_BYPASS', { env }).name || 'BATON_EXTERNAL_ALLOW_BYPASS';
  } else if (envBypass === '0' || envBypass === 'false' || envBypass === 'off') {
    allowBypass = false;
    envOverrides.allowBypass = readBatonEnvMeta('EXTERNAL_ALLOW_BYPASS', { env }).name || 'BATON_EXTERNAL_ALLOW_BYPASS';
  }

  const envLocalBaseUrlMeta = readBatonEnvMeta('LOCAL_BASE_URL', { env });
  if (envLocalBaseUrlMeta.value) {
    const checked = checkedBaseUrl(envLocalBaseUrlMeta.value, { allowEmpty: false });
    if (checked.ok) {
      localBaseUrl = checked.value;
      envOverrides.localBaseUrl = envLocalBaseUrlMeta.name || 'BATON_LOCAL_BASE_URL';
    }
  }

  const envLocalModelMeta = readBatonEnvMeta('LOCAL_MODEL', { env });
  if (envLocalModelMeta.value) {
    const trimmed = envLocalModelMeta.value.trim();
    if (EXTERNAL_AGENT_MODEL_RE.test(trimmed)) {
      localModel = trimmed;
      envOverrides.localModel = envLocalModelMeta.name || 'BATON_LOCAL_MODEL';
    }
  }

  const envLocalConcMeta = readBatonEnvMeta('LOCAL_MAX_CONCURRENCY', { env });
  if (envLocalConcMeta.value && /^\d+$/.test(envLocalConcMeta.value.trim())) {
    const parsed = Number.parseInt(envLocalConcMeta.value.trim(), 10);
    if (EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES.includes(parsed)) {
      localMaxConcurrency = parsed;
      envOverrides.localMaxConcurrency = envLocalConcMeta.name || 'BATON_LOCAL_MAX_CONCURRENCY';
    }
  }

  const envLocalCtxMeta = readBatonEnvMeta('LOCAL_CONTEXT_TOKENS', { env });
  if (envLocalCtxMeta.value && /^\d+$/.test(envLocalCtxMeta.value.trim())) {
    const parsed = Number.parseInt(envLocalCtxMeta.value.trim(), 10);
    if (EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES.includes(parsed)) {
      localContextTokens = parsed;
      envOverrides.localContextTokens = envLocalCtxMeta.name || 'BATON_LOCAL_CONTEXT_TOKENS';
    }
  }

  const envStripMeta = readBatonEnvMeta('LOCAL_STRIP_THINKING', { env });
  const envStrip = String(envStripMeta.value || '').trim().toLowerCase();
  if (envStrip === '1' || envStrip === 'true' || envStrip === 'on') {
    localStripThinking = true;
    envOverrides.localStripThinking = envStripMeta.name || 'BATON_LOCAL_STRIP_THINKING';
  } else if (envStrip === '0' || envStrip === 'false' || envStrip === 'off') {
    localStripThinking = false;
    envOverrides.localStripThinking = envStripMeta.name || 'BATON_LOCAL_STRIP_THINKING';
  }

  const envClaudeUrlMeta = readBatonEnvMeta('CLAUDE_BASE_URL', { env });
  if (envClaudeUrlMeta.value) {
    const checked = checkedBaseUrl(envClaudeUrlMeta.value, { allowEmpty: false });
    if (checked.ok) {
      claudeBaseUrl = checked.value;
      envOverrides.claudeBaseUrl = envClaudeUrlMeta.name || 'BATON_CLAUDE_BASE_URL';
    }
  }

  const envCodexUrlMeta = readBatonEnvMeta('CODEX_BASE_URL', { env });
  if (envCodexUrlMeta.value) {
    const checked = checkedBaseUrl(envCodexUrlMeta.value, { allowEmpty: false });
    if (checked.ok) {
      codexBaseUrl = checked.value;
      envOverrides.codexBaseUrl = envCodexUrlMeta.name || 'BATON_CODEX_BASE_URL';
    }
  }

  const envQwenUrlMeta = readBatonEnvMeta('QWEN_BASE_URL', { env });
  if (envQwenUrlMeta.value) {
    const checked = checkedBaseUrl(envQwenUrlMeta.value, { allowEmpty: false });
    if (checked.ok) {
      qwenBaseUrl = checked.value;
      envOverrides.qwenBaseUrl = envQwenUrlMeta.name || 'BATON_QWEN_BASE_URL';
    }
  }

  return {
    enabled,
    cli,
    scope,
    allowBypass,
    claudeModel,
    codebuddyModel,
    codexModel,
    geminiModel,
    qwenModel,
    opencodeModel,
    localModel,
    claudeBaseUrl,
    codexBaseUrl,
    qwenBaseUrl,
    localBaseUrl,
    localMaxConcurrency,
    localContextTokens,
    localStripThinking,
    source: Object.keys(envOverrides).length > 0 ? 'env' : 'panel',
    envOverrides,
  };
}

export function buildExternalAgentSignature(config) {
  if (!config || typeof config !== 'object') return 'off';
  return [
    config.enabled ? '1' : '0',
    config.cli || DEFAULT_EXTERNAL_AGENT_SETTING.cli,
    config.scope || DEFAULT_EXTERNAL_AGENT_SETTING.scope,
    config.allowBypass ? '1' : '0',
    config.claudeModel || '',
    config.codebuddyModel || '',
    config.codexModel || '',
    config.geminiModel || '',
    config.qwenModel || '',
    config.opencodeModel || '',
    config.localModel || '',
    config.claudeBaseUrl || '',
    config.codexBaseUrl || '',
    config.qwenBaseUrl || '',
    config.localBaseUrl ?? DEFAULT_EXTERNAL_AGENT_SETTING.localBaseUrl,
    String(config.localMaxConcurrency ?? DEFAULT_EXTERNAL_AGENT_SETTING.localMaxConcurrency),
    String(config.localContextTokens ?? DEFAULT_EXTERNAL_AGENT_SETTING.localContextTokens),
    (config.localStripThinking ?? DEFAULT_EXTERNAL_AGENT_SETTING.localStripThinking) ? '1' : '0',
  ].join('|');
}

export function externalAgentAppliesToRole(config, role) {
  if (!config || !config.enabled) return false;
  if (role !== 'research' && role !== 'self') return false;
  return config.scope === 'all' || config.scope === role;
}

export function getExternalAgentPromptMode(cli) {
  const norm = String(cli || '').trim().toLowerCase();
  if (norm === 'local') return 'local';
  if (norm === 'opencode') return 'arg';
  return 'stdin';
}

export function buildExternalAgentEnv(config, cli, baseEnv = process.env) {
  const env = { ...(baseEnv && typeof baseEnv === 'object' ? baseEnv : {}) };
  const target = String(cli || config?.cli || '').trim().toLowerCase();
  if (target === 'claude') {
    const baseUrl = getExternalAgentBaseUrl(config, 'claude');
    if (baseUrl) {
      env.ANTHROPIC_BASE_URL = baseUrl;
      if (isLoopbackUrl(baseUrl) && !env.ANTHROPIC_API_KEY) {
        env.ANTHROPIC_API_KEY = 'local';
      }
    }
  } else if (target === 'codex' || target === 'qwen') {
    const baseUrl = getExternalAgentBaseUrl(config, target);
    if (baseUrl) {
      env.OPENAI_BASE_URL = /\/v1$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1`;
      if (isLoopbackUrl(baseUrl) && !env.OPENAI_API_KEY) {
        env.OPENAI_API_KEY = 'local';
      }
    }
  }
  return env;
}

export function buildExternalAgentArgs({ cli, role, allowBypass = false, model = '', maxTurns = 0 }) {
  if (!EXTERNAL_AGENT_CLI_CHOICES.includes(cli)) {
    throw new TypeError(`Unsupported external agent CLI: ${cli}`);
  }
  if (role !== 'research' && role !== 'self') {
    throw new TypeError(`Unsupported role: ${role}`);
  }
  const cleanModel = normalizeExternalAgentModel(model, 'model');
  if (cli === 'local') {
    return [];
  }
  if (cli === 'codex') {
    const sandbox = role === 'research'
      ? 'read-only'
      : (allowBypass ? 'danger-full-access' : 'workspace-write');
    const args = ['exec', '-', '--sandbox', sandbox, '--ask-for-approval', 'never'];
    if (cleanModel) args.push('--model', cleanModel);
    return args;
  }
  if (cli === 'gemini') {
    const approvalMode = role === 'research' ? 'plan' : (allowBypass ? 'yolo' : 'auto_edit');
    const args = [
      '-p',
      'Follow the complete task instructions provided on stdin.',
      '--approval-mode',
      approvalMode,
    ];
    if (cleanModel) args.push('--model', cleanModel);
    return args;
  }
  if (cli === 'qwen') {
    const approvalMode = role === 'research' ? 'plan' : (allowBypass ? 'yolo' : 'auto-edit');
    const args = [
      '-p',
      'Follow the complete task instructions provided on stdin.',
      '--approval-mode',
      approvalMode,
    ];
    if (cleanModel) args.push('--model', cleanModel);
    return args;
  }
  if (cli === 'opencode') {
    const args = ['run', '--agent', role === 'research' ? 'plan' : 'build'];
    if (role === 'self' && allowBypass) args.push('--auto');
    if (cleanModel) args.push('--model', cleanModel);
    return args;
  }

  // claude & codebuddy: preserve exact original CLI flags and assertions
  const args = ['-p', '--output-format', 'text'];
  if (role === 'research') {
    if (allowBypass && cli === 'codebuddy') {
      // CodeBuddy headless plan mode drops stdout when invoking tools; when the user
      // explicitly enables allowBypass, run with -y and enforce read-only via prompt.
      args.push('--permission-mode', 'bypassPermissions', '-y');
    } else {
      // Research is locked to read-only plan mode by default.
      args.push('--permission-mode', 'plan');
    }
  } else if (allowBypass) {
    args.push('--permission-mode', 'bypassPermissions');
    args.push(cli === 'claude' ? '--dangerously-skip-permissions' : '-y');
  } else {
    args.push('--permission-mode', 'acceptEdits');
  }
  if (cleanModel) {
    args.push('--model', cleanModel);
  }
  const turns = Number(maxTurns);
  if (Number.isInteger(turns) && turns > 0 && turns <= 100) {
    args.push('--max-turns', String(turns));
  }
  return args;
}

function externalAgentsCacheFile() {
  return path.join(STATE_DIR, 'external-agents-cache.json');
}

function locateExecutable(name, timeoutMs = 1500) {
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(cmd, [name], {
      timeout: timeoutMs,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const lines = String(out || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (process.platform === 'win32') {
      const cmdLine = lines.find((l) => /\.cmd$/i.test(l));
      if (cmdLine) return cmdLine;
    }
    return lines[0] || null;
  } catch {
    return null;
  }
}

function extractLocalModelContextLength(item) {
  if (!item || typeof item !== 'object') return 0;
  const candidates = [
    item.context_length,
    item.max_model_len,
    item.limit?.context,
    item.meta?.n_ctx,
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return 0;
}

const LOCAL_PROBE_INLINE_SCRIPT = `
const http = require('node:http');
const https = require('node:https');
const urlStr = process.env.BATON_PROBE_URL || '';
const apiKey = process.env.BATON_PROBE_KEY || '';
const timeoutMs = Number(process.env.BATON_PROBE_MS) || 1500;
let done = false;
function finish(obj) {
  if (done) return;
  done = true;
  process.stdout.write(JSON.stringify(obj));
}
try {
  const u = new URL(urlStr);
  const mod = u.protocol === 'https:' ? https : http;
  const headers = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
  const req = mod.request(u, { method: 'GET', headers, timeout: timeoutMs }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      if (body.length < 512 * 1024) body += chunk;
    });
    res.on('end', () => {
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        try {
          finish({ ok: true, status: res.statusCode, body: JSON.parse(body) });
        } catch {
          finish({ ok: false, error: 'invalid_json' });
        }
      } else {
        finish({ ok: false, error: 'http_' + (res.statusCode || 0) });
      }
    });
  });
  req.on('timeout', () => {
    req.destroy();
    finish({ ok: false, error: 'timeout' });
  });
  req.on('error', (err) => {
    finish({ ok: false, error: (err && err.code) ? String(err.code) : String(err && err.message || 'network_error') });
  });
  req.end();
} catch (err) {
  finish({ ok: false, error: String(err && err.message || 'probe_error') });
}
`;

export function probeLocalEndpointSync(baseUrl, { timeoutMs = 1500, apiKey = '' } = {}) {
  const checked = checkedBaseUrl(baseUrl, { allowEmpty: false });
  if (!checked.ok) {
    return {
      available: false,
      baseUrl: '',
      detectedModel: '',
      models: [],
      contextLength: 0,
      version: '',
      path: '',
      error: checked.error || 'invalid_url',
    };
  }
  const normalized = checked.value;
  const safeTimeout = Math.max(200, Math.min(10000, Number(timeoutMs) || 1500));
  const fail = (error) => ({
    available: false,
    baseUrl: normalized,
    detectedModel: '',
    models: [],
    contextLength: 0,
    version: '',
    path: normalized,
    error: String(error || 'probe_failed'),
  });

  try {
    const res = spawnSync(process.execPath, ['-e', LOCAL_PROBE_INLINE_SCRIPT], {
      env: {
        ...process.env,
        BATON_PROBE_URL: `${normalized}/v1/models`,
        BATON_PROBE_KEY: typeof apiKey === 'string' ? apiKey : '',
        BATON_PROBE_MS: String(safeTimeout),
      },
      encoding: 'utf8',
      timeout: safeTimeout + 500,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      maxBuffer: 512 * 1024,
    });
    if (res.error) {
      return fail(res.error.code === 'ETIMEDOUT' ? 'timeout' : (res.error.code || res.error.message || 'spawn_error'));
    }
    const rawOut = String(res.stdout || '').trim();
    if (!rawOut) {
      return fail(res.status ? `exit_${res.status}` : 'empty_response');
    }
    let parsed;
    try {
      parsed = JSON.parse(rawOut);
    } catch {
      return fail('invalid_probe_output');
    }
    if (!parsed || !parsed.ok) {
      return fail(parsed?.error || 'probe_failed');
    }
    const payload = parsed.body;
    const list = Array.isArray(payload?.data)
      ? payload.data
      : (Array.isArray(payload?.models) ? payload.models : []);
    const items = list.filter((item) => item && typeof item === 'object');
    const ids = [];
    for (const item of items) {
      const id = typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : (typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '');
      if (id && !ids.includes(id)) ids.push(id);
    }
    const loadedItem = items.find((item) => item?.status?.value === 'loaded' && typeof item.id === 'string' && item.id.trim());
    const primaryItem = loadedItem
      || items.find((item) => typeof item.id === 'string' && item.id.trim())
      || items[0]
      || null;
    const detectedModel = (primaryItem && typeof primaryItem.id === 'string' && primaryItem.id.trim())
      ? primaryItem.id.trim()
      : (ids[0] || '');
    let contextLength = extractLocalModelContextLength(primaryItem);
    if (!contextLength) {
      for (const item of items) {
        const ctx = extractLocalModelContextLength(item);
        if (ctx > 0) {
          contextLength = ctx;
          break;
        }
      }
    }
    return {
      available: true,
      baseUrl: normalized,
      detectedModel,
      models: ids.slice(0, 20),
      contextLength,
      version: detectedModel || 'ready',
      path: normalized,
      error: '',
    };
  } catch (err) {
    return fail(err && err.code ? err.code : (err && err.message || 'probe_error'));
  }
}

export function probeExternalAgents({ force = false, timeoutMs = 2000, localBaseUrl, localApiKey } = {}) {
  const cacheFile = externalAgentsCacheFile();
  const rawLocalUrl = localBaseUrl !== undefined
    ? localBaseUrl
    : resolveExternalAgentConfig().localBaseUrl;
  const checkedLocal = checkedBaseUrl(rawLocalUrl, { allowEmpty: false });
  const targetLocalUrl = checkedLocal.ok ? checkedLocal.value : String(rawLocalUrl || '').trim();
  const effectiveLocalApiKey = typeof localApiKey === 'string'
    ? localApiKey
    : getExternalAgentApiKey(process.env, 'local');

  let cached = null;
  if (!force) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.agents && typeof parsed.agents === 'object') {
        cached = parsed;
      }
    } catch {
      /* cache miss */
    }
  }

  const now = Date.now();
  const binaryFresh = !force
    && Boolean(cached)
    && typeof cached.checkedAt === 'number'
    && (now - cached.checkedAt < EXTERNAL_AGENT_CACHE_TTL_MS)
    && EXTERNAL_AGENT_BINARY_CLIS.every((cli) => Object.hasOwn(cached.agents, cli));

  const prevLocalCheckedAt = typeof cached?.localCheckedAt === 'number' ? cached.localCheckedAt : 0;
  const prevLocal = cached?.agents?.local;
  const localFresh = !force
    && Boolean(prevLocal && typeof prevLocal === 'object')
    && prevLocalCheckedAt > 0
    && (now - prevLocalCheckedAt < EXTERNAL_AGENT_LOCAL_CACHE_TTL_MS)
    && prevLocal.baseUrl === targetLocalUrl;

  if (binaryFresh && localFresh) {
    return cached;
  }

  const agents = {};
  const checkedAt = binaryFresh ? cached.checkedAt : now;
  if (binaryFresh) {
    for (const cli of EXTERNAL_AGENT_BINARY_CLIS) {
      agents[cli] = cached.agents[cli];
    }
  } else {
    for (const cli of EXTERNAL_AGENT_BINARY_CLIS) {
      const binPath = locateExecutable(cli, Math.min(1500, timeoutMs));
      try {
        const options = {
          timeout: timeoutMs,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          maxBuffer: 64 * 1024,
        };
        let raw;
        try {
          raw = process.platform === 'win32'
            ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `${cli}.cmd --version`], options)
            : execFileSync(cli, ['--version'], options);
        } catch (err) {
          if (process.platform !== 'win32' || err.code === 'ETIMEDOUT') throw err;
          raw = execFileSync(cli, ['--version'], options);
        }
        const version = String(raw || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
        agents[cli] = {
          available: true,
          version: version.slice(0, 80),
          path: binPath,
          error: null,
        };
      } catch (err) {
        agents[cli] = {
          available: false,
          version: '',
          path: binPath,
          error: err && err.code === 'ETIMEDOUT' ? 'timeout' : 'not_found',
        };
      }
    }
  }

  let localCheckedAt = prevLocalCheckedAt;
  if (localFresh) {
    agents.local = prevLocal;
  } else {
    agents.local = probeLocalEndpointSync(targetLocalUrl, {
      timeoutMs: Math.min(timeoutMs, 1500),
      apiKey: effectiveLocalApiKey,
    });
    localCheckedAt = now;
  }

  const result = { checkedAt, localCheckedAt, agents };
  try {
    ensureStateDir();
    fs.writeFileSync(cacheFile, JSON.stringify(result, null, 2), 'utf8');
  } catch {
    /* read-only state dir */
  }
  return result;
}

/** Panel "max fanout" setting, stored beside task-tier.json. */
export function readFanoutSetting(harness = readBatonEnv('HARNESS') || HARNESS) {
  try {
    const primary = !explicitStateDir && !isAgyHarness(harness)
      ? path.join(STATE_DIR, 'fanout-settings.json')
      : FANOUT_SETTINGS_FILE;
    const file = resolveSettingsReadFile(primary, 'fanout-settings.json', harness);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) ||
        Reflect.ownKeys(parsed).length !== 1 || !Object.hasOwn(parsed, 'maxFanout')) {
      return { maxFanout: 'auto' };
    }
    return { maxFanout: normalizeFanoutChoice(parsed.maxFanout) };
  } catch {
    return { maxFanout: 'auto' };
  }
}

export function writeFanoutSetting(value) {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? (Reflect.ownKeys(value).length === 1 && Object.hasOwn(value, 'maxFanout') ? value.maxFanout : undefined)
    : value;
  const maxFanout = normalizeFanoutChoice(raw);
  return atomicWriteSettingsFile(FANOUT_SETTINGS_FILE, { maxFanout });
}

/**
 * Effective single-batch fanout policy.
 * Priority: BATON_MAX_FANOUT / PRO_MAX_FANOUT env var (1..16 or 'auto') > panel fanout-settings.json > default 'auto' (model-driven, safety cap 10).
 */
export function resolveFanoutCap(env = process.env, harness = readBatonEnv('HARNESS', { env }) || HARNESS) {
  const envRaw = String(readBatonEnv('MAX_FANOUT', { env }) || '').trim().toLowerCase();
  if (envRaw) {
    if (envRaw === 'auto') {
      return { cap: DEFAULT_FANOUT_SAFETY_CAP, mode: 'auto', source: 'env', raw: 'auto' };
    }
    if (/^\d+$/.test(envRaw)) {
      const n = Number.parseInt(envRaw, 10);
      if (n >= FANOUT_MIN && n <= FANOUT_MAX) {
        return { cap: n, mode: 'fixed', source: 'env', raw: String(n) };
      }
    }
  }
  const panel = readFanoutSetting(harness).maxFanout;
  if (panel !== 'auto') {
    const n = Number.parseInt(panel, 10);
    if (Number.isInteger(n) && n >= FANOUT_MIN && n <= FANOUT_MAX) {
      return { cap: n, mode: 'fixed', source: 'panel', raw: String(n) };
    }
  }
  return { cap: DEFAULT_FANOUT_SAFETY_CAP, mode: 'auto', source: 'auto', raw: 'auto' };
}

const XL_KEYWORDS = /全仓|全仓库|整个仓库|迁移|批量|所有模块|全部模块|repo-wide|whole repo|migration|migrate|bulk|all modules/i;
const L_KEYWORDS = /重构|跨模块|前后端|多个模块|refactor|cross-module|multi-module|full-stack/i;

/** Deterministic tier signals from the user's turn text (design §4.4 v1). */
export function tierSignalsFromInput(input) {
  const text = String(input || '');
  const files = new Set();
  for (const match of text.matchAll(/[\w.-]+(?:[\\/][\w.-]+)+\.[a-zA-Z]{1,8}\b/g)) {
    files.add(match[0].toLowerCase());
  }
  for (const match of text.matchAll(/`([^`\s]{1,200})`/g)) {
    if (/[\\/]/.test(match[1]) || /\.[a-zA-Z]{1,8}$/.test(match[1])) files.add(match[1].toLowerCase());
  }
  return { fileCount: files.size, xl: XL_KEYWORDS.test(text), l: L_KEYWORDS.test(text) };
}

/** Count modified/untracked files in a workspace via `git status --porcelain`. */
export function countChangedFiles(workspace) {
  if (!workspace || typeof workspace !== 'string') return 0;
  try {
    const res = spawnSync('git', ['status', '--porcelain'], {
      cwd: workspace,
      encoding: 'utf8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    if (res.status === 0 && res.stdout) {
      return res.stdout.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
    }
  } catch { /* non-git workspace or git unavailable */ }
  return 0;
}

/**
 * Resolve the tier for one user turn. Explicit sources win and never
 * escalate: [SCALE=X] marker in the turn text, PRO_TASK_TIER env, then the
 * panel task-tier setting. Otherwise the heuristic: >=6 mentioned/changed
 * files or an XL keyword -> XL; 3-5 files or an L keyword -> L; exactly one
 * file and no spread keyword -> S; everything else -> M. PRO_TIER_AUTO=0
 * pins the heuristic to M.
 */
export function resolveTaskTier({ input = '', changedFiles = 0, env = process.env } = {}) {
  const marker = String(input).match(/\[SCALE=(S|M|L|XL)\]/i)?.[1]?.toUpperCase() || '';
  const envTier = String(readBatonEnv('TASK_TIER', { env }) || '').toUpperCase();
  const panelTier = readTaskTierSetting(readBatonEnv('HARNESS', { env }) || HARNESS).tier;
  const explicit = [marker, envTier, panelTier].find((value) => TIER_ORDER.includes(value)) || '';
  if (explicit) return { tier: explicit, source: 'explicit' };
  if (readBatonEnv('TIER_AUTO', { env }) === '0') return { tier: 'M', source: 'heuristic' };
  const signals = tierSignalsFromInput(input);
  const files = Math.max(signals.fileCount, Number(changedFiles) || 0);
  if (files >= 6 || signals.xl) return { tier: 'XL', source: 'heuristic' };
  if (files >= 3 || signals.l) return { tier: 'L', source: 'heuristic' };
  if (files === 1) return { tier: 'S', source: 'heuristic' };
  return { tier: 'M', source: 'heuristic' };
}

/**
 * Effective limits for a tier under a session strategy. flash-main-relaxed
 * multiplies direct reads/writes by 2 (design §4.3 v1), and scales benchmark
 * writes proportionally capped at directWrite (so M matches v0.8.1's 4-file
 * Flash direct write limit); fan-out, batches and the Audit cap are never
 * multiplied.
 */
export function tierLimits(tier, strategy = '', fanoutCapOverride = null) {
  const base = TIER_TABLE[tier] || TIER_TABLE.M;
  const mult = strategy === 'flash-main-relaxed' ? 2 : 1;
  const directWrite = base.directWrite * mult;
  const fanout = Number.isInteger(fanoutCapOverride) && fanoutCapOverride >= FANOUT_MIN && fanoutCapOverride <= FANOUT_MAX
    ? fanoutCapOverride
    : base.fanout;
  const auditCap = Math.max(base.auditCap, fanout * 2);
  return {
    tier: TIER_TABLE[tier] ? tier : 'M',
    directRead: base.directRead * mult,
    directWrite,
    benchmark: Math.min(base.benchmark * mult, directWrite),
    fanout,
    batches: base.batches,
    auditCap,
  };
}

/**
 * In-turn escalation (design §4.4 v1): a non-explicit tier that hits a
 * read/write cap rises one step and lets the call through, at most once per
 * turn; XL stays denied. Mutates the session state; returns true when the
 * tier rose.
 */
export function escalateTier(state) {
  if (!state || typeof state !== 'object') return false;
  if (state.tierSource === 'explicit' || state.tierEscalated === true) return false;
  const index = TIER_ORDER.indexOf(state.taskTier || 'M');
  if (index < 0 || index >= TIER_ORDER.length - 1) return false;
  state.taskTier = TIER_ORDER[index + 1];
  state.tierEscalated = true;
  return true;
}

/* --------------------------------------------------------- risk axis (§5) */

/**
 * High-risk path segments (auth, payments, migration, secrets, schema).
 * Maintained once here for every platform: matching files get NO extra
 * write quota, but Audit upgrades to full changed-line review.
 */
const HIGH_RISK_SEGMENTS = new Set([
  'auth', 'authn', 'authz', 'authentication', 'authorization', 'login', 'signin', 'session',
  'credential', 'credentials', 'secret', 'secrets', 'password', 'passwords', 'passwd',
  'token', 'tokens', 'apikey', 'api-key', 'private', 'keys', 'keystore',
  'payment', 'payments', 'pay', 'billing', 'checkout', 'invoice', 'refund',
  'migration', 'migrations', 'migrate', 'schema', 'schemas', 'ddl',
  '鉴权', '支付', '迁移', '密钥', '凭据', '密码',
]);
const HIGH_RISK_BASENAMES = new Set(['.env', 'id_rsa', 'id_ed25519', 'credentials', 'credentials.json']);

export function isHighRiskPath(file) {
  if (!file || typeof file !== 'string') return false;
  const unified = file.replace(/\\/g, '/').toLowerCase();
  const segments = unified.split('/').filter(Boolean);
  const base = segments[segments.length - 1] || '';
  if (HIGH_RISK_BASENAMES.has(base) || base.startsWith('.env.')) return true;
  return segments.some((segment) =>
    segment.split(/[._-]+/).some((token) => HIGH_RISK_SEGMENTS.has(token)));
}

/**
 * Detect AGY native Orchestrator with session stickiness and coexist/lite-full policy.
 */
export function detectNativeOrchestrator(payload, state = null, { isNewUserTurn = false, env = process.env } = {}) {
  const policy = resolveOrchestratorPolicy(env);
  const nativeFlag = readBatonEnv('NATIVE_ORCHESTRATOR', { env });
  if (nativeFlag === '1') {
    return { active: true, source: 'env-on', model: String(payload?.modelName || payload?.model || 'env'), policy };
  }
  if (nativeFlag === '0') {
    return { active: false, source: 'env-off', model: '', policy };
  }
  const modelNameStr = String(payload?.modelName || '').trim();
  const modelStr = String(payload?.model || '').trim();
  if (/orchestrator/i.test(modelNameStr)) {
    return { active: true, source: 'model', model: modelNameStr, policy };
  }
  if (/orchestrator/i.test(modelStr)) {
    return { active: true, source: 'model', model: modelStr, policy };
  }
  const rawModel = modelNameStr || modelStr;
  if (state?.nativeOrchestrator === true) {
    if (
      isNewUserTurn &&
      rawModel &&
      !/^auto$/i.test(rawModel) &&
      !/(?:^|[^a-z])(?:hydrogen|helium|flash|sonnet|haiku|mini)(?:$|[^a-z])/i.test(rawModel)
    ) {
      return { active: false, source: 'none', model: rawModel, policy };
    }
    return { active: true, source: 'session-sticky', model: state.nativeOrchestratorModel || rawModel || 'orchestrator', policy };
  }
  return { active: false, source: 'none', model: rawModel, policy };
}

/** Native Orchestrator owns dispatch and file-count policy; retain other guards. */
export function isNativeOrchestrator(payload, state = null, opts = undefined) {
  return detectNativeOrchestrator(payload, state, opts).active;
}

export function isNativeWriteExempt(payload, state = null, opts = undefined) {
  return detectNativeOrchestrator(payload, state, opts).active;
}

export function isNativeReadExempt(payload, state = null, opts = undefined) {
  const d = detectNativeOrchestrator(payload, state, opts);
  return d.active && d.policy === 'lite-full';
}

function splitArgsCommand(cmd) {
  if (Array.isArray(cmd)) {
    return cmd
      .map((part) => {
        const s = String(part ?? '');
        return /\s/.test(s) ? JSON.stringify(s) : s;
      })
      .join(' ');
  }
  return String(cmd || '');
}

export function extractApplyPatchPaths(input) {
  const text = typeof input === 'string' ? input : String((input && (input.command || input.patch || input.input)) || '');
  const paths = [];
  for (const match of text.matchAll(/^\*\*\* (?:Update File:|Add File:|Delete File:|Move to:) (.+)\r?$/gm)) {
    paths.push(match[1].trim());
  }
  return [...new Set(paths)];
}

/**
 * Payload normalization dispatch (design §4.1). Each harness registers one
 * normalizer; the canonical shape it produces (conversationId, toolCall.name
 * in {read_file, write_file, run_command, invoke_subagent, ...}, args with
 * AGY-style fields) is the only shape core logic consumes.
 */
export function normalizeIncomingPayload(raw, harness = HARNESS) {
  if (!raw || typeof raw !== 'object') return {};
  const normalizer = HARNESS_NORMALIZERS[harness];
  return normalizer ? normalizer(raw, harness) : raw;
}

function normalizeClaudeCodexPayload(raw, harness) {
  raw._harness = harness;
  if (raw.tool_name !== undefined && raw._rawToolName === undefined) {
    raw._rawToolName = raw.tool_name;
  }
  if (raw._rawToolInput === undefined) {
    raw._rawToolInput =
      raw.tool_input && typeof raw.tool_input === 'object' ? { ...raw.tool_input } : {};
  }

  // Codex uses parent_tool_use_id to correlate tool calls, not to identify workers.
  const subId = raw.agent_id || (harness === 'claude' ? raw.parent_tool_use_id : '') || (raw.is_subagent ? 'sub' : '');
  if (!raw.conversationId) {
    raw.conversationId = subId
      ? `${raw.session_id || 'unknown'}:sub:${subId}`
      : raw.session_id || 'unknown';
  }
  if (subId && !raw.parentConversationId) {
    raw.parentConversationId = String(raw.session_id || 'parent');
  }
  if (!raw.workspacePaths) {
    raw.workspacePaths = raw.cwd ? [raw.cwd] : [process.cwd()];
  }
  if (raw.transcriptPath === undefined) {
    raw.transcriptPath = raw.transcript_path || '';
  }
  if (raw.modelName === undefined) {
    raw.modelName = raw.model || '';
  }
  if (raw.lastUserInput === undefined) {
    raw.lastUserInput = raw.prompt || raw.user_prompt || '';
  }
  if (!raw.lastUserInput && raw.conversationId && raw.conversationId !== 'unknown') {
    const sess = readSession(raw.session_id || raw.conversationId);
    if (sess && sess.lastUserInput) {
      raw.lastUserInput = sess.lastUserInput;
    }
  }

  if (!raw.toolCall && raw.tool_name) {
    const rawTool = String(raw.tool_name);
    const input = raw.tool_input && typeof raw.tool_input === 'object'
      ? raw.tool_input
      : rawTool === 'apply_patch' && typeof raw.tool_input === 'string' ? { input: raw.tool_input } : {};
    const classes = adapterFor(harness).toolClasses;

    if (classes.read.includes(rawTool)) {
      const filePath = input.file_path || input.path || input.AbsolutePath || input.Path || input.FilePath || '';
      const args = {
        ...input,
        ...(filePath ? { AbsolutePath: filePath, Path: filePath, filePath } : {}),
      };
      if (input.offset !== undefined || input.limit !== undefined) {
        const startLine = Number(input.offset || 1);
        if (Number.isFinite(startLine)) {
          args.StartLine = startLine;
          if (input.limit !== undefined && input.limit !== null && Number(input.limit) > 0) {
            args.EndLine = startLine + Number(input.limit) - 1;
          }
        }
      }
      raw.toolCall = { name: 'read_file', args };
    } else if (classes.write.includes(rawTool)) {
      const patchPaths = rawTool === 'apply_patch' ? extractApplyPatchPaths(input) : [];
      if (rawTool === 'apply_patch') raw._patchPaths = patchPaths;
      const targetPath =
        patchPaths[0] ||
        input.file_path ||
        input.path ||
        input.Path ||
        input.AbsolutePath ||
        input.TargetFile ||
        '';
      raw.toolCall = {
        name: 'write_file',
        args: {
          ...input,
          ...(targetPath ? { Path: targetPath } : {}),
        },
      };
    } else if (classes.shell.includes(rawTool)) {
      const cmd = splitArgsCommand(input.command || input.cmd || input.CommandLine || input.Command || '');
      raw.toolCall = {
        name: 'run_command',
        args: { ...input, CommandLine: cmd },
      };
    } else if (classes.spawn.includes(rawTool)) {
      const subType = String(input.subagent_type || input.agent_type || input.TypeName || 'self').toLowerCase();
      const typeName =
        subType.includes('explore') || subType.includes('research') || subType.includes('plan')
          ? 'research'
          : 'self';
      const model = input.model || input.Model || 'inherit';
      const prompt = input.message !== undefined ? input.message : input.prompt !== undefined ? input.prompt : input.Prompt !== undefined ? input.Prompt : '';
      raw.toolCall = {
        name: 'invoke_subagent',
        args: {
          ...input,
          TypeName: typeName,
          Model: model,
          Prompt: String(prompt || ''),
        },
      };
    } else {
      raw.toolCall = { name: rawTool, args: { ...input } };
    }
  }

  return raw;
}

/**
 * Cursor hook payloads (design §4.3) mix generic `preToolUse` (`tool_name` +
 * `tool_input`) with event-specific shapes (`beforeShellExecution`,
 * `beforeReadFile`, `subagentStart`, `afterFileEdit`, `beforeSubmitPrompt`).
 * Normalization maps gateable events onto the canonical `toolCall` shape,
 * supports both `offset`/`limit` and `start_line`/`end_line` read slices,
 * and falls back to the session's `lastUserInput` when an event omits prompt text.
 */
const canonicalToolKey = (name) => String(name || '').trim().replace(/[\s_-]+/g, '').toLowerCase();

function normalizeCursorPayload(raw, harness) {
  raw._harness = harness;
  if (raw._rawToolInput === undefined) {
    raw._rawToolInput = raw.tool_input && typeof raw.tool_input === 'object' ? { ...raw.tool_input } : {};
  }
  if (!raw.conversationId) {
    raw.conversationId = raw.conversation_id || raw.conversationId || 'unknown';
  }
  if (!raw.workspacePaths) {
    raw.workspacePaths = Array.isArray(raw.workspace_roots) && raw.workspace_roots.length > 0
      ? raw.workspace_roots : [process.cwd()];
  }
  if (raw.transcriptPath === undefined) raw.transcriptPath = raw.transcript_path || '';
  if (raw.modelName === undefined) raw.modelName = raw.model || '';
  if (raw.lastUserInput === undefined) {
    const directPrompt = typeof raw.prompt === 'string' ? raw.prompt
      : typeof raw.text === 'string' ? raw.text : '';
    if (directPrompt || String(raw.hook_event_name || '') === 'beforeSubmitPrompt') {
      raw.lastUserInput = directPrompt;
    } else {
      raw.lastUserInput = readSession(raw.conversationId)?.lastUserInput || '';
    }
  }

  if (!raw.toolCall) {
    const event = String(raw.hook_event_name || '');
    if (event === 'preToolUse' && raw.tool_name) {
      // Generic tool gate: tool_name/tool_input mirror the Claude-Codex shape.
      const rawTool = String(raw.tool_name || '');
      if (raw._rawToolName === undefined) raw._rawToolName = rawTool;
      const toolKey = canonicalToolKey(rawTool);
      const input = raw.tool_input && typeof raw.tool_input === 'object'
        ? raw.tool_input
        : toolKey === 'applypatch' && typeof raw.tool_input === 'string' ? { input: raw.tool_input } : {};
      raw._rawToolInput = { ...input };
      const classes = adapterFor(harness).toolClasses;
      const matchesClass = (list) => Array.isArray(list) && list.some((entry) => canonicalToolKey(entry) === toolKey);

      if (matchesClass(classes.shell)) {
        const cmd = splitArgsCommand(input.command || input.cmd || '');
        raw.toolCall = { name: 'run_command', args: { ...input, CommandLine: cmd } };
      } else if (matchesClass(classes.read)) {
        const filePath = input.file_path || input.path || input.AbsolutePath || input.Path || input.FilePath || '';
        const args = { ...input, ...(filePath ? { AbsolutePath: filePath, Path: filePath, filePath } : {}) };
        if (input.start_line !== undefined || input.end_line !== undefined) {
          const startLine = Number(input.start_line);
          const endLine = Number(input.end_line);
          if (Number.isFinite(startLine) && startLine > 0) args.StartLine = startLine;
          if (Number.isFinite(endLine) && endLine > 0) args.EndLine = endLine;
        } else if (input.offset !== undefined || input.limit !== undefined) {
          const startLine = Number(input.offset || 1);
          if (Number.isFinite(startLine)) {
            args.StartLine = startLine;
            if (input.limit !== undefined && input.limit !== null && Number(input.limit) > 0) {
              args.EndLine = startLine + Number(input.limit) - 1;
            }
          }
        }
        raw.toolCall = { name: 'read_file', args };
      } else if (matchesClass(classes.write)) {
        const isPatch = toolKey === 'applypatch';
        const patchPaths = isPatch ? extractApplyPatchPaths(input) : [];
        if (isPatch) raw._patchPaths = patchPaths;
        const targetPath = patchPaths[0] || input.file_path || input.path || input.AbsolutePath ||
          input.target_file || input.target_notebook || input.notebook_path ||
          input.Path || input.TargetFile || input.FilePath || '';
        raw.toolCall = { name: 'write_file', args: { ...input, ...(targetPath ? { Path: targetPath } : {}) } };
      } else if (matchesClass(classes.spawn)) {
        const subType = String(input.subagent_type || input.agent_type || 'self').toLowerCase();
        const typeName = subType.includes('explore') || subType.includes('research') || subType.includes('plan')
          ? 'research' : 'self';
        const prompt = input.prompt !== undefined ? input.prompt
          : input.task !== undefined ? input.task
            : input.message !== undefined ? input.message : input.description || '';
        raw.toolCall = {
          name: 'invoke_subagent',
          args: { ...input, TypeName: typeName, Model: input.model || 'inherit', Prompt: String(prompt || '') },
        };
      } else {
        raw.toolCall = { name: rawTool, args: { ...input } };
      }
    } else if (event === 'beforeShellExecution' || event === 'beforeMCPExecution') {
      const cmd = typeof raw.command === 'string' ? raw.command
        : splitArgsCommand(raw.command || raw.tool_input?.command || '');
      raw.toolCall = { name: 'run_command', args: { ...raw._rawToolInput, CommandLine: cmd } };
      if (raw.tool_name !== undefined && raw._rawToolName === undefined) raw._rawToolName = raw.tool_name;
    } else if (event === 'afterFileEdit') {
      const filePath = raw.file_path || raw.tool_input?.file_path || '';
      raw.toolCall = {
        name: 'write_file',
        args: { ...(filePath ? { Path: filePath } : {}) },
        observeOnly: true,
      };
    } else if (event === 'beforeReadFile') {
      const filePath = raw.file_path || raw.tool_input?.file_path || '';
      raw.toolCall = {
        name: 'read_file',
        args: { ...(filePath ? { AbsolutePath: filePath, Path: filePath, filePath } : {}) },
        observeOnly: true,
      };
    }
  }
  return raw;
}

const HARNESS_NORMALIZERS = {
  claude: normalizeClaudeCodexPayload,
  codex: normalizeClaudeCodexPayload,
  cursor: normalizeCursorPayload,
};

/* ------------------------------------------------------------------ input */

function readStdinSync(timeoutMs = 2000) {
  const chunks = [];
  const buf = Buffer.allocUnsafe(65536);
  const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      const n = fs.readSync(0, buf, 0, buf.length, null);
      if (n === 0) break;
      chunks.push(Buffer.from(buf.subarray(0, n)));
    } catch (err) {
      if (err && (err.code === 'EAGAIN' || err.code === 'EWOULDBLOCK')) {
        if (Date.now() >= deadline) break;
        Atomics.wait(sleepBuf, 0, 0, 5);
        continue;
      }
      if (err && err.code === 'EOF') break;
      throw err;
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function readPayload() {
  HARNESS = 'antigravity';
  try {
    if (process.stdin.isTTY) return {};
    const raw = readStdinSync();
    if (!raw || !raw.trim()) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    HARNESS = detectHarness(parsed);
    return normalizeIncomingPayload(parsed, HARNESS);
  } catch {
    HARNESS = 'antigravity';
    return {};
  }
}

export function getArgs(payload) {
  const args = payload && payload.toolCall && payload.toolCall.args;
  return args && typeof args === 'object' ? args : {};
}

export function toolName(payload) {
  return String((payload && payload.toolCall && payload.toolCall.name) || '');
}

export function lastUserInput(payload) {
  return String((payload && payload.lastUserInput) || '');
}

export function mentions(payload, token) {
  return lastUserInput(payload).toLowerCase().includes(String(token).toLowerCase());
}

/**
 * A hook running inside a sub-agent can be identified three ways, in order:
 *   1. `parentConversationId` / `callerContext.parentConversationId` (contract);
 *   2. the conversation transcript: a sub-agent's step 0 is a SYSTEM message
 *      carrying `[Message] ... sender=<parent>` (verified on 41 real Antigravity
 *      transcripts: main conversations start with USER_EXPLICIT/USER_INPUT);
 *   3. only when the transcript does not exist yet, a `[FLASH-WORKER]` /
 *      `[ARGON-CONTRACT]` prefix in lastUserInput.
 *
 * The transcript is authoritative when readable, because `lastUserInput` is the
 * *user's* message for a main agent and a user may paste those tokens.
 */
const PARENT_SENDER_RE = /\bsender=([a-zA-Z0-9._:-]+)/;
const PARENT_MARKER_RE = /\[(?:BATON|PRO)-PARENT:([^\]]+)\]/;
const workerParentId = (text) => text.match(PARENT_MARKER_RE)?.[1]?.trim() || text.match(PARENT_SENDER_RE)?.[1] || '';

function transcriptIdentity(rawPath) {
  try {
    if (!rawPath || typeof rawPath !== 'string' || !fs.existsSync(rawPath)) return null;
    const fd = fs.openSync(rawPath, 'r');
    let text;
    try {
      const buf = Buffer.alloc(65536);
      const bytesRead = fs.readSync(fd, buf, 0, 65536, 0);
      text = buf.toString('utf8', 0, bytesRead);
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore close error */
      }
    }

    if (!text.trim()) return null;

    const lines = text.split(/\r?\n/).filter(Boolean);
    let parsedAnyStep = false;

    for (let i = 0; i < Math.min(lines.length, 10); i += 1) {
      let step = null;
      try {
        step = JSON.parse(lines[i]);
      } catch {
        const srcMatch = lines[i].match(/"source"\s*:\s*"([^"]+)"/);
        if (srcMatch) {
          // Preserve markers when the first SYSTEM line exceeds the 64 KB read.
          step = { source: srcMatch[1], content: lines[i] };
        }
      }

      if (step && typeof step === 'object') {
        parsedAnyStep = true;
        const source = String(step.source || '');
        if (source === 'USER_EXPLICIT' || source === 'USER_INPUT') {
          return { verdict: false, parentId: '' };
        }
        if (source === 'SYSTEM_SDK') {
          continue;
        }
        if (source === 'SYSTEM') {
          const content = typeof step.content === 'string' ? step.content : JSON.stringify(step.content || '');
          if (
            content.includes('[Message]') ||
            content.includes('sender=') ||
            WORKER_MARKER_RE.test(content)
          ) {
            return { verdict: true, parentId: workerParentId(content) };
          }
        }
      }
    }

    if (!parsedAnyStep) {
      if ((text.includes('<SYSTEM_MESSAGE>') && (text.includes('[Message]') || text.includes('sender='))) ||
          WORKER_MARKER_RE.test(text)) {
        return { verdict: true, parentId: workerParentId(text) };
      }
    }

    return { verdict: false, parentId: '' };
  } catch {
    return null;
  }
}

function transcriptVerdict(rawPath) {
  return transcriptIdentity(rawPath)?.verdict ?? null;
}

export function isSubAgent(payload) {
  try {
    const p = payload || {};
    const convId = String((p && p.conversationId) || '');
    const isDoctor = convId === 'doctor-test' || convId.startsWith('doctor-') || Boolean(readBatonEnv('TEST', { legacy: ['ARGON_TEST'] }));
    const sess = convId && convId !== 'unknown' ? readSession(convId) : {};
    const ctx = p.callerContext;
    const parent = p.parentConversationId || (ctx && typeof ctx === 'object' && ctx.parentConversationId);
    const remember = (evidence, parentId = '') => {
      const resolvedParent = parentId || sess.parentConversationId ||
        (!isDoctor && HARNESS === 'antigravity' ? recoverSubagentParent(convId) : '');
      if (sess.isSubAgent === true && sess.subagentEvidence === evidence &&
          (!resolvedParent || sess.parentConversationId === String(resolvedParent))) return;
      if (convId && convId !== 'unknown' && !isDoctor && HARNESS === 'antigravity') {
        if (parentId && !sess.subagentEvidence) checkAndClaimSubagent(convId, String(parentId));
        updateSession(convId, (state) => {
          state.isSubAgent = true;
          state.subagentEvidence = evidence;
          if (resolvedParent) state.parentConversationId = String(resolvedParent);
        });
      }
    };

    if (parent) {
      remember('parent', parent);
      return true;
    }

    const identity = HARNESS === 'antigravity' ? transcriptIdentity(p.transcriptPath) : null;
    const verdict = identity?.verdict ?? null;
    if (verdict === true) {
      remember('transcript', identity.parentId);
      return true;
    }
    if (verdict === false) {
      if (convId && convId !== 'unknown' && !isDoctor && (sess.isSubAgent !== false || sess.subagentEvidence)) {
        updateSession(convId, (s) => {
          s.isSubAgent = false;
          delete s.subagentEvidence;
          delete s.parentConversationId;
        });
      }
      return false;
    }

    // Ignore legacy cached positives: they may have come from the global spawn
    // heuristic. Newly cached roles carry their actual source of evidence.
    const input = String(p.lastUserInput || '');
    const senderParent = workerParentId(input);
    const contractInput =
      (input.includes('<SYSTEM_MESSAGE>') && (input.includes('[Message]') || input.includes('sender='))) ||
      WORKER_PREFIX_RE.test(input) ||
      WORKER_APPEND_RE.test(input);
    if (!isDoctor && sess.isSubAgent === true && sess.subagentEvidence) {
      remember(sess.subagentEvidence, sess.parentConversationId || (contractInput ? senderParent : ''));
      return true;
    }

    // Cold-start sub-agent: system message wrapper or prefixed/appended contract marker.
    if (contractInput) {
      remember('contract', senderParent);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------- mode */

/**
 * off     -> do nothing at all (still logs nothing)
 * shadow  -> compute the decision, log it, but never change behaviour
 * enforce -> apply
 * Resolution order: BATON_MODE env > PRO_MODE env > ARGON_MODE env > .state/mode.json > "enforce".
 */
export function currentMode(env = process.env) {
  const fromEnv = String(readBatonEnv('MODE', { env, legacy: ['ARGON_MODE'] }) || '').trim().toLowerCase();
  if (MODES.has(fromEnv)) return fromEnv;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'mode.json'), 'utf8'));
    const m = String((cfg && cfg.mode) || '').trim().toLowerCase();
    if (MODES.has(m)) return m;
  } catch {
    /* no config -> default */
  }
  return 'enforce';
}

let initializedStateDir = '';

export function ensureStateDir() {
  if (initializedStateDir === STATE_DIR) return;
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    fs.mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
    initializedStateDir = STATE_DIR;
  } catch {
    /* read-only install: logging becomes a no-op */
  }
}

export const PROTECTED_STATE_FILES = Object.freeze([
  'mode.json',
  'bypass-turn.json',
  'fanout-settings.json',
  'task-tier.json',
  'orchestrator-mode.json',
  'worker-settings.json',
  'subagent-routing.json',
  'external-agent.json',
]);

export const PROTECTED_STATE_RE = new RegExp(
  `\\b(?:${PROTECTED_STATE_FILES.map((name) => name.replace(/\./g, '\\.')).join('|')})\\b`,
  'i',
);

export function isProtectedStateFile(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/');
  const base = path.basename(normalized).toLowerCase();
  return PROTECTED_STATE_FILES.includes(base);
}

const DISARMED_BYPASS_TURN = Object.freeze({
  armed: false,
  armedAt: 0,
  expiresAt: 0,
  remainingMs: 0,
  source: '',
});

export function readBypassTurn(now = Date.now()) {
  try {
    const data = JSON.parse(fs.readFileSync(BYPASS_TURN_FILE, 'utf8'));
    const armedAt = Number(data && data.armedAt);
    const ttlMs = Number(data && data.ttlMs);
    if (!Number.isFinite(armedAt) || armedAt <= 0 || !Number.isFinite(ttlMs) || ttlMs <= 0) {
      return { ...DISARMED_BYPASS_TURN };
    }
    const expiresAt = armedAt + ttlMs;
    const remainingMs = expiresAt - now;
    if (remainingMs <= 0) {
      return { ...DISARMED_BYPASS_TURN };
    }
    return {
      armed: true,
      armedAt,
      expiresAt,
      remainingMs,
      source: String((data && data.source) || ''),
    };
  } catch {
    return { ...DISARMED_BYPASS_TURN };
  }
}

export function armBypassTurn({ ttlMs = BYPASS_TURN_TTL_MS, source = 'panel', now = Date.now() } = {}) {
  ensureStateDir();
  const effectiveNow = Number.isFinite(Number(now)) && Number(now) > 0 ? Number(now) : Date.now();
  const effectiveTtl = Number.isFinite(Number(ttlMs)) ? Number(ttlMs) : BYPASS_TURN_TTL_MS;
  const effectiveSource = String(source || 'panel');
  safeWriteFileSync(
    BYPASS_TURN_FILE,
    JSON.stringify({ armedAt: effectiveNow, ttlMs: effectiveTtl, source: effectiveSource }, null, 2)
  );
  return readBypassTurn(effectiveNow);
}

export function clearBypassTurn() {
  try {
    fs.unlinkSync(BYPASS_TURN_FILE);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      /* ignore */
    }
  }
  return { armed: false };
}

export function consumeBypassTurn(convId = '', now = Date.now()) {
  void convId;
  const lockFile = `${BYPASS_TURN_FILE}.lock`;
  ensureStateDir();
  if (!acquireLock(lockFile, 1000)) {
    return { consumed: false, source: '' };
  }
  try {
    const state = readBypassTurn(now);
    if (!state.armed) {
      return { consumed: false, source: '' };
    }
    try {
      fs.unlinkSync(BYPASS_TURN_FILE);
    } catch {
      /* ignore */
    }
    return { consumed: true, source: state.source };
  } finally {
    releaseLock(lockFile);
  }
}

export function userRequestsDirect(payload) {
  return /\[DIRECT\]/i.test(lastUserInput(payload));
}

function defaultMetrics(parsed) {
  const p = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  return {
    version: 1,
    totals: p.totals && typeof p.totals === 'object' && !Array.isArray(p.totals) ? p.totals : {},
    daily: p.daily && typeof p.daily === 'object' && !Array.isArray(p.daily) ? p.daily : {},
    sessions: p.sessions && typeof p.sessions === 'object' && !Array.isArray(p.sessions) ? p.sessions : {},
  };
}

export function readMetrics() {
  try {
    return defaultMetrics(JSON.parse(fs.readFileSync(METRICS_FILE, 'utf8')));
  } catch {
    return defaultMetrics(null);
  }
}

export function recordMetric(delta = {}, { convId = '', now = Date.now() } = {}) {
  ensureStateDir();
  const lockFile = `${METRICS_FILE}.lock`;
  if (!acquireLock(lockFile, 800)) return false;
  try {
    const metrics = readMetrics();
    const dayKey = new Date(now).toISOString().slice(0, 10);
    if (!metrics.daily[dayKey] || typeof metrics.daily[dayKey] !== 'object' || Array.isArray(metrics.daily[dayKey])) {
      metrics.daily[dayKey] = {};
    }
    const conv8 = String(convId || '').trim().slice(0, 8);
    if (conv8) {
      if (!metrics.sessions[conv8] || typeof metrics.sessions[conv8] !== 'object' || Array.isArray(metrics.sessions[conv8])) {
        metrics.sessions[conv8] = {};
      }
      metrics.sessions[conv8].updatedAt = now;
      metrics.sessions[conv8].harness = HARNESS;
    }
    if (delta && typeof delta === 'object') {
      for (const [k, v] of Object.entries(delta)) {
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        metrics.totals[k] = (Number(metrics.totals[k]) || 0) + v;
        metrics.daily[dayKey][k] = (Number(metrics.daily[dayKey][k]) || 0) + v;
        if (conv8) {
          metrics.sessions[conv8][k] = (Number(metrics.sessions[conv8][k]) || 0) + v;
        }
      }
    }
    const dayKeys = Object.keys(metrics.daily).sort();
    if (dayKeys.length > 14) {
      for (const oldKey of dayKeys.slice(0, dayKeys.length - 14)) {
        delete metrics.daily[oldKey];
      }
    }
    const sessEntries = Object.entries(metrics.sessions);
    if (sessEntries.length > 50) {
      sessEntries.sort((a, b) => (Number(b[1]?.updatedAt) || 0) - (Number(a[1]?.updatedAt) || 0));
      const kept = {};
      for (const [id, data] of sessEntries.slice(0, 50)) kept[id] = data;
      metrics.sessions = kept;
    }
    return safeWriteFileSync(METRICS_FILE, JSON.stringify(metrics, null, 2));
  } catch {
    return false;
  } finally {
    releaseLock(lockFile);
  }
}

function defaultRuntimeStatus(parsed) {
  const p = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  return {
    ...p,
    orchestrator: p.orchestrator && typeof p.orchestrator === 'object' && !Array.isArray(p.orchestrator) ? p.orchestrator : null,
    routeFallback: p.routeFallback && typeof p.routeFallback === 'object' && !Array.isArray(p.routeFallback) ? p.routeFallback : null,
    updatedAt: Number(p.updatedAt) || 0,
  };
}

export function readRuntimeStatus() {
  try {
    return defaultRuntimeStatus(JSON.parse(fs.readFileSync(RUNTIME_STATUS_FILE, 'utf8')));
  } catch {
    return defaultRuntimeStatus(null);
  }
}

export function updateRuntimeStatus(mutatorOrPatch) {
  ensureStateDir();
  const lockFile = `${RUNTIME_STATUS_FILE}.lock`;
  if (!acquireLock(lockFile, 1000)) return null;
  try {
    const current = readRuntimeStatus();
    let next;
    if (typeof mutatorOrPatch === 'function') {
      next = mutatorOrPatch(current);
      if (next === undefined) next = current;
    } else if (mutatorOrPatch && typeof mutatorOrPatch === 'object' && !Array.isArray(mutatorOrPatch)) {
      next = { ...current, ...mutatorOrPatch };
    } else {
      next = current;
    }
    const finalStatus = defaultRuntimeStatus({ ...next, updatedAt: Date.now() });
    return safeWriteFileSync(RUNTIME_STATUS_FILE, JSON.stringify(finalStatus, null, 2)) ? finalStatus : null;
  } catch {
    return null;
  } finally {
    releaseLock(lockFile);
  }
}

export function clearRouteFallbackStatus() {
  updateRuntimeStatus({ routeFallback: null });
  let clearedSessions = 0;
  try {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const files = fs.existsSync(SESSION_DIR) ? fs.readdirSync(SESSION_DIR) : [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const fullPath = path.join(SESSION_DIR, file);
      try {
        const st = fs.statSync(fullPath);
        if (st.mtimeMs < cutoff) continue;
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || !parsed.routeFallback) continue;
        const convId = file.slice(0, -5);
        let didClear = false;
        const updated = updateSession(convId, (s) => {
          if (s.routeFallback !== null) {
            s.routeFallback = null;
            didClear = true;
          }
        });
        if (updated && didClear) clearedSessions += 1;
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
  return { cleared: true, clearedSessions };
}

function isDeadOrCorruptLock(lockPath) {
  try {
    const owner = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    if (!owner || !Number.isInteger(owner.pid) || owner.pid <= 0) return true;
    try {
      process.kill(owner.pid, 0);
      return false;
    } catch (err) {
      return Boolean(err && err.code === 'ESRCH');
    }
  } catch {
    return true;
  }
}

function isLockStale(lockPath, now, staleMs = 5000) {
  const st = fs.statSync(lockPath);
  if (now - st.mtimeMs > staleMs) return true;
  return isDeadOrCorruptLock(lockPath);
}

function listLockFiles() {
  const results = [];
  for (const dir of [STATE_DIR, SESSION_DIR]) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        if (file.endsWith('.lock')) results.push(path.join(dir, file));
      }
    } catch {
      /* ignore */
    }
  }
  return results;
}

function hasNonEmptyBatchClaims(parsed) {
  const claims = parsed && parsed.batchFileClaims;
  return Boolean(claims && typeof claims === 'object' && !Array.isArray(claims) && Object.keys(claims).length > 0);
}

export function inspectLocks(now = Date.now()) {
  let totalLocks = 0;
  let staleLocks = 0;
  for (const lockPath of listLockFiles()) {
    try {
      const stale = isLockStale(lockPath, now, 3000);
      totalLocks += 1;
      if (stale) staleLocks += 1;
    } catch {
      /* ignore vanished lock */
    }
  }
  const buildLockActive = fs.existsSync(BUILD_LOCK_FILE);
  let activeBatchClaimsSessions = 0;
  try {
    if (fs.existsSync(SESSION_DIR)) {
      for (const file of fs.readdirSync(SESSION_DIR)) {
        if (!file.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, file), 'utf8'));
          if (hasNonEmptyBatchClaims(parsed)) activeBatchClaimsSessions += 1;
        } catch {
          /* ignore */
        }
      }
    }
  } catch {
    /* ignore */
  }
  return { totalLocks, staleLocks, buildLockActive, activeBatchClaimsSessions };
}

export function cleanStaleLocks({ includeBatchClaims = false, forceAllClaims = false, forceStaleMs = 3000, now = Date.now() } = {}) {
  let removedLocks = 0;
  let remainingLocks = 0;
  for (const lockPath of listLockFiles()) {
    try {
      if (isLockStale(lockPath, now, forceStaleMs)) {
        try {
          fs.unlinkSync(lockPath);
          removedLocks += 1;
        } catch (err) {
          if (!err || err.code !== 'ENOENT') remainingLocks += 1;
        }
      } else {
        remainingLocks += 1;
      }
    } catch {
      /* ignore vanished lock */
    }
  }
  let clearedClaimSessions = 0;
  if (includeBatchClaims) {
    try {
      if (fs.existsSync(SESSION_DIR)) {
        for (const file of fs.readdirSync(SESSION_DIR)) {
          if (!file.endsWith('.json')) continue;
          const fullPath = path.join(SESSION_DIR, file);
          try {
            const st = fs.statSync(fullPath);
            const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
            if (!hasNonEmptyBatchClaims(parsed)) continue;
            if (!forceAllClaims && now - st.mtimeMs <= 5 * 60 * 1000) continue;
            const convId = file.slice(0, -5);
            let cleared = false;
            const updated = updateSession(convId, (s) => {
              if (hasNonEmptyBatchClaims(s)) {
                s.batchFileClaims = {};
                cleared = true;
              }
            });
            if (updated && cleared) clearedClaimSessions += 1;
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      /* ignore */
    }
  }
  return { removedLocks, clearedClaimSessions, remainingLocks };
}

export function pruneStaleSessions() {
  try {
    ensureStateDir();
    const now = Date.now();
    const maxAgeMs = 14 * 24 * 60 * 60 * 1000;
    const files = fs.readdirSync(SESSION_DIR);
    for (const file of files) {
      if (!file.endsWith('.json') && !file.endsWith('.lock')) continue;
      const fullPath = path.join(SESSION_DIR, file);
      try {
        const st = fs.statSync(fullPath);
        if (now - st.mtimeMs <= maxAgeMs) continue;
        if (file.endsWith('.lock') && !isDeadOrCorruptLock(fullPath)) continue;
        fs.unlinkSync(fullPath);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------- exemptions & path */

export const EXEMPT_SEGMENTS = new Set([
  'node_modules', '.git', 'dist', 'build', 'coverage', '.next', '.nuxt', '.cache', 'vendor', '__pycache__',
  'venv', '.venv', '.tox', 'target', '.yarn', '.pnpm-store',
]);
export const EXEMPT_BASENAMES = new Set([
  'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'cargo.lock', 'go.sum', 'poetry.lock', 'composer.lock',
  'changelog.md', 'license', 'license.md', 'notice',
]);
export const EXEMPT_SUFFIXES = ['.min.js', '.min.css', '.map', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico'];

export function pickPath(args) {
  const keys = ['AbsolutePath', 'AbsolutePathUri', 'Path', 'FilePath', 'TargetFile', 'TargetFileUri', 'Uri', 'absolutePath'];
  for (const key of keys) {
    const value = args && args[key];
    if (value && typeof value === 'string') return value;
  }
  return '';
}

export function isExemptPath(file, payload) {
  if (!file || typeof file !== 'string') return false;
  const lower = file.toLowerCase();
  const segments = lower.split(/[\\/]+/);
  if (segments.some((segment) => EXEMPT_SEGMENTS.has(segment))) return true;
  const unified = lower.replace(/\\/g, '/');
  if (
    unified.includes('/.gemini/antigravity/') ||
    unified.includes('/.gemini/antigravity-cli/') ||
    unified.includes('/.gemini/antigravity-ide/') ||
    unified.includes('/.system_generated/')
  ) {
    return true;
  }
  try {
    const normState = path.resolve(STATE_DIR);
    const normFile = path.resolve(file);
    const rel = path.relative(normState, normFile);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
      if (isProtectedStateFile(file)) return false;
      return true;
    }
  } catch {
    /* ignore */
  }
  const rawArtifactDir = String((payload && payload.artifactDirectoryPath) || '').trim();
  if (rawArtifactDir) {
    try {
      const normArtifact = path.resolve(rawArtifactDir);
      const normFile = path.resolve(file);
      const rel = path.relative(normArtifact, normFile);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) return true;
    } catch {
      /* ignore */
    }
  }
  const base = basenameOf(file);
  if (EXEMPT_BASENAMES.has(base)) return true;
  return EXEMPT_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/* ------------------------------------------------------------------- logs */

/** Mask credentials/tokens in log strings */
export function maskSecrets(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+/gi, '$1***')
    .replace(/\b(sk-[A-Za-z0-9]{20,})\b/g, 'sk-***')
    .replace(/\b(ghp_[A-Za-z0-9]{20,})\b/g, 'ghp_***')
    .replace(/((?:password|passwd|secret|token|api_key|apiKey)\s*[:=]\s*)(["'])([^"']*)\2/gi, '$1$2***$2')
    .replace(/((?:password|passwd|secret|token|api_key|apiKey)\s*[:=]\s*)[^\s;&|'"]+/gi, '$1***');
}

/** Hooks call this once so every log line carries the conversation id. */

export function setContext(payload) {
  CTX = payload || null;
  if (payload && typeof payload === 'object') {
    HARNESS = payload._harness || detectHarness(payload);
  } else {
    HARNESS = 'antigravity';
  }
}

export function logDecision(entry) {
  if (entry && entry.action === 'pass' && entry.mode !== 'shadow' && !readBatonEnv('LOG_PASS')) return;
  try {
    ensureStateDir();
    const conv = CTX && CTX.conversationId ? String(CTX.conversationId).slice(0, 8) : '';
    const safeEntry = { ...entry };
    if (typeof safeEntry.command === 'string') {
      safeEntry.command = maskSecrets(safeEntry.command);
    }
    if (typeof safeEntry.reason === 'string') {
      safeEntry.reason = maskSecrets(safeEntry.reason);
    }
    const record = {
      ts: new Date().toISOString(),
      ...(conv ? { conv } : {}),
      harness: HARNESS,
      ...((readBatonEnv('TEST', { legacy: ['ARGON_TEST'] }) === '1') ? { test: true } : {}),
      ...safeEntry,
    };
    try {
      const st = fs.statSync(LOG_FILE);
      if (st.size > MAX_LOG_BYTES) {
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
        const hex = randomBytes(2).toString('hex');
        fs.renameSync(LOG_FILE, path.join(STATE_DIR, `decisions.archive-${stamp}-${hex}.jsonl`));
        const archives = fs.readdirSync(STATE_DIR)
          .filter((f) => /^decisions\.archive-.*\.jsonl$/.test(f))
          .map((f) => {
            const p = path.join(STATE_DIR, f);
            let mtimeMs = 0;
            try { mtimeMs = fs.statSync(p).mtimeMs; } catch { /* ignore */ }
            return { name: f, path: p, mtimeMs };
          })
          .sort((a, b) => (b.mtimeMs - a.mtimeMs) || b.name.localeCompare(a.name));
        for (const old of archives.slice(5)) {
          try { fs.unlinkSync(old.path); } catch { /* ignore */ }
        }
      }
    } catch {
      /* first write */
    }
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
  } catch {
    /* never let logging break a hook */
  }
}

function extractInjectStepsText(injectSteps) {
  if (!Array.isArray(injectSteps) || injectSteps.length === 0) return '';
  const parts = [];
  for (const step of injectSteps) {
    if (!step || typeof step !== 'object') continue;
    if (typeof step.ephemeralMessage === 'string' && step.ephemeralMessage.trim()) {
      parts.push(step.ephemeralMessage.trim());
    } else if (step.systemMessage && typeof step.systemMessage === 'object') {
      const sysMsg =
        typeof step.systemMessage.systemMessage === 'string' &&
        step.systemMessage.systemMessage.trim()
          ? step.systemMessage.systemMessage.trim()
          : step.systemMessage.renderInfo &&
              typeof step.systemMessage.renderInfo.markdown === 'string'
            ? step.systemMessage.renderInfo.markdown.trim()
            : '';
      if (sysMsg) parts.push(sysMsg);
    }
  }
  return parts.join('\n\n');
}

export function translateOutput(obj) {
  if (HARNESS !== 'claude' && HARNESS !== 'codex') {
    return obj;
  }

  const out = obj && typeof obj === 'object' ? obj : {};
  const ctx = CTX && typeof CTX === 'object' ? CTX : {};
  const eventName = String(ctx.hook_event_name || ctx.hookEventName || '');
  if (eventName === 'PostToolUse') {
    const parts = [];
    if (typeof out.additionalContext === 'string' && out.additionalContext.trim()) {
      parts.push(out.additionalContext.trim());
    }
    const stepsText = extractInjectStepsText(out.injectSteps);
    if (stepsText) parts.push(stepsText);
    const additionalContext = parts.join('\n\n');
    return additionalContext
      ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }
      : {};
  }

  const isPreToolUse =
    eventName === 'PreToolUse' ||
    out.decision === 'deny' ||
    out.decision === 'allow' ||
    Boolean(!eventName && (ctx._rawToolName || ctx.tool_name));

  if (isPreToolUse) {
    if (out.decision === 'deny') {
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: String(out.reason || ''),
        },
      };
    }

    if (out.decision === 'allow' && out.overwrite && typeof out.overwrite === 'object') {
      const rawInput =
        ctx._rawToolInput && typeof ctx._rawToolInput === 'object' ? ctx._rawToolInput : {};
      const rawTool = String(ctx._rawToolName || ctx.tool_name || '');
      const updatedInput = { ...rawInput };

      if (
        rawTool === 'Read' ||
        rawTool === 'read_file' ||
        rawTool === 'view_file' ||
        'file_path' in rawInput
      ) {
        const hasStart = out.overwrite.StartLine !== undefined;
        const hasEnd = out.overwrite.EndLine !== undefined;
        if (hasStart || hasEnd) {
          const start = hasStart
            ? Number(out.overwrite.StartLine)
            : Number(
                rawInput.offset ??
                  (ctx.toolCall && ctx.toolCall.args && ctx.toolCall.args.StartLine) ??
                  1
              );
          if (Number.isFinite(start)) {
            updatedInput.offset = start;
          }
          if (hasEnd) {
            const end = Number(out.overwrite.EndLine);
            if (Number.isFinite(end) && Number.isFinite(start)) {
              updatedInput.limit = Math.max(1, end - start + 1);
            }
          }
        }
      } else if (
        rawTool === 'Task' ||
        rawTool === 'Agent' ||
        rawTool === 'spawn_agent' ||
        rawTool === 'invoke_subagent'
      ) {
        if (out.overwrite.Model !== undefined) {
          updatedInput.model = out.overwrite.Model;
        }
        const nextPrompt =
          out.overwrite.Prompt !== undefined ? out.overwrite.Prompt : out.overwrite.prompt;
        if (nextPrompt !== undefined) {
          const promptField = rawTool === 'spawn_agent' && 'message' in rawInput ? 'message' : 'prompt';
          updatedInput[promptField] = nextPrompt;
        }
      } else {
        Object.assign(updatedInput, out.overwrite);
      }

      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'allow',
          updatedInput,
        },
      };
    }

    return {};
  }

  const text = extractInjectStepsText(out.injectSteps);
  if (text) {
    return {
      hookSpecificOutput: {
        hookEventName: eventName || 'UserPromptSubmit',
        additionalContext: text,
      },
    };
  }

  return {};
}

export function output(obj) {
  try {
    process.stdout.write(JSON.stringify(translateOutput(obj)));
  } catch {
    /* ignore */
  }
}

export const ALLOW = Object.freeze({ decision: 'allow' });

/* -------------------------------------------------------------- file info */

/**
 * Line count + size for a file. Reads at most 512 KB: for bigger files the
 * returned `lines` is a lower bound and `truncated` is true.
 */
export function fileInfo(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return { exists: false };
    const cap = Math.min(st.size, 512 * 1024);
    const fd = fs.openSync(file, 'r');
    let buf;
    try {
      buf = Buffer.alloc(cap);
      const n = fs.readSync(fd, buf, 0, cap, 0);
      buf = buf.subarray(0, n);
    } finally {
      fs.closeSync(fd);
    }
    let lines = 0;
    for (let i = 0; i < buf.length; i += 1) if (buf[i] === 10) lines += 1;
    if (buf.length > 0 && buf[buf.length - 1] !== 10) lines += 1;
    const truncated = st.size > cap;
    const avgLineBytes = lines > 0 ? Math.round(buf.length / lines) : st.size;
    const estimatedLines = truncated ? Math.round(st.size / Math.max(avgLineBytes, 35)) : lines;
    return { exists: true, bytes: st.size, lines: estimatedLines, avgLineBytes, truncated };
  } catch {
    return { exists: false };
  }
}

export function readTail(file, maxBytes = 512 * 1024) {
  const st = fs.statSync(file);
  const start = Math.max(0, st.size - maxBytes);
  const len = st.size - start;
  if (len <= 0) return '';
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, start);
    return buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/* ------------------------------------------------------------------ paths */

const WINDOWS_ABS = /^[a-zA-Z]:[\\/]/;

export function resolvePath(raw, payload) {
  let p = String(raw || '')
    .trim()
    .replace(/^\\?["'`]+|\\?["'`]+$/g, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  if (!p) return '';
  if (p.toLowerCase().startsWith('file:')) {
    p = p.replace(/^file:\/{2,3}/i, '');
    p = p.replace(/^\/([a-zA-Z]:[\\/])/, '$1');
    try {
      p = decodeURIComponent(p);
    } catch {
      /* keep raw */
    }
  }
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  if (WINDOWS_ABS.test(p) || path.isAbsolute(p)) return path.normalize(p);
  const ws = Array.isArray(payload && payload.workspacePaths) ? payload.workspacePaths[0] : '';
  return ws ? path.resolve(ws, p) : path.resolve(p);
}

export function basenameOf(file) {
  return path.basename(String(file || '')).toLowerCase();
}

/* --------------------------------------------------------------- sessions */

function sanitizeSessionId(conversationId) {
  const id = String(conversationId || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128);
  return /^\.*$/.test(id) ? 'unknown' : id;
}

function sessionFile(conversationId) {
  return path.join(SESSION_DIR, `${sanitizeSessionId(conversationId)}.json`);
}

function sessionLockFile(conversationId) {
  return path.join(SESSION_DIR, `${sanitizeSessionId(conversationId)}.lock`);
}

export function sessionExists(conversationId) {
  if (!conversationId) return false;
  return fs.existsSync(sessionFile(conversationId));
}

function defaultSession(extra = {}) {
  const p = extra && typeof extra === 'object' && !Array.isArray(extra) ? extra : {};
  return {
    currentBatchSpawns: 0,
    currentBatchResearchSpawns: 0,
    lastSpawnAt: 0,
    maxReadsAllowed: 3,
    phase: 'explore',
    auditSliceQuota: 0,
    auditPendingWakeup: false,
    subagentCommands: [],
    activeSubagents: [],
    ...p,
    nativeOrchestrator: Boolean(p.nativeOrchestrator || false),
    nativeOrchestratorSource: p.nativeOrchestratorSource || 'none',
    nativeOrchestratorModel: p.nativeOrchestratorModel || '',
    orchestratorPolicy: p.orchestratorPolicy || 'coexist',
    directBypassTurn: Number(p.directBypassTurn || 0) || 0,
    budgetWriteWarnedTurn: Number(p.budgetWriteWarnedTurn || 0) || 0,
    budgetReadWarnedTurn: Number(p.budgetReadWarnedTurn || 0) || 0,
    glueLinesByFile: p.glueLinesByFile && typeof p.glueLinesByFile === 'object' && !Array.isArray(p.glueLinesByFile) ? p.glueLinesByFile : {},
    routeFallback: p.routeFallback && typeof p.routeFallback === 'object' && !Array.isArray(p.routeFallback) ? p.routeFallback : null,
    routeFallbackWarnedTurn: Number(p.routeFallbackWarnedTurn || 0) || 0,
    consecutiveFailedCmds: Number(p.consecutiveFailedCmds || 0) || 0,
    suggestEscalate: Boolean(p.suggestEscalate || false),
  };
}

export function readSession(conversationId) {
  try {
    const raw = fs.readFileSync(sessionFile(conversationId), 'utf8');
    const parsed = JSON.parse(raw);
    return defaultSession(parsed);
  } catch {
    return defaultSession();
  }
}

export function updateSession(convId, mutatorFn) {
  const lockFile = sessionLockFile(convId);
  ensureStateDir();
  const locked = acquireLock(lockFile);
  // Never run a mutator against an unlocked snapshot. Callers can retry a
  // rejected update instead of silently overwriting another process's work.
  if (!locked) return null;
  try {
    let current;
    try {
      const parsed = JSON.parse(fs.readFileSync(sessionFile(convId), 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      current = defaultSession(parsed);
    } catch (error) {
      // A corrupt or unreadable file must not erase another worker's claims.
      if (error.code !== 'ENOENT') return null;
      current = defaultSession();
    }
    let updated = typeof mutatorFn === 'function' ? mutatorFn(current) : current;
    if (updated === undefined) {
      updated = current;
    }
    const finalData = defaultSession(updated);
    return safeWriteFileSync(sessionFile(convId), JSON.stringify(finalData)) ? finalData : null;
  } catch {
    return null;
  } finally {
    if (locked) {
      releaseLock(lockFile);
    }
  }
}

export function writeSession(conversationId, data) {
  try {
    return updateSession(conversationId, () => data);
  } catch {
    /* ignore */
  }
}
