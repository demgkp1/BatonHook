#!/usr/bin/env node
/**
 * BatonHook zero-dependency OpenAI-compatible local Agent runtime engine.
 *
 * Supports local OpenAI-compatible inference servers (llama.cpp, LM Studio,
 * Ollama, vLLM, etc.) with:
 *   - Server probe & automatic model discovery (/v1/models)
 *   - VRAM concurrency slot semaphore (cross-process + in-process)
 *   - Dual-role sandboxed toolsets (`research` read-only vs `self` controlled write)
 *   - Workspace path boundary + symlink escape + protected state file guard
 *   - Context window compaction and thinking-tag stripping
 *
 * Zero external npm dependencies; Node.js v24 ESM built-ins + ./lib.mjs only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  STATE_DIR,
  acquireLock,
  releaseLock,
  isProtectedStateFile,
} from './lib.mjs';

const DEFAULT_BASE_URL = 'http://127.0.0.1:8080';
const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_CONTEXT_TOKENS = 32_768;
const MAX_VRAM_SLOTS = 4;
const SLOT_PROBE_TIMEOUT_MS = 500;
const SLOT_RETRY_DELAY_MS = 250;

const READ_FILE_MAX_LINES = 250;
const READ_FILE_MAX_BYTES = 24 * 1024;
const READ_FILE_MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const GREP_DEFAULT_MAX_RESULTS = 60;
const GREP_MAX_RESULTS_CAP = 200;
const GREP_LINE_MAX_CHARS = 240;
const GREP_TIMEOUT_MS = 10_000;
const LIST_DIR_MAX_ENTRIES = 200;
const FIND_FILES_MAX_RESULTS = 100;
const RUN_COMMAND_TIMEOUT_MS = 30_000;
const RUN_COMMAND_TAIL_BYTES = 4 * 1024;
const CONTEXT_COMPACT_RATIO = 0.78;
const KEEP_RECENT_TOOL_MESSAGES = 4;

const IGNORED_DIRS = Object.freeze(new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.cache',
  'coverage',
]));

const FALLBACK_PROTECTED_STATE_FILES = Object.freeze([
  'mode.json',
  'bypass-turn.json',
  'fanout-settings.json',
  'task-tier.json',
  'orchestrator-mode.json',
  'worker-settings.json',
  'subagent-routing.json',
  'external-agent.json',
]);

const PROTECTED_STATE_SET = new Set(FALLBACK_PROTECTED_STATE_FILES);
const PROTECTED_STATE_CMD_RE = new RegExp(
  `(?:^|[\\s/"'\\\\=:])(?:${FALLBACK_PROTECTED_STATE_FILES.map((f) => f.replace(/\./g, '\\.')).join('|')})(?:$|[\\s/"'\\\\;:,|&)])`,
  'i',
);

const CATASTROPHIC_CMD_RE = [
  /(?:^|[;&|()\s])rm\s+[^\n]*(?:-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive[^\n]*--force|--force[^\n]*--recursive)[^\n]*(?:\s+\/(?:\*|\s|$|[;&|])|\s+~(?:\/|\s|$|[;&|])|\s+\$HOME\b)/i,
  /(?:^|[;&|()\s])mkfs(?:\.[a-z0-9]+)?\b/i,
  /(?:^|[;&|()\s])dd\s+[^\n]*\bof=\/dev\//i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/,
];

const FULL_BUILD_CMD_PATTERNS = [
  { name: 'npm/pnpm/yarn/bun build', re: /(?:^|[;&|()\s])(?:npm|pnpm|bun)\s+run\s+build\b|(?:^|[;&|()\s])yarn\s+(?:run\s+)?build\b/i },
  { name: 'next build', re: /(?:^|[;&|()\s])(?:npx\s+)?next\s+build\b/i },
  { name: 'vite build', re: /(?:^|[;&|()\s])(?:npx\s+)?vite\s+build\b/i },
  { name: 'gradle', re: /(?:^|[;&|()\s])(?:\.\/)?gradlew?(?:\.bat)?\b/i },
  { name: 'maven', re: /(?:^|[;&|()\s])(?:\.\/)?mvnw?(?:\.cmd)?\b/i },
  { name: 'hvigorw', re: /(?:^|[;&|()\s])(?:\.\/)?hvigorw\b/i },
];

const CARGO_UNQUALIFIED_RE = /(?:^|[;&|()\s])cargo\s+(?:build|test)\b([^\n;&|]*)/i;
const CARGO_QUALIFIER_RE = /(?:^|\s)(?:-p|--package|--bin|--test|--example|--lib|--manifest-path)(?:\s|=|$)/;

const inProcessSlotLocks = new Set();

/* --------------------------------------------------------------- utilities */

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatError(err) {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  const causeMsg = err.cause && err.cause !== err
    ? (err.cause.code ? `${err.cause.code}: ${err.cause.message || ''}` : err.cause.message || String(err.cause))
    : '';
  const base = err.message || String(err);
  return causeMsg && !base.includes(causeMsg) ? `${base} (${causeMsg.trim()})` : base;
}

function isProtectedPath(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    if (typeof isProtectedStateFile === 'function' && isProtectedStateFile(filePath)) {
      return true;
    }
  } catch {
    /* fallback below */
  }
  const base = path.basename(filePath).toLowerCase();
  return PROTECTED_STATE_SET.has(base);
}

function normalizeBaseUrl(raw) {
  const input = typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_BASE_URL;
  let parsed;
  try {
    parsed = new URL(input);
  } catch (err) {
    throw new Error(`Invalid baseUrl "${input}": ${err.message}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol in baseUrl "${input}": ${parsed.protocol}`);
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname
    .replace(/\/v1\/chat\/completions$/i, '')
    .replace(/\/v1\/models$/i, '')
    .replace(/\/v1$/i, '');
  return `${parsed.origin}${pathname}`;
}

function extractContextLength(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const candidates = [
    entry.loaded_context_length,
    entry.context_length,
    entry.max_context_length,
    entry.max_model_len,
    entry.n_ctx,
    entry.meta?.n_ctx,
    entry.meta?.n_ctx_train,
  ];
  for (const val of candidates) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      return Math.floor(num);
    }
  }
  return null;
}

function toPosixRelative(rootDir, absPath) {
  const rel = path.relative(rootDir, absPath);
  if (!rel) return '.';
  return rel.split(path.sep).join('/');
}

function truncateTailUtf8(text, maxBytes) {
  const str = String(text || '');
  const buf = Buffer.from(str, 'utf8');
  if (buf.length <= maxBytes) return str;
  const sliced = buf.subarray(buf.length - maxBytes).toString('utf8');
  return `[output truncated, showing last ${maxBytes} bytes]\n${sliced}`;
}

function isBinaryBuffer(buf) {
  const len = Math.min(buf.length, 8192);
  for (let i = 0; i < len; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const pattern = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${pattern}$`, 'i');
}

function atomicWriteFileSync(targetPath, content) {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpFile = path.join(dir, `.${base}.baton-tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(tmpFile, content, 'utf8');
    fs.renameSync(tmpFile, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* ignore */
    }
    throw err;
  }
}

