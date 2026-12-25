#!/usr/bin/env node
/**
 * report.mjs — summarize real guard decisions and estimated context savings (v0.7.0).
 *
 * Doctor runs tag their entries with BATON_TEST=1 / PRO_TEST=1 / ARGON_TEST=1, so this report only shows
 * production decisions. Use it to tune thresholds with data instead of guesses.
 *
 *   node scripts/report.mjs            # last 7 days
 *   node scripts/report.mjs --days 30
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_NAME } from './env.mjs';
import { STATE_DIR, LOG_FILE, isHeliumModel } from './lib.mjs';

export { STATE_DIR, LOG_FILE };

export const MODEL_UNIT_PRICE = Object.freeze({
  local: 0.0,
  'gemini-4-hydrogen': 1.0,
  'gemini-helium': 1.0,
  flash: 1.0,
  flash_lite: 0.5,
  'gemini-4-neon': 3.0,
  'gemini-4-argon': 3.0,
  'gemini-4-carbon': 3.0,
  pro: 3.0,
});

function isLocalModelMarker(value) {
  if (typeof value !== 'string') return false;
  return /^local(?:[:/]|$)/i.test(value.trim());
}

function isLocalModelContext(context) {
  if (!context) return false;
  if (context === true) return true;
  if (typeof context === 'string') return isLocalModelMarker(context);
  if (typeof context !== 'object') return false;
  if (context.isLocal === true || context.local === true) return true;
  for (const key of ['cli', 'provider', 'backend', 'source', 'tier', 'runtime']) {
    if (isLocalModelMarker(context[key])) return true;
  }
  return false;
}

/**
 * Resolve normalized billing unit price for a model name/slug.
 * Local models ('local', 'local:*', 'local/*', or local context) are billed at 0.0x cloud cost.
 */
export function modelUnitPrice(modelName, context = null) {
  if (isLocalModelContext(context)) return 0;
  if (modelName && typeof modelName === 'object') {
    if (isLocalModelContext(modelName)) return 0;
    const nested = modelName.model ?? modelName.modelName ?? '';
    return modelUnitPrice(nested);
  }
  const name = String(modelName || '').trim();
  if (!name) return 1.0;
  if (isLocalModelMarker(name)) return 0;
  if (isHeliumModel(name)) return 1.0;
  if (/hydrogen/i.test(name)) return 1.0;
  if (/flash[_\s-]?lite/i.test(name)) return 0.5;
  if (/flash/i.test(name)) return 1.0;
  if (/neon|argon|carbon|\bpro\b/i.test(name)) return 3.0;
  return 1.0;
}

export function readLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

export function findLogFiles(stateDir = STATE_DIR) {
  const files = new Set();
  const logFile = stateDir === STATE_DIR ? LOG_FILE : path.join(stateDir, 'decisions.jsonl');
  const rot1 = path.join(stateDir, 'decisions.1.jsonl');
  const rot2 = `${logFile}.1`;

  if (fs.existsSync(logFile)) files.add(logFile);
  if (fs.existsSync(rot1)) files.add(rot1);
  if (fs.existsSync(rot2)) files.add(rot2);

  try {
    const entries = fs.readdirSync(stateDir);
    for (const entry of entries) {
      if (entry.startsWith('decisions.archive-') && entry.endsWith('.jsonl')) {
        files.add(path.join(stateDir, entry));
      }
    }
  } catch {
    /* ignore readdir error */
  }
  return [...files];
}

export function loadDecisions(stateDir = STATE_DIR, sinceMs = 0) {
  const logFiles = findLogFiles(stateDir);
  const rows = [];
  for (const f of logFiles) {
    const lines = readLines(f);
    for (const line of lines) {
      try {
        const row = JSON.parse(line);
        if (row && typeof row === 'object' && !Array.isArray(row) &&
            typeof row.hook === 'string' && typeof row.action === 'string' &&
            !row.test && (!sinceMs || Date.parse(row.ts) >= sinceMs)) {
          rows.push(row);
        }
      } catch {
        /* ignore corrupt line */
      }
    }
  }
  return rows;
}

