#!/usr/bin/env node
/**
 * PostToolUse hook for runtime route fallback and subagent command tracking.
 *
 * 1. Route fallback — when a main-agent subagent dispatch fails due to an
 *    invalid/unavailable model error, persist `routeFallback` in session and
 *    runtime status so subsequent dispatches automatically fall back to `inherit`.
 * 2. Command tracking — release matching `BUILD_LOCK_FILE`, record real
 *    `exitOk` on subagent commands (child + parent), and suggest `[ESCALATE]`
 *    after >= 2 consecutive command failures.
 *
 * AGY redline: on Antigravity, ALWAYS output `{}` (never `overwriteResult`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND_NAME } from './env.mjs';
import {
  BUILD_LOCK_FILE,
  adapterFor,
  currentMode,
  getArgs,
  getHarness,
  isCustomSubagentModel,
  isSubAgent,
  lastUserInput,
  level1FallbackModel,
  logDecision,
  maskSecrets,
  output,
  readCapabilities,
  readPayload,
  readSession,
  recordMetric,
  resolveFanoutCap,
  sessionExists,
  setContext,
  tierLimits,
  toolName,
  updateRuntimeStatus,
  updateSession,
} from './lib.mjs';

const SPAWN_TOOLS = new Set(['invoke_subagent', 'Task', 'Agent', 'spawn_agent']);
const SHELL_TOOLS = new Set(['run_command', 'Bash', 'shell', 'exec_command']);

const MODEL_ROUTING_ERROR_RE =
  /invalid.*model|unknown\s+model|model.*not\s+found|unsupported.*model|model\s+alias|invalid\s+argument.*model|no\s+such\s+model|model.*unavailable|enum.*model|model.*enum|schema.*model|model.*schema|must\s+be\s+one\s+of.*(?:flash|inherit|pro)/i;
const NON_ROUTING_ERROR_RE = /cancel|aborted|quota|rate.?limit|429/i;
const EXTERNAL_AGENT_SCRIPT_RE = /(?:^|[\s"'`\\/])scripts[\\/]external-agent\.mjs(?:$|[\s"'`])/i;
const EXTERNAL_AGENT_SELF_ROLE_RE = /(?:^|\s)--role(?:=|\s+)["']?self["']?(?=$|\s|[;&|])/i;

export function isExternalAgentSelfCommand(cmdStr) {
  const text = String(cmdStr || '').trim();
  if (!text) return false;
  return EXTERNAL_AGENT_SCRIPT_RE.test(text) && EXTERNAL_AGENT_SELF_ROLE_RE.test(text);
}

function isCommandExitOk(payload, errText) {
  if (errText) return false;
  if (payload?.is_error === true || payload?.tool_response?.is_error === true) return false;
  const code = payload?.exitCode ?? payload?.exit_code ?? payload?.tool_response?.exitCode ?? payload?.tool_response?.exit_code;
  if (typeof code === 'number' && Number.isFinite(code) && code !== 0) return false;
  return true;
}

export function isModelRoutingError(errText) {
  const text = String(errText || '').trim();
  if (!text) return false;
  return MODEL_ROUTING_ERROR_RE.test(text) && !NON_ROUTING_ERROR_RE.test(text);
}

function clean(value) {
  return String(value ?? '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

function extractErrorText(payload) {
  const rawErr = payload?.error || payload?.tool_response?.error || payload?.toolError || '';
  if (!rawErr) return '';
  if (typeof rawErr === 'object') {
    return String(rawErr.message || rawErr.error || JSON.stringify(rawErr)).trim();
  }
  return String(rawErr).trim();
}

function normCommand(cmd) {
  return String(cmd || '').trim().replace(/\s+/g, ' ');
}

function releaseMatchingBuildLock(toolCallId, convId) {
  try {
    if (!BUILD_LOCK_FILE || !fs.existsSync(BUILD_LOCK_FILE)) return;
    const raw = fs.readFileSync(BUILD_LOCK_FILE, 'utf8');
    const lock = JSON.parse(raw);
    if (!lock || typeof lock !== 'object') return;
    const matchesToolCall = Boolean(toolCallId && lock.toolCallId === toolCallId);
    const matchesConv = Boolean(convId && lock.convId === convId);
    if (matchesToolCall || matchesConv) {
      fs.unlinkSync(BUILD_LOCK_FILE);
    }
  } catch {
    /* ignore missing, invalid, or already-removed build lock */
  }
}