/* ---------------------------------------------------- exported core helpers */

/**
 * Probe an OpenAI-compatible local server via GET /v1/models.
 */
export async function probeLocalServer({
  baseUrl = DEFAULT_BASE_URL,
  apiKey = '',
  timeoutMs = 1500,
} = {}) {
  let normalizedBaseUrl;
  try {
    normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  } catch (err) {
    return {
      ok: false,
      baseUrl: String(baseUrl || ''),
      detectedModel: '',
      models: [],
      contextLength: null,
      error: formatError(err),
    };
  }

  const headers = { Accept: 'application/json' };
  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (trimmedKey) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }

  const effectiveTimeout = Math.max(100, Number(timeoutMs) || 1500);
  try {
    const res = await fetch(`${normalizedBaseUrl}/v1/models`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(effectiveTimeout),
    });

    if (!res.ok) {
      let bodySnippet = '';
      try {
        bodySnippet = (await res.text()).trim().slice(0, 200);
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        baseUrl: normalizedBaseUrl,
        detectedModel: '',
        models: [],
        contextLength: null,
        error: `HTTP ${res.status} ${res.statusText || ''}${bodySnippet ? `: ${bodySnippet}` : ''}`.trim(),
      };
    }

    const payload = await res.json();
    const rawList = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : [];

    const normalizedEntries = [];
    const seenIds = new Set();
    for (const item of rawList) {
      if (!item) continue;
      const id = typeof item === 'string'
        ? item.trim()
        : String(item.id || item.model || item.name || '').trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      normalizedEntries.push({
        id,
        loaded: item?.status?.value === 'loaded' || item?.loaded === true,
        raw: typeof item === 'object' ? item : null,
      });
    }

    const preferred = normalizedEntries.find((m) => m.loaded) || normalizedEntries[0] || null;
    const detectedModel = preferred ? preferred.id : '';
    const contextLength = preferred ? extractContextLength(preferred.raw) : null;

    return {
      ok: true,
      baseUrl: normalizedBaseUrl,
      detectedModel,
      models: normalizedEntries.map((m) => m.id),
      contextLength,
      error: '',
    };
  } catch (err) {
    return {
      ok: false,
      baseUrl: normalizedBaseUrl,
      detectedModel: '',
      models: [],
      contextLength: null,
      error: formatError(err),
    };
  }
}

/**
 * Remove <think>...</think> reasoning blocks and any unclosed leading <think> block.
 */
export function stripThinkingTags(text) {
  if (typeof text !== 'string') return '';
  let out = text.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
  out = out.replace(/^\s*<think\b[^>]*>[\s\S]*$/i, '');
  out = out.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return out.trim();
}

/**
 * Resolve a path safely inside `cwd`, blocking traversal, symlink escapes
 * (including non-existent targets and dangling symlinks), and protected state files.
 */
export function resolveSafeWorkspacePath(cwd, relPath) {
  if (!cwd || typeof cwd !== 'string') {
    throw new Error('Invalid workspace cwd: must be a non-empty string');
  }
  const resolvedCwd = path.resolve(cwd);
  let realCwd;
  try {
    realCwd = fs.realpathSync(resolvedCwd);
  } catch (err) {
    throw new Error(`Workspace directory does not exist or is inaccessible: ${resolvedCwd} (${err.code || err.message})`);
  }

  const inputRel = relPath == null || relPath === '' ? '.' : relPath;
  if (typeof inputRel !== 'string') {
    throw new Error('Invalid target path: must be a string');
  }
  if (inputRel.includes('\0')) {
    throw new Error('Invalid target path: null byte is not allowed');
  }

  const candidate = path.resolve(resolvedCwd, inputRel);

  // Walk upward until an existing path (or symlink) is located so non-existent
  // descendants cannot bypass symlink containment checks.
  const trailingSegments = [];
  let cursor = candidate;
  let resolvedAnchor = null;

  while (true) {
    let lstat = null;
    try {
      lstat = fs.lstatSync(cursor);
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        throw new Error(`Cannot inspect path "${cursor}": ${err.message}`);
      }
    }

    if (lstat) {
      if (lstat.isSymbolicLink()) {
        try {
          resolvedAnchor = fs.realpathSync(cursor);
        } catch (err) {
          throw new Error(`Access denied: dangling or unresolvable symlink "${inputRel}" (${err.code || err.message})`);
        }
      } else {
        resolvedAnchor = fs.realpathSync(cursor);
      }
      break;
    }

    const parent = path.dirname(cursor);
    if (parent === cursor) {
      throw new Error(`Cannot resolve path outside filesystem root: ${inputRel}`);
    }
    trailingSegments.unshift(path.basename(cursor));
    cursor = parent;
  }

  const realTarget = trailingSegments.length > 0
    ? path.join(resolvedAnchor, ...trailingSegments)
    : resolvedAnchor;

  const relFromCwd = path.relative(realCwd, realTarget);
  if (
    relFromCwd === '..' ||
    relFromCwd.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relFromCwd)
  ) {
    throw new Error(`Access denied: path "${inputRel}" escapes workspace "${realCwd}"`);
  }

  if (isProtectedPath(realTarget) || isProtectedPath(candidate)) {
    throw new Error(`Access denied: "${path.basename(realTarget)}" is a protected BatonHook state file`);
  }

  return realTarget;
}

/* ------------------------------------------------------ VRAM slot semaphore */

async function acquireVramSlot(maxConcurrency, deadlineMs) {
  const slotCount = Math.max(1, Math.min(MAX_VRAM_SLOTS, Math.floor(Number(maxConcurrency) || 1)));
  const locksDir = path.join(STATE_DIR, 'locks');
  try {
    fs.mkdirSync(locksDir, { recursive: true });
  } catch {
    /* acquireLock will retry mkdir if needed */
  }

  while (Date.now() < deadlineMs) {
    for (let slot = 0; slot < slotCount; slot += 1) {
      const lockFile = path.join(locksDir, `local-agent-slot-${slot}.lock`);
      if (inProcessSlotLocks.has(lockFile)) {
        continue;
      }
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) return null;
      const probeMs = Math.min(SLOT_PROBE_TIMEOUT_MS, remaining);
      if (acquireLock(lockFile, probeMs)) {
        inProcessSlotLocks.add(lockFile);
        return { lockFile, slot };
      }
    }

    const remaining = deadlineMs - Date.now();
    if (remaining <= 50) return null;
    await sleep(Math.min(SLOT_RETRY_DELAY_MS, remaining));
  }
  return null;
}

function releaseVramSlot(handle) {
  if (!handle || !handle.lockFile) return;
  try {
    releaseLock(handle.lockFile);
  } finally {
    inProcessSlotLocks.delete(handle.lockFile);
  }
}

/* ----------------------------------------------------- command safety guard */

