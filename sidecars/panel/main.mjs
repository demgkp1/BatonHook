import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRAND_NAME,
  GITHUB_REPO,
  PLUGIN_SLUG,
  readBatonEnv,
  readBatonEnvMeta,
} from '../../scripts/env.mjs';
import {
  CAPABILITIES_FILE,
  DEFAULT_EXTERNAL_AGENT_SETTING,
  DEFAULT_FANOUT_SAFETY_CAP,
  EXPERIMENTAL_MODEL_PRESETS,
  EXTERNAL_AGENT_BASE_URL_CLIS,
  EXTERNAL_AGENT_CLI_CHOICES,
  EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES,
  EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES,
  EXTERNAL_AGENT_LOCAL_PRESETS,
  EXTERNAL_AGENT_MODEL_RE,
  EXTERNAL_AGENT_SCOPE_CHOICES,
  FANOUT_PANEL_CHOICES,
  INVOCABLE_SUBAGENT_MODELS,
  ORCHESTRATOR_MODE_CHOICES,
  PLUGIN_VERSION,
  TASK_TIER_CHOICES,
  TIER_ORDER,
  UPDATE_CHECK_FILE,
  armBypassTurn,
  checkedBaseUrl,
  checkedExternalAgentSetting,
  cleanStaleLocks,
  clearBypassTurn,
  clearRouteFallbackStatus,
  currentMode,
  getExternalAgentApiKey,
  inspectLocks,
  isValidSubagentModelValue,
  normalizeSubagentModelValue,
  panelModelOverrides,
  probeExternalAgents,
  readBypassTurn,
  readExternalAgentSetting,
  readFanoutSetting,
  readOrchestratorModeSetting,
  readPanelSettings,
  readRuntimeStatus,
  readSubagentRouting,
  readTaskTierSetting,
  resolveExternalAgentConfig,
  resolveFanoutCap,
  writeExternalAgentSetting,
  writeFanoutSetting,
  writeOrchestratorModeSetting,
  writePanelSettings,
  writeSubagentRouting,
  writeTaskTierSetting,
} from '../../scripts/lib.mjs';
import * as reportMod from '../../scripts/report.mjs';
import { inspectPanelInstall, updateFromPanel } from '../../scripts/update.mjs';

const LOOPBACK = '127.0.0.1';
const LOCAL_AUTHORITY = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i;
const MAX_BODY = 4096;
const ASSETS = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'application/javascript']],
  ['/i18n.js', ['i18n.js', 'application/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
const API_METHODS = new Map([
  ['/api/state', 'GET'],
  ['/api/settings', 'POST'],
  ['/api/update', 'POST'],
  ['/api/bypass-turn', 'POST'],
  ['/api/clean-locks', 'POST'],
  ['/api/reset-fallback', 'POST'],
  ['/api/refresh-external-agents', 'POST'],
]);
const DEFAULT_BYPASS_TURN = Object.freeze({
  armed: false,
  armedAt: 0,
  expiresAt: 0,
  remainingMs: 0,
  source: '',
});
const DEFAULT_LOCK_HEALTH = Object.freeze({
  totalLocks: 0,
  staleLocks: 0,
  buildLockActive: false,
  activeBatchClaimsSessions: 0,
});
const EXTERNAL_AGENT_KEYS = Object.freeze(Object.keys(DEFAULT_EXTERNAL_AGENT_SETTING));
const EXTERNAL_AGENT_KEY_SET = new Set(EXTERNAL_AGENT_KEYS);
const EXTERNAL_AGENT_MODEL_FIELDS = Object.freeze([
  'claudeModel',
  'codebuddyModel',
  'codexModel',
  'geminiModel',
  'qwenModel',
  'opencodeModel',
  'localModel',
]);
const EXTERNAL_AGENT_BASE_URL_FIELDS = Object.freeze([
  'claudeBaseUrl',
  'codexBaseUrl',
  'qwenBaseUrl',
  'localBaseUrl',
]);
function pickExternalAgent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_EXTERNAL_AGENT_SETTING };
  }
  const candidate = {};
  for (const key of EXTERNAL_AGENT_KEYS) {
    if (Object.hasOwn(raw, key) && raw[key] !== undefined) {
      candidate[key] = raw[key];
    }
  }
  try {
    return checkedExternalAgentSetting(candidate);
  } catch {
    return {
      ...DEFAULT_EXTERNAL_AGENT_SETTING,
      enabled: Boolean(raw.enabled),
      cli: typeof raw.cli === 'string' && EXTERNAL_AGENT_CLI_CHOICES.includes(raw.cli.trim().toLowerCase())
        ? raw.cli.trim().toLowerCase()
        : DEFAULT_EXTERNAL_AGENT_SETTING.cli,
      scope: typeof raw.scope === 'string' && EXTERNAL_AGENT_SCOPE_CHOICES.includes(raw.scope.trim().toLowerCase())
        ? raw.scope.trim().toLowerCase()
        : DEFAULT_EXTERNAL_AGENT_SETTING.scope,
      allowBypass: Boolean(raw.allowBypass),
    };
  }
}
function buildFallbackAgents(errorCode, localBaseUrl = DEFAULT_EXTERNAL_AGENT_SETTING.localBaseUrl) {
  const agents = {};
  for (const cli of EXTERNAL_AGENT_CLI_CHOICES) {
    if (cli === 'local') {
      const targetUrl = typeof localBaseUrl === 'string' && localBaseUrl.trim()
        ? localBaseUrl.trim()
        : DEFAULT_EXTERNAL_AGENT_SETTING.localBaseUrl;
      agents.local = {
        available: false,
        baseUrl: targetUrl,
        detectedModel: '',
        models: [],
        contextLength: 0,
        version: '',
        path: targetUrl,
        error: errorCode,
      };
    } else {
      agents[cli] = { available: false, version: null, path: null, error: errorCode };
    }
  }
  return agents;
}
function previewExternalAgentAvailability(localBaseUrl = DEFAULT_EXTERNAL_AGENT_SETTING.localBaseUrl) {
  const now = Date.now();
  return {
    checkedAt: now,
    localCheckedAt: now,
    agents: buildFallbackAgents('preview', localBaseUrl),
  };
}
function emptyExternalAgentAvailability(localBaseUrl = DEFAULT_EXTERNAL_AGENT_SETTING.localBaseUrl) {
  return {
    checkedAt: 0,
    localCheckedAt: 0,
    agents: buildFallbackAgents('unavailable', localBaseUrl),
  };
}
function validateExternalAgentPatch(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    reject(400, 'INVALID_EXTERNAL_AGENT', '外部 Agent 配置必须为对象。');
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    reject(400, 'INVALID_EXTERNAL_AGENT', '外部 Agent 配置必须为普通对象。');
  }
  const keys = Reflect.ownKeys(value);
  if (!keys.every(k => typeof k === 'string' && EXTERNAL_AGENT_KEY_SET.has(k))) {
    reject(400, 'INVALID_EXTERNAL_AGENT', '外部 Agent 配置包含不支持的字段。');
  }
  if (Object.hasOwn(value, 'cli') && typeof value.cli !== 'string') {
    reject(400, 'INVALID_EXTERNAL_AGENT', 'cli 必须为字符串。');
  }
  if (Object.hasOwn(value, 'scope') && typeof value.scope !== 'string') {
    reject(400, 'INVALID_EXTERNAL_AGENT', 'scope 必须为字符串。');
  }
  for (const field of EXTERNAL_AGENT_MODEL_FIELDS) {
    if (Object.hasOwn(value, field) && typeof value[field] !== 'string') {
      reject(400, 'INVALID_EXTERNAL_AGENT', `${field} 必须为字符串。`);
    }
  }
  for (const field of EXTERNAL_AGENT_BASE_URL_FIELDS) {
    if (Object.hasOwn(value, field) && typeof value[field] !== 'string') {
      reject(400, 'INVALID_EXTERNAL_AGENT', `${field} 必须为字符串。`);
    }
  }
  let normalized;
  try {
    normalized = checkedExternalAgentSetting(value);
  } catch (err) {
    reject(400, 'INVALID_EXTERNAL_AGENT', err?.message || '外部 Agent 配置无效。');
  }
  const patch = {};
  for (const key of keys) {
    patch[key] = normalized[key];
  }
  return patch;
}
function emptyTelemetryBucket() {
  return {
    readsAllowed: 0,
    readsDenied: 0,
    readsSliced: 0,
    writesAllowed: 0,
    writesDenied: 0,
    glueExempted: 0,
    researchDispatched: 0,
    selfDispatched: 0,
    totalOffloaded: 0,
    dumpsBlocked: 0,
    shellBypassBlocked: 0,
    thrashBlocked: 0,
    buildBlocked: 0,
    routeFallbacks: 0,
    directBypasses: 0,
    estimatedBytesSaved: 0,
    estimatedTokensSaved: 0,
    totalAllowed: 0,
    totalDenied: 0,
    frictionRate: 0,
    frictionHint: false,
  };
}
function emptyTelemetry(days = 7) {
  return {
    days,
    totals: emptyTelemetryBucket(),
    recent7d: emptyTelemetryBucket(),
    latestSession: emptyTelemetryBucket(),
  };
}
const installed = {
  readPanelSettings,
  writePanelSettings,
  readSubagentRouting,
  writeSubagentRouting,
  readTaskTierSetting,
  writeTaskTierSetting,
  readFanoutSetting,
  writeFanoutSetting,
  resolveFanoutCap,
  readOrchestratorModeSetting,
  writeOrchestratorModeSetting,
  readExternalAgentSetting,
  writeExternalAgentSetting,
  resolveExternalAgentConfig,
  probeExternalAgents,
  readBypassTurn,
  armBypassTurn,
  clearBypassTurn,
  readRuntimeStatus,
  clearRouteFallbackStatus,
  inspectLocks,
  cleanStaleLocks,
  summarizeTelemetry: (opts) => (typeof reportMod.summarizeTelemetry === 'function' ? reportMod.summarizeTelemetry(opts) : null),
  panelModelOverrides,
  inspectPanelInstall,
  updateFromPanel,
};