export function loadExternalAgentRuns(stateDir = STATE_DIR, sinceMs = 0) {
  const logFiles = findLogFiles(stateDir);
  const rows = [];
  for (const f of logFiles) {
    const lines = readLines(f);
    for (const line of lines) {
      try {
        const row = JSON.parse(line);
        if (row && typeof row === 'object' && !Array.isArray(row) &&
            row.event === 'external_agent_run' &&
            !row.test && (!sinceMs || Date.parse(row.ts) >= sinceMs)) {
          rows.push(row);
        }
      } catch {
        /* ignore corrupt line */
      }
    }
  }
  return rows;
}

function count(list) {
  const map = new Map();
  for (const item of list) map.set(item, (map.get(item) || 0) + 1);
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

export function estimateContextSavings(rows) {
  let savedBytes = 0;
  for (const r of rows) {
    if (r.hook !== 'guard-read-file' || r.mode === 'shadow' || r.mode === 'off' ||
        !['deny', 'slice'].includes(r.action)) continue;
    const bytes = Number(r.bytes);
    const lines = Number(r.lines);
    if (!Number.isFinite(bytes) || bytes <= 0) continue;
    if (!Number.isFinite(lines) || lines <= 0) {
      if (r.action === 'deny') savedBytes += bytes;
      continue;
    }
    const requested = r.requestedLines !== undefined ? Number(r.requestedLines)
      : Math.min(r.end ?? lines, lines) - (r.start ?? 1) + 1;
    if (!Number.isFinite(requested)) continue;
    const requestedLines = Math.min(lines, Math.max(0, requested));
    const delivered = r.action === 'deny' ? 0 : r.deliveredLines !== undefined
      ? Number(r.deliveredLines) : Math.min(150, requestedLines);
    if (!Number.isFinite(delivered)) continue;
    const savedLines = requestedLines - Math.min(requestedLines, Math.max(0, delivered));
    savedBytes += Math.round(bytes * savedLines / lines);
  }
  return { savedBytes, savedKB: savedBytes / 1024, savedTokens: Math.round(savedBytes / 4) };
}

export function denyLabel(r) {
  const reason = String(r.reason || '');
  const file = r.base || r.path || '?';
  if (r.hook === 'guard-command') {
    if (r.rule === 'thrash-circuit-breaker' || /死循环熔断/.test(String(r.reason || ''))) {
      return `${r.command || '命令'} (死循环熔断)`;
    }
    return r.command || '命令';
  }
  if (r.hook === 'guard-subagent') {
    if (r.subAction === 'list' || /轮询|manage_subagents.*list/.test(reason)) return '轮询拦截 (manage_subagents:list)';
    if (/状态锁|写入失败/.test(reason)) return '派单状态更新失败';
    if (/并发/.test(reason)) return '并发超限拦截 (invoke_subagent)';
    if (/递归|子代理不得|套娃/.test(reason)) return `子代理递归拦截 (${r.tool || 'invoke_subagent'})`;
    return `派单拦截 (${r.tool || 'invoke_subagent'})`;
  }
  if (r.hook === 'guard-write-file') {
    if (r.rule === 'file-conflict' || /并发互斥|锁定修改/.test(reason)) return `同批文件冲突: ${file}`;
    if (r.rule === 'protected-config' || /安全拦截/.test(reason)) return `配置保护: ${file}`;
    if (r.rule === 'parent-unresolved' || /父会话关联缺失/.test(reason)) return `父会话未关联: ${file}`;
    if (r.rule === 'state-update' || /状态锁|写入失败/.test(reason)) return `写入状态更新失败: ${file}`;
    return `直改超限: ${file}`;
  }
  return r.lines === undefined ? file : `${file} (${r.lines} 行)`;
}

export function tierStats(rows) {
  const resolved = rows.filter((r) => r.hook === 'pre-invocation' && r.action === 'tier' && r.tier);
  const escalations = rows.filter((r) => r.action === 'tier-escalate');
  const denies = rows.filter((r) => r.action === 'deny' && r.tier);
  return {
    distribution: count(resolved.map((r) => r.tier)),
    escalations: escalations.length,
    escalationFrom: count(escalations.map((r) => r.tier).filter(Boolean)),
    deniesByTier: count(denies.map((r) => r.tier)),
    byHarness: count(resolved.map((r) => `${r.harness || 'antigravity'}:${r.tier}`)),
    deniesByHarness: count(denies.map((r) => `${r.harness || 'antigravity'}:${r.tier}`)),
  };
}

const METRIC_COUNTER_KEYS = [
  'readsAllowed', 'readsDenied', 'readsSliced',
  'writesAllowed', 'writesDenied', 'glueExempted',
  'researchDispatched', 'selfDispatched',
  'dumpsBlocked', 'shellBypassBlocked', 'thrashBlocked', 'buildBlocked',
  'routeFallbacks', 'directBypasses',
  'estimatedBytesSaved',
];

function emptyRawCounters() {
  const out = {};
  for (const k of METRIC_COUNTER_KEYS) out[k] = 0;
  return out;
}

function readMetricsFile(stateDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(stateDir, 'metrics.json'), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      totals: parsed.totals && typeof parsed.totals === 'object' ? parsed.totals : {},
      daily: parsed.daily && typeof parsed.daily === 'object' ? parsed.daily : {},
      sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
    };
  } catch {
    return null;
  }
}