function checkCommandSafety(command) {
  if (typeof command !== 'string' || !command.trim()) {
    return 'Command must be a non-empty string';
  }
  const cmd = command.trim();

  if (PROTECTED_STATE_CMD_RE.test(cmd)) {
    return 'Blocked: command references a protected BatonHook state file';
  }

  for (const re of CATASTROPHIC_CMD_RE) {
    if (re.test(cmd)) {
      return 'Blocked: destructive system command is forbidden';
    }
  }

  for (const rule of FULL_BUILD_CMD_PATTERNS) {
    if (rule.re.test(cmd)) {
      return `Blocked: full-project build command (${rule.name}) is not allowed in local agent sandbox; run a targeted single-file check instead`;
    }
  }

  const cargoMatch = cmd.match(CARGO_UNQUALIFIED_RE);
  if (cargoMatch) {
    const rest = cargoMatch[1] || '';
    if (!CARGO_QUALIFIER_RE.test(rest)) {
      return 'Blocked: unqualified "cargo build/test" is not allowed; specify -p/--package or --test target';
    }
  }

  return '';
}

/* ---------------------------------------------------- sandboxed tool engine */

function toolListDir(realCwd, args) {
  const dirPath = resolveSafeWorkspacePath(realCwd, args?.path || '.');
  let st;
  try {
    st = fs.statSync(dirPath);
  } catch (err) {
    return `Error: directory not found (${err.code || err.message})`;
  }
  if (!st.isDirectory()) {
    return `Error: "${toPosixRelative(realCwd, dirPath)}" is not a directory`;
  }

  const maxDepth = Math.max(1, Math.min(3, Math.floor(Number(args?.max_depth) || 2)));
  const entries = [];
  let truncated = false;

  function walk(currentDir, depth) {
    if (entries.length >= LIST_DIR_MAX_ENTRIES) {
      truncated = true;
      return;
    }
    let items;
    try {
      items = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));

    for (const dirent of items) {
      if (entries.length >= LIST_DIR_MAX_ENTRIES) {
        truncated = true;
        return;
      }
      if (IGNORED_DIRS.has(dirent.name)) continue;
      const full = path.join(currentDir, dirent.name);
      if (isProtectedPath(full)) continue;

      let safePath;
      try {
        safePath = resolveSafeWorkspacePath(realCwd, full);
      } catch {
        continue;
      }

      let isDir = dirent.isDirectory();
      if (dirent.isSymbolicLink()) {
        try {
          isDir = fs.statSync(safePath).isDirectory();
        } catch {
          continue;
        }
      }

      const rel = toPosixRelative(realCwd, safePath);
      entries.push(isDir ? `${rel}/` : rel);
      if (isDir && depth < maxDepth) {
        walk(safePath, depth + 1);
      }
    }
  }

  walk(dirPath, 1);

  if (entries.length === 0) {
    return `Directory "${toPosixRelative(realCwd, dirPath)}" is empty (or contains only ignored entries).`;
  }
  const suffix = truncated ? `\n[truncated at ${LIST_DIR_MAX_ENTRIES} entries; narrow path or max_depth]` : '';
  return `${entries.join('\n')}${suffix}`;
}

function toolFindFiles(realCwd, args) {
  const rootPath = resolveSafeWorkspacePath(realCwd, args?.path || '.');
  let st;
  try {
    st = fs.statSync(rootPath);
  } catch (err) {
    return `Error: path not found (${err.code || err.message})`;
  }
  if (!st.isDirectory()) {
    return `Error: "${toPosixRelative(realCwd, rootPath)}" is not a directory`;
  }

  const rawPattern = typeof args?.pattern === 'string' ? args.pattern.trim() : '*';
  const limit = Math.max(1, Math.min(FIND_FILES_MAX_RESULTS, Math.floor(Number(args?.limit) || FIND_FILES_MAX_RESULTS)));
  const hasWildcard = rawPattern.includes('*') || rawPattern.includes('?');
  const globRe = hasWildcard ? globToRegExp(rawPattern) : null;
  const lowerNeedle = rawPattern.toLowerCase();

  const matches = [];
  let truncated = false;

  function matchesPattern(relPosix, basename) {
    if (!rawPattern || rawPattern === '*') return true;
    if (globRe) {
      return globRe.test(basename) || globRe.test(relPosix);
    }
    return basename.toLowerCase().includes(lowerNeedle) || relPosix.toLowerCase().includes(lowerNeedle);
  }

  function walk(currentDir) {
    if (matches.length >= limit) {
      truncated = true;
      return;
    }
    let items;
    try {
      items = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));

    for (const dirent of items) {
      if (matches.length >= limit) {
        truncated = true;
        return;
      }
      if (IGNORED_DIRS.has(dirent.name)) continue;
      const full = path.join(currentDir, dirent.name);
      if (isProtectedPath(full)) continue;

      let safePath;
      try {
        safePath = resolveSafeWorkspacePath(realCwd, full);
      } catch {
        continue;
      }

      let isDir = dirent.isDirectory();
      if (dirent.isSymbolicLink()) {
        try {
          isDir = fs.statSync(safePath).isDirectory();
        } catch {
          continue;
        }
      }

      if (isDir) {
        walk(safePath);
      } else {
        const rel = toPosixRelative(realCwd, safePath);
        if (matchesPattern(rel, dirent.name)) {
          matches.push(rel);
        }
      }
    }
  }

  walk(rootPath);

  if (matches.length === 0) {
    return `No files matched pattern "${rawPattern}" under "${toPosixRelative(realCwd, rootPath)}".`;
  }
  const suffix = truncated ? `\n[truncated at ${limit} results]` : '';
  return `${matches.join('\n')}${suffix}`;
}