// The installed SDK's preload takes ?token= from the iframe URL, sends
// X-Sidecar-Token, and syncs host theme-change CSS variables onto :root.
// Implement only the fetch + theme surface (no agentapi, metadata or
// conversation endpoints). Never embed a server-side token in a public asset.
const HOST_PRELOAD = `(() => {
  if (typeof window.addEventListener === 'function' && typeof document !== 'undefined' && !window.__batonThemeBound) {
    window.__batonThemeBound = true;
    const VAR_KEY_RE = /^--[a-zA-Z0-9_-]+$/;
    const UNSAFE_VAL_RE = /[{};<>]/;
    window.addEventListener('message', (event) => {
      if (event.data?.type !== 'theme-change') return;
      if (event.source && event.source !== window.parent && event.source !== window) return;
      const vars = event.data?.payload?.cssVariables;
      if (!vars || typeof vars !== 'object') return;
      const style = document.documentElement?.style;
      if (!style) return;
      for (const [key, value] of Object.entries(vars)) {
        if (!VAR_KEY_RE.test(key) || typeof value !== 'string') continue;
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > 512 || UNSAFE_VAL_RE.test(trimmed)) continue;
        style.setProperty(key, trimmed);
      }
    });
  }
  if (typeof window.sidecar?.fetch === 'function') return;
  const token = new URLSearchParams(window.location.search).get('token');
  const bridge = window.sidecar || (window.sidecar = {});
  bridge.fetch = async (path, options = {}) => {
    const url = new URL(path, window.location.href);
    if (url.origin !== window.location.origin) throw new TypeError('Expected a same-origin panel URL');
    const headers = new Headers(options.headers);
    headers.set('Content-Type', 'application/json');
    if (token) headers.set('X-Sidecar-Token', token);
    return window.fetch(url, { ...options, headers, mode: 'same-origin', credentials: 'same-origin', redirect: 'error' });
  };
})();\n`;

