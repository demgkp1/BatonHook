#!/usr/bin/env node
/**
 * Controlled external Agent CLI & local runtime wrapper for BatonHook.
 *
 * Invokes allowlisted non-interactive CLIs (`claude`, `codebuddy`, `codex`,
 * `gemini`, `qwen`, `opencode`) or the built-in zero-dependency OpenAI-compatible
 * local runtime (`local`) using role-based safe permission defaults and safe
 * prompt delivery (stdin piping, direct argv without shell, or in-process).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  EXTERNAL_AGENT_CLI_CHOICES,
  EXTERNAL_AGENT_MODEL_RE,
  buildExternalAgentArgs,
  buildExternalAgentEnv,
  externalAgentAppliesToRole,
  getExternalAgentApiKey,
  getExternalAgentBaseUrl,
  getExternalAgentModel,
  getExternalAgentPromptMode,
  logDecision,
  maskSecrets,
  normalizeBaseUrl,
  resolveExternalAgentConfig,
} from './lib.mjs';
import { runLocalAgent } from './local-agent.mjs';

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_TIMEOUT_MS = 20 * 60 * 1000;
const DEFAULT_MAX_TURNS = Object.freeze({ research: 12, self: 25 });
const MAX_OUTPUT_CHARS = 32 * 1024;
const DEFAULT_LOCAL_BASE_URL = 'http://127.0.0.1:8080';
const READ_ONLY_RESEARCH_PREFIX = '[只读调研硬性约束：严禁修改、创建、删除任何文件或执行会产生副作用的命令；仅允许只读检查与汇报。]';

function parseArgs(argv) {
  const opts = {
    role: '',
    cli: '',
    model: '',
    baseUrl: '',
    prompt: '',
    promptFile: '',
    cwd: process.cwd(),
    maxTurns: 0,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxConcurrency: undefined,
    contextTokens: undefined,
    stripThinking: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
      i += 1;
      return argv[i];
    };
    if (flag === '--role') opts.role = next().trim().toLowerCase();
    else if (flag === '--cli') opts.cli = next().trim().toLowerCase();
    else if (flag === '--model') opts.model = next().trim();
    else if (flag === '--base-url') opts.baseUrl = next().trim();
    else if (flag === '--prompt') opts.prompt = next();
    else if (flag === '--prompt-file') opts.promptFile = next();
    else if (flag === '--cwd') opts.cwd = path.resolve(next());
    else if (flag === '--max-turns') opts.maxTurns = Number.parseInt(next(), 10);
    else if (flag === '--timeout') opts.timeoutMs = Number.parseInt(next(), 10);
    else if (flag === '--max-concurrency') {
      const raw = next().trim();
      if (!/^\d+$/.test(raw)) throw new Error(`Invalid value for --max-concurrency: ${raw}`);
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error('--max-concurrency must be a positive integer');
      }
      opts.maxConcurrency = parsed;
    } else if (flag === '--context-tokens') {
      const raw = next().trim();
      if (!/^\d+$/.test(raw)) throw new Error(`Invalid value for --context-tokens: ${raw}`);
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error('--context-tokens must be a positive integer');
      }
      opts.contextTokens = parsed;
    } else if (flag === '--no-strip-thinking') opts.stripThinking = false;
    else if (flag === '--help' || flag === '-h') opts.help = true;
    else throw new Error(`Unknown option: ${flag}`);
  }
  return opts;
}

function truncateOutput(text, maxChars = MAX_OUTPUT_CHARS) {
  const str = String(text || '');
  if (str.length <= maxChars) return str;
  const half = Math.floor(maxChars / 2) - 40;
  return `${str.slice(0, half)}\n\n... [truncated ${str.length - maxChars} chars] ...\n\n${str.slice(-half)}`;
}

function resolvePromptText(opts) {
  if (opts.promptFile) {
    return fs.readFileSync(path.resolve(opts.promptFile), 'utf8');
  }
  if (opts.prompt) {
    return opts.prompt;
  }
  if (!process.stdin.isTTY) {
    try {
      return fs.readFileSync(0, 'utf8');
    } catch {
      return '';
    }
  }
  return '';
}

function resolvePermissionLabel(cli, role, allowBypass) {
  if (cli === 'local') {
    return role === 'research' ? 'read-only' : (allowBypass ? 'bypass' : 'workspace-write');
  }
  if (cli === 'codex') {
    return role === 'research' ? 'read-only' : (allowBypass ? 'danger-full-access' : 'workspace-write');
  }
  if (cli === 'gemini') {
    return role === 'research' ? 'plan' : (allowBypass ? 'yolo' : 'auto_edit');
  }
  if (cli === 'qwen') {
    return role === 'research' ? 'plan' : (allowBypass ? 'yolo' : 'auto-edit');
  }
  if (cli === 'opencode') {
    return role === 'research' ? 'plan' : (allowBypass ? 'build(auto)' : 'build');
  }
  if (role === 'research') {
    return allowBypass && cli === 'codebuddy' ? 'bypass(read-only)' : 'plan';
  }
  return allowBypass ? 'bypass' : 'acceptEdits';
}

function quoteWinCmdArg(arg) {
  const str = String(arg);
  if (!/[\s"&|<>^()]/.test(str)) return str;
  return `"${str.replace(/"/g, '""')}"`;
}

function invokeExternalCli({ cli, args, prompt, promptMode, cwd, timeoutMs, env }) {
  const useArgPrompt = promptMode === 'arg';
  const cliArgs = useArgPrompt ? [...args, prompt] : args;
  const baseOptions = {
    cwd,
    env,
    timeout: timeoutMs,
    encoding: 'utf8',
    stdio: useArgPrompt ? ['ignore', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  };
  if (!useArgPrompt) {
    baseOptions.input = prompt;
  }
  if (process.platform === 'win32') {
    if (useArgPrompt) {
      // Never route arbitrary prompt text through cmd.exe; invoke executable directly.
      return spawnSync(cli, cliArgs, baseOptions);
    }
    // Only allowlisted CLI names and validated static flags are passed here.
    const cmdLine = [`${cli}.cmd`, ...cliArgs.map(quoteWinCmdArg)].join(' ');
    const res = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], baseOptions);
    if (res.error && res.error.code === 'ENOENT') {
      return spawnSync(cli, cliArgs, baseOptions);
    }
    return res;
  }
  return spawnSync(cli, cliArgs, baseOptions);
}

export async function runExternalAgent(argv = process.argv.slice(2), env = process.env) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`[external-agent] Argument error: ${err.message}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(
      `Usage: node scripts/external-agent.mjs --role <research|self> [--cli <${EXTERNAL_AGENT_CLI_CHOICES.join('|')}>] [--model <id>] [--base-url <url>] [--prompt-file <path> | --prompt <text>] [--cwd <dir>] [--max-turns <n>] [--timeout <ms>] [--max-concurrency <n>] [--context-tokens <n>] [--no-strip-thinking]\n`,
    );
    return 0;
  }
  if (opts.role !== 'research' && opts.role !== 'self') {
    process.stderr.write('[external-agent] Error: --role must be "research" or "self".\n');
    return 2;
  }

  const config = resolveExternalAgentConfig(env);
  if (!config.enabled) {
    process.stderr.write('[external-agent] External agent CLI is disabled in BatonHook settings. Fallback to invoke_subagent.\n');
    return 3;
  }
  if (!externalAgentAppliesToRole(config, opts.role)) {
    process.stderr.write(`[external-agent] Role "${opts.role}" is outside configured scope "${config.scope}". Fallback to invoke_subagent.\n`);
    return 3;
  }

  const cli = opts.cli || config.cli;
  if (!EXTERNAL_AGENT_CLI_CHOICES.includes(cli)) {
    process.stderr.write(`[external-agent] Unsupported CLI "${cli}". Allowed: ${EXTERNAL_AGENT_CLI_CHOICES.join(', ')}.\n`);
    return 2;
  }

  if (opts.model && !EXTERNAL_AGENT_MODEL_RE.test(opts.model)) {
    process.stderr.write(`[external-agent] Invalid model ID "${opts.model}".\n`);
    return 2;
  }

  let normalizedCliBaseUrl = '';
  if (opts.baseUrl) {
    normalizedCliBaseUrl = normalizeBaseUrl(opts.baseUrl, '');
    if (!normalizedCliBaseUrl) {
      process.stderr.write('[external-agent] Invalid --base-url (must be a valid http:// or https:// URL without credentials, query, or fragment).\n');
      return 2;
    }
  }

  const prompt = resolvePromptText(opts);
  if (!prompt || !prompt.trim()) {
    process.stderr.write('[external-agent] Error: prompt text is required (use --prompt, --prompt-file, or stdin).\n');
    return 2;
  }

  let effectivePrompt = prompt;
  if (opts.role === 'research') {
    if (cli === 'codebuddy') {
      if (config.allowBypass) {
        effectivePrompt = `${READ_ONLY_RESEARCH_PREFIX}\n\n${prompt}`;
      }
    } else if (cli !== 'local') {
      effectivePrompt = `${READ_ONLY_RESEARCH_PREFIX}\n\n${prompt}`;
    }
  }

  const model = opts.model || getExternalAgentModel(config, cli) || '';
  const hasExplicitMaxTurns = Number.isInteger(opts.maxTurns) && opts.maxTurns > 0;
  const maxTurns = hasExplicitMaxTurns
    ? Math.min(opts.maxTurns, 100)
    : DEFAULT_MAX_TURNS[opts.role];
  const timeoutMs = Number.isInteger(opts.timeoutMs) && opts.timeoutMs > 0
    ? Math.min(opts.timeoutMs, MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
  const permLabel = resolvePermissionLabel(cli, opts.role, config.allowBypass);

  if (cli === 'local') {
    const baseUrl = normalizedCliBaseUrl || getExternalAgentBaseUrl(config, 'local') || DEFAULT_LOCAL_BASE_URL;
    const apiKey = getExternalAgentApiKey(env, 'local');
    let res;
    try {
      res = await runLocalAgent({
        role: opts.role,
        prompt: effectivePrompt,
        cwd: opts.cwd,
        baseUrl,
        model,
        apiKey,
        allowBypass: config.allowBypass,
        maxTurns: hasExplicitMaxTurns ? maxTurns : undefined,
        timeoutMs,
        maxConcurrency: opts.maxConcurrency ?? config.localMaxConcurrency,
        contextTokens: opts.contextTokens ?? config.localContextTokens,
        stripThinking: opts.stripThinking ?? config.localStripThinking,
      });
    } catch (err) {
      res = {
        ok: false,
        exitCode: 1,
        output: '',
        resolvedModel: model || '',
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        turns: 0,
        toolCalls: 0,
        durationMs: 0,
        error: err?.message || String(err),
      };
    }

    const safeError = res.error ? maskSecrets(String(res.error)) : '';
    const resolvedModel = res.resolvedModel || model || 'auto';

    try {
      logDecision({
        event: 'external_agent_run',
        cli: 'local',
        role: opts.role,
        permissionMode: permLabel,
        model: resolvedModel,
        baseUrl,
        exitOk: res.ok,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
        totalTokens: res.totalTokens,
        turns: res.turns,
        toolCalls: res.toolCalls,
        error: safeError,
      });
    } catch {
      /* telemetry must never break execution */
    }

    process.stdout.write(
      `[external-agent] cli=local role=${opts.role} model=${resolvedModel} perm=${permLabel} exit=${res.ok ? 'ok' : `fail(${res.exitCode})`} durationMs=${res.durationMs} turns=${res.turns} toolCalls=${res.toolCalls} tokens=${res.totalTokens}\n`,
    );
    if (res.output) {
      process.stdout.write(truncateOutput(res.output));
      if (!res.output.endsWith('\n')) process.stdout.write('\n');
    } else if (res.ok) {
      process.stderr.write('[external-agent] Warning: local agent exited 0 with empty output.\n');
    }
    if (!res.ok && safeError) {
      process.stderr.write(`[external-agent] Local agent error: ${truncateOutput(safeError, 4 * 1024)}\n`);
    }
    return res.ok ? 0 : (typeof res.exitCode === 'number' && res.exitCode !== 0 ? res.exitCode : 1);
  }

  const effectiveConfig = normalizedCliBaseUrl && (cli === 'claude' || cli === 'codex' || cli === 'qwen')
    ? { ...config, [`${cli}BaseUrl`]: normalizedCliBaseUrl }
    : config;
  const baseUrl = getExternalAgentBaseUrl(effectiveConfig, cli);
  const args = buildExternalAgentArgs({
    cli,
    role: opts.role,
    allowBypass: config.allowBypass,
    model,
    maxTurns,
  });
  const childEnv = buildExternalAgentEnv(effectiveConfig, cli, env);
  const promptMode = getExternalAgentPromptMode(cli);

  const started = Date.now();
  const result = invokeExternalCli({
    cli,
    args,
    prompt: effectivePrompt,
    promptMode,
    cwd: opts.cwd,
    timeoutMs,
    env: childEnv,
  });
  const durationMs = Date.now() - started;
  const exitOk = !result.error && result.status === 0;
  const safeSpawnErr = result.error
    ? maskSecrets(String(result.error.code || result.error.message || 'error'))
    : null;

  try {
    logDecision({
      event: 'external_agent_run',
      cli,
      role: opts.role,
      permissionMode: permLabel,
      model: model || 'default',
      ...(baseUrl ? { baseUrl } : {}),
      exitOk,
      exitCode: result.status ?? null,
      durationMs,
      error: safeSpawnErr,
    });
  } catch {
    /* telemetry must never break execution */
  }

  process.stdout.write(
    `[external-agent] cli=${cli} role=${opts.role} model=${model || 'default'} perm=${permLabel} exit=${exitOk ? 'ok' : `fail(${result.status ?? result.error?.code ?? 'err'})`} durationMs=${durationMs}\n`,
  );
  if (result.stdout) {
    process.stdout.write(truncateOutput(result.stdout));
    if (!result.stdout.endsWith('\n')) process.stdout.write('\n');
  } else if (exitOk && !result.stderr?.trim()) {
    process.stderr.write(
      `[external-agent] Warning: ${cli} exited 0 with empty stdout in perm=${permLabel} mode. Tool execution may have been blocked in headless plan/acceptEdits mode.\n`,
    );
  }
  if (result.stderr && (!exitOk || !result.stdout?.trim())) {
    const safeStderr = maskSecrets(truncateOutput(result.stderr, 8 * 1024));
    process.stderr.write(safeStderr);
    if (!safeStderr.endsWith('\n')) process.stderr.write('\n');
  }
  if (result.error) {
    process.stderr.write(`[external-agent] Spawn error: ${maskSecrets(result.error.message || String(result.error))}\n`);
    return 1;
  }
  return exitOk ? 0 : (typeof result.status === 'number' ? result.status : 1);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  runExternalAgent().then(
    (code) => {
      process.exit(typeof code === 'number' ? code : 1);
    },
    (err) => {
      process.stderr.write(`[external-agent] Unexpected error: ${maskSecrets(err?.message || String(err))}\n`);
      process.exit(1);
    },
  );
}