function fallbackNodeGrep(realCwd, targetPath, pattern, include, maxResults) {
  let regex;
  try {
    regex = new RegExp(pattern);
  } catch (err) {
    return `Error: invalid regular expression "${pattern}": ${err.message}`;
  }

  const includeTrimmed = typeof include === 'string' ? include.trim() : '';
  const includeRe = includeTrimmed
    ? (includeTrimmed.includes('*') || includeTrimmed.includes('?') ? globToRegExp(includeTrimmed) : null)
    : null;
  const includeLower = includeTrimmed.toLowerCase();

  const deadline = Date.now() + GREP_TIMEOUT_MS;
  const results = [];
  let truncated = false;

  function matchesInclude(relPosix, base) {
    if (!includeTrimmed) return true;
    if (includeRe) return includeRe.test(base) || includeRe.test(relPosix);
    return base.toLowerCase().includes(includeLower) || relPosix.toLowerCase().includes(includeLower);
  }

  function scanFile(filePath) {
    if (results.length >= maxResults || Date.now() > deadline) {
      truncated = true;
      return;
    }
    if (isProtectedPath(filePath)) return;
    let st;
    try {
      st = fs.statSync(filePath);
    } catch {
      return;
    }
    if (!st.isFile() || st.size > 2 * 1024 * 1024) return;

    const rel = toPosixRelative(realCwd, filePath);
    if (!matchesInclude(rel, path.basename(filePath))) return;

    let buf;
    try {
      buf = fs.readFileSync(filePath);
    } catch {
      return;
    }
    if (isBinaryBuffer(buf)) return;

    const lines = buf.toString('utf8').replace(/\r\n/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (results.length >= maxResults) {
        truncated = true;
        return;
      }
      const line = lines[i];
      if (regex.test(line)) {
        const trimmedLine = line.length > GREP_LINE_MAX_CHARS
          ? `${line.slice(0, GREP_LINE_MAX_CHARS)}...`
          : line;
        results.push(`${rel}:${i + 1}:${trimmedLine}`);
      }
    }
  }

  function walk(dirPath) {
    if (results.length >= maxResults || Date.now() > deadline) {
      truncated = true;
      return;
    }
    let items;
    try {
      items = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of items) {
      if (results.length >= maxResults || Date.now() > deadline) {
        truncated = true;
        return;
      }
      if (IGNORED_DIRS.has(dirent.name)) continue;
      const full = path.join(dirPath, dirent.name);
      if (isProtectedPath(full)) continue;
      let safePath;
      try {
        safePath = resolveSafeWorkspacePath(realCwd, full);
      } catch {
        continue;
      }
      let isDir = dirent.isDirectory();
      if (dirent.isSymbolicLink()) {
        try {
          isDir = fs.statSync(safePath).isDirectory();
        } catch {
          continue;
        }
      }
      if (isDir) {
        walk(safePath);
      } else {
        scanFile(safePath);
      }
    }
  }

  const st = fs.statSync(targetPath);
  if (st.isDirectory()) {
    walk(targetPath);
  } else {
    scanFile(targetPath);
  }

  if (results.length === 0) return 'No matches found.';
  const suffix = truncated ? `\n[truncated at ${maxResults} matches]` : '';
  return `${results.join('\n')}${suffix}`;
}

function toolGrepSearch(realCwd, args) {
  const pattern = typeof args?.pattern === 'string' ? args.pattern : '';
  if (!pattern) {
    return 'Error: "pattern" is required and must be a non-empty string';
  }
  const targetPath = resolveSafeWorkspacePath(realCwd, args?.path || '.');
  try {
    fs.statSync(targetPath);
  } catch (err) {
    return `Error: search path not found (${err.code || err.message})`;
  }

  const maxResults = Math.max(
    1,
    Math.min(GREP_MAX_RESULTS_CAP, Math.floor(Number(args?.max_results) || GREP_DEFAULT_MAX_RESULTS)),
  );
  const include = typeof args?.include === 'string' ? args.include.trim() : '';
  const targetArg = toPosixRelative(realCwd, targetPath);

  const rgArgs = [
    '--line-number',
    '--no-heading',
    '--color', 'never',
    '--max-count', String(maxResults),
    '--glob', '!.git/**',
    '--glob', '!node_modules/**',
    '--glob', '!dist/**',
    '--glob', '!build/**',
    '--glob', '!.next/**',
    '--glob', '!.cache/**',
    '--glob', '!coverage/**',
  ];
  for (const protectedName of FALLBACK_PROTECTED_STATE_FILES) {
    rgArgs.push('--glob', `!**/${protectedName}`);
  }
  if (include) {
    rgArgs.push('--glob', include);
  }
  rgArgs.push('--', pattern, targetArg);

  const res = spawnSync('rg', rgArgs, {
    cwd: realCwd,
    encoding: 'utf8',
    timeout: GREP_TIMEOUT_MS,
    maxBuffer: 2 * 1024 * 1024,
    shell: false,
  });

  if (res.error && res.error.code === 'ENOENT') {
    return fallbackNodeGrep(realCwd, targetPath, pattern, include, maxResults);
  }
  if (res.error && res.error.code === 'ETIMEDOUT') {
    return `Error: grep_search timed out after ${GREP_TIMEOUT_MS}ms; narrow "path" or "include"`;
  }
  if (res.error) {
    return fallbackNodeGrep(realCwd, targetPath, pattern, include, maxResults);
  }

  if (res.status === 1) {
    return 'No matches found.';
  }
  if (res.status !== 0 && !res.stdout) {
    const errText = (res.stderr || '').trim().slice(0, 400);
    return `Error: grep_search failed (exit ${res.status}): ${errText || 'unknown error'}`;
  }

  const rawLines = (res.stdout || '').replace(/\r\n/g, '\n').split('\n').filter(Boolean);
  const outLines = [];
  let truncated = false;
  for (const rawLine of rawLines) {
    if (outLines.length >= maxResults) {
      truncated = true;
      break;
    }
    const colonIdx = rawLine.indexOf(':');
    const candidateFile = colonIdx > 0 ? rawLine.slice(0, colonIdx) : '';
    if (candidateFile && isProtectedPath(candidateFile)) continue;
    const truncatedLine = rawLine.length > GREP_LINE_MAX_CHARS
      ? `${rawLine.slice(0, GREP_LINE_MAX_CHARS)}...`
      : rawLine;
    outLines.push(truncatedLine);
  }

  if (outLines.length === 0) return 'No matches found.';
  const suffix = truncated ? `\n[truncated at ${maxResults} matches]` : '';
  return `${outLines.join('\n')}${suffix}`;
}

function toolReadFile(realCwd, args) {
  if (!args?.path || typeof args.path !== 'string') {
    return 'Error: "path" is required';
  }
  const filePath = resolveSafeWorkspacePath(realCwd, args.path);
  let st;
  try {
    st = fs.statSync(filePath);
  } catch (err) {
    return `Error: file not found (${err.code || err.message})`;
  }
  if (!st.isFile()) {
    return `Error: "${toPosixRelative(realCwd, filePath)}" is not a regular file`;
  }
  if (st.size > READ_FILE_MAX_SOURCE_BYTES) {
    return `Error: file is too large (${st.size} bytes > ${READ_FILE_MAX_SOURCE_BYTES} bytes limit)`;
  }

  const buf = fs.readFileSync(filePath);
  if (isBinaryBuffer(buf)) {
    return `Error: refused to read binary file "${toPosixRelative(realCwd, filePath)}"`;
  }

  const allLines = buf.toString('utf8').replace(/\r\n/g, '\n').split('\n');
  const totalLines = allLines.length;
  const start = Math.max(1, Math.floor(Number(args.start_line) || 1));
  if (start > totalLines) {
    return `File: ${toPosixRelative(realCwd, filePath)} (total ${totalLines} lines; requested start_line=${start} is past EOF)`;
  }

  const rawEnd = args.end_line != null && Number.isFinite(Number(args.end_line))
    ? Math.floor(Number(args.end_line))
    : start + READ_FILE_MAX_LINES - 1;
  const cappedEnd = Math.min(totalLines, Math.max(start, Math.min(rawEnd, start + READ_FILE_MAX_LINES - 1)));

  const outputLines = [];
  let bytesUsed = 0;
  let actualEnd = start - 1;
  let byteTruncated = false;

  for (let lineNo = start; lineNo <= cappedEnd; lineNo += 1) {
    const formatted = `${lineNo}: ${allLines[lineNo - 1]}`;
    const lineBytes = Buffer.byteLength(formatted, 'utf8') + 1;
    if (outputLines.length > 0 && bytesUsed + lineBytes > READ_FILE_MAX_BYTES) {
      byteTruncated = true;
      break;
    }
    outputLines.push(formatted);
    bytesUsed += lineBytes;
    actualEnd = lineNo;
  }

  const rel = toPosixRelative(realCwd, filePath);
  const notes = [];
  if (byteTruncated) notes.push('truncated at 24KB');
  if (actualEnd < totalLines) notes.push(`${totalLines - actualEnd} lines remaining`);
  const noteStr = notes.length > 0 ? ` [${notes.join('; ')}]` : '';

  return `File: ${rel} (lines ${start}-${actualEnd} of ${totalLines})${noteStr}\n${outputLines.join('\n')}`;
}