class PanelError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const reject = (status, code, message) => { throw new PanelError(status, code, message); };
function matchesSecret(input, secret) {
  if (typeof input !== 'string' || !secret) return false;
  const a = Buffer.from(input), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
function safeSync(fn, fallback) {
  try {
    const val = fn();
    return val === undefined ? fallback : val;
  } catch {
    return fallback;
  }
}

async function readJsonObject(file) {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

async function readRuntimeInfo(preview) {
  if (preview) return { hasHydrogen: true, capabilitySource: 'preview', hydrogenId: null };
  const data = await readJsonObject(CAPABILITIES_FILE);
  const hydrogenMeta = readBatonEnvMeta('HYDROGEN_ID');
  const rawHydrogenId = typeof hydrogenMeta.value === 'string' ? hydrogenMeta.value.trim() : '';
  const source = typeof data?.source === 'string' && data.source.trim()
    ? data.source.trim()
    : (typeof data?.capabilitySource === 'string' && data.capabilitySource.trim() ? data.capabilitySource.trim() : null);
  return {
    hasHydrogen: typeof data?.hasHydrogen === 'boolean' ? data.hasHydrogen : null,
    capabilitySource: source,
    hydrogenId: rawHydrogenId || null,
  };
}

async function readUpdateCheckInfo(preview) {
  if (preview) return { latestVersion: null, releaseUrl: null, checkedAt: null };
  const data = await readJsonObject(UPDATE_CHECK_FILE);
  let checkedAt = null;
  if (typeof data?.checkedAt === 'number' && Number.isFinite(data.checkedAt) && data.checkedAt > 0) {
    checkedAt = new Date(data.checkedAt).toISOString();
  } else if (typeof data?.checkedAt === 'string' && data.checkedAt.trim()) {
    checkedAt = data.checkedAt.trim();
  }
  return {
    latestVersion: typeof data?.latestVersion === 'string' && data.latestVersion.trim() ? data.latestVersion.trim() : null,
    releaseUrl: typeof data?.releaseUrl === 'string' && data.releaseUrl.trim() ? data.releaseUrl.trim() : null,
    checkedAt,
  };
}

function resolveOrchestratorInfo(preview, runtimeStatus, orchestratorMode) {
  if (preview) {
    return { active: false, source: null, model: null, policy: orchestratorMode };
  }
  const nativeOrchMeta = readBatonEnvMeta('NATIVE_ORCHESTRATOR');
  const envActive = String(nativeOrchMeta.value || '').trim() === '1';
  const rtOrch = runtimeStatus?.orchestrator && typeof runtimeStatus.orchestrator === 'object'
    ? runtimeStatus.orchestrator
    : null;
  const active = envActive || Boolean(rtOrch?.active);
  const source = typeof rtOrch?.source === 'string' && rtOrch.source.trim()
    ? rtOrch.source.trim()
    : (envActive ? (nativeOrchMeta.name || 'env') : null);
  const model = typeof rtOrch?.model === 'string' && rtOrch.model.trim() ? rtOrch.model.trim() : null;
  const orchModeMeta = readBatonEnvMeta('ORCHESTRATOR_MODE');
  const envMode = String(orchModeMeta.value || '').trim().toLowerCase();
  const policy = ORCHESTRATOR_MODE_CHOICES.includes(envMode)
    ? envMode
    : (ORCHESTRATOR_MODE_CHOICES.includes(rtOrch?.policy) ? rtOrch.policy : orchestratorMode);
  return {
    active,
    source,
    model,
    policy,
    ...(rtOrch?.conv ? { conv: rtOrch.conv } : {}),
    ...(rtOrch?.updatedAt ? { updatedAt: rtOrch.updatedAt } : {}),
  };
}

function readGuardInfo(preview, orchestrator) {
  if (preview) return { mode: 'enforce', lite: false, taskTierOverride: null };
  const nativeOrchMeta = readBatonEnvMeta('NATIVE_ORCHESTRATOR');
  const taskTierMeta = readBatonEnvMeta('TASK_TIER');
  const rawEnvTier = String(taskTierMeta.value || '').trim().toUpperCase();
  return {
    mode: currentMode(),
    lite: String(nativeOrchMeta.value || '').trim() === '1' || Boolean(orchestrator?.active),
    taskTierOverride: TIER_ORDER.includes(rawEnvTier) ? rawEnvTier : null,
  };
}

function collectActiveEnvVarNames({ preview, runtime, overrides, fanoutInfo, orchestratorModeEnvOverride, guard, orchestrator }) {
  if (preview) return {};
  const entries = {};
  if (runtime?.hydrogenId) {
    const meta = readBatonEnvMeta('HYDROGEN_ID');
    if (meta.name) entries.hydrogenId = meta.name;
  }
  if (orchestrator?.active) {
    const meta = readBatonEnvMeta('NATIVE_ORCHESTRATOR');
    if (String(meta.value || '').trim() === '1' && meta.name) entries.nativeOrchestrator = meta.name;
  }
  if (orchestratorModeEnvOverride) {
    const meta = readBatonEnvMeta('ORCHESTRATOR_MODE');
    if (meta.name) entries.orchestratorMode = meta.name;
  }
  if (guard?.taskTierOverride) {
    const meta = readBatonEnvMeta('TASK_TIER');
    if (meta.name) entries.taskTier = meta.name;
  }
  if (fanoutInfo?.source === 'env') {
    const meta = readBatonEnvMeta('MAX_FANOUT');
    if (meta.name) entries.maxFanout = meta.name;
  }
  const workerMeta = readBatonEnvMeta('WORKER_MODEL');
  if (overrides?.research) {
    const researchMeta = readBatonEnvMeta('RESEARCH_MODEL');
    entries.researchModel = researchMeta.name || workerMeta.name || null;
  }
  if (overrides?.self) {
    const selfMeta = readBatonEnvMeta('SELF_MODEL');
    entries.selfModel = selfMeta.name || workerMeta.name || null;
  }
  return Object.fromEntries(Object.entries(entries).filter(([, name]) => typeof name === 'string' && name.length > 0));
}

function checkCaller(req, { preview, api, authenticated }) {
  const { host, origin, 'sec-fetch-site': site } = req.headers;
  const local = LOCAL_AUTHORITY.exec(host || '');
  if (!local || (local[1] && (+local[1] < 1 || +local[1] > 65535)) ||
      (preview && Number(local[1] || 80) !== req.socket.localPort)) reject(403, 'FORBIDDEN_ORIGIN', '非本机面板请求。');
  if (!api) return; // An aux pane is legitimately framed by the desktop host.
  if (site && site !== 'same-origin' && site !== 'none') reject(403, 'FORBIDDEN_ORIGIN', '不接受跨源面板请求。');
  if (origin === undefined || origin === `http://${host}` || (!preview && origin === `https://${host}`)) return;
  // The native per-sidecar gateway can forward a browser request on a different
  // loopback port from the listener. Require BOTH fetch metadata and the SDK
  // token before accepting that case; never trust X-Forwarded-* from callers.
  if (!preview && authenticated && site === 'same-origin' && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(origin)) return;
  reject(403, 'FORBIDDEN_ORIGIN', '不接受跨源面板请求。');
}

async function readInput(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') reject(415, 'UNSUPPORTED_MEDIA_TYPE', '请求体必须为 JSON。');
  if (Number(req.headers['content-length']) > MAX_BODY) reject(413, 'PAYLOAD_TOO_LARGE', '请求体过大。');
  let size = 0;
  const chunks = [];
  // Do not destroy the socket on early return: a chunked oversized request must
  // receive a JSON 413 too, without accumulating an unbounded body in memory.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) reject(413, 'PAYLOAD_TOO_LARGE', '请求体过大。');
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { reject(400, 'INVALID_JSON', '无效的 JSON。'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) reject(400, 'INVALID_JSON', '请求体必须为 JSON 对象。');
  return data;
}

function exactKeys(data, keys) {
  if (Object.keys(data).length !== keys.length || !keys.every(k => Object.hasOwn(data, k))) reject(400, 'INVALID_PAYLOAD', '请求字段无效。');
}
function normalizeMaxFanout(value) {
  if (typeof value === 'number' && Number.isInteger(value)) {
    const asStr = String(value);
    return FANOUT_PANEL_CHOICES.includes(asStr) ? asStr : null;
  }
  if (typeof value === 'string') {
    const norm = value.trim().toLowerCase();
    return FANOUT_PANEL_CHOICES.includes(norm) ? norm : null;
  }
  return null;
}

function checkSettingsPayload(data) {
  const allowed = new Set(['csrfToken', 'model', 'researchModel', 'workerModel', 'taskTier', 'orchestratorMode', 'maxFanout', 'externalAgent']);
  const keys = Object.keys(data);
  const hasAnyModel = Object.hasOwn(data, 'model') || Object.hasOwn(data, 'researchModel') || Object.hasOwn(data, 'workerModel');
  const hasExternalAgent = Object.hasOwn(data, 'externalAgent');
  if (!Object.hasOwn(data, 'csrfToken') || (!hasAnyModel && !hasExternalAgent) || !keys.every(k => allowed.has(k))) {
    reject(400, 'INVALID_PAYLOAD', '请求字段无效。');
  }
}
function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function panelHandler({ preview, uiToken, actions }) {
  const resolvedActions = {
    ...installed,
    ...actions,
    readSubagentRouting: actions?.readSubagentRouting ?? installed.readSubagentRouting,
    writeSubagentRouting: actions?.writeSubagentRouting ?? installed.writeSubagentRouting,
    readTaskTierSetting: actions?.readTaskTierSetting ?? installed.readTaskTierSetting,
    writeTaskTierSetting: actions?.writeTaskTierSetting ?? installed.writeTaskTierSetting,
    readFanoutSetting: actions?.readFanoutSetting ?? installed.readFanoutSetting,
    writeFanoutSetting: actions?.writeFanoutSetting ?? installed.writeFanoutSetting,
    resolveFanoutCap: actions?.resolveFanoutCap ?? installed.resolveFanoutCap,
    readOrchestratorModeSetting: actions?.readOrchestratorModeSetting ?? installed.readOrchestratorModeSetting,
    writeOrchestratorModeSetting: actions?.writeOrchestratorModeSetting ?? installed.writeOrchestratorModeSetting,
    readExternalAgentSetting: actions?.readExternalAgentSetting ?? installed.readExternalAgentSetting,
    writeExternalAgentSetting: actions?.writeExternalAgentSetting ?? installed.writeExternalAgentSetting,
    resolveExternalAgentConfig: actions?.resolveExternalAgentConfig ?? installed.resolveExternalAgentConfig,
    probeExternalAgents: actions?.probeExternalAgents ?? installed.probeExternalAgents,
    readBypassTurn: actions?.readBypassTurn ?? installed.readBypassTurn,
    armBypassTurn: actions?.armBypassTurn ?? installed.armBypassTurn,
    clearBypassTurn: actions?.clearBypassTurn ?? installed.clearBypassTurn,
    readRuntimeStatus: actions?.readRuntimeStatus ?? installed.readRuntimeStatus,
    clearRouteFallbackStatus: actions?.clearRouteFallbackStatus ?? installed.clearRouteFallbackStatus,
    inspectLocks: actions?.inspectLocks ?? installed.inspectLocks,
    cleanStaleLocks: actions?.cleanStaleLocks ?? installed.cleanStaleLocks,
    summarizeTelemetry: actions?.summarizeTelemetry ?? installed.summarizeTelemetry,
  };
  const csrfToken = randomBytes(32).toString('base64url');
  let memorySettings;
  let memorySubagentRouting = { researchModel: 'auto', workerModel: 'auto' };
  let previewTaskTier = 'auto';
  let previewMaxFanout = 'auto';
  let previewOrchestratorMode = 'coexist';
  let previewExternalAgent = { ...DEFAULT_EXTERNAL_AGENT_SETTING };
  let previewBypassTurn = { ...DEFAULT_BYPASS_TURN };
  let updating = false;
  async function inspect() {
    const raw = await resolvedActions.inspectPanelInstall(); // local manifest only
    const install = { ...raw, reasonCode: raw.reasonCode ?? (raw.canUpdate ? null : 'UPDATE_UNSUPPORTED') };
    if (!preview) return install;
    const previewTarget = typeof install.target === 'string' && install.target.trim()
      ? install.target
      : `~/.gemini/antigravity/plugins/${PLUGIN_SLUG}`;
    return {
      ...install,
      target: previewTarget,
      canUpdate: false,
      reasonCode: 'PREVIEW_MODE',
      reason: `浏览器预览不更新真实 ${BRAND_NAME} 插件。`,
    };
  }
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Match the raw path, not a normalized filesystem path. Query metadata on
    // the host's initial / navigation (token, conversationId, etc.) is fine.
    const i = req.url.indexOf('?');
    const path = i === -1 ? req.url : req.url.slice(0, i);
    const query = new URLSearchParams(i === -1 ? '' : req.url.slice(i + 1));
    try {
      const method = API_METHODS.get(path);
      const authenticated = matchesSecret(req.headers['x-sidecar-token'] || query.get('token'), uiToken);
      checkCaller(req, { preview, api: !!method, authenticated });
      if (!method && path !== '/preload.js' && !ASSETS.has(path)) reject(404, 'NOT_FOUND', '接口不存在。');
      if (req.method !== (method || 'GET')) { res.setHeader('Allow', method || 'GET'); reject(405, 'METHOD_NOT_ALLOWED', '不支持此请求方法。'); }
      if (!method) {
        const [file, type] = ASSETS.get(path) || [null, 'application/javascript'];
        const content = file ? await readFile(new URL(file, import.meta.url)) : (preview ? '' : HOST_PRELOAD);
        if (path === '/') res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'" + (preview ? "; frame-ancestors 'none'" : ''));
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        res.end(content);
        return;
      }
      // Like SidecarApp, GET does not require the host's UI token. POST uses
      // the header (preferred) or ?token= when the host supplies a UI token.
      // Mutation arguments are accepted only in the JSON body.
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if ([...query.keys()].some(k => k !== 'token') || query.getAll('token').length > 1) reject(400, 'INVALID_QUERY', '接口不接受查询参数。');
      if (method === 'GET') {
        const [install, panelSettings, subagentRouting, taskTierSetting, overrides, runtime, updateCheck, runtimeStatus] = await Promise.all([
          inspect(),
          memorySettings ?? resolvedActions.readPanelSettings(),
          preview ? { ...memorySubagentRouting } : resolvedActions.readSubagentRouting(),
          preview ? { tier: previewTaskTier } : resolvedActions.readTaskTierSetting(),
          resolvedActions.panelModelOverrides(),
          readRuntimeInfo(preview),
          readUpdateCheckInfo(preview),
          preview ? null : Promise.resolve(safeSync(() => resolvedActions.readRuntimeStatus(), null)),
        ]);
        const settings = {
          model: panelSettings.model,
          taskTier: taskTierSetting?.tier ?? 'auto',
        };
        const fanoutSetting = preview
          ? { maxFanout: previewMaxFanout }
          : safeSync(() => resolvedActions.readFanoutSetting(), { maxFanout: 'auto' });
        const fanoutInfo = preview
          ? (previewMaxFanout === 'auto'
            ? { cap: DEFAULT_FANOUT_SAFETY_CAP, mode: 'auto', source: 'auto', raw: 'auto' }
            : { cap: Number.parseInt(previewMaxFanout, 10), mode: 'fixed', source: 'panel', raw: previewMaxFanout })
          : safeSync(() => resolvedActions.resolveFanoutCap(), { cap: DEFAULT_FANOUT_SAFETY_CAP, mode: 'auto', source: 'auto', raw: 'auto' });
        const maxFanout = normalizeMaxFanout(fanoutSetting?.maxFanout) ?? 'auto';
        const resolvedOverrides = {
          ...overrides,
          maxFanout: !preview && fanoutInfo?.source === 'env' ? fanoutInfo.raw : null,
        };
        const orchestratorMode = preview
          ? previewOrchestratorMode
          : safeSync(() => resolvedActions.readOrchestratorModeSetting(), 'coexist');
        const orchModeMeta = preview ? { value: undefined, name: null } : readBatonEnvMeta('ORCHESTRATOR_MODE');
        const rawOrchModeEnv = typeof orchModeMeta.value === 'string' ? orchModeMeta.value.trim().toLowerCase() : '';
        const orchestratorModeEnvOverride = !preview && ORCHESTRATOR_MODE_CHOICES.includes(rawOrchModeEnv) ? rawOrchModeEnv : null;
        const orchestrator = resolveOrchestratorInfo(preview, runtimeStatus, orchestratorMode);
        const guard = readGuardInfo(preview, orchestrator);
        const envVarNames = collectActiveEnvVarNames({
          preview,
          runtime,
          overrides: resolvedOverrides,
          fanoutInfo,
          orchestratorModeEnvOverride,
          guard,
          orchestrator,
        });
        const routeFallback = preview
          ? null
          : (runtimeStatus?.routeFallback && typeof runtimeStatus.routeFallback === 'object' ? runtimeStatus.routeFallback : null);
        const bypassTurn = preview
          ? (previewBypassTurn.armed && previewBypassTurn.expiresAt > Date.now()
            ? { ...previewBypassTurn, remainingMs: Math.max(0, previewBypassTurn.expiresAt - Date.now()) }
            : (previewBypassTurn = { ...DEFAULT_BYPASS_TURN }))
          : safeSync(() => resolvedActions.readBypassTurn(), { ...DEFAULT_BYPASS_TURN });
        const lockHealth = preview
          ? { ...DEFAULT_LOCK_HEALTH }
          : safeSync(() => resolvedActions.inspectLocks(), { ...DEFAULT_LOCK_HEALTH });
        const telemetry = preview
          ? emptyTelemetry(7)
          : safeSync(() => resolvedActions.summarizeTelemetry({ days: 7 }) ?? emptyTelemetry(7), emptyTelemetry(7));
        const externalAgent = preview
          ? { ...previewExternalAgent }
          : pickExternalAgent(safeSync(() => resolvedActions.resolveExternalAgentConfig(), DEFAULT_EXTERNAL_AGENT_SETTING));
        const localApiKey = preview ? '' : getExternalAgentApiKey(process.env, 'local');
        const externalAgentAvailability = preview
          ? previewExternalAgentAvailability(externalAgent.localBaseUrl)
          : await Promise.resolve()
            .then(() => resolvedActions.probeExternalAgents({
              force: false,
              localBaseUrl: externalAgent.localBaseUrl,
              localApiKey,
            }))
            .catch(() => emptyExternalAgentAvailability(externalAgent.localBaseUrl));
        json(res, 200, {
          version: install.version || PLUGIN_VERSION,
          settings,
          subagentRouting,
          experimentalModelPresets: EXPERIMENTAL_MODEL_PRESETS,
          overrides: resolvedOverrides,
          maxFanout,
          effectiveFanoutCap: fanoutInfo.cap,
          fanoutMode: fanoutInfo.mode,
          fanoutSource: fanoutInfo.source,
          install,
          runtime,
          guard,
          updateCheck,
          orchestratorMode,
          orchestratorModeChoices: ORCHESTRATOR_MODE_CHOICES,
          orchestratorModeEnvOverride,
          orchestrator,
          externalAgent,
          externalAgentChoices: {
            cli: [...EXTERNAL_AGENT_CLI_CHOICES],
            scope: [...EXTERNAL_AGENT_SCOPE_CHOICES],
          },
          externalAgentLocalPresets: { ...EXTERNAL_AGENT_LOCAL_PRESETS },
          externalAgentLocalConcurrencyChoices: [...EXTERNAL_AGENT_LOCAL_CONCURRENCY_CHOICES],
          externalAgentLocalContextChoices: [...EXTERNAL_AGENT_LOCAL_CONTEXT_CHOICES],
          externalAgentBaseUrlClis: [...EXTERNAL_AGENT_BASE_URL_CLIS],
          externalAgentAvailability,
          routeFallback,
          bypassTurn,
          lockHealth,
          telemetry,
          ...(Object.keys(envVarNames).length > 0 ? { envVarNames } : {}),
          csrfToken,
        });
        return;
      }
      // Older hosts may omit the UI token. Keep the caller checks above and
      // the panel's own CSRF requirement even when no SDK token is configured.
      if (!preview && uiToken && !authenticated) reject(401, 'UNAUTHORIZED', '宿主令牌无效，请从 AGY 重新打开面板。');
      const data = await readInput(req);
      if (!matchesSecret(data.csrfToken, csrfToken)) reject(403, 'INVALID_CSRF', '面板令牌无效，请刷新后重试。');
      if (path === '/api/settings') {
        checkSettingsPayload(data);
        const hasModel = Object.hasOwn(data, 'model');
        const hasResearchModel = Object.hasOwn(data, 'researchModel');
        const hasWorkerModel = Object.hasOwn(data, 'workerModel');
        const hasSubagentRouting = hasResearchModel || hasWorkerModel;
        const hasTaskTier = Object.hasOwn(data, 'taskTier');
        const hasOrchMode = Object.hasOwn(data, 'orchestratorMode');
        const hasMaxFanout = Object.hasOwn(data, 'maxFanout');
        const hasExternalAgent = Object.hasOwn(data, 'externalAgent');
        const normalizedMaxFanout = hasMaxFanout ? normalizeMaxFanout(data.maxFanout) : null;
        const externalAgentPatch = hasExternalAgent ? validateExternalAgentPatch(data.externalAgent) : null;
        if (hasModel && data.model !== 'auto' && !INVOCABLE_SUBAGENT_MODELS.has(data.model)) reject(400, 'INVALID_MODEL', '未知的子代理档位。');
        if (hasResearchModel && !isValidSubagentModelValue(data.researchModel)) reject(400, 'INVALID_MODEL', '未知的子代理档位。');
        if (hasWorkerModel && !isValidSubagentModelValue(data.workerModel)) reject(400, 'INVALID_MODEL', '未知的子代理档位。');
        if (hasTaskTier && (typeof data.taskTier !== 'string' || !TASK_TIER_CHOICES.includes(data.taskTier))) reject(400, 'INVALID_TASK_TIER', '未知的任务规模档位。');
        if (hasOrchMode && (typeof data.orchestratorMode !== 'string' || !ORCHESTRATOR_MODE_CHOICES.includes(data.orchestratorMode))) {
          reject(400, 'INVALID_ORCHESTRATOR_MODE', '未知的原生编排共存策略。');
        }
        if (hasMaxFanout && !normalizedMaxFanout) {
          reject(400, 'INVALID_MAX_FANOUT', '未知的单批并发上限。');
        }
        let settings;
        let subagentRouting;
        let savedOrchestratorMode;
        let externalAgentOverride;
        let localBaseUrlChanged = false;
        if (preview) {
          if (hasSubagentRouting) {
            memorySubagentRouting = {
              researchModel: hasResearchModel ? normalizeSubagentModelValue(data.researchModel) : memorySubagentRouting.researchModel,
              workerModel: hasWorkerModel ? normalizeSubagentModelValue(data.workerModel) : memorySubagentRouting.workerModel,
            };
          } else if (hasModel) {
            memorySettings = { model: data.model };
          }
          if (hasTaskTier) previewTaskTier = data.taskTier;
          if (hasOrchMode) previewOrchestratorMode = data.orchestratorMode;
          if (hasMaxFanout) previewMaxFanout = normalizedMaxFanout;
          if (hasExternalAgent) {
            const prevLocalUrl = previewExternalAgent.localBaseUrl;
            previewExternalAgent = checkedExternalAgentSetting({ ...previewExternalAgent, ...externalAgentPatch });
            localBaseUrlChanged = previewExternalAgent.localBaseUrl !== prevLocalUrl;
          }
          subagentRouting = { ...memorySubagentRouting };
          const alignedModel = hasSubagentRouting
            ? ((subagentRouting.workerModel === 'auto' || INVOCABLE_SUBAGENT_MODELS.has(subagentRouting.workerModel))
              ? subagentRouting.workerModel
              : (memorySettings?.model ?? (hasModel ? data.model : 'auto')))
            : (hasModel ? data.model : (memorySettings?.model ?? ((subagentRouting.workerModel === 'auto' || INVOCABLE_SUBAGENT_MODELS.has(subagentRouting.workerModel)) ? subagentRouting.workerModel : 'auto')));
          settings = { model: alignedModel, taskTier: previewTaskTier };
          if (hasOrchMode) savedOrchestratorMode = previewOrchestratorMode;
        } else {
          let savedModelValue;
          if (hasSubagentRouting) {
            const currentRouting = await resolvedActions.readSubagentRouting();
            const mergedRouting = {
              researchModel: hasResearchModel ? normalizeSubagentModelValue(data.researchModel) : currentRouting.researchModel,
              workerModel: hasWorkerModel ? normalizeSubagentModelValue(data.workerModel) : currentRouting.workerModel,
            };
            subagentRouting = await resolvedActions.writeSubagentRouting(mergedRouting);
            if (subagentRouting.workerModel === 'auto' || INVOCABLE_SUBAGENT_MODELS.has(subagentRouting.workerModel)) {
              savedModelValue = subagentRouting.workerModel;
            } else {
              const existingPanel = await resolvedActions.readPanelSettings();
              savedModelValue = existingPanel.model;
            }
          } else if (hasModel) {
            const savedModel = await resolvedActions.writePanelSettings({ model: data.model });
            subagentRouting = await resolvedActions.readSubagentRouting();
            savedModelValue = savedModel.model;
          } else {
            const existingPanel = await resolvedActions.readPanelSettings();
            subagentRouting = await resolvedActions.readSubagentRouting();
            savedModelValue = existingPanel.model;
          }
          const savedTier = hasTaskTier
            ? await resolvedActions.writeTaskTierSetting({ tier: data.taskTier })
            : await resolvedActions.readTaskTierSetting();
          if (hasOrchMode) {
            const writtenOrch = await resolvedActions.writeOrchestratorModeSetting(data.orchestratorMode);
            savedOrchestratorMode = writtenOrch?.mode ?? data.orchestratorMode;
          }
          if (hasMaxFanout) {
            await resolvedActions.writeFanoutSetting(normalizedMaxFanout);
          }
          if (hasExternalAgent) {
            const currentExternal = pickExternalAgent(
              safeSync(() => resolvedActions.readExternalAgentSetting(), DEFAULT_EXTERNAL_AGENT_SETTING)
            );
            const mergedExternal = checkedExternalAgentSetting({ ...currentExternal, ...externalAgentPatch });
            localBaseUrlChanged = mergedExternal.localBaseUrl !== currentExternal.localBaseUrl;
            const writtenExternal = await resolvedActions.writeExternalAgentSetting(mergedExternal);
            externalAgentOverride = writtenExternal ?? mergedExternal;
          }
          settings = { model: savedModelValue, taskTier: savedTier?.tier ?? 'auto' };
        }
        const fanoutSetting = preview
          ? { maxFanout: previewMaxFanout }
          : safeSync(() => resolvedActions.readFanoutSetting(), { maxFanout: 'auto' });
        const fanoutInfo = preview
          ? (previewMaxFanout === 'auto'
            ? { cap: DEFAULT_FANOUT_SAFETY_CAP, mode: 'auto', source: 'auto', raw: 'auto' }
            : { cap: Number.parseInt(previewMaxFanout, 10), mode: 'fixed', source: 'panel', raw: previewMaxFanout })
          : safeSync(() => resolvedActions.resolveFanoutCap(), { cap: DEFAULT_FANOUT_SAFETY_CAP, mode: 'auto', source: 'auto', raw: 'auto' });
        const rawOverrides = await resolvedActions.panelModelOverrides();
        const resolvedOverrides = {
          ...rawOverrides,
          maxFanout: !preview && fanoutInfo?.source === 'env' ? fanoutInfo.raw : null,
        };
        const envVarNames = collectActiveEnvVarNames({
          preview,
          overrides: resolvedOverrides,
          fanoutInfo,
        });
        const externalAgent = preview
          ? { ...previewExternalAgent }
          : pickExternalAgent(
            externalAgentOverride !== undefined
              ? externalAgentOverride
              : safeSync(() => resolvedActions.resolveExternalAgentConfig(), DEFAULT_EXTERNAL_AGENT_SETTING)
          );
        const localApiKey = preview ? '' : getExternalAgentApiKey(process.env, 'local');
        const externalAgentAvailability = preview
          ? previewExternalAgentAvailability(externalAgent.localBaseUrl)
          : await Promise.resolve()
            .then(() => resolvedActions.probeExternalAgents({
              force: localBaseUrlChanged,
              localBaseUrl: externalAgent.localBaseUrl,
              localApiKey,
            }))
            .catch(() => emptyExternalAgentAvailability(externalAgent.localBaseUrl));
        const responseBody = {
          ok: true,
          settings,
          subagentRouting,
          overrides: resolvedOverrides,
          maxFanout: normalizeMaxFanout(fanoutSetting?.maxFanout) ?? 'auto',
          effectiveFanoutCap: fanoutInfo.cap,
          fanoutMode: fanoutInfo.mode,
          fanoutSource: fanoutInfo.source,
          externalAgent,
          externalAgentChoices: {
            cli: [...EXTERNAL_AGENT_CLI_CHOICES],
            scope: [...EXTERNAL_AGENT_SCOPE_CHOICES],
          },
          externalAgentAvailability,
          ...(Object.keys(envVarNames).length > 0 ? { envVarNames } : {}),
        };
        if (hasOrchMode) responseBody.orchestratorMode = savedOrchestratorMode;
        json(res, 200, responseBody);
        return;
      }
      if (path === '/api/bypass-turn') {
        exactKeys(data, ['csrfToken', 'action']);
        const { action } = data;
        if (action !== 'arm' && action !== 'clear') reject(400, 'INVALID_ACTION', '无效的直通控制动作。');
        let bypassTurn;
        if (preview) {
          if (action === 'arm') {
            const now = Date.now();
            const ttl = 10 * 60 * 1000;
            previewBypassTurn = { armed: true, armedAt: now, expiresAt: now + ttl, remainingMs: ttl, source: 'preview' };
          } else {
            previewBypassTurn = { ...DEFAULT_BYPASS_TURN };
          }
          bypassTurn = { ...previewBypassTurn };
        } else if (action === 'arm') {
          bypassTurn = await resolvedActions.armBypassTurn({ source: 'panel' });
        } else {
          await resolvedActions.clearBypassTurn();
          bypassTurn = await resolvedActions.readBypassTurn();
        }
        json(res, 200, { ok: true, bypassTurn });
        return;
      }
      if (path === '/api/clean-locks') {
        const keys = Object.keys(data);
        if (!Object.hasOwn(data, 'csrfToken') || !keys.every(k => k === 'csrfToken' || k === 'includeBatchClaims')) {
          reject(400, 'INVALID_PAYLOAD', '请求字段无效。');
        }
        if (Object.hasOwn(data, 'includeBatchClaims') && typeof data.includeBatchClaims !== 'boolean') {
          reject(400, 'INVALID_PAYLOAD', '请求字段无效。');
        }
        const includeBatchClaims = Boolean(data.includeBatchClaims);
        if (preview) {
          json(res, 200, {
            ok: true,
            result: { removedLocks: 0, clearedClaimSessions: 0, remainingLocks: 0 },
            lockHealth: { ...DEFAULT_LOCK_HEALTH },
          });
          return;
        }
        const result = await resolvedActions.cleanStaleLocks({ includeBatchClaims });
        const lockHealth = await resolvedActions.inspectLocks();
        json(res, 200, { ok: true, result, lockHealth });
        return;
      }
      if (path === '/api/reset-fallback') {
        exactKeys(data, ['csrfToken']);
        const result = preview
          ? { cleared: true, clearedSessions: 0 }
          : await resolvedActions.clearRouteFallbackStatus();
        json(res, 200, { ok: true, result, routeFallback: null });
        return;
      }
      if (path === '/api/refresh-external-agents') {
        const keys = Object.keys(data);
        if (!Object.hasOwn(data, 'csrfToken') || !keys.every(k => k === 'csrfToken' || k === 'localBaseUrl')) {
          reject(400, 'INVALID_PAYLOAD', '请求字段无效。');
        }
        let targetLocalBaseUrl;
        if (Object.hasOwn(data, 'localBaseUrl') && data.localBaseUrl !== undefined && data.localBaseUrl !== '') {
          if (typeof data.localBaseUrl !== 'string') {
            reject(400, 'INVALID_EXTERNAL_AGENT', 'localBaseUrl 必须为字符串。');
          }
          const checked = checkedBaseUrl(data.localBaseUrl, { allowEmpty: false });
          if (!checked.ok) {
            reject(400, 'INVALID_EXTERNAL_AGENT', `localBaseUrl: ${checked.error}`);
          }
          targetLocalBaseUrl = checked.value;
        } else {
          targetLocalBaseUrl = preview
            ? previewExternalAgent.localBaseUrl
            : pickExternalAgent(
              safeSync(() => resolvedActions.resolveExternalAgentConfig(), DEFAULT_EXTERNAL_AGENT_SETTING)
            ).localBaseUrl;
        }
        const localApiKey = preview ? '' : getExternalAgentApiKey(process.env, 'local');
        const externalAgentAvailability = preview
          ? previewExternalAgentAvailability(targetLocalBaseUrl)
          : await resolvedActions.probeExternalAgents({
            force: true,
            localBaseUrl: targetLocalBaseUrl,
            localApiKey,
          });
        json(res, 200, { ok: true, externalAgentAvailability });
        return;
      }
      exactKeys(data, ['csrfToken']);
      if (preview) reject(403, 'UPDATE_UNSUPPORTED', `浏览器预览不更新真实 ${BRAND_NAME} 插件。`);
      if (updating) reject(409, 'UPDATE_IN_PROGRESS', '更新正在进行，请勿重复提交。');
      updating = true;
      try {
        const install = await inspect();
        if (!install.canUpdate) reject(403, 'UPDATE_UNSUPPORTED', install.reason || '此安装不支持面板更新。');
        const { status, version, previousVersion } = await resolvedActions.updateFromPanel(); // no caller-supplied options
        if (!['updated', 'current'].includes(status) || typeof version !== 'string' || typeof previousVersion !== 'string') throw new Error('Invalid update result');
        json(res, 200, { status, version, previousVersion });
      } finally { updating = false; }
    } catch (error) {
      req.resume();
      if (res.destroyed || res.headersSent) return;
      if (error instanceof PanelError && error.status === 413) res.setHeader('Connection', 'close');
      const fallback = path === '/api/update'
        ? { code: 'UPDATE_FAILED', message: '更新未完成，请检查网络和本机安装目录后重试。' }
        : path === '/api/settings'
          ? { code: 'SAVE_FAILED', message: '保存失败，请检查插件数据目录的写权限。' }
          : path.startsWith('/api/') && path !== '/api/state'
            ? { code: 'ACTION_FAILED', message: '操作执行失败，请重试。' }
            : { code: 'INTERNAL_ERROR', message: '无法读取面板数据。' };
      json(res, error instanceof PanelError ? error.status : 500, {
        error: error instanceof PanelError ? error.message : fallback.message,
        code: error instanceof PanelError ? error.code : fallback.code,
      });
    }
  };
}

// Programmatic tests inject only these fixed actions. Network clients can
// never choose a bind address, file, executable, installation target or URL.
export async function startPanel({ port = 0, preview = true, uiToken = '', actions = installed } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TypeError('Invalid panel port.');
  const server = createServer({ requestTimeout: 60_000, headersTimeout: 10_000 }, panelHandler({ preview, uiToken, actions }));
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, LOOPBACK, () => { server.off('error', fail); ok(); });
  });
  return server;
}