function addCountersFromObject(target, src) {
  if (!src || typeof src !== 'object') return;
  for (const k of METRIC_COUNTER_KEYS) {
    const v = Number(src[k]);
    if (Number.isFinite(v) && v > 0) target[k] += v;
  }
}

function deriveCountersFromDecisions(rows) {
  const c = emptyRawCounters();
  c.estimatedBytesSaved = estimateContextSavings(rows).savedBytes;
  for (const r of rows) {
    if (!r || typeof r !== 'object' || r.mode === 'shadow' || r.mode === 'off') continue;
    if (r.hook === 'guard-read-file') {
      if (r.action === 'pass') c.readsAllowed += 1;
      else if (r.action === 'deny') c.readsDenied += 1;
      else if (r.action === 'slice') c.readsSliced += 1;
    } else if (r.hook === 'guard-write-file') {
      if (r.action === 'pass') c.writesAllowed += 1;
      else if (r.action === 'glue-exempt') {
        c.writesAllowed += 1;
        c.glueExempted += 1;
      } else if (r.action === 'deny') {
        c.writesDenied += 1;
      }
    } else if (r.hook === 'guard-subagent') {
      if ((r.action === 'rewrite' || r.action === 'pass') && r.typeName) {
        if (r.typeName === 'research') c.researchDispatched += 1;
        else c.selfDispatched += 1;
      }
    } else if (r.hook === 'guard-command' && r.action === 'deny') {
      if (r.rule === 'dump') c.dumpsBlocked += 1;
      else if (r.rule === 'thrash-circuit-breaker') c.thrashBlocked += 1;
      else if (r.rule === 'concurrent-full-build' || r.rule === 'build-mutex-busy') c.buildBlocked += 1;
      else if (r.rule === 'shell-write-bypass' || r.rule === 'shell-write-conflict') {
        c.shellBypassBlocked += 1;
        c.writesDenied += 1;
      } else if (r.rule === 'shell-read-bypass') {
        c.shellBypassBlocked += 1;
        c.readsDenied += 1;
      }
    } else if (r.hook === 'post-tool-use' && r.action === 'route-fallback') {
      c.routeFallbacks += 1;
    } else if (r.hook === 'pre-invocation' && r.action === 'direct-bypass') {
      c.directBypasses += 1;
    }
  }
  return c;
}

function mergeCounters(primary, fallback) {
  const merged = emptyRawCounters();
  for (const k of METRIC_COUNTER_KEYS) {
    merged[k] = Math.max(Number(primary?.[k]) || 0, Number(fallback?.[k]) || 0);
  }
  return merged;
}

function nonNegativeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function summarizeExternalAgentRuns(rows = [], cloudOffloadedCount = 0) {
  const externalAgentByCli = {};
  let externalAgentRuns = 0;
  let externalAgentSuccessRuns = 0;
  let externalAgentTotalDurationMs = 0;
  let externalAgentTotalTurns = 0;
  let externalAgentTotalToolCalls = 0;

  let localRuns = 0;
  let localSuccessRuns = 0;
  let localPromptTokens = 0;
  let localCompletionTokens = 0;
  let localTotalTokens = 0;
  let localTotalDurationMs = 0;
  let localTotalTurns = 0;
  let localTotalToolCalls = 0;

  for (const r of rows) {
    if (!r || typeof r !== 'object' || r.event !== 'external_agent_run' || r.test) continue;
    const cli = String(r.cli || 'unknown').trim().toLowerCase() || 'unknown';
    const ok = r.exitOk === true;
    const durationMs = nonNegativeNumber(r.durationMs);
    const turns = nonNegativeNumber(r.turns);
    const toolCalls = nonNegativeNumber(r.toolCalls);

    externalAgentRuns += 1;
    if (ok) externalAgentSuccessRuns += 1;
    externalAgentByCli[cli] = (externalAgentByCli[cli] || 0) + 1;
    externalAgentTotalDurationMs += durationMs;
    externalAgentTotalTurns += turns;
    externalAgentTotalToolCalls += toolCalls;

    if (cli === 'local') {
      const promptTokens = nonNegativeNumber(r.promptTokens);
      const completionTokens = nonNegativeNumber(r.completionTokens);
      const explicitTotal = nonNegativeNumber(r.totalTokens);
      const runTotalTokens = explicitTotal > 0 ? explicitTotal : (promptTokens + completionTokens);

      localRuns += 1;
      if (ok) localSuccessRuns += 1;
      localPromptTokens += promptTokens;
      localCompletionTokens += completionTokens;
      localTotalTokens += runTotalTokens;
      localTotalDurationMs += durationMs;
      localTotalTurns += turns;
      localTotalToolCalls += toolCalls;
    }
  }

  const safeCloudOffloaded = nonNegativeNumber(cloudOffloadedCount);
  const flashUnitSaving = Math.max(0, MODEL_UNIT_PRICE.flash - MODEL_UNIT_PRICE.local);
  const localEstimatedFlashCallsSaved = Math.round(localSuccessRuns * flashUnitSaving * 100) / 100;
  const totalAgentDispatches = safeCloudOffloaded + externalAgentRuns;
  const localCloudOffloadRate = totalAgentDispatches > 0
    ? Math.round((localSuccessRuns / totalAgentDispatches) * 1000) / 10
    : 0;

  return {
    externalAgentRuns,
    externalAgentSuccessRuns,
    externalAgentByCli,
    externalAgentTotalDurationMs,
    externalAgentTotalTurns,
    externalAgentTotalToolCalls,
    localRuns,
    localSuccessRuns,
    localPromptTokens,
    localCompletionTokens,
    localTotalTokens,
    localTotalDurationMs,
    localTotalTurns,
    localTotalToolCalls,
    localEstimatedFlashCallsSaved,
    localCloudOffloadRate,
  };
}

function finalizeBucket(raw, externalRows = []) {
  const c = emptyRawCounters();
  addCountersFromObject(c, raw);
  const totalOffloaded = c.researchDispatched + c.selfDispatched;
  const estimatedTokensSaved = Math.round(c.estimatedBytesSaved / 4)
    + c.researchDispatched * 2500
    + c.selfDispatched * 4000;
  const totalAllowed = c.readsAllowed + c.writesAllowed + c.researchDispatched + c.selfDispatched;
  const totalDenied = c.readsDenied + c.writesDenied
    + c.dumpsBlocked + c.shellBypassBlocked + c.thrashBlocked + c.buildBlocked;
  const denom = totalAllowed + totalDenied;
  const frictionRate = denom > 0 ? Math.round((totalDenied / denom) * 1000) / 10 : 0;
  const frictionHint = denom >= 5 && frictionRate > 20;
  const external = summarizeExternalAgentRuns(externalRows, totalOffloaded);
  return {
    ...c,
    totalOffloaded,
    estimatedTokensSaved,
    totalAllowed,
    totalDenied,
    frictionRate,
    frictionHint,
    ...external,
  };
}