function updateLatestCommandResult(commands, convId, normCmd, exitOk, requireConvMatch = false) {
  if (!Array.isArray(commands) || commands.length === 0) return false;
  const matchesConv = (entry) =>
    requireConvMatch
      ? Boolean(convId) && entry?.conversationId === convId
      : !entry?.conversationId || !convId || entry.conversationId === convId;

  const findLastIndex = (predicate) => {
    for (let i = commands.length - 1; i >= 0; i -= 1) {
      if (predicate(commands[i])) return i;
    }
    return -1;
  };

  let idx = -1;
  if (normCmd) {
    idx = findLastIndex((e) => matchesConv(e) && e?.exitOk === undefined && normCommand(e?.command) === normCmd);
  }
  if (idx === -1) {
    idx = findLastIndex((e) => matchesConv(e) && e?.exitOk === undefined);
  }
  if (idx === -1 && normCmd) {
    idx = findLastIndex((e) => matchesConv(e) && normCommand(e?.command) === normCmd);
  }
  if (idx === -1 && !requireConvMatch) {
    idx = findLastIndex((e) => matchesConv(e));
  }
  if (idx === -1) return false;
  commands[idx] = { ...commands[idx], exitOk };
  return true;
}

function run() {
  const payload = readPayload();
  setContext(payload);
  const mode = currentMode();
  if (mode === 'off') {
    output({});
    return;
  }

  const tName = toolName(payload);
  const errText = extractErrorText(payload);
  const toolCallId = String(payload?.toolCall?.id || payload?.tool_use_id || '');
  const convId = String(payload?.conversationId || '');
  const harness = getHarness();
  let additionalContext = '';

  /* Branch A: subagent dispatch model-routing self-healing */
  if (SPAWN_TOOLS.has(tName)) {
    if (!isSubAgent(payload) && errText) {
      const args = getArgs(payload);
      const session = convId ? readSession(convId) : null;
      const recentDispatches = Array.isArray(session?.recentSubagentDispatches)
        ? session.recentSubagentDispatches
        : [];
      let dispatch = null;
      if (toolCallId) {
        for (let i = recentDispatches.length - 1; i >= 0; i -= 1) {
          if (recentDispatches[i] && recentDispatches[i].toolCallId === toolCallId) {
            dispatch = recentDispatches[i];
            break;
          }
        }
      }
      if (!dispatch && session?.lastSubagentDispatch && typeof session.lastSubagentDispatch === 'object') {
        dispatch = session.lastSubagentDispatch;
      }

      const usedModel = clean(dispatch?.model || args.Model || args.model);
      const role = dispatch?.role || (clean(args.TypeName).toLowerCase() === 'research' ? 'research' : 'self');
      const agyEnum = Boolean(adapterFor(harness).enforcesSubagentModelEnum);
      const isCustom = agyEnum && (dispatch ? Boolean(dispatch.isCustom) : isCustomSubagentModel(usedModel));

      if (usedModel && usedModel.toLowerCase() !== 'inherit' && isModelRoutingError(errText)) {
        const maskedReason = maskSecrets(errText).slice(0, 160);
        const now = Date.now();
        let fallbackEntry = null;
        let skippedDowngrade = false;

        updateSession(convId, (state) => {
          const existingLevel = state.routeFallback?.active ? Number(state.routeFallback.level || 0) : 0;
          if (isCustom && existingLevel >= 2) {
            skippedDowngrade = true;
            return state;
          }
          fallbackEntry = isCustom
            ? {
                active: true,
                level: 1,
                scope: 'interface',
                role,
                from: usedModel,
                to: level1FallbackModel(role),
                reason: maskedReason,
                at: now,
              }
            : {
                active: true,
                level: 2,
                role,
                from: usedModel,
                to: 'inherit',
                reason: maskedReason,
                at: now,
              };
          state.routeFallback = fallbackEntry;
          return state;
        });

        if (!skippedDowngrade && fallbackEntry) {
          updateRuntimeStatus({
            routeFallback: {
              ...fallbackEntry,
              conv: String(convId).slice(0, 8),
            },
          });
          logDecision({
            hook: 'post-tool-use',
            action: 'route-fallback',
            mode,
            level: fallbackEntry.level,
            role,
            from: usedModel,
            to: fallbackEntry.to,
            reason: errText.slice(0, 120),
          });
          recordMetric({ routeFallbacks: 1 }, { convId });
          if (harness === 'claude' || harness === 'codex') {
            additionalContext = fallbackEntry.level === 1
              ? `[${BRAND_NAME}] 子代理自定义模型路由 (${usedModel}) 不被当前派单接口支持，已自动降级为标准枚举 \`${fallbackEntry.to}\`（${role} 角色），请直接重试派单。`
              : `[${BRAND_NAME}] 子代理模型路由 (${usedModel}) 失败，已自动回退为 inherit（继承主会话模型），请直接重试派单。`;
          }
        }
      }
    }
  } else if (SHELL_TOOLS.has(tName)) {
    /* Branch B: command completion tracking, build lock release & external-agent Audit grant */
    releaseMatchingBuildLock(toolCallId, convId);

    const args = getArgs(payload);
    const rawCmd = args.CommandLine || args.command || args.cmd || '';
    const cmdStr = Array.isArray(rawCmd) ? rawCmd.join(' ') : String(rawCmd || '');
    const exitOk = isCommandExitOk(payload, errText);

    if (isSubAgent(payload)) {
      const normCmd = cmdStr ? normCommand(maskSecrets(cmdStr).slice(0, 300)) : '';
      let escalateCount = 0;

      const updatedChild = updateSession(convId, (state) => {
        if (Array.isArray(state.subagentCommands)) {
          updateLatestCommandResult(state.subagentCommands, convId, normCmd, exitOk, false);
        }
        state.consecutiveFailedCmds = !exitOk ? Number(state.consecutiveFailedCmds || 0) + 1 : 0;
        if (state.consecutiveFailedCmds >= 2) {
          state.suggestEscalate = true;
          escalateCount = state.consecutiveFailedCmds;
        } else if (exitOk) {
          state.suggestEscalate = false;
        }
        return state;
      });

      if (escalateCount >= 2) {
        logDecision({
          hook: 'post-tool-use',
          action: 'escalate-suggest',
          mode,
          consecutiveFailedCmds: escalateCount,
        });
      }

      const childState = updatedChild || (convId ? readSession(convId) : null);
      const explicitParent = payload?.parentConversationId || payload?.callerContext?.parentConversationId;
      const parentId = String(explicitParent || childState?.parentConversationId || '');
      if (parentId && parentId !== convId && sessionExists(parentId)) {
        updateSession(parentId, (parentState) => {
          if (Array.isArray(parentState.subagentCommands)) {
            updateLatestCommandResult(parentState.subagentCommands, convId, normCmd, exitOk, true);
          }
          return parentState;
        });
      }
    } else if (exitOk && convId && convId !== 'unknown' && isExternalAgentSelfCommand(cmdStr)) {
      const fanoutInfo = resolveFanoutCap();
      const fanoutCap = fanoutInfo.cap;
      const { strategy } = readCapabilities(payload);
      const baseReads = strategy === 'flash-main-relaxed' ? 6 : 3;
      const uInput = lastUserInput(payload).trim();
      let grantedQuota = 0;

      const updated = updateSession(convId, (state) => {
        const now = Date.now();
        state.fanoutCap = fanoutCap;
        state.fanoutMode = fanoutInfo.mode;
        const limits = state.taskTier ? tierLimits(state.taskTier, strategy, fanoutCap) : null;
        const auditCap = limits ? limits.auditCap : Math.max(10, fanoutCap * 2);
        if (state.phase !== 'audit' || !state.auditBatchId) {
          state.auditBatchId = `${now}-${Math.random().toString(36).slice(2)}`;
          state.auditStartedAt = now;
          state.batchFileClaims = {};
        }
        state.phase = 'audit';
        state.auditPendingWakeup = true;
        state.auditSliceQuota = Math.min(auditCap, Math.max(0, Number(state.auditSliceQuota) || 0) + 2);
        state.maxReadsAllowed = Math.max(Number(state.maxReadsAllowed) || baseReads, state.auditSliceQuota);
        state.readsSinceDispatch = [];
        state.writesSinceDispatch = [];
        state.lastSpawnAt = now;
        state.strategy = strategy;
        if (uInput) {
          state.lastSpawnUserInput = uInput;
          state.lastUserInput = uInput;
        }
        grantedQuota = state.auditSliceQuota;
        return state;
      });

      if (updated) {
        logDecision({
          hook: 'post-tool-use',
          action: 'external-agent-audit-grant',
          mode,
          auditSliceQuota: grantedQuota,
        });
        const auditNote = `[${BRAND_NAME}] 外部代理 (self) 已完成，已授予 2 次 Audit 抽检切片额度（≤80行）。`;
        additionalContext = additionalContext ? `${additionalContext}\n${auditNote}` : auditNote;
      }
    }
  }

  if (harness === 'antigravity') {
    output({});
    return;
  }
  if ((harness === 'claude' || harness === 'codex') && additionalContext) {
    output({ additionalContext });
    return;
  }
  output({});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch {
    output({});
  }
}