function toolEditFile(realCwd, args) {
  if (!args?.path || typeof args.path !== 'string') {
    return 'Error: "path" is required';
  }
  if (typeof args.target !== 'string' || args.target.length === 0) {
    return 'Error: "target" must be a non-empty string';
  }
  if (typeof args.replacement !== 'string') {
    return 'Error: "replacement" must be a string';
  }

  const filePath = resolveSafeWorkspacePath(realCwd, args.path);
  let st;
  try {
    st = fs.statSync(filePath);
  } catch (err) {
    return `Error: file not found (${err.code || err.message})`;
  }
  if (!st.isFile()) {
    return `Error: "${toPosixRelative(realCwd, filePath)}" is not a regular file`;
  }

  const buf = fs.readFileSync(filePath);
  if (isBinaryBuffer(buf)) {
    return `Error: refused to edit binary file "${toPosixRelative(realCwd, filePath)}"`;
  }

  const original = buf.toString('utf8');
  const firstIdx = original.indexOf(args.target);
  if (firstIdx === -1) {
    return `Error: target text not found in "${toPosixRelative(realCwd, filePath)}". Read the file first and supply exact matching text including whitespace.`;
  }

  let matchCount = 0;
  let searchFrom = 0;
  while (true) {
    const idx = original.indexOf(args.target, searchFrom);
    if (idx === -1) break;
    matchCount += 1;
    searchFrom = idx + 1;
    if (matchCount > 5) break;
  }
  if (matchCount > 1) {
    return `Error: target text matched ${matchCount > 5 ? 'more than 5' : matchCount} times in "${toPosixRelative(realCwd, filePath)}". Include more surrounding context lines so the match is unique.`;
  }

  const updated = original.slice(0, firstIdx) + args.replacement + original.slice(firstIdx + args.target.length);
  const startLine = original.slice(0, firstIdx).split('\n').length;
  const replacementLines = args.replacement.split('\n').length;
  const endLine = startLine + Math.max(0, replacementLines - 1);

  atomicWriteFileSync(filePath, updated);

  return `Edited ${filePath} (lines L${startLine}-L${endLine}, total ${updated.split('\n').length} lines).`;
}

function toolWriteFile(realCwd, args) {
  if (!args?.path || typeof args.path !== 'string') {
    return 'Error: "path" is required';
  }
  if (typeof args.content !== 'string') {
    return 'Error: "content" must be a string';
  }

  const filePath = resolveSafeWorkspacePath(realCwd, args.path);
  const exists = fs.existsSync(filePath);
  if (exists && args.overwrite !== true) {
    return `Error: file "${toPosixRelative(realCwd, filePath)}" already exists. Set overwrite: true to replace it or use edit_file.`;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  // Re-verify post-mkdir containment in case a parent path changed.
  const verifiedPath = resolveSafeWorkspacePath(realCwd, args.path);
  atomicWriteFileSync(verifiedPath, args.content);

  const totalLines = args.content.length === 0 ? 0 : args.content.replace(/\r\n/g, '\n').split('\n').length;
  return `Wrote ${verifiedPath} (${totalLines} lines, ${Buffer.byteLength(args.content, 'utf8')} bytes).`;
}

function toolRunCommand(realCwd, args) {
  const command = typeof args?.command === 'string' ? args.command.trim() : '';
  const blockedReason = checkCommandSafety(command);
  if (blockedReason) {
    return `Error: ${blockedReason}`;
  }

  const res = spawnSync(command, {
    cwd: realCwd,
    shell: true,
    encoding: 'utf8',
    timeout: RUN_COMMAND_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
  });

  const timedOut = Boolean(res.error && res.error.code === 'ETIMEDOUT');
  const combined = `${res.stdout || ''}${res.stderr ? (res.stdout ? '\n' : '') + res.stderr : ''}`;
  const tail = truncateTailUtf8(combined, RUN_COMMAND_TAIL_BYTES);
  const exitCode = typeof res.status === 'number' ? res.status : (timedOut ? 124 : 1);

  if (timedOut) {
    return `Command timed out after ${RUN_COMMAND_TIMEOUT_MS}ms (exitCode=${exitCode}).\n${tail}`.trim();
  }
  if (res.error) {
    return `Command failed to execute (${res.error.code || res.error.message}).\n${tail}`.trim();
  }
  return `exitCode=${exitCode}\n${tail || '(no output)'}`;
}

/* ----------------------------------------------------- OpenAI tool schemas */

const READ_ONLY_TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: 'List files and subdirectories within workspace (skips .git, node_modules, dist, build, .next, .cache, coverage). Max 200 entries.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative directory path inside workspace (default ".").' },
          max_depth: { type: 'integer', description: 'Traversal depth 1..3 (default 2).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_files',
      description: 'Find files by filename substring or simple wildcard (* / ?). Max 100 results.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Substring or glob pattern (e.g. "*.mjs", "router").' },
          path: { type: 'string', description: 'Relative directory to search under (default ".").' },
          limit: { type: 'integer', description: 'Maximum matches to return (1..100, default 100).' },
        },
        required: ['pattern'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_search',
      description: 'Search text or regex across workspace files with file:line:text output (default max 60 matches).',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regex or literal search pattern.' },
          path: { type: 'string', description: 'Relative file or directory to search (default ".").' },
          include: { type: 'string', description: 'Optional glob filter such as "*.mjs" or "*.ts".' },
          max_results: { type: 'integer', description: 'Maximum matches (default 60, cap 200).' },
        },
        required: ['pattern'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a 1-based line slice of a text file inside workspace (max 250 lines / 24KB per call).',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path to the file.' },
          start_line: { type: 'integer', description: '1-based start line (default 1).' },
          end_line: { type: 'integer', description: '1-based inclusive end line (optional; max 250 lines span).' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
]);