export function summarizeTelemetry({ stateDir = STATE_DIR, days = 7, now = Date.now() } = {}) {
  const safeDays = Math.max(1, Math.floor(Number(days) || 7));
  const recentDayKeys = new Set();
  for (let i = 0; i < safeDays; i += 1) {
    recentDayKeys.add(new Date(now - i * 86400000).toISOString().slice(0, 10));
  }

  const metrics = readMetricsFile(stateDir);
  const allRows = loadDecisions(stateDir, 0);
  const recentRows = allRows.filter((r) => {
    const t = Date.parse(r.ts);
    return Number.isFinite(t) && recentDayKeys.has(new Date(t).toISOString().slice(0, 10));
  });

  const allExternalRows = loadExternalAgentRuns(stateDir, 0);
  const recentExternalRows = allExternalRows.filter((r) => {
    const t = Date.parse(r.ts);
    return Number.isFinite(t) && recentDayKeys.has(new Date(t).toISOString().slice(0, 10));
  });

  const decTotals = deriveCountersFromDecisions(allRows);
  const decRecent = deriveCountersFromDecisions(recentRows);

  const mTotals = emptyRawCounters();
  const mRecent = emptyRawCounters();
  if (metrics) {
    addCountersFromObject(mTotals, metrics.totals);
    for (const dayKey of recentDayKeys) {
      addCountersFromObject(mRecent, metrics.daily[dayKey]);
    }
  }

  const totals = finalizeBucket(mergeCounters(mTotals, decTotals), allExternalRows);
  const recent7d = finalizeBucket(mergeCounters(mRecent, decRecent), recentExternalRows);

  let latestConv = '';
  let latestEntry = null;
  let latestUpdatedAt = -1;
  if (metrics) {
    for (const [conv, entry] of Object.entries(metrics.sessions)) {
      if (!entry || typeof entry !== 'object') continue;
      const updatedAt = Number(entry.updatedAt) || 0;
      if (updatedAt >= latestUpdatedAt) {
        latestUpdatedAt = updatedAt;
        latestConv = conv;
        latestEntry = entry;
      }
    }
  }

  const latestExternalRows = latestConv
    ? allExternalRows.filter((r) => String(r.conv || '') === latestConv)
    : [];

  const latestSession = latestEntry
    ? {
        conv: latestConv,
        updatedAt: Math.max(0, latestUpdatedAt),
        harness: String(latestEntry.harness || ''),
        ...finalizeBucket(latestEntry, latestExternalRows),
      }
    : {
        conv: '',
        updatedAt: 0,
        harness: '',
        ...finalizeBucket(null, []),
      };

  return { days: safeDays, totals, recent7d, latestSession };
}

function formatDurationMs(ms) {
  const n = nonNegativeNumber(ms);
  if (n >= 1000) return `${(n / 1000).toFixed(1)}s`;
  return `${Math.round(n)}ms`;
}

export function formatExternalAgentSummary(bucket, { days = 7, markdown = false } = {}) {
  if (!bucket || (bucket.externalAgentRuns <= 0 && bucket.localRuns <= 0)) return '';
  const cliEntries = Object.entries(bucket.externalAgentByCli || {})
    .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  const successRate = bucket.externalAgentRuns > 0
    ? Math.round((bucket.externalAgentSuccessRuns / bucket.externalAgentRuns) * 1000) / 10
    : 0;

  if (markdown) {
    const cliMd = cliEntries.map(([cli, n]) => `\`${cli}\`: ${n}`).join(', ') || '-';
    const lines = [
      `### 外部代理与本地模型汇总（近 ${days} 天）`,
      '',
      '| 指标 | 数值 |',
      '| --- | --- |',
      `| 外部代理调用 | ${bucket.externalAgentRuns} 次（成功 ${bucket.externalAgentSuccessRuns} 次，成功率 ${successRate}%） |`,
      `| 按 CLI 分布 | ${cliMd} |`,
    ];
    if (bucket.localRuns > 0) {
      const localDetail = bucket.localTotalTurns > 0 || bucket.localTotalToolCalls > 0
        ? `，${bucket.localTotalTurns} 轮 / ${bucket.localTotalToolCalls} 次工具调用`
        : '';
      lines.push(
        `| 本地模型 (\`local\`, \`0.0x\` 云端成本) | ${bucket.localRuns} 次（成功 ${bucket.localSuccessRuns} 次），耗时 ${formatDurationMs(bucket.localTotalDurationMs)}${localDetail} |`,
        `| 本地模型 Tokens | ${bucket.localTotalTokens.toLocaleString('en-US')}（prompt ${bucket.localPromptTokens.toLocaleString('en-US')} / completion ${bucket.localCompletionTokens.toLocaleString('en-US')}） |`,
        `| 相对云端 \`flash (1.0x)\` 估算节省 | ${bucket.localEstimatedFlashCallsSaved} 次云端调用（云端调用分担比例 ${bucket.localCloudOffloadRate}%） |`,
      );
    }
    return lines.join('\n');
  }

  const cliText = cliEntries.map(([cli, n]) => `${cli}: ${n}`).join(', ') || '-';
  const lines = [
    `外部代理与本地模型汇总（近 ${days} 天）：`,
    `  外部代理调用：总计 ${bucket.externalAgentRuns} 次（成功 ${bucket.externalAgentSuccessRuns} 次，成功率 ${successRate}%）`,
    `  按 CLI 分布：${cliText}`,
  ];
  if (bucket.localRuns > 0) {
    const localDetail = bucket.localTotalTurns > 0 || bucket.localTotalToolCalls > 0
      ? `，${bucket.localTotalTurns} 轮 / ${bucket.localTotalToolCalls} 次工具调用`
      : '';
    lines.push(
      `  本地模型 (local, 0.0x 云端成本)：${bucket.localRuns} 次（成功 ${bucket.localSuccessRuns} 次），耗时 ${formatDurationMs(bucket.localTotalDurationMs)}${localDetail}`,
      `  本地模型 Tokens：${bucket.localTotalTokens.toLocaleString('en-US')}（prompt ${bucket.localPromptTokens.toLocaleString('en-US')} / completion ${bucket.localCompletionTokens.toLocaleString('en-US')}）`,
      `  相对云端 flash (1.0x) 估算节省：${bucket.localEstimatedFlashCallsSaved} 次云端调用（云端调用分担比例：${bucket.localCloudOffloadRate}%）`,
    );
  }
  return lines.join('\n');
}

