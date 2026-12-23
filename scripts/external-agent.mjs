#!/usr/bin/env node
/**
 * Controlled external Agent CLI wrapper for BatonHook.
 *
 * Invokes allowlisted non-interactive CLIs (`claude` / `codebuddy`) using
 * role-based safe permission defaults and stdin prompt piping to avoid
 * shell-escaping hazards and arbitrary executable execution.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  EXTERNAL_AGENT_CLI_CHOICES,
  EXTERNAL_AGENT_MODEL_RE,
  buildExternalAgentArgs,
  externalAgentAppliesToRole,
  logDecision,
  resolveExternalAgentConfig,
} from './lib.mjs';

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_TIMEOUT_MS = 20 * 60 * 1000;
const DEFAULT_MAX_TURNS = Object.freeze({ research: 12, self: 25 });
const MAX_OUTPUT_CHARS = 32 * 1024;

function parseArgs(argv) {
  const opts = {
    role: '',
    cli: '',
    model: '',
    prompt: '',
    promptFile: '',
    cwd: process.cwd(),
    maxTurns: 0,
    timeoutMs: DEFAULT_TIMEOUT_MS,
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
    else if (flag === '--prompt') opts.prompt = next();
    else if (flag === '--prompt-file') opts.promptFile = next();
    else if (flag === '--cwd') opts.cwd = path.resolve(next());
    else if (flag === '--max-turns') opts.maxTurns = Number.parseInt(next(), 10);
    else if (flag === '--timeout') opts.timeoutMs = Number.parseInt(next(), 10);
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

function invokeExternalCli({ cli, args, prompt, cwd, timeoutMs }) {
  const baseOptions = {
    cwd,
    input: prompt,
    timeout: timeoutMs,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  };
  if (process.platform === 'win32') {
    // Only allowlisted CLI names and validated static flags are passed here.
    const cmdLine = [`${cli}.cmd`, ...args].join(' ');
    const res = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], baseOptions);
    if (res.error && res.error.code === 'ENOENT') {
      return spawnSync(cli, args, baseOptions);
    }
    return res;
  }
  return spawnSync(cli, args, baseOptions);
}

export function runExternalAgent(argv = process.argv.slice(2), env = process.env) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`[external-agent] Argument error: ${err.message}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(
      'Usage: node scripts/external-agent.mjs --role <research|self> [--cli <claude|codebuddy>] [--model <id>] [--prompt-file <path> | --prompt <text>] [--cwd <dir>] [--max-turns <n>] [--timeout <ms>]\n',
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

  let prompt = resolvePromptText(opts);
  if (!prompt || !prompt.trim()) {
    process.stderr.write('[external-agent] Error: prompt text is required (use --prompt, --prompt-file, or stdin).\n');
    return 2;
  }
  if (opts.role === 'research' && config.allowBypass && cli === 'codebuddy') {
    prompt = `[只读调研硬性约束：严禁修改、创建、删除任何文件或执行会产生副作用的命令；仅允许只读检查与汇报。]\n\n${prompt}`;
  }

  const model = opts.model || (cli === 'claude' ? config.claudeModel : config.codebuddyModel);
  const maxTurns = Number.isInteger(opts.maxTurns) && opts.maxTurns > 0
    ? Math.min(opts.maxTurns, 100)
    : DEFAULT_MAX_TURNS[opts.role];
  const timeoutMs = Number.isInteger(opts.timeoutMs) && opts.timeoutMs > 0
    ? Math.min(opts.timeoutMs, MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;

  const args = buildExternalAgentArgs({
    cli,
    role: opts.role,
    allowBypass: config.allowBypass,
    model,
    maxTurns,
  });

  const started = Date.now();
  const result = invokeExternalCli({ cli, args, prompt, cwd: opts.cwd, timeoutMs });
  const durationMs = Date.now() - started;
  const exitOk = !result.error && result.status === 0;
  const permLabel = opts.role === 'research'
    ? (config.allowBypass && cli === 'codebuddy' ? 'bypass(read-only)' : 'plan')
    : (config.allowBypass ? 'bypass' : 'acceptEdits');

  try {
    logDecision({
      event: 'external_agent_run',
      cli,
      role: opts.role,
      permissionMode: permLabel,
      model: model || 'default',
      exitOk,
      exitCode: result.status ?? null,
      durationMs,
      error: result.error ? String(result.error.code || result.error.message || 'error') : null,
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
    process.stderr.write(truncateOutput(result.stderr, 8 * 1024));
    if (!result.stderr.endsWith('\n')) process.stderr.write('\n');
  }
  if (result.error) {
    process.stderr.write(`[external-agent] Spawn error: ${result.error.message}\n`);
    return 1;
  }
  return exitOk ? 0 : (typeof result.status === 'number' ? result.status : 1);
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  process.exit(runExternalAgent());
}