const WRITE_TOOL_SCHEMAS = Object.freeze([
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Atomically replace an exact unique target string in a workspace file and return updated line range.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path to the file to edit.' },
          target: { type: 'string', description: 'Exact existing text to replace (must occur exactly once).' },
          replacement: { type: 'string', description: 'Replacement text.' },
        },
        required: ['path', 'target', 'replacement'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a workspace file atomically. Refuses existing files unless overwrite=true.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path to write.' },
          content: { type: 'string', description: 'Full file content.' },
          overwrite: { type: 'boolean', description: 'Set true to overwrite an existing file (default false).' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
  },
]);

const RUN_COMMAND_TOOL_SCHEMA = Object.freeze({
  type: 'function',
  function: {
    name: 'run_command',
    description: 'Run a targeted single-file verification command inside workspace (30s timeout, last 4KB output; full builds & protected files are blocked).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to execute inside workspace.' },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
});

function buildToolset(role, allowBypass) {
  const schemas = [...READ_ONLY_TOOL_SCHEMAS];
  const handlers = new Map([
    ['list_dir', toolListDir],
    ['find_files', toolFindFiles],
    ['grep_search', toolGrepSearch],
    ['read_file', toolReadFile],
  ]);

  if (role === 'self') {
    schemas.push(...WRITE_TOOL_SCHEMAS);
    handlers.set('edit_file', toolEditFile);
    handlers.set('write_file', toolWriteFile);
    if (allowBypass === true) {
      schemas.push(RUN_COMMAND_TOOL_SCHEMA);
      handlers.set('run_command', toolRunCommand);
    }
  }

  return { schemas, handlers };
}

/* ----------------------------------------------------------- system prompts */

function buildSystemPrompt(role, realCwd, allowBypass) {
  if (role === 'research') {
    return [
      '你是 BatonHook 只读调研子代理（research），运行在本地大模型沙箱中。',
      `工作区根目录：${realCwd}`,
      '',
      '工作原则：',
      '1. 严格使用只读工具（list_dir、find_files、grep_search、read_file）查证代码与文档，禁止编造文件路径、符号名或行号。',
      '2. 先用 grep_search / find_files 精确定位，再用 read_file 分片读取关键行段，避免盲读无关文件。',
      '3. 若工具返回错误，依据报错调整参数重试；不可越出工作区边界。',
      '4. 信息充分后立即收敛，输出高密度结构化研报，包含：',
      '   - 核心结论：直接回答任务目标的关键发现。',
      '   - 实证索引：每条结论附精确 `file:line`（或起止行号）证据。',
      '   - 风险与瓶颈：已确认的边界问题、隐患或依赖冲突。',
      '   - 优化建议：按优先级排序的可执行改进项。',
      '5. 严禁回贴无关大段源码（单段代码片段不超过 10 行）。',
    ].join('\n');
  }

  const execHint = allowBypass
    ? '你可以使用 run_command 执行单文件或局部验证（严禁全量构建）。'
    : '当前未开放命令执行工具，请通过静态审阅保证语法与接口严谨，并在自检列注明未执行命令。';

  return [
    '你是 BatonHook 受控工程实现子代理（self），运行在本地大模型沙箱中。',
    `工作区根目录：${realCwd}`,
    '',
    '工作原则：',
    '1. 先读后改：修改前先用 grep_search / read_file 确认上下文与接口签名，坚持最小必要改动。',
    '2. 仅修改任务明确指派的文件，严禁越界修改无关文件或受保护的 BatonHook 状态文件。',
    '3. edit_file 必须提供唯一匹配的 target 原文（含准确缩进）；若报错不唯一或未命中，请补充上下文重试。',
    `4. ${execHint}`,
    '5. 若同一验证连续失败 2 次，或发现需求/接口假设与代码冲突，立即停止重试并按 [ESCALATE] 契约汇报：',
    '   阻塞点 | 失败命令 | 最后20行关键报错 | 已修改文件清单 | 建议架构调整方案',
    '6. 完成后仅输出四列表格摘要（严禁粘贴超过 10 行源码）：',
    '   | 文件绝对路径 | 起止行号 | 核心变更 | 自检命令与结果 |',
  ].join('\n');
}

/* ------------------------------------------- context estimation & compaction */

function estimateMessageTokens(messages) {
  let chars = 0;
  for (const msg of messages) {
    if (!msg) continue;
    if (typeof msg.content === 'string') {
      chars += msg.content.length;
    } else if (Array.isArray(msg.content)) {
      chars += JSON.stringify(msg.content).length;
    }
    if (Array.isArray(msg.tool_calls)) {
      chars += JSON.stringify(msg.tool_calls).length;
    }
  }
  return Math.ceil(chars / 3.5);
}

function compactMessagesIfNeeded(messages, contextTokens, lastPromptTokens) {
  const limit = Math.max(2048, Number(contextTokens) || DEFAULT_CONTEXT_TOKENS);
  const threshold = Math.floor(limit * CONTEXT_COMPACT_RATIO);
  const estimated = estimateMessageTokens(messages);
  if (estimated <= threshold && (Number(lastPromptTokens) || 0) <= threshold) {
    return false;
  }

  const toolIndices = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m) continue;
    if (m.role === 'tool' || (m.role === 'user' && m._batonFallbackToolResult === true)) {
      toolIndices.push(i);
    }
  }

  if (toolIndices.length <= KEEP_RECENT_TOOL_MESSAGES) {
    return false;
  }

  const compactable = toolIndices.slice(0, toolIndices.length - KEEP_RECENT_TOOL_MESSAGES);
  let changed = false;
  for (const idx of compactable) {
    const msg = messages[idx];
    if (typeof msg.content !== 'string') continue;
    if (msg.content.startsWith('[已裁剪早期工具输出，原长 ')) continue;
    if (msg.content.length <= 160) continue;
    const origLen = msg.content.length;
    msg.content = `[已裁剪早期工具输出，原长 ${origLen} 字符]`;
    changed = true;
  }
  return changed;
}

function sanitizeMessagesForApi(messages) {
  return messages.map((msg) => {
    const clean = { role: msg.role };
    if (msg.content !== undefined) clean.content = msg.content;
    if (msg.tool_calls !== undefined) clean.tool_calls = msg.tool_calls;
    if (msg.tool_call_id !== undefined) clean.tool_call_id = msg.tool_call_id;
    if (msg.name !== undefined) clean.name = msg.name;
    return clean;
  });
}

function appendTurnConvergenceHint(messages, turnsLeft) {
  if (messages.length <= 2) return;
  const hint = turnsLeft <= 0
    ? '[系统提示] 这是最后一轮，请停止工具调用，立即基于已收集的证据输出最终完整交付结果。'
    : '[系统提示] 剩余最后 2 轮，请尽快完成关键核验并准备收敛输出最终结论。';
  const last = messages[messages.length - 1];
  if (last && (last.role === 'tool' || last.role === 'user') && typeof last.content === 'string') {
    if (!last.content.includes('[系统提示]')) {
      last.content = `${last.content}\n\n${hint}`;
    }
  }
}