function printExternalAgentSummary(summary, { markdown = false } = {}) {
  const rendered = formatExternalAgentSummary(summary?.recent7d, { days: summary?.days ?? 7, markdown });
  if (!rendered) return;
  console.log(`\n${rendered}`);
}

function printFrictionSummary(days, summary = null) {
  if (!fs.existsSync(path.join(STATE_DIR, 'metrics.json'))) return;
  const resolved = summary || summarizeTelemetry({ stateDir: STATE_DIR, days });
  const r = resolved.recent7d;
  console.log(`\n摩擦率与卸载概览 (近 ${resolved.days} 天)：`);
  console.log(`  拒绝率 (Friction Rate)：${r.frictionRate}%（放行 ${r.totalAllowed} / 拦截 ${r.totalDenied}）`);
  console.log(`  胶水豁免：${r.glueExempted} 次；子代理卸载：${r.totalOffloaded} 次（research ${r.researchDispatched} / self ${r.selfDispatched}）`);
}

function printTierSummary(rows) {
  const stats = tierStats(rows);
  console.log('\n任务规模分档（Tier Summary）：');
  if (stats.distribution.length === 0) {
    console.log('  暂无判档记录（v0.9.0 起 PreInvocation 每轮记录一次判档）。');
    return;
  }
  const total = stats.distribution.reduce((sum, [, n]) => sum + n, 0);
  for (const [tier, n] of stats.distribution) {
    console.log(`  ${tier}: ${n} 轮（${Math.round(n / total * 100)}%）`);
  }
  console.log(`  轮内升档：${stats.escalations} 次`);
  for (const [tier, n] of stats.deniesByTier) console.log(`  ${tier} 档 deny：${n} 次`);
  for (const [key, n] of stats.byHarness) console.log(`  平台分布 ${key}：${n} 轮`);
  for (const [key, n] of stats.deniesByHarness) console.log(`  平台 deny ${key}：${n} 次`);
}

function printRoiSummary(rows) {
  console.log('\n策略分布与省流估算（ROI Summary）：');
  const strategies = count(rows.filter((r) => r.hook === 'session-start' && r.strategy)
    .map((r) => r.strategy));
  for (const [strategy, n] of strategies) console.log(`  ${strategy}: ${n}`);
  if (strategies.length === 0) console.log('  暂无启动策略记录。');

  const { savedKB, savedTokens } = estimateContextSavings(rows);
  console.log(`  预估节省主模型上下文：${savedKB.toFixed(1)} KB（约 ${savedTokens.toLocaleString('en-US')} Tokens，按 4 bytes/token 估算）`);
  printTierSummary(rows);
}