function portNumber(value, allowZero) {
  if (!/^\d{1,5}$/.test(value) || Number(value) > 65535 || (!allowZero && Number(value) === 0)) throw new Error('Invalid panel port.');
  return Number(value);
}
function launchOptions(args, env) {
  if (args.length) {
    if (args[0] !== '--preview' || args.length > 2) throw new Error('Usage: node main.mjs --preview [port]');
    return { preview: true, port: portNumber(args[1] ?? '0', true) };
  }
  if (env.ANTIGRAVITY_SIDECAR_WEB_PORT === undefined) return null;
  if (!env.ANTIGRAVITY_LS_ADDRESS || !env.ANTIGRAVITY_CSRF_TOKEN) throw new Error('Incomplete Antigravity sidecar environment. For browser preview, pass --preview [port].');
  return { preview: false, port: portNumber(env.ANTIGRAVITY_SIDECAR_WEB_PORT, false), uiToken: env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = launchOptions(process.argv.slice(2), process.env);
    if (!options) console.log('Start this panel in Antigravity, or run: node main.mjs --preview [port]');
    else {
      // Windows holds the process cwd open. Do not pin the installed sidecar
      // directory across a release replacement; assets use import.meta.url.
      if (!options.preview && process.platform === 'win32') process.chdir(tmpdir());
      const server = await startPanel(options);
      const addr = `${LOOPBACK}:${server.address().port}`;
      console.log(options.preview ? `[preview] http://${addr}/ (${BRAND_NAME} in-memory settings; updates disabled; ${GITHUB_REPO})` : `[sidecar] listening on ${addr} (${BRAND_NAME})`);
      const stop = () => { server.close(); server.closeIdleConnections?.(); };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