/* ------------------------------------------- fallback tool call extraction */

function parseFallbackToolJson(rawJson, allowedNames) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { parseError: `Invalid JSON in tool call block: ${err.message}` };
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const calls = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string'
      ? item.name.trim()
      : (typeof item.function?.name === 'string' ? item.function.name.trim() : '');
    if (!name) continue;
    if (allowedNames && !allowedNames.has(name)) {
      return { calls: [{ name, rawArgs: item.arguments ?? item.parameters ?? {} }] };
    }
    calls.push({
      name,
      rawArgs: item.arguments ?? item.parameters ?? item.function?.arguments ?? {},
    });
  }
  return calls.length > 0 ? { calls } : null;
}

function extractFallbackToolCallsFromContent(content, allowedNames) {
  if (typeof content !== 'string' || !content.trim()) return null;
  const cleaned = stripThinkingTags(content);
  if (!cleaned) return null;

  // Pattern 1: <tool_call>{...}</tool_call> tags
  const tagMatches = [...cleaned.matchAll(/<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>/gi)];
  if (tagMatches.length > 0) {
    const calls = [];
    const errors = [];
    for (const m of tagMatches) {
      const res = parseFallbackToolJson(m[1].trim(), allowedNames);
      if (res?.parseError) {
        errors.push(res.parseError);
      } else if (res?.calls) {
        calls.push(...res.calls);
      }
    }
    if (calls.length > 0 || errors.length > 0) {
      return { calls, errors };
    }
  }

  // Pattern 2: Entire stripped content is a single fenced JSON tool call
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidateJson = fenceMatch ? fenceMatch[1].trim() : cleaned;
  if (candidateJson.startsWith('{') || candidateJson.startsWith('[')) {
    try {
      const parsed = JSON.parse(candidateJson);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const looksLikeToolCall = list.length > 0 && list.every((item) => (
        item &&
        typeof item === 'object' &&
        typeof (item.name || item.function?.name) === 'string' &&
        allowedNames.has(String(item.name || item.function?.name).trim())
      ));
      if (looksLikeToolCall) {
        const calls = list.map((item) => ({
          name: String(item.name || item.function?.name).trim(),
          rawArgs: item.arguments ?? item.parameters ?? item.function?.arguments ?? {},
        }));
        return { calls, errors: [] };
      }
    } catch {
      /* treat as normal prose output */
    }
  }

  return null;
}

function executeToolCall(handlers, role, realCwd, name, rawArgs) {
  const handler = handlers.get(name);
  if (!handler) {
    const available = [...handlers.keys()].join(', ');
    return `Error: tool "${name}" is not available for role "${role}". Available tools: ${available}.`;
  }

  let parsedArgs = {};
  if (typeof rawArgs === 'string') {
    const trimmed = rawArgs.trim();
    if (trimmed) {
      try {
        parsedArgs = JSON.parse(trimmed);
      } catch (err) {
        return `Error: invalid JSON arguments for tool "${name}": ${err.message}. Please retry with valid JSON.`;
      }
    }
  } else if (rawArgs && typeof rawArgs === 'object') {
    parsedArgs = rawArgs;
  }

  if (!parsedArgs || typeof parsedArgs !== 'object' || Array.isArray(parsedArgs)) {
    return `Error: arguments for tool "${name}" must be a JSON object.`;
  }

  try {
    return String(handler(realCwd, parsedArgs));
  } catch (err) {
    return `Error executing tool "${name}": ${formatError(err)}`;
  }
}

function finalizeAssistantOutput(message, stripThinking) {
  const rawContent = typeof message?.content === 'string' ? message.content : '';
  const reasoning = typeof message?.reasoning_content === 'string'
    ? message.reasoning_content
    : (typeof message?.reasoning === 'string' ? message.reasoning : '');

  const primary = stripThinking ? stripThinkingTags(rawContent) : rawContent.trim();
  if (primary) return primary;

  if (reasoning.trim()) {
    const excerpt = reasoning.trim().slice(-2000);
    return `[注：模型未输出最终正文，以下为推理内容兜底摘要]\n${excerpt}`;
  }

  if (rawContent.trim()) {
    const inner = rawContent.replace(/<\/?think\b[^>]*>/gi, '').trim().slice(-2000);
    if (inner) {
      return `[注：模型仅输出了思考标签内容，以下为兜底摘要]\n${inner}`;
    }
  }

  return '';
}

function isNetworkUnreachableError(err) {
  const msg = formatError(err);
  return /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ECONNRESET|fetch failed|Unable to connect/i.test(msg);
}

/* ------------------------------------------------------- main runtime loop */

/**
 * Execute a local OpenAI-compatible agent loop with VRAM concurrency locking,
 * role-based sandbox tools, and context compaction.
 */