export function runCli(args = process.argv) {
  const daysArg = args.indexOf('--days');
  const days = daysArg > -1 ? Number(args[daysArg + 1]) : 7;
  if (!Number.isFinite(days) || days <= 0) {
    console.error('--days 必须是大于 0 的有限天数。');
    process.exitCode = 1;
    return;
  }
  const jsonMode = args.includes('--json');
  const markdownMode = args.includes('--markdown') || args.includes('--md');
  const since = Date.now() - days * 24 * 60 * 60 * 1000;
  const rows = loadDecisions(STATE_DIR, since);
  const telemetry = summarizeTelemetry({ stateDir: STATE_DIR, days });

  if (jsonMode) {
    console.log(JSON.stringify({ ...telemetry, tierStats: tierStats(rows), rows: rows.length }, null, 2));
    return;
  }

  if (markdownMode) {
    const { savedKB, savedTokens } = estimateContextSavings(rows);
    const r = telemetry.recent7d;
    const lines = [
      `## ${BRAND_NAME} 决策报告（最近 ${days} 天）`,
      '',
      `- 决策总数：${rows.length} 条（涉及 ${new Set(rows.map((row) => row.conv).filter(Boolean)).size} 个会话）`,
      `- 预估节省主模型上下文：${savedKB.toFixed(1)} KB（约 ${savedTokens.toLocaleString('en-US')} Tokens）`,
      `- 拒绝率 (Friction Rate)：${r.frictionRate}%（放行 ${r.totalAllowed} / 拦截 ${r.totalDenied}），子代理卸载：${r.totalOffloaded} 次`,
    ];
    const extMd = formatExternalAgentSummary(r, { days: telemetry.days, markdown: true });
    if (extMd) {
      lines.push('', extMd);
    }
    console.log(lines.join('\n'));
    return;
  }

  console.log(`\n${BRAND_NAME} 决策报告（最近 ${days} 天，已排除 doctor 自检）\n`);

  if (rows.length === 0) {
    console.log('  没有任何真实决策记录。');
    console.log('  可能是：还没在新会话里用过插件，或 Hook 未生效（请在维护工程运行 node scripts/doctor.mjs）。\n');
    printRoiSummary(rows);
    printFrictionSummary(days, telemetry);
    printExternalAgentSummary(telemetry);
    return;
  }

  const pad = (value, width) => String(value).padEnd(width);

  console.log(`共 ${rows.length} 条决策，涉及 ${new Set(rows.map((r) => r.conv).filter(Boolean)).size} 个会话\n`);

  console.log('按 Hook / 动作：');
  for (const [name, n] of count(rows.map((r) => `${r.hook}/${r.action}`))) {
    console.log(`  ${pad(name, 34)} ${n}`);
  }

  const rewrites = rows.filter((r) => r.action === 'rewrite' && r.from !== r.to);
  if (rewrites.length > 0) {
    console.log('\n模型降级（真实发生的）：');
    for (const [name, n] of count(rewrites.map((r) => `${r.from} → ${r.to}`))) {
      console.log(`  ${pad(name, 34)} ${n}`);
    }
  }

  const slices = rows.filter((r) => r.action === 'slice');
  if (slices.length > 0) {
    console.log('\n被自动切片的文件（Top 8）：');
    for (const [name, n] of count(slices.map((r) => `${r.base} (${r.lines} 行)`)).slice(0, 8)) {
      console.log(`  ${pad(name, 44)} ${n}`);
    }
  }

  const denies = rows.filter((r) => r.action === 'deny');
  if (denies.length > 0) {
    console.log('\n拦截（Top 8）：');
    for (const [name, n] of count(denies.map(denyLabel)).slice(0, 8)) {
      console.log(`  ${pad(String(name).slice(0, 60), 62)} ${n}`);
    }
  }

  const nudges = rows.filter((r) => r.hook === 'pre-invocation' && r.action === 'inject').length;
  console.log(`\n漂移提醒注入：${nudges} 次`);
  printRoiSummary(rows);

  const shadow = rows.filter((r) => r.mode === 'shadow').length;
  if (shadow > 0) console.log(`其中 shadow 模式（只记录未生效）：${shadow} 条`);

  printFrictionSummary(days, telemetry);
  printExternalAgentSummary(telemetry);

  console.log('\n提示：在维护工程调整 scripts/guard-read-file.mjs 阈值并运行自检，再部署到安装目录。\n');
}

function isMainModule() {
  return Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
}

if (isMainModule()) {
  runCli();
}