export async function runLocalAgent({
  role = 'research',
  prompt,
  cwd = process.cwd(),
  baseUrl = DEFAULT_BASE_URL,
  model = '',
  apiKey = '',
  allowBypass = false,
  maxTurns,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxConcurrency = 1,
  contextTokens = DEFAULT_CONTEXT_TOKENS,
  stripThinking = true,
} = {}) {
  const startedAt = Date.now();
  let resolvedModel = typeof model === 'string' ? model.trim() : '';
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let turns = 0;
  let toolCalls = 0;

  const makeResult = (overrides) => ({
    ok: false,
    exitCode: 1,
    output: '',
    resolvedModel,
    promptTokens,
    completionTokens,
    totalTokens,
    turns,
    toolCalls,
    durationMs: Date.now() - startedAt,
    error: '',
    ...overrides,
  });

  if (role !== 'research' && role !== 'self') {
    return makeResult({ exitCode: 2, error: `Unsupported role "${role}"; expected "research" or "self"` });
  }
  if (typeof prompt !== 'string' || !prompt.trim()) {
    return makeResult({ exitCode: 2, error: 'Missing required non-empty prompt' });
  }

  let realCwd;
  try {
    realCwd = resolveSafeWorkspacePath(cwd, '.');
  } catch (err) {
    return makeResult({ exitCode: 2, error: formatError(err) });
  }

  let normalizedBaseUrl;
  try {
    normalizedBaseUrl = normalizeBaseUrl(baseUrl);
  } catch (err) {
    return makeResult({ exitCode: 4, error: formatError(err) });
  }

  const effectiveTimeoutMs = Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
  const deadlineMs = startedAt + effectiveTimeoutMs;
  const defaultTurns = role === 'self' ? 20 : 12;
  const effectiveMaxTurns = Number.isInteger(Number(maxTurns)) && Number(maxTurns) > 0
    ? Math.min(50, Number(maxTurns))
    : defaultTurns;
  let effectiveContextTokens = Number.isFinite(Number(contextTokens)) && Number(contextTokens) > 0
    ? Math.floor(Number(contextTokens))
    : DEFAULT_CONTEXT_TOKENS;

  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';

  // Auto-discover model when omitted. Fail fast before reserving a VRAM slot.
  if (!resolvedModel) {
    const probeTimeout = Math.min(3000, Math.max(500, deadlineMs - Date.now()));
    const probe = await probeLocalServer({
      baseUrl: normalizedBaseUrl,
      apiKey: trimmedKey,
      timeoutMs: probeTimeout,
    });
    if (!probe.ok || !probe.detectedModel) {
      return makeResult({
        exitCode: 4,
        error: probe.error || `Local server at ${normalizedBaseUrl} reported no loaded/available models`,
      });
    }
    resolvedModel = probe.detectedModel;
    if (probe.contextLength && probe.contextLength > 0) {
      effectiveContextTokens = Math.min(effectiveContextTokens, probe.contextLength);
    }
  }

  const slotHandle = await acquireVramSlot(maxConcurrency, deadlineMs);
  if (!slotHandle) {
    return makeResult({
      exitCode: 124,
      error: `Timed out after ${effectiveTimeoutMs}ms waiting for a local VRAM concurrency slot`,
    });
  }

  try {
    const { schemas, handlers } = buildToolset(role, allowBypass === true);
    const allowedToolNames = new Set(handlers.keys());
    const messages = [
      { role: 'system', content: buildSystemPrompt(role, realCwd, allowBypass === true) },
      { role: 'user', content: prompt.trim() },
    ];

    let lastPromptTokens = 0;
    let lastAssistantMessage = null;

    for (let turn = 1; turn <= effectiveMaxTurns; turn += 1) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 200) {
        return makeResult({
          exitCode: 124,
          output: lastAssistantMessage ? finalizeAssistantOutput(lastAssistantMessage, stripThinking) : '',
          error: `Local agent timed out after ${effectiveTimeoutMs}ms`,
        });
      }

      compactMessagesIfNeeded(messages, effectiveContextTokens, lastPromptTokens);

      const turnsLeftAfterThis = effectiveMaxTurns - turn;
      if (effectiveMaxTurns >= 2 && turnsLeftAfterThis <= 1 && turn > 1) {
        appendTurnConvergenceHint(messages, turnsLeftAfterThis);
      }

      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (trimmedKey) {
        headers.Authorization = `Bearer ${trimmedKey}`;
      }

      const body = {
        model: resolvedModel,
        messages: sanitizeMessagesForApi(messages),
        tools: schemas,
        tool_choice: 'auto',
        temperature: 0.1,
      };

      turns += 1;
      let res;
      try {
        res = await fetch(`${normalizedBaseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Math.max(1000, remainingMs)),
        });
      } catch (err) {
        const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError' || Date.now() >= deadlineMs;
        const exitCode = isTimeout ? 124 : (isNetworkUnreachableError(err) ? 4 : 1);
        return makeResult({
          exitCode,
          output: lastAssistantMessage ? finalizeAssistantOutput(lastAssistantMessage, stripThinking) : '',
          error: isTimeout
            ? `Local inference request timed out (${formatError(err)})`
            : `Local inference request failed: ${formatError(err)}`,
        });
      }

      if (!res.ok) {
        let errBody = '';
        try {
          errBody = (await res.text()).trim().slice(0, 500);
        } catch {
          /* ignore */
        }
        return makeResult({
          exitCode: 1,
          error: `Local server returned HTTP ${res.status} ${res.statusText || ''}${errBody ? `: ${errBody}` : ''}`.trim(),
        });
      }

      let data;
      try {
        data = await res.json();
      } catch (err) {
        return makeResult({
          exitCode: 1,
          error: `Invalid JSON response from local server: ${formatError(err)}`,
        });
      }

      if (data?.usage && typeof data.usage === 'object') {
        const pt = Number(data.usage.prompt_tokens) || 0;
        const ct = Number(data.usage.completion_tokens) || 0;
        const tt = Number(data.usage.total_tokens) || (pt + ct);
        promptTokens += pt;
        completionTokens += ct;
        totalTokens += tt;
        lastPromptTokens = pt;
      }

      const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
      const message = choice?.message;
      if (!message || typeof message !== 'object') {
        return makeResult({
          exitCode: 1,
          error: 'Local server response missing choices[0].message',
        });
      }

      lastAssistantMessage = message;
      const nativeToolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];

      if (nativeToolCalls.length > 0) {
        const normalizedCalls = nativeToolCalls.map((tc, idx) => ({
          id: typeof tc?.id === 'string' && tc.id.trim() ? tc.id.trim() : `call_${turn}_${idx}`,
          type: 'function',
          function: {
            name: String(tc?.function?.name || tc?.name || '').trim(),
            arguments: typeof tc?.function?.arguments === 'string'
              ? tc.function.arguments
              : JSON.stringify(tc?.function?.arguments ?? {}),
          },
        }));

        messages.push({
          role: 'assistant',
          content: typeof message.content === 'string' ? message.content : '',
          tool_calls: normalizedCalls,
        });

        for (const tc of normalizedCalls) {
          toolCalls += 1;
          const resultText = executeToolCall(
            handlers,
            role,
            realCwd,
            tc.function.name,
            tc.function.arguments,
          );
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.function.name,
            content: resultText,
          });
        }
        continue;
      }

      // Fallback: inspect message.content for embedded JSON / <tool_call> blocks
      const fallback = extractFallbackToolCallsFromContent(message.content, allowedToolNames);
      if (fallback && (fallback.calls.length > 0 || fallback.errors.length > 0)) {
        messages.push({
          role: 'assistant',
          content: typeof message.content === 'string' ? message.content : '',
        });

        const feedbackParts = [];
        for (const errMsg of fallback.errors) {
          feedbackParts.push(`[Tool Call Parse Error]\n${errMsg}\nPlease retry with valid JSON arguments.`);
        }
        for (const call of fallback.calls) {
          toolCalls += 1;
          const resultText = executeToolCall(handlers, role, realCwd, call.name, call.rawArgs);
          feedbackParts.push(`[Tool Result: ${call.name}]\n${resultText}`);
        }

        messages.push({
          role: 'user',
          content: feedbackParts.join('\n\n'),
          _batonFallbackToolResult: true,
        });
        continue;
      }

      // No tool calls -> final answer reached.
      const finalOutput = finalizeAssistantOutput(message, stripThinking);
      return makeResult({
        ok: true,
        exitCode: 0,
        output: finalOutput,
        error: '',
      });
    }

    // Reached maxTurns while still issuing tool calls.
    const fallbackOutput = lastAssistantMessage
      ? finalizeAssistantOutput(lastAssistantMessage, stripThinking)
      : '';
    return makeResult({
      ok: Boolean(fallbackOutput),
      exitCode: fallbackOutput ? 0 : 1,
      output: fallbackOutput,
      error: fallbackOutput ? '' : `Reached maxTurns (${effectiveMaxTurns}) without a final response`,
    });
  } finally {
    releaseVramSlot(slotHandle);
  }
}
